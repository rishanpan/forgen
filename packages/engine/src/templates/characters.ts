/**
 * Parametric realism templates for organic characters, articulated figures,
 * humanoid robots, quadrupeds, and birds.
 *
 * Coordinate convention across all character templates (right-handed, matching
 * `vehicle.ts` and `loftShell` defaults):
 *   +X = forward (face, chest, muzzle, beak, toes)
 *   +Y = left   (-Y = right)
 *   +Z = up     (ground / plinth contact at z = 0)
 *
 * Every template emits deterministic, watertight, manifold Sculta 0.6.0 solids
 * with smooth joints, authentic sub-parts (bevels, panel lines, hinge clevises,
 * bolts via `inst`, recessed cockpit canopies, ducted rotors, grab rails,
 * hydraulic pistons, tack/harnesses, and individually fanned feathers), real
 * cross-parameter constraints, LOD-friendly triangle budgets, and explicit PBR
 * materials on every part.
 */
import {
  buildOrganicBird,
  buildOrganicDog,
  buildOrganicHorse,
  buildOrganicHumanoid,
  buildOrganicMannequin,

  bundledCharTris,
} from "./characters_organic";
import {
  defineTemplate,
  type Detail,
  type InferParams,
  type TemplateEntry,
} from "./types";
import {
  ScriptBuilder,
  capsule,
  chamferedPlate,
  clamp,
  degToRad,
  ellipsoid,
  extrudeProfile,
  fmt,
  lathe,
  lerp,
  loftRaw,
  loftShell,
  roundedBox,
  roundedCyl,
  torusRing,
  triCountBox,
  triCountLoft,
  triCountRevolve,
  triCountSphere,
  triCountTorus,
  tubeAlongPath,
  v3Add,
  v3Lerp,
  v3Scale,
  type LoftStation,
  type ShellStation,
  type Vec2,
  type Vec3,
} from "./polish";
import {
  MATERIALS,
  customMat,
  fabricMat,
  mat,
  metalMat,
  paintMat,
  tintColor,
  woodMat,
  type MaterialKey,
  type Rgb,
} from "./materials";

// ---------------------------------------------------------------------------
// Shared LOD budget & character geometry helpers
// ---------------------------------------------------------------------------

/**
 * Compact, strictly monotonic resolution budget tailored to multi-part
 * characters so every LOD step grows cleanly while keeping Ultra well under
 * MAX_ULTRA_TRIS and scripts far below MAX_SCRIPT_BYTES.
 */
interface CharLOD {
  readonly torsoSegs: number;
  readonly torsoRings: number;
  readonly limbSegs: number;
  readonly jointSegs: number;
  readonly headSegs: number;
  readonly headRings: number;
  readonly smallSegs: number;
  readonly featherSegs: number;
  readonly arcSteps: number;
  readonly bevelSegs: number;
  readonly showSecondary: boolean;
  readonly showMicro: boolean;
  readonly showHero: boolean;
}

const CHAR_LOD_TABLE: Readonly<Record<Detail, CharLOD>> = {
  draft: {
    torsoSegs: 12,
    torsoRings: 6,
    limbSegs: 10,
    jointSegs: 10,
    headSegs: 12,
    headRings: 8,
    smallSegs: 8,
    featherSegs: 8,
    arcSteps: 2,
    bevelSegs: 1,
    showSecondary: false,
    showMicro: false,
    showHero: false,
  },
  standard: {
    torsoSegs: 16,
    torsoRings: 8,
    limbSegs: 14,
    jointSegs: 14,
    headSegs: 16,
    headRings: 10,
    smallSegs: 10,
    featherSegs: 10,
    arcSteps: 3,
    bevelSegs: 2,
    showSecondary: true,
    showMicro: false,
    showHero: false,
  },
  high: {
    torsoSegs: 24,
    torsoRings: 11,
    limbSegs: 20,
    jointSegs: 20,
    headSegs: 22,
    headRings: 14,
    smallSegs: 14,
    featherSegs: 14,
    arcSteps: 4,
    bevelSegs: 3,
    showSecondary: true,
    showMicro: true,
    showHero: false,
  },
  ultra: {
    torsoSegs: 32,
    torsoRings: 14,
    limbSegs: 26,
    jointSegs: 26,
    headSegs: 30,
    headRings: 18,
    smallSegs: 18,
    featherSegs: 18,
    arcSteps: 5,
    bevelSegs: 4,
    showSecondary: true,
    showMicro: true,
    showHero: true,
  },
  extreme: {
    torsoSegs: 40,
    torsoRings: 17,
    limbSegs: 34,
    jointSegs: 32,
    headSegs: 36,
    headRings: 22,
    smallSegs: 22,
    featherSegs: 22,
    arcSteps: 6,
    bevelSegs: 5,
    showSecondary: true,
    showMicro: true,
    showHero: true,
  },
};

function getCharLOD(detail: Detail): CharLOD {
  return CHAR_LOD_TABLE[detail] ?? CHAR_LOD_TABLE.standard;
}

/** Right-handed 2D rotation in the XZ plane matching Sculta `rot(0, angleDeg, 0)`. */
function rotXZ(x: number, z: number, angleDeg: number): readonly [number, number] {
  const rad = degToRad(angleDeg);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [x * c + z * s, -x * s + z * c];
}

/** Right-handed 2D rotation in the YZ plane matching Sculta `rot(angleDeg, 0, 0)`. */
function rotYZ(y: number, z: number, angleDeg: number): readonly [number, number] {
  const rad = degToRad(angleDeg);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [y * c - z * s, y * s + z * c];
}

/** Right-handed 2D rotation in the XY plane matching Sculta `rot(0, 0, angleDeg)`. */
function rotXY(x: number, y: number, angleDeg: number): readonly [number, number] {
  const rad = degToRad(angleDeg);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [x * c - y * s, x * s + y * c];
}

/**
 * Compact watertight tapered revolved limb with rounded polar caps and an
 * optional anatomical belly/muscle swell. Uses `lathe()` so script byte size
 * stays tiny even at Ultra/Extreme radial segment counts.
 *
 * By default runs from `z = 0` to `z = length` (`dir = +1`) or down to
 * `z = -length` (`dir = -1`) so single-axis `rot(rx,0,0)` / `rot(0,ry,0)`
 * pivots cleanly around the joint center.
 */
function revolvedLimb(
  rStart: number,
  rEnd: number,
  length: number,
  segs: number,
  arcSteps: number,
  opts?: {
    readonly dir?: 1 | -1;
    readonly bulge?: number;
    readonly bulgeAt?: number;
    readonly capStart?: boolean;
    readonly capEnd?: boolean;
    readonly rx?: number;
    readonly ry?: number;
    readonly rz?: number;
    readonly at?: Vec3;
    readonly smoothAngle?: number;
    readonly grooveAt?: number;
    readonly grooveDepth?: number;
  },
): string {
  const dir = opts?.dir ?? -1;
  const len = Math.max(1e-3, length);
  const r0 = Math.max(5e-4, rStart);
  const r1 = Math.max(5e-4, rEnd);
  const bulge = opts?.bulge ?? 1.0;
  const bulgeAt = clamp(opts?.bulgeAt ?? 0.42, 0.15, 0.85);
  const nArc = Math.max(2, Math.round(arcSteps));
  const cap0 = opts?.capStart ?? true;
  const cap1 = opts?.capEnd ?? true;
  const rBottom = dir === 1 ? r0 : r1;
  const rTop = dir === 1 ? r1 : r0;
  const zLow = dir === 1 ? 0 : -len;
  const zHigh = dir === 1 ? len : 0;
  const capLow = dir === 1 ? cap0 : cap1;
  const capHigh = dir === 1 ? cap1 : cap0;
  const bulgeT = dir === 1 ? bulgeAt : 1 - bulgeAt;

  const pts: Vec2[] = [];
  if (capLow) {
    const capH = Math.min(rBottom * 0.72, len * 0.25);
    pts.push([0, zLow - capH]);
    for (let i = 1; i <= nArc; i++) {
      const phi = -Math.PI / 2 + ((Math.PI / 2) * i) / nArc;
      pts.push([rBottom * Math.cos(phi), zLow + capH * Math.sin(phi)]);
    }
  } else {
    pts.push([0, zLow], [rBottom, zLow]);
  }

  // Smooth interior silhouette stations for organic muscle/bone taper.
  const stations = Math.max(3, Math.round(nArc) + 2);
  for (let i = 1; i < stations; i++) {
    const t = i / stations;
    const z = lerp(zLow, zHigh, t);
    const baseR = lerp(rBottom, rTop, t);
    const distFromBulge = (t - bulgeT) / 0.38;
    const swell = 1 + (bulge - 1) * Math.exp(-distFromBulge * distFromBulge);
    let r = Math.max(5e-4, baseR * swell);
    if (
      opts?.grooveAt !== undefined &&
      opts.grooveDepth !== undefined &&
      Math.abs(t - (dir === 1 ? opts.grooveAt : 1 - opts.grooveAt)) < 0.08
    ) {
      r = Math.max(5e-4, r - opts.grooveDepth);
    }
    pts.push([r, z]);
  }

  if (capHigh) {
    const capH = Math.min(rTop * 0.72, len * 0.25);
    for (let i = 0; i < nArc; i++) {
      const phi = ((Math.PI / 2) * i) / nArc;
      pts.push([rTop * Math.cos(phi), zHigh + capH * Math.sin(phi)]);
    }
    pts.push([0, zHigh + capH]);
  } else {
    pts.push([rTop, zHigh], [0, zHigh]);
  }

  return lathe(pts, segs, {
    smoothAngle: opts?.smoothAngle ?? 58,
    rot:
      opts?.rx || opts?.ry || opts?.rz
        ? [opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0]
        : undefined,
    at: opts?.at,
  });
}

/** Smooth annular duct/shroud built with `lathe()` (guaranteed watertight, closed wall). */
function annularDuct(
  innerR: number,
  outerR: number,
  height: number,
  lipR: number,
  segs: number,
  arcSteps: number,
  opts?: { readonly at?: Vec3; readonly rot?: Vec3 },
): string {
  const rIn = Math.max(1e-3, innerR);
  const rOut = Math.max(rIn + 2e-3, outerR);
  const h = Math.max(4e-3, height);
  const f = clamp(lipR, 0, Math.min((rOut - rIn) * 0.42, h * 0.35));
  const nArc = Math.max(2, Math.round(arcSteps));
  const halfH = h * 0.5;
  const pts: Vec2[] = [];

  // Bottom outer lip -> outer wall -> top outer lip -> top inner lip -> inner wall -> bottom inner lip.
  if (f > 1e-4) {
    for (let i = 0; i <= nArc; i++) {
      const a = -Math.PI / 2 + ((Math.PI / 2) * i) / nArc;
      pts.push([rOut - f + f * Math.cos(a), -halfH + f + f * Math.sin(a)]);
    }
    for (let i = 0; i <= nArc; i++) {
      const a = ((Math.PI / 2) * i) / nArc;
      pts.push([rOut - f + f * Math.cos(a), halfH - f + f * Math.sin(a)]);
    }
    for (let i = 0; i <= nArc; i++) {
      const a = Math.PI / 2 + ((Math.PI / 2) * i) / nArc;
      pts.push([rIn + f + f * Math.cos(a), halfH - f + f * Math.sin(a)]);
    }
    for (let i = 0; i <= nArc; i++) {
      const a = Math.PI + ((Math.PI / 2) * i) / nArc;
      pts.push([rIn + f + f * Math.cos(a), -halfH + f + f * Math.sin(a)]);
    }
  } else {
    pts.push(
      [rOut, -halfH],
      [rOut, halfH],
      [rIn, halfH],
      [rIn, -halfH],
    );
  }
  pts.push(pts[0]!);
  return lathe(pts, segs, {
    smoothAngle: 48,
    at: opts?.at,
    rot: opts?.rot,
  });
}

/**
 * Emit a thin cambered feather / fin blade lofted monotonically along its
 * dominant horizontal axis (`x` or `y`) directly in world coordinates —
 * avoiding any multi-axis Euler rotation ambiguity while giving true tapered
 * airfoil curvature and overlapping shingle twist.
 */
function featherBlade(
  root: Vec3,
  tip: Vec3,
  rootChord: number,
  maxChord: number,
  tipChord: number,
  thickness: number,
  camber: number,
  twistDeg: number,
  ringSegs: number,
): { readonly expr: string; readonly tris: number } {
  const dx = tip[0] - root[0];
  const dy = tip[1] - root[1];
  const axis: "x" | "y" = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
  const aIdx = axis === "y" ? 1 : 0;

  let p0: Vec3 = root;
  let p1: Vec3 = tip;
  if (Math.abs(p1[aIdx] - p0[aIdx]) < 1e-3) {
    p1 =
      axis === "y"
        ? [tip[0], root[1] + 0.01, tip[2]]
        : [root[0] + 0.01, tip[1], tip[2]];
  }
  let reversed = false;
  if (p0[aIdx] > p1[aIdx]) {
    const tmp = p0;
    p0 = p1;
    p1 = tmp;
    reversed = true;
  }

  const ts = [0, 0.16, 0.48, 0.8, 1];
  const tw = degToRad(twistDeg);
  const ct = Math.cos(tw);
  const st = Math.sin(tw);
  const n = Math.max(8, Math.round(ringSegs));

  const stations: LoftStation[] = ts.map((tRaw) => {
    const u = reversed ? 1 - tRaw : tRaw;
    const center = v3Lerp(p0, p1, tRaw);
    const zArc = camber * Math.sin(Math.PI * u);
    const chord =
      u < 0.45
        ? lerp(rootChord, maxChord, u / 0.45)
        : lerp(maxChord, tipChord, (u - 0.45) / 0.55);
    const halfC = Math.max(1e-3, 0.5 * chord);
    const halfT = Math.max(1e-3, 0.5 * thickness * (1 - 0.52 * u));

    const profile: Vec2[] = Array.from({ length: n }, (_, j) => {
      const theta = (j * Math.PI * 2) / n;
      const localC = halfC * Math.cos(theta);
      const localT =
        halfT * Math.sin(theta) + (halfT * 0.22) * (1 - Math.abs(Math.cos(theta)));
      const ru = localC * ct - localT * st;
      const rv = localC * st + localT * ct;
      if (axis === "y") {
        // Profile is (X, Z) around (center[0], center[2] + zArc).
        return [center[0] + ru, center[2] + zArc + rv] as const;
      }
      // Profile is (Y, Z) around (center[1], center[2] + zArc).
      return [center[1] + ru, center[2] + zArc + rv] as const;
    });
    return { pos: center[aIdx], profile };
  });

  return {
    expr: loftRaw(stations, axis, { count: n, smoothAngle: 52 }),
    tris: triCountLoft(stations.length, n),
  };
}

/**
 * Helper to place a compact rounded hex bolt/rivet prototype centered at (0,0,0)
 * oriented along the given axis, suitable for `ScriptBuilder.inst()`.
 */
function boltProto(
  radius: number,
  height: number,
  axis: "x" | "y" | "z",
): string {
  const r = Math.max(8e-4, radius);
  const h = Math.max(8e-4, height);
  const prof = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return [r * Math.cos(a), r * Math.sin(a)] as const;
  });
  const plane = axis === "x" ? "yz" : axis === "y" ? "xz" : "xy";
  return extrudeProfile(prof, -h * 0.5, h * 0.5, {
    plane,
    bevelWidth: Math.min(r * 0.16, h * 0.22),
    bevelEdges: "outer_rim",
    bevelSegs: 1,
    smoothAngle: 35,
  });
}

/**
 * Resample a torso/limb ShellStation array to `count` stations by linear
 * interpolation so higher LOD levels produce genuinely smoother silhouettes
 * with strictly increasing triangle counts.
 */
function subdivideShellStations(
  base: readonly ShellStation[],
  targetCount: number,
): ShellStation[] {
  const n = Math.max(base.length, Math.round(targetCount));
  if (base.length <= 2 || n === base.length) return [...base];
  const minPos = base[0]!.pos;
  const maxPos = base[base.length - 1]!.pos;
  const out: ShellStation[] = [];
  for (let i = 0; i < n; i++) {
    const pos = lerp(minPos, maxPos, i / (n - 1));
    let seg = 0;
    while (seg < base.length - 2 && base[seg + 1]!.pos < pos) seg++;
    const a = base[seg]!;
    const b = base[seg + 1]!;
    const span = Math.max(1e-6, b.pos - a.pos);
    const t = clamp((pos - a.pos) / span, 0, 1);
    out.push({
      pos,
      halfWidth: lerp(a.halfWidth, b.halfWidth, t),
      bottom: lerp(a.bottom, b.bottom, t),
      top: lerp(a.top, b.top, t),
      centerOffset: lerp(a.centerOffset ?? 0, b.centerOffset ?? 0, t),
      expTop: lerp(a.expTop ?? a.power ?? 0.65, b.expTop ?? b.power ?? 0.65, t),
      expBottom: lerp(
        a.expBottom ?? a.power ?? 0.65,
        b.expBottom ?? b.power ?? 0.65,
        t,
      ),
    });
  }
  return out;
}

/** Emit a clean hydraulic cylinder + chrome piston rod between arbitrary 3D points. */
function emitPiston(
  b: ScriptBuilder,
  name: string,
  p0: Vec3,
  p1: Vec3,
  bodyR: number,
  segs: number,
  bodyMat: string,
  rodMat: string,
  groupPath: string,
): void {
  const mid = v3Lerp(p0, p1, 0.54);
  const sleeveEnd = v3Lerp(p0, p1, 0.58);
  const rodStart = v3Lerp(p0, p1, 0.45);
  b.part(`${name}_barrel`, capsule(p0, sleeveEnd, bodyR, bodyR, segs, 2, 52), {
    mat: bodyMat,
    group: groupPath,
    tris: triCountLoft(6, segs),
  });
  b.part(
    `${name}_collar`,
    capsule(
      v3Lerp(p0, p1, 0.52),
      v3Lerp(p0, p1, 0.6),
      bodyR * 1.24,
      bodyR * 1.24,
      segs,
      2,
      45,
    ),
    {
      mat: metalMat("anodized_black"),
      group: groupPath,
      tris: triCountLoft(6, segs),
    },
  );
  b.part(
    `${name}_rod`,
    capsule(rodStart, p1, bodyR * 0.54, bodyR * 0.54, segs, 2, 60),
    {
      mat: rodMat,
      group: groupPath,
      tris: triCountLoft(6, segs),
    },
  );
  void mid;
}

/**
 * Resolve skin tone preset to MaterialKey.
 */
function skinMat(tone: "light" | "warm" | "medium" | "deep"): string {
  const map: Readonly<Record<typeof tone, MaterialKey>> = {
    light: "skinLight",
    warm: "skinWarm",
    medium: "skinMedium",
    deep: "skinDeep",
  };
  return mat(map[tone]);
}

/** Resolve hair color preset to MaterialKey. */
function hairMat(tone: "dark" | "brown" | "blonde"): string {
  const map: Readonly<Record<typeof tone, MaterialKey>> = {
    dark: "hairDark",
    brown: "hairBrown",
    blonde: "hairBlonde",
  };
  return mat(map[tone]);
}

// ===========================================================================
// 1. HUMANOID BASE (`humanoid_base`)
// ===========================================================================

const HUMANOID_BASE_PARAMS = {
  body_type: {
    type: "enum",
    default: "male",
    options: ["male", "female", "child"],
    description: "Anatomical proportion canon for adult male, adult female, or child.",
  },
  height: {
    type: "number",
    default: 1.76,
    min: 0.9,
    max: 2.15,
    step: 0.01,
    unit: "m",
    description: "Total standing height from foot soles to crown of head.",
  },
  build: {
    type: "number",
    default: 1.0,
    min: 0.68,
    max: 1.42,
    step: 0.02,
    description: "Overall muscularity / body mass scale across torso and limbs.",
  },
  shoulder_ratio: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.25,
    step: 0.01,
    description: "Relative shoulder width multiplier.",
  },
  hip_ratio: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.28,
    step: 0.01,
    description: "Relative pelvic / hip width multiplier.",
  },
  waist_ratio: {
    type: "number",
    default: 1.0,
    min: 0.74,
    max: 1.26,
    step: 0.01,
    description: "Relative waist taper multiplier.",
  },
  chest_depth_ratio: {
    type: "number",
    default: 1.0,
    min: 0.8,
    max: 1.28,
    step: 0.01,
    description: "Front-to-back ribcage and chest fullness multiplier.",
  },
  head_scale: {
    type: "number",
    default: 1.0,
    min: 0.82,
    max: 1.32,
    step: 0.01,
    description: "Head size multiplier (constrained to stay anatomically balanced).",
  },
  neck_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.8,
    max: 1.28,
    step: 0.01,
    description: "Neck height multiplier.",
  },
  arm_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.18,
    step: 0.01,
    description: "Upper and forearm length multiplier.",
  },
  leg_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.82,
    max: 1.18,
    step: 0.01,
    description: "Leg-to-torso split ratio multiplier.",
  },
  a_pose_deg: {
    type: "number",
    default: 32,
    min: 15,
    max: 55,
    step: 1,
    unit: "deg",
    description: "Outward A-pose angle of both arms measured from straight down.",
  },
  stance_deg: {
    type: "number",
    default: 5,
    min: 0,
    max: 16,
    step: 0.5,
    unit: "deg",
    description: "Subtle outward hip splay angle for each leg.",
  },
  hand_detail: {
    type: "boolean",
    default: true,
    description: "Build individual articulated thumbs and four tapered fingers per hand.",
  },
  facial_features: {
    type: "boolean",
    default: true,
    description: "Add sculpted nose, brow ridge, ears, lips, eyelids, and glossy eyes.",
  },
  show_hair: {
    type: "boolean",
    default: false,
    description: "Add a sculpted stylized hair cap overlapping the cranium.",
  },
  show_joint_rings: {
    type: "boolean",
    default: true,
    description: "Add slim rigging seam collars around major anatomical joints.",
  },
  skin_tone: {
    type: "enum",
    default: "warm",
    options: ["light", "warm", "medium", "deep"],
    description: "PBR stylized skin albedo preset.",
  },
  hair_color: {
    type: "enum",
    default: "brown",
    options: ["dark", "brown", "blonde"],
    description: "Hair albedo preset when show_hair is enabled.",
  },
  underwear_tone: {
    type: "enum",
    default: "charcoal",
    options: ["charcoal", "navy", "gray", "linen"],
    description: "Studio base-garment fabric tone across pelvis and upper chest.",
  },
} as const;

type HumanoidBaseParams = InferParams<typeof HUMANOID_BASE_PARAMS>;

interface HumanoidArchetype {
  readonly heads: number;
  readonly legFrac: number;
  readonly shoulderW: number;
  readonly chestW: number;
  readonly chestD: number;
  readonly waistW: number;
  readonly waistD: number;
  readonly hipW: number;
  readonly hipD: number;
  readonly jawW: number;
  readonly bust: number;
  readonly armGirth: number;
  readonly legGirth: number;
}

const HUMANOID_ARCHETYPES: Readonly<
  Record<HumanoidBaseParams["body_type"], HumanoidArchetype>
> = {
  male: {
    heads: 7.6,
    legFrac: 0.515,
    shoulderW: 0.258,
    chestW: 0.214,
    chestD: 0.142,
    waistW: 0.166,
    waistD: 0.118,
    hipW: 0.19,
    hipD: 0.132,
    jawW: 0.72,
    bust: 0,
    armGirth: 1.06,
    legGirth: 1.02,
  },
  female: {
    heads: 7.35,
    legFrac: 0.522,
    shoulderW: 0.228,
    chestW: 0.192,
    chestD: 0.132,
    waistW: 0.136,
    waistD: 0.104,
    hipW: 0.218,
    hipD: 0.148,
    jawW: 0.62,
    bust: 1.0,
    armGirth: 0.9,
    legGirth: 1.04,
  },
  child: {
    heads: 5.75,
    legFrac: 0.455,
    shoulderW: 0.214,
    chestW: 0.184,
    chestD: 0.134,
    waistW: 0.164,
    waistD: 0.122,
    hipW: 0.178,
    hipD: 0.13,
    jawW: 0.68,
    bust: 0,
    armGirth: 0.95,
    legGirth: 0.96,
  },
};

