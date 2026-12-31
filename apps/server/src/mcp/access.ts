import { createClerkClient } from "@clerk/backend";
import { createRemoteJWKSet, importSPKI, jwtVerify } from "jose";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DB } from "../db";
import { Problem, type Config, missing } from "../config";
import { rate } from "../limits";

const scopes = ["read", "write", "export"] as const;
type Scope = (typeof scopes)[number];
export type Principal = {
  owner: string;
  actor: string;
  scopes: readonly Scope[];
};
export type Resolve = (subject: string) => string | Promise<string>;
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function audit(
  db: DB,
  p: Pick<Principal, "owner" | "actor">,
  action: string,
  outcome: string,
) {
  db.prepare(
    "INSERT INTO mcp_audit(stamp,owner,actor,action,outcome) VALUES(?,?,?,?,?)",
  ).run(Date.now(), p.owner, p.actor, action, outcome);
}

const create = z.strictObject({
  name: z.string().trim().min(1).max(60),
  scopes: z
    .array(z.enum(scopes))
    .min(1)
    .max(3)
    .refine((a) => a.includes("read") && new Set(a).size === a.length),
  days: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(30),
});
export function accountRoutes(app: FastifyInstance, db: DB, url?: string) {
  const route = "/api/account/mcp";
  app.get(route, async ({ owner }) => {
    const rows = db
      .prepare(
        "SELECT id,name,scopes,createdAt,lastUsed,expiresAt FROM mcp_credentials WHERE owner=? ORDER BY createdAt DESC",
      )
      .all(owner) as { scopes: string }[];
    return {
      url: url ?? null,
      tokens: rows.map((r) => ({ ...r, scopes: r.scopes.split(" ") })),
    };
  });
  app.post(route, async ({ owner, body }, res) => {
    if (!url) throw new Problem(503, "Connections are disabled.");
    const data = create.parse(body);
    const now = Date.now();
    db.prepare(
      "DELETE FROM mcp_credentials WHERE owner=? AND expiresAt<=?",
    ).run(owner, now);
    if (
      db
        .prepare(
          "SELECT 1 FROM mcp_credentials WHERE owner=? LIMIT 1 OFFSET 19",
        )
        .get(owner)
    )
      throw new Problem(429, "Revoke a token before creating another.");
    const token = "fgn_" + randomBytes(32).toString("base64url"),
      id = randomUUID(),
      expiresAt = now + data.days * 86400000;
    db.prepare("INSERT INTO mcp_credentials VALUES(?,?,?,?,?,?,NULL,?)").run(
      id,
      owner,
      data.name,
      digest(token),
      data.scopes.join(" "),
      now,
      expiresAt,
    );
    audit(db, { owner, actor: id }, "token.create", "ok");
    return res.code(201).send({ id, token, expiresAt });
  });
  app.delete(route + "/:id", async ({ owner, params }, res) => {
    const { id } = z.object({ id: z.uuid() }).parse(params);
    if (
      !db
        .prepare("DELETE FROM mcp_credentials WHERE owner=? AND id=?")
        .run(owner, id).changes
    )
      missing();
    audit(db, { owner, actor: id }, "token.revoke", "ok");
    return res.code(204).send();
  });
}

