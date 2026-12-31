/**
 * Parametric realism templates for the "nature" category.
 *
 * Implements eight watertight, manifold, LOD-friendly Sculta templates:
 *   - pine_tree
 *   - broadleaf_tree
 *   - palm_tree
 *   - bush
 *   - rock
 *   - boulder_cluster
 *   - cliff_face
 *   - grass_clump
 *
 * All geometry avoids blobby spheres/cones in favor of tapered root-fluted
 * trunks, recursive pipe-model branching, angled lobed leaf-spray cards,
 * feathered curved palm fronds, V-keeled grass blades, and Sutherland-Hodgman
 * planar-cleavage rocks with chamfered facets and stratified cliff ledges.
 *
 * Strict TypeScript, zero `any`, deterministic PRNG seeding, explicit PBR
 * matte materials, and full LOD scaling under MAX_ULTRA_TRIS / MAX_SCRIPT_BYTES.
 */
import {
  buildScannedBoulderCluster,
  buildScannedCliffFace,
  buildScannedRock,
  getScannedClusterLod,
  getScannedRockLod,
} from "./nature_scanned";
import type { Detail, InferParams, TemplateEntry } from "./types";
import { defineTemplate } from "./types";
import { customMat, MATERIALS, tintColor, type Rgb } from "./materials";
import {
  ScriptBuilder,
  clamp,
  degToRad,
  extrudeProfile,
  fbm3,
  fmt,
  getDetailSpec,
  lerp,
  loftRaw,
  mulberry32,
  triCountLoft,
  v3Add,
  v3Cross,
  v3Norm,
  v3Scale,
  v3Sub,
  type Axis,
  type DetailSpec,
  type LoftStation,
  type Vec2,
  type Vec3,
} from "./polish";

// ---------------------------------------------------------------------------
// Shared geometry & triangle-count helpers
// ---------------------------------------------------------------------------

/** Exact triangle count of a closed un-beveled extruded N-gon prism. */
function triCountExtrude(vertexCount: number): number {
  const n = Math.max(3, Math.round(vertexCount));
  return 4 * n - 4;
}

/** Rotate a 2D vector by `angleRad` radians counter-clockwise. */
function rot2(x: number, y: number, angleRad: number): Vec2 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [x * c - y * s, x * s + y * c];
}

/** Rotate a 3D vector around the world +Z axis by `angleRad` radians. */
function rotZ(p: Vec3, angleRad: number): Vec3 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}


/** Compute arithmetic centroid of a 2D polygon. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function polyCentroid(pts: readonly Vec2[]): Vec2 {
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  const n = Math.max(1, pts.length);
  return [sx / n, sy / n];
}

/**
 * Remove consecutive near-duplicate vertices from a closed 2D loop so Sculta
 * formatting never collapses adjacent vertices onto the same coordinate.
 */
function dedupeLoop(pts: readonly Vec2[], eps = 1e-3): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > eps) {
      out.push(p);
    }
  }
  while (out.length > 3) {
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

/**
 * Build a matte organic PBR material clause with subtle brightness jitter
 * while keeping metallic strictly 0 and roughness in the natural matte range.
 */
function matteMat(
  name: string,
  base: Rgb,
  factor = 1,
  roughness = 0.84,
): string {
  return customMat(
    name,
    tintColor(base, factor),
    0,
    clamp(roughness, 0.52, 0.98),
  );
}

/**
 * Select the dominant axis along which `p0 -> p1` travels farthest, ensuring
 * a single planar loft never folds back onto itself.
 */
function dominantAxis(p0: Vec3, p1: Vec3): Axis {
  const dx = Math.abs(p1[0] - p0[0]);
  const dy = Math.abs(p1[1] - p0[1]);
  const dz = Math.abs(p1[2] - p0[2]);
  if (dz >= dx && dz >= dy) return "z";
  return dx >= dy ? "x" : "y";
}

/**
 * Project a 3D point into `(axisPos, u, v)` matching `loftRaw` conventions:
 * - axis "z": (z, x, y)
 * - axis "x": (x, y, z)
 * - axis "y": (y, x, z)
 */
function toAxisCoords(p: Vec3, axis: Axis): readonly [number, number, number] {
  if (axis === "x") return [p[0], p[1], p[2]];
  if (axis === "y") return [p[1], p[0], p[2]];
  return [p[2], p[0], p[1]];
}

/** Ensure station coordinate array is strictly ascending along `axis`. */
function enforceMonotoneStations(
  pts: readonly Vec3[],
  axis: Axis,
  minStep = 0.004,
): { readonly asc: readonly Vec3[]; readonly reversed: boolean } {
  const first = toAxisCoords(pts[0]!, axis)[0];
  const last = toAxisCoords(pts[pts.length - 1]!, axis)[0];
  const reversed = last < first;
  const copy = reversed ? [...pts].reverse() : [...pts];

  let prevS = toAxisCoords(copy[0]!, axis)[0];
  for (let i = 1; i < copy.length; i++) {
    const p = copy[i]!;
    const s = toAxisCoords(p, axis)[0];
    if (s < prevS + minStep) {
      const nextS = prevS + minStep;
      copy[i] =
        axis === "x"
          ? [nextS, p[1], p[2]]
          : axis === "y"
            ? [p[0], nextS, p[2]]
            : [p[0], p[1], nextS];
      prevS = nextS;
    } else {
      prevS = s;
    }
  }
  return { asc: copy, reversed };
}

/**
 * Emit a single watertight organic woody segment (trunk, root, bough, twig, or
 * palm rachis) from an arbitrary 3D polyline and radius list using `loftRaw`.
 * Applies oblique cross-section compensation along the dominant axis so
 * steeply angled limbs stay round without Euler-order ambiguity.
 */
function buildWoodLoft(
  points: readonly Vec3[],
  radii: readonly number[],
  radialSegs: number,
  opts?: {
    readonly axis?: Axis;
    readonly seed?: number;
    readonly furrowDepth?: number;
    readonly fluteAmp?: number;
    readonly fluteCount?: number;
    readonly palmRings?: number;
    readonly palmRingDepth?: number;
    readonly smoothAngle?: number;
    readonly rot?: Vec3;
    readonly at?: Vec3;
  },
): { readonly expr: string; readonly tris: number } {
  const segs = Math.round(clamp(radialSegs, 8, 64));
  const axis = opts?.axis ?? dominantAxis(points[0]!, points[points.length - 1]!);
  const { asc, reversed } = enforceMonotoneStations(points, axis, 0.004);
  const rads = reversed ? [...radii].reverse() : [...radii];
  const seed = opts?.seed ?? 1;
  const furrow = clamp(opts?.furrowDepth ?? 0, 0, 0.22);
  const fluteAmp = clamp(opts?.fluteAmp ?? 0, 0, 0.36);
  const fluteCount = Math.max(3, Math.round(opts?.fluteCount ?? 5));
  const palmRings = Math.max(0, Math.round(opts?.palmRings ?? 0));
  const palmRingDepth = Math.max(0, opts?.palmRingDepth ?? 0);

  const count = asc.length;
  const stations: LoftStation[] = asc.map((p, i) => {
    const tRaw = count > 1 ? i / (count - 1) : 0;
    // Tree-base t (0 = base/start, 1 = tip/end) regardless of station reversal.
    const tRoot = reversed ? 1 - tRaw : tRaw;
    const [pos, uc, vc] = toAxisCoords(p, axis);
    const baseR = Math.max(0.005, rads[i] ?? rads[rads.length - 1] ?? 0.01);

    // Compute local tangent slant relative to slicing axis for round limbs.
    const pPrev = asc[Math.max(0, i - 1)]!;
    const pNext = asc[Math.min(count - 1, i + 1)]!;
    const tang = v3Norm(v3Sub(pNext, pPrev), axis === "z" ? [0, 0, 1] : axis === "x" ? [1, 0, 0] : [0, 1, 0]);
    const compU = axis === "x"
      ? 1
      : 1 / clamp(Math.hypot(tang[2], axis === "y" ? tang[1] : tang[0]), 0.48, 1);
    const compV = axis === "z"
      ? 1 / clamp(Math.abs(tang[2]), 0.52, 1)
      : axis === "x"
        ? 1 / clamp(Math.abs(tang[0]), 0.48, 1)
        : 1 / clamp(Math.abs(tang[1]), 0.48, 1);
    const effCompU = axis === "z" ? 1 : clamp(compU, 1, 1.35);
    const effCompV = clamp(compV, 1, 1.85);

    // Flared root buttresses near base (tRoot -> 0).
    const fluteWeight = fluteAmp > 0 ? Math.exp(-tRoot * 5.2) : 0;
    // Stepped annular leaf-scar ridges on palm trunks.
    let ringBoost = 0;
    if (palmRings > 0 && palmRingDepth > 0 && tRoot > 0.04 && tRoot < 0.96) {
      const phase = tRoot * palmRings;
      const frac = phase - Math.floor(phase);
      // Asymmetric sawtooth ring (sharp lip underneath each old leaf scar).
      ringBoost = palmRingDepth * (frac < 0.25 ? frac / 0.25 : Math.pow(1 - (frac - 0.25) / 0.75, 1.35));
    }

    const profile: Vec2[] = Array.from({ length: segs }, (_, j) => {
      const a = (j * Math.PI * 2) / segs;
      const flute = 1 + fluteWeight * fluteAmp * Math.cos(fluteCount * a + seed * 0.37);
      const ridge =
        furrow > 0
          ? 1 +
            furrow *
              fbm3(
                Math.cos(a) * 2.1,
                Math.sin(a) * 2.1,
                tRoot * 3.8,
                2,
                seed + 17,
              )
          : 1;
      const rr = Math.max(0.004, (baseR + ringBoost) * flute * clamp(ridge, 0.78, 1.25));
      // When tangent leans predominantly in one transverse direction, gently
      // compensate both components uniformly for low/mid angles.
      const scaleU = axis === "z" ? lerp(1, effCompV, Math.abs(tang[0])) : effCompU;
      const scaleV = axis === "z" ? lerp(1, effCompV, Math.abs(tang[1])) : effCompV;
      return [uc + rr * scaleU * Math.cos(a), vc + rr * scaleV * Math.sin(a)] as const;
    });

    return { pos, profile };
  });

  const expr = loftRaw(stations, axis, {
    count: segs,
    smoothAngle: opts?.smoothAngle ?? 48,
    rot: opts?.rot,
    at: opts?.at,
  });
  return { expr, tris: triCountLoft(stations.length, segs) };
}

/**
 * Sample a smooth V-folded (keeled) closed CCW cross-section for grass blades
 * and curved palm leaflets. Always guarantees positive thickness and zero
 * self-intersections.
 */
function vBladeProfile2d(
  halfWidth: number,
  halfThick: number,
  vDip: number,
  segs: number,
  centerU: number,
  centerV: number,
  twistRad: number,
  vScale = 1,
): Vec2[] {
  const n = Math.round(clamp(segs, 8, 24));
  const hw = Math.max(0.004, halfWidth);
  const ht = Math.max(0.0018, halfThick);
  const halfCount = Math.floor(n / 2);

  const pts: Vec2[] = [];
  // Upper surface traveling right -> left (+hw -> -hw)
  for (let i = 0; i <= halfCount; i++) {
    const s = 1 - (2 * i) / halfCount; // +1 .. -1
    const absS = Math.abs(s);
    const thicknessEnv = i === 0 || i === halfCount ? 0.22 : lerp(1, 0.35, absS);
    const du = s * hw;
    const dv = (vDip * absS + ht * thicknessEnv) * vScale;
    const [ru, rv] = rot2(du, dv, twistRad);
    pts.push([centerU + ru, centerV + rv]);
  }
  // Lower surface traveling left -> right (-hw -> +hw, skipping endpoints)
  const lowerSteps = n - (halfCount + 1);
  for (let i = 1; i <= lowerSteps; i++) {
    const s = -1 + (2 * i) / (lowerSteps + 1);
    const absS = Math.abs(s);
    const thicknessEnv = lerp(1, 0.35, absS);
    const du = s * hw;
    const dv = (vDip * absS - ht * thicknessEnv) * vScale;
    const [ru, rv] = rot2(du, dv, twistRad);
    pts.push([centerU + ru, centerV + rv]);
  }
  return pts;
}

/**
 * Generate a CCW scalloped/lobed leaf-spray card silhouette for broadleaf
 * canopies and shrubs (guaranteed non-self-intersecting and crisp).
 */
function buildBroadleafCardPoly(
  width: number,
  length: number,
  lobes: 3 | 5 | 7,
  jitterSeed: number,
): Vec2[] {
  const rng = mulberry32(jitterSeed);
  const hw = Math.max(0.04, width * 0.5);
  const hl = Math.max(0.06, length * 0.5);
  const pts: Vec2[] = [[0, -hl * 0.88]];

  const pairs = lobes === 3 ? 2 : lobes === 5 ? 3 : 4;
  // Right edge going bottom -> tip
  for (let i = 0; i < pairs; i++) {
    const t = (i + 0.5) / pairs;
    const env = Math.sin(clamp(t * 0.92 + 0.04, 0.05, 0.95) * Math.PI);
    const rx = hw * env * (0.9 + rng() * 0.24);
    const ry = lerp(-hl * 0.65, hl * 0.72, t);
    pts.push([rx, ry]);
    if (i < pairs - 1) {
      const nt = (i + 1) / pairs;
      const nEnv = Math.sin(clamp(nt * 0.92 + 0.04, 0.05, 0.95) * Math.PI);
      const notch = lobes === 3 ? 0.72 : 0.6;
      pts.push([hw * nEnv * notch, lerp(-hl * 0.65, hl * 0.72, nt)]);
    }
  }
  pts.push([0, hl * (0.95 + rng() * 0.1)]);
  // Left edge going tip -> bottom
  for (let i = pairs - 1; i >= 0; i--) {
    const t = (i + 0.5) / pairs;
    const env = Math.sin(clamp(t * 0.92 + 0.04, 0.05, 0.95) * Math.PI);
    if (i < pairs - 1) {
      const nt = (i + 1) / pairs;
      const nEnv = Math.sin(clamp(nt * 0.92 + 0.04, 0.05, 0.95) * Math.PI);
      const notch = lobes === 3 ? 0.72 : 0.6;
      pts.push([-hw * nEnv * notch, lerp(-hl * 0.65, hl * 0.72, nt)]);
    }
    const lx = hw * env * (0.9 + rng() * 0.24);
    const ly = lerp(-hl * 0.65, hl * 0.72, t);
    pts.push([-lx, ly]);
  }
  return dedupeLoop(pts, 0.002);
}

/**
 * Generate a CCW serrated conifer needle-spray fan silhouette for pine/spruce
 * boughs (points along +Y from stem base at y = 0).
 */
function buildConiferSprayPoly(
  width: number,
  length: number,
  tiers: 2 | 3,
  seed: number,
): Vec2[] {
  const rng = mulberry32(seed);
  const hw = Math.max(0.05, width * 0.5);
  const l = Math.max(0.1, length);
  const pts: Vec2[] = [[0, -l * 0.06]];

  for (let i = 0; i < tiers; i++) {
    const tOuter = (i + 0.65) / (tiers + 0.35);
    const env = lerp(1.0, 0.54, i / Math.max(1, tiers - 1));
    pts.push([hw * env * (0.88 + rng() * 0.2), l * tOuter]);
    if (i < tiers - 1) {
      const tIn = (i + 0.92) / (tiers + 0.35);
      pts.push([hw * env * 0.42, l * tIn]);
    }
  }
  pts.push([0, l]);
  for (let i = tiers - 1; i >= 0; i--) {
    const tOuter = (i + 0.65) / (tiers + 0.35);
    const env = lerp(1.0, 0.54, i / Math.max(1, tiers - 1));
    if (i < tiers - 1) {
      const tIn = (i + 0.92) / (tiers + 0.35);
      pts.push([-hw * env * 0.42, l * tIn]);
    }
    pts.push([-hw * env * (0.88 + rng() * 0.2), l * tOuter]);
  }
  return dedupeLoop(pts, 0.002);
}

/**
 * Distribute angled leaf-spray prototypes into azimuth/pitch/tone buckets for
 * fast, compact, non-CSG instancing (`inst(_proto, at=[...])`).
 */
interface CardPlacement {
  readonly pos: Vec3;
  readonly yawDeg: number;
  readonly pitchDeg: number;
  readonly toneIdx: 0 | 1 | 2;
  readonly scale?: number;
}

function emitInstancedCardBuckets(
  sb: ScriptBuilder,
  prefix: string,
  placements: readonly CardPlacement[],
  opts: {
    readonly azimBuckets: number;
    readonly group: string;
    readonly makePoly: (bucketSeed: number) => Vec2[];
    readonly thickness: number;
    readonly tones: readonly [Rgb, Rgb, Rgb];
    readonly roughness: number;
    readonly pitchSpreadDeg?: number;
    /** Seed for per-instance roll variation. */
    readonly seed?: number;
    /** Maximum random roll in degrees around the card's long axis. */
    readonly rollDeg?: number;
  },
): number {
  if (placements.length === 0) return 0;
  const buckets = new Map<
    number,
    {
      readonly toneIdx: 0 | 1 | 2;
      readonly positions: Vec3[];
      readonly rots: Vec3[];
      readonly scales: number[];
    }
  >();
  const rng = mulberry32((opts.seed ?? 1) + 911);
  const rollMax = opts.rollDeg ?? 46;

  for (const pl of placements) {
    const key = pl.toneIdx;
    let entry = buckets.get(key);
    if (!entry) {
      entry = { toneIdx: pl.toneIdx, positions: [], rots: [], scales: [] };
      buckets.set(key, entry);
    }
    const roll = (rng() * 2 - 1) * rollMax;
    entry.positions.push(pl.pos);
    // Prototype lies in XY with its long axis along +Y; rot order is X then Y then Z.
    entry.rots.push([pl.pitchDeg, roll, pl.yawDeg]);
    entry.scales.push(pl.scale ?? lerp(0.62, 1.42, rng()));
  }

  let totalTris = 0;
  for (const entry of buckets.values()) {
    const bucketSeed = entry.toneIdx * 13 + 7;
    const poly = opts.makePoly(bucketSeed);
    const halfT = Math.max(0.006, opts.thickness * 0.5);
    const expr = extrudeProfile(poly, -halfT, halfT, {
      plane: "xy",
      smoothAngle: 0,
    });
    const tone = opts.tones[entry.toneIdx];
    // Subtle vertex-colour gradient from shaded base to lit tip of each card.
    const base: Rgb = [tone[0] * 0.62, tone[1] * 0.64, tone[2] * 0.66];
    const tip: Rgb = [
      Math.min(1, tone[0] * 1.22 + 0.02),
      Math.min(1, tone[1] * 1.18 + 0.02),
      Math.min(1, tone[2] * 1.12 + 0.01),
    ];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of poly) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const span = Math.max(1e-3, maxY - minY);
    const vc =
      " | vcolor(axis=y,ramp=[" +
      "(" + fmt(minY - span * 0.01) + ",(" + fmtRgb3(base) + "))," +
      "(" + fmt(minY + span * 0.55) + ",(" + fmtRgb3(tone) + "))," +
      "(" + fmt(maxY + span * 0.01) + ",(" + fmtRgb3(tip) + "))])";
    const matClause = matteMat(
      prefix + "_t" + entry.toneIdx,
      [1, 1, 1],
      1,
      opts.roughness,
    );
    const proto = sb.temp(
      prefix + "_" + entry.toneIdx,
      expr + vc,
      matClause,
    );
    const trisPer = triCountExtrude(poly.length);
    sb.inst(proto, entry.positions, {
      group: opts.group,
      trisPerInst: trisPer,
      rot: entry.rots,
      scale: entry.scales,
    });
    totalTris += trisPer * entry.positions.length;
  }
  return totalTris;
}

