import type {
  EnvPresetConfig,
  EnvPresetId,
  LayerFlags,
  LayerId,
  LayerMetadata,
  QualityPresetConfig,
  QualityPresetId,
} from "./types";

export const DEFAULT_HDRI_BASE_URL = "/hdri";

export const LAYER_ORDER: readonly LayerId[] = [
  "proceduralDetail",
  "proceduralNormals",
  "ormPresets",
  "ao",
  "softShadows",
  "hdri",
  "reflections",
  "particles",
  "atmosphere",
  "bloom",
  "motionBlur",
  "pathTracer",
] as const;

export const LAYER_META: Readonly<Record<LayerId, LayerMetadata>> = {
  proceduralDetail: {
    id: "proceduralDetail",
    label: "Procedural detail",
    shortLabel: "Detail",
    description:
      "World-space triplanar fBm & ridged noise breakup on surfaces.",
    adaptiveToggleable: true,
  },
  proceduralNormals: {
    id: "proceduralNormals",
    label: "Procedural normals",
    shortLabel: "Normals",
    description:
      "Runtime normal maps (panel lines, rivets, rock grain) when absent.",
    adaptiveToggleable: false,
  },
  ormPresets: {
    id: "ormPresets",
    label: "ORM & surface finish",
    shortLabel: "ORM",
    description:
      "Roughness/metalness maps and painted, bare, wet, or dry finishes.",
    adaptiveToggleable: false,
  },
  ao: {
    id: "ao",
    label: "Ambient occlusion",
    shortLabel: "AO",
    description: "Baked AO maps plus screen-space N8AO crevice darkening.",
    adaptiveToggleable: true,
  },
  softShadows: {
    id: "softShadows",
    label: "Soft shadows",
    shortLabel: "Shadows",
    description: "PCSS / VSM / PCF soft shadows plus grounded contact shadows.",
    adaptiveToggleable: true,
  },
  hdri: {
    id: "hdri",
    label: "HDRI environment",
    shortLabel: "HDRI",
    description:
      "Poly Haven CC0 1k HDRIs with procedural sky offline fallback.",
    adaptiveToggleable: false,
  },
  reflections: {
    id: "reflections",
    label: "Planar & SSR reflections",
    shortLabel: "Reflect",
    description: "Planar water/mirror reflectors and depth-marched SSR.",
    adaptiveToggleable: true,
  },
  particles: {
    id: "particles",
    label: "Particles",
    shortLabel: "Particles",
    description:
      "Instanced GPU-friendly spray, dust, smoke, sparks, and exhaust.",
    adaptiveToggleable: true,
  },
  atmosphere: {
    id: "atmosphere",
    label: "God rays & height fog",
    shortLabel: "Atmosphere",
    description:
      "Screen-space volumetric light shafts and exponential height haze.",
    adaptiveToggleable: true,
  },
  bloom: {
    id: "bloom",
    label: "Selective bloom",
    shortLabel: "Bloom",
    description:
      "HDR mipmap-blur bloom targeting emissive highlights above threshold.",
    adaptiveToggleable: true,
  },
  motionBlur: {
    id: "motionBlur",
    label: "Motion blur",
    shortLabel: "Blur",
    description:
      "Per-pixel camera velocity blur for cinematics and video export.",
    adaptiveToggleable: true,
  },
  pathTracer: {
    id: "pathTracer",
    label: "Path tracer available",
    shortLabel: "PathTrace",
    description: "Enables progressive WebGL2 path-traced still renders.",
    adaptiveToggleable: false,
  },
};

export const QUALITY_PRESET_ORDER: readonly QualityPresetId[] = [
  "draft",
  "standard",
  "high",
  "ultra",
  "cinematic",
] as const;

export const QUALITY_PRESETS: Readonly<
  Record<QualityPresetId, QualityPresetConfig>
