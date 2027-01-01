// v0.2.6 HD terrain: denser ground mesh near the camera with height-map micro-relief,
// macro colour variation, slope rock tint and biome ground detail (tracks, dry-wash channels).

import type { SceneMeta } from "./scene_pipeline";
import jpeg from "jpeg-js";
import { splitGlb, joinGlb, appendView, compactGlb } from "./glb_optimize";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

interface HeightMap {
  w: number;
  h: number;
  d: Float32Array;
}

const heightCache = new Map<string, HeightMap>();

function heightMap(name: string, bytes: Uint8Array | undefined): HeightMap | null {
  if (!bytes) return null;
  const hit = heightCache.get(name);
  if (hit) return hit;
  try {
    const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
    const d = new Float32Array(dec.width * dec.height);
    let mean = 0;
    for (let i = 0; i < d.length; i++) {
      d[i] = dec.data[i * 4] / 255;
      mean += d[i];
    }
    mean /= d.length;
    for (let i = 0; i < d.length; i++) d[i] -= mean;
    const hm = { w: dec.width, h: dec.height, d };
    heightCache.set(name, hm);
    return hm;
  } catch {
    return null;
  }
}

function sampleH(hm: HeightMap, u: number, v: number): number {
  const x = (u - Math.floor(u)) * hm.w - 0.5;
  const y = (v - Math.floor(v)) * hm.h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const xa = ((x0 % hm.w) + hm.w) % hm.w, xb = (xa + 1) % hm.w;
  const ya = ((y0 % hm.h) + hm.h) % hm.h, yb = (ya + 1) % hm.h;
  const a = hm.d[ya * hm.w + xa], b = hm.d[ya * hm.w + xb];
  const c = hm.d[yb * hm.w + xa], d = hm.d[yb * hm.w + xb];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function vnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, seed: number, oct = 4): number {
  let s = 0, amp = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += amp * (vnoise(x * f, y * f, seed + i * 17) * 2 - 1);
    n += amp;
    amp *= 0.5;
    f *= 2.07;
  }
  return s / n;
}

const COMP_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readFloat(doc: GDoc, bin: Uint8Array, idx: number): Float32Array {
  const a = doc.accessors[idx];
  const bv = doc.bufferViews[a.bufferView];
  const n = TYPE_N[a.type];
  const cs = COMP_SIZE[a.componentType];
  const stride = bv.byteStride || n * cs;
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Float32Array(a.count * n);
  for (let i = 0; i < a.count; i++)
    for (let k = 0; k < n; k++) {
      const o = start + i * stride + k * cs;
      let v: number;
      if (a.componentType === 5126) v = dv.getFloat32(o, true);
      else if (a.componentType === 5123) v = dv.getUint16(o, true) / (a.normalized ? 65535 : 1);
      else if (a.componentType === 5121) v = dv.getUint8(o) / (a.normalized ? 255 : 1);
      else if (a.componentType === 5125) v = dv.getUint32(o, true);
      else v = 0;
      out[i * n + k] = v;
    }
  return out;
}

function readIdx(doc: GDoc, bin: Uint8Array, idx: number): Uint32Array {
  const a = doc.accessors[idx];
  const bv = doc.bufferViews[a.bufferView];
  const cs = COMP_SIZE[a.componentType];
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Uint32Array(a.count);
  for (let i = 0; i < a.count; i++) {
    const o = start + i * cs;
    out[i] = a.componentType === 5125 ? dv.getUint32(o, true) : a.componentType === 5123 ? dv.getUint16(o, true) : dv.getUint8(o);
  }
  return out;
}

interface GroundCfg {
  tag: string;
  tile: number; // metres per texture tile
  amp: number; // displacement amplitude in metres
  rock: [number, number, number];
  flat: [number, number, number];
}

const GROUND: Record<string, GroundCfg> = {
  snow: { tag: "snow", tile: 3.0, amp: 0.16, rock: [0.42, 0.46, 0.52], flat: [1, 1, 1] },
  grass: { tag: "grass", tile: 3.0, amp: 0.09, rock: [0.5, 0.47, 0.42], flat: [1, 1, 1] },
  dirt: { tag: "dirt", tile: 2.6, amp: 0.07, rock: [0.6, 0.55, 0.48], flat: [1, 1, 1] },
  sand: { tag: "sand", tile: 3.2, amp: 0.08, rock: [0.62, 0.42, 0.3], flat: [1, 1, 1] },
};

