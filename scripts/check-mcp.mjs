import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Client as LegacyClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as LegacyTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createServer as listener } from "node:net";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import Database from "better-sqlite3";
import { fixture } from "./fixtures.mjs";
import { localIssuer, localUser } from "./local-issuer.mjs";
import { createServer } from "../dist/server.js";
import { config } from "../dist/config.js";
const origin = "https://studio.example.org",
  issuer = localIssuer(origin);
const dir = mkdtempSync(join(tmpdir(), "forgen-mcp-"));
const probe = listener().listen(0, "localhost");
await once(probe, "listening");
const port = probe.address().port,
  base = "http://localhost:" + port,
  url = base + "/mcp";
probe.close();
await once(probe, "close");
const secret = randomBytes(24).toString("hex");
const c = config({
  NODE_ENV: "test",
  DATA_DIR: dir,
  WEB_ORIGIN: origin,
  PORT: String(port),
  PUBLIC_API_URL: base,
  ...issuer.env,
  OPENROUTER_API_KEY: secret,
  REQUESTS_PER_MINUTE: "500",
});
const app = await createServer(c, undefined, localUser);
const db = new Database(c.DATABASE_PATH);
const original = globalThis.fetch;
const entry = JSON.parse(
  readFileSync("packages/library/entries/angle-cleat.json", "utf8"),
);
const terrain = {
  id: "tidal-island-fixture",
  title: "Tidal island",
  units: "m",
  tags: ["island", "terrain", "landscape"],
  stats: { size: [120, 120, 24] },
  script: 'extent = 120 # @param extent m 60..200 "Extent" step=10 group="Terrain"\nrelief = 22 # @param relief m 8..40 "Relief" step=2 group="Terrain"\nseed = 17 # @param seed count 1..999 "Seed" step=1 group="Terrain"\nunits("m")\nlandscape(size=extent,height=relief,seed=seed,shape="island",sea=0.18,erosion=0.6,scatter=0.4,palette="alpine")',
};
const auth = (t) => ({ Authorization: "Bearer " + t });
const subject = "user_mcp",
  session = issuer.token(subject, {
    exp: Math.floor(Date.now() / 1000) + 1800,
  });
const grant = (overrides = {}) =>
  issuer.token(
    subject,
    {
      sid: undefined,
      azp: undefined,
      client_id: "test",
      scope: "profile",
      aud: url,
      exp: Math.floor(Date.now() / 1000) + 1800,
      ...overrides,
    },
    "at+jwt",
  );
