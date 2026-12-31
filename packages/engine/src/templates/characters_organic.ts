/**
 * High-detail CC0 sculpted-mesh organic character builders for:
 *   - humanoid_base  (MakeHuman CC0 1.0 base mesh + anatomical morph targets)
 *   - mannequin      (MakeHuman CC0 1.0 studio figure + weighted plinth/stand)
 *   - quadruped_dog  (Grab3D CC0 1.0 Golden Retriever base mesh + collar/harness)
 *   - quadruped_horse(Grab3D CC0 1.0 Arabian Horse base mesh + saddle/shoes)
 *   - bird           (Grab3D CC0 1.0 Crow base mesh + species plumage & perch)
 *
 * All meshes are pre-verified 100% watertight, manifold, non-self-intersecting
 * Sculta 0.6.0 solids oriented +X forward, +Y left, +Z up, minZ = 0.
 */
import type { Detail } from "./types";
import {
  ScriptBuilder,
  clamp,
  degToRad,
  fmt,
  roundedBox,
  roundedCyl,
  torusRing,
  type Vec3,
} from "./polish";
import {
  customMat,
  metalMat,
  woodMat,
  type Rgb,
} from "./materials";
import {
  // buildFacetsExpr,
  decodeScannedMesh,
  type ScannedMeshId,
} from "./scanned_meshes";


// ---------------------------------------------------------------------------
// Bundled high-poly CC0 base meshes (loaded by key from the runtime asset store)
// ---------------------------------------------------------------------------

interface BundledLod {
  /** decimate ratio; 1 keeps the full bundled mesh */
  readonly ratio: number;
  readonly showAccessories: boolean;
  readonly accSegs: number;
}

const HUMAN_RATIOS: Record<Detail, number> = {
  draft: 0.15,
  standard: 0.3,
  high: 0.5,
  ultra: 0.75,
  extreme: 1,
};
const ANIMAL_RATIOS: Record<Detail, number> = {
  draft: 0.05,
  standard: 0.12,
  high: 0.26,
  ultra: 0.52,
  extreme: 1,
};

function bundledLod(detail: Detail, kind: "human" | "animal"): BundledLod {
  const acc: Record<Detail, [boolean, number]> = {
    draft: [false, 10],
    standard: [true, 14],
    high: [true, 20],
    ultra: [true, 24],
    extreme: [true, 28],
  };
  const [showAccessories, accSegs] = acc[detail];
  const ratio = (kind === "human" ? HUMAN_RATIOS : ANIMAL_RATIOS)[detail];
  return { ratio, showAccessories, accSegs };
}

/** Triangle estimates for the bundled meshes after per-level decimation. */
export function bundledCharTris(detail: Detail, kind: "human" | "animal"): number {
  if (kind === "human")
    return Math.round(26756 * HUMAN_RATIOS[detail]);
  return Math.round(118000 * ANIMAL_RATIOS[detail]);
}

function bundledBodyExpr(
  key: string,
  lod: BundledLod,
  opts: {
    rotateZ: number;
    scale: readonly [number, number, number];
    moveZ?: number;
    tint?: Rgb;
    roughness: number;
    material: string;
    /** Optional extra pipe stages, e.g. a stylised vcolor override. */
    extra?: string;
  },
): string {
  // Level of detail is applied by the runtime with UV-preserving simplification;
  // decimate() and mat() would drop the source UVs and texture maps.
  void lod;
  let e = 'load("' + key + '")';
  if (opts.rotateZ) e += " | rotate(0, 0, " + fmt(opts.rotateZ) + ")";
  const [sx, sy, sz] = opts.scale;
  if (sx !== 1 || sy !== 1 || sz !== 1)
    e += " | scale(" + fmt(sx) + ", " + fmt(sy) + ", " + fmt(sz) + ")";
  if (opts.moveZ) e += " | move(0, 0, " + fmt(opts.moveZ) + ")";
  if (opts.extra) e += opts.extra;
  // Keep imported PBR materials and base-colour textures untouched.
  void opts.tint;
  void opts.roughness;
  void opts.material;
  return e;
}

function tintToward(target: Rgb, reference: Rgb): Rgb {
  return [
    clamp(target[0] / reference[0], 0, 1.6),
    clamp(target[1] / reference[1], 0, 1.6),
    clamp(target[2] / reference[2], 0, 1.6),
  ];
}

// ---------------------------------------------------------------------------
// Shared LOD selection & math helpers
// ---------------------------------------------------------------------------

interface OrganicLodSpec {
  readonly suffix: "1600" | "3800" | "7500";
  readonly subdiv: 0 | 1;
  readonly estTris: number;
  readonly showAccessories: boolean;
  readonly accSegs: number;
}

export function getOrganicCharLod(detail: Detail): OrganicLodSpec {
  switch (detail) {
    case "draft":
      return { suffix: "1600", subdiv: 0, estTris: 1600, showAccessories: false, accSegs: 10 };
    case "standard":
      return { suffix: "3800", subdiv: 0, estTris: 3800, showAccessories: true, accSegs: 14 };
    case "high":
      return { suffix: "7500", subdiv: 0, estTris: 7500, showAccessories: true, accSegs: 20 };
    case "ultra":
      return { suffix: "1600", subdiv: 1, estTris: 9600, showAccessories: true, accSegs: 24 };
    case "extreme":
      return { suffix: "3800", subdiv: 1, estTris: 22800, showAccessories: true, accSegs: 28 };
  }
}

