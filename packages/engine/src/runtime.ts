import {
  loadSculta,
  type ScultaSession,
  type ScultaExportFormat,
  type ScultaView,
  type ScultaObservation,
  type ScultaUnit,
} from "sculta-3d";
import { expand } from "./macros";
export interface Request {
  id: number;
  method:
    | "eval"
    | "inspect"
    | "lint"
    | "tx"
    | "export"
    | "spec"
    | "init"
    | "convertInstances";
  code?: string;
  unit?: ScultaUnit;
  action?: "checkpoint" | "rollback" | "undo" | "reset";
  tag?: string;
  format?: string;
  options?: {
    part?: string;
    size?: number;
    view?: ScultaView;
    transparent?: boolean;
  };
  max: number;
  strict?: boolean;
}
export interface Response {
  id: number;
  value?: unknown;
  error?: string;
  fatal?: boolean;
}
function observation(o: ScultaObservation) {
  return {
    ...o,
    parts: Object.fromEntries(
      Object.entries(o.parts).map(([id, p]) => [
        id,
        { ...p, bbox: [p.bbox_min, p.bbox_max] },
      ]),
    ),
    error: o.ok ? null : o.text,
  };
}
export type Observation = ReturnType<typeof observation>;
export async function runtime(wasm: URL) {
  const engine = await loadSculta(wasm);
  let s: ScultaSession = engine.createSession();
  function run(r: Request) {
    switch (r.method) {
      case "init":
        return true;
      case "eval": {
        const { script, prefix } = expand(r.code!);
        try {
          return observation(
            s.eval(script, { strict: r.strict ?? true, unit: r.unit }),
          );
        } catch (e) {
          if (e instanceof WebAssembly.RuntimeError) throw e;
          const text = (e as Error).message.replace(
            /line (\d+)/g,
            (_, n) => "line " + Math.max(1, Number(n) - prefix),
          );
          return {
            ...observation(s.inspect()),
            ok: false,
            diff: "",
            error: text,
            text,
          };
        }
      }
      case "convertInstances": {
        // Reimport world-space nodes so instance translations are converted with the solids.
        const glb = s.exportSceneBytes("glb");
        if (glb.length > r.max)
          throw Error("Geometry output exceeds byte limit");
        const target = engine.createSession();
        try {
          target.insertAsset("scene.glb", glb);
          const result = target.eval('load_scene("scene.glb")', {
            unit: r.unit,
            strict: true,
          });
          if (!result.ok) throw Error(result.text);
          return target.exportSceneBytes(r.format as ScultaExportFormat);
        } finally {
          target.free();
        }
      }
      case "inspect":
        return observation(s.inspect());
      case "lint":
        return s.lint({ includeRawBox: true });
      case "spec":
        return engine.spec();
      case "tx":
        if (r.action === "reset") {
          s.free();
          s = engine.createSession();
          return "reset";
        }
        return s.tx(r.action!, r.tag);
      case "export": {
        const opts = r.options ?? {},
          fmt = r.format as ScultaExportFormat;
        if (fmt === "png")
          return s.exportViewPngBytes({
            ...opts,
            scene: !opts.part,
            labels: opts.view === "quad",
          });
        return opts.part ? s.exportBytes(fmt, opts) : s.exportSceneBytes(fmt);
      }
    }
  }
  return (r: Request): Response => {
    try {
      const value = run(r);
      if (
        (value instanceof Uint8Array
          ? value.byteLength
          : new TextEncoder().encode(JSON.stringify(value)).length) > r.max
      ) {
        if (r.method === "eval" && (value as Observation).ok) s.tx("undo");
        throw Error("Geometry output exceeds byte limit");
      }
      return { id: r.id, value };
    } catch (e) {
      return {
        id: r.id,
        fatal: e instanceof WebAssembly.RuntimeError,
        error: (e as Error).message.slice(0, 4096),
      };
    }
  };
}