> = {
  draft: {
    id: "draft",
    label: "Draft",
    description: "Fast modeling viewport with demand rendering.",
    maxDpr: 1.25,
    shadowMapSize: 512,
    shadowMode: "pcf",
    contactShadows: false,
    aoMode: "off",
    ssrMode: "off",
    ssrSteps: 0,
    planarReflectors: false,
    planarResolution: 256,
    particleDensity: 0,
    godRays: false,
    godRaysSamples: 0,
    heightFog: false,
    bloomMipLevels: 4,
    motionBlurSamples: 0,
    vignette: false,
    smaa: false,
    pathTracerDefaultSamples: 32,
    layers: {
      proceduralDetail: false,
      proceduralNormals: false,
      ormPresets: false,
      ao: false,
      softShadows: false,
      hdri: false,
      reflections: false,
      particles: false,
      atmosphere: false,
      bloom: false,
      motionBlur: false,
      pathTracer: true,
    },
  },
  standard: {
    id: "standard",
    label: "Standard",
    description: "Balanced lighting, normals, ORM, baked AO, and bloom.",
    maxDpr: 1.5,
    shadowMapSize: 1024,
    shadowMode: "pcf",
    contactShadows: true,
    aoMode: "baked",
    ssrMode: "off",
    ssrSteps: 0,
    planarReflectors: true,
    planarResolution: 512,
    particleDensity: 0.4,
    godRays: false,
    godRaysSamples: 0,
    heightFog: true,
    bloomMipLevels: 4,
    motionBlurSamples: 0,
    vignette: false,
    smaa: true,
    pathTracerDefaultSamples: 64,
    layers: {
      proceduralDetail: false,
      proceduralNormals: true,
      ormPresets: true,
      ao: true,
      softShadows: true,
      hdri: true,
      reflections: false,
      particles: false,
      atmosphere: false,
      bloom: true,
      motionBlur: false,
      pathTracer: true,
    },
  },
  high: {
    id: "high",
    label: "High",
    description: "Full cinematic stack tuned for smooth real-time framing.",
    maxDpr: 1.75,
    shadowMapSize: 2048,
    shadowMode: "pcss",
    contactShadows: true,
    aoMode: "n8ao-half",
    ssrMode: "half",
    ssrSteps: 16,
    planarReflectors: true,
    planarResolution: 512,
    particleDensity: 0.75,
    godRays: true,
    godRaysSamples: 24,
    heightFog: true,
    bloomMipLevels: 6,
    motionBlurSamples: 8,
    vignette: true,
    smaa: true,
    pathTracerDefaultSamples: 64,
    layers: {
      proceduralDetail: true,
      proceduralNormals: true,
      ormPresets: true,
      ao: true,
      softShadows: true,
      hdri: true,
      reflections: true,
      particles: true,
      atmosphere: true,
      bloom: true,
      motionBlur: true,
      pathTracer: true,
    },
  },
  ultra: {
    id: "ultra",
    label: "Ultra",
    description:
      "Full-resolution N8AO, SSR, 4K PCSS shadows, and dense particles.",
    maxDpr: 2,
    shadowMapSize: 4096,
    shadowMode: "pcss",
    contactShadows: true,
    aoMode: "n8ao-full",
    ssrMode: "full",
    ssrSteps: 32,
    planarReflectors: true,
    planarResolution: 1024,
    particleDensity: 1,
    godRays: true,
    godRaysSamples: 40,
    heightFog: true,
    bloomMipLevels: 6,
    motionBlurSamples: 12,
    vignette: true,
    smaa: true,
    pathTracerDefaultSamples: 96,
    layers: {
      proceduralDetail: true,
      proceduralNormals: true,
      ormPresets: true,
      ao: true,
      softShadows: true,
      hdri: true,
      reflections: true,
      particles: true,
      atmosphere: true,
      bloom: true,
      motionBlur: true,
      pathTracer: true,
    },
  },
  cinematic: {
    id: "cinematic",
    label: "Cinematic",
    description:
      "Maximum real-time fidelity plus 128-sample path-trace defaults.",
    maxDpr: 2,
    shadowMapSize: 4096,
    shadowMode: "pcss",
    contactShadows: true,
    aoMode: "n8ao-full",
    ssrMode: "full",
    ssrSteps: 32,
    planarReflectors: true,
    planarResolution: 1024,
    particleDensity: 1.25,
    godRays: true,
    godRaysSamples: 56,
    heightFog: true,
    bloomMipLevels: 8,
    motionBlurSamples: 16,
    vignette: true,
    smaa: true,
    pathTracerDefaultSamples: 128,
    layers: {
      proceduralDetail: true,
      proceduralNormals: true,
      ormPresets: true,
      ao: true,
      softShadows: true,
      hdri: true,
      reflections: true,
      particles: true,
      atmosphere: true,
      bloom: true,
      motionBlur: true,
      pathTracer: true,
    },
  },
};

export const ENV_PRESET_ORDER: readonly EnvPresetId[] = [
  "sunset",
  "noon",
  "overcast",
  "studio",
  "night",
] as const;

