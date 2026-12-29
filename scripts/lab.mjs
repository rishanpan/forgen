import { randomBytes } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const random = () => randomBytes(32).toString("hex");
// Prompts stay fixed across runs. The reference IDs are used only by offline checks.
export const cases = [
  [
    "model",
    "rangefinder",
    "A compact rangefinder camera with a stepped lens barrel and raised viewfinder.",
  ],
  [
    "model",
    "survey-drone",
    "A four-rotor survey drone with a rigid body and individual propellers.",
  ],
  ["model", "desk-clock", "A desk clock with a legible dial and two hands."],
  [
    "model",
    "studio-speaker",
    "A rectangular monitor speaker with two inset drivers.",
  ],
  [
    "model",
    "harbor-tug",
    "A small harbor tug with a pilothouse on a raised deck.",
  ],
  [
    "space",
    "reading-nook",
    "A quiet reading alcove with seating, books and a floor lamp.",
  ],
  [
    "space",
    "gallery-hall",
    "An exhibition room with framed work and plinths for sculpture.",
  ],
  [
    "space",
    "kitchen-bay",
    "A fitted kitchen corner with cabinets and a work surface.",
  ],
  [
    "space",
    "hill-pavilion",
    "An open hilltop pavilion with a roof supported on columns.",
  ],
  [
    "space",
    "canal-crossing",
    "An urban canal scene with a bridge joining its banks.",
  ],
  [
    "landscape",
    "basalt-shore",
    "A rugged shoreline with dark basalt formations along the water.",
  ],
  [
    "landscape",
    "volcanic-cay",
    "A volcanic island with a distinct caldera surrounded by sea.",
  ],
  [
    "landscape",
    "alpine-spine",
    "A mountain ridge rising over trees on the lower slopes.",
  ],
  [
    "landscape",
    "snow-pass",
    "A snowy mountain pass with contrasting exposed rock.",
  ],
  [
    "landscape",
    "dune-field",
    "Windswept desert dunes with offset ridges of sand.",
  ],
  [
    "engineering",
    "six-lug-flange",
    "A circular flange with six equally spaced clearance holes and central bore.",
  ],
  [
    "engineering",
    "spur-pinion",
    "A steel spur pinion with a concentric shaft bore.",
  ],
  [
    "engineering",
    "angle-cleat",
    "A right-angle mounting bracket with through holes in each leg.",
  ],
  [
    "engineering",
    "heat-sink",
    "A machined aluminum heat sink with parallel cooling fins.",
  ],
  [
    "engineering",
    "sleeve-bearing",
    "A hollow bronze sleeve bearing with a retaining flange.",
  ],
].map(([category, id, prompt]) => ({ category, id, prompt }));
export function installFixtures() {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url) !== "https://openrouter.ai/api/v1/chat/completions")
      return original(url, init);
    const [prompt, next] = JSON.parse(
      init.body,
    ).messages[1].content[0].text.split("\n");
    const sample = cases.find((x) => x.prompt === prompt);
    if (!sample) throw Error("Unknown evaluation case");
    const { script } = JSON.parse(
      readFileSync("packages/library/entries/" + sample.id + ".json", "utf8"),
    );
    const result = next.startsWith("Inspect the last image")
      ? { approved: true, edits: [] }
      : { script };
    return Response.json({
      choices: [{ message: { content: JSON.stringify(result) } }],
      usage: {
        cost: 0.00043541616,
        prompt_tokens: 1000,
        completion_tokens: 2000,
      },
    });
  };
  return () => {
    globalThis.fetch = original;
  };
}
export function report(name, data) {
  mkdirSync("reports", { recursive: true });
  writeFileSync(
    "reports/" + name + ".json",
    JSON.stringify(data, null, 2) + "\n",
    { mode: 0o600 },
  );
}
export async function client(send) {
  const credentials = {
    email: random().slice(0, 24) + "@example.org",
    password: random(),
  };
  let headers = { origin: "https://forgen-studio.netlify.app" };
  async function request(url, payload) {
    const res = await send({
      url,
      payload,
      headers,
      method: payload ? "POST" : "GET",
    });
    if (res.statusCode >= 400)
      throw Error("HTTP " + res.statusCode + " for " + url.split("/").at(-1));
    return res;
  }
  const reg = await request("/api/auth/register", credentials);
  headers = {
    ...headers,
    cookie: reg.headers["set-cookie"].split(";")[0],
    "x-csrf-token": reg.json().csrf,
  };
  const api = async (...args) => (await request(...args)).json();
  return {
    usage: () => api("/api/usage"),
    async generate({ id, prompt }) {
      const path =
        "/api/projects/" + (await api("/api/projects", { name: id })).id;
      const run = await request(path + "/generate", { prompt });
      const events = run.body
        .split("\n")
        .filter((s) => s.startsWith("data: "))
        .map((s) => JSON.parse(s.slice(6)));
      const last = events.at(-1);
      const version = last?.version;
      return {
        path,
        success: last?.step === "done" && !!version,
        watertight: version?.stats.watertight ?? null,
        iterations: Math.max(0, ...events.map((e) => e.iteration ?? 0)),
        error: last?.error,
      };
    },
    async export(path, format) {
      let job = await api(path + "/export", { format });
      const deadline = Date.now() + 90000;
      while (
        !job.download &&
        job.status !== "failed" &&
        Date.now() < deadline
      ) {
        await delay(150);
        job = await api(path + "/exports/" + job.id);
      }
      if (!job.download) throw Error("Export failed or timed out: " + format);
      const result = await request(job.download);
      if (!result.rawPayload.length) throw Error("Empty export");
      return { format, bytes: result.rawPayload.length };
    },
  };
}
export async function lab(live, run) {
  const { config } = await import("../dist/config.js");
  const { createServer } = await import("../dist/server.js");
  const root = mkdtempSync(join(tmpdir(), "forgen-lab-"));
  let app, restore;
  try {
    const env = live
      ? Object.fromEntries(
          [
            "OPENROUTER_API_KEY",
            "LLM_MODEL",
            "INPUT_USD_PER_M",
            "OUTPUT_USD_PER_M",
            "DAILY_USD",
            "MONTHLY_USD",
            "GLOBAL_DAILY_USD",
          ].map((k) => [k, process.env[k]]),
        )
      : { OPENROUTER_API_KEY: random() };
    const c = config({
      ...env,
      NODE_ENV: "test",
      DATA_DIR: root,
      SESSION_SECRET: random(),
      WEB_ORIGIN: "https://forgen-studio.netlify.app",
      GENERATIONS_PER_HOUR: String(cases.length),
      REQUESTS_PER_MINUTE: "2000",
    });
    if (!live) restore = installFixtures();
    app = await createServer(c);
    await app.ready();
    if ((await app.inject("/readyz")).statusCode !== 200)
      throw Error("Readiness failed");
    await run(() => client((options) => app.inject(options)), c);
  } finally {
    restore?.();
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
}
