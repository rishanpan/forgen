import * as T from "three";
import type { ProceduralNormalKind } from "./types";

export interface ProceduralTexturePair {
  normalMap: T.DataTexture;
  roughnessMap: T.DataTexture;
  kind: Exclude<ProceduralNormalKind, "none">;
  size: number;
  strength: number;
}

interface CacheEntry {
  pair: ProceduralTexturePair;
  refs: number;
}

const textureCache = new Map<string, CacheEntry>();

function hash2i(x: number, y: number, seed: number): number {
  let n =
    Math.imul(x, 374761393) +
    Math.imul(y, 668265263) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableValueNoise(
  u: number,
  v: number,
  period: number,
  seed: number,
): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const x0 = ((ix % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period;
  const y1 = (y0 + 1) % period;

  const a = hash2i(x0, y0, seed);
  const b = hash2i(x1, y0, seed);
  const c = hash2i(x0, y1, seed);
  const d = hash2i(x1, y1, seed);

  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

function tileableFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let value = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    value += amp * tileableValueNoise(u, v, period, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return norm > 0 ? value / norm : 0;
}

function tileableRidged(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
): number {
  let value = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    const n = tileableValueNoise(u, v, period, seed + i * 47);
    const ridge = 1 - Math.abs(n * 2 - 1);
    value += amp * ridge * ridge;
    norm += amp;
    amp *= 0.52;
    period *= 2;
  }
  return norm > 0 ? value / norm : 0;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/**
 * Generates a deterministic, tileable heightfield in [0, 1] for the requested
 * procedural surface pattern. Pure typed-array math (safe in Node/Vitest).
 */
export function generateHeightField(
  kind: Exclude<ProceduralNormalKind, "none">,
  size: number,
  seed = 17,
): Float32Array {
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0.5;

      switch (kind) {
        case "panelLines": {
          const cells = 4;
          const lu = (u * cells) % 1;
          const lv = (v * cells) % 1;
          const edge = Math.min(lu, 1 - lu, lv, 1 - lv);
          const seam = edge < 0.018 ? edge / 0.018 : 1;
          const micro = (tileableFbm(u, v, 16, 2, seed) - 0.5) * 0.04;
          h = 0.85 * seam + micro + 0.1;
          break;
        }
        case "rivets": {
          const cells = 4;
          const cu = u * cells;
          const cv = v * cells;
          const lu = cu % 1;
          const lv = cv % 1;
          const edge = Math.min(lu, 1 - lu, lv, 1 - lv);
          const seam = edge < 0.016 ? edge / 0.016 : 1;
          let rivet = 0;
          const rx = Math.min(Math.abs(lu - 0.08), Math.abs(lu - 0.92));
          const ry = Math.min(Math.abs(lv - 0.08), Math.abs(lv - 0.92));
          const distCorner = Math.hypot(rx, ry);
          if (distCorner < 0.036) {
            const t = 1 - distCorner / 0.036;
            rivet = Math.sqrt(Math.max(0, t)) * 0.35;
          }
          const midSpacing = 4;
          const alongX =
            Math.abs(lv - 0.08) < 0.036 || Math.abs(lv - 0.92) < 0.036;
          if (alongX) {
            const mu = ((lu * midSpacing) % 1) - 0.5;
            const mv =
              Math.min(Math.abs(lv - 0.08), Math.abs(lv - 0.92)) * midSpacing;
            const dm = Math.hypot(mu, mv);
            if (dm < 0.14) {
              rivet = Math.max(rivet, Math.sqrt(1 - dm / 0.14) * 0.28);
            }
          }
          h = 0.65 * seam + rivet;
          break;
        }
        case "rockGrain": {
          const macro = tileableRidged(u, v, 4, 4, seed);
          const fine = tileableFbm(u, v, 16, 3, seed + 101);
          const strata = Math.sin((v * 6 + macro * 1.4) * Math.PI * 2) * 0.12;
          h = macro * 0.62 + fine * 0.28 + strata + 0.12;
          break;
        }
        case "brushed": {
          const streak = tileableFbm(u * 0.25, v, 32, 3, seed);
          const micro = tileableValueNoise(u, v, 64, seed + 19);
          h = streak * 0.78 + micro * 0.22;
          break;
        }
        case "concrete": {
          const base = tileableFbm(u, v, 6, 4, seed);
          const grit = tileableValueNoise(u, v, 64, seed + 71);
          const pore = grit < 0.11 ? (grit / 0.11) * 0.38 : 1;
          h = (base * 0.72 + grit * 0.28) * pore;
          break;
        }
        case "woodGrain": {
          const warp = tileableFbm(u, v, 4, 3, seed) * 0.45;
          const rings = Math.sin((u * 12 + warp) * Math.PI * 2) * 0.5 + 0.5;
          const fibers = tileableFbm(u, v * 0.25, 32, 2, seed + 37);
          h = rings * 0.65 + fibers * 0.35;
          break;
        }
        case "fabricWeave": {
          const freq = 24;
          const wx = Math.sin(u * freq * Math.PI * 2);
          const wy = Math.sin(v * freq * Math.PI * 2);
          const check = (Math.floor(u * freq) + Math.floor(v * freq)) & 1;
          const thread = check === 0 ? wx * 0.5 + 0.5 : wy * 0.5 + 0.5;
          const fuzz = tileableValueNoise(u, v, 64, seed + 59) * 0.12;
          h = thread * 0.8 + fuzz;
          break;
        }
        case "sandRipples": {
          const warp = tileableFbm(u, v, 4, 2, seed) * 0.6;
          const ripple =
            Math.sin((v * 10 + u * 2 + warp) * Math.PI * 2) * 0.5 + 0.5;
          const shaped = Math.pow(ripple, 0.75);
          const grains = tileableValueNoise(u, v, 64, seed + 83) * 0.16;
          h = shaped * 0.84 + grains;
          break;
        }
      }

      height[y * size + x] = clamp01(h);
    }
  }
  return height;
}

/**
 * Converts a tileable heightfield into an RGBA tangent-space normal byte buffer
 * via a 3x3 Sobel filter. Output is normalized (OpenGL +Y up convention).
 */
export function heightFieldToNormalBytes(
  height: Float32Array,
  size: number,
  strength: number,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const sample = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

/**
 * Generates a paired roughness modulation texture where crevices/low heights
 * read slightly rougher than exposed peaks.
 */
export function heightFieldToRoughnessBytes(
  height: Float32Array,
  size: number,
  contrast = 0.35,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const r = clamp01(1 - (height[i] - 0.5) * contrast);
    const v = Math.round(r * 255);
    const idx = i * 4;
    out[idx] = v;
    out[idx + 1] = v;
    out[idx + 2] = v;
    out[idx + 3] = 255;
  }
  return out;
}

function makeLinearDataTexture(
  bytes: Uint8Array,
  size: number,
  repeat: number,
): T.DataTexture {
  const tex = new T.DataTexture(bytes, size, size, T.RGBAFormat);
  tex.colorSpace = T.NoColorSpace;
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function acquireProceduralTexturePair(
  kind: Exclude<ProceduralNormalKind, "none">,
  size = 256,
  strength = 2.4,
  repeat = 2,
): ProceduralTexturePair {
  const key = `${kind}:${size}:${strength.toFixed(2)}:${repeat.toFixed(2)}`;
  const existing = textureCache.get(key);
  if (existing) {
    existing.refs++;
    return existing.pair;
  }
  const height = generateHeightField(kind, size);
  const normalMap = makeLinearDataTexture(
    heightFieldToNormalBytes(height, size, strength),
    size,
    repeat,
  );
  const roughnessMap = makeLinearDataTexture(
    heightFieldToRoughnessBytes(height, size),
    size,
    repeat,
  );
  const pair: ProceduralTexturePair = {
    normalMap,
    roughnessMap,
    kind,
    size,
    strength,
  };
  textureCache.set(key, { pair, refs: 1 });
  return pair;
}

export function releaseProceduralTexturePair(
  pair: ProceduralTexturePair,
): void {
  for (const [key, entry] of textureCache.entries()) {
    if (entry.pair === pair) {
      entry.refs--;
      if (entry.refs <= 0) {
        entry.pair.normalMap.dispose();
        entry.pair.roughnessMap.dispose();
        textureCache.delete(key);
      }
      return;
    }
  }
}

export function inferProceduralNormalKind(
  meshName: string,
): ProceduralNormalKind {
  const lower = meshName.toLowerCase();
  if (
    /rock|cliff|canyon|stone|boulder|mountain|terrain|land|ridge/.test(lower)
  ) {
    return "rockGrain";
  }
  if (/rivet|armor|tank|bulkhead|bridge|truss/.test(lower)) {
    return "rivets";
  }
  if (
    /wing|fuselage|hull|panel|door|hood|body|plate|jet|aircraft/.test(lower)
  ) {
    return "panelLines";
  }
  if (/metal|steel|alu|blade|exhaust|nozzle|barrel/.test(lower)) {
    return "brushed";
  }
  if (/concrete|wall|pillar|dam|road|asphalt|slab/.test(lower)) {
    return "concrete";
  }
  if (/wood|plank|tree|bark|timber|log/.test(lower)) {
    return "woodGrain";
  }
  if (/sand|dune|beach|desert/.test(lower)) {
    return "sandRipples";
  }
  if (/cloth|fabric|seat|flag|sail|banner/.test(lower)) {
    return "fabricWeave";
  }
  return "none";
}

export function disposeAllProceduralTextures(): void {
  for (const entry of textureCache.values()) {
    entry.pair.normalMap.dispose();
    entry.pair.roughnessMap.dispose();
  }
  textureCache.clear();
}
