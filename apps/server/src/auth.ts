import { createPublicKey, randomUUID } from "node:crypto";
import { createClerkClient, verifyToken } from "@clerk/backend";
import type { FastifyInstance } from "fastify";
import { email } from "../../../packages/shared/src/index";
import { Problem, type Config } from "./config";
import type { DB } from "./db";
import { rate } from "./limits";

declare module "fastify" {
  interface FastifyRequest {
    owner: string;
  }
}

export type Lookup = (id: string) => Promise<{
  id: string;
  primaryEmailAddressId: string | null;
  emailAddresses: {
    id: string;
    emailAddress: string;
    verification: { status: string } | null;
  }[];
}>;

function resolveAccount(db: DB, lookup: Lookup) {
  const pending = new Map<string, Promise<string>>();
  const find = db.prepare("SELECT id FROM users WHERE clerk_id=?");
  const known = (subject: string) =>
    (find.get(subject) as { id: string } | undefined)?.id;
  async function link(subject: string) {
    const user = await lookup(subject).catch(() => {
      throw new Problem(503, "Account lookup unavailable. Try again later.");
    });
    const primary = user.emailAddresses.find(
      (e) => e.id === user.primaryEmailAddressId,
    );
    const address = email.safeParse(primary?.emailAddress);
    if (
      user.id !== subject ||
      primary?.verification?.status !== "verified" ||
      !address.success
    )
      throw new Problem(
        403,
        "Verify your primary email in Clerk before opening a project.",
      );
    return db
      .transaction(() => {
        const existing = known(subject);
        if (existing) return existing;
        const row = db
          .prepare("SELECT id,clerk_id FROM users WHERE email=?")
          .get(address.data) as
          { id: string; clerk_id: string | null } | undefined;
        if (row?.clerk_id)
          throw new Problem(
            409,
            "This email is linked to a different Clerk account. Contact support to recover access.",
          );
        const id = row?.id ?? randomUUID();
        if (row)
          db.prepare(
            "UPDATE users SET clerk_id=? WHERE id=? AND clerk_id IS NULL",
          ).run(subject, id);
        else
          db.prepare("INSERT INTO users(id,email,clerk_id) VALUES(?,?,?)").run(
            id,
            address.data,
            subject,
          );
        return id;
      })
      .immediate();
  }
  return (subject: string) => {
    const id = known(subject) ?? pending.get(subject);
    if (id) return id;
    const promise = link(subject).finally(() => pending.delete(subject));
    pending.set(subject, promise);
    return promise;
  };
}

// The override is a public JWKS. Never send backend credentials to its host.
function signingKey(url: string) {
  let cache = new Map<string, string>(),
    expires = 0;
  let refreshing: Promise<void> | undefined;
  async function refresh() {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw Error();
    const { keys } = (await res.json()) as {
      keys: (import("node:crypto").JsonWebKey & {
        kid: string;
        use?: string;
        alg?: string;
      })[];
    };
    const next = new Map<string, string>();
    for (const key of keys)
      if (
        key.kid &&
        key.kty === "RSA" &&
        (!key.alg || key.alg === "RS256") &&
        (!key.use || key.use === "sig")
      )
        next.set(
          key.kid,
          createPublicKey({ key, format: "jwk" })
            .export({ type: "spki", format: "pem" })
            .toString(),
        );
    cache = next;
    expires = Date.now() + 300000;
  }
  return async (jwt: string) => {
    const { kid, alg } = JSON.parse(
      Buffer.from(jwt.split(".")[0], "base64url").toString(),
    );
    if (alg !== "RS256" || typeof kid !== "string") throw Error();
    if (
      Date.now() >= expires ||
      (!cache.has(kid) && expires - Date.now() < 290000)
    )
      await (refreshing ??= refresh().finally(() => {
        refreshing = undefined;
      }));
    const pem = cache.get(kid);
    if (!pem) throw Error();
    return pem;
  };
}

export function auth(app: FastifyInstance, db: DB, c: Config, lookup?: Lookup) {
  const clerk =
    c.CLERK_SECRET_KEY && createClerkClient({ secretKey: c.CLERK_SECRET_KEY });
  const owner = resolveAccount(
    db,
    lookup ??
      (async (id) => {
        if (!clerk) throw Error();
        return clerk.users.getUser(id);
      }),
  );
  const override =
    c.CLERK_JWKS_URL && !c.CLERK_JWT_KEY
      ? signingKey(c.CLERK_JWKS_URL)
      : undefined;
  app.decorateRequest("owner", "");
  app.addHook("onRequest", async (req, res) => {
    const path = req.routeOptions.url;
    if (
      path === c.MCP_PATH ||
      path?.startsWith("/.well-known/") ||
      path === "/files/:grant"
    )
      return;
    if (req.headers.origin && req.headers.origin !== c.WEB_ORIGIN)
      throw new Problem(403, "Origin denied");
    if (
      !path ||
      req.method === "OPTIONS" ||
      path === "/healthz" ||
      path === "/readyz"
    )
      return;
    if (
      ["GET", "HEAD"].includes(req.method) &&
      /^\/api\/library(?:\/|$)/.test(path)
    )
      return;
    res.header("Cache-Control", "no-store");
    const token = /^Bearer ([\w.-]+)$/i.exec(
      req.headers.authorization ?? "",
    )?.[1];
    if (!token) throw new Problem(401, "Sign in to continue");
    let subject: string;
    try {
      const jwtKey = c.CLERK_JWT_KEY ?? (await override?.(token));
      const claims = await verifyToken(token, {
        ...(jwtKey ? { jwtKey } : { secretKey: c.CLERK_SECRET_KEY }),
        authorizedParties: [c.WEB_ORIGIN],
        clockSkewInMs: 0,
      });
      if (
        claims.iss !== c.CLERK_ISSUER ||
        claims.azp !== c.WEB_ORIGIN ||
        typeof claims.sub !== "string" ||
        !claims.sub ||
        !claims.sid ||
        !Number.isFinite(claims.exp) ||
        claims.exp * 1000 <= Date.now() ||
        claims.sts === "pending"
      )
        throw Error();
      subject = claims.sub;
    } catch {
      throw new Problem(401, "Invalid or expired session. Sign in again.");
    }
    req.owner = await owner(subject);
    rate(db, "api:" + req.owner, c.REQUESTS_PER_MINUTE);
  });
  return owner;
}