function resolveHumanoidBase(p: HumanoidBaseParams) {
  const arch = HUMANOID_ARCHETYPES[p.body_type];
  const H = p.height;
  const bSqrt = Math.sqrt(p.build);
  const footH = 0.044 * H;
  const headH = clamp((H / arch.heads) * p.head_scale, 0.11 * H, 0.24 * H);
  const headW = headH * (p.body_type === "child" ? 0.78 : 0.68);
  const headD = headH * (p.body_type === "child" ? 0.88 : 0.82);
  const neckH = clamp(0.046 * H * p.neck_length_ratio, 0.03 * H, 0.08 * H);
  const bodyH = H - headH - neckH - footH;
  const legH = clamp(bodyH * arch.legFrac * p.leg_length_ratio, 0.44 * bodyH, 0.64 * bodyH);
  const torsoH = bodyH - legH;

  const ankleZ = footH;
  const hipZ = footH + legH;
  const pelvisTopZ = hipZ + 0.21 * torsoH;
  const waistZ = hipZ + 0.37 * torsoH;
  const chestZ = hipZ + 0.72 * torsoH;
  const shoulderZ = hipZ + 0.875 * torsoH;
  const torsoTopZ = hipZ + torsoH;
  const neckTopZ = torsoTopZ + neckH;
  const headCenterZ = neckTopZ + 0.48 * headH;

  const waistHalfW = 0.5 * arch.waistW * H * p.waist_ratio * bSqrt;
  const waistHalfD = 0.5 * arch.waistD * H * p.chest_depth_ratio * bSqrt;
  const chestHalfW = Math.max(waistHalfW * 1.04, 0.5 * arch.chestW * H * bSqrt);
  const chestHalfD = 0.5 * arch.chestD * H * p.chest_depth_ratio * bSqrt;
  const hipHalfW = Math.max(waistHalfW * 1.02, 0.5 * arch.hipW * H * p.hip_ratio * bSqrt);
  const hipHalfD = 0.5 * arch.hipD * H * p.chest_depth_ratio * bSqrt;
  const shoulderHalfW = Math.max(
    chestHalfW * 1.1,
    0.5 * arch.shoulderW * H * p.shoulder_ratio * bSqrt,
  );
  const neckR = clamp(headW * 0.36 * bSqrt, 0.025 * H, shoulderHalfW * 0.38);

  const upperArmL = 0.186 * H * p.arm_length_ratio;
  const forearmL = 0.15 * H * p.arm_length_ratio;
  const handL = 0.105 * H;
  const upperArmR0 = clamp(0.027 * H * arch.armGirth * bSqrt, 0.015 * H, 0.052 * H);
  const elbowR = upperArmR0 * 0.82;
  const wristR = upperArmR0 * 0.56;

  const legVert = hipZ - ankleZ;
  const stanceRad = degToRad(p.stance_deg);
  const hipJointY = hipHalfW * 0.54;
  const ankleY = hipJointY + legVert * Math.tan(stanceRad);
  const legLenDiag = legVert / Math.cos(stanceRad);
  const kneeFrac = 0.515;
  const thighL = legLenDiag * (1 - kneeFrac);
  const shinL = legLenDiag * kneeFrac;
  const thighR0 = clamp(0.048 * H * arch.legGirth * bSqrt, 0.028 * H, hipHalfW * 0.62);
  const kneeR = thighR0 * 0.68;
  const ankleR = thighR0 * 0.42;

  return {
    arch,
    H,
    bSqrt,
    footH,
    headH,
    headW,
    headD,
    neckH,
    torsoH,
    legH,
    ankleZ,
    hipZ,
    pelvisTopZ,
    waistZ,
    chestZ,
    shoulderZ,
    torsoTopZ,
    neckTopZ,
    headCenterZ,
    waistHalfW,
    waistHalfD,
    chestHalfW,
    chestHalfD,
    hipHalfW,
    hipHalfD,
    shoulderHalfW,
    neckR,
    upperArmL,
    forearmL,
    handL,
    upperArmR0,
    elbowR,
    wristR,
    hipJointY,
    ankleY,
    thighL,
    shinL,
    thighR0,
    kneeR,
    ankleR,
  };
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function buildHumanoidBase(p: HumanoidBaseParams, detail: Detail): string {
  const lod = getCharLOD(detail);
  const g = resolveHumanoidBase(p);
  const b = new ScriptBuilder("m", detail, `Humanoid Base (${p.body_type}, ${fmt(g.H)}m)`);
  const sMat = skinMat(p.skin_tone);
  const lipColor = tintColor(
    MATERIALS[
      p.skin_tone === "light"
        ? "skinLight"
        : p.skin_tone === "warm"
          ? "skinWarm"
          : p.skin_tone === "medium"
            ? "skinMedium"
            : "skinDeep"
    ].color,
    0.84,
  );
  const lipMat = customMat("lips", [Math.min(1, lipColor[0] * 1.15), lipColor[1] * 0.85, lipColor[2] * 0.86], 0, 0.42);
  const garMat = fabricMat(p.underwear_tone);
  const ringMat = metalMat("aluminum");
  const hMat = hairMat(p.hair_color);
  const H = g.H;

  // --- Torso & Pelvis (axis="z": halfWidth=X depth, bottom..top=Y width) ---
  b.setGroup("torso");
  const pelvisStations = subdivideShellStations(
    [
      { pos: g.hipZ - 0.055 * H, halfWidth: g.hipHalfD * 0.6, bottom: -g.hipHalfW * 0.56, top: g.hipHalfW * 0.56, centerOffset: -0.008 * H, expTop: 0.72, expBottom: 0.72 },
      { pos: g.hipZ, halfWidth: g.hipHalfD * 0.96, bottom: -g.hipHalfW * 0.96, top: g.hipHalfW * 0.96, centerOffset: -0.012 * H, expTop: 0.62, expBottom: 0.62 },
      { pos: g.hipZ + 0.07 * g.torsoH, halfWidth: g.hipHalfD * 1.04, bottom: -g.hipHalfW * 1.04, top: g.hipHalfW * 1.04, centerOffset: -0.01 * H, expTop: 0.66, expBottom: 0.66 },
      { pos: g.pelvisTopZ, halfWidth: lerp(g.hipHalfD, g.waistHalfD, 0.65), bottom: -lerp(g.hipHalfW, g.waistHalfW, 0.55), top: lerp(g.hipHalfW, g.waistHalfW, 0.55), centerOffset: -0.004 * H, expTop: 0.72, expBottom: 0.72 },
    ],
    Math.max(4, Math.round(lod.torsoRings * 0.55)),
  );
  b.part("pelvis", loftShell(pelvisStations, lod.torsoSegs, "z", { smoothAngle: 62 }), {
    mat: garMat,
    tris: triCountLoft(pelvisStations.length, lod.torsoSegs),
  });

  const absStations = subdivideShellStations(
    [
      { pos: g.pelvisTopZ - 0.012 * H, halfWidth: lerp(g.hipHalfD, g.waistHalfD, 0.72), bottom: -lerp(g.hipHalfW, g.waistHalfW, 0.6), top: lerp(g.hipHalfW, g.waistHalfW, 0.6), centerOffset: -0.003 * H, expTop: 0.75, expBottom: 0.75 },
      { pos: g.waistZ, halfWidth: g.waistHalfD, bottom: -g.waistHalfW, top: g.waistHalfW, centerOffset: 0.006 * H, expTop: 0.74, expBottom: 0.74 },
      { pos: lerp(g.waistZ, g.chestZ, 0.55), halfWidth: lerp(g.waistHalfD, g.chestHalfD, 0.6), bottom: -lerp(g.waistHalfW, g.chestHalfW, 0.58), top: lerp(g.waistHalfW, g.chestHalfW, 0.58), centerOffset: 0.008 * H, expTop: 0.68, expBottom: 0.68 },
      { pos: g.chestZ - 0.02 * g.torsoH, halfWidth: g.chestHalfD * 0.96, bottom: -g.chestHalfW * 0.95, top: g.chestHalfW * 0.95, centerOffset: 0.005 * H, expTop: 0.62, expBottom: 0.62 },
    ],
    Math.max(4, Math.round(lod.torsoRings * 0.65)),
  );
  b.part("abdomen", loftShell(absStations, lod.torsoSegs, "z", { smoothAngle: 62 }), {
    mat: sMat,
    tris: triCountLoft(absStations.length, lod.torsoSegs),
  });

  const chestStations = subdivideShellStations(
    [
      { pos: g.chestZ - 0.05 * g.torsoH, halfWidth: g.chestHalfD * 0.96, bottom: -g.chestHalfW * 0.95, top: g.chestHalfW * 0.95, centerOffset: 0.006 * H, expTop: 0.64, expBottom: 0.64 },
      { pos: g.chestZ + 0.04 * g.torsoH, halfWidth: g.chestHalfD * 1.04, bottom: -g.chestHalfW * 1.02, top: g.chestHalfW * 1.02, centerOffset: 0.004 * H, expTop: 0.56, expBottom: 0.56 },
      { pos: g.shoulderZ - 0.015 * g.torsoH, halfWidth: g.chestHalfD * 0.88, bottom: -g.shoulderHalfW * 0.86, top: g.shoulderHalfW * 0.86, centerOffset: -0.004 * H, expTop: 0.66, expBottom: 0.66 },
      { pos: g.torsoTopZ, halfWidth: g.neckR * 1.15, bottom: -g.neckR * 2.15, top: g.neckR * 2.15, centerOffset: -0.006 * H, expTop: 0.78, expBottom: 0.78 },
    ],
    Math.max(5, Math.round(lod.torsoRings * 0.75)),
  );
  b.part("ribcage", loftShell(chestStations, lod.torsoSegs, "z", { smoothAngle: 62 }), {
    mat: p.body_type === "female" ? garMat : sMat,
    tris: triCountLoft(chestStations.length, lod.torsoSegs),
  });

  // Trapezius / clavicle yoke smoothly uniting left/right shoulders and neck.
  const yokeExpr = capsule(
    [0, -g.shoulderHalfW * 0.82, g.shoulderZ + 0.004 * H],
    [0, g.shoulderHalfW * 0.82, g.shoulderZ + 0.004 * H],
    g.chestHalfD * 0.44,
    g.chestHalfD * 0.44,
    lod.jointSegs,
    2,
    62,
  );
  b.part("clavicle_yoke", yokeExpr, {
    mat: sMat,
    tris: triCountLoft(6, lod.jointSegs),
  });

  // Subtle pectoral or female bust volume.
  if (lod.showSecondary) {
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      if (g.arch.bust > 0) {
        const br = g.chestHalfD * 0.56;
        b.part(
          `${tag}_bust`,
          ellipsoid(br * 0.92, br * 0.95, br * 0.86, lod.jointSegs, undefined, {
            at: [g.chestHalfD * 0.62, side * g.chestHalfW * 0.42, g.chestZ + 0.015 * g.torsoH],
          }),
          { mat: garMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
        );
      } else if (p.body_type === "male") {
        b.part(
          `${tag}_pectoral`,
          ellipsoid(g.chestHalfD * 0.34, g.chestHalfW * 0.46, 0.052 * H, lod.jointSegs, undefined, {
            at: [g.chestHalfD * 0.72, side * g.chestHalfW * 0.44, g.chestZ + 0.05 * g.torsoH],
          }),
          { mat: sMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
        );
      }
      // Gluteal fullness for realistic rear profile.
      b.part(
        `${tag}_glute`,
        ellipsoid(g.hipHalfD * 0.58, g.hipHalfW * 0.48, 0.068 * H, lod.jointSegs, undefined, {
          at: [-g.hipHalfD * 0.48, side * g.hipHalfW * 0.44, g.hipZ + 0.01 * H],
        }),
        { mat: garMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
      );
    }
    // Sternum / belly datum seam collar (subtle waist belt ring).
    if (p.show_joint_rings) {
      b.part(
        "waist_ring",
        torusRing(g.waistHalfW * 0.98, 0.0028 * H, lod.torsoSegs, lod.smallSegs, {
          at: [0.006 * H, 0, g.waistZ],
        }),
        { mat: ringMat, tris: triCountTorus(lod.torsoSegs, lod.smallSegs) },
      );
    }
  }

  // --- Neck & Head ---
  b.setGroup("head");
  b.part(
    "neck",
    revolvedLimb(g.neckR * 1.12, g.neckR * 0.94, g.neckH + 0.024 * H, lod.limbSegs, lod.arcSteps, {
      dir: 1,
      bulge: 0.96,
      ry: 5,
      at: [-0.004 * H, 0, g.torsoTopZ - 0.014 * H],
    }),
    { mat: sMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
  );
  if (p.show_joint_rings && lod.showSecondary) {
    b.part(
      "neck_ring",
      torusRing(g.neckR * 1.03, 0.0024 * H, lod.limbSegs, lod.smallSegs, {
        at: [-0.002 * H, 0, g.torsoTopZ + 0.006 * H],
      }),
      { mat: ringMat, tris: triCountTorus(lod.limbSegs, lod.smallSegs) },
    );
  }

  const headBot = g.neckTopZ - 0.01 * H;
  const headStations = subdivideShellStations(
    [
      { pos: headBot, halfWidth: g.headD * 0.25, bottom: -g.headW * 0.24 * g.arch.jawW, top: g.headW * 0.24 * g.arch.jawW, centerOffset: g.headD * 0.22, expTop: 0.85, expBottom: 0.85 },
      { pos: headBot + 0.16 * g.headH, halfWidth: g.headD * 0.42, bottom: -g.headW * 0.42 * g.arch.jawW, top: g.headW * 0.42 * g.arch.jawW, centerOffset: g.headD * 0.13, expTop: 0.78, expBottom: 0.78 },
      { pos: headBot + 0.42 * g.headH, halfWidth: g.headD * 0.49, bottom: -g.headW * 0.5, top: g.headW * 0.5, centerOffset: g.headD * 0.03, expTop: 0.88, expBottom: 0.88 },
      { pos: headBot + 0.68 * g.headH, halfWidth: g.headD * 0.53, bottom: -g.headW * 0.52, top: g.headW * 0.52, centerOffset: -g.headD * 0.04, expTop: 0.94, expBottom: 0.94 },
      { pos: headBot + 0.9 * g.headH, halfWidth: g.headD * 0.42, bottom: -g.headW * 0.42, top: g.headW * 0.42, centerOffset: -g.headD * 0.06, expTop: 0.98, expBottom: 0.98 },
      { pos: g.neckTopZ + g.headH, halfWidth: g.headD * 0.16, bottom: -g.headW * 0.16, top: g.headW * 0.16, centerOffset: -g.headD * 0.06, expTop: 1.0, expBottom: 1.0 },
    ],
    Math.max(6, Math.round(lod.headRings * 0.7)),
  );
  b.part("head_cranium", loftShell(headStations, lod.headSegs, "z", { smoothAngle: 64 }), {
    mat: sMat,
    tris: triCountLoft(headStations.length, lod.headSegs),
  });

  if (p.facial_features) {
    const faceFrontX = g.headD * 0.49;
    const eyeZ = headBot + 0.52 * g.headH;
    const eyeY = g.headW * 0.21;
    // Nose bridge + tip.
    b.part(
      "nose_bridge",
      capsule(
        [faceFrontX * 0.94, 0, headBot + 0.54 * g.headH],
        [faceFrontX * 1.15, 0, headBot + 0.34 * g.headH],
        0.011 * g.headW * 6.5 * 0.13,
        0.016 * g.headW * 6.5 * 0.13,
        lod.smallSegs,
        2,
        58,
      ),
      { mat: sMat, tris: triCountLoft(6, lod.smallSegs) },
    );
    b.part(
      "nose_tip",
      ellipsoid(g.headD * 0.09, g.headW * 0.11, g.headH * 0.06, lod.smallSegs, undefined, {
        at: [faceFrontX * 1.12, 0, headBot + 0.32 * g.headH],
      }),
      { mat: sMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );
    // Mouth / lips.
    if (lod.showSecondary) {
      b.part(
        "upper_lip",
        ellipsoid(g.headD * 0.08, g.headW * 0.18, g.headH * 0.025, lod.smallSegs, undefined, {
          at: [faceFrontX * 1.0, 0, headBot + 0.22 * g.headH],
        }),
        { mat: lipMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
      b.part(
        "lower_lip",
        ellipsoid(g.headD * 0.075, g.headW * 0.16, g.headH * 0.026, lod.smallSegs, undefined, {
          at: [faceFrontX * 0.98, 0, headBot + 0.175 * g.headH],
        }),
        { mat: lipMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
      b.part(
        "brow_ridge",
        capsule(
          [faceFrontX * 0.9, -g.headW * 0.3, headBot + 0.59 * g.headH],
          [faceFrontX * 0.9, g.headW * 0.3, headBot + 0.59 * g.headH],
          g.headH * 0.04,
          g.headH * 0.04,
          lod.smallSegs,
          2,
          60,
        ),
        { mat: sMat, tris: triCountLoft(6, lod.smallSegs) },
      );
    }
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      // Eyes (sclera + iris).
      const eyeR = g.headW * 0.078;
      b.part(
        `${tag}_eye`,
        ellipsoid(eyeR, eyeR * 1.12, eyeR * 0.88, lod.smallSegs, undefined, {
          at: [faceFrontX * 0.92, side * eyeY, eyeZ],
        }),
        { mat: mat("eyeWhite"), tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
      b.part(
        `${tag}_iris`,
        ellipsoid(eyeR * 0.44, eyeR * 0.54, eyeR * 0.52, lod.smallSegs, undefined, {
          at: [faceFrontX * 0.92 + eyeR * 0.68, side * eyeY, eyeZ],
        }),
        { mat: mat("eyeIris"), tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
      // Ears.
      b.part(
        `${tag}_ear`,
        ellipsoid(g.headD * 0.1, g.headW * 0.065, g.headH * 0.135, lod.smallSegs, undefined, {
          at: [-g.headD * 0.02, side * g.headW * 0.51, headBot + 0.48 * g.headH],
          rot: [0, -10, 0],
        }),
        { mat: sMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
      if (lod.showMicro) {
        b.part(
          `${tag}_eyebrow`,
          capsule(
            [faceFrontX * 0.96, side * eyeY * 0.58, headBot + 0.61 * g.headH],
            [faceFrontX * 0.82, side * eyeY * 1.56, headBot + 0.595 * g.headH],
            g.headH * 0.014,
            g.headH * 0.01,
            lod.smallSegs,
            2,
            56,
          ),
          { mat: hMat, tris: triCountLoft(6, lod.smallSegs) },
        );
      }
    }
  }

  if (p.show_hair) {
    const hairCrown = g.neckTopZ + g.headH * 1.04;
    b.part(
      "hair_cap",
      ellipsoid(g.headD * 0.56, g.headW * 0.56, g.headH * 0.36, lod.headSegs, lod.headRings, {
        at: [-g.headD * 0.08, 0, hairCrown - g.headH * 0.28],
      }),
      { mat: hMat, tris: triCountSphere(lod.headSegs, lod.headRings) },
    );
    b.part(
      "hair_back",
      ellipsoid(g.headD * 0.42, g.headW * 0.52, g.headH * 0.34, lod.jointSegs, undefined, {
        at: [-g.headD * 0.24, 0, headBot + 0.58 * g.headH],
      }),
      { mat: hMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
  }

  // --- Arms (A-pose via exact single-axis rot around X) ---
  const aPose = p.a_pose_deg;
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`arm_${tag}`);
    const shPos: Vec3 = [0, side * g.shoulderHalfW, g.shoulderZ];
    const [dY, dZ] = rotYZ(0, -1, side * aPose);
    const armDir: Vec3 = [0, dY, dZ];
    const elbowPos = v3Add(shPos, v3Scale(armDir, g.upperArmL));
    const wristPos = v3Add(elbowPos, v3Scale(armDir, g.forearmL));
    const rotX = side * aPose;

    b.part(
      `${tag}_shoulder_joint`,
      ellipsoid(g.upperArmR0 * 1.24, g.upperArmR0 * 1.26, g.upperArmR0 * 1.32, lod.jointSegs, undefined, {
        at: shPos,
      }),
      { mat: sMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    b.part(
      `${tag}_upper_arm`,
      revolvedLimb(g.upperArmR0 * 1.04, g.elbowR * 1.04, g.upperArmL, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.15,
        bulgeAt: 0.45,
        rx: rotX,
        at: shPos,
      }),
      { mat: sMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_elbow_joint`,
      ellipsoid(g.elbowR * 1.05, g.elbowR * 1.05, g.elbowR * 1.05, lod.jointSegs, undefined, {
        at: elbowPos,
      }),
      { mat: sMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    b.part(
      `${tag}_forearm`,
      revolvedLimb(g.elbowR * 1.08, g.wristR * 1.02, g.forearmL, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.14,
        bulgeAt: 0.28,
        rx: rotX,
        at: elbowPos,
      }),
      { mat: sMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_wrist_joint`,
      ellipsoid(g.wristR * 1.15, g.wristR * 0.85, g.wristR * 0.96, lod.smallSegs, undefined, {
        at: wristPos,
      }),
      { mat: sMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );

    if (p.show_joint_rings && lod.showSecondary) {
      b.part(
        `${tag}_elbow_ring`,
        torusRing(g.elbowR * 1.02, 0.002 * H, lod.limbSegs, lod.smallSegs, {
          rot: [rotX, 0, 0],
          at: elbowPos,
        }),
        { mat: ringMat, tris: triCountTorus(lod.limbSegs, lod.smallSegs) },
      );
      b.part(
        `${tag}_wrist_ring`,
        torusRing(g.wristR * 0.98, 0.0018 * H, lod.smallSegs, lod.smallSegs, {
          rot: [rotX, 0, 0],
          at: wristPos,
        }),
        { mat: ringMat, tris: triCountTorus(lod.smallSegs, lod.smallSegs) },
      );
    }

    // Palm + optional articulated thumb & fingers.
    const palmL = g.handL * 0.52;
    const palmW = g.handL * 0.44;
    const palmT = g.wristR * 0.96;
    const palmCenter = v3Add(wristPos, v3Scale(armDir, palmL * 0.52));
    b.part(
      `${tag}_palm`,
      roundedBox(palmW, palmT, palmL, palmT * 0.34, lod.bevelSegs, {
        rot: [rotX, 0, 0],
        at: palmCenter,
      }),
      { mat: sMat, tris: triCountBox(lod.bevelSegs) },
    );

    const normalIn: Vec3 = [0, -side * Math.cos(degToRad(aPose)), -side * Math.sin(degToRad(aPose))];
    if (p.hand_detail) {
      const knuckleBase = v3Add(wristPos, v3Scale(armDir, palmL * 0.96));
      const fSpecs: readonly (readonly [string, number, number, number])[] = [
        ["index", 0.34, 0.46, 0.0072 * H],
        ["middle", 0.11, 0.51, 0.0074 * H],
        ["ring", -0.12, 0.47, 0.007 * H],
        ["pinky", -0.34, 0.36, 0.006 * H],
      ];
      for (const [fName, xFrac, lenFrac, fR] of fSpecs) {
        const fStart = v3Add(knuckleBase, [xFrac * palmW, 0, 0]);
        const fLen = g.handL * lenFrac;
        const fMid = v3Add(fStart, v3Add(v3Scale(armDir, fLen * 0.56), v3Scale(normalIn, fLen * 0.08)));
        const fTip = v3Add(fMid, v3Add(v3Scale(armDir, fLen * 0.44), v3Scale(normalIn, fLen * 0.16)));
        b.part(`${tag}_${fName}_1`, capsule(fStart, fMid, fR, fR * 0.86, lod.smallSegs, 2, 58), {
          mat: sMat,
          tris: triCountLoft(6, lod.smallSegs),
        });
        b.part(`${tag}_${fName}_2`, capsule(fMid, fTip, fR * 0.86, fR * 0.65, lod.smallSegs, 2, 58), {
          mat: sMat,
          tris: triCountLoft(6, lod.smallSegs),
        });
      }
      // Thumb angled forward (+X) and slightly inward.
      const thBase = v3Add(wristPos, v3Add([palmW * 0.44, 0, 0], v3Scale(armDir, palmL * 0.35)));
      const thTip = v3Add(thBase, v3Add([g.handL * 0.24, 0, 0], v3Add(v3Scale(armDir, g.handL * 0.3), v3Scale(normalIn, g.handL * 0.1))));
      b.part(`${tag}_thumb`, capsule(thBase, thTip, 0.0085 * H, 0.0065 * H, lod.smallSegs, 2, 58), {
        mat: sMat,
        tris: triCountLoft(6, lod.smallSegs),
      });
    } else {
      const mittenTip = v3Add(wristPos, v3Scale(armDir, g.handL * 0.78));
      b.part(
        `${tag}_fingers_block`,
        roundedBox(palmW * 0.92, palmT * 0.78, g.handL * 0.48, palmT * 0.3, lod.bevelSegs, {
          rot: [rotX, 0, 0],
          at: mittenTip,
        }),
        { mat: sMat, tris: triCountBox(lod.bevelSegs) },
      );
    }
  }

  // --- Legs (exact hip-to-ankle diagonal so soles rest cleanly at z = 0) ---
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`leg_${tag}`);
    const hipPos: Vec3 = [0, side * g.hipJointY, g.hipZ];
    const anklePos: Vec3 = [0, side * g.ankleY, g.ankleZ];
    const kneePos = v3Lerp(hipPos, anklePos, 1 - 0.515);
    const legRotX = side * p.stance_deg;

    b.part(
      `${tag}_hip_joint`,
      ellipsoid(g.thighR0 * 1.12, g.thighR0 * 1.08, g.thighR0 * 1.1, lod.jointSegs, undefined, {
        at: hipPos,
      }),
      { mat: garMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    b.part(
      `${tag}_thigh`,
      revolvedLimb(g.thighR0 * 1.04, g.kneeR * 1.04, g.thighL, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.12,
        bulgeAt: 0.38,
        rx: legRotX,
        at: hipPos,
      }),
      { mat: sMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_knee_joint`,
      ellipsoid(g.kneeR * 1.06, g.kneeR * 1.02, g.kneeR * 1.08, lod.jointSegs, undefined, {
        at: kneePos,
      }),
      { mat: sMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    if (lod.showSecondary) {
      b.part(
        `${tag}_patella`,
        ellipsoid(g.kneeR * 0.42, g.kneeR * 0.52, g.kneeR * 0.48, lod.smallSegs, undefined, {
          at: [g.kneeR * 0.78, kneePos[1], kneePos[2] + g.kneeR * 0.14],
        }),
        { mat: sMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
    }
    b.part(
      `${tag}_shin`,
      revolvedLimb(g.kneeR * 0.96, g.ankleR * 1.02, g.shinL, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.24,
        bulgeAt: 0.3,
        rx: legRotX,
        at: kneePos,
      }),
      { mat: sMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_ankle_joint`,
      ellipsoid(g.ankleR * 1.08, g.ankleR * 1.08, g.ankleR * 0.98, lod.smallSegs, undefined, {
        at: anklePos,
      }),
      { mat: sMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );
    if (p.show_joint_rings && lod.showSecondary) {
      b.part(
        `${tag}_knee_ring`,
        torusRing(g.kneeR * 1.02, 0.0024 * H, lod.limbSegs, lod.smallSegs, {
          rot: [legRotX, 0, 0],
          at: kneePos,
        }),
        { mat: ringMat, tris: triCountTorus(lod.limbSegs, lod.smallSegs) },
      );
      b.part(
        `${tag}_ankle_ring`,
        torusRing(g.ankleR * 1.04, 0.002 * H, lod.smallSegs, lod.smallSegs, {
          rot: [legRotX, 0, 0],
          at: anklePos,
        }),
        { mat: ringMat, tris: triCountTorus(lod.smallSegs, lod.smallSegs) },
      );
    }

    // Foot sculpted along X, flat sole strictly at z = 0.
    const footLen = 0.146 * H;
    const footW = 0.056 * H;
    const footStations: ShellStation[] = [
      { pos: -0.24 * footLen, halfWidth: footW * 0.44, bottom: 0, top: g.footH * 0.92, expTop: 0.65, expBottom: 0.25 },
      { pos: 0.0, halfWidth: footW * 0.48, bottom: 0, top: g.footH * 1.24, expTop: 0.6, expBottom: 0.22 },
      { pos: 0.3 * footLen, halfWidth: footW * 0.46, bottom: 0, top: g.footH * 0.94, expTop: 0.58, expBottom: 0.22 },
      { pos: 0.58 * footLen, halfWidth: footW * 0.56, bottom: 0, top: g.footH * 0.62, expTop: 0.56, expBottom: 0.2 },
      { pos: 0.76 * footLen, halfWidth: footW * 0.48, bottom: 0, top: g.footH * 0.4, expTop: 0.68, expBottom: 0.24 },
    ];
    b.part(
      `${tag}_foot`,
      loftShell(footStations, lod.limbSegs, "x", {
        smoothAngle: 58,
        at: [0, anklePos[1], 0],
      }),
      { mat: sMat, tris: triCountLoft(footStations.length, lod.limbSegs) },
    );
    if (lod.showMicro) {
      for (let ti = 0; ti < 5; ti++) {
        const yOff = side * (footW * 0.32 - ti * footW * 0.16);
        const toeLen = footLen * (0.14 - ti * 0.013);
        const toeR = g.footH * (0.21 - ti * 0.02);
        b.part(
          `${tag}_toe_${ti + 1}`,
          ellipsoid(toeLen, toeR * 0.92, toeR, lod.smallSegs, undefined, {
            at: [footLen * 0.72, anklePos[1] + yOff, toeR],
          }),
          { mat: sMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
        );
      }
    }
  }

  return b.build();
}

export const humanoidBaseTemplate = defineTemplate({
  id: "humanoid_base",
  category: "characters",
  title: "Humanoid Base Mesh",
  description:
    "Anatomical A-pose humanoid base mesh with male, female, and child proportions, separate sculpted head/torso/limbs, smooth joints, optional facial features, hair, articulated hands, and rigging seam collars.",
  keywords: [
    "humanoid",
    "human",
    "character",
    "base mesh",
    "body",
    "male",
    "female",
    "child",
    "a-pose",
    "avatar",
    "person",
    "anatomy",
  ],
  unit: "m",
  params: HUMANOID_BASE_PARAMS,
  estimateTris: (_p, detail) => {
    return bundledCharTris(detail, "human") + (detail === "draft" ? 0 : 120);
  },
  generate: (p, detail) => buildOrganicHumanoid(p, detail),
});

// ===========================================================================
// 2. ARTICULATED MANNEQUIN (`mannequin`)
// ===========================================================================

const MANNEQUIN_PARAMS = {
  figure_style: {
    type: "enum",
    default: "artist_wood",
    options: ["artist_wood", "tailor_form", "crash_dummy", "gallery_white"],
    description: "Surface finish and visual archetype for the mannequin.",
  },
  body_type: {
    type: "enum",
    default: "neutral",
    options: ["neutral", "male", "female"],
    description: "Torso and hip proportion preset.",
  },
  height: {
    type: "number",
    default: 1.75,
    min: 0.35,
    max: 2.0,
    step: 0.01,
    unit: "m",
    description: "Figure height from soles (or stand base top) to crown.",
  },
  build: {
    type: "number",
    default: 1.0,
    min: 0.78,
    max: 1.32,
    step: 0.02,
    description: "Overall volume multiplier for torso and limb segments.",
  },
  shoulder_ratio: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.25,
    step: 0.01,
    description: "Relative shoulder width.",
  },
  hip_ratio: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.25,
    step: 0.01,
    description: "Relative hip width.",
  },
  a_pose_deg: {
    type: "number",
    default: 24,
    min: 12,
    max: 48,
    step: 1,
    unit: "deg",
    description: "Outward arm angle from vertical.",
  },
  head_twist_deg: {
    type: "number",
    default: 0,
    min: -35,
    max: 35,
    step: 1,
    unit: "deg",
    description: "Yaw rotation of the head around the neck peg.",
  },
  include_stand: {
    type: "boolean",
    default: true,
    description: "Include weighted pedestal base, vertical steel rail, and waist clamp.",
  },
  stand_type: {
    type: "enum",
    default: "round_plinth",
    options: ["round_plinth", "tripod_base", "square_plate"],
    description: "Pedestal base geometry when include_stand is enabled.",
  },
  include_joint_hardware: {
    type: "boolean",
    default: true,
    description: "Add metallic hinge pins, clevis forks, collars, and tension bolt heads.",
  },
  include_panel_lines: {
    type: "boolean",
    default: true,
    description: "Add centerline, princess, and datum seam bands across the torso.",
  },
  wood_species: {
    type: "enum",
    default: "birch",
    options: ["birch", "oak", "walnut", "mahogany"],
    description: "Wood species when figure_style is artist_wood (or base accent).",
  },
  joint_metal: {
    type: "enum",
    default: "brass",
    options: ["brass", "chrome", "anodized_black", "brushed"],
    description: "Metallic hardware finish for pins, joints, collars, and stand rail.",
  },
  head_style: {
    type: "enum",
    default: "crosshair_artist",
    options: ["egg_smooth", "faceted_planes", "crosshair_artist"],
    description: "Head sculpt style (smooth egg, Loomis planar facets, or crosshair datum).",
  },
  hand_style: {
    type: "enum",
    default: "mitten_hinged",
    options: ["mitten_hinged", "articulated_fingers"],
    description: "Solid artist paddle hand or articulated finger cylinders.",
  },
  foot_style: {
    type: "enum",
    default: "hinged_arch",
    options: ["wedge_block", "hinged_arch"],
    description: "Turned wedge artist feet or two-piece hinged forefoot arch blocks.",
  },
  scale_feet_to_base: {
    type: "boolean",
    default: true,
    description: "Seat the mannequin cleanly on top of the stand plinth when included.",
  },
} as const;

type MannequinParams = InferParams<typeof MANNEQUIN_PARAMS>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function buildMannequin(p: MannequinParams, detail: Detail): string {
  const lod = getCharLOD(detail);
  const H = p.height;
  const bSqrt = Math.sqrt(p.build);
  const baseH = p.include_stand ? clamp(0.028 * H, 0.016, 0.055) : 0;
  const z0 = p.include_stand && p.scale_feet_to_base ? baseH : 0;

  const isMale = p.body_type === "male";
  const isFemale = p.body_type === "female";
  const torsoMulW = isMale ? 1.08 : isFemale ? 0.94 : 1.0;
  const hipMulW = isFemale ? 1.12 : isMale ? 0.94 : 1.0;

  const footH = 0.044 * H;
  const headH = 0.132 * H;
  const neckH = 0.05 * H;
  const legH = 0.455 * H;
  const torsoH = H - headH - neckH - footH - legH;
  const ankleZ = z0 + footH;
  const hipZ = ankleZ + legH;
  const waistZ = hipZ + 0.34 * torsoH;
  const shoulderZ = hipZ + 0.89 * torsoH;
  const torsoTopZ = hipZ + torsoH;
  const neckTopZ = torsoTopZ + neckH;

  const shoulderHalfW = 0.125 * H * p.shoulder_ratio * torsoMulW * bSqrt;
  const chestHalfW = shoulderHalfW * 0.82;
  const chestHalfD = 0.072 * H * bSqrt;
  const waistHalfW = 0.074 * H * (isFemale ? 0.88 : 1.0) * bSqrt;
  const hipHalfW = 0.098 * H * p.hip_ratio * hipMulW * bSqrt;
  const hipHalfD = 0.068 * H * bSqrt;

  const primaryMat =
    p.figure_style === "artist_wood"
      ? woodMat(p.wood_species)
      : p.figure_style === "tailor_form"
        ? mat("fabricLinen")
        : p.figure_style === "crash_dummy"
          ? paintMat("gold", 0.12, 0.32, "dummy_yellow")
          : mat("plasticGlossWhite");
  const secondaryMat =
    p.figure_style === "crash_dummy"
      ? mat("plasticGlossBlack")
      : p.figure_style === "tailor_form"
        ? woodMat(p.wood_species)
        : metalMat(p.joint_metal);
  const hwMat = metalMat(p.joint_metal);
  const railMat = metalMat("stainless");
  const seamMat =
    p.figure_style === "crash_dummy"
      ? mat("plasticGlossBlack")
      : p.figure_style === "artist_wood"
        ? woodMat("walnut")
        : mat("anodizedBlack");

  const b = new ScriptBuilder("m", detail, `Articulated Mannequin (${p.figure_style}, ${fmt(H)}m)`);

  // --- Weighted Stand Base & Support Rail ---
  if (p.include_stand) {
    b.setGroup("stand");
    const baseR = clamp(0.185 * H, 0.075, 0.36);
    const railX = -chestHalfD - 0.078 * H;
    const railR = Math.max(0.005, 0.009 * H);
    if (p.stand_type === "round_plinth") {
      b.part(
        "stand_plinth",
        roundedCyl(baseR, baseH, baseH * 0.25, lod.torsoSegs, lod.arcSteps, {
          z0: 0,
        }),
        { mat: secondaryMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.torsoSegs) },
      );
      b.part(
        "stand_rubber_pad",
        roundedCyl(baseR * 0.94, baseH * 0.16, baseH * 0.04, lod.torsoSegs, 1, {
          z0: 0,
        }),
        { mat: mat("rubber"), tris: triCountRevolve(6, lod.torsoSegs) },
      );
    } else if (p.stand_type === "square_plate") {
      b.part(
        "stand_plate",
        chamferedPlate(baseR * 1.9, baseR * 1.9, baseH, baseR * 0.16, baseH * 0.18, detail, {
          z0: 0,
        }),
        { mat: secondaryMat, tris: triCountBox(lod.bevelSegs) * 2 },
      );
      if (p.include_joint_hardware && lod.showSecondary) {
        const bp = b.temp("stand_bolt", boltProto(0.007 * H, baseH * 0.24, "z"), hwMat);
        const off = baseR * 0.72;
        b.inst(
          bp,
          [
            [-off, -off, baseH * 1.08],
            [-off, off, baseH * 1.08],
            [off, -off, baseH * 1.08],
            [off, off, baseH * 1.08],
          ],
          { group: "stand", trisPerInst: 24 },
        );
      }
    } else {
      // Cast tripod pedestal base.
      const hubH = baseH * 1.8;
      b.part(
        "stand_hub",
        roundedCyl(baseR * 0.24, hubH, baseH * 0.22, lod.limbSegs, lod.arcSteps, {
          at: [railX, 0, baseH * 0.2],
        }),
        { mat: mat("castIron"), tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
      );
      for (let i = 0; i < 3; i++) {
        const a = degToRad(i * 120 + 60);
        const footPos: Vec3 = [railX + baseR * Math.cos(a), baseR * Math.sin(a), baseH * 0.25];
        const hubPos: Vec3 = [railX, 0, hubH * 0.65];
        b.part(
          `stand_leg_${i + 1}`,
          capsule(hubPos, footPos, 0.015 * H, 0.011 * H, lod.smallSegs, 2, 48),
          { mat: mat("castIron"), tris: triCountLoft(6, lod.smallSegs) },
        );
        b.part(
          `stand_foot_${i + 1}`,
          roundedCyl(0.018 * H, baseH * 0.35, 0.004 * H, lod.smallSegs, 1, {
            at: [footPos[0], footPos[1], 0],
          }),
          { mat: mat("rubber"), tris: triCountRevolve(6, lod.smallSegs) },
        );
      }
    }
    // Vertical steel support rail rising behind figure to waist clamp.
    b.part(
      "stand_rail_collar",
      roundedCyl(railR * 2.1, baseH * 1.2, railR * 0.3, lod.smallSegs, 2, {
        at: [railX, 0, baseH * 0.85],
      }),
      { mat: hwMat, tris: triCountRevolve(8, lod.smallSegs) },
    );
    b.part(
      "stand_rail",
      roundedCyl(railR, waistZ - baseH * 0.9, railR * 0.2, lod.smallSegs, 1, {
        at: [railX, 0, baseH * 0.9],
      }),
      { mat: railMat, tris: triCountRevolve(6, lod.smallSegs) },
    );
    b.part(
      "stand_clamp_block",
      roundedBox(railR * 3.4, railR * 4.2, railR * 3.8, railR * 0.45, lod.bevelSegs, {
        at: [railX, 0, waistZ],
      }),
      { mat: hwMat, tris: triCountBox(lod.bevelSegs) },
    );
    // Horizontal cradle arm connecting rail into lumbar block.
    b.part(
      "stand_cradle_arm",
      capsule([railX, 0, waistZ], [-chestHalfD * 0.65, 0, waistZ], railR * 0.82, railR * 0.82, lod.smallSegs, 2, 52),
      { mat: railMat, tris: triCountLoft(6, lod.smallSegs) },
    );
    if (p.include_joint_hardware && lod.showSecondary) {
      b.part(
        "stand_tension_knob",
        roundedCyl(railR * 1.4, railR * 2.6, railR * 0.3, lod.smallSegs, 2, {
          axis: "y",
          at: [railX, railR * 2.1, waistZ],
        }),
        { mat: hwMat, tris: triCountRevolve(8, lod.smallSegs) },
      );
    }
  }

  // --- Articulated Pelvis, Waist Ball, Ribcage ---
  b.setGroup("torso");
  const pelvisStations = subdivideShellStations(
    [
      { pos: hipZ - 0.025 * H, halfWidth: hipHalfD * 0.72, bottom: -hipHalfW * 0.62, top: hipHalfW * 0.62, expTop: 0.48, expBottom: 0.48 },
      { pos: hipZ + 0.04 * H, halfWidth: hipHalfD, bottom: -hipHalfW, top: hipHalfW, expTop: 0.5, expBottom: 0.5 },
      { pos: waistZ - 0.045 * H, halfWidth: hipHalfD * 0.88, bottom: -waistHalfW * 1.02, top: waistHalfW * 1.02, expTop: 0.54, expBottom: 0.54 },
    ],
    Math.max(4, Math.round(lod.torsoRings * 0.45)),
  );
  b.part("pelvis_block", loftShell(pelvisStations, lod.torsoSegs, "z", { smoothAngle: 52 }), {
    mat: primaryMat,
    tris: triCountLoft(pelvisStations.length, lod.torsoSegs),
  });

  // Visible articulated wooden/metal waist ball joint.
  const waistBallR = waistHalfW * 0.82;
  b.part(
    "waist_joint_ball",
    ellipsoid(waistBallR * 0.9, waistBallR, waistBallR * 0.88, lod.jointSegs, undefined, {
      at: [0, 0, waistZ],
    }),
    { mat: p.figure_style === "artist_wood" ? woodMat("oak") : hwMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
  );

  const chestStations = subdivideShellStations(
    [
      { pos: waistZ + 0.024 * H, halfWidth: waistHalfW * 0.72, bottom: -waistHalfW * 0.94, top: waistHalfW * 0.94, expTop: 0.58, expBottom: 0.58 },
      { pos: lerp(waistZ, shoulderZ, 0.52), halfWidth: chestHalfD * 1.04, bottom: -chestHalfW * 1.02, top: chestHalfW * 1.02, expTop: 0.52, expBottom: 0.52 },
      { pos: shoulderZ, halfWidth: chestHalfD * 0.88, bottom: -shoulderHalfW * 0.9, top: shoulderHalfW * 0.9, expTop: 0.56, expBottom: 0.56 },
      { pos: torsoTopZ, halfWidth: chestHalfD * 0.48, bottom: -shoulderHalfW * 0.42, top: shoulderHalfW * 0.42, expTop: 0.72, expBottom: 0.72 },
    ],
    Math.max(5, Math.round(lod.torsoRings * 0.65)),
  );
  b.part("ribcage_block", loftShell(chestStations, lod.torsoSegs, "z", { smoothAngle: 52 }), {
    mat: primaryMat,
    tris: triCountLoft(chestStations.length, lod.torsoSegs),
  });

  if (p.include_panel_lines && lod.showSecondary) {
    // Centerline seam + horizontal datum rings (classic artist/tailor reference lines).
    b.part(
      "chest_center_seam",
      roundedBox(chestHalfD * 2.1, 0.004 * H, torsoH * 0.52, 0.0012 * H, 1, {
        at: [0, 0, lerp(waistZ, torsoTopZ, 0.56)],
      }),
      { mat: seamMat, tris: triCountBox(1) },
    );
    b.part(
      "chest_datum_ring",
      torusRing(chestHalfW * 0.96, 0.003 * H, lod.torsoSegs, lod.smallSegs, {
        at: [0, 0, lerp(waistZ, shoulderZ, 0.56)],
      }),
      { mat: seamMat, tris: triCountTorus(lod.torsoSegs, lod.smallSegs) },
    );
    b.part(
      "waist_collar_ring",
      torusRing(waistHalfW * 0.96, 0.0038 * H, lod.torsoSegs, lod.smallSegs, {
        at: [0, 0, waistZ + 0.025 * H],
      }),
      { mat: hwMat, tris: triCountTorus(lod.torsoSegs, lod.smallSegs) },
    );
  }
  if (p.figure_style === "tailor_form") {
    b.part(
      "neck_finial_cap",
      roundedCyl(0.036 * H, 0.024 * H, 0.008 * H, lod.limbSegs, lod.arcSteps, {
        at: [0, 0, torsoTopZ],
      }),
      { mat: hwMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
  }
  if (p.figure_style === "crash_dummy" && lod.showSecondary) {
    // Iconic circular quadrant target fiducial on chest front.
    b.part(
      "chest_target_disc",
      roundedCyl(0.032 * H, 0.006 * H, 0.001 * H, lod.limbSegs, 1, {
        axis: "x",
        at: [chestHalfD * 1.04, 0, lerp(waistZ, shoulderZ, 0.62)],
      }),
      { mat: mat("plasticGlossBlack"), tris: triCountRevolve(6, lod.limbSegs) },
    );
    b.part(
      "chest_target_inner",
      roundedCyl(0.018 * H, 0.007 * H, 0.001 * H, lod.limbSegs, 1, {
        axis: "x",
        at: [chestHalfD * 1.042, 0, lerp(waistZ, shoulderZ, 0.62)],
      }),
      { mat: paintMat("gold", 0.12, 0.32, "dummy_yellow"), tris: triCountRevolve(6, lod.limbSegs) },
    );
  }

  // --- Neck & Head ---
  b.setGroup("head");
  const neckR = 0.026 * H * bSqrt;
  b.part(
    "neck_peg",
    roundedCyl(neckR, neckH + 0.02 * H, neckR * 0.25, lod.limbSegs, lod.arcSteps, {
      at: [0, 0, torsoTopZ - 0.01 * H],
    }),
    { mat: primaryMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
  );
  if (p.include_joint_hardware) {
    b.part(
      "neck_base_collar",
      roundedCyl(neckR * 1.28, 0.012 * H, 0.002 * H, lod.limbSegs, 1, {
        at: [0, 0, torsoTopZ - 0.004 * H],
      }),
      { mat: hwMat, tris: triCountRevolve(6, lod.limbSegs) },
    );
  }

  const headCenterZ = neckTopZ + headH * 0.44;
  const hW = headH * 0.35;
  const hD = headH * 0.41;
  const headSegsEff = p.head_style === "faceted_planes" ? 8 : lod.headSegs;
  const headRingsEff = p.head_style === "faceted_planes" ? 6 : lod.headRings;
  b.part(
    "head_egg",
    ellipsoid(hD, hW, headH * 0.52, headSegsEff, headRingsEff, {
      rot: [0, 0, p.head_twist_deg],
      at: [0.004 * H, 0, headCenterZ],
      smoothAngle: p.head_style === "faceted_planes" ? 18 : 62,
    }),
    { mat: primaryMat, tris: triCountSphere(headSegsEff, headRingsEff) },
  );
  if (p.head_style === "crosshair_artist" && lod.showSecondary) {
    b.part(
      "head_brow_datum",
      torusRing(hW * 0.99, 0.0024 * H, lod.headSegs, lod.smallSegs, {
        at: [0.004 * H, 0, headCenterZ],
      }),
      { mat: hwMat, tris: triCountTorus(lod.headSegs, lod.smallSegs) },
    );
    b.part(
      "head_midline_datum",
      torusRing(headH * 0.505, 0.0024 * H, lod.headSegs, lod.smallSegs, {
        rot: [90, 0, p.head_twist_deg],
        at: [0.004 * H, 0, headCenterZ],
      }),
      { mat: hwMat, tris: triCountTorus(lod.headSegs, lod.smallSegs) },
    );
  }

  // --- Articulated Limbs with Ball Joints + Clevis Hinge Pins ---
  const upperArmL = 0.178 * H;
  const forearmL = 0.148 * H;
  const handL = 0.098 * H;
  const shR = 0.031 * H * bSqrt;
  const elR = 0.024 * H * bSqrt;
  const wrR = 0.017 * H * bSqrt;
  const boltList: Vec3[] = [];

  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`arm_${tag}`);
    const shPos: Vec3 = [0, side * shoulderHalfW, shoulderZ];
    const [dY, dZ] = rotYZ(0, -1, side * p.a_pose_deg);
    const dir: Vec3 = [0, dY, dZ];
    const elPos = v3Add(shPos, v3Scale(dir, upperArmL));
    const wrPos = v3Add(elPos, v3Scale(dir, forearmL));
    const rx = side * p.a_pose_deg;

    // Shoulder ball + turned upper arm.
    b.part(
      `${tag}_shoulder_ball`,
      ellipsoid(shR, shR, shR, lod.jointSegs, undefined, { at: shPos }),
      { mat: hwMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    b.part(
      `${tag}_upper_arm`,
      revolvedLimb(shR * 0.9, elR * 0.94, upperArmL - shR * 0.35, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.08,
        rx,
        at: v3Add(shPos, v3Scale(dir, shR * 0.25)),
      }),
      { mat: primaryMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    // Elbow hinge ball + axle pin.
    b.part(
      `${tag}_elbow_ball`,
      ellipsoid(elR, elR, elR, lod.jointSegs, undefined, { at: elPos }),
      { mat: hwMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    if (p.include_joint_hardware && lod.showSecondary) {
      b.part(
        `${tag}_elbow_pin`,
        roundedCyl(elR * 0.28, elR * 2.45, elR * 0.08, lod.smallSegs, 1, {
          axis: "x",
          at: [elPos[0] - elR * 1.225, elPos[1], elPos[2]],
        }),
        { mat: railMat, tris: triCountRevolve(6, lod.smallSegs) },
      );
      boltList.push([elPos[0] + elR * 1.22, elPos[1], elPos[2]]);
    }
    b.part(
      `${tag}_forearm`,
      revolvedLimb(elR * 0.96, wrR * 0.92, forearmL - elR * 0.3, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.06,
        rx,
        at: v3Add(elPos, v3Scale(dir, elR * 0.22)),
      }),
      { mat: primaryMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_wrist_ball`,
      ellipsoid(wrR, wrR, wrR, lod.smallSegs, undefined, { at: wrPos }),
      { mat: hwMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );

    const handCenter = v3Add(wrPos, v3Scale(dir, handL * 0.44));
    if (p.hand_style === "mitten_hinged") {
      b.part(
        `${tag}_hand_paddle`,
        roundedBox(handL * 0.42, wrR * 1.15, handL * 0.78, wrR * 0.34, lod.bevelSegs, {
          rot: [rx, 0, 0],
          at: handCenter,
        }),
        { mat: primaryMat, tris: triCountBox(lod.bevelSegs) },
      );
      b.part(
        `${tag}_thumb_peg`,
        capsule(
          v3Add(wrPos, v3Add([handL * 0.2, 0, 0], v3Scale(dir, handL * 0.2))),
          v3Add(wrPos, v3Add([handL * 0.38, 0, 0], v3Scale(dir, handL * 0.56))),
          wrR * 0.34,
          wrR * 0.24,
          lod.smallSegs,
          2,
          50,
        ),
        { mat: primaryMat, tris: triCountLoft(6, lod.smallSegs) },
      );
    } else {
      b.part(
        `${tag}_palm_block`,
        roundedBox(handL * 0.42, wrR * 1.1, handL * 0.46, wrR * 0.28, lod.bevelSegs, {
          rot: [rx, 0, 0],
          at: v3Add(wrPos, v3Scale(dir, handL * 0.28)),
        }),
        { mat: primaryMat, tris: triCountBox(lod.bevelSegs) },
      );
      for (let f = 0; f < 4; f++) {
        const xf = (1.5 - f) * handL * 0.1;
        const fBase = v3Add(wrPos, v3Add([xf, 0, 0], v3Scale(dir, handL * 0.5)));
        const fTip = v3Add(fBase, v3Scale(dir, handL * (0.44 - Math.abs(f - 1.2) * 0.05)));
        b.part(`${tag}_finger_${f + 1}`, capsule(fBase, fTip, wrR * 0.22, wrR * 0.18, lod.smallSegs, 2, 50), {
          mat: primaryMat,
          tris: triCountLoft(6, lod.smallSegs),
        });
      }
      b.part(
        `${tag}_thumb`,
        capsule(
          v3Add(wrPos, v3Add([handL * 0.22, 0, 0], v3Scale(dir, handL * 0.22))),
          v3Add(wrPos, v3Add([handL * 0.38, 0, 0], v3Scale(dir, handL * 0.55))),
          wrR * 0.26,
          wrR * 0.2,
          lod.smallSegs,
          2,
          50,
        ),
        { mat: primaryMat, tris: triCountLoft(6, lod.smallSegs) },
      );
    }
  }

  // Legs (straight vertical for clean museum stance on base).
  const hipJointY = hipHalfW * 0.56;
  const thighL = legH * 0.49;
  const shinL = legH * 0.51;
  const kneeZ = ankleZ + shinL;
  const thR = 0.044 * H * bSqrt;
  const knR = 0.03 * H * bSqrt;
  const akR = 0.022 * H * bSqrt;

  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`leg_${tag}`);
    const ly = side * hipJointY;
    b.part(
      `${tag}_hip_ball`,
      ellipsoid(thR * 0.88, thR * 0.88, thR * 0.88, lod.jointSegs, undefined, {
        at: [0, ly, hipZ],
      }),
      { mat: hwMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    b.part(
      `${tag}_thigh`,
      revolvedLimb(thR * 0.96, knR * 0.96, thighL - thR * 0.2, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.07,
        at: [0, ly, hipZ - thR * 0.15],
      }),
      { mat: primaryMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_knee_ball`,
      ellipsoid(knR, knR, knR, lod.jointSegs, undefined, {
        at: [0, ly, kneeZ],
      }),
      { mat: hwMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
    );
    if (p.include_joint_hardware && lod.showSecondary) {
      b.part(
        `${tag}_knee_pin`,
        roundedCyl(knR * 0.26, knR * 2.4, knR * 0.08, lod.smallSegs, 1, {
          axis: "y",
          at: [0, ly - knR * 1.2, kneeZ],
        }),
        { mat: railMat, tris: triCountRevolve(6, lod.smallSegs) },
      );
    }
    b.part(
      `${tag}_shin`,
      revolvedLimb(knR * 0.96, akR * 0.98, shinL - knR * 0.2, lod.limbSegs, lod.arcSteps, {
        dir: -1,
        bulge: 1.15,
        bulgeAt: 0.34,
        at: [0, ly, kneeZ - knR * 0.15],
      }),
      { mat: primaryMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );
    b.part(
      `${tag}_ankle_ball`,
      ellipsoid(akR, akR, akR, lod.smallSegs, undefined, {
        at: [0, ly, ankleZ],
      }),
      { mat: hwMat, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );

    const footLen = 0.145 * H;
    const footW = 0.056 * H;
    if (p.foot_style === "wedge_block") {
      b.part(
        `${tag}_foot_wedge`,
        roundedBox(footLen, footW, footH, footH * 0.2, lod.bevelSegs, {
          z0: z0,
          at: [footLen * 0.24, ly, z0 + footH * 0.5],
        }),
        { mat: primaryMat, tris: triCountBox(lod.bevelSegs) },
      );
    } else {
      b.part(
        `${tag}_foot_heel`,
        roundedBox(footLen * 0.58, footW, footH, footH * 0.24, lod.bevelSegs, {
          at: [0.02 * footLen, ly, z0 + footH * 0.5],
        }),
        { mat: primaryMat, tris: triCountBox(lod.bevelSegs) },
      );
      b.part(
        `${tag}_foot_toe`,
        roundedBox(footLen * 0.44, footW * 1.04, footH * 0.58, footH * 0.2, lod.bevelSegs, {
          at: [footLen * 0.54, ly, z0 + footH * 0.29],
        }),
        { mat: primaryMat, tris: triCountBox(lod.bevelSegs) },
      );
      if (p.include_joint_hardware && lod.showSecondary) {
        b.part(
          `${tag}_foot_hinge`,
          roundedCyl(footH * 0.18, footW * 1.18, footH * 0.05, lod.smallSegs, 1, {
            axis: "y",
            at: [footLen * 0.31, ly - footW * 0.59, z0 + footH * 0.28],
          }),
          { mat: hwMat, tris: triCountRevolve(6, lod.smallSegs) },
        );
      }
    }
  }

  if (boltList.length > 0) {
    const bp = b.temp("joint_bolt", boltProto(0.005 * H, 0.005 * H, "x"), railMat);
    b.inst(bp, boltList, { group: "torso", trisPerInst: 24 });
  }

  return b.build();
}

export const mannequinTemplate = defineTemplate({
  id: "mannequin",
  category: "characters",
  title: "Articulated Artist Mannequin",
  description:
    "Poseable studio mannequin with ball-and-hinge joints, transverse pins, brass/steel collars, optional datum seam lines, multiple head/hand/foot styles, and a weighted stand with vertical steel rail and waist clamp.",
  keywords: [
    "mannequin",
    "lay figure",
    "artist figure",
    "dress form",
    "wooden mannequin",
    "crash dummy",
    "dummy",
    "tailor form",
    "studio figure",
    "poseable",
  ],
  unit: "m",
  params: MANNEQUIN_PARAMS,
  estimateTris: (_p, detail) => {
    return bundledCharTris(detail, "human") + (detail === "draft" ? 0 : 120);
  },
  generate: (p, detail) => buildOrganicMannequin(p, detail),
});

// ===========================================================================
// 3. HUMANOID MECH ROBOT (`robot_humanoid`)
// ===========================================================================

const ROBOT_HUMANOID_PARAMS = {
  height: {
    type: "number",
    default: 1.92,
    min: 1.2,
    max: 3.2,
    step: 0.02,
    unit: "m",
    description: "Overall mech height from rubberized sole pads to head crown.",
  },
  armor_bulk: {
    type: "number",
    default: 1.0,
    min: 0.72,
    max: 1.42,
    step: 0.02,
    description: "Armor slab thickness and torso/limb muscular bulk.",
  },
  shoulder_width_ratio: {
    type: "number",
    default: 1.05,
    min: 0.85,
    max: 1.35,
    step: 0.01,
    description: "Shoulder frame width multiplier.",
  },
  waist_taper: {
    type: "number",
    default: 0.78,
    min: 0.62,
    max: 0.96,
    step: 0.01,
    description: "Ratio of narrow hydraulic waist core to chest width.",
  },
  a_pose_deg: {
    type: "number",
    default: 24,
    min: 14,
    max: 45,
    step: 1,
    unit: "deg",
    description: "Outward A-pose angle for arms.",
  },
  primary_color: {
    type: "enum",
    default: "white",
    options: ["white", "silver", "gunmetal", "olive", "orange", "red", "blue", "sand"],
    description: "Primary painted armor plate finish.",
  },
  accent_color: {
    type: "enum",
    default: "orange",
    options: ["orange", "blue", "red", "gold", "black", "gray"],
    description: "Secondary accent trim, latch, and stripe color.",
  },
  frame_metal: {
    type: "enum",
    default: "titanium",
    options: ["anodized_black", "titanium", "steel", "brushed", "aluminum"],
    description: "Endoskeleton, actuator drums, and hinge bracket finish.",
  },
  visor_glow: {
    type: "enum",
    default: "blue",
    options: ["blue", "amber", "red", "green", "cool"],
    description: "Emissive optical sensor / core glow color.",
  },
  head_style: {
    type: "enum",
    default: "visor_helm",
    options: ["visor_helm", "sensor_array", "dome_pod", "mech_angular"],
    description: "Head turret and optical array silhouette.",
  },
  chest_style: {
    type: "enum",
    default: "cockpit_bay",
    options: ["cockpit_bay", "arc_core", "vented_plate"],
    description: "Front torso assembly: recessed cockpit bay, glowing reactor core, or louvered armor.",
  },
  backpack_type: {
    type: "enum",
    default: "twin_rotor",
    options: ["twin_rotor", "jet_thruster", "battery_pack", "none"],
    description: "Dorsal module: shrouded lift rotors, vectored jets, removable battery cells, or clean back.",
  },
  include_rails: {
    type: "boolean",
    default: true,
    description: "Add tubular steel grab rails and roll-bar cages across shoulders and cockpit.",
  },
  include_pistons: {
    type: "boolean",
    default: true,
    description: "Add dual-stage hydraulic actuator pistons on neck, waist, and calves.",
  },
  include_bolts: {
    type: "boolean",
    default: true,
    description: "Scatter instanced hex bolts across hatches, pauldrons, knees, and backpack mounts.",
  },
  include_antennas: {
    type: "boolean",
    default: true,
    description: "Add twin swept comms antennas on head or shoulder pylon.",
  },
  finger_count: {
    type: "integer",
    default: 4,
    min: 3,
    max: 5,
    step: 1,
    description: "Number of articulated manipulator fingers (plus thumb) per hand.",
  },
  pauldron_style: {
    type: "enum",
    default: "layered",
    options: ["rounded", "angled", "layered"],
    description: "Shoulder armor cowling geometry.",
  },
  foot_type: {
    type: "enum",
    default: "dual_toe",
    options: ["dual_toe", "industrial_pad", "heavy_claw"],
    description: "Foot stabilizer assembly resting flat at z = 0.",
  },
  panel_detail: {
    type: "boolean",
    default: true,
    description: "Add beveled armor plate layering, panel reveals, hinged hip skirts, and cooling louvers.",
  },
} as const;

type RobotHumanoidParams = InferParams<typeof ROBOT_HUMANOID_PARAMS>;

function emissiveMat(glow: RobotHumanoidParams["visor_glow"]): string {
  const map: Readonly<Record<typeof glow, MaterialKey>> = {
    blue: "emissiveBlue",
    amber: "emissiveAmber",
    red: "emissiveRed",
    green: "emissiveGreen",
    cool: "emissiveCool",
  };
  return mat(map[glow]);
}

function buildRobotHumanoid(p: RobotHumanoidParams, detail: Detail): string {
  const lod = getCharLOD(detail);
  const H = p.height;
  const bulk = p.armor_bulk;
  const bSqrt = Math.sqrt(bulk);

  const armorMat = paintMat(p.primary_color, p.primary_color === "silver" ? 0.65 : 0.28, 0.26, "armor");
  const accentMat = paintMat(p.accent_color, 0.35, 0.3, "accent");
  const frameMat = metalMat(p.frame_metal);
  const chromeMat = metalMat("chrome");
  const boltMat = metalMat("brushed");
  const rubberMat = mat("rubber");
  const canopyMat = mat("glassTinted");
  const glowMat = emissiveMat(p.visor_glow);

  const footH = 0.056 * H;
  const headH = 0.118 * H;
  const neckH = 0.042 * H;
  const legH = 0.455 * H;
  const torsoH = H - headH - neckH - footH - legH;
  const ankleZ = footH;
  const hipZ = ankleZ + legH;
  const chestZ = hipZ + 0.64 * torsoH;
  const shoulderZ = hipZ + 0.85 * torsoH;
  const torsoTopZ = hipZ + torsoH;
  const neckTopZ = torsoTopZ + neckH;

  const chestW = 0.27 * H * bSqrt;
  const chestD = 0.165 * H * bulk;
  const shoulderY = Math.max(chestW * 0.58, 0.165 * H * p.shoulder_width_ratio * bSqrt);
  const hipY = 0.088 * H * bSqrt;
  const waistR = clamp(chestW * 0.38 * p.waist_taper, 0.04 * H, chestW * 0.48);

  const b = new ScriptBuilder("m", detail, `Humanoid Mech Robot (${p.chest_style}/${p.backpack_type}, ${fmt(H)}m)`);
  const boltXPos: Vec3[] = [];
  const boltYPos: Vec3[] = [];

  // --- Pelvis, Hip Drums, Hinged Side Skirts ---
  b.setGroup("pelvis");
  b.part(
    "pelvis_core",
    roundedBox(chestD * 0.78, hipY * 1.9, 0.11 * H, 0.012 * H, lod.bevelSegs, {
      at: [0, 0, hipZ + 0.025 * H],
    }),
    { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
  );
  b.part(
    "pelvis_codpiece",
    roundedBox(chestD * 0.58, hipY * 0.72, 0.125 * H, 0.014 * H, lod.bevelSegs, {
      at: [chestD * 0.26, 0, hipZ + 0.01 * H],
    }),
    { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
  );
  b.part(
    "pelvis_rear_bumper",
    roundedBox(chestD * 0.42, hipY * 1.48, 0.095 * H, 0.012 * H, lod.bevelSegs, {
      at: [-chestD * 0.32, 0, hipZ + 0.03 * H],
    }),
    { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
  );

  // Side hinged hip armor skirts + barrel hinges.
  if (p.panel_detail && lod.showSecondary) {
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      const skirtY = side * (hipY * 1.38);
      b.part(
        `${tag}_hip_hinge`,
        roundedCyl(0.012 * H, chestD * 0.62, 0.003 * H, lod.smallSegs, 1, {
          axis: "x",
          at: [-chestD * 0.31, skirtY * 0.92, hipZ + 0.072 * H],
        }),
        { mat: frameMat, tris: triCountRevolve(6, lod.smallSegs) },
      );
      b.part(
        `${tag}_hip_skirt`,
        roundedBox(chestD * 0.72, 0.018 * H * bulk, 0.125 * H, 0.005 * H, lod.bevelSegs, {
          rot: [side * -14, 0, 0],
          at: [0, skirtY, hipZ + 0.012 * H],
        }),
        { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
      );
      b.part(
        `${tag}_hip_skirt_trim`,
        roundedBox(chestD * 0.64, 0.022 * H * bulk, 0.018 * H, 0.003 * H, lod.bevelSegs, {
          rot: [side * -14, 0, 0],
          at: [0, skirtY * 1.01, hipZ - 0.038 * H],
        }),
        { mat: accentMat, tris: triCountBox(lod.bevelSegs) },
      );
    }
  }

  // --- Waist Spine & Hydraulic Pistons ---
  b.setGroup("torso");
  const spineH = chestZ - hipZ + 0.02 * H;
  b.part(
    "waist_spine_core",
    revolvedLimb(waistR * 0.92, waistR * 1.04, spineH, lod.limbSegs, lod.arcSteps, {
      dir: 1,
      capStart: false,
      capEnd: false,
      grooveAt: 0.45,
      grooveDepth: waistR * 0.16,
      at: [0, 0, hipZ + 0.035 * H],
    }),
    { mat: frameMat, tris: triCountRevolve(lod.arcSteps + 6, lod.limbSegs) },
  );
  if (p.include_pistons && lod.showSecondary) {
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      emitPiston(
        b,
        `${tag}_waist_piston_front`,
        [chestD * 0.24, side * waistR * 0.85, hipZ + 0.07 * H],
        [chestD * 0.34, side * waistR * 1.25, chestZ - 0.04 * H],
        0.012 * H,
        lod.smallSegs,
        frameMat,
        chromeMat,
        "torso",
      );
      emitPiston(
        b,
        `${tag}_waist_piston_rear`,
        [-chestD * 0.28, side * waistR * 0.92, hipZ + 0.07 * H],
        [-chestD * 0.3, side * waistR * 1.32, chestZ - 0.02 * H],
        0.014 * H,
        lod.smallSegs,
        frameMat,
        chromeMat,
        "torso",
      );
    }
  }

  // --- Chest Armor & Cockpit / Core Bay ---
  const chestBoxH = torsoTopZ - (chestZ - 0.08 * H);
  const chestBoxZ = torsoTopZ - chestBoxH * 0.5;
  b.part(
    "chest_chassis",
    roundedBox(chestD * 0.94, chestW * 0.88, chestBoxH * 0.92, 0.016 * H, lod.bevelSegs, {
      at: [0, 0, chestBoxZ],
    }),
    { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
  );
  // Layered beveled shoulder-chest side cowlings (panel reveal gaps!).
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.part(
      `${tag}_chest_slab`,
      roundedBox(chestD * 0.92, chestW * 0.28, chestBoxH * 0.88, 0.015 * H, lod.bevelSegs, {
        at: [chestD * 0.08, side * chestW * 0.36, chestBoxZ + 0.01 * H],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      `${tag}_collar_guard`,
      roundedBox(chestD * 0.66, chestW * 0.2, 0.048 * H * bulk, 0.01 * H, lod.bevelSegs, {
        rot: [0, -14, 0],
        at: [chestD * 0.14, side * chestW * 0.26, torsoTopZ - 0.008 * H],
      }),
      { mat: accentMat, tris: triCountBox(lod.bevelSegs) },
    );
    boltXPos.push([chestD * 0.54, side * chestW * 0.36, chestBoxZ + chestBoxH * 0.32]);
    boltXPos.push([chestD * 0.54, side * chestW * 0.36, chestBoxZ - chestBoxH * 0.28]);
  }

  const frontFaceX = chestD * 0.54;
  if (p.chest_style === "cockpit_bay") {
    const bayW = chestW * 0.44;
    const bayH = chestBoxH * 0.56;
    const frameT = 0.016 * H * bulk;
    const frameD = 0.032 * H * bulk;
    // Recessed dark cockpit interior backing + inner console silhouette.
    b.part(
      "cockpit_recess_back",
      roundedBox(0.025 * H, bayW, bayH, 0.005 * H, 1, {
        at: [frontFaceX - 0.018 * H, 0, chestBoxZ],
      }),
      { mat: mat("plasticGlossBlack"), tris: triCountBox(1) },
    );
    if (lod.showSecondary) {
      b.part(
        "cockpit_seat_back",
        roundedBox(0.02 * H, bayW * 0.55, bayH * 0.62, 0.005 * H, 1, {
          rot: [0, -12, 0],
          at: [frontFaceX - 0.008 * H, 0, chestBoxZ - bayH * 0.06],
        }),
        { mat: mat("anodizedBlack"), tris: triCountBox(1) },
      );
      b.part(
        "cockpit_hud_glow",
        roundedBox(0.008 * H, bayW * 0.42, bayH * 0.14, 0.002 * H, 1, {
          at: [frontFaceX + 0.008 * H, 0, chestBoxZ + bayH * 0.12],
        }),
        { mat: glowMat, tris: triCountBox(1) },
      );
    }
    // 4-sided beveled hatch frame surround (watertight, zero hole-bevel risk!).
    b.part(
      "cockpit_frame_top",
      roundedBox(frameD, bayW + frameT * 2, frameT, frameT * 0.25, lod.bevelSegs, {
        at: [frontFaceX + frameD * 0.25, 0, chestBoxZ + bayH * 0.5 + frameT * 0.4],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "cockpit_frame_bottom",
      roundedBox(frameD, bayW + frameT * 2, frameT, frameT * 0.25, lod.bevelSegs, {
        at: [frontFaceX + frameD * 0.25, 0, chestBoxZ - bayH * 0.5 - frameT * 0.4],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    for (const side of [1, -1] as const) {
      b.part(
        `cockpit_frame_${side === 1 ? "left" : "right"}`,
        roundedBox(frameD, frameT, bayH + frameT * 0.4, frameT * 0.25, lod.bevelSegs, {
          at: [frontFaceX + frameD * 0.25, side * (bayW * 0.5 + frameT * 0.4), chestBoxZ],
        }),
        { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
      );
      boltXPos.push([frontFaceX + frameD * 0.72, side * (bayW * 0.5 + frameT * 0.4), chestBoxZ + bayH * 0.42]);
      boltXPos.push([frontFaceX + frameD * 0.72, side * (bayW * 0.5 + frameT * 0.4), chestBoxZ - bayH * 0.42]);
    }
    // Curved tinted glass canopy dome.
    b.part(
      "cockpit_canopy_glass",
      ellipsoid(0.036 * H * bulk, bayW * 0.5, bayH * 0.48, lod.headSegs, lod.headRings, {
        at: [frontFaceX + 0.008 * H, 0, chestBoxZ],
      }),
      { mat: canopyMat, tris: triCountSphere(lod.headSegs, lod.headRings) },
    );
    // Lower twin hatch hinges + latch bar.
    b.part(
      "cockpit_hinge_l",
      roundedCyl(0.008 * H, bayW * 0.24, 0.002 * H, lod.smallSegs, 1, {
        axis: "y",
        at: [frontFaceX + frameD * 0.7, -bayW * 0.36, chestBoxZ - bayH * 0.5 - frameT * 0.4],
      }),
      { mat: frameMat, tris: triCountRevolve(6, lod.smallSegs) },
    );
    b.part(
      "cockpit_hinge_r",
      roundedCyl(0.008 * H, bayW * 0.24, 0.002 * H, lod.smallSegs, 1, {
        axis: "y",
        at: [frontFaceX + frameD * 0.7, bayW * 0.12, chestBoxZ - bayH * 0.5 - frameT * 0.4],
      }),
      { mat: frameMat, tris: triCountRevolve(6, lod.smallSegs) },
    );
    if (p.include_rails && lod.showSecondary) {
      b.part(
        "cockpit_grab_rail",
        tubeAlongPath(
          [
            [frontFaceX + 0.005 * H, -bayW * 0.52, chestBoxZ - bayH * 0.62],
            [frontFaceX + 0.048 * H, -bayW * 0.42, chestBoxZ - bayH * 0.64],
            [frontFaceX + 0.048 * H, bayW * 0.42, chestBoxZ - bayH * 0.64],
            [frontFaceX + 0.005 * H, bayW * 0.52, chestBoxZ - bayH * 0.62],
          ],
          0.0055 * H,
          { radialSegs: lod.smallSegs, smoothCurve: true, useNativeTube: true },
        ),
        { mat: accentMat, tris: 4 * 5 * 2 * lod.smallSegs },
      );
    }
  } else if (p.chest_style === "arc_core") {
    const coreR = chestW * 0.19;
    b.part(
      "arc_core_housing",
      annularDuct(coreR * 0.72, coreR * 1.18, 0.036 * H * bulk, 0.006 * H, lod.limbSegs, lod.arcSteps, {
        rot: [0, 90, 0],
        at: [frontFaceX + 0.006 * H, 0, chestBoxZ + 0.01 * H],
      }),
      { mat: frameMat, tris: triCountRevolve(lod.arcSteps * 4 + 5, lod.limbSegs) },
    );
    b.part(
      "arc_core_glow",
      roundedCyl(coreR * 0.74, 0.022 * H, 0.006 * H, lod.limbSegs, 2, {
        axis: "x",
        at: [frontFaceX - 0.004 * H, 0, chestBoxZ + 0.01 * H],
      }),
      { mat: glowMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    if (p.include_bolts && lod.showSecondary) {
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI * 2) / 6;
        boltXPos.push([
          frontFaceX + 0.026 * H,
          coreR * 0.96 * Math.cos(a),
          chestBoxZ + 0.01 * H + coreR * 0.96 * Math.sin(a),
        ]);
      }
    }
  } else {
    // Vented armor plate with horizontal cooling louvers + status LED bar.
    b.part(
      "chest_center_plate",
      roundedBox(0.036 * H * bulk, chestW * 0.42, chestBoxH * 0.62, 0.01 * H, lod.bevelSegs, {
        at: [frontFaceX + 0.006 * H, 0, chestBoxZ],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "chest_status_led",
      roundedBox(0.014 * H, chestW * 0.28, 0.014 * H, 0.003 * H, 1, {
        at: [frontFaceX + 0.022 * H, 0, chestBoxZ + chestBoxH * 0.18],
      }),
      { mat: glowMat, tris: triCountBox(1) },
    );
    const slats = lod.showSecondary ? 4 : 2;
    for (let i = 0; i < slats; i++) {
      b.part(
        `chest_louver_${i + 1}`,
        roundedBox(0.018 * H, chestW * 0.34, 0.009 * H, 0.002 * H, 1, {
          rot: [0, 22, 0],
          at: [frontFaceX + 0.022 * H, 0, chestBoxZ - chestBoxH * 0.02 - i * 0.022 * H],
        }),
        { mat: frameMat, tris: triCountBox(1) },
      );
    }
  }

  // Top shoulder grab rails / roll bars.
  if (p.include_rails && lod.showSecondary) {
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      b.part(
        `${tag}_shoulder_rail`,
        tubeAlongPath(
          [
            [chestD * 0.16, side * chestW * 0.34, torsoTopZ - 0.005 * H],
            [chestD * 0.1, side * chestW * 0.34, torsoTopZ + 0.042 * H],
            [-chestD * 0.24, side * chestW * 0.34, torsoTopZ + 0.042 * H],
            [-chestD * 0.28, side * chestW * 0.34, torsoTopZ - 0.005 * H],
          ],
          0.0055 * H,
          { radialSegs: lod.smallSegs, smoothCurve: true, useNativeTube: true },
        ),
        { mat: frameMat, tris: 4 * 5 * 2 * lod.smallSegs },
      );
    }
  }

  // --- Dorsal Backpack (Shrouded Twin Rotors / Jet Thrusters / Battery Pack) ---
  if (p.backpack_type !== "none") {
    b.setGroup("backpack");
    const packX = -chestD * 0.62;
    b.part(
      "backpack_frame",
      roundedBox(0.085 * H * bulk, chestW * 0.62, chestBoxH * 0.72, 0.012 * H, lod.bevelSegs, {
        at: [packX, 0, chestBoxZ + 0.01 * H],
      }),
      { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "backpack_shell",
      roundedBox(0.068 * H * bulk, chestW * 0.5, chestBoxH * 0.58, 0.012 * H, lod.bevelSegs, {
        at: [packX - 0.028 * H * bulk, 0, chestBoxZ + 0.01 * H],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );

    if (p.backpack_type === "twin_rotor") {
      const ductR = 0.072 * H * bSqrt;
      const ductH = 0.042 * H * bSqrt;
      for (const side of [1, -1] as const) {
        const tag = side === 1 ? "left" : "right";
        const rY = side * (chestW * 0.52);
        const rZ = torsoTopZ + 0.032 * H;
        const rX = packX - 0.04 * H;
        // Cantilever boom joining backpack to rotor nacelle hinge.
        b.part(
          `${tag}_rotor_boom`,
          capsule([packX, side * chestW * 0.28, chestBoxZ + chestBoxH * 0.22], [rX, rY * 0.85, rZ], 0.018 * H, 0.015 * H, lod.smallSegs, 2, 48),
          { mat: frameMat, tris: triCountLoft(6, lod.smallSegs) },
        );
        b.part(
          `${tag}_rotor_hinge`,
          roundedCyl(0.02 * H, 0.04 * H, 0.004 * H, lod.smallSegs, 1, {
            axis: "x",
            at: [rX - 0.02 * H, rY * 0.72, rZ],
          }),
          { mat: accentMat, tris: triCountRevolve(6, lod.smallSegs) },
        );
        // Closed annular shrouded duct + spinner cone + 4 pitched rotor blades.
        b.part(
          `${tag}_rotor_shroud`,
          annularDuct(ductR * 0.78, ductR, ductH, 0.008 * H, lod.limbSegs, lod.arcSteps, {
            at: [rX, rY, rZ],
          }),
          { mat: armorMat, tris: triCountRevolve(lod.arcSteps * 4 + 5, lod.limbSegs) },
        );
        b.part(
          `${tag}_rotor_hub`,
          roundedCyl(ductR * 0.22, ductH * 0.88, ductR * 0.08, lod.limbSegs, lod.arcSteps, {
            at: [rX, rY, rZ - ductH * 0.34],
          }),
          { mat: frameMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
        );
        for (let bi = 0; bi < 4; bi++) {
          const deg = bi * 90 + 22;
          const [bx, by] = rotXY(ductR * 0.48, 0, deg);
          b.part(
            `${tag}_rotor_blade_${bi + 1}`,
            roundedBox(ductR * 0.62, ductR * 0.14, 0.005 * H, 0.0016 * H, 1, {
              rot: [16, 0, deg],
              at: [rX + bx, rY + by, rZ],
            }),
            { mat: mat("carbonFiber"), tris: triCountBox(1) },
          );
        }
        // Cross guard struts under rotor hub.
        if (lod.showSecondary) {
          b.part(
            `${tag}_rotor_strut`,
            roundedBox(ductR * 1.65, 0.01 * H, 0.01 * H, 0.002 * H, 1, {
              at: [rX, rY, rZ - ductH * 0.22],
            }),
            { mat: frameMat, tris: triCountBox(1) },
          );
        }
      }
    } else if (p.backpack_type === "jet_thruster") {
      for (const side of [1, -1] as const) {
        const tag = side === 1 ? "left" : "right";
        const ty = side * chestW * 0.18;
        b.part(
          `${tag}_thruster_nozzle`,
          revolvedLimb(0.03 * H * bSqrt, 0.044 * H * bSqrt, 0.085 * H, lod.limbSegs, lod.arcSteps, {
            dir: -1,
            capStart: false,
            capEnd: false,
            ry: -20,
            at: [packX - 0.04 * H, ty, chestBoxZ - 0.02 * H],
          }),
          { mat: frameMat, tris: triCountRevolve(lod.arcSteps + 6, lod.limbSegs) },
        );
        b.part(
          `${tag}_thruster_core`,
          roundedCyl(0.024 * H * bSqrt, 0.025 * H, 0.005 * H, lod.smallSegs, 1, {
            rot: [0, -20, 0],
            at: [packX - 0.068 * H, ty, chestBoxZ - 0.092 * H],
          }),
          { mat: mat("emissiveAfterburner"), tris: triCountRevolve(6, lod.smallSegs) },
        );
      }
    } else {
      // Removable dual battery cells with grab rails + LED status strips.
      for (const side of [1, -1] as const) {
        const tag = side === 1 ? "left" : "right";
        b.part(
          `${tag}_battery_cell`,
          roundedBox(0.056 * H * bulk, chestW * 0.2, chestBoxH * 0.56, 0.008 * H, lod.bevelSegs, {
            at: [packX - 0.058 * H * bulk, side * chestW * 0.14, chestBoxZ],
          }),
          { mat: accentMat, tris: triCountBox(lod.bevelSegs) },
        );
        b.part(
          `${tag}_battery_led`,
          roundedBox(0.012 * H, chestW * 0.1, 0.02 * H, 0.002 * H, 1, {
            at: [packX - 0.088 * H * bulk, side * chestW * 0.14, chestBoxZ + chestBoxH * 0.16],
          }),
          { mat: glowMat, tris: triCountBox(1) },
        );
      }
    }
    if (p.include_rails && lod.showSecondary) {
      b.part(
        "backpack_rail",
        tubeAlongPath(
          [
            [packX - 0.03 * H, -chestW * 0.22, chestBoxZ + chestBoxH * 0.3],
            [packX - 0.088 * H, -chestW * 0.18, chestBoxZ + chestBoxH * 0.34],
            [packX - 0.088 * H, chestW * 0.18, chestBoxZ + chestBoxH * 0.34],
            [packX - 0.03 * H, chestW * 0.22, chestBoxZ + chestBoxH * 0.3],
          ],
          0.005 * H,
          { radialSegs: lod.smallSegs, smoothCurve: true, useNativeTube: true },
        ),
        { mat: chromeMat, tris: 4 * 5 * 2 * lod.smallSegs },
      );
    }
  }

  // --- Head Turret & Neck Actuators ---
  b.setGroup("head");
  const neckR = 0.034 * H * bSqrt;
  b.part(
    "neck_column",
    revolvedLimb(neckR * 1.15, neckR * 0.92, neckH + 0.02 * H, lod.limbSegs, lod.arcSteps, {
      dir: 1,
      grooveAt: 0.5,
      grooveDepth: neckR * 0.14,
      at: [0, 0, torsoTopZ - 0.01 * H],
    }),
    { mat: frameMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
  );
  if (p.include_pistons && lod.showSecondary) {
    for (const side of [1, -1] as const) {
      emitPiston(
        b,
        `${side === 1 ? "left" : "right"}_neck_piston`,
        [-0.018 * H, side * neckR * 1.35, torsoTopZ - 0.004 * H],
        [0.012 * H, side * neckR * 0.95, neckTopZ + 0.012 * H],
        0.007 * H,
        lod.smallSegs,
        frameMat,
        chromeMat,
        "head",
      );
    }
  }

  const headZ = neckTopZ + headH * 0.45;
  const hW = headH * 0.72 * bSqrt;
  const hD = headH * 0.88 * bSqrt;
  if (p.head_style === "visor_helm") {
    b.part(
      "head_helm",
      roundedBox(hD, hW, headH * 0.88, headH * 0.2, lod.bevelSegs, {
        at: [0.006 * H, 0, headZ],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "head_visor_band",
      roundedBox(hD * 0.34, hW * 0.92, headH * 0.28, headH * 0.05, lod.bevelSegs, {
        at: [hD * 0.38, 0, headZ + headH * 0.06],
      }),
      { mat: mat("plasticGlossBlack"), tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "head_visor_glow",
      roundedBox(hD * 0.14, hW * 0.78, headH * 0.1, headH * 0.02, 1, {
        at: [hD * 0.51, 0, headZ + headH * 0.06],
      }),
      { mat: glowMat, tris: triCountBox(1) },
    );
    b.part(
      "head_jaw_guard",
      roundedBox(hD * 0.42, hW * 0.68, headH * 0.24, headH * 0.04, lod.bevelSegs, {
        at: [hD * 0.34, 0, headZ - headH * 0.24],
      }),
      { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
    );
  } else if (p.head_style === "sensor_array") {
    b.part(
      "head_housing",
      roundedBox(hD * 0.94, hW * 1.02, headH * 0.72, headH * 0.1, lod.bevelSegs, {
        at: [0, 0, headZ],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "head_main_lens_bezel",
      roundedCyl(headH * 0.22, 0.028 * H, 0.004 * H, lod.limbSegs, 2, {
        axis: "x",
        at: [hD * 0.42, 0, headZ],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      "head_main_lens",
      roundedCyl(headH * 0.16, 0.03 * H, 0.003 * H, lod.limbSegs, 1, {
        axis: "x",
        at: [hD * 0.43, 0, headZ],
      }),
      { mat: glowMat, tris: triCountRevolve(6, lod.limbSegs) },
    );
    for (const side of [1, -1] as const) {
      b.part(
        `head_aux_lens_${side === 1 ? "l" : "r"}`,
        roundedCyl(headH * 0.09, 0.024 * H, 0.002 * H, lod.smallSegs, 1, {
          axis: "x",
          at: [hD * 0.42, side * hW * 0.32, headZ + headH * 0.08],
        }),
        { mat: glowMat, tris: triCountRevolve(6, lod.smallSegs) },
      );
    }
  } else if (p.head_style === "dome_pod") {
    b.part(
      "head_dome",
      ellipsoid(hD * 0.56, hW * 0.58, headH * 0.52, lod.headSegs, lod.headRings, {
        at: [0, 0, headZ],
      }),
      { mat: armorMat, tris: triCountSphere(lod.headSegs, lod.headRings) },
    );
    b.part(
      "head_eye_ring",
      annularDuct(headH * 0.14, headH * 0.22, 0.026 * H, 0.004 * H, lod.limbSegs, 2, {
        rot: [0, 90, 0],
        at: [hD * 0.48, 0, headZ + headH * 0.04],
      }),
      { mat: frameMat, tris: triCountRevolve(13, lod.limbSegs) },
    );
    b.part(
      "head_eye_core",
      roundedCyl(headH * 0.145, 0.022 * H, 0.004 * H, lod.limbSegs, 1, {
        axis: "x",
        at: [hD * 0.46, 0, headZ + headH * 0.04],
      }),
      { mat: glowMat, tris: triCountRevolve(6, lod.limbSegs) },
    );
  } else {
    // Faceted low-profile armored command head.
    b.part(
      "head_command_core",
      roundedBox(hD * 1.05, hW * 0.9, headH * 0.78, headH * 0.06, 1, {
        rot: [0, 8, 0],
        at: [0.008 * H, 0, headZ],
      }),
      { mat: armorMat, tris: triCountBox(1) },
    );
    b.part(
      "head_crest_fin",
      roundedBox(hD * 0.9, hW * 0.16, headH * 0.28, headH * 0.03, 1, {
        at: [0.002 * H, 0, headZ + headH * 0.42],
      }),
      { mat: accentMat, tris: triCountBox(1) },
    );
    for (const side of [1, -1] as const) {
      b.part(
        `head_optic_slit_${side === 1 ? "l" : "r"}`,
        roundedBox(0.016 * H, hW * 0.26, headH * 0.08, 0.002 * H, 1, {
          rot: [0, 0, side * -12],
          at: [hD * 0.52, side * hW * 0.2, headZ + headH * 0.05],
        }),
        { mat: glowMat, tris: triCountBox(1) },
      );
    }
  }
  // Ear comms rotary pods + optional whip antennas.
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.part(
      `${tag}_ear_pod`,
      roundedCyl(headH * 0.17, 0.022 * H, 0.004 * H, lod.smallSegs, 1, {
        axis: "y",
        at: [0, side * (hW * 0.5 - 0.005 * H) - (side === -1 ? 0.022 * H : 0), headZ],
      }),
      { mat: frameMat, tris: triCountRevolve(6, lod.smallSegs) },
    );
    if (p.include_antennas) {
      b.part(
        `${tag}_antenna`,
        capsule(
          [-hD * 0.08, side * hW * 0.52, headZ + headH * 0.1],
          [-hD * 0.34, side * hW * 0.58, headZ + headH * 1.15],
          0.0048 * H,
          0.0022 * H,
          lod.smallSegs,
          2,
          50,
        ),
        { mat: accentMat, tris: triCountLoft(6, lod.smallSegs) },
      );
    }
  }

  // --- Arms: Rotary Shoulder Drums, Pauldrons, Elbow Clevis Hinges, Manipulators ---
  const upperArmL = 0.184 * H;
  const forearmL = 0.156 * H;
  const handL = 0.095 * H;
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`arm_${tag}`);
    const shPos: Vec3 = [0, side * shoulderY, shoulderZ];
    const [dY, dZ] = rotYZ(0, -1, side * p.a_pose_deg);
    const dir: Vec3 = [0, dY, dZ];
    const elPos = v3Add(shPos, v3Scale(dir, upperArmL));
    const wrPos = v3Add(elPos, v3Scale(dir, forearmL));
    const rx = side * p.a_pose_deg;

    // Rotary shoulder drum actuator.
    b.part(
      `${tag}_shoulder_rotor`,
      roundedCyl(0.044 * H * bSqrt, 0.056 * H * bSqrt, 0.008 * H, lod.limbSegs, lod.arcSteps, {
        axis: "x",
        at: [-0.028 * H * bSqrt, shPos[1], shPos[2]],
      }),
      { mat: frameMat, tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) },
    );

    // Pauldron armor styles.
    if (p.pauldron_style === "rounded") {
      b.part(
        `${tag}_pauldron`,
        ellipsoid(0.068 * H * bulk, 0.056 * H * bulk, 0.062 * H * bulk, lod.jointSegs, undefined, {
          rot: [side * 20, 0, 0],
          at: [0, shPos[1] + side * 0.02 * H, shPos[2] + 0.026 * H],
        }),
        { mat: armorMat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
      );
    } else if (p.pauldron_style === "angled") {
      b.part(
        `${tag}_pauldron`,
        roundedBox(0.118 * H * bulk, 0.095 * H * bulk, 0.088 * H * bulk, 0.012 * H, lod.bevelSegs, {
          rot: [side * 24, 0, 0],
          at: [0, shPos[1] + side * 0.022 * H, shPos[2] + 0.03 * H],
        }),
        { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
      );
    } else {
      b.part(
        `${tag}_pauldron_upper`,
        roundedBox(0.12 * H * bulk, 0.09 * H * bulk, 0.056 * H * bulk, 0.01 * H, lod.bevelSegs, {
          rot: [side * 22, 0, 0],
          at: [0, shPos[1] + side * 0.02 * H, shPos[2] + 0.042 * H],
        }),
        { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
      );
      b.part(
        `${tag}_pauldron_lower`,
        roundedBox(0.105 * H * bulk, 0.034 * H * bulk, 0.068 * H * bulk, 0.008 * H, lod.bevelSegs, {
          rot: [side * 34, 0, 0],
          at: [0, shPos[1] + side * 0.054 * H * bulk, shPos[2] - 0.008 * H],
        }),
        { mat: accentMat, tris: triCountBox(lod.bevelSegs) },
      );
    }
    boltYPos.push([0, shPos[1] + side * 0.068 * H * bulk, shPos[2] + 0.02 * H]);

    // Upper arm endoskeleton + beveled armor cuff.
    b.part(
      `${tag}_upper_arm_frame`,
      revolvedLimb(0.028 * H * bSqrt, 0.024 * H * bSqrt, upperArmL, lod.limbSegs, 2, {
        dir: -1,
        rx,
        at: shPos,
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_upper_arm_armor`,
      roundedBox(0.064 * H * bulk, 0.062 * H * bulk, upperArmL * 0.62, 0.01 * H, lod.bevelSegs, {
        rot: [rx, 0, 0],
        at: v3Add(shPos, v3Scale(dir, upperArmL * 0.48)),
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );

    // Elbow clevis hinge: rotary drum + chrome axle pin.
    b.part(
      `${tag}_elbow_rotor`,
      roundedCyl(0.028 * H * bSqrt, 0.056 * H * bSqrt, 0.005 * H, lod.limbSegs, 2, {
        axis: "y",
        at: [elPos[0], elPos[1] - 0.028 * H * bSqrt, elPos[2]],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_elbow_pin`,
      roundedCyl(0.01 * H, 0.066 * H * bSqrt, 0.002 * H, lod.smallSegs, 1, {
        axis: "y",
        at: [elPos[0], elPos[1] - 0.033 * H * bSqrt, elPos[2]],
      }),
      { mat: chromeMat, tris: triCountRevolve(6, lod.smallSegs) },
    );

    // Forearm armored gauntlet + wrist collar.
    b.part(
      `${tag}_forearm_frame`,
      revolvedLimb(0.025 * H * bSqrt, 0.02 * H * bSqrt, forearmL, lod.limbSegs, 2, {
        dir: -1,
        rx,
        at: elPos,
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_forearm_armor`,
      roundedBox(0.06 * H * bulk, 0.056 * H * bulk, forearmL * 0.68, 0.01 * H, lod.bevelSegs, {
        rot: [rx, 0, 0],
        at: v3Add(elPos, v3Scale(dir, forearmL * 0.5)),
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    if (p.panel_detail && lod.showSecondary) {
      b.part(
        `${tag}_forearm_fin`,
        roundedBox(0.014 * H, 0.024 * H * bulk, forearmL * 0.52, 0.003 * H, 1, {
          rot: [rx, 0, 0],
          at: v3Add(elPos, v3Add([0, side * 0.032 * H * bulk, 0], v3Scale(dir, forearmL * 0.48))),
        }),
        { mat: accentMat, tris: triCountBox(1) },
      );
    }

    // Mechanical palm + articulated manipulator digits.
    const palmL = handL * 0.48;
    const palmW = handL * 0.52;
    const palmT = 0.024 * H * bSqrt;
    b.part(
      `${tag}_hand_palm`,
      roundedBox(palmW, palmT, palmL, palmT * 0.25, lod.bevelSegs, {
        rot: [rx, 0, 0],
        at: v3Add(wrPos, v3Scale(dir, palmL * 0.52)),
      }),
      { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
    );
    const fCount = p.finger_count;
    for (let f = 0; f < fCount; f++) {
      const frac = fCount === 1 ? 0 : (f / (fCount - 1) - 0.5) * 0.78;
      const fx = frac * palmW;
      const fBase = v3Add(wrPos, v3Add([fx, 0, 0], v3Scale(dir, palmL * 0.96)));
      const fMid = v3Add(fBase, v3Scale(dir, handL * 0.3));
      const fTip = v3Add(fMid, v3Add([0, -side * handL * 0.08, 0], v3Scale(dir, handL * 0.24)));
      b.part(`${tag}_finger_${f + 1}a`, capsule(fBase, fMid, 0.0068 * H, 0.006 * H, lod.smallSegs, 2, 42), {
        mat: frameMat,
        tris: triCountLoft(6, lod.smallSegs),
      });
      b.part(`${tag}_finger_${f + 1}b`, capsule(fMid, fTip, 0.0058 * H, 0.0048 * H, lod.smallSegs, 2, 42), {
        mat: armorMat,
        tris: triCountLoft(6, lod.smallSegs),
      });
    }
    const thStart = v3Add(wrPos, v3Add([palmW * 0.48, 0, 0], v3Scale(dir, palmL * 0.38)));
    const thEnd = v3Add(thStart, v3Add([handL * 0.22, -side * handL * 0.06, 0], v3Scale(dir, handL * 0.34)));
    b.part(`${tag}_thumb`, capsule(thStart, thEnd, 0.0074 * H, 0.0056 * H, lod.smallSegs, 2, 42), {
      mat: frameMat,
      tris: triCountLoft(6, lod.smallSegs),
    });
  }

  // --- Legs: Hip Rotors, Thigh Armor, Knee Hinge Shield, Calf Pistons, Feet ---
  const thighL = legH * 0.48;
  const shinL = legH * 0.52;
  const kneeZ = ankleZ + shinL;
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`leg_${tag}`);
    const ly = side * hipY;
    b.part(
      `${tag}_hip_drum`,
      roundedCyl(0.044 * H * bSqrt, 0.058 * H * bSqrt, 0.006 * H, lod.limbSegs, 2, {
        axis: "y",
        at: [0, ly - 0.029 * H * bSqrt, hipZ],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_thigh_frame`,
      revolvedLimb(0.036 * H * bSqrt, 0.032 * H * bSqrt, thighL, lod.limbSegs, 2, {
        dir: -1,
        at: [0, ly, hipZ],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_thigh_armor`,
      roundedBox(0.098 * H * bulk, 0.088 * H * bulk, thighL * 0.68, 0.012 * H, lod.bevelSegs, {
        at: [0.01 * H, ly, hipZ - thighL * 0.48],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );

    // Knee double-hinge rotor + bolted knee armor pad.
    b.part(
      `${tag}_knee_rotor`,
      roundedCyl(0.034 * H * bSqrt, 0.072 * H * bSqrt, 0.006 * H, lod.limbSegs, 2, {
        axis: "y",
        at: [0, ly - 0.036 * H * bSqrt, kneeZ],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_knee_pad`,
      roundedBox(0.038 * H * bulk, 0.074 * H * bulk, 0.088 * H * bulk, 0.01 * H, lod.bevelSegs, {
        at: [0.052 * H * bulk, ly, kneeZ + 0.008 * H],
      }),
      { mat: accentMat, tris: triCountBox(lod.bevelSegs) },
    );
    boltXPos.push([0.072 * H * bulk, ly + 0.022 * H, kneeZ + 0.03 * H]);
    boltXPos.push([0.072 * H * bulk, ly - 0.022 * H, kneeZ + 0.03 * H]);

    // Shin greave + rear calf piston.
    b.part(
      `${tag}_shin_frame`,
      revolvedLimb(0.032 * H * bSqrt, 0.028 * H * bSqrt, shinL, lod.limbSegs, 2, {
        dir: -1,
        at: [0, ly, kneeZ],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );
    b.part(
      `${tag}_shin_greave`,
      roundedBox(0.086 * H * bulk, 0.078 * H * bulk, shinL * 0.68, 0.012 * H, lod.bevelSegs, {
        at: [0.014 * H, ly, kneeZ - shinL * 0.5],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    if (p.include_pistons && lod.showSecondary) {
      emitPiston(
        b,
        `${tag}_calf_piston`,
        [-0.044 * H * bulk, ly, kneeZ - 0.02 * H],
        [-0.042 * H * bulk, ly, ankleZ + 0.028 * H],
        0.011 * H,
        lod.smallSegs,
        frameMat,
        chromeMat,
        `leg_${tag}`,
      );
    }

    // Ankle clevis yoke.
    b.part(
      `${tag}_ankle_rotor`,
      roundedCyl(0.028 * H * bSqrt, 0.078 * H * bSqrt, 0.005 * H, lod.limbSegs, 2, {
        axis: "y",
        at: [0, ly - 0.039 * H * bSqrt, ankleZ + 0.006 * H],
      }),
      { mat: frameMat, tris: triCountRevolve(8, lod.limbSegs) },
    );

    // Foot assemblies resting flat on z = 0 rubberized soles.
    const soleH = 0.016 * H;
    b.part(
      `${tag}_foot_bridge`,
      roundedBox(0.095 * H * bulk, 0.082 * H * bulk, footH * 0.72, 0.008 * H, lod.bevelSegs, {
        at: [0.012 * H, ly, soleH + footH * 0.36],
      }),
      { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      `${tag}_heel_spur`,
      roundedBox(0.068 * H * bulk, 0.064 * H * bulk, footH * 0.56, 0.007 * H, lod.bevelSegs, {
        at: [-0.056 * H * bulk, ly, soleH + footH * 0.24],
      }),
      { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      `${tag}_heel_sole`,
      roundedBox(0.074 * H * bulk, 0.068 * H * bulk, soleH, 0.004 * H, 1, {
        at: [-0.056 * H * bulk, ly, soleH * 0.5],
      }),
      { mat: rubberMat, tris: triCountBox(1) },
    );

    if (p.foot_type === "dual_toe") {
      for (const tSide of [1, -1] as const) {
        const ty = ly + tSide * 0.025 * H * bulk;
        b.part(
          `${tag}_toe_armor_${tSide === 1 ? "l" : "r"}`,
          roundedBox(0.084 * H * bulk, 0.036 * H * bulk, footH * 0.44, 0.006 * H, lod.bevelSegs, {
            at: [0.088 * H * bulk, ty, soleH + footH * 0.22],
          }),
          { mat: armorMat, tris: triCountBox(lod.bevelSegs) },
        );
        b.part(
          `${tag}_toe_sole_${tSide === 1 ? "l" : "r"}`,
          roundedBox(0.088 * H * bulk, 0.038 * H * bulk, soleH, 0.004 * H, 1, {
            at: [0.088 * H * bulk, ty, soleH * 0.5],
          }),
          { mat: rubberMat, tris: triCountBox(1) },
        );
      }
    } else if (p.foot_type === "industrial_pad") {
      b.part(
        `${tag}_toe_pad_armor`,
        roundedBox(0.1 * H * bulk, 0.092 * H * bulk, footH * 0.46, 0.008 * H, lod.bevelSegs, {
          at: [0.086 * H * bulk, ly, soleH + footH * 0.23],
        }),
        { mat: accentMat, tris: triCountBox(lod.bevelSegs) },
      );
      b.part(
        `${tag}_toe_pad_sole`,
        roundedBox(0.104 * H * bulk, 0.096 * H * bulk, soleH, 0.004 * H, 1, {
          at: [0.086 * H * bulk, ly, soleH * 0.5],
        }),
        { mat: rubberMat, tris: triCountBox(1) },
      );
    } else {
      for (let c = -1; c <= 1; c++) {
        b.part(
          `${tag}_claw_toe_${c + 2}`,
          roundedBox(0.094 * H * bulk, 0.022 * H * bulk, footH * 0.42, 0.005 * H, lod.bevelSegs, {
            at: [0.09 * H * bulk, ly + c * 0.032 * H * bulk, soleH + footH * 0.2],
          }),
          { mat: frameMat, tris: triCountBox(lod.bevelSegs) },
        );
        b.part(
          `${tag}_claw_sole_${c + 2}`,
          roundedBox(0.096 * H * bulk, 0.024 * H * bulk, soleH, 0.003 * H, 1, {
            at: [0.09 * H * bulk, ly + c * 0.032 * H * bulk, soleH * 0.5],
          }),
          { mat: rubberMat, tris: triCountBox(1) },
        );
      }
    }
  }

  // Instanced hex bolts across chest hatch, pauldrons, and knees.
  if (p.include_bolts && lod.showMicro) {
    const bpX = b.temp("hex_bolt_x", boltProto(0.006 * H, 0.006 * H, "x"), boltMat);
    const bpY = b.temp("hex_bolt_y", boltProto(0.006 * H, 0.006 * H, "y"), boltMat);
    b.inst(bpX, boltXPos, { group: "torso", trisPerInst: 24 });
    b.inst(bpY, boltYPos, { group: "torso", trisPerInst: 24 });
  }

  return b.build();
}

export const robotHumanoidTemplate = defineTemplate({
  id: "robot_humanoid",
  category: "characters",
  title: "Humanoid Mech Robot",
  description:
    "Industrial armored humanoid mech with beveled layered plates, recessed cockpit sensor bay with tinted canopy & grab rails, shrouded twin ducted rotors or thrusters, hydraulic pistons, clevis hinge joints, articulated hands, and instanced hex bolts.",
  keywords: [
    "robot",
    "humanoid robot",
    "mech",
    "mecha",
    "android",
    "cyborg",
    "automaton",
    "sci-fi",
    "exosuit",
    "cockpit",
    "rotor",
  ],
  unit: "m",
  params: ROBOT_HUMANOID_PARAMS,
  estimateTris: (p, detail) => {
    const lod = getCharLOD(detail);
    return (
      34 * triCountBox(lod.bevelSegs) +
      10 * triCountRevolve(lod.arcSteps * 2 + 4, lod.limbSegs) +
      (p.backpack_type === "twin_rotor" ? 2 * triCountRevolve(lod.arcSteps * 4 + 5, lod.limbSegs) + 8 * triCountBox(1) : 0) +
      (p.include_pistons && lod.showSecondary ? 24 * triCountLoft(6, lod.smallSegs) : 0) +
      (p.include_rails && lod.showSecondary ? 4 * 20 * lod.smallSegs : 0) +
      (p.chest_style === "cockpit_bay" ? triCountSphere(lod.headSegs, lod.headRings) : 0) +
      p.finger_count * 4 * triCountLoft(6, lod.smallSegs)
    );
  },
  generate: buildRobotHumanoid,
});

// ===========================================================================
// 4. QUADRUPED DOG (`quadruped_dog`)
// ===========================================================================

const QUADRUPED_DOG_PARAMS = {
  breed_type: {
    type: "enum",
    default: "retriever",
    options: ["retriever", "shepherd", "greyhound", "bulldog", "spitz"],
    description: "Canine anatomical proportion archetype.",
  },
  shoulder_height: {
    type: "number",
    default: 0.58,
    min: 0.24,
    max: 0.9,
    step: 0.01,
    unit: "m",
    description: "Standing height from paws at z = 0 to top of withers/shoulders.",
  },
  body_length_ratio: {
    type: "number",
    default: 1.18,
    min: 0.95,
    max: 1.45,
    step: 0.01,
    description: "Torso length relative to shoulder height.",
  },
  chest_depth_ratio: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.25,
    step: 0.01,
    description: "Ribcage vertical depth multiplier.",
  },
  body_width_ratio: {
    type: "number",
    default: 1.0,
    min: 0.8,
    max: 1.35,
    step: 0.01,
    description: "Torso width multiplier.",
  },
  neck_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.78,
    max: 1.28,
    step: 0.01,
    description: "Neck length multiplier.",
  },
  snout_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.65,
    max: 1.35,
    step: 0.01,
    description: "Muzzle length multiplier (shortened on bulldog automatically).",
  },
  head_scale: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.25,
    step: 0.01,
    description: "Head size multiplier.",
  },
  ear_style: {
    type: "enum",
    default: "floppy",
    options: ["floppy", "erect", "semi_flop", "cropped"],
    description: "Ear carriage style.",
  },
  ear_size_ratio: {
    type: "number",
    default: 1.0,
    min: 0.7,
    max: 1.4,
    step: 0.02,
    description: "Relative ear length and width.",
  },
  tail_style: {
    type: "enum",
    default: "curved_up",
    options: ["curved_up", "saber", "curled_spitz", "docked"],
    description: "Tail curve silhouette.",
  },
  tail_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.6,
    max: 1.35,
    step: 0.02,
    description: "Relative tail length.",
  },
  leg_thickness_ratio: {
    type: "number",
    default: 1.0,
    min: 0.78,
    max: 1.35,
    step: 0.02,
    description: "Bone and paw girth multiplier.",
  },
  coat_color: {
    type: "enum",
    default: "golden",
    options: ["golden", "brown", "black", "white", "gray", "tan"],
    description: "Primary matte fur coat color.",
  },
  accent_color: {
    type: "enum",
    default: "cream",
    options: ["cream", "black", "white", "brown", "tan"],
    description: "Chest ruff, muzzle, and paw accent fur color.",
  },
  include_collar: {
    type: "boolean",
    default: true,
    description: "Add leather collar, brass buckle hinge, D-ring, and hanging ID tag.",
  },
  collar_color: {
    type: "enum",
    default: "red",
    options: ["red", "blue", "brown", "black", "green"],
    description: "Collar and harness strap color.",
  },
  include_harness: {
    type: "boolean",
    default: false,
    description: "Add chest walking harness with sternum pad, webbing rails, buckle hinges, and rivets.",
  },
  show_claws: {
    type: "boolean",
    default: true,
    description: "Add individual keratin claws on every toe.",
  },
  show_muzzle_detail: {
    type: "boolean",
    default: true,
    description: "Add sculpted nose pad, parted jaw bevel, eyebrows, and glossy eyes.",
  },
} as const;

type QuadrupedDogParams = InferParams<typeof QUADRUPED_DOG_PARAMS>;

const DOG_BREEDS: Readonly<
  Record<
    QuadrupedDogParams["breed_type"],
    {
      lenMul: number;
      widthMul: number;
      chestMul: number;
      tuckMul: number;
      snoutMul: number;
      neckDeg: number;
      legMul: number;
    }
  >
> = {
  retriever: { lenMul: 1.0, widthMul: 1.0, chestMul: 1.0, tuckMul: 0.25, snoutMul: 1.0, neckDeg: 46, legMul: 1.0 },
  shepherd: { lenMul: 1.05, widthMul: 0.96, chestMul: 1.04, tuckMul: 0.28, snoutMul: 1.12, neckDeg: 50, legMul: 1.04 },
  greyhound: { lenMul: 1.08, widthMul: 0.72, chestMul: 1.16, tuckMul: 0.44, snoutMul: 1.24, neckDeg: 56, legMul: 1.12 },
  bulldog: { lenMul: 0.88, widthMul: 1.28, chestMul: 1.12, tuckMul: 0.14, snoutMul: 0.44, neckDeg: 38, legMul: 0.82 },
  spitz: { lenMul: 0.96, widthMul: 1.04, chestMul: 1.02, tuckMul: 0.22, snoutMul: 0.92, neckDeg: 54, legMul: 0.96 },
};

function coatMat(name: string, colorName: string): string {
  const palette: Readonly<Record<string, Rgb>> = {
    golden: [0.68, 0.48, 0.22],
    brown: [0.32, 0.19, 0.11],
    black: [0.06, 0.06, 0.07],
    white: [0.89, 0.88, 0.85],
    gray: [0.46, 0.46, 0.48],
    tan: [0.64, 0.46, 0.29],
    cream: [0.86, 0.79, 0.66],
    bay: [0.38, 0.17, 0.08],
    chestnut: [0.54, 0.22, 0.1],
    palomino: [0.78, 0.62, 0.36],
    dark_brown: [0.16, 0.1, 0.07],
    slate: [0.22, 0.26, 0.32],
    blue: [0.16, 0.36, 0.62],
    green: [0.14, 0.42, 0.22],
    red: [0.66, 0.16, 0.12],
    gold: [0.84, 0.64, 0.18],
    yellow: [0.9, 0.76, 0.2],
    ivory: [0.9, 0.86, 0.76],
    orange: [0.86, 0.42, 0.1],
  };
  return customMat(name, palette[colorName] ?? [0.5, 0.4, 0.3], 0, 0.86);
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function buildQuadrupedDog(p: QuadrupedDogParams, detail: Detail): string {
  const lod = getCharLOD(detail);
  const br = DOG_BREEDS[p.breed_type];
  const SH = p.shoulder_height;
  const bodyL = SH * p.body_length_ratio * br.lenMul;
  const bodyHalfW = 0.175 * SH * p.body_width_ratio * br.widthMul;
  const chestD = 0.41 * SH * p.chest_depth_ratio * br.chestMul;
  const chestBotZ = clamp(SH - chestD * 1.18, SH * 0.34, SH * 0.56);
  const bellyBotZ = clamp(chestBotZ + chestD * br.tuckMul, chestBotZ + 0.02 * SH, SH * 0.72);
  const frontX = bodyL * 0.44;
  const rearX = -bodyL * 0.56;
  const withersZ = SH;
  const croupZ = SH * (p.breed_type === "shepherd" ? 0.88 : 0.96);

  const furPrimary = coatMat("dog_coat", p.coat_color);
  const furAccent = coatMat("dog_accent", p.accent_color);
  const leatherCollar = paintMat(p.collar_color, 0.04, 0.48, "collar");
  const brassMat = metalMat("brass");
  const clawMat = mat("clawHorn");

  const b = new ScriptBuilder("m", detail, `Quadruped Dog (${p.breed_type}, ${fmt(SH)}m)`);

  // --- Torso Barrel + Tuck (loftShell along X) ---
  b.setGroup("torso");
  const torsoStations = subdivideShellStations(
    [
      { pos: rearX, halfWidth: bodyHalfW * 0.54, bottom: bellyBotZ + 0.14 * SH, top: croupZ - 0.04 * SH, expTop: 0.78, expBottom: 0.78 },
      { pos: rearX + bodyL * 0.18, halfWidth: bodyHalfW * 0.9, bottom: bellyBotZ + 0.04 * SH, top: croupZ, expTop: 0.7, expBottom: 0.72 },
      { pos: rearX + bodyL * 0.42, halfWidth: bodyHalfW * 0.84, bottom: bellyBotZ, top: lerp(croupZ, withersZ, 0.45), expTop: 0.68, expBottom: 0.74 },
      { pos: rearX + bodyL * 0.72, halfWidth: bodyHalfW * 1.02, bottom: chestBotZ, top: lerp(croupZ, withersZ, 0.88), expTop: 0.64, expBottom: 0.62 },
      { pos: frontX - 0.04 * SH, halfWidth: bodyHalfW * 0.94, bottom: chestBotZ + 0.04 * SH, top: withersZ, expTop: 0.64, expBottom: 0.6 },
      { pos: frontX + 0.09 * SH, halfWidth: bodyHalfW * 0.52, bottom: chestBotZ + 0.16 * SH, top: withersZ - 0.12 * SH, expTop: 0.72, expBottom: 0.72 },
    ],
    lod.torsoRings,
  );
  b.part("torso_body", loftShell(torsoStations, lod.torsoSegs, "x", { smoothAngle: 64 }), {
    mat: furPrimary,
    tris: triCountLoft(torsoStations.length, lod.torsoSegs),
  });
  // Chest ruff accent cushion.
  b.part(
    "chest_ruff",
    ellipsoid(0.11 * SH, bodyHalfW * 0.64, chestD * 0.4, lod.jointSegs, undefined, {
      at: [frontX + 0.04 * SH, 0, lerp(chestBotZ, withersZ, 0.44)],
    }),
    { mat: furAccent, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
  );

  // --- Neck & Head ---
  b.setGroup("head");
  const neckL = 0.34 * SH * p.neck_length_ratio;
  const neckBase: Vec3 = [frontX - 0.02 * SH, 0, lerp(chestBotZ, withersZ, 0.62)];
  const [nDx, nDz] = rotXZ(neckL, 0, -br.neckDeg);
  const headAnchor: Vec3 = [neckBase[0] + nDx, 0, neckBase[2] + nDz];
  b.part(
    "neck",
    capsule(neckBase, headAnchor, bodyHalfW * 0.68, bodyHalfW * 0.54, lod.limbSegs, 3, 62),
    { mat: furPrimary, tris: triCountLoft(8, lod.limbSegs) },
  );

  // Collar / buckle / ID tag around mid-neck.
  const neckMid = v3Lerp(neckBase, headAnchor, 0.48);
  if (p.include_collar) {
    const colR = bodyHalfW * 0.62;
    b.part(
      "collar_band",
      torusRing(colR, 0.022 * SH, lod.limbSegs, lod.smallSegs, {
        rot: [0, 90 - br.neckDeg, 0],
        at: neckMid,
      }),
      { mat: leatherCollar, tris: triCountTorus(lod.limbSegs, lod.smallSegs) },
    );
    b.part(
      "collar_buckle",
      roundedBox(0.03 * SH, 0.046 * SH, 0.022 * SH, 0.004 * SH, 1, {
        at: [neckMid[0] + colR * 0.72, 0, neckMid[2] - colR * 0.62],
      }),
      { mat: brassMat, tris: triCountBox(1) },
    );
    b.part(
      "collar_id_tag",
      roundedCyl(0.026 * SH, 0.006 * SH, 0.0015 * SH, lod.smallSegs, 1, {
        axis: "x",
        at: [neckMid[0] + colR * 0.78, 0, neckMid[2] - colR * 0.88],
      }),
      { mat: brassMat, tris: triCountRevolve(6, lod.smallSegs) },
    );
  }

  // Optional chest harness with sternum plate, girth strap, grab rail, and rivets.
  if (p.include_harness) {
    b.setGroup("harness");
    const strapX = rearX + bodyL * 0.66;
    const strapMidZ = lerp(chestBotZ, withersZ, 0.5);
    b.part(
      "harness_girth_ring",
      torusRing(chestD * 0.56, 0.02 * SH, lod.torsoSegs, lod.smallSegs, {
        rot: [0, 90, 0],
        at: [strapX, 0, strapMidZ],
      }),
      { mat: leatherCollar, tris: triCountTorus(lod.torsoSegs, lod.smallSegs) },
    );
    b.part(
      "harness_sternum_pad",
      roundedBox(0.05 * SH, bodyHalfW * 0.82, 0.14 * SH, 0.012 * SH, lod.bevelSegs, {
        at: [frontX + 0.095 * SH, 0, lerp(chestBotZ, withersZ, 0.44)],
      }),
      { mat: leatherCollar, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "harness_saddle_pad",
      roundedBox(0.18 * SH, bodyHalfW * 1.48, 0.032 * SH, 0.008 * SH, lod.bevelSegs, {
        at: [strapX, 0, withersZ + 0.01 * SH],
      }),
      { mat: leatherCollar, tris: triCountBox(lod.bevelSegs) },
    );
    if (lod.showSecondary) {
      b.part(
        "harness_grab_rail",
        tubeAlongPath(
          [
            [strapX - 0.05 * SH, 0, withersZ + 0.018 * SH],
            [strapX - 0.035 * SH, 0, withersZ + 0.068 * SH],
            [strapX + 0.035 * SH, 0, withersZ + 0.068 * SH],
            [strapX + 0.05 * SH, 0, withersZ + 0.018 * SH],
          ],
          0.011 * SH,
          { radialSegs: lod.smallSegs, smoothCurve: true, useNativeTube: true },
        ),
        { mat: metalMat("anodized_black"), tris: 4 * 5 * 2 * lod.smallSegs },
      );
    }
    b.setGroup("head");
  }

  // Head + Snout with distinct forehead "stop".
  const hs = p.head_scale;
  const skullL = 0.24 * SH * hs;
  const skullW = 0.185 * SH * hs * (p.breed_type === "bulldog" ? 1.24 : p.breed_type === "greyhound" ? 0.8 : 1.0);
  const skullH = 0.195 * SH * hs;
  const snoutL = 0.175 * SH * hs * p.snout_length_ratio * br.snoutMul;
  const headPitch = 10;
  const headCenter = v3Add(headAnchor, [0.06 * SH * hs, 0, 0.03 * SH * hs]);

  b.part(
    "head_cranium",
    ellipsoid(skullL * 0.56, skullW * 0.52, skullH * 0.5, lod.headSegs, lod.headRings, {
      rot: [0, headPitch, 0],
      at: headCenter,
    }),
    { mat: furPrimary, tris: triCountSphere(lod.headSegs, lod.headRings) },
  );
  const snoutBase: Vec3 = [headCenter[0] + skullL * 0.34, 0, headCenter[2] - skullH * 0.16];
  const snoutTip: Vec3 = [snoutBase[0] + snoutL, 0, snoutBase[2] - snoutL * 0.12];
  b.part(
    "head_muzzle",
    capsule(snoutBase, snoutTip, skullW * 0.32, skullW * 0.22, lod.limbSegs, 3, 58),
    { mat: furAccent, tris: triCountLoft(8, lod.limbSegs) },
  );

  if (p.show_muzzle_detail) {
    // Lower jaw + black leather rhinarium nose pad.
    b.part(
      "head_lower_jaw",
      capsule(
        [snoutBase[0] - 0.01 * SH, 0, snoutBase[2] - skullH * 0.22],
        [snoutTip[0] - 0.02 * SH, 0, snoutTip[2] - skullH * 0.12],
        skullW * 0.21,
        skullW * 0.15,
        lod.smallSegs,
        2,
        56,
      ),
      { mat: furAccent, tris: triCountLoft(6, lod.smallSegs) },
    );
    b.part(
      "nose_pad",
      ellipsoid(0.028 * SH * hs, 0.038 * SH * hs, 0.026 * SH * hs, lod.smallSegs, undefined, {
        at: [snoutTip[0] + 0.012 * SH * hs, 0, snoutTip[2] + 0.008 * SH * hs],
      }),
      { mat: mat("rubberSoft"), tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      b.part(
        `${tag}_eye`,
        ellipsoid(0.018 * SH * hs, 0.017 * SH * hs, 0.017 * SH * hs, lod.smallSegs, undefined, {
          at: [headCenter[0] + skullL * 0.36, side * skullW * 0.3, headCenter[2] + skullH * 0.12],
        }),
        { mat: mat("plasticGlossBlack"), tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
    }
  }

  // Ears (`floppy`, `erect`, `semi_flop`, `cropped`).
  const es = p.ear_size_ratio * hs;
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    const earBase: Vec3 = [headCenter[0] - skullL * 0.08, side * skullW * 0.38, headCenter[2] + skullH * 0.38];
    let earTip: Vec3;
    const r0 = 0.044 * SH * es;
    let r1 = 0.02 * SH * es;
    if (p.ear_style === "floppy") {
      earTip = [earBase[0] + 0.04 * SH * es, earBase[1] + side * 0.055 * SH * es, earBase[2] - 0.19 * SH * es];
      r1 = 0.032 * SH * es;
    } else if (p.ear_style === "erect") {
      earTip = [earBase[0] + 0.015 * SH * es, earBase[1] + side * 0.038 * SH * es, earBase[2] + 0.16 * SH * es];
      r1 = 0.01 * SH * es;
    } else if (p.ear_style === "semi_flop") {
      const earMid: Vec3 = [earBase[0], earBase[1] + side * 0.025 * SH * es, earBase[2] + 0.095 * SH * es];
      earTip = [earMid[0] + 0.065 * SH * es, earMid[1] + side * 0.035 * SH * es, earMid[2] - 0.03 * SH * es];
      b.part(`${tag}_ear_base`, capsule(earBase, earMid, r0 * 0.86, r0 * 0.65, lod.smallSegs, 2, 56), {
        mat: furPrimary,
        tris: triCountLoft(6, lod.smallSegs),
      });
      b.part(`${tag}_ear_tip`, capsule(earMid, earTip, r0 * 0.65, r1, lod.smallSegs, 2, 56), {
        mat: furPrimary,
        tris: triCountLoft(6, lod.smallSegs),
      });
      continue;
    } else {
      earTip = [earBase[0] + 0.01 * SH * es, earBase[1] + side * 0.022 * SH * es, earBase[2] + 0.095 * SH * es];
      r1 = 0.01 * SH * es;
    }
    b.part(`${tag}_ear`, capsule(earBase, earTip, r0 * 0.8, r1, lod.smallSegs, 2, 58), {
      mat: furPrimary,
      tris: triCountLoft(6, lod.smallSegs),
    });
  }

  // --- Legs (Dog Forelegs + Z-angled Hindlegs, paws strictly grounded at z = 0) ---
  const lt = p.leg_thickness_ratio * (p.breed_type === "bulldog" ? 1.24 : p.breed_type === "greyhound" ? 0.78 : 1.0);
  const legY = bodyHalfW * 0.72;
  const pawH = 0.055 * SH;
  const foreHipZ = lerp(chestBotZ, withersZ, 0.52);

  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`legs_${tag}`);
    const ly = side * legY;

    // Foreleg.
    const shPos: Vec3 = [frontX - 0.1 * SH, ly, foreHipZ];
    const elPos: Vec3 = [frontX - 0.16 * SH, ly, chestBotZ * 0.96];
    const wrPos: Vec3 = [frontX - 0.13 * SH, ly, pawH * 2.2];
    const fPawPos: Vec3 = [frontX - 0.08 * SH, ly, pawH * 0.52];
    b.part(`${tag}_front_upper`, capsule(shPos, elPos, 0.078 * SH * lt, 0.056 * SH * lt, lod.limbSegs, 2, 60), {
      mat: furPrimary,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_front_lower`, capsule(elPos, wrPos, 0.05 * SH * lt, 0.036 * SH * lt, lod.limbSegs, 2, 60), {
      mat: furPrimary,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_front_pastern`, capsule(wrPos, fPawPos, 0.035 * SH * lt, 0.034 * SH * lt, lod.smallSegs, 2, 60), {
      mat: furAccent,
      tris: triCountLoft(6, lod.smallSegs),
    });
    b.part(
      `${tag}_front_paw`,
      roundedBox(0.11 * SH * lt, 0.078 * SH * lt, pawH, pawH * 0.4, lod.bevelSegs, {
        at: [fPawPos[0] + 0.025 * SH, ly, pawH * 0.5],
      }),
      { mat: furAccent, tris: triCountBox(lod.bevelSegs) },
    );

    // Hindleg (classic Z-shaped canine stifle + hock).
    const hPos: Vec3 = [rearX + 0.14 * SH, ly * 1.04, croupZ * 0.8];
    const stPos: Vec3 = [rearX + 0.24 * SH, ly * 1.02, bellyBotZ * 0.92];
    const hkPos: Vec3 = [rearX - 0.02 * SH, ly * 0.98, SH * 0.3];
    const hPawPos: Vec3 = [rearX + 0.02 * SH, ly * 0.98, pawH * 0.52];
    b.part(`${tag}_hind_thigh`, capsule(hPos, stPos, 0.098 * SH * lt, 0.068 * SH * lt, lod.limbSegs, 3, 62), {
      mat: furPrimary,
      tris: triCountLoft(8, lod.limbSegs),
    });
    b.part(`${tag}_hind_gaskin`, capsule(stPos, hkPos, 0.062 * SH * lt, 0.038 * SH * lt, lod.limbSegs, 2, 60), {
      mat: furPrimary,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_hind_hock_joint`, ellipsoid(0.044 * SH * lt, 0.038 * SH * lt, 0.044 * SH * lt, lod.smallSegs, undefined, { at: hkPos }), {
      mat: furPrimary,
      tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)),
    });
    b.part(`${tag}_hind_meta`, capsule(hkPos, hPawPos, 0.035 * SH * lt, 0.032 * SH * lt, lod.smallSegs, 2, 60), {
      mat: furAccent,
      tris: triCountLoft(6, lod.smallSegs),
    });
    b.part(
      `${tag}_hind_paw`,
      roundedBox(0.105 * SH * lt, 0.074 * SH * lt, pawH, pawH * 0.4, lod.bevelSegs, {
        at: [hPawPos[0] + 0.022 * SH, ly * 0.98, pawH * 0.5],
      }),
      { mat: furAccent, tris: triCountBox(lod.bevelSegs) },
    );

    if (p.show_claws && lod.showSecondary) {
      for (const [px, py, label] of [
        [fPawPos[0] + 0.075 * SH * lt, ly, "f"],
        [hPawPos[0] + 0.07 * SH * lt, ly * 0.98, "h"],
      ] as const) {
        for (let ci = -1; ci <= 1; ci++) {
          b.part(
            `${tag}_${label}_claw_${ci + 2}`,
            capsule(
              [px, py + ci * 0.02 * SH * lt, pawH * 0.3],
              [px + 0.024 * SH, py + ci * 0.02 * SH * lt, 0.008 * SH],
              0.007 * SH,
              0.003 * SH,
              lod.smallSegs,
              2,
              48,
            ),
            { mat: clawMat, tris: triCountLoft(6, lod.smallSegs) },
          );
        }
      }
    }
  }

  // --- Tail ---
  b.setGroup("tail");
  const tailBase: Vec3 = [rearX + 0.02 * SH, 0, croupZ - 0.06 * SH];
  const tl = p.tail_length_ratio;
  const tPts: Vec3[] =
    p.tail_style === "docked"
      ? [tailBase, [tailBase[0] - 0.1 * SH * tl, 0, tailBase[2] + 0.06 * SH * tl]]
      : p.tail_style === "saber"
        ? [
            tailBase,
            [tailBase[0] - 0.22 * SH * tl, 0, tailBase[2] - 0.08 * SH * tl],
            [tailBase[0] - 0.44 * SH * tl, 0, tailBase[2] - 0.24 * SH * tl],
            [tailBase[0] - 0.56 * SH * tl, 0, tailBase[2] - 0.14 * SH * tl],
          ]
        : p.tail_style === "curled_spitz"
          ? [
              tailBase,
              [tailBase[0] - 0.14 * SH * tl, 0, tailBase[2] + 0.16 * SH * tl],
              [tailBase[0] - 0.06 * SH * tl, 0, tailBase[2] + 0.36 * SH * tl],
              [tailBase[0] + 0.12 * SH * tl, 0, tailBase[2] + 0.3 * SH * tl],
            ]
          : [
              tailBase,
              [tailBase[0] - 0.18 * SH * tl, 0, tailBase[2] + 0.05 * SH * tl],
              [tailBase[0] - 0.34 * SH * tl, 0, tailBase[2] + 0.2 * SH * tl],
              [tailBase[0] - 0.38 * SH * tl, 0, tailBase[2] + 0.34 * SH * tl],
            ];
  for (let i = 0; i < tPts.length - 1; i++) {
    const t0 = i / Math.max(1, tPts.length - 1);
    const t1 = (i + 1) / Math.max(1, tPts.length - 1);
    b.part(
      `tail_seg_${i + 1}`,
      capsule(tPts[i]!, tPts[i + 1]!, lerp(0.045, 0.02, t0) * SH, lerp(0.045, 0.02, t1) * SH, lod.limbSegs, 2, 60),
      { mat: i === tPts.length - 2 ? furAccent : furPrimary, tris: triCountLoft(6, lod.limbSegs) },
    );
  }

  return b.build();
}

export const quadrupedDogTemplate = defineTemplate({
  id: "quadruped_dog",
  category: "characters",
  title: "Quadruped Dog",
  description:
    "Anatomical quadruped dog with breed-tuned ribcage depth, abdominal tuck, Z-angled hindlegs, sculpted muzzle and nose pad, selectable ears and tail carriage, claws, leather collar with brass buckle/tag, and optional chest harness with grab rail.",
  keywords: [
    "dog",
    "canine",
    "puppy",
    "wolf",
    "hound",
    "quadruped",
    "pet",
    "animal",
    "retriever",
    "shepherd",
    "bulldog",
    "greyhound",
  ],
  unit: "m",
  params: QUADRUPED_DOG_PARAMS,
  estimateTris: (_p, detail) => {
    return bundledCharTris(detail, "animal") + (detail === "draft" ? 0 : 120);
  },
  generate: (p, detail) => buildOrganicDog(p, detail),
});

// ===========================================================================
// 5. QUADRUPED HORSE (`quadruped_horse`)
// ===========================================================================

const QUADRUPED_HORSE_PARAMS = {
  breed_type: {
    type: "enum",
    default: "thoroughbred",
    options: ["thoroughbred", "draft", "arabian", "quarter_horse", "pony"],
    description: "Equine breed archetype controlling barrel, leg bone, and neck crest.",
  },
  withers_height: {
    type: "number",
    default: 1.62,
    min: 1.05,
    max: 1.9,
    step: 0.01,
    unit: "m",
    description: "Standing height from hooves/shoes at z = 0 to top of withers.",
  },
  body_length_ratio: {
    type: "number",
    default: 1.04,
    min: 0.9,
    max: 1.24,
    step: 0.01,
    description: "Torso length relative to withers height.",
  },
  barrel_width_ratio: {
    type: "number",
    default: 1.0,
    min: 0.8,
    max: 1.35,
    step: 0.01,
    description: "Ribcage and hindquarters width multiplier.",
  },
  neck_arch: {
    type: "number",
    default: 1.0,
    min: 0.68,
    max: 1.42,
    step: 0.02,
    description: "Crest arch height and curve of the equine neck.",
  },
  neck_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.82,
    max: 1.22,
    step: 0.01,
    description: "Neck length multiplier.",
  },
  head_scale: {
    type: "number",
    default: 1.0,
    min: 0.85,
    max: 1.2,
    step: 0.01,
    description: "Head length and volume multiplier.",
  },
  leg_thickness_ratio: {
    type: "number",
    default: 1.0,
    min: 0.78,
    max: 1.45,
    step: 0.02,
    description: "Bone, fetlock, and hoof thickness multiplier.",
  },
  mane_style: {
    type: "enum",
    default: "flowing",
    options: ["flowing", "roached", "braided", "short"],
    description: "Mane style along neck crest.",
  },
  tail_style: {
    type: "enum",
    default: "flowing",
    options: ["flowing", "braided", "docked"],
    description: "Equine tail styling.",
  },
  coat_color: {
    type: "enum",
    default: "bay",
    options: ["bay", "black", "chestnut", "gray", "palomino", "white"],
    description: "Primary coat color.",
  },
  point_color: {
    type: "enum",
    default: "black",
    options: ["black", "dark_brown", "cream", "white", "gray"],
    description: "Color of mane, tail, lower legs, and ear tips.",
  },
  include_saddle: {
    type: "boolean",
    default: true,
    description: "Add sculpted leather saddle, pad, girth cinch, stirrup straps, and steel stirrup irons.",
  },
  include_bridle: {
    type: "boolean",
    default: true,
    description: "Add headstall bridle straps, bit bar, cheek rings, and curved reins.",
  },
  include_horseshoes: {
    type: "boolean",
    default: true,
    description: "Add beveled metallic shoes resting strictly at z = 0 beneath each hoof.",
  },
  include_feathers: {
    type: "boolean",
    default: false,
    description: "Add lower-leg fetlock feathering cuffs (auto-boosted on draft breed).",
  },
  show_withers_detail: {
    type: "boolean",
    default: true,
    description: "Sculpt defined pectoral chest muscles, shoulder slope, and croup fullness.",
  },
  include_blaze: {
    type: "boolean",
    default: true,
    description: "Add a subtle white blaze stripe along the nasal bridge.",
  },
  saddle_color: {
    type: "enum",
    default: "brown",
    options: ["brown", "tan", "black"],
    description: "Leather saddle and bridle hue.",
  },
  hardware_metal: {
    type: "enum",
    default: "brass",
    options: ["brass", "chrome", "steel", "bronze"],
    description: "Metal finish for bit rings, stirrup irons, buckles, and horseshoes.",
  },
} as const;

type QuadrupedHorseParams = InferParams<typeof QUADRUPED_HORSE_PARAMS>;

const HORSE_BREEDS: Readonly<
  Record<
    QuadrupedHorseParams["breed_type"],
    { barrelMul: number; legMul: number; neckArchMul: number; lenMul: number }
  >
> = {
  thoroughbred: { barrelMul: 0.96, legMul: 0.92, neckArchMul: 1.0, lenMul: 1.02 },
  draft: { barrelMul: 1.24, legMul: 1.32, neckArchMul: 1.12, lenMul: 1.06 },
  arabian: { barrelMul: 0.94, legMul: 0.88, neckArchMul: 1.28, lenMul: 0.96 },
  quarter_horse: { barrelMul: 1.12, legMul: 1.06, neckArchMul: 0.92, lenMul: 1.0 },
  pony: { barrelMul: 1.14, legMul: 1.08, neckArchMul: 0.95, lenMul: 0.95 },
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function buildQuadrupedHorse(p: QuadrupedHorseParams, detail: Detail): string {
  const lod = getCharLOD(detail);
  const br = HORSE_BREEDS[p.breed_type];
  const WH = p.withers_height;
  const bodyL = WH * p.body_length_ratio * br.lenMul;
  const barrelW = 0.195 * WH * p.barrel_width_ratio * br.barrelMul;
  const barrelBotZ = WH * 0.56;
  const backDipZ = WH * 0.935;
  const croupZ = WH * 0.985;
  const frontX = bodyL * 0.44;
  const rearX = -bodyL * 0.56;
  const lt = p.leg_thickness_ratio * br.legMul;

  const coat = coatMat("horse_coat", p.coat_color);
  const points = coatMat("horse_points", p.point_color);
  const hoofMat = mat("clawHorn");
  const hwMat = metalMat(p.hardware_metal);
  const shoeMat = metalMat("steel");
  const saddleMat =
    p.saddle_color === "black"
      ? mat("leatherBlack")
      : p.saddle_color === "tan"
        ? mat("leatherTan")
        : mat("leather");
  const padMat = mat("fabricNavy");

  const b = new ScriptBuilder("m", detail, `Quadruped Horse (${p.breed_type}, ${fmt(WH)}m)`);

  // --- Barrel Torso (loftShell along X) ---
  b.setGroup("torso");
  const torsoStations = subdivideShellStations(
    [
      { pos: rearX, halfWidth: barrelW * 0.54, bottom: barrelBotZ + 0.16 * WH, top: croupZ - 0.05 * WH, expTop: 0.72, expBottom: 0.72 },
      { pos: rearX + bodyL * 0.16, halfWidth: barrelW * 0.94, bottom: barrelBotZ + 0.05 * WH, top: croupZ, expTop: 0.68, expBottom: 0.68 },
      { pos: rearX + bodyL * 0.46, halfWidth: barrelW * 1.0, bottom: barrelBotZ, top: backDipZ, expTop: 0.66, expBottom: 0.64 },
      { pos: rearX + bodyL * 0.76, halfWidth: barrelW * 0.98, bottom: barrelBotZ - 0.02 * WH, top: WH, expTop: 0.62, expBottom: 0.62 },
      { pos: frontX - 0.02 * WH, halfWidth: barrelW * 0.88, bottom: barrelBotZ + 0.05 * WH, top: WH - 0.03 * WH, expTop: 0.66, expBottom: 0.64 },
      { pos: frontX + 0.12 * WH, halfWidth: barrelW * 0.52, bottom: barrelBotZ + 0.16 * WH, top: WH - 0.18 * WH, expTop: 0.72, expBottom: 0.72 },
    ],
    lod.torsoRings,
  );
  b.part("barrel_torso", loftShell(torsoStations, lod.torsoSegs, "x", { smoothAngle: 64 }), {
    mat: coat,
    tris: triCountLoft(torsoStations.length, lod.torsoSegs),
  });

  if (p.show_withers_detail && lod.showSecondary) {
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      b.part(
        `${tag}_pectoral`,
        ellipsoid(0.11 * WH, barrelW * 0.46, 0.12 * WH, lod.jointSegs, undefined, {
          at: [frontX + 0.06 * WH, side * barrelW * 0.34, barrelBotZ + 0.18 * WH],
        }),
        { mat: coat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
      );
      b.part(
        `${tag}_croup_muscle`,
        ellipsoid(0.19 * WH, barrelW * 0.54, 0.16 * WH, lod.jointSegs, undefined, {
          at: [rearX + 0.14 * WH, side * barrelW * 0.44, croupZ - 0.12 * WH],
        }),
        { mat: coat, tris: triCountSphere(lod.jointSegs, Math.round(lod.jointSegs / 2)) },
      );
    }
  }

  // --- Arched Crest Neck & Mane ---
  b.setGroup("head_neck");
  const neckL = 0.46 * WH * p.neck_length_ratio;
  const arch = p.neck_arch * br.neckArchMul;
  const n0: Vec3 = [frontX - 0.04 * WH, 0, lerp(barrelBotZ, WH, 0.64)];
  const n1: Vec3 = [n0[0] + neckL * 0.34, 0, n0[2] + neckL * 0.42 * arch];
  const n2: Vec3 = [n0[0] + neckL * 0.62, 0, n0[2] + neckL * 0.72 * arch];
  const pollPos: Vec3 = [n0[0] + neckL * 0.82, 0, n0[2] + neckL * 0.8 * arch];
  const neckSegs: readonly [Vec3, Vec3, number, number][] = [
    [n0, n1, barrelW * 0.68, barrelW * 0.54],
    [n1, n2, barrelW * 0.56, barrelW * 0.42],
    [n2, pollPos, barrelW * 0.44, barrelW * 0.31],
  ];
  for (let i = 0; i < neckSegs.length; i++) {
    const [a, c, r0, r1] = neckSegs[i]!;
    b.part(`neck_seg_${i + 1}`, capsule(a, c, r0, r1, lod.limbSegs, 3, 62), {
      mat: coat,
      tris: triCountLoft(8, lod.limbSegs),
    });
  }

  // Mane styles along the dorsal crest.
  if (p.mane_style === "roached") {
    b.part(
      "mane_roach",
      capsule(
        [n0[0] - 0.02 * WH, 0, n0[2] + 0.14 * WH],
        [pollPos[0] - 0.04 * WH, 0, pollPos[2] + 0.05 * WH],
        0.028 * WH,
        0.02 * WH,
        lod.smallSegs,
        2,
        52,
      ),
      { mat: points, tris: triCountLoft(6, lod.smallSegs) },
    );
  } else if (p.mane_style === "braided") {
    const buns = 6;
    for (let i = 0; i < buns; i++) {
      const t = (i + 0.5) / buns;
      const bp = v3Lerp(
        [n0[0] - 0.02 * WH, 0, n0[2] + 0.15 * WH],
        [pollPos[0] - 0.02 * WH, 0, pollPos[2] + 0.06 * WH],
        t,
      );
      b.part(
        `mane_braid_${i + 1}`,
        ellipsoid(0.03 * WH, 0.026 * WH, 0.038 * WH, lod.smallSegs, undefined, {
          at: [bp[0], 0.01 * WH, bp[2]],
        }),
        { mat: points, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
      );
    }
  } else {
    const strands = p.mane_style === "flowing" ? (lod.showSecondary ? 7 : 4) : 4;
    const drop = p.mane_style === "flowing" ? 0.18 * WH : 0.09 * WH;
    for (let i = 0; i < strands; i++) {
      const t = i / (strands - 1);
      const root = v3Lerp(
        [n0[0] - 0.01 * WH, 0.018 * WH, n0[2] + 0.14 * WH],
        [pollPos[0] - 0.02 * WH, 0.015 * WH, pollPos[2] + 0.05 * WH],
        t,
      );
      const tip: Vec3 = [root[0] - 0.04 * WH, root[1] + barrelW * 0.42, root[2] - drop * (0.7 + 0.35 * Math.sin(t * Math.PI))];
      b.part(`mane_lock_${i + 1}`, capsule(root, tip, 0.026 * WH, 0.012 * WH, lod.smallSegs, 2, 58), {
        mat: points,
        tris: triCountLoft(6, lod.smallSegs),
      });
    }
  }

  // --- Sculpted Equine Head ---
  const hs = p.head_scale;
  const headPitch = 46; // Nose angled gracefully down-forward.
  const headL = 0.38 * WH * hs;
  const [hxTip, hzTip] = rotXZ(headL, 0, headPitch);
  const muzzlePos: Vec3 = [pollPos[0] + hxTip, 0, pollPos[2] + hzTip];
  const jowlPos = v3Lerp(pollPos, muzzlePos, 0.24);
  b.part(
    "head_cranium",
    ellipsoid(0.11 * WH * hs, 0.068 * WH * hs, 0.088 * WH * hs, lod.headSegs, lod.headRings, {
      rot: [0, headPitch, 0],
      at: jowlPos,
    }),
    { mat: coat, tris: triCountSphere(lod.headSegs, lod.headRings) },
  );
  b.part(
    "head_bridge",
    capsule(jowlPos, muzzlePos, 0.068 * WH * hs, 0.044 * WH * hs, lod.headSegs, 3, 60),
    { mat: coat, tris: triCountLoft(8, lod.headSegs) },
  );
  b.part(
    "head_muzzle",
    ellipsoid(0.054 * WH * hs, 0.048 * WH * hs, 0.052 * WH * hs, lod.smallSegs, undefined, {
      rot: [0, headPitch, 0],
      at: muzzlePos,
    }),
    { mat: points, tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
  );
  if (p.include_blaze && lod.showSecondary) {
    const blazeTop = v3Add(jowlPos, [0.055 * WH * hs, 0, 0.055 * WH * hs]);
    const blazeBot = v3Add(muzzlePos, [0.032 * WH * hs, 0, 0.032 * WH * hs]);
    b.part(
      "head_blaze",
      capsule(blazeTop, blazeBot, 0.014 * WH * hs, 0.016 * WH * hs, lod.smallSegs, 2, 54),
      { mat: mat("plasticMatteWhite"), tris: triCountLoft(6, lod.smallSegs) },
    );
  }
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    // Alert swivel ears.
    const earBase: Vec3 = [pollPos[0] - 0.01 * WH, side * 0.04 * WH * hs, pollPos[2] + 0.055 * WH * hs];
    const earTip: Vec3 = [earBase[0] + 0.025 * WH * hs, side * 0.06 * WH * hs, earBase[2] + 0.125 * WH * hs];
    b.part(`${tag}_ear`, capsule(earBase, earTip, 0.024 * WH * hs, 0.008 * WH * hs, lod.smallSegs, 2, 56), {
      mat: points,
      tris: triCountLoft(6, lod.smallSegs),
    });
    // Eyes.
    const [ex, ez] = rotXZ(0.065 * WH * hs, 0.03 * WH * hs, headPitch);
    b.part(
      `${tag}_eye`,
      ellipsoid(0.016 * WH * hs, 0.015 * WH * hs, 0.015 * WH * hs, lod.smallSegs, undefined, {
        at: [pollPos[0] + ex, side * 0.058 * WH * hs, pollPos[2] + ez],
      }),
      { mat: mat("plasticGlossBlack"), tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );
  }

  // --- Saddle, Pad, Girth, Stirrups ---
  if (p.include_saddle) {
    b.setGroup("tack");
    const sadX = rearX + bodyL * 0.56;
    const sadZ = backDipZ + 0.01 * WH;
    b.part(
      "saddle_pad",
      roundedBox(0.38 * WH, barrelW * 1.98, 0.026 * WH, 0.008 * WH, lod.bevelSegs, {
        at: [sadX, 0, sadZ - 0.01 * WH],
      }),
      { mat: padMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "saddle_seat",
      roundedBox(0.3 * WH, barrelW * 1.18, 0.045 * WH, 0.014 * WH, lod.bevelSegs, {
        at: [sadX, 0, sadZ + 0.02 * WH],
      }),
      { mat: saddleMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "saddle_pommel",
      roundedBox(0.075 * WH, barrelW * 0.92, 0.08 * WH, 0.016 * WH, lod.bevelSegs, {
        rot: [0, -18, 0],
        at: [sadX + 0.12 * WH, 0, sadZ + 0.048 * WH],
      }),
      { mat: saddleMat, tris: triCountBox(lod.bevelSegs) },
    );
    b.part(
      "saddle_cantle",
      roundedBox(0.068 * WH, barrelW * 0.96, 0.088 * WH, 0.016 * WH, lod.bevelSegs, {
        rot: [0, 22, 0],
        at: [sadX - 0.13 * WH, 0, sadZ + 0.052 * WH],
      }),
      { mat: saddleMat, tris: triCountBox(lod.bevelSegs) },
    );
    // Girth cinch strap wrapping beneath barrel.
    b.part(
      "saddle_girth",
      torusRing((WH - barrelBotZ) * 0.51, 0.016 * WH, lod.torsoSegs, lod.smallSegs, {
        rot: [0, 90, 0],
        at: [sadX + 0.06 * WH, 0, lerp(barrelBotZ, backDipZ, 0.49)],
      }),
      { mat: saddleMat, tris: triCountTorus(lod.torsoSegs, lod.smallSegs) },
    );
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      b.part(
        `${tag}_saddle_skirt`,
        roundedBox(0.24 * WH, 0.022 * WH, 0.25 * WH, 0.008 * WH, lod.bevelSegs, {
          rot: [side * 10, 0, 0],
          at: [sadX, side * barrelW * 0.98, sadZ - 0.12 * WH],
        }),
        { mat: saddleMat, tris: triCountBox(lod.bevelSegs) },
      );
      b.part(
        `${tag}_stirrup_strap`,
        capsule(
          [sadX + 0.04 * WH, side * barrelW * 1.02, sadZ - 0.02 * WH],
          [sadX + 0.04 * WH, side * barrelW * 1.1, sadZ - 0.34 * WH],
          0.01 * WH,
          0.01 * WH,
          lod.smallSegs,
          2,
          44,
        ),
        { mat: saddleMat, tris: triCountLoft(6, lod.smallSegs) },
      );
      // Actual open steel stirrup iron rail.
      const stY = side * barrelW * 1.1;
      const stZ = sadZ - 0.34 * WH;
      b.part(
        `${tag}_stirrup_iron`,
        tubeAlongPath(
          [
            [sadX + 0.04 * WH, stY, stZ],
            [sadX + 0.095 * WH, stY, stZ - 0.045 * WH],
            [sadX + 0.095 * WH, stY, stZ - 0.095 * WH],
            [sadX - 0.015 * WH, stY, stZ - 0.095 * WH],
            [sadX - 0.015 * WH, stY, stZ - 0.045 * WH],
            [sadX + 0.04 * WH, stY, stZ],
          ],
          0.007 * WH,
          { radialSegs: lod.smallSegs, smoothCurve: true, useNativeTube: true },
        ),
        { mat: hwMat, tris: 6 * 5 * 2 * lod.smallSegs },
      );
    }
  }

  // --- Bridle, Bit Rings & Reins ---
  if (p.include_bridle) {
    b.setGroup("tack");
    const noseRingPos = v3Lerp(pollPos, muzzlePos, 0.78);
    b.part(
      "bridle_noseband",
      torusRing(0.056 * WH * hs, 0.008 * WH, lod.limbSegs, lod.smallSegs, {
        rot: [0, headPitch - 90, 0],
        at: noseRingPos,
      }),
      { mat: saddleMat, tris: triCountTorus(lod.limbSegs, lod.smallSegs) },
    );
    b.part(
      "bridle_bit_bar",
      roundedCyl(0.007 * WH, 0.135 * WH * hs, 0.002 * WH, lod.smallSegs, 1, {
        axis: "y",
        at: [muzzlePos[0] - 0.02 * WH, -0.0675 * WH * hs, muzzlePos[2] + 0.01 * WH],
      }),
      { mat: hwMat, tris: triCountRevolve(6, lod.smallSegs) },
    );
    const reinTarget: Vec3 = p.include_saddle
      ? [rearX + bodyL * 0.68, 0, backDipZ + 0.075 * WH]
      : [n0[0] + 0.08 * WH, 0, n0[2] + 0.18 * WH];
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      const bitPos: Vec3 = [muzzlePos[0] - 0.02 * WH, side * 0.072 * WH * hs, muzzlePos[2] + 0.01 * WH];
      b.part(
        `${tag}_bit_ring`,
        torusRing(0.022 * WH, 0.005 * WH, lod.smallSegs, lod.smallSegs, {
          rot: [90, 0, 0],
          at: bitPos,
        }),
        { mat: hwMat, tris: triCountTorus(lod.smallSegs, lod.smallSegs) },
      );
      b.part(
        `${tag}_cheek_strap`,
        capsule(
          bitPos,
          [pollPos[0], side * 0.06 * WH * hs, pollPos[2] + 0.02 * WH],
          0.007 * WH,
          0.007 * WH,
          lod.smallSegs,
          2,
          44,
        ),
        { mat: saddleMat, tris: triCountLoft(6, lod.smallSegs) },
      );
      b.part(
        `${tag}_rein`,
        tubeAlongPath(
          [
            bitPos,
            [lerp(bitPos[0], reinTarget[0], 0.42), side * barrelW * 0.56, lerp(bitPos[2], reinTarget[2], 0.55) - 0.12 * WH],
            [reinTarget[0], side * 0.06 * WH, reinTarget[2]],
          ],
          0.0065 * WH,
          { radialSegs: lod.smallSegs, smoothCurve: true, useNativeTube: true },
        ),
        { mat: saddleMat, tris: 3 * 5 * 2 * lod.smallSegs },
      );
    }
  }

  // --- Equine Forelegs & Hindlegs (Hooves & Shoes strictly grounded at z = 0) ---
  const shoeH = p.include_horseshoes ? 0.012 * WH : 0;
  const hoofH = 0.058 * WH;
  const legY = barrelW * 0.66;
  const doFeathers = p.include_feathers || p.breed_type === "draft";
  const shoeNailPts: Vec3[] = [];

  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`legs_${tag}`);
    const ly = side * legY;

    // Foreleg.
    const shPos: Vec3 = [frontX - 0.05 * WH, ly, lerp(barrelBotZ, WH, 0.42)];
    const elPos: Vec3 = [frontX - 0.12 * WH, ly, barrelBotZ * 0.94];
    const knPos: Vec3 = [frontX - 0.1 * WH, ly, WH * 0.32];
    const fetPos: Vec3 = [frontX - 0.11 * WH, ly, shoeH + hoofH + 0.065 * WH];
    const fHoofTop: Vec3 = [frontX - 0.075 * WH, ly, shoeH + hoofH];
    b.part(`${tag}_front_humerus`, capsule(shPos, elPos, 0.08 * WH * lt, 0.058 * WH * lt, lod.limbSegs, 2, 60), {
      mat: coat,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_front_forearm`, capsule(elPos, knPos, 0.058 * WH * lt, 0.036 * WH * lt, lod.limbSegs, 2, 60), {
      mat: coat,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_front_cannon`, capsule(knPos, fetPos, 0.032 * WH * lt, 0.028 * WH * lt, lod.limbSegs, 2, 60), {
      mat: points,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_front_pastern`, capsule(fetPos, fHoofTop, 0.028 * WH * lt, 0.034 * WH * lt, lod.smallSegs, 2, 58), {
      mat: points,
      tris: triCountLoft(6, lod.smallSegs),
    });

    // Hindleg.
    const hPos: Vec3 = [rearX + 0.14 * WH, ly * 1.04, croupZ * 0.78];
    const stPos: Vec3 = [rearX + 0.24 * WH, ly * 1.02, barrelBotZ * 0.96];
    const hkPos: Vec3 = [rearX - 0.02 * WH, ly * 0.98, WH * 0.34];
    const hFetPos: Vec3 = [rearX - 0.02 * WH, ly * 0.98, shoeH + hoofH + 0.068 * WH];
    const hHoofTop: Vec3 = [rearX + 0.02 * WH, ly * 0.98, shoeH + hoofH];
    b.part(`${tag}_hind_thigh`, capsule(hPos, stPos, 0.105 * WH * lt, 0.074 * WH * lt, lod.limbSegs, 3, 62), {
      mat: coat,
      tris: triCountLoft(8, lod.limbSegs),
    });
    b.part(`${tag}_hind_gaskin`, capsule(stPos, hkPos, 0.07 * WH * lt, 0.04 * WH * lt, lod.limbSegs, 2, 60), {
      mat: coat,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_hind_hock`, ellipsoid(0.044 * WH * lt, 0.034 * WH * lt, 0.046 * WH * lt, lod.smallSegs, undefined, { at: hkPos }), {
      mat: coat,
      tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)),
    });
    b.part(`${tag}_hind_cannon`, capsule(hkPos, hFetPos, 0.034 * WH * lt, 0.029 * WH * lt, lod.limbSegs, 2, 60), {
      mat: points,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_hind_pastern`, capsule(hFetPos, hHoofTop, 0.029 * WH * lt, 0.035 * WH * lt, lod.smallSegs, 2, 58), {
      mat: points,
      tris: triCountLoft(6, lod.smallSegs),
    });

    // Hooves & optional draft feathering cuffs & beveled horseshoes at z = 0.
    for (const [hx, hy, lbl] of [
      [fHoofTop[0], ly, "front"],
      [hHoofTop[0], ly * 0.98, "hind"],
    ] as const) {
      const rTop = 0.036 * WH * lt;
      const rBot = 0.046 * WH * lt;
      b.part(
        `${tag}_${lbl}_hoof`,
        lathe(
          [
            [0, shoeH],
            [rBot, shoeH],
            [rTop, shoeH + hoofH],
            [0, shoeH + hoofH],
          ],
          lod.limbSegs,
          { smoothAngle: 48, at: [hx, hy, 0] },
        ),
        { mat: hoofMat, tris: triCountRevolve(4, lod.limbSegs) },
      );
      if (doFeathers && lod.showSecondary) {
        b.part(
          `${tag}_${lbl}_feather_cuff`,
          lathe(
            [
              [0, shoeH + hoofH * 0.45],
              [rBot * 1.38, shoeH + hoofH * 0.45],
              [rTop * 1.15, shoeH + hoofH * 1.85],
              [0, shoeH + hoofH * 1.85],
            ],
            lod.smallSegs,
            { smoothAngle: 56, at: [hx - 0.008 * WH, hy, 0] },
          ),
          { mat: points, tris: triCountRevolve(4, lod.smallSegs) },
        );
      }
      if (p.include_horseshoes) {
        b.part(
          `${tag}_${lbl}_horseshoe`,
          annularDuct(rBot * 0.62, rBot * 1.04, shoeH, shoeH * 0.18, lod.limbSegs, 1, {
            at: [hx, hy, shoeH * 0.5],
          }),
          { mat: shoeMat, tris: triCountRevolve(9, lod.limbSegs) },
        );
        if (lod.showMicro) {
          for (let n = -1; n <= 1; n++) {
            const a = n * 0.6;
            shoeNailPts.push([hx + rBot * 0.85 * Math.cos(a), hy + rBot * 0.85 * Math.sin(a), shoeH * 0.9]);
          }
        }
      }
    }
  }
  if (shoeNailPts.length > 0) {
    const np = b.temp("shoe_nail", boltProto(0.004 * WH, 0.004 * WH, "z"), hwMat);
    b.inst(np, shoeNailPts, { group: "legs_left", trisPerInst: 24 });
  }

  // --- Tail ---
  b.setGroup("tail");
  const tailDock: Vec3 = [rearX + 0.01 * WH, 0, croupZ - 0.08 * WH];
  const tDrop = p.tail_style === "docked" ? 0.24 * WH : 0.62 * WH;
  const tailTip: Vec3 = [rearX - 0.18 * WH, 0, croupZ - 0.08 * WH - tDrop];
  const strands = p.tail_style === "flowing" ? (lod.showSecondary ? 5 : 3) : 1;
  for (let i = 0; i < strands; i++) {
    const offY = strands > 1 ? ((i / (strands - 1)) - 0.5) * 0.075 * WH : 0;
    const mid: Vec3 = [rearX - 0.15 * WH, offY, croupZ - 0.08 * WH - tDrop * 0.34];
    b.part(`tail_a_${i + 1}`, capsule(tailDock, mid, 0.042 * WH, 0.036 * WH, lod.smallSegs, 2, 60), {
      mat: points,
      tris: triCountLoft(6, lod.smallSegs),
    });
    b.part(
      `tail_b_${i + 1}`,
      capsule(mid, [tailTip[0] + (i % 2) * 0.02 * WH, offY * 1.4, tailTip[2]], 0.036 * WH, 0.016 * WH, lod.smallSegs, 2, 60),
      { mat: points, tris: triCountLoft(6, lod.smallSegs) },
    );
  }

  return b.build();
}

export const quadrupedHorseTemplate = defineTemplate({
  id: "quadruped_horse",
  category: "characters",
  title: "Quadruped Horse",
  description:
    "Realistic equine silhouette with breed presets, arched crested neck, flowing/braided/roached mane, sculpted head with facial blaze, hoof & horseshoe ground contact at z = 0, optional leather saddle with steel stirrup irons, bridle, and curved reins.",
  keywords: [
    "horse",
    "equine",
    "stallion",
    "mare",
    "pony",
    "draft horse",
    "thoroughbred",
    "arabian",
    "saddle",
    "quadruped",
    "animal",
  ],
  unit: "m",
  params: QUADRUPED_HORSE_PARAMS,
  estimateTris: (_p, detail) => {
    return bundledCharTris(detail, "animal") + (detail === "draft" ? 0 : 120);
  },
  generate: (p, detail) => buildOrganicHorse(p, detail),
});

// ===========================================================================
// 6. ARTICULATED BIRD (`bird`)
// ===========================================================================

const BIRD_PARAMS = {
  species_style: {
    type: "enum",
    default: "eagle",
    options: ["eagle", "songbird", "owl", "crow", "parrot"],
    description: "Avian posture, brow, head, and foot toe-layout preset.",
  },
  body_height: {
    type: "number",
    default: 0.48,
    min: 0.14,
    max: 0.95,
    step: 0.01,
    unit: "m",
    description: "Standing height from talon grip / ground contact to crown of head.",
  },
  wingspan_ratio: {
    type: "number",
    default: 2.35,
    min: 1.6,
    max: 3.2,
    step: 0.05,
    description: "Total spread wingspan relative to body_height.",
  },
  wing_pose: {
    type: "enum",
    default: "spread",
    options: ["folded", "spread", "gliding", "mantling"],
    description: "Wing articulation state.",
  },
  wing_elevation_deg: {
    type: "number",
    default: 16,
    min: -15,
    max: 45,
    step: 1,
    unit: "deg",
    description: "Dihedral angle for spread/gliding/mantling wings.",
  },
  body_plumpness: {
    type: "number",
    default: 1.0,
    min: 0.78,
    max: 1.35,
    step: 0.02,
    description: "Breast keel fullness and torso girth multiplier.",
  },
  neck_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.75,
    max: 1.35,
    step: 0.02,
    description: "Neck height multiplier.",
  },
  beak_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.7,
    max: 1.45,
    step: 0.02,
    description: "Beak protrusion length multiplier.",
  },
  beak_hook: {
    type: "number",
    default: 0.75,
    min: 0.0,
    max: 1.0,
    step: 0.05,
    description: "Curvature hook factor (0 = conical songbird beak, 1 = hooked raptor beak).",
  },
  tail_length_ratio: {
    type: "number",
    default: 1.0,
    min: 0.7,
    max: 1.45,
    step: 0.02,
    description: "Tail rectrices length multiplier.",
  },
  tail_fan_deg: {
    type: "number",
    default: 48,
    min: 12,
    max: 85,
    step: 1,
    unit: "deg",
    description: "Horizontal spread angle across the tail fan.",
  },
  primary_feathers: {
    type: "integer",
    default: 8,
    min: 5,
    max: 10,
    step: 1,
    description: "Slotted primary flight feathers per spread wing.",
  },
  secondary_feathers: {
    type: "integer",
    default: 6,
    min: 4,
    max: 9,
    step: 1,
    description: "Overlapping secondary flight feathers per spread wing.",
  },
  tail_feathers: {
    type: "integer",
    default: 9,
    min: 5,
    max: 11,
    step: 1,
    description: "Individual fanned rectrices in the tail.",
  },
  plumage_color: {
    type: "enum",
    default: "brown",
    options: ["brown", "black", "white", "blue", "green", "red", "slate"],
    description: "Primary wing and torso plumage color.",
  },
  secondary_color: {
    type: "enum",
    default: "white",
    options: ["white", "cream", "gold", "slate", "black", "red"],
    description: "Head, tail, and accent plumage color.",
  },
  beak_color: {
    type: "enum",
    default: "gold",
    options: ["gold", "yellow", "black", "ivory", "orange"],
    description: "Keratin beak finish.",
  },
  include_perch: {
    type: "boolean",
    default: true,
    description: "Mount bird gripping a gnarled perch branch on a weighted chamfered plinth.",
  },
  show_feather_layering: {
    type: "boolean",
    default: true,
    description: "Add upper wing covert feather rows and sculpted mantle collar.",
  },
  show_crest: {
    type: "boolean",
    default: false,
    description: "Add fanned crown crest feathers (or owl ear tufts).",
  },
} as const;

type BirdParams = InferParams<typeof BIRD_PARAMS>;

const BIRD_SPECIES: Readonly<
  Record<
    BirdParams["species_style"],
    { pitchDeg: number; headMul: number; legFrac: number; zygodactyl: boolean; brow: boolean }
  >
> = {
  eagle: { pitchDeg: 40, headMul: 1.0, legFrac: 0.25, zygodactyl: false, brow: true },
  songbird: { pitchDeg: 28, headMul: 0.98, legFrac: 0.24, zygodactyl: false, brow: false },
  owl: { pitchDeg: 58, headMul: 1.32, legFrac: 0.21, zygodactyl: true, brow: false },
  crow: { pitchDeg: 34, headMul: 0.95, legFrac: 0.26, zygodactyl: false, brow: false },
  parrot: { pitchDeg: 48, headMul: 1.18, legFrac: 0.2, zygodactyl: true, brow: false },
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function buildBird(p: BirdParams, detail: Detail): string {
  const lod = getCharLOD(detail);
  const sp = BIRD_SPECIES[p.species_style];
  const H = p.body_height;
  const pl = p.body_plumpness;

  const pMat = coatMat("plumage_main", p.plumage_color);
  const sMat = coatMat("plumage_accent", p.secondary_color);
  const bMat = coatMat("beak", p.beak_color);
  const clawMat = mat("clawHorn");
  const legMat = customMat("bird_leg", [0.68, 0.52, 0.22], 0, 0.62);

  // Perch geometry (when enabled, talons grip directly atop perch branch!).
  const plinthH = p.include_perch ? clamp(0.065 * H, 0.018, 0.06) : 0;
  const perchR = p.include_perch ? clamp(0.042 * H, 0.01, 0.045) : 0;
  const perchZ = p.include_perch ? plinthH + 0.22 * H : 0;
  const footGripZ = p.include_perch ? perchZ + perchR : 0.01 * H;

  const legH = H * sp.legFrac;
  const bodyL = H * 0.62;
  const bodyW = 0.2 * H * pl;
  const bodyH = 0.22 * H * pl;
  const bodyCenterZ = footGripZ + legH + bodyH * 0.52;
  const bodyCenter: Vec3 = [0, 0, bodyCenterZ];
  const bodyPitch = -sp.pitchDeg; // Negative Ry tilts +X nose UP toward +Z!

  const toBodyWorld = (lx: number, ly: number, lz: number): Vec3 => {
    const [rx, rz] = rotXZ(lx, lz, bodyPitch);
    return [bodyCenter[0] + rx, bodyCenter[1] + ly, bodyCenter[2] + rz];
  };

  const b = new ScriptBuilder("m", detail, `Articulated Bird (${p.species_style}/${p.wing_pose}, ${fmt(H)}m)`);

  // --- Perch & Weighted Plinth ---
  if (p.include_perch) {
    b.setGroup("perch");
    const plinthR = clamp(0.32 * H, 0.08, 0.34);
    b.part(
      "perch_plinth",
      roundedCyl(plinthR, plinthH, plinthH * 0.24, lod.torsoSegs, lod.arcSteps, { z0: 0 }),
      { mat: woodMat("walnut"), tris: triCountRevolve(lod.arcSteps * 2 + 4, lod.torsoSegs) },
    );
    b.part(
      "perch_post",
      roundedCyl(perchR * 0.6, perchZ - plinthH * 0.6, perchR * 0.14, lod.smallSegs, 1, {
        at: [0, 0, plinthH * 0.6],
      }),
      { mat: metalMat("anodized_black"), tris: triCountRevolve(6, lod.smallSegs) },
    );
    b.part(
      "perch_branch",
      revolvedLimb(perchR * 1.05, perchR * 0.92, H * 0.72, lod.limbSegs, 2, {
        dir: 1,
        bulge: 1.08,
        rx: 90,
        at: [0, H * 0.36, perchZ],
      }),
      { mat: mat("bark"), tris: triCountRevolve(8, lod.limbSegs) },
    );
    if (lod.showSecondary) {
      for (const side of [1, -1] as const) {
        b.part(
          `perch_cap_${side === 1 ? "l" : "r"}`,
          roundedCyl(perchR * 1.02, perchR * 0.45, perchR * 0.1, lod.smallSegs, 1, {
            axis: "y",
            at: [0, side === 1 ? H * 0.36 - perchR * 0.2 : -H * 0.36 - perchR * 0.25, perchZ],
          }),
          { mat: metalMat("brass"), tris: triCountRevolve(6, lod.smallSegs) },
        );
      }
    }
  }

  // --- Streamlined Teardrop Body ---
  b.setGroup("body");
  const bodyStations = subdivideShellStations(
    [
      { pos: -bodyL * 0.56, halfWidth: bodyW * 0.28, bottom: -bodyH * 0.18, top: bodyH * 0.22, expTop: 0.72, expBottom: 0.72 },
      { pos: -bodyL * 0.24, halfWidth: bodyW * 0.76, bottom: -bodyH * 0.48, top: bodyH * 0.44, expTop: 0.68, expBottom: 0.68 },
      { pos: bodyL * 0.08, halfWidth: bodyW * 0.98, bottom: -bodyH * 0.66, top: bodyH * 0.52, expTop: 0.64, expBottom: 0.6 },
      { pos: bodyL * 0.36, halfWidth: bodyW * 0.78, bottom: -bodyH * 0.5, top: bodyH * 0.44, expTop: 0.68, expBottom: 0.64 },
      { pos: bodyL * 0.52, halfWidth: bodyW * 0.46, bottom: -bodyH * 0.28, top: bodyH * 0.32, expTop: 0.72, expBottom: 0.72 },
    ],
    lod.torsoRings,
  );
  b.part(
    "bird_torso",
    loftShell(bodyStations, lod.torsoSegs, "x", {
      smoothAngle: 64,
      rot: [0, bodyPitch, 0],
      at: bodyCenter,
    }),
    { mat: pMat, tris: triCountLoft(bodyStations.length, lod.torsoSegs) },
  );

  // --- Neck, Head, Facial Disc / Brow Ridge, Two-part Hooked Beak, Crest ---
  b.setGroup("head");
  const neckBase = toBodyWorld(bodyL * 0.38, 0, bodyH * 0.16);
  const neckLen = 0.12 * H * p.neck_length_ratio;
  const headCenter: Vec3 = [neckBase[0] + neckLen * 0.36, 0, neckBase[2] + neckLen * 0.92];
  b.part(
    "bird_neck",
    capsule(neckBase, headCenter, bodyW * 0.48, bodyW * 0.36, lod.limbSegs, 3, 62),
    { mat: p.species_style === "eagle" || p.species_style === "owl" ? sMat : pMat, tris: triCountLoft(8, lod.limbSegs) },
  );
  const headR = 0.105 * H * sp.headMul;
  const headMat = p.species_style === "eagle" ? sMat : pMat;
  b.part(
    "bird_head",
    ellipsoid(headR * 1.12, headR * 0.94, headR * 0.9, lod.headSegs, lod.headRings, {
      at: headCenter,
    }),
    { mat: headMat, tris: triCountSphere(lod.headSegs, lod.headRings) },
  );
  if (p.species_style === "owl") {
    for (const side of [1, -1] as const) {
      b.part(
        `owl_facial_disc_${side === 1 ? "l" : "r"}`,
        roundedCyl(headR * 0.56, headR * 0.22, headR * 0.08, lod.limbSegs, 2, {
          axis: "x",
          at: [headCenter[0] + headR * 0.85, side * headR * 0.38, headCenter[2]],
        }),
        { mat: sMat, tris: triCountRevolve(8, lod.limbSegs) },
      );
    }
  }
  // Upper curved mandible + lower mandible.
  const beakL = 0.115 * H * p.beak_length_ratio * (p.species_style === "songbird" ? 0.65 : 1.0);
  const beakBase: Vec3 = [headCenter[0] + headR * 0.92, 0, headCenter[2] - headR * 0.04];
  const beakMid: Vec3 = [beakBase[0] + beakL * 0.64, 0, beakBase[2] - beakL * 0.12 * p.beak_hook];
  const beakTip: Vec3 = [beakBase[0] + beakL * (1 - 0.12 * p.beak_hook), 0, beakBase[2] - beakL * 0.52 * p.beak_hook];
  b.part("beak_upper_a", capsule(beakBase, beakMid, headR * 0.32, headR * 0.22, lod.smallSegs, 2, 54), {
    mat: bMat,
    tris: triCountLoft(6, lod.smallSegs),
  });
  b.part("beak_upper_hook", capsule(beakMid, beakTip, headR * 0.2, headR * 0.055, lod.smallSegs, 2, 52), {
    mat: bMat,
    tris: triCountLoft(6, lod.smallSegs),
  });
  b.part(
    "beak_lower",
    capsule(
      [beakBase[0], 0, beakBase[2] - headR * 0.14],
      [beakBase[0] + beakL * 0.56, 0, beakBase[2] - headR * 0.12 - beakL * 0.06 * p.beak_hook],
      headR * 0.2,
      headR * 0.09,
      lod.smallSegs,
      2,
      54,
    ),
    { mat: bMat, tris: triCountLoft(6, lod.smallSegs) },
  );

  // Eyes + optional raptor brow ridge.
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    const ey = p.species_style === "owl" ? side * headR * 0.44 : side * headR * 0.72;
    const ex = p.species_style === "owl" ? headCenter[0] + headR * 1.0 : headCenter[0] + headR * 0.5;
    b.part(
      `${tag}_eye`,
      ellipsoid(headR * 0.18, headR * 0.16, headR * 0.18, lod.smallSegs, undefined, {
        at: [ex, ey, headCenter[2] + headR * 0.1],
      }),
      { mat: mat("plasticGlossBlack"), tris: triCountSphere(lod.smallSegs, Math.round(lod.smallSegs / 2)) },
    );
    if (sp.brow && lod.showSecondary) {
      b.part(
        `${tag}_brow_ridge`,
        capsule(
          [headCenter[0] + headR * 0.65, side * headR * 0.4, headCenter[2] + headR * 0.3],
          [headCenter[0] + headR * 0.16, side * headR * 0.85, headCenter[2] + headR * 0.28],
          headR * 0.1,
          headR * 0.08,
          lod.smallSegs,
          2,
          50,
        ),
        { mat: headMat, tris: triCountLoft(6, lod.smallSegs) },
      );
    }
  }

  if (p.show_crest) {
    const cCount = lod.showSecondary ? 5 : 3;
    for (let i = 0; i < cCount; i++) {
      const side = (i / (cCount - 1) - 0.5) * 0.08 * H;
      const root: Vec3 = [headCenter[0] - headR * 0.1, side, headCenter[2] + headR * 0.74];
      const tip: Vec3 = [root[0] - headR * 1.05, side * 1.4, root[2] + headR * (0.65 - Math.abs(i - (cCount - 1) / 2) * 0.12)];
      const fb = featherBlade(root, tip, headR * 0.14, headR * 0.22, headR * 0.06, headR * 0.08, headR * 0.05, 0, lod.featherSegs);
      b.part(`crest_feather_${i + 1}`, fb.expr, { mat: sMat, tris: fb.tris });
    }
  }

  // --- Articulated Wings (Folded OR Spread with Individual Primaries/Secondaries/Coverts) ---
  const shoulderOffsetL = toBodyWorld(bodyL * 0.14, bodyW * 0.78, bodyH * 0.28);
  const halfSpan = (H * p.wingspan_ratio) * 0.5;

  if (p.wing_pose === "folded") {
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      b.setGroup(`wing_${tag}`);
      b.part(
        `${tag}_folded_wing`,
        ellipsoid(bodyL * 0.52, bodyW * 0.24, bodyH * 0.42, lod.torsoSegs, lod.torsoRings, {
          rot: [0, bodyPitch + 8, 0],
          at: toBodyWorld(-bodyL * 0.04, side * bodyW * 0.88, bodyH * 0.06),
        }),
        { mat: pMat, tris: triCountSphere(lod.torsoSegs, lod.torsoRings) },
      );
      if (p.show_feather_layering && lod.showSecondary) {
        const wTip = toBodyWorld(-bodyL * 0.68, side * bodyW * 0.42, bodyH * 0.12);
        const wRoot = toBodyWorld(-bodyL * 0.16, side * bodyW * 0.82, bodyH * 0.14);
        const fb = featherBlade(wRoot, wTip, bodyW * 0.36, bodyW * 0.42, bodyW * 0.14, 0.015 * H, 0.01 * H, side * 12, lod.featherSegs);
        b.part(`${tag}_folded_tips`, fb.expr, { mat: sMat, tris: fb.tris });
      }
    }
  } else {
    const elevDeg = p.wing_pose === "gliding" ? Math.min(p.wing_elevation_deg, 10) : p.wing_pose === "mantling" ? -10 : p.wing_elevation_deg;
    const elevRad = degToRad(elevDeg);
    for (const side of [1, -1] as const) {
      const tag = side === 1 ? "left" : "right";
      b.setGroup(`wing_${tag}`);
      const root: Vec3 = [shoulderOffsetL[0], side * shoulderOffsetL[1], shoulderOffsetL[2]];
      const elbowPt: Vec3 = [
        root[0] - halfSpan * 0.05,
        root[1] + side * halfSpan * 0.28 * Math.cos(elevRad),
        root[2] + halfSpan * 0.28 * Math.sin(elevRad),
      ];
      const wristPt: Vec3 = [
        root[0] + halfSpan * 0.09,
        root[1] + side * halfSpan * 0.56 * Math.cos(elevRad),
        root[2] + halfSpan * 0.56 * Math.sin(elevRad) + halfSpan * 0.04,
      ];
      // Leading-edge muscular wing arm bones.
      b.part(`${tag}_wing_arm`, capsule(root, elbowPt, 0.042 * H * pl, 0.03 * H * pl, lod.limbSegs, 2, 60), {
        mat: pMat,
        tris: triCountLoft(6, lod.limbSegs),
      });
      b.part(`${tag}_wing_forearm`, capsule(elbowPt, wristPt, 0.032 * H * pl, 0.02 * H * pl, lod.limbSegs, 2, 60), {
        mat: pMat,
        tris: triCountLoft(6, lod.limbSegs),
      });

      // Individual slotted primary flight feathers fanning cleanly from wrist.
      const pCount = p.primary_feathers;
      for (let i = 0; i < pCount; i++) {
        const u = pCount > 1 ? i / (pCount - 1) : 0;
        const yawDeg = lerp(-46, 12, u);
        const fLen = halfSpan * lerp(0.38, 0.48, Math.sin(u * Math.PI * 0.85));
        const fRoot = v3Lerp(elbowPt, wristPt, lerp(0.76, 1.0, u));
        const [fdx, fdy] = rotXY(0, side * fLen * Math.cos(elevRad), side * (-yawDeg));
        const fTip: Vec3 = [fRoot[0] + fdx - fLen * 0.16, fRoot[1] + fdy, fRoot[2] + fLen * Math.sin(elevRad)];
        const chord = 0.056 * H * lerp(1.0, 0.72, u);
        const fb = featherBlade(fRoot, fTip, chord * 0.55, chord, chord * 0.34, 0.01 * H, 0.012 * H, side * 5, lod.featherSegs);
        b.part(`${tag}_primary_${i + 1}`, fb.expr, { mat: pMat, tris: fb.tris });
      }

      // Secondary flight feathers along trailing edge.
      const sCount = p.secondary_feathers;
      for (let i = 0; i < sCount; i++) {
        const u = sCount > 1 ? i / (sCount - 1) : 0;
        const fRoot = v3Lerp(root, wristPt, lerp(0.1, 0.74, u));
        const fLen = halfSpan * lerp(0.28, 0.34, Math.sin(u * Math.PI));
        const fTip: Vec3 = [fRoot[0] - fLen, fRoot[1] + side * fLen * 0.14 * Math.cos(elevRad), fRoot[2] + fLen * 0.04 * Math.sin(elevRad) - 0.018 * H];
        const chord = 0.068 * H;
        const fb = featherBlade(fRoot, fTip, chord * 0.65, chord, chord * 0.48, 0.012 * H, 0.012 * H, side * 4, lod.featherSegs);
        b.part(`${tag}_secondary_${i + 1}`, fb.expr, { mat: pMat, tris: fb.tris });
      }

      // Upper covert feather row smoothing airfoil leading edge.
      if (p.show_feather_layering && lod.showSecondary) {
        const cCount = Math.max(3, Math.round(sCount * 0.75));
        for (let i = 0; i < cCount; i++) {
          const u = cCount > 1 ? i / (cCount - 1) : 0;
          const fRoot = v3Lerp(root, wristPt, lerp(0.08, 0.85, u));
          const fTip: Vec3 = [fRoot[0] - halfSpan * 0.16, fRoot[1] + side * halfSpan * 0.03 * Math.cos(elevRad), fRoot[2] + 0.014 * H];
          const fb = featherBlade(fRoot, fTip, 0.056 * H, 0.072 * H, 0.038 * H, 0.016 * H, 0.008 * H, side * 3, lod.featherSegs);
          b.part(`${tag}_covert_${i + 1}`, fb.expr, { mat: pMat, tris: fb.tris });
        }
      }
    }
  }

  // --- Tail Fan (Individually Articulated Rectrices) ---
  b.setGroup("tail");
  const tailBase = toBodyWorld(-bodyL * 0.48, 0, -bodyH * 0.02);
  const tLen = 0.34 * H * p.tail_length_ratio;
  const tCount = p.tail_feathers;
  for (let i = 0; i < tCount; i++) {
    const frac = tCount > 1 ? i / (tCount - 1) - 0.5 : 0;
    const angDeg = frac * p.tail_fan_deg;
    const [dx, dy] = rotXY(-tLen, 0, angDeg);
    const tip: Vec3 = [tailBase[0] + dx, tailBase[1] + dy, tailBase[2] - tLen * 0.42 - Math.abs(frac) * 0.012 * H];
    const chord = 0.068 * H * (1 - Math.abs(frac) * 0.25);
    const fb = featherBlade(tailBase, tip, chord * 0.55, chord, chord * 0.65, 0.011 * H, 0.006 * H, frac * 14, lod.featherSegs);
    b.part(`tail_feather_${i + 1}`, fb.expr, { mat: p.species_style === "eagle" ? sMat : pMat, tris: fb.tris });
  }

  // --- Feathered Drumsticks, Scaled Tarsus & Gripping Talons ---
  for (const side of [1, -1] as const) {
    const tag = side === 1 ? "left" : "right";
    b.setGroup(`leg_${tag}`);
    const ly = side * bodyW * 0.44;
    const hipPt = toBodyWorld(-bodyL * 0.14, ly, -bodyH * 0.36);
    const anklePt: Vec3 = [hipPt[0] - 0.015 * H, ly, footGripZ + legH * 0.45];
    const footPt: Vec3 = [0, ly, footGripZ];

    b.part(`${tag}_thigh_feathers`, capsule(hipPt, anklePt, 0.056 * H * pl, 0.025 * H, lod.limbSegs, 2, 60), {
      mat: pMat,
      tris: triCountLoft(6, lod.limbSegs),
    });
    b.part(`${tag}_tarsus`, capsule(anklePt, footPt, 0.019 * H, 0.017 * H, lod.smallSegs, 2, 54), {
      mat: legMat,
      tris: triCountLoft(6, lod.smallSegs),
    });

    // 4 gripping toes (3 forward + 1 hallux, or 2+2 zygodactyl for owl/parrot).
    const toeAngles = sp.zygodactyl ? [-26, 26, 152, -152] : [-32, 0, 32, 180];
    for (let ti = 0; ti < toeAngles.length; ti++) {
      const a = degToRad(toeAngles[ti]!);
      const tLenToe = (ti === 3 ? 0.058 : 0.072) * H;
      const midPt: Vec3 = [footPt[0] + tLenToe * 0.6 * Math.cos(a), ly + tLenToe * 0.6 * Math.sin(a), footPt[2] + (p.include_perch ? -perchR * 0.18 : 0.002 * H)];
      const tipPt: Vec3 = [footPt[0] + tLenToe * Math.cos(a), ly + tLenToe * Math.sin(a), p.include_perch ? perchZ + perchR * 0.38 : 0.006 * H];
      b.part(`${tag}_toe_${ti + 1}`, capsule(footPt, midPt, 0.012 * H, 0.01 * H, lod.smallSegs, 2, 52), {
        mat: legMat,
        tris: triCountLoft(6, lod.smallSegs),
      });
      b.part(`${tag}_talon_${ti + 1}`, capsule(midPt, tipPt, 0.009 * H, 0.003 * H, lod.smallSegs, 2, 48), {
        mat: clawMat,
        tris: triCountLoft(6, lod.smallSegs),
      });
    }
  }

  return b.build();
}

export const birdTemplate = defineTemplate({
  id: "bird",
  category: "characters",
  title: "Articulated Bird",
  description:
    "Detailed avian sculpture with species presets (eagle, songbird, owl, crow, parrot), folded or spread wings built from individual slotted primary, secondary, and covert feathers, fanned tail rectrices, hooked two-part beak, gripping talons, and optional perch plinth.",
  keywords: [
    "bird",
    "avian",
    "eagle",
    "hawk",
    "owl",
    "crow",
    "parrot",
    "songbird",
    "wings",
    "feathers",
    "raptor",
    "animal",
  ],
  unit: "m",
  params: BIRD_PARAMS,
  estimateTris: (_p, detail) => {
    return bundledCharTris(detail, "animal") + (detail === "draft" ? 0 : 120);
  },
  generate: (p, detail) => buildOrganicBird(p, detail),
});

// ===========================================================================
// Category Export
// ===========================================================================

export const charactersTemplates: readonly TemplateEntry[] = [
  humanoidBaseTemplate,
  mannequinTemplate,
  robotHumanoidTemplate,
  quadrupedDogTemplate,
  quadrupedHorseTemplate,
  birdTemplate,
];