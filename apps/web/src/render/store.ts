import { create } from "zustand";
import {
  DEFAULT_HDRI_BASE_URL,
  QUALITY_PRESETS,
  cloneLayerFlags,
  normalizeHdriBaseUrl,
  resolveEffectiveLayers,
} from "./presets";
import type {
  AdaptiveSnapshot,
  EnvPresetId,
  LayerFlags,
  LayerId,
  MaterialApplyScope,
  MaterialPresetId,
  OrmCondition,
  ParticlePresetId,
  PathTracerState,
  QualityPresetId,
  ShadowMode,
  ToneMapMode,
  VideoExportState,
} from "./types";

const INITIAL_PATH_TRACER: PathTracerState = {
  status: "idle",
  samples: 0,
  targetSamples: 64,
  progress: 0,
  elapsedMs: 0,
  etaMs: null,
  error: null,
  pngUrl: null,
};

const INITIAL_VIDEO_EXPORT: VideoExportState = {
  status: "idle",
  progress: 0,
  frame: 0,
  totalFrames: 0,
  codecLabel: null,
  outputUrl: null,
  outputFilename: null,
  error: null,
};

const INITIAL_ADAPTIVE: AdaptiveSnapshot = {
  currentFps: 60,
  rollingFps: 60,
  lowFpsDurationMs: 0,
  disabledLayers: [],
  lastEvent: null,
  atFloor: false,
};

export interface MaterialApplyRequest {
  seq: number;
  presetId: MaterialPresetId;
  scope: MaterialApplyScope;
}

export interface RenderStoreState {
  panelOpen: boolean;
  quality: QualityPresetId;
  layerOverrides: Partial<LayerFlags>;
  adaptiveDisabled: LayerId[];
  pinnedLayers: LayerId[];
  adaptiveEnabled: boolean;
  adaptive: AdaptiveSnapshot;
  envPreset: EnvPresetId;
  hdriBaseUrl: string;
  showSkyBackground: boolean;
  envSourceStatus: "idle" | "loading" | "hdri" | "fallback";
  toneMapping: ToneMapMode;
  exposureEv: number;
  shadowMode: ShadowMode;
  ormCondition: OrmCondition;
  particlePreset: ParticlePresetId;
  fogDensityScale: number;
  godRaysIntensity: number;
  bloomIntensity: number;
  bloomThreshold: number;
  motionBlurStrength: number;
  pathTracerTargetSamples: number;
  pathTracer: PathTracerState;
  videoExport: VideoExportState;
  selectedMaterialPreset: MaterialPresetId;
  materialApplyScope: MaterialApplyScope;
  materialRequest: MaterialApplyRequest | null;

  getEffectiveLayers: () => LayerFlags;
  setPanelOpen: (open: boolean) => void;
  setQuality: (quality: QualityPresetId) => void;
  setLayerEnabled: (layer: LayerId, enabled: boolean) => void;
  toggleLayer: (layer: LayerId) => void;
  togglePinLayer: (layer: LayerId) => void;
  setAdaptiveEnabled: (enabled: boolean) => void;
  setAdaptiveSnapshot: (snapshot: AdaptiveSnapshot) => void;
  restoreAdaptiveLayers: () => void;
  setEnvPreset: (preset: EnvPresetId) => void;
  setHdriBaseUrl: (url: string) => void;
  setShowSkyBackground: (show: boolean) => void;
  setEnvSourceStatus: (
    status: "idle" | "loading" | "hdri" | "fallback",
  ) => void;
  setToneMapping: (mode: ToneMapMode) => void;
  setExposureEv: (ev: number) => void;
  setShadowMode: (mode: ShadowMode) => void;
  setOrmCondition: (condition: OrmCondition) => void;
  setParticlePreset: (preset: ParticlePresetId) => void;
  setFogDensityScale: (scale: number) => void;
  setGodRaysIntensity: (intensity: number) => void;
  setBloomIntensity: (intensity: number) => void;
  setBloomThreshold: (threshold: number) => void;
  setMotionBlurStrength: (strength: number) => void;
  setPathTracerTargetSamples: (samples: number) => void;
  setPathTracerState: (patch: Partial<PathTracerState>) => void;
  resetPathTracerState: () => void;
  setVideoExportState: (patch: Partial<VideoExportState>) => void;
  resetVideoExportState: () => void;
  setSelectedMaterialPreset: (presetId: MaterialPresetId) => void;
  setMaterialApplyScope: (scope: MaterialApplyScope) => void;
  requestMaterialApply: (
    presetId: MaterialPresetId,
    scope?: MaterialApplyScope,
  ) => void;
}

