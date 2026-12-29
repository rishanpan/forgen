import {
  randomBytes,
  randomUUID,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { hash, verify, argon2id } from "argon2";
import nodemailer from "nodemailer";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
  credentials,
  passwordChange,
  email,
  token,
  password,
} from "../../../packages/shared/src/index";
import { Problem, type Config } from "./config";
import type { DB } from "./db";
import { rate, Slots } from "./limits";
declare module "fastify" {
  interface FastifyRequest {
    owner: string;
    csrf: string;
  }
}
export const randomToken = () => randomBytes(32).toString("base64url");
export const digest = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest("hex");
export const hashPassword = (value: string) =>
  hash(value, {
    type: argon2id,
    memoryCost: 32768,
    timeCost: 3,
    parallelism: 1,
  });
const cookie = "__Host-forgen",
  week = 604800;
type Account = { id: string; hash: string; email: string; verified: number };
export async function auth(app: FastifyInstance, db: DB, c: Config) {
  const mail = c.SMTP_HOST
    ? nodemailer.createTransport({
        host: c.SMTP_HOST,
        port: c.SMTP_PORT,
        secure: c.SMTP_PORT === 465,
        requireTLS: true,
        auth: c.SMTP_USER
          ? { user: c.SMTP_USER, pass: c.SMTP_PASS }
          : undefined,
        disableFileAccess: true,
        disableUrlAccess: true,
        connectionTimeout: 10000,
        socketTimeout: 15000,
      })
    : null;
  const sign = (value: string) => digest(c.SESSION_SECRET, value);
  const find = (address: string) =>
    db.prepare("SELECT * FROM users WHERE email=?").get(address) as
      Account | undefined;
  const opts = {
    secure: true,
    httpOnly: true,
    sameSite: c.COOKIE_SAME_SITE,
    path: "/",
  } as const;
  const timingHash = await hashPassword(randomToken());
  const slots = new Slots(2, 4);
  app.decorateRequest("owner", "");
  app.decorateRequest("csrf", "");
  app.addHook("onRequest", async (req, res) => {
    const path = req.url.split("?")[0];
    if (req.headers.origin && req.headers.origin !== c.WEB_ORIGIN)
      throw new Problem(403, "Origin denied");
    if (req.method === "OPTIONS" || path === "/healthz" || path === "/readyz")
      return;
    if (req.method === "GET" && /^\/api\/library(?:\/|$)/.test(path)) return;
    res.header("Cache-Control", "no-store");
    if (
      req.method === "POST" &&
      ["register", "login", "forgot", "reset", "verify", "resend"].includes(
        path.replace(/^\/api\/auth\//, ""),
      )
    ) {
      if (req.headers.origin !== c.WEB_ORIGIN)
        throw new Problem(403, "Send the configured origin");
      rate(db, "auth:" + sign(req.ip), c.LOGIN_ATTEMPTS, 60000);
      return;
    }
    const value = req.cookies[cookie];
    const session =
      value &&
      (db
        .prepare("SELECT owner FROM sessions WHERE hash=? AND expires>?")
        .get(sign(value), Date.now()) as { owner: string } | undefined);
    if (!session) {
      if (req.method === "GET" && path === "/api/auth/status") return;
      throw new Problem(401, "Sign in to continue");
    }
    req.owner = session.owner;
    req.csrf = sign("csrf:" + value);
    rate(db, "api:" + req.owner, c.REQUESTS_PER_MINUTE);
    if (!["GET", "HEAD"].includes(req.method)) {
      const supplied = Buffer.from(String(req.headers["x-csrf-token"] ?? ""));
      if (
        supplied.length !== 64 ||
        !timingSafeEqual(supplied, Buffer.from(req.csrf))
      )
        throw new Problem(403, "Invalid CSRF token");
    }
  });
  const issue = (res: FastifyReply, owner: string) => {
    const value = randomToken();
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
      sign(value),
      owner,
      Date.now() + week * 1000,
    );
    res.setCookie(cookie, value, { ...opts, maxAge: week });
    return { id: owner, csrf: sign("csrf:" + value) };
  };
  async function send(user: Account, kind: "verify" | "reset") {
    if (!mail) return;
    const value = randomToken();
    db.prepare("INSERT OR REPLACE INTO tokens VALUES(?,?,?,?)").run(
      sign(value),
      user.id,
      kind,
      Date.now() + (kind === "verify" ? 86400000 : 1800000),
    );
    const subject =
      kind === "verify"
        ? "Verify your Forgen email"
        : "Reset your Forgen password";
    try {
      await mail.sendMail({
        from: c.SMTP_FROM,
        to: user.email,
        subject,
        text: subject + "\n" + c.WEB_ORIGIN + "/" + kind + "#token=" + value,
      });
    } catch {
      app.log.warn("Account email delivery failed");
    }
  }
  app.post("/api/auth/register", async (req, res) => {
    const data = credentials.parse(req.body);
    const encoded = await slots.use(req.ip, () => hashPassword(data.password));
    const id = randomUUID();
    if (
      !db
        .prepare("INSERT OR IGNORE INTO users VALUES(?,?,?,?)")
        .run(id, data.email, encoded, mail ? 0 : 1).changes
    )
      throw new Problem(409, "Address already registered");
    res.code(201);
    if (mail) {
      await send(find(data.email)!, "verify");
      return { verificationRequired: true };
    }
    return issue(res, id);
  });
  app.post("/api/auth/login", async (req, res) => {
    const data = credentials.parse(req.body);
    rate(db, "login:" + sign(data.email), c.LOGIN_ATTEMPTS, 300000);
    const user = find(data.email);
    const ok = await slots.use(req.ip, () =>
      verify(user?.hash ?? timingHash, data.password),
    );
    if (!ok || !user || find(data.email)?.hash !== user.hash)
      throw new Problem(401, "Invalid credentials");
    if (!user.verified) throw new Problem(403, "Verify your email first");
    return issue(res, user.id);
  });
  for (const route of ["/api/auth/session", "/api/auth/status"])
    app.get(route, async (req) => {
      if (!req.owner) return null;
      const row = db
        .prepare("SELECT email FROM users WHERE id=?")
        .get(req.owner) as { email: string };
      return { id: req.owner, csrf: req.csrf, email: row.email };
    });
  app.post("/api/auth/password", async (req, res) => {
    const data = passwordChange.parse(req.body);
    if (data.password === data.current)
      throw new Problem(400, "Choose a different password");
    rate(db, "change:" + req.owner, c.LOGIN_ATTEMPTS, 300000);
    const row = db
      .prepare("SELECT hash FROM users WHERE id=?")
      .get(req.owner) as { hash: string };
    const next = await slots.use(req.ip, async () => {
      if (!(await verify(row.hash, data.current)))
        throw new Problem(400, "Current password is incorrect");
      return hashPassword(data.password);
    });
    return db.transaction(() => {
      if (
        !db
          .prepare("UPDATE users SET hash=? WHERE id=? AND hash=?")
          .run(next, req.owner, row.hash).changes
      )
        throw new Problem(409, "Sign in again to update your password");
      db.prepare("DELETE FROM sessions WHERE owner=?").run(req.owner);
      db.prepare("DELETE FROM tokens WHERE owner=? AND kind='reset'").run(
        req.owner,
      );
      return issue(res, req.owner);
    })();
  });
  app.post("/api/auth/logout", async (req, res) => {
    z.strictObject({}).parse(req.body ?? {});
    db.prepare("DELETE FROM sessions WHERE owner=? AND hash=?").run(
      req.owner,
      sign(req.cookies[cookie]!),
    );
    res.clearCookie(cookie, opts);
    return { ok: true };
  });
  for (const action of ["forgot", "resend"]) {
    app.post("/api/auth/" + action, async (req, res) => {
      const data = z.strictObject({ email }).parse(req.body);
      if (!mail) throw new Problem(503, "Email delivery is disabled");
      rate(db, "mail:" + sign(data.email), 3, 600000);
      const user = find(data.email);
      if (user && (action === "forgot" || !user.verified))
        void send(user, action === "forgot" ? "reset" : "verify");
      return res.code(202).send({ ok: true });
    });
  }
  for (const kind of ["verify", "reset"]) {
    app.post("/api/auth/" + kind, async (req) => {
      const body = (
        kind === "verify"
          ? z.strictObject({ token })
          : z.strictObject({ token, password })
      ).parse(req.body);
      const encoded =
        "password" in body
          ? await slots.use(req.ip, () =>
              hashPassword(password.parse(body.password)),
            )
          : null;
      db.transaction(() => {
        const row = db
          .prepare(
            "DELETE FROM tokens WHERE hash=? AND kind=? AND expires>? RETURNING owner",
          )
          .get(sign(body.token), kind, Date.now()) as
          { owner: string } | undefined;
        if (!row) throw new Problem(400, "Invalid or expired link");
        if (encoded) {
          db.prepare("UPDATE users SET hash=? WHERE id=?").run(
            encoded,
            row.owner,
          );
          db.prepare("DELETE FROM sessions WHERE owner=?").run(row.owner);
        } else
          db.prepare("UPDATE users SET verified=1 WHERE id=?").run(row.owner);
      })();
      return { ok: true };
    });
  }
}
