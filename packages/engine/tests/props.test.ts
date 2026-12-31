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
import { propsTemplates } from "../src/templates/props";

const workerUrl = pathToFileURL(resolve("dist/worker.js"));

const EXPECTED_IDS = [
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
] as const;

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

/** Deterministic pseudo-random in-range parameter set for a prop template. */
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

/** Adversarial cross-parameter configurations checking constraints and alternate styles. */
const CROSS_PARAM_VARIANTS: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>> = {
  barrel: [
    { style: "steel_drum", height: 0.88, endRadius: 0.29, hoopCount: 3, openTop: false, hasBung: true, hasSpigot: false, drumColor: "red" },
    { style: "wine_barrel", height: 0.5, endRadius: 0.18, bulge: 0.14, hoopCount: 6, hoopWidth: 0.08, openTop: true, hasSpigot: true, hasRivets: true },
  ],
  crate: [
    { style: "slatted", width: 0.4, depth: 0.35, height: 0.35, plankCount: 8, plankGap: 0.03, diagonalBrace: true, doubleBraceX: true, lidOpenAngle: 55 },
    { style: "military", width: 1.5, depth: 0.9, height: 0.75, paintStyle: "olive", hasSkids: true, hasHandles: true, hasLatch: true, hasCornerBrackets: true },
  ],
  street_lamp: [
    { style: "gooseneck", totalHeight: 5.5, baseHeight: 1.4, armReach: 1.4, armRise: 0.6, hasScrollBrace: true, lightTemp: "warm" },
    { style: "modern", totalHeight: 2.2, baseHeight: 1.4, headSize: 0.55, armReach: 1.8, lightTemp: "cool", boltCount: 8 },
    { style: "double_lantern", totalHeight: 4.5, fluteCount: 12, hasFinial: true, hasScrollBrace: true, lightTemp: "amber" },
  ],
  bench: [
    { style: "modern_slat", length: 2.8, legCount: 2, hasArmrests: true, centerArmrest: true, hasCrossbar: true, hasBolts: true },
    { style: "backless", length: 0.9, seatDepth: 0.34, frameInset: 0.28, legCount: 4, hasArmrests: true },
    { style: "concrete_wood", length: 2.0, seatSlatCount: 7, slatGap: 0.028 },
  ],
  traffic_cone: [
    { height: 0.3, baseWidth: 0.22, bottomRadius: 0.22, topRadius: 0.06, collarCount: 2, upperCollarHeight: 0.2, lowerCollarHeight: 0.15, collarGap: 0.12, hasBeacon: true },
    { height: 0.9, baseShape: "octagonal", collarCount: 1, hasTopHole: true, hasBeacon: false, coneColor: "yellow" },
  ],
  fire_hydrant: [
    { style: "industrial", totalHeight: 0.55, barrelRadius: 0.08, pumperRadius: 0.085, hoseRadius: 0.06, hasSideNozzles: true, hasChains: true, hasThreads: true, ribCount: 6, nutSides: 6 },
    { style: "euro_pillar", totalHeight: 1.0, hasBreakawayFlange: false, hasSideNozzles: true, bodyColor: "yellow", capFinish: "brass" },
  ],
  trash_bin: [
    { style: "open_slat", slatCount: 20, hasLinerRim: true, hasBaseBolts: true, woodSpecies: "teak" },
    { style: "modern_square", width: 0.52, depth: 0.44, hasAshtray: true, hasLock: true, hasLinerRim: true },
    { style: "swing_top", height: 0.9, hasLinerRim: true, bodyFinish: "stainless" },
  ],
  fence_segment: [
    { style: "wrought_iron", length: 2.0, height: 1.4, railCount: 3, picketCount: 28, picketWidth: 0.16, picketTop: "spear", hasTopRings: true, includeEndPost: false, postCapStyle: "ball" },
    { style: "privacy_board", length: 2.4, height: 1.9, postCapStyle: "beveled", hasBasePlates: true },
    { style: "post_and_rail", length: 3.0, height: 1.1, railCount: 3, postCapStyle: "flat" },
  ],
  sign_post: [
    { signShape: "street_blade", signWidth: 0.85, signHeight: 0.5, hasSecondBlade: true, hasEmblem: true, signColor: "green", postProfile: "square" },
    { signShape: "diamond", signWidth: 0.4, borderWidth: 0.07, hasSubPlaque: true, hasConcreteBase: true, signColor: "yellow" },
    { signShape: "triangle", signWidth: 0.72, signColor: "white", hasBackBrackets: true, hasEmblem: true },
    { signShape: "circle", signWidth: 0.65, signColor: "red", hasEmblem: true },
    { signShape: "rectangle", signWidth: 0.5, signHeight: 0.7, signColor: "blue", hasSubPlaque: true },
  ],
  mailbox: [
    { style: "rural_arch", boxWidth: 0.22, boxLength: 0.54, doorOpenAngle: 75, hasFlag: true, flagUp: false, hasNewspaperTube: true, hasBrace: true, hasAddressPlate: true },
    { style: "pedestal_postbox", pillarRadius: 0.22, hasAddressPlate: true, boxColor: "red", trimFinish: "brass" },
    { style: "modern_box", boxWidth: 0.34, boxLength: 0.42, boxHeight: 0.4, hasBaseCollar: true, hasAddressPlate: true, postMaterial: "anodized_black" },
  ],
};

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
  if (!o.ok) {
    return { ok: false, error: o.error, tris: 0, parts: 0, badParts: [] };
  }
  const entries = Object.entries(o.parts);
  const badParts = entries
    .filter(
      ([, p]) =>
        !p.watertight ||
        p.non_manifold_edges > 0 ||
        p.boundary_edges > 0 ||
        p.nan_verts > 0 ||
        !(p.volume > 0),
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

/** Extract distinct Sculta material names emitted inside a script. */
function extractMaterialNames(code: string): Set<string> {
  const names = new Set<string>();
  const re = /\|\s*mat\("([^"]+)"/g;
  let match: RegExpExecArray | null = re.exec(code);
  while (match !== null) {
    names.add(match[1]!);
    match = re.exec(code);
  }
  return names;
}