/**
 * Compute exact triangle count emitted by `emitInstancedCardBuckets` without
 * emitting Sculta script text (keeps `estimateTris` synchronized).
 */
function estimateCardBucketsTris(
  cardCount: number,
  polyVerts: number,
): number {
  return Math.max(0, Math.round(cardCount)) * triCountExtrude(polyVerts);
}

// ---------------------------------------------------------------------------
// Exact planar-cleavage rock geometry engine (Sutherland-Hodgman slicer)
// ---------------------------------------------------------------------------


type RockKind =
  | "granite"
  | "basalt"
  | "sandstone"
  | "limestone"
  | "slate"
  | "volcanic"
  | "mossy_granite";

const ROCK_PALETTES: Readonly<Record<RockKind, readonly [Rgb, Rgb]>> = {
  granite: [
    [0.41, 0.39, 0.36],
    [0.31, 0.3, 0.29],
  ],
  basalt: [
    [0.19, 0.2, 0.22],
    [0.13, 0.14, 0.16],
  ],
  sandstone: [
    [0.59, 0.44, 0.3],
    [0.46, 0.33, 0.22],
  ],
  limestone: [
    [0.64, 0.61, 0.53],
    [0.51, 0.49, 0.43],
  ],
  slate: [
    [0.25, 0.28, 0.32],
    [0.17, 0.2, 0.24],
  ],
  volcanic: [
    [0.21, 0.17, 0.16],
    [0.14, 0.11, 0.1],
  ],
  mossy_granite: [
    [0.33, 0.34, 0.28],
    [0.25, 0.27, 0.22],
  ],
};





/**
 * Construct a single watertight faceted rock loft resting solidly on `z = 0`.
 * Also returns the upper crest polygon so optional moss caps conform cleanly.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function buildFacetedRock(opts: {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  readonly kind: RockKind;
  readonly facetCount: number;
  readonly chamferWidth: number;
  readonly erosion: number;
  readonly angularity: number;
  readonly strataCount: number;
  readonly strataDepth: number;
  readonly flattenTop: number;
  readonly flattenBottom: number;
  readonly tiltDeg: number;
  readonly overhang: number;
  readonly baseFlare: number;
  readonly seed: number;
  readonly radialSegs: number;
  readonly stations: number;
  readonly hexagonal?: boolean;
  readonly backPlaneY?: number;
  readonly at?: Vec3;
  readonly rot?: Vec3;
  /** Moss coverage painted into vertex colors (0 = none). */
  readonly moss?: number;
  /** Multiplier for strata ledge depth. */
  readonly ledgeBoost?: number;
}): {
  readonly expr: string;
  readonly tris: number;
  readonly topPoly: readonly Vec2[];
  readonly topZ: number;
  readonly stations: readonly LoftStation[];
} {
  const rx = Math.max(0.04, opts.width * 0.5);
  const ry = Math.max(0.04, opts.depth * 0.5);
  const h = Math.max(0.04, opts.height);
  const segs = Math.round(clamp(opts.radialSegs, 8, 72));
  const rings = Math.round(clamp(opts.stations, 4, 40));
  const rng = mulberry32(opts.seed + 19);
  const isCliff = opts.backPlaneY !== undefined;
  const columnar = opts.hexagonal === true;
  const sedimentary =
    opts.kind === "sandstone" || opts.kind === "limestone" || opts.kind === "slate";

  // Low-frequency asymmetry: seeded harmonics make the outline irregular.
  const harm = [2, 3, 4, 5].map((k) => ({
    k,
    amp:
      (rng() * 0.5 + 0.5) *
      (k === 2 ? 0.2 : k === 3 ? 0.15 : 0.1) *
      lerp(0.7, 1.3, opts.angularity),
    ph: rng() * Math.PI * 2,
  }));
  const phase = rng() * Math.PI * 2;
  const leanX = (rng() - 0.5) * opts.tiltDeg * 0.012;
  const leanY = (rng() - 0.5) * opts.tiltDeg * 0.012;
  const strataN = Math.max(0, Math.round(opts.strataCount));
  const strataDepth = clamp(opts.strataDepth, 0, 0.3) * (opts.ledgeBoost ?? 1);
  const erosion = clamp(opts.erosion, 0, 0.6);
  const ridgeAmt = (0.13 + erosion * 0.38) * (columnar ? 0.55 : 1);
  const detailAmt = 0.025 + erosion * 0.08;
  const crownFlat = clamp(opts.flattenTop, 0, 1);
  // Planar cleavage faces: a few seeded directions where the outline is cut flat.
  const faceCount = columnar ? 0 : Math.round(clamp(opts.facetCount * 0.6, 3, 7));
  const faces = Array.from({ length: faceCount }, (_, k) => ({
    a: (k / Math.max(1, faceCount)) * Math.PI * 2 + rng() * 0.9,
    d: lerp(0.78, 0.92, rng()),
    zc: lerp(0.25, 0.7, rng()),
    span: lerp(0.45, 0.8, rng()),
  }));
  // Erosion grooves: narrow vertical channels cut into the sides.
  const grooveCount = columnar ? 0 : 3 + Math.floor(rng() * 3);
  const grooves = Array.from({ length: grooveCount }, () => ({
    a: rng() * Math.PI * 2,
    w: lerp(0.1, 0.22, rng()),
    depth: lerp(0.045, 0.09, rng()) * (0.7 + erosion),
    drift: (rng() - 0.5) * 0.8,
  }));
  const bottomFlat = clamp(opts.flattenBottom, 0.2, 1);
  const crownStart = lerp(0.25, 0.72, crownFlat);

  const stations: LoftStation[] = [];
  for (let i = 0; i <= rings; i++) {
    const u = i / rings;
    const lat = lerp(-0.965, 0.965, u);
    const phi = (lat * Math.PI) / 2;
    // Blocky vertical profile: steep sides, rounded shoulders, uneven crown.
    let rr: number;
    let z: number;
    if (lat < -0.62) {
      const k = (-0.62 - lat) / 0.345; // 0 at side, 1 at bottom
      rr = lerp(0.97, lerp(0.9, 0.8, bottomFlat), Math.pow(k, 0.8));
      z = h * 0.07 * (1 - k) * (1 - 0.6 * bottomFlat) + (bottomFlat < 0.5 ? h * 0.02 * (1 - k) : 0);
    } else if (lat < crownStart) {
      const k = (lat + 0.62) / (crownStart + 0.62);
      rr = lerp(0.97, 0.93, k);
      z = lerp(h * 0.07, h * lerp(0.62, 0.8, crownFlat), k);
    } else {
      const k = (lat - crownStart) / (0.965 - crownStart);
      const shoulder = Math.pow(Math.max(0, 1 - k), lerp(0.55, 0.32, 1 - crownFlat));
      rr = 0.93 * lerp(shoulder, 0.78 * (1 - 0.25 * k), crownFlat * 0.7);
      rr = Math.max(rr, 0.08);
      z = lerp(h * lerp(0.62, 0.8, crownFlat), h * lerp(0.97, 0.9, crownFlat), Math.pow(k, 0.8));
    }
    void phi;
    const t = clamp(z / h, 0, 1);

    // Sedimentary strata: stacked beds separated by recessed seams.
    let strata = 1;
    if (strataN > 0 && strataDepth > 0) {
      const band = t * strataN + 0.37 * fbm3(1.3, 2.1, t * 0.7, 2, opts.seed + 5);
      const f = band - Math.floor(band);
      const bed = f < 0.12 ? lerp(-0.9, 0.6, f / 0.12) : lerp(0.6, -0.9, (f - 0.12) / 0.88);
      const layerVar = 0.6 + 0.4 * Math.sin(Math.floor(band) * 2.39 + opts.seed);
      strata = 1 + strataDepth * (sedimentary ? 1.6 : 1.0) * bed * layerVar;
    }

    const profile: Vec2[] = [];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      let shape = 1;
      for (const hh of harm) {
        shape += hh.amp * Math.sin(hh.k * a + hh.ph + t * 1.7 * (hh.k % 2 === 0 ? 1 : -1));
      }
      for (const fc of faces) {
        const c = Math.cos(a - fc.a);
        if (c <= 0.2) continue;
        const dz = Math.abs(t - fc.zc) / fc.span;
        if (dz >= 1) continue;
        const w = Math.pow(1 - dz * dz, 0.7);
        const limit = fc.d / c;
        const target = lerp(shape, Math.min(shape, limit), w * lerp(0.55, 0.95, opts.angularity));
        shape = target;
      }
      for (const g of grooves) {
        let da = a - g.a - g.drift * (t - 0.5);
        da = Math.atan2(Math.sin(da), Math.cos(da));
        const q = Math.abs(da) / g.w;
        if (q < 1) shape -= g.depth * Math.pow(1 - q * q, 1.4) * (0.55 + 0.45 * Math.sin(Math.PI * clamp(t, 0, 1)));
      }
      if (columnar) {
        const local = ((((a + phase) % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3)) - Math.PI / 6;
        shape *= 0.93 / Math.max(0.86, Math.cos(local));
      }
      const broad = fbm3(ca * 1.35, sa * 1.35, t * 1.9, 3, opts.seed + 31);
      const fine = fbm3(ca * 3.6, sa * 3.6, t * 4.8, 3, opts.seed + 57);
      const ridged = 1 - Math.abs(fbm3(ca * 2.4 + 5.2, sa * 2.4, t * 0.9, 3, opts.seed + 83));
      const groove = Math.pow(ridged, 2.2) - 0.45;
      const vert = columnar ? -0.05 * Math.pow(Math.abs(Math.sin(a * 3 + phase)), 6) : 0;
      const fade = i === 0 ? 0.35 : 1;
      const m =
        shape *
        strata *
        (1 + fade * ((0.1 + erosion * 0.25) * broad + detailAmt * fine + ridgeAmt * groove + vert));
      const mm = clamp(m, 0.35, 1.6);
      const x = rx * rr * mm * ca + leanX * rx * (t - 0.3) * 10 + Math.cos(phase) * rx * 0.12 * t * t;
      let y = ry * rr * mm * sa + leanY * ry * (t - 0.3) * 10 + Math.sin(phase) * ry * 0.12 * t * t;
      if (isCliff && opts.backPlaneY !== undefined && y > opts.backPlaneY) y = opts.backPlaneY;
      profile.push([x, y]);
    }
    stations.push({ pos: i === 0 ? 0 : z, profile });
  }
  for (let i = 1; i < stations.length; i++) {
    if (stations[i]!.pos <= stations[i - 1]!.pos + 1e-4) {
      stations[i] = {
        pos: stations[i - 1]!.pos + Math.max(1e-3, h * 0.002),
        profile: stations[i]!.profile,
      };
    }
  }

  // Moderate crease angle keeps erosion ridges readable while faces stay smooth.
  const smoothAngle = rings >= 8 && segs >= 16 ? 46 : rings >= 6 ? 40 : 34;
  let expr = loftRaw(stations, "z", {
    count: segs,
    smoothAngle,
    at: opts.at,
    rot: opts.rot,
  });
  const moss = clamp(opts.moss ?? 0, 0, 1);
  expr += rockSurfaceColor(opts.kind, moss, opts.seed, h);
  const top = stations[stations.length - 1]!;
  return {
    expr,
    tris: triCountLoft(stations.length, segs),
    topPoly: top.profile,
    topZ: top.pos,
    stations,
  };
}

/**
 * Procedural rock colour: mottled light/dark stone, plus moss on upward-facing
 * surfaces (normal.z), broken into patches by noise so it follows the top.
 */
function rockSurfaceColor(kind: RockKind, moss: number, seed: number, h: number): string {
  const [light, dark] = ROCK_PALETTES[kind];
  const mossTone: Rgb = [0.16, 0.28, 0.09];
  const f = (x: number): string => String(Math.round(clamp(x, 0, 1) * 1000) / 1000);
  const sd = Math.abs(Math.round(seed)) % 997;
  const mott =
    "(0.5 + 0.5 * noise(p[0] * 2.4, p[1] * 2.4, p[2] * 2.4, " + sd + "))";
  const patch =
    "(0.5 + 0.5 * noise(p[0] * 1.7 + 3.1, p[1] * 1.7, p[2] * 1.1, " + (sd + 17) + "))";
  const up = "clamp((n[2] - 0.25) / 0.55, 0, 1)";
  const mossW =
    moss > 0.02
      ? "clamp(" + fmt(0.35 + 0.65 * moss) + " * " + up + " * (0.45 + 0.75 * " + patch + "), 0, 1)"
      : "0";
  const chan = (i: 0 | 1 | 2): string => {
    const stone =
      "(" + f(dark[i]) + " + " + f(light[i] - dark[i]) + " * (0.35 + 0.65 * " + mott + "))";
    if (moss <= 0.02) return "clamp(" + stone + ", 0, 1)";
    return (
      "clamp(" + stone + " + (" + f(mossTone[i]) + " - " + stone + ") * " + mossW + ", 0, 1)"
    );
  };
  void h;
  return " | vcolor(fn=(p, n) -> (" + chan(0) + ", " + chan(1) + ", " + chan(2) + "))";
}


/** Mottled bark colour: vertical streaks plus darker base, written as vertex colours. */
function barkVertexColor(base: Rgb, seed: number): string {
  const f = (x: number): string => String(Math.round(clamp(x, 0, 1) * 1000) / 1000);
  const sd = Math.abs(Math.round(seed)) % 997;
  const streak =
    "(0.5 + 0.5 * noise(p[0] * 9.0, p[1] * 9.0, p[2] * 1.6, " + sd + "))";
  const blotch =
    "(0.5 + 0.5 * noise(p[0] * 2.2, p[1] * 2.2, p[2] * 0.7, " + (sd + 9) + "))";
  const chan = (i: 0 | 1 | 2): string =>
    "clamp(" +
    f(base[i]) +
    " * (0.62 + 0.42 * " +
    streak +
    " + 0.22 * " +
    blotch +
    ") * (0.78 + 0.28 * clamp(p[2] / 8.0, 0, 1)), 0, 1)";
  return " | vcolor(fn=(p, n) -> (" + chan(0) + ", " + chan(1) + ", " + chan(2) + "))";
}


/** Grass blade colour: darker at the base, lighter and slightly yellower toward the tip. */
function grassBladeColor(tone: Rgb, seed: number): string {
  const f = (x: number): string => String(Math.round(clamp(x, 0, 1) * 1000) / 1000);
  const sd = Math.abs(Math.round(seed)) % 997;
  const along = "clamp(sqrt(p[0] * p[0] + p[1] * p[1]) / 0.9, 0, 1)";
  const mott = "(0.5 + 0.5 * noise(p[0] * 6.0, p[1] * 6.0, p[2] * 6.0, " + sd + "))";
  const tip: Rgb = [
    Math.min(1, tone[0] * 1.25 + 0.06),
    Math.min(1, tone[1] * 1.18 + 0.05),
    Math.min(1, tone[2] * 0.95 + 0.01),
  ];
  const base: Rgb = [tone[0] * 0.55, tone[1] * 0.62, tone[2] * 0.5];
  const chan = (i: 0 | 1 | 2): string =>
    "clamp((" +
    f(base[i]) +
    " + (" +
    f(tip[i]) +
    " - " +
    f(base[i]) +
    ") * " +
    along +
    ") * (0.9 + 0.16 * " +
    mott +
    "), 0, 1)";
  return " | vcolor(fn=(p, n) -> (" + chan(0) + ", " + chan(1) + ", " + chan(2) + "))";
}

function fmtRgb3(v: Rgb): string {
  const f = (x: number): string => String(Math.round(clamp(x, 0, 1) * 1000) / 1000);
  return f(v[0]) + "," + f(v[1]) + "," + f(v[2]);
}



// ---------------------------------------------------------------------------
// 1. Pine Tree
// ---------------------------------------------------------------------------

const PINE_FOLIAGE_TONES = {
  pine: [
    [0.06, 0.14, 0.07],
    [0.09, 0.2, 0.1],
    [0.13, 0.26, 0.12],
  ],
  spruce_blue: [
    [0.08, 0.17, 0.16],
    [0.12, 0.24, 0.22],
    [0.17, 0.31, 0.28],
  ],
  cedar: [
    [0.08, 0.15, 0.07],
    [0.12, 0.22, 0.09],
    [0.17, 0.28, 0.11],
  ],
  larch_autumn: [
    [0.34, 0.23, 0.07],
    [0.52, 0.36, 0.1],
    [0.68, 0.48, 0.13],
  ],
  frosted: [
    [0.12, 0.2, 0.17],
    [0.2, 0.3, 0.26],
    [0.58, 0.66, 0.66],
  ],
} as const satisfies Readonly<Record<string, readonly [Rgb, Rgb, Rgb]>>;

const pineParams = {
  height: {
    type: "number",
    default: 11,
    min: 2,
    max: 28,
    step: 0.25,
    unit: "m",
    description: "Total height of the conifer from root base to leader tip.",
  },
  trunkBaseRadius: {
    type: "number",
    default: 0.34,
    min: 0.08,
    max: 1.2,
    step: 0.02,
    unit: "m",
    description: "Trunk radius at ground level prior to root flare.",
  },
  trunkTaper: {
    type: "number",
    default: 0.14,
    min: 0.06,
    max: 0.35,
    step: 0.01,
    description: "Radius ratio at trunk apex relative to base radius.",
  },
  crownStartRatio: {
    type: "number",
    default: 0.24,
    min: 0.1,
    max: 0.6,
    step: 0.02,
    description: "Fraction of height where the lowest live bough whorl begins.",
  },
  crownWidth: {
    type: "number",
    default: 4.2,
    min: 1.0,
    max: 12.0,
    step: 0.2,
    unit: "m",
    description: "Maximum crown diameter measured at the widest lower whorl.",
  },
  crownProfile: {
    type: "enum",
    default: "spruce",
    options: ["conical", "spruce", "alpine", "umbrella"] as const,
    description: "Silhouette envelope controlling bough length taper with height.",
  },
  whorlCount: {
    type: "integer",
    default: 9,
    min: 3,
    max: 18,
    description: "Base count of radiating branch whorls along the trunk.",
  },
  branchesPerWhorl: {
    type: "integer",
    default: 5,
    min: 3,
    max: 8,
    description: "Primary boughs radiating from each whorl.",
  },
  boughDroop: {
    type: "number",
    default: 0.26,
    min: -0.35,
    max: 0.65,
    step: 0.02,
    description: "Mid-bough vertical sag before gently upturning at the tip.",
  },
  leanDeg: {
    type: "number",
    default: 3.5,
    min: 0,
    max: 18,
    step: 0.5,
    unit: "deg",
    description: "Subtle natural trunk lean angle from vertical.",
  },
  barkFurrowDepth: {
    type: "number",
    default: 0.07,
    min: 0,
    max: 0.18,
    step: 0.01,
    description: "Vertical bark furrow relief amplitude along the trunk.",
  },
  rootFlare: {
    type: "number",
    default: 0.42,
    min: 0,
    max: 0.85,
    step: 0.02,
    description: "Root buttress flare strength around the trunk base.",
  },
  rootCount: {
    type: "integer",
    default: 5,
    min: 3,
    max: 8,
    description: "Number of flared surface roots anchoring the base.",
  },
  needleDensity: {
    type: "number",
    default: 1.0,
    min: 0.4,
    max: 1.8,
    step: 0.05,
    description: "Multiplier controlling conifer needle-fan spray density.",
  },
  foliageTone: {
    type: "enum",
    default: "pine",
    options: ["pine", "spruce_blue", "cedar", "larch_autumn", "frosted"] as const,
    description: "Needle foliage color palette preset.",
  },
  showCones: {
    type: "boolean",
    default: true,
    description: "Add hanging pinecones under mature middle whorls.",
  },
  seed: {
    type: "integer",
    default: 101,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for organic bough variation.",
  },
} as const;

