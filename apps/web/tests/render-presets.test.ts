import { describe, expect, it } from "vitest";
import {
  DEFAULT_HDRI_BASE_URL,
  ENV_PRESETS,
  ENV_PRESET_ORDER,
  QUALITY_PRESETS,
  QUALITY_PRESET_ORDER,
  buildHdriUrl,
  countActiveLayers,
  evToLinear,
  isPostProcessingNeeded,
  linearToEv,
  normalizeHdriBaseUrl,
  resolveEffectiveLayers,
} from "../src/render/presets";

describe("Quality presets and layer resolution", () => {
  it("disables heavy layers at Draft and enables cinematic stack at High/Ultra/Cinematic", () => {
    const draft = QUALITY_PRESETS.draft;
    expect(draft.layers.proceduralDetail).toBe(false);
    expect(draft.layers.ao).toBe(false);
    expect(draft.layers.reflections).toBe(false);
    expect(draft.layers.particles).toBe(false);
    expect(draft.layers.atmosphere).toBe(false);
    expect(draft.layers.bloom).toBe(false);
    expect(draft.layers.motionBlur).toBe(false);
    expect(isPostProcessingNeeded(draft.layers, draft)).toBe(false);

    for (const id of ["high", "ultra", "cinematic"] as const) {
      const cfg = QUALITY_PRESETS[id];
      expect(cfg.layers.proceduralDetail).toBe(true);
      expect(cfg.layers.proceduralNormals).toBe(true);
      expect(cfg.layers.ormPresets).toBe(true);
      expect(cfg.layers.ao).toBe(true);
      expect(cfg.layers.softShadows).toBe(true);
      expect(cfg.layers.hdri).toBe(true);
      expect(cfg.layers.reflections).toBe(true);
      expect(cfg.layers.particles).toBe(true);
      expect(cfg.layers.atmosphere).toBe(true);
      expect(cfg.layers.bloom).toBe(true);
      expect(cfg.layers.motionBlur).toBe(true);
      expect(cfg.layers.pathTracer).toBe(true);
      expect(isPostProcessingNeeded(cfg.layers, cfg)).toBe(true);
    }

    expect(QUALITY_PRESETS.ultra.layers.motionBlur).toBe(true);
    expect(QUALITY_PRESETS.cinematic.shadowMapSize).toBe(4096);
    expect(QUALITY_PRESET_ORDER).toEqual([
      "draft",
      "standard",
      "high",
      "ultra",
      "cinematic",
    ]);
  });

  it("merges user overrides and applies adaptive disables with highest precedence", () => {
    const resolved = resolveEffectiveLayers(
      "high",
      { bloom: false, motionBlur: true },
      ["reflections", "motionBlur"],
    );
    expect(resolved.bloom).toBe(false);
    expect(resolved.reflections).toBe(false);
    expect(resolved.motionBlur).toBe(false);
    expect(resolved.ao).toBe(true);
    expect(countActiveLayers(resolved)).toBe(
      countActiveLayers(QUALITY_PRESETS.high.layers) - 3,
    );
  });

  it("does not mutate preset defaults when resolving layers", () => {
    const resolved = resolveEffectiveLayers("ultra", { bloom: false }, ["ao"]);
    expect(resolved.bloom).toBe(false);
    expect(QUALITY_PRESETS.ultra.layers.bloom).toBe(true);
    expect(QUALITY_PRESETS.ultra.layers.ao).toBe(true);
  });
});

describe("Tone mapping exposure conversion", () => {
  it("converts EV stops to linear multipliers and back accurately", () => {
    expect(evToLinear(0)).toBeCloseTo(1);
    expect(evToLinear(1)).toBeCloseTo(2);
    expect(evToLinear(-1)).toBeCloseTo(0.5);
    expect(evToLinear(2)).toBeCloseTo(4);
    expect(linearToEv(evToLinear(1.35))).toBeCloseTo(1.35);
    expect(evToLinear(100)).toBeCloseTo(evToLinear(6));
    expect(linearToEv(0)).toBe(-6);
  });
});

describe("HDRI environment preset URLs", () => {
  it("defines all 5 requested environments with valid Poly Haven URLs", () => {
    expect(ENV_PRESET_ORDER).toEqual([
      "sunset",
      "noon",
      "overcast",
      "studio",
      "night",
    ]);
    for (const id of ENV_PRESET_ORDER) {
      const url = buildHdriUrl(id);
      expect(url).toBe(
        `${DEFAULT_HDRI_BASE_URL}/${ENV_PRESETS[id].hdriSlug}_1k.hdr`,
      );
    }
  });

  it("normalizes trailing slashes and supports custom self-hosted base URLs", () => {
    expect(normalizeHdriBaseUrl("https://assets.example.com/hdri///")).toBe(
      "https://assets.example.com/hdri",
    );
    expect(normalizeHdriBaseUrl("   ")).toBe(DEFAULT_HDRI_BASE_URL);
    expect(buildHdriUrl("sunset", "https://cdn.example.com/hdr/")).toBe(
      `https://cdn.example.com/hdr/${ENV_PRESETS.sunset.hdriSlug}_1k.hdr`,
    );
  });
});
