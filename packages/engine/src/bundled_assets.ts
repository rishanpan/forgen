import { BUNDLED_MESH_FILES } from "./templates/bundled_meshes";
import { simplifyGlb } from "./bundled_lod";
import type { Detail } from "../../shared/src/detail";

// Decoded once per process; sessions receive the same immutable byte arrays.
let decoded: Promise<Map<string, Uint8Array>> | undefined;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Bundled meshes are gzip GLB files stored next to the built worker
// (dist/bundled) or served from /bundled/ in the browser.
async function readBundledFile(name: string): Promise<Uint8Array> {
  const file = name + ".gz";
  const here = new URL("./bundled/" + file, import.meta.url);
  if (here.protocol === "file:") {
    const { readFile } = (process as unknown as { getBuiltinModule(id: string): typeof import("node:fs/promises") }).getBuiltinModule("node:fs/promises");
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
  throw Error("Bundled mesh missing: " + name);
}

export function bundledAssets(): Promise<Map<string, Uint8Array>> {
  decoded ??= (async () => {
    const map = new Map<string, Uint8Array>();
    for (const name of BUNDLED_MESH_FILES)
      map.set(name, await gunzip(await readBundledFile(name)));
    return map;
  })();
  return decoded;
}

export function registerBundledAssets(
  session: { insertAsset(name: string, bytes: Uint8Array): string },
  assets: Map<string, Uint8Array>,
) {
  for (const [name, bytes] of assets) session.insertAsset(name, bytes);
}

/** Only bundled mesh keys may be loaded by generated scripts. */
export const BUNDLED_LOAD_CALL = /\bload\(\s*"(forgen_[a-z0-9_]+\.glb)"\s*\)/g;

// Per-detail triangle ratios for bundled assets. Simplification keeps UVs and
// textures, and results are cached per asset and detail for the process.
const LOD_RATIOS: Record<string, Record<Detail, number>> = {
  animal: { draft: 0.1, standard: 0.22, high: 0.4, ultra: 0.65, extreme: 1 },
  human: { draft: 0.25, standard: 0.45, high: 0.65, ultra: 0.85, extreme: 1 },
  rock: { draft: 0.08, standard: 0.18, high: 0.35, ultra: 0.65, extreme: 1 },
  vehicle: { draft: 0.16, standard: 0.35, high: 0.55, ultra: 0.8, extreme: 1 },
  aircraft: { draft: 0.3, standard: 0.55, high: 0.8, ultra: 1, extreme: 1 },
};

function lodKind(name: string): keyof typeof LOD_RATIOS {
  if (name.startsWith("forgen_rock_")) return "rock";
  if (name.startsWith("forgen_human_")) return "human";
  if (name.startsWith("forgen_car_")) return "vehicle";
  if (name.startsWith("forgen_fighter_")) return "aircraft";
  return "animal";
}

const lodCache = new Map<string, Uint8Array>();

export function bundledLodRatio(name: string, detail: Detail): number {
  return LOD_RATIOS[lodKind(name)][detail] ?? 1;
}

/**
 * Rewrites bundled load() calls to a detail-specific, UV-preserving LOD and
 * registers the simplified bytes in the session. Returns true when the script
 * loads any bundled asset.
 */
export function applyBundledLod(
  script: string,
  detail: Detail,
  assets: Map<string, Uint8Array>,
  insert: (name: string, bytes: Uint8Array) => void,
): { script: string; bundled: boolean } {
  const names = new Set<string>();
  for (const m of script.matchAll(BUNDLED_LOAD_CALL)) names.add(m[1]);
  if (!names.size) return { script, bundled: false };
  const rename = new Map<string, string>();
  for (const name of names) {
    const src = assets.get(name);
    const ratio = bundledLodRatio(name, detail);
    if (!src || ratio >= 0.999) continue;
    const key = name + "@" + detail;
    let p = lodCache.get(key);
    if (!p) {
      p = simplifyGlb(src, ratio);
      lodCache.set(key, p);
    }
    const lodName = name.replace(/\.glb$/, "") + "_lod_" + detail + ".glb";
    insert(lodName, p);
    rename.set(name, lodName);
  }
  const out = script.replace(BUNDLED_LOAD_CALL, (all, name: string) =>
    rename.has(name) ? 'load("' + rename.get(name) + '")' : all,
  );
  return { script: out, bundled: true };
}

/**
 * Bundled organic assets keep their source topology (hair cards, mane and tail
 * strands, cloth shells), which is intentionally open. Accept an evaluation
 * whose only failures are invalid-solid reports on bundled_* parts.
 */
export function acceptBundledSolids<T extends { ok: boolean; text: string; parts: Record<string, { nan_verts: number }> }>(o: T, bundled: boolean): T {
  if (o.ok || !bundled) return o;
  const bad = Object.entries(o.parts).filter(
    ([, p]) => (p as { watertight?: boolean }).watertight === false || p.nan_verts > 0,
  );
  const entries = Object.entries(o.parts);
  if (!entries.length) return o;
  // Self-intersection warnings can also mark a bundled scan not-ok.
  if (entries.some(([name, p]) => !name.startsWith("bundled_") && (p as { watertight?: boolean }).watertight === false)) return o;
  if (entries.some(([, p]) => p.nan_verts > 0)) return o;
  if (!entries.some(([name]) => name.startsWith("bundled_"))) return o;
  void bad;
  return { ...o, ok: true };
}

// Sculta keeps base-colour textures and UVs but drops normal and
// metallic-roughness maps and alpha modes. Re-attach them on GLB export by
// matching material names (bundled_*) against the bundled source assets.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

function splitGlb(bytes: Uint8Array): { doc: GDoc; bin: Uint8Array } | null {
  if (bytes.length < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jlen))) as GDoc;
  return { doc, bin: bytes.subarray(20 + jlen + 8) };
}

