import { describe, it, expect } from "vitest";
import {
  routePrompt,
  templateGuide,
} from "../packages/engine/src/templates/directives";
import { createSession, tx, evalScript, summarize } from "../packages/engine/src";
import { assessModelQuality } from "../apps/server/src/qualityGate";
import { staged } from "../apps/server/src/stages";
import type { Model } from "../apps/server/src/models";

function fakeModel(overrides: Partial<Model> = {}): Model {
  return {
    script: 'width = 1.56 # @param width m 0.9..2.2 "Width"\nunits("m")\nbed(width=width)',
    metadata: {
      parameters: [{ name: "width", value: 1.56, min: 0.9, max: 2.2, step: 0.02, unit: "m", label: "Width", group: "Dimensions" }],
      units: "m",
      camera: null,
      detail: "standard",
      kind: "model",
      inspection: {
        parts: {
          frame: { watertight: true, faces: 240, volume: 0.4, size: [1.6, 2.1, 0.3], boundary_edges: 0, non_manifold_edges: 0 },
          mattress: { watertight: true, faces: 480, volume: 0.8, size: [1.56, 2.04, 0.25], boundary_edges: 0, non_manifold_edges: 0 },
          headboard: { watertight: true, faces: 360, volume: 0.3, size: [1.6, 0.1, 1.18], boundary_edges: 0, non_manifold_edges: 0 },
        },
        warnings: [],
        report: { findings: [] },
      },
    },
    stats: { tris: 4200, parts: 8, watertight: true, size: [1.6, 2.1, 1.18], faces: 2100 },
    glb: new Uint8Array([1, 2, 3]),
    preview: new Uint8Array([1, 2, 3]),
    findings: [],
    ...overrides,
  };
}

describe("deterministic template routing", () => {
  it("routes bed, canyon jets, horse, person, bird, gear and car prompts accurately", () => {
    const bed = routePrompt(
      "modern upholstered queen platform bed with rounded tufted headboard, piped pillows, draped duvet and folded throw blanket",
    );
    expect(bed.mode).toBe("template");
    expect(bed.primary?.template.id).toBe("bed");
    expect(bed.scaffold).toContain('bed(');
    expect(bed.scaffold).toContain('headboardStyle="button"');

    const canyon = routePrompt(
      "two fighter jets flying low through a dramatic red sandstone canyon with rugged cliff walls",
    );
    expect(canyon.mode).toBe("template");
    expect(canyon.primary?.template.id).toBe("canyon_flight");
    expect(canyon.scaffold).toContain("canyon_flight(");

    const car = routePrompt("red Chevrolet Corvette C6 sports car");
    expect(car.mode).toBe("automotive");
    expect(car.automotive).toBe(true);

    const horse = routePrompt("a realistic bay horse standing in a meadow");
    expect(horse.mode).toBe("template");
    expect(horse.primary?.template.id).toBe("quadruped_horse");
    expect(horse.scaffold).toContain('coat_color="bay"');

    const man = routePrompt("a realistic standing man in casual clothes");
    expect(man.mode).toBe("template");
    expect(man.primary?.template.id).toBe("humanoid_base");
    expect(man.scaffold).toContain('body_type="male"');

    const woman = routePrompt("a realistic standing woman in everyday outfit");
    expect(woman.mode).toBe("template");
    expect(woman.primary?.template.id).toBe("humanoid_base");
    expect(woman.scaffold).toContain('body_type="female"');

    const eagle = routePrompt("a bald eagle perched on a branch");
    expect(eagle.mode).toBe("template");
    expect(eagle.primary?.template.id).toBe("bird");
    expect(eagle.scaffold).toContain('species_style="eagle"');

    const gear = routePrompt("spur gear with 24 teeth", "engineering");
    expect(gear.mode).toBe("template");
    expect(gear.primary?.template.id).toBe("spur_gear");
  });

  it("keeps generic engineering, freeform and landscape prompts freeform", () => {
    expect(routePrompt("A control plate", "engineering").mode).toBe("freeform");
    expect(routePrompt("Plate", "model").mode).toBe("freeform");
    expect(routePrompt("Dial", "model").mode).toBe("freeform");
    expect(routePrompt("alpine mountain valley with river", "landscape").mode).toBe("freeform");
  });

  it("injects required template scaffold in templateGuide", () => {
    const guide = templateGuide("two fighter jets in a red sandstone canyon");
    expect(guide).toContain("MATCHED TEMPLATE (REQUIRED): canyon_flight");
    expect(guide).toContain("canyon_flight(");
  });

  it("produces evaluable scaffolds for routed templates", async () => {
    const s = await createSession({ timeoutMs: 90000 });
    try {
      for (const prompt of [
        "modern queen bed with tufted headboard",
        "two fighter jets flying through a red sandstone canyon",
        "a realistic bay horse",
        "a realistic standing woman",
      ]) {
        const route = routePrompt(prompt);
        expect(route.scaffold).toBeTruthy();
        await tx(s, "reset");
        const o = await evalScript(s, route.scaffold!, route.primary!.template.unit, "standard", 250000);
        expect(o.ok, prompt + ": " + o.error).toBe(true);
        const stats = summarize(o);
        expect(stats.tris).toBeGreaterThan(200);
      }
    } finally {
      s.close();
    }
  });
});

