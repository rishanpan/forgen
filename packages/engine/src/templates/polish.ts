/**
 * Shared Sculta geometry, smoothing, lofting, spline-sweeping, noise, and
 * detail-level scaling utilities used across all template categories.
 *
 * Emits ONLY documented sculta-3d 0.6.0 syntax (or features used in vehicle.ts
 * and macros.ts), keeps solids watertight and manifold, and avoids Euler-order
 * ambiguities by orienting arbitrary shapes in world coordinates or single-axis
 * right-handed rotations.
 */
import type { Detail, TemplateUnit } from "./types";
import { autoMat } from "./materials";

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Axis = "x" | "y" | "z";
export type BevelEdges =
  "vertical" | "top_rim" | "bottom_rim" | "outer_rim" | "sharp" | "all";

/**
 * Resolution parameters mapped from a Forgen Detail level.
 * Every segment/station metric strictly increases from draft -> extreme while
 * staying safely inside Sculta limits (loft 8..128, thread 12..96) and the
 * 400k triangle budget at Ultra.
 */
export interface DetailSpec {
  readonly level: Detail;
  readonly tier: 1 | 2 | 3 | 4 | 5;
  /** Matches Sculta's built-in `detail` scalar (capped at 4 in runtime.ts). */
  readonly d: 1 | 2 | 3 | 4;
  readonly curveSegs: number;
  readonly radialSegs: number;
  readonly minorSegs: number;
  readonly loftSegs: number;
  readonly loftStations: number;
  readonly bevelSegs: number;
  readonly arcSteps: number;
  readonly isoSubdiv: 1 | 2 | 3;
  readonly threadSegs: number;
  readonly branchDepth: number;
  readonly subsurfLevels: 0 | 1 | 2;
  readonly showSecondary: boolean;
  readonly showMicro: boolean;
  readonly showHero: boolean;
  readonly maxTris: number;
}

export const DETAIL_SPECS: Readonly<Record<Detail, DetailSpec>> = {
  draft: {
    level: "draft",
    tier: 1,
    d: 1,
    curveSegs: 10,
    radialSegs: 12,
    minorSegs: 8,
    loftSegs: 12,
    loftStations: 6,
    bevelSegs: 1,
    arcSteps: 6,
    isoSubdiv: 1,
    threadSegs: 16,
    branchDepth: 2,
    subsurfLevels: 0,
    showSecondary: false,
    showMicro: false,
    showHero: false,
    maxTris: 25_000,
  },
  standard: {
    level: "standard",
    tier: 2,
    d: 2,
    curveSegs: 16,
    radialSegs: 20,
    minorSegs: 12,
    loftSegs: 16,
    loftStations: 8,
    bevelSegs: 2,
    arcSteps: 10,
    isoSubdiv: 2,
    threadSegs: 24,
    branchDepth: 3,
    subsurfLevels: 1,
    showSecondary: true,
    showMicro: false,
    showHero: false,
    maxTris: 90_000,
  },
  high: {
    level: "high",
    tier: 3,
    d: 3,
    curveSegs: 24,
    radialSegs: 32,
    minorSegs: 16,
    loftSegs: 24,
    loftStations: 12,
    bevelSegs: 3,
    arcSteps: 16,
    isoSubdiv: 2,
    threadSegs: 36,
    branchDepth: 3,
    subsurfLevels: 1,
    showSecondary: true,
    showMicro: true,
    showHero: false,
    maxTris: 210_000,
  },
  ultra: {
    level: "ultra",
    tier: 4,
    d: 4,
    curveSegs: 36,
    radialSegs: 48,
    minorSegs: 24,
    loftSegs: 36,
    loftStations: 16,
    bevelSegs: 4,
    arcSteps: 24,
    isoSubdiv: 3,
    threadSegs: 48,
    branchDepth: 4,
    subsurfLevels: 1,
    showSecondary: true,
    showMicro: true,
    showHero: true,
    maxTris: 380_000,
  },
  extreme: {
    level: "extreme",
    tier: 5,
    d: 4,
    curveSegs: 48,
    radialSegs: 64,
    minorSegs: 32,
    loftSegs: 48,
    loftStations: 20,
    bevelSegs: 5,
    arcSteps: 32,
    isoSubdiv: 3,
    threadSegs: 64,
    branchDepth: 4,
    subsurfLevels: 2,
    showSecondary: true,
    showMicro: true,
    showHero: true,
    maxTris: 400_000,
  },
} as const;

const SCALE_BY_DETAIL: Readonly<Record<Detail, number>> = {
  draft: 0.55,
  standard: 0.85,
  high: 1.25,
  ultra: 1.85,
  extreme: 2.4,
};

/** Retrieve the DetailSpec for a detail level (defaults to "standard"). */
export function getDetailSpec(level: Detail = "standard"): DetailSpec {
  return DETAIL_SPECS[level] ?? DETAIL_SPECS.standard;
}

/** Scale a base segment count according to detail level and clamp to [min, max]. */
export function scaleSegs(
  base: number,
  level: Detail,
  min = 8,
  max = 128,
): number {
  const scaled = Math.round(base * SCALE_BY_DETAIL[level]);
  return Math.round(clamp(scaled, min, max));
}

// ---------------------------------------------------------------------------
// Scalar, vector, formatting, and identifier utilities
// ---------------------------------------------------------------------------

/** Clamp a finite number to [min, max]. */
export function clamp(x: number, min: number, max: number): number {
  if (!Number.isFinite(x)) return min;
  if (x < min) return min;
  if (x > max) return max;
  return x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) < 1e-12) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function v3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function v3Scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function v3Dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function v3Len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function v3Norm(a: Vec3, fallback: Vec3 = [0, 0, 1]): Vec3 {
  const len = v3Len(a);
  if (len < 1e-9) return fallback;
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function v3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * Format a coordinate/dimension concisely for Sculta scripts.
 * Avoids `-0`, scientific notation, and excess trailing zeros while keeping
 * 5 decimal places (~0.01 mm precision in metre scenes).
 */
export function fmt(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-5) return "0";
  const s = n.toFixed(5).replace(/\.?0+$/, "");
  return s === "-0" || s === "" ? "0" : s;
}

/** Format a sequence of numbers as a Sculta tuple `(x,y,...)`. */
export function tuple(...xs: readonly number[]): string {
  return `(${xs.map(fmt).join(",")})`;
}

/** Format a list of 2D or 3D points as a Sculta list `[(x,y),...]`. */
export function tupleList(pts: readonly (Vec2 | Vec3)[]): string {
  return `[${pts.map((p) => tuple(...p)).join(",")}]`;
}

/** Sanitize a string into a valid Sculta scene part identifier. */
export function sanitizeId(raw: string, fallback = "part"): string {
  let out = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (out.length === 0) return fallback;
  if (/^[0-9]/.test(out)) out = `p_${out}`;
  return out.slice(0, 48);
}

/** Escape/strip characters unsafe inside double-quoted Sculta literals. */
export function escapeScultaString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const ch = raw[i]!;
    if (code < 0x20 || code === 0x7f || ch === '"' || ch === "\\") continue;
    out += ch;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Deterministic PRNG and 3D fBm noise
// ---------------------------------------------------------------------------

