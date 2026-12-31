/**
 * Parametric furniture templates (unit: metres, Z-up).
 *
 * Designed for smooth, soft silhouettes: plump superellipse cushions on sofas
 * and beds, splayed tapered capsule legs with metal ferrules, beveled hardwood
 * tabletops, Shaker cabinetry with recessed reveals, and revolved hollow lamp
 * shades containing emissive bulbs.
 */
import type { TemplateEntry } from "./types";
import { defineTemplate } from "./types";
import { fabricMat, mat, metalMat, paintMat, woodMat } from "./materials";
import {
  ScriptBuilder,
  add,
  capsule,
  catmullRom3,
  chamferedPlate,
  clamp,
  cut,
  degToRad,
  ellipsoid,
  fmt,
  lathe,
  lerp,
  loftShell,
  loftRaw,
  mulberry32,
  rot,
  roundedBox,
  roundedCyl,
  torusRing,
  triCountBox,
  triCountCyl,
  triCountLoft,
  triCountRevolve,
  triCountSphere,
  triCountTorus,
  tubeAlongPath,
  tuple,
  type Vec2,
  type Vec3,
} from "./polish";

type WoodOption =
  | "oak"
  | "walnut"
  | "pine"
  | "birch"
  | "mahogany"
  | "teak"
  | "white"
  | "charred";

function resolveLegFinish(kind: string): string {
  switch (kind) {
    case "oak":
    case "walnut":
    case "birch":
    case "mahogany":
    case "teak":
    case "white":
    case "charred":
      return woodMat(kind as WoodOption);
    case "black_metal":
      return mat("anodizedBlack");
    case "brass":
      return mat("brass");
    case "chrome":
      return mat("chrome");
    case "steel":
      return mat("brushedMetal");
    default:
      return woodMat("oak");
  }
}

function resolveHardwareFinish(kind: string): string {
  switch (kind) {
    case "brass":
      return mat("brass");
    case "chrome":
      return mat("chrome");
    case "black":
      return mat("anodizedBlack");
    case "bronze":
      return mat("bronze");
    case "copper":
      return mat("copper");
    case "steel":
      return mat("stainlessSteel");
    default:
      return mat("brass");
  }
}

/** Build a soft, crowned rectangular pillow/cushion via superellipse lofting along X. */
function plumpCushion(
  sx: number,
  sy: number,
  sz: number,
  exponent: number,
  segs: number,
  opts?: {
    readonly crown?: number;
    readonly rot?: Vec3;
    readonly at?: Vec3;
  },
): string {
  const crown = opts?.crown ?? 0.14;
  const hw = sx / 2;
  const hd = sy / 2;
  const hh = sz / 2;
  const count = Math.min(23, Math.max(9, Math.round(segs * 0.69)));
  const stations = Array.from({ length: count }, (_, i) => {
    const u = Math.sin(Math.PI * (i / (count - 1) - 0.5));
    const edge = Math.sqrt(Math.max(0.08, 1 - Math.pow(Math.abs(u), 3.4)));
    const puff =
      1 +
      crown * (1 - u * u) -
      0.055 * Math.exp(-8 * u * u) +
      0.012 * Math.cos(19 * u);
    return {
      pos: u * hw,
      halfWidth: hd * Math.max(0.45, Math.pow(edge, 0.42)),
      bottom: -hh * edge * (1 + crown * 0.35 * (1 - u * u)),
      top: hh * edge * puff,
      expTop: exponent,
      expBottom: Math.min(0.7, exponent * 1.15),
    };
  });
  return loftShell(
    stations,
    Math.min(38, Math.max(16, Math.round(segs * 1.14))),
    "x",
    {
      smoothAngle: 62,
      rot: opts?.rot,
      at: opts?.at,
    },
  );
}