export function verifier(
  db: DB,
  c: Config,
  resource: string,
  resolve: Resolve,
) {
  const jwks = createRemoteJWKSet(
    new URL(c.CLERK_JWKS_URL ?? c.CLERK_ISSUER + "/.well-known/jwks.json"),
  );
  const clerk = c.CLERK_SECRET_KEY
    ? createClerkClient({ secretKey: c.CLERK_SECRET_KEY })
    : null;
  async function oauth(token: string) {
    if (token.startsWith("oat_") && clerk) {
      const t = await clerk.idPOAuthAccessToken.verify(token, {
        audience: resource,
      });
      if (
        t.expired ||
        t.revoked ||
        !t.aud?.includes(resource) ||
        !t.scopes.includes("profile")
      )
        throw Error();
      return t.subject;
    }
    const options = {
      issuer: c.CLERK_ISSUER,
      audience: resource,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    };
    const { payload, protectedHeader } = c.CLERK_JWT_KEY
      ? await jwtVerify(
          token,
          await importSPKI(c.CLERK_JWT_KEY, "RS256"),
          options,
        )
      : await jwtVerify(token, jwks, options);
    if (
      !["at+jwt", "application/at+jwt"].includes(protectedHeader.typ ?? "") ||
      payload.sid !== undefined
    )
      throw Error();
    const grant = Array.isArray(payload.scp)
      ? payload.scp
      : String(payload.scope ?? "").split(" ");
    if (!grant.includes("profile")) throw Error();
    return payload.sub;
  }
  return async (req: FastifyRequest): Promise<Principal> => {
    const token = /^Bearer ([\w.-]{1,8192})$/i.exec(
      req.headers.authorization ?? "",
    )?.[1];
    const denied = new Problem(401, "A valid Forgen access token is required.");
    if (!token) throw denied;
    if (token.startsWith("fgn_")) {
      const row = db
        .prepare(
          "SELECT id,owner,scopes FROM mcp_credentials WHERE digest=? AND expiresAt>?",
        )
        .get(digest(token), Date.now()) as
        { id: string; owner: string; scopes: string } | undefined;
      if (!row) throw denied;
      db.prepare("UPDATE mcp_credentials SET lastUsed=? WHERE id=?").run(
        Date.now(),
        row.id,
      );
      return {
        owner: row.owner,
        actor: row.id,
        scopes: row.scopes.split(" ") as Scope[],
      };
    }
    const subject = await oauth(token).catch(() => null);
    if (!subject || typeof subject !== "string" || !subject.startsWith("user_"))
      throw denied;
    return { owner: await resolve(subject), actor: "oauth", scopes };
  };
}

export function discovery(app: FastifyInstance, c: Config, url: string) {
  const root = "/.well-known/oauth-protected-resource";
  for (const path of [root, root + c.MCP_PATH])
    app.get(path, async () => ({
      resource: url,
      resource_name: "Forgen",
      authorization_servers: [c.CLERK_ISSUER],
      scopes_supported: ["profile"],
      bearer_methods_supported: ["header"],
    }));
  // Clerk owns the authorization endpoints, PKCE, consent and client registration.
  let metadata: { until: number; data: unknown } | undefined;
  let pending: Promise<unknown> | undefined;
  async function load() {
    const r = await fetch(
      c.CLERK_ISSUER + "/.well-known/oauth-authorization-server",
      { redirect: "error", signal: AbortSignal.timeout(5000) },
    );
    if (!r.ok) throw Error();
    const endpoint = z.url().refine((v) => v.startsWith("https://"));
    const data = z
      .looseObject({
        issuer: z.literal(c.CLERK_ISSUER),
        authorization_endpoint: endpoint,
        token_endpoint: endpoint,
        registration_endpoint: endpoint.optional(),
      })
      .parse(await r.json());
    metadata = { until: Date.now() + 300000, data };
    return data;
  }
  app.get("/.well-known/oauth-authorization-server", async () => {
    if (metadata && metadata.until > Date.now()) return metadata.data;
    try {
      return await (pending ??= load().finally(() => {
        pending = undefined;
      }));
    } catch {
      throw new Problem(503, "Clerk discovery unavailable.");
    }
  });
  return (
    'Bearer realm="Forgen", resource_metadata="' +
    c.PUBLIC_API_URL +
    root +
    c.MCP_PATH +
    '", scope="profile"'
  );
}
export function charge(db: DB, c: Config, p: Principal, action: string) {
  try {
    rate(db, "api:" + p.owner, c.REQUESTS_PER_MINUTE);
  } catch (e) {
    audit(db, p, action, "rate-limited");
    throw e;
  }
}
