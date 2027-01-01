import { BUNDLED_MESH_FILES } from "./templates/bundled_meshes";
import { simplifyGlb } from "./bundled_lod";
import {
  bakeGlbPose,
  tweakCarWheels,
  type HdCustomization,
  type Rgb,
} from "./hd_customize";
import { HD_ASSET_BY_FILE } from "./hd_manifest";
import type { Detail } from "../../shared/src/detail";

const VALID_BUNDLED = new Set<string>(BUNDLED_MESH_FILES);

const MAX_DECODED_CACHE = 16;
const decodedCache = new Map<string, Uint8Array>();

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readBundledFile(name: string): Promise<Uint8Array> {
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
  throw Error("Bundled mesh missing: " + name);
}

export interface BundledAssetStore {
  get(name: string): Promise<Uint8Array | undefined>;
  getCached(name: string): Uint8Array | undefined;
  has(name: string): boolean;
  valuesCached(): IterableIterator<Uint8Array>;
}

const store: BundledAssetStore = {
  has(name: string): boolean {
    return VALID_BUNDLED.has(name);
  },
  getCached(name: string): Uint8Array | undefined {
    const v = decodedCache.get(name);
    if (v) {
      decodedCache.delete(name);
      decodedCache.set(name, v);
    }
    return v;
  },
  async get(name: string): Promise<Uint8Array | undefined> {
    if (!VALID_BUNDLED.has(name)) return undefined;
    const hit = store.getCached(name);
    if (hit) return hit;
    const raw = await gunzip(await readBundledFile(name));
    decodedCache.set(name, raw);
    if (decodedCache.size > MAX_DECODED_CACHE) {
      const oldest = decodedCache.keys().next().value;
      if (oldest) decodedCache.delete(oldest);
    }
    return raw;
  },
  valuesCached(): IterableIterator<Uint8Array> {
    return decodedCache.values();
  },
};

export async function bundledAssets(): Promise<BundledAssetStore> {
  return store;
}

export function registerBundledAssets(
  _session: { insertAsset(name: string, bytes: Uint8Array): string },
  _assets: BundledAssetStore,
) {
  // Assets are registered lazily per eval() in applyBundledLod() to keep WASM RAM low.
}

/** Only bundled mesh keys may be loaded by generated scripts. */
export const BUNDLED_LOAD_CALL = /\bload\(\s*"(forgen_[a-z0-9_]+\.glb)"\s*\)/g;

const LOD_RATIOS: Record<string, Record<Detail, number>> = {
  animal: { draft: 0.14, standard: 0.28, high: 0.45, ultra: 0.72, extreme: 1 },
  human: { draft: 0.35, standard: 0.55, high: 0.75, ultra: 0.9, extreme: 1 },
  hd_human: { draft: 1, standard: 1, high: 1, ultra: 1, extreme: 1 },
  rock: { draft: 0.08, standard: 0.18, high: 0.35, ultra: 0.65, extreme: 1 },
  vehicle: { draft: 0.18, standard: 0.36, high: 0.55, ultra: 0.8, extreme: 1 },
  aircraft: { draft: 0.3, standard: 0.55, high: 0.8, ultra: 1, extreme: 1 },
  nature: { draft: 1, standard: 1, high: 1, ultra: 1, extreme: 1 },
};

function lodKind(name: string): keyof typeof LOD_RATIOS {
  if (name.startsWith("forgen_rock_")) return "rock";
  if (
    name.startsWith("forgen_hd_police_") ||
    name.startsWith("forgen_hd_male_") ||
    name.startsWith("forgen_hd_female_")
  )
    return "hd_human";
  if (name.startsWith("forgen_human_")) return "human";
  if (name.startsWith("forgen_car_") || name.startsWith("forgen_hd_car_"))
    return "vehicle";
  if (name.startsWith("forgen_fighter_")) return "aircraft";
  // Nature scans are pre-built card LODs; mesh simplification would shred the alpha leaf cards.
  if (/^forgen_(tree|shrub|grass|detail)_/.test(name)) return "nature";
  return "animal";
}

