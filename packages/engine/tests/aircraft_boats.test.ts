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
import {
  aircraftBoatsTemplates,
  airlinerTemplate,
  cargoShipTemplate,
  fighterJetTemplate,
  fishingBoatTemplate,
  helicopterTemplate,
  propellerPlaneTemplate,
  sailboatTemplate,
  speedboatTemplate,
} from "../src/templates/aircraft_boats";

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

/** Deterministic pseudo-random, in-range parameter set per template. */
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

/** Extract unique material names referenced via `mat("name", ...)` clauses. */
function extractMaterialNames(code: string): Set<string> {
  const names = new Set<string>();
  const re = /\|\s*mat\("([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    names.add(m[1]!);
  }
  return names;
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

beforeAll(async () => {
  session = await createSession({ workerUrl, timeoutMs: 300000 });
});
afterAll(() => {
  session?.close();
});

describe("aircraft_boats template catalog", () => {
  it("exports all 8 templates in canonical order under category aircraft_boats", () => {
    expect(aircraftBoatsTemplates.map((t) => t.id)).toEqual([
      "fighter_jet",
      "airliner",
      "propeller_plane",
      "helicopter",
      "speedboat",
      "sailboat",
      "fishing_boat",
      "cargo_ship",
    ]);
    for (const t of aircraftBoatsTemplates) {
      expect(t.category).toBe("aircraft_boats");
      expect(t.unit).toBe("m");
      expect(t.keywords.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("has unique ids and well-formed parameter schemas (>= 15 params each)", () => {
    const ids = aircraftBoatsTemplates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of aircraftBoatsTemplates) {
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

describe("aircraft_boats parameter handling and constraints", () => {
  it("clamps out-of-range, invalid and unknown parameters identically to clamped input", () => {
    for (const t of aircraftBoatsTemplates) {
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
          expect(clampedHigh[key], `${t.id}.${key}`).toBe(spec.max);
          expect(clampedLow[key], `${t.id}.${key}`).toBe(spec.min);
        } else if (spec.type === "enum") {
          expect(clampedHigh[key], `${t.id}.${key}`).toBe(spec.default);
          expect(clampedLow[key], `${t.id}.${key}`).toBe(spec.default);
        } else if (spec.type === "boolean") {
          expect(clampedHigh[key], `${t.id}.${key}`).toBe(true);
          expect(clampedLow[key], `${t.id}.${key}`).toBe(spec.default);
        }
      }
      const nan = t.clampParams(
        Object.fromEntries(Object.keys(t.params).map((k) => [k, Number.NaN])),
      );
      for (const [key, spec] of Object.entries(t.params)) {
        if (spec.type === "number" || spec.type === "integer") {
          expect(nan[key], `${t.id}.${key}`).toBe(spec.default);
        }
      }
      expect(t.generate(high, "standard")).toBe(
        t.generate(clampedHigh, "standard"),
      );
    }
  });

  it("enforces cross-parameter constraints cleanly", () => {
    // Airliner tail-mount forces 2 engines even if user asks for 4.
    const tailQuad = airlinerTemplate.generate(
      { engine_mount: "tail", engines: "4" },
      "standard",
    );
    const tailDual = airlinerTemplate.generate(
      { engine_mount: "tail", engines: "2" },
      "standard",
    );
    expect(tailQuad).toBe(tailDual);

    // Propeller plane floats mode ignores wheel_pants toggle.
    const floatsOn = propellerPlaneTemplate.generate(
      { undercarriage: "floats", wheel_pants: true },
      "standard",
    );
    const floatsOff = propellerPlaneTemplate.generate(
      { undercarriage: "floats", wheel_pants: false },
      "standard",
    );
    expect(floatsOn).toBe(floatsOff);

    // Speedboat inboard caps engine count to 2 sterndrives.
    const inboard3 = speedboatTemplate.generate(
      { propulsion: "inboard", engine_count: 3 },
      "standard",
    );
    const inboard2 = speedboatTemplate.generate(
      { propulsion: "inboard", engine_count: 2 },
      "standard",
    );
    expect(inboard3).toBe(inboard2);

    // Sailboat forces single helm when beam < 3.0m.
    const narrow2 = sailboatTemplate.generate(
      { beam: 2.5, helm_count: "2" },
      "standard",
    );
    const narrow1 = sailboatTemplate.generate(
      { beam: 2.5, helm_count: "1" },
      "standard",
    );
    expect(narrow2).toBe(narrow1);

    // Helicopter Fenestron & wheel gear variants emit expected sub-parts.
    const heliFen = helicopterTemplate.generate(
      { tail_type: "fenestron", landing_type: "wheels", tail_boom_length: 4.0, rotor_diameter: 15.0 },
      "standard",
    );
    expect(heliFen).toContain("fenestron_shroud");
    expect(heliFen).toContain("nose_wheel_strut");

    // Fighter single engine vs twin engine & gear-up variants produce distinct valid scripts.
    const fSingle = fighterJetTemplate.generate({ engines: "1", gear_down: false }, "standard");
    expect(fSingle).toContain("nozzle_collar_center");
    expect(fSingle).not.toContain("nose_gear_strut");

    // Cargo ship bulk_hatches omits container instances.
    const bulk = cargoShipTemplate.generate({ cargo_mode: "bulk_hatches" }, "standard");
    expect(bulk).not.toContain("container_iso_");

    // Fishing boat 2-tier bridge emits upper wheelhouse.
    const twoTier = fishingBoatTemplate.generate({ cabin_tiers: "2" }, "standard");
    expect(twoTier).toContain("wheelhouse_upper");
  });

  it("produces deterministic scripts under MAX_SCRIPT_BYTES with multi-material PBR", () => {
    for (const t of aircraftBoatsTemplates) {
      for (const detail of DETAIL_ORDER) {
        const a = t.generate(undefined, detail);
        const b = t.generate(undefined, detail);
        expect(a).toBe(b);
        expect(Buffer.byteLength(a, "utf8"), `${t.id} ${detail} bytes`).toBeLessThan(
          MAX_SCRIPT_BYTES,
        );
        const rp = randomParams(t, 7);
        expect(t.generate(rp, detail)).toBe(t.generate(rp, detail));
      }
      const std = t.generate(undefined, "standard");
      expect(std, t.id).toMatch(/\|\s*mat\(/);
      expect(extractMaterialNames(std).size, `${t.id} distinct materials`).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("aircraft_boats template compilation", () => {
  for (const t of aircraftBoatsTemplates) {
    it(`${t.id} compiles watertight at every detail level`, async () => {
      for (const detail of DETAIL_ORDER) {
        const variants: [string, Record<string, unknown> | undefined][] = [
          ["default", undefined],
          ["rand1", randomParams(t, 1)],
          ["rand2", randomParams(t, 2)],
        ];
        for (const [name, params] of variants) {
          const code = t.generate(params, detail);
          expect(code.length).toBeGreaterThan(0);
          expect(code).toContain(`units("${t.unit}")`);
          const result = await compile(code, detail);
          expect(
            result.ok,
            `${t.id} ${detail} ${name}: ${result.error ?? ""}`,
          ).toBe(true);
          expect(
            result.badParts,
            `${t.id} ${detail} ${name}: invalid solids`,
          ).toEqual([]);
        }
      }
    });

    it(`${t.id} triangle count grows with detail and stays <= 400k at Ultra`, async () => {
      const counts: number[] = [];
      const estimates: number[] = [];
      for (const detail of DETAIL_ORDER) {
        const result = await compile(t.generate(undefined, detail), detail);
        expect(result.ok, `${t.id} ${detail}: ${result.error ?? ""}`).toBe(true);
        counts.push(result.tris);
        estimates.push(t.estimateTris(undefined, detail));
      }
      for (let i = 1; i < counts.length; i++) {
        expect(
          counts[i],
          `${t.id} ${DETAIL_ORDER[i - 1]}->${DETAIL_ORDER[i]}: ${counts.join(",")}`,
        ).toBeGreaterThan(counts[i - 1]!);
        expect(
          estimates[i],
          `${t.id} estimate ${DETAIL_ORDER[i - 1]}->${DETAIL_ORDER[i]}: ${estimates.join(",")}`,
        ).toBeGreaterThan(estimates[i - 1]!);
      }
      const ultra = counts[DETAIL_ORDER.indexOf("ultra")]!;
      expect(ultra).toBeLessThanOrEqual(MAX_ULTRA_TRIS);
      for (const est of estimates) {
        expect(est).toBeGreaterThan(0);
      }
    });
  }
});