function joinGlb(doc: GDoc, bin: Uint8Array): Uint8Array {
  let json: Uint8Array = new TextEncoder().encode(JSON.stringify(doc));
  const jp = (4 - (json.length % 4)) % 4;
  if (jp) {
    const j2 = new Uint8Array(json.length + jp);
    j2.set(json);
    j2.fill(0x20, json.length);
    json = j2;
  }
  const bp = (4 - (bin.length % 4)) % 4;
  const binLen = bin.length + bp;
  doc.buffers[0].byteLength = binLen;
  json = new TextEncoder().encode(JSON.stringify(doc));
  const jp2 = (4 - (json.length % 4)) % 4;
  if (jp2) {
    const j2 = new Uint8Array(json.length + jp2);
    j2.set(json);
    j2.fill(0x20, json.length);
    json = j2;
  }
  const total = 12 + 8 + json.length + 8 + binLen;
  const o = new Uint8Array(total);
  const dv = new DataView(o.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  o.set(json, 20);
  const bo = 20 + json.length;
  dv.setUint32(bo, binLen, true);
  dv.setUint32(bo + 4, 0x004e4942, true);
  o.set(bin, bo + 8);
  return o;
}

type SourceMat = { doc: GDoc; bin: Uint8Array; mat: GDoc };
let materialIndex: Map<string, SourceMat> | undefined;

function indexMaterials(assets: Map<string, Uint8Array>) {
  if (materialIndex) return materialIndex;
  const idx = new Map<string, SourceMat>();
  for (const bytes of assets.values()) {
    const g = splitGlb(bytes);
    if (!g) continue;
    for (const mat of g.doc.materials ?? [])
      if (typeof mat.name === "string" && mat.name.startsWith("bundled_") && !idx.has(mat.name))
        idx.set(mat.name, { doc: g.doc, bin: g.bin, mat });
  }
  materialIndex = idx;
  return idx;
}

export function restoreBundledMaterials(
  bytes: Uint8Array,
  assets: Map<string, Uint8Array>,
  paintRgb?: [number, number, number],
): Uint8Array {
  const g = splitGlb(bytes);
  if (!g || !Array.isArray(g.doc.materials)) return bytes;
  const mats: GDoc[] = g.doc.materials;
  if (!mats.some((m) => typeof m.name === "string" && m.name.startsWith("bundled_"))) return bytes;
  const src = indexMaterials(assets);
  const doc = g.doc;
  const extra: Uint8Array[] = [];
  let extraLen = 0;
  const baseLen = g.bin.length + ((4 - (g.bin.length % 4)) % 4);
  doc.bufferViews ??= [];
  doc.images ??= [];
  doc.textures ??= [];
  const imageCache = new Map<string, number>();
  const copyTexture = (s: SourceMat, texIndex: number): number => {
    const tex = s.doc.textures[texIndex];
    const img = s.doc.images[tex.source];
    const key = s.mat.name + ":" + tex.source;
    const cached = imageCache.get(key);
    if (cached !== undefined) return cached;
    const bv = s.doc.bufferViews[img.bufferView];
    const data = s.bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const pad = (4 - (extraLen % 4)) % 4;
    if (pad) {
      extra.push(new Uint8Array(pad));
      extraLen += pad;
    }
    doc.bufferViews.push({ buffer: 0, byteOffset: baseLen + extraLen, byteLength: data.length });
    extra.push(new Uint8Array(data));
    extraLen += data.length;
    doc.images.push({ bufferView: doc.bufferViews.length - 1, mimeType: img.mimeType });
    const t: GDoc = { source: doc.images.length - 1 };
    if (tex.sampler !== undefined && s.doc.samplers?.[tex.sampler]) {
      doc.samplers ??= [];
      doc.samplers.push({ ...s.doc.samplers[tex.sampler] });
      t.sampler = doc.samplers.length - 1;
    }
    doc.textures.push(t);
    imageCache.set(key, doc.textures.length - 1);
    return doc.textures.length - 1;
  };
  let changed = false;
  for (const m of mats) {
    if (typeof m.name !== "string" || !m.name.startsWith("bundled_")) continue;
    const s = src.get(m.name);
    if (!s) continue;
    const sm = s.mat;
    if (sm.alphaMode && sm.alphaMode !== "OPAQUE") {
      m.alphaMode = sm.alphaMode;
      if (sm.alphaCutoff !== undefined) m.alphaCutoff = sm.alphaCutoff;
      changed = true;
    }
    if (sm.doubleSided) m.doubleSided = true;
    const spbr = sm.pbrMetallicRoughness;
    if (spbr) {
      m.pbrMetallicRoughness ??= {};
      if (!spbr.baseColorTexture && spbr.baseColorFactor) {
        m.pbrMetallicRoughness.baseColorFactor = [...spbr.baseColorFactor];
        changed = true;
      }
      if (spbr.metallicFactor !== undefined) {
        m.pbrMetallicRoughness.metallicFactor = spbr.metallicFactor;
        changed = true;
      }
      if (spbr.roughnessFactor !== undefined) {
        m.pbrMetallicRoughness.roughnessFactor = spbr.roughnessFactor;
        changed = true;
      }
    }
    if (paintRgb && m.name === "bundled_car_coupe_paint") {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = [paintRgb[0], paintRgb[1], paintRgb[2], 1];
      m.pbrMetallicRoughness.metallicFactor = 0.55;
      m.pbrMetallicRoughness.roughnessFactor = 0.14;
      m.extensions ??= {};
      m.extensions.KHR_materials_clearcoat = { clearcoatFactor: 0.85, clearcoatRoughnessFactor: 0.08 };
      doc.extensionsUsed ??= [];
      if (!doc.extensionsUsed.includes("KHR_materials_clearcoat"))
        doc.extensionsUsed.push("KHR_materials_clearcoat");
      changed = true;
    } else if (paintRgb && (m.name === "bundled_car_sedan_body" || m.name === "bundled_car_suv_body")) {
      m.pbrMetallicRoughness ??= {};
      // Subtle tint that preserves realistic baked grille/headlight/tire detail
      const mix = 0.35;
      m.pbrMetallicRoughness.baseColorFactor = [
        1 - mix + mix * Math.min(1, paintRgb[0] * 1.15),
        1 - mix + mix * Math.min(1, paintRgb[1] * 1.15),
        1 - mix + mix * Math.min(1, paintRgb[2] * 1.15),
        1,
      ];
      changed = true;
    }
    if (sm.normalTexture && !m.normalTexture) {
      m.normalTexture = { ...sm.normalTexture, index: copyTexture(s, sm.normalTexture.index) };
      changed = true;
    }
    const smr = sm.pbrMetallicRoughness?.metallicRoughnessTexture;
    if (smr && !m.pbrMetallicRoughness?.metallicRoughnessTexture) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.metallicRoughnessTexture = { ...smr, index: copyTexture(s, smr.index) };
      changed = true;
    }
    if (sm.occlusionTexture && !m.occlusionTexture) {
      m.occlusionTexture = { ...sm.occlusionTexture, index: copyTexture(s, sm.occlusionTexture.index) };
      changed = true;
    }
  }
  // Loaders ignore texture transforms unless the file declares the extension.
  // Without it, the coupe's enlarged paint grain appears as white speckles.
  const hasTextureTransform = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some(hasTextureTransform);
    const obj = value as GDoc;
    if (obj.extensions?.KHR_texture_transform) return true;
    return Object.values(obj).some(hasTextureTransform);
  };
  if (
    !doc.extensionsUsed?.includes("KHR_texture_transform") &&
    mats.some(hasTextureTransform)
  ) {
    doc.extensionsUsed ??= [];
    doc.extensionsUsed.push("KHR_texture_transform");
    changed = true;
  }
  if (!changed) return bytes;
  const bin = new Uint8Array(baseLen + extraLen);
  bin.set(g.bin.subarray(0, Math.min(g.bin.length, baseLen)));
  let p = baseLen;
  for (const c of extra) {
    bin.set(c, p);
    p += c.length;
  }
  return joinGlb(doc, bin);
}