const MAX_LOD_CACHE = 24;
const lodCache = new Map<string, Uint8Array>();

function setLodCache(key: string, val: Uint8Array) {
  lodCache.set(key, val);
  if (lodCache.size > MAX_LOD_CACHE) {
    const oldest = lodCache.keys().next().value;
    if (oldest) lodCache.delete(oldest);
  }
}

export function bundledLodRatio(name: string, detail: Detail): number {
  return LOD_RATIOS[lodKind(name)][detail] ?? 1;
}

export async function applyBundledLod(
  script: string,
  detail: Detail,
  assets: BundledAssetStore,
  insert: (name: string, bytes: Uint8Array) => void,
  hdCustom?: HdCustomization,
): Promise<{ script: string; bundled: boolean; loadedFiles: string[] }> {
  const names = new Set<string>();
  for (const m of script.matchAll(BUNDLED_LOAD_CALL)) names.add(m[1]);
  if (!names.size) return { script, bundled: false, loadedFiles: [] };

  const rename = new Map<string, string>();
  for (const name of names) {
    const src = await assets.get(name);
    if (!src) continue;
    const isHdHuman = lodKind(name) === "hd_human";
    const isHdCar = name.startsWith("forgen_hd_car_");
    const isHdAsset = name.startsWith("forgen_hd_");
    const pose =
      isHdAsset && (hdCustom?.pose || isHdHuman)
        ? (hdCustom?.pose ?? "standing")
        : "";
    const wheelScale = isHdCar && hdCustom?.wheelScale ? hdCustom.wheelScale : 1;
    const rideHeight = isHdCar && hdCustom?.rideHeight ? hdCustom.rideHeight : 0;
    const ratio = bundledLodRatio(name, detail);

    const needsTransform =
      ratio < 0.999 ||
      pose.length > 0 ||
      Math.abs(wheelScale - 1) >= 1e-3 ||
      Math.abs(rideHeight) >= 1e-3;

    if (!needsTransform) {
      insert(name, src);
      continue;
    }

    const key =
      name +
      "@" +
      detail +
      (pose ? "@p=" + pose : "") +
      (Math.abs(wheelScale - 1) >= 1e-3 ? "@ws=" + wheelScale.toFixed(2) : "") +
      (Math.abs(rideHeight) >= 1e-3 ? "@rh=" + rideHeight.toFixed(3) : "");

    let p = lodCache.get(key);
    if (!p) {
      let cur = src;
      if (pose) {
        try {
          cur = bakeGlbPose(cur, pose);
        } catch {
          // Keep source geometry if pose baking fails
        }
      }
      if (
        isHdCar &&
        (Math.abs(wheelScale - 1) >= 1e-3 || Math.abs(rideHeight) >= 1e-3)
      ) {
        try {
          cur = tweakCarWheels(cur, wheelScale, rideHeight);
        } catch {
          // Keep source geometry if wheel tweak fails
        }
      }
      if (ratio < 0.999) {
        try {
          cur = simplifyGlb(cur, ratio);
        } catch {
          // Keep unsimplified if meshopt rejects a primitive
        }
      }
      p = cur;
      setLodCache(key, p);
    }

    const safeTag = key.replace(/[^a-z0-9_]/gi, "_");
    const lodName = safeTag + ".glb";
    insert(lodName, p);
    rename.set(name, lodName);
  }

  const out = script.replace(BUNDLED_LOAD_CALL, (all, name: string) =>
    rename.has(name) ? 'load("' + rename.get(name) + '")' : all,
  );
  return { script: out, bundled: true, loadedFiles: [...names] };
}

export function acceptBundledSolids<
  T extends {
    ok: boolean;
    text: string;
    parts: Record<string, { nan_verts: number }>;
  },
