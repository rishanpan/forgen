import * as T from "three";
import type {
  VideoExportMode,
  VideoExportOptions,
  VideoExportResolution,
  VideoExportState,
} from "./types";

/* -------------------------------------------------------------------------- */
/* Minimal pure-TypeScript EBML / WebM muxer for WebCodecs VP8/VP9 chunks     */
/* -------------------------------------------------------------------------- */

function ebmlVint(value: number): Uint8Array {
  let len = 1;
  while (len < 8 && value >= (1 << (7 * len)) - 1) len++;
  const out = new Uint8Array(len);
  let v = value;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  out[0] |= 1 << (8 - len);
  return out;
}

function ebmlUint(value: number): Uint8Array {
  if (value === 0) return new Uint8Array([0]);
  const bytes: number[] = [];
  let v = value;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return new Uint8Array(bytes);
}

function ebmlFloat64(value: number): Uint8Array {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, value, false);
  return new Uint8Array(buf);
}

function ebmlAscii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) total += parts[i].length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], offset);
    offset += parts[i].length;
  }
  return out;
}

function ebmlElement(id: readonly number[], payload: Uint8Array): Uint8Array {
  return concatBytes([new Uint8Array(id), ebmlVint(payload.length), payload]);
}

function ebmlUnknownSizeHeader(id: readonly number[]): Uint8Array {
  return new Uint8Array([
    ...id,
    0x01,
    0xff,
    0xff,
    0xff,
    0xff,
    0xff,
    0xff,
    0xff,
  ]);
}

class SimpleWebmMuxer {
  private readonly chunks: Uint8Array[] = [];
  private clusterStartMs = -1;
  private clusterBlocks: Uint8Array[] = [];

  constructor(
    width: number,
    height: number,
    codecId: "V_VP9" | "V_VP8",
    durationMs: number,
  ) {
    const ebmlHeader = ebmlElement(
      [0x1a, 0x45, 0xdf, 0xa3],
      concatBytes([
        ebmlElement([0x42, 0x86], ebmlUint(1)),
        ebmlElement([0x42, 0xf7], ebmlUint(1)),
        ebmlElement([0x42, 0xf2], ebmlUint(4)),
        ebmlElement([0x42, 0xf3], ebmlUint(8)),
        ebmlElement([0x42, 0x82], ebmlAscii("webm")),
        ebmlElement([0x42, 0x87], ebmlUint(4)),
        ebmlElement([0x42, 0x85], ebmlUint(2)),
      ]),
    );

    const info = ebmlElement(
      [0x15, 0x49, 0xa9, 0x66],
      concatBytes([
        ebmlElement([0x2a, 0xd7, 0xb1], ebmlUint(1_000_000)), // 1ms timecode scale
        ebmlElement([0x44, 0x89], ebmlFloat64(durationMs)),
        ebmlElement([0x4d, 0x80], ebmlAscii("forgen")),
        ebmlElement([0x57, 0x41], ebmlAscii("forgen")),
      ]),
    );

    const videoTrack = ebmlElement(
      [0xe0],
      concatBytes([
        ebmlElement([0xb0], ebmlUint(width)),
        ebmlElement([0xba], ebmlUint(height)),
      ]),
    );

    const trackEntry = ebmlElement(
      [0xae],
      concatBytes([
        ebmlElement([0xd7], ebmlUint(1)),
        ebmlElement([0x73, 0xc5], ebmlUint(1)),
        ebmlElement([0x83], ebmlUint(1)), // video
        ebmlElement([0x86], ebmlAscii(codecId)),
        videoTrack,
      ]),
    );

    const tracks = ebmlElement([0x16, 0x54, 0xae, 0x6b], trackEntry);

    this.chunks.push(ebmlHeader);
    this.chunks.push(ebmlUnknownSizeHeader([0x18, 0x53, 0x80, 0x67]));
    this.chunks.push(info);
    this.chunks.push(tracks);
  }

  public addVideoChunk(
    data: Uint8Array,
    timestampMs: number,
    isKeyFrame: boolean,
  ): void {
    const t = Math.max(0, Math.round(timestampMs));
    if (
      this.clusterStartMs < 0 ||
      t - this.clusterStartMs > 25000 ||
      (isKeyFrame && t - this.clusterStartMs > 2000)
    ) {
      this.flushCluster();
      this.clusterStartMs = t;
    }

    const rel = Math.max(-32768, Math.min(32767, t - this.clusterStartMs));
    const header = new Uint8Array(4);
    header[0] = 0x81; // track 1 vint
    header[1] = (rel >> 8) & 0xff;
    header[2] = rel & 0xff;
    header[3] = isKeyFrame ? 0x80 : 0x00;

    this.clusterBlocks.push(ebmlElement([0xa3], concatBytes([header, data])));
  }

