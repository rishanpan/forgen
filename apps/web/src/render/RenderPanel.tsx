import { useRef, useState, type RefObject } from "react";
import {
  Camera,
  Download,
  Film,
  Pin,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { listMaterialPresets } from "./materials";
import {
  ENV_PRESETS,
  ENV_PRESET_ORDER,
  LAYER_META,
  LAYER_ORDER,
  QUALITY_PRESETS,
  QUALITY_PRESET_ORDER,
  evToLinear,
} from "./presets";
import { useRenderStore } from "./store";
import { exportCameraVideo } from "./videoExport";
import { triggerDownloadUrl } from "./pathTracer";
import type {
  OrmCondition,
  ParticlePresetId,
  RenderSceneHandle,
  ShadowMode,
  VideoExportFormat,
  VideoExportMode,
  VideoExportResolution,
} from "./types";

const ORM_CONDITIONS: readonly { id: OrmCondition; label: string }[] = [
  { id: "original", label: "Original" },
  { id: "painted", label: "Painted" },
  { id: "bareMetal", label: "Bare metal" },
  { id: "wet", label: "Wet" },
  { id: "dry", label: "Dry" },
  { id: "weathered", label: "Weathered" },
];

const PARTICLE_PRESETS: readonly { id: ParticlePresetId; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "dust", label: "Dust" },
  { id: "spray", label: "Spray" },
  { id: "smoke", label: "Smoke" },
  { id: "sparks", label: "Sparks" },
  { id: "exhaust", label: "Exhaust" },
];

const SHADOW_MODES: readonly { id: ShadowMode; label: string }[] = [
  { id: "pcf", label: "PCF" },
  { id: "vsm", label: "VSM" },
  { id: "pcss", label: "PCSS" },
];

export interface RenderPanelProps {
  sceneHandle: RefObject<RenderSceneHandle | null>;
  selectedPartName: string;
}

function formatMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function RenderPanel({
  sceneHandle,
  selectedPartName,
}: RenderPanelProps) {
  const store = useRenderStore();
  const layers = store.getEffectiveLayers();
  const presets = listMaterialPresets();

  const [exportMode, setExportMode] = useState<VideoExportMode>("flythrough");
  const [exportFormat, setExportFormat] = useState<VideoExportFormat>("webm");
  const [exportRes, setExportRes] = useState<VideoExportResolution>("720p");
  const [exportFps, setExportFps] = useState<24 | 30 | 60>(30);
  const [exportDuration, setExportDuration] = useState<number>(5);
  const exportAbortRef = useRef<AbortController | null>(null);

  const ptBusy =
    store.pathTracer.status === "initializing" ||
    store.pathTracer.status === "rendering";
  const vidBusy =
    store.videoExport.status === "encoding" ||
    store.videoExport.status === "finalizing";

  const handleStartPathTrace = async () => {
    const handle = sceneHandle.current;
    if (!handle || ptBusy || vidBusy) return;
    await handle.startPathTrace(store.pathTracerTargetSamples);
  };

  const handleCancelPathTrace = () => {
    sceneHandle.current?.cancelPathTrace();
  };

  const handleDownloadPng = async () => {
    const handle = sceneHandle.current;
    if (!handle) return;
    await handle.downloadPathTracePng();
  };

  const handleStartExport = async () => {
    const handle = sceneHandle.current;
    const canvas = handle?.getCanvas();
    if (!handle || !canvas || vidBusy || ptBusy) return;

    store.resetVideoExportState();
    const abort = new AbortController();
    exportAbortRef.current = abort;
    const bounds = handle.getBounds();
    const camera = handle.getCamera();

    handle.setMotionBlurOverride(true);
    try {
      await exportCameraVideo({
        sourceCanvas: canvas,
        camera,
        center: bounds.center,
        span: bounds.span,
        options: {
          mode: exportMode,
          format: exportFormat,
          resolution: exportRes,
          fps: exportFps,
          durationSec: exportDuration,
        },
        signal: abort.signal,
        renderFrame: () => handle.renderFrame(camera),
        stepSimulation: (dt) => handle.stepSimulation(dt),
        onProgress: (state) => {
          store.setVideoExportState(state);
        },
      });
    } catch (err) {
      store.setVideoExportState({
        status: "error",
        error: err instanceof Error ? err.message : "Video export failed.",
      });
    } finally {
      handle.setMotionBlurOverride(false);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const envStatusBadge =
    store.envSourceStatus === "hdri"
      ? { text: "HDRI", cls: "ok" }
      : store.envSourceStatus === "fallback"
        ? { text: "Sky fallback", cls: "warn" }
        : store.envSourceStatus === "loading"
          ? { text: "Loading", cls: "" }
          : { text: "Procedural", cls: "" };

  return (
    <div className="fg-render-anchor">
      <button
        type="button"
        className="fg-render-toggle"
        aria-expanded={store.panelOpen}
        aria-controls="fg-render-panel"
        onClick={() => store.setPanelOpen(!store.panelOpen)}
      >
        <span
          className={`fg-render-dot ${store.adaptiveDisabled.length > 0 ? "warn" : ""}`}
          aria-hidden="true"
        />
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span>Render</span>
        <span className="fg-render-mono">
          {QUALITY_PRESETS[store.quality].label}
        </span>
      </button>

      {store.panelOpen && (
        <section
          id="fg-render-panel"
          className="fg-render-panel"
          role="region"
          aria-label="Render settings"
        >
          <header className="fg-render-header">
            <span className="fg-render-title">Render</span>
            <div className="fg-render-row">
              <span className="fg-render-fps" aria-label="Frames per second">
                {Math.round(store.adaptive.rollingFps)} fps
              </span>
              <button
                type="button"
                className="fg-render-chip-btn"
                aria-label="Close render panel"
                onClick={() => store.setPanelOpen(false)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          </header>

          {store.adaptiveDisabled.length > 0 && (
            <div className="fg-render-section">
              <div className="fg-render-alert" role="status" aria-live="polite">
                <span>
                  {store.adaptive.lastEvent ?? "Reduced layers to hold ≥40 fps"}
                </span>
                <button
                  type="button"
                  className="fg-render-chip-btn"
                  onClick={() => store.restoreAdaptiveLayers()}
                  aria-label="Restore adaptive layers"
                >
                  <RotateCcw size={11} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Quality presets */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Quality</span>
              <button
                type="button"
                className="fg-render-chip-btn"
                aria-pressed={store.adaptiveEnabled}
                onClick={() => store.setAdaptiveEnabled(!store.adaptiveEnabled)}
                title="Drop layers when FPS stays below 40 for 2s"
              >
                Auto {store.adaptiveEnabled ? "on" : "off"}
              </button>
            </div>
            <div
              className="fg-render-seg"
              role="group"
              aria-label="Quality preset"
            >
              {QUALITY_PRESET_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={store.quality === id}
                  onClick={() => store.setQuality(id)}
                >
                  {QUALITY_PRESETS[id].label === "Cinematic"
                    ? "Cine"
                    : QUALITY_PRESETS[id].label === "Standard"
                      ? "Std"
                      : QUALITY_PRESETS[id].label}
                </button>
              ))}
            </div>
            <span className="fg-render-status">
              {QUALITY_PRESETS[store.quality].description}
            </span>
          </div>

          {/* Environment & HDRI */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Environment</span>
              <span className={`fg-render-badge ${envStatusBadge.cls}`}>
                {envStatusBadge.text}
              </span>
            </div>
            <div
              className="fg-render-seg"
              role="group"
              aria-label="HDRI environment preset"
            >
              {ENV_PRESET_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={store.envPreset === id}
                  onClick={() => store.setEnvPreset(id)}
                >
                  {ENV_PRESETS[id].label}
                </button>
              ))}
            </div>
            <div className="fg-render-row">
              <label className="fg-render-label" htmlFor="fg-hdri-url">
                HDRI base URL
              </label>
              <button
                type="button"
                className="fg-render-chip-btn"
                aria-pressed={store.showSkyBackground}
                onClick={() =>
                  store.setShowSkyBackground(!store.showSkyBackground)
                }
              >
                Sky bg {store.showSkyBackground ? "on" : "off"}
              </button>
            </div>
            <input
              id="fg-hdri-url"
              type="url"
              className="fg-render-input"
              value={store.hdriBaseUrl}
              onChange={(e) => store.setHdriBaseUrl(e.target.value)}
              spellCheck={false}
              aria-label="HDRI base URL"
            />
          </div>

          {/* Tone mapping & exposure */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Tone mapping</span>
              <span className="fg-render-mono">
                {store.exposureEv >= 0 ? "+" : ""}
                {store.exposureEv.toFixed(2)} EV (
                {evToLinear(store.exposureEv).toFixed(2)}×)
              </span>
            </div>
            <div
              className="fg-render-seg cols-2"
              role="group"
              aria-label="Tone mapping operator"
            >
              <button
                type="button"
                aria-pressed={store.toneMapping === "agx"}
                onClick={() => store.setToneMapping("agx")}
              >
                AgX
              </button>
              <button
                type="button"
                aria-pressed={store.toneMapping === "aces"}
                onClick={() => store.setToneMapping("aces")}
              >
                ACES Filmic
              </button>
            </div>
            <label className="fg-render-label" htmlFor="fg-exposure-slider">
              Exposure
            </label>
            <input
              id="fg-exposure-slider"
              className="fg-render-slider"
              type="range"
              min={-2}
              max={2}
              step={0.05}
              value={store.exposureEv}
              onChange={(e) => store.setExposureEv(Number(e.target.value))}
            />
            <div className="fg-render-row">
              <span className="fg-render-label">Shadows</span>
              <div
                className="fg-render-seg cols-3"
                role="group"
                aria-label="Shadow filter mode"
                style={{ width: 170 }}
              >
                {SHADOW_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={store.shadowMode === m.id}
                    onClick={() => store.setShadowMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 12 Layer toggles */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Layers</span>
              <span className="fg-render-mono">
                {LAYER_ORDER.filter((id) => layers[id]).length}/
                {LAYER_ORDER.length}
              </span>
            </div>
            <div className="fg-render-layers">
              {LAYER_ORDER.map((id) => {
                const meta = LAYER_META[id];
                const enabled = layers[id];
                const adaptiveDropped = store.adaptiveDisabled.includes(id);
                const pinned = store.pinnedLayers.includes(id);
                return (
                  <div className="fg-render-layer-row" key={id}>
                    <span
                      className={`fg-render-layer-name ${enabled ? "" : "muted"}`}
                      title={meta.description}
                    >
                      {meta.label}
                      {adaptiveDropped ? " (auto)" : ""}
                    </span>
                    {meta.adaptiveToggleable ? (
                      <button
                        type="button"
                        className="fg-render-chip-btn"
                        aria-pressed={pinned}
                        aria-label={`Pin ${meta.label}`}
                        title="Keep enabled during adaptive FPS drops"
                        onClick={() => store.togglePinLayer(id)}
                      >
                        <Pin size={10} aria-hidden="true" />
                      </button>
                    ) : (
                      <span aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      className="fg-render-chip-btn"
                      aria-pressed={enabled}
                      aria-label={`Toggle ${meta.label}`}
                      onClick={() => store.toggleLayer(id)}
                    >
                      {enabled ? "On" : "Off"}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Secondary tuning controls */}
            <div className="fg-render-grid-2">
              <div>
                <label className="fg-render-label" htmlFor="fg-orm-condition">
                  Finish
                </label>
                <select
                  id="fg-orm-condition"
                  className="fg-render-select"
                  value={store.ormCondition}
                  onChange={(e) =>
                    store.setOrmCondition(e.target.value as OrmCondition)
                  }
                >
                  {ORM_CONDITIONS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="fg-render-label" htmlFor="fg-particle-preset">
                  Particles
                </label>
                <select
                  id="fg-particle-preset"
                  className="fg-render-select"
                  value={store.particlePreset}
                  onChange={(e) =>
                    store.setParticlePreset(e.target.value as ParticlePresetId)
                  }
                >
                  {PARTICLE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="fg-render-row">
              <label className="fg-render-label" htmlFor="fg-fog-slider">
                Height fog
              </label>
              <span className="fg-render-mono">
                {store.fogDensityScale.toFixed(2)}×
              </span>
            </div>
            <input
              id="fg-fog-slider"
              className="fg-render-slider"
              type="range"
              min={0}
              max={2.5}
              step={0.05}
              value={store.fogDensityScale}
              onChange={(e) => store.setFogDensityScale(Number(e.target.value))}
            />

            <div className="fg-render-row">
              <label className="fg-render-label" htmlFor="fg-rays-slider">
                God rays
              </label>
              <span className="fg-render-mono">
                {store.godRaysIntensity.toFixed(2)}
              </span>
            </div>
            <input
              id="fg-rays-slider"
              className="fg-render-slider"
              type="range"
              min={0}
              max={1.2}
              step={0.02}
              value={store.godRaysIntensity}
              onChange={(e) =>
                store.setGodRaysIntensity(Number(e.target.value))
              }
            />

            <div className="fg-render-row">
              <label className="fg-render-label" htmlFor="fg-bloom-slider">
                Bloom
              </label>
              <span className="fg-render-mono">
                {store.bloomIntensity.toFixed(2)}
              </span>
            </div>
            <input
              id="fg-bloom-slider"
              className="fg-render-slider"
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={store.bloomIntensity}
              onChange={(e) => store.setBloomIntensity(Number(e.target.value))}
            />
          </div>

          {/* PBR Material presets */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Materials</span>
              <span className="fg-render-mono">
                {store.materialApplyScope === "selected" && selectedPartName
                  ? selectedPartName
                  : "All parts"}
              </span>
            </div>
            <div
              className="fg-render-seg cols-2"
              role="group"
              aria-label="Material apply scope"
            >
              <button
                type="button"
                aria-pressed={store.materialApplyScope === "selected"}
                onClick={() => store.setMaterialApplyScope("selected")}
              >
                Selected part
              </button>
              <button
                type="button"
                aria-pressed={store.materialApplyScope === "all"}
                onClick={() => store.setMaterialApplyScope("all")}
              >
                All parts
              </button>
            </div>
            <div
              className="fg-render-swatches"
              role="group"
              aria-label="PBR material presets"
            >
              {presets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="fg-render-swatch"
                  aria-pressed={store.selectedMaterialPreset === p.id}
                  onClick={() => store.requestMaterialApply(p.id)}
                  title={`Apply ${p.label}`}
                >
                  <span
                    className="fg-render-swatch-dot"
                    style={{ background: p.swatchHex }}
                    aria-hidden="true"
                  />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Progressive path tracer */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Cinematic render</span>
              <span className="fg-render-mono">
                {store.pathTracerTargetSamples} spp
              </span>
            </div>
            <label className="fg-render-label" htmlFor="fg-pt-samples">
              Target samples
            </label>
            <input
              id="fg-pt-samples"
              className="fg-render-slider"
              type="range"
              min={16}
              max={256}
              step={16}
              value={store.pathTracerTargetSamples}
              disabled={ptBusy}
              onChange={(e) =>
                store.setPathTracerTargetSamples(Number(e.target.value))
              }
            />
            {!ptBusy ? (
              <button
                type="button"
                className="fg-render-primary"
                disabled={!layers.pathTracer || vidBusy}
                onClick={() => void handleStartPathTrace()}
              >
                <Camera size={14} aria-hidden="true" />
                <span>Cinematic render</span>
              </button>
            ) : (
              <button
                type="button"
                className="fg-render-secondary danger"
                onClick={handleCancelPathTrace}
              >
                <Square size={12} aria-hidden="true" />
                <span>Cancel render</span>
              </button>
            )}

            {(ptBusy || store.pathTracer.status === "complete") && (
              <div aria-live="polite">
                <div className="fg-render-row" style={{ marginBottom: 4 }}>
                  <span className="fg-render-mono">
                    {store.pathTracer.samples}/{store.pathTracer.targetSamples}{" "}
                    spp
                  </span>
                  <span className="fg-render-mono">
                    {Math.round(store.pathTracer.progress * 100)}% · ETA{" "}
                    {formatMs(store.pathTracer.etaMs)}
                  </span>
                </div>
                <div className="fg-render-progress-track">
                  <div
                    className="fg-render-progress-fill"
                    style={{
                      width: `${Math.round(store.pathTracer.progress * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {store.pathTracer.pngUrl && (
              <button
                type="button"
                className="fg-render-secondary"
                onClick={() => void handleDownloadPng()}
              >
                <Download size={13} aria-hidden="true" />
                <span>Download PNG</span>
              </button>
            )}

            {store.pathTracer.status === "error" && store.pathTracer.error && (
              <div className="fg-render-error" role="alert">
                {store.pathTracer.error}
              </div>
            )}
          </div>

          {/* Camera video export */}
          <div className="fg-render-section">
            <div className="fg-render-section-head">
              <span>Video export</span>
              <span className="fg-render-mono">{exportRes}</span>
            </div>
            <div className="fg-render-grid-2">
              <div>
                <label className="fg-render-label" htmlFor="fg-vid-mode">
                  Path
                </label>
                <select
                  id="fg-vid-mode"
                  className="fg-render-select"
                  value={exportMode}
                  disabled={vidBusy}
                  onChange={(e) =>
                    setExportMode(e.target.value as VideoExportMode)
                  }
                >
                  <option value="flythrough">Flythrough</option>
                  <option value="turntable">Turntable</option>
                </select>
              </div>
              <div>
                <label className="fg-render-label" htmlFor="fg-vid-format">
                  Format
                </label>
                <select
                  id="fg-vid-format"
                  className="fg-render-select"
                  value={exportFormat}
                  disabled={vidBusy}
                  onChange={(e) =>
                    setExportFormat(e.target.value as VideoExportFormat)
                  }
                >
                  <option value="webm">WebM (WebCodecs)</option>
                  <option value="mp4">MP4 (fallback)</option>
                </select>
              </div>
              <div>
                <label className="fg-render-label" htmlFor="fg-vid-res">
                  Resolution
                </label>
                <select
                  id="fg-vid-res"
                  className="fg-render-select"
                  value={exportRes}
                  disabled={vidBusy}
                  onChange={(e) =>
                    setExportRes(e.target.value as VideoExportResolution)
                  }
                >
                  <option value="720p">1280 × 720</option>
                  <option value="1080p">1920 × 1080</option>
                </select>
              </div>
              <div>
                <label className="fg-render-label" htmlFor="fg-vid-fps">
                  FPS
                </label>
                <select
                  id="fg-vid-fps"
                  className="fg-render-select"
                  value={exportFps}
                  disabled={vidBusy}
                  onChange={(e) =>
                    setExportFps(Number(e.target.value) as 24 | 30 | 60)
                  }
                >
                  <option value={24}>24 fps</option>
                  <option value={30}>30 fps</option>
                  <option value={60}>60 fps</option>
                </select>
              </div>
            </div>
            <div className="fg-render-row">
              <label className="fg-render-label" htmlFor="fg-vid-dur">
                Duration
              </label>
              <span className="fg-render-mono">{exportDuration}s</span>
            </div>
            <input
              id="fg-vid-dur"
              className="fg-render-slider"
              type="range"
              min={2}
              max={12}
              step={1}
              value={exportDuration}
              disabled={vidBusy}
              onChange={(e) => setExportDuration(Number(e.target.value))}
            />
            {!vidBusy ? (
              <button
                type="button"
                className="fg-render-secondary"
                disabled={ptBusy}
                onClick={() => void handleStartExport()}
              >
                <Film size={13} aria-hidden="true" />
                <span>Export video</span>
              </button>
            ) : (
              <button
                type="button"
                className="fg-render-secondary danger"
                onClick={handleCancelExport}
              >
                <Square size={12} aria-hidden="true" />
                <span>Cancel export</span>
              </button>
            )}

            {(vidBusy || store.videoExport.status === "complete") && (
              <div aria-live="polite">
                <div className="fg-render-row" style={{ marginBottom: 4 }}>
                  <span className="fg-render-mono">
                    {store.videoExport.frame}/{store.videoExport.totalFrames}{" "}
                    frames
                  </span>
                  <span className="fg-render-mono">
                    {store.videoExport.codecLabel ?? ""}
                  </span>
                </div>
                <div className="fg-render-progress-track">
                  <div
                    className="fg-render-progress-fill"
                    style={{
                      width: `${Math.round(store.videoExport.progress * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {store.videoExport.outputUrl &&
              store.videoExport.outputFilename && (
                <button
                  type="button"
                  className="fg-render-primary"
                  onClick={() => {
                    if (
                      store.videoExport.outputUrl &&
                      store.videoExport.outputFilename
                    ) {
                      triggerDownloadUrl(
                        store.videoExport.outputUrl,
                        store.videoExport.outputFilename,
                      );
                    }
                  }}
                >
                  <Download size={13} aria-hidden="true" />
                  <span>Download {store.videoExport.outputFilename}</span>
                </button>
              )}

            {store.videoExport.status === "error" &&
              store.videoExport.error && (
                <div className="fg-render-error" role="alert">
                  {store.videoExport.error}
                </div>
              )}
          </div>
        </section>
      )}
    </div>
  );
}