class Bin {
  doc: GDoc;
  bin: Uint8Array;
  constructor(doc: GDoc, bin: Uint8Array) {
    this.doc = doc;
    this.bin = bin;
  }
  add(data: Float32Array | Uint32Array, type: string, target: number, bounds = false): number {
    const r = appendView(this.doc, this.bin, new Uint8Array(data.buffer, data.byteOffset, data.byteLength), target);
    this.bin = r.bin;
    const n = TYPE_N[type];
    const acc: GDoc = {
      bufferView: r.view,
      componentType: data instanceof Uint32Array ? 5125 : 5126,
      count: data.length / n,
      type,
    };
    if (bounds && data instanceof Float32Array) {
      const mn = new Array(n).fill(Infinity), mx = new Array(n).fill(-Infinity);
      for (let i = 0; i < data.length; i += n)
        for (let k = 0; k < n; k++) {
          mn[k] = Math.min(mn[k], data[i + k]);
          mx[k] = Math.max(mx[k], data[i + k]);
        }
      acc.min = mn;
      acc.max = mx;
    }
    this.doc.accessors.push(acc);
    return this.doc.accessors.length - 1;
  }
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function upgradeTerrain(
  glb: Uint8Array,
  meta: SceneMeta | undefined,
  textures: Map<string, Uint8Array>,
): Uint8Array {
  if (!meta) return glb;
  const split = splitGlb(glb);
  if (!split) return glb;
  const { doc } = split;
  const bb = new Bin(doc, split.bin);
  const mats: GDoc[] = doc.materials ?? [];
  const nodes: GDoc[] = doc.nodes ?? [];
  const cam = meta.camera;
  // glTF -> sculta: (x, y, z) -> (x, -z, y). Camera eye in glTF.
  const camX = cam.eye[0], camZ = cam.eye[2];
  const tgtX = cam.target[0], tgtZ = cam.target[2];
  const biome = meta.biome;

  for (const node of nodes) {
    if (node.mesh === undefined) continue;
    const name = String(node.name ?? "");
    if (name !== "scene_terrain" && name !== "scene_road") continue;
    if (node.matrix || node.translation || node.rotation || node.scale) continue;
    const mesh = doc.meshes[node.mesh];
    if (!mesh || mesh.primitives.length !== 1) continue;
    const prim = mesh.primitives[0];
    const mat = mats[prim.material];
    const matName = String(mat?.name ?? "");
    const tag = matName === "scene_snow" ? "snow" : matName === "scene_grass" ? "grass" : matName === "scene_sand" ? "sand" : matName === "scene_dirt_road" ? "dirt" : null;
    if (!tag || prim.indices === undefined) continue;
    const cfg = GROUND[tag];
    const hm = heightMap(tag, textures.get("forgen_tex_" + tag + "_disp.jpg"));

    const pos0 = readFloat(doc, bb.bin, prim.attributes.POSITION);
    const idx0 = readIdx(doc, bb.bin, prim.indices);
    const pos = Array.from(pos0);
    let idx = Array.from(idx0);
    const isRoad = name === "scene_road";

    const focusDist = (x: number, z: number) =>
      Math.min(Math.hypot(x - camX, z - camZ), Math.hypot(x - tgtX, z - tgtZ) + 2);

    // Adaptive conforming subdivision: split edges whose projected size is large relative to
    // distance from the camera/subject. Midpoints are shared, then cracks are closed by
    // splitting the remaining long edge of any triangle that has exactly two split edges.
    const levels = isRoad ? 2 : 3;
    for (let level = 0; level < levels; level++) {
      const want = new Map<number, boolean>();
      const key = (a: number, b: number) => (a < b ? a * 4194304 + b : b * 4194304 + a);
      const edgeLen = (a: number, b: number) =>
        Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
      const threshold = (a: number, b: number) => {
        const mx = (pos[a * 3] + pos[b * 3]) / 2, mz = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2;
        const d = focusDist(mx, mz);
        // near: ~0.35 m edges; far: leave coarse
        return Math.max(isRoad ? 0.45 : 0.32, d * (isRoad ? 0.06 : 0.045));
      };
      const marked = new Set<number>();
      for (let t = 0; t < idx.length; t += 3) {
        const tri = [idx[t], idx[t + 1], idx[t + 2]];
        // skip skirt faces: nearly vertical and low
        const ny = faceNy(pos, tri);
        if (!isRoad && Math.abs(ny) < 0.35) continue;
        for (let e = 0; e < 3; e++) {
          const a = tri[e], b = tri[(e + 1) % 3];
          const k = key(a, b);
          if (!want.has(k)) want.set(k, edgeLen(a, b) > threshold(a, b));
          if (want.get(k)) marked.add(k);
        }
      }
      // close cracks
      let changed = true;
      while (changed) {
        changed = false;
        for (let t = 0; t < idx.length; t += 3) {
          const tri = [idx[t], idx[t + 1], idx[t + 2]];
          const ks = [key(tri[0], tri[1]), key(tri[1], tri[2]), key(tri[2], tri[0])];
          const cnt = ks.filter((k) => marked.has(k)).length;
          if (cnt === 2) {
            for (const k of ks) if (!marked.has(k)) { marked.add(k); changed = true; }
          }
        }
      }
      if (marked.size === 0) break;
      const mid = new Map<number, number>();
      const midpoint = (a: number, b: number): number => {
        const k = key(a, b);
        if (!marked.has(k)) return -1;
        const got = mid.get(k);
        if (got !== undefined) return got;
        const i = pos.length / 3;
        for (let c = 0; c < 3; c++) pos.push((pos[a * 3 + c] + pos[b * 3 + c]) / 2);
        mid.set(k, i);
        return i;
      };
      const out: number[] = [];
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t], b = idx[t + 1], c = idx[t + 2];
        const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
        const cnt = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
        if (cnt === 0) out.push(a, b, c);
        else if (cnt === 3) out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
        else if (cnt === 1) {
          if (ab >= 0) out.push(a, ab, c, ab, b, c);
          else if (bc >= 0) out.push(b, bc, a, bc, c, a);
          else out.push(c, ca, b, ca, a, b);
        } else {
          // two split edges: split into three triangles
          if (ab >= 0 && bc >= 0) out.push(b, bc, ab, a, ab, c, ab, bc, c);
          else if (bc >= 0 && ca >= 0) out.push(c, ca, bc, b, bc, a, bc, ca, a);
          else out.push(a, ab, ca, c, ca, b, ca, ab, b);
        }
      }
      idx = out;
      void key;
    }

