import { verifyCar } from "./vehicle";
import {
  loadSculta,
  type ScultaSession,
  type ScultaExportFormat,
  type ScultaView,
  type ScultaObservation,
  type ScultaUnit,
} from "sculta-3d";
import { levels, type Detail } from "../../shared/src/detail";
import { prepare } from "./terrain";
import { colorize, triangles } from "./terrain/glb";
import { expand } from "./macros";
import {
  bundledAssets,
  registerBundledAssets,
  applyBundledLod,
  acceptBundledSolids,
  restoreBundledMaterials,
} from "./bundled_assets";
import { extractHdCustomization, type HdCustomization } from "./hd_customize";
import { applyCanyonMaterials, canyonTextures } from "./canyon_materials";
import { extractSceneMeta, type SceneMeta } from "./scene_pipeline";
import { applySceneMaterials, sceneGroundTextures } from "./scene_materials";
import { optimizeSceneGlb } from "./glb_optimize";
import { upgradeTerrain } from "./terrain_hd";
import { prepareSimplifier } from "./bundled_lod";
import { renderGlbToPng } from "./glb_preview";
export interface Request {
  id: number;
  method:
    | "game"
    | "eval"
    | "inspect"
    | "lint"
    | "tx"
    | "export"
    | "spec"
    | "init"
    | "convertInstances";
  game?: import("../../shared/src").GameOptions;
  bytes?: Uint8Array;
  detail?: Detail;
  budget?: number;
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
  const bundled = await bundledAssets();
  const canyonTex = await canyonTextures();
  const groundTex = await sceneGroundTextures();
  await prepareSimplifier();
  let s: ScultaSession = engine.createSession();
  registerBundledAssets(s, bundled);
  let terrain: ReturnType<typeof prepare>["terrain"];
  let vehiclePaint: [number, number, number] | undefined;
  let hdCustom: HdCustomization | undefined;
  let sceneMeta: SceneMeta | undefined;
  let loadedFiles: string[] = [];