// ---------------------------------------------------------------------------
// 1. Chair generator (22 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const chairTemplate = defineTemplate({
  id: "chair",
  category: "furniture",
  title: "Designer Chair",
  description:
    "Smooth dining, lounge, armchair, or stool featuring contoured seat shell, plump upholstered cushion, reclined slatted or curved backrest, splayed tapered capsule legs with ferrules, stretchers, and optional armrests.",
  keywords: [
    "chair",
    "dining chair",
    "armchair",
    "lounge chair",
    "stool",
    "seat",
    "seating",
  ],
  unit: "m",
  params: {
    style: {
      type: "enum",
      default: "dining",
      options: ["dining", "lounge", "armchair", "stool"],
      description: "Overall chair typology",
    },
    seatWidth: {
      type: "number",
      default: 0.48,
      min: 0.32,
      max: 0.78,
      step: 0.02,
      unit: "m",
      description: "Seat width along X",
    },
    seatDepth: {
      type: "number",
      default: 0.46,
      min: 0.32,
      max: 0.74,
      step: 0.02,
      unit: "m",
      description: "Seat depth along Y",
    },
    seatHeight: {
      type: "number",
      default: 0.45,
      min: 0.32,
      max: 0.76,
      step: 0.01,
      unit: "m",
      description: "Floor-to-seat top surface height",
    },
    seatThickness: {
      type: "number",
      default: 0.048,
      min: 0.024,
      max: 0.14,
      step: 0.004,
      unit: "m",
      description: "Structural seat shell thickness",
    },
    seatRounding: {
      type: "number",
      default: 0.055,
      min: 0.015,
      max: 0.14,
      step: 0.005,
      unit: "m",
      description: "Corner rounding radius on seat",
    },
    backHeight: {
      type: "number",
      default: 0.4,
      min: 0.16,
      max: 0.62,
      step: 0.02,
      unit: "m",
      description: "Backrest height above seat top",
    },
    backThickness: {
      type: "number",
      default: 0.032,
      min: 0.016,
      max: 0.09,
      step: 0.004,
      unit: "m",
      description: "Backrest thickness",
    },
    backReclineDeg: {
      type: "number",
      default: 10,
      min: 0,
      max: 24,
      step: 1,
      unit: "deg",
      description: "Rearward ergonomic backrest tilt",
    },
    backStyle: {
      type: "enum",
      default: "curved",
      options: ["curved", "slatted", "solid", "open"],
      description: "Backrest design",
    },
    slatCount: {
      type: "integer",
      default: 4,
      min: 2,
      max: 7,
      description: "Vertical spindles for slatted backrests",
    },
    legRadius: {
      type: "number",
      default: 0.021,
      min: 0.011,
      max: 0.045,
      step: 0.002,
      unit: "m",
      description: "Upper leg radius before taper",
    },
    legSplayDeg: {
      type: "number",
      default: 7,
      min: 0,
      max: 18,
      step: 1,
      unit: "deg",
      description: "Outward splay angle of legs",
    },
    hasArmrests: {
      type: "boolean",
      default: false,
      description: "Add shaped armrests with vertical supports",
    },
    armHeight: {
      type: "number",
      default: 0.21,
      min: 0.14,
      max: 0.3,
      step: 0.01,
      unit: "m",
      description: "Armrest height above seat",
    },
    armWidth: {
      type: "number",
      default: 0.052,
      min: 0.028,
      max: 0.1,
      step: 0.004,
      unit: "m",
      description: "Armrest top pad width",
    },
    hasStretchers: {
      type: "boolean",
      default: true,
      description: "Add horizontal H-frame stretcher bars between legs",
    },
    hasCushion: {
      type: "boolean",
      default: true,
      description: "Add plump upholstered seat cushion",
    },
    woodSpecies: {
      type: "enum",
      default: "oak",
      options: [
        "oak",
        "walnut",
        "pine",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
      ],
      description: "Frame wood species",
    },
    upholstery: {
      type: "enum",
      default: "linen",
      options: [
        "gray",
        "linen",
        "charcoal",
        "navy",
        "sage",
        "burgundy",
        "velvet",
        "cream",
      ],
      description: "Seat cushion fabric swatch",
    },
    legFinish: {
      type: "enum",
      default: "oak",
      options: [
        "oak",
        "walnut",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
        "black_metal",
        "brass",
        "chrome",
      ],
      description: "Leg finish",
    },
    ferruleFinish: {
      type: "enum",
      default: "brass",
      options: ["brass", "chrome", "black", "bronze", "steel"],
      description: "Metal foot ferrule finish",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 12
        : detail === "standard"
          ? 16
          : detail === "high"
            ? 24
            : detail === "ultra"
              ? 32
              : 42;
    return (
      triCountLoft(8, seg) * 5 +
      triCountCyl(seg, 1) * 6 +
      (p.hasCushion ? triCountLoft(6, seg) : 0) +
      (p.hasArmrests || p.style === "armchair" ? triCountLoft(6, seg) * 4 : 0) +
      (p.backStyle === "slatted" ? p.slatCount * triCountCyl(10, 1) : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder("m", detail, `Chair (${p.style})`);
    const ds = sb.spec;
    const isStool = p.style === "stool";
    const isLounge = p.style === "lounge";
    const seatW = isLounge ? Math.max(p.seatWidth, 0.62) : p.seatWidth;
    const seatD = isLounge ? Math.max(p.seatDepth, 0.58) : p.seatDepth;
    const seatH = isStool
      ? Math.max(p.seatHeight, 0.62)
      : isLounge
        ? Math.min(p.seatHeight, 0.42)
        : p.seatHeight;
    const cushionT = p.hasCushion ? 0.052 : 0;
    const baseSeatZ = seatH - p.seatThickness - cushionT * 0.65;
    const frameMat = woodMat(p.woodSpecies);
    const legMat = resolveLegFinish(p.legFinish);
    const clothMat = fabricMat(p.upholstery);
    const ferruleMat = resolveHardwareFinish(p.ferruleFinish);

    // 1. Splayed tapered capsule legs with metal ferrules resting at z = 0.
    sb.setGroup("chair/legs");
    const splay = Math.tan(degToRad(p.legSplayDeg)) * baseSeatZ;
    const topX = seatW * 0.39;
    const topY = seatD * 0.39;
    const rTop = p.legRadius;
    const rBot = Math.max(0.009, rTop * 0.62);

    const legs: {
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      name: string;
    }[] = [
      {
        x0: -topX - splay,
        y0: -topY - splay,
        x1: -topX,
        y1: -topY,
        name: "leg_front_left",
      },
      {
        x0: topX + splay,
        y0: -topY - splay,
        x1: topX,
        y1: -topY,
        name: "leg_front_right",
      },
      {
        x0: -topX - splay,
        y0: topY + splay,
        x1: -topX,
        y1: topY,
        name: "leg_rear_left",
      },
      {
        x0: topX + splay,
        y0: topY + splay,
        x1: topX,
        y1: topY,
        name: "leg_rear_right",
      },
    ];
    for (const lg of legs) {
      sb.part(
        lg.name,
        capsule(
          [lg.x0, lg.y0, rBot * 0.35],
          [lg.x1, lg.y1, baseSeatZ + 0.02],
          rBot,
          rTop,
          ds.radialSegs,
          2,
        ),
        { mat: legMat, tris: triCountLoft(7, ds.radialSegs) },
      );
      if (ds.showSecondary) {
        const t = 0.14;
        sb.part(
          `${lg.name}_ferrule`,
          capsule(
            [lg.x0, lg.y0, rBot * 0.35],
            [
              lerp(lg.x0, lg.x1, t),
              lerp(lg.y0, lg.y1, t),
              lerp(rBot * 0.35, baseSeatZ, t),
            ],
            rBot * 1.04,
            lerp(rBot, rTop, t) * 1.05,
            ds.radialSegs,
            2,
          ),
          { mat: ferruleMat, tris: triCountLoft(6, ds.radialSegs) },
        );
      }
    }

    // Apron rail under seat.
    sb.part(
      "seat_apron",
      chamferedPlate(seatW * 0.84, seatD * 0.82, 0.042, 0.04, 0.006, detail, {
        z0: baseSeatZ - 0.03,
      }),
      { mat: frameMat, tris: 112 },
    );

    // Optional H-frame stretcher bars.
    if (p.hasStretchers) {
      const sz = baseSeatZ * 0.38;
      const sx = topX + splay * (1 - sz / baseSeatZ);
      const sy = topY + splay * (1 - sz / baseSeatZ);
      let st = capsule(
        [-sx, -sy, sz],
        [-sx, sy, sz],
        rTop * 0.56,
        rTop * 0.56,
        12,
        2,
      );
      st += add(
        capsule([sx, -sy, sz], [sx, sy, sz], rTop * 0.56, rTop * 0.56, 12, 2),
      );
      st += add(
        capsule([-sx, 0, sz], [sx, 0, sz], rTop * 0.52, rTop * 0.52, 12, 2),
      );
      sb.part("stretchers", st, { mat: legMat, tris: triCountLoft(6, 12) * 3 });
    }

    // 2. Seat shell and plump rounded cushion.
    sb.setGroup("chair/seat");
    sb.part(
      "seat_shell",
      chamferedPlate(
        seatW,
        seatD,
        p.seatThickness,
        p.seatRounding,
        p.seatThickness * 0.24,
        detail,
        {
          z0: baseSeatZ,
        },
      ),
      { mat: frameMat, tris: 160 },
    );
    if (p.hasCushion) {
      sb.part(
        "seat_cushion",
        plumpCushion(seatW * 0.92, seatD * 0.9, cushionT, 0.38, ds.loftSegs, {
          crown: 0.16,
          at: [0, -0.01, baseSeatZ + p.seatThickness + cushionT * 0.35],
        }),
        { mat: clothMat, tris: triCountLoft(6, ds.loftSegs) },
      );
    }

    // 3. Ergonomic reclined backrest.
    if (!isStool && p.backStyle !== "open") {
      sb.setGroup("chair/backrest");
      const reclineRad = degToRad(p.backReclineDeg);
      const postTopY = topY + Math.sin(reclineRad) * p.backHeight;
      const postTopZ =
        baseSeatZ + p.seatThickness + Math.cos(reclineRad) * p.backHeight;

      for (const s of [-1, 1]) {
        sb.part(
          s < 0 ? "back_post_left" : "back_post_right",
          capsule(
            [s * topX, topY, baseSeatZ + 0.01],
            [s * topX, postTopY, postTopZ],
            rTop * 0.88,
            rTop * 0.68,
            ds.radialSegs,
            2,
          ),
          { mat: frameMat, tris: triCountLoft(6, ds.radialSegs) },
        );
      }

      if (p.backStyle === "slatted") {
        // Top crest rail + slender spindles.
        sb.part(
          "back_crest_rail",
          plumpCushion(
            seatW * 0.94,
            p.backThickness * 1.15,
            0.068,
            0.34,
            ds.loftSegs,
            {
              crown: 0.06,
              rot: [-p.backReclineDeg, 0, 0],
              at: [0, postTopY, postTopZ - 0.025],
            },
          ),
          { mat: frameMat, tris: triCountLoft(6, ds.loftSegs) },
        );
        let slats = "";
        for (let i = 0; i < p.slatCount; i++) {
          const lx =
            -topX * 0.72 +
            (p.slatCount === 1 ? 0 : (i / (p.slatCount - 1)) * topX * 1.44);
          const expr = capsule(
            [lx, topY + 0.01, baseSeatZ + p.seatThickness],
            [lx, postTopY - 0.01, postTopZ - 0.02],
            0.011,
            0.009,
            10,
            2,
          );
          slats = slats ? slats + add(expr) : expr;
        }
        sb.part("back_spindles", slats, {
          mat: frameMat,
          tris: p.slatCount * triCountLoft(5, 10),
        });
      } else if (p.backStyle === "curved") {
        // Gently bent horizontal backrest band sweeping around sitter.
        // Centre the band near the post tops so the posts do not poke out above it.
        const railR = Math.max(0.032, p.backThickness * 1.25);
        const railT = Math.max(0.5, 1 - railR / Math.max(0.05, p.backHeight));
        const midZ =
          baseSeatZ +
          p.seatThickness +
          Math.cos(reclineRad) * p.backHeight * railT;
        const midY = topY + Math.sin(reclineRad) * p.backHeight * railT;
        const curvePts = [
          [-seatW * 0.46, midY - seatD * 0.24, midZ],
          [-seatW * 0.34, midY - seatD * 0.02, midZ],
          [0, midY + 0.04, midZ],
          [seatW * 0.34, midY - seatD * 0.02, midZ],
          [seatW * 0.46, midY - seatD * 0.24, midZ],
        ] as const;
        sb.part(
          "back_curved_rail",
          tubeAlongPath(curvePts, Math.max(0.032, p.backThickness * 1.25), {
            radialSegs: ds.radialSegs,
            smoothCurve: true,
            samplesPerSeg: 5,
          }),
          {
            mat: p.hasCushion ? clothMat : frameMat,
            tris: 20 * ds.radialSegs * 2,
          },
        );
      } else {
        // Solid plush backrest cushion.
        const midZ = baseSeatZ + p.seatThickness + p.backHeight * 0.62;
        const midY = topY + Math.sin(reclineRad) * p.backHeight * 0.62;
        sb.part(
          "back_solid_pad",
          plumpCushion(
            seatW * 0.88,
            Math.max(p.backThickness, p.hasCushion ? 0.068 : p.backThickness),
            p.backHeight * 0.68,
            0.35,
            ds.loftSegs,
            {
              crown: 0.14,
              rot: [-p.backReclineDeg, 0, 0],
              at: [0, midY, midZ],
            },
          ),
          {
            mat: p.hasCushion ? clothMat : frameMat,
            tris: triCountLoft(6, ds.loftSegs),
          },
        );
      }
    }

    // 4. Optional armrests.
    if ((p.hasArmrests || p.style === "armchair") && !isStool) {
      sb.setGroup("chair/armrests");
      const armZ = seatH + p.armHeight;
      for (const s of [-1, 1]) {
        const ax = s * (seatW * 0.5 + p.armWidth * 0.22);
        sb.part(
          s < 0 ? "armrest_left" : "armrest_right",
          plumpCushion(
            p.armWidth,
            seatD * 0.86,
            0.036,
            0.36,
            Math.max(12, ds.loftSegs / 2),
            {
              crown: 0.1,
              at: [ax, 0.02, armZ],
            },
          ),
          { mat: frameMat, tris: triCountLoft(6, 12) },
        );
        sb.part(
          s < 0 ? "arm_post_left" : "arm_post_right",
          capsule(
            [ax * 0.92, -seatD * 0.32, baseSeatZ + 0.01],
            [ax, -seatD * 0.3, armZ - 0.01],
            0.018,
            0.016,
            12,
            2,
          ),
          { mat: frameMat, tris: triCountLoft(5, 12) },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 2. Table generator (22 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const tableTemplate = defineTemplate({
  id: "table",
  category: "furniture",
  title: "Table / Desk",
  description:
    "Dining, coffee, desk, or round pedestal table with bullnose/chamfered/rounded hardwood, marble, concrete, or glass top, apron frame, optional drawers, lower shelf, and tapered, trestle, slab, or turned pedestal legs.",
  keywords: [
    "table",
    "dining table",
    "coffee table",
    "desk",
    "worktable",
    "side table",
    "console",
  ],
  unit: "m",
  params: {
    style: {
      type: "enum",
      default: "dining",
      options: ["dining", "coffee", "desk", "round"],
      description: "Table typology",
    },
    length: {
      type: "number",
      default: 1.85,
      min: 0.65,
      max: 3.4,
      step: 0.05,
      unit: "m",
      description: "Top length along X (or diameter if round)",
    },
    width: {
      type: "number",
      default: 0.94,
      min: 0.45,
      max: 1.5,
      step: 0.02,
      unit: "m",
      description: "Top depth along Y",
    },
    height: {
      type: "number",
      default: 0.75,
      min: 0.36,
      max: 0.86,
      step: 0.01,
      unit: "m",
      description: "Floor-to-top surface height",
    },
    topThickness: {
      type: "number",
      default: 0.042,
      min: 0.018,
      max: 0.09,
      step: 0.004,
      unit: "m",
      description: "Tabletop thickness",
    },
    edgeProfile: {
      type: "enum",
      default: "rounded",
      options: ["rounded", "chamfered", "bullnose", "square"],
      description: "Edge shaping profile",
    },
    cornerRadius: {
      type: "number",
      default: 0.045,
      min: 0.005,
      max: 0.18,
      step: 0.005,
      unit: "m",
      description: "Outer corner rounding radius",
    },
    overhang: {
      type: "number",
      default: 0.11,
      min: 0.02,
      max: 0.28,
      step: 0.01,
      unit: "m",
      description: "Top overhang past leg apron",
    },
    apronHeight: {
      type: "number",
      default: 0.08,
      min: 0.03,
      max: 0.16,
      step: 0.01,
      unit: "m",
      description: "Under-top apron rail height",
    },
    apronThickness: {
      type: "number",
      default: 0.028,
      min: 0.016,
      max: 0.06,
      step: 0.004,
      unit: "m",
      description: "Apron board thickness",
    },
    legStyle: {
      type: "enum",
      default: "tapered",
      options: ["tapered", "cylindrical", "trestle", "pedestal", "slab"],
      description: "Leg or base geometry style",
    },
    legRadius: {
      type: "number",
      default: 0.032,
      min: 0.016,
      max: 0.07,
      step: 0.004,
      unit: "m",
      description: "Upper leg radius",
    },
    legSplayDeg: {
      type: "number",
      default: 5,
      min: 0,
      max: 16,
      step: 1,
      unit: "deg",
      description: "Outward splay angle of legs",
    },
    hasLowerShelf: {
      type: "boolean",
      default: false,
      description: "Include slatted or solid lower storage shelf",
    },
    shelfHeight: {
      type: "number",
      default: 0.2,
      min: 0.1,
      max: 0.42,
      step: 0.02,
      unit: "m",
      description: "Lower shelf elevation above floor",
    },
    hasDrawers: {
      type: "boolean",
      default: false,
      description: "Embed front drawer faces with metal pulls into apron",
    },
    drawerCount: {
      type: "integer",
      default: 2,
      min: 1,
      max: 3,
      description: "Number of front drawers",
    },
    hasLevelingFeet: {
      type: "boolean",
      default: true,
      description: "Add brass/rubber leveling feet under legs",
    },
    woodSpecies: {
      type: "enum",
      default: "oak",
      options: [
        "oak",
        "walnut",
        "pine",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
      ],
      description: "Primary wood finish",
    },
    topMaterial: {
      type: "enum",
      default: "wood",
      options: ["wood", "marble", "concrete", "glass"],
      description: "Tabletop material override",
    },
    baseFinish: {
      type: "enum",
      default: "oak",
      options: [
        "oak",
        "walnut",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
        "black_metal",
        "brass",
        "chrome",
      ],
      description: "Base/leg finish",
    },
    hardwareFinish: {
      type: "enum",
      default: "brass",
      options: ["brass", "chrome", "black", "bronze", "steel"],
      description: "Drawer pull & foot pad finish",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 14
        : detail === "standard"
          ? 22
          : detail === "high"
            ? 32
            : detail === "ultra"
              ? 44
              : 56;
    const topTris =
      p.style === "round" ? triCountRevolve(10, seg) : triCountLoft(5, seg);
    const legTris =
      p.legStyle === "pedestal" || p.style === "round"
        ? triCountRevolve(14, seg)
        : triCountLoft(6, seg) * 4;
    return (
      topTris +
      legTris +
      (p.hasDrawers ? p.drawerCount * 120 : 0) +
      (p.hasLowerShelf ? 160 : 0) +
      120
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Table (${p.style}, ${p.legStyle})`,
    );
    const ds = sb.spec;
    const H = p.style === "coffee" ? Math.min(p.height, 0.48) : p.height;
    const L = p.length;
    const W = p.style === "round" ? p.length : p.width;
    const topT = p.topThickness;
    const underTopZ = H - topT;

    const topMat =
      p.topMaterial === "marble"
        ? mat("marble")
        : p.topMaterial === "concrete"
          ? mat("concrete")
          : p.topMaterial === "glass"
            ? mat("glassClear")
            : woodMat(p.woodSpecies);
    const legMat = resolveLegFinish(p.baseFinish);
    const hwMat = resolveHardwareFinish(p.hardwareFinish);

    // 1. Tabletop with true edge shaping.
    sb.setGroup("table/top");
    if (p.style === "round") {
      const r = L / 2;
      const e = clamp(
        p.edgeProfile === "square" ? 0.004 : topT * 0.42,
        0.004,
        topT * 0.48,
      );
      const prof: Vec2[] =
        p.edgeProfile === "bullnose"
          ? [
              [0, underTopZ],
              [r - e, underTopZ],
              [r - e * 0.25, underTopZ + topT * 0.16],
              [r, underTopZ + topT * 0.5],
              [r - e * 0.25, underTopZ + topT * 0.84],
              [r - e, H],
              [0, H],
            ]
          : [
              [0, underTopZ],
              [r - e, underTopZ],
              [r, underTopZ + e * 0.55],
              [r, H - e * 0.35],
              [r - e * 0.35, H],
              [0, H],
            ];
      sb.part(
        "tabletop_round",
        lathe(prof, Math.max(24, ds.radialSegs * 1.2)),
        {
          mat: topMat,
          tris: triCountRevolve(prof.length, ds.radialSegs),
        },
      );
    } else {
      const bevelAmt =
        p.edgeProfile === "square"
          ? 0.004
          : p.edgeProfile === "chamfered"
            ? topT * 0.28
            : topT * 0.4;
      sb.part(
        "tabletop",
        chamferedPlate(L, W, topT, p.cornerRadius, bevelAmt, detail, {
          z0: underTopZ,
        }),
        { mat: topMat, tris: 180 },
      );
    }

    // 2. Under-top apron + optional drawers.
    const apX = Math.max(0.3, L - p.overhang * 2);
    const apY = Math.max(0.28, W - p.overhang * 2);
    const apH = clamp(p.apronHeight, 0.03, H * 0.24);
    if (p.style !== "round" && p.legStyle !== "pedestal") {
      sb.setGroup("table/apron");
      sb.part(
        "apron_frame",
        roundedBox(apX, apY, apH, 0.012, 1, {
          at: [0, 0, underTopZ - apH / 2 + 0.006],
        }),
        { mat: legMat, tris: triCountBox(1) },
      );
      if (p.hasDrawers && apH >= 0.05) {
        const dCount = p.drawerCount;
        const slotW = (apX - 0.12) / dCount;
        for (let i = 0; i < dCount; i++) {
          const dx = -apX / 2 + 0.06 + (i + 0.5) * slotW;
          sb.part(
            `drawer_front_${i + 1}`,
            roundedBox(slotW - 0.025, 0.022, apH - 0.02, 0.006, 1, {
              at: [dx, -apY / 2 - 0.008, underTopZ - apH / 2],
            }),
            { mat: woodMat(p.woodSpecies), tris: triCountBox(1) },
          );
          sb.part(
            `drawer_pull_${i + 1}`,
            roundedBox(Math.min(0.14, slotW * 0.36), 0.026, 0.018, 0.005, 1, {
              at: [dx, -apY / 2 - 0.028, underTopZ - apH / 2],
            }),
            { mat: hwMat, tris: triCountBox(1) },
          );
        }
      }
    }

    // 3. Base / Legs.
    sb.setGroup("table/base");
    if (p.style === "round" || p.legStyle === "pedestal") {
      const pedR = Math.min(L, W) * 0.095;
      const footR = Math.min(L, W) * 0.32;
      const prof: Vec2[] = [
        [0, 0],
        [footR, 0],
        [footR, 0.026],
        [footR * 0.65, 0.06],
        [pedR * 1.15, 0.16],
        [pedR * 0.85, underTopZ * 0.48],
        [pedR * 1.25, underTopZ * 0.88],
        [footR * 0.85, underTopZ - 0.03],
        [footR * 0.85, underTopZ],
        [0, underTopZ],
      ];
      sb.part("pedestal_column", lathe(prof, ds.radialSegs), {
        mat: legMat,
        tris: triCountRevolve(prof.length, ds.radialSegs),
      });
    } else if (p.legStyle === "trestle") {
      for (const s of [-1, 1]) {
        const tx = s * (apX * 0.4);
        sb.part(
          s < 0 ? "trestle_foot_left" : "trestle_foot_right",
          roundedBox(0.12, apY * 0.94, 0.075, 0.016, 2, {
            z0: 0,
            at: [tx, 0, 0.0375],
          }),
          { mat: legMat, tris: triCountBox(2) },
        );
        sb.part(
          s < 0 ? "trestle_leg_left" : "trestle_leg_right",
          roundedBox(0.085, apY * 0.34, underTopZ - 0.06, 0.016, 2, {
            at: [tx, 0, (underTopZ + 0.05) / 2],
          }),
          { mat: legMat, tris: triCountBox(2) },
        );
      }
      sb.part(
        "trestle_stretcher",
        roundedBox(apX * 0.84, 0.08, 0.09, 0.014, 1, { at: [0, 0, 0.24] }),
        { mat: legMat, tris: triCountBox(1) },
      );
    } else if (p.legStyle === "slab") {
      for (const s of [-1, 1]) {
        sb.part(
          s < 0 ? "slab_leg_left" : "slab_leg_right",
          roundedBox(0.08, apY * 0.94, underTopZ + 0.01, 0.018, 2, {
            at: [s * (apX * 0.42), 0, underTopZ / 2],
          }),
          { mat: legMat, tris: triCountBox(2) },
        );
      }
    } else {
      // Tapered or cylindrical 4-leg frame with optional splay and leveling feet.
      const splay = Math.tan(degToRad(p.legSplayDeg)) * underTopZ;
      const rx = apX / 2 - p.legRadius * 1.1;
      const ry = apY / 2 - p.legRadius * 1.1;
      const rBot = p.legStyle === "tapered" ? p.legRadius * 0.58 : p.legRadius;
      const footH = p.hasLevelingFeet ? 0.018 : 0;
      const corners: readonly (readonly [number, number, string])[] = [
        [-1, -1, "front_left"],
        [1, -1, "front_right"],
        [-1, 1, "rear_left"],
        [1, 1, "rear_right"],
      ];
      for (const [sx, sy, id] of corners) {
        const x1 = sx * rx;
        const y1 = sy * ry;
        const x0 = x1 + sx * splay;
        const y0 = y1 + sy * splay;
        sb.part(
          `leg_${id}`,
          capsule(
            [x0, y0, footH + rBot * 0.3],
            [x1, y1, underTopZ + 0.01],
            rBot,
            p.legRadius,
            ds.radialSegs,
            2,
          ),
          { mat: legMat, tris: triCountLoft(7, ds.radialSegs) },
        );
        if (p.hasLevelingFeet) {
          sb.part(
            `foot_pad_${id}`,
            roundedCyl(
              rBot * 1.12,
              footH + 0.008,
              0.004,
              Math.max(12, ds.radialSegs / 2),
              1,
              {
                at: [x0, y0, 0],
              },
            ),
            { mat: hwMat, tris: triCountCyl(16, 1) },
          );
        }
      }
    }

    // 4. Optional lower storage shelf.
    if (p.hasLowerShelf && p.style !== "round" && p.legStyle !== "pedestal") {
      sb.part(
        "lower_shelf",
        chamferedPlate(apX * 0.9, apY * 0.88, 0.028, 0.02, 0.006, detail, {
          z0: p.shelfHeight,
        }),
        { mat: woodMat(p.woodSpecies), tris: 120 },
      );
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 3. Sofa generator (24 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const sofaTemplate = defineTemplate({
  id: "sofa",
  category: "furniture",
  title: "Upholstered Sofa",
  description:
    "Plush modern, midcentury, loveseat, or sectional chaise sofa built from soft superellipse lofted cushions, rolled/track/rounded armrests, tapered wood legs, throw pillows, and optional piping.",
  keywords: [
    "sofa",
    "couch",
    "loveseat",
    "sectional",
    "chaise",
    "settee",
    "divan",
  ],
  unit: "m",
  params: {
    style: {
      type: "enum",
      default: "standard",
      options: ["standard", "loveseat", "sectional", "midcentury"],
      description: "Sofa silhouette preset",
    },
    width: {
      type: "number",
      default: 2.24,
      min: 1.3,
      max: 3.6,
      step: 0.05,
      unit: "m",
      description: "Overall sofa width along X",
    },
    depth: {
      type: "number",
      default: 0.92,
      min: 0.72,
      max: 1.25,
      step: 0.02,
      unit: "m",
      description: "Overall sofa depth along Y",
    },
    seatHeight: {
      type: "number",
      default: 0.43,
      min: 0.34,
      max: 0.54,
      step: 0.01,
      unit: "m",
      description: "Floor-to-seat cushion top height",
    },
    baseHeight: {
      type: "number",
      default: 0.14,
      min: 0.09,
      max: 0.24,
      step: 0.01,
      unit: "m",
      description: "Upholstered seat platform rail thickness",
    },
    legHeight: {
      type: "number",
      default: 0.13,
      min: 0.04,
      max: 0.24,
      step: 0.01,
      unit: "m",
      description: "Clearance height of sofa legs",
    },
    legSplayDeg: {
      type: "number",
      default: 8,
      min: 0,
      max: 18,
      step: 1,
      unit: "deg",
      description: "Outward splay of midcentury legs",
    },
    seatCount: {
      type: "integer",
      default: 3,
      min: 2,
      max: 4,
      description: "Number of individual plush seat cushions",
    },
    cushionThickness: {
      type: "number",
      default: 0.16,
      min: 0.1,
      max: 0.24,
      step: 0.01,
      unit: "m",
      description: "Seat cushion loft thickness",
    },
    cushionRounding: {
      type: "number",
      default: 0.36,
      min: 0.22,
      max: 0.65,
      step: 0.02,
      description:
        "Superellipse softness exponent (lower = boxier, higher = rounder)",
    },
    backHeight: {
      type: "number",
      default: 0.82,
      min: 0.64,
      max: 1.05,
      step: 0.02,
      unit: "m",
      description: "Overall backrest top height from floor",
    },
    backThickness: {
      type: "number",
      default: 0.19,
      min: 0.12,
      max: 0.3,
      step: 0.01,
      unit: "m",
      description: "Rear structural backrest depth",
    },
    backReclineDeg: {
      type: "number",
      default: 11,
      min: 2,
      max: 20,
      step: 1,
      unit: "deg",
      description: "Back cushion recline angle",
    },
    armWidth: {
      type: "number",
      default: 0.18,
      min: 0.09,
      max: 0.32,
      step: 0.01,
      unit: "m",
      description: "Width of each armrest",
    },
    armHeight: {
      type: "number",
      default: 0.62,
      min: 0.48,
      max: 0.78,
      step: 0.02,
      unit: "m",
      description: "Top height of armrests from floor",
    },
    armStyle: {
      type: "enum",
      default: "rounded",
      options: ["rounded", "track", "rolled", "low"],
      description: "Armrest shaping style",
    },
    pillowCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 4,
      description: "Decorative throw pillows tucked into corners",
    },
    hasChaise: {
      type: "boolean",
      default: false,
      description: "Extend one seat bay into a lounge chaise",
    },
    chaiseSide: {
      type: "enum",
      default: "right",
      options: ["left", "right"],
      description: "Side placement for chaise extension",
    },
    chaiseLength: {
      type: "number",
      default: 1.62,
      min: 1.25,
      max: 2.1,
      step: 0.05,
      unit: "m",
      description: "Total front-to-back depth of chaise lounge",
    },
    hasPiping: {
      type: "boolean",
      default: true,
      description:
        "Add fine welt piping bead along cushion edges at high+ detail",
    },
    upholstery: {
      type: "enum",
      default: "velvet",
      options: [
        "gray",
        "linen",
        "charcoal",
        "navy",
        "sage",
        "burgundy",
        "velvet",
        "cream",
      ],
      description: "Primary sofa textile",
    },
    legWood: {
      type: "enum",
      default: "walnut",
      options: [
        "oak",
        "walnut",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
        "black_metal",
        "brass",
      ],
      description: "Leg finish",
    },
    pillowAccent: {
      type: "enum",
      default: "linen",
      options: [
        "gray",
        "linen",
        "charcoal",
        "navy",
        "sage",
        "burgundy",
        "velvet",
        "cream",
      ],
      description: "Throw pillow textile accent",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 12
        : detail === "standard"
          ? 18
          : detail === "high"
            ? 26
            : detail === "ultra"
              ? 36
              : 48;
    return (
      triCountLoft(6, seg) * (p.seatCount * 2 + 4 + p.pillowCount) +
      triCountLoft(6, 12) * 6 +
      (p.hasPiping ? p.seatCount * triCountTorus(24, 8) : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Sofa (${p.style}, ${p.seatCount}-seat)`,
    );
    const ds = sb.spec;
    const W = p.style === "loveseat" ? Math.min(p.width, 1.78) : p.width;
    const D = p.depth;
    const armW = p.armWidth;
    const innerW = Math.max(0.9, W - armW * 2);
    const seatBaseZ = p.legHeight;
    const cushionZ = seatBaseZ + p.baseHeight;
    const armH =
      p.armStyle === "low" ? Math.min(p.armHeight, 0.54) : p.armHeight;
    const hasChaise = p.hasChaise || p.style === "sectional";
    const clothMat = fabricMat(p.upholstery);
    const accentMat = fabricMat(p.pillowAccent);
    const legMat = resolveLegFinish(p.legWood);
    const exp = clamp(p.cushionRounding, 0.24, 0.6);

    // 1. Legs resting at z = 0.
    sb.setGroup("sofa/legs");
    const legRTop = 0.028;
    const legRBot = 0.017;
    const splay =
      Math.tan(
        degToRad(
          p.style === "midcentury"
            ? Math.max(10, p.legSplayDeg)
            : p.legSplayDeg,
        ),
      ) * p.legHeight;
    const legPts: [number, number, string][] = [
      [-W / 2 + 0.14, -D / 2 + 0.14, "leg_fl"],
      [W / 2 - 0.14, -D / 2 + 0.14, "leg_fr"],
      [-W / 2 + 0.14, D / 2 - 0.14, "leg_rl"],
      [W / 2 - 0.14, D / 2 - 0.14, "leg_rr"],
    ];
    if (W > 2.2)
      legPts.push([0, -D / 2 + 0.14, "leg_fc"], [0, D / 2 - 0.14, "leg_rc"]);
    for (const [lx, ly, id] of legPts) {
      const sx = lx === 0 ? 0 : Math.sign(lx);
      const sy = Math.sign(ly);
      sb.part(
        id,
        capsule(
          [lx + sx * splay, ly + sy * splay, 0.005],
          [lx, ly, p.legHeight + 0.02],
          legRBot,
          legRTop,
          ds.radialSegs,
          2,
        ),
        { mat: legMat, tris: triCountLoft(6, ds.radialSegs) },
      );
    }

    // 2. Upholstered seat deck base, rear backrest shell, and sculpted armrests.
    sb.setGroup("sofa/body");
    sb.part(
      "sofa_deck_base",
      plumpCushion(W, D, p.baseHeight + 0.02, 0.24, ds.loftSegs, {
        crown: 0.04,
        at: [0, 0, seatBaseZ + p.baseHeight * 0.5],
      }),
      { mat: clothMat, tris: triCountLoft(6, ds.loftSegs) },
    );

    const backShellH = Math.max(
      0.32,
      p.backHeight - seatBaseZ - p.baseHeight * 0.5,
    );
    sb.part(
      "sofa_back_frame",
      plumpCushion(W, p.backThickness, backShellH, 0.28, ds.loftSegs, {
        crown: 0.06,
        at: [
          0,
          D / 2 - p.backThickness * 0.5,
          seatBaseZ + p.baseHeight * 0.6 + backShellH * 0.45,
        ],
      }),
      { mat: clothMat, tris: triCountLoft(6, ds.loftSegs) },
    );

    for (const s of [-1, 1]) {
      const ax = s * (W / 2 - armW / 2);
      const ah = Math.max(0.24, armH - seatBaseZ);
      const armExp =
        p.armStyle === "track" ? 0.22 : p.armStyle === "rounded" ? 0.42 : 0.34;
      let arm = plumpCushion(armW, D * 0.96, ah, armExp, ds.loftSegs, {
        crown: p.armStyle === "track" ? 0.03 : 0.1,
        at: [ax, -0.01, seatBaseZ + ah * 0.5],
      });
      if (p.armStyle === "rolled") {
        arm += add(
          roundedCyl(armW * 0.58, D * 0.96, armW * 0.12, ds.radialSegs, 2, {
            axis: "y",
            at: [ax + s * armW * 0.14, -D * 0.48, seatBaseZ + ah],
          }),
        );
      }
      sb.part(s < 0 ? "armrest_left" : "armrest_right", arm, {
        mat: clothMat,
        tris: triCountLoft(6, ds.loftSegs) * (p.armStyle === "rolled" ? 2 : 1),
      });
    }

    // 3. Individual plump seat cushions + optional chaise extension.
    sb.setGroup("sofa/cushions");
    const cW = innerW / p.seatCount;
    const seatD = Math.max(0.46, D - p.backThickness * 0.85);
    const chaiseIdx = p.chaiseSide === "left" ? 0 : p.seatCount - 1;
    for (let i = 0; i < p.seatCount; i++) {
      const cx = -innerW / 2 + (i + 0.5) * cW;
      const isChaiseSeat = hasChaise && i === chaiseIdx;
      const lenD = isChaiseSeat ? p.chaiseLength : seatD;
      const cy = isChaiseSeat
        ? D / 2 - p.backThickness * 0.8 - lenD / 2
        : -D / 2 + seatD * 0.48;

      if (isChaiseSeat) {
        // Chaise base platform extension + extra front legs.
        sb.part(
          "chaise_platform",
          plumpCushion(
            cW + armW * 0.15,
            lenD - seatD + 0.12,
            p.baseHeight,
            0.24,
            ds.loftSegs,
            {
              crown: 0.04,
              at: [
                cx,
                -D / 2 - (lenD - seatD) / 2,
                seatBaseZ + p.baseHeight * 0.5,
              ],
            },
          ),
          { mat: clothMat, tris: triCountLoft(6, ds.loftSegs) },
        );
        sb.part(
          "chaise_front_leg",
          capsule(
            [cx, -D / 2 - (lenD - seatD) + 0.14, 0.005],
            [cx, -D / 2 - (lenD - seatD) + 0.14, p.legHeight + 0.02],
            legRBot,
            legRTop,
            ds.radialSegs,
            2,
          ),
          { mat: legMat, tris: triCountLoft(6, ds.radialSegs) },
        );
      }

      sb.part(
        `seat_cushion_${i + 1}`,
        plumpCushion(cW - 0.018, lenD, p.cushionThickness, exp, ds.loftSegs, {
          crown: 0.16,
          at: [cx, cy, cushionZ + p.cushionThickness * 0.45],
        }),
        { mat: clothMat, tris: triCountLoft(6, ds.loftSegs) },
      );

      // Matching reclined plump back cushion.
      const backPadH = Math.max(
        0.32,
        p.backHeight - cushionZ - p.cushionThickness * 0.55,
      );
      sb.part(
        `back_cushion_${i + 1}`,
        plumpCushion(cW - 0.022, 0.19, backPadH, exp + 0.06, ds.loftSegs, {
          crown: 0.2,
          rot: [-p.backReclineDeg, 0, 0],
          at: [
            cx,
            D / 2 - p.backThickness - 0.06,
            cushionZ + p.cushionThickness * 0.72 + backPadH * 0.45,
          ],
        }),
        { mat: clothMat, tris: triCountLoft(6, ds.loftSegs) },
      );

      if (p.hasPiping && ds.showMicro) {
        sb.part(
          `seat_piping_${i + 1}`,
          torusRing(cW * 0.44, 0.009, 20, 8, {
            at: [cx, cy, cushionZ + p.cushionThickness * 0.85],
          }) + ` | scale(1,${fmt(lenD / cW)},0.65)`,
          { mat: clothMat, tris: triCountTorus(20, 8) },
        );
      }
    }

    // 4. Optional accent throw pillows nested softly into armrest corners.
    if (p.pillowCount > 0) {
      sb.setGroup("sofa/pillows");
      const n = Math.min(4, p.pillowCount),
        pitch = (innerW - 0.045) / n;
      const width = Math.min(0.36, pitch - 0.034);
      for (let i = 0; i < n; i++) {
        const px = (i - (n - 1) * 0.5) * pitch;
        sb.part(
          "throw_pillow_" + (i + 1),
          plumpCushion(width, 0.128, 0.334, 0.52, ds.loftSegs, {
            crown: 0.19,
            rot: [-11, 0, px < 0 ? 7 : -7],
            at: [
              px,
              D / 2 - p.backThickness - 0.297,
              cushionZ + p.cushionThickness + 0.176,
            ],
          }),
          { mat: accentMat, tris: triCountLoft(20, ds.loftSegs) },
        );
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 4. Bed generator (23 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const bedTemplate = defineTemplate({
  id: "bed",
  category: "furniture",
  title: "Modern Bed",
  description:
    "Platform bed with rounded wood/upholstered rails, tapered legs, sculpted headboard (upholstered, paneled, slatted, wingback), plush mattress, draped folded duvet blanket, and plump pillows.",
  keywords: [
    "bed",
    "bedroom",
    "mattress",
    "duvet",
    "headboard",
    "bunk",
    "queen bed",
    "king bed",
  ],
  unit: "m",
  params: {
    size: {
      type: "enum",
      default: "queen",
      options: ["twin", "full", "queen", "king", "custom"],
      description: "Standard mattress preset size",
    },
    width: {
      type: "number",
      default: 1.56,
      min: 0.9,
      max: 2.2,
      step: 0.02,
      unit: "m",
      description: "Custom bed width (used when size=custom)",
    },
    length: {
      type: "number",
      default: 2.04,
      min: 1.85,
      max: 2.3,
      step: 0.02,
      unit: "m",
      description: "Custom bed length",
    },
    platformHeight: {
      type: "number",
      default: 0.2,
      min: 0.1,
      max: 0.36,
      step: 0.01,
      unit: "m",
      description: "Side rail platform height",
    },
    legHeight: {
      type: "number",
      default: 0.14,
      min: 0.04,
      max: 0.28,
      step: 0.01,
      unit: "m",
      description: "Leg height under platform",
    },
    frameThickness: {
      type: "number",
      default: 0.055,
      min: 0.03,
      max: 0.12,
      step: 0.005,
      unit: "m",
      description: "Surrounding bed frame rail border width",
    },
    frameRounding: {
      type: "number",
      default: 0.05,
      min: 0.012,
      max: 0.14,
      step: 0.005,
      unit: "m",
      description: "Frame corner radius",
    },
    mattressHeight: {
      type: "number",
      default: 0.25,
      min: 0.14,
      max: 0.38,
      step: 0.01,
      unit: "m",
      description: "Mattress thickness",
    },
    headboardStyle: {
      type: "enum",
      default: "channel",
      options: [
        "upholstered",
        "paneled",
        "slatted",
        "wingback",
        "channel",
        "button",
      ],
      description: "Headboard design style",
    },
    headboardHeight: {
      type: "number",
      default: 1.18,
      min: 0.85,
      max: 1.6,
      step: 0.02,
      unit: "m",
      description: "Total headboard height above floor",
    },
    headboardThickness: {
      type: "number",
      default: 0.095,
      min: 0.04,
      max: 0.2,
      step: 0.01,
      unit: "m",
      description: "Headboard depth",
    },
    hasFootboard: {
      type: "boolean",
      default: false,
      description: "Include low footboard rail at end",
    },
    footboardHeight: {
      type: "number",
      default: 0.56,
      min: 0.4,
      max: 0.82,
      step: 0.02,
      unit: "m",
      description: "Footboard height above floor",
    },
    pillowCount: {
      type: "integer",
      default: 2,
      min: 1,
      max: 4,
      description: "Sleeping pillows propped against headboard",
    },
    pillowLoft: {
      type: "number",
      default: 0.14,
      min: 0.09,
      max: 0.22,
      step: 0.01,
      unit: "m",
      description: "Pillow puffiness thickness",
    },
    hasDuvet: {
      type: "boolean",
      default: true,
      description: "Drape thick rounded duvet and fold cuff over mattress",
    },
    duvetThickness: {
      type: "number",
      default: 0.055,
      min: 0.025,
      max: 0.12,
      step: 0.005,
      unit: "m",
      description: "Duvet layer thickness",
    },
    duvetFoldPosition: {
      type: "number",
      default: 0.64,
      min: 0.4,
      max: 0.82,
      step: 0.02,
      description: "Fraction of bed length covered by duvet",
    },
    hasUnderDrawers: {
      type: "boolean",
      default: false,
      description: "Add under-bed recessed drawer fronts",
    },
    woodSpecies: {
      type: "enum",
      default: "oak",
      options: [
        "oak",
        "walnut",
        "pine",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
      ],
      description: "Frame wood finish",
    },
    mattressFabric: {
      type: "enum",
      default: "cream",
      options: ["cream", "linen", "gray", "white"],
      description: "Fitted sheet / mattress fabric",
    },
    duvetFabric: {
      type: "enum",
      default: "sage",
      options: [
        "gray",
        "linen",
        "charcoal",
        "navy",
        "sage",
        "burgundy",
        "velvet",
        "cream",
      ],
      description: "Duvet / blanket textile",
    },
    pillowFabric: {
      type: "enum",
      default: "linen",
      options: [
        "gray",
        "linen",
        "charcoal",
        "navy",
        "sage",
        "burgundy",
        "velvet",
        "cream",
      ],
      description: "Pillow textile",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 12
        : detail === "standard"
          ? 18
          : detail === "high"
            ? 26
            : detail === "ultra"
              ? 36
              : 48;
    return (
      triCountLoft(6, seg) * (4 + p.pillowCount + (p.hasDuvet ? 2 : 0)) +
      triCountBox(2) * 4 +
      triCountLoft(6, 12) * 4
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Bed (${p.size}, ${p.headboardStyle})`,
    );
    const ds = sb.spec;
    const sizeDims: Record<string, readonly [number, number]> = {
      twin: [0.99, 1.91],
      full: [1.37, 1.91],
      queen: [1.54, 2.03],
      king: [1.93, 2.03],
    };
    const [mW, mL] =
      p.size === "custom" ? [p.width, p.length] : sizeDims[p.size]!;
    const fW = mW + p.frameThickness * 2;
    const fL = mL + p.frameThickness * 2;
    const frameMat = woodMat(p.woodSpecies);
    const sheetMat =
      p.mattressFabric === "white"
        ? mat("fabricLinen")
        : fabricMat(p.mattressFabric);
    const duvetMat = fabricMat(p.duvetFabric);
    const pillowMat = fabricMat(p.pillowFabric);

    // 1. Recessed tapered legs.
    sb.setGroup("bed/legs");
    const legH = p.legHeight;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        sb.part(
          `leg_${sx < 0 ? "l" : "r"}_${sy < 0 ? "f" : "b"}`,
          capsule(
            [sx * (fW / 2 - 0.14), sy * (fL / 2 - 0.14), 0.005],
            [sx * (fW / 2 - 0.14), sy * (fL / 2 - 0.14), legH + 0.02],
            0.022,
            0.036,
            ds.radialSegs,
            2,
          ),
          { mat: frameMat, tris: triCountLoft(6, ds.radialSegs) },
        );
      }
    }

    // 2. Platform frame & optional under-bed drawers.
    sb.setGroup("bed/frame");
    sb.part(
      "bed_platform_frame",
      chamferedPlate(fW, fL, p.platformHeight, p.frameRounding, 0.018, detail, {
        z0: legH,
      }),
      { mat: frameMat, tris: 180 },
    );
    if (p.hasUnderDrawers) {
      for (const s of [-1, 1]) {
        sb.part(
          s < 0 ? "under_drawer_left" : "under_drawer_right",
          roundedBox(0.026, mL * 0.42, p.platformHeight * 0.72, 0.006, 1, {
            at: [s * (fW / 2 + 0.008), 0, legH + p.platformHeight * 0.5],
          }),
          { mat: woodMat(p.woodSpecies), tris: triCountBox(1) },
        );
      }
    }

    // 3. Sculpted headboard (seated behind +Y).
    const hbY = fL / 2 + p.headboardThickness * 0.45;
    const hbW = fW + (p.headboardStyle === "wingback" ? 0.18 : 0.04);
    const hbMat =
      p.headboardStyle !== "slatted" && p.headboardStyle !== "paneled"
        ? duvetMat
        : frameMat;
    if (p.headboardStyle === "slatted") {
      let hb = roundedBox(hbW, p.headboardThickness * 0.8, 0.08, 0.015, 2, {
        at: [0, hbY, p.headboardHeight - 0.04],
      });
      const slats = 11;
      for (let i = 0; i < slats; i++) {
        const sx = -hbW * 0.45 + (i / (slats - 1)) * hbW * 0.9;
        hb += add(
          roundedCyl(0.018, p.headboardHeight - legH, 0.004, 12, 1, {
            at: [sx, hbY, legH],
          }),
        );
      }
      sb.part("headboard_slatted", hb, {
        mat: frameMat,
        tris: triCountBox(2) + slats * triCountCyl(12, 1),
      });
    } else {
      const hbH = p.headboardHeight - legH,
        hbZ = legH + hbH / 2,
        th = p.headboardThickness;
      sb.part(
        "headboard",
        roundedBox(hbW, th, hbH, th * 0.4, ds.bevelSegs + 2, {
          at: [0, hbY, hbZ],
          smoothAngle: 48,
        }),
        { mat: hbMat },
      );
      const front = hbY - th * 0.5;
      if (p.headboardStyle === "channel" || p.headboardStyle === "wingback") {
        const n = Math.round(hbW / 0.175);
        for (let i = 0; i < n; i++)
          sb.part(
            "padded_channel",
            roundedBox(
              hbW / n - 0.002,
              0.065,
              hbH - 0.027,
              0.024,
              ds.bevelSegs + 2,
              {
                at: [hbW * ((i + 0.5) / n - 0.5), front - 0.012, hbZ],
                smoothAngle: 58,
              },
            ),
            { mat: hbMat },
          );
      }
      if (p.headboardStyle === "button") {
        for (let j = 0; j < 3; j++)
          for (let i = 0; i < 6; i++) {
            sb.part(
              "tuft_button",
              ellipsoid(0.019, 0.012, 0.019, ds.radialSegs, undefined, {
                at: [
                  hbW * ((i + 0.27 + 0.46 * (j % 2)) / 6 - 0.5),
                  front,
                  hbZ + (j - 0.3) * hbH * 0.192,
                ],
              }),
              { mat: pillowMat },
            );
          }
      }
      if (p.headboardStyle === "wingback") {
        for (const s of [-1, 1]) {
          sb.part(
            s < 0 ? "headboard_wing_left" : "headboard_wing_right",
            plumpCushion(
              0.08,
              0.28,
              p.headboardHeight - legH,
              0.3,
              Math.max(12, ds.loftSegs / 2),
              {
                crown: 0.08,
                at: [
                  s * (hbW / 2 - 0.03),
                  hbY - 0.12,
                  legH + (p.headboardHeight - legH) * 0.5,
                ],
              },
            ),
            { mat: hbMat, tris: triCountLoft(6, 12) },
          );
        }
      }
    }

    if (p.hasFootboard) {
      sb.part(
        "footboard",
        chamferedPlate(fW, 0.06, p.footboardHeight, 0.025, 0.014, detail, {
          rot: [90, 0, 0],
          at: [0, -fL / 2 - 0.01, p.footboardHeight / 2],
        }),
        { mat: frameMat, tris: 140 },
      );
    }

    // 4. Plush mattress.
    sb.setGroup("bed/bedding");
    const matZ = legH + p.platformHeight - 0.04;
    sb.part(
      "mattress",
      plumpCushion(mW, mL, p.mattressHeight, 0.28, ds.loftSegs, {
        crown: 0.06,
        at: [0, 0, matZ + p.mattressHeight * 0.5],
      }),
      { mat: sheetMat, tris: triCountLoft(6, ds.loftSegs) },
    );

    const matTopZ = matZ + p.mattressHeight;

    // Use the same height function across the three layers, including the hanging sides.
    const rows = p.pillowCount > 2 ? 2 : 1;
    const free = Math.max(0.47, rows * 0.31 + 0.14);
    const len = Math.min(mL * p.duvetFoldPosition, mL - free);
    const foot = -mL / 2 + (p.hasFootboard ? 0.04 : -0.03),
      end = foot + len;
    const surface = (x: number, y: number) => {
      const d = Math.max(0, Math.abs(x) - mW / 2 + 0.018);
      const wave =
        0.009 * Math.sin(x * 17 + 2 * Math.sin(6 * y)) +
        0.006 * Math.sin(31 * x + 3 * y) +
        0.004 * Math.cos(42 * y - 7 * x);
      return matTopZ + 0.014 + wave - d * d * 12;
    };
    function layer(
      name: string,
      y0: number,
      length: number,
      th: number,
      lift: number,
      overhang: number,
      finish: string,
    ) {
      const nx = ds.loftSegs + 6,
        ny = length < 0.05 ? 3 : Math.min(34, ds.loftSegs);
      const stations = Array.from({ length: nx + 1 }, (_, i) => {
        const x = (mW / 2 + overhang) * Math.sin(Math.PI * (i / nx - 0.5));
        const profile: Vec2[] = [];
        for (const side of [-1, 1])
          for (let j = 0; j <= ny; j++) {
            const a = (side < 0 ? j : ny - j) / ny;
            const y =
              y0 +
              length * a +
              Math.min(0.008, length * 0.1) * Math.cos(12 * x + 3 * a);
            const roll = 0.009 * Math.exp(-80 * (a - 0.84) ** 2);
            profile.push([
              y,
              surface(x, y) +
                lift +
                roll +
                th * (0.5 + side * (0.36 + 0.14 * Math.sin(Math.PI * a))),
            ]);
          }
        return { pos: x, profile };
      });
      sb.part(name, loftRaw(stations, "x", { smoothAngle: 55 }), {
        mat: finish,
      });
    }
    if (p.hasDuvet) {
      layer(
        "duvet_blanket",
        foot,
        len,
        p.duvetThickness,
        -0.018,
        0.113,
        duvetMat,
      );
      layer(
        "duvet_fold_cuff",
        end - 0.243,
        0.246,
        0.045,
        p.duvetThickness - 0.028,
        0.113,
        sheetMat,
      );
      layer(
        "folded_throw",
        foot + 0.052,
        Math.min(0.432, len * 0.39),
        0.052,
        p.duvetThickness - 0.018,
        0.121,
        mat("fabricCharcoal"),
      );
      if (ds.showSecondary)
        for (let j = 0; j < 3; j++)
          layer(
            "woven_stripe",
            foot + 0.094 + j * 0.019,
            0.008,
            0.008,
            p.duvetThickness + 0.022,
            0.121,
            mat("fabricLinen"),
          );
    }
    const cols = Math.min(2, p.pillowCount),
      pitch = (mW - 0.05) / cols;
    const pw = Math.min(0.7, pitch - 0.026),
      pd = Math.min(0.416, (mL / 2 - 0.126 - end) / rows - 0.012);
    for (let i = 0; i < p.pillowCount; i++) {
      const row = Math.floor(i / cols),
        px = ((i % cols) - (cols - 1) * 0.5) * pitch;
      const py = mL / 2 - 0.103 - (row + 0.5) * (pd + 0.012),
        pz = matTopZ + p.pillowLoft * 0.51;
      sb.part(
        "pillow_" + (i + 1),
        plumpCushion(pw, pd, p.pillowLoft, 0.51, ds.loftSegs, {
          crown: 0.21,
          at: [px, py, pz],
        }),
        { mat: pillowMat },
      );
      const path: Vec3[] = Array.from({ length: 49 }, (_, j) => {
        const a = (2 * Math.PI * j) / 48,
          u = Math.sin(a),
          edge = Math.sqrt(Math.max(0.08, 1 - Math.abs(u) ** 3.4));
        return [
          px + pw * 0.5 * u,
          py +
            pd *
              0.499 *
              Math.pow(edge, 0.42) *
              Math.sign(Math.cos(a)) *
              Math.min(1, Math.abs(Math.cos(a)) * 4),
          pz,
        ];
      });
      if (ds.showSecondary)
        sb.part(
          "piping",
          tubeAlongPath(path.slice(0, -1), 0.003, {
            closed: true,
            radialSegs: 8,
            smoothCurve: false,
          }),
          { mat: sheetMat },
        );
    }
    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 5. Bookshelf / Shelving unit generator (22 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const bookshelfTemplate = defineTemplate({
  id: "bookshelf",
  category: "furniture",
  title: "Bookcase / Shelving Unit",
  description:
    "Architectural bookcase with solid rounded side panels, crown cornice molding, recessed back panel, adjustable beveled shelves, optional dividers, Shaker lower cabinet doors with brass knobs, and deterministic decorative book clusters.",
  keywords: [
    "bookshelf",
    "bookcase",
    "shelf",
    "shelving",
    "cabinet",
    "display rack",
    "library",
  ],
  unit: "m",
  params: {
    width: {
      type: "number",
      default: 1.18,
      min: 0.48,
      max: 2.8,
      step: 0.04,
      unit: "m",
      description: "Overall bookcase width",
    },
    depth: {
      type: "number",
      default: 0.36,
      min: 0.2,
      max: 0.6,
      step: 0.02,
      unit: "m",
      description: "Overall bookcase depth",
    },
    height: {
      type: "number",
      default: 2.08,
      min: 0.8,
      max: 2.8,
      step: 0.04,
      unit: "m",
      description: "Overall bookcase height",
    },
    panelThickness: {
      type: "number",
      default: 0.028,
      min: 0.016,
      max: 0.055,
      step: 0.002,
      unit: "m",
      description: "Side and shelf board thickness",
    },
    shelfCount: {
      type: "integer",
      default: 5,
      min: 2,
      max: 8,
      description: "Number of horizontal storage shelves",
    },
    columnCount: {
      type: "integer",
      default: 1,
      min: 1,
      max: 3,
      description: "Vertical divider bay count",
    },
    hasBackPanel: {
      type: "boolean",
      default: true,
      description: "Include recessed rear panel board",
    },
    backThickness: {
      type: "number",
      default: 0.012,
      min: 0.006,
      max: 0.025,
      step: 0.002,
      unit: "m",
      description: "Rear backing thickness",
    },
    plinthHeight: {
      type: "number",
      default: 0.09,
      min: 0.03,
      max: 0.2,
      step: 0.01,
      unit: "m",
      description: "Base toe-kick plinth height",
    },
    hasCrownMolding: {
      type: "boolean",
      default: true,
      description: "Add projecting crown cornice molding at top",
    },
    crownHeight: {
      type: "number",
      default: 0.085,
      min: 0.035,
      max: 0.16,
      step: 0.005,
      unit: "m",
      description: "Crown molding height",
    },
    crownProjection: {
      type: "number",
      default: 0.04,
      min: 0.015,
      max: 0.09,
      step: 0.005,
      unit: "m",
      description: "Crown lip projection past carcass",
    },
    hasLowerDoors: {
      type: "boolean",
      default: true,
      description: "Enclose bottom bay with hinged doors",
    },
    doorHeight: {
      type: "number",
      default: 0.56,
      min: 0.35,
      max: 0.85,
      step: 0.02,
      unit: "m",
      description: "Lower cabinet door zone height",
    },
    doorStyle: {
      type: "enum",
      default: "shaker",
      options: ["shaker", "flat", "framed"],
      description: "Lower door panel detailing",
    },
    hasFeet: {
      type: "boolean",
      default: false,
      description:
        "Elevate carcass on short tapered legs instead of solid plinth",
    },
    footHeight: {
      type: "number",
      default: 0.11,
      min: 0.05,
      max: 0.2,
      step: 0.01,
      unit: "m",
      description: "Tapered foot height when enabled",
    },
    edgeRadius: {
      type: "number",
      default: 0.005,
      min: 0.002,
      max: 0.012,
      step: 0.001,
      unit: "m",
      description: "Bevel radius along board edges",
    },
    hasBooks: {
      type: "boolean",
      default: true,
      description: "Populate upper shelves with deterministic rounded books",
    },
    seed: {
      type: "integer",
      default: 7,
      min: 1,
      max: 999,
      description: "Random seed for book sizes and colors",
    },
    woodSpecies: {
      type: "enum",
      default: "walnut",
      options: [
        "oak",
        "walnut",
        "pine",
        "birch",
        "mahogany",
        "teak",
        "white",
        "charred",
      ],
      description: "Wood finish",
    },
    hardwareFinish: {
      type: "enum",
      default: "brass",
      options: ["brass", "chrome", "black", "bronze", "steel"],
      description: "Door pull/knob finish",
    },
  },
  estimateTris: (p, detail) => {
    const bSeg = detail === "draft" ? 1 : detail === "standard" ? 2 : 3;
    return (
      triCountBox(bSeg) *
        (4 + p.shelfCount + p.columnCount + (p.hasLowerDoors ? 6 : 0)) +
      (p.hasBooks ? p.shelfCount * 8 * triCountBox(1) : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Bookshelf (${p.width}x${p.height}m)`,
    );
    const ds = sb.spec;
    const bSeg = Math.max(1, Math.min(5, ds.bevelSegs));
    const W = p.width;
    const D = p.depth;
    const H = p.height;
    const T = p.panelThickness;
    const wood = woodMat(p.woodSpecies);
    const hwMat = resolveHardwareFinish(p.hardwareFinish);
    const baseZ = p.hasFeet ? p.footHeight : p.plinthHeight;
    const bodyTopZ = H - (p.hasCrownMolding ? p.crownHeight : 0);
    const bodyH = Math.max(0.5, bodyTopZ - baseZ);

    // 1. Base plinth or feet.
    sb.setGroup("bookshelf/base");
    if (p.hasFeet) {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          sb.part(
            `foot_${sx < 0 ? "l" : "r"}_${sy < 0 ? "f" : "b"}`,
            capsule(
              [sx * (W / 2 - 0.08), sy * (D / 2 - 0.08), 0.004],
              [sx * (W / 2 - 0.08), sy * (D / 2 - 0.08), baseZ + 0.015],
              0.018,
              0.028,
              12,
              2,
            ),
            { mat: wood, tris: triCountLoft(5, 12) },
          );
        }
      }
    } else {
      sb.part(
        "base_plinth",
        roundedBox(W - 0.02, D - 0.05, baseZ, p.edgeRadius, bSeg, {
          at: [0, 0.02, baseZ / 2],
        }),
        { mat: wood, tris: triCountBox(bSeg) },
      );
    }

    // 2. Side panels, back panel, top cap & crown cornice.
    sb.setGroup("bookshelf/carcass");
    for (const s of [-1, 1]) {
      sb.part(
        s < 0 ? "side_panel_left" : "side_panel_right",
        roundedBox(T, D, bodyH, p.edgeRadius, bSeg, {
          at: [s * (W / 2 - T / 2), 0, baseZ + bodyH / 2],
        }),
        { mat: wood, tris: triCountBox(bSeg) },
      );
    }
    sb.part(
      "top_panel",
      roundedBox(W, D, T, p.edgeRadius, bSeg, {
        at: [0, 0, bodyTopZ - T / 2],
      }),
      { mat: wood, tris: triCountBox(bSeg) },
    );
    sb.part(
      "bottom_panel",
      roundedBox(W - T * 2, D, T, p.edgeRadius, bSeg, {
        at: [0, 0, baseZ + T / 2],
      }),
      { mat: wood, tris: triCountBox(bSeg) },
    );
    if (p.hasBackPanel) {
      sb.part(
        "back_panel",
        `box(${fmt(W - T * 1.4)},${fmt(p.backThickness)},${fmt(bodyH - T * 0.6)},at=${tuple(0, D / 2 - p.backThickness * 0.6, baseZ + bodyH / 2)})`,
        { mat: woodMat(p.woodSpecies, 0.08), tris: 12 },
      );
    }
    if (p.hasCrownMolding) {
      const ch = p.crownHeight;
      const cp = p.crownProjection;
      sb.part(
        "crown_molding",
        roundedBox(W + cp * 1.4, D + cp * 0.7, ch * 0.45, 0.008, bSeg, {
          at: [0, -cp * 0.35, bodyTopZ + ch * 0.22],
        }) +
          add(
            roundedBox(W + cp * 2.2, D + cp * 1.15, ch * 0.55, 0.012, bSeg, {
              at: [0, -cp * 0.55, bodyTopZ + ch * 0.72],
            }),
          ),
        { mat: wood, tris: triCountBox(bSeg) * 2 },
      );
    }

    // 3. Shelves & vertical dividers.
    sb.setGroup("bookshelf/shelves");
    const innerW = Math.max(0.24, W - T * 2);
    const doorTopZ = p.hasLowerDoors
      ? Math.min(bodyTopZ - 0.5, baseZ + p.doorHeight)
      : baseZ + T;
    const shelfZs: number[] = [];
    if (p.hasLowerDoors) {
      shelfZs.push(doorTopZ);
      const upperShelves = Math.max(1, p.shelfCount - 1);
      for (let i = 1; i < upperShelves; i++) {
        shelfZs.push(lerp(doorTopZ, bodyTopZ - T, i / upperShelves));
      }
    } else {
      for (let i = 1; i < p.shelfCount; i++) {
        shelfZs.push(lerp(baseZ + T, bodyTopZ - T, i / p.shelfCount));
      }
    }
    shelfZs.forEach((sz, idx) => {
      sb.part(
        `shelf_${idx + 1}`,
        roundedBox(innerW, D - p.backThickness - 0.02, T, p.edgeRadius, bSeg, {
          at: [0, -p.backThickness * 0.4, sz],
        }),
        { mat: wood, tris: triCountBox(bSeg) },
      );
    });
    if (p.columnCount > 1) {
      for (let c = 1; c < p.columnCount; c++) {
        const dx = -innerW / 2 + (c / p.columnCount) * innerW;
        sb.part(
          `divider_${c}`,
          roundedBox(
            T * 0.9,
            D - p.backThickness - 0.03,
            bodyH - T * 2,
            p.edgeRadius,
            1,
            {
              at: [dx, -p.backThickness * 0.4, baseZ + bodyH / 2],
            },
          ),
          { mat: wood, tris: triCountBox(1) },
        );
      }
    }

    // 4. Optional lower cabinet doors with Shaker recesses and knobs.
    if (p.hasLowerDoors) {
      sb.setGroup("bookshelf/doors");
      const dH = doorTopZ - baseZ - 0.015;
      const dW = innerW / 2 - 0.008;
      for (const s of [-1, 1]) {
        const dx = s * (dW / 2 + 0.005);
        let door = roundedBox(dW, 0.024, dH, 0.005, bSeg, {
          at: [dx, -D / 2 + 0.002, baseZ + dH / 2 + 0.006],
        });
        if (p.doorStyle !== "flat" && ds.showSecondary) {
          door += cut(
            `box(${fmt(dW * 0.68)},0.018,${fmt(dH * 0.72)},at=${tuple(dx, -D / 2 - 0.01, baseZ + dH / 2 + 0.006)})`,
          );
        }
        sb.part(s < 0 ? "lower_door_left" : "lower_door_right", door, {
          mat: wood,
          tris: triCountBox(bSeg) * 2,
        });
        sb.part(
          s < 0 ? "door_knob_left" : "door_knob_right",
          roundedCyl(0.015, 0.026, 0.005, 14, 1, {
            axis: "y",
            at: [s * 0.045, -D / 2 - 0.036, doorTopZ - 0.09],
          }),
          { mat: hwMat, tris: triCountCyl(14, 1) },
        );
      }
    }

    // 5. Optional deterministic book clusters on open shelves.
    if (p.hasBooks && ds.showSecondary) {
      sb.setGroup("bookshelf/books");
      const rng = mulberry32(p.seed * 7919);
      const bookColors = [
        "#7c2f2c",
        "#264653",
        "#2a5d47",
        "#b58d3d",
        "#3a3d52",
        "#6d5242",
        "#d8d1c2",
      ];
      let bookIdx = 1;
      for (let s = 0; s < shelfZs.length; s++) {
        const zFloor = shelfZs[s]! + T / 2;
        let xCursor = -innerW / 2 + 0.04;
        const maxPerShelf = Math.min(9, Math.round(innerW / 0.1));
        for (let b = 0; b < maxPerShelf; b++) {
          if (rng() < 0.2) {
            xCursor += 0.04 + rng() * 0.08;
            continue;
          }
          const bt = 0.022 + rng() * 0.024;
          const bh = 0.19 + rng() * 0.085;
          const bd = Math.min(D - 0.08, 0.17 + rng() * 0.05);
          if (xCursor + bt > innerW / 2 - 0.04) break;
          sb.part(
            `book_${bookIdx++}`,
            roundedBox(bt, bd, bh, 0.003, 1, {
              at: [xCursor + bt / 2, -D / 2 + 0.05 + bd / 2, zFloor + bh / 2],
            }),
            {
              mat: paintMat(
                bookColors[Math.floor(rng() * bookColors.length)]!,
                0.05,
                0.65,
              ),
              tris: triCountBox(1),
            },
          );
          xCursor += bt + 0.004;
        }
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 6. Desk Lamp generator (21 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const deskLampTemplate = defineTemplate({
  id: "desk_lamp",
  category: "furniture",
  title: "Desk Lamp",
  description:
    "Precision articulated swing-arm, gooseneck, mushroom, or banker desk lamp with weighted revolved base, machined pivot knuckles, hollow spun metal shade, emissive warm bulb, toggle switch, and cord detail.",
  keywords: [
    "lamp",
    "desk lamp",
    "table lamp",
    "light",
    "study lamp",
    "reading lamp",
    "lighting",
  ],
  unit: "m",
  params: {
    style: {
      type: "enum",
      default: "articulated",
      options: ["articulated", "gooseneck", "mushroom", "banker"],
      description: "Lamp construction style",
    },
    baseRadius: {
      type: "number",
      default: 0.095,
      min: 0.055,
      max: 0.16,
      step: 0.005,
      unit: "m",
      description: "Weighted circular base radius",
    },
    baseHeight: {
      type: "number",
      default: 0.032,
      min: 0.015,
      max: 0.065,
      step: 0.002,
      unit: "m",
      description: "Base pedestal height",
    },
    baseRounding: {
      type: "number",
      default: 0.01,
      min: 0.002,
      max: 0.025,
      step: 0.002,
      unit: "m",
      description: "Base rim fillet radius",
    },
    stemHeight: {
      type: "number",
      default: 0.08,
      min: 0.03,
      max: 0.28,
      step: 0.01,
      unit: "m",
      description: "Vertical collar stem rising from base",
    },
    lowerArmLength: {
      type: "number",
      default: 0.28,
      min: 0.14,
      max: 0.45,
      step: 0.01,
      unit: "m",
      description: "Lower articulated arm length",
    },
    upperArmLength: {
      type: "number",
      default: 0.26,
      min: 0.12,
      max: 0.42,
      step: 0.01,
      unit: "m",
      description: "Upper articulated arm length",
    },
    lowerArmAngleDeg: {
      type: "number",
      default: 22,
      min: -10,
      max: 45,
      step: 1,
      unit: "deg",
      description: "Backward pitch of lower arm",
    },
    upperArmAngleDeg: {
      type: "number",
      default: 58,
      min: 20,
      max: 110,
      step: 1,
      unit: "deg",
      description: "Forward sweep of upper arm",
    },
    armRadius: {
      type: "number",
      default: 0.009,
      min: 0.005,
      max: 0.018,
      step: 0.001,
      unit: "m",
      description: "Tubular arm radius",
    },
    shadeStyle: {
      type: "enum",
      default: "dome",
      options: ["dome", "cone", "bell", "cylinder"],
      description: "Revolved lamp shade silhouette",
    },
    shadeRadius: {
      type: "number",
      default: 0.105,
      min: 0.06,
      max: 0.19,
      step: 0.005,
      unit: "m",
      description: "Bottom mouth radius of shade",
    },
    shadeHeight: {
      type: "number",
      default: 0.13,
      min: 0.07,
      max: 0.22,
      step: 0.005,
      unit: "m",
      description: "Height of shade",
    },
    shadeThickness: {
      type: "number",
      default: 0.004,
      min: 0.002,
      max: 0.01,
      step: 0.001,
      unit: "m",
      description: "Wall thickness of hollow shade",
    },
    shadeTiltDeg: {
      type: "number",
      default: 18,
      min: -20,
      max: 55,
      step: 1,
      unit: "deg",
      description: "Downward/forward tilt angle of shade",
    },
    hasSwitchButton: {
      type: "boolean",
      default: true,
      description: "Place tactile power button on base",
    },
    hasCord: {
      type: "boolean",
      default: true,
      description: "Add braided trailing power cord stub behind base",
    },
    bulbGlow: {
      type: "number",
      default: 1.0,
      min: 0.2,
      max: 1.5,
      step: 0.1,
      description: "Warm bulb emissive brightness scale",
    },
    bodyFinish: {
      type: "enum",
      default: "anodized_black",
      options: [
        "anodized_black",
        "brass",
        "chrome",
        "brushed",
        "anodized_alu",
        "copper",
      ],
      description: "Base and arm metal finish",
    },
    accentFinish: {
      type: "enum",
      default: "brass",
      options: ["brass", "chrome", "copper", "gold", "anodized_black"],
      description: "Knuckle joint and rim accent finish",
    },
    shadeColor: {
      type: "enum",
      default: "charcoal",
      options: [
        "charcoal",
        "cream",
        "sage",
        "burgundy",
        "navy",
        "brass",
        "copper",
      ],
      description: "Outer lamp shade color",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 14
        : detail === "standard"
          ? 22
          : detail === "high"
            ? 32
            : detail === "ultra"
              ? 44
              : 56;
    return (
      triCountRevolve(14, seg) * 2 +
      triCountLoft(8, seg) * 3 +
      triCountSphere(16, 12) +
      (p.hasCord ? 16 * 12 : 0) +
      160
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Desk Lamp (${p.style}, ${p.shadeStyle})`,
    );
    const ds = sb.spec;
    const segs = Math.max(16, ds.radialSegs);

    const bodyMat = metalMat(
      p.bodyFinish === "brushed"
        ? "brushed"
        : p.bodyFinish === "anodized_alu"
          ? "aluminum"
          : (p.bodyFinish as "anodized_black" | "brass" | "chrome" | "copper"),
    );
    const accentMat = metalMat(
      p.accentFinish === "anodized_black"
        ? "anodized_black"
        : (p.accentFinish as "brass" | "chrome" | "copper" | "gold"),
    );
    const shadeMat =
      p.shadeColor === "brass"
        ? mat("brass")
        : p.shadeColor === "copper"
          ? mat("copper")
          : p.shadeColor === "cream"
            ? paintMat("#ede8dc", 0.08, 0.35, "shade")
            : p.shadeColor === "sage"
              ? paintMat("#4d6953", 0.25, 0.34, "shade")
              : p.shadeColor === "burgundy"
                ? paintMat("#5c1d24", 0.28, 0.32, "shade")
                : p.shadeColor === "navy"
                  ? paintMat("#1f3050", 0.3, 0.3, "shade")
                  : paintMat("#22262d", 0.42, 0.28, "shade");

    // 1. Weighted stepped circular base resting at z = 0 + rubber pad.
    sb.setGroup("lamp/base");
    const br = p.baseRadius;
    const bh = p.baseHeight;
    const rF = clamp(p.baseRounding, 0.002, bh * 0.45);
    const baseProf: Vec2[] = [
      [0, 0.003],
      [br, 0.003],
      [br, bh * 0.45],
      [br - rF, bh * 0.8],
      [br * 0.62, bh * 0.92],
      [p.armRadius * 2.4, bh],
      [p.armRadius * 2.1, bh + p.stemHeight],
      [0, bh + p.stemHeight],
    ];
    sb.part("lamp_base", lathe(baseProf, segs), {
      mat: bodyMat,
      tris: triCountRevolve(baseProf.length, segs),
    });
    sb.part(
      "base_rubber_pad",
      roundedCyl(br * 0.94, 0.004, 0.001, segs, 1, { at: [0, 0, 0] }),
      { mat: mat("rubber"), tris: triCountCyl(segs, 1) },
    );
    if (p.hasSwitchButton) {
      sb.part(
        "power_switch",
        roundedCyl(0.011, 0.012, 0.003, 14, 1, {
          at: [0, -br * 0.68, bh * 0.84],
        }),
        { mat: accentMat, tris: triCountCyl(14, 1) },
      );
    }
    if (p.hasCord && ds.showSecondary) {
      const cordPts = catmullRom3(
        [
          [0, br - 0.005, 0.012],
          [0, br + 0.06, 0.008],
          [0.08, br + 0.14, 0.006],
          [0.18, br + 0.19, 0.006],
        ],
        4,
      );
      sb.part(
        "power_cord",
        tubeAlongPath(cordPts, 0.004, { radialSegs: 10, smoothCurve: false }),
        { mat: mat("rubberSoft"), tris: cordPts.length * 20 },
      );
    }

    // 2. Arm mechanism & head position.
    sb.setGroup("lamp/arm");
    const stemTop: Vec3 = [0, 0, bh + p.stemHeight];
    let headPos: Vec3 = [0, -0.14, stemTop[2] + 0.24];
    let tilt = p.shadeTiltDeg;

    if (p.style === "mushroom") {
      sb.part(
        "mushroom_column",
        roundedCyl(p.armRadius * 1.9, p.lowerArmLength, 0.004, segs, 1, {
          at: [0, 0, bh + p.stemHeight * 0.5],
        }),
        { mat: bodyMat, tris: triCountCyl(segs, 1) },
      );
      headPos = [0, 0, bh + p.stemHeight * 0.5 + p.lowerArmLength + 0.01];
      tilt = 0;
    } else if (p.style === "gooseneck") {
      const neckPts = catmullRom3(
        [
          stemTop,
          [0, 0.06, stemTop[2] + p.lowerArmLength * 0.55],
          [0, 0.01, stemTop[2] + p.lowerArmLength * 1.05],
          [0, -p.upperArmLength * 0.56, stemTop[2] + p.lowerArmLength * 0.94],
        ],
        6,
      );
      sb.part(
        "gooseneck_tube",
        tubeAlongPath(neckPts, p.armRadius * 1.1, {
          radialSegs: Math.max(12, ds.radialSegs / 2),
          smoothCurve: false,
        }),
        { mat: bodyMat, tris: neckPts.length * 28 },
      );
      headPos = neckPts[neckPts.length - 1]!;
    } else if (p.style === "banker") {
      const postTop = bh + p.lowerArmLength;
      sb.part(
        "banker_stem",
        roundedCyl(p.armRadius * 1.5, p.lowerArmLength, 0.004, segs, 1, {
          at: [0, 0, bh],
        }),
        { mat: accentMat, tris: triCountCyl(segs, 1) },
      );
      headPos = [0, -0.02, postTop + 0.02];
      tilt = 0;
    } else {
      // Articulated twin-arm swing lamp with machined pivot knuckles.
      const a1 = degToRad(p.lowerArmAngleDeg);
      const elbow: Vec3 = [
        0,
        Math.sin(a1) * p.lowerArmLength,
        stemTop[2] + Math.cos(a1) * p.lowerArmLength,
      ];
      const a2 = degToRad(p.upperArmAngleDeg);
      const wrist: Vec3 = [
        0,
        elbow[1] - Math.sin(a2) * p.upperArmLength,
        elbow[2] + Math.cos(a2) * p.upperArmLength,
      ];
      sb.part(
        "lower_arm",
        capsule(stemTop, elbow, p.armRadius, p.armRadius, 14, 2),
        { mat: bodyMat, tris: triCountLoft(5, 14) },
      );
      sb.part(
        "upper_arm",
        capsule(elbow, wrist, p.armRadius * 0.92, p.armRadius * 0.92, 14, 2),
        { mat: bodyMat, tris: triCountLoft(5, 14) },
      );
      sb.part(
        "elbow_knuckle",
        roundedCyl(p.armRadius * 2.1, p.armRadius * 3.6, 0.004, 16, 1, {
          axis: "x",
          at: [-p.armRadius * 1.8, elbow[1], elbow[2]],
        }),
        { mat: accentMat, tris: triCountCyl(16, 1) },
      );
      sb.part(
        "base_knuckle",
        roundedCyl(p.armRadius * 2.1, p.armRadius * 3.6, 0.004, 16, 1, {
          axis: "x",
          at: [-p.armRadius * 1.8, stemTop[1], stemTop[2]],
        }),
        { mat: accentMat, tris: triCountCyl(16, 1) },
      );
      headPos = wrist;
    }

    // 3. Revolved hollow lamp shade & emissive warm bulb.
    sb.setGroup("lamp/shade");
    const sr = p.shadeRadius;
    const sh = p.shadeHeight;
    const t = p.shadeThickness;
    const shadeLocal: Vec2[] =
      p.shadeStyle === "cylinder"
        ? [
            [0.016, 0.01],
            [sr * 0.85, 0.01],
            [sr * 0.85, -sh],
            [sr * 0.85 - t, -sh],
            [sr * 0.85 - t, 0],
            [0.016, 0],
          ]
        : p.shadeStyle === "cone"
          ? [
              [0.02, 0.02],
              [sr * 0.36, 0.01],
              [sr, -sh],
              [sr - t, -sh],
              [sr * 0.36 - t, 0],
              [0.02, 0],
            ]
          : p.shadeStyle === "bell"
            ? [
                [0.02, 0.015],
                [sr * 0.32, 0.0],
                [sr * 0.56, -sh * 0.42],
                [sr * 0.78, -sh * 0.74],
                [sr, -sh],
                [sr - t, -sh],
                [sr * 0.74 - t, -sh * 0.74],
                [sr * 0.52 - t, -sh * 0.42],
                [sr * 0.28 - t, -t],
                [0.02, -t],
              ]
            : [
                [0.018, 0.02],
                [sr * 0.48, 0.005],
                [sr * 0.82, -sh * 0.28],
                [sr * 0.98, -sh * 0.68],
                [sr, -sh],
                [sr - t, -sh],
                [sr * 0.96 - t, -sh * 0.68],
                [sr * 0.79 - t, -sh * 0.28],
                [sr * 0.44 - t, -t],
                [0.018, -t],
              ];
    sb.part(
      "lamp_shade",
      lathe(shadeLocal, segs, { rot: [-tilt, 0, 0], at: headPos }),
      { mat: shadeMat, tris: triCountRevolve(shadeLocal.length, segs) },
    );
    sb.part(
      "socket_cap",
      roundedCyl(p.armRadius * 2.2, 0.045, 0.005, 16, 1, {
        at: [0, 0, 0.01],
      }) +
        rot(-tilt, 0, 0) +
        ` | move${tuple(headPos[0], headPos[1], headPos[2])}`,
      { mat: accentMat, tris: triCountCyl(16, 1) },
    );
    sb.part(
      "lamp_bulb",
      ellipsoid(
        sr * 0.24,
        sr * 0.24,
        sr * 0.28,
        Math.max(12, Math.round(segs / 2)),
        10,
        {
          at: [
            headPos[0],
            headPos[1] - Math.sin(degToRad(tilt)) * sh * 0.36,
            headPos[2] - Math.cos(degToRad(tilt)) * sh * 0.36,
          ],
        },
      ),
      {
        mat: mat("emissiveWarm", {
          emissive: [
            Math.min(2, 1.0 * p.bulbGlow),
            Math.min(2, 0.82 * p.bulbGlow),
            Math.min(2, 0.48 * p.bulbGlow),
          ],
        }),
        tris: triCountSphere(14, 10),
      },
    );

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 7. Kitchen Cabinet run generator (24 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const kitchenCabinetTemplate = defineTemplate({
  id: "kitchen_cabinet",
  category: "furniture",
  title: "Kitchen Cabinet Run",
  description:
    "Modular kitchen cabinetry with recessed toe kick, Shaker or flat door panels with reveal gaps, top drawer stacks, brass/black bar pulls or knobs, beveled stone/wood countertop with backsplash, optional undermount sink and gooseneck faucet, and wall-mounted upper cabinets.",
  keywords: [
    "kitchen",
    "cabinet",
    "counter",
    "countertop",
    "sink",
    "faucet",
    "cupboard",
    "vanity",
  ],
  unit: "m",
  params: {
    width: {
      type: "number",
      default: 2.4,
      min: 0.8,
      max: 4.8,
      step: 0.1,
      unit: "m",
      description: "Total cabinet run width",
    },
    depth: {
      type: "number",
      default: 0.62,
      min: 0.42,
      max: 0.78,
      step: 0.02,
      unit: "m",
      description: "Base cabinet depth",
    },
    height: {
      type: "number",
      default: 0.9,
      min: 0.78,
      max: 1.0,
      step: 0.01,
      unit: "m",
      description: "Countertop top surface height",
    },
    moduleCount: {
      type: "integer",
      default: 4,
      min: 1,
      max: 6,
      description: "Number of modular door bays",
    },
    toeKickHeight: {
      type: "number",
      default: 0.11,
      min: 0.06,
      max: 0.16,
      step: 0.01,
      unit: "m",
      description: "Recessed plinth toe-kick height",
    },
    toeKickRecess: {
      type: "number",
      default: 0.08,
      min: 0.03,
      max: 0.14,
      step: 0.01,
      unit: "m",
      description: "Toe-kick setback depth",
    },
    counterThickness: {
      type: "number",
      default: 0.04,
      min: 0.02,
      max: 0.08,
      step: 0.004,
      unit: "m",
      description: "Countertop slab thickness",
    },
    counterOverhang: {
      type: "number",
      default: 0.03,
      min: 0.005,
      max: 0.08,
      step: 0.005,
      unit: "m",
      description: "Front lip overhang past doors",
    },
    counterCornerRadius: {
      type: "number",
      default: 0.008,
      min: 0.002,
      max: 0.03,
      step: 0.002,
      unit: "m",
      description: "Countertop corner radius",
    },
    backsplashHeight: {
      type: "number",
      default: 0.16,
      min: 0,
      max: 0.58,
      step: 0.02,
      unit: "m",
      description: "Rear backsplash height",
    },
    backsplashThickness: {
      type: "number",
      default: 0.022,
      min: 0.01,
      max: 0.04,
      step: 0.002,
      unit: "m",
      description: "Backsplash slab thickness",
    },
    doorStyle: {
      type: "enum",
      default: "shaker",
      options: ["shaker", "flat", "beaded"],
      description: "Cabinet front panel style",
    },
    doorThickness: {
      type: "number",
      default: 0.022,
      min: 0.014,
      max: 0.036,
      step: 0.002,
      unit: "m",
      description: "Door and drawer leaf thickness",
    },
    doorGap: {
      type: "number",
      default: 0.008,
      min: 0.003,
      max: 0.02,
      step: 0.001,
      unit: "m",
      description: "Shadow reveal gap between doors",
    },
    hasTopDrawers: {
      type: "boolean",
      default: true,
      description: "Split top row into drawer fronts",
    },
    drawerHeight: {
      type: "number",
      default: 0.17,
      min: 0.11,
      max: 0.24,
      step: 0.01,
      unit: "m",
      description: "Top drawer front height",
    },
    handleStyle: {
      type: "enum",
      default: "bar",
      options: ["bar", "knob", "cup"],
      description: "Door & drawer hardware style",
    },
    hasSink: {
      type: "boolean",
      default: true,
      description: "Cut stainless undermount sink into counter",
    },
    sinkWidth: {
      type: "number",
      default: 0.62,
      min: 0.38,
      max: 0.9,
      step: 0.02,
      unit: "m",
      description: "Sink basin width",
    },
    hasFaucet: {
      type: "boolean",
      default: true,
      description: "Mount arched gooseneck mixer faucet behind sink",
    },
    hasUpperCabinets: {
      type: "boolean",
      default: true,
      description: "Include matching wall-mounted upper cabinets",
    },
    upperHeight: {
      type: "number",
      default: 0.78,
      min: 0.45,
      max: 1.05,
      step: 0.02,
      unit: "m",
      description: "Upper wall cabinet height",
    },
    cabinetFinish: {
      type: "enum",
      default: "sage",
      options: ["sage", "white", "charcoal", "navy", "oak", "walnut", "cream"],
      description: "Cabinetry painted/wood finish",
    },
    counterFinish: {
      type: "enum",
      default: "marble",
      options: ["marble", "concrete", "oak", "walnut", "stone"],
      description: "Countertop & backsplash finish",
    },
  },
  estimateTris: (p, detail) => {
    const bSeg = detail === "draft" ? 1 : detail === "standard" ? 2 : 3;
    return (
      triCountBox(bSeg) * (p.moduleCount * (p.hasUpperCabinets ? 7 : 4) + 8) +
      (p.hasFaucet ? 24 * 14 : 0) +
      (p.hasSink ? 160 : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Kitchen Cabinet (${p.width}m, ${p.moduleCount} bays)`,
    );
    const ds = sb.spec;
    const bSeg = Math.max(1, Math.min(2, ds.bevelSegs));
    const W = p.width;
    const D = p.depth;
    const H = p.height;
    const baseBodyH = Math.max(0.45, H - p.counterThickness - p.toeKickHeight);
    const bodyZ = p.toeKickHeight;
    const cabMat =
      p.cabinetFinish === "oak" || p.cabinetFinish === "walnut"
        ? woodMat(p.cabinetFinish)
        : p.cabinetFinish === "white"
          ? woodMat("white")
          : p.cabinetFinish === "cream"
            ? paintMat("#e6dfd1", 0.06, 0.42, "cab")
            : p.cabinetFinish === "charcoal"
              ? paintMat("#262a30", 0.14, 0.4, "cab")
              : p.cabinetFinish === "navy"
                ? paintMat("#1e314b", 0.12, 0.4, "cab")
                : paintMat("#6b7f6e", 0.06, 0.46, "cab");
    const counterMat =
      p.counterFinish === "oak" || p.counterFinish === "walnut"
        ? woodMat(p.counterFinish)
        : mat(
            p.counterFinish === "concrete"
              ? "concrete"
              : p.counterFinish === "stone"
                ? "stone"
                : "marble",
          );
    const hwMat = mat("brass");

    // 1. Recessed toe kick + main base carcass.
    sb.setGroup("kitchen/base");
    sb.part(
      "toe_kick",
      roundedBox(W - 0.02, D - p.toeKickRecess, p.toeKickHeight, 0.004, 1, {
        at: [0, p.toeKickRecess * 0.5, p.toeKickHeight * 0.5],
      }),
      { mat: mat("anodizedBlack"), tris: triCountBox(1) },
    );
    sb.part(
      "base_carcass",
      roundedBox(W, D - p.doorThickness, baseBodyH, 0.006, bSeg, {
        at: [0, p.doorThickness * 0.5, bodyZ + baseBodyH * 0.5],
      }),
      { mat: cabMat, tris: triCountBox(bSeg) },
    );

    // 2. Doors, top drawers & hardware handles.
    const bayW = W / p.moduleCount;
    const drwH = p.hasTopDrawers ? p.drawerHeight : 0;
    const doorH = Math.max(
      0.32,
      baseBodyH - drwH - (p.hasTopDrawers ? p.doorGap : 0) - p.doorGap * 2,
    );
    const doorY = -D / 2 + p.doorThickness * 0.5;
    for (let i = 0; i < p.moduleCount; i++) {
      const bx = -W / 2 + (i + 0.5) * bayW;
      const fw = Math.max(0.18, bayW - p.doorGap);
      let dExpr = roundedBox(fw, p.doorThickness, doorH, 0.004, bSeg, {
        at: [bx, doorY, bodyZ + p.doorGap + doorH / 2],
      });
      if (p.doorStyle !== "flat" && ds.showSecondary) {
        dExpr += cut(
          `box(${fmt(fw * 0.72)},0.012,${fmt(doorH * 0.74)},at=${tuple(bx, doorY - p.doorThickness * 0.45, bodyZ + p.doorGap + doorH / 2)})`,
        );
      }
      sb.part(`base_door_${i + 1}`, dExpr, {
        mat: cabMat,
        tris: triCountBox(bSeg) * 2,
      });

      // Door handle / knob.
      const handleX = bx + (i % 2 === 0 ? fw * 0.34 : -fw * 0.34);
      const handleZ = bodyZ + p.doorGap + doorH - 0.1;
      if (p.handleStyle === "knob") {
        sb.part(
          `door_knob_${i + 1}`,
          roundedCyl(0.013, 0.025, 0.004, 12, 1, {
            axis: "y",
            at: [handleX, doorY - p.doorThickness * 0.5 - 0.024, handleZ],
          }),
          { mat: hwMat, tris: triCountCyl(12, 1) },
        );
      } else {
        sb.part(
          `door_pull_${i + 1}`,
          roundedBox(0.016, 0.032, 0.12, 0.005, 1, {
            at: [handleX, doorY - p.doorThickness * 0.5 - 0.018, handleZ],
          }),
          { mat: hwMat, tris: triCountBox(1) },
        );
      }

      if (p.hasTopDrawers) {
        const dz = bodyZ + baseBodyH - p.doorGap - drwH / 2;
        let drExpr = roundedBox(
          fw,
          p.doorThickness,
          drwH - p.doorGap,
          0.004,
          bSeg,
          {
            at: [bx, doorY, dz],
          },
        );
        if (p.doorStyle === "shaker" && ds.showSecondary) {
          drExpr += cut(
            `box(${fmt(fw * 0.74)},0.01,${fmt(drwH * 0.52)},at=${tuple(bx, doorY - p.doorThickness * 0.45, dz)})`,
          );
        }
        sb.part(`drawer_front_${i + 1}`, drExpr, {
          mat: cabMat,
          tris: triCountBox(bSeg) * 2,
        });
        sb.part(
          `drawer_pull_${i + 1}`,
          roundedBox(
            p.handleStyle === "knob" ? 0.024 : Math.min(0.16, fw * 0.36),
            0.03,
            0.018,
            0.005,
            1,
            {
              at: [bx, doorY - p.doorThickness * 0.5 - 0.018, dz],
            },
          ),
          { mat: hwMat, tris: triCountBox(1) },
        );
      }
    }

    // 3. Beveled countertop, backsplash, optional sink & gooseneck faucet.
    sb.setGroup("kitchen/countertop");
    const cD = D + p.counterOverhang;
    const cCenterY = -p.counterOverhang / 2;
    const counterZ0 = H - p.counterThickness;
    const sinkW = clamp(p.sinkWidth, 0.36, Math.min(W * 0.55, 0.92));
    const sinkD = clamp(D * 0.68, 0.3, 0.46);
    const sinkCx = 0;

    let counterExpr = chamferedPlate(
      W + 0.02,
      cD,
      p.counterThickness,
      p.counterCornerRadius,
      0.006,
      detail,
      {
        at: [0, cCenterY, counterZ0],
      },
    );
    if (p.hasSink) {
      counterExpr += cut(
        roundedBox(sinkW, sinkD, p.counterThickness + 0.08, 0.025, 1, {
          at: [sinkCx, cCenterY + 0.01, counterZ0 + p.counterThickness * 0.5],
        }),
      );
    }
    sb.part("countertop", counterExpr, { mat: counterMat, tris: 180 });

    if (p.backsplashHeight > 0.01) {
      sb.part(
        "backsplash",
        roundedBox(
          W + 0.02,
          p.backsplashThickness,
          p.backsplashHeight,
          0.004,
          1,
          {
            at: [
              0,
              D / 2 - p.backsplashThickness * 0.5,
              H + p.backsplashHeight * 0.5,
            ],
          },
        ),
        { mat: counterMat, tris: triCountBox(1) },
      );
    }

    if (p.hasSink) {
      sb.setGroup("kitchen/sink");
      const basinD = 0.2;
      let basin = roundedBox(sinkW + 0.03, sinkD + 0.03, basinD, 0.025, 1, {
        at: [sinkCx, cCenterY + 0.01, counterZ0 - basinD * 0.5 + 0.01],
      });
      basin += cut(
        roundedBox(sinkW - 0.02, sinkD - 0.02, basinD, 0.02, 1, {
          at: [sinkCx, cCenterY + 0.01, counterZ0 - basinD * 0.5 + 0.03],
        }),
      );
      sb.part("sink_basin", basin, {
        mat: mat("stainlessSteel"),
        tris: triCountBox(1) * 2,
      });
      if (p.hasFaucet) {
        const fy = cCenterY + sinkD * 0.5 + 0.055;
        const neckPts = catmullRom3(
          [
            [sinkCx, fy, H - 0.005],
            [sinkCx, fy, H + 0.24],
            [sinkCx, fy - 0.04, H + 0.34],
            [sinkCx, fy - 0.14, H + 0.33],
            [sinkCx, fy - 0.19, H + 0.25],
          ],
          5,
        );
        sb.part(
          "faucet_gooseneck",
          roundedCyl(0.024, 0.04, 0.004, 16, 1, { at: [sinkCx, fy, H] }) +
            add(
              tubeAlongPath(neckPts, 0.012, {
                radialSegs: Math.max(12, ds.radialSegs / 2),
                smoothCurve: false,
              }),
            ),
          {
            mat: mat("stainlessSteel"),
            tris: neckPts.length * 24 + triCountCyl(16, 1),
          },
        );
        sb.part(
          "faucet_handle",
          capsule(
            [sinkCx + 0.025, fy, H + 0.06],
            [sinkCx + 0.09, fy, H + 0.11],
            0.009,
            0.006,
            10,
            2,
          ),
          { mat: mat("stainlessSteel"), tris: triCountLoft(5, 10) },
        );
      }
    }

    // 4. Optional wall-mounted upper cabinets with subtle warm under-light strip.
    if (p.hasUpperCabinets) {
      sb.setGroup("kitchen/upper_cabinets");
      const upD = Math.min(0.36, D * 0.58);
      const upZ0 = H + 0.52;
      sb.part(
        "upper_carcass",
        roundedBox(W, upD - p.doorThickness, p.upperHeight, 0.006, bSeg, {
          at: [
            0,
            D / 2 - (upD - p.doorThickness) * 0.5,
            upZ0 + p.upperHeight * 0.5,
          ],
        }),
        { mat: cabMat, tris: triCountBox(bSeg) },
      );
      const upDoorY = D / 2 - upD + p.doorThickness * 0.5;
      for (let i = 0; i < p.moduleCount; i++) {
        const bx = -W / 2 + (i + 0.5) * bayW;
        const fw = Math.max(0.18, bayW - p.doorGap);
        let uDoor = roundedBox(
          fw,
          p.doorThickness,
          p.upperHeight - p.doorGap * 2,
          0.004,
          bSeg,
          {
            at: [bx, upDoorY, upZ0 + p.upperHeight * 0.5],
          },
        );
        if (p.doorStyle !== "flat" && ds.showSecondary) {
          uDoor += cut(
            `box(${fmt(fw * 0.72)},0.012,${fmt(p.upperHeight * 0.76)},at=${tuple(bx, upDoorY - p.doorThickness * 0.45, upZ0 + p.upperHeight * 0.5)})`,
          );
        }
        sb.part(`upper_door_${i + 1}`, uDoor, {
          mat: cabMat,
          tris: triCountBox(bSeg) * 2,
        });
        sb.part(
          `upper_pull_${i + 1}`,
          roundedBox(0.015, 0.028, 0.1, 0.004, 1, {
            at: [
              bx + (i % 2 === 0 ? fw * 0.34 : -fw * 0.34),
              upDoorY - p.doorThickness * 0.5 - 0.016,
              upZ0 + 0.11,
            ],
          }),
          { mat: hwMat, tris: triCountBox(1) },
        );
      }
      sb.part(
        "under_cabinet_led",
        `box(${fmt(W - 0.16)},0.025,0.01,at=${tuple(0, D / 2 - upD + 0.06, upZ0 - 0.004)})`,
        { mat: mat("emissiveWarm"), tris: 12 },
      );
    }

    return sb.build();
  },
});

/** Ordered registry export for furniture templates. */
export const furnitureTemplates: readonly TemplateEntry[] = Object.freeze([
  chairTemplate,
  tableTemplate,
  sofaTemplate,
  bedTemplate,
  bookshelfTemplate,
  deskLampTemplate,
  kitchenCabinetTemplate,
]);
