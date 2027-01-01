import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { fixture } from "./fixtures.mjs";
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { readdirSync } from "node:fs";
import { client, cases, issuer } from "./lab.mjs";

const tmp = mkdtempSync(join(tmpdir(), "forgen-check-"));
const read = (path) => readFileSync(join(tmp, path), "utf8");
let child;
try {
  cpSync("release", tmp, { recursive: true });
  const origin = "https://api.example.com";
  for (const path of readdirSync(join(tmp, "frontend/dist/assets"), {
    recursive: true,
  })) {
    if (String(path).endsWith(".js"))
      assert.ok(
        !/forgen\.e2e\.account|__forgen_test_token|localIssuer/.test(
          read("frontend/dist/assets/" + path),
        ),
        "Test identity code in " + path,
      );
  }
  const publicKey =
    "pk_test_" + Buffer.from("identity.example.org$").toString("base64url");
  const configure = (url, key = publicKey, site = "") =>
    execFileSync(process.execPath, ["configure.mjs"], {
      cwd: tmp,
      env: {
        VITE_API_URL: url,
        VITE_CLERK_PUBLISHABLE_KEY: key,
        VITE_SITE_URL: site,
      },
      stdio: "pipe",
    });
  assert.throws(() => configure("http://api.example.com"));
  assert.throws(() => configure(origin + "/path"));
  assert.throws(() => configure(origin, ""));
  assert.throws(() => configure(origin, "pk_live_invalid"));
  assert.throws(() => configure(origin, publicKey, "http://bad.example.org"));
  configure("https://old.example.org", publicKey, "https://studio.example.org");
  assert.ok(
    read("frontend/dist/index.html").includes("https://studio.example.org/"),
  );
  configure(origin);
  configure(origin);
  const policy = read("frontend/dist/_headers");
  assert.ok(!policy.includes("old.example.org"));
  assert.equal(policy.split("https://identity.example.org").length, 4);
  assert.match(policy, /img-src [^;]*https:\/\/img.clerk.com/);
  assert.match(policy, /script-src [^;]*challenges.cloudflare.com/);
  assert.doesNotMatch(policy, /script-src [^;]*(?:unsafe-inline|https:\/\/\*)/);
  assert.ok(read("frontend/dist/index.html").includes(publicKey));
  assert.ok(
    read("frontend/dist/index.html").includes(
      "https://forgen-studio.netlify.app/",
    ),
  );
  assert.ok(
    read("frontend/dist/index.html").includes('content="' + origin + '"'),
  );
  assert.equal(read("frontend/dist/_headers").split(origin).length, 3);
  assert.match(read("frontend/dist/_redirects"), /index.html 200/);
  assert.ok(
    read("frontend/dist/_redirects").startsWith(
      "/api/* " + origin + "/api/:splat 200!\n",
    ),
  );
  assert.ok(!read("frontend/dist/_redirects").includes("old.example.org"));
  assert.ok(read("frontend/dist/netlify.toml").includes('publish = "."'));
  const listener = createServer();
  listener.listen(0, "localhost");
  await once(listener, "listening");
  const port = listener.address().port;
  listener.close();
  await once(listener, "close");
  const url = "http://localhost:" + port;
  const sample = JSON.parse(
    readFileSync("packages/library/entries/angle-cleat.json", "utf8"),
  );
  // Load only a transport fixture in the isolated child. No application imports from the checkout.
  writeFileSync(
    join(tmp, "transport.mjs"),
    `
 globalThis.fetch=async(url,options)=>{
 if(String(url)!=="https://openrouter.ai/api/v1/chat/completions") throw Error("Unexpected transport");
 const payload=(${fixture.toString()})(JSON.parse(options.body).messages[1].content[0].text,${JSON.stringify(sample)});
 return Response.json({choices:[{message:{content:JSON.stringify(payload)}}],usage:{cost:0.00043541616,prompt_tokens:1000,completion_tokens:2000}});
 };`,
  );
  const secret = () => randomBytes(40).toString("hex");
  child = spawn(
    process.execPath,
    ["--import", "../transport.mjs", "dist/index.js"],
    {
      cwd: join(tmp, "backend"),
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        PORT: String(port),
        PUBLIC_API_URL: "https://localhost:" + port,
        DATA_DIR: join(tmp, "data"),
        WEB_ORIGIN: "https://forgen-studio.netlify.app",
        ...issuer.env,
        OPENROUTER_API_KEY: secret(),
      },
    },
  );
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw Error("Bundle exited during startup");
    if ((await fetch(url + "/readyz").catch(() => null))?.ok) break;
    await delay(100);
  }
  assert.equal((await fetch(url + "/healthz")).status, 200);
  const matches = await (
    await fetch(url + "/api/library?q=rangefinder")
  ).json();
  assert.equal(matches[0].id, "rangefinder");
  assert.equal((await fetch(url + "/readyz")).status, 200);
  const cors = await fetch(url + "/api/projects", {
    method: "OPTIONS",
    headers: {
      Origin: "https://forgen-studio.netlify.app",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  assert.equal(cors.status, 204);
  assert.equal(
    cors.headers.get("access-control-allow-origin"),
    "https://forgen-studio.netlify.app",
  );
  assert.equal(cors.headers.get("access-control-allow-credentials"), null);
  assert.match(
    cors.headers.get("access-control-allow-headers"),
    /authorization/i,
  );
  assert.equal((await fetch(url + "/api/projects")).status, 401);
  const db = new DatabaseSync(join(tmp, "data", "forgen.db"));
  try {
    db.prepare("INSERT INTO users(id,email,clerk_id) VALUES(?,?,?)").run(
      crypto.randomUUID(),
      "bundle@example.org",
      "user_bundle",
    );
  } finally {
    db.close();
  }
  const user = await client(async ({ url: path, payload, method, headers }) => {
    const res = await fetch(url + path, {
      method,
      headers: payload
        ? { ...headers, "content-type": "application/json" }
        : headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90000),
    });
    assert.equal(res.headers.get("set-cookie"), null);
    const rawPayload = Buffer.from(await res.arrayBuffer()),
      body = rawPayload.toString();
    return {
      statusCode: res.status,
      headers: Object.fromEntries(res.headers),
      body,
      rawPayload,
      json: () => JSON.parse(body),
    };
  }, "user_bundle");
  const resource = "https://localhost:" + port + "/mcp";
  const endpoint = url + "/mcp";
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal(
    (await (await fetch(url + "/.well-known/oauth-protected-resource")).json())
      .resource,
    resource,
  );
  const mcp = new Client(
    { name: "bundle-check", version: "0.2.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  try {
    const token = issuer.token(
      "user_bundle",
      { aud: resource, scp: ["profile"], sid: undefined, azp: undefined },
      "at+jwt",
    );
    await mcp.connect(
      new StreamableHTTPClientTransport(new URL(endpoint), {
        requestInit: { headers: { authorization: "Bearer " + token } },
      }),
    );
    assert.equal(mcp.getNegotiatedProtocolVersion(), "2026-07-28");
    assert.equal((await mcp.listTools()).tools.length, 9);
    const viewer = (await mcp.listResources()).resources[0];
    assert.match(
      (await mcp.readResource({ uri: viewer.uri })).contents[0].text,
      /Reset view/,
    );
    assert(
      (await mcp.callTool({ name: "get_usage", arguments: {} }))
        .structuredContent.dailyRemaining > 0,
    );
    console.log("Packaged Streamable HTTP, OAuth, tools and widget passed");
  } finally {
    await mcp.close();
  }
  const model = await user.generate(cases.find((t) => t.id === "angle-cleat"));
  assert.equal(model.success, true, model.error);
  assert.equal(model.watertight, true);
  for (const format of [
    "glb",
    "gltf",
    "stl",
    "obj",
    "3mf",
    "step",
    "ply",
    "usdz",
    "svg",
    "png",
  ]) {
    const file = await user.export(model.path, format);
    console.log(format, file.bytes);
  }
  const game = await user.export(model.path, "glb", {
    budget: 5000,
    pivot: "center",
  });
  assert.equal(game.validated, 1);
  const world = await user.saveLandscape(
    'units("m")\nlandscape(size=80,height=14,shape="archipelago",sea=3,seed=7,river=0.6)',
  );
  const terrain = await user.export(world, "zip", { resolution: 513 });
  assert.equal(terrain.validated, 4);
  console.log(
    "Game GLB and terrain package validated",
    game.bytes,
    terrain.bytes,
  );
  console.log("Isolated deployment checks passed");
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exit = once(child, "exit");
    child.kill("SIGTERM");
    const timeout = setTimeout(() => child.kill("SIGKILL"), 10000);
    await exit;
    clearTimeout(timeout);
  }
  rmSync(tmp, { recursive: true, force: true });
}
