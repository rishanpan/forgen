import { it, expect, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { config } from "../apps/server/src/config";
import {
  accountRoutes,
  verifier,
  discovery,
  digest,
} from "../apps/server/src/mcp/access";
import { openDb } from "../apps/server/src/db";
import { localIssuer } from "../scripts/local-issuer.mjs";

const issuer = localIssuer();
const env = {
  ...issuer.env,
  NODE_ENV: "production",
  WEB_ORIGIN: "https://studio.example.org",
  OPENROUTER_API_KEY: randomUUID(),
  PUBLIC_API_URL: "https://api.example.org",
};
const dirs: string[] = [];
afterEach(() => {
  for (const path of dirs.splice(0))
    rmSync(path, { recursive: true, force: true });
});

it("enforces origin-only API configuration and keeps MCP off existing production deployments until configured", () => {
  expect(config({ ...env, PUBLIC_API_URL: "" }).PUBLIC_API_URL).toBeUndefined();
  for (const override of [
    { MCP_PATH: "/api/projects" },
    { MCP_PATH: "/files/other" },
    { MCP_PATH: "/mcp/" },
    { MCP_ORIGINS: "*" },
    { MCP_ORIGINS: "http://insecure.example.org" },
    { PUBLIC_API_URL: "http://api.example.org" },
    { PUBLIC_API_URL: "https://api.example.org/path" },
  ])
    expect(() => config({ ...env, ...override })).toThrow();
});
it("advertises the configured resource at root and path-qualified metadata URLs", async () => {
  const c = config({ ...env, MCP_PATH: "/clients/forgen" });
  const app = Fastify(),
    url = env.PUBLIC_API_URL + c.MCP_PATH;
  try {
    expect(discovery(app, c, url)).toContain(
      'resource_metadata="https://api.example.org/.well-known/oauth-protected-resource/clients/forgen"',
    );
    for (const suffix of ["", c.MCP_PATH]) {
      const r = await app.inject(
        "/.well-known/oauth-protected-resource" + suffix,
      );
      expect(r.json()).toMatchObject({
        resource: url,
        authorization_servers: [env.CLERK_ISSUER],
        scopes_supported: ["profile"],
      });
    }
  } finally {
    await app.close();
  }
});
it("persists only personal token digests across upgrades and denies expired credentials", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forgen-key-"));
  dirs.push(dir);
  const c = config({ ...env, DATA_DIR: dir });
  let db = openDb(c.DATABASE_PATH);
  const owner = randomUUID();
  const app = Fastify();
  const path = "/api/account/mcp",
    url = env.PUBLIC_API_URL + c.MCP_PATH;
  try {
    db.prepare("INSERT INTO users VALUES(?,?,?)").run(
      owner,
      "owner@example.org",
      "user_test",
    );
    app.decorateRequest("owner", owner);
    app.setErrorHandler((e, req, res) =>
      res
        .code(e instanceof Error && "status" in e ? Number(e.status) : 400)
        .send(),
    );
    const verify = () =>
      verifier(db, c, url, () => {
        throw Error("Unexpected account lookup");
      });
    app.get("/check", async (req) => verify()(req));
    accountRoutes(app, db, url);
    for (const scopes of [
      [],
      ["read", "admin"],
      ["export"],
      ["read", "read"],
    ]) {
      const response = await app.inject({
        method: "POST",
        url: path,
        payload: { name: "Scope check", scopes },
      });
      expect(response.statusCode).toBe(400);
    }
    const r = await app.inject({
      method: "POST",
      url: path,
      payload: { name: "Client", scopes: ["read"] },
    });
    expect(r.statusCode).toBe(201);
    const { id, token } = r.json();
    expect(db.prepare("SELECT digest FROM mcp_credentials").get()).toEqual({
      digest: digest(token),
    });
    const listed = await app.inject(path);
    expect(listed.body).not.toContain(token);
    expect(listed.body).not.toContain(digest(token));
    db.close();
    db = openDb(c.DATABASE_PATH);

    const call = () =>
      app.inject({
        url: "/check",
        headers: { authorization: "Bearer " + token },
      });
    expect((await call()).json()).toEqual({
      owner,
      actor: id,
      scopes: ["read"],
    });
    db.prepare("UPDATE mcp_credentials SET expiresAt=0").run();
    expect((await call()).statusCode).toBe(401);
  } finally {
    await app.close();
    db.close();
  }
});