    const nv = pos.length / 3;
    const P = new Float32Array(pos);
    const N = new Float32Array(nv * 3);
    const UV = new Float32Array(nv * 2);
    const C = new Float32Array(nv * 3);

    // displacement
    const top = new Uint8Array(nv);
    for (let t = 0; t < idx.length; t += 3) {
      const tri = [idx[t], idx[t + 1], idx[t + 2]];
      if (isRoad || Math.abs(faceNy(pos, tri)) >= 0.35) for (const v of tri) top[v] = 1;
    }
    const snow = tag === "snow";
    for (let i = 0; i < nv; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (!top[i] || y < -4) continue;
      const u = x / cfg.tile, v = z / cfg.tile;
      let h = hm ? sampleH(hm, u, v) : 0;
      // second octave at a different scale and rotation to break repetition
      if (hm) h = 0.7 * h + 0.45 * sampleH(hm, (x * 0.8 - z * 0.6) / (cfg.tile * 2.7) + 0.31, (x * 0.6 + z * 0.8) / (cfg.tile * 2.7) + 0.17);
      let disp = h * cfg.amp;
      // broad drifts / undulation
      disp += fbm(x * 0.09, z * 0.09, 5, 3) * (snow ? 0.22 : 0.07);
      if (biome === "canyon" && !isRoad) {
        // dry-wash channels: ridged lines carved into the canyon floor
        const w = fbm(x * 0.045 + 3.1, z * 0.045, 9, 3);
        const ch = 1 - Math.min(1, Math.abs(w) * 7);
        disp -= Math.max(0, ch) * 0.22;
        const w2 = fbm(x * 0.11, z * 0.11 + 7.7, 13, 2);
        disp -= Math.max(0, 1 - Math.abs(w2) * 9) * 0.06;
      }
      if (isRoad && tag === "dirt") {
        // Two wheel ruts following the road centreline, with a slightly raised crown between them.
        const cy =
          biome === "canyon"
            ? 3.4 * Math.sin(x * 0.042) + 1.2 * Math.cos(x * 0.085)
            : biome === "mountain_road"
              ? 4.8 * Math.sin(x * 0.036 + 0.35) + 1.6 * Math.sin(x * 0.075)
              : 0;
        const lat = -z - cy;
        const rut = (off: number) => Math.exp(-((lat - off) * (lat - off)) / (2 * 0.22 * 0.22));
        const wander = 0.08 * Math.sin(x * 0.35);
        disp -= 0.16 * (rut(0.78 + wander) + rut(-0.78 + wander));
        disp += 0.018 * Math.exp(-(lat * lat) / (2 * 0.35 * 0.35));
        // fine gravel bumps
        disp += 0.012 * fbm(x * 1.7, z * 1.7, 21, 2);
      }
      const fade = 1 - smoothstep(45, 80, focusDist(x, z));
      P[i * 3 + 1] = y + disp * fade;
    }