type PineParams = InferParams<typeof pineParams>;

interface PineMetrics {
  readonly spec: DetailSpec;
  readonly effCrownWidth: number;
  readonly crownStartZ: number;
  readonly topR: number;
  readonly trunkSegs: number;
  readonly trunkStations: number;
  readonly boughSegs: number;
  readonly boughStations: number;
  readonly whorls: number;
  readonly boughsPerWhorl: number;
  readonly spraysPerBoughBase: number;
  readonly sprayTiers: 2 | 3;
  readonly sprayPolyVerts: number;
  readonly azimBuckets: number;
}

function resolvePineMetrics(p: PineParams, detail: Detail): PineMetrics {
  const spec = getDetailSpec(detail);
  const effCrownWidth = clamp(
    p.crownWidth,
    p.trunkBaseRadius * 3.5,
    p.height * 0.95,
  );
  const crownStartZ = clamp(
    p.height * p.crownStartRatio,
    p.height * 0.08,
    p.height * 0.72,
  );
  const topR = Math.min(
    p.trunkBaseRadius * 0.5,
    Math.max(0.025, p.trunkBaseRadius * p.trunkTaper),
  );
  const tierTable: readonly {
    readonly trunkSegs: number;
    readonly trunkSt: number;
    readonly boughSegs: number;
    readonly boughSt: number;
    readonly whorlMult: number;
    readonly boughBonus: number;
    readonly sprays: number;
    readonly tiers: 2 | 3;
    readonly azim: number;
  }[] = [
    { trunkSegs: 10, trunkSt: 7, boughSegs: 8, boughSt: 4, whorlMult: 0.58, boughBonus: -1, sprays: 3, tiers: 2, azim: 8 },
    { trunkSegs: 14, trunkSt: 10, boughSegs: 8, boughSt: 5, whorlMult: 0.88, boughBonus: 0, sprays: 4, tiers: 2, azim: 10 },
    { trunkSegs: 18, trunkSt: 13, boughSegs: 10, boughSt: 6, whorlMult: 1.05, boughBonus: 0, sprays: 6, tiers: 3, azim: 12 },
    { trunkSegs: 24, trunkSt: 17, boughSegs: 12, boughSt: 7, whorlMult: 1.25, boughBonus: 1, sprays: 8, tiers: 3, azim: 16 },
    { trunkSegs: 30, trunkSt: 21, boughSegs: 14, boughSt: 8, whorlMult: 1.45, boughBonus: 1, sprays: 10, tiers: 3, azim: 18 },
  ];
  const cfg = tierTable[spec.tier - 1]!;
  const whorls = Math.round(clamp(p.whorlCount * cfg.whorlMult, 3, 20));
  const boughsPerWhorl = Math.round(
    clamp(p.branchesPerWhorl + cfg.boughBonus, 3, 8),
  );
  const sprayPolyVerts = cfg.tiers === 2 ? 8 : 12;
  const load = whorls * boughsPerWhorl / 72;
  const dense = load > 1;
  return {
    spec,
    effCrownWidth,
    crownStartZ,
    topR,
    trunkSegs: cfg.trunkSegs,
    trunkStations: cfg.trunkSt,
    boughSegs: dense ? Math.max(8, Math.min(cfg.boughSegs, Math.round(cfg.boughSegs / Math.sqrt(load)))) : cfg.boughSegs,
    boughStations: dense ? Math.max(4, Math.min(cfg.boughSt, Math.round(cfg.boughSt / Math.sqrt(load)))) : cfg.boughSt,
    whorls,
    boughsPerWhorl,
    spraysPerBoughBase: cfg.sprays,
    sprayTiers: cfg.tiers,
    sprayPolyVerts,
    azimBuckets: cfg.azim,
  };
}

function crownEnvelope(
  profile: PineParams["crownProfile"],
  t: number,
): number {
  switch (profile) {
    case "conical":
      return lerp(1.0, 0.14, t);
    case "spruce":
      return Math.pow(1 - t * 0.88, 0.82);
    case "alpine":
      return Math.pow(1 - t * 0.9, 1.28);
    case "umbrella":
      return t < 0.55 ? lerp(0.55, 1.0, t / 0.55) : lerp(1.0, 0.35, (t - 0.55) / 0.45);
  }
}

