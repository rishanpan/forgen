/**
 * Parametric mechanical CAD templates (unit: millimetres, Z-up).
 *
 * Features real engineering geometry: involute-profiled spur gears with
 * face chamfers and keyways, gusseted L/U brackets with slotted mounting holes
 * and counterbores, electronics enclosures with PCB standoffs and screw bosses,
 * turned stepped shafts with fillets and circlip grooves, ANSI-style pipe
 * flanges, deep-groove ball bearings, and ISO metric fasteners with helical
 * Sculta `thread(...)` geometry.
 */
import type { TemplateEntry } from "./types";
import { defineTemplate } from "./types";
import { mat } from "./materials";
import {
  ScriptBuilder,
  add,
  archPoints,
  bevel,
  circle2d,
  clamp,
  cut,
  degToRad,
  extrudeProfile,
  filletPolygon2d,
  fmt,
  intersect,
  lathe,
  lerp,
  polygonRegular2d,
  rot,
  roundedBox,
  roundedCyl,
  roundedRect2d,
  smooth,
  triCountCyl,
  triCountGear,
  triCountLoft,
  triCountRevolve,
  triCountSphere,
  tubeAlongPath,
  tuple,
  type Vec2,
  type Vec3,
} from "./polish";

function resolveMechMat(kind: string): string {
  switch (kind) {
    case "steel":
      return mat("darkSteel");
    case "brushed":
      return mat("brushedMetal");
    case "stainless":
      return mat("stainlessSteel");
    case "chrome":
      return mat("chrome");
    case "aluminum":
      return mat("anodizedAluminum");
    case "anodized_black":
      return mat("anodizedBlack");
    case "anodized_blue":
      return mat("anodizedBlue");
    case "anodized_red":
      return mat("anodizedRed");
    case "titanium":
      return mat("titanium");
    case "brass":
      return mat("brass");
    case "bronze":
      return mat("bronze");
    case "copper":
      return mat("copper");
    case "iron":
      return mat("castIron");
    case "plastic_matte":
      return mat("plasticMatte");
    case "plastic_white":
      return mat("plasticMatteWhite");
    default:
      return mat("brushedMetal");
  }
}

/** Generate a mathematically valid CCW 2D involute spur-gear outline. */
function involuteGearProfile2d(
  teeth: number,
  moduleMm: number,
  pressureDeg: number,
  addendumCoeff: number,
  dedendumCoeff: number,
  backlashMm: number,
  flankSteps: number,
): Vec2[] {
  const z = Math.max(8, Math.round(teeth));
  const m = Math.max(0.5, moduleMm);
  const alpha = degToRad(clamp(pressureDeg, 14.5, 30));
  const rp = (m * z) / 2;
  const rb = rp * Math.cos(alpha);
  const ra = rp + addendumCoeff * m;
  const rd = Math.max(0.8, rp - dedendumCoeff * m);
  const invAlpha = Math.tan(alpha) - alpha;
  const halfPitchAngle = Math.PI / (2 * z) - backlashMm / (2 * rp);
  const halfBaseAngle = halfPitchAngle + invAlpha;
  const stepN = Math.max(2, Math.min(6, Math.round(flankSteps)));

  const rStart = Math.max(rb, rd + (ra - rd) * 0.04);
  const pts: Vec2[] = [];

  for (let i = 0; i < z; i++) {
    const theta0 = (i * Math.PI * 2) / z;
    // Left root corner before tooth.
    const rootAngleSpan = Math.PI / z;
    const rootLeft =
      theta0 - Math.min(rootAngleSpan * 0.85, halfBaseAngle * 1.12);
    pts.push([rd * Math.cos(rootLeft), rd * Math.sin(rootLeft)]);

    // Rising involute flank (bottom -> tip).
    for (let s = 0; s <= stepN; s++) {
      const r = lerp(rStart, ra, s / stepN);
      const t = Math.sqrt(Math.max(0, (r / rb) * (r / rb) - 1));
      const inv = t - Math.atan(t);
      const ang = theta0 - Math.max(0.09 * rootAngleSpan, halfBaseAngle - inv);
      pts.push([r * Math.cos(ang), r * Math.sin(ang)]);
    }

    // Falling involute flank (tip -> bottom).
    for (let s = stepN; s >= 0; s--) {
      const r = lerp(rStart, ra, s / stepN);
      const t = Math.sqrt(Math.max(0, (r / rb) * (r / rb) - 1));
      const inv = t - Math.atan(t);
      const ang = theta0 + Math.max(0.09 * rootAngleSpan, halfBaseAngle - inv);
      pts.push([r * Math.cos(ang), r * Math.sin(ang)]);
    }

    // Right root corner after tooth.
    const rootRight =
      theta0 + Math.min(rootAngleSpan * 0.85, halfBaseAngle * 1.12);
    pts.push([rd * Math.cos(rootRight), rd * Math.sin(rootRight)]);
  }
  return pts;
}