    // normals from faces
    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t] * 3, i1 = idx[t + 1] * 3, i2 = idx[t + 2] * 3;
      const ax = P[i1] - P[i0], ay = P[i1 + 1] - P[i0 + 1], az = P[i1 + 2] - P[i0 + 2];
      const bx = P[i2] - P[i0], by = P[i2 + 1] - P[i0 + 1], bz = P[i2 + 2] - P[i0 + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      for (const i of [i0, i1, i2]) {
        N[i] += cx; N[i + 1] += cy; N[i + 2] += cz;
      }
    }
    for (let i = 0; i < nv; i++) {
      let nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      // loft winding may point down; orient upward for ground
      if (ny < 0 && top[i]) { nx = -nx; ny = -ny; nz = -nz; }
      N[i * 3] = nx; N[i * 3 + 1] = ny; N[i * 3 + 2] = nz;
      const x = P[i * 3], z = P[i * 3 + 2];
      UV[i * 2] = x / cfg.tile;
      UV[i * 2 + 1] = z / cfg.tile;
      const slope = Math.max(0, Math.min(1, (0.95 - Math.abs(ny)) / 0.3));
      const macro = fbm(x * 0.035, z * 0.035, 21, 3); // -1..1
      const macro2 = fbm(x * 0.11 + 4, z * 0.11, 33, 2);
      let r = 1, g = 1, b = 1;
      if (snow) {
        // subtle blue hollows and brighter crests
        const shade = 0.9 + 0.1 * macro;
        r = shade * 0.97; g = shade * 0.985; b = Math.min(1, shade * 1.02);
        r *= 1 - 0.05 * Math.max(0, -macro2); b *= 1;
      } else if (tag === "grass") {
        // dry patches vs lush patches
        const dry = smoothstep(-0.1, 0.45, macro);
        r = 0.86 + 0.2 * dry; g = 0.98 - 0.04 * dry; b = 0.82 - 0.18 * dry;
        const v = 0.92 + 0.1 * macro2;
        r *= v; g *= v; b *= v;
      } else if (tag === "sand") {
        const v = 0.9 + 0.12 * macro;
        r = v; g = v * (0.97 + 0.03 * macro2); b = v * (0.94 + 0.06 * macro2);
        // darker damp wash bottoms
        const w = fbm(x * 0.045 + 3.1, z * 0.045, 9, 3);
        const ch = Math.max(0, 1 - Math.abs(w) * 7);
        r *= 1 - 0.22 * ch; g *= 1 - 0.24 * ch; b *= 1 - 0.22 * ch;
      } else {
        const v = 0.9 + 0.12 * macro;
        r = v; g = v; b = v;
      }
      if (slope > 0 && !isRoad) {
        const [sr, sg, sb] = cfg.rock;
        const k = slope * 0.85;
        r = r * (1 - k) + sr * k;
        g = g * (1 - k) + sg * k;
        b = b * (1 - k) + sb * k;
      }
      C[i * 3] = Math.min(1, r); C[i * 3 + 1] = Math.min(1, g); C[i * 3 + 2] = Math.min(1, b);
    }

    prim.attributes = {
      POSITION: bb.add(P, "VEC3", 34962, true),
      NORMAL: bb.add(N, "VEC3", 34962),
      TEXCOORD_0: bb.add(UV, "VEC2", 34962),
      COLOR_0: bb.add(C, "VEC3", 34962),
    };
    prim.indices = bb.add(Uint32Array.from(idx), "SCALAR", 34963);
    delete prim.attributes.TANGENT;
  }

  const bin = compactGlb(doc, bb.bin);
  return joinGlb(doc, bin);
}

function faceNy(pos: number[], tri: number[]): number {
  const [a, b, c] = tri.map((i) => i * 3);
  const ax = pos[b] - pos[a], ay = pos[b + 1] - pos[a + 1], az = pos[b + 2] - pos[a + 2];
  const bx = pos[c] - pos[a], by = pos[c + 1] - pos[a + 1], bz = pos[c + 2] - pos[a + 2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return ny / l;
}