>(o: T, bundled: boolean): T {
  if (o.ok || !bundled) return o;
  const entries = Object.entries(o.parts);
  if (!entries.length) return o;
  const isImported = (name: string, p: unknown): boolean =>
    name.startsWith("bundled_") ||
    ((p as { tags?: Record<string, number> }).tags?.imported ?? 0) > 0;
  if (
    entries.some(
      ([name, p]) =>
        !isImported(name, p) &&
        (p as { watertight?: boolean }).watertight === false,
    )
  )
    return o;
  if (entries.some(([, p]) => p.nan_verts > 0)) return o;
  if (!entries.some(([name, p]) => isImported(name, p))) return o;
  return { ...o, ok: true };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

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
  const bp = (4 - (bin.length % 4)) % 4;
  const binLen = bin.length + bp;
  doc.buffers[0].byteLength = binLen;
  let json: Uint8Array = new TextEncoder().encode(JSON.stringify(doc));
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

function indexCachedMaterials(assets: BundledAssetStore): Map<string, SourceMat> {
  const idx = new Map<string, SourceMat>();
  for (const bytes of assets.valuesCached()) {
    const g = splitGlb(bytes);
    if (!g) continue;
    for (const mat of g.doc.materials ?? [])
      if (
        typeof mat.name === "string" &&
        mat.name.startsWith("bundled_") &&
        !idx.has(mat.name)
      )
        idx.set(mat.name, { doc: g.doc, bin: g.bin, mat });
  }
  return idx;
}

function tintFactor(
  rgb: Rgb,
  mix: number,
  boost = 1.15,
): [number, number, number, number] {
  return [
    Math.min(1.25, 1 - mix + mix * Math.min(1.15, rgb[0] * boost)),
    Math.min(1.25, 1 - mix + mix * Math.min(1.15, rgb[1] * boost)),
    Math.min(1.25, 1 - mix + mix * Math.min(1.15, rgb[2] * boost)),
    1,
  ];
}

export function restoreBundledMaterials(
  bytes: Uint8Array,
  assets: BundledAssetStore,
  paintRgb?: Rgb,
  hdCustom?: HdCustomization,
  loadedFiles?: readonly string[],
): Uint8Array {
  const g = splitGlb(bytes);
  if (!g || !Array.isArray(g.doc.materials)) return bytes;
  const mats: GDoc[] = g.doc.materials;
  if (
    !mats.some(
      (m) => typeof m.name === "string" && m.name.startsWith("bundled_"),
    )
  )
    return bytes;
  const src = indexCachedMaterials(assets);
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
    const data = s.bin.subarray(
      bv.byteOffset || 0,
      (bv.byteOffset || 0) + bv.byteLength,
    );
    const pad = (4 - (extraLen % 4)) % 4;
    if (pad) {
      extra.push(new Uint8Array(pad));
      extraLen += pad;
    }
    doc.bufferViews.push({
      buffer: 0,
      byteOffset: baseLen + extraLen,
      byteLength: data.length,
    });
    extra.push(new Uint8Array(data));
    extraLen += data.length;
    doc.images.push({
      bufferView: doc.bufferViews.length - 1,
      mimeType: img.mimeType,
    });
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

  const effPaint = hdCustom?.paint ?? paintRgb;
  const effTrim = hdCustom?.trim;
  const effWheel = hdCustom?.wheel;
  const effFur = hdCustom?.fur;
  const effTop = hdCustom?.top;
  const effBottom = hdCustom?.bottom;

  let changed = false;
  for (const m of mats) {
    if (typeof m.name !== "string" || !m.name.startsWith("bundled_")) continue;
    const s = src.get(m.name);
    if (s) {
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
      if (sm.normalTexture && !m.normalTexture) {
        m.normalTexture = {
          ...sm.normalTexture,
          index: copyTexture(s, sm.normalTexture.index),
        };
        changed = true;
      }
      const smr = sm.pbrMetallicRoughness?.metallicRoughnessTexture;
      if (smr && !m.pbrMetallicRoughness?.metallicRoughnessTexture) {
        m.pbrMetallicRoughness ??= {};
        m.pbrMetallicRoughness.metallicRoughnessTexture = {
          ...smr,
          index: copyTexture(s, smr.index),
        };
        changed = true;
      }
      if (sm.occlusionTexture && !m.occlusionTexture) {
        m.occlusionTexture = {
          ...sm.occlusionTexture,
          index: copyTexture(s, sm.occlusionTexture.index),
        };
        changed = true;
      }
    }

    if (effPaint && m.name === "bundled_car_coupe_paint") {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = [
        effPaint[0],
        effPaint[1],
        effPaint[2],
        1,
      ];
      m.pbrMetallicRoughness.metallicFactor = 0.55;
      m.pbrMetallicRoughness.roughnessFactor = 0.14;
      m.extensions ??= {};
      m.extensions.KHR_materials_clearcoat = {
        clearcoatFactor: 0.85,
        clearcoatRoughnessFactor: 0.08,
      };
      doc.extensionsUsed ??= [];
      if (!doc.extensionsUsed.includes("KHR_materials_clearcoat"))
        doc.extensionsUsed.push("KHR_materials_clearcoat");
      changed = true;
    } else if (
      effPaint &&
      (m.name === "bundled_car_sedan_body" || m.name === "bundled_car_suv_body")
    ) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = tintFactor(effPaint, 0.35);
      changed = true;
    }

    if (effPaint && /^bundled_hd_car_[a-z0-9_]+_paint_\d+$/.test(m.name)) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = [
        effPaint[0],
        effPaint[1],
        effPaint[2],
        1,
      ];
      m.pbrMetallicRoughness.metallicFactor = 0.55;
      m.pbrMetallicRoughness.roughnessFactor = 0.16;
      m.extensions ??= {};
      m.extensions.KHR_materials_clearcoat = {
        clearcoatFactor: 0.82,
        clearcoatRoughnessFactor: 0.09,
      };
      doc.extensionsUsed ??= [];
      if (!doc.extensionsUsed.includes("KHR_materials_clearcoat"))
        doc.extensionsUsed.push("KHR_materials_clearcoat");
      changed = true;
    } else if (
      effTrim &&
      /^bundled_hd_car_[a-z0-9_]+_trim_\d+$/.test(m.name)
    ) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = [
        effTrim[0],
        effTrim[1],
        effTrim[2],
        1,
      ];
      m.pbrMetallicRoughness.metallicFactor = 0.65;
      m.pbrMetallicRoughness.roughnessFactor = 0.25;
      changed = true;
    } else if (
      effWheel &&
      /^bundled_hd_car_[a-z0-9_]+_wheel_\d+$/.test(m.name)
    ) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = m.pbrMetallicRoughness
        .baseColorTexture
        ? tintFactor(effWheel, 0.55)
        : [effWheel[0], effWheel[1], effWheel[2], 1];
      m.pbrMetallicRoughness.metallicFactor = 0.72;
      m.pbrMetallicRoughness.roughnessFactor = 0.24;
      changed = true;
    } else if (effFur && /^bundled_hd_[a-z0-9_]+_fur_\d+$/.test(m.name)) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = tintFactor(effFur, 0.48, 1.25);
      m.pbrMetallicRoughness.metallicFactor = 0;
      changed = true;
    } else if (effTop && /^bundled_hd_[a-z0-9_]+_top$/.test(m.name)) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = tintFactor(effTop, 0.62, 1.25);
      m.pbrMetallicRoughness.metallicFactor = 0;
      changed = true;
    } else if (effBottom && /^bundled_hd_[a-z0-9_]+_bottom$/.test(m.name)) {
      m.pbrMetallicRoughness ??= {};
      m.pbrMetallicRoughness.baseColorFactor = tintFactor(
        effBottom,
        0.62,
        1.25,
      );
      m.pbrMetallicRoughness.metallicFactor = 0;
      changed = true;
    }
  }

  const credits: string[] = [];
  if (hdCustom?.copyright) credits.push(hdCustom.copyright);
  for (const f of loadedFiles ?? []) {
    const entry = HD_ASSET_BY_FILE.get(f);
    if (entry && entry.license !== "CC0-1.0") {
      const line =
        (entry.originalTitle ?? entry.title) +
        " by " +
        entry.author +
        " (" +
        entry.license +
        ") " +
        entry.source;
      if (!credits.includes(line)) credits.push(line);
    }
  }
  if (credits.length > 0) {
    doc.asset ??= { version: "2.0" };
    doc.asset.copyright = credits.join("; ");
    changed = true;
  }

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
