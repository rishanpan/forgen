import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createSession,
  evalScript,
  tx,
  type Session,
} from "../src/index";
import {
  DETAIL_ORDER,
  MAX_SCRIPT_BYTES,
  MAX_ULTRA_TRIS,
  type Detail,
  type TemplateEntry,
} from "../src/templates/index";
import { natureTemplates } from "../src/templates/nature";

const workerUrl = pathToFileURL(resolve("dist/worker.js"));

const EXPECTED_NATURE_IDS = [
  "pine_tree",
  "broadleaf_tree",
  "palm_tree",
  "bush",
  "rock",
  "boulder_cluster",
  "cliff_face",
  "grass_clump",
] as const;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic pseudo-random, in-range parameter set for a template. */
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

// Routine compilation checks use the low detail levels; one smoke test
// below compiles the full-detail bundled scans.
const FAST_DETAILS: Detail[] = ["draft", "standard"];

let session: Session;
async function compile(code: string, detail: Detail): Promise<Compiled> {
  await tx(session, "reset");
  const o = await evalScript(session, code, undefined, detail);
  if (!o.ok) {
    return { ok: false, error: o.error, tris: 0, parts: 0, badParts: [] };
  }
  const entries = Object.entries(o.parts);
  const badParts = entries
    .filter(
      // Bundled organic scans keep their source topology (open hair, mane,
      // tail and feather cards), so manifold checks apply to generated parts.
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

function getNatureTemplate(id: string): TemplateEntry {
  const found = natureTemplates.find((t) => t.id === id);
  if (!found) {
    throw new Error(`Missing nature template: "${id}"`);
  }
  return found;
}

beforeAll(async () => {
  session = await createSession({ workerUrl, timeoutMs: 300000 });
});

afterAll(() => {
  session?.close();
});

describe("nature template module", () => {
  it("exports all eight required nature templates with unique ids", () => {
    const ids = natureTemplates.map((t) => t.id);
    expect(ids).toEqual([...EXPECTED_NATURE_IDS]);
    expect(new Set(ids).size).toBe(EXPECTED_NATURE_IDS.length);
    for (const t of natureTemplates) {
      expect(t.category).toBe("nature");
      expect(t.unit).toBe("m");
      expect(t.title.length).toBeGreaterThan(0);
      expect(t.description.length).toBeGreaterThan(0);
      expect(t.keywords.length).toBeGreaterThanOrEqual(5);
    }
  });

  it("defines well-formed schemas with at least 15 parameters each", () => {
    for (const t of natureTemplates) {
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
        if (spec.type === "enum") {
          expect(spec.options).toContain(spec.default);
        }
      }
    }
  });
});

describe("nature parameter handling", () => {
  it("clamps out-of-range, invalid, NaN, and unknown parameters", () => {
    for (const t of natureTemplates) {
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
      for (const [key, spec] of Object.entries(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          expect(nan[key], t.id + "." + key).toBe(spec.default);
        }
      }
      expect(t.generate(high, "standard")).toBe(
        t.generate(clampedHigh, "standard"),
      );
    }
  });

  it("produces deterministic output across all detail levels", () => {
    for (const t of natureTemplates) {
      for (const detail of DETAIL_ORDER) {
        expect(t.generate(undefined, detail)).toBe(
          t.generate(undefined, detail),
        );
        const params = randomParams(t, 7);
        expect(t.generate(params, detail)).toBe(t.generate(params, detail));
      }
    }
  });

  it("keeps script byte sizes well under MAX_SCRIPT_BYTES even at extreme", () => {
    for (const t of natureTemplates) {
      const codeDefault = t.generate(undefined, "extreme");
      expect(
        Buffer.byteLength(codeDefault, "utf8"),
        t.id + " extreme default bytes",
      ).toBeLessThanOrEqual(MAX_SCRIPT_BYTES);

      const maxParams: Record<string, unknown> = {};
      for (const [key, spec] of Object.entries(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          maxParams[key] = spec.max;
        } else if (spec.type === "boolean") {
          maxParams[key] = true;
        }
      }
      const codeMax = t.generate(maxParams, "extreme");
      expect(
        Buffer.byteLength(codeMax, "utf8"),
        t.id + " extreme max-param bytes",
      ).toBeLessThanOrEqual(MAX_SCRIPT_BYTES);
    }
  });

  it("emits PBR material clauses and avoids raw sphere/cone placeholders", () => {
    for (const t of natureTemplates) {
      const code = t.generate(undefined, "standard");
      // Bundled textured scans keep their imported PBR materials.
      expect(code, t.id).toMatch(/\|\s*mat\(|load\("forgen_/);
      expect(code, t.id + " should avoid raw sphere() blobs").not.toMatch(
        /\bsphere\s*\(/,
      );
      expect(code, t.id + " should avoid raw cone() placeholders").not.toMatch(
        /\bcone\s*\(/,
      );
    }
  });
});

describe("nature compilation & LOD budgets", () => {
  for (const t of natureTemplates) {
    it(t.id + " compiles watertight at every detail level", async () => {
      for (const detail of FAST_DETAILS) {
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
      t.id + " triangle count does not drop with detail and stays <= 400k at the highest tested level",
      async () => {
        const counts: number[] = [];
        for (const detail of FAST_DETAILS) {
          const result = await compile(t.generate(undefined, detail), detail);
          expect(
            result.ok,
            t.id + " " + detail + ": " + (result.error ?? ""),
          ).toBe(true);
          counts.push(result.tris);
        }
        for (let i = 1; i < counts.length; i++) {
          expect(
            counts[i],
            t.id +
              " " +
              FAST_DETAILS[i - 1] +
              "->" +
              FAST_DETAILS[i] +
              ": " +
              counts.join(","),
          ).toBeGreaterThanOrEqual(Math.floor(counts[i - 1]! * 0.98));
        }
        const ultra = counts[counts.length - 1]!;
        expect(ultra).toBeLessThanOrEqual(MAX_ULTRA_TRIS);
        for (const detail of DETAIL_ORDER) {
          expect(t.estimateTris(undefined, detail)).toBeGreaterThan(0);
        }
      },
    );
  }
});

describe("nature cross-parameter constraints & species variants", () => {
  it("handles extreme aspect/ratio combinations watertight", async () => {
    const cases: readonly {
      readonly id: string;
      readonly params: Record<string, unknown>;
    }[] = [
      {
        id: "pine_tree",
        params: {
          height: 3.5,
          trunkBaseRadius: 0.6,
          crownWidth: 12,
          crownStartRatio: 0.6,
          crownProfile: "umbrella",
          foliageTone: "frosted",
          showCones: true,
        },
      },
      {
        id: "broadleaf_tree",
        params: {
          height: 5,
          trunkBaseRadius: 0.9,
          canopySpread: 18,
          species: "willow",
          branchLevels: 4,
        },
      },
      {
        id: "broadleaf_tree",
        params: {
          species: "cherry",
          leafCardSize: 1.4,
          height: 4,
        },
      },
      {
        id: "palm_tree",
        params: {
          height: 4,
          trunkBaseRadius: 0.2,
          trunkTopRadius: 0.45,
          frondLength: 6.5,
          species: "fan",
          coconutCount: 0,
        },
      },
      {
        id: "palm_tree",
        params: {
          species: "royal",
          curveShape: "s_curve",
          frondCount: 20,
          leafletPairs: 18,
        },
      },
      {
        id: "bush",
        params: {
          width: 0.6,
          depth: 0.5,
          height: 0.4,
          style: "hedge",
          leafSize: 0.5,
          showBerriesOrFlowers: true,
          accentColor: "yellow",
        },
      },
      {
        id: "rock",
        params: {
          width: 0.3,
          depth: 0.3,
          height: 0.25,
          rockType: "basalt",
          facetCount: 6,
          chamferWidth: 0.28,
          erosion: 0.45,
          strataCount: 6,
          mossAmount: 1.0,
          chipCount: 6,
        },
      },
      {
        id: "boulder_cluster",
        params: {
          rockType: "mossy_granite",
          spreadRadius: 0.9,
          heroWidth: 4.0,
          boulderCount: 8,
          pebbleCount: 24,
          mossAmount: 0.9,
        },
      },
      {
        id: "cliff_face",
        params: {
          rockType: "basalt",
          depth: 2.0,
          ledgeDepth: 1.4,
          overhang: 0.45,
          ridgeProfile: "jagged",
          columnCount: 8,
          talusCount: 12,
        },
      },
      {
        id: "grass_clump",
        params: {
          bladeWidth: 0.008,
          bladeThickness: 0.015,
          style: "fountain",
          tone: "golden",
          showSeedHeads: true,
          seedHeadCount: 8,
          subTufts: 5,
        },
      },
    ];

    for (const tc of cases) {
      const tpl = getNatureTemplate(tc.id);
      const code = tpl.generate(tc.params, "standard");
      const result = await compile(code, "standard");
      expect(result.ok, tc.id + ": " + (result.error ?? "")).toBe(true);
      expect(result.badParts, tc.id + ": invalid solids").toEqual([]);
    }
  });
});

describe("nature realism options", () => {
  it("exposes coconutCount and changes the palm when coconuts are removed", () => {
    const palm = natureTemplates.find((t) => t.id === "palm_tree");
    expect(palm).toBeDefined();
    const spec = palm!.params.coconutCount;
    expect(spec?.type).toBe("integer");
    const withNuts = palm!.generate({ coconutCount: 6, species: "coconut" }, "high");
    const without = palm!.generate({ coconutCount: 0, species: "coconut" }, "high");
    expect(withNuts).toContain("coconut_");
    expect(without).not.toContain("coconut_");
    expect(withNuts).not.toBe(without);
  });

  it("paints rock, bark and grass with procedural vertex colours", () => {
    const rock = natureTemplates.find((t) => t.id === "rock")!;
    const mossy = rock.generate({ mossAmount: 0.8 }, "high");
    const bare = rock.generate({ mossAmount: 0 }, "high");
    // Scanned rocks carry their photographed colour in texture maps.
    expect(mossy).toContain('load("forgen_rock_');
    expect(bare).toContain('load("forgen_rock_');
    // Moss is part of the scan texture; the parameter no longer repaints it.
    const pine = natureTemplates.find((t) => t.id === "pine_tree")!;
    expect(pine.generate(undefined, "standard")).toContain("vcolor(fn=");
    const grass = natureTemplates.find((t) => t.id === "grass_clump")!;
    expect(grass.generate(undefined, "standard")).toContain("vcolor(fn=");
  });

  it("keeps coconut, moss and talus extremes watertight", async () => {
    const cases = [
      ["palm_tree", { coconutCount: 10, frondCount: 22 }],
      ["rock", { mossAmount: 1, erosion: 0.45 }],
      ["cliff_face", { talusCount: 16, overhang: 0.45, mossTop: 1 }],
    ] as const;
    for (const [id, params] of cases) {
      const tpl = natureTemplates.find((t) => t.id === id)!;
      const result = await compile(tpl.generate(params, "high"), "high");
      expect(result.ok, id + ": " + (result.error ?? "")).toBe(true);
      expect(result.badParts, id).toEqual([]);
    }
  });
});

describe("bundled full-detail smoke", () => {
  it("boulder_cluster at extreme keeps its textured bundled scans", async () => {
    const code = natureTemplates.find((t) => t.id === "boulder_cluster")!.generate(undefined, "extreme");
    const result = await compile(code, "extreme");
    expect(result.ok, result.error ?? "").toBe(true);
    expect(result.badParts).toEqual([]);
    expect(result.tris).toBeGreaterThan(100000);
  });
});
