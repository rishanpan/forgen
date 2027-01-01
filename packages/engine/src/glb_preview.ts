import { unzlibSync, zlibSync } from "fflate";
import jpeg from "jpeg-js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

interface DecodedTex {
  w: number;
  h: number;
  data: Uint8Array; // RGBA
}

interface ParsedMat {
  baseColor: [number, number, number, number];
  metallic: number;
  roughness: number;
  emissive: [number, number, number];
  alphaMode: "OPAQUE" | "MASK" | "BLEND";
  alphaCutoff: number;
  doubleSided: boolean;
  tex: DecodedTex | null;
  ntex?: DecodedTex | null;
  nscale?: number;
  mrtex?: DecodedTex | null;
  ground?: string | null;
  water?: boolean;
}

interface PrimMesh {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array | null;
  col: Float32Array | null;
  idx: Uint32Array;
  mat: ParsedMat;
}

// --- Minimal pure-JS PNG decoder & encoder using fflate ---

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(bytes: Uint8Array): DecodedTex | null {
  if (bytes.length < 33 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let w = 0, h = 0, bitDepth = 8, colorType = 6, interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idats: Uint8Array[] = [];
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off, false);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const start = off + 8;
    if (start + len > bytes.length) break;
    if (type === "IHDR") {
      w = dv.getUint32(start, false);
      h = dv.getUint32(start + 4, false);
      bitDepth = bytes[start + 8];
      colorType = bytes[start + 9];
      interlace = bytes[start + 12];
    } else if (type === "PLTE") {
      palette = bytes.subarray(start, start + len);
    } else if (type === "tRNS") {
      trns = bytes.subarray(start, start + len);
    } else if (type === "IDAT") {
      idats.push(bytes.subarray(start, start + len));
    } else if (type === "IEND") {
      break;
    }
    off = start + len + 4;
  }
  if (!w || !h || interlace !== 0 || (bitDepth !== 8 && bitDepth !== 16)) return null;
  const total = idats.reduce((s, c) => s + c.length, 0);
  const comp = new Uint8Array(total);
  let p = 0;
  for (const c of idats) { comp.set(c, p); p += c.length; }
  const raw = unzlibSync(comp);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const bpp = channels * (bitDepth === 16 ? 2 : 1);
  const stride = w * bpp;
  const scan = new Uint8Array(h * stride);
  let src = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[src++];
    const rowOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src++];
      const a = x >= bpp ? scan[rowOff + x - bpp] : 0;
      const b = y > 0 ? scan[rowOff - stride + x] : 0;
      const c = x >= bpp && y > 0 ? scan[rowOff - stride + x - bpp] : 0;
      let val = v;
      if (filter === 1) val = (v + a) & 255;
      else if (filter === 2) val = (v + b) & 255;
      else if (filter === 3) val = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) val = (v + paeth(a, b, c)) & 255;
      scan[rowOff + x] = val;
    }
  }
  const rgba = new Uint8Array(w * h * 4);
  const step = bitDepth === 16 ? 2 : 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = y * stride + x * bpp;
      const di = (y * w + x) * 4;
      if (colorType === 6) {
        rgba[di] = scan[si]; rgba[di + 1] = scan[si + step]; rgba[di + 2] = scan[si + 2 * step]; rgba[di + 3] = scan[si + 3 * step];
      } else if (colorType === 2) {
        rgba[di] = scan[si]; rgba[di + 1] = scan[si + step]; rgba[di + 2] = scan[si + 2 * step]; rgba[di + 3] = 255;
      } else if (colorType === 3 && palette) {
        const idx = scan[si];
        rgba[di] = palette[idx * 3] ?? 0; rgba[di + 1] = palette[idx * 3 + 1] ?? 0; rgba[di + 2] = palette[idx * 3 + 2] ?? 0;
        rgba[di + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else if (colorType === 4) {
        rgba[di] = rgba[di + 1] = rgba[di + 2] = scan[si]; rgba[di + 3] = scan[si + step];
      } else {
        rgba[di] = rgba[di + 1] = rgba[di + 2] = scan[si]; rgba[di + 3] = 255;
      }
    }
  }
  return { w, h, data: rgba };
}

function decodeImage(bytes: Uint8Array, mime?: string): DecodedTex | null {
  try {
    if (mime === "image/png" || (bytes[0] === 137 && bytes[1] === 80)) {
      return decodePng(bytes);
    }
    if (mime === "image/jpeg" || mime === "image/jpg" || (bytes[0] === 0xff && bytes[1] === 0xd8)) {
      const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
      return { w: dec.width, h: dec.height, data: dec.data };
    }
  } catch {
    return null;
  }
  return null;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array, start: number, len: number): number {
  let c = 0xffffffff;
  for (let i = start; i < start + len; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function encodePng(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const rowLen = w * 4 + 1;
  const raw = new Uint8Array(h * rowLen);
  for (let y = 0; y < h; y++) {
    raw[y * rowLen] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * rowLen + 1);
  }
  const idat = zlibSync(raw, { level: 6 });
  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, w, false);
  idv.setUint32(4, h, false);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out, 4, 4 + data.length), false);
    return out;
  };

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = chunk("IHDR", ihdr);
  const c2 = chunk("IDAT", idat);
  const c3 = chunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let p = 0;
  for (const part of [sig, c1, c2, c3]) { out.set(part, p); p += part.length; }
  return out;
}