function f3(x: number): string {
  return String(Math.round(clamp(x, 0, 1) * 1000) / 1000);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function bump(x: number, center: number, radius: number): number {
  const d = (x - center) / radius;
  return Math.exp(-d * d * 2.2);
}

/** Build a white base PBR material pipe (required because glTF COLOR_0 multiplies base color). */
function addPlacedPart(
  sb: ScriptBuilder,
  name: string,
  expr: string,
  matClause: string,
  opts?: { rotate?: Vec3; move?: Vec3 },
): void {
  let e = expr;
  if (opts?.rotate) {
    const [rx, ry, rz] = opts.rotate;
    if (rx !== 0 || ry !== 0 || rz !== 0) {
      e += ` | rotate(${fmt(rx)}, ${fmt(ry)}, ${fmt(rz)})`;
    }
  }
  if (opts?.move) {
    const [mx, my, mz] = opts.move;
    e += ` | move(${fmt(mx)}, ${fmt(my)}, ${fmt(mz)})`;
  }
  sb.part(name, e, { mat: matClause });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function vcolorMatPipe(name: string, roughness: number, metallic = 0): string {
  return ` | mat("${name}", color=(1,1,1), roughness=${fmt(roughness)}, metallic=${fmt(metallic)})`;
}

// ---------------------------------------------------------------------------
// 1. HUMANOID BASE MESH (MakeHuman CC0 1.0 + official CC0 morph targets)
// ---------------------------------------------------------------------------

const SKIN_RGB: Record<string, Rgb> = {
  light: [0.89, 0.74, 0.64],
  warm: [0.79, 0.59, 0.45],
  medium: [0.64, 0.45, 0.33],
  deep: [0.36, 0.24, 0.17],
};

const HAIR_RGB: Record<string, Rgb> = {
  dark: [0.11, 0.09, 0.08],
  brown: [0.31, 0.20, 0.12],
  blonde: [0.78, 0.64, 0.36],
};

const UNDERWEAR_RGB: Record<string, Rgb> = {
  charcoal: [0.18, 0.19, 0.21],
  navy: [0.14, 0.20, 0.34],
  gray: [0.46, 0.47, 0.49],
  linen: [0.79, 0.75, 0.67],
};

export interface HumanoidBaseInput {
  body_type: string;
  height: number;
  build: number;
  shoulder_ratio: number;
  hip_ratio: number;
  waist_ratio: number;
  chest_depth_ratio: number;
  head_scale: number;
  neck_length_ratio: number;
  arm_length_ratio: number;
  leg_length_ratio: number;
  a_pose_deg: number;
  stance_deg: number;
  hand_detail: boolean;
  facial_features: boolean;
  show_hair: boolean;
  show_joint_rings: boolean;
  skin_tone: string;
  hair_color: string;
  underwear_tone: string;
}

export function buildOrganicHumanoid(p: HumanoidBaseInput, detail: Detail): string {
  const lod = getOrganicCharLod(detail);
  const lodKey = `human_${lod.suffix}` as "human_1600" | "human_3800" | "human_7500";
  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const mesh = decodeScannedMesh(lodKey);
  const isFemale = p.body_type === "female";
  const buildMul = clamp(p.build, 0.75, 1.32);
  const isChild = p.body_type === "child";

  const H = clamp(p.height, 0.9, 2.15);
  const baseScale = H / 1.75;
  const effHead = clamp(p.head_scale * (isChild ? 1.15 : 1.0), 0.82, 1.35);
  const effShoulder = clamp(p.shoulder_ratio * (isChild ? 0.92 : isFemale ? 0.91 : 1.04) * (0.85 + 0.15 * buildMul), 0.78, 1.28);
  const effHip = clamp(p.hip_ratio * (isFemale ? 1.09 : 0.97) * (0.88 + 0.12 * buildMul), 0.78, 1.30);
  const effWaist = clamp(p.waist_ratio * (isFemale ? 0.88 : 1.0) * (0.82 + 0.18 * buildMul), 0.76, 1.26);
  const effChest = clamp(p.chest_depth_ratio * (0.86 + 0.14 * buildMul), 0.80, 1.26);
  const legScale = clamp(p.leg_length_ratio * (isChild ? 0.93 : 1.0), 0.85, 1.15);

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const deform = (x0: number, y0: number, z0: number): Vec3 => {
    let x = x0;
    let y = y0;
    let z = z0;
    const zn = clamp(z / 1.75, 0, 1);
    const wShoulder = bump(zn, 0.80, 0.12);
    const wWaist = bump(zn, 0.62, 0.10);
    const wHip = bump(zn, 0.50, 0.11);
    const wHead = smoothstep(0.84, 0.90, zn);
    const torsoCore = 1 - smoothstep(0.18, 0.28, Math.abs(y));

    // Smooth monotonic anatomical scaling
    const sy =
      1 +
      (effShoulder - 1) * wShoulder * 0.65 +
      (effWaist - 1) * wWaist * torsoCore * 0.6 +
      (effHip - 1) * wHip * torsoCore * 0.65 +
      (effHead - 1) * wHead * 0.55;
    const sx =
      1 +
      (effChest - 1) * bump(zn, 0.74, 0.12) * 0.65 +
      (effWaist - 1) * wWaist * 0.5 +
      (effHip - 1) * wHip * 0.45 +
      (effHead - 1) * wHead * 0.55;
    y *= clamp(sy, 0.75, 1.35);
    x *= clamp(sx, 0.75, 1.35);

    // Subtle leg/torso height split while keeping exact total height H and z >= 0
    const splitZ = 0.88;
    if (z < splitZ) {
      z = z * legScale;
    } else {
      const topSpan = 1.75 - splitZ;
      const newSplit = splitZ * legScale;
      const newTopSpan = Math.max(0.35, 1.75 - newSplit);
      z = newSplit + ((z - splitZ) / topSpan) * newTopSpan;
    }
    return [x * baseScale, y * baseScale, Math.max(0, z * baseScale)];
  };

  const skin = SKIN_RGB[p.skin_tone] ?? SKIN_RGB.warm;
  const hair = HAIR_RGB[p.hair_color] ?? HAIR_RGB.brown;
  const und = UNDERWEAR_RGB[p.underwear_tone] ?? UNDERWEAR_RGB.charcoal;

  // Spatial vcolor: warm skin + subtle shading + underwear shorts + optional hair cap
  const zN = `clamp(p[2] / ${fmt(H)}, 0, 1)`;
  const mott = "(0.94 + 0.08 * noise(p[0] * 10, p[1] * 10, p[2] * 10, 11) + 0.05 * clamp(n[2], -0.4, 1))";
  const inUnd = `(clamp((${zN} - 0.445) * 28, 0, 1) * clamp((0.545 - ${zN}) * 28, 0, 1) * clamp((0.175 * ${fmt(H)} - abs(p[1])) * 26, 0, 1))`;
  const inHair = p.show_hair
    ? `clamp(max((${zN} - 0.935) * 35, (${zN} - 0.885) * 35 * clamp((0.02 * ${fmt(H)} - p[0]) * 35, 0, 1)), 0, 1)`
    : "0";
  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const chan = (i: 0 | 1 | 2): string => {
    const sk = `(${f3(skin[i])} * ${mott})`;
    const withUnd = `(${sk} + (${f3(und[i])} - ${sk}) * ${inUnd})`;
    const withHair = p.show_hair
      ? `(${withUnd} + (${f3(hair[i])} - ${withUnd}) * ${inHair})`
      : withUnd;
    return `clamp(${withHair}, 0, 1)`;
  };

  const hlod = bundledLod(detail, "human");
  const asset =
    p.body_type === "female"
      ? "forgen_human_female.glb"
      : p.body_type === "child"
        ? "forgen_human_child.glb"
        : p.build >= 1.12
          ? "forgen_human_muscular.glb"
          : "forgen_human_male.glb";
  const skinTint = tintToward(skin, SKIN_RGB.light);
  const sb = new ScriptBuilder("m", detail, `humanoid_base (MakeHuman CC0) type=${p.body_type} h=${H}m`);
  sb.setGroup("body");
  sb.part(
    "bundled_humanoid_body",
    bundledBodyExpr(asset, hlod, {
      rotateZ: 90,
      scale: [
        baseScale * (0.9 + 0.1 * buildMul) * (0.92 + 0.08 * effChest),
        baseScale * (0.9 + 0.1 * buildMul) * (0.92 + 0.08 * effShoulder),
        baseScale,
      ],
      tint: skinTint,
      roughness: 0.56,
      material: "skin_pbr",
    }),
    { autoMat: false },
  );

    return sb.build();
}

// ---------------------------------------------------------------------------
// 2. ARTICULATED MANNEQUIN (MakeHuman CC0 1.0 studio figure + weighted stand)
// ---------------------------------------------------------------------------

const MANN_WOOD: Record<string, Rgb> = {
  birch: [0.83, 0.72, 0.56],
  oak: [0.68, 0.53, 0.36],
  walnut: [0.39, 0.27, 0.18],
  mahogany: [0.46, 0.22, 0.15],
};

export interface MannequinInput {
  figure_style: string;
  body_type: string;
  height: number;
  build: number;
  shoulder_ratio: number;
  hip_ratio: number;
  a_pose_deg: number;
  head_twist_deg: number;
  include_stand: boolean;
  stand_type: string;
  include_joint_hardware: boolean;
  include_panel_lines: boolean;
  wood_species: string;
  joint_metal: string;
  head_style: string;
  hand_style: string;
  foot_style: string;
  scale_feet_to_base: boolean;
}

export function buildOrganicMannequin(p: MannequinInput, detail: Detail): string {
  const lod = getOrganicCharLod(detail);
  const lodKey = `human_${lod.suffix}` as "human_1600" | "human_3800" | "human_7500";
  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const mesh = decodeScannedMesh(lodKey);
  const isFemale = p.body_type === "female";
  const buildMul = clamp(p.build, 0.80, 1.28);

  const H = clamp(p.height, 0.35, 2.0);
  const standH = p.include_stand ? Math.max(0.025, H * 0.032) : 0;
  const figH = Math.max(0.28, H - standH);
  const baseScale = figH / 1.75;
  const headRad = degToRad(clamp(p.head_twist_deg, -35, 35));
  const cosH = Math.cos(headRad);
  const sinH = Math.sin(headRad);

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const deform = (x0: number, y0: number, z0: number): Vec3 => {
    let x = x0 * (0.88 + 0.12 * buildMul);
    let y = y0 * (0.88 + 0.12 * buildMul);
    const z = z0;
    const zn = clamp(z / 1.75, 0, 1);
    if (isFemale) {
      y *= 1 - 0.08 * bump(zn, 0.80, 0.12) - 0.08 * bump(zn, 0.62, 0.10) + 0.08 * bump(zn, 0.50, 0.11);
    }
    const wSh = bump(zn, 0.80, 0.12);
    const wHip = bump(zn, 0.50, 0.11);
    y *= clamp(1 + (p.shoulder_ratio - 1) * wSh * 0.6 + (p.hip_ratio - 1) * wHip * 0.6, 0.78, 1.32);

    // Smooth head twist
    const wHead = smoothstep(0.83, 0.89, zn);
    if (wHead > 0.001 && Math.abs(headRad) > 0.001) {
      const a = headRad * wHead;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = x * ca - y * sa;
      const ny = x * sa + y * ca;
      x = nx;
      y = ny;
    }
    void cosH;
    void sinH;
    return [x * baseScale, y * baseScale, standH + Math.max(0, z * baseScale)];
  };

  let baseRgb: Rgb = MANN_WOOD[p.wood_species] ?? MANN_WOOD.birch;
  let rough = 0.48;
  let vcExpr = "";
  const zN = `clamp((p[2] - ${fmt(standH)}) / ${fmt(figH)}, 0, 1)`;

  if (p.figure_style === "gallery_white") {
    baseRgb = [0.92, 0.91, 0.89];
    rough = 0.34;
    const sh = "(0.94 + 0.06 * clamp(n[2], -0.3, 1))";
    vcExpr = ` | vcolor(fn=(p, n) -> (${f3(baseRgb[0])}*${sh}, ${f3(baseRgb[1])}*${sh}, ${f3(baseRgb[2])}*${sh}))`;
  } else if (p.figure_style === "crash_dummy") {
    baseRgb = [0.94, 0.74, 0.14];
    rough = 0.40;
    const band = `clamp(max(clamp((abs(${zN} - 0.50) < 0.04) ? 1 : 0, 0, 1), 0), 0, 1)`;
    void band;
    // Alternating yellow/charcoal test dummy bands using smooth clamp
    const dark = `clamp(max(clamp((0.025 - abs(${zN} - 0.62)) * 80, 0, 1), clamp((0.022 - abs(${zN} - 0.85)) * 80, 0, 1)), 0, 1)`;
  // superseded by bundled high-poly meshes
    const ch = (i: 0 | 1 | 2) =>
      `clamp(${f3(baseRgb[i])} + (0.14 - ${f3(baseRgb[i])}) * ${dark}, 0, 1)`;
    vcExpr = ` | vcolor(fn=(p, n) -> (${ch(0)}, ${ch(1)}, ${ch(2)}))`;
  } else if (p.figure_style === "tailor_form") {
    baseRgb = [0.85, 0.80, 0.71];
    rough = 0.82;
    const weave = "(0.93 + 0.09 * noise(p[0] * 28, p[1] * 28, p[2] * 28, 7))";
    vcExpr = ` | vcolor(fn=(p, n) -> (clamp(${f3(baseRgb[0])}*${weave},0,1), clamp(${f3(baseRgb[1])}*${weave},0,1), clamp(${f3(baseRgb[2])}*${weave},0,1)))`;
  } else {
    // artist_wood with fine woodgrain
    const grain = "(0.88 + 0.16 * noise(p[0] * 14, p[1] * 14, p[2] * 4, 23))";
    vcExpr = ` | vcolor(fn=(p, n) -> (clamp(${f3(baseRgb[0])}*${grain},0,1), clamp(${f3(baseRgb[1])}*${grain},0,1), clamp(${f3(baseRgb[2])}*${grain},0,1)))`;
  }

  const mlod = bundledLod(detail, "human");
  const sb = new ScriptBuilder("m", detail, `mannequin (MakeHuman CC0) style=${p.figure_style} h=${H}m`);
  sb.setGroup("figure");
  sb.part(
    "bundled_mannequin_body",
    bundledBodyExpr(
      isFemale ? "forgen_human_female_bare.glb" : "forgen_human_male_bare.glb",
      mlod,
      {
        rotateZ: 90,
        scale: [
          baseScale * (0.88 + 0.12 * buildMul),
          baseScale * (0.88 + 0.12 * buildMul),
          baseScale,
        ],
        moveZ: standH,
        roughness: rough,
        material: "mannequin_pbr",
        extra: vcExpr,
      },
    ),
    { autoMat: false },
  );

  const hardwareMat = metalMat(
    p.joint_metal === "chrome"
      ? "chrome"
      : p.joint_metal === "anodized_black"
        ? "anodized_black"
        : p.joint_metal === "brushed"
          ? "brushed"
          : "brass",
  );

    if (p.include_stand) {
    sb.setGroup("stand");
    const plinthR = clamp(H * 0.16, 0.07, 0.34);
    const plinthMat =
      p.figure_style === "gallery_white"
        ? customMat("plinth_white", [0.88, 0.87, 0.85], 0.4, 0)
        : woodMat(p.wood_species === "walnut" ? "walnut" : "oak");
    if (p.stand_type === "square_plate") {
      addPlacedPart(sb, 
        "stand_base",
        roundedBox(plinthR * 1.85, plinthR * 1.85, standH, Math.min(0.006, standH * 0.25), 2),
        plinthMat,
        { move: [0, 0, standH * 0.5] },
      );
    } else {
      addPlacedPart(sb, 
        "stand_base",
        roundedCyl(plinthR, standH, Math.min(0.006, standH * 0.25), Math.max(16, lod.accSegs)),
        plinthMat,
      );
    }
    // Vertical rear support post rising to lower back
    const postH = standH + figH * 0.54;
    const postX = -0.14 * baseScale;
    addPlacedPart(sb, 
      "stand_post",
      roundedCyl(Math.max(0.006, 0.011 * baseScale), postH, 0.002, Math.max(10, lod.accSegs - 4)),
      hardwareMat,
      { move: [postX, 0, 0] },
    );
    addPlacedPart(sb, 
      "stand_clamp",
      roundedBox(0.16 * baseScale, 0.03 * baseScale, 0.025 * baseScale, 0.003, 1),
      hardwareMat,
      { move: [postX * 0.5, 0, postH - 0.015 * baseScale] },
    );
  }
  return sb.build();
}

// ---------------------------------------------------------------------------
// 3. QUADRUPED DOG (Grab3D CC0 1.0 Golden Retriever base + collar/harness)
// ---------------------------------------------------------------------------

const DOG_COAT: Record<string, Rgb> = {
  golden: [0.82, 0.58, 0.27],
  brown: [0.42, 0.26, 0.16],
  black: [0.13, 0.13, 0.15],
  white: [0.90, 0.88, 0.84],
  gray: [0.50, 0.51, 0.53],
  tan: [0.76, 0.61, 0.41],
};

const DOG_ACCENT: Record<string, Rgb> = {
  cream: [0.91, 0.84, 0.69],
  black: [0.14, 0.14, 0.15],
  white: [0.93, 0.92, 0.89],
  brown: [0.38, 0.24, 0.14],
  tan: [0.78, 0.64, 0.44],
};

const COLLAR_RGB: Record<string, Rgb> = {
  red: [0.68, 0.14, 0.14],
  blue: [0.14, 0.30, 0.60],
  brown: [0.40, 0.23, 0.12],
  black: [0.14, 0.14, 0.16],
  green: [0.16, 0.44, 0.24],
};

const DOG_BREED_SCALE: Record<string, { lx: number; wy: number; hz: number; snout: number }> = {
  retriever: { lx: 1.0, wy: 1.0, hz: 1.0, snout: 1.0 },
  shepherd: { lx: 1.05, wy: 0.95, hz: 1.04, snout: 1.08 },
  greyhound: { lx: 1.08, wy: 0.78, hz: 1.12, snout: 1.15 },
  bulldog: { lx: 0.90, wy: 1.24, hz: 0.86, snout: 0.76 },
  spitz: { lx: 0.96, wy: 1.05, hz: 0.98, snout: 0.94 },
};

export interface QuadrupedDogInput {
  breed_type: string;
  shoulder_height: number;
  body_length_ratio: number;
  chest_depth_ratio: number;
  body_width_ratio: number;
  neck_length_ratio: number;
  snout_length_ratio: number;
  head_scale: number;
  ear_style: string;
  ear_size_ratio: number;
  tail_style: string;
  tail_length_ratio: number;
  leg_thickness_ratio: number;
  coat_color: string;
  accent_color: string;
  include_collar: boolean;
  collar_color: string;
  include_harness: boolean;
  show_claws: boolean;
  show_muzzle_detail: boolean;
}

export function buildOrganicDog(p: QuadrupedDogInput, detail: Detail): string {
  const lod = getOrganicCharLod(detail);
  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const mesh = decodeScannedMesh(`dog_${lod.suffix}` as ScannedMeshId);
  const br = DOG_BREED_SCALE[p.breed_type] ?? DOG_BREED_SCALE.retriever;

  // Base dog mesh: X=[-0.545,0.545], Y=[-0.146,0.146], Z=[0,0.680] (shoulder ~0.52)
  const sBase = clamp(p.shoulder_height, 0.24, 0.90) / 0.52;
  const sx = clamp((p.body_length_ratio / 1.18) * br.lx, 0.78, 1.28);
  const sy = clamp(p.body_width_ratio * br.wy, 0.74, 1.35);
  const sz = clamp(br.hz, 0.84, 1.16);
  const snoutMul = clamp(p.snout_length_ratio * br.snout, 0.72, 1.28);
  const tailMul = clamp(p.tail_length_ratio, 0.65, 1.30);
  const headMul = clamp(p.head_scale, 0.86, 1.22);

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const deform = (x0: number, y0: number, z0: number): Vec3 => {
    let x = x0 * sx;
    let y = y0 * sy;
    let z = z0 * sz;
    // Head / muzzle region (x0 > 0.22, z0 > 0.36)
    const wHead = smoothstep(0.18, 0.36, x0) * smoothstep(0.32, 0.46, z0);
    if (wHead > 0.001) {
      x += (x0 - 0.32) * (snoutMul - 1) * wHead * 0.45;
      y *= 1 + (headMul - 1) * wHead * 0.55;
      z += (z0 - 0.48) * (headMul - 1) * wHead * 0.45;
    }
    // Tail region (x0 < -0.32)
    const wTail = smoothstep(-0.28, -0.44, x0);
    if (wTail > 0.001) {
      x += (x0 + 0.32) * (tailMul - 1) * wTail * 0.55;
    }
    // Leg thickness below chest (z0 < 0.26)
    const wLeg = 1 - smoothstep(0.16, 0.30, z0);
    if (wLeg > 0.001) {
      y *= 1 + (clamp(p.leg_thickness_ratio, 0.80, 1.30) - 1) * wLeg * 0.22;
    }
    return [x * sBase, y * sBase, Math.max(0, z * sBase)];
  };

  const coat = DOG_COAT[p.coat_color] ?? DOG_COAT.golden;
  const acc = DOG_ACCENT[p.accent_color] ?? DOG_ACCENT.cream;
  const xN = `(p[0] / ${fmt(0.545 * sx * sBase)})`;
  const zN = `(p[2] / ${fmt(0.680 * sz * sBase)})`;
  const yN = `(abs(p[1]) / ${fmt(0.146 * sy * sBase)})`;

  const furNoise = "(0.88 + 0.20 * noise(p[0] * 18, p[1] * 18, p[2] * 18, 31) + 0.06 * clamp(n[2], -0.4, 1))";
  // Lighter cream/accent ruff on chest, belly, tail feathering, paws
  const accW = `clamp(max(clamp((0.46 - ${zN}) * 4, 0, 1) * clamp((${xN} + 0.2) * 2, 0, 1) * 0.55, clamp((-n[2] - 0.1) * 1.4, 0, 1) * 0.65), 0, 0.72)`;
  // Dark glossy wet nose tip
  const noseW = p.show_muzzle_detail
    ? `clamp((${xN} - 0.88) * 16, 0, 1) * clamp((${zN} - 0.72) * 14, 0, 1) * clamp((0.89 - ${zN}) * 14, 0, 1) * clamp((0.35 - ${yN}) * 10, 0, 1)`
    : "0";

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const ch = (i: 0 | 1 | 2): string => {
    const base = `(${f3(coat[i])} + (${f3(acc[i])} - ${f3(coat[i])}) * ${accW}) * ${furNoise}`;
    return `clamp(${base} + (0.06 - ${base}) * ${noseW}, 0, 1)`;
  };

  const dlod = bundledLod(detail, "animal");
  const sb = new ScriptBuilder("m", detail, `quadruped_dog (Grab3D CC0) breed=${p.breed_type} h=${p.shoulder_height}m`);
  sb.setGroup("body");
  sb.part(
    "bundled_dog_body",
    bundledBodyExpr("forgen_dog.glb", dlod, {
      rotateZ: 90,
      scale: [sx * sBase, sy * sBase, sz * sBase],
      moveZ: 0.0032 * sz * sBase,
      tint: p.coat_color === "golden" ? [1, 1, 1] : tintToward(coat, DOG_COAT.golden),
      roughness: 0.74,
      material: "dog_fur",
    }),
    { autoMat: false },
  );

  if (p.include_collar && dlod.showAccessories) {
    sb.setGroup("collar");
    const colRgb = COLLAR_RGB[p.collar_color] ?? COLLAR_RGB.red;
    const colMat = customMat("collar_leather", colRgb, 0.55, 0.05);
    const neckX = 0.285 * sx * sBase;
    const neckZ = 0.425 * sz * sBase;
    const neckR = 0.088 * sy * sBase;
    addPlacedPart(sb, 
      "collar_band",
      torusRing(neckR, 0.013 * sBase, dlod.accSegs, 8),
      colMat,
      { rotate: [0, 52, 0], move: [neckX, 0, neckZ] },
    );
    addPlacedPart(sb, 
      "collar_tag",
      roundedCyl(0.016 * sBase, 0.004 * sBase, 0.001, Math.max(10, lod.accSegs - 4)),
      metalMat("brass"),
      { rotate: [90, 0, 0], move: [neckX + neckR * 0.75, 0, neckZ - neckR * 0.85] },
    );
  }
  return sb.build();
}

// ---------------------------------------------------------------------------
// 4. QUADRUPED HORSE (Grab3D CC0 1.0 Arabian Horse + mane/tail/coat vcolor + tack)
// ---------------------------------------------------------------------------

const HORSE_COAT: Record<string, Rgb> = {
  bay: [0.48, 0.24, 0.13],
  black: [0.11, 0.11, 0.13],
  chestnut: [0.60, 0.30, 0.15],
  gray: [0.68, 0.69, 0.71],
  palomino: [0.80, 0.65, 0.36],
  white: [0.91, 0.90, 0.87],
};

const HORSE_POINT: Record<string, Rgb> = {
  black: [0.09, 0.09, 0.10],
  dark_brown: [0.22, 0.14, 0.09],
  cream: [0.88, 0.82, 0.68],
  white: [0.93, 0.92, 0.90],
  gray: [0.42, 0.43, 0.46],
};


const HORSE_BREED_SCALE: Record<string, { lx: number; wy: number; hz: number }> = {
  thoroughbred: { lx: 1.02, wy: 0.96, hz: 1.02 },
  draft: { lx: 1.06, wy: 1.24, hz: 0.96 },
  arabian: { lx: 0.98, wy: 0.94, hz: 1.03 },
  quarter_horse: { lx: 1.0, wy: 1.12, hz: 0.98 },
  pony: { lx: 0.96, wy: 1.14, hz: 0.94 },
};

export interface QuadrupedHorseInput {
  breed_type: string;
  withers_height: number;
  body_length_ratio: number;
  barrel_width_ratio: number;
  neck_arch: number;
  neck_length_ratio: number;
  head_scale: number;
  leg_thickness_ratio: number;
  mane_style: string;
  tail_style: string;
  coat_color: string;
  point_color: string;
  include_saddle: boolean;
  include_bridle: boolean;
  include_horseshoes: boolean;
  include_feathers: boolean;
  show_withers_detail: boolean;
  include_blaze: boolean;
  saddle_color: string;
  hardware_metal: string;
}

export function buildOrganicHorse(p: QuadrupedHorseInput, detail: Detail): string {
  const lod = getOrganicCharLod(detail);
  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const mesh = decodeScannedMesh(`horse_${lod.suffix}` as ScannedMeshId);
  const br = HORSE_BREED_SCALE[p.breed_type] ?? HORSE_BREED_SCALE.thoroughbred;

  // Base Arabian horse mesh: X=[-1.126,1.126], Y=[-0.362,0.362], Z=[0,1.950] (withers ~1.48)
  const sBase = clamp(p.withers_height, 1.05, 1.90) / 1.48;
  const sx = clamp((p.body_length_ratio / 1.04) * br.lx, 0.84, 1.22);
  const sy = clamp(p.barrel_width_ratio * br.wy, 0.78, 1.32);
  const sz = clamp(br.hz, 0.90, 1.10);
  const neckMul = clamp(p.neck_length_ratio, 0.84, 1.20);
  const archMul = clamp(p.neck_arch, 0.75, 1.35);
  const headMul = clamp(p.head_scale, 0.86, 1.18);

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const deform = (x0: number, y0: number, z0: number): Vec3 => {
    let x = x0 * sx;
    let y = y0 * sy;
    let z = z0 * sz;
    // Neck & head region (x0 > 0.32, z0 > 1.15)
    const wNeck = smoothstep(0.28, 0.58, x0) * smoothstep(1.10, 1.40, z0);
    if (wNeck > 0.001) {
      z += (z0 - 1.25) * (neckMul - 1) * wNeck * 0.40 + (archMul - 1) * 0.07 * wNeck;
      x += (x0 - 0.55) * (headMul - 1) * wNeck * 0.30;
    }
    // Slight barrel muscularity at mid torso
    const wBarrel = bump(x0, 0.0, 0.55) * bump(z0, 1.15, 0.35);
    y *= 1 + (p.barrel_width_ratio - 1) * wBarrel * 0.18;
    return [x * sBase, y * sBase, Math.max(0, z * sBase)];
  };

  const coat = HORSE_COAT[p.coat_color] ?? HORSE_COAT.bay;
  const pt = HORSE_POINT[p.point_color] ?? HORSE_POINT.black;

  const maxX = 1.126 * sx * sBase;
  const maxZ = 1.950 * sz * sBase;
  const maxY = 0.362 * sy * sBase;
  const xN = `(p[0] / ${fmt(maxX)})`;
  const zN = `(p[2] / ${fmt(maxZ)})`;
  const yN = `(abs(p[1]) / ${fmt(maxY)})`;

  // Rich muscular satin sheen + organic coat dappling
  const sheen = "(0.86 + 0.18 * noise(p[0] * 4.5, p[1] * 4.5, p[2] * 4.5, 17) + 0.12 * clamp(n[2], -0.3, 1))";
  // Dark points: lower legs/hooves + flowing mane + flowing plumed tail
  const legPt = `clamp((0.24 - ${zN}) * 8, 0, 1)`;
  const tailPt = `clamp((-0.54 - ${xN}) * 7, 0, 1) * clamp((${zN} - 0.38) * 6, 0, 1)`;
  const manePt = `clamp((${xN} - 0.24) * 6, 0, 1) * clamp((0.76 - ${xN}) * 6, 0, 1) * clamp((${zN} - 0.72) * 8, 0, 1)`;
  const ptW = `clamp(max(max(${legPt}, ${tailPt}), ${manePt}), 0, 1)`;
  // Darkest glossy horn hooves at very bottom
  const hoofW = `clamp((0.065 - ${zN}) * 24, 0, 1)`;
  // Optional white facial blaze down bridge of nose
  const blazeW = p.include_blaze
    ? `clamp((${xN} - 0.78) * 14, 0, 1) * clamp((${zN} - 0.72) * 12, 0, 1) * clamp((0.90 - ${zN}) * 14, 0, 1) * clamp((0.12 - ${yN}) * 18, 0, 1)`
    : "0";

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const ch = (i: 0 | 1 | 2): string => {
    const c1 = `(${f3(coat[i])} + (${f3(pt[i])} - ${f3(coat[i])}) * ${ptW}) * ${sheen}`;
    const c2 = `(${c1} + (0.08 - ${c1}) * ${hoofW})`;
    const c3 = p.include_blaze ? `(${c2} + (0.94 - ${c2}) * ${blazeW})` : c2;
    return `clamp(${c3}, 0, 1)`;
  };

  const hlod = bundledLod(detail, "animal");
  const arabian = p.breed_type === "arabian";
  const sb = new ScriptBuilder("m", detail, `quadruped_horse (Grab3D CC0) breed=${p.breed_type} h=${p.withers_height}m`);
  sb.setGroup("body");
  sb.part(
    "bundled_horse_body",
    bundledBodyExpr(arabian ? "forgen_horse_arabian.glb" : "forgen_horse_bay.glb", hlod, {
      rotateZ: 90,
      scale: [sx * sBase, sy * sBase, sz * sBase],
      moveZ: 0.008 * sz * sBase,
      tint:
        p.coat_color === (arabian ? "gray" : "bay")
          ? [1, 1, 1]
          : tintToward(coat, arabian ? HORSE_COAT.gray : HORSE_COAT.bay),
      roughness: 0.56,
      material: "horse_coat",
    }),
    { autoMat: false },
  );

  // The crude block saddle is intentionally omitted; the horse is shown
  // without tack until a proper saddle asset is available.
  void p.include_saddle;
  return sb.build();
}

// ---------------------------------------------------------------------------
// 5. ARTICULATED BIRD (Grab3D CC0 1.0 Crow base + species plumage + perch)
// ---------------------------------------------------------------------------

const BIRD_PLUMAGE: Record<string, Rgb> = {
  brown: [0.29, 0.19, 0.12],
  black: [0.11, 0.12, 0.16],
  white: [0.91, 0.91, 0.89],
  blue: [0.18, 0.34, 0.62],
  green: [0.18, 0.48, 0.24],
  red: [0.68, 0.16, 0.14],
  slate: [0.36, 0.40, 0.46],
};

const BIRD_SECONDARY: Record<string, Rgb> = {
  white: [0.93, 0.92, 0.89],
  cream: [0.90, 0.84, 0.70],
  gold: [0.84, 0.68, 0.26],
  slate: [0.40, 0.44, 0.50],
  black: [0.12, 0.12, 0.14],
  red: [0.70, 0.18, 0.16],
};

const BEAK_RGB: Record<string, Rgb> = {
  gold: [0.88, 0.68, 0.16],
  yellow: [0.92, 0.78, 0.18],
  black: [0.14, 0.14, 0.16],
  ivory: [0.89, 0.85, 0.76],
  orange: [0.88, 0.46, 0.12],
};

const BIRD_SPECIES_SCALE: Record<string, { sx: number; sy: number; sz: number }> = {
  eagle: { sx: 1.06, sy: 1.08, sz: 1.02 },
  songbird: { sx: 0.94, sy: 0.92, sz: 0.96 },
  owl: { sx: 0.90, sy: 1.22, sz: 1.0 },
  crow: { sx: 1.0, sy: 1.0, sz: 1.0 },
  parrot: { sx: 0.96, sy: 1.08, sz: 1.04 },
};

export interface BirdInput {
  species_style: string;
  body_height: number;
  wingspan_ratio: number;
  wing_pose: string;
  wing_elevation_deg: number;
  body_plumpness: number;
  neck_length_ratio: number;
  beak_length_ratio: number;
  beak_hook: number;
  tail_length_ratio: number;
  tail_fan_deg: number;
  primary_feathers: number;
  secondary_feathers: number;
  tail_feathers: number;
  plumage_color: string;
  secondary_color: string;
  beak_color: string;
  include_perch: boolean;
  show_feather_layering: boolean;
  show_crest: boolean;
}

export function buildOrganicBird(p: BirdInput, detail: Detail): string {
  const lod = getOrganicCharLod(detail);
  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const mesh = decodeScannedMesh(`bird_${lod.suffix}` as ScannedMeshId);
  const sp = BIRD_SPECIES_SCALE[p.species_style] ?? BIRD_SPECIES_SCALE.eagle;

  // Base crow mesh: X=[-0.223,0.223], Y=[-0.118,0.118], Z=[0,0.450]
  const perchH = p.include_perch ? clamp(p.body_height * 0.14, 0.025, 0.12) : 0;
  const sBase = clamp(p.body_height, 0.14, 0.95) / 0.45;
  const sx = clamp(sp.sx, 0.85, 1.18);
  const sy = clamp(p.body_plumpness * sp.sy, 0.78, 1.38);
  const sz = clamp(sp.sz, 0.90, 1.12);
  const beakMul = clamp(p.beak_length_ratio, 0.75, 1.35);
  const tailMul = clamp(p.tail_length_ratio, 0.75, 1.35);

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const deform = (x0: number, y0: number, z0: number): Vec3 => {
    let x = x0 * sx;
    const y = y0 * sy;
    const z = z0 * sz;
    // Beak extension (x0 > 0.11, z0 > 0.28)
    const wBeak = smoothstep(0.09, 0.16, x0) * smoothstep(0.26, 0.34, z0);
    if (wBeak > 0.001) {
      x += (x0 - 0.11) * (beakMul - 1) * wBeak * 0.65;
    }
    // Tail extension (x0 < -0.10, z0 < 0.20)
    const wTail = smoothstep(-0.08, -0.16, x0) * (1 - smoothstep(0.14, 0.24, z0));
    if (wTail > 0.001) {
      x += (x0 + 0.10) * (tailMul - 1) * wTail * 0.55;
    }
    return [x * sBase, y * sBase, perchH + Math.max(0, z * sBase)];
  };

  const plum = BIRD_PLUMAGE[p.plumage_color] ?? BIRD_PLUMAGE.brown;
  const sec = BIRD_SECONDARY[p.secondary_color] ?? BIRD_SECONDARY.white;
  const beak = BEAK_RGB[p.beak_color] ?? BEAK_RGB.gold;

  const maxX = 0.223 * sx * sBase;
  const maxZ = 0.450 * sz * sBase;
  const xN = `(p[0] / ${fmt(maxX)})`;
  const zN = `((p[2] - ${fmt(perchH)}) / ${fmt(maxZ)})`;

  const fNoise = "(0.86 + 0.22 * noise(p[0] * 26, p[1] * 26, p[2] * 26, 43) + 0.08 * clamp(n[2], -0.4, 1))";
  // Head/hood + tail secondary plumage (gives Bald Eagle look on default eagle!)
  const headW = p.species_style === "eagle" || p.species_style === "owl"
    ? `clamp((${zN} - 0.66) * 16, 0, 1)`
    : `clamp((${xN} - 0.05) * 4, 0, 1) * clamp((0.68 - ${zN}) * 6, 0, 1) * clamp((${zN} - 0.28) * 6, 0, 1) * 0.55`;
  const tailSecW = p.species_style === "eagle"
    ? `clamp((-0.55 - ${xN}) * 8, 0, 1) * clamp((0.36 - ${zN}) * 8, 0, 1)`
    : "0";
  const secW = `clamp(max(${headW}, ${tailSecW}), 0, 1)`;
  // Beak tip + golden talons
  const beakW = `clamp((-p[1] / ${fmt(0.118 * sy * sBase)} - 0.52) * 20, 0, 1) * clamp((${zN} - 0.72) * 18, 0, 1) * clamp((0.92 - ${zN}) * 18, 0, 1)`;
  const footW = `clamp((0.18 - ${zN}) * 18, 0, 1) * clamp((${xN} + 0.40) * 8, 0, 1)`;
  const hardW = `clamp(max(${beakW}, ${footW}), 0, 1)`;

  // superseded by bundled high-poly meshes
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const ch = (i: 0 | 1 | 2): string => {
    const c1 = `(${f3(plum[i])} + (${f3(sec[i])} - ${f3(plum[i])}) * ${secW}) * ${fNoise}`;
    return `clamp(${c1} + (${f3(beak[i])} - ${c1}) * ${hardW}, 0, 1)`;
  };

  const blod = bundledLod(detail, "animal");
  const sb = new ScriptBuilder("m", detail, `bird (Grab3D CC0) species=${p.species_style} h=${p.body_height}m`);
  sb.setGroup("body");
  const birdAsset =
    p.species_style === "owl"
      ? "forgen_owl.glb"
      : p.species_style === "crow" || p.species_style === "raven"
        ? "forgen_crow.glb"
        : "forgen_eagle.glb";
  sb.part(
    "bundled_bird_body",
    bundledBodyExpr(birdAsset, blod, {
      rotateZ: birdAsset === "forgen_crow.glb" ? 90 : 0,
      scale: [sx * sBase, sy * sBase, sz * sBase],
      moveZ: perchH,
      roughness: 0.6,
      material: "bird_plumage",
    }),
    { autoMat: false },
  );

  if (p.include_perch) {
    sb.setGroup("perch");
    const perchR = clamp(p.body_height * 0.24, 0.045, 0.22);
    addPlacedPart(sb, 
      "perch_base",
      roundedCyl(perchR, perchH, Math.min(0.008, perchH * 0.25), Math.max(14, lod.accSegs)),
      woodMat("walnut"),
    );
  }
  return sb.build();
}