  async function run(r: Request) {
    switch (r.method) {
      case "init":
        return true;
      case "eval": {
        let map: number[] = [],
          prefix = 0;
        try {
          for (
            let index = levels.indexOf(r.detail ?? "standard");
            index >= (r.budget ? -1 : 0);
            index--
          ) {
            const prepared = prepare(
              r.code!,
              levels[Math.max(0, index)],
              (k, b) => s.insertAsset(k, b),
            );
            map = prepared.map;
            const nextHdCustom = extractHdCustomization(prepared.script);
            const nextSceneMeta = extractSceneMeta(prepared.script);
            const expanded = expand(prepared.script);
            prefix = expanded.prefix + 1;
            const scaled = expanded.script.replace(
              /\b(segs|rings)\s*=\s*(\d+)\b(?![.\w*/+-])/g,
              (all, key, n) =>
                r.budget && index < levels.indexOf(r.detail!) && +n > 12
                  ? key +
                    "=" +
                    Math.max(
                      8,
                      Math.round(n * 2 ** (index - levels.indexOf(r.detail!))),
                    )
                  : all,
            );
            const lod = await applyBundledLod(
              scaled,
              levels[Math.max(0, index)],
              bundled,
              (k, b) => s.insertAsset(k, b),
              nextHdCustom,
            );
            const o = acceptBundledSolids(
              observation(
                s.eval(
                  "detail = " +
                    Math.min(4, Math.max(1, index + 1)) +
                    "\n" +
                    lod.script,
                  {
                    strict: lod.bundled ? false : (r.strict ?? true),
                    unit: r.unit,
                  },
                ),
              ),
              lod.bundled,
            );
            if (!o.ok) throw Error(o.text);
            if (prepared.car) {
              try {
                const checks = verifyCar(prepared.car, o.parts);
                if (checks.trim()) {
                  const result = s.eval(checks, { strict: true });
                  if (!result.ok) throw Error(result.text);
                }
              } catch (e) {
                s.tx("undo");
                throw e;
              }
            }
            const sceneTris = /\binsts=[1-9]/.test(o.text)
              ? triangles(s.exportSceneBytes("glb"))
              : Object.values(o.parts).reduce((n, p) => n + p.tris, 0);
            if (!r.budget || sceneTris <= r.budget) {
              terrain = prepared.terrain ?? terrain;
              vehiclePaint =
                prepared.car?.paintRgb ?? (prepared.car ? undefined : vehiclePaint);
              hdCustom = nextHdCustom ?? (lod.bundled ? hdCustom : undefined);
              sceneMeta = nextSceneMeta ?? (lod.bundled ? sceneMeta : undefined);
              loadedFiles = lod.loadedFiles;
              return {
                ...o,
                sceneTris,
                resolution: levels[Math.max(0, index)],
              };
            }
            s.tx("undo");
          }
          throw Error(
            "Scene exceeds " + r.budget + " triangles after reducing detail",
          );
        } catch (e) {
          if (e instanceof WebAssembly.RuntimeError) throw e;
          const text = (e as Error).message.replace(
            /line (\d+)/g,
            (_, n) =>
              "line " +
              (map[Number(n) - prefix - 1] ?? Math.max(1, Number(n) - prefix)),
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
        if (r.format === "stl") {
          const bytes = s.exportSceneBytes("stl");
          const metres: Record<string, number> = {
            m: 1,
            mm: 0.001,
            cm: 0.01,
            um: 0.000001,
            in: 0.0254,
            ft: 0.3048,
          };
          const factor = metres[r.tag!] / metres[r.unit!],
            view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
          for (let face = 84; face + 50 <= bytes.length; face += 50)
            for (let j = face + 12; j < face + 48; j += 4)
              view.setFloat32(j, view.getFloat32(j, true) * factor, true);
          return bytes;
        }
        const scene = s.inspect();
        if (Object.values(scene.parts).reduce((n, p) => n + p.tris, 0) > 200000)
          throw Error(
            "Use source units or binary STL for dense instance exports",
          );
        const glb = s.exportSceneBytes("glb");
        if (glb.length > Math.min(32000000, r.max) || triangles(glb) > 200000)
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
        return s.lint({ includeRawBox: true, profile: "visual" });
      case "spec":
        return r.tag ? engine.specTopic(r.tag) : engine.spec();
      case "tx":
        if (r.action === "reset") {
          terrain = undefined;
          vehiclePaint = undefined;
          hdCustom = undefined;
          sceneMeta = undefined;
          loadedFiles = [];
          s.free();
          s = engine.createSession();
          registerBundledAssets(s, bundled);
          return "reset";
        }
        return s.tx(r.action!, r.tag);
      case "export": {
        const opts = r.options ?? {},
          fmt = r.format as ScultaExportFormat;
        if (fmt === "png") {
          try {
            const rawGlb = opts.part
              ? s.exportBytes("glb", opts)
              : s.exportSceneBytes("glb");
            const restoredGlb = applySceneMaterials(
              applyCanyonMaterials(
                restoreBundledMaterials(rawGlb, bundled, vehiclePaint, hdCustom, loadedFiles),
                canyonTex,
              ),
              sceneMeta,
              groundTex,
            );
            const optimizedGlb = optimizeSceneGlb(upgradeTerrain(restoredGlb, sceneMeta, groundTex), sceneMeta);
            const finalGlb = terrain ? colorize(optimizedGlb, terrain) : optimizedGlb;
            const rendered = renderGlbToPng(finalGlb, opts);
            if (rendered) return rendered;
          } catch {
            // Fall back to Sculta clay preview if GLB rasterization fails
          }
          return s.exportViewPngBytes({
            ...opts,
            scene: !opts.part,
            labels: opts.view === "quad",
          });
        }
        const b = opts.part
          ? s.exportBytes(fmt, opts)
          : s.exportSceneBytes(fmt);
        if (fmt !== "glb") return b;
        const restored = applySceneMaterials(
          applyCanyonMaterials(
            restoreBundledMaterials(b, bundled, vehiclePaint, hdCustom, loadedFiles),
            canyonTex,
          ),
          sceneMeta,
          groundTex,
        );
        const optimized = optimizeSceneGlb(upgradeTerrain(restored, sceneMeta, groundTex), sceneMeta);
        return terrain ? colorize(optimized, terrain) : optimized;
      }
    }
  }
  return async (r: Request): Promise<Response> => {
    try {
      const value = await run(r);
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
