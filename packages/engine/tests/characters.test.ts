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
} from "../src/templates/types";
import {
  birdTemplate,
  charactersTemplates,
  humanoidBaseTemplate,
  mannequinTemplate,
  quadrupedDogTemplate,
  quadrupedHorseTemplate,
  robotHumanoidTemplate,
} from "../src/templates/characters";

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
  if (!o.ok)
    return { ok: false, error: o.error, tris: 0, parts: 0, badParts: [] };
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

beforeAll(async () => {
  session = await createSession({ workerUrl, timeoutMs: 300000 });
});
afterAll(() => {
  session?.close();
});

describe("characters template module", () => {
  it("exports all six character templates with valid schemas", () => {
    expect(charactersTemplates.map((t) => t.id)).toEqual([
      "humanoid_base",
      "mannequin",
      "robot_humanoid",
      "quadruped_dog",
      "quadruped_horse",
      "bird",
    ]);
    const ids = charactersTemplates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const t of charactersTemplates) {
      expect(t.category).toBe("characters");
      expect(t.unit).toBe("m");
      expect(t.keywords.length).toBeGreaterThan(0);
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
  });

  it("clamps out-of-range, invalid, NaN, and unknown parameters", () => {
    for (const t of charactersTemplates) {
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

  it("produces deterministic scripts under MAX_SCRIPT_BYTES with PBR materials on every part", () => {
    for (const t of charactersTemplates) {
      for (const detail of DETAIL_ORDER) {
        const codeA = t.generate(undefined, detail);
        const codeB = t.generate(undefined, detail);
        expect(codeA).toBe(codeB);
        expect(codeA).toContain('units("' + t.unit + '")');
        expect(Buffer.byteLength(codeA, "utf8"), t.id + " " + detail).toBeLessThan(
          MAX_SCRIPT_BYTES,
        );
        const params = randomParams(t, 7);
        expect(t.generate(params, detail)).toBe(t.generate(params, detail));

        // Verify every named solid part assignment carries an explicit mat(...) clause.
        const lines = codeA.split("\n");
        let partLines = 0;
        for (const line of lines) {
          const trimmed = line.trim();
          if (
            trimmed.length === 0 ||
            trimmed.startsWith("#") ||
            trimmed.startsWith("_") ||
            trimmed.startsWith("units(") ||
            trimmed.startsWith("inst(")
          ) {
            continue;
          }
          if (trimmed.includes(" = ")) {
            partLines++;
            // Bundled textured parts keep their imported PBR materials.
            if (trimmed.startsWith("bundled_")) continue;
            expect(trimmed, `${t.id} (${detail}): ${trimmed}`).toMatch(
              /\|\s*mat\(/,
            );
          }
        }
        expect(partLines, t.id).toBeGreaterThan(0);
      }
    }
  });
});

describe("character variant compilation", () => {
  it("compiles humanoid_base male, female, and child proportions cleanly", async () => {
    for (const body_type of ["male", "female", "child"] as const) {
      const code = humanoidBaseTemplate.generate(
        {
          body_type,
          height: body_type === "child" ? 1.22 : 1.74,
          show_hair: true,
          hand_detail: true,
          facial_features: true,
        },
        "standard",
      );
      const res = await compile(code, "standard");
      expect(res.ok, body_type + ": " + (res.error ?? "")).toBe(true);
      expect(res.badParts, body_type).toEqual([]);
    }
  });

  it("compiles mannequin styles and stand variants cleanly", async () => {
    const cases = [
      { figure_style: "artist_wood", stand_type: "round_plinth", include_stand: true, head_style: "crosshair_artist" },
      { figure_style: "tailor_form", stand_type: "tripod_base", include_stand: true, head_style: "egg_smooth" },
      { figure_style: "crash_dummy", stand_type: "square_plate", include_stand: true, head_style: "faceted_planes", hand_style: "articulated_fingers" },
      { figure_style: "gallery_white", include_stand: false, foot_style: "wedge_block" },
    ] as const;
    for (const cfg of cases) {
      const res = await compile(mannequinTemplate.generate(cfg, "standard"), "standard");
      expect(res.ok, JSON.stringify(cfg) + ": " + (res.error ?? "")).toBe(true);
      expect(res.badParts, JSON.stringify(cfg)).toEqual([]);
    }
  });

  it("compiles robot_humanoid chest, backpack, head, and foot variants cleanly", async () => {
    const cases = [
      { chest_style: "cockpit_bay", backpack_type: "twin_rotor", head_style: "visor_helm", foot_type: "dual_toe" },
      { chest_style: "arc_core", backpack_type: "jet_thruster", head_style: "sensor_array", foot_type: "industrial_pad" },
      { chest_style: "vented_plate", backpack_type: "battery_pack", head_style: "dome_pod", foot_type: "heavy_claw" },
      { chest_style: "cockpit_bay", backpack_type: "none", head_style: "mech_angular", include_rails: false, include_pistons: false, include_bolts: false },
    ] as const;
    for (const cfg of cases) {
      const res = await compile(robotHumanoidTemplate.generate(cfg, "standard"), "standard");
      expect(res.ok, JSON.stringify(cfg) + ": " + (res.error ?? "")).toBe(true);
      expect(res.badParts, JSON.stringify(cfg)).toEqual([]);
    }
  });

  it("compiles quadruped_dog breeds, ears, tails, and harness cleanly", async () => {
    const cases = [
      { breed_type: "retriever", ear_style: "floppy", tail_style: "curved_up", include_harness: true },
      { breed_type: "shepherd", ear_style: "erect", tail_style: "saber", include_collar: true },
      { breed_type: "greyhound", ear_style: "semi_flop", tail_style: "saber", include_harness: true },
      { breed_type: "bulldog", ear_style: "cropped", tail_style: "docked", include_collar: false },
      { breed_type: "spitz", ear_style: "erect", tail_style: "curled_spitz", show_claws: false },
    ] as const;
    for (const cfg of cases) {
      const res = await compile(quadrupedDogTemplate.generate(cfg, "standard"), "standard");
      expect(res.ok, JSON.stringify(cfg) + ": " + (res.error ?? "")).toBe(true);
      expect(res.badParts, JSON.stringify(cfg)).toEqual([]);
    }
  });

  it("compiles quadruped_horse breeds, mane/tail styles, and tack cleanly", async () => {
    const cases = [
      { breed_type: "thoroughbred", mane_style: "flowing", tail_style: "flowing", include_saddle: true, include_bridle: true },
      { breed_type: "draft", mane_style: "braided", tail_style: "docked", include_feathers: true, include_horseshoes: true },
      { breed_type: "arabian", mane_style: "flowing", tail_style: "flowing", include_saddle: false, include_bridle: false },
      { breed_type: "pony", mane_style: "roached", tail_style: "braided", include_horseshoes: false },
    ] as const;
    for (const cfg of cases) {
      const res = await compile(quadrupedHorseTemplate.generate(cfg, "standard"), "standard");
      expect(res.ok, JSON.stringify(cfg) + ": " + (res.error ?? "")).toBe(true);
      expect(res.badParts, JSON.stringify(cfg)).toEqual([]);
    }
  });

  it("compiles bird species, wing poses, crest, and perch options cleanly", async () => {
    const cases = [
      { species_style: "eagle", wing_pose: "spread", include_perch: true, show_crest: false },
      { species_style: "owl", wing_pose: "folded", include_perch: true, show_crest: true },
      { species_style: "songbird", wing_pose: "gliding", include_perch: false, show_crest: true },
      { species_style: "parrot", wing_pose: "mantling", include_perch: true, show_feather_layering: true },
      { species_style: "crow", wing_pose: "spread", include_perch: false },
    ] as const;
    for (const cfg of cases) {
      const res = await compile(birdTemplate.generate(cfg, "standard"), "standard");
      expect(res.ok, JSON.stringify(cfg) + ": " + (res.error ?? "")).toBe(true);
      expect(res.badParts, JSON.stringify(cfg)).toEqual([]);
    }
  });
});

describe("character template full compilation and LOD scaling", () => {
  for (const t of charactersTemplates) {
    it(t.id + " compiles at every detail level", async () => {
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
describe("bundled full-detail smoke", () => {
  it("quadruped_horse at extreme keeps its textured bundled body", async () => {
    const code = charactersTemplates.find((t) => t.id === "quadruped_horse")!.generate(undefined, "extreme");
    const result = await compile(code, "extreme");
    expect(result.ok, result.error ?? "").toBe(true);
    expect(result.badParts).toEqual([]);
    expect(result.tris).toBeGreaterThan(150000);
  });
});