export const useRenderStore = create<RenderStoreState>()((set, get) => ({
  panelOpen: false,
  quality: "high",
  layerOverrides: {},
  adaptiveDisabled: [],
  pinnedLayers: [],
  adaptiveEnabled: true,
  adaptive: INITIAL_ADAPTIVE,
  envPreset: "studio",
  hdriBaseUrl: DEFAULT_HDRI_BASE_URL,
  showSkyBackground: true,
  envSourceStatus: "idle",
  toneMapping: "agx",
  exposureEv: 0,
  shadowMode: QUALITY_PRESETS.high.shadowMode,
  ormCondition: "original",
  particlePreset: "off",
  fogDensityScale: 1,
  godRaysIntensity: 0.42,
  bloomIntensity: 0.45,
  bloomThreshold: 1.0,
  motionBlurStrength: 0.35,
  pathTracerTargetSamples: QUALITY_PRESETS.high.pathTracerDefaultSamples,
  pathTracer: INITIAL_PATH_TRACER,
  videoExport: INITIAL_VIDEO_EXPORT,
  selectedMaterialPreset: "rock",
  materialApplyScope: "selected",
  materialRequest: null,

  getEffectiveLayers: () => {
    const s = get();
    return resolveEffectiveLayers(
      s.quality,
      s.layerOverrides,
      s.adaptiveDisabled,
    );
  },

  setPanelOpen: (panelOpen) => set({ panelOpen }),

  setQuality: (quality) => {
    const cfg = QUALITY_PRESETS[quality];
    set({
      quality,
      layerOverrides: {},
      adaptiveDisabled: [],
      shadowMode: cfg.shadowMode,
      pathTracerTargetSamples: cfg.pathTracerDefaultSamples,
      adaptive: {
        ...get().adaptive,
        lowFpsDurationMs: 0,
        disabledLayers: [],
        lastEvent: null,
        atFloor: false,
      },
    });
  },

  setLayerEnabled: (layer, enabled) => {
    const s = get();
    const nextOverrides: Partial<LayerFlags> = {
      ...s.layerOverrides,
      [layer]: enabled,
    };
    const nextAdaptive = enabled
      ? s.adaptiveDisabled.filter((l) => l !== layer)
      : s.adaptiveDisabled;
    set({ layerOverrides: nextOverrides, adaptiveDisabled: nextAdaptive });
  },

  toggleLayer: (layer) => {
    const s = get();
    const current = resolveEffectiveLayers(
      s.quality,
      s.layerOverrides,
      s.adaptiveDisabled,
    )[layer];
    s.setLayerEnabled(layer, !current);
  },

  togglePinLayer: (layer) => {
    const s = get();
    const pinned = s.pinnedLayers.includes(layer)
      ? s.pinnedLayers.filter((l) => l !== layer)
      : [...s.pinnedLayers, layer];
    const nextAdaptive = pinned.includes(layer)
      ? s.adaptiveDisabled.filter((l) => l !== layer)
      : s.adaptiveDisabled;
    set({ pinnedLayers: pinned, adaptiveDisabled: nextAdaptive });
  },

  setAdaptiveEnabled: (adaptiveEnabled) => {
    set({
      adaptiveEnabled,
      ...(adaptiveEnabled ? {} : { adaptiveDisabled: [] }),
    });
  },

  setAdaptiveSnapshot: (snapshot) =>
    set({
      adaptive: snapshot,
      adaptiveDisabled: [...snapshot.disabledLayers],
    }),

  restoreAdaptiveLayers: () =>
    set((s) => ({
      adaptiveDisabled: [],
      adaptive: {
        ...s.adaptive,
        lowFpsDurationMs: 0,
        disabledLayers: [],
        lastEvent: null,
        atFloor: false,
      },
    })),

  setEnvPreset: (envPreset) => set({ envPreset }),

  setHdriBaseUrl: (url) => set({ hdriBaseUrl: normalizeHdriBaseUrl(url) }),

  setShowSkyBackground: (showSkyBackground) => set({ showSkyBackground }),

  setEnvSourceStatus: (envSourceStatus) => set({ envSourceStatus }),

  setToneMapping: (toneMapping) => set({ toneMapping }),

  setExposureEv: (ev) => set({ exposureEv: Math.max(-2.5, Math.min(2.5, ev)) }),

  setShadowMode: (shadowMode) => set({ shadowMode }),

  setOrmCondition: (ormCondition) => set({ ormCondition }),

  setParticlePreset: (particlePreset) => set({ particlePreset }),

  setFogDensityScale: (scale) =>
    set({ fogDensityScale: Math.max(0, Math.min(3, scale)) }),

  setGodRaysIntensity: (intensity) =>
    set({ godRaysIntensity: Math.max(0, Math.min(1.5, intensity)) }),

  setBloomIntensity: (intensity) =>
    set({ bloomIntensity: Math.max(0, Math.min(2, intensity)) }),

  setBloomThreshold: (threshold) =>
    set({ bloomThreshold: Math.max(0.5, Math.min(3, threshold)) }),

  setMotionBlurStrength: (strength) =>
    set({ motionBlurStrength: Math.max(0, Math.min(1.5, strength)) }),

  setPathTracerTargetSamples: (samples) =>
    set({
      pathTracerTargetSamples: Math.max(8, Math.min(512, Math.round(samples))),
    }),

  setPathTracerState: (patch) =>
    set((s) => ({ pathTracer: { ...s.pathTracer, ...patch } })),

  resetPathTracerState: () =>
    set((s) => {
      if (s.pathTracer.pngUrl) {
        URL.revokeObjectURL(s.pathTracer.pngUrl);
      }
      return {
        pathTracer: {
          ...INITIAL_PATH_TRACER,
          targetSamples: s.pathTracerTargetSamples,
        },
      };
    }),

  setVideoExportState: (patch) =>
    set((s) => ({ videoExport: { ...s.videoExport, ...patch } })),

  resetVideoExportState: () =>
    set((s) => {
      if (s.videoExport.outputUrl) {
        URL.revokeObjectURL(s.videoExport.outputUrl);
      }
      return { videoExport: INITIAL_VIDEO_EXPORT };
    }),

  setSelectedMaterialPreset: (selectedMaterialPreset) =>
    set({ selectedMaterialPreset }),

  setMaterialApplyScope: (materialApplyScope) => set({ materialApplyScope }),

  requestMaterialApply: (presetId, scope) =>
    set((s) => ({
      selectedMaterialPreset: presetId,
      materialApplyScope: scope ?? s.materialApplyScope,
      materialRequest: {
        seq: (s.materialRequest?.seq ?? 0) + 1,
        presetId,
        scope: scope ?? s.materialApplyScope,
      },
    })),
}));

export function snapshotLayerDefaults(presetId: QualityPresetId): LayerFlags {
  return cloneLayerFlags(QUALITY_PRESETS[presetId].layers);
}