// --- GLB parser ---

const COMP: Record<number, string> = {
  5120: "getInt8",
  5121: "getUint8",
  5122: "getInt16",
  5123: "getUint16",
  5125: "getUint32",
  5126: "getFloat32",
};
const CSIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NCOMP: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readAccessorFloat(doc: GDoc, bin: Uint8Array, idx: number): Float32Array {
  const a = doc.accessors[idx];
  const bv = doc.bufferViews[a.bufferView];
  const n = NCOMP[a.type] ?? 1;
  const fn = COMP[a.componentType];
  const cs = CSIZE[a.componentType] ?? 4;
  const stride = bv.byteStride || n * cs;
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Float32Array(a.count * n);
  const normDiv = a.normalized && a.componentType !== 5126
    ? (a.componentType === 5121 ? 255 : a.componentType === 5123 ? 65535 : a.componentType === 5120 ? 127 : 32767)
    : 1;
  for (let i = 0; i < a.count; i++) {
    const base = start + i * stride;
    for (let k = 0; k < n; k++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let v = (dv as any)[fn](base + k * cs, true);
      if (normDiv !== 1) v /= normDiv;
      out[i * n + k] = v;
    }
  }
  return out;
}

function readIndices(doc: GDoc, bin: Uint8Array, idx: number): Uint32Array {
  const a = doc.accessors[idx];
  const bv = doc.bufferViews[a.bufferView];
  const fn = COMP[a.componentType];
  const cs = CSIZE[a.componentType] ?? 4;
  const stride = bv.byteStride || cs;
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Uint32Array(a.count);
  for (let i = 0; i < a.count; i++) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    out[i] = (dv as any)[fn](start + i * stride, true);
  }
  return out;
}

function mat4Identity(): Float64Array {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function mat4Mul(a: Float64Array, b: Float64Array): Float64Array {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function nodeMatrix(n: GDoc): Float64Array {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return Float64Array.from(n.matrix);
  const t = n.translation ?? [0, 0, 0];
  const q = n.rotation ?? [0, 0, 0, 1];
  const s = n.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * s[0]; m[1] = (xy + wz) * s[0];       m[2] = (xz - wy) * s[0];       m[3] = 0;
  m[4] = (xy - wz) * s[1];       m[5] = (1 - (xx + zz)) * s[1]; m[6] = (yz + wx) * s[1];       m[7] = 0;
  m[8] = (xz + wy) * s[2];       m[9] = (yz - wx) * s[2];       m[10] = (1 - (xx + yy)) * s[2]; m[11] = 0;
  m[12] = t[0];                  m[13] = t[1];                  m[14] = t[2];                  m[15] = 1;
  return m;
}

interface ForgenSceneExtras {
  biome?: string;
  sky?: "winter" | "canyon" | "sunset" | "mountain" | "daylight";
  camera?: { eye: [number, number, number]; target: [number, number, number]; fov?: number };
  fog?: { color: [number, number, number]; start: number; end: number };
  sun?: { dir: [number, number, number]; color: [number, number, number] };
}

function extractGlbSceneExtras(bytes: Uint8Array): ForgenSceneExtras | undefined {
  if (bytes.length < 20) return undefined;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return undefined;
  const jsonLen = dv.getUint32(12, true);
  try {
    const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));
    return doc?.asset?.extras?.forgenScene as ForgenSceneExtras | undefined;
  } catch {
    return undefined;
  }
}

function sampleSkyColor(
  ry: number,
  rx: number,
  rz: number,
  sky: string,
  sunDir: [number, number, number],
): [number, number, number] {
  const up = Math.max(0, Math.min(1, ry));
  const h = Math.pow(up, 0.55);
  let zen: [number, number, number];
  let hor: [number, number, number];
  let sunCol: [number, number, number];
  if (sky === "sunset") {
    zen = [0.16, 0.22, 0.44];
    hor = [0.98, 0.54, 0.26];
    sunCol = [1.8, 0.95, 0.45];
  } else if (sky === "winter") {
    zen = [0.30, 0.48, 0.74];
    hor = [0.78, 0.85, 0.93];
    sunCol = [1.2, 1.15, 1.05];
  } else if (sky === "canyon") {
    zen = [0.18, 0.42, 0.76];
    hor = [0.88, 0.72, 0.56];
    sunCol = [1.5, 1.18, 0.82];
  } else if (sky === "mountain") {
    zen = [0.16, 0.38, 0.72];
    hor = [0.72, 0.82, 0.92];
    sunCol = [1.3, 1.22, 1.08];
  } else {
    zen = [0.22, 0.46, 0.78];
    hor = [0.76, 0.84, 0.92];
    sunCol = [1.25, 1.18, 1.06];
  }
  let r = hor[0] * (1 - h) + zen[0] * h;
  let g = hor[1] * (1 - h) + zen[1] * h;
  let b = hor[2] * (1 - h) + zen[2] * h;
  const sdot = Math.max(0, rx * sunDir[0] + ry * sunDir[1] + rz * sunDir[2]);
  const halo = Math.pow(sdot, 12) * 0.35 + Math.pow(sdot, 96) * 0.85;
  r += sunCol[0] * halo;
  g += sunCol[1] * halo;
  b += sunCol[2] * halo;
  return [r, g, b];
}