/** Mulberry32 fast deterministic PRNG yielding numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = Math.trunc(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic integer lattice hash mapped into [-1, 1]. */
export function hash3(ix: number, iy: number, iz: number, seed = 0): number {
  let h =
    Math.imul(ix | 0, 374761393) ^
    Math.imul(iy | 0, 668265263) ^
    Math.imul(iz | 0, 2147483647) ^
    Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 2147483647.5 - 1;
}

/** Smooth cubic-interpolated 3D value noise in [-1, 1]. */
export function noise3(x: number, y: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = lerp(n000, n100, ux);
  const nx10 = lerp(n010, n110, ux);
  const nx01 = lerp(n001, n101, ux);
  const nx11 = lerp(n011, n111, ux);
  const nxy0 = lerp(nx00, nx10, uy);
  const nxy1 = lerp(nx01, nx11, uy);
  return lerp(nxy0, nxy1, uz);
}

/** Normalized multi-octave 3D fractional Brownian motion in roughly [-1, 1]. */
export function fbm3(
  x: number,
  y: number,
  z: number,
  octaves = 3,
  seed = 0,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  const count = Math.max(1, Math.min(6, Math.round(octaves)));
  for (let i = 0; i < count; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 31);
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return norm > 0 ? sum / norm : 0;
}

// ---------------------------------------------------------------------------
// Sculta pipeline operator helpers
// ---------------------------------------------------------------------------

export function move(x: number, y: number, z: number): string {
  if (Math.abs(x) < 1e-5 && Math.abs(y) < 1e-5 && Math.abs(z) < 1e-5) return "";
  return ` | move${tuple(x, y, z)}`;
}

export function rot(rx: number, ry: number, rz: number): string {
  if (Math.abs(rx) < 1e-5 && Math.abs(ry) < 1e-5 && Math.abs(rz) < 1e-5) {
    return "";
  }
  return ` | rot${tuple(rx, ry, rz)}`;
}

export function scale(sx: number, sy: number, sz: number): string {
  if (
    Math.abs(sx - 1) < 1e-5 &&
    Math.abs(sy - 1) < 1e-5 &&
    Math.abs(sz - 1) < 1e-5
  ) {
    return "";
  }
  return ` | scale${tuple(sx, sy, sz)}`;
}

export function mirror(axis: Axis): string {
  return ` | mirror(${axis})`;
}

export function smooth(angleDeg = 45): string {
  return ` | smooth(${fmt(clamp(angleDeg, 1, 180))})`;
}

export function bevel(edges: BevelEdges, width: number, segs: number): string {
  if (!(width > 1e-5) || segs < 1) return "";
  return ` | bevel(${edges},${fmt(width)},${Math.max(1, Math.round(segs))})`;
}

export function array(n: number, step: Vec3): string {
  const count = Math.max(1, Math.round(n));
  if (count <= 1) return "";
  return ` | array(${count},${tuple(...step)})`;
}

export function radial(n: number, radius = 0, axis: Axis = "z"): string {
  const count = Math.max(1, Math.round(n));
  if (count <= 1) return "";
  return ` | radial(${count},${fmt(radius)},axis=${axis})`;
}

export function cut(cutter: string, at?: Vec3 | readonly Vec3[]): string {
  if (!at) return ` | cut(${cutter})`;
  if (typeof at[0] === "number") {
    return ` | cut(${cutter},at=${tuple(...(at as Vec3))})`;
  }
  return ` | cut(${cutter},at=${tupleList(at as readonly Vec3[])})`;
}

export function add(other: string, at?: Vec3 | readonly Vec3[]): string {
  if (!at) return ` | add(${other})`;
  if (typeof at[0] === "number") {
    return ` | add(${other},at=${tuple(...(at as Vec3))})`;
  }
  return ` | add(${other},at=${tupleList(at as readonly Vec3[])})`;
}

export function intersect(other: string): string {
  return ` | intersect(${other})`;
}

export function shellOp(thickness: number, openTop = true): string {
  return ` | shell(${fmt(Math.max(1e-4, thickness))},open_top=${openTop ? "true" : "false"})`;
}

export function subsurf(levels = 1, crease = false): string {
  const lv = Math.round(clamp(levels, 0, 2));
  if (lv <= 0) return "";
  return ` | subsurf(levels=${lv},crease=${crease ? "true" : "false"})`;
}

export function group(path: string): string {
  const clean = escapeScultaString(path).replace(/^\/+|\/+$/g, "");
  return clean.length > 0 ? ` | group("${clean}")` : "";
}

export function alignZ0(z = 0): string {
  return ` | align_z0(${fmt(z)})`;
}

export function onBase(baseName: string, gap = 0): string {
  return ` | on(${sanitizeId(baseName)},gap=${fmt(gap)})`;
}

// ---------------------------------------------------------------------------
// 2D profiles, fillets, chamfers, and winding normalization
// ---------------------------------------------------------------------------

/** Signed shoelace area of a 2D polygon (> 0 means CCW). */
function signedArea2d(pts: readonly Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

/** Drop consecutive near-duplicate vertices (including closing duplicate). */
function dedupeClosed2d(pts: readonly Vec2[], eps = 1e-6): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > eps) {
      out.push(p);
    }
  }
  while (out.length > 2) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= eps) {
      out.pop();
    } else {
      break;
    }
  }
  return out;
}

/** Ensure a closed 2D polygon runs counter-clockwise. */
function ensureCCW(pts: readonly Vec2[]): Vec2[] {
  const clean = dedupeClosed2d(pts);
  if (clean.length < 3) return clean;
  return signedArea2d(clean) < 0 ? clean.reverse() : clean;
}

/** Ensure a closed 2D hole loop runs clockwise. */
function ensureCW(pts: readonly Vec2[]): Vec2[] {
  const clean = dedupeClosed2d(pts);
  if (clean.length < 3) return clean;
  return signedArea2d(clean) > 0 ? clean.reverse() : clean;
}

/** Sample a CCW circle in the XY plane. */
export function circle2d(r: number, segs: number, cx = 0, cy = 0): Vec2[] {
  const n = Math.max(3, Math.round(segs));
  const rad = Math.max(1e-5, r);
  return Array.from({ length: n }, (_, i) => {
    const a = (i * Math.PI * 2) / n;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)] as const;
  });
}

/** Sample a CCW regular polygon (triangle, hex, octagon, etc.). */
export function polygonRegular2d(
  r: number,
  sides: number,
  phaseRad = 0,
  cx = 0,
  cy = 0,
): Vec2[] {
  const n = Math.max(3, Math.round(sides));
  const rad = Math.max(1e-5, r);
  return Array.from({ length: n }, (_, i) => {
    const a = phaseRad + (i * Math.PI * 2) / n;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)] as const;
  });
}

