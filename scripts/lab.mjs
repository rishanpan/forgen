import { suites, entryFor } from "./suites.mjs";
import { fixture } from "./fixtures.mjs";
import { localIssuer, localUser } from "./local-issuer.mjs";
export const issuer = localIssuer();
import { randomBytes } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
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
    const text = JSON.parse(init.body).messages[1].content[0].text;
    const prompt = text.split("\n")[0].replace(/^Instruction: /, "");
    const sample = [...cases, ...Object.values(suites).flat()].find(
      (x) => x.prompt === prompt,
    );
    if (!sample) throw Error("Unknown evaluation case");
    const landscapes = {
      "basalt-shore": "tidal-island",
      "volcanic-cay": "caldera-lake",
      "alpine-spine": "cirque",
      "snow-pass": "red-gorge",
      "dune-field": "red-gorge",
    };
    const entry = sample.base ?? entryFor(landscapes[sample.id] ?? sample.id);
    if (sample.id === "dune-field")
      entry.script = entry.script
        .replace('shape="canyon"', 'shape="dunes"')
        .replace("river=1", "river=0");
    if (sample.id === "snow-pass")
      entry.script = entry.script
        .replace('shape="canyon"', 'shape="valley"')
        .replace('palette="desert"', 'palette="tundra"');
    const finder = sample.id === "telescope";
    const result = sample.base
      ? text.includes("Inspect the last image")
        ? { approved: true, missing: [], edits: [] }
        : {
            parameters: { [sample.name]: sample.value },
            checks: finder ? [{ type: "part", name: "finder" }] : [],
            edits: finder
              ? [
                  {
                    line: 4,
                    remove: 0,
                    text: "finder = cyl(4,45) | rot(0,90,0) | move(12,0,24)",
                  },
                ]
              : [],
          }
      : fixture(text, entry);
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
export async function client(send, subject = "user_" + random().slice(0, 24)) {
  async function request(url, payload) {
    const res = await send({
      url,
      payload,
      headers: {
        origin: "https://forgen-studio.netlify.app",
        authorization: "Bearer " + issuer.token(subject),
      },
      method: payload ? "POST" : "GET",
    });
    if (res.statusCode >= 400)
      throw Error("HTTP " + res.statusCode + " for " + url.split("/").at(-1));
    return res;
  }
  const api = async (...args) => (await request(...args)).json();
  return {
    usage: () => api("/api/usage"),
    async capture(version, id) {
      const folder = "reports/realism";
      mkdirSync(folder, { recursive: true });
      const png = (await request(version.preview)).rawPayload;
      const mesh = (await request(version.glb)).rawPayload;
      const doc = JSON.parse(
        mesh.toString("utf8", 20, 20 + mesh.readUInt32LE(12)),
      );
      writeFileSync(join(folder, id + ".png"), png);
      writeFileSync(join(folder, id + ".glb"), mesh);
      const mapped =
        doc.materials?.filter(
          (m) =>
            m.normalTexture &&
            m.occlusionTexture &&
            m.pbrMetallicRoughness?.metallicRoughnessTexture,
        ).length ?? 0;
      const valid = Object.values(version.metadata.inspection.parts).every(
        (p) =>
          p.watertight &&
          !p.boundary_edges &&
          !p.non_manifold_edges &&
          p.volume > 0,
      );
      const checks = {
        closed: valid,
        rendered: png.readUInt32BE(0) === 0x89504e47,
        editable: version.metadata.parameters.length > 0,
        pbr: mapped > 0,
        withinBudget: version.stats.tris <= 500000,
      };
      return {
        checks,
        score: 20 * Object.values(checks).filter(Boolean).length,
        mappedMaterials: mapped,
        meetsDensityTarget: version.stats.tris >= 150000,
      };
    },
    async saveLandscape(script) {
      const path =
        "/api/projects/" +
        (await api("/api/projects", { name: "Terrain export" })).id;
      await api(path + "/versions", {
        script,
        units: "m",
        kind: "landscape",
        detail: "draft",
      });
      return path;
    },
    async generate(
      { id, prompt, category, base, name, value },
      detail = "standard",
      budget,
    ) {
      const path =
        "/api/projects/" + (await api("/api/projects", { name: id })).id;
      if (base)
        await api(path + "/versions", {
          script: base.script,
          units: base.units,
          detail,
          kind: category,
        });
      const run = base
        ? await request(path + "/edit", {
            instruction: prompt,
            runId: crypto.randomUUID(),
            budget,
          })
        : await request(path + "/generate", {
            prompt,
            kind: category,
            detail,
            budget,
          });
      const events = run.body
        .split("\n")
        .filter((s) => s.startsWith("data: "))
        .map((s) => JSON.parse(s.slice(6)));
      const last = events.at(-1);
      const version = last?.proposal
        ? await api(path + "/proposals/" + last.proposal.id + "/accept", {})
        : last?.version;
      const changes = base
        ? [
            {
              label: name + " = " + value,
              applied:
                version?.metadata.parameters.some(
                  (p) => p.name === name && p.value === value,
                ) ?? false,
            },
            ...(id === "telescope"
              ? [
                  {
                    label: "Finder on top",
                    applied:
                      !!version?.metadata.inspection?.parts.finder &&
                      version.stats.size[2] > 40,
                  },
                ]
              : []),
          ]
        : undefined;
      return {
        path,
        changes,
        version,
        triangles: version?.stats.tris,
        parts: version?.stats.parts,
        stages: events.map((e) => e.step),
        dropped: events.filter((e) => e.step === "pass dropped").length,
        success:
          (changes?.every((c) => c.applied) ?? true) &&
          last?.step === "done" &&
          !!version,
        watertight: version?.stats.watertight ?? null,
        iterations: Math.max(0, ...events.map((e) => e.iteration ?? 0)),
        error: last?.error,
      };
    },
    async export(path, format, game) {
      let job = await api(path + "/export", { format, game });
      const deadline = Date.now() + (game ? 240000 : 90000);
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
      const checks = game
        ? await (
            await import("./validate-game.mjs")
          ).validateGame(result.rawPayload, format, game.budget)
        : {};
      return { format, bytes: result.rawPayload.length, ...checks };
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
            "CRITIQUE_MODEL",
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
      ...issuer.env,
      WEB_ORIGIN: "https://forgen-studio.netlify.app",
      GENERATIONS_PER_HOUR: "100",
      REQUESTS_PER_MINUTE: "2000",
    });
    if (!live) restore = installFixtures();
    app = await createServer(c, undefined, localUser);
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