export const pineTreeTemplate = defineTemplate({
  id: "pine_tree",
  category: "nature",
  title: "Pine Tree",
  description:
    "Conifer tree with fluted tapered trunk, exposed root buttresses, whorled drooping boughs, secondary twigs, layered serrated needle-fan cards, and hanging pinecones.",
  keywords: [
    "pine tree",
    "pine",
    "conifer",
    "spruce",
    "fir",
    "evergreen",
    "tree",
    "forest",
    "woodland",
    "christmas tree",
    "timber",
  ],
  unit: "m",
  params: pineParams,
  estimateTris: (p, detail) => {
    const m = resolvePineMetrics(p, detail);
    let tris = triCountLoft(m.trunkStations, m.trunkSegs);
    tris += p.rootCount * triCountLoft(4, 8);
    const boughCount = m.whorls * m.boughsPerWhorl;
    tris += boughCount * triCountLoft(m.boughStations, m.boughSegs);
    const stubCount = p.crownStartRatio > 0.2 && m.spec.showSecondary ? 3 : 0;
    tris += stubCount * triCountLoft(3, 8);
    const avgSprays = Math.max(2, Math.round(m.spraysPerBoughBase * p.needleDensity * 0.8));
    tris += estimateCardBucketsTris(boughCount * avgSprays + 3, m.sprayPolyVerts);
    if (m.spec.showSecondary) {
      tris += Math.round(boughCount * 0.7) * 2 * triCountLoft(3, 8);
    }
    if (p.showCones && m.spec.showSecondary) {
      tris += Math.min(18, Math.round(m.whorls * 1.4)) * triCountLoft(4, 8);
    }
    return tris;
  },
  generate: (p, detail) => {
    const m = resolvePineMetrics(p, detail);
    const rng = mulberry32(p.seed);
    const sb = new ScriptBuilder(
      "m",
      detail,
      `pine_tree h=${p.height}m profile=${p.crownProfile} seed=${p.seed}`,
    );

    const barkMat = matteMat("pine_bark", [0.25, 0.15, 0.1], 1, 0.92);
    const darkBarkMat = matteMat("pine_twig_bark", [0.21, 0.13, 0.09], 1, 0.93);
    const tones = PINE_FOLIAGE_TONES[p.foliageTone];

    const leanRad = degToRad(p.leanDeg);
    const leanAzim = rng() * Math.PI * 2;
    const leanX = Math.cos(leanAzim) * Math.sin(leanRad) * p.height;
    const leanY = Math.sin(leanAzim) * Math.sin(leanRad) * p.height;

    const trunkCenterAt = (z: number): Vec3 => {
      const t = clamp(z / p.height, 0, 1);
      const bow = Math.sin(t * Math.PI) * 0.14 * p.height * (leanRad + 0.02);
      return [
        leanX * t * t + Math.cos(leanAzim + 1.1) * bow * 0.35,
        leanY * t * t + Math.sin(leanAzim + 1.1) * bow * 0.35,
        z,
      ];
    };

    const trunkPts: Vec3[] = [];
    const trunkRads: number[] = [];
    for (let i = 0; i < m.trunkStations; i++) {
      const t = i / (m.trunkStations - 1);
      const z = t * p.height;
      trunkPts.push(trunkCenterAt(z));
      const flare = 1 + p.rootFlare * 0.45 * Math.exp(-t * 9.5);
      const taperR = lerp(p.trunkBaseRadius, m.topR, Math.pow(t, 0.78));
      trunkRads.push(Math.max(0.02, taperR * flare));
    }

    sb.setGroup("trunk");
    const trunk = buildWoodLoft(trunkPts, trunkRads, m.trunkSegs, {
      axis: "z",
      seed: p.seed,
      furrowDepth: p.barkFurrowDepth,
      fluteAmp: p.rootFlare * 0.36,
      fluteCount: p.rootCount,
      smoothAngle: 46,
    });
    sb.part("bark_trunk", trunk.expr + barkVertexColor([0.25, 0.15, 0.1], p.seed), { mat: matteMat("bark_vc", [1, 1, 1], 1, 0.92), tris: trunk.tris });

    // Surface roots radiating outward and plunging firmly into z = 0.
    for (let r = 0; r < p.rootCount; r++) {
      const a = (r * Math.PI * 2) / p.rootCount + (rng() - 0.5) * 0.25;
      const rLen = p.trunkBaseRadius * lerp(1.8, 3.0, p.rootFlare * 0.7 + rng() * 0.3);
      const hStart = p.trunkBaseRadius * lerp(0.55, 1.05, p.rootFlare);
      const p0: Vec3 = [Math.cos(a) * p.trunkBaseRadius * 0.45, Math.sin(a) * p.trunkBaseRadius * 0.45, hStart];
      const p1: Vec3 = [Math.cos(a) * rLen * 0.42, Math.sin(a) * rLen * 0.42, hStart * 0.48];
      const p2: Vec3 = [Math.cos(a) * rLen * 0.78, Math.sin(a) * rLen * 0.78, p.trunkBaseRadius * 0.16];
      const p3: Vec3 = [Math.cos(a) * rLen, Math.sin(a) * rLen, 0.015];
      const rootLoft = buildWoodLoft(
        [p0, p1, p2, p3],
        [p.trunkBaseRadius * 0.28, p.trunkBaseRadius * 0.18, p.trunkBaseRadius * 0.1, 0.025],
        8,
        { axis: dominantAxis(p0, p3), seed: p.seed + r * 23, furrowDepth: 0.08 },
      );
      sb.part(`root_bark_${r + 1}`, rootLoft.expr, {
        mat: barkMat,
        parent: "bark_trunk",
        tris: rootLoft.tris,
      });
    }

    // Dead lower stubs beneath live crown on taller trunks.
    if (p.crownStartRatio > 0.2 && m.spec.showSecondary) {
      const stubCount = 3;
      for (let s = 0; s < stubCount; s++) {
        const z = lerp(m.crownStartZ * 0.45, m.crownStartZ * 0.9, s / Math.max(1, stubCount - 1));
        const origin = trunkCenterAt(z);
        const az = rng() * Math.PI * 2;
        const stubLen = p.trunkBaseRadius * lerp(1.5, 2.8, rng());
        const end = v3Add(origin, [Math.cos(az) * stubLen, Math.sin(az) * stubLen, stubLen * (rng() * 0.25 - 0.18)]);
        const mid = v3Add(origin, v3Scale(v3Sub(end, origin), 0.55));
        const stub = buildWoodLoft(
          [origin, mid, end],
          [p.trunkBaseRadius * 0.13, p.trunkBaseRadius * 0.09, 0.018],
          8,
          { axis: dominantAxis(origin, end), seed: p.seed + 40 + s },
        );
        sb.part(`stub_bark_${s + 1}`, stub.expr, {
          mat: darkBarkMat,
          parent: "bark_trunk",
          tris: stub.tris,
        });
      }
    }

    // Radiating live bough whorls + secondary twigs + needle-spray placements.
    sb.setGroup("boughs");
    const placements: CardPlacement[] = [];
    const coneCoords: Vec3[] = [];
    const maxRadius = m.effCrownWidth * 0.5;
    const liveSpan = Math.max(0.5, p.height * 0.95 - m.crownStartZ);
    const baseSprayW = clamp(m.effCrownWidth * 0.2, 0.34, 1.35);
    const baseSprayL = clamp(m.effCrownWidth * 0.26, 0.45, 1.75);

    for (let w = 0; w < m.whorls; w++) {
      const t = m.whorls > 1 ? w / (m.whorls - 1) : 0;
      const zBase = m.crownStartZ + t * liveSpan;
      const env = crownEnvelope(p.crownProfile, t);
      const whorlRadius = Math.max(0.28, maxRadius * env);
      const azOffset = w * 0.67 + rng() * 0.25;
      const boughsHere =
        t > 0.84 ? Math.max(3, m.boughsPerWhorl - 1) : m.boughsPerWhorl;

      for (let b = 0; b < boughsHere; b++) {
        const az = azOffset + (b * Math.PI * 2) / boughsHere + (rng() - 0.5) * 0.22;
        const bLen = whorlRadius * lerp(0.84, 1.14, rng());
        const bZ = zBase + (rng() - 0.5) * (liveSpan / m.whorls) * 0.22;
        const origin = trunkCenterAt(clamp(bZ, 0.2, p.height * 0.95));
        const rStart = Math.max(
          0.022,
          lerp(p.trunkBaseRadius * 0.22, 0.028, t) * lerp(0.82, 1.18, env),
        );
        const rEnd = Math.max(0.012, rStart * 0.26);

        // Local bough curve along +X then rotated around Z by `az`.
        const droopAmt = p.boughDroop * lerp(1.0, -0.35, t);
        const upAngle = lerp(-0.1, 0.48, t);
        const bPts: Vec3[] = [];
        const bRads: number[] = [];
        for (let s = 0; s < m.boughStations; s++) {
          const u = s / (m.boughStations - 1);
          const lx = u * bLen;
          const sag = -Math.sin(u * Math.PI) * bLen * droopAmt * 0.42;
          const lift = Math.pow(u, 1.8) * bLen * Math.max(0, droopAmt * 0.22);
          const lz = lx * Math.sin(upAngle) + sag + lift;
          const ly = Math.sin(u * Math.PI * 1.4 + b * 1.9) * bLen * 0.05;
          bPts.push(v3Add(origin, rotZ([lx, ly, lz], az)));
          bRads.push(lerp(rStart, rEnd, Math.pow(u, 0.85)));
        }

        const bLoft = buildWoodLoft(bPts, bRads, m.boughSegs, {
          axis: dominantAxis(bPts[0]!, bPts[bPts.length - 1]!),
          seed: p.seed + w * 41 + b * 7,
          furrowDepth: 0.04,
        });
        sb.part(`bough_bark_${w + 1}_${b + 1}`, bLoft.expr, {
          mat: barkMat,
          parent: "bark_trunk",
          tris: bLoft.tris,
        });

        // Secondary lateral twigs along outer half of lower/middle boughs.
        if (m.spec.showSecondary && t < 0.78) {
          for (const side of [-1, 1] as const) {
            const anchor = bPts[Math.min(bPts.length - 2, Math.max(1, Math.floor(bPts.length * 0.52)))]!;
            const twigLen = bLen * lerp(0.32, 0.46, rng());
            const twigAz = az + side * degToRad(lerp(34, 52, rng()));
            const twigTip = v3Add(anchor, [
              Math.cos(twigAz) * twigLen,
              Math.sin(twigAz) * twigLen,
              twigLen * lerp(-0.12, 0.14, t),
            ]);
            const twigMid = v3Add(anchor, v3Scale(v3Sub(twigTip, anchor), 0.52));
            const twig = buildWoodLoft(
              [anchor, twigMid, twigTip],
              [Math.max(0.014, rStart * 0.48), Math.max(0.01, rStart * 0.32), 0.008],
              8,
              { axis: dominantAxis(anchor, twigTip), seed: p.seed + w * 73 + b * 11 + side },
            );
            sb.part(`twig_bark_${w + 1}_${b + 1}_${side > 0 ? "r" : "l"}`, twig.expr, {
              mat: darkBarkMat,
              parent: `bough_bark_${w + 1}_${b + 1}`,
              tris: twig.tris,
            });
            placements.push({
              pos: twigTip,
              yawDeg: (twigAz * 180) / Math.PI - 90,
              pitchDeg: lerp(-12, 18, rng()),
              toneIdx: rng() < 0.55 ? 2 : 1,
            });
          }
        }

        // Conifer needle-spray fan placements distributed outward along bough.
        const countOnBough = Math.max(
          2,
          Math.round(m.spraysPerBoughBase * p.needleDensity * lerp(1.05, 0.52, t)),
        );
        for (let k = 0; k < countOnBough; k++) {
          const u = lerp(0.28, 0.99, k / Math.max(1, countOnBough - 1));
          const idxF = u * (bPts.length - 1);
          const i0 = Math.floor(idxF);
          const i1 = Math.min(bPts.length - 1, i0 + 1);
          const frac = idxF - i0;
          const pt = v3Add(
            bPts[i0]!,
            v3Scale(v3Sub(bPts[i1]!, bPts[i0]!), frac),
          );
          const sideSign = k % 2 === 0 ? 1 : -1;
          const lateral = u < 0.9 ? sideSign * bLen * 0.1 : 0;
          const offset = rotZ([0, lateral, (rng() - 0.35) * 0.14 * bLen], az);
          const sprayYaw =
            (az * 180) / Math.PI - 90 + (u < 0.9 ? sideSign * (24 + rng() * 18) : 0);
          const toneIdx: 0 | 1 | 2 = u < 0.45 ? 0 : u < 0.78 ? 1 : 2;
          placements.push({
            pos: v3Add(pt, offset),
            yawDeg: sprayYaw,
            pitchDeg: lerp(-28, 32, t + (rng() - 0.5) * 0.55),
            toneIdx,
            scale: lerp(1.18, 0.72, u) * lerp(0.82, 1.2, rng()),
          });
        }

        // Candidate cone anchor points beneath mature whorls.
        if (p.showCones && m.spec.showSecondary && t > 0.2 && t < 0.72 && (w + b) % 2 === 0) {
          const anchor = bPts[Math.min(bPts.length - 2, Math.floor(bPts.length * 0.62))]!;
          coneCoords.push([anchor[0], anchor[1], anchor[2] - 0.05]);
        }
      }
    }

    // Leader crown needle tufts closing the vertical spire tip naturally.
    const apex = trunkCenterAt(p.height * 0.94);
    for (let i = 0; i < 3; i++) {
      placements.push({
        pos: [apex[0], apex[1], apex[2] + i * baseSprayL * 0.22],
        yawDeg: i * 120,
        pitchDeg: 28,
        toneIdx: 2,
      });
    }

    // Emit conifer needle-fan cards via instanced azimuth/pitch/tone buckets.
    emitInstancedCardBuckets(sb, "pine_needle_spray", placements, {
      azimBuckets: m.azimBuckets,
      group: "foliage",
      makePoly: (s) =>
        buildConiferSprayPoly(baseSprayW, baseSprayL, m.sprayTiers, p.seed + s),
      thickness: clamp(baseSprayL * 0.05, 0.025, 0.08),
      tones,
      roughness: 0.8,
      pitchSpreadDeg: 26,
    });

    // Hanging pinecones built as tapered ovoid lofts beneath boughs.
    if (p.showCones && m.spec.showSecondary && coneCoords.length > 0) {
      sb.setGroup("cones");
      const coneMat = matteMat("pinecone", [0.27, 0.16, 0.09], 1, 0.88);
      const coneH = clamp(p.height * 0.02, 0.09, 0.22);
      const coneR = coneH * 0.34;
      const coneStations: LoftStation[] = [0, 0.25, 0.65, 1].map((t) => {
        const rr = Math.max(0.008, coneR * Math.sin(clamp(t * 0.82 + 0.12, 0.12, 0.95) * Math.PI));
        return {
          pos: -t * coneH,
          profile: Array.from({ length: 8 }, (_, j) => {
            const a = (j * Math.PI * 2) / 8;
            return [rr * Math.cos(a), rr * Math.sin(a)] as const;
          }),
        };
      });
      const coneProto = sb.temp(
        "pinecone_proto",
        loftRaw(coneStations, "z", { count: 8, smoothAngle: 30 }),
        coneMat,
      );
      sb.inst(coneProto, coneCoords.slice(0, 18), {
        group: "cones",
        trisPerInst: triCountLoft(4, 8),
      });
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 2. Broadleaf Tree
// ---------------------------------------------------------------------------

interface BroadleafSpeciesSpec {
  readonly bark: Rgb;
  readonly tones: readonly [Rgb, Rgb, Rgb];
  readonly cardAspect: number;
  readonly droop: number;
  readonly lobes: 3 | 5 | 7;
}

const BROADLEAF_SPECIES: Readonly<Record<string, BroadleafSpeciesSpec>> = {
  oak: {
    bark: [0.23, 0.17, 0.13],
    tones: [
      [0.11, 0.22, 0.08],
      [0.17, 0.33, 0.11],
      [0.24, 0.42, 0.14],
    ],
    cardAspect: 0.9,
    droop: 0.05,
    lobes: 7,
  },
  maple: {
    bark: [0.25, 0.21, 0.18],
    tones: [
      [0.14, 0.26, 0.09],
      [0.22, 0.38, 0.12],
      [0.31, 0.48, 0.15],
    ],
    cardAspect: 1.05,
    droop: 0.02,
    lobes: 5,
  },
  birch: {
    bark: MATERIALS.barkBirch.color,
    tones: [
      [0.16, 0.29, 0.1],
      [0.25, 0.42, 0.14],
      [0.36, 0.54, 0.18],
    ],
    cardAspect: 0.85,
    droop: 0.22,
    lobes: 5,
  },
  willow: {
    bark: [0.26, 0.22, 0.17],
    tones: [
      [0.16, 0.28, 0.12],
      [0.24, 0.4, 0.17],
      [0.32, 0.48, 0.21],
    ],
    cardAspect: 0.48,
    droop: 0.72,
    lobes: 3,
  },
  autumn_oak: {
    bark: [0.22, 0.16, 0.12],
    tones: [
      [0.42, 0.16, 0.06],
      [0.64, 0.28, 0.08],
      [0.82, 0.48, 0.11],
    ],
    cardAspect: 0.9,
    droop: 0.06,
    lobes: 7,
  },
  cherry: {
    bark: [0.24, 0.16, 0.15],
    tones: [
      [0.72, 0.36, 0.46],
      [0.88, 0.54, 0.64],
      [0.95, 0.74, 0.8],
    ],
    cardAspect: 0.95,
    droop: 0.18,
    lobes: 5,
  },
};

const broadleafParams = {
  height: {
    type: "number",
    default: 10,
    min: 2.5,
    max: 24,
    step: 0.25,
    unit: "m",
    description: "Total height of the deciduous tree canopy.",
  },
  trunkHeightRatio: {
    type: "number",
    default: 0.34,
    min: 0.2,
    max: 0.55,
    step: 0.02,
    description: "Fraction of tree height up to the primary branch fork.",
  },
  trunkBaseRadius: {
    type: "number",
    default: 0.42,
    min: 0.12,
    max: 1.4,
    step: 0.02,
    unit: "m",
    description: "Trunk radius at ground level prior to root buttress flare.",
  },
  trunkTaper: {
    type: "number",
    default: 0.58,
    min: 0.35,
    max: 0.85,
    step: 0.02,
    description: "Radius ratio at the main fork relative to base radius.",
  },
  canopySpread: {
    type: "number",
    default: 7.8,
    min: 2.0,
    max: 18.0,
    step: 0.25,
    unit: "m",
    description: "Horizontal diameter of the branching crown.",
  },
  species: {
    type: "enum",
    default: "oak",
    options: ["oak", "maple", "birch", "willow", "autumn_oak", "cherry"] as const,
    description: "Broadleaf species controlling bark, silhouette droop, and palette.",
  },
  primaryBranches: {
    type: "integer",
    default: 5,
    min: 3,
    max: 8,
    description: "Major primary boughs emerging from the trunk fork.",
  },
  branchLevels: {
    type: "integer",
    default: 3,
    min: 2,
    max: 4,
    description: "Recursive branching depth (boughs -> limbs -> twigs -> shoots).",
  },
  branchSpreadAngle: {
    type: "number",
    default: 46,
    min: 22,
    max: 72,
    step: 1,
    unit: "deg",
    description: "Outward spread angle of primary boughs relative to vertical.",
  },
  trunkCurvature: {
    type: "number",
    default: 0.16,
    min: 0,
    max: 0.45,
    step: 0.02,
    description: "Subtle natural S-bend sway along the main trunk.",
  },
  gnarliness: {
    type: "number",
    default: 0.38,
    min: 0,
    max: 1.0,
    step: 0.05,
    description: "Organic crook and twist applied to recursive limb segments.",
  },
  rootFlare: {
    type: "number",
    default: 0.52,
    min: 0,
    max: 0.9,
    step: 0.02,
    description: "Buttress flare strength at the ground root collar.",
  },
  rootCount: {
    type: "integer",
    default: 5,
    min: 3,
    max: 8,
    description: "Number of exposed anchor roots spreading into z = 0.",
  },
  leafDensity: {
    type: "number",
    default: 1.0,
    min: 0.4,
    max: 1.8,
    step: 0.05,
    description: "Multiplier controlling leaf-spray card count around twig tips.",
  },
  leafCardSize: {
    type: "number",
    default: 0.78,
    min: 0.25,
    max: 1.4,
    step: 0.04,
    unit: "m",
    description: "Target length of each individual lobed leaf-spray card.",
  },
  barkFurrowDepth: {
    type: "number",
    default: 0.08,
    min: 0,
    max: 0.18,
    step: 0.01,
    description: "Bark ridge/furrow displacement amplitude.",
  },
  asymmetry: {
    type: "number",
    default: 0.28,
    min: 0,
    max: 0.8,
    step: 0.04,
    description: "Directional bias making the crown silhouette less uniform.",
  },
  seed: {
    type: "integer",
    default: 202,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for branching and leaf scatter.",
  },
} as const;

type BroadleafParams = InferParams<typeof broadleafParams>;

interface BranchSeg {
  readonly pts: readonly Vec3[];
  readonly rads: readonly number[];
  readonly depth: number;
  readonly tipDir: Vec3;
}

/**
 * Deterministically grow a recursive 3D branching tree skeleton following
 * da Vinci's pipe-model cross-section taper. Returns both woody segments and
 * terminal shoot anchor points for foliage cards.
 */
function buildBroadleafSkeleton(
  p: BroadleafParams,
  maxDepth: number,
  forkPos: Vec3,
  forkRadius: number,
  effSpread: number,
  droopBias: number,
): { readonly branches: readonly BranchSeg[]; readonly tips: readonly { readonly pos: Vec3; readonly dir: Vec3; readonly depth: number }[] } {
  const rng = mulberry32(p.seed + 307);
  const branches: BranchSeg[] = [];
  const tips: { pos: Vec3; dir: Vec3; depth: number }[] = [];
  const asymAngle = rng() * Math.PI * 2;
  const asymVec: Vec3 = [Math.cos(asymAngle) * p.asymmetry * 0.25, Math.sin(asymAngle) * p.asymmetry * 0.25, 0];

  const grow = (
    start: Vec3,
    dir: Vec3,
    len: number,
    r0: number,
    depth: number,
  ): void => {
    const unitDir = v3Norm(dir, [0, 0, 1]);
    const steps = depth === 1 ? 4 : 3;
    const pts: Vec3[] = [];
    const rads: number[] = [];
    const r1 = Math.max(0.015, r0 * lerp(0.68, 0.56, depth / Math.max(1, maxDepth)));

    // Build gentle gnarly bend orthogonal to growth direction.
    const upRef: Vec3 = Math.abs(unitDir[2]) < 0.86 ? [0, 0, 1] : [1, 0, 0];
    const sideA = v3Norm(v3Cross(unitDir, upRef), [1, 0, 0]);
    const sideB = v3Norm(v3Cross(unitDir, sideA), [0, 1, 0]);
    const bowA = (rng() - 0.5) * len * 0.22 * p.gnarliness;
    const bowB = (rng() - 0.5) * len * 0.22 * p.gnarliness;

    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const arch = Math.sin(t * Math.PI);
      const sagZ = -Math.pow(t, 1.7) * len * droopBias * (depth >= 2 ? 0.55 : 0.14);
      const pos = v3Add(
        v3Add(start, v3Scale(unitDir, len * t)),
        v3Add(
          v3Add(v3Scale(sideA, bowA * arch), v3Scale(sideB, bowB * arch)),
          [0, 0, sagZ],
        ),
      );
      pts.push(pos);
      rads.push(lerp(r0, r1, t));
    }
    const end = pts[pts.length - 1]!;
    const tipDir = v3Norm(v3Sub(end, pts[pts.length - 2]!), unitDir);
    branches.push({ pts, rads, depth, tipDir });

    if (depth >= maxDepth) {
      tips.push({ pos: end, dir: tipDir, depth });
      return;
    }

    // Add mid-outer cluster anchors on secondary/tertiary boughs for rich fullness.
    if (depth >= 2) {
      tips.push({
        pos: pts[Math.floor(pts.length * 0.65)]!,
        dir: tipDir,
        depth,
      });
    }

    const childCount = depth === 1 ? (rng() < 0.55 ? 3 : 2) : 2;
    const childLenBase = len * lerp(0.68, 0.78, rng());
    const childR = Math.max(0.015, r1 * Math.pow(1 / childCount, 0.44) * 1.12);
    const spreadRad = degToRad(lerp(28, 48, rng()));

    for (let c = 0; c < childCount; c++) {
      const az = (c * Math.PI * 2) / childCount + rng() * 0.9;
      const radialTilt = v3Add(
        v3Scale(sideA, Math.cos(az) * Math.sin(spreadRad)),
        v3Scale(sideB, Math.sin(az) * Math.sin(spreadRad)),
      );
      const cDir = v3Norm(
        v3Add(
          v3Add(v3Scale(tipDir, Math.cos(spreadRad)), radialTilt),
          [asymVec[0] * 0.5, asymVec[1] * 0.5, lerp(0.18, -0.35, droopBias)],
        ),
        tipDir,
      );
      grow(end, cDir, childLenBase * lerp(0.84, 1.12, rng()), childR, depth + 1);
    }
  };

  const primLen = clamp(
    Math.hypot(effSpread * 0.34, (p.height - forkPos[2]) * 0.42),
    p.height * 0.22,
    p.height * 0.48,
  );
  const spreadRad = degToRad(p.branchSpreadAngle);
  const childPipeR = Math.max(
    0.04,
    forkRadius * Math.pow(1 / p.primaryBranches, 0.38) * 1.05,
  );

  const crownH = Math.max(0.2, p.height - forkPos[2]);
  const leaderH = crownH * (droopBias > 0.4 ? 0.48 : 0.62);
  const leaderPhase = rng() * Math.PI * 2;
  const leaderAt = (t: number): Vec3 => [
    forkPos[0] + Math.sin(t * Math.PI) * p.height * 0.025 * Math.cos(leaderPhase) + asymVec[0] * p.height * 0.08 * t,
    forkPos[1] + Math.sin(t * Math.PI) * p.height * 0.025 * Math.sin(leaderPhase) + asymVec[1] * p.height * 0.08 * t,
    forkPos[2] - forkRadius * 0.35 + t * leaderH,
  ];
  const leaderPts: Vec3[] = [0, 0.25, 0.5, 0.75, 1].map(leaderAt);
  const leaderRads = [0, 0.25, 0.5, 0.75, 1].map(
    (t) => Math.max(0.015, lerp(forkRadius * 0.92, forkRadius * 0.16, t)),
  );
  branches.push({ pts: leaderPts, rads: leaderRads, depth: 1, tipDir: [0, 0, 1] });

  const leaderAz = leaderPhase;
  for (let b = 0; b < p.primaryBranches; b++) {
    const az = leaderAz + b * 2.39996323 + (rng() - 0.5) * 0.34;
    const elevScale = lerp(0.86, 1.16, rng());
    const effAngle = clamp(spreadRad * elevScale, degToRad(20), degToRad(74));
    const dir: Vec3 = [
      Math.sin(effAngle) * Math.cos(az) + asymVec[0],
      Math.sin(effAngle) * Math.sin(az) + asymVec[1],
      Math.cos(effAngle),
    ];
    const attachment = b / Math.max(1, p.primaryBranches - 1);
    const startOff: Vec3 = leaderAt(b === 0 ? 0 : attachment * 0.88);
    const lid = v3Norm(
      [dir[0] * lerp(1.05, 0.65, attachment), dir[1] * lerp(1.05, 0.65, attachment), lerp(dir[2], 1, attachment * 0.45)],
      dir,
    );
    grow(
      startOff,
      lid,
      primLen * lerp(0.85, 1.15, rng()) * lerp(1.04, 0.72, attachment),
      childPipeR * lerp(0.88, 1.12, rng()),
      1,
    );
  }

  tips.push({ pos: leaderAt(1), dir: [0, 0, 1], depth: maxDepth });
  return { branches, tips };
}

interface BroadleafMetrics {
  readonly spec: DetailSpec;
  readonly forkZ: number;
  readonly effSpread: number;
  readonly trunkSegs: number;
  readonly trunkSt: number;
  readonly boughSegs: number;
  readonly maxDepth: number;
  readonly cardsPerTip: number;
  readonly azimBuckets: number;
  readonly cardPolyVerts: number;
  readonly lobes: 3 | 5 | 7;
}

function resolveBroadleafMetrics(
  p: BroadleafParams,
  detail: Detail,
): BroadleafMetrics {
  const spec = getDetailSpec(detail);
  const sp = BROADLEAF_SPECIES[p.species]!;
  const forkZ = clamp(p.height * p.trunkHeightRatio, p.height * 0.18, p.height * 0.58);
  const effSpread = clamp(p.canopySpread, p.trunkBaseRadius * 5, p.height * 1.45);
  const table: readonly {
    readonly trunkSegs: number;
    readonly trunkSt: number;
    readonly boughSegs: number;
    readonly maxDepthCap: number;
    readonly cardsPerTip: number;
    readonly azim: number;
  }[] = [
    { trunkSegs: 10, trunkSt: 7, boughSegs: 8, maxDepthCap: 2, cardsPerTip: 8, azim: 8 },
    { trunkSegs: 14, trunkSt: 10, boughSegs: 8, maxDepthCap: 3, cardsPerTip: 15, azim: 12 },
    { trunkSegs: 20, trunkSt: 13, boughSegs: 10, maxDepthCap: 3, cardsPerTip: 25, azim: 14 },
    { trunkSegs: 26, trunkSt: 17, boughSegs: 12, maxDepthCap: 3, cardsPerTip: 32, azim: 18 },
    { trunkSegs: 32, trunkSt: 21, boughSegs: 14, maxDepthCap: 3, cardsPerTip: 40, azim: 20 },
  ];
  const cfg = table[spec.tier - 1]!;
  // Keep depth capped cleanly so total script stays compact and ultra << 400k.
  const maxDepth = Math.min(p.branchLevels, cfg.maxDepthCap);
  const pairs = sp.lobes === 3 ? 2 : sp.lobes === 5 ? 3 : 4;
  const cardPolyVerts = pairs * 4 - 2;
  return {
    spec,
    forkZ,
    effSpread,
    trunkSegs: cfg.trunkSegs,
    trunkSt: cfg.trunkSt,
    boughSegs: cfg.boughSegs,
    maxDepth,
    cardsPerTip: cfg.cardsPerTip,
    azimBuckets: cfg.azim,
    cardPolyVerts,
    lobes: sp.lobes,
  };
}

export const broadleafTreeTemplate = defineTemplate({
  id: "broadleaf_tree",
  category: "nature",
  title: "Broadleaf Tree",
  description:
    "Deciduous tree with flared root buttresses, tapered trunk, recursive da Vinci branching limbs, and airy clouds of lobed angled leaf-spray cards.",
  keywords: [
    "broadleaf tree",
    "oak",
    "maple",
    "birch",
    "beech",
    "elm",
    "willow",
    "cherry blossom",
    "deciduous",
    "tree",
    "canopy tree",
    "shade tree",
    "park tree",
  ],
  unit: "m",
  params: broadleafParams,
  estimateTris: (p, detail) => {
    const m = resolveBroadleafMetrics(p, detail);
    const sp = BROADLEAF_SPECIES[p.species]!;
    const sk = buildBroadleafSkeleton(
      p,
      m.maxDepth,
      [0, 0, m.forkZ],
      Math.max(0.08, p.trunkBaseRadius * p.trunkTaper),
      m.effSpread,
      sp.droop,
    );
    let tris = triCountLoft(m.trunkSt, m.trunkSegs);
    tris += p.rootCount * triCountLoft(4, 8);
    for (const br of sk.branches) {
      tris += triCountLoft(br.pts.length, br.depth === 1 ? m.boughSegs : 8);
    }
    const totalCards = sk.tips.length * Math.max(2, Math.round(m.cardsPerTip * p.leafDensity));
    tris += estimateCardBucketsTris(totalCards, m.cardPolyVerts);
    return tris;
  },
  generate: (p, detail) => {
    const m = resolveBroadleafMetrics(p, detail);
    const sp = BROADLEAF_SPECIES[p.species]!;
    const rng = mulberry32(p.seed);
    const sb = new ScriptBuilder(
      "m",
      detail,
      `broadleaf_tree species=${p.species} h=${p.height}m seed=${p.seed}`,
    );

    const barkMat = matteMat(`${p.species}_bark`, sp.bark, 1, p.species === "birch" ? 0.84 : 0.92);
    const twigMat = matteMat(`${p.species}_twig_bark`, tintColor(sp.bark, 0.85), 1, 0.93);

    // Main curved trunk with flared buttress root collar.
    const swayAz = rng() * Math.PI * 2;
    const swayMag = p.trunkCurvature * p.height * 0.16;
    const trunkPts: Vec3[] = [];
    const trunkRads: number[] = [];
    const forkR = Math.max(0.08, p.trunkBaseRadius * p.trunkTaper);

    for (let i = 0; i < m.trunkSt; i++) {
      const t = i / (m.trunkSt - 1);
      const z = t * m.forkZ * 1.06;
      const sx = Math.cos(swayAz) * Math.sin(t * Math.PI) * swayMag + Math.cos(swayAz + 1.2) * t * swayMag * 0.45;
      const sy = Math.sin(swayAz) * Math.sin(t * Math.PI) * swayMag + Math.sin(swayAz + 1.2) * t * swayMag * 0.45;
      trunkPts.push([sx, sy, z]);
      const flare = 1 + p.rootFlare * 0.48 * Math.exp(-t * 7.5);
      trunkRads.push(lerp(p.trunkBaseRadius, forkR, Math.pow(t, 0.8)) * flare);
    }

    sb.setGroup("trunk");
    const trunk = buildWoodLoft(trunkPts, trunkRads, m.trunkSegs, {
      axis: "z",
      seed: p.seed,
      furrowDepth: p.barkFurrowDepth,
      fluteAmp: p.rootFlare * 0.35,
      fluteCount: p.rootCount,
      smoothAngle: 48,
    });
    sb.part("bark_trunk", trunk.expr + barkVertexColor(sp.bark, p.seed), { mat: matteMat("bark_vc", [1, 1, 1], 1, 0.92), tris: trunk.tris });

    // Ground-anchoring exposed surface roots.
    for (let r = 0; r < p.rootCount; r++) {
      const a = (r * Math.PI * 2) / p.rootCount + (rng() - 0.5) * 0.3;
      const rLen = p.trunkBaseRadius * lerp(2.0, 3.3, p.rootFlare * 0.7 + rng() * 0.3);
      const h0 = p.trunkBaseRadius * lerp(0.55, 1.1, p.rootFlare);
      const p0: Vec3 = [Math.cos(a) * p.trunkBaseRadius * 0.4, Math.sin(a) * p.trunkBaseRadius * 0.4, h0];
      const p1: Vec3 = [Math.cos(a) * rLen * 0.45, Math.sin(a) * rLen * 0.45, h0 * 0.45];
      const p2: Vec3 = [Math.cos(a) * rLen * 0.78, Math.sin(a) * rLen * 0.78, p.trunkBaseRadius * 0.14];
      const p3: Vec3 = [Math.cos(a) * rLen, Math.sin(a) * rLen, 0.015];
      const rl = buildWoodLoft(
        [p0, p1, p2, p3],
        [p.trunkBaseRadius * 0.28, p.trunkBaseRadius * 0.18, p.trunkBaseRadius * 0.1, 0.028],
        8,
        { axis: dominantAxis(p0, p3), seed: p.seed + r * 31, furrowDepth: p.barkFurrowDepth * 0.7 },
      );
      sb.part(`root_bark_${r + 1}`, rl.expr, {
        mat: barkMat,
        parent: "bark_trunk",
        tris: rl.tris,
      });
    }

    // Recursive woody bough/limb/twig skeleton.
    sb.setGroup("branches");
    const forkPos = trunkPts[trunkPts.length - 1]!;
    const sk = buildBroadleafSkeleton(
      p,
      m.maxDepth,
      forkPos,
      forkR,
      m.effSpread,
      sp.droop,
    );

    sk.branches.forEach((br, idx) => {
      const segs = br.depth === 1 ? m.boughSegs : 8;
      const loft = buildWoodLoft(br.pts, br.rads, segs, {
        axis: dominantAxis(br.pts[0]!, br.pts[br.pts.length - 1]!),
        seed: p.seed + idx * 17,
        furrowDepth: br.depth === 1 ? p.barkFurrowDepth * 0.7 : 0.03,
      });
      sb.part(`branch_bark_d${br.depth}_${idx + 1}`, loft.expr, {
        mat: br.depth === 1 ? barkMat : twigMat,
        parent: "bark_trunk",
        tris: loft.tris,
      });
    });

    // Scatter airy layered lobed leaf-spray cards around every shoot tip.
    const placements: CardPlacement[] = [];
    const scaleToTree = clamp(Math.sqrt(m.effSpread / 7.8), 0.55, 1.35);
    const effCardLen = clamp(Math.min(p.leafCardSize * scaleToTree * 0.98, p.height * 0.16), 0.16, 1.3);
    const effCardW = effCardLen * sp.cardAspect;
    const crownCenterZ = lerp(m.forkZ, p.height, 0.55);
    const maxCards = [420, 1200, 2200, 3000, 3800][m.spec.tier - 1]!;
    const cardsEach = Math.max(
      2,
      Math.min(
        Math.round(m.cardsPerTip * p.leafDensity),
        Math.floor(maxCards / Math.max(1, sk.tips.length)),
      ),
    );
    const scatterR = Math.max(effCardLen * 1.15, Math.min(m.effSpread * 0.19, effCardLen * 2.6));

    for (const tip of sk.tips) {
      for (let k = 0; k < cardsEach; k++) {
        const phi = rng() * Math.PI * 2;
        const dist = scatterR * Math.pow(rng(), 0.55);
        const dz = (rng() - 0.38) * scatterR * (sp.droop > 0.4 ? 1.4 : 0.78);
        const pos: Vec3 = [
          tip.pos[0] + Math.cos(phi) * dist,
          tip.pos[1] + Math.sin(phi) * dist,
          Math.max(m.forkZ * 0.65, tip.pos[2] + dz),
        ];
        const outAz = Math.atan2(pos[1] - forkPos[1], pos[0] - forkPos[0]);
        const yawDeg = (outAz * 180) / Math.PI - 90 + (rng() - 0.5) * 60;
        const relH = clamp((pos[2] - crownCenterZ) / Math.max(1, p.height - crownCenterZ), -1, 1);
        const toneIdx: 0 | 1 | 2 =
          relH < -0.25 ? 0 : relH < 0.32 ? (rng() < 0.3 ? 0 : 1) : rng() < 0.35 ? 1 : 2;
        placements.push({
          pos,
          yawDeg,
          pitchDeg:
            sp.droop > 0.4
              ? -28 - rng() * 14
              : relH >= 0
                ? 10 + rng() * 24
                : -12 - rng() * 20,
          toneIdx,
          scale: lerp(0.68, 1.38, rng()),
        });
      }
    }

    emitInstancedCardBuckets(sb, `${p.species}_leaf_spray`, placements, {
      azimBuckets: m.azimBuckets,
      group: "foliage",
      makePoly: (s) => buildBroadleafCardPoly(effCardW, effCardLen, m.lobes, p.seed + s),
      thickness: clamp(effCardLen * 0.018, 0.012, 0.035),
      tones: sp.tones,
      roughness: p.species === "cherry" ? 0.68 : 0.78,
      pitchSpreadDeg: sp.droop > 0.4 ? 58 : 52,
    });

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 3. Palm Tree
// ---------------------------------------------------------------------------

const PALM_TONES = {
  tropical: [
    [0.12, 0.27, 0.09],
    [0.18, 0.37, 0.12],
    [0.25, 0.46, 0.15],
  ],
  sunlit: [
    [0.18, 0.33, 0.1],
    [0.26, 0.44, 0.14],
    [0.36, 0.54, 0.17],
  ],
  olive: [
    [0.14, 0.23, 0.11],
    [0.21, 0.32, 0.15],
    [0.29, 0.4, 0.19],
  ],
  weathered: [
    [0.24, 0.28, 0.12],
    [0.36, 0.38, 0.15],
    [0.48, 0.44, 0.18],
  ],
} as const satisfies Readonly<Record<string, readonly [Rgb, Rgb, Rgb]>>;

const palmParams = {
  height: {
    type: "number",
    default: 9.5,
    min: 2.5,
    max: 22,
    step: 0.25,
    unit: "m",
    description: "Total palm trunk height up to the crownshaft apex.",
  },
  trunkBaseRadius: {
    type: "number",
    default: 0.3,
    min: 0.14,
    max: 0.75,
    step: 0.02,
    unit: "m",
    description: "Trunk radius at the fibrous ground bulb.",
  },
  trunkTopRadius: {
    type: "number",
    default: 0.15,
    min: 0.08,
    max: 0.45,
    step: 0.01,
    unit: "m",
    description: "Slender upper trunk radius below the crownshaft.",
  },
  leanAngleDeg: {
    type: "number",
    default: 16,
    min: 0,
    max: 38,
    step: 1,
    unit: "deg",
    description: "Characteristic coastal sweeping trunk lean angle.",
  },
  curveShape: {
    type: "enum",
    default: "swept",
    options: ["swept", "s_curve", "straight", "windbent"] as const,
    description: "Trunk spine curvature profile.",
  },
  ringCount: {
    type: "integer",
    default: 22,
    min: 8,
    max: 40,
    description: "Number of annular leaf-scar ridges along the palm trunk.",
  },
  ringDepth: {
    type: "number",
    default: 0.032,
    min: 0.01,
    max: 0.08,
    step: 0.004,
    unit: "m",
    description: "Radial prominence of trunk bark scar rings.",
  },
  frondCount: {
    type: "integer",
    default: 13,
    min: 6,
    max: 20,
    description: "Total arching palm fronds arranged across crown tiers.",
  },
  frondLength: {
    type: "number",
    default: 3.4,
    min: 1.4,
    max: 6.5,
    step: 0.1,
    unit: "m",
    description: "Length of each arching frond from crownshaft to tip.",
  },
  frondWidth: {
    type: "number",
    default: 0.92,
    min: 0.35,
    max: 1.6,
    step: 0.05,
    unit: "m",
    description: "Maximum leaflet span width across the mid-frond.",
  },
  frondDroop: {
    type: "number",
    default: 0.62,
    min: 0.15,
    max: 1.2,
    step: 0.05,
    description: "Gravity droop arc strength along frond tips.",
  },
  leafletPairs: {
    type: "integer",
    default: 10,
    min: 4,
    max: 18,
    description: "Paired pinnate leaflets along each frond rachis.",
  },
  coconutCount: {
    type: "integer",
    default: 5,
    min: 0,
    max: 10,
    description: "Clustered coconuts nestled beneath the crownshaft.",
  },
  rootBulbSize: {
    type: "number",
    default: 0.32,
    min: 0,
    max: 0.7,
    step: 0.04,
    description: "Swollen fibrous basal root mound flare at z = 0.",
  },
  species: {
    type: "enum",
    default: "coconut",
    options: ["coconut", "date", "royal", "fan"] as const,
    description: "Palm morphology (feathered pinnate vs pleated fan fronds).",
  },
  frondTone: {
    type: "enum",
    default: "tropical",
    options: ["tropical", "sunlit", "olive", "weathered"] as const,
    description: "Frond foliage color palette preset.",
  },
  seed: {
    type: "integer",
    default: 303,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for natural frond staggering.",
  },
} as const;

type PalmParams = InferParams<typeof palmParams>;

interface PalmMetrics {
  readonly spec: DetailSpec;
  readonly topR: number;
  readonly effFrondLen: number;
  readonly trunkSegs: number;
  readonly trunkSt: number;
  readonly effFronds: number;
  readonly rachisSegs: number;
  readonly rachisSt: number;
  readonly effPairs: number;
  readonly leafletSegs: number;
  readonly leafletSt: number;
  readonly fanBlades: number;
}

function resolvePalmMetrics(p: PalmParams, detail: Detail): PalmMetrics {
  const spec = getDetailSpec(detail);
  const topR = Math.min(p.trunkBaseRadius * 0.88, p.trunkTopRadius);
  const effFrondLen = clamp(p.frondLength, p.height * 0.2, p.height * 0.68);
  const table: readonly {
    readonly trunkSegs: number;
    readonly trunkSt: number;
    readonly frondDelta: number;
    readonly rachisSegs: number;
    readonly rachisSt: number;
    readonly pairMult: number;
    readonly leafSegs: number;
    readonly leafSt: number;
    readonly fanBlades: number;
  }[] = [
    { trunkSegs: 10, trunkSt: 12, frondDelta: -3, rachisSegs: 8, rachisSt: 5, pairMult: 0.6, leafSegs: 8, leafSt: 2, fanBlades: 7 },
    { trunkSegs: 14, trunkSt: 20, frondDelta: -1, rachisSegs: 8, rachisSt: 7, pairMult: 0.88, leafSegs: 8, leafSt: 3, fanBlades: 9 },
    { trunkSegs: 20, trunkSt: 28, frondDelta: 0, rachisSegs: 10, rachisSt: 9, pairMult: 1.08, leafSegs: 8, leafSt: 3, fanBlades: 11 },
    { trunkSegs: 26, trunkSt: 38, frondDelta: 1, rachisSegs: 12, rachisSt: 12, pairMult: 1.25, leafSegs: 10, leafSt: 3, fanBlades: 13 },
    { trunkSegs: 32, trunkSt: 46, frondDelta: 2, rachisSegs: 14, rachisSt: 15, pairMult: 1.45, leafSegs: 12, leafSt: 3, fanBlades: 15 },
  ];
  const cfg = table[spec.tier - 1]!;
  const effFronds = Math.round(clamp(Math.round(p.frondCount * 1.3) + cfg.frondDelta, 6, 28));
  // Bound total leaflet count so maxed scripts remain compact under MAX_SCRIPT_BYTES.
  const pairBudget = Math.max(4, Math.floor(230 / effFronds));
  const effPairs = Math.round(
    clamp(p.leafletPairs * cfg.pairMult, 4, pairBudget),
  );
  return {
    spec,
    topR,
    effFrondLen,
    trunkSegs: cfg.trunkSegs,
    trunkSt: Math.max(cfg.trunkSt, Math.min(48, Math.round(p.ringCount * 1.4))),
    effFronds,
    rachisSegs: cfg.rachisSegs,
    rachisSt: cfg.rachisSt,
    effPairs,
    leafletSegs: cfg.leafSegs,
    leafletSt: cfg.leafSt,
    fanBlades: cfg.fanBlades,
  };
}

export const palmTreeTemplate = defineTemplate({
  id: "palm_tree",
  category: "nature",
  title: "Palm Tree",
  description:
    "Tropical palm tree with curved ringed trunk, swollen root bulb, fibrous crownshaft, arching rachis fronds, feathered V-folded leaflets (or pleated fan blades), and coconuts.",
  keywords: [
    "palm tree",
    "palm",
    "coconut",
    "date palm",
    "tropical tree",
    "beach tree",
    "palmetto",
    "frond",
    "coastal",
  ],
  unit: "m",
  params: palmParams,
  estimateTris: (p, detail) => {
    const m = resolvePalmMetrics(p, detail);
    let tris = triCountLoft(m.trunkSt, m.trunkSegs);
    tris += triCountLoft(4, m.trunkSegs); // crownshaft collar
    tris += m.effFronds * triCountLoft(m.rachisSt, m.rachisSegs);
    if (p.species === "fan") {
      tris += m.effFronds * m.fanBlades * triCountLoft(3, 8);
    } else {
      tris += m.effFronds * m.effPairs * 2 * triCountLoft(m.leafletSt, m.leafletSegs);
    }
    if (p.coconutCount > 0 && p.species !== "fan") {
      tris += p.coconutCount * triCountLoft(5, 10);
    }
    return tris;
  },
  generate: (p, detail) => {
    const m = resolvePalmMetrics(p, detail);
    const rng = mulberry32(p.seed);
    const sb = new ScriptBuilder(
      "m",
      detail,
      `palm_tree species=${p.species} h=${p.height}m seed=${p.seed}`,
    );

    const trunkColor: Rgb =
      p.species === "royal"
        ? [0.56, 0.54, 0.49]
        : p.species === "date"
          ? [0.3, 0.22, 0.16]
          : [0.37, 0.29, 0.21];
    const shaftMat = matteMat("palm_crownshaft", [0.22, 0.34, 0.13], 1, 0.78);
    const tones = PALM_TONES[p.frondTone];
    const leafMats = [
      matteMat("palm_frond_dark", tones[0], 1, 0.72),
      matteMat("palm_frond_mid", tones[1], 1, 0.7),
      matteMat("palm_frond_lit", tones[2], 1, 0.68),
    ] as const;

    const leanAz = rng() * Math.PI * 2;
    const leanMag = Math.sin(degToRad(p.leanAngleDeg)) * p.height * 0.68;

    const spineOffset = (t: number): Vec2 => {
      let disp = 0;
      if (p.curveShape === "swept") {
        disp = leanMag * Math.pow(t, 1.55);
      } else if (p.curveShape === "s_curve") {
        disp = leanMag * (0.75 * Math.pow(t, 1.2) - 0.38 * Math.sin(t * Math.PI * 1.4));
      } else if (p.curveShape === "windbent") {
        disp = leanMag * (Math.pow(t, 2.1) * 1.22);
      }
      return [Math.cos(leanAz) * disp, Math.sin(leanAz) * disp];
    };

    const trunkPts: Vec3[] = [];
    const trunkRads: number[] = [];
    for (let i = 0; i < m.trunkSt; i++) {
      const t = i / (m.trunkSt - 1);
      const [ox, oy] = spineOffset(t);
      const z = t * p.height;
      trunkPts.push([ox, oy, z]);
      const royalBulge = p.species === "royal" ? 1 + 0.18 * Math.sin(t * Math.PI) : 1;
      const bulb = 1 + p.rootBulbSize * 0.65 * Math.exp(-t * 10);
      const r = lerp(p.trunkBaseRadius, m.topR, Math.pow(t, 0.7)) * royalBulge * bulb;
      trunkRads.push(Math.max(0.06, r));
    }

    sb.setGroup("trunk");
    const trunk = buildWoodLoft(trunkPts, trunkRads, m.trunkSegs, {
      axis: "z",
      seed: p.seed,
      furrowDepth: p.species === "royal" ? 0.02 : 0.05,
      palmRings: p.species === "royal" ? Math.round(p.ringCount * 0.4) : p.ringCount,
      palmRingDepth: p.species === "royal" ? p.ringDepth * 0.6 : Math.min(0.08, p.ringDepth * 1.7),
      smoothAngle: 44,
    });
    sb.part("palm_trunk_bark", trunk.expr + barkVertexColor(trunkColor, p.seed), { mat: matteMat("palm_bark_vc", [1, 1, 1], 1, 0.91), tris: trunk.tris });

    // Crownshaft collar at apex anchoring all fronds cleanly.
    const crownBase = trunkPts[trunkPts.length - 1]!;
    const shaftH = clamp(p.height * 0.08, 0.38, 0.9);
    const shaftPts: Vec3[] = [
      [crownBase[0], crownBase[1], crownBase[2] - shaftH * 0.2],
      [crownBase[0], crownBase[1], crownBase[2] + shaftH * 0.25],
      [crownBase[0], crownBase[1], crownBase[2] + shaftH * 0.7],
      [crownBase[0], crownBase[1], crownBase[2] + shaftH],
    ];
    const shaftRads = [m.topR * 1.15, m.topR * 1.24, m.topR * 1.05, m.topR * 0.7];
    const shaft = buildWoodLoft(shaftPts, shaftRads, m.trunkSegs, {
      axis: "z",
      seed: p.seed + 13,
      smoothAngle: 48,
    });
    sb.part("palm_crownshaft", shaft.expr, {
      mat: shaftMat,
      parent: "palm_trunk_bark",
      tris: shaft.tris,
    });

    // Arching fronds radiating around the crownshaft in 3 staggered tiers.
    sb.setGroup("fronds");
    const anchorZ = crownBase[2] + shaftH * 0.65;
    const anchor: Vec3 = [crownBase[0], crownBase[1], anchorZ];
    const goldenAz = 2.39996323;

    for (let f = 0; f < m.effFronds; f++) {
      const tierFrac = m.effFronds > 1 ? f / (m.effFronds - 1) : 0.5; // 0 = upper young, 1 = lower drooping
      const az = f * goldenAz + (rng() - 0.5) * 0.22;
      const azDeg = (az * 180) / Math.PI;
      const fLen = m.effFrondLen * lerp(0.76, 1.08, Math.sin(clamp(tierFrac * 0.8 + 0.15, 0.15, 0.95) * Math.PI));
      const baseLift = lerp(0.72, 0.02, tierFrac); // upper fronds rise steeper, outer fronds droop
      const droopFactor = p.frondDroop * lerp(0.4, 1.75, Math.pow(tierFrac, 1.15));

      const rachisZAt = (u: number): number =>
        fLen * (u * baseLift - Math.pow(u, 1.95) * droopFactor * 0.85);

      const rPts: Vec3[] = [];
      const rRads: number[] = [];
      const rBase = clamp(m.topR * 0.24, 0.028, 0.068);
      for (let s = 0; s < m.rachisSt; s++) {
        const u = s / (m.rachisSt - 1);
        const lx = u * fLen;
        const lz = rachisZAt(u);
        const ly = Math.sin(u * Math.PI) * fLen * 0.03 * (f % 2 === 0 ? 1 : -1);
        rPts.push([lx, ly, lz]);
        rRads.push(Math.max(0.008, lerp(rBase, 0.01, Math.pow(u, 0.78))));
      }

      const rachis = buildWoodLoft(rPts, rRads, m.rachisSegs, {
        axis: "x",
        seed: p.seed + f * 29,
        smoothAngle: 46,
        rot: [0, 0, azDeg],
        at: anchor,
      });
      const frondTone = tierFrac < 0.3 ? leafMats[2] : tierFrac < 0.72 ? leafMats[1] : leafMats[0];
      sb.part(`palm_rachis_${f + 1}`, rachis.expr, {
        mat: frondTone,
        parent: "palm_crownshaft",
        tris: rachis.tris,
      });

      if (p.species === "fan") {
        // Pleated radiating fan segments emerging from outer tip of petiole.
        const hubX = fLen * 0.62;
        const hubZ = rachisZAt(0.62);
        const fanRadius = Math.max(0.55, fLen * 0.56);
        for (let b = 0; b < m.fanBlades; b++) {
          const ft = m.fanBlades > 1 ? b / (m.fanBlades - 1) : 0.5;
          const fanAngle = lerp(-1.18, 1.18, ft);
          const side = fanAngle >= 0 ? 1 : -1;
          const bLen = fanRadius * lerp(0.72, 1.0, Math.sin(clamp(ft * 0.9 + 0.05, 0.05, 0.95) * Math.PI));
          const pleatZ = (b % 2 === 0 ? 1 : -1) * 0.032;
          const bladeStations: LoftStation[] = [0, 0.55, 1.0].map((u) => {
            const bx = hubX + Math.cos(fanAngle) * bLen * u;
            const by = Math.sin(fanAngle) * bLen * u;
            const bz = hubZ + pleatZ * u - Math.pow(u, 1.8) * bLen * 0.24;
            const halfW = lerp(0.035, Math.max(0.088, fanRadius * 2.25 / m.fanBlades), u * 0.8) * (1 - 0.58 * Math.pow(u, 3));
            const halfT = Math.max(0.004, lerp(0.012, 0.005, u));
            return {
              pos: Math.abs(Math.sin(fanAngle)) > 0.55 ? by : bx,
              profile: vBladeProfile2d(
                halfW,
                halfT,
                side * 0.012,
                8,
                Math.abs(Math.sin(fanAngle)) > 0.55 ? bx : by,
                bz,
                0,
                1,
              ),
            };
          });
          // Ensure strictly ascending station order for left-side fan blades.
          bladeStations.sort((a, bSt) => a.pos - bSt.pos);
          if (bladeStations[1]!.pos <= bladeStations[0]!.pos + 0.004) {
            bladeStations[1] = { pos: bladeStations[0]!.pos + 0.005, profile: bladeStations[1]!.profile };
          }
          if (bladeStations[2]!.pos <= bladeStations[1]!.pos + 0.004) {
            bladeStations[2] = { pos: bladeStations[1]!.pos + 0.005, profile: bladeStations[2]!.profile };
          }
          const axis: Axis = Math.abs(Math.sin(fanAngle)) > 0.55 ? "y" : "x";
          const bladeExpr = loftRaw(bladeStations, axis, {
            count: 8,
            smoothAngle: 32,
            rot: [0, 0, azDeg],
            at: anchor,
          });
          sb.part(`palm_fan_blade_${f + 1}_${b + 1}`, bladeExpr, {
            mat: b % 2 === 0 ? frondTone : leafMats[2],
            parent: `palm_rachis_${f + 1}`,
            tris: triCountLoft(3, 8),
          });
        }
      } else {
        // Feathered pinnate V-folded lanceolate leaflets paired along rachis.
        const maxLeafHalfW = clamp(
          Math.max(p.frondWidth * 0.09, fLen * 0.78 / Math.max(1, m.effPairs) * 0.62),
          0.035,
          p.frondWidth * 0.2,
        );
        for (let pair = 0; pair < m.effPairs; pair++) {
          const u = lerp(0.18, 0.96, pair / Math.max(1, m.effPairs - 1));
          const px = u * fLen;
          const pz = rachisZAt(u);
          const spanEnv = Math.sin(clamp((u - 0.08) / 0.95, 0.08, 0.96) * Math.PI);
          const leafLen =
            Math.max(0.24, Math.min(p.frondWidth * 1.25, fLen * 0.5) * Math.pow(spanEnv, 0.72)) *
            lerp(0.9, 1.1, rng());
          const fwdSweep = leafLen * lerp(0.28, 0.62, u);
          const dySpan = leafLen * 0.86;
          const zRise = leafLen * lerp(0.18, 0.06, tierFrac);
          const zDrop = leafLen * lerp(0.26, 0.68, tierFrac * 0.65 + u * 0.35);

          for (const side of [-1, 1] as const) {
            const stations: LoftStation[] = [];
            for (let k = 0; k < m.leafletSt; k++) {
              const t = m.leafletSt > 1 ? k / (m.leafletSt - 1) : 0;
              const ly = side * lerp(0.015, dySpan, t);
              const lx = px + fwdSweep * Math.pow(t, 1.15);
              const lz = pz + zRise * Math.sin(t * Math.PI * 0.72) - zDrop * Math.pow(t, 1.85);
              const widthEnv = t === 0 ? 0.42 : t === 1 ? 0.06 : 1.0;
              const hw = Math.max(0.008, maxLeafHalfW * Math.pow(spanEnv, 0.65) * widthEnv);
              const ht = Math.max(0.004, lerp(0.009, 0.004, t));
              const profile = vBladeProfile2d(hw, ht, -0.008 * widthEnv, m.leafletSegs, lx, lz, side * 0.22);
              stations.push({ pos: ly, profile });
            }
            stations.sort((a, bSt) => a.pos - bSt.pos);
            for (let k = 1; k < stations.length; k++) {
              if (stations[k]!.pos <= stations[k - 1]!.pos + 0.004) {
                stations[k] = {
                  pos: stations[k - 1]!.pos + 0.005,
                  profile: stations[k]!.profile,
                };
              }
            }
            const expr = loftRaw(stations, "y", {
              count: m.leafletSegs,
              smoothAngle: 28,
              rot: [0, 0, azDeg],
              at: anchor,
            });
            sb.part(
              `palm_frond_leaf_${f + 1}_${pair + 1}_${side > 0 ? "r" : "l"}`,
              expr,
              {
                mat: (pair + f) % 3 === 0 ? leafMats[2] : frondTone,
                parent: `palm_rachis_${f + 1}`,
                tris: triCountLoft(m.leafletSt, m.leafletSegs),
              },
            );
          }
        }
      }
    }

    // Clustered coconuts tucked beneath the lower fronds around the crownshaft.
    if (p.coconutCount > 0 && p.species !== "fan") {
      sb.setGroup("coconuts");
      const cocoMat = matteMat("coconut_husk", [0.28, 0.21, 0.1], 1, 0.85);
      const cocoR = clamp(p.height * 0.028, 0.14, 0.28);
      const cocoH = cocoR * 2.2;
      const clusterZ = crownBase[2] - shaftH * 0.02;
      for (let c = 0; c < p.coconutCount; c++) {
        const ca = (c * Math.PI * 2) / p.coconutCount + rng() * 0.25;
        const cr = m.topR * 1.15 + cocoR * 0.48;
        const cz = clusterZ - (c % 2) * cocoR * 0.85;
        const cStations: LoftStation[] = [0, 0.25, 0.55, 0.82, 1].map((t) => {
          const rr = Math.max(0.015, cocoR * Math.sin(clamp(t * 0.8 + 0.1, 0.1, 0.94) * Math.PI));
          return {
            pos: -t * cocoH,
            profile: Array.from({ length: 10 }, (_, j) => {
              const a = (j * Math.PI * 2) / 10;
              return [rr * Math.cos(a), rr * Math.sin(a)] as const;
            }),
          };
        });
        const expr = loftRaw(cStations, "z", {
          count: 10,
          smoothAngle: 52,
          at: [crownBase[0] + Math.cos(ca) * cr, crownBase[1] + Math.sin(ca) * cr, cz],
        });
        sb.part(`coconut_${c + 1}`, expr, {
          mat: cocoMat,
          parent: "palm_crownshaft",
          tris: triCountLoft(5, 10),
        });
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 4. Bush / Shrub
// ---------------------------------------------------------------------------

const BUSH_TONES = {
  boxwood: [
    [0.09, 0.2, 0.08],
    [0.14, 0.29, 0.11],
    [0.2, 0.37, 0.14],
  ],
  woodland: [
    [0.1, 0.21, 0.08],
    [0.16, 0.32, 0.11],
    [0.23, 0.4, 0.14],
  ],
  sage: [
    [0.19, 0.27, 0.18],
    [0.28, 0.38, 0.26],
    [0.37, 0.47, 0.34],
  ],
  autumn: [
    [0.34, 0.15, 0.06],
    [0.54, 0.25, 0.09],
    [0.72, 0.38, 0.12],
  ],
  dark_ivy: [
    [0.06, 0.14, 0.06],
    [0.1, 0.21, 0.09],
    [0.15, 0.28, 0.11],
  ],
} as const satisfies Readonly<Record<string, readonly [Rgb, Rgb, Rgb]>>;

const ACCENT_COLORS = {
  pink: [0.86, 0.42, 0.56],
  red: [0.76, 0.11, 0.14],
  yellow: [0.92, 0.74, 0.14],
  white: [0.93, 0.91, 0.87],
  purple: [0.5, 0.24, 0.66],
} as const satisfies Readonly<Record<string, Rgb>>;

const bushParams = {
  width: {
    type: "number",
    default: 1.7,
    min: 0.5,
    max: 4.5,
    step: 0.1,
    unit: "m",
    description: "Overall bush width along the X axis.",
  },
  depth: {
    type: "number",
    default: 1.45,
    min: 0.4,
    max: 4.5,
    step: 0.1,
    unit: "m",
    description: "Overall bush depth along the Y axis.",
  },
  height: {
    type: "number",
    default: 1.15,
    min: 0.35,
    max: 3.0,
    step: 0.05,
    unit: "m",
    description: "Maximum foliage crown height above z = 0.",
  },
  style: {
    type: "enum",
    default: "wild",
    options: ["wild", "rounded", "hedge", "spreading", "flowering"] as const,
    description: "Growth habit shaping internal stems and outer leaf-card envelope.",
  },
  stemCount: {
    type: "integer",
    default: 7,
    min: 3,
    max: 14,
    description: "Number of woody base stems emerging from the root crown.",
  },
  branchLevels: {
    type: "integer",
    default: 2,
    min: 1,
    max: 3,
    description: "Forking depth of internal woody shrub twigs.",
  },
  leafCardCount: {
    type: "integer",
    default: 72,
    min: 20,
    max: 180,
    description: "Base number of angled lobed foliage spray cards forming the crown.",
  },
  leafSize: {
    type: "number",
    default: 0.26,
    min: 0.1,
    max: 0.5,
    step: 0.02,
    unit: "m",
    description: "Length of individual lobed leaf-spray cards.",
  },
  density: {
    type: "number",
    default: 1.0,
    min: 0.4,
    max: 1.8,
    step: 0.05,
    description: "Leaf-card density multiplier across detail tiers.",
  },
  asymmetry: {
    type: "number",
    default: 0.35,
    min: 0,
    max: 0.8,
    step: 0.04,
    description: "Irregular organic lobe offset breaking symmetry.",
  },
  baseTaper: {
    type: "number",
    default: 0.62,
    min: 0.35,
    max: 0.95,
    step: 0.02,
    description: "Width ratio of stem bases relative to upper leafy crown.",
  },
  foliageTone: {
    type: "enum",
    default: "woodland",
    options: ["boxwood", "woodland", "sage", "autumn", "dark_ivy"] as const,
    description: "Shrub leaf color palette preset.",
  },
  showBerriesOrFlowers: {
    type: "boolean",
    default: false,
    description: "Scatter blossoms or berry clusters along outer leaf tips.",
  },
  accentColor: {
    type: "enum",
    default: "pink",
    options: ["pink", "red", "yellow", "white", "purple"] as const,
    description: "Blossom/berry accent color when blooms are enabled.",
  },
  groundHugging: {
    type: "number",
    default: 0.35,
    min: 0,
    max: 1.0,
    step: 0.05,
    description: "How low outer leaf cards skirt toward ground level.",
  },
  seed: {
    type: "integer",
    default: 404,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for stems and foliage scatter.",
  },
} as const;

type BushParams = InferParams<typeof bushParams>;

interface BushMetrics {
  readonly spec: DetailSpec;
  readonly effH: number;
  readonly effLeaf: number;
  readonly stems: number;
  readonly stemSegs: number;
  readonly totalCards: number;
  readonly lobes: 3 | 5 | 7;
  readonly polyVerts: number;
  readonly azimBuckets: number;
  readonly showAccents: boolean;
  readonly accentCount: number;
}

function resolveBushMetrics(p: BushParams, detail: Detail): BushMetrics {
  const spec = getDetailSpec(detail);
  const effH = p.style === "spreading" ? p.height * 0.72 : p.height;
  const effLeaf = clamp(
    Math.min(p.leafSize * 0.52, Math.min(p.width, effH) * 0.25),
    0.065,
    0.3,
  );
  const table: readonly {
    readonly stemSegs: number;
    readonly stemMult: number;
    readonly cardMult: number;
    readonly lobes: 3 | 5 | 7;
    readonly azim: number;
  }[] = [
    { stemSegs: 8, stemMult: 0.65, cardMult: 0.48, lobes: 3, azim: 8 },
    { stemSegs: 8, stemMult: 0.9, cardMult: 0.85, lobes: 5, azim: 10 },
    { stemSegs: 10, stemMult: 1.05, cardMult: 1.25, lobes: 5, azim: 12 },
    { stemSegs: 12, stemMult: 1.2, cardMult: 1.75, lobes: 7, azim: 16 },
    { stemSegs: 14, stemMult: 1.35, cardMult: 2.3, lobes: 7, azim: 18 },
  ];
  const cfg = table[spec.tier - 1]!;
  const stems = Math.round(clamp(p.stemCount * cfg.stemMult, 3, 18));
  const totalCards = Math.round(clamp(p.leafCardCount * p.density * cfg.cardMult * 3.2, 24, 1500));
  const pairs = cfg.lobes === 3 ? 2 : cfg.lobes === 5 ? 3 : 4;
  const polyVerts = pairs * 4 - 2;
  const showAccents = (p.showBerriesOrFlowers || p.style === "flowering") && spec.showSecondary;
  const accentCount = showAccents ? Math.round(clamp(totalCards * 0.06, 4, 48)) : 0;
  return {
    spec,
    effH,
    effLeaf,
    stems,
    stemSegs: cfg.stemSegs,
    totalCards,
    lobes: cfg.lobes,
    polyVerts,
    azimBuckets: cfg.azim,
    showAccents,
    accentCount,
  };
}

export const bushTemplate = defineTemplate({
  id: "bush",
  category: "nature",
  title: "Bush / Shrub",
  description:
    "Multi-stemmed woody shrub with forked internal branches and dense angled layers of scalloped leaf-spray cards, plus optional blossoms or berries.",
  keywords: [
    "bush",
    "shrub",
    "hedge",
    "bramble",
    "foliage",
    "undergrowth",
    "garden plant",
    "boxwood",
    "berry bush",
    "flora",
  ],
  unit: "m",
  params: bushParams,
  estimateTris: (p, detail) => {
    const m = resolveBushMetrics(p, detail);
    let tris = m.stems * triCountLoft(4, m.stemSegs);
    if (p.branchLevels >= 2 && m.spec.showSecondary) {
      tris += m.stems * 2 * triCountLoft(3, 8);
    }
    tris += estimateCardBucketsTris(m.totalCards, m.polyVerts);
    if (m.showAccents) {
      tris += m.accentCount * triCountExtrude(10);
    }
    return tris;
  },
  generate: (p, detail) => {
    const m = resolveBushMetrics(p, detail);
    const rng = mulberry32(p.seed);
    const sb = new ScriptBuilder(
      "m",
      detail,
      `bush style=${p.style} w=${p.width}m h=${m.effH.toFixed(2)}m seed=${p.seed}`,
    );

    const barkMat = matteMat("shrub_bark", [0.24, 0.17, 0.12], 1, 0.92);
    const tones = BUSH_TONES[p.foliageTone];
    const rx = p.width * 0.5;
    const ry = p.depth * 0.5;
    const minCrownZ = lerp(m.effH * 0.24, m.effH * 0.06, p.groundHugging);

    // Internal woody root-crown stems branching outward from z = 0.
    sb.setGroup("stems");
    const stemTips: Vec3[] = [];
    for (let s = 0; s < m.stems; s++) {
      const a = (s * Math.PI * 2) / m.stems + (rng() - 0.5) * 0.35;
      const baseR = lerp(0.02, Math.min(rx, ry) * 0.22 * p.baseTaper, rng());
      const p0: Vec3 = [Math.cos(a) * baseR, Math.sin(a) * baseR, 0];
      const reachX = Math.cos(a) * rx * lerp(0.45, 0.72, rng()) * (p.style === "hedge" ? 0.78 : 1);
      const reachY = Math.sin(a) * ry * lerp(0.45, 0.72, rng()) * (p.style === "hedge" ? 0.78 : 1);
      const topZ = m.effH * lerp(0.55, 0.85, rng());
      const p1: Vec3 = [reachX * 0.32, reachY * 0.32, topZ * 0.32];
      const p2: Vec3 = [reachX * 0.72, reachY * 0.72, topZ * 0.68];
      const p3: Vec3 = [reachX, reachY, topZ];
      const r0 = clamp(Math.min(rx, ry) * 0.026, 0.012, 0.032);
      const stem = buildWoodLoft(
        [p0, p1, p2, p3],
        [r0, r0 * 0.76, r0 * 0.52, Math.max(0.01, r0 * 0.32)],
        m.stemSegs,
        { axis: dominantAxis(p0, p3), seed: p.seed + s * 17, furrowDepth: 0.05 },
      );
      sb.part(`shrub_stem_bark_${s + 1}`, stem.expr, {
        mat: barkMat,
        tris: stem.tris,
      });
      stemTips.push(p3);

      if (p.branchLevels >= 2 && m.spec.showSecondary) {
        for (const side of [-1, 1] as const) {
          const ba = a + side * lerp(0.45, 0.85, rng());
          const subEnd: Vec3 = [
            p2[0] + Math.cos(ba) * rx * 0.22,
            p2[1] + Math.sin(ba) * ry * 0.22,
            Math.min(m.effH * 0.9, p2[2] + m.effH * lerp(0.08, 0.26, rng())),
          ];
          const subMid: Vec3 = [
            lerp(p2[0], subEnd[0], 0.5),
            lerp(p2[1], subEnd[1], 0.5),
            lerp(p2[2], subEnd[2], 0.55),
          ];
          const sub = buildWoodLoft(
            [p2, subMid, subEnd],
            [r0 * 0.48, r0 * 0.32, 0.01],
            8,
            { axis: dominantAxis(p2, subEnd), seed: p.seed + s * 43 + side },
          );
          sb.part(`shrub_twig_bark_${s + 1}_${side > 0 ? "r" : "l"}`, sub.expr, {
            mat: barkMat,
            parent: `shrub_stem_bark_${s + 1}`,
            tris: sub.tris,
          });
          stemTips.push(subEnd);
        }
      }
    }

    // Layered scalloped leaf-spray cards sculpted to the chosen shrub style.
    const placements: CardPlacement[] = [];
    const accentCoords: Vec3[] = [];
    const golden = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < m.totalCards; i++) {
      const u = (i + 0.5) / m.totalCards;
      let px = 0;
      let py = 0;
      let pz = 0;
      let shellT = 0.85;

      if (p.style === "hedge") {
        // Trimmed organic cuboid profile made of overlapping dense leaf cards.
        const theta = i * golden;
        const rawX = Math.cos(theta);
        const rawY = Math.sin(theta);
        const maxC = Math.max(Math.abs(rawX), Math.abs(rawY), 0.001);
        const sqX = rawX / maxC;
        const sqY = rawY / maxC;
        const hNorm = u;
        if (hNorm > 0.78) {
          const fill = Math.pow(rng(), 0.5);
          px = (rng() * 2 - 1) * rx * 0.9 * fill;
          py = (rng() * 2 - 1) * ry * 0.9 * fill;
          pz = m.effH * lerp(0.84, 0.96, rng());
          shellT = 1.0;
        } else {
          const rFill = lerp(0.66, 0.98, rng());
          px = sqX * rx * rFill;
          py = sqY * ry * rFill;
          pz = lerp(minCrownZ, m.effH * 0.9, hNorm / 0.78);
          shellT = rFill;
        }
      } else {
        // Rounded/wild/spreading lobe envelope biased around branch tips.
        const anchor = stemTips[i % stemTips.length]!;
        const ySphere = 1 - u * 1.92;
        const radAtY = Math.sqrt(Math.max(0.05, 1 - ySphere * ySphere));
        const theta = i * golden;
        const lobeMod =
          p.style === "rounded"
            ? 1 + (rng() - 0.5) * 0.14
            : 1 + p.asymmetry * 0.35 * Math.sin(theta * 3 + p.seed) + (rng() - 0.5) * 0.24;
        shellT = lerp(0.58, 1.02, rng());
        const envX = Math.cos(theta) * radAtY * rx * lobeMod * shellT;
        const envY = Math.sin(theta) * radAtY * ry * lobeMod * shellT;
        const envZ = lerp(minCrownZ, m.effH * 0.95, clamp((ySphere + 1) * 0.5, 0, 1));
        const anchorWeight = p.style === "rounded" ? 0.15 : 0.32;
        px = lerp(envX, anchor[0] * 1.15, anchorWeight);
        py = lerp(envY, anchor[1] * 1.15, anchorWeight);
        pz = Math.max(minCrownZ * 0.9, lerp(envZ, anchor[2], anchorWeight * 0.7));
      }

      const yawDeg = (Math.atan2(py, px) * 180) / Math.PI - 90 + (rng() - 0.5) * 48;
      const hFrac = clamp(pz / Math.max(0.2, m.effH), 0, 1);
      const toneIdx: 0 | 1 | 2 =
        shellT < 0.72 || hFrac < 0.3 ? 0 : hFrac < 0.68 ? 1 : 2;
      placements.push({
        pos: [px, py, pz],
        yawDeg,
        pitchDeg: lerp(-24, 34, hFrac) + (rng() - 0.5) * 16,
        toneIdx,
        scale: lerp(0.7, 1.35, rng()),
      });

      if (m.showAccents && accentCoords.length < m.accentCount && shellT > 0.76 && hFrac > 0.22 && i % Math.max(2, Math.floor(m.totalCards / Math.max(1, m.accentCount * 2.2))) === 1) {
        accentCoords.push([px * 1.05, py * 1.05, pz + 0.025]);
      }
    }

    emitInstancedCardBuckets(sb, "bush_leaf_spray", placements, {
      azimBuckets: m.azimBuckets,
      group: "foliage",
      makePoly: (s) =>
        buildBroadleafCardPoly(m.effLeaf * 0.88, m.effLeaf, m.lobes, p.seed + s),
      thickness: clamp(m.effLeaf * 0.025, 0.012, 0.018),
      tones,
      roughness: 0.79,
      pitchSpreadDeg: 58,
    });

    // Optional 5-petal faceted blossom rosettes scattered on outer shrub tips.
    if (m.showAccents && accentCoords.length > 0) {
      sb.setGroup("blooms");
      const bloomR = clamp(m.effLeaf * 0.24, 0.022, 0.055);
      const starPts: Vec2[] = [];
      for (let k = 0; k < 10; k++) {
        const a = (k * Math.PI * 2) / 10;
        const rr = k % 2 === 0 ? bloomR : bloomR * 0.48;
        starPts.push([rr * Math.cos(a), rr * Math.sin(a)]);
      }
      const bloomExpr = extrudeProfile(starPts, -0.012, 0.012, {
        plane: "xy",
        smoothAngle: 0,
        rot: [28, 0, 15],
      });
      const bloomMat = matteMat(`petal_${p.accentColor}`, ACCENT_COLORS[p.accentColor], 1, 0.58);
      const proto = sb.temp("shrub_blossom_proto", bloomExpr, bloomMat);
      sb.inst(proto, accentCoords, {
        group: "blooms",
        trisPerInst: triCountExtrude(10),
      });
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 5. Eroded Rock
// ---------------------------------------------------------------------------

const rockParams = {
  width: {
    type: "number",
    default: 1.65,
    min: 0.25,
    max: 8.0,
    step: 0.05,
    unit: "m",
    description: "Overall rock width along X.",
  },
  depth: {
    type: "number",
    default: 1.3,
    min: 0.25,
    max: 8.0,
    step: 0.05,
    unit: "m",
    description: "Overall rock depth along Y.",
  },
  height: {
    type: "number",
    default: 0.98,
    min: 0.2,
    max: 6.0,
    step: 0.05,
    unit: "m",
    description: "Rock crest height above z = 0.",
  },
  rockType: {
    type: "enum",
    default: "granite",
    options: ["granite", "basalt", "sandstone", "limestone", "slate", "volcanic"] as const,
    description: "Geological mineral type controlling color, facet crispness, and shading.",
  },
  facetCount: {
    type: "integer",
    default: 9,
    min: 5,
    max: 16,
    description: "Number of primary fracture cleavage planes shaping the rock.",
  },
  chamferWidth: {
    type: "number",
    default: 0.09,
    min: 0,
    max: 0.28,
    step: 0.01,
    description: "Beveled ridge chamfer ratio between intersecting rock facets.",
  },
  erosion: {
    type: "number",
    default: 0.14,
    min: 0,
    max: 0.45,
    step: 0.02,
    description: "Weathering micro-chipping relief amplitude across rock faces.",
  },
  angularity: {
    type: "number",
    default: 0.72,
    min: 0.2,
    max: 1.0,
    step: 0.04,
    description: "Sharpness of planar cleavage breaks vs weathered slopes.",
  },
  strataCount: {
    type: "integer",
    default: 0,
    min: 0,
    max: 10,
    description: "Horizontal sedimentary bedding ledges cut across elevation.",
  },
  strataDepth: {
    type: "number",
    default: 0.06,
    min: 0,
    max: 0.18,
    step: 0.01,
    description: "Projection amplitude of horizontal strata steps.",
  },
  flattenTop: {
    type: "number",
    default: 0.45,
    min: 0,
    max: 0.95,
    step: 0.05,
    description: "Upper cleavage table flatness ratio.",
  },
  flattenBottom: {
    type: "number",
    default: 0.85,
    min: 0.2,
    max: 1.0,
    step: 0.05,
    description: "Ground footprint flatness seating the rock on z = 0.",
  },
  tiltDeg: {
    type: "number",
    default: 6,
    min: 0,
    max: 24,
    step: 1,
    unit: "deg",
    description: "Subtle natural strike-dip shear lean angle.",
  },
  overhang: {
    type: "number",
    default: 0.08,
    min: 0,
    max: 0.35,
    step: 0.02,
    description: "Undercut inclination on fractured rock flanks.",
  },
  mossAmount: {
    type: "number",
    default: 0.15,
    min: 0,
    max: 1.0,
    step: 0.05,
    description: "Coverage thickness of top-facing damp woodland moss cap.",
  },
  chipCount: {
    type: "integer",
    default: 2,
    min: 0,
    max: 6,
    description: "Small fractured angular talus shards resting beside the base.",
  },
  seed: {
    type: "integer",
    default: 505,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for fracture plane layout.",
  },
} as const;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function resolveRockLod(detail: Detail): {
  readonly spec: DetailSpec;
  readonly segs: number;
  readonly stations: number;
} {
  const spec = getDetailSpec(detail);
  const segsTable = [12, 20, 32, 44, 56] as const;
  const stTable = [7, 11, 16, 22, 28] as const;
  return {
    spec,
    segs: segsTable[spec.tier - 1]!,
    stations: stTable[spec.tier - 1]!,
  };
}

export const rockTemplate = defineTemplate({
  id: "rock",
  category: "nature",
  title: "Eroded Rock",
  description:
    "Photoscanned CC0 rock mass (Poly Haven boulder_01 / rock_07) with mineral strata, weathered crest moss, and talus scree shards.",
  keywords: [
    "rock",
    "stone",
    "boulder",
    "crag",
    "granite",
    "basalt",
    "sandstone",
    "limestone",
    "slate",
    "mineral",
    "pebble",
  ],
  unit: "m",
  params: rockParams,
  estimateTris: (p, detail) => {
    const lod = getScannedRockLod(detail);
    return lod.estTris + (p.chipCount > 0 && lod.showExtras ? Math.min(6, p.chipCount) * 800 : 0);
  },
  generate: (p, detail) => buildScannedRock(p, detail),
});

// ---------------------------------------------------------------------------
// 6. Boulder Cluster
// ---------------------------------------------------------------------------

const boulderClusterParams = {
  spreadRadius: {
    type: "number",
    default: 3.4,
    min: 0.8,
    max: 12.0,
    step: 0.2,
    unit: "m",
    description: "Footprint radius across which clustered boulders nestle.",
  },
  boulderCount: {
    type: "integer",
    default: 5,
    min: 2,
    max: 10,
    description: "Total count of hero and secondary faceted boulders.",
  },
  heroHeight: {
    type: "number",
    default: 2.1,
    min: 0.6,
    max: 6.0,
    step: 0.1,
    unit: "m",
    description: "Height of the dominant anchor boulder.",
  },
  heroWidth: {
    type: "number",
    default: 2.6,
    min: 0.7,
    max: 7.5,
    step: 0.1,
    unit: "m",
    description: "Base span width of the dominant anchor boulder.",
  },
  sizeFalloff: {
    type: "number",
    default: 0.58,
    min: 0.25,
    max: 0.85,
    step: 0.02,
    description: "Scale ratio of secondary boulders relative to the hero rock.",
  },
  rockType: {
    type: "enum",
    default: "granite",
    options: ["granite", "basalt", "sandstone", "limestone", "slate", "mossy_granite"] as const,
    description: "Shared geological mineral class across the outcrop.",
  },
  facetCount: {
    type: "integer",
    default: 8,
    min: 5,
    max: 14,
    description: "Primary fracture cleavage plane count per boulder.",
  },
  chamferWidth: {
    type: "number",
    default: 0.08,
    min: 0,
    max: 0.24,
    step: 0.01,
    description: "Edge chamfer bevel width separating planar facets.",
  },
  erosion: {
    type: "number",
    default: 0.14,
    min: 0,
    max: 0.42,
    step: 0.02,
    description: "Surface weathering chipping amplitude.",
  },
  angularity: {
    type: "number",
    default: 0.7,
    min: 0.2,
    max: 1.0,
    step: 0.04,
    description: "Crispness of fractured planar breaks.",
  },
  buryDepthRatio: {
    type: "number",
    default: 0.08,
    min: 0,
    max: 0.28,
    step: 0.02,
    description: "Lower flank flare ratio giving a firmly ground-embedded look.",
  },
  packingTightness: {
    type: "number",
    default: 0.68,
    min: 0.2,
    max: 1.0,
    step: 0.04,
    description: "How closely secondary boulders huddle against the hero mass.",
  },
  pebbleCount: {
    type: "integer",
    default: 10,
    min: 0,
    max: 24,
    description: "Base angular scree pebbles scattered in cluster seams.",
  },
  mossAmount: {
    type: "number",
    default: 0.22,
    min: 0,
    max: 1.0,
    step: 0.05,
    description: "Crest moss coverage thickness on primary boulders.",
  },
  elongation: {
    type: "number",
    default: 1.15,
    min: 0.6,
    max: 1.8,
    step: 0.05,
    description: "Horizontal aspect stretch along each boulder's strike axis.",
  },
  verticality: {
    type: "number",
    default: 0.9,
    min: 0.4,
    max: 1.6,
    step: 0.05,
    description: "Height bias shifting between sprawling slabs and tall outcrops.",
  },
  seed: {
    type: "integer",
    default: 606,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for boulder layout and cleavage planes.",
  },
} as const;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function resolveBoulderLod(detail: Detail): {
  readonly spec: DetailSpec;
  readonly segs: number;
  readonly stations: number;
  readonly pebbleMult: number;
} {
  const spec = getDetailSpec(detail);
  const segs = ([10, 16, 26, 34, 44] as const)[spec.tier - 1]!;
  const stations = ([6, 10, 14, 19, 24] as const)[spec.tier - 1]!;
  const pebbleMult = ([0, 0.6, 1.0, 1.35, 1.7] as const)[spec.tier - 1]!;
  return { spec, segs, stations, pebbleMult };
}

export const boulderClusterTemplate = defineTemplate({
  id: "boulder_cluster",
  category: "nature",
  title: "Boulder Cluster",
  description:
    "Natural outcrop grouping of interlocking Poly Haven CC0 photoscanned boulders with crevice scree pebbles and crest moss.",
  keywords: [
    "boulder cluster",
    "boulders",
    "rock pile",
    "rock formation",
    "cairn",
    "outcrop",
    "scree",
    "talus",
    "rocks",
    "stones",
  ],
  unit: "m",
  params: boulderClusterParams,
  estimateTris: (p, detail) => {
    const lod = getScannedClusterLod(detail);
    return clamp(Math.round(p.boulderCount), 2, 12) * lod.estTris + (lod.showExtras ? 2400 : 0);
  },
  generate: (p, detail) => buildScannedBoulderCluster(p, detail),
});

// ---------------------------------------------------------------------------
// 7. Cliff Face
// ---------------------------------------------------------------------------

const cliffParams = {
  width: {
    type: "number",
    default: 12.0,
    min: 3.0,
    max: 30.0,
    step: 0.5,
    unit: "m",
    description: "Total horizontal span of the cliff escarpment along X.",
  },
  depth: {
    type: "number",
    default: 5.5,
    min: 1.5,
    max: 16.0,
    step: 0.25,
    unit: "m",
    description: "Front-to-back structural thickness of the cliff wall along Y.",
  },
  height: {
    type: "number",
    default: 9.5,
    min: 2.5,
    max: 24.0,
    step: 0.5,
    unit: "m",
    description: "Maximum rim crest height above z = 0.",
  },
  rockType: {
    type: "enum",
    default: "sandstone",
    options: ["limestone", "sandstone", "basalt", "granite", "slate"] as const,
    description: "Rock formation geology (basalt builds hexagonal columns).",
  },
  columnCount: {
    type: "integer",
    default: 6,
    min: 3,
    max: 12,
    description: "Interlocking vertical rock buttresses projecting along the face.",
  },
  strataLayers: {
    type: "integer",
    default: 7,
    min: 2,
    max: 14,
    description: "Horizontal sedimentary bedding ledges across cliff height.",
  },
  ledgeDepth: {
    type: "number",
    default: 0.48,
    min: 0.05,
    max: 1.4,
    step: 0.04,
    unit: "m",
    description: "Stepped overhang projection of horizontal strata bands.",
  },
  overhang: {
    type: "number",
    default: 0.14,
    min: -0.35,
    max: 0.45,
    step: 0.02,
    description: "Negative values step back into a slope; positive values overhang.",
  },
  chamferWidth: {
    type: "number",
    default: 0.12,
    min: 0.02,
    max: 0.35,
    step: 0.01,
    description: "Chamfered ridge bevel width along vertical buttress cracks.",
  },
  erosion: {
    type: "number",
    default: 0.16,
    min: 0,
    max: 0.45,
    step: 0.02,
    description: "Weathered face irregularity and chipped fissure edges.",
  },
  buttressRelief: {
    type: "number",
    default: 0.62,
    min: 0.1,
    max: 1.0,
    step: 0.04,
    description: "Forward projection depth of vertical rock pillars relative to wall.",
  },
  ridgeProfile: {
    type: "enum",
    default: "plateau",
    options: ["plateau", "sloped", "jagged", "stepped"] as const,
    description: "Upper silhouette shape across the cliff rim.",
  },
  talusCount: {
    type: "integer",
    default: 7,
    min: 0,
    max: 16,
    description: "Base fallen angular scree boulders accumulated at the cliff toe.",
  },
  talusSpread: {
    type: "number",
    default: 1.4,
    min: 0.3,
    max: 3.5,
    step: 0.1,
    unit: "m",
    description: "Outward distance covered by fallen talus rocks along -Y.",
  },
  mossTop: {
    type: "number",
    default: 0.35,
    min: 0,
    max: 1.0,
    step: 0.05,
    description: "Grass/moss turf cap thickness sitting on upper cliff crest.",
  },
  crackIntensity: {
    type: "number",
    default: 0.5,
    min: 0,
    max: 1.0,
    step: 0.05,
    description: "Gap depth and offset staggering between vertical buttresses.",
  },
  seed: {
    type: "integer",
    default: 707,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for strata ledges, pillars, and scree.",
  },
} as const;

type CliffParams = InferParams<typeof cliffParams>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function resolveCliffLod(detail: Detail): {
  readonly spec: DetailSpec;
  readonly segs: number;
  readonly stations: number;
  readonly talusMult: number;
} {
  const spec = getDetailSpec(detail);
  const segs = ([10, 16, 22, 30, 40] as const)[spec.tier - 1]!;
  const stations = ([7, 11, 16, 22, 28] as const)[spec.tier - 1]!;
  const talusMult = ([0, 0.72, 1.0, 1.25, 1.5] as const)[spec.tier - 1]!;
  return { spec, segs, stations, talusMult };
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function ridgeHeightAt(
  profile: CliffParams["ridgeProfile"],
  u: number,
  seed: number,
): number {
  const jitter = Math.sin(u * 13.7 + seed * 0.31) * 0.05;
  switch (profile) {
    case "plateau":
      return clamp(0.92 + jitter, 0.78, 1.0);
    case "sloped":
      return clamp(lerp(1.0, 0.62, u) + jitter, 0.52, 1.0);
    case "jagged":
      return clamp(0.76 + 0.24 * Math.abs(Math.sin(u * Math.PI * 3.1 + seed * 0.7)), 0.58, 1.0);
    case "stepped":
      return u < 0.33 ? 1.0 : u < 0.67 ? 0.84 : 0.68;
  }
}

export const cliffFaceTemplate = defineTemplate({
  id: "cliff_face",
  category: "nature",
  title: "Cliff Face",
  description:
    "Stratified escarpment rock wall kitbashed from Poly Haven CC0 photoscanned cliff sections (rock_face_01 & namaqualand_cliff_01) with rim moss and toe talus boulders.",
  keywords: [
    "cliff face",
    "cliff",
    "escarpment",
    "rock wall",
    "bluff",
    "crag",
    "precipice",
    "canyon wall",
    "ledge",
    "ridge",
    "quarry",
  ],
  unit: "m",
  params: cliffParams,
  estimateTris: (p, detail) => {
    const lod = getScannedClusterLod(detail);
    return clamp(Math.round(p.columnCount), 2, 10) * lod.estTris + (lod.showExtras ? 2400 : 0);
  },
  generate: (p, detail) => buildScannedCliffFace(p, detail),
});

// ---------------------------------------------------------------------------
// 8. Grass Clump
// ---------------------------------------------------------------------------

const GRASS_TONES = {
  lush: [
    [0.12, 0.27, 0.08],
    [0.19, 0.39, 0.11],
    [0.27, 0.49, 0.14],
  ],
  meadow: [
    [0.16, 0.29, 0.09],
    [0.23, 0.41, 0.13],
    [0.33, 0.5, 0.16],
  ],
  golden: [
    [0.44, 0.35, 0.13],
    [0.59, 0.47, 0.17],
    [0.74, 0.6, 0.22],
  ],
  dry: [
    [0.36, 0.29, 0.15],
    [0.49, 0.4, 0.21],
    [0.62, 0.51, 0.27],
  ],
  sage: [
    [0.22, 0.3, 0.2],
    [0.32, 0.42, 0.29],
    [0.42, 0.52, 0.38],
  ],
  marsh: [
    [0.12, 0.22, 0.1],
    [0.19, 0.31, 0.13],
    [0.28, 0.38, 0.15],
  ],
} as const satisfies Readonly<Record<string, readonly [Rgb, Rgb, Rgb]>>;

const grassParams = {
  radius: {
    type: "number",
    default: 0.34,
    min: 0.08,
    max: 1.2,
    step: 0.02,
    unit: "m",
    description: "Root-crown spread radius across the grass clump base.",
  },
  height: {
    type: "number",
    default: 0.58,
    min: 0.12,
    max: 1.8,
    step: 0.04,
    unit: "m",
    description: "Average tall blade height above z = 0.",
  },
  bladeCount: {
    type: "integer",
    default: 28,
    min: 8,
    max: 60,
    description: "Base count of arched V-keeled grass blades in the clump.",
  },
  bladeWidth: {
    type: "number",
    default: 0.026,
    min: 0.008,
    max: 0.06,
    step: 0.002,
    unit: "m",
    description: "Width of each grass blade at its thickest lower third.",
  },
  bladeThickness: {
    type: "number",
    default: 0.006,
    min: 0.003,
    max: 0.015,
    step: 0.001,
    unit: "m",
    description: "Solid blade midrib thickness ensuring watertight geometry.",
  },
  archAmount: {
    type: "number",
    default: 0.56,
    min: 0.1,
    max: 1.0,
    step: 0.04,
    description: "Gravity droop arc strength along blade tips.",
  },
  heightVariance: {
    type: "number",
    default: 0.32,
    min: 0.05,
    max: 0.65,
    step: 0.02,
    description: "Height variation between inner upright shoots and outer blades.",
  },
  splayAngleDeg: {
    type: "number",
    default: 36,
    min: 10,
    max: 68,
    step: 1,
    unit: "deg",
    description: "Outward tilt angle of outer blades from vertical.",
  },
  twistDeg: {
    type: "number",
    default: 16,
    min: 0,
    max: 45,
    step: 1,
    unit: "deg",
    description: "Subtle helical twist along each tapering grass blade.",
  },
  style: {
    type: "enum",
    default: "meadow",
    options: ["meadow", "fountain", "reeds", "wild_tuft", "ornamental"] as const,
    description: "Growth silhouette preset adjusting splay, height, and arch.",
  },
  tone: {
    type: "enum",
    default: "meadow",
    options: ["lush", "meadow", "golden", "dry", "sage", "marsh"] as const,
    description: "Grass blade color palette preset.",
  },
  clumpTightness: {
    type: "number",
    default: 0.65,
    min: 0.2,
    max: 1.0,
    step: 0.04,
    description: "Clustering pull around root-crown sub-tuft centers.",
  },
  showSeedHeads: {
    type: "boolean",
    default: true,
    description: "Add slender tall culms topped with tapered seed plumes.",
  },
  seedHeadCount: {
    type: "integer",
    default: 4,
    min: 0,
    max: 10,
    description: "Number of seed-head stalks rising above the grass tuft.",
  },
  subTufts: {
    type: "integer",
    default: 2,
    min: 1,
    max: 5,
    description: "Number of offset crown clusters making the clump organic.",
  },
  seed: {
    type: "integer",
    default: 808,
    min: 1,
    max: 9999,
    description: "Deterministic PRNG seed for blade arch, yaw, and clustering.",
  },
} as const;

type GrassParams = InferParams<typeof grassParams>;

interface GrassMetrics {
  readonly spec: DetailSpec;
  readonly effThick: number;
  readonly effWidth: number;
  readonly bladeSegs: number;
  readonly bladeStations: number;
  readonly effBlades: number;
  readonly protoCount: number;
  readonly effSeedHeads: number;
  readonly archEff: number;
  readonly splayEffDeg: number;
}

function resolveGrassMetrics(p: GrassParams, detail: Detail): GrassMetrics {
  const spec = getDetailSpec(detail);
  const effThick = Math.max(0.004, p.bladeThickness);
  const effWidth = Math.max(0.01, p.bladeWidth, effThick * 2.2);
  const table: readonly {
    readonly segs: number;
    readonly st: number;
    readonly mult: number;
    readonly protos: number;
  }[] = [
    { segs: 8, st: 4, mult: 0.6, protos: 8 },
    { segs: 8, st: 5, mult: 1.1, protos: 12 },
    { segs: 8, st: 7, mult: 1.6, protos: 20 },
    { segs: 10, st: 8, mult: 2.0, protos: 24 },
    { segs: 12, st: 9, mult: 2.4, protos: 28 },
  ];
  const cfg = table[spec.tier - 1]!;
  const effBlades = Math.round(clamp(p.bladeCount * cfg.mult, 6, 132));
  const protoCount = Math.min(cfg.protos, effBlades);
  const effSeedHeads =
    p.showSeedHeads && spec.showSecondary
      ? Math.round(clamp(p.seedHeadCount, 0, 10))
      : 0;
  const archEff =
    p.style === "fountain"
      ? clamp(p.archAmount * 1.35 + 0.2, 0.45, 1.15)
      : p.style === "reeds"
        ? p.archAmount * 0.42
        : p.archAmount;
  const splayEffDeg =
    p.style === "reeds"
      ? clamp(p.splayAngleDeg * 0.52, 8, 32)
      : p.style === "fountain"
        ? clamp(p.splayAngleDeg * 1.22, 22, 68)
        : p.splayAngleDeg;
  return {
    spec,
    effThick,
    effWidth,
    bladeSegs: cfg.segs,
    bladeStations: cfg.st,
    effBlades,
    protoCount,
    effSeedHeads,
    archEff,
    splayEffDeg,
  };
}

/**
 * Emit one single watertight arched V-keeled grass blade prototype extending
 * outward along +X (strictly monotone so weeping blades never fold), then
 * rotated cleanly around world +Z by `azimDeg`.
 */
/**
 * Build a grass cross-section whose upper and lower boundaries are symmetric
 * in lateral position. Applying twist as a vertical shear preserves their
 * separation between loft stations.
 */
function grassProfile(
  hw: number,
  ht: number,
  vDip: number,
  segs: number,
  centerZ: number,
  twist: number,
  vScale: number,
): Vec2[] {
  const pts: Vec2[] = [];
  const n = Math.max(8, Math.round(segs / 2) * 2);
  const half = n / 2;
  const shear = Math.tan(clamp(twist, -0.785, 0.785)) * 0.7;
  for (let j = 0; j < n; j++) {
    const a = (j / n) * Math.PI * 2;
    // Traverse counterclockwise: upper edge right-to-left, then lower edge.
    const q = Math.cos(a);
    const sinA = Math.sin(a);
    const thickness = ht * Math.max(0.35, Math.abs(sinA));
    const upper = j <= half;
    const sign = j === 0 || j === half ? 0 : upper ? 1 : -1;
    const z = centerZ + (vDip * Math.abs(q)) * vScale + shear * hw * q + sign * thickness * vScale;
    pts.push([hw * q, z]);
  }
  return pts;
}

function buildGrassBladeProto(opts: {
  readonly height: number;
  readonly width: number;
  readonly thickness: number;
  readonly arch: number;
  readonly splayDeg: number;
  readonly twistDeg: number;
  readonly azimDeg: number;
  readonly segs: number;
  readonly stations: number;
}): { readonly expr: string; readonly tris: number } {
  const splayRad = degToRad(clamp(opts.splayDeg, 8, 72));
  const reachX = Math.max(0.08, opts.height * (Math.sin(splayRad) + opts.arch * 0.55));
  const peakZ = Math.max(0.08, opts.height * Math.cos(splayRad * 0.42));
  const droopDrop = peakZ * opts.arch * 0.62;
  const hwBase = opts.width * 0.5;
  const htBase = opts.thickness * 0.5;
  const twistTotal = degToRad(opts.twistDeg);

  const stations: LoftStation[] = [];
  for (let i = 0; i < opts.stations; i++) {
    const t = i / (opts.stations - 1);
    const lx = 0.004 + t * reachX;
    // Graceful upward launch arcing down smoothly toward the blade tip.
    const lz = Math.max(
      0.015 * (t > 0 ? 1 : 0),
      peakZ * Math.sin(clamp(t * 0.72 + 0.0, 0, 1) * Math.PI * 0.85) -
        droopDrop * Math.pow(t, 2.2),
    );
    const hw = Math.max(0.0045, hwBase * (t < 0.25 ? lerp(0.84, 1.0, t / 0.25) : lerp(1.0, 0.22, (t - 0.25) / 0.75)));
    const ht = Math.max(0.0022, htBase * lerp(1.0, 0.42, t));
    // Slope compensation keeps thin blades solid even near steep vertical bases.
    const dxdt = reachX;
    const dzdt = peakZ * Math.cos(t * 0.72 * Math.PI * 0.85) * 1.9 - droopDrop * 2.2 * Math.pow(t, 1.2);
    const pitch = Math.atan2(dzdt, Math.max(0.02, dxdt));
    const vScale = clamp(1 / Math.max(0.45, Math.abs(Math.cos(pitch))), 1, 2.0);
    const vDip = hw * 0.24 * (1 - t * 0.7);
    const profile = grassProfile(hw, ht, vDip, opts.segs, i === 0 ? ht * vScale : lz, twistTotal * t, vScale);
    stations.push({ pos: lx, profile });
  }

  const expr = loftRaw(stations, "x", {
    count: opts.segs,
    smoothAngle: 34,
    rot: [0, 0, opts.azimDeg],
  });
  return { expr, tris: triCountLoft(opts.stations, opts.segs) };
}

export const grassClumpTemplate = defineTemplate({
  id: "grass_clump",
  category: "nature",
  title: "Grass Clump",
  description:
    "Organic grass tuft built from clustered root crowns, instanced arched V-keeled grass blade prototypes across natural shades, and tall seed-head reed plumes.",
  keywords: [
    "grass clump",
    "grass",
    "tuft",
    "meadow grass",
    "tall grass",
    "weed",
    "fern",
    "reed",
    "sedge",
    "lawn",
    "turf",
  ],
  unit: "m",
  params: grassParams,
  estimateTris: (p, detail) => {
    const m = resolveGrassMetrics(p, detail);
    let tris = triCountLoft(3, 10); // root soil crown pad
    tris += m.effBlades * triCountLoft(m.bladeStations, m.bladeSegs);
    if (m.effSeedHeads > 0) {
      tris += m.effSeedHeads * (triCountLoft(5, 8) + triCountLoft(4, 8));
    }
    return tris;
  },
  generate: (p, detail) => {
    const m = resolveGrassMetrics(p, detail);
    const rng = mulberry32(p.seed);
    const sb = new ScriptBuilder(
      "m",
      detail,
      `grass_clump style=${p.style} blades=${m.effBlades} h=${p.height}m seed=${p.seed}`,
    );

    const tones = GRASS_TONES[p.tone];
    const soilMat = matteMat("grass_soil_root", MATERIALS.soil.color, 1, 0.96);

    // Compact faceted soil/root tuft mound anchoring blade bases cleanly at z = 0.
    sb.setGroup("soil_base");
    const soilR = Math.max(0.05, p.radius * 0.62);
    const soilH = clamp(p.height * 0.055, 0.018, 0.05);
    const soilStations: LoftStation[] = [0, 0.55, 1].map((t) => {
      const rScale = t === 0 ? 1.0 : t === 0.55 ? 0.88 : 0.45;
      return {
        pos: t * soilH,
        profile: Array.from({ length: 10 }, (_, j) => {
          const a = (j * Math.PI * 2) / 10;
          const jitter = 0.86 + 0.24 * Math.sin(a * 3 + p.seed);
          return [soilR * rScale * jitter * Math.cos(a), soilR * rScale * jitter * Math.sin(a)] as const;
        }),
      };
    });
    sb.part(
      "grass_root_soil",
      loftRaw(soilStations, "z", { count: 10, smoothAngle: 38 }),
      { mat: soilMat, tris: triCountLoft(3, 10) },
    );

    // Offset sub-tuft root centers inside the clump footprint.
    const tufts: Vec2[] = [];
    for (let t = 0; t < p.subTufts; t++) {
      if (t === 0) {
        tufts.push([0, 0]);
      } else {
        const a = (t * Math.PI * 2) / p.subTufts + rng() * 0.8;
        const r = p.radius * lerp(0.28, 0.62, 1 - p.clumpTightness * 0.45);
        tufts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
    }

    // Build varied arched blade prototypes around 360° and scatter via `inst`.
    const buckets: Vec3[][] = Array.from({ length: m.protoCount }, () => []);
    for (let b = 0; b < m.effBlades; b++) {
      const center = tufts[b % tufts.length]!;
      const radialT = Math.pow(rng(), lerp(0.65, 1.35, p.clumpTightness));
      const a = rng() * Math.PI * 2;
      const ox = center[0] + Math.cos(a) * p.radius * 0.56 * radialT;
      const oy = center[1] + Math.sin(a) * p.radius * 0.56 * radialT;
      // Align prototype azimuth roughly outward from the clump center.
      const outDeg = ((Math.atan2(oy, ox) * 180) / Math.PI + 360) % 360;
      const protoIdx = Math.floor((outDeg / 360) * m.protoCount) % m.protoCount;
      buckets[protoIdx]!.push([ox, oy, 0]);
    }

    sb.setGroup("blades");
    for (let i = 0; i < m.protoCount; i++) {
      const coords = buckets[i]!;
      if (coords.length === 0) continue;
      const azimDeg = ((i + 0.5) / m.protoCount) * 360;
      const hJitter = 1 + (rng() * 2 - 1) * p.heightVariance;
      const bh = Math.max(0.1, p.height * hJitter);
      const blade = buildGrassBladeProto({
        height: bh,
        width: m.effWidth * lerp(0.84, 1.18, rng()),
        thickness: m.effThick,
        arch: clamp(m.archEff * lerp(0.75, 1.22, rng()), 0.08, 1.15),
        splayDeg: m.splayEffDeg * lerp(0.7, 1.2, rng()),
        twistDeg: p.twistDeg * (i % 2 === 0 ? 1 : -1),
        azimDeg,
        segs: m.bladeSegs,
        stations: m.bladeStations,
      });
      const toneIdx: 0 | 1 | 2 = (i % 3) as 0 | 1 | 2;
      const proto = sb.temp(
        `grass_blade_p${i + 1}`,
        blade.expr + grassBladeColor(tones[toneIdx], p.seed + i * 13),
        matteMat(`grass_t${toneIdx}`, [1, 1, 1], 1, 0.84),
      );
      sb.inst(proto, coords, { group: "blades", trisPerInst: blade.tris });
    }

    // Tall slender reed stalks topped with tapered seed-head plumes.
    if (m.effSeedHeads > 0) {
      sb.setGroup("seed_heads");
      const stalkMat = matteMat("grass_stalk", tintColor(tones[1], 0.96), 1, 0.85);
      const plumeMat = matteMat("grass_seed_plume", [0.68, 0.58, 0.34], 1, 0.88);
      for (let s = 0; s < m.effSeedHeads; s++) {
        const a = (s * Math.PI * 2) / m.effSeedHeads + rng() * 0.6;
        const r = p.radius * lerp(0.12, 0.45, rng());
        const bx = Math.cos(a) * r;
        const by = Math.sin(a) * r;
        const sh = p.height * lerp(1.08, 1.38, rng());
        const lean = sh * lerp(0.12, 0.28, m.archEff);
        const pts: Vec3[] = [0, 0.28, 0.58, 0.84, 1].map((t) => [
          bx + Math.cos(a) * lean * Math.pow(t, 1.7),
          by + Math.sin(a) * lean * Math.pow(t, 1.7),
          t * sh,
        ]);
        const stalkR = Math.max(0.0045, m.effThick * 0.85);
        const stalk = buildWoodLoft(
          pts,
          [stalkR * 1.25, stalkR * 1.05, stalkR * 0.88, stalkR * 0.72, stalkR * 0.6],
          8,
          { axis: "z", seed: p.seed + 200 + s, smoothAngle: 42 },
        );
        sb.part(`grass_stalk_${s + 1}`, stalk.expr, {
          mat: stalkMat,
          tris: stalk.tris,
        });

        const tip = pts[pts.length - 1]!;
        const plumeLen = clamp(p.height * 0.22, 0.08, 0.28);
        const plumeR = clamp(m.effWidth * 0.68, 0.014, 0.036);
        const plumeStations: LoftStation[] = [0, 0.28, 0.66, 1].map((t) => {
          const rr = Math.max(0.005, plumeR * Math.sin(clamp(t * 0.8 + 0.12, 0.12, 0.94) * Math.PI));
          return {
            pos: tip[2] - 0.02 + t * plumeLen,
            profile: Array.from({ length: 8 }, (_, j) => {
              const pa = (j * Math.PI * 2) / 8;
              return [tip[0] + rr * Math.cos(pa), tip[1] + rr * Math.sin(pa)] as const;
            }),
          };
        });
        sb.part(
          `grass_seed_head_${s + 1}`,
          loftRaw(plumeStations, "z", { count: 8, smoothAngle: 30 }),
          {
            mat: plumeMat,
            parent: `grass_stalk_${s + 1}`,
            tris: triCountLoft(4, 8),
          },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// Category export (in canonical order matching prompt & registry)
// ---------------------------------------------------------------------------

/** All parametric nature templates registered for Forgen's nature category. */
/**
 * Round generated coordinates to 3 decimals (1 mm) so dense crowns stay under
 * the script byte limit. Only decimal literals are touched; integers, names and
 * quoted strings are left unchanged.
 */
function compactNatureScript(code: string): string {
  return code.replace(/-?\d+\.\d{4,}/g, (m) => {
    const v = Number(Number(m).toFixed(3));
    return Object.is(v, -0) ? "0" : String(v);
  });
}

function compactTemplate(t: TemplateEntry): TemplateEntry {
  return {
    ...t,
    generate: (params, detail) => compactNatureScript(t.generate(params, detail)),
  };
}

export const natureTemplates: readonly TemplateEntry[] = Object.freeze(
  [
    pineTreeTemplate,
    broadleafTreeTemplate,
    palmTreeTemplate,
    bushTemplate,
    rockTemplate,
    boulderClusterTemplate,
    cliffFaceTemplate,
    grassClumpTemplate,
  ].map(compactTemplate),
);