const clients = [];
const tools = [
  "generate_model",
  "get_job",
  "list_projects",
  "get_project",
  "edit_model",
  "set_parameters",
  "export_model",
  "render_preview",
  "get_usage",
];
let seed;
globalThis.fetch = async (resource, init) => {
  if (
    String(resource) ===
    c.CLERK_ISSUER + "/.well-known/oauth-authorization-server"
  )
    return Response.json({
      issuer: c.CLERK_ISSUER,
      authorization_endpoint: c.CLERK_ISSUER + "/oauth/authorize",
      token_endpoint: c.CLERK_ISSUER + "/oauth/token",
      registration_endpoint: c.CLERK_ISSUER + "/oauth/register",
      code_challenge_methods_supported: ["S256"],
    });
  if (String(resource) !== "https://openrouter.ai/api/v1/chat/completions")
    return original(resource, init);
  const body = JSON.parse(init.body),
    text = body.messages[1].content[0].text;
  if (body.seed !== undefined) seed = body.seed;
  const value = text.startsWith("Instruction:")
    ? text.includes("Inspect the last image")
      ? { approved: true, edits: [], missing: [] }
      : { parameters: { rise: 56 }, checks: [], edits: [] }
    : fixture(text, text.startsWith("Island") ? terrain : entry);
  return Response.json({
    choices: [{ message: { content: JSON.stringify(value) } }],
    usage: { cost: 0.00003, prompt_tokens: 650, completion_tokens: 180 },
  });
};
async function connect(token, legacy = false) {
  const C = legacy ? LegacyClient : Client,
    T = legacy ? LegacyTransport : StreamableHTTPClientTransport;
  const client = new C(
    { name: "forgen-inspector", version: "0.2.0" },
    legacy ? {} : { versionNegotiation: { mode: "auto" } },
  );
  clients.push(client);
  await client.connect(
    new T(new URL(url), { requestInit: { headers: auth(token) } }),
  );
  if (!legacy) {
    assert.equal(client.getNegotiatedProtocolVersion(), "2026-07-28");
    const caps = await client.discover();
    assert(caps.supportedVersions.includes("2026-07-28"));
    assert(caps.capabilities.tools && caps.capabilities.resources);
    assert.equal(
      caps._meta["io.modelcontextprotocol/serverInfo"].name,
      "forgen",
    );
  }
  const list = (await client.listTools()).tools;
  assert.deepEqual(list.map((t) => t.name).sort(), [...tools].sort());
  for (const t of list) {
    assert.equal(t.inputSchema.type, "object");
    assert(t.description.length > 25);
  }
  return client;
}
const count = new Set();
async function call(client, name, args = {}, options = {}) {
  const response = await client.callTool({ name, arguments: args }, options);
  assert(
    !response.isError,
    name + " " + JSON.stringify(response.content).slice(0, 160),
  );
  assert(!JSON.stringify(response).includes(secret));
  count.add(name);
  return response;
}
async function poll(client, start) {
  let data = start;
  const deadline = Date.now() + 120000;
  while (["queued", "running"].includes(data.status) && Date.now() < deadline) {
    const r = await call(client, "get_job", {
      jobId: data.jobId,
      waitSeconds: 5,
    });
    data = r.structuredContent;
  }
  assert.equal(data.status, "done", JSON.stringify(data).slice(0, 300));
  return data;
}
try {
  await app.listen({ host: "localhost", port });
  const api = base + "/api/account/mcp";
  const signed = async (method = "GET", body, token = session, path = "") =>
    fetch(api + path, {
      method,
      headers: {
        ...auth(token),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: JSON.stringify(body),
    });
  const denial = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(denial.status, 401);
  assert(
    denial.headers
      .get("www-authenticate")
      .includes(
        'resource_metadata="' +
          base +
          '/.well-known/oauth-protected-resource/mcp"',
      ),
  );
  for (const path of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ]) {
    const meta = await (await fetch(base + path)).json();
    assert.equal(meta.resource, url);
    assert.deepEqual(meta.authorization_servers, [c.CLERK_ISSUER]);
  }
  assert.equal(
    (
      await (
        await fetch(base + "/.well-known/oauth-authorization-server")
      ).json()
    ).issuer,
    c.CLERK_ISSUER,
  );
  for (const token of [
    session,
    "invalid",
    grant({ aud: origin }),
    grant({ aud: undefined }),
    grant({ scope: "email" }),
    grant({ exp: 1 }),
    grant({ iss: origin }),
  ])
    assert.equal((await fetch(url, { headers: auth(token) })).status, 401);
  assert.equal(
    (
      await fetch(url, {
        headers: { ...auth(grant()), Origin: "https://invalid.example.org" },
      })
    ).status,
    403,
  );
  const cors = await fetch(url, {
    method: "OPTIONS",
    headers: {
      origin: "https://chatgpt.com",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,mcp-method",
    },
  });
  assert.equal(cors.status, 204);
  assert.equal(
    cors.headers.get("access-control-allow-origin"),
    "https://chatgpt.com",
  );
  console.log(
    "OAuth discovery, access token type, scope, audience and origin checks passed",
  );
  const modern = await connect(grant());
  const created = await signed("POST", {
    name: "Inspector",
    scopes: ["read", "write", "export"],
  });
  assert.equal(created.status, 201);
  const { id, token } = await created.json();
  const listing = await (await signed()).json();
  assert.equal(listing.url, url);
  assert(!JSON.stringify(listing).includes(token));
  assert(
    !JSON.stringify(db.prepare("SELECT * FROM mcp_credentials").all()).includes(
      token,
    ),
  );
  assert.equal((await signed("GET", undefined, token)).status, 401);
  const old = await connect(token, true);
  assert(
    (await old.callTool({ name: "get_usage", arguments: {} }))
      .structuredContent,
  );
  console.log(
    "MCP discovery and all nine schemas passed on",
    "2026-07-28",
    "and the v1 SDK",
  );
  const [r] = (await modern.listResources()).resources;
  const resource = (await modern.readResource({ uri: r.uri })).contents[0];
  assert.equal(resource.mimeType, "text/html;profile=mcp-app");
  assert.match(resource.text, /Reset view/);
  const progress = [];
  const input = {
    prompt: "Angle cleat",
    detail: "draft",
    seed: 37,
    requestKey: "first",
  };
  const pending = (
    await call(modern, "generate_model", input, {
      onprogress: (e) => progress.push(e.progress),
    })
  ).structuredContent;
  assert(pending.jobId && pending.projectId);
  assert.equal(pending.status, "running");
  assert(progress.length > 0);
  assert.equal(
    (await call(modern, "generate_model", input)).structuredContent.jobId,
    pending.jobId,
  );
  const generation = await poll(modern, pending);
  assert.equal(seed, 37);
  const projectId = pending.projectId;
  const summary = (await call(modern, "list_projects")).structuredContent
    .projects[0];
  assert.equal(summary.projectId, projectId);
  assert.equal(summary.triangles, generation.triangles);
  assert.equal(summary.parameters[0].name, "rise");
  assert.equal(
    (await fetch(summary.previewUrl)).headers.get("content-type"),
    "image/png",
  );
  const project = await call(modern, "get_project", { projectId });
  assert(project.structuredContent.triangles > 0);
  assert(project._meta.model.startsWith("Z2xU"));
  assert.equal(project.structuredContent.versionId, generation.versionId);
  const preview = await fetch(project.structuredContent.previewUrl);
  assert.equal(preview.headers.get("content-type"), "image/png");
  const changed = (
    await call(modern, "set_parameters", {
      projectId,
      parameters: { rise: 51 },
    })
  ).structuredContent;
  assert.equal(changed.parameters[0].value, 51);
  assert.equal(
    (
      await call(modern, "set_parameters", {
        projectId,
        parameters: { rise: 51 },
      })
    ).structuredContent.versionId,
    changed.versionId,
  );
  assert(
    (
      await modern.callTool({
        name: "set_parameters",
        arguments: { projectId, parameters: { rise: 150 } },
      })
    ).isError,
  );
  const edit = await poll(
    modern,
    (
      await call(modern, "edit_model", {
        projectId,
        instruction: "Set rise to 56 mm",
      })
    ).structuredContent,
  );
  assert.equal(edit.parameters[0].value, 56);
  const png = await call(modern, "render_preview", {
    projectId,
    view: "front",
  });
  assert.equal(png.content[0].mimeType, "image/png");
  assert(png.content[0].data.startsWith("iVBOR"));
  const usage = (await call(modern, "get_usage")).structuredContent;
  assert(usage.dailyRemaining < 0.25 && usage.monthlyRemaining < 3);
  assert.equal(
    usage.dailyRemaining,
    (
      await (
        await fetch(base + "/api/usage", { headers: auth(session) })
      ).json()
    ).dailyRemaining,
  );
  console.log(
    "Generation, progress, jobs, projects, parameters, editing, rendering and shared metering passed",
  );
  for (const format of [
    "glb",
    "stl",
    "step",
    "3mf",
    "obj",
    "game-package",
    "terrain-package",
  ]) {
    const landscape = format === "terrain-package";
    const model = landscape
      ? (
          await poll(
            modern,
            (
              await call(modern, "generate_model", {
                prompt: "Island",
                kind: "landscape",
                detail: "draft",
              })
            ).structuredContent,
          )
        ).projectId
      : projectId;
    const args = {
      projectId: model,
      format,
      ...(format.includes("package")
        ? { preset: "game", options: { resolution: 513 } }
        : {}),
    };
    const data = await poll(
      modern,
      (await call(modern, "export_model", args)).structuredContent,
    );
    const remaining = Date.parse(data.expiresAt) - Date.now();
    assert(remaining > 880000 && remaining <= 900000);
    const f = await fetch(data.url);
    assert.equal(f.status, 200);
    const bytes = Buffer.from(await f.arrayBuffer());
    assert(bytes.length > 80);
    if (format === "game-package")
      assert.equal(bytes.toString("ascii", 0, 4), "glTF");
    if (landscape) assert.equal(bytes.toString("ascii", 0, 2), "PK");
    assert.equal(
      (
        await fetch(
          data.url.slice(0, -1) + (data.url.endsWith("a") ? "b" : "a"),
        )
      ).status,
      404,
    );
    const now = Date.now;
    try {
      Date.now = () => now() + 901000;
      assert.equal((await fetch(data.url)).status, 404);
    } finally {
      Date.now = now;
    }
    console.log(format, bytes.length, "bytes, expiry and integrity passed");
  }
  const other = await connect(grant({ sub: "user_else" }));
  for (const [name, args] of [
    ["get_project", { projectId }],
    ["get_job", { jobId: pending.jobId }],
  ]) {
    assert((await other.callTool({ name, arguments: args })).isError);
  }
  assert.equal(
    (await signed("DELETE", undefined, issuer.token("user_else"), "/" + id))
      .status,
    404,
  );
  const limited = await (
    await signed("POST", { name: "Read", scopes: ["read"] })
  ).json();
  const reader = await connect(limited.token);
  assert(
    (await reader.callTool({ name: "generate_model", arguments: input }))
      .isError,
  );
  assert(
    (
      await reader.callTool({
        name: "export_model",
        arguments: { projectId, format: "glb" },
      })
    ).isError,
  );
  assert(!(await call(reader, "get_project", { projectId }))._meta?.model);
  assert.equal(
    (await signed("DELETE", undefined, session, "/" + id)).status,
    204,
  );
  assert.equal((await fetch(url, { headers: auth(token) })).status, 401);
  const before = c.DAILY_USD;
  for (const field of ["DAILY_USD", "MONTHLY_USD", "GENERATIONS_PER_HOUR"]) {
    const saved = c[field];
    c[field] = 0;
    const denied = await modern.callTool({
      name: "generate_model",
      arguments: { prompt: "test budget" },
    });
    assert(denied.isError);
    assert.match(denied.content[0].text, /budget|Rate limit/);
    c[field] = saved;
  }
  assert.equal(c.DAILY_USD, before);
  c.REQUESTS_PER_MINUTE = 1;
  assert.equal((await fetch(url, { headers: auth(grant()) })).status, 429);
  const events = db.prepare("SELECT * FROM mcp_audit").all();
  assert(!JSON.stringify(events).includes(token));
  assert(
    tools.every((name) =>
      events.some((e) => e.action === name && e.outcome === "ok"),
    ),
  );
  assert.equal(count.size, 9);
  console.log(
    "9/9 tools passed, including cross-account isolation, token revocation, scope, usage caps, rate limits and audit",
  );
} finally {
  await Promise.allSettled(clients.map((c) => c.close()));
  await app.close();
  db.close();
  globalThis.fetch = original;
  rmSync(dir, { recursive: true, force: true });
}