beforeAll(async () => {
  session = await createSession({ workerUrl, timeoutMs: 300000 });
});
afterAll(() => {
  session?.close();
});

describe("props template catalog", () => {
  it("exports all 10 props templates in canonical order", () => {
    expect(propsTemplates.map((t) => t.id)).toEqual([...EXPECTED_IDS]);
    for (const t of propsTemplates) {
      expect(t.category).toBe("props");
      expect(t.unit).toBe("m");
      expect(t.keywords.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("has unique ids and well-formed parameter schemas with >= 15 params each", () => {
    const ids = propsTemplates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of propsTemplates) {
      expect(t.schema.type).toBe("object");
      expect(Object.keys(t.schema.properties).sort()).toEqual(
        Object.keys(t.params).sort(),
      );
      expect(Object.keys(t.params).length, t.id).toBeGreaterThanOrEqual(15);
      for (const [key, spec] of Object.entries(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          expect(spec.min, t.id + "." + key).toBeLessThanOrEqual(spec.default);
          expect(spec.default, t.id + "." + key).toBeLessThanOrEqual(spec.max);
        }
        if (spec.type === "enum") {
          expect(spec.options, t.id + "." + key).toContain(spec.default);
        }
      }
    }
  });
});

describe("props parameter handling", () => {
  it("clamps out-of-range, invalid, NaN, and unknown parameters", () => {
    for (const t of propsTemplates) {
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

  it("produces deterministic output within script byte budget", () => {
    for (const t of propsTemplates) {
      for (const detail of DETAIL_ORDER) {
        const defA = t.generate(undefined, detail);
        const defB = t.generate(undefined, detail);
        expect(defA).toBe(defB);
        expect(defA.length, `${t.id} ${detail} bytes`).toBeLessThanOrEqual(
          MAX_SCRIPT_BYTES,
        );
        const params = randomParams(t, 7);
        expect(t.generate(params, detail)).toBe(t.generate(params, detail));
      }
    }
  });
});

describe("props PBR materials", () => {
  it("emits multiple distinct PBR material assignments per prop", () => {
    for (const t of propsTemplates) {
      const code = t.generate(undefined, "standard");
      expect(code, t.id).toMatch(/\|\s*mat\(/);
      const mats = extractMaterialNames(code);
      expect(mats.size, `${t.id}: ${[...mats].join(",")}`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("props compilation and LOD budgets", () => {
  for (const t of propsTemplates) {
    it(t.id + " compiles watertight at every detail level", async () => {
      for (const detail of DETAIL_ORDER) {
        const variants: [string, Record<string, unknown> | undefined][] = [
          ["default", undefined],
          ["rand1", randomParams(t, 1)],
          ["rand2", randomParams(t, 2)],
        ];
        for (const [name, params] of variants) {
          const code = t.generate(params, detail);
          expect(code.length).toBeGreaterThan(0);
          expect(code).toContain('units("' + t.unit + '")');
          expect(code.length).toBeLessThanOrEqual(MAX_SCRIPT_BYTES);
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

    it(t.id + " handles alternate styles and cross-parameter edge cases", async () => {
      const cases = CROSS_PARAM_VARIANTS[t.id] ?? [];
      expect(cases.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < cases.length; i++) {
        const code = t.generate(cases[i], "high");
        expect(code.length).toBeLessThanOrEqual(MAX_SCRIPT_BYTES);
        const result = await compile(code, "high");
        expect(
          result.ok,
          `${t.id} edge#${i + 1}: ${result.error ?? ""}`,
        ).toBe(true);
        expect(
          result.badParts,
          `${t.id} edge#${i + 1}: invalid solids`,
        ).toEqual([]);
      }
    });

    it(
      t.id + " triangle count grows with detail and stays <= 400k at Ultra",
      async () => {
        const counts: number[] = [];
        for (const detail of DETAIL_ORDER) {
          const result = await compile(t.generate(undefined, detail), detail);
          expect(result.ok, t.id + " " + detail + ": " + (result.error ?? "")).toBe(
            true,
          );
          counts.push(result.tris);
        }
        for (let i = 1; i < counts.length; i++) {
          expect(
            counts[i],
            t.id +
              " " +
              DETAIL_ORDER[i - 1] +
              "->" +
              DETAIL_ORDER[i] +
              ": " +
              counts.join(","),
          ).toBeGreaterThan(counts[i - 1]!);
        }
        const ultra = counts[DETAIL_ORDER.indexOf("ultra")]!;
        expect(ultra).toBeLessThanOrEqual(MAX_ULTRA_TRIS);
        for (const detail of DETAIL_ORDER) {
          expect(t.estimateTris(undefined, detail)).toBeGreaterThan(0);
        }
      },
    );
  }
});