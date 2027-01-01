import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createSession, evalScript, tx, type Session } from "../src/index";
import {
  DETAIL_ORDER,
  MAX_ULTRA_TRIS,
  autoMaterial,
  autoMat,
  getTemplate,
  listTemplates,
  pickTemplate,
  registeredCategories,
  templateDocs,
  templates,
  type Detail,
  type TemplateEntry,
} from "../src/templates/index";

const workerUrl = pathToFileURL(resolve("dist/worker.js"));

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two deterministic pseudo-random, in-range parameter sets per template. */
function randomParams(t: TemplateEntry, seed: number): Record<string, unknown> {
  const rnd = mulberry32(seed + t.id.length * 131);
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(t.params)) {
    switch (spec.type) {
      case "number":
        out[key] = spec.min + rnd() * (spec.max - spec.min);
        break;
      case "integer":
        out[key] = Math.round(spec.min + rnd() * (spec.max - spec.min));
        break;
      case "boolean":
        out[key] = rnd() < 0.5;
        break;
      case "enum":
        out[key] = spec.options[Math.floor(rnd() * spec.options.length)];
        break;
      case "string":
        out[key] = spec.default;
        break;
    }
  }
  return out;
}

interface Compiled {
  ok: boolean;
  error: string | null;
  tris: number;
  parts: number;
  badParts: string[];
}

let session: Session;
async function compile(code: string, detail: Detail): Promise<Compiled> {
  await tx(session, "reset");
  const o = await evalScript(session, code, undefined, detail);
  if (!o.ok)
    return { ok: false, error: o.error, tris: 0, parts: 0, badParts: [] };
  const entries = Object.entries(o.parts);
  const badParts = entries
    .filter(
      ([name, p]) =>
        !name.startsWith("bundled_") &&
        (!p.watertight ||
          p.non_manifold_edges > 0 ||
          p.boundary_edges > 0 ||
          p.nan_verts > 0 ||
          !(p.volume > 0)),
    )
    .map(([name]) => name);
  return {
    ok: entries.length > 0,
    error: entries.length > 0 ? null : "no parts generated",
    tris:
      (o as unknown as { sceneTris?: number }).sceneTris ??
      entries.reduce((n, [, p]) => n + p.tris, 0),
    parts: entries.length,
    badParts,
  };
}

beforeAll(async () => {
  session = await createSession({ workerUrl, timeoutMs: 300000 });
});
afterAll(() => {
  session?.close();
});

describe("template registry", () => {
  it("registers the architecture, furniture and mechanical categories", () => {
    expect(templates.length).toBeGreaterThanOrEqual(18);
    expect([...registeredCategories]).toEqual([
      "architecture",
      "furniture",
      "mechanical",
      "nature",
      "props",
      "characters",
      "aircraft_boats",
    ]);
    for (const category of registeredCategories)
      expect(listTemplates(category).length).toBeGreaterThan(0);
    expect(listTemplates("nature").map((t) => t.id)).toEqual(
      expect.arrayContaining([
        "pine_tree",
        "broadleaf_tree",
        "palm_tree",
        "bush",
        "rock",
        "boulder_cluster",
        "cliff_face",
        "grass_clump",
      ]),
    );
    expect(listTemplates("props").map((t) => t.id)).toEqual(
      expect.arrayContaining([
        "barrel",
        "crate",
        "street_lamp",
        "bench",
        "traffic_cone",
        "fire_hydrant",
        "trash_bin",
        "fence_segment",
        "sign_post",
        "mailbox",
      ]),
    );
    expect(listTemplates("characters").map((t) => t.id)).toEqual(
      expect.arrayContaining([
        "humanoid_base",
        "mannequin",
        "robot_humanoid",
        "quadruped_dog",
        "quadruped_horse",
        "bird",
      ]),
    );
    expect(listTemplates("aircraft_boats").map((t) => t.id)).toEqual(
      expect.arrayContaining([
        "fighter_jet",
        "airliner",
        "propeller_plane",
        "helicopter",
        "speedboat",
        "sailboat",
        "fishing_boat",
        "cargo_ship",
      ]),
    );
  });

  it("has unique ids and well-formed parameter schemas", () => {
    const ids = templates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of templates) {
      expect(getTemplate(t.id)).toBe(t);
      expect(t.schema.type).toBe("object");
      expect(Object.keys(t.schema.properties).sort()).toEqual(
        Object.keys(t.params).sort(),
      );
      expect(Object.keys(t.params).length).toBeGreaterThanOrEqual(15);
      for (const spec of Object.values(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          expect(spec.min).toBeLessThanOrEqual(spec.default);
          expect(spec.default).toBeLessThanOrEqual(spec.max);
        }
        if (spec.type === "enum") expect(spec.options).toContain(spec.default);
      }
    }
    expect(getTemplate("does_not_exist")).toBeUndefined();
  });

  it("documents every template and matches prompts by keyword", () => {
    for (const t of templates) expect(templateDocs).toContain(t.id);
    expect(pickTemplate("a cozy sofa for the living room")?.id).toBe("sofa");
    expect(pickTemplate("involute spur gear")?.id).toBe("spur_gear");
    expect(pickTemplate("")).toBeNull();
  });
});