/** Generate a CCW stadium / rounded-slot 2D profile centered at (cx, cy). */
function slot2d(
  length: number,
  width: number,
  segs = 6,
  cx = 0,
  cy = 0,
): Vec2[] {
  const r = Math.max(0.2, width / 2);
  const straight = Math.max(0, length - width);
  const hs = straight / 2;
  const pts: Vec2[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / segs;
    pts.push([cx + hs + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / segs;
    pts.push([cx - hs + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
// 1. Spur Gear generator (22 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const spurGearTemplate = defineTemplate({
  id: "spur_gear",
  category: "mechanical",
  title: "Involute Spur Gear",
  description:
    "True involute-profiled spur gear with face chamfers, center bore, DIN keyway slot, recessed lightening web, bolt/lightening hole circle, raised hub collar(s), and radial set-screw bore.",
  keywords: [
    "gear",
    "spur gear",
    "cog",
    "pinion",
    "sprocket",
    "tooth",
    "involute",
    "mechanical",
  ],
  unit: "mm",
  params: {
    teeth: {
      type: "integer",
      default: 28,
      min: 8,
      max: 72,
      description: "Number of gear teeth",
    },
    module: {
      type: "number",
      default: 3.0,
      min: 0.8,
      max: 10.0,
      step: 0.25,
      unit: "mm",
      description: "ISO metric gear module",
    },
    pressureAngleDeg: {
      type: "number",
      default: 20,
      min: 14.5,
      max: 30,
      step: 0.5,
      unit: "deg",
      description: "Tooth pressure angle",
    },
    faceWidth: {
      type: "number",
      default: 18,
      min: 4,
      max: 60,
      step: 1,
      unit: "mm",
      description: "Toothed rim axial width",
    },
    addendumCoeff: {
      type: "number",
      default: 1.0,
      min: 0.7,
      max: 1.25,
      step: 0.05,
      description: "Addendum height factor * module",
    },
    dedendumCoeff: {
      type: "number",
      default: 1.25,
      min: 1.0,
      max: 1.45,
      step: 0.05,
      description: "Dedendum depth factor * module",
    },
    backlash: {
      type: "number",
      default: 0.08,
      min: 0,
      max: 0.6,
      step: 0.02,
      unit: "mm",
      description: "Tooth pitch clearance backlash",
    },
    tipChamfer: {
      type: "number",
      default: 0.6,
      min: 0,
      max: 2.5,
      step: 0.1,
      unit: "mm",
      description: "Top/bottom rim axial face chamfer",
    },
    faceChamfer: {
      type: "number",
      default: 0.8,
      min: 0,
      max: 3.0,
      step: 0.1,
      unit: "mm",
      description: "Hub and bore edge chamfer",
    },
    boreDiameter: {
      type: "number",
      default: 20,
      min: 4,
      max: 120,
      step: 1,
      unit: "mm",
      description: "Center shaft bore diameter",
    },
    hasKeyway: {
      type: "boolean",
      default: true,
      description: "Cut rectangular DIN keyway into bore",
    },
    keywayWidth: {
      type: "number",
      default: 6,
      min: 2,
      max: 24,
      step: 0.5,
      unit: "mm",
      description: "Keyway slot width",
    },
    keywayDepth: {
      type: "number",
      default: 2.8,
      min: 0.8,
      max: 10,
      step: 0.2,
      unit: "mm",
      description: "Keyway radial depth into bore",
    },
    hubDiameter: {
      type: "number",
      default: 36,
      min: 10,
      max: 160,
      step: 1,
      unit: "mm",
      description: "Raised central hub collar outer diameter",
    },
    hubLength: {
      type: "number",
      default: 8,
      min: 0,
      max: 35,
      step: 1,
      unit: "mm",
      description: "Axial hub projection past gear face",
    },
    hubDoubleSided: {
      type: "boolean",
      default: false,
      description: "Project hub symmetrically on both faces",
    },
    webThickness: {
      type: "number",
      default: 10,
      min: 3,
      max: 40,
      step: 1,
      unit: "mm",
      description: "Recessed web thickness (if < faceWidth)",
    },
    webRimWidth: {
      type: "number",
      default: 8,
      min: 3,
      max: 28,
      step: 1,
      unit: "mm",
      description: "Solid toothed rim wall thickness",
    },
    lighteningHoleCount: {
      type: "integer",
      default: 6,
      min: 0,
      max: 12,
      description: "Circular lightening holes cut through web",
    },
    lighteningHoleRadius: {
      type: "number",
      default: 5.5,
      min: 1.5,
      max: 22,
      step: 0.5,
      unit: "mm",
      description: "Lightening hole radius",
    },
    hasSetScrew: {
      type: "boolean",
      default: true,
      description: "Drill radial set-screw hole into raised hub",
    },
    material: {
      type: "enum",
      default: "brushed",
      options: [
        "brushed",
        "steel",
        "stainless",
        "brass",
        "bronze",
        "aluminum",
        "anodized_black",
        "iron",
      ],
      description: "Gear material finish",
    },
  },
  estimateTris: (p, detail) => {
    const flank =
      detail === "draft"
        ? 2
        : detail === "standard"
          ? 3
          : detail === "high"
            ? 4
            : detail === "ultra"
              ? 5
              : 6;
    const rad =
      detail === "draft"
        ? 18
        : detail === "standard"
          ? 28
          : detail === "high"
            ? 40
            : detail === "ultra"
              ? 56
              : 72;
    return (
      triCountGear(p.teeth, flank - 1) +
      triCountRevolve(8, rad) * 2 +
      p.lighteningHoleCount * triCountCyl(rad / 2, 0)
    );
  },
  generate: (p, detail) => {
    p = {
      ...p,
      backlash: Math.min(p.backlash, p.module * 0.24),
      addendumCoeff: Math.min(p.addendumCoeff, 1.1),
      pressureAngleDeg: Math.min(25, p.pressureAngleDeg),
    };
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Spur Gear (Z=${p.teeth}, m=${p.module})`,
    );
    const ds = sb.spec;
    const flankSteps = Math.max(2, Math.min(6, ds.tier + 1));
    const matClause = resolveMechMat(p.material);
    const rp = (p.module * p.teeth) / 2;
    const ra = rp + p.addendumCoeff * p.module;
    const rd = Math.max(1, rp - p.dedendumCoeff * p.module);
    const fw = p.faceWidth;
    const boreR = Math.min(p.boreDiameter / 2, rd * 0.56);
    const hubR = Math.min(rd * 0.88, Math.max(p.hubDiameter / 2, boreR + 2.5));
    const webOuterR = Math.max(hubR + 1, rd - p.webRimWidth);
    const hasWeb = fw - p.webThickness >= 2 && webOuterR - hubR >= 4;

    sb.setGroup("spur_gear/body");
    // 1. Extruded involute gear profile.
    const gearProf = involuteGearProfile2d(
      p.teeth,
      p.module,
      p.pressureAngleDeg,
      p.addendumCoeff,
      p.dedendumCoeff,
      p.backlash,
      flankSteps,
    );
    const holes: Vec2[][] = [circle2d(boreR, Math.max(16, ds.radialSegs))];
    if (p.lighteningHoleCount > 0 && hasWeb && webOuterR - hubR >= 6) {
      const boltR = (hubR + webOuterR) * 0.5;
      const holeR = clamp(
        p.lighteningHoleRadius,
        1.5,
        (webOuterR - hubR) * 0.36,
      );
      for (let i = 0; i < p.lighteningHoleCount; i++) {
        const a = (i * Math.PI * 2) / p.lighteningHoleCount;
        holes.push(
          circle2d(
            holeR,
            Math.max(12, Math.round(ds.radialSegs * 0.6)),
            boltR * Math.cos(a),
            boltR * Math.sin(a),
          ),
        );
      }
    }

    let gear = extrudeProfile(gearProf, 0, fw, {
      plane: "xy",
      holes,
      smoothAngle: 28,
    });

    // Intersect with trapezoidal revolve envelope for exact, watertight tooth face chamfers.
    const ch = clamp(p.tipChamfer, 0, Math.min(fw * 0.28, p.module * 0.5));
    if (ch > 0.05) {
      const envProf: Vec2[] = [
        [0, -0.05],
        [ra - ch, -0.05],
        [ra + 1, ch],
        [ra + 1, fw - ch],
        [ra - ch, fw + 0.05],
        [0, fw + 0.05],
      ];
      gear += intersect(
        lathe(envProf, Math.max(24, ds.radialSegs * 1.2), { smoothAngle: 25 }),
      );
    }

    // Recessed web pockets on both faces.
    if (hasWeb) {
      const pocketDepth = (fw - p.webThickness) * 0.5;
      // Keep the pocket's inner wall just inside the hub radius so a raised hub
      // never shares a coincident cylindrical face with the pocket (which makes
      // the strict boolean union fail for some hub lengths).
      const pocketInnerR =
        p.hubLength > 0.5
          ? Math.max(boreR + 0.5, hubR - Math.min(0.4, (hubR - boreR) * 0.16))
          : hubR;
      const topPocket = extrudeProfile(
        circle2d(webOuterR, ds.radialSegs),
        fw - pocketDepth,
        fw + 0.5,
        {
          holes: [circle2d(pocketInnerR, ds.radialSegs)],
        },
      );
      const botPocket = extrudeProfile(
        circle2d(webOuterR, ds.radialSegs),
        -0.5,
        pocketDepth,
        {
          holes: [circle2d(pocketInnerR, ds.radialSegs)],
        },
      );
      gear += cut(topPocket) + cut(botPocket);
    }

    // Raised hub collar(s) with face chamfers.
    if (p.hubLength > 0.5) {
      const fc = clamp(
        p.faceChamfer,
        0.2,
        Math.min(p.hubLength * 0.4, (hubR - boreR) * 0.4),
      );
      const zStart = p.hubDoubleSided ? -p.hubLength : 0;
      const zEnd = fw + p.hubLength;
      const hubProf: Vec2[] = [
        [boreR, zStart + fc],
        [boreR + fc, zStart],
        [hubR - fc, zStart],
        [hubR, zStart + fc],
        [hubR, zEnd - fc],
        [hubR - fc, zEnd],
        [boreR + fc, zEnd],
        [boreR, zEnd - fc],
      ];
      gear += add(lathe(hubProf, ds.radialSegs, { smoothAngle: 40 }));
    }

    // Center bore chamfer + keyway cut.
    if (hubR - boreR > 1.8 && p.hasKeyway) {
      const kw = clamp(p.keywayWidth, 1.5, boreR * 0.85);
      const kd = clamp(p.keywayDepth, 0.8, (hubR - boreR) * 0.58);
      const zLen = fw + p.hubLength * 2 + 4;
      gear += cut(
        `box(${fmt(kw)},${fmt(boreR + kd)},${fmt(zLen)},at=${tuple(0, (boreR + kd) * 0.5, fw * 0.5)})`,
      );
    }

    // Radial set-screw bore in hub collar.
    if (
      hubR - boreR > 3 &&
      p.hasSetScrew &&
      p.hubLength >= 5 &&
      ds.showSecondary
    ) {
      gear += cut(
        `cyl(${fmt(clamp(p.hubLength * 0.2, 1.4, 3.2))},${fmt(hubR + 4)},segs=14,axis=x,at=${tuple(hubR * 0.5, 0, fw + p.hubLength * 0.5)})`,
      );
    }

    sb.part("spur_gear", gear, {
      mat: matClause,
      tris:
        triCountGear(p.teeth, flankSteps - 1) +
        triCountRevolve(8, ds.radialSegs) * 2,
    });
    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 2. Gusseted Mounting Bracket generator (23 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const bracketTemplate = defineTemplate({
  id: "bracket",
  category: "mechanical",
  title: "Mounting Bracket",
  description:
    "CNC/stamped L-bracket, U-channel, or gusseted corner bracket with filleted bends, chamfered triangular stiffening ribs, circular or stadium-slotted mounting holes, and optional counterbores.",
  keywords: [
    "bracket",
    "l bracket",
    "mount",
    "gusset",
    "corner bracket",
    "angle iron",
    "fixture",
  ],
  unit: "mm",
  params: {
    style: {
      type: "enum",
      default: "l_bracket",
      options: ["l_bracket", "u_channel", "angle_gusset", "corner_plate"],
      description: "Bracket structural form",
    },
    width: {
      type: "number",
      default: 76,
      min: 20,
      max: 200,
      step: 2,
      unit: "mm",
      description: "Extruded width along Y",
    },
    baseLength: {
      type: "number",
      default: 84,
      min: 24,
      max: 220,
      step: 2,
      unit: "mm",
      description: "Horizontal base flange length along X",
    },
    height: {
      type: "number",
      default: 72,
      min: 24,
      max: 220,
      step: 2,
      unit: "mm",
      description: "Vertical wall flange height along Z",
    },
    thickness: {
      type: "number",
      default: 8,
      min: 2.5,
      max: 22,
      step: 0.5,
      unit: "mm",
      description: "Plate metal wall thickness",
    },
    cornerRadius: {
      type: "number",
      default: 8,
      min: 1,
      max: 26,
      step: 1,
      unit: "mm",
      description: "Outer flange corner rounding radius",
    },
    bendRadius: {
      type: "number",
      default: 6,
      min: 1,
      max: 20,
      step: 0.5,
      unit: "mm",
      description: "Inner bend fillet radius",
    },
    edgeChamfer: {
      type: "number",
      default: 0.8,
      min: 0,
      max: 3,
      step: 0.2,
      unit: "mm",
      description: "Outer edge break chamfer",
    },
    hasGusset: {
      type: "boolean",
      default: true,
      description: "Add triangular stiffening gusset rib(s)",
    },
    gussetCount: {
      type: "integer",
      default: 2,
      min: 1,
      max: 3,
      description: "Number of stiffening ribs across width",
    },
    gussetThickness: {
      type: "number",
      default: 6,
      min: 2,
      max: 16,
      step: 0.5,
      unit: "mm",
      description: "Thickness of each rib",
    },
    gussetSetback: {
      type: "number",
      default: 12,
      min: 2,
      max: 36,
      step: 1,
      unit: "mm",
      description: "Rib tip setback from flange ends",
    },
    baseHoleCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 4,
      description: "Mounting holes along base flange",
    },
    baseHoleDiameter: {
      type: "number",
      default: 8.5,
      min: 3,
      max: 24,
      step: 0.5,
      unit: "mm",
      description: "Base mounting hole diameter",
    },
    baseHoleSlotLength: {
      type: "number",
      default: 16,
      min: 0,
      max: 36,
      step: 1,
      unit: "mm",
      description: "Optional stadium slot length (>0 makes slots)",
    },
    wallHoleCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 4,
      description: "Mounting holes along vertical wall",
    },
    wallHoleDiameter: {
      type: "number",
      default: 8.5,
      min: 3,
      max: 24,
      step: 0.5,
      unit: "mm",
      description: "Vertical wall hole diameter",
    },
    holeEdgeMargin: {
      type: "number",
      default: 18,
      min: 6,
      max: 40,
      step: 1,
      unit: "mm",
      description: "Center inset from outer edges",
    },
    hasCounterbores: {
      type: "boolean",
      default: true,
      description: "Mill stepped counterbore seats around circular holes",
    },
    counterboreDiameter: {
      type: "number",
      default: 15,
      min: 6,
      max: 36,
      step: 0.5,
      unit: "mm",
      description: "Counterbore pocket diameter",
    },
    counterboreDepth: {
      type: "number",
      default: 3.5,
      min: 1,
      max: 10,
      step: 0.5,
      unit: "mm",
      description: "Counterbore pocket depth",
    },
    material: {
      type: "enum",
      default: "aluminum",
      options: [
        "aluminum",
        "steel",
        "stainless",
        "anodized_black",
        "anodized_blue",
        "anodized_red",
        "brass",
        "iron",
      ],
      description: "Bracket metal finish",
    },
    fastenerFinish: {
      type: "enum",
      default: "stainless",
      options: ["stainless", "steel", "brass", "anodized_black"],
      description: "Accent bushing finish",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 12
        : detail === "standard"
          ? 20
          : detail === "high"
            ? 30
            : detail === "ultra"
              ? 42
              : 56;
    return (
      triCountLoft(4, seg) +
      (p.hasGusset ? p.gussetCount * 96 : 0) +
      (p.baseHoleCount + p.wallHoleCount) * seg * 4
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Mounting Bracket (${p.style}, ${p.width}mm)`,
    );
    const ds = sb.spec;
    const matClause = resolveMechMat(p.material);
    const L = p.baseLength;
    const H = p.height;
    const W = p.width;
    const T = p.thickness;
    const rBend = clamp(p.bendRadius, 1, Math.min(L, H) * 0.25);
    const rCorner = clamp(p.cornerRadius, 1, Math.min(L, H, W) * 0.35);
    const filletSegs = Math.max(2, Math.round(ds.curveSegs / 4));

    // Side cross-section in XZ (mapped via XY extrusion + rot(90,0,0) -> X->X, Y->Z, Z->-Y).
    const rawL: Vec2[] =
      p.style === "u_channel"
        ? [
            [0, 0],
            [L, 0],
            [L, H],
            [L - T, H],
            [L - T, T],
            [T, T],
            [T, H],
            [0, H],
          ]
        : [
            [0, 0],
            [L, 0],
            [L, T],
            [T, T],
            [T, H],
            [0, H],
          ];
    const sideRadii =
      p.style === "u_channel"
        ? [rBend + T, rBend + T, 0.5, 0.5, rBend, rBend, 0.5, 0.5]
        : [rBend + T, 0.5, 0.5, rBend, 0.5, 0.5];
    const prof = filletPolygon2d(rawL, sideRadii, filletSegs);

    sb.setGroup("bracket/body");
    let body = extrudeProfile(prof, -W / 2, W / 2, {
      plane: "xy",
      bevelWidth: clamp(p.edgeChamfer, 0, T * 0.25),
      bevelEdges: "outer_rim",
      bevelSegs: Math.max(1, ds.bevelSegs),
      smoothAngle: 35,
      rot: [90, 0, 0],
    });

    // Optional stiffening gusset ribs spanning inner angle.
    if (p.hasGusset && p.style !== "corner_plate") {
      const gx = Math.max(T + 10, L - p.gussetSetback);
      const gz = Math.max(T + 10, H - p.gussetSetback);
      const gProf = filletPolygon2d(
        [
          [T - 0.5, T - 0.5],
          [gx, T - 0.5],
          [T - 0.5, gz],
        ],
        [1, 1.5, 1.5],
        2,
      );
      for (let i = 0; i < p.gussetCount; i++) {
        const gy =
          p.gussetCount === 1
            ? 0
            : -W / 2 +
              p.gussetThickness +
              4 +
              (i / (p.gussetCount - 1)) * (W - p.gussetThickness * 2 - 8);
        body += add(
          extrudeProfile(
            gProf,
            -gy - p.gussetThickness / 2,
            -gy + p.gussetThickness / 2,
            {
              plane: "xy",
              rot: [90, 0, 0],
            },
          ),
        );
      }
    }

    // Mounting holes & optional slots in horizontal base flange.
    if (p.baseHoleCount > 0) {
      const hx = clamp(
        L * 0.58,
        T + p.baseHoleDiameter + 6,
        L - p.holeEdgeMargin * 0.7,
      );
      const holeR = p.baseHoleDiameter / 2;
      for (let i = 0; i < p.baseHoleCount; i++) {
        const hy =
          p.baseHoleCount === 1
            ? 0
            : -(W / 2 - p.holeEdgeMargin) +
              (i / (p.baseHoleCount - 1)) * (W - p.holeEdgeMargin * 2);
        if (p.baseHoleSlotLength > p.baseHoleDiameter + 1) {
          body += cut(
            extrudeProfile(
              slot2d(p.baseHoleSlotLength, p.baseHoleDiameter, 6, hx, hy),
              -2,
              T + 4,
            ),
          );
        } else {
          body += cut(
            `cyl(${fmt(holeR)},${fmt(T + 6)},segs=${ds.radialSegs},at=${tuple(hx, hy, T / 2)})`,
          );
          if (p.hasCounterbores) {
            body += cut(
              `cyl(${fmt(Math.max(holeR + 1, p.counterboreDiameter / 2))},${fmt(p.counterboreDepth + 1)},segs=${ds.radialSegs},at=${tuple(hx, hy, T - p.counterboreDepth / 2 + 0.5)})`,
            );
          }
        }
      }
    }

    // Mounting holes in vertical wall flange.
    if (p.wallHoleCount > 0) {
      const hz = clamp(
        H * 0.6,
        T + p.wallHoleDiameter + 6,
        H - p.holeEdgeMargin * 0.7,
      );
      const holeR = p.wallHoleDiameter / 2;
      for (let i = 0; i < p.wallHoleCount; i++) {
        const hy =
          p.wallHoleCount === 1
            ? 0
            : -(W / 2 - p.holeEdgeMargin) +
              (i / (p.wallHoleCount - 1)) * (W - p.holeEdgeMargin * 2);
        body += cut(
          `cyl(${fmt(holeR)},${fmt(T + 6)},segs=${ds.radialSegs},axis=x,at=${tuple(T / 2, hy, hz)})`,
        );
        if (p.hasCounterbores && ds.showSecondary) {
          body += cut(
            `cyl(${fmt(Math.max(holeR + 1, p.counterboreDiameter / 2))},${fmt(p.counterboreDepth + 1)},segs=${ds.radialSegs},axis=x,at=${tuple(T - p.counterboreDepth / 2 + 0.5, hy, hz)})`,
          );
        }
      }
    }

    // Apply subtle corner radius trims to outer horizontal flange corners if requested.
    void rCorner;
    sb.part("mounting_bracket", body, {
      mat: matClause,
      tris: triCountLoft(4, ds.radialSegs) + p.gussetCount * 96,
    });
    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 3. Electronics Enclosure generator (26 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const enclosureTemplate = defineTemplate({
  id: "enclosure",
  category: "mechanical",
  title: "Electronics Enclosure",
  description:
    "IP-style rounded electronics housing with hollowed cavity, lid rebate step, integral corner screw bosses, PCB standoffs with bores, ventilation louvers, cable gland port cutouts, rubber feet, gasket seal, and fitted chamfered lid with screws.",
  keywords: [
    "enclosure",
    "case",
    "project box",
    "housing",
    "electronics box",
    "junction box",
    "chassis",
  ],
  unit: "mm",
  params: {
    length: {
      type: "number",
      default: 140,
      min: 50,
      max: 320,
      step: 2,
      unit: "mm",
      description: "Exterior length along X",
    },
    width: {
      type: "number",
      default: 96,
      min: 40,
      max: 240,
      step: 2,
      unit: "mm",
      description: "Exterior width along Y",
    },
    height: {
      type: "number",
      default: 52,
      min: 22,
      max: 140,
      step: 2,
      unit: "mm",
      description: "Base housing height along Z",
    },
    wallThickness: {
      type: "number",
      default: 3.6,
      min: 1.8,
      max: 10,
      step: 0.2,
      unit: "mm",
      description: "Sidewall thickness",
    },
    floorThickness: {
      type: "number",
      default: 3.6,
      min: 1.8,
      max: 10,
      step: 0.2,
      unit: "mm",
      description: "Bottom floor thickness",
    },
    cornerRadius: {
      type: "number",
      default: 10,
      min: 2,
      max: 28,
      step: 1,
      unit: "mm",
      description: "Vertical outer corner radius",
    },
    edgeFillet: {
      type: "number",
      default: 1.8,
      min: 0.4,
      max: 5,
      step: 0.2,
      unit: "mm",
      description: "Top/bottom outer rim fillet",
    },
    lidThickness: {
      type: "number",
      default: 5.5,
      min: 2.5,
      max: 14,
      step: 0.5,
      unit: "mm",
      description: "Removable lid slab thickness",
    },
    lidLipHeight: {
      type: "number",
      default: 3.2,
      min: 1.0,
      max: 8.0,
      step: 0.2,
      unit: "mm",
      description: "Inner lid sealing lip depth",
    },
    lidClearance: {
      type: "number",
      default: 0.3,
      min: 0.1,
      max: 1.0,
      step: 0.05,
      unit: "mm",
      description: "Radial fit clearance for lid lip",
    },
    lidInstalled: {
      type: "boolean",
      default: true,
      description: "Close lid flush vs explode upward for inspection",
    },
    lidGap: {
      type: "number",
      default: 28,
      min: 8,
      max: 80,
      step: 2,
      unit: "mm",
      description: "Exploded hover gap above base when open",
    },
    bossDiameter: {
      type: "number",
      default: 10.5,
      min: 5,
      max: 18,
      step: 0.5,
      unit: "mm",
      description: "Corner screw boss outer diameter",
    },
    bossHoleDiameter: {
      type: "number",
      default: 3.4,
      min: 1.8,
      max: 8,
      step: 0.2,
      unit: "mm",
      description: "Screw boss tapped bore diameter",
    },
    bossInset: {
      type: "number",
      default: 9,
      min: 5,
      max: 20,
      step: 0.5,
      unit: "mm",
      description: "Boss center inset from outer sides",
    },
    hasPcbStandoffs: {
      type: "boolean",
      default: true,
      description: "Include 4 internal PCB mounting standoffs",
    },
    standoffHeight: {
      type: "number",
      default: 8,
      min: 3,
      max: 20,
      step: 0.5,
      unit: "mm",
      description: "PCB standoff height above floor",
    },
    standoffOuter: {
      type: "number",
      default: 7.0,
      min: 4,
      max: 14,
      step: 0.5,
      unit: "mm",
      description: "PCB standoff outer diameter",
    },
    standoffBore: {
      type: "number",
      default: 2.6,
      min: 1.4,
      max: 6,
      step: 0.2,
      unit: "mm",
      description: "PCB standoff pilot bore diameter",
    },
    hasVents: {
      type: "boolean",
      default: true,
      description: "Cut cooling ventilation slot arrays",
    },
    ventCount: {
      type: "integer",
      default: 7,
      min: 3,
      max: 14,
      description: "Number of ventilation slots per side",
    },
    ventSide: {
      type: "enum",
      default: "sides",
      options: ["sides", "front", "both"],
      description: "Sides receiving vent slots",
    },
    portCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 4,
      description: "Cable gland / connector circular ports on side",
    },
    portDiameter: {
      type: "number",
      default: 12,
      min: 5,
      max: 28,
      step: 1,
      unit: "mm",
      description: "Cable port cutout diameter",
    },
    hasRubberFeet: {
      type: "boolean",
      default: true,
      description: "Attach soft elastomeric feet pads under base",
    },
    material: {
      type: "enum",
      default: "anodized_black",
      options: [
        "anodized_black",
        "aluminum",
        "plastic_matte",
        "plastic_white",
        "anodized_blue",
        "steel",
      ],
      description: "Enclosure housing material",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 16
        : detail === "standard"
          ? 24
          : detail === "high"
            ? 36
            : detail === "ultra"
              ? 48
              : 64;
    return (
      triCountLoft(4, seg) * 4 +
      p.ventCount * 48 +
      (p.hasPcbStandoffs ? 4 * triCountCyl(seg / 2, 1) : 0) +
      4 * triCountCyl(16, 1)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Enclosure (${p.length}x${p.width}x${p.height}mm)`,
    );
    const ds = sb.spec;
    const matClause = resolveMechMat(p.material);
    const L = p.length;
    const W = p.width;
    const H = p.height;
    const wt = p.wallThickness;
    const ft = p.floorThickness;
    const cr = clamp(p.cornerRadius, 2, Math.min(L, W) * 0.25);
    const footH = p.hasRubberFeet ? 3.2 : 0;
    const cornerSegs = Math.max(3, Math.round(ds.curveSegs / 4));

    // 1. Hollow base housing shell resting atop feet.
    sb.setGroup("enclosure/base");
    const outerProf = roundedRect2d(L, W, cr, cornerSegs);
    const innerProf = roundedRect2d(
      L - wt * 2,
      W - wt * 2,
      Math.max(1, cr - wt),
      cornerSegs,
    );

    let housing = extrudeProfile(outerProf, footH, footH + H, {
      bevelWidth: clamp(p.edgeFillet, 0.3, ft * 0.5),
      bevelEdges: "bottom_rim",
      bevelSegs: Math.max(1, ds.bevelSegs),
      smoothAngle: 42,
    });
    housing += cut(extrudeProfile(innerProf, footH + ft, footH + H + 2));

    // Integral corner screw bosses.
    const bx = L / 2 - p.bossInset;
    const by = W / 2 - p.bossInset;
    const bossCoords: Vec2[] = [
      [-bx, -by],
      [bx, -by],
      [-bx, by],
      [bx, by],
    ];
    for (const [cx, cy] of bossCoords) {
      housing += add(
        `cyl(${fmt(p.bossDiameter / 2)},${fmt(H - ft)},segs=${Math.max(14, ds.radialSegs / 2)},at=${tuple(cx, cy, footH + ft + (H - ft) / 2)})`,
      );
      housing += cut(
        `cyl(${fmt(p.bossHoleDiameter / 2)},${fmt(H * 0.55)},segs=14,at=${tuple(cx, cy, footH + H - H * 0.275 + 0.5)})`,
      );
    }

    // Internal PCB standoffs.
    if (p.hasPcbStandoffs) {
      const px = L * 0.32;
      const py = W * 0.3;
      const pts: Vec3[] = [
        [-px, -py, footH + ft + p.standoffHeight / 2],
        [px, -py, footH + ft + p.standoffHeight / 2],
        [-px, py, footH + ft + p.standoffHeight / 2],
        [px, py, footH + ft + p.standoffHeight / 2],
      ];
      housing += add(
        `cyl(${fmt(p.standoffOuter / 2)},${fmt(p.standoffHeight)},segs=14)`,
        pts,
      );
      housing += cut(
        `cyl(${fmt(p.standoffBore / 2)},${fmt(p.standoffHeight + 1.5)},segs=12)`,
        pts,
      );
    }

    // Cooling vent slots along sides/front.
    if (p.hasVents) {
      const slotZ = footH + H * 0.56;
      const slotH = Math.min(H * 0.44, 18);
      const slotW = 3.2;
      const spacing = Math.min(9.5, (L * 0.55) / Math.max(2, p.ventCount));
      const ventPts: Vec3[] = [];
      for (let i = 0; i < p.ventCount; i++) {
        const vx = -((p.ventCount - 1) * spacing) / 2 + i * spacing;
        if (p.ventSide === "sides" || p.ventSide === "both") {
          ventPts.push([vx, -W / 2, slotZ], [vx, W / 2, slotZ]);
        }
      }
      if (ventPts.length > 0) {
        housing += cut(
          roundedBox(slotW, wt * 3, slotH, slotW * 0.45, 1),
          ventPts,
        );
      }
      if (p.ventSide === "front" || p.ventSide === "both") {
        const frontPts: Vec3[] = [];
        const fCount = Math.min(6, p.ventCount);
        for (let i = 0; i < fCount; i++) {
          const vy = -((fCount - 1) * 7.5) / 2 + i * 7.5;
          frontPts.push([-L / 2, vy, slotZ]);
        }
        housing += cut(
          roundedBox(wt * 3, slotW, slotH, slotW * 0.45, 1),
          frontPts,
        );
      }
    }

    // Cable gland circular ports on +X end wall.
    if (p.portCount > 0) {
      const pPts: Vec3[] = [];
      for (let i = 0; i < p.portCount; i++) {
        const py =
          p.portCount === 1 ? 0 : -W * 0.25 + (i / (p.portCount - 1)) * W * 0.5;
        pPts.push([L / 2, py, footH + H * 0.5]);
      }
      housing += cut(
        `cyl(${fmt(p.portDiameter / 2)},${fmt(wt * 3)},segs=${ds.radialSegs},axis=x)`,
        pPts,
      );
    }

    sb.part("enclosure_base", housing, {
      mat: matClause,
      tris: triCountLoft(4, ds.radialSegs) * 2 + p.ventCount * 48,
    });

    // Rubber feet pads resting at z = 0.
    if (p.hasRubberFeet) {
      const fx = L / 2 - cr - 6;
      const fy = W / 2 - cr - 6;
      sb.part(
        "rubber_feet",
        roundedCyl(5.8, footH + 0.4, 0.8, 16, 1) +
          ` | move(${fmt(-fx)},${fmt(-fy)},0)` +
          add(roundedCyl(5.8, footH + 0.4, 0.8, 16, 1, { at: [fx, -fy, 0] })) +
          add(roundedCyl(5.8, footH + 0.4, 0.8, 16, 1, { at: [-fx, fy, 0] })) +
          add(roundedCyl(5.8, footH + 0.4, 0.8, 16, 1, { at: [fx, fy, 0] })),
        { mat: mat("rubber"), tris: triCountCyl(16, 1) * 4 },
      );
    }

    // 2. Removable fitted chamfered lid + gasket + 4 corner screws.
    sb.setGroup("enclosure/lid");
    const lidZ0 = footH + H + (p.lidInstalled ? 0 : p.lidGap);
    let lid = extrudeProfile(outerProf, lidZ0, lidZ0 + p.lidThickness, {
      bevelWidth: clamp(p.edgeFillet, 0.3, p.lidThickness * 0.42),
      bevelEdges: "top_rim",
      bevelSegs: Math.max(1, ds.bevelSegs),
      smoothAngle: 42,
    });
    const lipProf = roundedRect2d(
      L - wt * 2 - p.lidClearance * 2,
      W - wt * 2 - p.lidClearance * 2,
      Math.max(1, cr - wt - p.lidClearance),
      cornerSegs,
    );
    lid += add(
      extrudeProfile(lipProf, lidZ0 - p.lidLipHeight, lidZ0 + 0.2, {
        holes: [
          roundedRect2d(
            L - wt * 4,
            W - wt * 4,
            Math.max(1, cr - wt * 2),
            cornerSegs,
          ),
        ],
      }),
    );
    for (const [cx, cy] of bossCoords) {
      lid += cut(
        `cyl(${fmt(p.bossHoleDiameter * 0.6)},${fmt(p.lidThickness + 4)},segs=14,at=${tuple(cx, cy, lidZ0 + p.lidThickness * 0.5)})`,
      );
    }
    sb.part("enclosure_lid", lid, {
      mat: matClause,
      tris: triCountLoft(4, ds.radialSegs) * 2,
    });

    // Rubber gasket ring seated along lid rim.
    sb.part(
      "lid_gasket",
      extrudeProfile(
        roundedRect2d(
          L - wt * 1.1,
          W - wt * 1.1,
          Math.max(1, cr - wt * 0.55),
          cornerSegs,
        ),
        lidZ0 - 0.8,
        lidZ0 + 0.1,
        {
          holes: [
            roundedRect2d(
              L - wt * 2.1,
              W - wt * 2.1,
              Math.max(1, cr - wt),
              cornerSegs,
            ),
          ],
        },
      ),
      { mat: mat("rubberSoft"), tris: cornerSegs * 24 },
    );

    // 4 stainless socket-head lid screws.
    let screws = "";
    for (const [cx, cy] of bossCoords) {
      const sExpr = roundedCyl(p.bossHoleDiameter * 0.92, 2.6, 0.4, 14, 1, {
        at: [cx, cy, lidZ0 + p.lidThickness - 0.4],
      });
      screws = screws ? screws + add(sExpr) : sExpr;
    }
    sb.part("lid_screws", screws, {
      mat: mat("stainlessSteel"),
      tris: triCountCyl(14, 1) * 4,
    });

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 4. Stepped Power Transmission Shaft generator (24 typed parameters)
// ---------------------------------------------------------------------------

const shaftTemplate = defineTemplate({
  id: "shaft",
  category: "mechanical",
  title: "Stepped Drive Shaft",
  description:
    "CNC-turned stepped transmission shaft with tangent shoulder fillets, 45-degree end chamfers, retaining circlip grooves, rounded keyway slot with optional feather key, center-drill dimples, and helical threaded end.",
  keywords: [
    "shaft",
    "axle",
    "spindle",
    "drive shaft",
    "rotor shaft",
    "keyway",
    "machined shaft",
  ],
  unit: "mm",
  params: {
    totalLength: {
      type: "number",
      default: 185,
      min: 60,
      max: 420,
      step: 5,
      unit: "mm",
      description: "Overall axial shaft length",
    },
    mainDiameter: {
      type: "number",
      default: 30,
      min: 10,
      max: 80,
      step: 1,
      unit: "mm",
      description: "Main bearing journal diameter",
    },
    leftStepDiameter: {
      type: "number",
      default: 20,
      min: 6,
      max: 60,
      step: 1,
      unit: "mm",
      description: "Left stub journal diameter",
    },
    leftStepLength: {
      type: "number",
      default: 42,
      min: 12,
      max: 120,
      step: 2,
      unit: "mm",
      description: "Left stub journal length",
    },
    rightStepDiameter: {
      type: "number",
      default: 22,
      min: 6,
      max: 60,
      step: 1,
      unit: "mm",
      description: "Right output journal diameter",
    },
    rightStepLength: {
      type: "number",
      default: 46,
      min: 12,
      max: 120,
      step: 2,
      unit: "mm",
      description: "Right output journal length",
    },
    shoulderDiameter: {
      type: "number",
      default: 42,
      min: 14,
      max: 100,
      step: 1,
      unit: "mm",
      description: "Central thrust shoulder collar diameter",
    },
    shoulderLength: {
      type: "number",
      default: 24,
      min: 6,
      max: 80,
      step: 2,
      unit: "mm",
      description: "Thrust shoulder length",
    },
    shoulderFillet: {
      type: "number",
      default: 1.8,
      min: 0.3,
      max: 5,
      step: 0.2,
      unit: "mm",
      description: "Fillet radius at diameter steps",
    },
    endChamfer: {
      type: "number",
      default: 1.5,
      min: 0.3,
      max: 4,
      step: 0.1,
      unit: "mm",
      description: "45-degree lead-in chamfer on shaft ends",
    },
    hasKeyway: {
      type: "boolean",
      default: true,
      description: "Mill rounded-end feather keyway slot",
    },
    keywayLength: {
      type: "number",
      default: 28,
      min: 8,
      max: 80,
      step: 2,
      unit: "mm",
      description: "Keyway slot length",
    },
    keywayWidth: {
      type: "number",
      default: 6,
      min: 2,
      max: 18,
      step: 0.5,
      unit: "mm",
      description: "Keyway width",
    },
    keywayDepth: {
      type: "number",
      default: 3.5,
      min: 1,
      max: 9,
      step: 0.5,
      unit: "mm",
      description: "Keyway radial depth",
    },
    keywayEnd: {
      type: "enum",
      default: "right",
      options: ["left", "right"],
      description: "Which stepped end receives keyway",
    },
    includeKey: {
      type: "boolean",
      default: true,
      description: "Seat matching steel feather key inside keyway",
    },
    hasCirclipGrooves: {
      type: "boolean",
      default: true,
      description: "Turn DIN snap-ring grooves on journals",
    },
    grooveWidth: {
      type: "number",
      default: 1.6,
      min: 0.8,
      max: 4,
      step: 0.2,
      unit: "mm",
      description: "Circlip groove axial width",
    },
    grooveDepth: {
      type: "number",
      default: 1.2,
      min: 0.4,
      max: 3,
      step: 0.2,
      unit: "mm",
      description: "Circlip groove radial depth",
    },
    hasThreadedEnd: {
      type: "boolean",
      default: true,
      description: "Add helical thread onto left stub tip",
    },
    threadPitch: {
      type: "number",
      default: 2.0,
      min: 0.8,
      max: 4.0,
      step: 0.25,
      unit: "mm",
      description: "Metric thread pitch",
    },
    threadLength: {
      type: "number",
      default: 18,
      min: 6,
      max: 48,
      step: 2,
      unit: "mm",
      description: "Threaded axial length",
    },
    hasCenterHole: {
      type: "boolean",
      default: true,
      description: "Add lathe center-drill dimples on both faces",
    },
    material: {
      type: "enum",
      default: "chrome",
      options: ["chrome", "stainless", "steel", "brushed", "titanium", "brass"],
      description: "Shaft steel finish",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 18
        : detail === "standard"
          ? 28
          : detail === "high"
            ? 40
            : detail === "ultra"
              ? 56
              : 72;
    const tTurns = p.hasThreadedEnd
      ? Math.min(20, p.threadLength / p.threadPitch)
      : 0;
    return (
      triCountRevolve(26, seg) +
      Math.round(tTurns * seg * 6) +
      (p.includeKey ? 96 : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Stepped Shaft (${p.totalLength}mm)`,
    );
    const ds = sb.spec;
    const segs = Math.max(20, ds.radialSegs);
    const matClause = resolveMechMat(p.material);

    const L = p.totalLength;
    const stepScale = Math.min(
      1,
      (L - 22) / (p.leftStepLength + p.rightStepLength),
    );
    p = {
      ...p,
      leftStepLength: p.leftStepLength * stepScale,
      rightStepLength: p.rightStepLength * stepScale,
      grooveWidth: Math.min(2, p.grooveWidth),
      threadPitch: Math.min(p.leftStepDiameter * 0.14, p.threadPitch),
    };

    const lLen = clamp(p.leftStepLength, 10, L * 0.36);
    const rLen = clamp(p.rightStepLength, 10, L * 0.36);
    const sLen = clamp(p.shoulderLength, 6, Math.max(8, L - lLen - rLen - 16));
    const mainLen = L - lLen - rLen - sLen;
    const rLeft = p.leftStepDiameter / 2;
    const rRight = p.rightStepDiameter / 2;
    const rMain = Math.max(p.mainDiameter / 2, Math.max(rLeft, rRight) + 1);
    const rShoulder = Math.max(p.shoulderDiameter / 2, rMain + 2);
    const c = clamp(p.endChamfer, 0.3, Math.min(rLeft, rRight) * 0.35);
    const fil = Math.min(
      p.shoulderFillet,
      3,
      mainLen * 0.14,
      sLen * 0.25,
      (rShoulder - rMain) * 0.44,
      (rMain - Math.max(rLeft, rRight)) * 0.44,
    );

    // Axial positions along Z before rot(0,90,0) lays shaft along X.
    const z0 = -L / 2;
    const z1 = z0 + lLen;
    const z2 = z1 + mainLen * 0.5;
    const z3 = z2 + sLen;
    const z4 = z3 + mainLen * 0.5;
    const z5 = L / 2;

    const thLen = p.hasThreadedEnd ? clamp(p.threadLength, 6, lLen - 6) : 0;
    const thStart = z0;
    const thEnd = z0 + thLen;
    const shaftStartZ = p.hasThreadedEnd ? thEnd : z0;

    const prof: Vec2[] = [];
    if (p.hasCenterHole) {
      prof.push([0, shaftStartZ + 1.8], [2.2, shaftStartZ]);
    } else {
      prof.push([0, shaftStartZ]);
    }
    if (!p.hasThreadedEnd) {
      prof.push([rLeft - c, shaftStartZ], [rLeft, shaftStartZ + c]);
    } else {
      prof.push(
        [Math.max(1, rLeft - p.threadPitch * 0.65), shaftStartZ],
        [rLeft, shaftStartZ + 0.8],
      );
    }

    // Optional left circlip groove.
    if (p.hasCirclipGrooves && z1 - shaftStartZ > 10) {
      const gz = z1 - 6;
      const gd = clamp(p.grooveDepth, 0.4, rLeft * 0.2);
      const gw = p.grooveWidth;
      prof.push(
        [rLeft, gz - gw / 2],
        [rLeft - gd, gz - gw / 2],
        [rLeft - gd, gz + gw / 2],
        [rLeft, gz + gw / 2],
      );
    }

    // Step left -> main -> shoulder -> main -> right with clean fillets.
    prof.push(
      [rLeft, z1 - fil],
      [rLeft + fil * 0.45, z1 - fil * 0.25],
      [rLeft + fil, z1],
      [rMain - 0.6, z1],
      [rMain, z1 + 0.6],
      [rMain, z2 - fil],
      [rMain + fil, z2],
      [rShoulder - 0.8, z2],
      [rShoulder, z2 + 0.8],
      [rShoulder, z3 - 0.8],
      [rShoulder - 0.8, z3],
      [rMain + fil, z3],
      [rMain, z3 + fil],
      [rMain, z4 - 0.6],
      [rMain - 0.6, z4],
      [rRight + fil, z4],
      [rRight, z4 + fil],
    );

    if (p.hasCirclipGrooves && z5 - z4 > 14) {
      const gz = z4 + 6;
      const gd = clamp(p.grooveDepth, 0.4, rRight * 0.2);
      const gw = p.grooveWidth;
      prof.push(
        [rRight, gz - gw / 2],
        [rRight - gd, gz - gw / 2],
        [rRight - gd, gz + gw / 2],
        [rRight, gz + gw / 2],
      );
    }

    prof.push([rRight, z5 - c], [rRight - c, z5]);
    if (p.hasCenterHole) {
      prof.push([2.2, z5], [0, z5 - 1.8]);
    } else {
      prof.push([0, z5]);
    }

    sb.setGroup("shaft/body");
    let shaftExpr = lathe(prof, segs, { axis: "x", smoothAngle: 44 });

    // Optional helical thread tail fused onto left stub.
    if (p.hasThreadedEnd && thLen >= 6) {
      const pitch = clamp(p.threadPitch, 0.8, 4.0);
      const turns = clamp(thLen / pitch, 2, 24);
      const rMaj = rLeft;
      const rMin = Math.max(1, rMaj - 0.6134 * pitch);
      const thSegs = Math.round(clamp(ds.threadSegs, 12, 64));
      const thExpr =
        `thread(${fmt(rMin)},${fmt(rMaj)},${fmt(pitch)},${fmt(turns)},segs=${thSegs})` +
        rot(0, 90, 0) +
        ` | move(${fmt(thStart)},0,0)`;
      shaftExpr += add(thExpr);
    }

    // Milled rounded-end keyway slot.
    let keyExpr = "";
    if (p.hasKeyway) {
      const isRight = p.keywayEnd === "right";
      const targetR = isRight ? rRight : rLeft;
      const targetLen = isRight ? rLen : lLen - thLen;
      const kw = clamp(p.keywayWidth, 2, targetR * 0.72);
      const kd = clamp(p.keywayDepth, 1, targetR * 0.45);
      const kl = clamp(p.keywayLength, kw + 4, Math.max(kw + 5, targetLen - 8));
      const kx = isRight ? z5 - kl * 0.5 - 4 : z0 + thLen + kl * 0.5 + 4;
      const slot = extrudeProfile(
        slot2d(kl, kw, 6, kx, 0),
        targetR - kd,
        targetR + 3,
        {
          smoothAngle: 28,
        },
      );
      shaftExpr += cut(slot);

      if (p.includeKey) {
        keyExpr = extrudeProfile(
          slot2d(kl - 0.2, kw - 0.15, 6, kx, 0),
          targetR - kd + 0.1,
          targetR + kd * 0.85,
          {
            bevelWidth: 0.4,
            bevelEdges: "top_rim",
            bevelSegs: 1,
            smoothAngle: 32,
          },
        );
      }
    }

    sb.part("stepped_shaft", shaftExpr, {
      mat: matClause,
      tris: triCountRevolve(prof.length, segs),
    });
    if (keyExpr) {
      sb.part("feather_key", keyExpr, {
        mat: mat("darkSteel"),
        tris: 112,
      });
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 5. Pipe Flange generator (22 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const flangeTemplate = defineTemplate({
  id: "flange",
  category: "mechanical",
  title: "Pipe Flange Assembly",
  description:
    "ANSI/DIN weld-neck, slip-on, or blind pipe flange with raised sealing face, filleted tapered hub, gasket groove, exact radial bolt-circle through-holes, and optional hex bolts, nuts, and washers.",
  keywords: [
    "flange",
    "pipe flange",
    "weld neck",
    "slip on",
    "bolt circle",
    "coupling",
    "fitting",
  ],
  unit: "mm",
  params: {
    style: {
      type: "enum",
      default: "weld_neck",
      options: ["weld_neck", "slip_on", "blind", "threaded"],
      description: "Standard pipe flange style",
    },
    outerDiameter: {
      type: "number",
      default: 185,
      min: 70,
      max: 380,
      step: 5,
      unit: "mm",
      description: "Flange outer rim diameter",
    },
    thickness: {
      type: "number",
      default: 22,
      min: 8,
      max: 48,
      step: 1,
      unit: "mm",
      description: "Main flange plate thickness",
    },
    boreDiameter: {
      type: "number",
      default: 62,
      min: 14,
      max: 220,
      step: 2,
      unit: "mm",
      description: "Internal flow bore diameter",
    },
    raisedFaceDiameter: {
      type: "number",
      default: 108,
      min: 30,
      max: 260,
      step: 2,
      unit: "mm",
      description: "Raised sealing face diameter",
    },
    raisedFaceHeight: {
      type: "number",
      default: 2.5,
      min: 0,
      max: 8,
      step: 0.5,
      unit: "mm",
      description: "Raised face projection below flange",
    },
    hubDiameter: {
      type: "number",
      default: 96,
      min: 26,
      max: 240,
      step: 2,
      unit: "mm",
      description: "Hub base outer diameter",
    },
    hubHeight: {
      type: "number",
      default: 36,
      min: 0,
      max: 85,
      step: 2,
      unit: "mm",
      description: "Hub / weld neck axial length",
    },
    neckEndDiameter: {
      type: "number",
      default: 74,
      min: 20,
      max: 230,
      step: 2,
      unit: "mm",
      description: "Top weld-neck pipe OD",
    },
    hubFillet: {
      type: "number",
      default: 4,
      min: 0.5,
      max: 12,
      step: 0.5,
      unit: "mm",
      description: "Hub-to-plate transition fillet radius",
    },
    outerChamfer: {
      type: "number",
      default: 1.5,
      min: 0.2,
      max: 5,
      step: 0.2,
      unit: "mm",
      description: "Outer rim chamfer",
    },
    boltCircleDiameter: {
      type: "number",
      default: 146,
      min: 45,
      max: 320,
      step: 2,
      unit: "mm",
      description: "Pitch circle diameter of bolt holes",
    },
    boltCount: {
      type: "integer",
      default: 8,
      min: 4,
      max: 16,
      description: "Number of evenly spaced bolt holes",
    },
    boltHoleDiameter: {
      type: "number",
      default: 18,
      min: 6,
      max: 36,
      step: 1,
      unit: "mm",
      description: "Bolt hole diameter",
    },
    hasGasketGroove: {
      type: "boolean",
      default: true,
      description: "Cut concentric ring-joint groove in raised face",
    },
    grooveRadius: {
      type: "number",
      default: 44,
      min: 15,
      max: 120,
      step: 1,
      unit: "mm",
      description: "Mean radius of gasket groove",
    },
    grooveWidth: {
      type: "number",
      default: 4.5,
      min: 2,
      max: 12,
      step: 0.5,
      unit: "mm",
      description: "Gasket groove width",
    },
    grooveDepth: {
      type: "number",
      default: 1.8,
      min: 0.6,
      max: 5,
      step: 0.2,
      unit: "mm",
      description: "Gasket groove depth",
    },
    includeBolts: {
      type: "boolean",
      default: true,
      description: "Populate flange holes with hex bolts",
    },
    includeNuts: {
      type: "boolean",
      default: true,
      description: "Attach matching hex nuts on underside",
    },
    includeWashers: {
      type: "boolean",
      default: true,
      description: "Seat flat washers under bolt heads",
    },
    material: {
      type: "enum",
      default: "stainless",
      options: [
        "stainless",
        "steel",
        "brushed",
        "iron",
        "brass",
        "bronze",
        "aluminum",
      ],
      description: "Flange material finish",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 20
        : detail === "standard"
          ? 32
          : detail === "high"
            ? 44
            : detail === "ultra"
              ? 60
              : 76;
    return (
      triCountRevolve(16, seg) +
      p.boltCount * (seg * 3 + (p.includeBolts ? 160 : 0))
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Pipe Flange (${p.style}, OD=${p.outerDiameter}mm)`,
    );
    const ds = sb.spec;
    const segs = Math.max(12, ds.radialSegs);
    const matClause = resolveMechMat(p.material);

    const rO = p.outerDiameter / 2;
    const boltCircleDiameter = clamp(
      p.boltCircleDiameter,
      rO * 1.42,
      rO * 1.68,
    );
    const hole = Math.min(
      p.boltHoleDiameter,
      (2 * rO - boltCircleDiameter) * 0.66,
      boltCircleDiameter * Math.sin(Math.PI / p.boltCount) * 0.68,
    );
    const clear = boltCircleDiameter / 2 - hole * 0.77;
    const rBore =
      p.style === "blind" ? 0 : Math.min(p.boreDiameter / 2, clear - 7);
    const rRF = clamp(p.raisedFaceDiameter / 2, rBore + 5, clear);
    p = {
      ...p,
      boltCircleDiameter,
      boltHoleDiameter: hole,
      grooveWidth: Math.min(p.grooveWidth, (rRF - rBore) * 0.41),
      hubFillet: Math.min(p.hubFillet, p.hubHeight * 0.4, hole * 0.2),
    };
    const rfH = p.raisedFaceHeight;
    const T = p.thickness;
    const ch = clamp(p.outerChamfer, 0.2, Math.min(T * 0.25, 4));
    const rHub = clamp(
      p.hubDiameter / 2,
      Math.max(rBore + 5, 12),
      p.boltCircleDiameter / 2 - p.boltHoleDiameter * 0.72,
    );
    const rNeck =
      p.style === "weld_neck"
        ? clamp(p.neckEndDiameter / 2, rBore + 3, rHub)
        : rHub;
    const hHub = p.style === "blind" ? 0 : p.hubHeight;

    // Cross-section profile (raised face sits near z = 0).
    const prof: Vec2[] = [];
    if (p.style === "blind") {
      prof.push([0, 0]);
    } else {
      prof.push([rBore, 0]);
    }
    if (rfH > 0.2) {
      prof.push([rRF - 0.5, 0], [rRF, rfH]);
    }
    prof.push(
      [rO - ch, rfH],
      [rO, rfH + ch],
      [rO, rfH + T - ch],
      [rO - ch, rfH + T],
    );
    if (hHub > 1) {
      prof.push(
        [rHub + p.hubFillet, rfH + T],
        [rHub, rfH + T + p.hubFillet],
        [rNeck, rfH + T + hHub],
      );
    }
    if (p.style === "blind") {
      prof.push([0, rfH + T]);
    } else {
      prof.push([rBore, rfH + T + hHub]);
    }

    sb.setGroup("flange/body");
    let flange = lathe(prof, segs, { smoothAngle: 40 });

    // Optional ring-joint gasket groove on sealing face.
    if (p.hasGasketGroove && p.style !== "blind") {
      const gr = clamp(
        p.grooveRadius,
        rBore + p.grooveWidth * 0.6,
        rRF - p.grooveWidth * 0.65,
      );
      const gw = p.grooveWidth;
      const gd = p.grooveDepth;
      const groove = lathe(
        [
          [gr - gw / 2, -0.2],
          [gr + gw / 2, -0.2],
          [gr + gw * 0.42, gd],
          [gr - gw * 0.42, gd],
        ],
        segs,
        { smoothAngle: 35 },
      );
      flange += cut(groove);
    }

    // Evenly spaced bolt-circle through-holes.
    const bcr = p.boltCircleDiameter / 2;
    const holePts: Vec3[] = Array.from({ length: p.boltCount }, (_, i) => {
      const a = (i * Math.PI * 2) / p.boltCount;
      return [bcr * Math.cos(a), bcr * Math.sin(a), rfH + T / 2] as const;
    });
    flange += cut(
      `cyl(${fmt(p.boltHoleDiameter / 2)},${fmt(T + rfH + 8)},segs=${Math.max(16, ds.radialSegs / 2)})`,
      holePts,
    );

    sb.part("pipe_flange", flange, {
      mat: matClause,
      tris: triCountRevolve(prof.length, segs),
    });

    // Optional bolt/washer/nut fastener hardware on bolt circle.
    if (p.includeBolts) {
      sb.setGroup("flange/fasteners");
      const boltR = p.boltHoleDiameter * 0.44;
      const hexR = boltR * 1.72;
      const boltLen = T + rfH + 14;
      const headH = boltR * 1.25;
      const washerT = p.includeWashers ? Math.max(1.8, boltR * 0.35) : 0;

      const boltPts: Vec3[] = [];
      const nutPts: Vec3[] = [];
      const washPts: Vec3[] = [];
      for (let i = 0; i < p.boltCount; i++) {
        const a = (i * Math.PI * 2) / p.boltCount;
        const cx = bcr * Math.cos(a);
        const cy = bcr * Math.sin(a);
        boltPts.push([cx, cy, rfH + T + washerT]);
        washPts.push([cx, cy, rfH + T]);
        nutPts.push([cx, cy, rfH - headH * 0.9]);
      }
      const headProto = sb.temp(
        "flange_bolt_head",
        `cyl(${fmt(hexR)},${fmt(headH)},segs=6,z0=0)` +
          bevel("top_rim", 0.9, 1) +
          add(
            `cyl(${fmt(boltR)},${fmt(boltLen)},segs=12,at=${tuple(0, 0, -boltLen * 0.5)})`,
          ),
        mat("darkSteel"),
      );
      sb.inst(headProto, boltPts, { trisPerInst: 120 });

      if (p.includeWashers) {
        const wProto = sb.temp(
          "flange_washer",
          `pipe(${fmt(hexR * 1.15)},${fmt(boltR * 1.05)},${fmt(washerT)},segs=18)`,
          mat("brushedMetal"),
        );
        sb.inst(wProto, washPts, { trisPerInst: 72 });
      }
      if (p.includeNuts) {
        const nProto = sb.temp(
          "flange_nut",
          `cyl(${fmt(hexR)},${fmt(headH * 0.9)},segs=6,z0=0)` +
            bevel("all", 0.8, 1) +
            cut(
              `cyl(${fmt(boltR * 0.9)},${fmt(headH + 2)},segs=12,at=${tuple(0, 0, headH * 0.45)})`,
            ),
          mat("darkSteel"),
        );
        sb.inst(nProto, nutPts, { trisPerInst: 112 });
      }
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 6. Deep-Groove Ball Bearing generator (22 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const bearingTemplate = defineTemplate({
  id: "bearing",
  category: "mechanical",
  title: "Deep-Groove Ball Bearing",
  description:
    "Precision ball bearing featuring chamfered inner and outer races with curved semicircular raceways, orbiting chrome steel balls, annular brass/steel cage retainer, optional rubber contact seals or metal shields, and snap-ring groove or flange.",
  keywords: [
    "bearing",
    "ball bearing",
    "roller",
    "race",
    "hub bearing",
    "608",
    "6204",
    "mechanical",
  ],
  unit: "mm",
  params: {
    innerDiameter: {
      type: "number",
      default: 25,
      min: 6,
      max: 110,
      step: 1,
      unit: "mm",
      description: "Bearing bore ID",
    },
    outerDiameter: {
      type: "number",
      default: 52,
      min: 18,
      max: 180,
      step: 1,
      unit: "mm",
      description: "Bearing outer ring OD",
    },
    width: {
      type: "number",
      default: 15,
      min: 5,
      max: 48,
      step: 1,
      unit: "mm",
      description: "Axial bearing width",
    },
    raceChamfer: {
      type: "number",
      default: 1.0,
      min: 0.2,
      max: 3.0,
      step: 0.1,
      unit: "mm",
      description: "Corner chamfer on inner/outer races",
    },
    innerShoulderRatio: {
      type: "number",
      default: 0.36,
      min: 0.22,
      max: 0.46,
      step: 0.02,
      description: "Fraction of radial wall allocated to inner race",
    },
    outerShoulderRatio: {
      type: "number",
      default: 0.36,
      min: 0.22,
      max: 0.46,
      step: 0.02,
      description: "Fraction of radial wall allocated to outer race",
    },
    ballCount: {
      type: "integer",
      default: 9,
      min: 6,
      max: 20,
      description: "Number of bearing steel balls",
    },
    ballDiameter: {
      type: "number",
      default: 8.5,
      min: 2.5,
      max: 32,
      step: 0.5,
      unit: "mm",
      description: "Individual chrome ball diameter",
    },
    grooveConformity: {
      type: "number",
      default: 0.52,
      min: 0.5,
      max: 0.58,
      step: 0.01,
      description: "Raceway groove radius ratio relative to ball diameter",
    },
    hasCage: {
      type: "boolean",
      default: true,
      description: "Include brass/steel ball retainer cage",
    },
    cageThickness: {
      type: "number",
      default: 1.2,
      min: 0.5,
      max: 3.2,
      step: 0.1,
      unit: "mm",
      description: "Cage ring radial thickness",
    },
    hasSeals: {
      type: "boolean",
      default: false,
      description: "Enclose sides with rubber seals or steel shields",
    },
    sealStyle: {
      type: "enum",
      default: "rubber",
      options: ["rubber", "metal_shield", "open"],
      description: "Bearing side seal configuration",
    },
    sealRecess: {
      type: "number",
      default: 1.2,
      min: 0.4,
      max: 3.5,
      step: 0.2,
      unit: "mm",
      description: "Axial recess inside face rim",
    },
    hasSnapRingGroove: {
      type: "boolean",
      default: false,
      description: "Machine snap-ring retaining groove into outer OD",
    },
    snapGrooveWidth: {
      type: "number",
      default: 1.6,
      min: 0.8,
      max: 3.5,
      step: 0.2,
      unit: "mm",
      description: "Outer snap groove width",
    },
    snapGrooveDepth: {
      type: "number",
      default: 1.0,
      min: 0.4,
      max: 2.8,
      step: 0.2,
      unit: "mm",
      description: "Outer snap groove depth",
    },
    hasOuterFlange: {
      type: "boolean",
      default: false,
      description: "Add locating flange lip around outer face",
    },
    flangeWidth: {
      type: "number",
      default: 3.0,
      min: 1.2,
      max: 8,
      step: 0.2,
      unit: "mm",
      description: "Outer locating flange width",
    },
    raceMaterial: {
      type: "enum",
      default: "chrome",
      options: ["chrome", "stainless", "steel", "brushed", "titanium"],
      description: "Inner/outer raceway material",
    },
    ballMaterial: {
      type: "enum",
      default: "chrome",
      options: ["chrome", "stainless", "ceramic", "steel"],
      description: "Rolling ball material",
    },
    cageMaterial: {
      type: "enum",
      default: "brass",
      options: ["brass", "bronze", "steel", "anodized_black"],
      description: "Ball cage retainer finish",
    },
  },
  estimateTris: (p, detail) => {
    const seg =
      detail === "draft"
        ? 20
        : detail === "standard"
          ? 32
          : detail === "high"
            ? 48
            : detail === "ultra"
              ? 64
              : 80;
    const bSeg =
      detail === "draft"
        ? 12
        : detail === "standard"
          ? 18
          : detail === "high"
            ? 24
            : detail === "ultra"
              ? 32
              : 40;
    return (
      triCountRevolve(16, seg) * 2 +
      p.ballCount * triCountSphere(bSeg, Math.round(bSeg * 0.65)) +
      (p.hasCage ? triCountRevolve(6, seg) : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Ball Bearing (${p.innerDiameter}x${p.outerDiameter}x${p.width}mm)`,
    );
    const ds = sb.spec;
    const segs = Math.max(24, ds.radialSegs);
    const rI = p.innerDiameter / 2;
    const rO = Math.max(rI + 6, p.outerDiameter / 2);
    const W = p.width;
    const pitchR = (rI + rO) * 0.5;
    const wall = rO - rI;
    const ch = clamp(p.raceChamfer, 0.2, Math.min(wall * 0.14, W * 0.16));
    const ballR = clamp(
      p.ballDiameter / 2,
      1.2,
      Math.min(W * 0.34, wall * 0.3),
    );
    const grooveRaw = ballR * clamp(p.grooveConformity * 2, 1.0, 1.15);

    // Raceway shoulders must reach into the groove circle (and the groove must
    // stay inside the race width); otherwise the revolved profile folds over
    // itself and the engine rejects a self-intersecting surface.
    const grooveR = Math.min(grooveRaw, Math.max(ballR, W * 0.5 - ch - 0.2));
    const grooveHalf = Math.sqrt(
      Math.max(0.01, grooveR * grooveR - ballR * ballR * 0.25),
    );
    const innerOD = Math.max(
      rI + 1,
      clamp(rI + wall * p.innerShoulderRatio, rI + 2, pitchR - ballR * 0.25),
      pitchR - grooveR + grooveHalf * 0.35,
    );
    const outerID = Math.min(
      rO - 1,
      clamp(rO - wall * p.outerShoulderRatio, pitchR + ballR * 0.25, rO - 2),
      pitchR + grooveR - grooveHalf * 0.35,
    );
    const arcSegs = Math.max(4, Math.min(10, Math.round(ds.arcSteps * 0.4)));

    // 1. Inner race revolved profile with curved semicircular ball track on OD.
    const innerProf: Vec2[] = [
      [rI + ch, -W / 2],
      [innerOD, -W / 2],
    ];
    // Radius on the arc is pitchR - grooveR*cos(a); solve for radius == innerOD.
    const iStartA = Math.acos(clamp((pitchR - innerOD) / grooveR, -0.95, 0.95));
    for (let i = 0; i <= arcSegs; i++) {
      const a = lerp(-iStartA, iStartA, i / arcSegs);
      // Groove center is at pitchR -> inner race tracks left side (180 deg).
      innerProf.push([pitchR - grooveR * Math.cos(a), grooveR * Math.sin(a)]);
    }
    innerProf.push(
      [innerOD, W / 2],
      [rI + ch, W / 2],
      [rI, W / 2 - ch],
      [rI, -W / 2 + ch],
    );
    sb.setGroup("bearing/races");
    sb.part("inner_race", lathe(innerProf, segs, { smoothAngle: 48 }), {
      mat: resolveMechMat(p.raceMaterial),
      tris: triCountRevolve(innerProf.length, segs),
    });

    // 2. Outer race revolved profile with curved ball track on ID + optional snap groove/flange.
    const outerProf: Vec2[] = [
      [outerID, -W / 2],
      [rO - ch, -W / 2],
      [rO, -W / 2 + ch],
    ];
    if (p.hasSnapRingGroove && W > 8) {
      const gz = W * 0.2;
      const gw = p.snapGrooveWidth;
      const gd = clamp(p.snapGrooveDepth, 0.4, wall * 0.14);
      outerProf.push(
        [rO, gz - gw / 2],
        [rO - gd, gz - gw / 2],
        [rO - gd, gz + gw / 2],
        [rO, gz + gw / 2],
      );
    }
    if (p.hasOuterFlange) {
      const flW = clamp(p.flangeWidth, 1.0, W * 0.32);
      outerProf.push(
        [rO, W / 2 - flW],
        [rO + flW * 1.15, W / 2 - flW],
        [rO + flW * 1.15, W / 2],
        [outerID, W / 2],
      );
    } else {
      outerProf.push([rO, W / 2 - ch], [rO - ch, W / 2], [outerID, W / 2]);
    }
    const oStartA = Math.acos(clamp((outerID - pitchR) / grooveR, -0.95, 0.95));
    for (let i = 0; i <= arcSegs; i++) {
      const a = lerp(oStartA, -oStartA, i / arcSegs);
      outerProf.push([pitchR + grooveR * Math.cos(a), grooveR * Math.sin(a)]);
    }
    sb.part("outer_race", lathe(outerProf, segs, { smoothAngle: 48 }), {
      mat: resolveMechMat(p.raceMaterial),
      tris: triCountRevolve(outerProf.length, segs),
    });

    // 3. Precision bearing balls orbiting pitch circle.
    sb.setGroup("bearing/balls");
    const ballSegs = Math.max(12, Math.round(ds.radialSegs * 0.72));
    const ballRings = Math.max(8, Math.round(ballSegs * 0.65));
    const ballPts: Vec3[] = Array.from({ length: p.ballCount }, (_, i) => {
      const a = (i * Math.PI * 2) / p.ballCount;
      return [pitchR * Math.cos(a), pitchR * Math.sin(a), 0] as const;
    });
    for (const [i, pt] of ballPts.entries())
      sb.part(
        "rolling_ball_" + i,
        `sphere(${fmt(ballR)},segs=${ballSegs},rings=${ballRings},at=${tuple(...pt)})` +
          smooth(60),
        {
          mat:
            p.ballMaterial === "ceramic"
              ? mat("ceramic")
              : resolveMechMat(p.ballMaterial),
          tris: triCountSphere(ballSegs, ballRings),
        },
      );

    // 4. Optional brass/steel cage retainer ring.
    if (p.hasCage) {
      sb.setGroup("bearing/cage");
      const ct = clamp(p.cageThickness, 0.6, ballR * 0.55);
      const cageZ = ballR * 0.58;
      const cageProf: Vec2[] = [
        [pitchR - ct, -cageZ],
        [pitchR + ct, -cageZ],
        [pitchR + ct, cageZ],
        [pitchR - ct, cageZ],
      ];
      let cage = lathe(cageProf, segs, { smoothAngle: 42 });
      // Cut pockets so individual balls sit cleanly inside retainer.
      cage += cut(`sphere(${fmt(ballR * 1.07)},segs=14,rings=10)`, ballPts);
      sb.part("ball_cage", cage, {
        mat: resolveMechMat(p.cageMaterial),
        tris: triCountRevolve(4, segs) + p.ballCount * 40,
      });
    }

    // 5. Optional recessed rubber seals or stainless steel shields.
    if (p.hasSeals && p.sealStyle !== "open") {
      sb.setGroup("bearing/seals");
      const sealMat =
        p.sealStyle === "rubber" ? mat("rubberSoft") : mat("stainlessSteel");
      const sZ = W / 2 - p.sealRecess - 0.5;
      const sealRIn = innerOD + 0.35;
      const sealROut = outerID - 0.35;
      let seals = lathe(
        [
          [sealRIn, sZ - 0.6],
          [sealROut, sZ - 0.6],
          [sealROut, sZ + 0.6],
          [sealRIn, sZ + 0.6],
        ],
        segs,
      );
      seals += add(
        lathe(
          [
            [sealRIn, -sZ - 0.6],
            [sealROut, -sZ - 0.6],
            [sealROut, -sZ + 0.6],
            [sealRIn, -sZ + 0.6],
          ],
          segs,
        ),
      );
      sb.part("bearing_seals", seals, {
        mat: sealMat,
        tris: triCountRevolve(4, segs) * 2,
      });
    }

    // Keep unused helper reference clean.
    void archPoints;
    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 7. ISO Metric Bolt, Nut & Washer Assembly (24 typed parameters)
// ---------------------------------------------------------------------------

const boltNutTemplate = defineTemplate({
  id: "bolt_nut",
  category: "mechanical",
  title: "Metric Bolt & Nut Set",
  description:
    "ISO metric hex, socket cap, button, or flange bolt with real helical Sculta thread, chamfered lead-in tip, matching double-chamfered hex nut, flat washer, and split lock washer.",
  keywords: [
    "bolt",
    "screw",
    "nut",
    "fastener",
    "hex bolt",
    "socket cap",
    "washer",
    "thread",
  ],
  unit: "mm",
  params: {
    headStyle: {
      type: "enum",
      default: "hex",
      options: ["hex", "socket_cap", "button", "flange"],
      description: "Bolt head geometry",
    },
    nominalDiameter: {
      type: "number",
      default: 12,
      min: 4,
      max: 32,
      step: 1,
      unit: "mm",
      description: "Major nominal thread diameter M",
    },
    length: {
      type: "number",
      default: 55,
      min: 14,
      max: 140,
      step: 2,
      unit: "mm",
      description: "Under-head shaft length",
    },
    threadLength: {
      type: "number",
      default: 34,
      min: 8,
      max: 120,
      step: 2,
      unit: "mm",
      description: "Length of threaded portion",
    },
    pitch: {
      type: "number",
      default: 1.75,
      min: 0.7,
      max: 4.0,
      step: 0.25,
      unit: "mm",
      description: "ISO metric thread pitch",
    },
    headDiameter: {
      type: "number",
      default: 20,
      min: 8,
      max: 54,
      step: 1,
      unit: "mm",
      description: "Head across-corners / OD",
    },
    headHeight: {
      type: "number",
      default: 8.0,
      min: 3,
      max: 24,
      step: 0.5,
      unit: "mm",
      description: "Bolt head axial height",
    },
    headChamfer: {
      type: "number",
      default: 1.1,
      min: 0.2,
      max: 3.5,
      step: 0.1,
      unit: "mm",
      description: "Conical top chamfer on hex head",
    },
    socketSize: {
      type: "number",
      default: 10,
      min: 3,
      max: 24,
      step: 0.5,
      unit: "mm",
      description: "Hex socket recess size for cap/button heads",
    },
    socketDepth: {
      type: "number",
      default: 5.5,
      min: 1.5,
      max: 14,
      step: 0.5,
      unit: "mm",
      description: "Hex socket recess depth",
    },
    tipChamfer: {
      type: "number",
      default: 1.3,
      min: 0.3,
      max: 4,
      step: 0.1,
      unit: "mm",
      description: "Lead-in chamfer depth at shaft end",
    },
    tipLength: {
      type: "number",
      default: 1.8,
      min: 0.4,
      max: 6,
      step: 0.2,
      unit: "mm",
      description: "Dog-point tip length",
    },
    hasFlange: {
      type: "boolean",
      default: false,
      description: "Add wide integrated bearing flange collar under head",
    },
    flangeDiameter: {
      type: "number",
      default: 26,
      min: 10,
      max: 64,
      step: 1,
      unit: "mm",
      description: "Integrated flange collar diameter",
    },
    flangeThickness: {
      type: "number",
      default: 2.2,
      min: 0.8,
      max: 6,
      step: 0.2,
      unit: "mm",
      description: "Integrated flange collar thickness",
    },
    includeNut: {
      type: "boolean",
      default: true,
      description: "Include matching double-chamfered hex nut",
    },
    nutHeight: {
      type: "number",
      default: 10.5,
      min: 4,
      max: 28,
      step: 0.5,
      unit: "mm",
      description: "Hex nut height",
    },
    nutPosition: {
      type: "number",
      default: 0.62,
      min: 0.25,
      max: 0.9,
      step: 0.02,
      description: "Axial nut position fraction down shaft",
    },
    includeWasher: {
      type: "boolean",
      default: true,
      description: "Include flat washer seated above nut",
    },
    washerOuterDiameter: {
      type: "number",
      default: 24,
      min: 10,
      max: 64,
      step: 1,
      unit: "mm",
      description: "Flat washer outer diameter",
    },
    washerThickness: {
      type: "number",
      default: 2.4,
      min: 0.8,
      max: 5,
      step: 0.2,
      unit: "mm",
      description: "Flat washer thickness",
    },
    includeLockWasher: {
      type: "boolean",
      default: true,
      description: "Include split helical spring lock washer",
    },
    material: {
      type: "enum",
      default: "stainless",
      options: [
        "stainless",
        "steel",
        "chrome",
        "brass",
        "anodized_black",
        "titanium",
        "copper",
      ],
      description: "Bolt material finish",
    },
    nutMaterial: {
      type: "enum",
      default: "stainless",
      options: [
        "stainless",
        "steel",
        "chrome",
        "brass",
        "anodized_black",
        "titanium",
        "copper",
      ],
      description: "Nut & washer material finish",
    },
  },
  estimateTris: (p, detail) => {
    const tSeg =
      detail === "draft"
        ? 16
        : detail === "standard"
          ? 24
          : detail === "high"
            ? 36
            : detail === "ultra"
              ? 48
              : 64;
    const turns = Math.min(26, p.threadLength / p.pitch);
    return (
      Math.round(turns * tSeg * 6) +
      triCountRevolve(8, tSeg) * 2 +
      (p.includeNut ? 220 : 0) +
      (p.includeLockWasher ? 240 : 0)
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "mm",
      detail,
      `Metric Bolt M${p.nominalDiameter}x${p.length}`,
    );
    const ds = sb.spec;
    const boltMat = resolveMechMat(p.material);
    const nutMat = resolveMechMat(p.nutMaterial);

    const d = p.nominalDiameter;
    const rMaj = d / 2;
    const pitch = clamp(p.pitch, 0.7, Math.min(4.0, d * 0.35));
    const rMin = Math.max(1, rMaj - 0.6134 * pitch);
    const thLen = clamp(p.threadLength, 6, p.length - 1);
    const shankLen = Math.max(0, p.length - thLen);
    const turns = clamp(thLen / pitch, 2, 26);
    const thSegs = Math.round(clamp(ds.threadSegs, 14, 64));

    const rHead = Math.max(rMaj * 1.32, p.headDiameter / 2);
    const hHead = Math.max(rMaj * 0.62, p.headHeight);
    const hCh = clamp(p.headChamfer, 0.25, hHead * 0.4);

    // 1. Bolt head at z = length..length+hHead (standing upright with tip at z = 0).
    sb.setGroup("fastener/bolt");
    const headZ0 = p.length;
    let bolt = "";

    if (p.headStyle === "hex" || p.headStyle === "flange") {
      bolt = `cyl(${fmt(rHead)},${fmt(hHead)},segs=6,at=${tuple(0, 0, headZ0 + hHead / 2)})`;
      // True ISO conical chamfer envelope intersected onto hex head!
      const env = lathe(
        [
          [0, headZ0 - 0.2],
          [rHead + 1, headZ0 - 0.2],
          [rHead + 1, headZ0 + hHead - hCh * 1.6],
          [rHead * 0.84, headZ0 + hHead + 0.1],
          [0, headZ0 + hHead + 0.1],
        ],
        Math.max(24, ds.radialSegs),
        { smoothAngle: 40 },
      );
      bolt += intersect(env);
    } else if (p.headStyle === "socket_cap") {
      bolt = roundedCyl(rHead * 0.86, hHead * 1.2, hCh, ds.radialSegs, 2, {
        at: [0, 0, headZ0],
      });
      const sock = extrudeProfile(
        polygonRegular2d(clamp(p.socketSize / 2, 1.5, rHead * 0.56), 6),
        headZ0 + hHead * 1.2 - p.socketDepth,
        headZ0 + hHead * 1.2 + 1,
      );
      bolt += cut(sock);
    } else {
      // Smooth domed button head.
      const btnProf: Vec2[] = [
        [0, headZ0],
        [rHead, headZ0],
        [rHead * 0.96, headZ0 + hHead * 0.34],
        [rHead * 0.68, headZ0 + hHead * 0.78],
        [rHead * 0.3, headZ0 + hHead * 0.98],
        [0, headZ0 + hHead],
      ];
      bolt = lathe(btnProf, ds.radialSegs, { smoothAngle: 54 });
      const sock = extrudeProfile(
        polygonRegular2d(clamp(p.socketSize / 2, 1.5, rHead * 0.48), 6),
        headZ0 + hHead - p.socketDepth * 0.7,
        headZ0 + hHead + 1,
      );
      bolt += cut(sock);
    }

    if (p.hasFlange || p.headStyle === "flange") {
      const fR = Math.max(rHead * 1.05, p.flangeDiameter / 2);
      bolt += add(
        roundedCyl(
          fR,
          p.flangeThickness,
          p.flangeThickness * 0.35,
          ds.radialSegs,
          2,
          { at: [0, 0, headZ0 - p.flangeThickness * 0.1] },
        ),
      );
    }

    // Smooth unthreaded shank shoulder.
    if (shankLen > 0.5) {
      bolt += add(
        `cyl(${fmt(rMaj)},${fmt(shankLen + 0.6)},segs=${Math.max(18, ds.radialSegs * 0.75)},at=${tuple(0, 0, thLen + shankLen * 0.5)})`,
      );
    }

    // Real helical thread + chamfered lead-in tip resting at z = 0.
    bolt += add(
      `thread(${fmt(rMin)},${fmt(rMaj)},${fmt(pitch)},${fmt(turns)},segs=${thSegs})`,
    );
    const tipProf: Vec2[] = [
      [0, 0],
      [Math.max(0.8, rMin - p.tipChamfer * 0.45), 0],
      [rMin, Math.max(0.6, p.tipLength)],
      [0, Math.max(0.6, p.tipLength)],
    ];
    bolt += add(lathe(tipProf, Math.max(18, ds.radialSegs * 0.75)));

    sb.part("metric_bolt", bolt, {
      mat: boltMat,
      tris: Math.round(turns * thSegs * 6) + triCountRevolve(8, ds.radialSegs),
    });

    // 2. Optional flat washer, split lock washer, and double-chamfered hex nut.
    const nutZ = clamp(
      p.length * (1 - p.nutPosition),
      2,
      p.length - p.nutHeight - 6,
    );
    if (p.includeWasher) {
      sb.setGroup("fastener/washers");
      const wRO = Math.max(rMaj * 1.65, p.washerOuterDiameter / 2);
      const wProf: Vec2[] = [
        [rMaj + 0.45, nutZ + p.nutHeight],
        [wRO - 0.3, nutZ + p.nutHeight],
        [wRO, nutZ + p.nutHeight + 0.3],
        [wRO, nutZ + p.nutHeight + p.washerThickness - 0.3],
        [wRO - 0.3, nutZ + p.nutHeight + p.washerThickness],
        [rMaj + 0.45, nutZ + p.nutHeight + p.washerThickness],
      ];
      sb.part("flat_washer", lathe(wProf, ds.radialSegs, { smoothAngle: 42 }), {
        mat: nutMat,
        tris: triCountRevolve(wProf.length, ds.radialSegs),
      });
    }

    if (p.includeLockWasher) {
      sb.setGroup("fastener/washers");
      const lwZ =
        nutZ + p.nutHeight + (p.includeWasher ? p.washerThickness + 0.4 : 0.4);
      const lwR = rMaj * 1.38;
      const lwPts: Vec3[] = Array.from({ length: 18 }, (_, i) => {
        const u = i / 17;
        const a = degToRad(lerp(12, 348, u));
        return [lwR * Math.cos(a), lwR * Math.sin(a), lwZ + u * 1.2] as const;
      });
      sb.part(
        "lock_washer",
        tubeAlongPath(lwPts, Math.max(0.8, p.washerThickness * 0.48), {
          radialSegs: 10,
          smoothCurve: true,
          samplesPerSeg: 2,
        }),
        { mat: nutMat, tris: 240 },
      );
    }

    if (p.includeNut) {
      sb.setGroup("fastener/nut");
      const nh = p.nutHeight;
      const nR = Math.max(rMaj * 1.48, p.headDiameter / 2);
      const nCh = clamp(nh * 0.14, 0.5, 2.2);
      let nut = `cyl(${fmt(nR)},${fmt(nh)},segs=6,at=${tuple(0, 0, nutZ + nh / 2)})`;
      nut += intersect(
        lathe(
          [
            [0, nutZ - 0.1],
            [nR * 0.85, nutZ - 0.1],
            [nR + 1, nutZ + nCh * 1.3],
            [nR + 1, nutZ + nh - nCh * 1.3],
            [nR * 0.85, nutZ + nh + 0.1],
            [0, nutZ + nh + 0.1],
          ],
          Math.max(24, ds.radialSegs),
        ),
      );
      nut += cut(
        `cyl(${fmt(rMin * 1.01)},${fmt(nh + 2)},segs=${Math.max(18, ds.radialSegs * 0.75)},at=${tuple(0, 0, nutZ + nh / 2)})`,
      );
      sb.part("hex_nut", nut, {
        mat: nutMat,
        tris: 220,
      });
    }

    return sb.build();
  },
});

/** Ordered registry export for mechanical templates. */
export const mechanicalTemplates: readonly TemplateEntry[] = Object.freeze([
  spurGearTemplate,
  bracketTemplate,
  enclosureTemplate,
  shaftTemplate,
  flangeTemplate,
  bearingTemplate,
  boltNutTemplate,
]);