function parseGlbScene(bytes: Uint8Array): PrimMesh[] {
  if (bytes.length < 20) return [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return [];
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jlen))) as GDoc;
  const bin = bytes.subarray(20 + jlen + 8);

  const texCache = new Map<number, DecodedTex | null>();
  const getTex = (texIdx: number | undefined): DecodedTex | null => {
    if (texIdx === undefined) return null;
    if (texCache.has(texIdx)) return texCache.get(texIdx)!;
    const tex = doc.textures?.[texIdx];
    const img = tex ? doc.images?.[tex.source] : undefined;
    if (!img || img.bufferView === undefined) { texCache.set(texIdx, null); return null; }
    const bv = doc.bufferViews[img.bufferView];
    const data = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const dec = decodeImage(data, img.mimeType);
    texCache.set(texIdx, dec);
    return dec;
  };

  const defaultMat: ParsedMat = {
    baseColor: [0.75, 0.75, 0.78, 1],
    metallic: 0.1,
    roughness: 0.5,
    emissive: [0, 0, 0],
    alphaMode: "OPAQUE",
    alphaCutoff: 0.5,
    doubleSided: false,
    tex: null,
    ntex: null,
    mrtex: null,
    ground: null,
    water: false,
  };

  const mats: ParsedMat[] = (doc.materials ?? []).map((m: GDoc) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    const bcf = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const ef = m.emissiveFactor ?? [0, 0, 0];
    return {
      baseColor: [bcf[0] ?? 1, bcf[1] ?? 1, bcf[2] ?? 1, bcf[3] ?? 1],
      metallic: pbr.metallicFactor ?? 0.0,
      roughness: pbr.roughnessFactor ?? 0.55,
      emissive: [ef[0] ?? 0, ef[1] ?? 0, ef[2] ?? 0],
      alphaMode: (m.alphaMode === "BLEND" || m.alphaMode === "MASK") ? m.alphaMode : "OPAQUE",
      alphaCutoff: m.alphaCutoff ?? 0.5,
      doubleSided: Boolean(m.doubleSided),
      tex: getTex(pbr.baseColorTexture?.index),
      ntex: getTex(m.normalTexture?.index),
      nscale: m.normalTexture?.scale ?? 1,
      mrtex: getTex(pbr.metallicRoughnessTexture?.index),
      ground: typeof m.extras?.forgenGround === "string" ? m.extras.forgenGround : null,
      water: typeof m.name === "string" && /water|river/i.test(m.name),
    };
  });

  const prims: PrimMesh[] = [];
  const nodes: GDoc[] = doc.nodes ?? [];
  const walkNode = (ni: number, parent: Float64Array) => {
    const n = nodes[ni];
    if (!n) return;
    const base = mat4Mul(parent, nodeMatrix(n));
    const inst = n.extensions?.EXT_mesh_gpu_instancing?.attributes;
    const worlds: Float64Array[] = [];
    if (inst && inst.TRANSLATION !== undefined) {
      const t = readAccessorFloat(doc, bin, inst.TRANSLATION);
      const r = inst.ROTATION !== undefined ? readAccessorFloat(doc, bin, inst.ROTATION) : null;
      const s = inst.SCALE !== undefined ? readAccessorFloat(doc, bin, inst.SCALE) : null;
      const count = doc.accessors[inst.TRANSLATION].count;
      for (let k = 0; k < count; k++) {
        worlds.push(mat4Mul(base, nodeMatrix({
          translation: [t[k * 3], t[k * 3 + 1], t[k * 3 + 2]],
          rotation: r ? [r[k * 4], r[k * 4 + 1], r[k * 4 + 2], r[k * 4 + 3]] : undefined,
          scale: s ? [s[k * 3], s[k * 3 + 1], s[k * 3 + 2]] : undefined,
        })));
      }
    } else worlds.push(base);
    for (const wmat of worlds) emitNode(n, wmat);
    for (const c of n.children ?? []) walkNode(c, base);
  };
  const emitNode = (n: GDoc, wmat: Float64Array) => {
    if (n.mesh !== undefined && doc.meshes?.[n.mesh]) {
      const m = doc.meshes[n.mesh];
      for (const p of m.primitives ?? []) {
        if (p.mode !== undefined && p.mode !== 4) continue;
        if (p.attributes?.POSITION === undefined) continue;
        const rawPos = readAccessorFloat(doc, bin, p.attributes.POSITION);
        const nv = rawPos.length / 3;
        const pos = new Float32Array(rawPos.length);
        for (let i = 0; i < nv; i++) {
          const x = rawPos[i * 3], y = rawPos[i * 3 + 1], z = rawPos[i * 3 + 2];
          pos[i * 3]     = wmat[0] * x + wmat[4] * y + wmat[8] * z + wmat[12];
          pos[i * 3 + 1] = wmat[1] * x + wmat[5] * y + wmat[9] * z + wmat[13];
          pos[i * 3 + 2] = wmat[2] * x + wmat[6] * y + wmat[10] * z + wmat[14];
        }
        const idx = p.indices !== undefined
          ? readIndices(doc, bin, p.indices)
          : Uint32Array.from({ length: nv }, (_, i) => i);
        let norm: Float32Array;
        if (p.attributes.NORMAL !== undefined) {
          const rn = readAccessorFloat(doc, bin, p.attributes.NORMAL);
          norm = new Float32Array(rn.length);
          for (let i = 0; i < nv; i++) {
            const nx = rn[i * 3], ny = rn[i * 3 + 1], nz = rn[i * 3 + 2];
            const tx = wmat[0] * nx + wmat[4] * ny + wmat[8] * nz;
            const ty = wmat[1] * nx + wmat[5] * ny + wmat[9] * nz;
            const tz = wmat[2] * nx + wmat[6] * ny + wmat[10] * nz;
            const l = Math.hypot(tx, ty, tz) || 1;
            norm[i * 3] = tx / l; norm[i * 3 + 1] = ty / l; norm[i * 3 + 2] = tz / l;
          }
        } else {
          norm = new Float32Array(nv * 3);
          for (let i = 0; i < idx.length; i += 3) {
            const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
            const ax = pos[i1] - pos[i0], ay = pos[i1 + 1] - pos[i0 + 1], az = pos[i1 + 2] - pos[i0 + 2];
            const bx = pos[i2] - pos[i0], by = pos[i2 + 1] - pos[i0 + 1], bz = pos[i2 + 2] - pos[i0 + 2];
            const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
            norm[i0] += cx; norm[i0 + 1] += cy; norm[i0 + 2] += cz;
            norm[i1] += cx; norm[i1 + 1] += cy; norm[i1 + 2] += cz;
            norm[i2] += cx; norm[i2 + 1] += cy; norm[i2 + 2] += cz;
          }
          for (let i = 0; i < nv; i++) {
            const l = Math.hypot(norm[i * 3], norm[i * 3 + 1], norm[i * 3 + 2]) || 1;
            norm[i * 3] /= l; norm[i * 3 + 1] /= l; norm[i * 3 + 2] /= l;
          }
        }
        const uv = p.attributes.TEXCOORD_0 !== undefined ? readAccessorFloat(doc, bin, p.attributes.TEXCOORD_0) : null;
        let col: Float32Array | null = null;
        if (p.attributes.COLOR_0 !== undefined) {
          const acc = doc.accessors[p.attributes.COLOR_0];
          const rc = readAccessorFloat(doc, bin, p.attributes.COLOR_0);
          if (acc.type === "VEC4") {
            col = new Float32Array(nv * 3);
            for (let i = 0; i < nv; i++) { col[i * 3] = rc[i * 4]; col[i * 3 + 1] = rc[i * 4 + 1]; col[i * 3 + 2] = rc[i * 4 + 2]; }
          } else col = rc;
        }
        prims.push({ pos, norm, uv, col, idx, mat: p.material !== undefined ? (mats[p.material] ?? defaultMat) : defaultMat });
      }
    }
  };
  const sc = doc.scenes?.[doc.scene ?? 0];
  for (const r of sc?.nodes ?? []) walkNode(r, mat4Identity());
  return prims;
}