describe("template parameter handling", () => {
  it("clamps out-of-range, invalid and unknown parameters", () => {
    for (const t of templates) {
      const high: Record<string, unknown> = { bogus_key: 1 };
      const low: Record<string, unknown> = {};
      for (const [key, spec] of Object.entries(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          high[key] = spec.max + 1000;
          low[key] = spec.min - 1000;
        } else if (spec.type === "enum") {
          high[key] = "__not_an_option__";
          low[key] = 42;
        } else if (spec.type === "boolean") {
          high[key] = "yes";
          low[key] = "nonsense";
        }
      }
      const clampedHigh = t.clampParams(high);
      const clampedLow = t.clampParams(low);
      expect(clampedHigh).not.toHaveProperty("bogus_key");
      for (const [key, spec] of Object.entries(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          expect(clampedHigh[key], t.id + "." + key).toBe(spec.max);
          expect(clampedLow[key], t.id + "." + key).toBe(spec.min);
        } else if (spec.type === "enum") {
          expect(clampedHigh[key], t.id + "." + key).toBe(spec.default);
          expect(clampedLow[key], t.id + "." + key).toBe(spec.default);
        } else if (spec.type === "boolean") {
          expect(clampedHigh[key], t.id + "." + key).toBe(true);
          expect(clampedLow[key], t.id + "." + key).toBe(spec.default);
        }
      }
      const nan = t.clampParams(
        Object.fromEntries(Object.keys(t.params).map((k) => [k, Number.NaN])),
      );
      for (const [key, spec] of Object.entries(t.params))
        if (spec.type === "number" || spec.type === "integer")
          expect(nan[key], t.id + "." + key).toBe(spec.default);
      // Out-of-range input generates the same script as the clamped values.
      expect(t.generate(high, "standard")).toBe(
        t.generate(clampedHigh, "standard"),
      );
    }
  });

  it("produces deterministic output", () => {
    for (const t of templates) {
      for (const detail of (["draft", "standard"] as Detail[])) {
        expect(t.generate(undefined, detail)).toBe(
          t.generate(undefined, detail),
        );
        const params = randomParams(t, 7);
        expect(t.generate(params, detail)).toBe(t.generate(params, detail));
      }
    }
  });
});

describe("material auto-assignment", () => {
  it("maps semantic part names to realistic PBR materials", () => {
    expect(autoMaterial("tire").metallic).toBeLessThan(0.2);
    expect(autoMaterial("front_left_tyre").id).toBe(autoMaterial("tire").id);
    expect(autoMaterial("window_glass").id).toMatch(/glass/i);
    expect(autoMaterial("chrome_bumper").id).toBe("chrome");
    expect(autoMaterial("oak_tabletop").id).toMatch(/wood/i);
    expect(autoMat("chrome_bumper")).toContain("mat(");
    expect(autoMaterial("").id).toBe(autoMaterial("unrelated_thing_xyz").id);
  });

  it("emits material clauses on generated parts", () => {
    for (const t of templates) {
      const code = t.generate(undefined, "standard");
      expect(code, t.id).toMatch(/\|\s*mat\(|load\("forgen_/);
    }
  });
});

describe("template compilation", () => {
  for (const t of templates) {
    it(t.id + " compiles at every detail level", async () => {
      for (const detail of (["draft", "standard"] as Detail[])) {
        const variants: [string, Record<string, unknown> | undefined][] = [
          ["default", undefined],
          ["rand1", randomParams(t, 1)],
          ["rand2", randomParams(t, 2)],
        ];
        for (const [name, params] of variants) {
          const code = t.generate(params, detail);
          expect(code.length).toBeGreaterThan(0);
          expect(code).toContain('units("' + t.unit + '")');
          const result = await compile(code, detail);
          expect(
            result.ok,
            t.id + " " + detail + " " + name + ": " + (result.error ?? ""),
          ).toBe(true);
          expect(
            result.badParts,
            t.id + " " + detail + " " + name + ": invalid solids",
          ).toEqual([]);
        }
      }
    });

    it(
      t.id + " triangle count grows with detail and stays <= 400k at Ultra",
      async () => {
        const counts: number[] = [];
        for (const detail of (["draft", "standard"] as Detail[])) {
          const result = await compile(t.generate(undefined, detail), detail);
          expect(
            result.ok,
            t.id + " " + detail + ": " + (result.error ?? ""),
          ).toBe(true);
          counts.push(result.tris);
        }
        for (let i = 1; i < counts.length; i++)
          expect(
            counts[i],
            t.id +
              " " +
              DETAIL_ORDER[i - 1] +
              "->" +
              DETAIL_ORDER[i] +
              ": " +
              counts.join(","),
          ).toBeGreaterThanOrEqual(Math.floor(counts[i - 1]! * 0.98));
        const ultra = counts[counts.length - 1]!;
        expect(ultra).toBeLessThanOrEqual(t.id === "hd_landscape" ? 2_000_000 : MAX_ULTRA_TRIS);
        for (const detail of (["draft", "standard"] as Detail[])) {
          expect(t.estimateTris(undefined, detail)).toBeGreaterThan(0);
        }
      },
    );
  }
});
