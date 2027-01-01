// Post-export PBR ground material & scene metadata injector for Forgen v0.2.5.
// Applies real CC0 Poly Haven / ambientCG PBR textures (snow, grass, dirt, rock, sand)
// with world-space triplanar UVs + slope/height vertex shading, frost-tints winter conifers,
// and embeds asset.extras.forgenScene for atmospheric preview rendering.

import type { SceneMeta } from "./scene_pipeline";
import jpeg from "jpeg-js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

const GROUND_TEX_FILES = [
  "forgen_tex_snow_diff.jpg",
  "forgen_tex_snow_nor.jpg",
  "forgen_tex_grass_diff.jpg",
  "forgen_tex_grass_nor.jpg",
  "forgen_tex_dirt_diff.jpg",
  "forgen_tex_dirt_nor.jpg",
  "forgen_tex_rock_diff.jpg",
  "forgen_tex_rock_nor.jpg",
  "forgen_tex_sand_diff.jpg",
  "forgen_tex_sand_nor.jpg",
  "forgen_tex_snow_orm.jpg",
  "forgen_tex_grass_orm.jpg",
  "forgen_tex_dirt_orm.jpg",
  "forgen_tex_rock_orm.jpg",
  "forgen_tex_sand_orm.jpg",
  "forgen_tex_snow_disp.jpg",
  "forgen_tex_grass_disp.jpg",
  "forgen_tex_dirt_disp.jpg",
  "forgen_tex_rock_disp.jpg",
  "forgen_tex_sand_disp.jpg",
] as const;

let cachedTex: Promise<Map<string, Uint8Array>> | undefined;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readTexFile(name: string): Promise<Uint8Array> {
  const file = name + ".gz";
  const here = new URL("./bundled/" + file, import.meta.url);
  if (here.protocol === "file:") {
    const { readFile } = (
      process as unknown as {
        getBuiltinModule(id: string): typeof import("node:fs/promises");
      }
    ).getBuiltinModule("node:fs/promises");
    const candidates = [
      here,
      new URL("../packages/engine/assets/bundled/" + file, import.meta.url),
      new URL("../../packages/engine/assets/bundled/" + file, import.meta.url),
    ];
    let last: unknown;
    for (const c of candidates) {
      try {
        return new Uint8Array(await readFile(c));
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }
  const urls = [here, new URL("/bundled/" + file, here)];
  for (const u of urls) {
    const res = await fetch(u);
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
  }
  throw Error("Bundled ground texture missing: " + name);
}

export function sceneGroundTextures(): Promise<Map<string, Uint8Array>> {
  cachedTex ??= (async () => {
    const map = new Map<string, Uint8Array>();
    for (const f of GROUND_TEX_FILES) {
      try {
        map.set(f, await gunzip(await readTexFile(f)));
      } catch {
        // Optional fallback if running without ground textures
      }
    }
    return map;
  })();
  return cachedTex;
}

function pad4(n: number): number {
  return (4 - (n % 4)) % 4;
}

function splitGlb(bytes: Uint8Array): { doc: GDoc; bin: Uint8Array } | null {
  if (bytes.length < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jlen)),
  ) as GDoc;
  return { doc, bin: bytes.subarray(20 + jlen + 8) };
}