// --- Software PBR-textured rasterizer ---

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const SRGB_LUT = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));


const avgCache = new WeakMap<DecodedTex, number>();
function avgOf(t: DecodedTex): number {
  const hit = avgCache.get(t);
  if (hit !== undefined) return hit;
  let sum = 0;
  const n = t.w * t.h;
  for (let i = 0; i < n; i++) sum += (t.data[i * 4] / 255) * 0.3 + (t.data[i * 4 + 1] / 255) * 0.5 + (t.data[i * 4 + 2] / 255) * 0.2;
  const v = sum / Math.max(1, n);
  avgCache.set(t, v);
  return v;
}
function sampleTex(t: DecodedTex, u: number, v: number): [number, number, number] {
  const fu = u - Math.floor(u), fv = v - Math.floor(v);
  const tx = Math.min(t.w - 1, Math.floor(fu * t.w));
  const ty = Math.min(t.h - 1, Math.floor(fv * t.h));
  const ti = (ty * t.w + tx) * 4;
  return [t.data[ti] / 255, t.data[ti + 1] / 255, t.data[ti + 2] / 255];
}
function acesToSrgbByte(x: number): number {
  const a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  const v = Math.max(0, Math.min(1, (x * (a * x + b)) / (x * (c * x + d) + e)));
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function cross3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function viewDir(view: string): { dir: [number, number, number]; up: [number, number, number] } {
  // glTF is Y-up, +X forward, -Z right / +Z left
  switch (view) {
    case "front":  return { dir: [1, 0.12, 0], up: [0, 1, 0] };
    case "back":   return { dir: [-1, 0.12, 0], up: [0, 1, 0] };
    case "left":   return { dir: [0, 0.12, 1], up: [0, 1, 0] };
    case "right":  return { dir: [0, 0.12, -1], up: [0, 1, 0] };
    case "top":    return { dir: [0.001, 1, 0.001], up: [0, 0, -1] };
    case "bottom": return { dir: [0.001, -1, 0.001], up: [0, 0, 1] };
    default:       return { dir: [0.85, 0.48, 0.85], up: [0, 1, 0] }; // iso 3/4 hero angle
  }
}

function renderSingleView(
  prims: PrimMesh[],
  bounds: { cx: number; cy: number; cz: number; radius: number },
  w: number,
  h: number,
  view: string,
  transparent: boolean,
  outRgba: Uint8Array,
  outStride: number,
  offX: number,
  offY: number,
  sceneExtras?: ForgenSceneExtras,
) {
  const useScene = Boolean(sceneExtras?.camera && (view === "iso" || view === "front"));
  const { dir, up } = viewDir(view);
  let eyeX: number, eyeY: number, eyeZ: number;
  let dx: number, dy: number, dz: number;
  let fov: number;
  if (useScene && sceneExtras?.camera) {
    const cam = sceneExtras.camera;
    eyeX = cam.eye[0]; eyeY = cam.eye[1]; eyeZ = cam.eye[2];
    [dx, dy, dz] = norm3(eyeX - cam.target[0], eyeY - cam.target[1], eyeZ - cam.target[2]);
    fov = ((cam.fov ?? 44) * Math.PI) / 180;
  } else {
    [dx, dy, dz] = norm3(dir[0], dir[1], dir[2]);
    fov = (34 * Math.PI) / 180;
    const dist = (bounds.radius / Math.sin(fov * 0.5)) * 1.06;
    eyeX = bounds.cx + dx * dist;
    eyeY = bounds.cy + dy * dist;
    eyeZ = bounds.cz + dz * dist;
  }

  const fx = -dx, fy = -dy, fz = -dz;
  const upVec: [number, number, number] = useScene ? [0, 1, 0] : up;
  const [rx, ry, rz] = norm3(...cross3(fx, fy, fz, upVec[0], upVec[1], upVec[2]));
  const [ux, uy, uz] = cross3(rx, ry, rz, fx, fy, fz);

  const focal = (h * 0.5) / Math.tan(fov * 0.5);
  const halfW = w * 0.5;
  const halfH = h * 0.5;

  const sunDir: [number, number, number] =
    useScene && sceneExtras?.sun
      ? norm3(sceneExtras.sun.dir[0], sceneExtras.sun.dir[1], sceneExtras.sun.dir[2])
      : norm3(rx * 0.55 + ux * 0.72 + dx * 0.65, ry * 0.55 + uy * 0.72 + dy * 0.65, rz * 0.55 + uz * 0.72 + dz * 0.65);
  const sunCol: [number, number, number] =
    useScene && sceneExtras?.sun ? sceneExtras.sun.color : [1.0, 1.0, 1.0];
  const key = sunDir;
  const fill = norm3(-rx * 0.75 + ux * 0.35 + dx * 0.25, -ry * 0.75 + uy * 0.35 + dy * 0.25, -rz * 0.75 + uz * 0.35 + dz * 0.25);
  const rim = norm3(-dx * 0.7 + ux * 0.65 - rx * 0.2, -dy * 0.7 + uy * 0.65 - ry * 0.2, -dz * 0.7 + uz * 0.65 - rz * 0.2);

  const fog = useScene ? sceneExtras?.fog : undefined;
  const fogColor = fog ? fog.color : [0.75, 0.82, 0.9];
  const fogStart = fog ? fog.start : 1e9;
  const fogRange = fog ? Math.max(10, fog.end - fog.start) : 1e9;

  const zbuf = new Float32Array(w * h);
  zbuf.fill(1e30);
  const fbuf = new Float32Array(w * h * 4);

  if (useScene && sceneExtras?.sky) {
    for (let y = 0; y < h; y++) {
      const ny = (halfH - (y + 0.5)) / focal;
      for (let x = 0; x < w; x++) {
        const nx = ((x + 0.5) - halfW) / focal;
        const [rdx, rdy, rdz] = norm3(fx + rx * nx + ux * ny, fy + ry * nx + uy * ny, fz + rz * nx + uz * ny);
        const [sr, sg, sb] = sampleSkyColor(rdy, rdx, rdz, sceneExtras.sky, sunDir);
        const pi = (y * w + x) * 4;
        fbuf[pi] = sr; fbuf[pi + 1] = sg; fbuf[pi + 2] = sb; fbuf[pi + 3] = 1;
      }
    }
  } else if (!transparent) {
    for (let y = 0; y < h; y++) {
      const t = y / Math.max(1, h - 1);
      const r = 0.028 + t * 0.014;
      const g = 0.032 + t * 0.016;
      const b = 0.045 + t * 0.022;
      for (let x = 0; x < w; x++) {
        const pi = (y * w + x) * 4;
        fbuf[pi] = r; fbuf[pi + 1] = g; fbuf[pi + 2] = b; fbuf[pi + 3] = 1;
      }
    }
  }

  // Render opaque/mask passes first, then blended (glass) pass
  const ordered = [
    ...prims.filter((p) => p.mat.alphaMode !== "BLEND"),
    ...prims.filter((p) => p.mat.alphaMode === "BLEND"),
  ];

  for (const prim of ordered) {
    const { pos, norm, uv, col, idx, mat } = prim;
    const isBlend = mat.alphaMode === "BLEND";
    const isMask = mat.alphaMode === "MASK";
    const tex = mat.tex;
    const tw = tex ? tex.w : 0, th = tex ? tex.h : 0, td = tex ? tex.data : null;
    const nv = pos.length / 3;

    // Project vertices
    const sx = new Float32Array(nv);
    const sy = new Float32Array(nv);
    const sz = new Float32Array(nv);
    const invZ = new Float32Array(nv);
    for (let i = 0; i < nv; i++) {
      const vx = pos[i * 3] - eyeX;
      const vy = pos[i * 3 + 1] - eyeY;
      const vz = pos[i * 3 + 2] - eyeZ;
      const cz = vx * fx + vy * fy + vz * fz;
      sz[i] = cz;
      if (cz > 1e-4) {
        const iz = 1 / cz;
        invZ[i] = iz;
        sx[i] = halfW + (vx * rx + vy * ry + vz * rz) * focal * iz;
        sy[i] = halfH - (vx * ux + vy * uy + vz * uz) * focal * iz;
      } else {
        invZ[i] = 0;
      }
    }

    const rough = Math.max(0.05, Math.min(1, mat.roughness));
    const metal = Math.max(0, Math.min(1, mat.metallic));
    let specPow = Math.max(4, Math.min(180, Math.round(2 / (rough * rough * rough * rough + 0.01))));
    let specGain = (0.04 + 0.45 * (1 - rough)) * (1 + metal * 0.9);
    const [bcr, bcg, bcb, bca] = mat.baseColor;
    const [emr, emg, emb] = mat.emissive;

    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
      const z0 = sz[i0], z1 = sz[i1], z2 = sz[i2];
      if (z0 <= 1e-4 || z1 <= 1e-4 || z2 <= 1e-4) continue;
      const x0 = sx[i0], y0 = sy[i0];
      const x1 = sx[i1], y1 = sy[i1];
      const x2 = sx[i2], y2 = sy[i2];
      const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (Math.abs(area) < 1e-4) continue;
      if (area > 0 && !mat.doubleSided && !isBlend) continue; // backface cull (screen Y is flipped)
      const invArea = 1 / area;

      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)));
      if (minX > maxX || minY > maxY) continue;

      const iz0 = invZ[i0], iz1 = invZ[i1], iz2 = invZ[i2];
      const n0x = norm[i0 * 3], n0y = norm[i0 * 3 + 1], n0z = norm[i0 * 3 + 2];
      const n1x = norm[i1 * 3], n1y = norm[i1 * 3 + 1], n1z = norm[i1 * 3 + 2];
      const n2x = norm[i2 * 3], n2y = norm[i2 * 3 + 1], n2z = norm[i2 * 3 + 2];

      const u0 = uv ? uv[i0 * 2] * iz0 : 0, v0 = uv ? uv[i0 * 2 + 1] * iz0 : 0;
      const u1 = uv ? uv[i1 * 2] * iz1 : 0, v1 = uv ? uv[i1 * 2 + 1] * iz1 : 0;
      const u2 = uv ? uv[i2 * 2] * iz2 : 0, v2 = uv ? uv[i2 * 2 + 1] * iz2 : 0;

      const c0r = col ? col[i0 * 3] : 1, c0g = col ? col[i0 * 3 + 1] : 1, c0b = col ? col[i0 * 3 + 2] : 1;
      const c1r = col ? col[i1 * 3] : 1, c1g = col ? col[i1 * 3 + 1] : 1, c1b = col ? col[i1 * 3 + 2] : 1;
      const c2r = col ? col[i2 * 3] : 1, c2g = col ? col[i2 * 3 + 1] : 1, c2b = col ? col[i2 * 3 + 2] : 1;

      const flipN = area > 0 ? -1 : 1;

      // Per-triangle tangent frame for normal mapping (from world positions and UVs).
      let tTx = 1, tTy = 0, tTz = 0, tBx = 0, tBy = 0, tBz = 1, tNx = 0, tNy = 1, tNz = 0;
      let hasTbn = false;
      const ntex = uv ? mat.ntex ?? null : null;
      if (ntex && uv) {
        const e1x = pos[i1 * 3] - pos[i0 * 3], e1y = pos[i1 * 3 + 1] - pos[i0 * 3 + 1], e1z = pos[i1 * 3 + 2] - pos[i0 * 3 + 2];
        const e2x = pos[i2 * 3] - pos[i0 * 3], e2y = pos[i2 * 3 + 1] - pos[i0 * 3 + 1], e2z = pos[i2 * 3 + 2] - pos[i0 * 3 + 2];
        const du1 = uv[i1 * 2] - uv[i0 * 2], dv1 = uv[i1 * 2 + 1] - uv[i0 * 2 + 1];
        const du2 = uv[i2 * 2] - uv[i0 * 2], dv2 = uv[i2 * 2 + 1] - uv[i0 * 2 + 1];
        const det = du1 * dv2 - du2 * dv1;
        if (Math.abs(det) > 1e-12) {
          const r = 1 / det;
          tTx = (e1x * dv2 - e2x * dv1) * r; tTy = (e1y * dv2 - e2y * dv1) * r; tTz = (e1z * dv2 - e2z * dv1) * r;
          tBx = (e2x * du1 - e1x * du2) * r; tBy = (e2y * du1 - e1y * du2) * r; tBz = (e2z * du1 - e1z * du2) * r;
          tNx = e1y * e2z - e1z * e2y; tNy = e1z * e2x - e1x * e2z; tNz = e1x * e2y - e1y * e2x;
          const tl = Math.hypot(tTx, tTy, tTz) || 1;
          tTx /= tl; tTy /= tl; tTz /= tl;
          const bl = Math.hypot(tBx, tBy, tBz) || 1;
          tBx /= bl; tBy /= bl; tBz /= bl;
          const nl = Math.hypot(tNx, tNy, tNz) || 1;
          tNx /= nl; tNy /= nl; tNz /= nl;
          hasTbn = true;
        }
      }
      const mrtex = uv ? mat.mrtex ?? null : null;
      const ground = mat.ground ?? null;

      for (let py = minY; py <= maxY; py++) {
        const cy = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const cx = px + 0.5;
          const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invArea;
          const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invArea;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;

          const iz = w0 * iz0 + w1 * iz1 + w2 * iz2;
          const z = 1 / iz;
          const bi = py * w + px;
          if (z >= zbuf[bi]) continue;

          let ar = bcr, ag = bcg, ab = bcb, aa = bca;
          if (col) {
            ar *= w0 * c0r + w1 * c1r + w2 * c2r;
            ag *= w0 * c0g + w1 * c1g + w2 * c2g;
            ab *= w0 * c0b + w1 * c1b + w2 * c2b;
          }
          if (td && uv) {
            const tu = (w0 * u0 + w1 * u1 + w2 * u2) * z;
            const tv = (w0 * v0 + w1 * v1 + w2 * v2) * z;
            const fu = tu - Math.floor(tu);
            const fv = tv - Math.floor(tv);
            const tx = Math.min(tw - 1, Math.floor(fu * tw));
            const ty = Math.min(th - 1, Math.floor(fv * th));
            const ti = (ty * tw + tx) * 4;
            ar *= SRGB_LUT[td[ti]];
            ag *= SRGB_LUT[td[ti + 1]];
            ab *= SRGB_LUT[td[ti + 2]];
            aa *= td[ti + 3] / 255;
          }
          if (isMask && aa < mat.alphaCutoff) continue;

          let nx = (w0 * n0x + w1 * n1x + w2 * n2x) * flipN;
          let ny = (w0 * n0y + w1 * n1y + w2 * n2y) * flipN;
          let nz = (w0 * n0z + w1 * n1z + w2 * n2z) * flipN;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;

          let tu = 0, tv = 0;
          if (uv) {
            tu = (w0 * u0 + w1 * u1 + w2 * u2) * z;
            tv = (w0 * v0 + w1 * v1 + w2 * v2) * z;
          }
          if (ground && uv) {
            // Detail blending: second sample at a different scale/rotation breaks tiling.
            const fu0 = tu - Math.floor(tu), fv0 = tv - Math.floor(tv);
            const du = tu * 0.37 + tv * 0.21 + 0.37, dv = -tu * 0.21 + tv * 0.37 + 0.61;
            const d = sampleTex(tex!, du, dv);
            const macro = 0.5 + 0.5 * Math.sin(tu * 0.071 + 1.3) * Math.cos(tv * 0.053 - 0.4) + 0.25 * Math.sin(tu * 0.19 + tv * 0.13);
            const k = 0.55;
            ar *= (1 - k) + k * (d[0] / Math.max(0.05, avgOf(tex!))) * 1.0;
            ag *= (1 - k) + k * (d[1] / Math.max(0.05, avgOf(tex!)));
            ab *= (1 - k) + k * (d[2] / Math.max(0.05, avgOf(tex!)));
            const mv = 0.9 + 0.1 * Math.max(-1, Math.min(1, macro - 0.5));
            ar *= mv; ag *= mv; ab *= mv;
            void fu0; void fv0;
          }
          if (hasTbn && ntex) {
            const ns = sampleTex(ntex, tu, tv);
            const sc = mat.nscale ?? 1;
            const tx = (ns[0] * 2 - 1) * sc, ty = (ns[1] * 2 - 1) * sc, tz = ns[2] * 2 - 1;
            // Align the frame with the interpolated shading normal.
            const sgn = (tNx * nx + tNy * ny + tNz * nz) < 0 ? -1 : 1;
            const px = tTx * tx + tBx * ty + nx * tz * sgn;
            const py = tTy * tx + tBy * ty + ny * tz * sgn;
            const pz = tTz * tx + tBz * ty + nz * tz * sgn;
            const pl = Math.hypot(px, py, pz) || 1;
            nx = px / pl; ny = py / pl; nz = pz / pl;
          }
          let roughPx = rough;
          if (mrtex && uv) {
            const rs = sampleTex(mrtex, tu, tv);
            roughPx = Math.max(0.05, Math.min(1, rough * rs[1]));
          }

          // Studio 3-point + hemisphere lighting
          const ndl1 = Math.max(0, nx * key[0] + ny * key[1] + nz * key[2]);
          const ndl2 = Math.max(0, nx * fill[0] + ny * fill[1] + nz * fill[2]);
          const ndl3 = Math.max(0, nx * rim[0] + ny * rim[1] + nz * rim[2]);
          const hemi = 0.5 + 0.5 * ny;

          // Half-vector specular for key light (view dir is +dir)
          let hx = key[0] + dx, hy = key[1] + dy, hz = key[2] + dz;
          const hl = Math.hypot(hx, hy, hz) || 1;
          hx /= hl; hy /= hl; hz /= hl;
          const ndh = Math.max(0, nx * hx + ny * hy + nz * hz);
          if (roughPx !== rough) {
            specPow = Math.max(4, Math.min(220, Math.round(2 / (roughPx * roughPx * roughPx * roughPx + 0.01))));
            specGain = (0.04 + 0.45 * (1 - roughPx)) * (1 + metal * 0.9);
          }
          let spec = Math.pow(ndh, specPow) * specGain * (ndl1 > 0 ? 1 : 0);
          if (ground === "snow") {
            // Snow sparkle: sparse bright glints where the surface faces the sun.
            const gx = Math.floor(tu * 900), gy = Math.floor(tv * 900);
            let hh = (gx * 374761393 + gy * 668265263) | 0;
            hh = ((hh ^ (hh >> 13)) * 1274126177) | 0;
            const rnd = ((hh ^ (hh >> 16)) >>> 0) / 4294967295;
            if (rnd > 0.992 && ndl1 > 0.2) spec += (rnd - 0.992) * 90 * ndl1;
          }

          const diffScale = 1 - metal * 0.52;
          const envReflect = metal * (0.14 + 0.32 * hemi * hemi);
          const lr = (ndl1 * 1.65 * sunCol[0] + ndl2 * 0.42 + ndl3 * 0.32 + (0.16 + hemi * 0.24)) * diffScale + envReflect;
          const lg = (ndl1 * 1.62 * sunCol[1] + ndl2 * 0.46 + ndl3 * 0.34 + (0.17 + hemi * 0.25)) * diffScale + envReflect * 1.03;
          const lb = (ndl1 * 1.56 * sunCol[2] + ndl2 * 0.54 + ndl3 * 0.40 + (0.18 + hemi * 0.28)) * diffScale + envReflect * 1.08;

          const sr = (1 - metal) * 0.65 + metal * ar;
          const sg = (1 - metal) * 0.65 + metal * ag;
          const sb = (1 - metal) * 0.65 + metal * ab;

          let cr = ar * lr + spec * sr * 1.45 + emr;
          let cg = ag * lg + spec * sg * 1.42 + emg;
          let cb = ab * lb + spec * sb * 1.38 + emb;
          if (fog && z > fogStart) {
            let fa = Math.min(0.62, 1 - Math.exp(-(z - fogStart) / fogRange));
            let fc: readonly number[] = fogColor;
            if (mat.water) {
              // Distant water keeps its own blue-green tone instead of taking the warm haze colour.
              fa *= 0.45;
              fc = [fogColor[0] * 0.55 + 0.10, fogColor[1] * 0.62 + 0.16, fogColor[2] * 0.7 + 0.2];
            }
            cr = cr * (1 - fa) + fc[0] * fa;
            cg = cg * (1 - fa) + fc[1] * fa;
            cb = cb * (1 - fa) + fc[2] * fa;
          }

          const pi = bi * 4;
          if (isBlend) {
            const a = Math.max(0.05, Math.min(0.95, aa));
            const invA = 1 - a;
            fbuf[pi]     = cr * a + fbuf[pi] * invA;
            fbuf[pi + 1] = cg * a + fbuf[pi + 1] * invA;
            fbuf[pi + 2] = cb * a + fbuf[pi + 2] * invA;
            fbuf[pi + 3] = Math.min(1, a + fbuf[pi + 3] * invA);
          } else {
            zbuf[bi] = z;
            fbuf[pi] = cr;
            fbuf[pi + 1] = cg;
            fbuf[pi + 2] = cb;
            fbuf[pi + 3] = 1;
          }
        }
      }
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      const di = ((offY + y) * outStride + (offX + x)) * 4;
      const a = fbuf[si + 3];
      if (a <= 0.001) {
        outRgba[di] = outRgba[di + 1] = outRgba[di + 2] = outRgba[di + 3] = 0;
      } else {
        outRgba[di]     = acesToSrgbByte(fbuf[si] * 1.05);
        outRgba[di + 1] = acesToSrgbByte(fbuf[si + 1] * 1.05);
        outRgba[di + 2] = acesToSrgbByte(fbuf[si + 2] * 1.05);
        outRgba[di + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
      }
    }
  }
}

export function renderGlbToPng(
  glbBytes: Uint8Array,
  options: { size?: number; view?: string; transparent?: boolean } = {},
): Uint8Array | null {
  const prims = parseGlbScene(glbBytes);
  if (!prims.length) return null;
  const sceneExtras = extractGlbSceneExtras(glbBytes);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of prims) {
    const pos = p.pos;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) return null;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const radius = Math.max(0.01, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5);
  const bounds = { cx, cy, cz, radius };

  const size = options.size ?? 512;
  const view = options.view ?? "quad";
  const transparent = Boolean(options.transparent);
  const out = new Uint8Array(size * size * 4);

  if (view === "quad") {
    const half = Math.floor(size / 2);
    renderSingleView(prims, bounds, half, half, "iso", transparent, out, size, 0, 0, sceneExtras);
    renderSingleView(prims, bounds, half, half, "front", transparent, out, size, half, 0);
    renderSingleView(prims, bounds, half, half, "right", transparent, out, size, 0, half);
    renderSingleView(prims, bounds, half, half, "top", transparent, out, size, half, half);
  } else {
    renderSingleView(prims, bounds, size, size, view, transparent, out, size, 0, 0, sceneExtras);
  }

  return encodePng(size, size, out);
}