  public finalize(): Blob {
    this.flushCluster();
    const parts = this.chunks.map((c) => {
      const copy = new Uint8Array(c.byteLength);
      copy.set(c);
      return copy.buffer;
    });
    return new Blob(parts, { type: "video/webm" });
  }

  private flushCluster(): void {
    if (this.clusterBlocks.length === 0 || this.clusterStartMs < 0) return;
    const payload = concatBytes([
      ebmlElement([0xe7], ebmlUint(this.clusterStartMs)),
      ...this.clusterBlocks,
    ]);
    this.chunks.push(ebmlElement([0x1f, 0x43, 0xb6, 0x75], payload));
    this.clusterBlocks = [];
  }
}

/* -------------------------------------------------------------------------- */
/* Camera path generation                                                     */
/* -------------------------------------------------------------------------- */

function resolutionDims(res: VideoExportResolution): { w: number; h: number } {
  return res === "1080p" ? { w: 1920, h: 1080 } : { w: 1280, h: 720 };
}

function sampleCameraPose(
  mode: VideoExportMode,
  t: number,
  center: T.Vector3,
  span: number,
  outPos: T.Vector3,
  outTarget: T.Vector3,
  curve: T.CatmullRomCurve3,
): void {
  if (mode === "turntable") {
    const angle = t * Math.PI * 2;
    const radius = span * 2.25;
    const y = center.y + span * (0.42 + Math.sin(angle * 2) * 0.12);
    outPos.set(
      center.x + Math.sin(angle) * radius,
      y,
      center.z + Math.cos(angle) * radius,
    );
    outTarget.copy(center);
    return;
  }

  curve.getPointAt(t, outPos);
  const lookAheadT = Math.min(1, t + 0.08);
  curve.getPointAt(lookAheadT, outTarget);
  outTarget.lerp(center, 0.72);
}

function createFlythroughCurve(
  center: T.Vector3,
  span: number,
): T.CatmullRomCurve3 {
  const s = span;
  return new T.CatmullRomCurve3([
    new T.Vector3(center.x - s * 2.6, center.y + s * 1.15, center.z + s * 2.2),
    new T.Vector3(center.x - s * 1.1, center.y + s * 0.42, center.z + s * 1.0),
    new T.Vector3(
      center.x + s * 0.25,
      center.y + s * 0.24,
      center.z + s * 0.55,
    ),
    new T.Vector3(center.x + s * 1.6, center.y + s * 0.55, center.z - s * 0.8),
    new T.Vector3(center.x + s * 2.4, center.y + s * 1.05, center.z - s * 2.1),
  ]);
}

async function selectWebCodecsVideoConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<{
  config: VideoEncoderConfig;
  muxCodec: "V_VP9" | "V_VP8";
  label: string;
} | null> {
  if (typeof VideoEncoder !== "function" || typeof VideoFrame !== "function") {
    return null;
  }
  const candidates: Array<{
    codec: string;
    muxCodec: "V_VP9" | "V_VP8";
    label: string;
  }> = [
    {
      codec: "vp09.00.10.08",
      muxCodec: "V_VP9",
      label: "WebCodecs VP9 (WebM)",
    },
    { codec: "vp8", muxCodec: "V_VP8", label: "WebCodecs VP8 (WebM)" },
  ];

  for (const c of candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: c.codec,
        width,
        height,
        bitrate,
        framerate: fps,
      });
      if (support.supported && support.config) {
        return { config: support.config, muxCodec: c.muxCodec, label: c.label };
      }
    } catch {
      // Try next codec candidate.
    }
  }
  return null;
}

