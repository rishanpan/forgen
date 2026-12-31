import { LAYER_META } from "./presets";
import type { AdaptiveSnapshot, LayerFlags, LayerId } from "./types";

/**
 * Degradation priority order: first entries are dropped first because they
 * yield the largest frame-time savings per unit of visual impact.
 */
export const DEGRADATION_PRIORITY: readonly LayerId[] = [
  "motionBlur",
  "reflections",
  "atmosphere",
  "particles",
  "ao",
  "softShadows",
  "proceduralDetail",
  "bloom",
] as const;

export interface AdaptiveControllerOptions {
  /** Drop a layer if rolling FPS stays below this value. Default: 40. */
  minFps?: number;
  /** Sustained duration below minFps before dropping. Default: 2000ms. */
  sustainMs?: number;
  /** Cooldown between successive drops. Default: 2000ms. */
  cooldownMs?: number;
  /** Rolling sample count used to compute average FPS. Default: 30. */
  windowSize?: number;
  /** Allow automatic layer restoration when headroom stays high. Default: false. */
  allowRecovery?: boolean;
  /** Rolling FPS needed to restore one dropped layer. Default: 55. */
  recoverFps?: number;
  /** Sustained duration above recoverFps before restoring. Default: 6000ms. */
  recoverSustainMs?: number;
  /** Custom priority order. Defaults to DEGRADATION_PRIORITY. */
  priority?: readonly LayerId[];
}

export class AdaptivePerformanceController {
  private readonly minFps: number;
  private readonly sustainMs: number;
  private readonly cooldownMs: number;
  private readonly windowSize: number;
  private readonly allowRecovery: boolean;
  private readonly recoverFps: number;
  private readonly recoverSustainMs: number;
  private readonly priority: readonly LayerId[];

  private samples: number[] = [];
  private lowFpsDurationMs = 0;
  private highFpsDurationMs = 0;
  private cooldownRemainingMs = 0;
  private currentFps = 60;
  private rollingFps = 60;
  private disabledLayers: LayerId[] = [];
  private pinnedLayers = new Set<LayerId>();
  private availableLayers: Partial<LayerFlags> = {};
  private lastEvent: string | null = null;

  constructor(options: AdaptiveControllerOptions = {}) {
    this.minFps = options.minFps ?? 40;
    this.sustainMs = options.sustainMs ?? 2000;
    this.cooldownMs = options.cooldownMs ?? 2000;
    this.windowSize = Math.max(4, options.windowSize ?? 30);
    this.allowRecovery = options.allowRecovery ?? false;
    this.recoverFps = options.recoverFps ?? 55;
    this.recoverSustainMs = options.recoverSustainMs ?? 6000;
    this.priority = options.priority ?? DEGRADATION_PRIORITY;
  }

  public setPinnedLayers(layers: readonly LayerId[]): void {
    this.pinnedLayers = new Set(layers);
    this.disabledLayers = this.disabledLayers.filter(
      (id) => !this.pinnedLayers.has(id),
    );
  }

  public setBaseLayers(layers: LayerFlags): void {
    this.availableLayers = { ...layers };
    this.disabledLayers = this.disabledLayers.filter((id) => layers[id]);
  }

  public reset(): void {
    this.samples = [];
    this.lowFpsDurationMs = 0;
    this.highFpsDurationMs = 0;
    this.cooldownRemainingMs = 0;
    this.currentFps = 60;
    this.rollingFps = 60;
    this.disabledLayers = [];
    this.lastEvent = null;
  }

  public restoreAll(): AdaptiveSnapshot {
    this.disabledLayers = [];
    this.lowFpsDurationMs = 0;
    this.highFpsDurationMs = 0;
    this.cooldownRemainingMs = 0;
    this.lastEvent = "Restored all adaptive layers.";
    return this.getSnapshot();
  }

  /**
   * Records a rendered frame duration in milliseconds. Large spikes caused by
   * hidden tabs or breakpoint pauses (> 250ms) are ignored so they do not
   * falsely trigger degradation.
   */
  public recordFrame(deltaMs: number): AdaptiveSnapshot | null {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > 250) {
      return null;
    }
    const fps = Math.min(240, 1000 / deltaMs);
    return this.recordSample(fps, deltaMs);
  }

  /**
   * Explicit FPS + duration entry point for deterministic unit testing and
   * external frame-rate monitors.
   */
  public recordSample(fps: number, deltaMs: number): AdaptiveSnapshot | null {
    if (
      !Number.isFinite(fps) ||
      fps < 0 ||
      !Number.isFinite(deltaMs) ||
      deltaMs <= 0 ||
      deltaMs > 250
    ) {
      return null;
    }

    this.currentFps = fps;
    this.samples.push(fps);
    if (this.samples.length > this.windowSize) {
      this.samples.shift();
    }

    let sum = 0;
    for (let i = 0; i < this.samples.length; i++) {
      sum += this.samples[i];
    }
    this.rollingFps = sum / this.samples.length;

    if (this.cooldownRemainingMs > 0) {
      this.cooldownRemainingMs = Math.max(
        0,
        this.cooldownRemainingMs - deltaMs,
      );
    }

    if (this.rollingFps < this.minFps) {
      this.highFpsDurationMs = 0;
      // Low-FPS time only counts outside the cooldown, so each drop is
      // followed by a full cooldown plus a fresh sustain window.
      if (this.cooldownRemainingMs === 0) {
        this.lowFpsDurationMs += deltaMs;
      }

      if (
        this.lowFpsDurationMs >= this.sustainMs &&
        this.cooldownRemainingMs === 0
      ) {
        const dropped = this.pickNextToDrop();
        if (dropped) {
          this.disabledLayers.push(dropped);
          this.lowFpsDurationMs = 0;
          this.cooldownRemainingMs = this.cooldownMs;
          this.lastEvent = `Reduced ${LAYER_META[dropped].shortLabel} to hold ≥${this.minFps} fps`;
          return this.getSnapshot();
        }
      }
      return null;
    }

    this.lowFpsDurationMs = 0;

    if (
      this.allowRecovery &&
      this.disabledLayers.length > 0 &&
      this.rollingFps >= this.recoverFps
    ) {
      this.highFpsDurationMs += deltaMs;
      if (
        this.highFpsDurationMs >= this.recoverSustainMs &&
        this.cooldownRemainingMs === 0
      ) {
        const restored = this.disabledLayers.pop();
        this.highFpsDurationMs = 0;
        this.cooldownRemainingMs = this.cooldownMs;
        if (restored) {
          this.lastEvent = `Restored ${LAYER_META[restored].shortLabel}`;
          return this.getSnapshot();
        }
      }
    } else {
      this.highFpsDurationMs = 0;
    }

    return null;
  }

  public getDisabledLayers(): readonly LayerId[] {
    return this.disabledLayers;
  }

  public isAtFloor(): boolean {
    return this.pickNextToDrop() === null;
  }

  public getSnapshot(): AdaptiveSnapshot {
    return {
      currentFps: Math.round(this.currentFps * 10) / 10,
      rollingFps: Math.round(this.rollingFps * 10) / 10,
      lowFpsDurationMs: Math.round(this.lowFpsDurationMs),
      disabledLayers: [...this.disabledLayers],
      lastEvent: this.lastEvent,
      atFloor: this.isAtFloor(),
    };
  }

  private pickNextToDrop(): LayerId | null {
    for (const id of this.priority) {
      if (this.pinnedLayers.has(id)) continue;
      if (this.disabledLayers.includes(id)) continue;
      const baseFlag = this.availableLayers[id];
      if (baseFlag === false) continue;
      return id;
    }
    return null;
  }
}