/** Sample a CCW rounded rectangle centered at (cx, cy). */
export function roundedRect2d(
  w: number,
  h: number,
  radius: number,
  cornerSegs = 4,
  cx = 0,
  cy = 0,
): Vec2[] {
  const hw = Math.max(1e-4, w / 2);
  const hh = Math.max(1e-4, h / 2);
  const r = clamp(radius, 0, Math.min(hw, hh) * 0.96);
  if (r <= 1e-5) {
    return [
      [cx - hw, cy - hh],
      [cx + hw, cy - hh],
      [cx + hw, cy + hh],
      [cx - hw, cy + hh],
    ];
  }
  const segs = Math.max(1, Math.round(cornerSegs));
  const corners: readonly (readonly [number, number, number])[] = [
    [cx + hw - r, cy - hh + r, -Math.PI / 2],
    [cx + hw - r, cy + hh - r, 0],
    [cx - hw + r, cy + hh - r, Math.PI / 2],
    [cx - hw + r, cy - hh + r, Math.PI],
  ];
  const pts: Vec2[] = [];
  for (const [ox, oy, startAngle] of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = startAngle + ((Math.PI / 2) * i) / segs;
      pts.push([ox + r * Math.cos(a), oy + r * Math.sin(a)]);
    }
  }
  return dedupeClosed2d(pts);
}

/** Signed power helper generalizing vehicle.ts cross-sections. */
function signedPow(t: number, exp: number): number {
  return Math.sign(t) * Math.pow(Math.abs(t), exp);
}

/**
 * Sample a CCW superellipse ("squircle") profile.
 * exponent = 1.0 gives a true ellipse; 0.59 matches vehicle.ts bodywork;
 * 0.28..0.38 yields plump rounded cushions and housings.
 */
export function superellipse2d(
  rx: number,
  ry: number,
  count: number,
  exponent = 0.59,
  cx = 0,
  cy = 0,
): Vec2[] {
  const n = Math.round(clamp(count, 8, 128));
  const exp = clamp(exponent, 0.12, 2.5);
  const a = Math.max(1e-5, rx);
  const b = Math.max(1e-5, ry);
  return Array.from({ length: n }, (_, j) => {
    const theta = (j * Math.PI * 2) / n;
    return [
      cx + a * signedPow(Math.cos(theta), exp),
      cy + b * signedPow(Math.sin(theta), exp),
    ] as const;
  });
}

/**
 * Generalized vehicle.ts cross-section on (halfWidth, verticalBottom..Top)
 * with independent top/bottom curvature exponents. Output coordinates are
 * (horizontal=y, vertical=z) ready for loftShell().
 */
export function asymmetricProfile2d(opts: {
  readonly halfWidth: number;
  readonly bottom: number;
  readonly top: number;
  readonly count: number;
  readonly expTop?: number;
  readonly expBottom?: number;
  readonly centerOffset?: number;
}): Vec2[] {
  const n = Math.round(clamp(opts.count, 8, 128));
  const hw = Math.max(1e-5, opts.halfWidth);
  const zMid = 0.5 * (opts.bottom + opts.top);
  const zHalf = Math.max(1e-5, 0.5 * (opts.top - opts.bottom));
  const expTop = clamp(opts.expTop ?? 0.59, 0.12, 2.5);
  const expBot = clamp(opts.expBottom ?? expTop, 0.12, 2.5);
  const offset = opts.centerOffset ?? 0;
  return Array.from({ length: n }, (_, j) => {
    const theta = (j * Math.PI * 2) / n;
    const s = Math.sin(theta);
    const c = Math.cos(theta);
    const exp = c >= 0 ? expTop : expBot;
    return [
      offset + hw * signedPow(s, exp),
      zMid + zHalf * signedPow(c, exp),
    ] as const;
  });
}

/**
 * Round every corner of an arbitrary closed 2D polygon (convex or concave)
 * with circular fillets clamped to prevent adjacent arcs from overlapping.
 */
export function filletPolygon2d(
  points: readonly Vec2[],
  radius: number | readonly number[],
  arcSegs = 4,
): Vec2[] {
  const clean = dedupeClosed2d(points);
  const n = clean.length;
  if (n < 3) return clean;
  const segs = Math.max(1, Math.round(arcSegs));
  const out: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const prev = clean[(i - 1 + n) % n]!;
    const curr = clean[i]!;
    const next = clean[(i + 1) % n]!;
    const rReq = Array.isArray(radius) ? (radius[i] ?? 0) : (radius as number);
    if (!(rReq > 1e-5)) {
      out.push(curr);
      continue;
    }

    const vx1 = prev[0] - curr[0];
    const vy1 = prev[1] - curr[1];
    const vx2 = next[0] - curr[0];
    const vy2 = next[1] - curr[1];
    const l1 = Math.hypot(vx1, vy1);
    const l2 = Math.hypot(vx2, vy2);
    if (l1 < 1e-6 || l2 < 1e-6) {
      out.push(curr);
      continue;
    }
    const u1x = vx1 / l1;
    const u1y = vy1 / l1;
    const u2x = vx2 / l2;
    const u2y = vy2 / l2;
    const dot = clamp(u1x * u2x + u1y * u2y, -1, 1);
    const theta = Math.acos(dot);
    if (theta > Math.PI - 1e-3 || theta < 1e-3) {
      out.push(curr);
      continue;
    }

    const half = theta * 0.5;
    const tanHalf = Math.tan(half);
    const sinHalf = Math.sin(half);
    const maxDist = 0.45 * Math.min(l1, l2);
    let dist = rReq / tanHalf;
    let effR = rReq;
    if (dist > maxDist) {
      dist = maxDist;
      effR = dist * tanHalf;
    }
    if (effR <= 1e-5) {
      out.push(curr);
      continue;
    }

    const t1x = curr[0] + u1x * dist;
    const t1y = curr[1] + u1y * dist;
    const t2x = curr[0] + u2x * dist;
    const t2y = curr[1] + u2y * dist;
    const bx = u1x + u2x;
    const by = u1y + u2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-6) {
      out.push(curr);
      continue;
    }
    const cDist = effR / sinHalf;
    const cx = curr[0] + (bx / bl) * cDist;
    const cy = curr[1] + (by / bl) * cDist;

    const a1 = Math.atan2(t1y - cy, t1x - cx);
    const a2 = Math.atan2(t2y - cy, t2x - cx);
    const delta = Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1));
    for (let s = 0; s <= segs; s++) {
      const a = a1 + (delta * s) / segs;
      out.push([cx + effR * Math.cos(a), cy + effR * Math.sin(a)]);
    }
  }
  return dedupeClosed2d(out);
}

/**
 * Chamfer every corner of an arbitrary closed 2D polygon by setting back
 * each adjacent edge by `dist` (clamped safely to avoid self-intersections).
 */
export function chamferPolygon2d(
  points: readonly Vec2[],
  dist: number | readonly number[],
): Vec2[] {
  const clean = dedupeClosed2d(points);
  const n = clean.length;
  if (n < 3) return clean;
  const out: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const prev = clean[(i - 1 + n) % n]!;
    const curr = clean[i]!;
    const next = clean[(i + 1) % n]!;
    const dReq = Array.isArray(dist) ? (dist[i] ?? 0) : (dist as number);
    if (!(dReq > 1e-5)) {
      out.push(curr);
      continue;
    }
    const l1 = Math.hypot(prev[0] - curr[0], prev[1] - curr[1]);
    const l2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    const d = Math.min(dReq, 0.45 * Math.min(l1, l2));
    if (d <= 1e-5) {
      out.push(curr);
      continue;
    }
    out.push([
      curr[0] + ((prev[0] - curr[0]) / l1) * d,
      curr[1] + ((prev[1] - curr[1]) / l1) * d,
    ]);
    out.push([
      curr[0] + ((next[0] - curr[0]) / l2) * d,
      curr[1] + ((next[1] - curr[1]) / l2) * d,
    ]);
  }
  return dedupeClosed2d(out);
}

