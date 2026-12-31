import type * as T from "three";

export type LayerId =
  | "proceduralDetail"
  | "proceduralNormals"
  | "ormPresets"
  | "ao"
  | "softShadows"
  | "hdri"
  | "reflections"
  | "particles"
  | "atmosphere"
  | "bloom"
  | "motionBlur"
  | "pathTracer";

export type LayerFlags = Record<LayerId, boolean>;

export type QualityPresetId =
  "draft" | "standard" | "high" | "ultra" | "cinematic";

export type EnvPresetId = "sunset" | "noon" | "overcast" | "studio" | "night";

export type ToneMapMode = "agx" | "aces";

export type ShadowMode = "pcf" | "vsm" | "pcss";

export type AoMode = "off" | "baked" | "n8ao-half" | "n8ao-full";

export type SsrMode = "off" | "half" | "full";

export type OrmCondition =
  "original" | "painted" | "bareMetal" | "wet" | "dry" | "weathered";

export type ProceduralNormalKind =
  | "none"
  | "panelLines"
  | "rivets"
  | "rockGrain"
  | "brushed"
  | "concrete"
  | "woodGrain"
  | "fabricWeave"
  | "sandRipples";

export type ParticlePresetId =
  "off" | "spray" | "dust" | "smoke" | "sparks" | "exhaust";

export type MaterialPresetId =
  | "carClearcoatPaint"
  | "chrome"
  | "brushedMetal"
  | "rubber"
  | "glass"
  | "plastic"
  | "wood"
  | "concrete"
  | "rock"
  | "grass"
  | "snow"
  | "sand"
  | "water"
  | "fabric"
  | "leather";

export type MaterialCategory =
  "metal" | "painted" | "natural" | "architectural" | "transparent" | "soft";

export interface MaterialPreset {
  id: MaterialPresetId;
  label: string;
  category: MaterialCategory;
  swatchHex: string;
  color: string;
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  clearcoat: number;
  clearcoatRoughness: number;
  transmission: number;
  ior: number;
  thickness: number;
  attenuationColor?: string;
  attenuationDistance?: number;
  opacity: number;
  transparent: boolean;
  sheen: number;
  sheenRoughness: number;
  sheenColor?: string;
  emissive?: string;
  emissiveIntensity?: number;
  normalKind: ProceduralNormalKind;
  normalScale: number;
  normalRepeat: number;
  detailStrength: number;
  detailScale: number;
  detailRidged: boolean;
  recommendedCondition: OrmCondition;
  requiresPhysical: boolean;
  doubleSided?: boolean;
}

export interface QualityPresetConfig {
  id: QualityPresetId;
  label: string;
  description: string;
  maxDpr: number;
  shadowMapSize: 512 | 1024 | 2048 | 4096;
  shadowMode: ShadowMode;
  contactShadows: boolean;
  aoMode: AoMode;
  ssrMode: SsrMode;
  ssrSteps: 0 | 16 | 32;
  planarReflectors: boolean;
  planarResolution: 256 | 512 | 1024;
  particleDensity: number;
  godRays: boolean;
  godRaysSamples: 0 | 24 | 40 | 56;
  heightFog: boolean;
  bloomMipLevels: 4 | 6 | 8;
  motionBlurSamples: 0 | 8 | 12 | 16;
  vignette: boolean;
  smaa: boolean;
  pathTracerDefaultSamples: 32 | 64 | 96 | 128 | 256;
  layers: LayerFlags;
}

export interface EnvPresetConfig {
  id: EnvPresetId;
  label: string;
  hdriSlug: string;
  sunDirection: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  fogColor: string;
  fogDensity: number;
  skyTop: string;
  skyHorizon: string;
  skyGround: string;
  exposureBiasEv: number;
  envIntensity: number;
  isNight: boolean;
  isStudio: boolean;
  cloudCover: number;
}

export type PathTracerStatus =
  "idle" | "initializing" | "rendering" | "complete" | "cancelled" | "error";

export interface PathTracerState {
  status: PathTracerStatus;
  samples: number;
  targetSamples: number;
  progress: number;
  elapsedMs: number;
  etaMs: number | null;
  error: string | null;
  pngUrl: string | null;
}

export type VideoExportMode = "turntable" | "flythrough";
export type VideoExportFormat = "webm" | "mp4";
export type VideoExportResolution = "720p" | "1080p";
export type VideoExportStatus =
  "idle" | "encoding" | "finalizing" | "complete" | "cancelled" | "error";

export interface VideoExportOptions {
  mode: VideoExportMode;
  format: VideoExportFormat;
  resolution: VideoExportResolution;
  fps: 24 | 30 | 60;
  durationSec: number;
  bitrateBps?: number;
}

export interface VideoExportState {
  status: VideoExportStatus;
  progress: number;
  frame: number;
  totalFrames: number;
  codecLabel: string | null;
  outputUrl: string | null;
  outputFilename: string | null;
  error: string | null;
}

export interface AdaptiveSnapshot {
  currentFps: number;
  rollingFps: number;
  lowFpsDurationMs: number;
  disabledLayers: LayerId[];
  lastEvent: string | null;
  atFloor: boolean;
}

export interface RenderSceneHandle {
  renderFrame: (camera: T.PerspectiveCamera | T.OrthographicCamera) => void;
  getCanvas: () => HTMLCanvasElement | null;
  getBounds: () => { center: T.Vector3; span: number; ground: number };
  getCamera: () => T.PerspectiveCamera | T.OrthographicCamera;
  syncOrbitTarget: (target: T.Vector3) => void;
  stepSimulation: (deltaSec: number) => void;
  setMotionBlurOverride: (enabled: boolean) => void;
  startPathTrace: (targetSamples: number) => Promise<void>;
  cancelPathTrace: () => void;
  downloadPathTracePng: () => Promise<void>;
}

export type LayerMetadata = {
  id: LayerId;
  label: string;
  shortLabel: string;
  description: string;
  adaptiveToggleable: boolean;
};

export type MaterialApplyScope = "selected" | "all";