function selectMediaRecorderMime(preferMp4: boolean): {
  mime: string;
  ext: "mp4" | "webm";
  label: string;
} | null {
  if (typeof MediaRecorder !== "function") return null;
  const mp4Candidates = [
    {
      mime: "video/mp4;codecs=avc1.42E01E",
      ext: "mp4" as const,
      label: "MediaRecorder MP4 (H.264)",
    },
    { mime: "video/mp4", ext: "mp4" as const, label: "MediaRecorder MP4" },
  ];
  const webmCandidates = [
    {
      mime: "video/webm;codecs=vp9",
      ext: "webm" as const,
      label: "MediaRecorder WebM (VP9)",
    },
    {
      mime: "video/webm;codecs=vp8",
      ext: "webm" as const,
      label: "MediaRecorder WebM (VP8)",
    },
    { mime: "video/webm", ext: "webm" as const, label: "MediaRecorder WebM" },
  ];
  const list = preferMp4
    ? [...mp4Candidates, ...webmCandidates]
    : [...webmCandidates, ...mp4Candidates];

  for (const c of list) {
    if (MediaRecorder.isTypeSupported(c.mime)) return c;
  }
  return null;
}

export interface ExportCameraVideoInput {
  sourceCanvas: HTMLCanvasElement;
  camera: T.PerspectiveCamera | T.OrthographicCamera;
  center: T.Vector3;
  span: number;
  options: VideoExportOptions;
  signal: AbortSignal;
  renderFrame: () => void;
  stepSimulation: (deltaSec: number) => void;
  onProgress: (state: VideoExportState) => void;
}

/**
 * Exports a deterministic camera turntable or canyon flythrough video using
 * WebCodecs (`VideoEncoder` -> built-in WebM muxer) with automatic fallback
 * to `MediaRecorder` (MP4 where supported, else WebM).
 */
