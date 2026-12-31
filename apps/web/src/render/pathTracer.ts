import * as T from "three";
import type { PathTracerState } from "./types";

interface WebGLPathTracerLike {
  bounces: number;
  renderScale: number;
  dynamicLowRes: boolean;
  minSamples: number;
  renderDelay: number;
  fadeDuration: number;
  tiles: T.Vector2;
  readonly samples: number;
  setScene: (scene: T.Scene, camera: T.Camera) => void;
  updateCamera: () => void;
  updateEnvironment: () => void;
  renderSample: () => void;
  dispose: () => void;
}

interface PathTracerModule {
  WebGLPathTracer: new (renderer: T.WebGLRenderer) => WebGLPathTracerLike;
}

export interface StartPathTraceOptions {
  gl: T.WebGLRenderer;
  scene: T.Scene;
  camera: T.Camera;
  targetSamples: number;
  toneMapping: T.ToneMapping;
  exposureLinear: number;
  bounces?: number;
  onProgress: (state: PathTracerState) => void;
}

/**
 * Client-side progressive path tracer backed by `three-gpu-pathtracer@0.0.24`
 * (`WebGLPathTracer`). Loaded lazily via dynamic import so default viewport
 * startup stays lean.
 */
export class PathTracerSession {
  private tracer: WebGLPathTracerLike | null = null;
  private rafId: number | null = null;
  private cancelled = false;
  private active = false;
  private gl: T.WebGLRenderer | null = null;
  private scene: T.Scene | null = null;
  private savedVisibility = new Map<T.Object3D, boolean>();
  private savedEnv: T.Texture | null = null;
  private savedToneMapping: T.ToneMapping | null = null;
  private savedExposure = 1;
  private lastBlob: Blob | null = null;
  private pngUrl: string | null = null;

  public async start(options: StartPathTraceOptions): Promise<void> {
    this.stopAndRestore();
    this.cancelled = false;
    this.active = true;
    this.gl = options.gl;
    this.scene = options.scene;

    if (!options.gl.capabilities.isWebGL2) {
      this.active = false;
      options.onProgress({
        status: "error",
        samples: 0,
        targetSamples: options.targetSamples,
        progress: 0,
        elapsedMs: 0,
        etaMs: null,
        error: "WebGL 2 is required for client-side path tracing.",
        pngUrl: null,
      });
      return;
    }

    options.onProgress({
      status: "initializing",
      samples: 0,
      targetSamples: options.targetSamples,
      progress: 0,
      elapsedMs: 0,
      etaMs: null,
      error: null,
      pngUrl: null,
    });

    try {
      const mod =
        (await import("three-gpu-pathtracer")) as unknown as PathTracerModule;
      if (this.cancelled) return;

      this.savedToneMapping = options.gl.toneMapping;
      this.savedExposure = options.gl.toneMappingExposure;
      options.gl.toneMapping = options.toneMapping;
      options.gl.toneMappingExposure = options.exposureLinear;

      // Hide helper overlays (grid, compass, reflectors, particle quads, sky sphere).
      this.savedVisibility.clear();
      options.scene.traverse((obj) => {
        if (obj.userData.forgenHelper === true) {
          this.savedVisibility.set(obj, obj.visible);
          obj.visible = false;
        }
      });

      // Prefer raw equirectangular HDR environment for path tracer MIS.
      this.savedEnv = options.scene.environment;
      const rawEnv = options.scene.userData.forgenRawEnv;
      if (rawEnv instanceof T.Texture) {
        options.scene.environment = rawEnv;
      }

      const tracer = new mod.WebGLPathTracer(options.gl);
      tracer.bounces = options.bounces ?? 6;
      tracer.renderScale = 1;
      tracer.dynamicLowRes = false;
      tracer.minSamples = 1;
      tracer.renderDelay = 0;
      tracer.fadeDuration = 0;
      tracer.tiles.set(2, 2);
      tracer.setScene(options.scene, options.camera);
      this.tracer = tracer;

      const startedAt = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          if (this.cancelled || !this.tracer || !this.gl) {
            resolve();
            return;
          }
          try {
            this.tracer.renderSample();
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : "Path tracer render failed.";
            options.onProgress({
              status: "error",
              samples: Math.floor(this.tracer.samples),
              targetSamples: options.targetSamples,
              progress: 0,
              elapsedMs: performance.now() - startedAt,
              etaMs: null,
              error: msg,
              pngUrl: null,
            });
            resolve();
            return;
          }

          const samples = Math.min(
            options.targetSamples,
            Math.floor(this.tracer.samples),
          );
          const elapsedMs = performance.now() - startedAt;
          const progress = Math.min(
            1,
            samples / Math.max(1, options.targetSamples),
          );
          const etaMs =
            samples > 0
              ? (elapsedMs / samples) * (options.targetSamples - samples)
              : null;

          if (samples >= options.targetSamples) {
            void this.captureCanvasPng(options.gl.domElement).then((url) => {
              options.onProgress({
                status: "complete",
                samples: options.targetSamples,
                targetSamples: options.targetSamples,
                progress: 1,
                elapsedMs,
                etaMs: 0,
                error: null,
                pngUrl: url,
              });
              resolve();
            });
            return;
          }

          options.onProgress({
            status: "rendering",
            samples,
            targetSamples: options.targetSamples,
            progress,
            elapsedMs,
            etaMs,
            error: null,
            pngUrl: null,
          });
          this.rafId = requestAnimationFrame(tick);
        };
        this.rafId = requestAnimationFrame(tick);
      });
    } catch (err) {
      if (this.cancelled) return;
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to initialize three-gpu-pathtracer.";
      options.onProgress({
        status: "error",
        samples: 0,
        targetSamples: options.targetSamples,
        progress: 0,
        elapsedMs: 0,
        etaMs: null,
        error: msg,
        pngUrl: null,
      });
      this.stopAndRestore();
    }
  }

  public cancel(): void {
    this.cancelled = true;
    this.stopAndRestore();
  }

  public isRunning(): boolean {
    return this.active;
  }

  public async captureCurrentPng(): Promise<string | null> {
    if (!this.gl) return this.pngUrl;
    if (this.tracer) {
      this.tracer.renderSample();
    }
    return this.captureCanvasPng(this.gl.domElement);
  }

  public getLastBlob(): Blob | null {
    return this.lastBlob;
  }

  public stopAndRestore(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.tracer) {
      try {
        this.tracer.dispose();
      } catch {
        // Ignore disposal errors during context teardown.
      }
      this.tracer = null;
    }
    if (this.scene) {
      this.scene.environment = this.savedEnv;
      for (const [obj, visible] of this.savedVisibility.entries()) {
        obj.visible = visible;
      }
      this.savedVisibility.clear();
      this.scene = null;
    }
    if (this.gl && this.savedToneMapping !== null) {
      this.gl.toneMapping = this.savedToneMapping;
      this.gl.toneMappingExposure = this.savedExposure;
      this.savedToneMapping = null;
    }
    this.savedEnv = null;
    this.active = false;
  }

  public dispose(): void {
    this.cancel();
    if (this.pngUrl) {
      URL.revokeObjectURL(this.pngUrl);
      this.pngUrl = null;
    }
    this.lastBlob = null;
  }

  private captureCanvasPng(canvas: HTMLCanvasElement): Promise<string | null> {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        if (this.pngUrl) {
          URL.revokeObjectURL(this.pngUrl);
        }
        this.lastBlob = blob;
        this.pngUrl = URL.createObjectURL(blob);
        resolve(this.pngUrl);
      }, "image/png");
    });
  }
}

export function triggerDownloadUrl(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
