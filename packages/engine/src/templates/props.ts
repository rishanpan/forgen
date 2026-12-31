/**
 * Parametric realism templates for urban, industrial, and architectural props.
 *
 * Implements 10 self-contained Sculta templates registered under category
 * `"props"`:
 *   barrel, crate, street_lamp, bench, traffic_cone,
 *   fire_hydrant, trash_bin, fence_segment, sign_post, mailbox
 *
 * Conventions:
 * - Z-up right-handed world space in meters (`units("m")`).
 * - Centered on XY origin `(0, 0)` (fence spans `X ∈ [-length/2, +length/2]`).
 * - Grounded cleanly on `z = 0`.
 * - Every template exposes >= 15 typed, bounded parameters and resolves
 *   cross-parameter constraints inside a shared `resolve*()` helper used by
 *   both `estimateTris()` and `generate()`.
 * - Watertight manifold output with strictly increasing triangle counts across
 *   `draft -> standard -> high -> ultra -> extreme` and well inside CPU-WASM
 *   triangle (`MAX_ULTRA_TRIS`) and script-byte (`MAX_SCRIPT_BYTES`) budgets.
 */
import { defineTemplate, type Detail, type TemplateEntry } from "./types";
import {
  ScriptBuilder,
  capsule,
  chamferedPlate,
  circle2d,
  clamp,
  cut,
  degToRad,
  ellipsoid,
  extrudeProfile,
  filletPolygon2d,
  getDetailSpec,
  lathe,
  lerp,
  loftByFn,
  loftRaw,
  move,
  polygonRegular2d,
  rot,
  roundedBox,
  roundedCyl,
  roundedRect2d,
  torusRing,
  triCountBox,
  triCountCyl,
  triCountLoft,
  triCountRevolve,
  triCountSphere,
  triCountTorus,
  tubeAlongPath,
  type LoftStation,
  type Vec2,
  type Vec3,
} from "./polish";
import { customMat, mat, metalMat, paintMat, woodMat } from "./materials";

// ---------------------------------------------------------------------------
// Shared orientation, geometry, and material helpers
// ---------------------------------------------------------------------------

type WoodSpecies =
  | "oak"
  | "walnut"
  | "pine"
  | "birch"
  | "mahogany"
  | "teak"
  | "white"
  | "charred";

const METAL_FINISH_MAP: Readonly<Record<string, () => string>> = {
  cast_iron: () => metalMat("iron"),
  iron: () => metalMat("iron"),
  dark_steel: () => metalMat("steel"),
  steel: () => metalMat("steel"),
  brushed: () => metalMat("brushed"),
  stainless: () => metalMat("stainless"),
  chrome: () => metalMat("chrome"),
  brass: () => metalMat("brass"),
  bronze: () => metalMat("bronze"),
  copper: () => metalMat("copper"),
  anodized_black: () => metalMat("anodized_black"),
  green: () => customMat("enamel_green", [0.06, 0.25, 0.14], 0.28, 0.34),
  gray: () => customMat("enamel_gray", [0.34, 0.37, 0.4], 0.22, 0.42),
  yellow: () => customMat("enamel_yellow", [0.88, 0.66, 0.08], 0.2, 0.32),
  white: () => customMat("enamel_white", [0.89, 0.9, 0.9], 0.08, 0.34),
  red: () => customMat("enamel_red", [0.72, 0.08, 0.06], 0.22, 0.3),
  blue: () => customMat("enamel_blue", [0.08, 0.26, 0.56], 0.24, 0.32),
  black: () => customMat("enamel_black", [0.05, 0.055, 0.062], 0.24, 0.32),
  silver: () => customMat("enamel_silver", [0.68, 0.71, 0.75], 0.68, 0.26),
  concrete: () => mat("concrete"),
};

function resolveFinish(key: string): string {
  return METAL_FINISH_MAP[key]?.() ?? metalMat("iron");
}

function resolveWood(species: WoodSpecies): string {
  return woodMat(species);
}

/**
 * Extrude a 2D `(x, z)` profile along world `Y ∈ [y0, y1]`.
 *
 * Uses native XY extrusion along `[-y1, -y0]` followed by right-handed
 * `rot(90, 0, 0)` (which maps `(x, z, w) -> (x, -w, z)`), matching the exact
 * rotation conventions verified in `polish.ts`.
 */
function extrudeXZ(
  pts: readonly Vec2[],
  y0: number,
  y1: number,
  opts?: {
    readonly holes?: readonly (readonly Vec2[])[];
    readonly bevelWidth?: number;
    readonly bevelEdges?: "outer_rim" | "all";
    readonly bevelSegs?: number;
    readonly smoothAngle?: number;
    readonly postRot?: Vec3;
    readonly at?: Vec3;
  },
): string {
  const lo = Math.min(-y1, -y0);
  const hi = Math.max(-y1, -y0);
  let expr = extrudeProfile(pts, lo, hi, {
    plane: "xy",
    holes: opts?.holes,
    bevelWidth: opts?.bevelWidth,
    bevelEdges: opts?.bevelEdges,
    bevelSegs: opts?.bevelSegs,
    smoothAngle: opts?.smoothAngle,
  });
  expr += rot(90, 0, 0);
  if (opts?.postRot) expr += rot(opts.postRot[0], opts.postRot[1], opts.postRot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/**
 * Extrude a 2D `(y, z)` profile along world `X ∈ [x0, x1]`.
 *
 * Native `(y, z, w)` -> `rot(90, 0, 0)` -> `(y, -w, z)` -> `rot(0, 0, 90)`
 * -> `(w, y, z)`. Avoids multi-axis Euler ambiguity completely.
 */
function extrudeYZ(
  pts: readonly Vec2[],
  x0: number,
  x1: number,
  opts?: {
    readonly holes?: readonly (readonly Vec2[])[];
    readonly bevelWidth?: number;
    readonly bevelEdges?: "outer_rim" | "all";
    readonly bevelSegs?: number;
    readonly smoothAngle?: number;
    readonly postRot?: Vec3;
    readonly at?: Vec3;
  },
): string {
  const lo = Math.min(x0, x1);
  const hi = Math.max(x0, x1);
  let expr = extrudeProfile(pts, lo, hi, {
    plane: "xy",
    holes: opts?.holes,
    bevelWidth: opts?.bevelWidth,
    bevelEdges: opts?.bevelEdges,
    bevelSegs: opts?.bevelSegs,
    smoothAngle: opts?.smoothAngle,
  });
  expr += rot(90, 0, 0) + rot(0, 0, 90);
  if (opts?.postRot) expr += rot(opts.postRot[0], opts.postRot[1], opts.postRot[2]);
  if (opts?.at) expr += move(opts.at[0], opts.at[1], opts.at[2]);
  return expr;
}

/** Generate evenly spaced 3D points on a horizontal circle at height `z`. */
function circlePts3d(
  r: number,
  z: number,
  count: number,
  phaseRad = 0,
): Vec3[] {
  const n = Math.max(1, Math.round(count));
  return Array.from({ length: n }, (_, i) => {
    const a = phaseRad + (i * Math.PI * 2) / n;
    return [r * Math.cos(a), r * Math.sin(a), z] as const;
  });
}

/** Compact beveled nut/bolt head prism centered at origin with Z from 0 to h. */
function hexBoltHead(
  radius: number,
  height: number,
  sides = 6,
  bevelSegs = 1,
): string {
  const r = Math.max(0.002, radius);
  const h = Math.max(0.002, height);
  const prof = polygonRegular2d(r, Math.max(5, sides));
  return extrudeProfile(prof, 0, h, {
    bevelWidth: Math.min(r * 0.16, h * 0.25),
    bevelEdges: "outer_rim",
    bevelSegs: Math.max(1, Math.min(2, bevelSegs)),
    smoothAngle: 35,
  });
}

/** Compute a clipped diagonal rectangle inside `[-hw, +hw] × [-hh, +hh]`. */
function clippedDiagonal2d(
  halfW: number,
  halfH: number,
  bandWidth: number,
  slopeSign: 1 | -1,
): Vec2[] {
  const dx = halfW * 2;
  const dy = halfH * 2;
  const len = Math.hypot(dx, dy);
  if (len < 1e-5) return [];
  const halfB = clamp(bandWidth * 0.5, 0.008, Math.min(halfW, halfH) * 0.48);
  // Perpendicular offsets where the band edges intersect the rectangle sides.
  const tx = (halfB * len) / dy;
  const ty = (halfB * len) / dx;
  if (slopeSign === 1) {
    // Rising from (-hw, -hh) to (+hw, +hh)
    return [
      [-halfW, -halfH],
      [-halfW + Math.min(tx, dx * 0.9), -halfH],
      [halfW, halfH - Math.min(ty, dy * 0.9)],
      [halfW, halfH],
      [halfW - Math.min(tx, dx * 0.9), halfH],
      [-halfW, -halfH + Math.min(ty, dy * 0.9)],
    ];
  }
  // Falling from (-hw, +hh) to (+hw, -hh)
  return [
    [-halfW, halfH - Math.min(ty, dy * 0.9)],
    [halfW - Math.min(tx, dx * 0.9), -halfH],
    [halfW, -halfH],
    [halfW, -halfH + Math.min(ty, dy * 0.9)],
    [-halfW + Math.min(tx, dx * 0.9), halfH],
    [-halfW, halfH],
  ];
}

/** Build a solid vertical slice of a circle centered at (0, 0) between y0 and y1. */
function circleChordSlice(
  r: number,
  x0: number,
  x1: number,
  segs = 4,
): Vec2[] | null {
  const lo = Math.max(-r + 1e-4, x0);
  const hi = Math.min(r - 1e-4, x1);
  if (hi - lo < 0.004) return null;
  const yAt = (x: number) => Math.sqrt(Math.max(0, r * r - x * x));
  const pts: Vec2[] = [];
  const n = Math.max(2, Math.round(segs));
  // Bottom boundary (left -> right) along -Y arc
  for (let i = 0; i <= n; i++) {
    const x = lerp(lo, hi, i / n);
    pts.push([x, -yAt(x)]);
  }
  // Top boundary (right -> left) along +Y arc
  for (let i = n; i >= 0; i--) {
    const x = lerp(lo, hi, i / n);
    pts.push([x, yAt(x)]);
  }
  return pts;
}

/** Build an upright arched cross-section (flat floor at z=0, semicircular top). */
function archBoxProfile2d(
  width: number,
  height: number,
  arcSegs: number,
): Vec2[] {
  const hw = Math.max(0.02, width * 0.5);
  const archR = hw;
  const straightH = Math.max(0.02, height - archR);
  const n = Math.max(6, Math.round(arcSegs));
  const pts: Vec2[] = [
    [-hw, 0],
    [hw, 0],
  ];
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * i) / n;
    pts.push([archR * Math.cos(a), straightH + archR * Math.sin(a)]);
  }
  return pts;
}

/** Build a hollow frustum sleeve via clean coaxial CSG subtraction with overshoot. */
function frustumSleeve(
  rBotOut: number,
  rTopOut: number,
  rBotIn: number,
  rTopIn: number,
  z0: number,
  z1: number,
  segs: number,
  chamfer = 0.001,
): string {
  const c = clamp(chamfer, 0, Math.min(rBotOut - rBotIn, (z1 - z0) * 0.25) * 0.5);
  const outerPts: Vec2[] =
    c > 1e-4
      ? [
          [0, z0],
          [Math.max(0.002, rBotOut - c), z0],
          [rBotOut, z0 + c],
          [rTopOut, z1 - c],
          [Math.max(0.002, rTopOut - c), z1],
          [0, z1],
        ]
      : [
          [0, z0],
          [rBotOut, z0],
          [rTopOut, z1],
          [0, z1],
        ];
  const over = 0.015;
  const slope = (rTopIn - rBotIn) / Math.max(1e-4, z1 - z0);
  const rCut0 = Math.max(0.002, rBotIn - slope * over);
  const rCut1 = Math.max(0.002, rTopIn + slope * over);
  const innerPts: Vec2[] = [
    [0, z0 - over],
    [rCut0, z0 - over],
    [rCut1, z1 + over],
    [0, z1 + over],
  ];
  return lathe(outerPts, segs, { smoothAngle: 52 }) + cut(lathe(innerPts, segs, { smoothAngle: 52 }));
}

// ---------------------------------------------------------------------------
// 1. barrel — Coopered Wooden Cask / Wine Barrel / 55-Gallon Steel Drum
// ---------------------------------------------------------------------------

const BARREL_PARAMS = {
  style: {
    type: "enum",
    default: "oak_cask",
    options: ["oak_cask", "wine_barrel", "steel_drum"] as const,
    label: "Style",
    description: "Barrel construction archetype (coopered cask, tall wine barrel, or ribbed steel drum)",
  },
  height: {
    type: "number",
    default: 0.9,
    min: 0.5,
    max: 1.3,
    step: 0.01,
    unit: "m",
    label: "Height",
    description: "Total barrel height from ground to top chime",
  },
  endRadius: {
    type: "number",
    default: 0.26,
    min: 0.18,
    max: 0.48,
    step: 0.005,
    unit: "m",
    label: "End Radius",
    description: "Outer radius at top and bottom chimes",
  },
  bulge: {
    type: "number",
    default: 0.055,
    min: 0,
    max: 0.14,
    step: 0.005,
    unit: "m",
    label: "Bulge",
    description: "Extra mid-height bilge radius on coopered wooden barrels",
  },
  staveCount: {
    type: "integer",
    default: 22,
    min: 12,
    max: 32,
    step: 1,
    label: "Staves",
    description: "Number of individual staves around wooden barrel perimeter",
  },
  staveGroove: {
    type: "number",
    default: 0.003,
    min: 0,
    max: 0.008,
    step: 0.001,
    unit: "m",
    label: "Stave Groove",
    description: "Depth of recessed seams between wooden staves",
  },
  hoopCount: {
    type: "integer",
    default: 4,
    min: 2,
    max: 6,
    step: 1,
    label: "Hoops",
    description: "Number of steel retaining hoops (or rolling ribs on drums)",
  },
  hoopWidth: {
    type: "number",
    default: 0.042,
    min: 0.02,
    max: 0.08,
    step: 0.002,
    unit: "m",
    label: "Hoop Width",
    description: "Vertical strap height of each retaining hoop",
  },
  hoopThickness: {
    type: "number",
    default: 0.006,
    min: 0.003,
    max: 0.015,
    step: 0.001,
    unit: "m",
    label: "Hoop Thickness",
    description: "Radial projection thickness of retaining hoops",
  },
  chimeDepth: {
    type: "number",
    default: 0.038,
    min: 0.01,
    max: 0.08,
    step: 0.002,
    unit: "m",
    label: "Chime Depth",
    description: "Recess depth of top and bottom heads inside the outer rim",
  },
  openTop: {
    type: "boolean",
    default: false,
    label: "Open Top",
    description: "Remove the upper lid to expose a hollow interior cavity",
  },
  wallThickness: {
    type: "number",
    default: 0.024,
    min: 0.012,
    max: 0.045,
    step: 0.002,
    unit: "m",
    label: "Wall Thickness",
    description: "Thickness of staves or drum rim wall",
  },
  hasBung: {
    type: "boolean",
    default: true,
    label: "Bung Plug",
    description: "Add raised bung collar and cap plug on top lid or bilge",
  },
  hasSpigot: {
    type: "boolean",
    default: false,
    label: "Brass Spigot",
    description: "Mount a dispensing tap spigot with T-handle near the base",
  },
  hasRivets: {
    type: "boolean",
    default: true,
    label: "Hoop Rivets",
    description: "Add seam overlap plates and dome rivets along retaining hoops",
  },
  woodSpecies: {
    type: "enum",
    default: "oak",
    options: ["oak", "walnut", "mahogany", "teak", "charred", "pine"] as const,
    label: "Wood Species",
    description: "Timber material for wooden cask staves and heads",
  },
  metalFinish: {
    type: "enum",
    default: "iron",
    options: [
      "iron",
      "steel",
      "brass",
      "stainless",
      "copper",
      "anodized_black",
    ] as const,
    label: "Metal Finish",
    description: "Finish for hoops, rivets, and drum bung fittings",
  },
  drumColor: {
    type: "enum",
    default: "blue",
    options: [
      "blue",
      "red",
      "green",
      "yellow",
      "olive",
      "silver",
      "black",
    ] as const,
    label: "Drum Color",
    description: "Enamel paint finish used when style is steel_drum",
  },
} as const;