export async function exportCameraVideo(
  input: ExportCameraVideoInput,
): Promise<void> {
  const { options, signal, camera, center, span, sourceCanvas } = input;
  const totalFrames = Math.max(
    2,
    Math.round(options.fps * options.durationSec),
  );
  const dims = resolutionDims(options.resolution);
  const bitrate =
    options.bitrateBps ??
    (options.resolution === "1080p" ? 8_000_000 : 4_500_000);
  const curve = createFlythroughCurve(center, span);

  const savedPos = camera.position.clone();
  const savedQuat = camera.quaternion.clone();
  const tmpPos = new T.Vector3();
  const tmpTarget = new T.Vector3();

  // Offscreen blit canvas ensures exact even export dimensions regardless of viewport size.
  const blitCanvas = document.createElement("canvas");
  blitCanvas.width = dims.w;
  blitCanvas.height = dims.h;
  const blitCtx = blitCanvas.getContext("2d");
  if (!blitCtx) {
    throw new Error("Could not create 2D staging canvas for video export.");
  }

  const drawFrameToBlit = () => {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const srcAspect = sw / Math.max(1, sh);
    const dstAspect = dims.w / dims.h;
    let drawW = dims.w;
    let drawH = dims.h;
    let offX = 0;
    let offY = 0;
    if (srcAspect > dstAspect) {
      drawW = dims.h * srcAspect;
      offX = (dims.w - drawW) * 0.5;
    } else {
      drawH = dims.w / srcAspect;
      offY = (dims.h - drawH) * 0.5;
    }
    blitCtx.fillStyle = "#171816";
    blitCtx.fillRect(0, 0, dims.w, dims.h);
    blitCtx.drawImage(sourceCanvas, offX, offY, drawW, drawH);
  };

  const restoreCamera = () => {
    camera.position.copy(savedPos);
    camera.quaternion.copy(savedQuat);
    camera.updateMatrixWorld(true);
    input.renderFrame();
  };

  try {
    // Prefer WebCodecs when WebM requested or MP4 MediaRecorder unavailable.
    const wc =
      options.format === "webm"
        ? await selectWebCodecsVideoConfig(dims.w, dims.h, options.fps, bitrate)
        : null;

    if (wc) {
      const muxer = new SimpleWebmMuxer(
        dims.w,
        dims.h,
        wc.muxCodec,
        options.durationSec * 1000,
      );
      let encodeError: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk) => {
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          muxer.addVideoChunk(
            data,
            chunk.timestamp / 1000,
            chunk.type === "key",
          );
        },
        error: (err) => {
          encodeError = err instanceof Error ? err : new Error(String(err));
        },
      });
      encoder.configure(wc.config);

      const frameDurationUs = Math.round(1_000_000 / options.fps);
      const dtSec = 1 / options.fps;

      for (let i = 0; i < totalFrames; i++) {
        if (signal.aborted) {
          encoder.close();
          input.onProgress({
            status: "cancelled",
            progress: i / totalFrames,
            frame: i,
            totalFrames,
            codecLabel: wc.label,
            outputUrl: null,
            outputFilename: null,
            error: null,
          });
          return;
        }
        if (encodeError) throw encodeError;

        const t = i / (totalFrames - 1);
        sampleCameraPose(
          options.mode,
          t,
          center,
          span,
          tmpPos,
          tmpTarget,
          curve,
        );
        camera.position.copy(tmpPos);
        camera.lookAt(tmpTarget);
        camera.updateMatrixWorld(true);
        input.stepSimulation(dtSec);
        input.renderFrame();
        drawFrameToBlit();

        const frame = new VideoFrame(blitCanvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        encoder.encode(frame, { keyFrame: i % options.fps === 0 });
        frame.close();

        input.onProgress({
          status: "encoding",
          progress: (i + 1) / totalFrames,
          frame: i + 1,
          totalFrames,
          codecLabel: wc.label,
          outputUrl: null,
          outputFilename: null,
          error: null,
        });

        await new Promise<void>((r) => setTimeout(r, 0));
      }

      input.onProgress({
        status: "finalizing",
        progress: 1,
        frame: totalFrames,
        totalFrames,
        codecLabel: wc.label,
        outputUrl: null,
        outputFilename: null,
        error: null,
      });

      await encoder.flush();
      encoder.close();

      const blob = muxer.finalize();
      const url = URL.createObjectURL(blob);
      const filename = `forgen-${options.mode}-${options.resolution}.webm`;
      input.onProgress({
        status: "complete",
        progress: 1,
        frame: totalFrames,
        totalFrames,
        codecLabel: wc.label,
        outputUrl: url,
        outputFilename: filename,
        error: null,
      });
      return;
    }

    // Fallback: MediaRecorder (supports MP4 where browser provides H.264, else WebM).
    const mr = selectMediaRecorderMime(options.format === "mp4");
    if (!mr) {
      throw new Error(
        "Neither WebCodecs VideoEncoder nor MediaRecorder video export is supported in this browser.",
      );
    }

    const stream = blitCanvas.captureStream(0);
    const track = stream.getVideoTracks()[0] as
      CanvasCaptureMediaStreamTrack | undefined;
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, {
      mimeType: mr.mime,
      videoBitsPerSecond: bitrate,
    });
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    recorder.start();
    const dtSec = 1 / options.fps;
    const frameIntervalMs = 1000 / options.fps;

    for (let i = 0; i < totalFrames; i++) {
      if (signal.aborted) {
        recorder.stop();
        await stopped;
        stream.getTracks().forEach((tr) => tr.stop());
        input.onProgress({
          status: "cancelled",
          progress: i / totalFrames,
          frame: i,
          totalFrames,
          codecLabel: mr.label,
          outputUrl: null,
          outputFilename: null,
          error: null,
        });
        return;
      }

      const t = i / (totalFrames - 1);
      sampleCameraPose(options.mode, t, center, span, tmpPos, tmpTarget, curve);
      camera.position.copy(tmpPos);
      camera.lookAt(tmpTarget);
      camera.updateMatrixWorld(true);
      input.stepSimulation(dtSec);
      input.renderFrame();
      drawFrameToBlit();
      track?.requestFrame?.();

      input.onProgress({
        status: "encoding",
        progress: (i + 1) / totalFrames,
        frame: i + 1,
        totalFrames,
        codecLabel: mr.label,
        outputUrl: null,
        outputFilename: null,
        error: null,
      });

      await new Promise<void>((r) => setTimeout(r, frameIntervalMs));
    }

    input.onProgress({
      status: "finalizing",
      progress: 1,
      frame: totalFrames,
      totalFrames,
      codecLabel: mr.label,
      outputUrl: null,
      outputFilename: null,
      error: null,
    });

    recorder.stop();
    await stopped;
    stream.getTracks().forEach((tr) => tr.stop());

    const blob = new Blob(chunks, { type: mr.mime });
    const url = URL.createObjectURL(blob);
    const filename = `forgen-${options.mode}-${options.resolution}.${mr.ext}`;
    input.onProgress({
      status: "complete",
      progress: 1,
      frame: totalFrames,
      totalFrames,
      codecLabel: mr.label,
      outputUrl: url,
      outputFilename: filename,
      error: null,
    });
  } finally {
    restoreCamera();
  }
}