describe("quality gate", () => {
  it("accepts a healthy templated model", () => {
    const m = fakeModel();
    const verdict = assessModelQuality(m, { templateId: "bed", tris: 4000, parts: 8 });
    expect(verdict.ok).toBe(true);
    expect(verdict.reasons).toEqual([]);
  });

  it("rejects degenerate flat slabs and z-fighting findings", () => {
    const slab = fakeModel({
      script: 'w = 10 # @param w m 1..20 "W"\nunits("m")\nslab = box(10, 10, 0.01)',
      stats: { tris: 12, parts: 1, watertight: true, size: [10, 10, 0.01], faces: 12 },
      findings: ["Coplanar faces / z-fighting between slab and top"],
    });
    const verdict = assessModelQuality(slab, null);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects models that omit the matched template or fall far below baseline tris/parts", () => {
    const weak = fakeModel({
      script: 'w = 2 # @param w m 1..3 "W"\nunits("m")\nbox1 = box(2, 2, 0.5)',
      stats: { tris: 120, parts: 1, watertight: true, size: [2, 2, 0.5], faces: 60 },
    });
    const verdict = assessModelQuality(weak, { templateId: "canyon_flight", tris: 18000, parts: 24 });
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.some((r) => r.includes("omitted the matched template"))).toBe(true);
    expect(verdict.reasons.some((r) => r.includes("Triangle count"))).toBe(true);
    expect(verdict.reasons.some((r) => r.includes("Part count"))).toBe(true);
  });

  it("retries and falls back to the verified template scaffold when LLM ignores the template", async () => {
    const scaffoldModel = fakeModel();
    let askCount = 0;
    const result = await staged({
      detail: "standard",
      kind: "model",
      prompt: "modern queen platform bed with tufted headboard",
      signal: new AbortController().signal,
      progress: () => {},
      topics: { curves: "", limits: "", stdlib: "", deform: "", scene: "", uv: "", remesh: "" },
      ask: async (text) => {
        askCount++;
        if (text.includes("BLOCKOUT.") || text.includes("Return {\"edits\"")) {
          // Simulate stubborn LLM returning a raw box instead of bed()
          return { script: 'w = 2 # @param w m 1..3 "W"\nunits("m")\nslab = box(2, 2, 0.4)' };
        }
        return { approved: true, edits: [] };
      },
      evaluate: async (code) => {
        if (code.includes("bed(")) return { ...scaffoldModel, script: code };
        return fakeModel({
          script: code,
          stats: { tris: 12, parts: 1, watertight: true, size: [2, 2, 0.4], faces: 12.6 },
        });
      },
    });
    expect(result.script).toContain("bed(");
    expect(result.stats.tris).toBe(4200);
    expect(askCount).toBeGreaterThanOrEqual(1);
  });
});