/** Uniformly arc-length resample a closed 2D loop to exactly `count` vertices. */
export function resampleClosed2d(
  points: readonly Vec2[],
  count: number,
): Vec2[] {
  const clean = dedupeClosed2d(points);
  const m = clean.length;
  const target = Math.max(3, Math.round(count));
  if (m < 3 || m === target) return clean;

  const cum: number[] = [0];
  let total = 0;
  for (let i = 0; i < m; i++) {
    const a = clean[i]!;
    const b = clean[(i + 1) % m]!;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }
  if (total < 1e-9) return clean.slice(0, target);

  const out: Vec2[] = [];
  let seg = 0;
  for (let k = 0; k < target; k++) {
    const dist = (k * total) / target;
    while (seg < m - 1 && cum[seg + 1]! < dist) seg++;
    const d0 = cum[seg]!;
    const d1 = cum[seg + 1]!;
    const t = d1 > d0 ? (dist - d0) / (d1 - d0) : 0;
    const a = clean[seg]!;
    const b = clean[(seg + 1) % m]!;
    out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// High-level polished primitive builders
// ---------------------------------------------------------------------------

/** Emit a safely beveled, optionally smoothed box (watertight width clamping). */
export function roundedBox(
  sx: number,
  sy: number,
  sz: number,
  radius: number,
  bevelSegs: number,
  opts?: {
    readonly edges?: BevelEdges;
    readonly z0?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
    readonly smoothAngle?: number;
  },
): string {
  const dx = Math.max(1e-4, sx);
  const dy = Math.max(1e-4, sy);
  const dz = Math.max(1e-4, sz);
  const edges = opts?.edges ?? "all";
  const limitDim =
    edges === "vertical" ? Math.min(dx, dy) : Math.min(dx, Math.min(dy, dz));
  const w = clamp(radius, 0, limitDim * 0.42);

  const kwargs: string[] = [];
  if (opts?.z0 !== undefined) kwargs.push(`z0=${fmt(opts.z0)}`);
  if (opts?.at && !opts?.rot) kwargs.push(`at=${tuple(...opts.at)}`);
  const kw = kwargs.length > 0 ? `,${kwargs.join(",")}` : "";

  let expr = `box(${fmt(dx)},${fmt(dy)},${fmt(dz)}${kw})`;
  if (w > 1e-5 && bevelSegs >= 1) {
    expr += bevel(edges, w, bevelSegs);
    const angle = opts?.smoothAngle ?? 48;
    if (angle > 0) expr += smooth(angle);
  }
  if (opts?.rot) expr += rot(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts?.at && opts?.rot) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/**
 * Extrude a closed 2D CCW profile along the selected plane normal with
 * optional holes, safe rim bevels, and smooth shading.
 */
export function extrudeProfile(
  points: readonly Vec2[],
  d0: number,
  d1: number,
  opts?: {
    readonly plane?: "xy" | "xz" | "yz";
    readonly holes?: readonly (readonly Vec2[])[];
    readonly bevelWidth?: number;
    readonly bevelEdges?: BevelEdges;
    readonly bevelSegs?: number;
    readonly smoothAngle?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
  },
): string {
  const outer = ensureCCW(points);
  const lo = Math.min(d0, d1);
  const hi = Math.max(d0, d1) > lo + 1e-5 ? Math.max(d0, d1) : lo + 1e-4;
  const plane = opts?.plane ?? "xy";
  const args: string[] = [tupleList(outer), `d0=${fmt(lo)}`, `d1=${fmt(hi)}`];
  if (opts?.holes && opts.holes.length > 0) {
    const holeLists = opts.holes.map((h) => tupleList(ensureCW(h)));
    args.push(`holes=[${holeLists.join(",")}]`);
  }
  if (plane !== "xy") args.push(`plane="${plane}"`);
  let expr = `extrude2d(${args.join(",")})`;

  const bw = opts?.bevelWidth ?? 0;
  const bSegs = opts?.bevelSegs ?? 1;
  if (bw > 1e-5 && bSegs >= 1) {
    const clampedBw = Math.min(bw, (hi - lo) * 0.4);
    expr += bevel(opts?.bevelEdges ?? "all", clampedBw, bSegs);
  }
  if ((opts?.smoothAngle ?? 0) > 0) expr += smooth(opts!.smoothAngle);
  if (opts?.rot) expr += rot(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/** Rounded-corner plate extruded along Z with optional edge chamfer/bevel and holes. */
export function chamferedPlate(
  w: number,
  d: number,
  t: number,
  cornerRadius: number,
  topBevel: number,
  detail: Detail,
  opts?: {
    readonly z0?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
    readonly holes?: readonly (readonly Vec2[])[];
    readonly bevelEdges?: BevelEdges;
  },
): string {
  const ds = getDetailSpec(detail);
  const z0 = opts?.z0 ?? 0;
  const prof = roundedRect2d(
    w,
    d,
    cornerRadius,
    Math.max(2, Math.round(ds.curveSegs / 4)),
  );
  return extrudeProfile(prof, z0, z0 + Math.max(1e-4, t), {
    plane: "xy",
    holes: opts?.holes,
    bevelWidth: topBevel,
    bevelEdges: opts?.bevelEdges ?? "outer_rim",
    bevelSegs: Math.max(1, ds.bevelSegs),
    smoothAngle: 44,
    at: opts?.at,
    rot: opts?.rot,
  });
}

// ---------------------------------------------------------------------------
// Lofts, generalized vehicle.ts shell, capsules, ellipsoids, and boulders
// ---------------------------------------------------------------------------

export interface LoftStation {
  /** Position along the loft axis (must be strictly ascending after sorting). */
  readonly pos: number;
  /** Profile coordinates: `(x,y)` for axis="z", `(y,z)` for axis="x", `(x,z)` for axis="y". */
  readonly profile: readonly Vec2[];
}

export interface ShellStation {
  readonly pos: number;
  readonly halfWidth: number;
  readonly bottom: number;
  readonly top: number;
  readonly centerOffset?: number;
  readonly expTop?: number;
  readonly expBottom?: number;
  readonly power?: number;
}

/**
 * Low-level orientation-preserving loft along X, Y, or Z.
 *
 * Right-handed rotation mapping matches vehicle.ts:
 * - axis="z": native (x, y) at z=pos
 * - axis="x": profile (-z, y) rotated by rot(0,90,0) -> (pos, y, z)
 * - axis="y": profile (x, -z) rotated by rot(-90,0,0) -> (x, pos, z)
 */
export function loftRaw(
  stations: readonly LoftStation[],
  axis: Axis = "z",
  opts?: {
    readonly count?: number;
    readonly smoothAngle?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
  },
): string {
  const sorted = [...stations].sort((a, b) => a.pos - b.pos);
  // Guarantee strictly ascending station positions so Sculta never sees zero thickness.
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (curr.pos <= prev.pos + 1e-5) {
      sorted[i] = { pos: prev.pos + 1e-4, profile: curr.profile };
    }
  }
  const firstCount = sorted[0]?.profile.length ?? 16;
  const targetCount = Math.round(clamp(opts?.count ?? firstCount, 8, 128));

  const rows = sorted.map((st) => {
    const prof =
      st.profile.length === targetCount
        ? st.profile
        : resampleClosed2d(st.profile, targetCount);
    const mapped: Vec2[] = prof.map(([u, v]) => {
      if (axis === "x") return [-v, u] as const;
      if (axis === "y") return [u, -v] as const;
      return [u, v] as const;
    });
    return `(${fmt(st.pos)},${tupleList(mapped)})`;
  });

  let expr = `loft([${rows.join(",")}])`;
  if (axis === "x") expr += rot(0, 90, 0);
  else if (axis === "y") expr += rot(-90, 0, 0);
  if ((opts?.smoothAngle ?? 0) > 0) expr += smooth(opts!.smoothAngle);
  if (opts?.rot) expr += rot(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/**
 * Generalized vehicle.ts `shell()` helper. Builds a watertight loft through
 * rounded cross-sections with optional asymmetric top/bottom fullness.
 */
export function loftShell(
  stations: readonly ShellStation[],
  count: number,
  axis: Axis = "x",
  opts?: {
    readonly smoothAngle?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
  },
): string {
  const n = Math.round(clamp(count, 8, 128));
  const loftStations: LoftStation[] = stations.map((s) => ({
    pos: s.pos,
    profile: asymmetricProfile2d({
      halfWidth: s.halfWidth,
      bottom: s.bottom,
      top: s.top,
      count: n,
      expTop: s.expTop ?? s.power ?? 0.59,
      expBottom: s.expBottom ?? s.power ?? 0.59,
      centerOffset: s.centerOffset ?? 0,
    }),
  }));
  return loftRaw(loftStations, axis, {
    count: n,
    smoothAngle: opts?.smoothAngle ?? 48,
    at: opts?.at,
    rot: opts?.rot,
  });
}

/** Parametric loft generated by evaluating a custom profile callback at each station. */
export function loftByFn(
  positions: readonly number[],
  profileAt: (pos: number, t: number, angle: number) => Vec2,
  count: number,
  axis: Axis = "z",
  opts?: {
    readonly smoothAngle?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
  },
): string {
  const n = Math.round(clamp(count, 8, 128));
  const denom = Math.max(1, positions.length - 1);
  const stations: LoftStation[] = positions.map((pos, idx) => {
    const t = idx / denom;
    const profile: Vec2[] = Array.from({ length: n }, (_, j) => {
      const angle = (j * Math.PI * 2) / n;
      return profileAt(pos, t, angle);
    });
    return { pos, profile };
  });
  return loftRaw(stations, axis, {
    count: n,
    smoothAngle: opts?.smoothAngle ?? 50,
    at: opts?.at,
    rot: opts?.rot,
  });
}

/**
 * Watertight tapered capsule connecting arbitrary 3D endpoints `p0 -> p1`.
 * Slices along the dominant coordinate axis with center offsets so orientation
 * is exact without depending on multi-axis Euler rotation order.
 */
export function capsule(
  p0: Vec3,
  p1: Vec3,
  r0: number,
  r1 = r0,
  segs = 16,
  capRings = 3,
  smoothAngle = 60,
): string {
  const n = Math.round(clamp(segs, 8, 128));
  const rings = Math.max(2, Math.min(6, Math.round(capRings)));
  const rad0 = Math.max(1e-4, r0);
  const rad1 = Math.max(1e-4, r1);
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const dz = p1[2] - p0[2];
  const dist = Math.hypot(dx, dy, dz);

  // Degenerate zero-length segment collapses to a smooth sphere/ellipsoid.
  if (dist < 1e-4) {
    const r = Math.max(rad0, rad1);
    return ellipsoid(r, r, r, n, Math.max(8, rings * 3), {
      at: p0,
      smoothAngle,
    });
  }

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const absZ = Math.abs(dz);
  const axis: Axis =
    absZ >= absX && absZ >= absY ? "z" : absX >= absY ? "x" : "y";

  const pick = (p: Vec3): readonly [number, number, number] => {
    if (axis === "x") return [p[0], p[1], p[2]];
    if (axis === "y") return [p[1], p[0], p[2]];
    return [p[2], p[0], p[1]];
  };

  let [s0, u0, v0] = pick(p0);
  let [s1, u1, v1] = pick(p1);
  let ra = rad0;
  let rb = rad1;
  if (s0 > s1) {
    [s0, s1] = [s1, s0];
    [u0, u1] = [u1, u0];
    [v0, v1] = [v1, v0];
    [ra, rb] = [rb, ra];
  }

  const stations: LoftStation[] = [];
  // Scale transverse radius to compensate for oblique angle relative to slice plane.
  const span = Math.max(1e-4, s1 - s0);
  const slantFactor = clamp(dist / span, 1, 1.8);

  // Bottom rounded cap (positive non-zero pole disc prevents degenerate tris).
  for (let i = rings; i >= 1; i--) {
    const phi = (i * Math.PI) / (2 * rings);
    const pos = s0 - ra * Math.sin(phi);
    const rr =
      ra *
      Math.max(0.12, Math.cos(phi)) *
      (i === rings ? 1 : slantFactor * 0.92 + 0.08);
    stations.push({ pos, profile: circle2d(rr, n, u0, v0) });
  }
  // Body start & end rings.
  stations.push({ pos: s0, profile: circle2d(ra * slantFactor, n, u0, v0) });
  if (span > Math.max(ra, rb) * 0.1) {
    stations.push({
      pos: s1,
      profile: circle2d(rb * slantFactor, n, u1, v1),
    });
  }
  // Top rounded cap.
  for (let i = 1; i <= rings; i++) {
    const phi = (i * Math.PI) / (2 * rings);
    const pos = s1 + rb * Math.sin(phi);
    const rr =
      rb *
      Math.max(0.12, Math.cos(phi)) *
      (i === rings ? 1 : slantFactor * 0.92 + 0.08);
    stations.push({ pos, profile: circle2d(rr, n, u1, v1) });
  }

  return loftRaw(stations, axis, { count: n, smoothAngle });
}

/** Smooth axis-aligned ellipsoid primitive. */
export function ellipsoid(
  rx: number,
  ry: number,
  rz: number,
  segs: number,
  rings?: number,
  opts?: {
    readonly at?: Vec3;
    readonly rot?: Vec3;
    readonly smoothAngle?: number;
  },
): string {
  const s = Math.round(clamp(segs, 8, 96));
  const r = Math.round(clamp(rings ?? Math.max(8, Math.round(s / 2)), 6, 64));
  let expr = `sphere(1,segs=${s},rings=${r})${scale(Math.max(1e-4, rx), Math.max(1e-4, ry), Math.max(1e-4, rz))}`;
  if ((opts?.smoothAngle ?? 60) > 0) expr += smooth(opts?.smoothAngle ?? 60);
  if (opts?.rot) expr += rot(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/**
 * Smooth filleted cylinder generated via revolve() so top and bottom edges
 * have true circular radii with zero boolean/bevel fragility.
 */
export function roundedCyl(
  r: number,
  h: number,
  filletR: number,
  segs: number,
  arcSegs = 3,
  opts?: {
    readonly axis?: Axis;
    readonly z0?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
    readonly smoothAngle?: number;
  },
): string {
  const rad = Math.max(1e-4, r);
  const ht = Math.max(1e-4, h);
  const f = clamp(filletR, 0, Math.min(rad * 0.48, ht * 0.45));
  const z0 = opts?.z0 ?? 0;
  const nArc = Math.max(1, Math.round(arcSegs));
  const pts: Vec2[] = [[0, z0]];

  if (f > 1e-5) {
    for (let i = 0; i <= nArc; i++) {
      const a = -Math.PI / 2 + ((Math.PI / 2) * i) / nArc;
      pts.push([rad - f + f * Math.cos(a), z0 + f + f * Math.sin(a)]);
    }
    for (let i = 0; i <= nArc; i++) {
      const a = ((Math.PI / 2) * i) / nArc;
      pts.push([rad - f + f * Math.cos(a), z0 + ht - f + f * Math.sin(a)]);
    }
  } else {
    pts.push([rad, z0], [rad, z0 + ht]);
  }
  pts.push([0, z0 + ht]);

  return lathe(pts, segs, {
    axis: opts?.axis ?? "z",
    smoothAngle: opts?.smoothAngle ?? 50,
    at: opts?.at,
    rot: opts?.rot,
  });
}

/**
 * Emit a smooth revolved solid around Z (or rotated to X / Y).
 * Input profile is `[(r, z), ...]` with `r >= 0`.
 */
export function lathe(
  profile: readonly Vec2[],
  segs: number,
  opts?: {
    readonly axis?: Axis;
    readonly smoothAngle?: number;
    readonly at?: Vec3;
    readonly rot?: Vec3;
  },
): string {
  const n = Math.round(clamp(segs, 8, 128));
  const clean: Vec2[] = [];
  for (const [r, z] of profile) {
    const rr = Math.max(0, r);
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(rr - prev[0], z - prev[1]) > 1e-5) {
      clean.push([rr, z]);
    }
  }
  let expr = `revolve(${tupleList(clean)},segs=${n})`;
  if ((opts?.smoothAngle ?? 48) > 0) expr += smooth(opts?.smoothAngle ?? 48);
  if (opts?.axis === "x") expr += rot(0, 90, 0);
  else if (opts?.axis === "y") expr += rot(-90, 0, 0);
  if (opts?.rot) expr += rot(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/**
 * Closed watertight noise-displaced organic boulder/shrub shape built from
 * planar constant-Z loft rings displaced radially by deterministic 3D fBm.
 */
export function organicBlob(
  radii: Vec3,
  segs: number,
  rings: number,
  seed: number,
  opts?: {
    readonly roughness?: number;
    readonly octaves?: number;
    readonly freq?: number;
    readonly flattenBottom?: number;
    readonly seatAtZero?: boolean;
    readonly at?: Vec3;
    readonly smoothAngle?: number;
  },
): string {
  const n = Math.round(clamp(segs, 8, 128));
  const rCount = Math.round(clamp(rings, 4, 32));
  const rough = clamp(opts?.roughness ?? 0.24, 0, 0.55);
  const octaves = opts?.octaves ?? 3;
  const freq = opts?.freq ?? 1.85;
  const flatBot = clamp(opts?.flattenBottom ?? 0, 0, 0.6);
  const rx = Math.max(1e-4, radii[0]);
  const ry = Math.max(1e-4, radii[1]);
  const rz = Math.max(1e-4, radii[2]);

  const zMinRaw = -rz * (1 - flatBot);
  const zShift = opts?.seatAtZero ? -zMinRaw : 0;
  const stations: LoftStation[] = [];

  for (let k = 0; k <= rCount; k++) {
    const u = k / rCount;
    const phi = -Math.PI / 2 + Math.PI * u;
    const sinP = Math.sin(phi);
    const cosP = Math.max(0.11, Math.cos(phi));
    let z = rz * sinP;
    if (flatBot > 0 && z < zMinRaw) {
      z = zMinRaw + (z - zMinRaw) * 0.08;
    }
    const poleAtten = Math.min(1, Math.cos(phi) * 1.8 + 0.15);
    const profile: Vec2[] = Array.from({ length: n }, (_, j) => {
      const theta = (j * Math.PI * 2) / n;
      const dx = cosP * Math.cos(theta);
      const dy = cosP * Math.sin(theta);
      const disp =
        1 +
        rough *
          poleAtten *
          fbm3(dx * freq, dy * freq, sinP * freq, octaves, seed);
      const m = clamp(disp, 0.45, 1.5);
      return [rx * dx * m, ry * dy * m] as const;
    });
    stations.push({ pos: z + zShift, profile });
  }

  return loftRaw(stations, "z", {
    count: n,
    smoothAngle: opts?.smoothAngle ?? 54,
    at: opts?.at,
  });
}

// ---------------------------------------------------------------------------
// Smooth splines and tubes along 3D paths
// ---------------------------------------------------------------------------

/** Centripetal Catmull-Rom spline interpolation (cusp- and loop-free). */
export function catmullRom3(
  controlPts: readonly Vec3[],
  samplesPerSeg = 6,
  closed = false,
): Vec3[] {
  const n = controlPts.length;
  if (n < 2) return [...controlPts];
  const steps = Math.max(1, Math.round(samplesPerSeg));
  if (n === 2) {
    return Array.from({ length: steps + 1 }, (_, i) =>
      v3Lerp(controlPts[0]!, controlPts[1]!, i / steps),
    );
  }

  const getPt = (idx: number): Vec3 => {
    if (closed) return controlPts[((idx % n) + n) % n]!;
    if (idx < 0) return v3Sub(v3Scale(controlPts[0]!, 2), controlPts[1]!);
    if (idx >= n) {
      return v3Sub(v3Scale(controlPts[n - 1]!, 2), controlPts[n - 2]!);
    }
    return controlPts[idx]!;
  };

  const tj = (ti: number, pi: Vec3, pj: Vec3): number =>
    ti + Math.max(1e-4, Math.pow(v3Len(v3Sub(pj, pi)), 0.5));

  const out: Vec3[] = [];
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const p0 = getPt(i - 1);
    const p1 = getPt(i);
    const p2 = getPt(i + 1);
    const p3 = getPt(i + 2);
    const t0 = 0;
    const t1 = tj(t0, p0, p1);
    const t2 = tj(t1, p1, p2);
    const t3 = tj(t2, p2, p3);

    const end = i === segCount - 1 && !closed ? steps : steps - 1;
    for (let s = 0; s <= end; s++) {
      const t = lerp(t1, t2, s / steps);
      const a1 = v3Add(
        v3Scale(p0, (t1 - t) / (t1 - t0)),
        v3Scale(p1, (t - t0) / (t1 - t0)),
      );
      const a2 = v3Add(
        v3Scale(p1, (t2 - t) / (t2 - t1)),
        v3Scale(p2, (t - t1) / (t2 - t1)),
      );
      const a3 = v3Add(
        v3Scale(p2, (t3 - t) / (t3 - t2)),
        v3Scale(p3, (t - t2) / (t3 - t2)),
      );
      const b1 = v3Add(
        v3Scale(a1, (t2 - t) / (t2 - t0)),
        v3Scale(a2, (t - t0) / (t2 - t0)),
      );
      const b2 = v3Add(
        v3Scale(a2, (t3 - t) / (t3 - t1)),
        v3Scale(a3, (t - t1) / (t3 - t1)),
      );
      const c = v3Add(
        v3Scale(b1, (t2 - t) / (t2 - t1)),
        v3Scale(b2, (t - t1) / (t2 - t1)),
      );
      out.push(c);
    }
  }
  return out;
}

/** Sample a planar elliptical arc into 3D points (XZ, YZ, or XY). */
export function archPoints(
  center: Vec3,
  rx: number,
  ry: number,
  startDeg: number,
  endDeg: number,
  steps: number,
  plane: "xz" | "yz" | "xy" = "xz",
): Vec3[] {
  const n = Math.max(2, Math.round(steps));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = degToRad(lerp(startDeg, endDeg, i / n));
    const u = rx * Math.cos(a);
    const v = ry * Math.sin(a);
    if (plane === "xz")
      return [center[0] + u, center[1], center[2] + v] as const;
    if (plane === "yz")
      return [center[0], center[1] + u, center[2] + v] as const;
    return [center[0] + u, center[1] + v, center[2]] as const;
  });
}

/** Choose a safe non-collinear `up` hint vector for Sculta `sweep(...)`. */
function chooseSweepUp(points: readonly Vec3[]): Vec3 {
  if (points.length < 2) return [0, 0, 1];
  const t0 = v3Norm(v3Sub(points[1]!, points[0]!), [1, 0, 0]);
  if (Math.abs(v3Dot(t0, [0, 0, 1])) < 0.85) return [0, 0, 1];
  if (Math.abs(v3Dot(t0, [1, 0, 0])) < 0.85) return [1, 0, 0];
  return [0, 1, 0];
}

/**
 * Emit a smooth constant-radius tube along a 3D path.
 * Uses Sculta `sweep(circle, path, up=...)` by default so radial segment
 * counts scale directly with detail level.
 */
export function tubeAlongPath(
  points: readonly Vec3[],
  radius: number,
  opts?: {
    readonly radialSegs?: number;
    readonly closed?: boolean;
    readonly smoothCurve?: boolean;
    readonly samplesPerSeg?: number;
    readonly up?: Vec3;
    readonly smoothAngle?: number;
    readonly useNativeTube?: boolean;
  },
): string {
  const closed = opts?.closed ?? false;
  const shouldSmooth = (opts?.smoothCurve ?? true) && points.length >= 3;
  const path = shouldSmooth
    ? catmullRom3(points, opts?.samplesPerSeg ?? 5, closed)
    : [...points];
  const rad = Math.max(1e-4, radius);

  if (opts?.useNativeTube) {
    return (
      `tube(${tupleList(path)},r=${fmt(rad)},closed=${closed ? "true" : "false"})` +
      smooth(opts?.smoothAngle ?? 58)
    );
  }
  const segs = Math.round(clamp(opts?.radialSegs ?? 16, 6, 64));
  const prof = circle2d(rad, segs);
  const up = opts?.up ?? chooseSweepUp(path);
  return (
    `sweep(${tupleList(prof)},${tupleList(path)},closed=${closed ? "true" : "false"},up=${tuple(...up)})` +
    smooth(opts?.smoothAngle ?? 60)
  );
}

/**
 * Check whether a sequence of coordinates is strictly monotone along an axis
 * (so a single planar loft produces clean non-folding geometry).
 */
function findMonotoneAxis(points: readonly Vec3[]): Axis | null {
  const axes: readonly (readonly [Axis, 0 | 1 | 2])[] = [
    ["z", 2],
    ["x", 0],
    ["y", 1],
  ];
  for (const [axis, idx] of axes) {
    let inc = true;
    let dec = true;
    for (let i = 1; i < points.length; i++) {
      const d = points[i]![idx] - points[i - 1]![idx];
      if (d <= 1e-4) inc = false;
      if (d >= -1e-4) dec = false;
    }
    if (inc || dec) return axis;
  }
  return null;
}

/**
 * Build a smooth tapered tube along a 3D path.
 * Uses a single watertight loft when the path is monotone along a principal
 * axis, or chains overlapping tapered capsules along curling paths so there
 * are never seams, gaps, or inverted loft slices.
 */
export function taperedTube(
  points: readonly Vec3[],
  radii: readonly number[] | ((t: number) => number),
  radialSegs = 16,
  opts?: {
    readonly smoothAngle?: number;
    readonly capRings?: number;
  },
): string {
  const n = Math.round(clamp(radialSegs, 8, 64));
  const smoothAng = opts?.smoothAngle ?? 58;
  const rAt = (idx: number): number => {
    const t = points.length > 1 ? idx / (points.length - 1) : 0;
    const raw =
      typeof radii === "function"
        ? radii(t)
        : (radii[idx] ?? radii[radii.length - 1] ?? 0.01);
    return Math.max(1e-4, raw);
  };
  if (points.length === 0) return ellipsoid(0.01, 0.01, 0.01, n);
  if (points.length === 1) {
    const r = rAt(0);
    return ellipsoid(r, r, r, n, Math.max(8, Math.round(n / 2)), {
      at: points[0],
      smoothAngle: smoothAng,
    });
  }
  if (points.length === 2) {
    return capsule(
      points[0]!,
      points[1]!,
      rAt(0),
      rAt(1),
      n,
      opts?.capRings ?? 3,
      smoothAng,
    );
  }

  const monoAxis = findMonotoneAxis(points);
  if (monoAxis !== null) {
    const stations: LoftStation[] = points.map((p, idx) => {
      const rr = rAt(idx);
      if (monoAxis === "x") {
        return { pos: p[0], profile: circle2d(rr, n, p[1], p[2]) };
      }
      if (monoAxis === "y") {
        return { pos: p[1], profile: circle2d(rr, n, p[0], p[2]) };
      }
      return { pos: p[2], profile: circle2d(rr, n, p[0], p[1]) };
    });
    return loftRaw(stations, monoAxis, { count: n, smoothAngle: smoothAng });
  }

  // Non-monotone curling path: union of overlapping capsule segments sharing endpoints.
  let expr = capsule(points[0]!, points[1]!, rAt(0), rAt(1), n, 2, smoothAng);
  for (let i = 1; i < points.length - 1; i++) {
    expr += add(
      capsule(points[i]!, points[i + 1]!, rAt(i), rAt(i + 1), n, 2, smoothAng),
    );
  }
  return expr + smooth(smoothAng);
}

/** Smooth torus primitive matching vehicle.ts conventions. */
export function torusRing(
  majorR: number,
  minorR: number,
  radialSegs: number,
  minorSegs: number,
  opts?: {
    readonly at?: Vec3;
    readonly rot?: Vec3;
    readonly smoothAngle?: number;
  },
): string {
  const segs = Math.round(clamp(radialSegs, 8, 96));
  const rings = Math.round(clamp(minorSegs, 6, 64));
  let expr = `torus(${fmt(Math.max(1e-4, majorR))},${fmt(Math.max(1e-4, minorR))},segs=${segs},rings=${rings})`;
  if ((opts?.smoothAngle ?? 60) > 0) expr += smooth(opts?.smoothAngle ?? 60);
  if (opts?.rot) expr += rot(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

// ---------------------------------------------------------------------------
// Fast triangle-count estimators for budget checks and Vitest assertions
// ---------------------------------------------------------------------------

export function triCountBox(bevelSegs = 0): number {
  const s = Math.max(0, Math.round(bevelSegs));
  return 12 + 24 * s + 8 * s * s;
}

export function triCountCyl(segs: number, bevelSegs = 0): number {
  const n = Math.max(3, Math.round(segs));
  const b = Math.max(0, Math.round(bevelSegs));
  return 4 * n + 4 * n * b;
}

export function triCountRevolve(profilePts: number, segs: number): number {
  return (
    2 * Math.max(3, Math.round(segs)) * Math.max(1, Math.round(profilePts) - 1)
  );
}

export function triCountLoft(stations: number, segs: number): number {
  const n = Math.max(3, Math.round(segs));
  return 2 * n * Math.max(1, Math.round(stations) - 1) + 2 * Math.max(1, n - 2);
}

export function triCountSphere(segs: number, rings: number): number {
  return 2 * Math.max(3, Math.round(segs)) * Math.max(2, Math.round(rings) - 1);
}

export function triCountIcosphere(subdiv: number): number {
  return 20 * Math.pow(4, Math.max(0, Math.round(subdiv)));
}

export function triCountTorus(segs: number, rings: number): number {
  return 2 * Math.max(3, Math.round(segs)) * Math.max(3, Math.round(rings));
}

export function triCountGear(teeth: number, bevelSegs = 0): number {
  const z = Math.max(6, Math.round(teeth));
  const b = Math.max(0, Math.round(bevelSegs));
  return z * (18 + b * 10);
}

// ---------------------------------------------------------------------------
// Sculta script & scene-tree builder (generalized from vehicle.ts)
// ---------------------------------------------------------------------------

export interface PartOptions {
  /** Explicit ` | mat(...)` clause. Falls back to autoMat(name) unless autoMat=false. */
  readonly mat?: string;
  /** Scene hierarchy group path; defaults to the builder's active group. */
  readonly group?: string;
  /** Logical parent part name tracked for scene graph metadata. */
  readonly parent?: string;
  /** Estimated triangle contribution added to builder.estimatedTris. */
  readonly tris?: number;
  /** Disable name-based PBR auto-assignment if false (default true). */
  readonly autoMat?: boolean;
}

/**
 * Accumulates named Sculta parts, hidden `_tmp` prototypes, instanced arrays,
 * PBR materials, scene-tree groups, and estimated triangle totals into one
 * clean deterministic script.
 */
export class ScriptBuilder {
  readonly unit: TemplateUnit;
  readonly detail: Detail;
  readonly spec: DetailSpec;
  readonly parents = new Map<string, string>();
  private readonly lines: string[] = [];
  private readonly usedNames = new Set<string>();
  private activeGroup = "";
  private totalTris = 0;

  constructor(
    unit: TemplateUnit = "m",
    detail: Detail = "standard",
    headerComment?: string,
  ) {
    this.unit = unit;
    this.detail = detail;
    this.spec = getDetailSpec(detail);
    if (headerComment) {
      this.comment(headerComment);
    }
    this.lines.push(`units("${this.unit}")`);
  }

  get estimatedTris(): number {
    return this.totalTris;
  }

  setGroup(groupPath: string): this {
    this.activeGroup = escapeScultaString(groupPath).replace(/^\/+|\/+$/g, "");
    return this;
  }

  comment(text: string): this {
    const clean = text.replace(/[\r\n]+/g, " ").trim();
    if (clean.length > 0) this.lines.push(`# ${clean}`);
    return this;
  }

  raw(statement: string): this {
    const trimmed = statement.trim();
    if (trimmed.length > 0) this.lines.push(trimmed);
    return this;
  }

  /** Allocate a unique sanitized part name, preserving `_` prefix for temps. */
  private allocName(rawName: string, isTemp: boolean): string {
    const base = sanitizeId(rawName, isTemp ? "tmp" : "part");
    const prefixed = isTemp ? `_${base.replace(/^_+/, "") || "tmp"}` : base;
    let candidate = prefixed;
    let idx = 2;
    while (this.usedNames.has(candidate)) {
      candidate = `${prefixed}_${idx++}`;
    }
    this.usedNames.add(candidate);
    return candidate;
  }

  /** Define a local Sculta temporary (`_name = expr`) excluded from scene.parts. */
  temp(name: string, expr: string, matClause?: string): string {
    const id = this.allocName(name, true);
    const suffix = matClause && !expr.includes("| mat(") ? matClause : "";
    this.lines.push(`${id} = ${expr.trim()}${suffix}`);
    return id;
  }

  /** Emit a named, grouped, PBR-shaded Sculta solid part. */
  part(name: string, expr: string, opts?: PartOptions): string {
    const id = this.allocName(name, false);
    const body = expr.trim();
    const hasMat = body.includes("| mat(");
    const matClause =
      opts?.mat !== undefined
        ? hasMat
          ? ""
          : opts.mat
        : !hasMat && (opts?.autoMat ?? true)
          ? autoMat(name)
          : "";
    const grp = opts?.group ?? this.activeGroup;
    const grpClause = grp && !body.includes("| group(") ? group(grp) : "";

    this.lines.push(`${id} = ${body}${matClause}${grpClause}`);
    if (opts?.parent) this.parents.set(id, sanitizeId(opts.parent));
    if (opts?.tris && Number.isFinite(opts.tris)) {
      this.totalTris += Math.max(0, Math.round(opts.tris));
    }
    return id;
  }

  /**
   * Emit shared-geometry instances (`inst(_proto, at=[...], group="...")`).
   * Automatically handles empty position lists safely.
   */
  inst(
    protoName: string,
    positions: readonly Vec3[],
    opts?: {
      readonly group?: string;
      readonly trisPerInst?: number;
      readonly rot?: readonly Vec3[];
      readonly scale?: readonly (number | Vec3)[];
    },
  ): this {
    if (positions.length === 0) return this;
    const proto = protoName.startsWith("_")
      ? protoName
      : `_${sanitizeId(protoName)}`;
    const grp = opts?.group ?? this.activeGroup;
    const grpArg = grp ? `,group="${escapeScultaString(grp)}"` : "";
    const rotArg =
      opts?.rot && opts.rot.length === positions.length
        ? `,rot=${tupleList(opts.rot)}`
        : "";
    const scaleArg =
      opts?.scale && opts.scale.length === positions.length
        ? `,scale=[${opts.scale.map((v) => (typeof v === "number" ? tuple(v, v, v) : tuple(...v))).join(",")}]`
        : "";
    this.lines.push(
      `inst(${proto},at=${tupleList(positions)}${rotArg}${scaleArg}${grpArg})`,
    );
    if (opts?.trisPerInst && Number.isFinite(opts.trisPerInst)) {
      this.totalTris += Math.max(
        0,
        Math.round(opts.trisPerInst * positions.length),
      );
    }
    return this;
  }

  /** Build the final newline-separated Sculta script. */
  build(): string {
    return this.lines.join("\n") + "\n";
  }
}