function joinGlb(doc: GDoc, bin: Uint8Array): Uint8Array {
  const binPad = pad4(bin.length);
  const binLen = bin.length + binPad;
  doc.buffers[0].byteLength = binLen;
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const jPad = pad4(json.length);
  const jsonLen = json.length + jPad;
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const o = new Uint8Array(total);
  const dv = new DataView(o.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  o.set(json, 20);
  o.fill(0x20, 20 + json.length, 20 + jsonLen);
  const bo = 20 + jsonLen;
  dv.setUint32(bo, binLen, true);
  dv.setUint32(bo + 4, 0x004e4942, true);
  o.set(bin, bo + 8);
  return o;
}

class GlbBuilder {
  doc: GDoc;
  bin0: Uint8Array;
  chunks: Uint8Array[] = [];
  length: number;
  constructor(doc: GDoc, bin: Uint8Array) {
    this.doc = doc;
    this.bin0 = bin;
    const p = pad4(bin.length);
    if (p) this.chunks.push(new Uint8Array(p));
    this.length = bin.length + p;
    doc.bufferViews ??= [];
    doc.accessors ??= [];
  }
  append(data: Uint8Array, target?: number): number {
    const pad = pad4(this.length);
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    const bv: GDoc = { buffer: 0, byteOffset: this.length, byteLength: data.length };
    if (target) bv.target = target;
    this.doc.bufferViews.push(bv);
    this.chunks.push(data);
    this.length += data.length;
    return this.doc.bufferViews.length - 1;
  }
  finish(): Uint8Array {
    const out = new Uint8Array(this.length);
    out.set(this.bin0, 0);
    let p = this.bin0.length;
    for (const c of this.chunks) {
      out.set(c, p);
      p += c.length;
    }
    return out;
  }
  floats(accIdx: number): Float32Array {
    const a = this.doc.accessors[accIdx];
    const bv = this.doc.bufferViews[a.bufferView];
    const n = a.type === "VEC2" ? 2 : a.type === "VEC3" ? 3 : 1;
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const dv = new DataView(this.bin0.buffer, this.bin0.byteOffset, this.bin0.byteLength);
    const stride = bv.byteStride ?? n * 4;
    const out = new Float32Array(a.count * n);
    for (let k = 0; k < a.count; k++)
      for (let c = 0; c < n; c++)
        out[k * n + c] = dv.getFloat32(off + k * stride + c * 4, true);
    return out;
  }
  addFloats(data: Float32Array, type: "VEC2" | "VEC3"): number {
    const bv = this.append(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      34962,
    );
    const n = type === "VEC2" ? 2 : 3;
    this.doc.accessors.push({
      bufferView: bv,
      componentType: 5126,
      count: data.length / n,
      type,
    });
    return this.doc.accessors.length - 1;
  }
  addImage(data: Uint8Array, mime: string): number {
    const bv = this.append(data);
    this.doc.images ??= [];
    this.doc.textures ??= [];
    this.doc.images.push({ bufferView: bv, mimeType: mime });
    this.doc.textures.push({ source: this.doc.images.length - 1 });
    return this.doc.textures.length - 1;
  }
}

interface BiomeMatCfg {
  texTag: "snow" | "grass" | "dirt" | "rock" | "sand";
  uvScale: number;
  baseFactor: [number, number, number, number];
  roughness: number;
  slopeRockColor: [number, number, number];
  flatTint: [number, number, number];
}

const MAT_CONFIGS: Record<string, BiomeMatCfg> = {
  scene_snow: {
    texTag: "snow",
    uvScale: 0.34,
    baseFactor: [0.96, 0.98, 1.0, 1],
    roughness: 0.78,
    slopeRockColor: [0.44, 0.48, 0.54],
    flatTint: [0.96, 0.98, 1.0],
  },
  scene_grass: {
    texTag: "grass",
    uvScale: 0.34,
    baseFactor: [0.84, 0.92, 0.76, 1],
    roughness: 0.90,
    slopeRockColor: [0.48, 0.45, 0.40],
    flatTint: [0.88, 0.95, 0.80],
  },
  scene_dirt: {
    texTag: "dirt",
    uvScale: 0.34,
    baseFactor: [0.88, 0.84, 0.78, 1],
    roughness: 0.92,
    slopeRockColor: [0.44, 0.42, 0.40],
    flatTint: [0.92, 0.86, 0.78],
  },
  scene_dirt_road: {
    texTag: "dirt",
    uvScale: 0.40,
    baseFactor: [0.86, 0.76, 0.64, 1],
    roughness: 0.94,
    slopeRockColor: [0.68, 0.60, 0.50],
    flatTint: [0.96, 0.88, 0.78],
  },
  scene_sand: {
    texTag: "sand",
    uvScale: 0.34,
    baseFactor: [0.96, 0.74, 0.56, 1],
    roughness: 0.92,
    slopeRockColor: [0.66, 0.42, 0.28],
    flatTint: [0.98, 0.82, 0.66],
  },
};

export function applySceneMaterials(
  glb: Uint8Array,
  sceneMeta: SceneMeta | undefined,
  textures: Map<string, Uint8Array>,
): Uint8Array {
  if (!sceneMeta) return glb;
  const split = splitGlb(glb);
  if (!split) return glb;
  const { doc, bin } = split;

  doc.asset ??= { version: "2.0" };
  doc.asset.extras ??= {};
  doc.asset.extras.forgenScene = sceneMeta;

  const mats: GDoc[] = doc.materials ?? [];
  const b = new GlbBuilder(doc, bin);
  const embeddedTex = new Map<string, number>();

  const getTexIdx = (file: string): number | undefined => {
    if (embeddedTex.has(file)) return embeddedTex.get(file);
    const bytes = textures.get(file);
    if (!bytes) return undefined;
    const ti = b.addImage(bytes, "image/jpeg");
    embeddedTex.set(file, ti);
    return ti;
  };

  const groundMatMap = new Map<number, BiomeMatCfg>();
  for (let mi = 0; mi < mats.length; mi++) {
    const m = mats[mi];
    const name = String(m.name ?? "");
    const cfg = MAT_CONFIGS[name];
    if (cfg) {
      groundMatMap.set(mi, cfg);
      const diffTi = getTexIdx("forgen_tex_" + cfg.texTag + "_diff.jpg");
      const norTi = getTexIdx("forgen_tex_" + cfg.texTag + "_nor.jpg");
      m.pbrMetallicRoughness = {
        baseColorFactor: cfg.baseFactor,
        metallicFactor: 0,
        roughnessFactor: cfg.roughness,
        ...(diffTi !== undefined ? { baseColorTexture: { index: diffTi } } : {}),
      };
      if (norTi !== undefined) {
        m.normalTexture = { index: norTi, scale: 1.0 };
      }
      const ormTi = getTexIdx("forgen_tex_" + cfg.texTag + "_orm.jpg");
      if (ormTi !== undefined) {
        m.pbrMetallicRoughness.metallicRoughnessTexture = { index: ormTi };
        m.pbrMetallicRoughness.roughnessFactor = 1;
        m.occlusionTexture = { index: ormTi, strength: 0.85 };
      }
      m.extras = { ...(m.extras ?? {}), forgenGround: cfg.texTag };
    }
    if (
      sceneMeta.biome === "snowy_forest" &&
      /^bundled_nature_(?:fir|pine)_/.test(name)
    ) {
      m.pbrMetallicRoughness ??= {};
      const bf = m.pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1];
      m.pbrMetallicRoughness.baseColorFactor = [
        Math.min(1, bf[0] * 0.88 + 0.14),
        Math.min(1, bf[1] * 0.94 + 0.14),
        Math.min(1, bf[2] * 0.98 + 0.16),
        bf[3] ?? 1,
      ];
    }
  }

  if (groundMatMap.size > 0) {
    for (const mesh of doc.meshes ?? []) {
      for (const prim of mesh.primitives ?? []) {
        const cfg = groundMatMap.get(prim.material);
        if (!cfg || prim.attributes?.POSITION === undefined) continue;
        const pos = b.floats(prim.attributes.POSITION);
        const norm =
          prim.attributes.NORMAL !== undefined
            ? b.floats(prim.attributes.NORMAL)
            : null;
        const nv = pos.length / 3;
        const uv = new Float32Array(nv * 2);
        const col = new Float32Array(nv * 3);
        const sc = cfg.uvScale;
        const [sr, sg, sb] = cfg.slopeRockColor;
        const [fr, fg, fb] = cfg.flatTint;
        for (let i = 0; i < nv; i++) {
          const x = pos[i * 3];
          const y = pos[i * 3 + 1];
          const z = pos[i * 3 + 2];
          uv[i * 2] = x * sc;
          uv[i * 2 + 1] = z * sc;
          const ny = norm ? Math.max(0, Math.min(1, norm[i * 3 + 1])) : 1;
          const slopeT = Math.max(0, Math.min(1, (0.94 - ny) / 0.34));
          const driftVar = 0.95 + 0.08 * Math.sin(x * 0.18 + z * 0.14) * Math.cos(y * 0.35);
          col[i * 3] = Math.min(1, (fr * (1 - slopeT) + sr * slopeT) * driftVar);
          col[i * 3 + 1] = Math.min(1, (fg * (1 - slopeT) + sg * slopeT) * driftVar);
          col[i * 3 + 2] = Math.min(1, (fb * (1 - slopeT) + sb * slopeT) * driftVar);
        }
        prim.attributes.TEXCOORD_0 = b.addFloats(uv, "VEC2");
        prim.attributes.COLOR_0 = b.addFloats(col, "VEC3");
      }
    }
  }

  return joinGlb(doc, b.finish());
}