type BarrelParams = {
  [K in keyof typeof BARREL_PARAMS]: (typeof BARREL_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof BARREL_PARAMS)[K]["default"] extends number
      ? number
      : (typeof BARREL_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedBarrel {
  readonly isDrum: boolean;
  readonly h: number;
  readonly endR: number;
  readonly bulge: number;
  readonly wallT: number;
  readonly chimeD: number;
  readonly hoopCount: number;
  readonly hoopW: number;
  readonly hoopT: number;
  readonly hoopFracs: readonly number[];
  readonly staveCount: number;
  readonly staveGroove: number;
  readonly rAt: (z: number) => number;
}

function resolveBarrel(p: BarrelParams): ResolvedBarrel {
  const isDrum = p.style === "steel_drum";
  const h = p.height;
  const endR = p.endRadius;
  const bulge = isDrum
    ? 0
    : clamp(p.bulge, 0, Math.min(0.14, endR * 0.42));
  const wallT = clamp(p.wallThickness, 0.012, endR * 0.22);
  const chimeD = clamp(p.chimeDepth, 0.01, h * 0.12);
  const hoopCount = isDrum ? clamp(p.hoopCount, 2, 4) : p.hoopCount;
  const hoopW = clamp(p.hoopWidth, 0.02, (h * 0.68) / hoopCount);
  const hoopT = clamp(p.hoopThickness, 0.003, 0.015);
  const staveCount = Math.round(p.staveCount);
  const staveGroove = isDrum
    ? 0
    : clamp(p.staveGroove, 0, Math.min(wallT * 0.28, 0.008));

  const presets: Readonly<Record<number, readonly number[]>> = {
    2: [0.11, 0.89],
    3: [0.1, 0.5, 0.9],
    4: [0.085, 0.31, 0.69, 0.915],
    5: [0.075, 0.26, 0.5, 0.74, 0.925],
    6: [0.07, 0.22, 0.39, 0.61, 0.78, 0.93],
  };
  const hoopFracs = isDrum
    ? hoopCount === 2
      ? [0.34, 0.66]
      : hoopCount === 3
        ? [0.27, 0.5, 0.73]
        : [0.24, 0.41, 0.59, 0.76]
    : (presets[Math.round(clamp(hoopCount, 2, 6))] ?? presets[4]!);

  const rAt = (z: number): number => {
    if (isDrum) return endR;
    const t = clamp(z / h, 0, 1);
    const exp = p.style === "wine_barrel" ? 0.95 : 0.8;
    return endR + bulge * Math.pow(Math.sin(Math.PI * t), exp);
  };

  return {
    isDrum,
    h,
    endR,
    bulge,
    wallT,
    chimeD,
    hoopCount: hoopFracs.length,
    hoopW,
    hoopT,
    hoopFracs,
    staveCount,
    staveGroove,
    rAt,
  };
}

function estimateBarrelTris(p: BarrelParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveBarrel(p);
  let tris = 0;

  if (r.isDrum) {
    const profilePts = 12 + r.hoopCount * 6;
    tris += triCountRevolve(profilePts, ds.radialSegs);
    if (p.hasBung && !p.openTop) {
      tris += 2 * (triCountRevolve(5, Math.max(8, Math.round(ds.radialSegs * 0.5))) + triCountBox(1));
    }
  } else {
    const useStaves = ds.tier >= 2 && r.staveGroove > 0.0005;
    if (useStaves) {
      const segsPerStave = Math.max(2, Math.min(4, Math.floor(128 / r.staveCount)));
      const nLoft = Math.min(128, r.staveCount * segsPerStave);
      tris += triCountLoft(ds.loftStations, nLoft);
      if (p.openTop) tris += triCountRevolve(6, ds.radialSegs);
    } else {
      tris += triCountRevolve(ds.loftStations + 6, ds.radialSegs);
    }
    if (!p.openTop) {
      tris += 2 * 6 * (ds.curveSegs + 6);
    }
    tris += r.hoopCount * (p.openTop ? triCountRevolve(10, ds.radialSegs) : triCountRevolve(6, ds.radialSegs));
    if (p.hasRivets && ds.showSecondary) {
      tris += r.hoopCount * (triCountBox(1) + 2 * triCountSphere(8, 6));
      if (ds.showHero) {
        tris += r.hoopCount * 8 * triCountSphere(8, 6);
      }
    }
  }

  if (p.hasBung && !r.isDrum) {
    tris += triCountRevolve(6, Math.max(8, Math.round(ds.radialSegs * 0.5)));
  }
  if (p.hasSpigot) {
    tris += triCountRevolve(6, Math.max(10, Math.round(ds.radialSegs * 0.5))) + triCountLoft(6, ds.minorSegs) + triCountBox(1) * 2;
  }
  return tris;
}

export const barrelTemplate = defineTemplate({
  id: "barrel",
  category: "props",
  title: "Barrel",
  description:
    "Coopered wooden oak/wine barrel with recessed chimes, plank heads, retaining hoops, rivets, bung plug, and optional spigot, or a ribbed 55-gallon steel drum.",
  keywords: [
    "barrel",
    "cask",
    "wooden barrel",
    "wine barrel",
    "oak cask",
    "whiskey barrel",
    "steel drum",
    "oil drum",
    "keg",
    "drum",
  ],
  unit: "m",
  params: BARREL_PARAMS,
  estimateTris: (p, detail) => estimateBarrelTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveBarrel(p);
    const sb = new ScriptBuilder("m", detail, `barrel (${p.style})`);
    sb.setGroup("barrel");

    const woodClause = resolveWood(p.woodSpecies);
    const metalClause = resolveFinish(p.metalFinish);
    const drumClause = paintMat(p.drumColor, 0.24, 0.34, "drum");

    if (r.isDrum) {
      // Ribbed steel drum built as a single clean watertight revolved profile.
      const prof: Vec2[] = [
        [0, r.chimeD],
        [r.endR - r.wallT, r.chimeD],
        [r.endR - r.wallT, 0],
        [r.endR + 0.005, 0],
        [r.endR + 0.009, 0.012],
        [r.endR, 0.022],
      ];
      const ribH = Math.max(0.026, Math.min(0.045, r.hoopW));
      const ribProj = Math.max(0.009, Math.min(0.018, r.hoopT * 2.1));
      for (const f of r.hoopFracs) {
        const zc = f * r.h;
        prof.push(
          [r.endR, zc - ribH * 0.55],
          [r.endR + ribProj * 0.72, zc - ribH * 0.26],
          [r.endR + ribProj, zc],
          [r.endR + ribProj * 0.72, zc + ribH * 0.26],
          [r.endR, zc + ribH * 0.55],
        );
      }
      // Rolled top chime rim
      prof.push(
        [r.endR, r.h - 0.022],
        [r.endR + 0.009, r.h - 0.012],
        [r.endR + 0.006, r.h],
        [r.endR - r.wallT, r.h],
      );
      if (p.openTop) {
        prof.push([r.endR - r.wallT, r.chimeD + r.wallT], [0, r.chimeD + r.wallT]);
      } else {
        prof.push([r.endR - r.wallT, r.h - r.chimeD], [0, r.h - r.chimeD]);
      }
      sb.part("drum_body", lathe(prof, ds.radialSegs, { smoothAngle: 52 }), {
        mat: drumClause,
        tris: triCountRevolve(prof.length, ds.radialSegs),
      });

      if (p.hasBung && !p.openTop) {
        const zLid = r.h - r.chimeD;
        const bSegs = Math.max(8, Math.round(ds.radialSegs * 0.5));
        const fillR = clamp(r.endR * 0.13, 0.024, 0.042);
        const ventR = clamp(r.endR * 0.068, 0.014, 0.024);
        sb.part(
          "fill_bung_collar",
          roundedCyl(fillR * 1.24, 0.014, 0.003, bSegs, 2, {
            at: [r.endR * 0.52, 0, zLid - 0.003],
          }),
          { mat: metalClause, tris: triCountRevolve(8, bSegs) },
        );
        sb.part(
          "fill_bung_cap",
          hexBoltHead(fillR * 0.92, 0.012, 8, ds.bevelSegs) +
            move(r.endR * 0.52, 0, zLid + 0.009),
          { mat: metalMat("brushed"), tris: triCountBox(1) * 2 },
        );
        sb.part(
          "vent_bung_collar",
          roundedCyl(ventR * 1.3, 0.012, 0.0025, bSegs, 2, {
            at: [-r.endR * 0.55, 0, zLid - 0.003],
          }),
          { mat: metalClause, tris: triCountRevolve(8, bSegs) },
        );
        sb.part(
          "vent_bung_cap",
          hexBoltHead(ventR * 0.9, 0.01, 6, 1) +
            move(-r.endR * 0.55, 0, zLid + 0.007),
          { mat: metalMat("brushed"), tris: triCountBox(1) },
        );
      }
    } else {
      // Coopered wooden barrel body
      const useStaves = ds.tier >= 2 && r.staveGroove > 0.0005;
      if (useStaves) {
        const segsPerStave = Math.max(
          2,
          Math.min(4, Math.floor(128 / r.staveCount)),
        );
        const nLoft = Math.min(128, r.staveCount * segsPerStave);
        const stations = Array.from(
          { length: ds.loftStations },
          (_, i) => (i * r.h) / (ds.loftStations - 1),
        );
        let bodyExpr = loftByFn(
          stations,
          (z, _t, angle) => {
            const baseR = r.rAt(z);
            const phase = ((angle / (Math.PI * 2)) * r.staveCount) % 1;
            const dEdge = Math.min(phase, 1 - phase);
            // Crisp V-groove right at stave seam, gentle flat-crowned stave face.
            const grooveFactor = dEdge < 0.14 ? 1 - dEdge / 0.14 : 0;
            const crown = 0.0012 * Math.sin(Math.PI * phase);
            const rr = baseR + crown - r.staveGroove * grooveFactor;
            return [rr * Math.cos(angle), rr * Math.sin(angle)] as const;
          },
          nLoft,
          "z",
          { smoothAngle: 36 },
        );
        if (p.openTop) {
          // Carve hollow cavity cleanly inside staves with overshoot above top rim.
          const cavPts: Vec2[] = [[0, r.chimeD + r.wallT]];
          const steps = 6;
          for (let i = 0; i <= steps; i++) {
            const z = lerp(r.chimeD + r.wallT, r.h, i / steps);
            cavPts.push([Math.max(0.05, r.rAt(z) - r.wallT - r.staveGroove), z]);
          }
          const topCavR = Math.max(0.05, r.rAt(r.h) - r.wallT - r.staveGroove);
          cavPts.push([topCavR, r.h + 0.03], [0, r.h + 0.03]);
          bodyExpr += cut(lathe(cavPts, ds.radialSegs, { smoothAngle: 48 }));
        }
        sb.part("stave_body", bodyExpr, {
          mat: woodClause,
          tris: triCountLoft(ds.loftStations, nLoft),
        });
      } else {
        // Draft fast-path watertight revolved bilged cask with recessed chimes.
        const prof: Vec2[] = [
          [0, r.chimeD],
          [r.endR - r.wallT, r.chimeD],
          [r.endR - r.wallT, 0],
          [r.endR, 0],
        ];
        const steps = Math.max(6, ds.loftStations);
        for (let i = 1; i < steps; i++) {
          const z = (i * r.h) / steps;
          prof.push([r.rAt(z), z]);
        }
        prof.push([r.endR, r.h], [r.endR - r.wallT, r.h]);
        if (p.openTop) {
          prof.push(
            [r.endR - r.wallT, r.chimeD + r.wallT],
            [0, r.chimeD + r.wallT],
          );
        } else {
          prof.push([r.endR - r.wallT, r.h - r.chimeD], [0, r.h - r.chimeD]);
        }
        sb.part("stave_body", lathe(prof, ds.radialSegs, { smoothAngle: 48 }), {
          mat: woodClause,
          tris: triCountRevolve(prof.length, ds.radialSegs),
        });
      }

      // Recessed top plank head (gives realistic seam lines on closed casks).
      if (!p.openTop && useStaves) {
        const lidR = r.endR - r.wallT * 0.65;
        const zLidTop = r.h - r.chimeD + 0.012;
        const plankN = 5;
        const gap = 0.003;
        const stepX = (lidR * 2) / plankN;
        for (let i = 0; i < plankN; i++) {
          const x0 = -lidR + i * stepX + gap * 0.5;
          const x1 = -lidR + (i + 1) * stepX - gap * 0.5;
          const slice = circleChordSlice(lidR, x0, x1, Math.max(3, Math.round(ds.curveSegs / 4)));
          if (!slice) continue;
          sb.part(
            `top_plank_${i + 1}`,
            extrudeProfile(slice, zLidTop - 0.014, zLidTop, {
              bevelWidth: 0.002,
              bevelEdges: "outer_rim",
              bevelSegs: Math.max(1, Math.min(2, ds.bevelSegs)),
              smoothAngle: 40,
            }),
            { mat: woodClause, tris: 48 },
          );
        }
      }

      // Retaining hoops hugging the exact barrel bilge slope.
      const rivetPositions: Vec3[] = [];
      const heroRivetPositions: Vec3[] = [];
      const rivetR = Math.max(0.0045, r.hoopW * 0.14);

      for (let i = 0; i < r.hoopFracs.length; i++) {
        const zc = r.hoopFracs[i]! * r.h;
        const z0 = clamp(zc - r.hoopW * 0.5, 0.004, r.h - r.hoopW - 0.004);
        const z1 = z0 + r.hoopW;
        const rBot = r.rAt(z0);
        const rTop = r.rAt(z1);
        const bevelH = Math.min(0.003, r.hoopW * 0.12);

        const hoopExpr = p.openTop
          ? frustumSleeve(
              rBot + r.hoopT,
              rTop + r.hoopT,
              rBot - 0.003,
              rTop - 0.003,
              z0,
              z1,
              ds.radialSegs,
              bevelH * 0.8,
            )
          : lathe(
              [
                [0, z0],
                [rBot - 0.004, z0],
                [rBot + r.hoopT, z0 + bevelH],
                [rTop + r.hoopT, z1 - bevelH],
                [rTop - 0.004, z1],
                [0, z1],
              ],
              ds.radialSegs,
              { smoothAngle: 52 },
            );

        sb.part(`hoop_${i + 1}`, hoopExpr, {
          mat: metalClause,
          tris: triCountRevolve(p.openTop ? 10 : 6, ds.radialSegs),
        });

        if (p.hasRivets && ds.showSecondary) {
          const rMid = r.rAt(zc) + r.hoopT;
          // Overlapping lap plate at +X side seam.
          sb.part(
            `hoop_seam_${i + 1}`,
            roundedBox(r.hoopT * 0.9, 0.036, r.hoopW * 0.92, 0.002, 1, {
              at: [rMid + r.hoopT * 0.25, 0, zc],
            }),
            { mat: metalClause, tris: triCountBox(1) },
          );
          rivetPositions.push(
            [rMid + r.hoopT * 0.65, -0.009, zc],
            [rMid + r.hoopT * 0.65, 0.009, zc],
          );
          if (ds.showHero) {
            const count = 8;
            for (let k = 1; k < count; k++) {
              const a = (k * Math.PI * 2) / count;
              heroRivetPositions.push([
                (rMid - 0.0005) * Math.cos(a),
                (rMid - 0.0005) * Math.sin(a),
                zc,
              ]);
            }
          }
        }
      }

      if (rivetPositions.length > 0) {
        const rivetProto = sb.temp(
          "rivet_head",
          ellipsoid(rivetR, rivetR, rivetR, 8, 6),
          metalClause,
        );
        sb.inst(rivetProto, rivetPositions, {
          group: "barrel/hardware",
          trisPerInst: triCountSphere(8, 6),
        });
        if (heroRivetPositions.length > 0) {
          sb.inst(rivetProto, heroRivetPositions, {
            group: "barrel/hardware",
            trisPerInst: triCountSphere(8, 6),
          });
        }
      }

      // Side bilge wooden/brass bung plug.
      if (p.hasBung) {
        const zBung = r.h * 0.5;
        const rBungSurface = r.rAt(zBung);
        const bungR = clamp(r.endR * 0.1, 0.02, 0.036);
        const bSegs = Math.max(8, Math.round(ds.radialSegs * 0.5));
        sb.part(
          "side_bung_collar",
          roundedCyl(bungR * 1.25, 0.018, 0.003, bSegs, 2, {
            axis: "y",
            at: [0, -(rBungSurface - 0.006), zBung],
          }),
          { mat: metalClause, tris: triCountRevolve(8, bSegs) },
        );
        sb.part(
          "side_bung_plug",
          roundedCyl(bungR * 0.9, 0.024, 0.004, bSegs, 2, {
            axis: "y",
            at: [0, -(rBungSurface + 0.002), zBung],
          }),
          { mat: woodMat("walnut"), tris: triCountRevolve(8, bSegs) },
        );
      }
    }

    // Optional brass dispensing spigot on +Y lower stave face.
    if (p.hasSpigot) {
      const zTap = clamp(r.h * 0.19, 0.11, r.h * 0.3);
      const rSurf = r.rAt(zTap);
      const spSegs = Math.max(10, Math.round(ds.radialSegs * 0.5));
      sb.part(
        "spigot_collar",
        roundedCyl(0.026, 0.026, 0.004, spSegs, 2, {
          axis: "y",
          at: [0, rSurf - 0.01, zTap],
        }),
        { mat: metalMat("brass"), tris: triCountRevolve(8, spSegs) },
      );
      const spoutPts: Vec3[] = [
        [0, rSurf + 0.006, zTap],
        [0, rSurf + 0.075, zTap],
        [0, rSurf + 0.095, zTap - 0.015],
        [0, rSurf + 0.098, zTap - 0.052],
      ];
      sb.part(
        "spigot_spout",
        tubeAlongPath(spoutPts, 0.012, {
          radialSegs: Math.max(8, ds.minorSegs),
          samplesPerSeg: Math.max(3, Math.round(ds.arcSteps / 3)),
          up: [1, 0, 0],
        }),
        { mat: metalMat("brass"), tris: triCountLoft(8, ds.minorSegs) },
      );
      sb.part(
        "spigot_valve_stem",
        roundedCyl(0.008, 0.044, 0.002, Math.max(8, ds.minorSegs), 1, {
          at: [0, rSurf + 0.052, zTap + 0.004],
        }),
        { mat: metalMat("brass"), tris: triCountRevolve(6, ds.minorSegs) },
      );
      sb.part(
        "spigot_handle",
        roundedBox(0.068, 0.014, 0.012, 0.003, Math.min(2, ds.bevelSegs), {
          at: [0, rSurf + 0.052, zTap + 0.046],
        }),
        { mat: metalMat("brass"), tris: triCountBox(Math.min(2, ds.bevelSegs)) },
      );
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 2. crate — Wooden Shipping / Slatted / Military / Pallet Crate
// ---------------------------------------------------------------------------

const CRATE_PARAMS = {
  style: {
    type: "enum",
    default: "enclosed",
    options: ["enclosed", "slatted", "military", "pallet_box"] as const,
    label: "Style",
    description: "Crate framing archetype (enclosed panel, slatted vent, military, or pallet box)",
  },
  width: {
    type: "number",
    default: 0.9,
    min: 0.35,
    max: 2.0,
    step: 0.02,
    unit: "m",
    label: "Width",
    description: "Outer crate width along X",
  },
  depth: {
    type: "number",
    default: 0.65,
    min: 0.35,
    max: 1.6,
    step: 0.02,
    unit: "m",
    label: "Depth",
    description: "Outer crate depth along Y",
  },
  height: {
    type: "number",
    default: 0.6,
    min: 0.3,
    max: 1.4,
    step: 0.02,
    unit: "m",
    label: "Height",
    description: "Total outer crate height including skids",
  },
  plankCount: {
    type: "integer",
    default: 4,
    min: 2,
    max: 8,
    step: 1,
    label: "Planks per Face",
    description: "Number of horizontal wall boards per face",
  },
  plankThickness: {
    type: "number",
    default: 0.022,
    min: 0.014,
    max: 0.04,
    step: 0.002,
    unit: "m",
    label: "Plank Thickness",
    description: "Thickness of individual siding and lid boards",
  },
  plankGap: {
    type: "number",
    default: 0.006,
    min: 0,
    max: 0.03,
    step: 0.002,
    unit: "m",
    label: "Plank Gap",
    description: "Shadow seam gap between adjacent siding planks",
  },
  frameWidth: {
    type: "number",
    default: 0.068,
    min: 0.04,
    max: 0.12,
    step: 0.004,
    unit: "m",
    label: "Frame Width",
    description: "Face width of corner posts and perimeter batten rails",
  },
  diagonalBrace: {
    type: "boolean",
    default: true,
    label: "Diagonal Brace",
    description: "Add mitered diagonal bracing planks inside side frames",
  },
  doubleBraceX: {
    type: "boolean",
    default: false,
    label: "X-Brace",
    description: "Split opposing diagonal struts into a full X-brace",
  },
  hasSkids: {
    type: "boolean",
    default: true,
    label: "Base Skids",
    description: "Raise crate on forklift-ready wooden base skids",
  },
  skidHeight: {
    type: "number",
    default: 0.075,
    min: 0.04,
    max: 0.12,
    step: 0.005,
    unit: "m",
    label: "Skid Height",
    description: "Clearance height of underside base skids",
  },
  hasCornerBrackets: {
    type: "boolean",
    default: true,
    label: "Corner Brackets",
    description: "Add steel L-shaped reinforcement brackets on crate corners",
  },
  hasHandles: {
    type: "boolean",
    default: true,
    label: "Side Handles",
    description: "Mount forged steel carrying handles on left and right sides",
  },
  hasLatch: {
    type: "boolean",
    default: true,
    label: "Front Latch",
    description: "Add rear hinges and front clasp latch on the lid",
  },
  lidOpenAngle: {
    type: "number",
    default: 0,
    min: 0,
    max: 75,
    step: 1,
    unit: "deg",
    label: "Lid Open Angle",
    description: "Hinge opening angle of the top lid (0 = closed)",
  },
  woodSpecies: {
    type: "enum",
    default: "pine",
    options: ["pine", "oak", "birch", "walnut", "teak", "charred"] as const,
    label: "Wood Species",
    description: "Timber species when paintStyle is natural",
  },
  paintStyle: {
    type: "enum",
    default: "natural",
    options: ["natural", "olive", "sand", "gray", "red", "blue"] as const,
    label: "Paint Style",
    description: "Natural wood grain or matte painted crate finish",
  },
} as const;

type CrateParams = {
  [K in keyof typeof CRATE_PARAMS]: (typeof CRATE_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof CRATE_PARAMS)[K]["default"] extends number
      ? number
      : (typeof CRATE_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedCrate {
  readonly w: number;
  readonly d: number;
  readonly totalH: number;
  readonly skidH: number;
  readonly boxH: number;
  readonly lidT: number;
  readonly bodyH: number;
  readonly plankT: number;
  readonly frameW: number;
  readonly frameT: number;
  readonly gap: number;
  readonly plankCount: number;
  readonly lidPlanks: number;
  readonly useSkids: boolean;
}

function resolveCrate(p: CrateParams): ResolvedCrate {
  const w = p.width;
  const d = p.depth;
  const totalH = p.height;
  const useSkids = p.hasSkids || p.style === "pallet_box";
  const skidH = useSkids ? clamp(p.skidHeight, 0.04, totalH * 0.22) : 0;
  const boxH = totalH - skidH;
  const plankT = clamp(p.plankThickness, 0.014, Math.min(w, d) * 0.09);
  const lidT = plankT * 1.15;
  const bodyH = Math.max(0.14, boxH - lidT);
  const frameW = clamp(p.frameWidth, 0.04, Math.min(w, d, bodyH) * 0.24);
  const frameT = clamp(plankT * 1.05, 0.016, 0.044);
  const rawGap =
    p.style === "slatted" ? Math.max(p.plankGap, 0.022) : p.plankGap;
  const innerH = Math.max(0.06, bodyH - 2 * frameW);
  const maxByH = Math.max(2, Math.floor((innerH + rawGap) / (0.028 + rawGap)));
  const plankCount = Math.min(Math.round(p.plankCount), maxByH);
  const gap = clamp(rawGap, 0, Math.max(0, (innerH - plankCount * 0.022) / Math.max(1, plankCount - 1)));
  const lidPlanks = clamp(Math.round(d / 0.14), 2, 8);

  return {
    w,
    d,
    totalH,
    skidH,
    boxH,
    lidT,
    bodyH,
    plankT,
    frameW,
    frameT,
    gap,
    plankCount,
    lidPlanks,
    useSkids,
  };
}

function estimateCrateTris(p: CrateParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveCrate(p);
  const boxT = triCountBox(Math.max(1, Math.min(3, ds.bevelSegs)));
  let boxes = 0;
  if (r.useSkids) boxes += r.w > 1.2 ? 3 : 2;
  // 4 corner posts + 8 horizontal perimeter rails + floor
  boxes += 4 + 8 + 1;
  // 4 walls * plankCount
  boxes += 4 * r.plankCount;
  // Lid frame + planks
  boxes += 4 + r.lidPlanks;
  if (p.diagonalBrace) boxes += p.doubleBraceX ? 12 : 4;
  if (p.hasCornerBrackets) boxes += 8 * 2;
  if (p.hasLatch) boxes += 5;
  if (p.lidOpenAngle > 0 && p.style !== "slatted") boxes += 4;
  let tris = boxes * boxT;
  if (p.hasHandles) {
    tris += 2 * (triCountBox(1) * 2 + triCountLoft(8, ds.minorSegs));
  }
  if (ds.showSecondary) {
    const nailCount = 16 + r.plankCount * 8;
    tris += nailCount * triCountSphere(6, 5);
  }
  return tris;
}

export const crateTemplate = defineTemplate({
  id: "crate",
  category: "props",
  title: "Wooden Crate",
  description:
    "Framed shipping crate with individual siding planks, base skids, mitered diagonal/X-bracing, steel corner brackets, carrying handles, hinges, latch, and optional open lid.",
  keywords: [
    "crate",
    "wooden crate",
    "shipping crate",
    "cargo box",
    "supply crate",
    "ammo crate",
    "pallet box",
    "storage box",
  ],
  unit: "m",
  params: CRATE_PARAMS,
  estimateTris: (p, detail) => estimateCrateTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveCrate(p);
    const sb = new ScriptBuilder("m", detail, `crate (${p.style})`);
    sb.setGroup("crate");

    const woodClause =
      p.paintStyle === "natural"
        ? resolveWood(p.woodSpecies)
        : p.paintStyle === "olive"
          ? mat("mattePaintOlive")
          : p.paintStyle === "sand"
            ? mat("mattePaintSand")
            : p.paintStyle === "gray"
              ? mat("mattePaintGray")
              : paintMat(p.paintStyle, 0.08, 0.68, "crate_paint");
    const metalClause =
      p.style === "military" ? metalMat("anodized_black") : metalMat("steel");
    const bev = Math.min(0.004, r.plankT * 0.16);
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const triB = triCountBox(bSeg);
    const z0 = r.skidH;

    // 1. Forklift skids resting on z = 0.
    if (r.useSkids) {
      const skidCount = r.w > 1.2 ? 3 : 2;
      const skidW = clamp(r.frameW * 1.15, 0.06, 0.14);
      const xSpan = r.w * 0.5 - skidW * 0.5 - 0.01;
      for (let i = 0; i < skidCount; i++) {
        const x =
          skidCount === 2
            ? i === 0
              ? -xSpan
              : xSpan
            : lerp(-xSpan, xSpan, i / (skidCount - 1));
        sb.part(
          `skid_${i + 1}`,
          roundedBox(skidW, r.d - 0.012, r.skidH + 0.002, bev, bSeg, {
            z0: 0,
            at: [x, 0, 0],
          }),
          { mat: woodClause, tris: triB },
        );
      }
    }

    // 2. Solid floor deck (slightly recessed inside outer plank plane).
    sb.part(
      "floor_deck",
      roundedBox(
        r.w - r.frameT * 2 + 0.008,
        r.d - r.frameT * 2 + 0.008,
        r.plankT,
        bev * 0.6,
        Math.max(1, bSeg - 1),
        { z0, at: [0, 0, z0] },
      ),
      { mat: woodClause, tris: triB },
    );

    // 3. Recessed wall siding planks (front/back/left/right).
    const bayH = Math.max(0.06, r.bodyH - r.frameW * 2);
    const plankH = Math.max(
      0.02,
      (bayH - (r.plankCount - 1) * r.gap) / r.plankCount,
    );
    const innerW = r.w - r.frameW * 2 + 0.01;
    const innerD = r.d - r.frameW * 2 + 0.01;
    const zPlankStart = z0 + r.frameW;

    for (let i = 0; i < r.plankCount; i++) {
      const zp = zPlankStart + i * (plankH + r.gap) + plankH * 0.5;
      // Front (+Y) and Back (-Y)
      const yFace = r.d * 0.5 - r.frameT - r.plankT * 0.5 + 0.004;
      sb.part(
        `front_plank_${i + 1}`,
        roundedBox(innerW, r.plankT, plankH, bev * 0.65, bSeg, {
          at: [0, yFace, zp],
        }),
        { mat: woodClause, tris: triB },
      );
      sb.part(
        `back_plank_${i + 1}`,
        roundedBox(innerW, r.plankT, plankH, bev * 0.65, bSeg, {
          at: [0, -yFace, zp],
        }),
        { mat: woodClause, tris: triB },
      );
      // Left (-X) and Right (+X)
      const xFace = r.w * 0.5 - r.frameT - r.plankT * 0.5 + 0.004;
      sb.part(
        `left_plank_${i + 1}`,
        roundedBox(r.plankT, innerD, plankH, bev * 0.65, bSeg, {
          at: [-xFace, 0, zp],
        }),
        { mat: woodClause, tris: triB },
      );
      sb.part(
        `right_plank_${i + 1}`,
        roundedBox(r.plankT, innerD, plankH, bev * 0.65, bSeg, {
          at: [xFace, 0, zp],
        }),
        { mat: woodClause, tris: triB },
      );
    }

    // 4. Exterior perimeter framing (4 vertical posts + 8 horizontal rails).
    const postOffsets: readonly (readonly [number, number, string])[] = [
      [-r.w * 0.5 + r.frameW * 0.5, -r.d * 0.5 + r.frameW * 0.5, "bl"],
      [r.w * 0.5 - r.frameW * 0.5, -r.d * 0.5 + r.frameW * 0.5, "br"],
      [-r.w * 0.5 + r.frameW * 0.5, r.d * 0.5 - r.frameW * 0.5, "fl"],
      [r.w * 0.5 - r.frameW * 0.5, r.d * 0.5 - r.frameW * 0.5, "fr"],
    ];
    for (const [px, py, tag] of postOffsets) {
      sb.part(
        `corner_post_${tag}`,
        roundedBox(r.frameW, r.frameW, r.bodyH, bev, bSeg, {
          z0,
          at: [px, py, z0],
        }),
        { mat: woodClause, tris: triB },
      );
    }

    const railZLevels: readonly (readonly [number, string])[] = [
      [z0 + r.frameW * 0.5, "bot"],
      [z0 + r.bodyH - r.frameW * 0.5, "top"],
    ];
    for (const [rz, rtag] of railZLevels) {
      // Front/back X-rails
      for (const sgn of [-1, 1] as const) {
        sb.part(
          `rail_${rtag}_${sgn > 0 ? "front" : "back"}`,
          roundedBox(r.w - r.frameW * 0.4, r.frameT, r.frameW, bev, bSeg, {
            at: [0, sgn * (r.d * 0.5 - r.frameT * 0.5), rz],
          }),
          { mat: woodClause, tris: triB },
        );
      }
      // Left/right Y-rails
      for (const sgn of [-1, 1] as const) {
        sb.part(
          `rail_${rtag}_${sgn > 0 ? "right" : "left"}`,
          roundedBox(r.frameT, r.d - r.frameW * 0.4, r.frameW, bev, bSeg, {
            at: [sgn * (r.w * 0.5 - r.frameT * 0.5), 0, rz],
          }),
          { mat: woodClause, tris: triB },
        );
      }
    }

    // 5. Mitered diagonal Z-bracing (and optional non-overlapping X-brace).
    if (p.diagonalBrace && bayH > 0.14) {
      const zCenter = z0 + r.bodyH * 0.5;
      const braceW = clamp(r.frameW * 0.85, 0.03, Math.min(r.w, r.d, bayH) * 0.25);
      const braceT = Math.max(0.014, r.frameT * 0.92);

      // Front & Back diagonal braces
      const fbHalfW = Math.max(0.06, r.w * 0.5 - r.frameW + 0.004);
      const diagFB = clippedDiagonal2d(fbHalfW, bayH * 0.5 + 0.004, braceW, 1);
      for (const sgn of [-1, 1] as const) {
        const y0b = sgn > 0 ? r.d * 0.5 - braceT : -r.d * 0.5;
        sb.part(
          `brace_${sgn > 0 ? "front" : "back"}`,
          extrudeXZ(diagFB, y0b, y0b + braceT, {
            bevelWidth: bev * 0.6,
            bevelEdges: "outer_rim",
            bevelSegs: Math.max(1, bSeg - 1),
            smoothAngle: 42,
            at: [0, 0, zCenter],
          }),
          { mat: woodClause, tris: triB * 2 },
        );
        if (p.doubleBraceX) {
          const crossFB = clippedDiagonal2d(
            fbHalfW,
            bayH * 0.5 + 0.004,
            braceW * 0.9,
            -1,
          );
          const insetY = sgn > 0 ? y0b + 0.002 : y0b + 0.002;
          sb.part(
            `xbrace_${sgn > 0 ? "front" : "back"}`,
            extrudeXZ(crossFB, insetY, insetY + braceT * 0.82, {
              bevelWidth: bev * 0.4,
              bevelEdges: "outer_rim",
              bevelSegs: 1,
              smoothAngle: 40,
              at: [0, 0, zCenter],
            }),
            { mat: woodClause, tris: triB * 2 },
          );
        }
      }

      // Left & Right diagonal braces
      const lrHalfW = Math.max(0.06, r.d * 0.5 - r.frameW + 0.004);
      const diagLR = clippedDiagonal2d(lrHalfW, bayH * 0.5 + 0.004, braceW, 1);
      for (const sgn of [-1, 1] as const) {
        const x0b = sgn > 0 ? r.w * 0.5 - braceT : -r.w * 0.5;
        sb.part(
          `brace_${sgn > 0 ? "right" : "left"}`,
          extrudeYZ(diagLR, x0b, x0b + braceT, {
            bevelWidth: bev * 0.6,
            bevelEdges: "outer_rim",
            bevelSegs: Math.max(1, bSeg - 1),
            smoothAngle: 42,
            at: [0, 0, zCenter],
          }),
          { mat: woodClause, tris: triB * 2 },
        );
      }
    }

    // 6. Hinged top lid (pivots cleanly around rear edge y = -d/2).
    const lidZ = z0 + r.bodyH;
    const lidAngle = clamp(p.lidOpenAngle, 0, 75);
    const pivotMove = (expr: string): string =>
      expr + rot(lidAngle, 0, 0) + move(0, -r.d * 0.5, lidZ);

    const lidPlankW = Math.max(
      0.03,
      (r.d - (r.lidPlanks - 1) * r.gap) / r.lidPlanks,
    );
    for (let i = 0; i < r.lidPlanks; i++) {
      const ly = i * (lidPlankW + r.gap) + lidPlankW * 0.5;
      sb.part(
        `lid_plank_${i + 1}`,
        pivotMove(
          roundedBox(r.w, lidPlankW, r.lidT, bev * 0.7, bSeg, {
            at: [0, ly, r.lidT * 0.5],
          }),
        ),
        { mat: woodClause, tris: triB },
      );
    }
    // Two underside stiffener battens on the lid so underside looks detailed when open.
    for (const sgn of [-1, 1] as const) {
      sb.part(
        `lid_batten_${sgn > 0 ? "right" : "left"}`,
        pivotMove(
          roundedBox(
            r.frameW * 0.85,
            r.d - r.frameW * 2.2,
            r.plankT * 0.85,
            bev * 0.5,
            1,
            { at: [sgn * (r.w * 0.5 - r.frameW * 1.4), r.d * 0.5, -r.plankT * 0.35] },
          ),
        ),
        { mat: woodClause, tris: triCountBox(1) },
      );
    }

    // 7. Steel corner reinforcement brackets wrapping all 8 corners.
    if (p.hasCornerBrackets) {
      const brLen = clamp(r.frameW * 1.45, 0.06, 0.14);
      const brH = clamp(r.frameW * 0.82, 0.036, 0.09);
      const brT = 0.005;
      for (const sx of [-1, 1] as const) {
        for (const sy of [-1, 1] as const) {
          for (const sz of [0, 1] as const) {
            const bz = sz === 0 ? z0 + brH * 0.5 + 0.004 : z0 + r.bodyH - brH * 0.5 - 0.004;
            const tag = `${sz ? "t" : "b"}_${sy > 0 ? "f" : "r"}_${sx > 0 ? "r" : "l"}`;
            sb.part(
              `bracket_x_${tag}`,
              roundedBox(brLen, brT, brH, 0.001, 1, {
                at: [
                  sx * (r.w * 0.5 - brLen * 0.5 + brT * 0.4),
                  sy * (r.d * 0.5 + brT * 0.35),
                  bz,
                ],
              }),
              { mat: metalClause, tris: triCountBox(1) },
            );
            sb.part(
              `bracket_y_${tag}`,
              roundedBox(brT, brLen, brH, 0.001, 1, {
                at: [
                  sx * (r.w * 0.5 + brT * 0.35),
                  sy * (r.d * 0.5 - brLen * 0.5 + brT * 0.4),
                  bz,
                ],
              }),
              { mat: metalClause, tris: triCountBox(1) },
            );
          }
        }
      }
    }

    // 8. Forged steel side carrying handles.
    if (p.hasHandles) {
      const hZ = z0 + r.bodyH * 0.62;
      const hSpan = Math.min(0.16, r.d * 0.32);
      const hProj = 0.042;
      for (const sgn of [-1, 1] as const) {
        const xWall = sgn * (r.w * 0.5);
        for (const ySgn of [-1, 1] as const) {
          sb.part(
            `handle_plate_${sgn > 0 ? "r" : "l"}_${ySgn > 0 ? "f" : "b"}`,
            roundedBox(0.012, 0.036, 0.048, 0.002, 1, {
              at: [xWall + sgn * 0.004, ySgn * hSpan * 0.5, hZ],
            }),
            { mat: metalClause, tris: triCountBox(1) },
          );
        }
        const loopPts: Vec3[] = [
          [xWall + sgn * 0.005, -hSpan * 0.5, hZ],
          [xWall + sgn * hProj, -hSpan * 0.48, hZ - 0.016],
          [xWall + sgn * hProj, hSpan * 0.48, hZ - 0.016],
          [xWall + sgn * 0.005, hSpan * 0.5, hZ],
        ];
        sb.part(
          `handle_bar_${sgn > 0 ? "r" : "l"}`,
          tubeAlongPath(loopPts, 0.0085, {
            radialSegs: Math.max(8, ds.minorSegs),
            samplesPerSeg: Math.max(3, Math.round(ds.arcSteps / 3)),
            up: [0, 0, 1],
          }),
          { mat: metalClause, tris: triCountLoft(8, ds.minorSegs) },
        );
      }
    }

    // 9. Rear hinges and front clasp latch.
    if (p.hasLatch) {
      const hingeX = Math.min(r.w * 0.34, r.w * 0.5 - r.frameW - 0.06);
      for (const sgn of [-1, 1] as const) {
        sb.part(
          `hinge_barrel_${sgn > 0 ? "r" : "l"}`,
          roundedCyl(0.011, 0.072, 0.002, Math.max(8, ds.minorSegs), 1, {
            axis: "x",
            at: [sgn * hingeX - 0.036, -r.d * 0.5 - 0.004, lidZ],
          }),
          { mat: metalClause, tris: triCountRevolve(6, ds.minorSegs) },
        );
      }
      // Front hasp plate (stays attached to crate front) + lid staple leaf.
      sb.part(
        "latch_catch_plate",
        roundedBox(0.056, 0.01, 0.072, 0.002, 1, {
          at: [0, r.d * 0.5 + 0.005, lidZ - 0.044],
        }),
        { mat: metalClause, tris: triCountBox(1) },
      );
      sb.part(
        "latch_staple",
        roundedBox(0.016, 0.026, 0.026, 0.003, 1, {
          at: [0, r.d * 0.5 + 0.018, lidZ - 0.042],
        }),
        { mat: metalMat("brass"), tris: triCountBox(1) },
      );
      sb.part(
        "latch_hasp",
        pivotMove(
          roundedBox(0.038, 0.008, 0.068, 0.002, 1, {
            at: [0, r.d + 0.009, -0.024],
          }),
        ),
        { mat: metalClause, tris: triCountBox(1) },
      );
    }

    // 10. Instanced fastener nails along front/back framing rails.
    if (ds.showSecondary) {
      const nailPts: Vec3[] = [];
      const railZs = [z0 + r.frameW * 0.5, z0 + r.bodyH - r.frameW * 0.5];
      const xCount = Math.max(4, Math.min(8, Math.round(r.w / 0.22)));
      for (const rz of railZs) {
        for (let k = 0; k < xCount; k++) {
          const x = lerp(-r.w * 0.5 + r.frameW * 0.5, r.w * 0.5 - r.frameW * 0.5, k / (xCount - 1));
          nailPts.push([x, r.d * 0.5 + 0.001, rz], [x, -r.d * 0.5 - 0.001, rz]);
        }
      }
      const nailProto = sb.temp(
        "nail_head",
        ellipsoid(0.0055, 0.0055, 0.0055, 6, 5),
        metalClause,
      );
      sb.inst(nailProto, nailPts, {
        group: "crate/hardware",
        trisPerInst: triCountSphere(6, 5),
      });
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 3. street_lamp — Victorian / Gooseneck / Modern / Double-Lantern Street Lamp
// ---------------------------------------------------------------------------

const STREET_LAMP_PARAMS = {
  style: {
    type: "enum",
    default: "victorian",
    options: ["victorian", "gooseneck", "modern", "double_lantern"] as const,
    label: "Style",
    description: "Architectural luminaire archetype",
  },
  totalHeight: {
    type: "number",
    default: 4.0,
    min: 2.2,
    max: 8.0,
    step: 0.1,
    unit: "m",
    label: "Total Height",
    description: "Overall street lamp height above ground",
  },
  baseRadius: {
    type: "number",
    default: 0.2,
    min: 0.12,
    max: 0.34,
    step: 0.01,
    unit: "m",
    label: "Base Radius",
    description: "Footprint radius of the pedestal base flange",
  },
  baseHeight: {
    type: "number",
    default: 0.8,
    min: 0.35,
    max: 1.4,
    step: 0.05,
    unit: "m",
    label: "Base Height",
    description: "Height of the lower cast pedestal section",
  },
  poleRadius: {
    type: "number",
    default: 0.06,
    min: 0.035,
    max: 0.11,
    step: 0.005,
    unit: "m",
    label: "Pole Radius",
    description: "Lower shaft radius right above the pedestal collar",
  },
  poleTaper: {
    type: "number",
    default: 0.72,
    min: 0.5,
    max: 1.0,
    step: 0.02,
    label: "Pole Taper",
    description: "Top-to-bottom radius ratio of the vertical shaft",
  },
  fluteCount: {
    type: "integer",
    default: 8,
    min: 0,
    max: 16,
    step: 1,
    label: "Shaft Flutes",
    description: "Classical vertical flutes carved along the shaft (0 = smooth)",
  },
  armReach: {
    type: "number",
    default: 0.85,
    min: 0.35,
    max: 1.8,
    step: 0.05,
    unit: "m",
    label: "Arm Reach",
    description: "Horizontal cantilever offset of luminaire arm(s)",
  },
  armRise: {
    type: "number",
    default: 0.42,
    min: 0.1,
    max: 0.9,
    step: 0.02,
    unit: "m",
    label: "Arm Rise",
    description: "Vertical rise of gooseneck or modern boom above shaft collar",
  },
  headSize: {
    type: "number",
    default: 0.32,
    min: 0.18,
    max: 0.55,
    step: 0.02,
    unit: "m",
    label: "Head Size",
    description: "Width/diameter scale of the lantern cage or luminaire head",
  },
  hasFinial: {
    type: "boolean",
    default: true,
    label: "Finial Spire",
    description: "Add ornamental top spire finial on lantern caps",
  },
  hasAccessHatch: {
    type: "boolean",
    default: true,
    label: "Access Hatch",
    description: "Add electrical service hatch panel with lock on pedestal",
  },
  hasBaseBolts: {
    type: "boolean",
    default: true,
    label: "Anchor Bolts",
    description: "Add hex anchor bolts around base mounting flange",
  },
  boltCount: {
    type: "integer",
    default: 4,
    min: 4,
    max: 8,
    step: 1,
    label: "Bolt Count",
    description: "Number of anchor bolts spaced around flange plate",
  },
  hasScrollBrace: {
    type: "boolean",
    default: true,
    label: "Support Brace",
    description: "Add decorative scroll or gusset brace under cantilevered arms",
  },
  lightTemp: {
    type: "enum",
    default: "warm",
    options: ["warm", "cool", "amber"] as const,
    label: "Light Temp",
    description: "Emissive color temperature of bulb or LED diffuser",
  },
  finish: {
    type: "enum",
    default: "cast_iron",
    options: [
      "cast_iron",
      "dark_steel",
      "bronze",
      "anodized_black",
      "green",
      "gray",
    ] as const,
    label: "Finish",
    description: "Metal coating finish for pole, base, and housings",
  },
} as const;

type StreetLampParams = {
  [K in keyof typeof STREET_LAMP_PARAMS]: (typeof STREET_LAMP_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof STREET_LAMP_PARAMS)[K]["default"] extends number
      ? number
      : (typeof STREET_LAMP_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedLamp {
  readonly totalH: number;
  readonly baseR: number;
  readonly baseH: number;
  readonly poleR: number;
  readonly topR: number;
  readonly headS: number;
  readonly armReach: number;
  readonly armRise: number;
  readonly shaftTopZ: number;
  readonly fluteCount: number;
}

function resolveLamp(p: StreetLampParams): ResolvedLamp {
  const totalH = p.totalHeight;
  const baseR = Math.max(p.baseRadius, p.poleRadius * 1.9);
  const baseH = clamp(p.baseHeight, 0.3, totalH * 0.36);
  const poleR = clamp(p.poleRadius, 0.035, baseR * 0.48);
  const topR = poleR * p.poleTaper;
  const headS = clamp(p.headSize, 0.18, totalH * 0.18);
  const armRise = clamp(p.armRise, 0.1, totalH * 0.24);
  const armReach = clamp(p.armReach, 0.35, totalH * 0.48);
  const headReserve =
    p.style === "victorian"
      ? headS * 2.1
      : p.style === "double_lantern"
        ? headS * 2.0
        : armRise + 0.1;
  const shaftTopZ = Math.max(baseH + 0.45, totalH - headReserve);
  const fluteCount = p.style === "modern" ? 0 : Math.round(p.fluteCount);
  return {
    totalH,
    baseR,
    baseH,
    poleR,
    topR,
    headS,
    armReach,
    armRise,
    shaftTopZ,
    fluteCount,
  };
}

/** Emit a complete 6-sided Victorian lantern head centered at `(cx, cy, zBase)`. */
function emitVictorianLantern(
  sb: ScriptBuilder,
  prefix: string,
  cx: number,
  cy: number,
  zBase: number,
  size: number,
  hasFinial: boolean,
  metalClause: string,
  emissiveClause: string,
  detail: Detail,
): number {
  const ds = getDetailSpec(detail);
  const segs = ds.radialSegs;
  const cageH = size * 0.92;
  const rBot = size * 0.34;
  const rTop = size * 0.56;
  const zCageBot = zBase + size * 0.22;
  const zCageTop = zCageBot + cageH;
  let tris = 0;

  // Lower saucer collar.
  const saucerPts: Vec2[] = [
    [0, zBase],
    [rBot * 0.48, zBase],
    [rBot * 0.65, zBase + size * 0.1],
    [rBot * 1.05, zCageBot - 0.01],
    [rBot * 1.08, zCageBot + 0.012],
    [0, zCageBot + 0.012],
  ];
  sb.part(`${prefix}_base`, lathe(saucerPts, segs, { at: [cx, cy, 0] }), {
    mat: metalClause,
    tris: triCountRevolve(saucerPts.length, segs),
  });
  tris += triCountRevolve(saucerPts.length, segs);

  // 6 angled corner mullions lining up with vertex angles of segs=6 glass cage.
  const mulR = clamp(size * 0.036, 0.008, 0.02);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6;
    const p0: Vec3 = [cx + rBot * Math.cos(a), cy + rBot * Math.sin(a), zCageBot];
    const p1: Vec3 = [cx + rTop * Math.cos(a), cy + rTop * Math.sin(a), zCageTop];
    sb.part(
      `${prefix}_mullion_${i + 1}`,
      capsule(p0, p1, mulR, mulR * 0.92, Math.max(8, Math.round(ds.minorSegs * 0.6)), 2),
      { mat: metalClause, tris: triCountLoft(6, Math.max(8, Math.round(ds.minorSegs * 0.6))) },
    );
    tris += triCountLoft(6, Math.max(8, Math.round(ds.minorSegs * 0.6)));
  }

  // Hollow hexagonal glass enclosure panes.
  sb.part(
    `${prefix}_glass`,
    frustumSleeve(
      rBot * 0.95,
      rTop * 0.95,
      rBot * 0.89,
      rTop * 0.89,
      zCageBot + 0.01,
      zCageTop - 0.008,
      6,
      0,
    ) + move(cx, cy, 0),
    { mat: mat("glassClear"), tris: 48 },
  );
  tris += 48;

  // Inner brass socket + glowing filament bulb.
  sb.part(
    `${prefix}_bulb_socket`,
    roundedCyl(size * 0.08, size * 0.14, 0.004, Math.max(8, ds.minorSegs), 1, {
      at: [cx, cy, zCageBot + 0.012],
    }),
    { mat: metalMat("brass"), tris: triCountRevolve(6, ds.minorSegs) },
  );
  sb.part(
    `${prefix}_bulb`,
    ellipsoid(
      size * 0.13,
      size * 0.13,
      size * 0.19,
      Math.max(10, Math.round(segs * 0.6)),
      Math.max(8, Math.round(ds.minorSegs * 0.7)),
      { at: [cx, cy, zCageBot + size * 0.34] },
    ),
    { mat: emissiveClause, tris: triCountSphere(segs * 0.6, ds.minorSegs * 0.7) },
  );
  tris += triCountSphere(segs * 0.6, ds.minorSegs * 0.7);

  // Flared pagoda hood roof.
  const hoodH = size * 0.62;
  const hoodPts: Vec2[] = [
    [0, zCageTop - 0.005],
    [rTop * 1.18, zCageTop - 0.005],
    [rTop * 1.24, zCageTop + 0.02],
    [rTop * 1.02, zCageTop + hoodH * 0.25],
    [rTop * 0.64, zCageTop + hoodH * 0.58],
    [rTop * 0.26, zCageTop + hoodH * 0.85],
    [rTop * 0.14, zCageTop + hoodH],
    [0, zCageTop + hoodH],
  ];
  sb.part(`${prefix}_hood`, lathe(hoodPts, segs, { at: [cx, cy, 0] }), {
    mat: metalClause,
    tris: triCountRevolve(hoodPts.length, segs),
  });
  tris += triCountRevolve(hoodPts.length, segs);

  if (hasFinial) {
    const fz = zCageTop + hoodH - 0.004;
    const fPts: Vec2[] = [
      [0, fz],
      [size * 0.075, fz + size * 0.04],
      [size * 0.04, fz + size * 0.14],
      [size * 0.022, fz + size * 0.28],
      [0.005, fz + size * 0.44],
      [0, fz + size * 0.46],
    ];
    sb.part(`${prefix}_finial`, lathe(fPts, segs, { at: [cx, cy, 0] }), {
      mat: metalClause,
      tris: triCountRevolve(fPts.length, segs),
    });
    tris += triCountRevolve(fPts.length, segs);
  }
  return tris;
}

function estimateLampTris(p: StreetLampParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveLamp(p);
  let tris = triCountRevolve(11, ds.radialSegs) + triCountBox(Math.min(2, ds.bevelSegs));
  tris += r.fluteCount > 0 ? triCountLoft(ds.loftStations, Math.min(128, r.fluteCount * 4)) : triCountRevolve(6, ds.radialSegs);
  if (p.hasBaseBolts) tris += p.boltCount * triCountCyl(6, 1);
  if (p.hasAccessHatch && ds.showSecondary) tris += triCountBox(1) * 2;
  if (p.style === "victorian") {
    tris += triCountRevolve(24, ds.radialSegs) + 6 * triCountLoft(6, ds.minorSegs) + 48 + triCountSphere(ds.radialSegs * 0.6, ds.minorSegs * 0.7);
  } else if (p.style === "double_lantern") {
    tris += 2 * (triCountRevolve(24, ds.radialSegs) + 6 * triCountLoft(6, ds.minorSegs) + 48) + triCountLoft(10, ds.minorSegs);
  } else if (p.style === "gooseneck") {
    tris += triCountLoft(ds.arcSteps + 4, ds.minorSegs) + triCountRevolve(12, ds.radialSegs) + triCountSphere(ds.radialSegs * 0.6, ds.minorSegs * 0.7);
  } else {
    tris += triCountBox(ds.bevelSegs) * 4 + (ds.showMicro ? 6 * triCountBox(1) : 0);
  }
  return tris;
}

export const streetLampTemplate = defineTemplate({
  id: "street_lamp",
  category: "props",
  title: "Street Lamp",
  description:
    "Architectural street lamp post supporting Victorian lantern, gooseneck reflector, modern LED cantilever, and double-lantern styles with fluted shafts, anchor bolts, access hatch, and emissive optics.",
  keywords: [
    "street lamp",
    "lamp post",
    "lamppost",
    "streetlight",
    "lantern post",
    "victorian lamp",
    "light pole",
    "outdoor lamp",
  ],
  unit: "m",
  params: STREET_LAMP_PARAMS,
  estimateTris: (p, detail) => estimateLampTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveLamp(p);
    const sb = new ScriptBuilder("m", detail, `street_lamp (${p.style})`);
    sb.setGroup("street_lamp");

    const metalClause = resolveFinish(p.finish);
    const emissiveClause =
      p.lightTemp === "cool"
        ? mat("emissiveCool")
        : p.lightTemp === "amber"
          ? mat("emissiveAmber")
          : mat("emissiveWarm");
    const segs = ds.radialSegs;

    // 1. Base mounting flange plate.
    const flangeH = 0.042;
    const flangeProf =
      p.style === "modern"
        ? roundedRect2d(r.baseR * 2.1, r.baseR * 2.1, r.baseR * 0.25, Math.max(2, Math.round(ds.curveSegs / 4)))
        : polygonRegular2d(r.baseR * 1.12, 8, Math.PI / 8);
    sb.part(
      "base_flange",
      extrudeProfile(flangeProf, 0, flangeH, {
        bevelWidth: 0.008,
        bevelEdges: "outer_rim",
        bevelSegs: Math.max(1, Math.min(3, ds.bevelSegs)),
        smoothAngle: 42,
      }),
      { mat: metalClause, tris: triCountBox(Math.min(3, ds.bevelSegs)) },
    );

    if (p.hasBaseBolts) {
      const boltProto = sb.temp(
        "anchor_bolt",
        hexBoltHead(0.017, 0.022, 6, 1),
        metalMat("stainless"),
      );
      sb.inst(boltProto, circlePts3d(r.baseR * 0.85, flangeH - 0.002, p.boltCount, Math.PI / 4), {
        group: "street_lamp/hardware",
        trisPerInst: triCountCyl(6, 1),
      });
    }

    // 2. Stepped pedestal plinth with molding rings.
    const pedPts: Vec2[] =
      p.style === "modern"
        ? [
            [0, flangeH - 0.004],
            [r.baseR * 0.72, flangeH - 0.004],
            [r.baseR * 0.7, flangeH + r.baseH * 0.14],
            [r.poleR * 1.25, flangeH + r.baseH * 0.24],
            [r.poleR * 1.18, r.baseH],
            [0, r.baseH],
          ]
        : [
            [0, flangeH - 0.004],
            [r.baseR * 0.92, flangeH - 0.004],
            [r.baseR * 0.92, flangeH + r.baseH * 0.12],
            [r.baseR * 0.76, flangeH + r.baseH * 0.22],
            [r.baseR * 0.68, flangeH + r.baseH * 0.3],
            [r.baseR * 0.56, r.baseH * 0.78],
            [r.baseR * 0.64, r.baseH * 0.85],
            [r.baseR * 0.52, r.baseH * 0.91],
            [r.poleR * 1.38, r.baseH * 0.96],
            [r.poleR * 1.22, r.baseH],
            [0, r.baseH],
          ];
    sb.part("pedestal", lathe(pedPts, segs, { smoothAngle: 50 }), {
      mat: metalClause,
      tris: triCountRevolve(pedPts.length, segs),
    });

    // Optional electrical access hatch door on pedestal front (+Y).
    if (p.hasAccessHatch && ds.showSecondary) {
      const hatchZ = flangeH + r.baseH * 0.48;
      const hatchR = p.style === "modern" ? r.poleR * 1.18 : r.baseR * 0.56;
      sb.part(
        "access_hatch",
        roundedBox(
          Math.min(0.11, hatchR * 1.05),
          0.022,
          Math.min(0.28, r.baseH * 0.38),
          0.004,
          1,
          { at: [0, hatchR, hatchZ] },
        ),
        { mat: metalClause, tris: triCountBox(1) },
      );
      sb.part(
        "hatch_lock",
        roundedCyl(0.008, 0.012, 0.002, 8, 1, {
          axis: "y",
          at: [0.028, hatchR + 0.006, hatchZ],
        }),
        { mat: metalMat("brushed"), tris: triCountRevolve(6, 8) },
      );
    }

    // 3. Vertical tapered pole shaft (fluted or smooth).
    if (r.fluteCount > 0) {
      const segsPerFlute = Math.max(2, Math.min(6, Math.floor(128 / r.fluteCount)));
      const nLoft = Math.min(128, r.fluteCount * segsPerFlute);
      const zStations = Array.from({ length: ds.loftStations }, (_, i) =>
        lerp(r.baseH - 0.02, r.shaftTopZ, i / (ds.loftStations - 1)),
      );
      sb.part(
        "pole_shaft",
        loftByFn(
          zStations,
          (z, t, angle) => {
            const baseShaftR = lerp(r.poleR, r.topR, t);
            const endFade = Math.sin(Math.PI * clamp(t, 0.05, 0.95));
            const flute =
              Math.max(0, Math.cos(angle * r.fluteCount)) *
              baseShaftR *
              0.08 *
              endFade;
            const rr = baseShaftR - flute;
            return [rr * Math.cos(angle), rr * Math.sin(angle)] as const;
          },
          nLoft,
          "z",
          { smoothAngle: 44 },
        ),
        { mat: metalClause, tris: triCountLoft(ds.loftStations, nLoft) },
      );
    } else {
      const shaftPts: Vec2[] = [
        [0, r.baseH - 0.02],
        [r.poleR, r.baseH - 0.02],
        [r.topR, r.shaftTopZ],
        [0, r.shaftTopZ],
      ];
      sb.part("pole_shaft", lathe(shaftPts, segs, { smoothAngle: 52 }), {
        mat: metalClause,
        tris: triCountRevolve(shaftPts.length, segs),
      });
    }

    // Upper neck collar ring.
    const neckPts: Vec2[] = [
      [0, r.shaftTopZ - 0.08],
      [r.topR * 1.15, r.shaftTopZ - 0.06],
      [r.topR * 1.55, r.shaftTopZ - 0.02],
      [r.topR * 1.38, r.shaftTopZ + 0.025],
      [0, r.shaftTopZ + 0.025],
    ];
    sb.part("neck_collar", lathe(neckPts, segs, { smoothAngle: 50 }), {
      mat: metalClause,
      tris: triCountRevolve(neckPts.length, segs),
    });

    // 4. Style-specific head & arm assemblies.
    if (p.style === "victorian") {
      emitVictorianLantern(
        sb,
        "lantern",
        0,
        0,
        r.shaftTopZ + 0.015,
        r.headS,
        p.hasFinial,
        metalClause,
        emissiveClause,
        detail,
      );
    } else if (p.style === "double_lantern") {
      const span = r.armReach * 0.85;
      const barZ = r.shaftTopZ + 0.14;
      sb.part(
        "cross_arm",
        roundedCyl(r.topR * 0.72, span * 2, 0.008, Math.max(10, ds.minorSegs), 2, {
          axis: "x",
          at: [-span, 0, barZ],
        }),
        { mat: metalClause, tris: triCountRevolve(8, ds.minorSegs) },
      );
      if (p.hasFinial) {
        sb.part(
          "center_finial",
          lathe(
            [
              [0, r.shaftTopZ + 0.01],
              [r.topR * 1.1, r.shaftTopZ + 0.08],
              [r.topR * 0.65, barZ + 0.08],
              [r.topR * 0.28, barZ + 0.22],
              [0, barZ + 0.34],
            ],
            segs,
          ),
          { mat: metalClause, tris: triCountRevolve(5, segs) },
        );
      }
      if (p.hasScrollBrace) {
        for (const sgn of [-1, 1] as const) {
          const bracePts: Vec3[] = [
            [sgn * r.topR * 0.9, 0, r.shaftTopZ - 0.34],
            [sgn * span * 0.45, 0, r.shaftTopZ - 0.14],
            [sgn * span * 0.78, 0, barZ - 0.01],
          ];
          sb.part(
            `arm_brace_${sgn > 0 ? "r" : "l"}`,
            tubeAlongPath(bracePts, r.topR * 0.28, {
              radialSegs: Math.max(8, ds.minorSegs),
              samplesPerSeg: Math.max(4, Math.round(ds.arcSteps / 2)),
              up: [0, 1, 0],
            }),
            { mat: metalClause, tris: triCountLoft(ds.arcSteps, ds.minorSegs) },
          );
        }
      }
      emitVictorianLantern(sb, "lantern_l", -span, 0, barZ + 0.015, r.headS * 0.9, p.hasFinial, metalClause, emissiveClause, detail);
      emitVictorianLantern(sb, "lantern_r", span, 0, barZ + 0.015, r.headS * 0.9, p.hasFinial, metalClause, emissiveClause, detail);
    } else if (p.style === "gooseneck") {
      const neckPts3: Vec3[] = [
        [0, 0, r.shaftTopZ - 0.02],
        [r.armReach * 0.1, 0, r.shaftTopZ + r.armRise * 0.78],
        [r.armReach * 0.56, 0, r.shaftTopZ + r.armRise * 1.12],
        [r.armReach * 0.96, 0, r.shaftTopZ + r.armRise * 0.65],
        [r.armReach, 0, r.shaftTopZ + r.armRise * 0.3],
      ];
      sb.part(
        "gooseneck_arm",
        tubeAlongPath(neckPts3, r.topR * 0.58, {
          radialSegs: Math.max(10, Math.round(segs * 0.7)),
          samplesPerSeg: Math.max(4, Math.round(ds.arcSteps / 2)),
          up: [0, 1, 0],
        }),
        { mat: metalClause, tris: triCountLoft(ds.arcSteps + 4, ds.minorSegs) },
      );
      if (p.hasScrollBrace) {
        const sPts: Vec3[] = [
          [r.topR * 0.7, 0, r.shaftTopZ - 0.36],
          [r.armReach * 0.28, 0, r.shaftTopZ + r.armRise * 0.15],
          [r.armReach * 0.54, 0, r.shaftTopZ + r.armRise * 0.95],
        ];
        sb.part(
          "scroll_brace",
          tubeAlongPath(sPts, r.topR * 0.26, {
            radialSegs: Math.max(8, ds.minorSegs),
            samplesPerSeg: Math.max(4, Math.round(ds.arcSteps / 2)),
            up: [0, 1, 0],
          }),
          { mat: metalClause, tris: triCountLoft(ds.arcSteps, ds.minorSegs) },
        );
      }
      // Flared conical bell shade with hollow underside and warm glass globe.
      const zBell = r.shaftTopZ + r.armRise * 0.3;
      const shR = r.headS * 0.65;
      const shH = r.headS * 0.52;
      const shadePts: Vec2[] = [
        [0, zBell + 0.06],
        [r.topR * 1.1, zBell + 0.04],
        [r.topR * 1.15, zBell - 0.04],
        [Math.max(r.topR * 1.22, shR * 0.45), Math.min(zBell - 0.055, zBell - shH * 0.28)],
        [shR * 0.92, zBell - shH * 0.78],
        [shR, zBell - shH],
        [shR * 0.86, zBell - shH],
        [shR * 0.70, zBell - shH * 0.70],
        [shR * 0.26, zBell - shH * 0.46],
        [0, zBell - shH * 0.58],
      ];
      sb.part(
        "reflector_shade",
        lathe(shadePts, segs, { at: [r.armReach, 0, 0] }),
        { mat: metalClause, tris: triCountRevolve(shadePts.length, segs) },
      );
      sb.part(
        "lamp_globe",
        ellipsoid(
          shR * 0.34,
          shR * 0.34,
          shR * 0.42,
          Math.max(12, Math.round(segs * 0.7)),
          Math.max(8, Math.round(ds.minorSegs * 0.8)),
          { at: [r.armReach, 0, zBell - shH * 0.68] },
        ),
        { mat: emissiveClause, tris: triCountSphere(segs * 0.7, ds.minorSegs * 0.8) },
      );
    } else {
      // Modern sleek cantilever LED street lamp.
      const armProf: Vec2[] = [
        [-r.topR * 0.4, r.shaftTopZ - 0.06],
        [r.armReach, r.shaftTopZ + r.armRise - 0.035],
        [r.armReach, r.shaftTopZ + r.armRise + 0.035],
        [-r.topR * 0.4, r.shaftTopZ + 0.06],
      ];
      sb.part(
        "cantilever_boom",
        extrudeXZ(armProf, -r.topR * 0.78, r.topR * 0.78, {
          bevelWidth: 0.008,
          bevelEdges: "outer_rim",
          bevelSegs: Math.max(1, Math.min(3, ds.bevelSegs)),
          smoothAngle: 45,
        }),
        { mat: metalClause, tris: triCountBox(Math.min(3, ds.bevelSegs)) },
      );
      if (p.hasScrollBrace) {
        const gusset: Vec2[] = [
          [r.topR * 0.6, r.shaftTopZ - 0.28],
          [r.armReach * 0.45, r.shaftTopZ + r.armRise * 0.35],
          [r.topR * 0.6, r.shaftTopZ - 0.02],
        ];
        sb.part(
          "arm_gusset",
          extrudeXZ(gusset, -0.012, 0.012, {
            bevelWidth: 0.003,
            bevelEdges: "outer_rim",
            bevelSegs: 1,
          }),
          { mat: metalClause, tris: triCountBox(1) },
        );
      }
      const hx = r.armReach + r.headS * 0.45;
      const hz = r.shaftTopZ + r.armRise;
      sb.part(
        "led_housing",
        roundedBox(r.headS * 1.45, r.headS * 0.78, r.headS * 0.22, 0.018, Math.max(2, Math.min(4, ds.bevelSegs)), {
          at: [hx, 0, hz],
        }),
        { mat: metalClause, tris: triCountBox(Math.min(4, ds.bevelSegs)) },
      );
      sb.part(
        "led_diffuser",
        roundedBox(r.headS * 1.24, r.headS * 0.58, 0.02, 0.006, 1, {
          at: [hx, 0, hz - r.headS * 0.11],
        }),
        { mat: emissiveClause, tris: triCountBox(1) },
      );
      if (ds.showMicro) {
        const finCount = 6;
        for (let i = 0; i < finCount; i++) {
          const fy = lerp(-r.headS * 0.28, r.headS * 0.28, i / (finCount - 1));
          sb.part(
            `heatsink_fin_${i + 1}`,
            roundedBox(r.headS * 1.1, 0.012, 0.022, 0.002, 1, {
              at: [hx - r.headS * 0.05, fy, hz + r.headS * 0.115],
            }),
            { mat: metalMat("anodized_black"), tris: triCountBox(1) },
          );
        }
      }
      if (ds.showHero) {
        sb.part(
          "photocell_sensor",
          roundedCyl(0.024, 0.042, 0.006, 12, 2, {
            at: [hx + r.headS * 0.35, 0, hz + r.headS * 0.11],
          }),
          { mat: mat("plasticGlossWhite"), tris: triCountRevolve(8, 12) },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 4. bench — Classic Park / Modern Slat / Backless / Concrete-Wood Bench
// ---------------------------------------------------------------------------

const BENCH_PARAMS = {
  style: {
    type: "enum",
    default: "classic_park",
    options: ["classic_park", "modern_slat", "backless", "concrete_wood"] as const,
    label: "Style",
    description: "Bench architectural style",
  },
  length: {
    type: "number",
    default: 1.8,
    min: 0.9,
    max: 3.2,
    step: 0.05,
    unit: "m",
    label: "Length",
    description: "Overall bench width along X",
  },
  seatDepth: {
    type: "number",
    default: 0.46,
    min: 0.34,
    max: 0.6,
    step: 0.01,
    unit: "m",
    label: "Seat Depth",
    description: "Front-to-back depth of seating surface along Y",
  },
  seatHeight: {
    type: "number",
    default: 0.45,
    min: 0.38,
    max: 0.52,
    step: 0.01,
    unit: "m",
    label: "Seat Height",
    description: "Height of the seat top above ground",
  },
  backHeight: {
    type: "number",
    default: 0.44,
    min: 0.3,
    max: 0.6,
    step: 0.01,
    unit: "m",
    label: "Backrest Height",
    description: "Height of backrest above rear seat edge",
  },
  backAngle: {
    type: "number",
    default: 15,
    min: 8,
    max: 28,
    step: 1,
    unit: "deg",
    label: "Backrest Angle",
    description: "Recline angle of backrest slats relative to vertical",
  },
  seatSlatCount: {
    type: "integer",
    default: 5,
    min: 3,
    max: 9,
    step: 1,
    label: "Seat Slats",
    description: "Number of timber slats spanning the seat depth",
  },
  backSlatCount: {
    type: "integer",
    default: 4,
    min: 2,
    max: 7,
    step: 1,
    label: "Backrest Slats",
    description: "Number of timber slats spanning the backrest",
  },
  slatThickness: {
    type: "number",
    default: 0.028,
    min: 0.018,
    max: 0.045,
    step: 0.002,
    unit: "m",
    label: "Slat Thickness",
    description: "Thickness of wooden slats",
  },
  slatGap: {
    type: "number",
    default: 0.012,
    min: 0.004,
    max: 0.028,
    step: 0.002,
    unit: "m",
    label: "Slat Gap",
    description: "Spacing between adjacent seat or back slats",
  },
  legCount: {
    type: "integer",
    default: 2,
    min: 2,
    max: 4,
    step: 1,
    label: "Leg Frames",
    description: "Number of structural leg frames along bench length",
  },
  hasArmrests: {
    type: "boolean",
    default: true,
    label: "Armrests",
    description: "Add end armrests on outer support frames",
  },
  centerArmrest: {
    type: "boolean",
    default: false,
    label: "Center Armrest",
    description: "Add mid-span divider armrest on longer benches",
  },
  hasCrossbar: {
    type: "boolean",
    default: true,
    label: "Crossbar",
    description: "Add longitudinal under-seat structural tie crossbar",
  },
  hasBolts: {
    type: "boolean",
    default: true,
    label: "Carriage Bolts",
    description: "Add stainless dome carriage bolts securing slats to legs",
  },
  frameInset: {
    type: "number",
    default: 0.16,
    min: 0.06,
    max: 0.28,
    step: 0.01,
    unit: "m",
    label: "Frame Inset",
    description: "Cantilever overhang distance from bench ends to outer legs",
  },
  woodSpecies: {
    type: "enum",
    default: "oak",
    options: ["oak", "teak", "walnut", "mahogany", "pine", "charred"] as const,
    label: "Wood Species",
    description: "Timber species for seat and backrest slats",
  },
  frameFinish: {
    type: "enum",
    default: "cast_iron",
    options: [
      "cast_iron",
      "dark_steel",
      "bronze",
      "green",
      "anodized_black",
      "concrete",
    ] as const,
    label: "Frame Finish",
    description: "Material finish for leg frames, armrests, and crossbar",
  },
} as const;

type BenchParams = {
  [K in keyof typeof BENCH_PARAMS]: (typeof BENCH_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof BENCH_PARAMS)[K]["default"] extends number
      ? number
      : (typeof BENCH_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedBench {
  readonly len: number;
  readonly seatD: number;
  readonly seatH: number;
  readonly backH: number;
  readonly backRad: number;
  readonly seatN: number;
  readonly backN: number;
  readonly slatT: number;
  readonly gap: number;
  readonly hasBack: boolean;
  readonly legXs: readonly number[];
  readonly legT: number;
}

function resolveBench(p: BenchParams): ResolvedBench {
  const len = p.length;
  const seatD = p.seatDepth;
  const seatH = p.seatHeight;
  const hasBack = p.style !== "backless" && p.style !== "concrete_wood";
  const backH = hasBack ? p.backHeight : 0;
  const backRad = degToRad(p.backAngle);
  const slatT = clamp(p.slatThickness, 0.018, 0.045);
  const gap = clamp(p.slatGap, 0.004, Math.min(0.028, seatD * 0.06));
  const seatN = Math.min(p.seatSlatCount, Math.max(3, Math.floor(seatD / (0.036 + gap))));
  const backN = hasBack
    ? Math.min(p.backSlatCount, Math.max(2, Math.floor(backH / (0.04 + gap))))
    : 0;
  const inset = clamp(p.frameInset, 0.06, len * 0.25);
  const xSpan = Math.max(0.22, len * 0.5 - inset);
  const legCount = len > 2.3 ? Math.max(3, p.legCount) : p.legCount;
  const legXs = Array.from({ length: legCount }, (_, i) =>
    legCount === 2 ? (i === 0 ? -xSpan : xSpan) : lerp(-xSpan, xSpan, i / (legCount - 1)),
  );
  const legT =
    p.style === "concrete_wood"
      ? clamp(len * 0.09, 0.1, 0.18)
      : p.style === "classic_park"
        ? 0.046
        : 0.052;
  return {
    len,
    seatD,
    seatH,
    backH,
    backRad,
    seatN,
    backN,
    slatT,
    gap,
    hasBack,
    legXs,
    legT,
  };
}

function estimateBenchTris(p: BenchParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveBench(p);
  const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
  let tris = (r.seatN + r.backN) * triCountBox(bSeg);
  tris += r.legXs.length * (ds.curveSegs * 8 + triCountBox(bSeg));
  if (p.hasCrossbar) tris += 2 * triCountRevolve(6, Math.max(8, ds.minorSegs));
  if (p.hasArmrests) {
    const arms = p.centerArmrest ? 3 : 2;
    tris += arms * triCountLoft(8, ds.minorSegs);
  }
  if (p.hasBolts && ds.showSecondary) {
    tris += r.legXs.length * (r.seatN + r.backN) * triCountSphere(6, 5);
  }
  return tris;
}

export const benchTemplate = defineTemplate({
  id: "bench",
  category: "props",
  title: "Park Bench",
  description:
    "Ergonomic outdoor bench featuring contoured wooden slats, cast-iron scrolled or architectural slab legs, optional backrest, armrests, crossbar, and carriage bolts.",
  keywords: [
    "bench",
    "park bench",
    "street bench",
    "outdoor bench",
    "garden bench",
    "plaza bench",
    "wood bench",
    "seating",
  ],
  unit: "m",
  params: BENCH_PARAMS,
  estimateTris: (p, detail) => estimateBenchTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveBench(p);
    const sb = new ScriptBuilder("m", detail, `bench (${p.style})`);
    sb.setGroup("bench");

    const woodClause = resolveWood(p.woodSpecies);
    const frameClause =
      p.style === "concrete_wood" ? mat("concrete") : resolveFinish(p.frameFinish);
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const triB = triCountBox(bSeg);
    const bev = Math.min(0.006, r.slatT * 0.22);

    const boltPts: Vec3[] = [];
    const seatHalf = r.seatD * 0.5;
    const seatSlatW = Math.max(0.032, (r.seatD - (r.seatN - 1) * r.gap) / r.seatN);

    // 1. Contoured seat slats (gentle dip in middle, soft waterfall front lip).
    const seatYAt = (i: number): number =>
      seatHalf - i * (seatSlatW + r.gap) - seatSlatW * 0.5;
    const seatZDip = (u: number): number =>
      -0.014 * Math.sin(Math.PI * u) - (u < 0.2 ? (0.2 - u) * 0.06 : 0);

    for (let i = 0; i < r.seatN; i++) {
      const u = r.seatN > 1 ? i / (r.seatN - 1) : 0.5;
      const y = seatYAt(i);
      const z = r.seatH - r.slatT * 0.5 + seatZDip(u);
      const tiltDeg = lerp(-7, 5, u);
      sb.part(
        `seat_slat_${i + 1}`,
        roundedBox(r.len, seatSlatW, r.slatT, bev, bSeg, {
          rot: [tiltDeg, 0, 0],
          at: [0, y, z],
        }),
        { mat: woodClause, tris: triB },
      );
      if (p.hasBolts && ds.showSecondary) {
        for (const lx of r.legXs) {
          boltPts.push([lx, y, z + r.slatT * 0.52]);
        }
      }
    }

    // 2. Reclined backrest slats along ergonomic spine angle.
    const backBaseY = -seatHalf + 0.01;
    const backBaseZ = r.seatH + 0.02;
    const backSlatW =
      r.backN > 0
        ? Math.max(0.035, (r.backH - (r.backN - 1) * r.gap) / r.backN)
        : 0;
    const backPitchDeg = -(p.backAngle);

    if (r.hasBack) {
      for (let i = 0; i < r.backN; i++) {
        const s = i * (backSlatW + r.gap) + backSlatW * 0.5 + 0.02;
        const y = backBaseY - s * Math.sin(r.backRad);
        const z = backBaseZ + s * Math.cos(r.backRad);
        sb.part(
          `back_slat_${i + 1}`,
          roundedBox(r.len, r.slatT, backSlatW, bev, bSeg, {
            rot: [backPitchDeg, 0, 0],
            at: [0, y, z],
          }),
          { mat: woodClause, tris: triB },
        );
        if (p.hasBolts && ds.showSecondary) {
          for (const lx of r.legXs) {
            boltPts.push([
              lx,
              y + (r.slatT * 0.52) * Math.cos(r.backRad),
              z + (r.slatT * 0.52) * Math.sin(r.backRad),
            ]);
          }
        }
      }
    }

    // 3. Structural end and center leg frames.
    const footFrontY = seatHalf + 0.02;
    const footRearY = r.hasBack
      ? Math.min(-seatHalf - 0.06, backBaseY - r.backH * Math.sin(r.backRad) * 0.55)
      : -seatHalf - 0.02;
    const topBackY = backBaseY - (r.backH + 0.02) * Math.sin(r.backRad);
    const topBackZ = backBaseZ + (r.backH + 0.02) * Math.cos(r.backRad);

    for (let idx = 0; idx < r.legXs.length; idx++) {
      const lx = r.legXs[idx]!;
      const x0 = lx - r.legT * 0.5;
      const x1 = lx + r.legT * 0.5;
      const zCradle = r.seatH - r.slatT - 0.008;

      if (p.style === "concrete_wood") {
        const plinthPts: Vec2[] = [
          [-seatHalf + 0.01, 0],
          [seatHalf - 0.01, 0],
          [seatHalf - 0.03, zCradle + 0.01],
          [-seatHalf + 0.03, zCradle + 0.01],
        ];
        sb.part(
          `leg_plinth_${idx + 1}`,
          extrudeYZ(filletPolygon2d(plinthPts, 0.025, 3), x0, x1, {
            bevelWidth: 0.01,
            bevelEdges: "outer_rim",
            bevelSegs: bSeg,
            smoothAngle: 42,
          }),
          { mat: frameClause, tris: triB * 2 },
        );
      } else if (p.style === "backless") {
        const archLegPts: Vec2[] = [
          [footRearY, 0],
          [footRearY + 0.075, 0],
          [footRearY + 0.09, zCradle * 0.72],
          [footFrontY - 0.09, zCradle * 0.72],
          [footFrontY - 0.075, 0],
          [footFrontY, 0],
          [seatHalf - 0.01, zCradle + 0.006],
          [-seatHalf + 0.01, zCradle + 0.006],
        ];
        sb.part(
          `leg_frame_${idx + 1}`,
          extrudeYZ(
            filletPolygon2d(archLegPts, 0.018, Math.max(2, Math.round(ds.curveSegs / 5))),
            x0,
            x1,
            {
              bevelWidth: 0.006,
              bevelEdges: "outer_rim",
              bevelSegs: Math.max(1, bSeg - 1),
              smoothAngle: 46,
            },
          ),
          { mat: frameClause, tris: triB * 3 },
        );
      } else {
        // Unified seat cradle + flared feet + reclined backrest spine.
        const spineW = 0.048;
        const nOffY = -Math.cos(r.backRad) * (r.slatT * 0.55);
        const nOffZ = -Math.sin(r.backRad) * (r.slatT * 0.55);
        const legPts: Vec2[] =
          p.style === "modern_slat"
            ? [
                [footRearY, 0],
                [footRearY + 0.06, 0],
                [footRearY + 0.06, 0.05],
                [-seatHalf + 0.02, zCradle - 0.045],
                [footFrontY - 0.06, zCradle - 0.045],
                [footFrontY - 0.06, 0],
                [footFrontY, 0],
                [seatHalf - 0.01, zCradle + 0.004],
                [backBaseY + nOffY + spineW * 0.1, zCradle + 0.004],
                [topBackY + nOffY, topBackZ + nOffZ],
                [topBackY + nOffY - spineW, topBackZ + nOffZ - 0.01],
                [backBaseY + nOffY - spineW, zCradle - 0.02],
              ]
            : [
                [footRearY, 0],
                [footRearY + 0.085, 0],
                [footRearY + 0.075, 0.048],
                [-seatHalf + 0.06, zCradle * 0.62],
                [seatHalf - 0.07, zCradle * 0.62],
                [footFrontY - 0.075, 0.048],
                [footFrontY - 0.085, 0],
                [footFrontY, 0],
                [seatHalf, zCradle * 0.85],
                [seatHalf - 0.015, zCradle + 0.006],
                [backBaseY + nOffY + 0.005, zCradle + 0.006],
                [topBackY + nOffY, topBackZ + nOffZ],
                [topBackY + nOffY - spineW * 1.15, topBackZ + nOffZ - 0.012],
                [backBaseY + nOffY - spineW * 1.25, zCradle - 0.03],
              ];

        sb.part(
          `leg_frame_${idx + 1}`,
          extrudeYZ(
            filletPolygon2d(
              legPts,
              p.style === "classic_park" ? 0.024 : 0.009,
              Math.max(2, Math.round(ds.curveSegs / 4)),
            ),
            x0,
            x1,
            {
              bevelWidth: 0.006,
              bevelEdges: "outer_rim",
              bevelSegs: Math.max(1, bSeg - 1),
              smoothAngle: 48,
            },
          ),
          { mat: frameClause, tris: ds.curveSegs * 8 },
        );
      }

      // Ground anchor foot pads on steel/iron styles.
      if (p.style !== "concrete_wood" && ds.showMicro) {
        for (const [fy, tag] of [
          [footRearY + 0.038, "r"],
          [footFrontY - 0.038, "f"],
        ] as const) {
          sb.part(
            `foot_pad_${idx + 1}_${tag}`,
            chamferedPlate(r.legT * 1.65, 0.095, 0.012, 0.012, 0.002, detail, {
              at: [lx, fy, 0],
            }),
            { mat: frameClause, tris: 48 },
          );
        }
      }
    }

    // 4. Armrests on outer leg frames (plus optional center divider).
    if (p.hasArmrests && p.style !== "concrete_wood") {
      const armXs: number[] = [r.legXs[0]!, r.legXs[r.legXs.length - 1]!];
      if (p.centerArmrest) armXs.push(0);
      const armTopZ = r.seatH + 0.19;
      for (let i = 0; i < armXs.length; i++) {
        const ax = armXs[i]!;
        const armPts: Vec3[] = r.hasBack
          ? [
              [ax, backBaseY - 0.06, armTopZ + 0.01],
              [ax, backBaseY + 0.08, armTopZ + 0.015],
              [ax, seatHalf - 0.06, armTopZ - 0.005],
              [ax, seatHalf - 0.025, r.seatH + 0.06],
              [ax, seatHalf - 0.04, r.seatH - 0.025],
            ]
          : [
              [ax, -seatHalf + 0.06, r.seatH - 0.025],
              [ax, -seatHalf + 0.07, armTopZ - 0.02],
              [ax, seatHalf - 0.07, armTopZ - 0.02],
              [ax, seatHalf - 0.06, r.seatH - 0.025],
            ];
        sb.part(
          `armrest_${i + 1}`,
          tubeAlongPath(armPts, p.style === "modern_slat" ? 0.018 : 0.021, {
            radialSegs: Math.max(8, ds.minorSegs),
            samplesPerSeg: Math.max(3, Math.round(ds.arcSteps / 3)),
            up: [1, 0, 0],
          }),
          { mat: frameClause, tris: triCountLoft(8, ds.minorSegs) },
        );
      }
    }

    // 5. Longitudinal under-seat structural tie crossbars.
    if (p.hasCrossbar && r.legXs.length >= 2) {
      const span = r.legXs[r.legXs.length - 1]! - r.legXs[0]!;
      const xStart = r.legXs[0]!;
      const barSegs = Math.max(8, ds.minorSegs);
      sb.part(
        "tie_crossbar_front",
        roundedCyl(0.015, span, 0.003, barSegs, 1, {
          axis: "x",
          at: [xStart, seatHalf * 0.45, r.seatH * 0.48],
        }),
        { mat: metalMat("steel"), tris: triCountRevolve(6, barSegs) },
      );
      sb.part(
        "tie_crossbar_rear",
        roundedCyl(0.015, span, 0.003, barSegs, 1, {
          axis: "x",
          at: [xStart, -seatHalf * 0.45, r.seatH * 0.48],
        }),
        { mat: metalMat("steel"), tris: triCountRevolve(6, barSegs) },
      );
    }

    // 6. Instanced stainless dome carriage bolts on slats.
    if (boltPts.length > 0) {
      const boltProto = sb.temp(
        "carriage_bolt",
        ellipsoid(0.007, 0.007, 0.0055, 6, 5),
        metalMat("stainless"),
      );
      sb.inst(boltProto, boltPts, {
        group: "bench/hardware",
        trisPerInst: triCountSphere(6, 5),
      });
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 5. traffic_cone — Weighted Safety Cone with Hollow Core & Reflective Collars
// ---------------------------------------------------------------------------

const TRAFFIC_CONE_PARAMS = {
  height: {
    type: "number",
    default: 0.75,
    min: 0.3,
    max: 1.1,
    step: 0.02,
    unit: "m",
    label: "Height",
    description: "Total height of traffic cone including weighted base",
  },
  baseWidth: {
    type: "number",
    default: 0.38,
    min: 0.22,
    max: 0.52,
    step: 0.01,
    unit: "m",
    label: "Base Width",
    description: "Footprint width of weighted rubber base pad",
  },
  baseHeight: {
    type: "number",
    default: 0.045,
    min: 0.02,
    max: 0.075,
    step: 0.005,
    unit: "m",
    label: "Base Height",
    description: "Vertical thickness of the weighted base pad",
  },
  baseShape: {
    type: "enum",
    default: "rounded_square",
    options: ["square", "octagonal", "rounded_square"] as const,
    label: "Base Shape",
    description: "Plan silhouette of the weighted base pad",
  },
  baseCornerRadius: {
    type: "number",
    default: 0.032,
    min: 0.01,
    max: 0.06,
    step: 0.004,
    unit: "m",
    label: "Base Corner Radius",
    description: "Corner rounding radius on rounded_square bases",
  },
  bottomRadius: {
    type: "number",
    default: 0.14,
    min: 0.08,
    max: 0.22,
    step: 0.005,
    unit: "m",
    label: "Bottom Radius",
    description: "Cone outer radius where it meets the base pad",
  },
  topRadius: {
    type: "number",
    default: 0.032,
    min: 0.018,
    max: 0.06,
    step: 0.002,
    unit: "m",
    label: "Top Radius",
    description: "Cone outer radius at the tip ring",
  },
  wallThickness: {
    type: "number",
    default: 0.007,
    min: 0.004,
    max: 0.015,
    step: 0.001,
    unit: "m",
    label: "Wall Thickness",
    description: "Molded PVC wall thickness at the hollow top lip",
  },
  collarCount: {
    type: "integer",
    default: 2,
    min: 0,
    max: 2,
    step: 1,
    label: "Reflective Collars",
    description: "Number of retroreflective white sleeve bands (0..2)",
  },
  upperCollarHeight: {
    type: "number",
    default: 0.15,
    min: 0.06,
    max: 0.2,
    step: 0.005,
    unit: "m",
    label: "Upper Collar Height",
    description: "Vertical span of the upper reflective band",
  },
  lowerCollarHeight: {
    type: "number",
    default: 0.1,
    min: 0.04,
    max: 0.15,
    step: 0.005,
    unit: "m",
    label: "Lower Collar Height",
    description: "Vertical span of the lower reflective band",
  },
  collarGap: {
    type: "number",
    default: 0.055,
    min: 0.02,
    max: 0.12,
    step: 0.005,
    unit: "m",
    label: "Collar Gap",
    description: "Spacing separating the upper and lower reflective bands",
  },
  hasGripRibs: {
    type: "boolean",
    default: true,
    label: "Base Grip Ribs",
    description: "Add molded corner bumper feet around the base edge",
  },
  hasTopHole: {
    type: "boolean",
    default: true,
    label: "Hollow Top",
    description: "Open the molded top collar into a hollow cone interior",
  },
  hasBeacon: {
    type: "boolean",
    default: false,
    label: "Warning Beacon",
    description: "Mount a clip-on amber flashing safety beacon on top",
  },
  coneColor: {
    type: "enum",
    default: "orange",
    options: ["orange", "red", "yellow", "green", "blue", "white"] as const,
    label: "Cone Color",
    description: "High-visibility PVC body color",
  },
  baseColor: {
    type: "enum",
    default: "rubber",
    options: ["rubber", "black", "orange", "yellow"] as const,
    label: "Base Color",
    description: "Weighted base elastomer finish",
  },
} as const;

type TrafficConeParams = {
  [K in keyof typeof TRAFFIC_CONE_PARAMS]: (typeof TRAFFIC_CONE_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof TRAFFIC_CONE_PARAMS)[K]["default"] extends number
      ? number
      : (typeof TRAFFIC_CONE_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedCone {
  readonly h: number;
  readonly baseW: number;
  readonly baseH: number;
  readonly rBot: number;
  readonly rTop: number;
  readonly wallT: number;
  readonly collars: readonly (readonly [number, number])[];
  readonly rAt: (z: number) => number;
}

function resolveCone(p: TrafficConeParams): ResolvedCone {
  const h = p.height;
  const baseH = clamp(p.baseHeight, 0.02, h * 0.16);
  const rBot = clamp(p.bottomRadius, 0.08, Math.min(0.22, p.baseWidth * 0.44));
  const rTop = clamp(p.topRadius, 0.018, rBot * 0.6);
  const baseW = Math.max(p.baseWidth, rBot * 2 + 0.055);
  const wallT = clamp(p.wallThickness, 0.004, Math.min(0.015, rTop * 0.42));
  const coneH = h - baseH;

  const rAt = (z: number): number =>
    lerp(rBot, rTop, clamp((z - baseH) / Math.max(0.05, coneH), 0, 1));

  // Constrain reflective bands cleanly inside [baseH + margin, h - margin].
  const zMin = baseH + Math.max(0.035, coneH * 0.12);
  const zMax = h - Math.max(0.04, coneH * 0.1);
  const avail = Math.max(0.04, zMax - zMin);
  const collars: (readonly [number, number])[] = [];

  if (p.collarCount === 1) {
    const ch = Math.min(p.upperCollarHeight, avail * 0.7);
    const zTop = zMax - (avail - ch) * 0.25;
    collars.push([zTop - ch, zTop]);
  } else if (p.collarCount >= 2) {
    const rawSum = p.upperCollarHeight + p.collarGap + p.lowerCollarHeight;
    const scaleF = rawSum > avail ? avail / rawSum : 1;
    const uH = Math.max(0.02, p.upperCollarHeight * scaleF);
    const gH = Math.max(0.015, p.collarGap * scaleF);
    const lH = Math.max(0.02, p.lowerCollarHeight * scaleF);
    const total = uH + gH + lH;
    const zStart = zMin + (avail - total) * 0.65;
    collars.push([zStart, zStart + lH]);
    collars.push([zStart + lH + gH, zStart + lH + gH + uH]);
  }

  return { h, baseW, baseH, rBot, rTop, wallT, collars, rAt };
}

function estimateConeTris(p: TrafficConeParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveCone(p);
  let tris = triCountBox(ds.bevelSegs) * 2;
  tris += triCountRevolve(11, ds.radialSegs);
  tris += r.collars.length * triCountRevolve(10, ds.radialSegs);
  if (p.hasGripRibs) tris += 4 * triCountBox(1);
  if (p.hasBeacon) tris += triCountRevolve(8, ds.radialSegs) + triCountSphere(ds.radialSegs * 0.6, ds.minorSegs);
  return tris;
}

export const trafficConeTemplate = defineTemplate({
  id: "traffic_cone",
  category: "props",
  title: "Traffic Cone",
  description:
    "Weighted highway safety cone with beveled elastomer base, corner grip feet, hollow tapered PVC body, contoured retroreflective bands, and optional clip-on amber beacon.",
  keywords: [
    "traffic cone",
    "road cone",
    "safety cone",
    "pylon",
    "orange cone",
    "construction cone",
    "hazard cone",
    "marker cone",
  ],
  unit: "m",
  params: TRAFFIC_CONE_PARAMS,
  estimateTris: (p, detail) => estimateConeTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveCone(p);
    const sb = new ScriptBuilder("m", detail, `traffic_cone (${p.coneColor})`);
    sb.setGroup("traffic_cone");

    const coneClause =
      p.coneColor === "orange"
        ? customMat("cone_orange", [0.95, 0.28, 0.02], 0.04, 0.36)
        : paintMat(p.coneColor, 0.04, 0.36, "cone");
    const baseClause =
      p.baseColor === "rubber"
        ? mat("rubber")
        : p.baseColor === "black"
          ? mat("plasticMatte")
          : paintMat(p.baseColor, 0.04, 0.68, "cone_base");
    const reflectiveClause = customMat(
      "reflective_collar",
      [0.95, 0.96, 0.97],
      0.16,
      0.22,
    );

    const bSeg = Math.max(1, Math.min(4, ds.bevelSegs));
    const cSeg = Math.max(2, Math.round(ds.curveSegs / 4));

    // 1. Weighted base pad.
    const baseProf =
      p.baseShape === "octagonal"
        ? filletPolygon2d(polygonRegular2d(r.baseW * 0.54, 8, Math.PI / 8), 0.015, cSeg)
        : roundedRect2d(
            r.baseW,
            r.baseW,
            p.baseShape === "square" ? 0.012 : p.baseCornerRadius,
            cSeg,
          );
    sb.part(
      "base_pad",
      extrudeProfile(baseProf, 0, r.baseH, {
        bevelWidth: Math.min(0.009, r.baseH * 0.24),
        bevelEdges: "outer_rim",
        bevelSegs: bSeg,
        smoothAngle: 44,
      }),
      { mat: baseClause, tris: triCountBox(bSeg) * 2 },
    );

    // Molded raised corner bumper pads along base perimeter.
    if (p.hasGripRibs) {
      const off = r.baseW * 0.36;
      const ribH = r.baseH * 0.3;
      const corners: readonly (readonly [number, number])[] =
        p.baseShape === "octagonal"
          ? [
              [r.baseW * 0.4, 0],
              [-r.baseW * 0.4, 0],
              [0, r.baseW * 0.4],
              [0, -r.baseW * 0.4],
            ]
          : [
              [-off, -off],
              [off, -off],
              [-off, off],
              [off, off],
            ];
      for (let i = 0; i < corners.length; i++) {
        const [cx, cy] = corners[i]!;
        sb.part(
          `base_rib_${i + 1}`,
          roundedBox(0.046, 0.046, ribH, 0.004, 1, {
            at: [cx, cy, r.baseH + ribH * 0.22],
          }),
          { mat: baseClause, tris: triCountBox(1) },
        );
      }
    }

    // 2. Molded tapered cone body (hollow interior if open top and no beacon).
    const hollow = p.hasTopHole && !p.hasBeacon;
    const collarR = r.rBot + 0.012;
    const conePts: Vec2[] = [
      [0, r.baseH - 0.004],
      [collarR, r.baseH - 0.004],
      [collarR, r.baseH + 0.012],
      [r.rBot, r.baseH + 0.024],
      [r.rTop + 0.003, r.h - 0.016],
      [r.rTop + 0.005, r.h - 0.005],
      [r.rTop, r.h],
    ];
    if (hollow) {
      const rTopIn = Math.max(0.01, r.rTop - r.wallT);
      const rBotIn = Math.max(0.03, r.rBot - r.wallT);
      conePts.push(
        [rTopIn, r.h],
        [rTopIn, r.h - 0.016],
        [rBotIn, r.baseH + 0.025],
        [0, r.baseH + 0.025],
      );
    } else {
      conePts.push([0, r.h]);
    }
    sb.part("cone_body", lathe(conePts, ds.radialSegs, { smoothAngle: 52 }), {
      mat: coneClause,
      tris: triCountRevolve(conePts.length, ds.radialSegs),
    });

    // 3. Contoured retroreflective bands (hollow sleeves hugging taper cleanly).
    for (let i = 0; i < r.collars.length; i++) {
      const [z0, z1] = r.collars[i]!;
      const r0 = r.rAt(z0);
      const r1 = r.rAt(z1);
      const bandT = 0.0028;
      sb.part(
        `reflective_collar_${i + 1}`,
        frustumSleeve(
          r0 + bandT,
          r1 + bandT,
          r0 - 0.0025,
          r1 - 0.0025,
          z0,
          z1,
          ds.radialSegs,
          0.001,
        ),
        { mat: reflectiveClause, tris: triCountRevolve(10, ds.radialSegs) },
      );
    }

    // 4. Optional clip-on amber safety warning beacon mounted on cone top.
    if (p.hasBeacon) {
      const bZ = r.h - 0.025;
      sb.part(
        "beacon_socket",
        roundedCyl(r.rTop * 1.18, 0.048, 0.006, ds.radialSegs, 2, {
          at: [0, 0, bZ],
        }),
        { mat: mat("plasticMatte"), tris: triCountRevolve(8, ds.radialSegs) },
      );
      sb.part(
        "beacon_lens",
        ellipsoid(
          r.rTop * 1.04,
          r.rTop * 1.04,
          0.056,
          Math.max(12, Math.round(ds.radialSegs * 0.7)),
          Math.max(8, Math.round(ds.minorSegs * 0.8)),
          { at: [0, 0, bZ + 0.072] },
        ),
        {
          mat: mat("emissiveAmber"),
          tris: triCountSphere(ds.radialSegs * 0.7, ds.minorSegs * 0.8),
        },
      );
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 6. fire_hydrant — Municipal Flanged Fire Hydrant with Nozzles, Threads & Chains
// ---------------------------------------------------------------------------

const FIRE_HYDRANT_PARAMS = {
  style: {
    type: "enum",
    default: "classic_us",
    options: ["classic_us", "euro_pillar", "industrial"] as const,
    label: "Style",
    description: "Municipal hydrant silhouette archetype",
  },
  totalHeight: {
    type: "number",
    default: 0.82,
    min: 0.55,
    max: 1.1,
    step: 0.02,
    unit: "m",
    label: "Total Height",
    description: "Overall hydrant height from ground flange to operating nut",
  },
  barrelRadius: {
    type: "number",
    default: 0.115,
    min: 0.08,
    max: 0.16,
    step: 0.005,
    unit: "m",
    label: "Barrel Radius",
    description: "Nominal radius of the upper pressurized standpipe barrel",
  },
  flangeRadius: {
    type: "number",
    default: 0.175,
    min: 0.13,
    max: 0.24,
    step: 0.005,
    unit: "m",
    label: "Flange Radius",
    description: "Outer radius of the ground mounting flange",
  },
  flangeThickness: {
    type: "number",
    default: 0.028,
    min: 0.018,
    max: 0.045,
    step: 0.002,
    unit: "m",
    label: "Flange Thickness",
    description: "Thickness of the cast base flange plate",
  },
  boltCount: {
    type: "integer",
    default: 8,
    min: 4,
    max: 12,
    step: 1,
    label: "Flange Bolts",
    description: "Number of hex bolts evenly spaced around flanges",
  },
  pumperRadius: {
    type: "number",
    default: 0.064,
    min: 0.045,
    max: 0.085,
    step: 0.002,
    unit: "m",
    label: "Pumper Nozzle Radius",
    description: "Radius of the main front (+Y) pumper discharge outlet",
  },
  hoseRadius: {
    type: "number",
    default: 0.042,
    min: 0.03,
    max: 0.06,
    step: 0.002,
    unit: "m",
    label: "Side Nozzle Radius",
    description: "Radius of left and right hose discharge outlets",
  },
  nozzleLength: {
    type: "number",
    default: 0.075,
    min: 0.04,
    max: 0.13,
    step: 0.005,
    unit: "m",
    label: "Nozzle Projection",
    description: "Length each nozzle boss protrudes beyond the barrel wall",
  },
  hasSideNozzles: {
    type: "boolean",
    default: true,
    label: "Side Nozzles",
    description: "Include twin side hose nozzles on -X and +X faces",
  },
  hasBreakawayFlange: {
    type: "boolean",
    default: true,
    label: "Breakaway Flange",
    description: "Include bolted mid-height traffic breakaway split flange",
  },
  hasChains: {
    type: "boolean",
    default: true,
    label: "Retention Chains",
    description: "Hang drooping cap security chains from barrel eyelet lugs",
  },
  hasThreads: {
    type: "boolean",
    default: true,
    label: "Nozzle Threads",
    description: "Add coarse machined thread ridges around nozzle necks",
  },
  ribCount: {
    type: "integer",
    default: 0,
    min: 0,
    max: 12,
    step: 1,
    label: "Vertical Ribs",
    description: "Reinforcement ribs cast around the barrel perimeter",
  },
  nutSides: {
    type: "integer",
    default: 5,
    min: 5,
    max: 6,
    step: 1,
    label: "Operating Nut Sides",
    description: "Pentagonal (5) or hexagonal (6) wrench nut profile",
  },
  bodyColor: {
    type: "enum",
    default: "red",
    options: ["red", "yellow", "orange", "blue", "silver", "green", "black"] as const,
    label: "Body Color",
    description: "Enamel paint finish on hydrant barrel and bonnet",
  },
  capFinish: {
    type: "enum",
    default: "silver",
    options: ["same", "silver", "brass", "white", "yellow", "black"] as const,
    label: "Cap Finish",
    description: "Material finish for discharge caps, flanges, and operating nut",
  },
} as const;

type FireHydrantParams = {
  [K in keyof typeof FIRE_HYDRANT_PARAMS]: (typeof FIRE_HYDRANT_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof FIRE_HYDRANT_PARAMS)[K]["default"] extends number
      ? number
      : (typeof FIRE_HYDRANT_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedHydrant {
  readonly totalH: number;
  readonly barrelR: number;
  readonly flangeR: number;
  readonly flangeT: number;
  readonly breakZ: number;
  readonly bonnetZ: number;
  readonly nozzleZ: number;
  readonly pumperR: number;
  readonly hoseR: number;
  readonly nozLen: number;
  readonly domeH: number;
  readonly ribCount: number;
}

function resolveHydrant(p: FireHydrantParams): ResolvedHydrant {
  const totalH = p.totalHeight;
  const barrelR = p.style === "euro_pillar" ? p.barrelRadius * 0.85 : p.barrelRadius;
  const flangeR = Math.max(p.flangeRadius, barrelR + 0.036);
  const flangeT = clamp(p.flangeThickness, 0.018, totalH * 0.065);
  const domeH = clamp(totalH * 0.19, 0.11, 0.19);
  const bonnetZ = totalH - domeH - 0.04;
  const breakZ = flangeT + (bonnetZ - flangeT) * 0.24;
  const nozzleZ = breakZ + (bonnetZ - breakZ) * 0.56;
  const pumperR = clamp(p.pumperRadius, 0.036, barrelR * 0.68);
  const hoseR = clamp(p.hoseRadius, 0.026, barrelR * 0.52);
  const nozLen = clamp(p.nozzleLength, 0.04, 0.13);
  const ribCount =
    p.style === "industrial" && p.ribCount === 0 ? 6 : Math.round(p.ribCount);
  return {
    totalH,
    barrelR,
    flangeR,
    flangeT,
    breakZ,
    bonnetZ,
    nozzleZ,
    pumperR,
    hoseR,
    nozLen,
    domeH,
    ribCount,
  };
}

function estimateHydrantTris(p: FireHydrantParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveHydrant(p);
  const nozCount = p.hasSideNozzles ? 3 : 1;
  let tris = triCountRevolve(16, ds.radialSegs);
  tris += p.boltCount * (p.hasBreakawayFlange ? 3 : 2) * triCountCyl(6, 1);
  tris += nozCount * (triCountRevolve(10, Math.max(10, ds.radialSegs * 0.7)) + (p.hasThreads && ds.showMicro ? 3 * triCountTorus(ds.radialSegs * 0.6, 6) : 0));
  if (p.hasChains && ds.showSecondary) tris += nozCount * triCountLoft(10, Math.max(6, ds.minorSegs * 0.5));
  if (r.ribCount > 0) tris += r.ribCount * triCountBox(1);
  return tris;
}

export const fireHydrantTemplate = defineTemplate({
  id: "fire_hydrant",
  category: "props",
  title: "Fire Hydrant",
  description:
    "Cast-iron municipal fire hydrant with bolted base and breakaway flanges, domed bonnet, pentagonal operating nut, pumper and hose nozzles with threads, faceted caps, and drooping security chains.",
  keywords: [
    "fire hydrant",
    "hydrant",
    "fire plug",
    "water hydrant",
    "street hydrant",
    "red hydrant",
  ],
  unit: "m",
  params: FIRE_HYDRANT_PARAMS,
  estimateTris: (p, detail) => estimateHydrantTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveHydrant(p);
    const sb = new ScriptBuilder("m", detail, `fire_hydrant (${p.style})`);
    sb.setGroup("fire_hydrant");

    const bodyClause = paintMat(p.bodyColor, 0.24, 0.34, "hydrant_body");
    const capClause =
      p.capFinish === "same" ? bodyClause : resolveFinish(p.capFinish);
    const metalClause = metalMat("steel");
    const segs = ds.radialSegs;
    const nSegs = Math.max(10, Math.round(segs * 0.7));

    // 1. Main revolved barrel + ground flange + breakaway ring + bonnet dome.
    const prof: Vec2[] = [
      [0, 0],
      [r.flangeR, 0],
      [r.flangeR, r.flangeT],
      [r.barrelR * 1.15, r.flangeT + 0.01],
      [r.barrelR * 1.05, r.flangeT + 0.04],
      [r.barrelR * 0.96, r.breakZ - 0.022],
    ];
    if (p.hasBreakawayFlange) {
      prof.push(
        [r.barrelR * 1.24, r.breakZ - 0.018],
        [r.barrelR * 1.24, r.breakZ + 0.018],
      );
    }
    prof.push(
      [r.barrelR * 0.98, r.breakZ + 0.024],
      [r.barrelR, r.bonnetZ - 0.04],
      [r.barrelR * 1.26, r.bonnetZ - 0.018],
      [r.barrelR * 1.28, r.bonnetZ + 0.016],
      [r.barrelR * 1.06, r.bonnetZ + 0.03],
    );
    // Smooth domed bonnet cap.
    const domeSteps = 6;
    const domeR = r.barrelR * 1.04;
    for (let i = 1; i <= domeSteps; i++) {
      const phi = ((Math.PI / 2) * i) / domeSteps;
      prof.push([
        Math.max(0.018, domeR * Math.cos(phi)),
        r.bonnetZ + 0.03 + r.domeH * 0.85 * Math.sin(phi),
      ]);
    }
    prof.push([0, r.bonnetZ + 0.03 + r.domeH * 0.85]);

    sb.part("hydrant_body", lathe(prof, segs, { smoothAngle: 52 }), {
      mat: bodyClause,
      tris: triCountRevolve(prof.length, segs),
    });

    // Optional vertical structural ribs along upper barrel.
    if (r.ribCount > 0) {
      const ribH = Math.max(0.08, r.bonnetZ - r.breakZ - 0.08);
      const ribZ = (r.breakZ + r.bonnetZ) * 0.5;
      for (let i = 0; i < r.ribCount; i++) {
        const a = (i * Math.PI * 2) / r.ribCount + Math.PI / r.ribCount;
        // Skip ribs overlapping directly into front/side nozzle mouths.
        if (Math.abs(Math.sin(a)) > 0.9 || Math.abs(Math.cos(a)) > 0.92) continue;
        sb.part(
          `barrel_rib_${i + 1}`,
          roundedBox(0.018, 0.022, ribH, 0.004, 1, {
            rot: [0, 0, (a * 180) / Math.PI],
            at: [r.barrelR * Math.cos(a), r.barrelR * Math.sin(a), ribZ],
          }),
          { mat: bodyClause, tris: triCountBox(1) },
        );
      }
    }

    // 2. Flange anchor bolts (ground, breakaway, bonnet).
    const boltProto = sb.temp("flange_bolt", hexBoltHead(0.012, 0.018, 6, 1), metalClause);
    sb.inst(boltProto, circlePts3d(r.flangeR * 0.82, r.flangeT - 0.002, p.boltCount), {
      group: "fire_hydrant/hardware",
      trisPerInst: triCountCyl(6, 1),
    });
    sb.inst(boltProto, circlePts3d(r.barrelR * 1.15, r.bonnetZ + 0.014, p.boltCount), {
      group: "fire_hydrant/hardware",
      trisPerInst: triCountCyl(6, 1),
    });
    if (p.hasBreakawayFlange) {
      sb.inst(boltProto, circlePts3d(r.barrelR * 1.13, r.breakZ + 0.016, p.boltCount), {
        group: "fire_hydrant/hardware",
        trisPerInst: triCountCyl(6, 1),
      });
    }

    // 3. Top weather washer & pentagonal/hexagonal operating nut.
    const nutBaseZ = r.bonnetZ + 0.025 + r.domeH * 0.85;
    sb.part(
      "operating_washer",
      roundedCyl(r.barrelR * 0.34, 0.016, 0.003, nSegs, 1, {
        at: [0, 0, nutBaseZ - 0.004],
      }),
      { mat: capClause, tris: triCountRevolve(6, nSegs) },
    );
    sb.part(
      "operating_nut",
      hexBoltHead(r.barrelR * 0.24, 0.046, p.nutSides, ds.bevelSegs) +
        move(0, 0, nutBaseZ + 0.01),
      { mat: capClause, tris: triCountCyl(p.nutSides, Math.min(2, ds.bevelSegs)) },
    );

    // 4. Nozzle discharge bosses, thread ridges, faceted caps, and drooping chains.
    const nozzles: {
      name: string;
      dir: Vec3;
      radius: number;
      axis: "x" | "y";
      sgn: 1 | -1;
    }[] = [
      { name: "pumper", dir: [0, 1, 0], radius: r.pumperR, axis: "y", sgn: 1 },
    ];
    if (p.hasSideNozzles) {
      nozzles.push(
        { name: "hose_l", dir: [-1, 0, 0], radius: r.hoseR, axis: "x", sgn: -1 },
        { name: "hose_r", dir: [1, 0, 0], radius: r.hoseR, axis: "x", sgn: 1 },
      );
    }

    const eyeletZ = Math.max(r.flangeT + 0.06, r.nozzleZ - r.pumperR * 1.45);
    const chainR = 0.0048;
    const chainSegs = Math.max(6, Math.round(ds.minorSegs * 0.5));

    for (const noz of nozzles) {
      const startDist = r.barrelR - 0.025;
      const bossEnd = r.barrelR + r.nozLen;
      const bossLen = bossEnd - startDist;
      const capT = 0.024;
      const pos: Vec3 =
        noz.axis === "y"
          ? [0, startDist, r.nozzleZ]
          : noz.sgn > 0
            ? [startDist, 0, r.nozzleZ]
            : [-bossEnd, 0, r.nozzleZ];

      // Flanged nozzle boss cylinder.
      sb.part(
        `${noz.name}_boss`,
        roundedCyl(noz.radius, bossLen, 0.004, nSegs, 2, {
          axis: noz.axis,
          at: pos,
        }),
        { mat: bodyClause, tris: triCountRevolve(8, nSegs) },
      );

      // Machined thread rings behind cap.
      if (p.hasThreads && ds.showMicro) {
        const ringN = 3;
        for (let k = 0; k < ringN; k++) {
          const d = r.barrelR + r.nozLen * (0.48 + k * 0.16);
          const rotVec: Vec3 = noz.axis === "y" ? [90, 0, 0] : [0, 90, 0];
          const atVec: Vec3 =
            noz.axis === "y"
              ? [0, d, r.nozzleZ]
              : [noz.sgn * d, 0, r.nozzleZ];
          sb.part(
            `${noz.name}_thread_${k + 1}`,
            torusRing(noz.radius + 0.002, 0.0038, Math.max(12, Math.round(segs * 0.6)), 6, {
              rot: rotVec,
              at: atVec,
            }),
            { mat: bodyClause, tris: triCountTorus(segs * 0.6, 6) },
          );
        }
      }

      // Faceted cap collar + outer hex nut boss.
      const capAt: Vec3 =
        noz.axis === "y"
          ? [0, bossEnd - 0.004, r.nozzleZ]
          : [noz.sgn * (bossEnd - 0.004), 0, r.nozzleZ];
      const capRot: Vec3 =
        noz.axis === "y" ? [-90, 0, 0] : [0, noz.sgn * 90, 0];
      sb.part(
        `${noz.name}_cap`,
        extrudeProfile(polygonRegular2d(noz.radius * 1.15, 8, Math.PI / 8), 0, capT, {
          bevelWidth: 0.004,
          bevelEdges: "outer_rim",
          bevelSegs: Math.min(2, ds.bevelSegs),
          smoothAngle: 38,
          rot: capRot,
          at: capAt,
        }),
        { mat: capClause, tris: triCountCyl(8, Math.min(2, ds.bevelSegs)) },
      );

      const nutAt: Vec3 =
        noz.axis === "y"
          ? [0, bossEnd + capT - 0.006, r.nozzleZ]
          : [noz.sgn * (bossEnd + capT - 0.006), 0, r.nozzleZ];
      sb.part(
        `${noz.name}_cap_nut`,
        extrudeProfile(polygonRegular2d(noz.radius * 0.36, p.nutSides), 0, 0.022, {
          bevelWidth: 0.003,
          bevelEdges: "outer_rim",
          bevelSegs: 1,
          smoothAngle: 36,
          rot: capRot,
          at: nutAt,
        }),
        { mat: capClause, tris: triCountCyl(p.nutSides, 1) },
      );

      // Drooping security chain linking barrel eyelet under boss to cap center nut.
      if (p.hasChains && ds.showSecondary) {
        const anchorDist = r.barrelR + 0.012;
        const capTipDist = bossEnd + capT + 0.012;
        const sagZ = Math.max(r.flangeT + 0.055, r.nozzleZ - noz.radius * 2.1);
        const chainPts: Vec3[] =
          noz.axis === "y"
            ? [
                [0.018, anchorDist, eyeletZ],
                [0.026, (anchorDist + capTipDist) * 0.52, sagZ],
                [0, capTipDist, r.nozzleZ - 0.006],
              ]
            : [
                [noz.sgn * anchorDist, 0.018, eyeletZ],
                [noz.sgn * (anchorDist + capTipDist) * 0.52, 0.026, sagZ],
                [noz.sgn * capTipDist, 0, r.nozzleZ - 0.006],
              ];
        sb.part(
          `${noz.name}_chain`,
          tubeAlongPath(chainPts, chainR, {
            radialSegs: chainSegs,
            samplesPerSeg: Math.max(4, Math.round(ds.arcSteps / 2)),
            up: noz.axis === "y" ? [1, 0, 0] : [0, 1, 0],
          }),
          { mat: metalClause, tris: triCountLoft(10, chainSegs) },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 7. trash_bin — Open Slat / Hooded Dome / Modern Square / Swing-Top Bin
// ---------------------------------------------------------------------------

const TRASH_BIN_PARAMS = {
  style: {
    type: "enum",
    default: "hooded_dome",
    options: ["open_slat", "hooded_dome", "modern_square", "swing_top"] as const,
    label: "Style",
    description: "Outdoor litter receptacle architectural style",
  },
  height: {
    type: "number",
    default: 0.95,
    min: 0.65,
    max: 1.25,
    step: 0.02,
    unit: "m",
    label: "Height",
    description: "Overall trash bin height from ground to canopy/top",
  },
  width: {
    type: "number",
    default: 0.46,
    min: 0.32,
    max: 0.68,
    step: 0.01,
    unit: "m",
    label: "Width / Diameter",
    description: "Diameter (round bins) or width along X (square bin)",
  },
  depth: {
    type: "number",
    default: 0.46,
    min: 0.32,
    max: 0.68,
    step: 0.01,
    unit: "m",
    label: "Depth",
    description: "Depth along Y used on modern_square bins",
  },
  taper: {
    type: "number",
    default: 0.92,
    min: 0.78,
    max: 1.05,
    step: 0.01,
    label: "Base Taper",
    description: "Bottom-to-top width/radius ratio",
  },
  baseHeight: {
    type: "number",
    default: 0.075,
    min: 0.04,
    max: 0.14,
    step: 0.005,
    unit: "m",
    label: "Base Height",
    description: "Height of the recessed pedestal plinth",
  },
  wallThickness: {
    type: "number",
    default: 0.018,
    min: 0.012,
    max: 0.032,
    step: 0.002,
    unit: "m",
    label: "Wall Thickness",
    description: "Shell thickness around the hollow bin liner cavity",
  },
  slatCount: {
    type: "integer",
    default: 16,
    min: 8,
    max: 28,
    step: 1,
    label: "Slat Count",
    description: "Number of vertical perimeter slats or ribs on open_slat bins",
  },
  openingHeight: {
    type: "number",
    default: 0.2,
    min: 0.12,
    max: 0.28,
    step: 0.01,
    unit: "m",
    label: "Opening Height",
    description: "Vertical clearance of the trash throw-in mouth",
  },
  openingWidthRatio: {
    type: "number",
    default: 0.62,
    min: 0.45,
    max: 0.8,
    step: 0.02,
    label: "Opening Ratio",
    description: "Throw-in opening width relative to bin width",
  },
  hasAshtray: {
    type: "boolean",
    default: true,
    label: "Ashtray Top",
    description: "Include recessed stainless cigarette snuffer tray on dome hood",
  },
  hasLock: {
    type: "boolean",
    default: true,
    label: "Service Lock",
    description: "Add front cylinder lock bezel for maintenance access",
  },
  hasBaseBolts: {
    type: "boolean",
    default: true,
    label: "Anchor Bolts",
    description: "Add anchor bolts around base plinth flange",
  },
  hasLinerRim: {
    type: "boolean",
    default: true,
    label: "Trim Rim",
    description: "Add contrasting polished steel funnel/mouth trim ring",
  },
  bodyFinish: {
    type: "enum",
    default: "green",
    options: [
      "dark_steel",
      "cast_iron",
      "green",
      "anodized_black",
      "stainless",
      "blue",
      "gray",
    ] as const,
    label: "Body Finish",
    description: "Coating or metal finish of bin body and lid",
  },
  trimFinish: {
    type: "enum",
    default: "stainless",
    options: [
      "stainless",
      "brushed",
      "brass",
      "cast_iron",
      "anodized_black",
    ] as const,
    label: "Trim Finish",
    description: "Accent finish for rim bezels, hinges, locks, and ashtray",
  },
  woodSpecies: {
    type: "enum",
    default: "oak",
    options: ["oak", "teak", "walnut", "pine", "charred"] as const,
    label: "Wood Species",
    description: "Timber species used for perimeter slats in open_slat style",
  },
} as const;

type TrashBinParams = {
  [K in keyof typeof TRASH_BIN_PARAMS]: (typeof TRASH_BIN_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof TRASH_BIN_PARAMS)[K]["default"] extends number
      ? number
      : (typeof TRASH_BIN_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedBin {
  readonly h: number;
  readonly w: number;
  readonly d: number;
  readonly rTop: number;
  readonly rBot: number;
  readonly baseH: number;
  readonly wallT: number;
  readonly openH: number;
  readonly bodyTopZ: number;
  readonly hoodH: number;
}

function resolveBin(p: TrashBinParams): ResolvedBin {
  const h = p.height;
  const w = p.width;
  const d = p.style === "modern_square" ? p.depth : w;
  const rTop = w * 0.5;
  const rBot = rTop * clamp(p.taper, 0.78, 1.05);
  const baseH = clamp(p.baseHeight, 0.04, h * 0.16);
  const wallT = clamp(p.wallThickness, 0.012, rTop * 0.16);
  const openH =
    p.style === "open_slat" ? 0 : clamp(p.openingHeight, 0.12, h * 0.3);
  const hoodH =
    p.style === "open_slat"
      ? 0
      : p.style === "modern_square"
        ? clamp(h * 0.1, 0.06, 0.12)
        : clamp(h * 0.18, 0.11, 0.22);
  const bodyTopZ = Math.max(baseH + 0.3, h - openH - hoodH);
  return { h, w, d, rTop, rBot, baseH, wallT, openH, bodyTopZ, hoodH };
}

function estimateBinTris(p: TrashBinParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  let tris = triCountRevolve(12, ds.radialSegs);
  if (p.style === "open_slat") {
    tris += p.slatCount * triCountBox(Math.min(2, ds.bevelSegs)) + triCountRevolve(10, ds.radialSegs) * 2;
  } else if (p.style === "modern_square") {
    tris += triCountBox(ds.bevelSegs) * 9;
  } else {
    tris += triCountRevolve(10, ds.radialSegs) + 4 * triCountBox(Math.min(2, ds.bevelSegs));
  }
  if (p.hasBaseBolts) tris += 4 * triCountCyl(6, 1);
  if (p.hasAshtray && p.style !== "open_slat") tris += triCountRevolve(6, Math.max(10, ds.radialSegs * 0.6));
  if (p.hasLock && ds.showSecondary) tris += triCountRevolve(6, 8);
  return tris;
}

export const trashBinTemplate = defineTemplate({
  id: "trash_bin",
  category: "props",
  title: "Trash Bin",
  description:
    "Outdoor urban litter receptacle with recessed base plinth, hollow inner steel liner, trim rim, ashtray pan, service lock, and four styles (open slat, hooded dome, modern square, swing top).",
  keywords: [
    "trash bin",
    "trash can",
    "garbage can",
    "litter bin",
    "waste bin",
    "rubbish bin",
    "outdoor bin",
    "dustbin",
  ],
  unit: "m",
  params: TRASH_BIN_PARAMS,
  estimateTris: (p, detail) => estimateBinTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const sb = new ScriptBuilder("m", detail, `trash_bin (${p.style})`);
    sb.setGroup("trash_bin");

    const bodyClause = resolveFinish(p.bodyFinish);
    const trimClause = resolveFinish(p.trimFinish);
    const linerClause = mat("darkSteel");
    const r = resolveBin(p);
    const segs = ds.radialSegs;
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const triB = triCountBox(bSeg);

    if (p.style === "modern_square") {
      // Recessed toe-kick plinth.
      sb.part(
        "base_plinth",
        chamferedPlate(r.w * 0.88, r.d * 0.88, r.baseH, 0.025, 0.006, detail, {
          at: [0, 0, 0],
        }),
        { mat: metalMat("anodized_black"), tris: triB },
      );

      // Four thick beveled outer walls forming genuine hollow interior cavity.
      const bodyH = r.bodyTopZ - r.baseH;
      const bodyZ = r.baseH + bodyH * 0.5;
      const wt = r.wallT;
      sb.part(
        "floor_plate",
        roundedBox(r.w - wt, r.d - wt, wt, 0.004, 1, {
          z0: r.baseH - 0.002,
          at: [0, 0, r.baseH - 0.002],
        }),
        { mat: linerClause, tris: triCountBox(1) },
      );
      sb.part(
        "wall_front",
        roundedBox(r.w, wt, bodyH, 0.005, bSeg, { at: [0, r.d * 0.5 - wt * 0.5, bodyZ] }),
        { mat: bodyClause, tris: triB },
      );
      sb.part(
        "wall_back",
        roundedBox(r.w, wt, bodyH, 0.005, bSeg, { at: [0, -r.d * 0.5 + wt * 0.5, bodyZ] }),
        { mat: bodyClause, tris: triB },
      );
      sb.part(
        "wall_left",
        roundedBox(wt, r.d - wt * 1.4, bodyH, 0.005, bSeg, { at: [-r.w * 0.5 + wt * 0.5, 0, bodyZ] }),
        { mat: bodyClause, tris: triB },
      );
      sb.part(
        "wall_right",
        roundedBox(wt, r.d - wt * 1.4, bodyH, 0.005, bSeg, { at: [r.w * 0.5 - wt * 0.5, 0, bodyZ] }),
        { mat: bodyClause, tris: triB },
      );

      // Recessed decorative wood/trim side accent panels.
      if (ds.showSecondary) {
        for (const sgn of [-1, 1] as const) {
          sb.part(
            `side_accent_${sgn > 0 ? "r" : "l"}`,
            roundedBox(0.014, r.d * 0.72, bodyH * 0.78, 0.004, 1, {
              at: [sgn * (r.w * 0.5 + 0.003), 0, bodyZ],
            }),
            { mat: resolveWood(p.woodSpecies), tris: triCountBox(1) },
          );
        }
      }

      // 4 crisp corner hood riser posts.
      const postS = 0.036;
      for (const sx of [-1, 1] as const) {
        for (const sy of [-1, 1] as const) {
          sb.part(
            `hood_post_${sx > 0 ? "r" : "l"}_${sy > 0 ? "f" : "b"}`,
            roundedBox(postS, postS, r.openH + 0.016, 0.004, 1, {
              at: [
                sx * (r.w * 0.5 - postS * 0.6),
                sy * (r.d * 0.5 - postS * 0.6),
                r.bodyTopZ + r.openH * 0.5,
              ],
            }),
            { mat: trimClause, tris: triCountBox(1) },
          );
        }
      }

      // Overhanging beveled rain canopy hood.
      sb.part(
        "rain_hood",
        chamferedPlate(
          r.w + 0.055,
          r.d + 0.055,
          r.hoodH,
          0.03,
          0.01,
          detail,
          { at: [0, 0, r.bodyTopZ + r.openH] },
        ),
        { mat: bodyClause, tris: triB * 2 },
      );

      if (p.hasLinerRim) {
        sb.part(
          "mouth_trim_front",
          roundedBox(r.w - postS * 2, 0.022, 0.018, 0.003, 1, {
            at: [0, r.d * 0.5 - wt * 0.5, r.bodyTopZ + 0.006],
          }),
          { mat: trimClause, tris: triCountBox(1) },
        );
      }
      if (p.hasAshtray) {
        sb.part(
          "ashtray_pan",
          lathe(
            [
              [0, r.h - 0.002],
              [0.085, r.h - 0.002],
              [0.095, r.h + 0.012],
              [0.082, r.h + 0.012],
              [0.072, r.h + 0.002],
              [0, r.h + 0.002],
            ],
            Math.max(12, Math.round(segs * 0.7)),
          ),
          { mat: trimClause, tris: triCountRevolve(6, segs * 0.7) },
        );
      }
      if (p.hasLock && ds.showSecondary) {
        sb.part(
          "service_lock",
          roundedCyl(0.012, 0.014, 0.002, 10, 1, {
            axis: "y",
            at: [r.w * 0.34, r.d * 0.5 - 0.002, r.bodyTopZ - 0.09],
          }),
          { mat: trimClause, tris: triCountRevolve(6, 10) },
        );
      }
      if (p.hasBaseBolts) {
        const boltProto = sb.temp("bin_bolt", hexBoltHead(0.011, 0.015, 6, 1), trimClause);
        sb.inst(
          boltProto,
          [
            [-r.w * 0.38, -r.d * 0.38, r.baseH - 0.001],
            [r.w * 0.38, -r.d * 0.38, r.baseH - 0.001],
            [-r.w * 0.38, r.d * 0.38, r.baseH - 0.001],
            [r.w * 0.38, r.d * 0.38, r.baseH - 0.001],
          ],
          { group: "trash_bin/hardware", trisPerInst: triCountCyl(6, 1) },
        );
      }
    } else {
      // Cylindrical/tapered round bin body with real hollow interior cavity.
      const baseProf: Vec2[] = [
        [0, 0],
        [r.rBot * 1.08, 0],
        [r.rBot * 1.08, r.baseH * 0.45],
        [r.rBot * 0.94, r.baseH],
        [0, r.baseH],
      ];
      sb.part("base_plinth", lathe(baseProf, segs, { smoothAngle: 50 }), {
        mat: p.style === "open_slat" ? metalMat("iron") : bodyClause,
        tris: triCountRevolve(baseProf.length, segs),
      });

      const bodyRBot = p.style === "open_slat" ? r.rBot * 0.86 : r.rBot;
      const bodyRTop = p.style === "open_slat" ? r.rTop * 0.86 : r.rTop;
      const innerBotR = Math.min(bodyRBot * 0.82, Math.max(0.02, bodyRBot - Math.max(0.008, r.wallT * 1.4)));
      const innerTopR = Math.min(bodyRTop * 0.82, Math.max(0.02, bodyRTop - Math.max(0.008, r.wallT * 1.4)));
      const binProf: Vec2[] = [
        [0, r.baseH - 0.004],
        [bodyRBot, r.baseH - 0.004],
        [bodyRTop, r.bodyTopZ],
        [innerTopR, r.bodyTopZ],
        [innerBotR, r.baseH + r.wallT * 1.6],
        [0, r.baseH + r.wallT * 1.6],
      ];
      sb.part("bin_body", lathe(binProf, segs, { smoothAngle: 54 }), {
        mat: p.style === "open_slat" ? linerClause : bodyClause,
        tris: triCountRevolve(binProf.length, segs),
      });

      if (p.hasLinerRim) {
        sb.part(
          "rim_bezel",
          torusRing(
            bodyRTop - r.wallT * 0.35,
            Math.max(0.009, r.wallT * 0.65),
            segs,
            Math.max(8, ds.minorSegs),
            { at: [0, 0, r.bodyTopZ] },
          ),
          { mat: trimClause, tris: triCountTorus(segs, ds.minorSegs) },
        );
      }

      if (p.style === "open_slat") {
        // Vertical wooden slats + two steel retaining hoops encircling liner.
        const slatH = r.bodyTopZ - r.baseH - 0.02;
        const slatZ = (r.baseH + r.bodyTopZ) * 0.5;
        const slatW = clamp(
          ((2 * Math.PI * r.rTop) / p.slatCount) * 0.68,
          0.024,
          0.075,
        );
        const slatTiltDeg = (Math.atan2(r.rTop - r.rBot, slatH) * 180) / Math.PI;
        const woodClause = resolveWood(p.woodSpecies);
        for (let i = 0; i < p.slatCount; i++) {
          const a = (i * Math.PI * 2) / p.slatCount;
          const midR = (r.rBot + r.rTop) * 0.5 - 0.004;
          const degZ = (a * 180) / Math.PI;
          sb.part(
            `slat_${i + 1}`,
            roundedBox(0.02, slatW, slatH, 0.003, Math.min(2, ds.bevelSegs), {
              rot: [0, slatTiltDeg, 0],
            }) +
              rot(0, 0, degZ) +
              move(midR * Math.cos(a), midR * Math.sin(a), slatZ),
            { mat: woodClause, tris: triCountBox(Math.min(2, ds.bevelSegs)) },
          );
        }
        for (const [f, tag] of [
          [0.18, "lower"],
          [0.82, "upper"],
        ] as const) {
          const hz = lerp(r.baseH, r.bodyTopZ, f);
          const hr = lerp(r.rBot, r.rTop, f) + 0.008;
          sb.part(
            `retaining_band_${tag}`,
            frustumSleeve(hr + 0.008, hr + 0.008, hr - 0.006, hr - 0.006, hz - 0.015, hz + 0.015, segs, 0.002),
            { mat: trimClause, tris: triCountRevolve(10, segs) },
          );
        }
      } else if (p.style === "hooded_dome") {
        // Two wide curved side shroud pillars leave front (+Y) and rear (-Y) openings wide open.
        for (const sgn of [-1, 1] as const) {
          sb.part(
            `hood_pillar_${sgn > 0 ? "r" : "l"}`,
            roundedBox(
              0.032,
              r.rTop * 0.55,
              r.openH + 0.028,
              0.006,
              Math.min(2, ds.bevelSegs),
              {
                at: [
                  sgn * (r.rTop - r.wallT * 0.8),
                  0,
                  r.bodyTopZ + r.openH * 0.5,
                ],
              },
            ),
            { mat: bodyClause, tris: triCountBox(Math.min(2, ds.bevelSegs)) },
          );
        }
        const zRoof0 = r.bodyTopZ + r.openH;
        const domePts: Vec2[] = [
          [0, zRoof0],
          [r.rTop * 1.07, zRoof0],
          [r.rTop * 1.08, zRoof0 + 0.024],
          [r.rTop * 0.96, zRoof0 + r.hoodH * 0.45],
          [r.rTop * 0.68, zRoof0 + r.hoodH * 0.82],
          [r.rTop * 0.34, zRoof0 + r.hoodH],
          [0, zRoof0 + r.hoodH],
        ];
        sb.part("hood_dome", lathe(domePts, segs, { smoothAngle: 56 }), {
          mat: bodyClause,
          tris: triCountRevolve(domePts.length, segs),
        });
      } else {
        // swing_top: rounded dome collar + hinged stainless push flap.
        const zDome0 = r.bodyTopZ;
        sb.part(
          "swing_collar",
          frustumSleeve(
            r.rTop * 1.04,
            r.rTop * 0.84,
            r.rTop * 0.88,
            r.rTop * 0.68,
            zDome0 - 0.004,
            zDome0 + r.hoodH * 0.72,
            segs,
            0.004,
          ),
          { mat: bodyClause, tris: triCountRevolve(10, segs) },
        );
        sb.part(
          "swing_flap",
          roundedBox(
            r.rTop * 1.18,
            0.018,
            r.hoodH * 1.15,
            0.005,
            Math.min(2, ds.bevelSegs),
            {
              rot: [-22, 0, 0],
              at: [0, r.rTop * 0.14, zDome0 + r.hoodH * 0.55],
            },
          ),
          { mat: trimClause, tris: triCountBox(Math.min(2, ds.bevelSegs)) },
        );
        sb.part(
          "swing_axle",
          roundedCyl(0.009, r.rTop * 1.56, 0.002, Math.max(8, ds.minorSegs), 1, {
            axis: "x",
            at: [-r.rTop * 0.78, 0, zDome0 + r.hoodH * 0.65],
          }),
          { mat: trimClause, tris: triCountRevolve(6, ds.minorSegs) },
        );
      }

      if (p.hasAshtray && p.style === "hooded_dome") {
        const az = r.bodyTopZ + r.openH + r.hoodH - 0.004;
        sb.part(
          "ashtray_pan",
          lathe(
            [
              [0, az],
              [0.088, az],
              [0.098, az + 0.016],
              [0.085, az + 0.016],
              [0.075, az + 0.005],
              [0, az + 0.005],
            ],
            Math.max(12, Math.round(segs * 0.7)),
          ),
          { mat: trimClause, tris: triCountRevolve(6, segs * 0.7) },
        );
      }

      if (p.hasLock && ds.showSecondary) {
        sb.part(
          "service_lock",
          roundedCyl(0.012, 0.016, 0.002, 10, 1, {
            axis: "y",
            at: [0, r.rTop - 0.006, r.bodyTopZ - 0.09],
          }),
          { mat: trimClause, tris: triCountRevolve(6, 10) },
        );
      }

      if (p.hasBaseBolts) {
        const boltProto = sb.temp("bin_bolt", hexBoltHead(0.011, 0.015, 6, 1), trimClause);
        sb.inst(
          boltProto,
          circlePts3d(r.rBot * 0.99, r.baseH * 0.43, 4, Math.PI / 4),
          { group: "trash_bin/hardware", trisPerInst: triCountCyl(6, 1) },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 8. fence_segment — Modular Picket / Wrought Iron / Privacy / Ranch Fence
// ---------------------------------------------------------------------------

const FENCE_SEGMENT_PARAMS = {
  style: {
    type: "enum",
    default: "wood_picket",
    options: [
      "wood_picket",
      "wrought_iron",
      "privacy_board",
      "post_and_rail",
    ] as const,
    label: "Style",
    description: "Modular fence segment construction style",
  },
  length: {
    type: "number",
    default: 2.4,
    min: 1.0,
    max: 3.6,
    step: 0.05,
    unit: "m",
    label: "Segment Length",
    description: "Center-to-center post span along X",
  },
  height: {
    type: "number",
    default: 1.2,
    min: 0.7,
    max: 2.4,
    step: 0.05,
    unit: "m",
    label: "Height",
    description: "Nominal height of fence pickets or top post shoulder",
  },
  postWidth: {
    type: "number",
    default: 0.11,
    min: 0.06,
    max: 0.18,
    step: 0.005,
    unit: "m",
    label: "Post Width",
    description: "Cross-sectional width of square structural posts",
  },
  postCapStyle: {
    type: "enum",
    default: "pyramid",
    options: ["pyramid", "ball", "flat", "beveled"] as const,
    label: "Post Cap",
    description: "Decorative cap profile mounted atop each post",
  },
  includeEndPost: {
    type: "boolean",
    default: true,
    label: "Include End Post",
    description: "Emit the right (+X) post; disable when chaining segments",
  },
  railCount: {
    type: "integer",
    default: 2,
    min: 2,
    max: 4,
    step: 1,
    label: "Rail Count",
    description: "Number of horizontal structural stringer rails",
  },
  railHeight: {
    type: "number",
    default: 0.075,
    min: 0.035,
    max: 0.14,
    step: 0.005,
    unit: "m",
    label: "Rail Height",
    description: "Vertical height of each horizontal rail",
  },
  railDepth: {
    type: "number",
    default: 0.04,
    min: 0.025,
    max: 0.07,
    step: 0.005,
    unit: "m",
    label: "Rail Depth",
    description: "Thickness of each horizontal rail along Y",
  },
  picketCount: {
    type: "integer",
    default: 13,
    min: 5,
    max: 28,
    step: 1,
    label: "Picket Count",
    description: "Number of vertical pickets, bars, or privacy boards",
  },
  picketWidth: {
    type: "number",
    default: 0.08,
    min: 0.014,
    max: 0.16,
    step: 0.002,
    unit: "m",
    label: "Picket Width",
    description: "Face width of each vertical picket or board",
  },
  picketThickness: {
    type: "number",
    default: 0.02,
    min: 0.01,
    max: 0.04,
    step: 0.002,
    unit: "m",
    label: "Picket Thickness",
    description: "Depth thickness of vertical pickets along Y",
  },
  picketTop: {
    type: "enum",
    default: "pointed",
    options: ["pointed", "rounded", "flat", "spear"] as const,
    label: "Picket Top",
    description: "Silhouette profile at the top of each vertical picket",
  },
  hasBasePlates: {
    type: "boolean",
    default: true,
    label: "Base Collars",
    description: "Add stepped base mounting plinth plates around posts",
  },
  hasBrackets: {
    type: "boolean",
    default: true,
    label: "Rail Brackets",
    description: "Add steel mounting brackets joining rails to posts",
  },
  hasTopRings: {
    type: "boolean",
    default: true,
    label: "Frieze Rings",
    description: "Add decorative iron rings between top rails on wrought_iron style",
  },
  woodFinish: {
    type: "enum",
    default: "white",
    options: ["white", "oak", "pine", "walnut", "teak", "charred"] as const,
    label: "Wood Finish",
    description: "Wood finish used for timber fence styles",
  },
  metalFinish: {
    type: "enum",
    default: "cast_iron",
    options: [
      "cast_iron",
      "dark_steel",
      "anodized_black",
      "bronze",
      "green",
      "gray",
    ] as const,
    label: "Metal Finish",
    description: "Metal coating finish for wrought iron and rail brackets",
  },
} as const;

type FenceSegmentParams = {
  [K in keyof typeof FENCE_SEGMENT_PARAMS]: (typeof FENCE_SEGMENT_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof FENCE_SEGMENT_PARAMS)[K]["default"] extends number
      ? number
      : (typeof FENCE_SEGMENT_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedFence {
  readonly len: number;
  readonly h: number;
  readonly postW: number;
  readonly postH: number;
  readonly railN: number;
  readonly railH: number;
  readonly railD: number;
  readonly railZs: readonly number[];
  readonly innerSpan: number;
  readonly picketN: number;
  readonly picketW: number;
  readonly picketT: number;
  readonly isIron: boolean;
}

function resolveFence(p: FenceSegmentParams): ResolvedFence {
  const isIron = p.style === "wrought_iron";
  const len = p.length;
  const h = p.height;
  const postW = isIron
    ? clamp(p.postWidth * 0.72, 0.05, 0.12)
    : clamp(p.postWidth, 0.06, 0.18);
  const postH = h + (p.style === "post_and_rail" ? 0.08 : 0.04);
  const innerSpan = Math.max(0.4, len - postW);
  const railN = p.style === "privacy_board" ? Math.max(2, Math.min(3, p.railCount)) : p.railCount;
  const railH = isIron
    ? clamp(p.railHeight * 0.48, 0.024, 0.048)
    : clamp(p.railHeight, 0.035, 0.14);
  const railD = isIron
    ? clamp(p.railDepth * 0.75, 0.022, 0.042)
    : clamp(p.railDepth, 0.025, 0.07);

  const zLow = Math.max(0.14, h * (p.style === "privacy_board" ? 0.16 : 0.22));
  const zHigh = h * (isIron ? 0.85 : p.style === "post_and_rail" ? 0.84 : 0.74);
  const railZs = Array.from({ length: railN }, (_, i) =>
    lerp(zLow, Math.max(zLow + 0.12, zHigh), i / (railN - 1)),
  );

  let picketN = 0;
  let picketW = p.picketWidth;
  let picketT = p.picketThickness;
  if (p.style === "post_and_rail") {
    picketN = 0;
  } else if (p.style === "privacy_board") {
    picketN = Math.max(6, Math.round(innerSpan / clamp(p.picketWidth, 0.08, 0.16)));
    picketW = Math.max(0.06, innerSpan / picketN - 0.004);
    picketT = clamp(p.picketThickness, 0.014, 0.032);
  } else if (isIron) {
    picketW = clamp(p.picketWidth * 0.28, 0.012, 0.024);
    picketT = picketW;
    const maxFit = Math.max(4, Math.floor(innerSpan / (picketW * 2.4)));
    picketN = Math.min(p.picketCount, maxFit);
  } else {
    const maxFit = Math.max(4, Math.floor(innerSpan / 0.048));
    picketN = Math.min(p.picketCount, maxFit);
    const maxW = (innerSpan / (picketN + 1)) * 0.82;
    picketW = clamp(p.picketWidth, 0.03, maxW);
    picketT = clamp(p.picketThickness, 0.012, 0.036);
  }

  return {
    len,
    h,
    postW,
    postH,
    railN,
    railH,
    railD,
    railZs,
    innerSpan,
    picketN,
    picketW,
    picketT,
    isIron,
  };
}

function estimateFenceTris(p: FenceSegmentParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveFence(p);
  const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
  const posts = p.includeEndPost ? 2 : 1;
  let tris = posts * (triCountBox(bSeg) * 2 + triCountSphere(ds.radialSegs * 0.5, ds.minorSegs * 0.5));
  tris += r.railN * triCountBox(bSeg);
  tris += r.picketN * (p.picketTop === "spear" ? triCountRevolve(6, Math.max(8, ds.minorSegs)) + triCountBox(1) : triCountBox(bSeg));
  if (r.isIron && p.hasTopRings && ds.showSecondary && r.picketN >= 2) {
    tris += (r.picketN - 1) * triCountTorus(Math.max(10, ds.minorSegs), 6);
  }
  if (p.hasBrackets && ds.showSecondary) tris += posts * r.railN * triCountBox(1);
  return tris;
}

export const fenceSegmentTemplate = defineTemplate({
  id: "fence_segment",
  category: "props",
  title: "Fence Segment",
  description:
    "Modular fence bay with square posts, decorative caps, base collars, horizontal rails, mounting brackets, and wood pickets, privacy boards, ranch rails, or wrought-iron bars with spear finials and frieze rings.",
  keywords: [
    "fence segment",
    "fence",
    "picket fence",
    "wrought iron fence",
    "privacy fence",
    "fence panel",
    "ranch fence",
    "railing",
  ],
  unit: "m",
  params: FENCE_SEGMENT_PARAMS,
  estimateTris: (p, detail) => estimateFenceTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveFence(p);
    const sb = new ScriptBuilder("m", detail, `fence_segment (${p.style})`);
    sb.setGroup("fence_segment");

    const mainClause = r.isIron
      ? resolveFinish(p.metalFinish)
      : resolveWood(p.woodFinish);
    const bracketClause = resolveFinish(p.metalFinish);
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const triB = triCountBox(bSeg);
    const bev = Math.min(0.005, r.postW * 0.08);

    // 1. Structural end post(s) and decorative caps.
    const postXs = p.includeEndPost ? [-r.len * 0.5, r.len * 0.5] : [-r.len * 0.5];
    for (let i = 0; i < postXs.length; i++) {
      const px = postXs[i]!;
      const tag = i === 0 ? "left" : "right";
      sb.part(
        `post_${tag}`,
        roundedBox(r.postW, r.postW, r.postH, bev, bSeg, {
          z0: 0,
          at: [px, 0, 0],
        }),
        { mat: mainClause, tris: triB },
      );

      if (p.hasBasePlates) {
        sb.part(
          `post_base_${tag}`,
          chamferedPlate(
            r.postW * 1.48,
            r.postW * 1.48,
            0.036,
            0.012,
            0.006,
            detail,
            { at: [px, 0, 0] },
          ),
          { mat: r.isIron ? mainClause : bracketClause, tris: triB },
        );
      }

      // Molding neck collar under cap.
      const capZ = r.postH;
      sb.part(
        `post_collar_${tag}`,
        roundedBox(r.postW * 1.24, r.postW * 1.24, 0.022, 0.004, 1, {
          at: [px, 0, capZ - 0.002],
        }),
        { mat: mainClause, tris: triCountBox(1) },
      );

      if (p.postCapStyle === "pyramid") {
        const capW = r.postW * 1.2;
        const pyr: readonly LoftStation[] = [
          { pos: capZ + 0.008, profile: roundedRect2d(capW, capW, 0.006, 2) },
          { pos: capZ + 0.018, profile: roundedRect2d(capW, capW, 0.006, 2) },
          { pos: capZ + 0.018 + r.postW * 0.42, profile: roundedRect2d(0.014, 0.014, 0.003, 2) },
        ];
        sb.part(
          `post_cap_${tag}`,
          loftRaw(pyr, "z", { smoothAngle: 35, at: [px, 0, 0] }),
          { mat: mainClause, tris: triCountLoft(3, 12) },
        );
      } else if (p.postCapStyle === "ball") {
        sb.part(
          `post_cap_neck_${tag}`,
          roundedCyl(r.postW * 0.25, 0.026, 0.003, Math.max(10, ds.minorSegs), 1, {
            at: [px, 0, capZ + 0.006],
          }),
          { mat: mainClause, tris: triCountRevolve(6, ds.minorSegs) },
        );
        const br = r.postW * 0.44;
        sb.part(
          `post_cap_ball_${tag}`,
          ellipsoid(
            br,
            br,
            br,
            Math.max(12, Math.round(ds.radialSegs * 0.5)),
            Math.max(8, Math.round(ds.minorSegs * 0.6)),
            { at: [px, 0, capZ + 0.028 + br * 0.85] },
          ),
          { mat: mainClause, tris: triCountSphere(ds.radialSegs * 0.5, ds.minorSegs * 0.6) },
        );
      } else if (p.postCapStyle === "beveled") {
        sb.part(
          `post_cap_${tag}`,
          chamferedPlate(r.postW * 1.24, r.postW * 1.24, 0.032, 0.008, 0.01, detail, {
            at: [px, 0, capZ + 0.008],
          }),
          { mat: mainClause, tris: triB },
        );
      } else {
        sb.part(
          `post_cap_${tag}`,
          roundedBox(r.postW * 1.18, r.postW * 1.18, 0.02, 0.003, 1, {
            at: [px, 0, capZ + 0.016],
          }),
          { mat: mainClause, tris: triCountBox(1) },
        );
      }
    }

    // 2. Horizontal structural rails + mounting brackets.
    const railYOffset = r.isIron || p.style === "post_and_rail" ? 0 : -r.railD * 0.5;
    for (let i = 0; i < r.railZs.length; i++) {
      const rz = r.railZs[i]!;
      sb.part(
        `rail_${i + 1}`,
        roundedBox(r.len - r.postW * 0.35, r.railD, r.railH, Math.min(0.004, r.railD * 0.14), bSeg, {
          at: [0, railYOffset, rz],
        }),
        { mat: mainClause, tris: triB },
      );

      if (p.hasBrackets && ds.showSecondary) {
        for (let k = 0; k < postXs.length; k++) {
          const sgn = k === 0 ? 1 : -1;
          sb.part(
            `rail_bracket_${i + 1}_${k === 0 ? "l" : "r"}`,
            roundedBox(0.034, r.railD + 0.016, r.railH + 0.014, 0.002, 1, {
              at: [postXs[k]! + sgn * (r.postW * 0.5 + 0.008), railYOffset, rz],
            }),
            { mat: bracketClause, tris: triCountBox(1) },
          );
        }
      }
    }

    // 3. Pickets, wrought-iron bars, or privacy boards.
    const picketY = r.isIron ? 0 : r.picketT * 0.5 + 0.001;
    const picketBotZ = r.isIron ? 0.06 : 0.04;
    const shoulderZ = r.h - Math.min(0.11, r.picketW * 1.15);
    const picketXs: number[] = [];

    for (let i = 0; i < r.picketN; i++) {
      const px =
        p.style === "privacy_board"
          ? lerp(
              -r.innerSpan * 0.5 + r.picketW * 0.5 + 0.002,
              r.innerSpan * 0.5 - r.picketW * 0.5 - 0.002,
              i / Math.max(1, r.picketN - 1),
            )
          : lerp(
              -r.innerSpan * 0.5 + r.innerSpan / (r.picketN + 1),
              r.innerSpan * 0.5 - r.innerSpan / (r.picketN + 1),
              i / Math.max(1, r.picketN - 1),
            );
      picketXs.push(px);

      if (p.picketTop === "pointed" && !r.isIron && p.style !== "privacy_board") {
        const hw = r.picketW * 0.5;
        const pts: Vec2[] = [
          [-hw, picketBotZ],
          [hw, picketBotZ],
          [hw, shoulderZ],
          [0, r.h],
          [-hw, shoulderZ],
        ];
        sb.part(
          `picket_${i + 1}`,
          extrudeXZ(pts, picketY - r.picketT * 0.5, picketY + r.picketT * 0.5, {
            bevelWidth: Math.min(0.003, r.picketT * 0.16),
            bevelEdges: "outer_rim",
            bevelSegs: Math.max(1, bSeg - 1),
            at: [px, 0, 0],
          }),
          { mat: mainClause, tris: triB },
        );
      } else if (p.picketTop === "rounded" && !r.isIron && p.style !== "privacy_board") {
        const hw = r.picketW * 0.5;
        const archN = Math.max(4, Math.round(ds.curveSegs / 3));
        const pts: Vec2[] = [
          [-hw, picketBotZ],
          [hw, picketBotZ],
        ];
        for (let k = 0; k <= archN; k++) {
          const a = (Math.PI * k) / archN;
          pts.push([hw * Math.cos(a), r.h - hw + hw * Math.sin(a)]);
        }
        sb.part(
          `picket_${i + 1}`,
          extrudeXZ(pts, picketY - r.picketT * 0.5, picketY + r.picketT * 0.5, {
            bevelWidth: Math.min(0.003, r.picketT * 0.15),
            bevelEdges: "outer_rim",
            bevelSegs: 1,
            at: [px, 0, 0],
          }),
          { mat: mainClause, tris: triB + archN * 2 },
        );
      } else if (r.isIron || p.picketTop === "spear") {
        const barH = r.h - picketBotZ - (p.picketTop === "spear" ? 0.08 : 0);
        sb.part(
          `picket_bar_${i + 1}`,
          roundedBox(r.picketW, r.picketT, barH, 0.002, Math.min(2, bSeg), {
            z0: picketBotZ,
            at: [px, picketY, picketBotZ],
          }),
          { mat: mainClause, tris: triCountBox(Math.min(2, bSeg)) },
        );
        if (p.picketTop === "spear") {
          const spZ = picketBotZ + barH - 0.006;
          const spPts: Vec2[] = [
            [0, spZ],
            [r.picketW * 0.95, spZ + 0.015],
            [r.picketW * 1.45, spZ + 0.042],
            [r.picketW * 0.55, spZ + 0.075],
            [0, spZ + 0.115],
          ];
          sb.part(
            `spear_tip_${i + 1}`,
            lathe(spPts, Math.max(8, Math.round(ds.minorSegs * 0.8)), { at: [px, picketY, 0] }),
            { mat: mainClause, tris: triCountRevolve(spPts.length, ds.minorSegs * 0.8) },
          );
        }
      } else {
        sb.part(
          `picket_${i + 1}`,
          roundedBox(
            r.picketW,
            r.picketT,
            r.h - picketBotZ,
            Math.min(0.003, r.picketT * 0.18),
            bSeg,
            { z0: picketBotZ, at: [px, picketY, picketBotZ] },
          ),
          { mat: mainClause, tris: triB },
        );
      }
    }

    // Privacy fence beveled top cap trim rail.
    if (p.style === "privacy_board") {
      sb.part(
        "privacy_top_cap",
        roundedBox(r.innerSpan + 0.01, r.postW * 0.72, 0.036, 0.005, bSeg, {
          at: [0, 0, r.h + 0.016],
        }),
        { mat: mainClause, tris: triB },
      );
    }

    // Decorative wrought-iron rings along upper frieze bay.
    if (r.isIron && p.hasTopRings && ds.showSecondary && r.railZs.length >= 2 && picketXs.length >= 2) {
      const zTop = r.railZs[r.railZs.length - 1]!;
      const zMid = r.railZs[r.railZs.length - 2]!;
      const gapH = zTop - zMid - r.railH;
      if (gapH > 0.08) {
        const ringSpacing = picketXs[1]! - picketXs[0]!;
        const majR = Math.min(ringSpacing * 0.42, gapH * 0.42);
        if (majR > 0.025) {
          const ringProto = sb.temp(
            "frieze_ring",
            torusRing(majR, 0.006, Math.max(10, ds.minorSegs), 6, { rot: [90, 0, 0] }),
            mainClause,
          );
          const ringPts: Vec3[] = [];
          for (let i = 0; i < picketXs.length - 1; i++) {
            ringPts.push([(picketXs[i]! + picketXs[i + 1]!) * 0.5, 0, (zTop + zMid) * 0.5]);
          }
          sb.inst(ringProto, ringPts, {
            group: "fence_segment/ornaments",
            trisPerInst: triCountTorus(Math.max(10, ds.minorSegs), 6),
          });
        }
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 9. sign_post — Road / Traffic / Stop / Yield / Street-Blade Sign Post
// ---------------------------------------------------------------------------

const SIGN_POST_PARAMS = {
  signShape: {
    type: "enum",
    default: "octagon",
    options: [
      "octagon",
      "diamond",
      "triangle",
      "circle",
      "rectangle",
      "street_blade",
    ] as const,
    label: "Sign Shape",
    description: "Standard traffic or wayfinding sign silhouette",
  },
  totalHeight: {
    type: "number",
    default: 2.6,
    min: 1.8,
    max: 3.8,
    step: 0.05,
    unit: "m",
    label: "Total Height",
    description: "Height from ground to top edge of sign assembly",
  },
  postRadius: {
    type: "number",
    default: 0.036,
    min: 0.025,
    max: 0.06,
    step: 0.002,
    unit: "m",
    label: "Post Radius",
    description: "Radius (or half-width) of the vertical steel post",
  },
  postProfile: {
    type: "enum",
    default: "round",
    options: ["round", "square"] as const,
    label: "Post Profile",
    description: "Tubular round pipe or square hollow steel post",
  },
  signWidth: {
    type: "number",
    default: 0.68,
    min: 0.35,
    max: 1.05,
    step: 0.02,
    unit: "m",
    label: "Sign Width",
    description: "Primary width/diameter of the sign plate",
  },
  signHeight: {
    type: "number",
    default: 0.68,
    min: 0.2,
    max: 0.95,
    step: 0.02,
    unit: "m",
    label: "Sign Height",
    description: "Height used for rectangle and street_blade sign shapes",
  },
  signThickness: {
    type: "number",
    default: 0.008,
    min: 0.004,
    max: 0.016,
    step: 0.001,
    unit: "m",
    label: "Plate Thickness",
    description: "Total thickness of aluminum backing plus retroreflective layers",
  },
  borderWidth: {
    type: "number",
    default: 0.042,
    min: 0.015,
    max: 0.07,
    step: 0.003,
    unit: "m",
    label: "Border Width",
    description: "Width of contrasting perimeter border band",
  },
  cornerRadius: {
    type: "number",
    default: 0.035,
    min: 0.01,
    max: 0.08,
    step: 0.005,
    unit: "m",
    label: "Corner Radius",
    description: "Corner fillet radius on rounded sign shapes",
  },
  hasSecondBlade: {
    type: "boolean",
    default: true,
    label: "Cross Street Blade",
    description: "Mount perpendicular upper cross-street blade when shape is street_blade",
  },
  hasSubPlaque: {
    type: "boolean",
    default: false,
    label: "Sub-Plaque",
    description: "Add secondary supplemental rectangular plaque underneath main sign",
  },
  subPlaqueWidth: {
    type: "number",
    default: 0.38,
    min: 0.25,
    max: 0.6,
    step: 0.01,
    unit: "m",
    label: "Sub-Plaque Width",
    description: "Width of supplemental sub-plaque plate",
  },
  subPlaqueHeight: {
    type: "number",
    default: 0.18,
    min: 0.12,
    max: 0.28,
    step: 0.01,
    unit: "m",
    label: "Sub-Plaque Height",
    description: "Height of supplemental sub-plaque plate",
  },
  hasConcreteBase: {
    type: "boolean",
    default: false,
    label: "Concrete Collar",
    description: "Seat the steel post inside a stepped concrete plinth collar",
  },
  hasBackBrackets: {
    type: "boolean",
    default: true,
    label: "Rear Clamps",
    description: "Add wrap-around pole clamp collars and rear stiffener rails",
  },
  hasEmblem: {
    type: "boolean",
    default: true,
    label: "Face Emblem",
    description: "Add crisp raised geometric graphic symbol on the sign face",
  },
  signColor: {
    type: "enum",
    default: "red",
    options: ["red", "yellow", "green", "blue", "white", "orange"] as const,
    label: "Sign Color",
    description: "Primary retroreflective face color",
  },
  postFinish: {
    type: "enum",
    default: "brushed",
    options: [
      "stainless",
      "brushed",
      "dark_steel",
      "cast_iron",
      "anodized_black",
      "yellow",
    ] as const,
    label: "Post Finish",
    description: "Finish of the steel post, base flange, and mounting hardware",
  },
} as const;

type SignPostParams = {
  [K in keyof typeof SIGN_POST_PARAMS]: (typeof SIGN_POST_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof SIGN_POST_PARAMS)[K]["default"] extends number
      ? number
      : (typeof SIGN_POST_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedSign {
  readonly totalH: number;
  readonly postR: number;
  readonly signW: number;
  readonly signH: number;
  readonly thick: number;
  readonly borderW: number;
  readonly cornerR: number;
  readonly signCenterZ: number;
  readonly postTopZ: number;
}

function resolveSign(p: SignPostParams): ResolvedSign {
  const totalH = p.totalHeight;
  const postR = p.postRadius;
  const signW = p.signWidth;
  const signH =
    p.signShape === "street_blade"
      ? clamp(p.signHeight * 0.34, 0.14, 0.24)
      : p.signShape === "rectangle"
        ? p.signHeight
        : signW;
  const thick = p.signThickness;
  const minSpan = Math.min(signW, signH);
  const borderW = clamp(p.borderWidth, 0.012, minSpan * 0.2);
  const cornerR = clamp(p.cornerRadius, 0.01, minSpan * 0.22);
  const signCenterZ =
    p.signShape === "street_blade"
      ? totalH - signH * 0.8
      : totalH - signH * 0.5;
  const postTopZ =
    p.signShape === "street_blade" ? totalH : Math.max(1.2, totalH - 0.06);
  return {
    totalH,
    postR,
    signW,
    signH,
    thick,
    borderW,
    cornerR,
    signCenterZ,
    postTopZ,
  };
}

function buildSignPolygon(
  shape: SignPostParams["signShape"],
  w: number,
  h: number,
  cornerR: number,
  curveSegs: number,
): Vec2[] {
  const segs = Math.max(2, Math.round(curveSegs / 4));
  switch (shape) {
    case "octagon":
      return filletPolygon2d(polygonRegular2d(w * 0.52, 8, Math.PI / 8), Math.min(cornerR, w * 0.04), segs);
    case "diamond":
      return filletPolygon2d(polygonRegular2d(w * 0.55, 4, 0), cornerR, segs);
    case "triangle":
      return filletPolygon2d(polygonRegular2d(w * 0.58, 3, Math.PI / 2), cornerR, segs);
    case "circle":
      return circle2d(w * 0.5, Math.max(16, curveSegs));
    case "street_blade":
      return roundedRect2d(w * 1.18, h, Math.min(cornerR, h * 0.16), segs);
    case "rectangle":
      return roundedRect2d(w, h, cornerR, segs);
  }
}

function estimateSignTris(p: SignPostParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveSign(p);
  let tris = p.postProfile === "round" ? triCountRevolve(8, ds.radialSegs) : triCountBox(ds.bevelSegs);
  tris += 3 * (ds.curveSegs * 4 + 12);
  if (p.hasConcreteBase) tris += triCountRevolve(6, ds.radialSegs);
  else tris += triCountBox(Math.min(2, ds.bevelSegs)) + 4 * triCountCyl(6, 1);
  if (p.hasBackBrackets && ds.showSecondary) tris += 4 * triCountBox(1);
  if (p.signShape === "street_blade" && p.hasSecondBlade) tris += 3 * (ds.curveSegs * 4 + 12);
  if (p.hasSubPlaque) tris += triCountBox(1) * 3;
  if (p.hasEmblem) tris += triCountBox(1) * 2;
  if (r.postR > 0.02) tris += triCountRevolve(6, ds.minorSegs);
  return tris;
}

export const signPostTemplate = defineTemplate({
  id: "sign_post",
  category: "props",
  title: "Sign Post",
  description:
    "Galvanized street or traffic sign post supporting octagon, diamond, triangle, circle, rectangle, and crossed street-blade silhouettes with stepped border relief, rear clamp brackets, emblem graphics, and optional sub-plaque.",
  keywords: [
    "sign post",
    "street sign",
    "road sign",
    "stop sign",
    "traffic sign",
    "yield sign",
    "signpost",
    "street blade",
  ],
  unit: "m",
  params: SIGN_POST_PARAMS,
  estimateTris: (p, detail) => estimateSignTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveSign(p);
    const sb = new ScriptBuilder("m", detail, `sign_post (${p.signShape})`);
    sb.setGroup("sign_post");

    const postClause = resolveFinish(p.postFinish);
    const aluClause = mat("anodizedAluminum");
    const faceClause = paintMat(p.signColor, 0.14, 0.28, "sign_face");
    const lightBg = p.signColor === "yellow" || p.signColor === "white";
    const borderClause = lightBg
      ? customMat("sign_border_dark", [0.06, 0.065, 0.07], 0.1, 0.34)
      : customMat("sign_border_white", [0.94, 0.95, 0.96], 0.12, 0.26);
    const emblemClause = borderClause;

    // 1. Ground collar or flanged anchor base.
    if (p.hasConcreteBase) {
      sb.part(
        "concrete_base",
        lathe(
          [
            [0, 0],
            [r.postR * 4.2, 0],
            [r.postR * 4.0, 0.14],
            [r.postR * 3.1, 0.2],
            [0, 0.2],
          ],
          ds.radialSegs,
          { smoothAngle: 44 },
        ),
        { mat: mat("concrete"), tris: triCountRevolve(5, ds.radialSegs) },
      );
    } else {
      const fw = r.postR * 4.6;
      sb.part(
        "base_flange",
        chamferedPlate(fw, fw, 0.022, 0.016, 0.004, detail, { at: [0, 0, 0] }),
        { mat: postClause, tris: triCountBox(Math.min(2, ds.bevelSegs)) },
      );
      const boltProto = sb.temp("base_bolt", hexBoltHead(0.01, 0.014, 6, 1), metalMat("stainless"));
      sb.inst(boltProto, circlePts3d(fw * 0.36, 0.02, 4, Math.PI / 4), {
        group: "sign_post/hardware",
        trisPerInst: triCountCyl(6, 1),
      });
    }

    // 2. Vertical pipe or square steel post + weather cap.
    sb.part(
      "post_shaft",
      p.postProfile === "round"
        ? roundedCyl(r.postR, r.postTopZ, 0.003, ds.radialSegs, 1, { z0: 0.015 })
        : roundedBox(r.postR * 1.9, r.postR * 1.9, r.postTopZ, 0.005, Math.min(2, ds.bevelSegs), {
            z0: 0.015,
            at: [0, 0, 0.015],
          }),
      {
        mat: postClause,
        tris: p.postProfile === "round" ? triCountRevolve(6, ds.radialSegs) : triCountBox(2),
      },
    );
    sb.part(
      "post_cap",
      lathe(
        [
          [0, r.postTopZ + 0.01],
          [r.postR * 1.24, r.postTopZ + 0.01],
          [r.postR * 1.22, r.postTopZ + 0.028],
          [r.postR * 0.85, r.postTopZ + 0.05],
          [0, r.postTopZ + 0.058],
        ],
        Math.max(12, ds.radialSegs),
      ),
      { mat: postClause, tris: triCountRevolve(5, ds.radialSegs) },
    );

    // 3. Multi-layer sign plate (aluminum back, border band, inner face, emblem).
    const emitSignPlate = (
      prefix: string,
      shape: SignPostParams["signShape"],
      w: number,
      h: number,
      cz: number,
      rotZDeg: number,
      doubleSided: boolean,
    ) => {
      const outer = buildSignPolygon(shape, w, h, r.cornerR, ds.curveSegs);
      const inner = buildSignPolygon(
        shape,
        Math.max(0.08, w - r.borderW * 2),
        Math.max(0.06, h - r.borderW * 2),
        Math.max(0.008, r.cornerR - r.borderW * 0.6),
        ds.curveSegs,
      );
      const yMount = doubleSided ? 0 : r.postR + 0.012;
      const tHalf = r.thick * 0.5;
      const postRotVec: Vec3 | undefined = Math.abs(rotZDeg) > 0.1 ? [0, 0, rotZDeg] : undefined;

      // Aluminum structural core plate.
      sb.part(
        `${prefix}_backing`,
        extrudeXZ(outer, yMount - tHalf, yMount + tHalf, {
          smoothAngle: 42,
          postRot: postRotVec,
          at: [0, 0, cz],
        }),
        { mat: aluClause, tris: ds.curveSegs * 4 + 12 },
      );

      // Front border + inner face.
      sb.part(
        `${prefix}_border_f`,
        extrudeXZ(outer, yMount + tHalf - 0.001, yMount + tHalf + 0.0025, {
          postRot: postRotVec,
          at: [0, 0, cz],
        }),
        { mat: borderClause, tris: ds.curveSegs * 4 + 12 },
      );
      sb.part(
        `${prefix}_face_f`,
        extrudeXZ(inner, yMount + tHalf + 0.001, yMount + tHalf + 0.0045, {
          postRot: postRotVec,
          at: [0, 0, cz],
        }),
        { mat: faceClause, tris: ds.curveSegs * 4 + 12 },
      );

      if (doubleSided) {
        sb.part(
          `${prefix}_border_b`,
          extrudeXZ(outer, yMount - tHalf - 0.0025, yMount - tHalf + 0.001, {
            postRot: postRotVec,
            at: [0, 0, cz],
          }),
          { mat: borderClause, tris: ds.curveSegs * 4 + 12 },
        );
        sb.part(
          `${prefix}_face_b`,
          extrudeXZ(inner, yMount - tHalf - 0.0045, yMount - tHalf - 0.001, {
            postRot: postRotVec,
            at: [0, 0, cz],
          }),
          { mat: faceClause, tris: ds.curveSegs * 4 + 12 },
        );
      }
    };

    if (p.signShape === "street_blade") {
      emitSignPlate("blade_main", "street_blade", r.signW, r.signH, r.signCenterZ, 0, true);
      if (p.hasEmblem) {
        for (const sgn of [-1, 1] as const) {
          sb.part(
            `blade_text_bar_${sgn > 0 ? "f" : "b"}`,
            roundedBox(r.signW * 0.72, 0.004, r.signH * 0.24, 0.001, 1, {
              at: [0, sgn * (r.thick * 0.5 + 0.005), r.signCenterZ],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
        }
      }
      if (p.hasSecondBlade) {
        const z2 = r.signCenterZ - r.signH - 0.03;
        emitSignPlate("blade_cross", "street_blade", r.signW * 0.92, r.signH, z2, 90, true);
        if (p.hasEmblem) {
          for (const sgn of [-1, 1] as const) {
            sb.part(
              `blade_cross_bar_${sgn > 0 ? "r" : "l"}`,
              roundedBox(0.004, r.signW * 0.65, r.signH * 0.24, 0.001, 1, {
                at: [sgn * (r.thick * 0.5 + 0.005), 0, z2],
              }),
              { mat: emblemClause, tris: triCountBox(1) },
            );
          }
        }
      }
    } else {
      emitSignPlate("sign", p.signShape, r.signW, r.signH, r.signCenterZ, 0, false);
      const yEmblem = r.postR + 0.012 + r.thick * 0.5 + 0.0055;

      // Crisp raised geometric signage emblem so shapes read clearly without textures.
      if (p.hasEmblem) {
        if (p.signShape === "octagon" || p.signShape === "circle") {
          sb.part(
            "emblem_bar",
            roundedBox(r.signW * 0.54, 0.004, r.signH * 0.14, 0.001, 1, {
              at: [0, yEmblem, r.signCenterZ],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
        } else if (p.signShape === "diamond") {
          sb.part(
            "emblem_stem",
            roundedBox(r.signW * 0.09, 0.004, r.signH * 0.34, 0.002, 1, {
              at: [0, yEmblem, r.signCenterZ + r.signH * 0.07],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
          sb.part(
            "emblem_dot",
            roundedBox(r.signW * 0.09, 0.004, r.signW * 0.09, 0.002, 1, {
              at: [0, yEmblem, r.signCenterZ - r.signH * 0.19],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
        } else if (p.signShape === "triangle") {
          sb.part(
            "emblem_wedge",
            roundedBox(r.signW * 0.32, 0.004, r.signH * 0.08, 0.001, 1, {
              at: [0, yEmblem, r.signCenterZ - r.signH * 0.04],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
        } else {
          sb.part(
            "emblem_line_top",
            roundedBox(r.signW * 0.58, 0.004, r.signH * 0.11, 0.001, 1, {
              at: [0, yEmblem, r.signCenterZ + r.signH * 0.14],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
          sb.part(
            "emblem_line_bot",
            roundedBox(r.signW * 0.44, 0.004, r.signH * 0.09, 0.001, 1, {
              at: [0, yEmblem, r.signCenterZ - r.signH * 0.1],
            }),
            { mat: emblemClause, tris: triCountBox(1) },
          );
        }
      }

      // Rear pole wrap clamps and stiffener rails.
      if (p.hasBackBrackets && ds.showSecondary) {
        const yClamp = r.postR + 0.004;
        for (const [dz, tag] of [
          [-r.signH * 0.22, "bot"],
          [r.signH * 0.22, "top"],
        ] as const) {
          sb.part(
            `clamp_collar_${tag}`,
            roundedCyl(r.postR * 1.24, 0.046, 0.004, Math.max(10, ds.minorSegs), 1, {
              at: [0, 0, r.signCenterZ + dz - 0.023],
            }),
            { mat: metalMat("stainless"), tris: triCountRevolve(6, ds.minorSegs) },
          );
          sb.part(
            `rear_bracket_${tag}`,
            roundedBox(r.signW * 0.52, 0.018, 0.036, 0.002, 1, {
              at: [0, yClamp, r.signCenterZ + dz],
            }),
            { mat: aluClause, tris: triCountBox(1) },
          );
        }
      }

      // Optional supplemental rectangular sub-plaque underneath main sign.
      if (p.hasSubPlaque) {
        const pz = r.signCenterZ - r.signH * 0.5 - p.subPlaqueHeight * 0.5 - 0.035;
        if (pz > 0.7) {
          const yP = r.postR + 0.012;
          sb.part(
            "sub_plaque_back",
            roundedBox(p.subPlaqueWidth, r.thick, p.subPlaqueHeight, 0.004, 1, {
              at: [0, yP, pz],
            }),
            { mat: aluClause, tris: triCountBox(1) },
          );
          sb.part(
            "sub_plaque_face",
            roundedBox(p.subPlaqueWidth - 0.024, 0.004, p.subPlaqueHeight - 0.024, 0.002, 1, {
              at: [0, yP + r.thick * 0.5 + 0.002, pz],
            }),
            { mat: faceClause, tris: triCountBox(1) },
          );
          sb.part(
            "sub_plaque_clamp",
            roundedCyl(r.postR * 1.24, 0.04, 0.003, 10, 1, { at: [0, 0, pz - 0.02] }),
            { mat: metalMat("stainless"), tris: triCountRevolve(6, 10) },
          );
        }
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 10. mailbox — Rural Arch Curbside / Pedestal Postbox / Modern Pedestal Box
// ---------------------------------------------------------------------------

const MAILBOX_PARAMS = {
  style: {
    type: "enum",
    default: "rural_arch",
    options: ["rural_arch", "pedestal_postbox", "modern_box"] as const,
    label: "Style",
    description: "Mailbox architecture (American curbside arch, round pillar postbox, or modern pedestal box)",
  },
  postHeight: {
    type: "number",
    default: 1.05,
    min: 0.75,
    max: 1.45,
    step: 0.02,
    unit: "m",
    label: "Post Height",
    description: "Height from ground to underside of box (or total body height for postbox)",
  },
  postWidth: {
    type: "number",
    default: 0.1,
    min: 0.07,
    max: 0.16,
    step: 0.005,
    unit: "m",
    label: "Post Width",
    description: "Width of the square vertical mounting post",
  },
  boxWidth: {
    type: "number",
    default: 0.24,
    min: 0.18,
    max: 0.46,
    step: 0.01,
    unit: "m",
    label: "Box Width",
    description: "Exterior width along X",
  },
  boxLength: {
    type: "number",
    default: 0.52,
    min: 0.36,
    max: 0.68,
    step: 0.01,
    unit: "m",
    label: "Box Length",
    description: "Exterior depth/length along Y",
  },
  boxHeight: {
    type: "number",
    default: 0.28,
    min: 0.22,
    max: 0.48,
    step: 0.01,
    unit: "m",
    label: "Box Height",
    description: "Vertical height of the mailbox enclosure",
  },
  wallThickness: {
    type: "number",
    default: 0.012,
    min: 0.008,
    max: 0.025,
    step: 0.001,
    unit: "m",
    label: "Wall Thickness",
    description: "Sheet metal wall thickness of hollow arched tunnel",
  },
  pillarRadius: {
    type: "number",
    default: 0.21,
    min: 0.16,
    max: 0.28,
    step: 0.01,
    unit: "m",
    label: "Pillar Radius",
    description: "Radius of cylindrical pedestal_postbox column",
  },
  hasFlag: {
    type: "boolean",
    default: true,
    label: "Signal Flag",
    description: "Add pivoting red outgoing-mail flag on rural_arch mailboxes",
  },
  flagUp: {
    type: "boolean",
    default: true,
    label: "Flag Raised",
    description: "Raise the signal flag vertically upright",
  },
  hasNewspaperTube: {
    type: "boolean",
    default: true,
    label: "Newspaper Tube",
    description: "Mount a hollow arched newspaper slot tube beneath the mailbox",
  },
  doorOpenAngle: {
    type: "number",
    default: 0,
    min: 0,
    max: 85,
    step: 1,
    unit: "deg",
    label: "Door Open Angle",
    description: "Front hinged door swing angle (0 = closed)",
  },
  hasBrace: {
    type: "boolean",
    default: true,
    label: "Support Brace",
    description: "Add diagonal timber/steel corbel brace supporting cantilevered arm",
  },
  hasBaseCollar: {
    type: "boolean",
    default: true,
    label: "Base Collar",
    description: "Add stepped base trim flange seated at ground level",
  },
  hasAddressPlate: {
    type: "boolean",
    default: true,
    label: "Address Plate",
    description: "Add brushed metal house number plaque on side/front",
  },
  boxColor: {
    type: "enum",
    default: "black",
    options: ["black", "blue", "red", "green", "silver", "white", "gray"] as const,
    label: "Box Color",
    description: "Painted sheet metal finish for mailbox enclosure",
  },
  postMaterial: {
    type: "enum",
    default: "wood",
    options: ["wood", "cast_iron", "dark_steel", "white", "stainless"] as const,
    label: "Post Material",
    description: "Material finish for vertical post and arm bracket",
  },
  trimFinish: {
    type: "enum",
    default: "brass",
    options: ["brass", "stainless", "chrome", "red", "anodized_black"] as const,
    label: "Trim Finish",
    description: "Finish for door hinges, latch, mail flap, lock, and address plate",
  },
} as const;

type MailboxParams = {
  [K in keyof typeof MAILBOX_PARAMS]: (typeof MAILBOX_PARAMS)[K]["default"] extends boolean
    ? boolean
    : (typeof MAILBOX_PARAMS)[K]["default"] extends number
      ? number
      : (typeof MAILBOX_PARAMS)[K] extends { readonly options: readonly (infer U)[] }
        ? U
        : never;
};

interface ResolvedMailbox {
  readonly postH: number;
  readonly postW: number;
  readonly boxW: number;
  readonly boxL: number;
  readonly boxH: number;
  readonly wallT: number;
  readonly pillarR: number;
}

function resolveMailbox(p: MailboxParams): ResolvedMailbox {
  const boxW = p.boxWidth;
  const boxL = p.boxLength;
  const boxH = Math.max(p.boxHeight, boxW * 0.6 + 0.06);
  const wallT = clamp(p.wallThickness, 0.008, Math.min(boxW, boxH) * 0.14);
  const postW = clamp(p.postWidth, 0.07, boxW * 0.65);
  return {
    postH: p.postHeight,
    postW,
    boxW,
    boxL,
    boxH,
    wallT,
    pillarR: p.pillarRadius,
  };
}

function estimateMailboxTris(p: MailboxParams, detail: Detail): number {
  const ds = getDetailSpec(detail);
  const r = resolveMailbox(p);
  const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
  let tris = 0;
  if (p.style === "pedestal_postbox") {
    tris += triCountRevolve(18, ds.radialSegs) + triCountBox(bSeg) * 5;
  } else {
    tris += triCountBox(bSeg) * 6 + ds.curveSegs * 8;
    if (p.hasFlag) tris += triCountBox(1) * 2 + triCountRevolve(6, 10);
    if (p.hasNewspaperTube && p.style === "rural_arch") tris += ds.curveSegs * 4;
  }
  if (p.hasAddressPlate && r.boxW > 0.1) tris += triCountBox(1) * 2;
  return tris;
}

export const mailboxTemplate = defineTemplate({
  id: "mailbox",
  category: "props",
  title: "Mailbox",
  description:
    "Curbside arched rural mailbox with hollow tunnel, hinged drop door, signal flag, and newspaper tube; classic cylindrical pillar postbox; or modern pedestal drop-slot mailbox.",
  keywords: [
    "mailbox",
    "letterbox",
    "postbox",
    "mail box",
    "curbside mailbox",
    "pillar box",
    "post office box",
  ],
  unit: "m",
  params: MAILBOX_PARAMS,
  estimateTris: (p, detail) => estimateMailboxTris(p, detail),
  generate: (p, detail) => {
    const ds = getDetailSpec(detail);
    const r = resolveMailbox(p);
    const sb = new ScriptBuilder("m", detail, `mailbox (${p.style})`);
    sb.setGroup("mailbox");

    const boxClause =
      p.style === "pedestal_postbox" && p.boxColor === "black"
        ? paintMat("red", 0.28, 0.28, "postbox")
        : paintMat(p.boxColor, 0.26, 0.3, "mailbox_body");
    const postClause =
      p.postMaterial === "wood"
        ? woodMat("oak")
        : resolveFinish(p.postMaterial);
    const trimClause = resolveFinish(p.trimFinish);
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const triB = triCountBox(bSeg);
    const arcN = Math.max(8, Math.round(ds.curveSegs * 0.7));

    if (p.style === "pedestal_postbox") {
      // Classic cylindrical cast-iron pillar postbox.
      const totalH = Math.max(1.15, r.postH + 0.25);
      const R = r.pillarR;
      const bodyProf: Vec2[] = [
        [0, 0],
        [R * 1.18, 0],
        [R * 1.18, 0.1],
        [R * 1.06, 0.16],
        [R * 1.0, 0.2],
        [R, totalH * 0.78],
        [R * 1.09, totalH * 0.79],
        [R * 1.09, totalH * 0.82],
        [R * 1.01, totalH * 0.83],
        [R * 1.15, totalH * 0.84],
        [R * 1.14, totalH * 0.87],
        [R * 0.96, totalH * 0.93],
        [R * 0.56, totalH * 0.98],
        [R * 0.18, totalH],
        [0, totalH],
      ];
      sb.part("postbox_body", lathe(bodyProf, ds.radialSegs, { smoothAngle: 54 }), {
        mat: boxClause,
        tris: triCountRevolve(bodyProf.length, ds.radialSegs),
      });

      // Front mail-slot surround frame + angled brass flap.
      const slotZ = totalH * 0.69;
      sb.part(
        "mail_slot_bezel",
        roundedBox(R * 0.98, 0.045, 0.095, 0.006, bSeg, {
          at: [0, R - 0.006, slotZ],
        }),
        { mat: trimClause, tris: triB },
      );
      sb.part(
        "mail_slot_flap",
        roundedBox(R * 0.78, 0.018, 0.056, 0.003, 1, {
          rot: [-18, 0, 0],
          at: [0, R + 0.016, slotZ + 0.004],
        }),
        { mat: mat("brass"), tris: triCountBox(1) },
      );

      // Front service door relief frame, brass hinge barrels, and keyhole lock.
      const doorZ = totalH * 0.4;
      sb.part(
        "service_door_seam",
        roundedBox(R * 1.04, 0.032, totalH * 0.34, 0.008, bSeg, {
          at: [0, R - 0.01, doorZ],
        }),
        { mat: boxClause, tris: triB },
      );
      for (const dz of [-totalH * 0.11, totalH * 0.11]) {
        sb.part(
          `door_hinge_${dz > 0 ? "top" : "bot"}`,
          roundedCyl(0.011, 0.052, 0.002, Math.max(8, ds.minorSegs), 1, {
            at: [-R * 0.52, R + 0.002, doorZ + dz - 0.026],
          }),
          { mat: trimClause, tris: triCountRevolve(6, ds.minorSegs) },
        );
      }
      sb.part(
        "door_lock",
        roundedCyl(0.018, 0.018, 0.003, 12, 1, {
          axis: "y",
          at: [R * 0.34, R + 0.002, doorZ],
        }),
        { mat: trimClause, tris: triCountRevolve(6, 12) },
      );

      if (p.hasAddressPlate) {
        sb.part(
          "collection_plate",
          roundedBox(R * 0.72, 0.014, 0.11, 0.004, 1, {
            at: [0, R + 0.012, doorZ + 0.03],
          }),
          { mat: mat("plasticGlossWhite"), tris: triCountBox(1) },
        );
      }
    } else if (p.style === "modern_box") {
      // Sleek architectural rectangular pedestal mailbox.
      if (p.hasBaseCollar) {
        sb.part(
          "base_flange",
          chamferedPlate(r.postW * 2.4, r.postW * 2.4, 0.026, 0.012, 0.005, detail, {
            at: [0, 0, 0],
          }),
          { mat: postClause, tris: triB },
        );
      }
      sb.part(
        "pedestal_post",
        roundedBox(r.postW, r.postW, r.postH, 0.006, bSeg, { z0: 0, at: [0, 0, 0] }),
        { mat: postClause, tris: triB },
      );
      const zBox = r.postH - 0.01;
      sb.part(
        "mailbox_body",
        roundedBox(r.boxW, r.boxL * 0.72, r.boxH, 0.01, bSeg, {
          z0: zBox,
          at: [0, 0, zBox],
        }),
        { mat: boxClause, tris: triB },
      );
      // Sloped overhanging rain hood roof.
      const hoodL = r.boxL * 0.84;
      const hoodPts: Vec2[] = [
        [-hoodL * 0.5, zBox + r.boxH - 0.008],
        [hoodL * 0.5, zBox + r.boxH - 0.008],
        [hoodL * 0.5, zBox + r.boxH + 0.02],
        [-hoodL * 0.5, zBox + r.boxH + 0.056],
      ];
      sb.part(
        "rain_hood",
        extrudeYZ(hoodPts, -(r.boxW * 0.5 + 0.018), r.boxW * 0.5 + 0.018, {
          bevelWidth: 0.005,
          bevelEdges: "outer_rim",
          bevelSegs: bSeg,
        }),
        { mat: boxClause, tris: triB },
      );
      // Front angled drop slot lip & lower locked retrieval door.
      const yF = r.boxL * 0.36;
      sb.part(
        "mail_slot_hood",
        roundedBox(r.boxW * 0.78, 0.032, 0.058, 0.004, 1, {
          rot: [-16, 0, 0],
          at: [0, yF + 0.012, zBox + r.boxH * 0.74],
        }),
        { mat: trimClause, tris: triCountBox(1) },
      );
      sb.part(
        "retrieval_door",
        roundedBox(r.boxW * 0.86, 0.012, r.boxH * 0.44, 0.004, 1, {
          at: [0, yF + 0.004, zBox + r.boxH * 0.28],
        }),
        { mat: boxClause, tris: triCountBox(1) },
      );
      sb.part(
        "lock_cylinder",
        roundedCyl(0.012, 0.014, 0.002, 10, 1, {
          axis: "y",
          at: [r.boxW * 0.28, yF + 0.006, zBox + r.boxH * 0.36],
        }),
        { mat: trimClause, tris: triCountRevolve(6, 10) },
      );
      if (p.hasAddressPlate) {
        sb.part(
          "address_plate",
          roundedBox(r.boxW * 0.58, 0.01, 0.055, 0.003, 1, {
            at: [0, yF + 0.009, zBox + r.boxH * 0.54],
          }),
          { mat: trimClause, tris: triCountBox(1) },
        );
      }
    } else {
      // Classic rural arched curbside mailbox mounted on post + arm + brace.
      const yPost = -r.boxL * 0.16;
      const zBoardBot = r.postH - 0.036;

      if (p.hasBaseCollar) {
        sb.part(
          "post_collar",
          chamferedPlate(r.postW * 1.9, r.postW * 1.9, 0.048, 0.012, 0.006, detail, {
            at: [0, yPost, 0],
          }),
          { mat: p.postMaterial === "wood" ? metalMat("iron") : postClause, tris: triB },
        );
      }
      sb.part(
        "post_shaft",
        roundedBox(r.postW, r.postW, r.postH - 0.02, 0.006, bSeg, {
          z0: 0,
          at: [0, yPost, 0],
        }),
        { mat: postClause, tris: triB },
      );
      // Mounting board extending cleanly under mailbox length.
      sb.part(
        "mounting_board",
        roundedBox(r.boxW * 0.88, r.boxL * 0.96, 0.036, 0.004, bSeg, {
          z0: zBoardBot,
          at: [0, 0, zBoardBot],
        }),
        { mat: postClause, tris: triB },
      );
      // Diagonal corbel brace supporting front cantilever arm.
      if (p.hasBrace) {
        const bracePts: Vec2[] = [
          [yPost + r.postW * 0.45, zBoardBot - 0.28],
          [yPost + r.postW * 0.45, zBoardBot - 0.21],
          [r.boxL * 0.24, zBoardBot + 0.004],
          [r.boxL * 0.34, zBoardBot + 0.004],
        ];
        sb.part(
          "support_brace",
          extrudeYZ(bracePts, -r.postW * 0.4, r.postW * 0.4, {
            bevelWidth: 0.003,
            bevelEdges: "outer_rim",
            bevelSegs: 1,
          }),
          { mat: postClause, tris: triCountBox(1) * 2 },
        );
      }

      // Optional hollow arched newspaper tube suspended beneath mounting board.
      if (p.hasNewspaperTube) {
        const ntW = Math.max(0.11, r.boxW * 0.62);
        const ntH = 0.12;
        const ntT = 0.008;
        const ntOuter = archBoxProfile2d(ntW, ntH, Math.max(6, Math.round(arcN * 0.7)));
        // Inset the outer arch so the hole stays strictly inside even when the
        // arch radius exceeds the nominal tube height.
        const outerTop = Math.max(...ntOuter.map((pt) => pt[1]));
        const sx = Math.max(0.35, (ntW * 0.5 - ntT) / Math.max(1e-4, ntW * 0.5));
        const zScale = Math.max(0.2, (outerTop - ntT * 2) / Math.max(1e-4, outerTop));
        const ntInner = ntOuter.map(
          ([x, z]) => [x * sx, ntT + z * zScale] as const,
        );
        sb.part(
          "newspaper_tube",
          extrudeXZ(ntOuter, -r.boxL * 0.22, r.boxL * 0.42, {
            holes: [ntInner],
            smoothAngle: 48,
            at: [0, 0, zBoardBot - ntH + 0.004],
          }),
          { mat: mat("plasticMatte"), tris: arcN * 4 },
        );
      }

      // Hollow arched mailbox steel shell with real wall thickness.
      const zBoxBase = r.postH;
      const outerArch = archBoxProfile2d(r.boxW, r.boxH, arcN);
      const innerArch = archBoxProfile2d(
        r.boxW - r.wallT * 2,
        r.boxH - r.wallT * 2,
        arcN,
      ).map(([x, z]) => [x, z + r.wallT] as const);
      sb.part(
        "mailbox_shell",
        extrudeXZ(outerArch, -r.boxL * 0.5, r.boxL * 0.5, {
          holes: [innerArch],
          smoothAngle: 52,
          at: [0, 0, zBoxBase],
        }),
        { mat: boxClause, tris: arcN * 8 },
      );

      // Solid closed back plate.
      sb.part(
        "mailbox_back",
        extrudeXZ(outerArch, -r.boxL * 0.5 - 0.01, -r.boxL * 0.5 + 0.004, {
          bevelWidth: 0.002,
          bevelEdges: "outer_rim",
          bevelSegs: 1,
          smoothAngle: 48,
          at: [0, 0, zBoxBase],
        }),
        { mat: boxClause, tris: arcN * 3 },
      );

      // Hinged front door pivoted cleanly along bottom front edge (y = +boxL/2).
      const doorAngle = -clamp(p.doorOpenAngle, 0, 85);
      const doorT = 0.012;
      const doorTransform = (expr: string): string =>
        expr + rot(doorAngle, 0, 0) + move(0, r.boxL * 0.5, zBoxBase);

      sb.part(
        "door_panel",
        doorTransform(
          extrudeXZ(outerArch, 0, doorT, {
            bevelWidth: 0.003,
            bevelEdges: "outer_rim",
            bevelSegs: 1,
            smoothAngle: 48,
          }),
        ),
        { mat: boxClause, tris: arcN * 3 },
      );
      // Door handle knob + thumb latch moving rigidly with door.
      sb.part(
        "door_knob",
        doorTransform(
          roundedBox(0.032, 0.022, 0.016, 0.003, 1, {
            at: [0, doorT + 0.01, r.boxH - 0.026],
          }),
        ),
        { mat: trimClause, tris: triCountBox(1) },
      );
      sb.part(
        "door_hinge_barrel",
        roundedCyl(0.009, r.boxW * 0.68, 0.002, Math.max(8, ds.minorSegs), 1, {
          axis: "x",
          at: [-r.boxW * 0.34, r.boxL * 0.5 + 0.002, zBoxBase],
        }),
        { mat: trimClause, tris: triCountRevolve(6, ds.minorSegs) },
      );

      // Pivoting outgoing-mail signal flag on +X wall.
      if (p.hasFlag) {
        const fx = r.boxW * 0.5 + 0.006;
        const fy = r.boxL * 0.28;
        const fz = zBoxBase + r.boxH * 0.34;
        const flagRotDeg = p.flagUp ? -90 : 0;
        const flagRed = paintMat("red", 0.14, 0.32, "mail_flag");
        sb.part(
          "flag_pivot",
          roundedCyl(0.014, 0.016, 0.002, 10, 1, {
            axis: "x",
            at: [fx - 0.008, fy, fz],
          }),
          { mat: trimClause, tris: triCountRevolve(6, 10) },
        );
        sb.part(
          "flag_arm",
          roundedBox(0.006, 0.19, 0.016, 0.002, 1, {
            at: [0, -0.095, 0],
          }) +
            rot(flagRotDeg, 0, 0) +
            move(fx + 0.008, fy, fz),
          { mat: flagRed, tris: triCountBox(1) },
        );
        sb.part(
          "flag_pennant",
          roundedBox(0.007, 0.072, 0.052, 0.002, 1, {
            at: [0, -0.175, 0.024],
          }) +
            rot(flagRotDeg, 0, 0) +
            move(fx + 0.008, fy, fz),
          { mat: flagRed, tris: triCountBox(1) },
        );
      }

      // Brushed metal side address plaque on -X and +X faces.
      if (p.hasAddressPlate) {
        sb.part(
          "address_plate_l",
          roundedBox(0.008, r.boxL * 0.42, 0.068, 0.002, 1, {
            at: [-r.boxW * 0.5 - 0.004, -r.boxL * 0.06, zBoxBase + r.boxH * 0.36],
          }),
          { mat: trimClause, tris: triCountBox(1) },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// Category export (matches index.ts registry contract)
// ---------------------------------------------------------------------------

export const propsTemplates: readonly TemplateEntry[] = Object.freeze([
  barrelTemplate,
  crateTemplate,
  streetLampTemplate,
  benchTemplate,
  trafficConeTemplate,
  fireHydrantTemplate,
  trashBinTemplate,
  fenceSegmentTemplate,
  signPostTemplate,
  mailboxTemplate,
]);