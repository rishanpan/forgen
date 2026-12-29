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
import { client, cases } from "./lab.mjs";

const tmp = mkdtempSync(join(tmpdir(), "forgen-check-"));
const read = (path) => readFileSync(join(tmp, path), "utf8");
let child;
try {
  cpSync("release", tmp, { recursive: true });
  const origin = "https://api.example.com";
  const configure = (url) =>
    execFileSync(process.execPath, ["configure.mjs"], {
      cwd: tmp,
      env: { VITE_API_URL: url },
      stdio: "pipe",
    });
  assert.throws(() => configure("http://api.example.com"));
  assert.throws(() => configure(origin + "/path"));
  configure(origin);
  configure(origin);
  assert.ok(
    read("frontend/dist/index.html").includes('content="' + origin + '"'),
  );
  assert.equal(read("frontend/dist/_headers").split(origin).length, 3);
  assert.match(read("frontend/dist/_redirects"), /index.html 200/);
  const listener = createServer();
  listener.listen(0, "localhost");
  await once(listener, "listening");
  const port = listener.address().port;
  listener.close();
  await once(listener, "close");
  const url = "http://localhost:" + port;
  const { script } = JSON.parse(
    readFileSync("packages/library/entries/angle-cleat.json", "utf8"),
  );
  // Load only a transport fixture in the isolated child. No application imports from the checkout.
  writeFileSync(
    join(tmp, "transport.mjs"),
    `
 globalThis.fetch=async(url,options)=>{
 if(String(url)!=="https://openrouter.ai/api/v1/chat/completions") throw Error("Unexpected transport");
 const payload=options.body.includes("Inspect the last image")?{approved:true,edits:[]}:{script:${JSON.stringify(script)}};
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
        DATA_DIR: join(tmp, "data"),
        WEB_ORIGIN: "https://forgen-studio.netlify.app",
        SESSION_SECRET: secret(),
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
  assert.equal((await fetch(url + "/readyz")).status, 200);
  const cors = await fetch(url + "/api/projects", {
    method: "OPTIONS",
    headers: {
      Origin: "https://forgen-studio.netlify.app",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "x-csrf-token,content-type",
    },
  });
  assert.equal(cors.status, 204);
  assert.equal(
    cors.headers.get("access-control-allow-origin"),
    "https://forgen-studio.netlify.app",
  );
  assert.equal(cors.headers.get("access-control-allow-credentials"), "true");
  const user = await client(async ({ url: path, payload, method, headers }) => {
    const res = await fetch(url + path, {
      method,
      headers: payload
        ? { ...headers, "content-type": "application/json" }
        : headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90000),
    });
    const rawPayload = Buffer.from(await res.arrayBuffer()),
      body = rawPayload.toString();
    return {
      statusCode: res.status,
      headers: Object.fromEntries(res.headers),
      body,
      rawPayload,
      json: () => JSON.parse(body),
    };
  });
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