export const ENV_PRESETS: Readonly<Record<EnvPresetId, EnvPresetConfig>> = {
  sunset: {
    id: "sunset",
    label: "Sunset",
    hdriSlug: "venice_sunset",
    sunDirection: [-0.82, 0.22, -0.53],
    sunColor: "#ffb877",
    sunIntensity: 3.1,
    hemiSky: "#f4b98d",
    hemiGround: "#3b3532",
    hemiIntensity: 0.72,
    rimColor: "#8caed4",
    rimIntensity: 1.05,
    fogColor: "#b87f62",
    fogDensity: 0.012,
    skyTop: "#1f3559",
    skyHorizon: "#e48c55",
    skyGround: "#2e2623",
    exposureBiasEv: -0.1,
    envIntensity: 1.15,
    isNight: false,
    isStudio: false,
    cloudCover: 0.28,
  },
  noon: {
    id: "noon",
    label: "Noon",
    hdriSlug: "kloofendal_48d_partly_cloudy_puresky",
    sunDirection: [0.35, 0.88, 0.32],
    sunColor: "#fff8eb",
    sunIntensity: 3.25,
    hemiSky: "#cde0f7",
    hemiGround: "#746e63",
    hemiIntensity: 0.85,
    rimColor: "#d9e7fa",
    rimIntensity: 0.65,
    fogColor: "#b9cce0",
    fogDensity: 0.006,
    skyTop: "#2f64a8",
    skyHorizon: "#b9cfe5",
    skyGround: "#59554d",
    exposureBiasEv: -0.35,
    envIntensity: 1.05,
    isNight: false,
    isStudio: false,
    cloudCover: 0.22,
  },
  overcast: {
    id: "overcast",
    label: "Overcast",
    hdriSlug: "overcast_soil_puresky",
    sunDirection: [-0.28, 0.82, 0.5],
    sunColor: "#e4e8ec",
    sunIntensity: 1.4,
    hemiSky: "#cfd4d9",
    hemiGround: "#5c5d57",
    hemiIntensity: 1.05,
    rimColor: "#c0c8cf",
    rimIntensity: 0.75,
    fogColor: "#a2a8ae",
    fogDensity: 0.015,
    skyTop: "#6f7780",
    skyHorizon: "#aeb5bc",
    skyGround: "#474843",
    exposureBiasEv: 0.1,
    envIntensity: 1.1,
    isNight: false,
    isStudio: false,
    cloudCover: 0.88,
  },
  studio: {
    id: "studio",
    label: "Studio",
    hdriSlug: "studio_small_09",
    sunDirection: [0.52, 0.72, 0.46],
    sunColor: "#fff9f0",
    sunIntensity: 2.0,
    hemiSky: "#fff8eb",
    hemiGround: "#8f8d84",
    hemiIntensity: 0.7,
    rimColor: "#f2efe8",
    rimIntensity: 2.1,
    fogColor: "#232522",
    fogDensity: 0.002,
    skyTop: "#2a2c2a",
    skyHorizon: "#202220",
    skyGround: "#151614",
    exposureBiasEv: 0,
    envIntensity: 0.9,
    isNight: false,
    isStudio: true,
    cloudCover: 0,
  },
  night: {
    id: "night",
    label: "Night",
    hdriSlug: "moonless_golf",
    sunDirection: [-0.45, 0.55, -0.7],
    sunColor: "#9ab7e6",
    sunIntensity: 0.85,
    hemiSky: "#283959",
    hemiGround: "#12151a",
    hemiIntensity: 0.48,
    rimColor: "#6e8bb8",
    rimIntensity: 0.95,
    fogColor: "#141d2c",
    fogDensity: 0.016,
    skyTop: "#060b14",
    skyHorizon: "#182740",
    skyGround: "#0b0d10",
    exposureBiasEv: 0.45,
    envIntensity: 0.75,
    isNight: true,
    isStudio: false,
    cloudCover: 0.14,
  },
};

export function normalizeHdriBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : DEFAULT_HDRI_BASE_URL;
}

export function buildHdriUrl(
  preset: EnvPresetId,
  baseUrl: string = DEFAULT_HDRI_BASE_URL,
): string {
  const cleanBase = normalizeHdriBaseUrl(baseUrl);
  const slug = ENV_PRESETS[preset].hdriSlug;
  return `${cleanBase}/${slug}_1k.hdr`;
}

export function evToLinear(ev: number): number {
  const clamped = Math.max(-6, Math.min(6, ev));
  return Math.pow(2, clamped);
}

export function linearToEv(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 0) return -6;
  return Math.max(-6, Math.min(6, Math.log2(linear)));
}

export function cloneLayerFlags(flags: LayerFlags): LayerFlags {
  return {
    proceduralDetail: flags.proceduralDetail,
    proceduralNormals: flags.proceduralNormals,
    ormPresets: flags.ormPresets,
    ao: flags.ao,
    softShadows: flags.softShadows,
    hdri: flags.hdri,
    reflections: flags.reflections,
    particles: flags.particles,
    atmosphere: flags.atmosphere,
    bloom: flags.bloom,
    motionBlur: flags.motionBlur,
    pathTracer: flags.pathTracer,
  };
}

export function resolveEffectiveLayers(
  presetId: QualityPresetId,
  overrides: Partial<LayerFlags>,
  adaptiveDisabled: readonly LayerId[],
): LayerFlags {
  const base = cloneLayerFlags(QUALITY_PRESETS[presetId].layers);
  for (const id of LAYER_ORDER) {
    const ov = overrides[id];
    if (typeof ov === "boolean") {
      base[id] = ov;
    }
  }
  for (const id of adaptiveDisabled) {
    base[id] = false;
  }
  return base;
}

export function countActiveLayers(flags: LayerFlags): number {
  let count = 0;
  for (const id of LAYER_ORDER) {
    if (flags[id]) count++;
  }
  return count;
}

export function isPostProcessingNeeded(
  flags: LayerFlags,
  preset: QualityPresetConfig,
): boolean {
  if (flags.bloom) return true;
  if (flags.motionBlur && preset.motionBlurSamples > 0) return true;
  if (
    flags.ao &&
    (preset.aoMode === "n8ao-half" || preset.aoMode === "n8ao-full")
  ) {
    return true;
  }
  if (flags.reflections && preset.ssrMode !== "off") return true;
  if (flags.atmosphere && preset.godRays && preset.godRaysSamples > 0)
    return true;
  return false;
}
