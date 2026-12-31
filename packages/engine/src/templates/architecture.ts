/**
 * Parametric architectural templates (unit: metres, Z-up).
 *
 * All structures rest cleanly at z = 0, use real wall thicknesses, recessed
 * window/door frames with glazing and mullions, stepped moldings, overhangs,
 * and detail-level aware triangle budgets kept well under 400k tris at Ultra.
 */
import type { Detail, TemplateEntry } from "./types";
import { defineTemplate } from "./types";
import { mat, paintMat, woodMat } from "./materials";
import {
  ScriptBuilder,
  archPoints,
  add,
  capsule,
  chamferedPlate,
  clamp,
  cut,
  degToRad,
  ellipsoid,
  extrudeProfile,
  fmt,
  lerp,
  loftRaw,
  loftShell,
  roundedBox,
  roundedCyl,
  roundedRect2d,
  smooth,
  triCountBox,
  triCountCyl,
  triCountLoft,
  triCountRevolve,
  triCountSphere,
  tubeAlongPath,
  tuple,
  type Vec2,
  type Vec3,
} from "./polish";

// ---------------------------------------------------------------------------
// Shared architectural material resolvers and sub-assembly helpers
// ---------------------------------------------------------------------------

function resolveWallMat(finish: string): string {
  switch (finish) {
    case "stucco":
      return mat("stucco");
    case "plaster":
      return mat("plaster");
    case "brick":
      return mat("brick");
    case "brick_dark":
      return mat("brickDark");
    case "concrete":
      return mat("concrete");
    case "stone":
      return mat("stone");
    case "wood_oak":
      return woodMat("oak");
    case "wood_white":
      return woodMat("white");
    case "charred":
      return woodMat("charred");
    default:
      return mat("stucco");
  }
}

function resolveRoofMat(finish: string): string {
  switch (finish) {
    case "slate":
      return mat("roofSlate");
    case "terracotta":
      return mat("terracotta");
    case "concrete":
      return mat("concreteDark");
    case "copper":
      return mat("copper");
    case "charred":
      return woodMat("charred");
    case "metal_dark":
      return mat("anodizedBlack");
    default:
      return mat("roofSlate");
  }
}

function resolveTrimMat(finish: string): string {
  switch (finish) {
    case "white":
      return woodMat("white");
    case "oak":
      return woodMat("oak");
    case "walnut":
      return woodMat("walnut");
    case "charcoal":
      return mat("anodizedBlack");
    case "bronze":
      return mat("bronze");
    case "stone":
      return mat("stone");
    case "black":
      return mat("castIron");
    default:
      return woodMat("white");
  }
}

function resolveFloorMat(finish: string): string {
  switch (finish) {
    case "oak":
      return woodMat("oak");
    case "walnut":
      return woodMat("walnut");
    case "birch":
      return woodMat("birch");
    case "concrete":
      return mat("concrete");
    case "marble":
      return mat("marble");
    case "stone":
      return mat("stone");
    case "terracotta":
      return mat("terracotta");
    default:
      return woodMat("oak");
  }
}

function resolveGlassMat(tint: string): string {
  switch (tint) {
    case "clear":
      return mat("glassClear");
    case "tinted":
      return mat("glassTinted");
    case "smoke":
      return mat("glassSmoke");
    case "blue":
      return mat("glassTinted", { color: [0.06, 0.16, 0.28], alpha: 0.72 });
    case "green":
      return mat("glassTinted", { color: [0.08, 0.2, 0.16], alpha: 0.7 });
    default:
      return mat("glassTinted");
  }
}

/**
 * Emit a complete framed architectural window assembly (jambs, head, projecting
 * sill, lintel header, optional shutters, mullions, and recessed glass pane).
 * Orientation `normal` indicates which exterior wall face the window sits on.
 */
function emitWindowAssembly(
  sb: ScriptBuilder,
  label: string,
  center: Vec3,
  normal: "+y" | "-y" | "+x" | "-x",
  width: number,
  height: number,
  wallT: number,
  mullions: number,
  opts: {
    readonly trimMat: string;
    readonly glassMat: string;
    readonly lintelMat: string;
    readonly shutterMat?: string;
    readonly hasShutters?: boolean;
  },
): void {
  const bSeg = Math.max(1, Math.min(3, sb.spec.bevelSegs));
  const frameW = clamp(Math.min(width, height) * 0.065, 0.045, 0.095);
  const frameD = wallT * 0.72;
  const alongX = normal === "+y" || normal === "-y";
  const sign = normal === "+y" || normal === "+x" ? 1 : -1;
  const rotZ = alongX ? 0 : 90;

  // Helper placing a local box (lx = width, ly = depth outward, lz = height).
  const placeBox = (
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    seg = bSeg,
  ): string => {
    const wx = alongX ? center[0] + lx : center[0] + sign * ly;
    const wy = alongX ? center[1] + sign * ly : center[1] + lx;
    const wz = center[2] + lz;
    const bsx = alongX ? sx : sy;
    const bsy = alongX ? sy : sx;
    return roundedBox(bsx, bsy, sz, r, seg, { at: [wx, wy, wz] });
  };

  // Perimeter window frame (left/right jambs, head, bottom rail).
  const hw = width / 2;
  const hh = height / 2;
  let frameExpr = placeBox(
    -hw + frameW / 2,
    0,
    0,
    frameW,
    frameD,
    height,
    frameW * 0.14,
  );
  frameExpr += add(
    placeBox(hw - frameW / 2, 0, 0, frameW, frameD, height, frameW * 0.14),
  );
  frameExpr += add(
    placeBox(
      0,
      0,
      hh - frameW / 2,
      Math.max(0.05, width - frameW * 2),
      // Slightly deeper than the jambs so front/back faces are not coplanar
      // (coplanar coincident faces can trip the strict boolean check).
      frameD * 1.012,
      frameW,
      frameW * 0.14,
    ),
  );
  frameExpr += add(
    placeBox(
      0,
      0,
      -hh + frameW / 2,
      Math.max(0.05, width - frameW * 2),
      frameD * 1.012,
      frameW,
      frameW * 0.14,
    ),
  );

  // Projecting sill and decorative lintel header.
  const sillH = clamp(frameW * 0.9, 0.045, 0.09);
  const sillExpr = placeBox(
    0,
    wallT * 0.28,
    -hh - sillH * 0.42,
    width + frameW * 2.2,
    wallT * 0.96,
    sillH,
    sillH * 0.16,
  );
  const lintelH = clamp(frameW * 1.4, 0.075, 0.14);
  const lintelExpr = placeBox(
    0,
    wallT * 0.24,
    hh + lintelH * 0.45,
    width + frameW * 2.4,
    wallT * 0.64,
    lintelH,
    lintelH * 0.14,
  );

  // Inner mullions.
  const mullionBar = clamp(frameW * 0.42, 0.02, 0.045);
  const innerW = Math.max(0.08, width - frameW * 2);
  const innerH = Math.max(0.08, height - frameW * 2);
  if (mullions >= 1) {
    const vCount = Math.min(3, Math.floor(mullions));
    for (let i = 1; i <= vCount; i++) {
      const mx = -innerW / 2 + (innerW * i) / (vCount + 1);
      frameExpr += add(
        placeBox(
          mx,
          0,
          0,
          mullionBar,
          frameD * 0.55,
          innerH,
          mullionBar * 0.15,
          1,
        ),
      );
    }
    if (sb.spec.showSecondary) {
      frameExpr += add(
        placeBox(
          0,
          0,
          0,
          innerW,
          frameD * 0.55,
          mullionBar,
          mullionBar * 0.15,
          1,
        ),
      );
    }
  }

  // Slight unused rotation marker avoided; orientation handled directly.
  void rotZ;

  sb.part(`${label}_frame`, frameExpr, {
    mat: opts.trimMat,
    tris:
      triCountBox(bSeg) * (4 + (mullions >= 1 ? Math.min(3, mullions) + 1 : 0)),
  });
  sb.part(`${label}_sill`, sillExpr + add(lintelExpr), {
    mat: opts.lintelMat,
    tris: triCountBox(bSeg) * 2,
  });

  // Recessed glass pane.
  const glassExpr = placeBox(
    0,
    -wallT * 0.06,
    0,
    innerW + 0.01,
    0.02,
    innerH + 0.01,
    0,
    0,
  );
  sb.part(`${label}_glass`, glassExpr, {
    mat: opts.glassMat,
    tris: 12,
  });

  // Optional louvered shutters flanking the exterior window opening.
  if (opts.hasShutters && opts.shutterMat && sb.spec.showSecondary) {
    const shW = clamp(width * 0.32, 0.18, 0.48);
    const shD = 0.04;
    let shutterExpr = placeBox(
      -(hw + shW * 0.56),
      wallT * 0.5 + shD * 0.52,
      0,
      shW,
      shD,
      height,
      0.008,
      1,
    );
    shutterExpr += add(
      placeBox(
        hw + shW * 0.56,
        wallT * 0.5 + shD * 0.52,
        0,
        shW,
        shD,
        height,
        0.008,
        1,
      ),
    );
    sb.part(`${label}_shutters`, shutterExpr, {
      mat: opts.shutterMat,
      tris: triCountBox(1) * 2,
    });
  }
}

/**
 * Emit a paneled exterior/interior doorway with casing trim, threshold,
 * recessed beveled panels, and brushed brass handle hardware.
 */
function emitDoorAssembly(
  sb: ScriptBuilder,
  label: string,
  baseCenter: Vec3,
  normal: "+y" | "-y" | "+x" | "-x",
  width: number,
  height: number,
  wallT: number,
  opts: {
    readonly trimMat: string;
    readonly doorMat: string;
    readonly thresholdMat: string;
    readonly hardwareMat: string;
  },
): void {
  const bSeg = Math.max(1, Math.min(3, sb.spec.bevelSegs));
  const alongX = normal === "+y" || normal === "-y";
  const sign = normal === "+y" || normal === "+x" ? 1 : -1;
  const casingW = clamp(width * 0.085, 0.06, 0.11);
  const frameD = wallT * 0.92;
  const leafT = 0.055;

  const placeBox = (
    lx: number,
    ly: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    seg = bSeg,
  ): string => {
    const wx = alongX ? baseCenter[0] + lx : baseCenter[0] + sign * ly;
    const wy = alongX ? baseCenter[1] + sign * ly : baseCenter[1] + lx;
    const wz = baseCenter[2] + lz;
    return roundedBox(alongX ? sx : sy, alongX ? sy : sx, sz, r, seg, {
      at: [wx, wy, wz],
    });
  };

  // Perimeter door jambs + header casing.
  let frame = placeBox(
    -width / 2 + casingW * 0.3,
    0,
    height / 2,
    casingW,
    frameD + 0.06,
    height,
    0.012,
  );
  frame += add(
    placeBox(
      width / 2 - casingW * 0.3,
      0,
      height / 2,
      casingW,
      frameD + 0.06,
      height,
      0.012,
    ),
  );
  frame += add(
    placeBox(
      0,
      0,
      height + casingW * 0.35,
      width + casingW * 0.85,
      frameD + 0.08,
      casingW * 1.1,
      0.012,
    ),
  );
  sb.part(`${label}_frame`, frame, {
    mat: opts.trimMat,
    tris: triCountBox(bSeg) * 3,
  });

  // Stone threshold sill.
  sb.part(
    `${label}_threshold`,
    placeBox(
      0,
      wallT * 0.12,
      0.02,
      width + casingW * 1.1,
      wallT + 0.18,
      0.04,
      0.008,
      1,
    ),
    { mat: opts.thresholdMat, tris: triCountBox(1) },
  );

  // Paneled door leaf with two crisp recessed relief pockets.
  const leafW = Math.max(0.45, width - casingW * 0.55);
  const leafH = Math.max(1.5, height - 0.04);
  let leaf = placeBox(
    0,
    -wallT * 0.08,
    leafH / 2 + 0.02,
    leafW,
    leafT,
    leafH,
    0.008,
    1,
  );
  if (sb.spec.showSecondary) {
    const panW = leafW * 0.68;
    const lowH = leafH * 0.28;
    const highH = leafH * 0.34;
    leaf += cut(
      placeBox(
        0,
        -wallT * 0.08 + leafT * 0.45,
        leafH * 0.24,
        panW,
        leafT * 0.36,
        lowH,
        0.005,
        1,
      ),
    );
    leaf += cut(
      placeBox(
        0,
        -wallT * 0.08 + leafT * 0.45,
        leafH * 0.68,
        panW,
        leafT * 0.36,
        highH,
        0.005,
        1,
      ),
    );
  }
  sb.part(`${label}_leaf`, leaf, {
    mat: opts.doorMat,
    tris: triCountBox(1) * 3,
  });

  // Handle rosette + horizontal lever on exterior face.
  const hx = leafW * 0.36;
  const hz = clamp(leafH * 0.46, 0.88, 1.05);
  const plateY = -wallT * 0.08 + leafT * 0.6;
  let hw = placeBox(hx, plateY, hz, 0.055, 0.022, 0.15, 0.01, 1);
  hw += add(
    placeBox(
      hx - 0.055,
      plateY + 0.055,
      hz + 0.015,
      0.13,
      0.024,
      0.026,
      0.008,
      1,
    ),
  );
  hw += add(
    placeBox(hx, plateY + 0.03, hz + 0.015, 0.024, 0.05, 0.024, 0.006, 1),
  );
  sb.part(`${label}_handle`, hw, {
    mat: opts.hardwareMat,
    tris: triCountBox(1) * 3,
  });
}

// ---------------------------------------------------------------------------
// 1. House generator (27 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const houseTemplate = defineTemplate({
  id: "house",
  category: "architecture",
  title: "Residential House",
  description:
    "Detailed house with thick walls, recessed framed windows and mullions, paneled entry door, porch, pitched or flat roof with overhang, fascia trims, chimney, shutters, and gutters.",
  keywords: [
    "house",
    "home",
    "cottage",
    "villa",
    "residence",
    "cabin",
    "bungalow",
    "dwelling",
  ],
  unit: "m",
  params: {
    width: {
      type: "number",
      default: 10.4,
      min: 4,
      max: 24,
      step: 0.2,
      unit: "m",
      description: "Exterior footprint width along X",
    },
    depth: {
      type: "number",
      default: 8.2,
      min: 4,
      max: 20,
      step: 0.2,
      unit: "m",
      description: "Exterior footprint depth along Y",
    },
    stories: {
      type: "integer",
      default: 2,
      min: 1,
      max: 3,
      description: "Number of main floors",
    },
    storyHeight: {
      type: "number",
      default: 2.9,
      min: 2.4,
      max: 4.2,
      step: 0.1,
      unit: "m",
      description: "Floor-to-floor height per story",
    },
    wallThickness: {
      type: "number",
      default: 0.28,
      min: 0.14,
      max: 0.55,
      step: 0.02,
      unit: "m",
      description: "Exterior masonry wall thickness",
    },
    foundationHeight: {
      type: "number",
      default: 0.48,
      min: 0.15,
      max: 1.2,
      step: 0.05,
      unit: "m",
      description: "Raised foundation plinth height",
    },
    frontWindowsPerFloor: {
      type: "integer",
      default: 3,
      min: 1,
      max: 5,
      description: "Window bays across the front facade",
    },
    sideWindowsPerFloor: {
      type: "integer",
      default: 2,
      min: 0,
      max: 4,
      description: "Window bays across each side wall",
    },
    windowWidth: {
      type: "number",
      default: 1.25,
      min: 0.6,
      max: 2.4,
      step: 0.05,
      unit: "m",
      description: "Clear opening width of windows",
    },
    windowHeight: {
      type: "number",
      default: 1.4,
      min: 0.7,
      max: 2.2,
      step: 0.05,
      unit: "m",
      description: "Clear opening height of windows",
    },
    windowSillHeight: {
      type: "number",
      default: 0.85,
      min: 0.4,
      max: 1.35,
      step: 0.05,
      unit: "m",
      description: "Height from floor top to window sill",
    },
    windowMullions: {
      type: "integer",
      default: 1,
      min: 0,
      max: 3,
      description: "Vertical mullion divider count per window",
    },
    doorWidth: {
      type: "number",
      default: 1.05,
      min: 0.8,
      max: 1.8,
      step: 0.05,
      unit: "m",
      description: "Front entry door width",
    },
    doorHeight: {
      type: "number",
      default: 2.15,
      min: 1.9,
      max: 2.7,
      step: 0.05,
      unit: "m",
      description: "Front entry door height",
    },
    doorOffset: {
      type: "number",
      default: 0,
      min: -0.35,
      max: 0.35,
      step: 0.05,
      description: "Normalized X offset of front door along wall",
    },
    hasPorch: {
      type: "boolean",
      default: true,
      description: "Include front covered porch deck, steps, and columns",
    },
    porchDepth: {
      type: "number",
      default: 1.65,
      min: 1.0,
      max: 3.0,
      step: 0.1,
      unit: "m",
      description: "Depth of front porch deck",
    },
    roofStyle: {
      type: "enum",
      default: "gable",
      options: ["gable", "hip", "flat", "shed"],
      description: "Roof geometry silhouette",
    },
    roofPitchDeg: {
      type: "number",
      default: 28,
      min: 10,
      max: 48,
      step: 1,
      unit: "deg",
      description: "Roof slope angle for pitched roofs",
    },
    roofOverhang: {
      type: "number",
      default: 0.55,
      min: 0.15,
      max: 1.2,
      step: 0.05,
      unit: "m",
      description: "Eave and gable overhang beyond walls",
    },
    fasciaHeight: {
      type: "number",
      default: 0.22,
      min: 0.1,
      max: 0.42,
      step: 0.02,
      unit: "m",
      description: "Roof fascia rim thickness",
    },
    hasChimney: {
      type: "boolean",
      default: true,
      description: "Add exterior brick chimney with cap and flue",
    },
    chimneyOffset: {
      type: "number",
      default: 0.28,
      min: -0.35,
      max: 0.35,
      step: 0.05,
      description: "Normalized X offset of chimney",
    },
    hasShutters: {
      type: "boolean",
      default: true,
      description: "Mount decorative shutters beside windows",
    },
    hasGutters: {
      type: "boolean",
      default: true,
      description: "Add perimeter gutters and downspouts at higher detail",
    },
    wallFinish: {
      type: "enum",
      default: "stucco",
      options: [
        "stucco",
        "plaster",
        "brick",
        "brick_dark",
        "concrete",
        "stone",
        "wood_oak",
        "wood_white",
        "charred",
      ],
      description: "Exterior wall PBR finish",
    },
    roofFinish: {
      type: "enum",
      default: "slate",
      options: [
        "slate",
        "terracotta",
        "concrete",
        "copper",
        "charred",
        "metal_dark",
      ],
      description: "Roofing PBR finish",
    },
    trimFinish: {
      type: "enum",
      default: "white",
      options: [
        "white",
        "oak",
        "walnut",
        "charcoal",
        "bronze",
        "stone",
        "black",
      ],
      description: "Window frame, fascia, and cornice trim finish",
    },
  },
  estimateTris: (p, detail) => {
    const ds = getTrisDetail(detail);
    const wins =
      (p.frontWindowsPerFloor +
        p.frontWindowsPerFloor +
        p.sideWindowsPerFloor * 2) *
      p.stories;
    const baseWallTris = triCountBox(ds.bevel) * 10 + wins * 80;
    const windowTris =
      wins *
      (triCountBox(ds.bevel) *
        (6 + p.windowMullions + (p.hasShutters && ds.sec ? 2 : 0)) +
        12);
    const roofTris =
      p.roofStyle === "hip"
        ? triCountLoft(3, 12) + triCountBox(ds.bevel) * 6
        : triCountBox(ds.bevel) * 12;
    const porchTris = p.hasPorch
      ? triCountBox(ds.bevel) * 8 + triCountCyl(ds.radial, 1) * 4
      : 0;
    const chimneyTris = p.hasChimney
      ? triCountBox(ds.bevel) * 6 + triCountCyl(ds.radial, 1) * 2
      : 0;
    const gutterTris =
      p.hasGutters && ds.micro
        ? triCountCyl(ds.radial, 0) * 6 + triCountBox(1) * 4
        : 0;
    return (
      baseWallTris +
      windowTris +
      roofTris +
      porchTris +
      chimneyTris +
      gutterTris +
      ds.tier * 240
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `House (${p.roofStyle}, ${p.stories} stories)`,
    );
    const ds = sb.spec;
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const wallMat = resolveWallMat(p.wallFinish);
    const roofMat = resolveRoofMat(p.roofFinish);
    const trimMat = resolveTrimMat(p.trimFinish);
    const foundationMat = mat("concrete");
    const stoneMat = mat("stone");
    const glassMat = resolveGlassMat("tinted");
    const shutterMat =
      p.trimFinish === "charcoal" || p.trimFinish === "black"
        ? mat("woodWalnut")
        : mat("fabricSage", { roughness: 0.56 });

    const W = p.width;
    const D = p.depth;
    const T = clamp(p.wallThickness, 0.14, Math.min(W, D) * 0.12);
    const F = p.foundationHeight;
    const totalWallH = p.stories * p.storyHeight;
    const eaveZ = F + totalWallH;

    // 1. Foundation plinth & water-table stone ledge.
    sb.setGroup("house/foundation");
    sb.part(
      "foundation_plinth",
      roundedBox(W + 0.16, D + 0.16, F, 0.03, bSeg, { z0: 0 }),
      { mat: foundationMat, tris: triCountBox(bSeg) },
    );
    sb.part(
      "water_table_ledge",
      roundedBox(W + 0.24, D + 0.24, 0.09, 0.02, 1, { z0: F - 0.045 }),
      { mat: stoneMat, tris: triCountBox(1) },
    );

    // 2. Plan window & door openings cleanly inside wall spans.
    const maxWinW = clamp(
      p.windowWidth,
      0.55,
      (W - T * 2) / Math.max(2, p.frontWindowsPerFloor + 0.8),
    );
    const maxWinH = clamp(p.windowHeight, 0.65, p.storyHeight - 0.72);
    const sillH = clamp(
      p.windowSillHeight,
      0.35,
      Math.max(0.4, p.storyHeight - maxWinH - 0.3),
    );
    const doorW = clamp(p.doorWidth, 0.8, Math.min(1.8, W * 0.32));
    const doorH = clamp(p.doorHeight, 1.85, p.storyHeight - 0.28);
    const doorX = clamp(
      p.doorOffset * W,
      -(W / 2 - doorW - T - 0.35),
      W / 2 - doorW - T - 0.35,
    );

    const frontWinXs: number[] = [];
    for (let i = 0; i < p.frontWindowsPerFloor; i++) {
      const x =
        -W * 0.36 +
        (p.frontWindowsPerFloor === 1
          ? 0
          : (i / (p.frontWindowsPerFloor - 1)) * W * 0.72);
      frontWinXs.push(p.frontWindowsPerFloor === 1 ? 0 : x);
    }
    const sideWinYs: number[] = [];
    for (let i = 0; i < p.sideWindowsPerFloor; i++) {
      const y =
        -D * 0.3 +
        (p.sideWindowsPerFloor === 1
          ? 0
          : (i / (p.sideWindowsPerFloor - 1)) * D * 0.6);
      sideWinYs.push(p.sideWindowsPerFloor === 1 ? 0 : y);
    }

    const frontCuts: Vec3[] = [];
    const backCuts: Vec3[] = [];
    const leftCuts: Vec3[] = [];
    const rightCuts: Vec3[] = [];

    const placedFrontWins: Vec3[] = [];
    const placedBackWins: Vec3[] = [];
    const placedLeftWins: Vec3[] = [];
    const placedRightWins: Vec3[] = [];

    for (let st = 0; st < p.stories; st++) {
      const floorZ = F + st * p.storyHeight;
      const winZ = floorZ + sillH + maxWinH / 2;
      for (const wx of frontWinXs) {
        // Avoid overlapping the ground-floor entry door.
        if (st === 0 && Math.abs(wx - doorX) < (maxWinW + doorW) * 0.5 + 0.35)
          continue;
        frontCuts.push([wx, -D / 2 + T / 2, winZ]);
        placedFrontWins.push([wx, -D / 2 + T / 2, winZ]);
      }
      for (const wx of frontWinXs) {
        backCuts.push([wx, D / 2 - T / 2, winZ]);
        placedBackWins.push([wx, D / 2 - T / 2, winZ]);
      }
      for (const wy of sideWinYs) {
        leftCuts.push([-W / 2 + T / 2, wy, winZ]);
        placedLeftWins.push([-W / 2 + T / 2, wy, winZ]);
        rightCuts.push([W / 2 - T / 2, wy, winZ]);
        placedRightWins.push([W / 2 - T / 2, wy, winZ]);
      }
    }

    // 3. Thick perimeter exterior walls with CSG window & door openings.
    sb.setGroup("house/walls");
    let frontWall = `box(${fmt(W)},${fmt(T)},${fmt(totalWallH)},at=${tuple(0, -D / 2 + T / 2, F + totalWallH / 2)})`;
    frontWall += cut(`box(${fmt(doorW)},${fmt(T + 0.2)},${fmt(doorH)})`, [
      doorX,
      -D / 2 + T / 2,
      F + doorH / 2,
    ]);
    if (frontCuts.length > 0) {
      frontWall += cut(
        `box(${fmt(maxWinW)},${fmt(T + 0.2)},${fmt(maxWinH)})`,
        frontCuts,
      );
    }
    sb.part("front_wall", frontWall, {
      mat: wallMat,
      tris: 40 + frontCuts.length * 48,
    });

    let backWall = `box(${fmt(W)},${fmt(T)},${fmt(totalWallH)},at=${tuple(0, D / 2 - T / 2, F + totalWallH / 2)})`;
    if (backCuts.length > 0) {
      backWall += cut(
        `box(${fmt(maxWinW)},${fmt(T + 0.2)},${fmt(maxWinH)})`,
        backCuts,
      );
    }
    sb.part("back_wall", backWall, {
      mat: wallMat,
      tris: 24 + backCuts.length * 48,
    });

    const sideD = Math.max(0.5, D - T * 2);
    let leftWall = `box(${fmt(T)},${fmt(sideD)},${fmt(totalWallH)},at=${tuple(-W / 2 + T / 2, 0, F + totalWallH / 2)})`;
    if (leftCuts.length > 0) {
      leftWall += cut(
        `box(${fmt(T + 0.2)},${fmt(maxWinW)},${fmt(maxWinH)})`,
        leftCuts,
      );
    }
    sb.part("left_wall", leftWall, {
      mat: wallMat,
      tris: 24 + leftCuts.length * 48,
    });

    let rightWall = `box(${fmt(T)},${fmt(sideD)},${fmt(totalWallH)},at=${tuple(W / 2 - T / 2, 0, F + totalWallH / 2)})`;
    if (rightCuts.length > 0) {
      rightWall += cut(
        `box(${fmt(T + 0.2)},${fmt(maxWinW)},${fmt(maxWinH)})`,
        rightCuts,
      );
    }
    sb.part("right_wall", rightWall, {
      mat: wallMat,
      tris: 24 + rightCuts.length * 48,
    });

    // Interior floor/ceiling deck slab so windows never reveal an empty void.
    sb.part(
      "ceiling_slab",
      `box(${fmt(W - T * 1.4)},${fmt(D - T * 1.4)},0.18,at=${tuple(0, 0, eaveZ - 0.09)})`,
      { mat: mat("plaster"), tris: 12 },
    );

    // Corner pilasters & inter-story belt course molding.
    sb.setGroup("house/trim");
    const pilW = 0.22;
    let corners = "";
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const expr = roundedBox(pilW, pilW, totalWallH, 0.015, 1, {
          at: [
            sx * (W / 2 - pilW * 0.3),
            sy * (D / 2 - pilW * 0.3),
            F + totalWallH / 2,
          ],
        });
        corners = corners ? corners + add(expr) : expr;
      }
    }
    sb.part("corner_pilasters", corners, {
      mat: trimMat,
      tris: triCountBox(1) * 4,
    });
    if (p.stories >= 2) {
      for (let st = 1; st < p.stories; st++) {
        const bz = F + st * p.storyHeight;
        sb.part(
          `belt_course_${st}`,
          roundedBox(W + 0.14, D + 0.14, 0.14, 0.02, 1, {
            at: [0, 0, bz],
          }),
          { mat: trimMat, tris: triCountBox(1) },
        );
      }
    }

    // 4. Windows & entry door.
    sb.setGroup("house/windows");
    const winOpts = {
      trimMat,
      glassMat,
      lintelMat: stoneMat,
      shutterMat,
      hasShutters: p.hasShutters,
    };
    placedFrontWins.forEach((c, idx) =>
      emitWindowAssembly(
        sb,
        `front_window_${idx + 1}`,
        c,
        "-y",
        maxWinW,
        maxWinH,
        T,
        p.windowMullions,
        winOpts,
      ),
    );
    placedBackWins.forEach((c, idx) =>
      emitWindowAssembly(
        sb,
        `back_window_${idx + 1}`,
        c,
        "+y",
        maxWinW,
        maxWinH,
        T,
        p.windowMullions,
        winOpts,
      ),
    );
    placedLeftWins.forEach((c, idx) =>
      emitWindowAssembly(
        sb,
        `left_window_${idx + 1}`,
        c,
        "-x",
        maxWinW,
        maxWinH,
        T,
        p.windowMullions,
        winOpts,
      ),
    );
    placedRightWins.forEach((c, idx) =>
      emitWindowAssembly(
        sb,
        `right_window_${idx + 1}`,
        c,
        "+x",
        maxWinW,
        maxWinH,
        T,
        p.windowMullions,
        winOpts,
      ),
    );

    sb.setGroup("house/door");
    emitDoorAssembly(
      sb,
      "entry_door",
      [doorX, -D / 2 + T / 2, F],
      "-y",
      doorW,
      doorH,
      T,
      {
        trimMat,
        doorMat: woodMat("walnut"),
        thresholdMat: stoneMat,
        hardwareMat: mat("brass"),
      },
    );

    // 5. Optional covered front porch deck, steps, columns, and canopy.
    if (p.hasPorch) {
      sb.setGroup("house/porch");
      const pW = clamp(doorW + 2.8, 3.0, W * 0.65);
      const pD = p.porchDepth;
      const pCx = clamp(doorX, -(W / 2 - pW / 2 - 0.1), W / 2 - pW / 2 - 0.1);
      const pFrontY = -D / 2 - pD;
      sb.part(
        "porch_deck",
        roundedBox(pW, pD + 0.12, F, 0.03, bSeg, {
          at: [pCx, -D / 2 - pD / 2 + 0.04, F / 2],
        }),
        { mat: stoneMat, tris: triCountBox(bSeg) },
      );
      const stepCount = Math.max(2, Math.round(F / 0.16));
      const stepH = F / stepCount;
      let steps = "";
      for (let i = 0; i < stepCount; i++) {
        const sD = 0.34 * (stepCount - i);
        const expr = roundedBox(Math.min(pW * 0.68, 2.2), sD, stepH, 0.015, 1, {
          at: [pCx, pFrontY - sD / 2 + 0.05, stepH * (i + 0.5)],
        });
        steps = steps ? steps + add(expr) : expr;
      }
      sb.part("porch_steps", steps, {
        mat: stoneMat,
        tris: triCountBox(1) * stepCount,
      });

      const porchTopZ = F + Math.min(p.storyHeight - 0.12, doorH + 0.58);
      const colH = porchTopZ - F - 0.12;
      const colX = [pCx - pW * 0.42, pCx + pW * 0.42];
      const colY = pFrontY + 0.22;
      for (let i = 0; i < colX.length; i++) {
        const cx = colX[i]!;
        let col = roundedBox(0.24, 0.24, 0.14, 0.015, 1, {
          at: [cx, colY, F + 0.07],
        });
        col += add(
          roundedCyl(0.085, colH, 0.012, ds.radialSegs, 2, {
            at: [cx, colY, F + 0.12],
          }),
        );
        col += add(
          roundedBox(0.24, 0.24, 0.1, 0.015, 1, {
            at: [cx, colY, porchTopZ - 0.05],
          }),
        );
        sb.part(`porch_column_${i + 1}`, col, {
          mat: trimMat,
          tris: triCountBox(1) * 2 + triCountCyl(ds.radialSegs, 2),
        });
      }
      // Subtle sloped porch awning roof.
      sb.part(
        "porch_roof_beam",
        roundedBox(pW + 0.18, pD + 0.22, 0.14, 0.02, bSeg, {
          at: [pCx, -D / 2 - pD / 2 - 0.05, porchTopZ + 0.04],
        }),
        { mat: trimMat, tris: triCountBox(bSeg) },
      );
      sb.part(
        "porch_roof_slope",
        roundedBox(pW + 0.34, pD + 0.38, 0.08, 0.018, 1, {
          at: [pCx, -D / 2 - pD / 2 - 0.07, porchTopZ + 0.19],
          rot: [-8, 0, 0],
        }),
        { mat: roofMat, tris: triCountBox(1) },
      );
    }

    // 6. Roof structure with overhang, gable infill, ridge cap, and fascia.
    sb.setGroup("house/roof");
    const ov = p.roofOverhang;
    const pitchRad = degToRad(p.roofPitchDeg);
    const roofW = W + ov * 2;
    const roofD = D + ov * 2;
    const slabT = 0.18;
    const halfSpan = D / 2;
    const ridgeRise = halfSpan * Math.tan(pitchRad);
    let roofPeakZ = eaveZ + ridgeRise;

    if (p.roofStyle === "gable") {
      // Triangular gable infill walls at -X and +X ends.
      const gablePts: Vec2[] = [
        [-D / 2, eaveZ - 0.02],
        [D / 2, eaveZ - 0.02],
        [0, eaveZ + ridgeRise],
      ];
      // extrudeProfile in XY then rot(0,90,0) maps X->-Z, Y->Y, Z->X.
      const gableLocal: Vec2[] = gablePts.map(([y, z]) => [-z, y] as const);
      const leftGable = extrudeProfile(gableLocal, -W / 2, -W / 2 + T, {
        plane: "xy",
        rot: [0, 90, 0],
      });
      const rightGable = extrudeProfile(gableLocal, W / 2 - T, W / 2, {
        plane: "xy",
        rot: [0, 90, 0],
      });
      sb.part("gable_wall_left", leftGable, { mat: wallMat, tris: 16 });
      sb.part("gable_wall_right", rightGable, { mat: wallMat, tris: 16 });

      const slopeLen = (D / 2 + ov) / Math.cos(pitchRad);
      const midDrop = ((D / 2 + ov) / 2 - 0) * Math.tan(pitchRad);
      const midZ = eaveZ + ridgeRise - midDrop + slabT / 2 / Math.cos(pitchRad);
      const midY = (D / 2 + ov) / 2;

      const frontSlope = roundedBox(roofW, slopeLen, slabT, 0.02, bSeg, {
        rot: [p.roofPitchDeg, 0, 0],
        at: [0, -midY, midZ],
      });
      const backSlope = roundedBox(roofW, slopeLen, slabT, 0.02, bSeg, {
        rot: [-p.roofPitchDeg, 0, 0],
        at: [0, midY, midZ],
      });
      sb.part("roof_slope_front", frontSlope, {
        mat: roofMat,
        tris: triCountBox(bSeg),
      });
      sb.part("roof_slope_back", backSlope, {
        mat: roofMat,
        tris: triCountBox(bSeg),
      });

      // Ridge cap beam & horizontal eave fascia boards.
      sb.part(
        "roof_ridge_cap",
        roundedBox(roofW + 0.06, 0.28, 0.14, 0.04, bSeg, {
          at: [0, 0, eaveZ + ridgeRise + slabT * 0.72],
        }),
        { mat: trimMat, tris: triCountBox(bSeg) },
      );
      const eaveLipZ = eaveZ - ov * Math.tan(pitchRad);
      sb.part(
        "roof_fascia_front",
        roundedBox(roofW + 0.02, 0.06, p.fasciaHeight, 0.01, 1, {
          at: [0, -roofD / 2 + 0.03, eaveLipZ - p.fasciaHeight * 0.22],
        }),
        { mat: trimMat, tris: triCountBox(1) },
      );
      sb.part(
        "roof_fascia_back",
        roundedBox(roofW + 0.02, 0.06, p.fasciaHeight, 0.01, 1, {
          at: [0, roofD / 2 - 0.03, eaveLipZ - p.fasciaHeight * 0.22],
        }),
        { mat: trimMat, tris: triCountBox(1) },
      );
    } else if (p.roofStyle === "hip") {
      const ridgeLen = Math.max(0.4, roofW - roofD);
      const hipBaseZ = eaveZ - 0.08;
      const hipTopZ = eaveZ + Math.min(ridgeRise, (roofD / 2) * 0.95);
      roofPeakZ = hipTopZ;
      const loftExpr = loftRaw(
        [
          { pos: hipBaseZ, profile: roundedRect2d(roofW, roofD, 0.08, 2) },
          {
            pos: hipBaseZ + p.fasciaHeight * 0.75,
            profile: roundedRect2d(roofW, roofD, 0.08, 2),
          },
          { pos: hipTopZ, profile: roundedRect2d(ridgeLen, 0.22, 0.06, 2) },
        ],
        "z",
        { count: 16, smoothAngle: 12 },
      );
      sb.part("hip_roof_shell", loftExpr, {
        mat: roofMat,
        tris: triCountLoft(3, 16),
      });
      sb.part(
        "roof_ridge_cap",
        roundedBox(ridgeLen + 0.14, 0.28, 0.12, 0.04, 1, {
          at: [0, 0, hipTopZ + 0.03],
        }),
        { mat: trimMat, tris: triCountBox(1) },
      );
      sb.part(
        "roof_soffit_fascia",
        roundedBox(roofW + 0.04, roofD + 0.04, p.fasciaHeight, 0.02, 1, {
          at: [0, 0, hipBaseZ + p.fasciaHeight * 0.4],
        }),
        { mat: trimMat, tris: triCountBox(1) },
      );
    } else if (p.roofStyle === "shed") {
      const rise = Math.min(D * Math.tan(pitchRad * 0.65), 2.4);
      roofPeakZ = eaveZ + rise;
      const slopeDeg = (Math.atan2(rise, D) * 180) / Math.PI;
      const slopeLen = (D + ov * 2) / Math.cos(Math.atan2(rise, D));
      sb.part(
        "shed_roof_slab",
        roundedBox(roofW, slopeLen, slabT + 0.04, 0.025, bSeg, {
          rot: [slopeDeg, 0, 0],
          at: [0, 0, eaveZ + rise * 0.5 + slabT * 0.4],
        }),
        { mat: roofMat, tris: triCountBox(bSeg) },
      );
      // Clerestory wall wedge filling gap beneath shed slope.
      const wedgeProfile: Vec2[] = [
        [-(eaveZ - 0.02), -D / 2],
        [-(eaveZ - 0.02), D / 2],
        [-(eaveZ + rise), D / 2],
      ];
      sb.part(
        "shed_clerestory_infill",
        extrudeProfile(wedgeProfile, -W / 2, W / 2, {
          plane: "xy",
          rot: [0, 90, 0],
        }),
        { mat: wallMat, tris: 16 },
      );
    } else {
      // Flat roof with perimeter parapet walls and stone coping cap.
      roofPeakZ = eaveZ + 0.85;
      sb.part(
        "flat_roof_slab",
        roundedBox(roofW, roofD, 0.24, 0.03, bSeg, { at: [0, 0, eaveZ + 0.1] }),
        { mat: roofMat, tris: triCountBox(bSeg) },
      );
      const parH = 0.62;
      const parT = 0.22;
      let parapet = `box(${fmt(W)},${fmt(parT)},${fmt(parH)},at=${tuple(0, -D / 2 + parT / 2, eaveZ + 0.2 + parH / 2)})`;
      parapet += add(
        `box(${fmt(W)},${fmt(parT)},${fmt(parH)},at=${tuple(0, D / 2 - parT / 2, eaveZ + 0.2 + parH / 2)})`,
      );
      parapet += add(
        `box(${fmt(parT)},${fmt(D - parT * 2)},${fmt(parH)},at=${tuple(-W / 2 + parT / 2, 0, eaveZ + 0.2 + parH / 2)})`,
      );
      parapet += add(
        `box(${fmt(parT)},${fmt(D - parT * 2)},${fmt(parH)},at=${tuple(W / 2 - parT / 2, 0, eaveZ + 0.2 + parH / 2)})`,
      );
      sb.part("roof_parapet", parapet, { mat: wallMat, tris: 48 });
      let coping = roundedBox(W + 0.12, parT + 0.1, 0.08, 0.015, 1, {
        at: [0, -D / 2 + parT / 2, eaveZ + 0.2 + parH + 0.04],
      });
      coping += add(
        roundedBox(W + 0.12, parT + 0.1, 0.08, 0.015, 1, {
          at: [0, D / 2 - parT / 2, eaveZ + 0.2 + parH + 0.04],
        }),
      );
      coping += add(
        roundedBox(parT + 0.1, D + 0.04, 0.08, 0.015, 1, {
          at: [-W / 2 + parT / 2, 0, eaveZ + 0.2 + parH + 0.04],
        }),
      );
      coping += add(
        roundedBox(parT + 0.1, D + 0.04, 0.08, 0.015, 1, {
          at: [W / 2 - parT / 2, 0, eaveZ + 0.2 + parH + 0.04],
        }),
      );
      sb.part("parapet_coping", coping, {
        mat: stoneMat,
        tris: triCountBox(1) * 4,
      });
    }

    // 7. Brick chimney with stepped crown & flue pots.
    if (p.hasChimney) {
      sb.setGroup("house/chimney");
      const chX = clamp(p.chimneyOffset * W, -(W * 0.36), W * 0.36);
      const chY = D * 0.2;
      const chTopZ = roofPeakZ + 1.05;
      const chH = chTopZ - F;
      sb.part(
        "chimney_shaft",
        roundedBox(0.86, 0.72, chH, 0.02, bSeg, {
          at: [chX, chY, F + chH / 2],
        }),
        { mat: mat("brick"), tris: triCountBox(bSeg) },
      );
      sb.part(
        "chimney_crown",
        roundedBox(1.04, 0.9, 0.16, 0.025, bSeg, {
          at: [chX, chY, chTopZ + 0.06],
        }),
        { mat: stoneMat, tris: triCountBox(bSeg) },
      );
      sb.part(
        "chimney_flue",
        roundedCyl(0.14, 0.42, 0.015, ds.radialSegs, 2, {
          at: [chX - 0.16, chY, chTopZ + 0.1],
        }) +
          add(
            roundedCyl(0.14, 0.42, 0.015, ds.radialSegs, 2, {
              at: [chX + 0.16, chY, chTopZ + 0.1],
            }),
          ),
        { mat: mat("terracotta"), tris: triCountCyl(ds.radialSegs, 2) * 2 },
      );
    }

    // 8. Gutters and vertical downspouts at high+ detail.
    if (
      p.hasGutters &&
      ds.showMicro &&
      (p.roofStyle === "gable" || p.roofStyle === "hip")
    ) {
      sb.setGroup("house/drainage");
      const eaveLipZ = eaveZ - ov * Math.tan(pitchRad) - p.fasciaHeight * 0.45;
      const gutterMat = mat("anodizedBlack");
      for (const s of [-1, 1]) {
        const gy = s * (roofD / 2 + 0.05);
        sb.part(
          s < 0 ? "gutter_front" : "gutter_back",
          roundedCyl(0.055, roofW, 0.008, Math.max(12, ds.radialSegs / 2), 1, {
            axis: "x",
            at: [-roofW / 2, gy, eaveLipZ],
          }),
          { mat: gutterMat, tris: triCountCyl(16, 1) },
        );
      }
      const spX = W / 2 - 0.1;
      const spY = -D / 2 - 0.09;
      sb.part(
        "downspout_front_right",
        roundedCyl(0.04, eaveLipZ - 0.08, 0.006, 14, 1, {
          at: [spX, spY, 0.08],
        }) +
          add(
            capsule(
              [spX, spY, eaveLipZ - 0.05],
              [spX, -roofD / 2 - 0.05, eaveLipZ],
              0.04,
              0.04,
              12,
              2,
            ),
          ),
        { mat: gutterMat, tris: triCountCyl(14, 1) + triCountLoft(5, 12) },
      );
    }

    return sb.build();
  },
});

function getTrisDetail(detail: Detail): {
  tier: number;
  bevel: number;
  radial: number;
  sec: boolean;
  micro: boolean;
} {
  switch (detail) {
    case "draft":
      return { tier: 1, bevel: 1, radial: 12, sec: false, micro: false };
    case "standard":
      return { tier: 2, bevel: 2, radial: 18, sec: true, micro: false };
    case "high":
      return { tier: 3, bevel: 2, radial: 24, sec: true, micro: true };
    case "ultra":
      return { tier: 4, bevel: 3, radial: 32, sec: true, micro: true };
    case "extreme":
      return { tier: 5, bevel: 3, radial: 40, sec: true, micro: true };
  }
}

// ---------------------------------------------------------------------------
// 2. Tower / Skyscraper generator (24 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const towerTemplate = defineTemplate({
  id: "tower",
  category: "architecture",
  title: "Tower / Skyscraper",
  description:
    "Modern multi-tier high-rise tower with podium lobby, entrance canopy, rounded curtain-wall glazing, instanced floor spandrels and vertical mullions, setbacks with parapets, rooftop penthouse, and spire.",
  keywords: [
    "tower",
    "skyscraper",
    "highrise",
    "office building",
    "building",
    "apartment tower",
    "hotel",
    "skyline",
  ],
  unit: "m",
  params: {
    baseWidth: {
      type: "number",
      default: 24,
      min: 10,
      max: 52,
      step: 1,
      unit: "m",
      description: "Ground podium width along X",
    },
    baseDepth: {
      type: "number",
      default: 20,
      min: 10,
      max: 48,
      step: 1,
      unit: "m",
      description: "Ground podium depth along Y",
    },
    podiumFloors: {
      type: "integer",
      default: 3,
      min: 1,
      max: 6,
      description: "Number of wider podium floors",
    },
    podiumHeight: {
      type: "number",
      default: 4.5,
      min: 3.4,
      max: 6.5,
      step: 0.1,
      unit: "m",
      description: "Floor-to-floor height inside podium",
    },
    towerFloors: {
      type: "integer",
      default: 18,
      min: 4,
      max: 44,
      description: "Number of main shaft floors above podium",
    },
    floorHeight: {
      type: "number",
      default: 3.6,
      min: 2.8,
      max: 4.8,
      step: 0.1,
      unit: "m",
      description: "Typical tower floor height",
    },
    setbackCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 3,
      description: "Number of stepped architectural setbacks",
    },
    setbackRatio: {
      type: "number",
      default: 0.82,
      min: 0.62,
      max: 0.94,
      step: 0.02,
      description: "Footprint multiplier at each setback tier",
    },
    setbackHeightFrac: {
      type: "number",
      default: 0.48,
      min: 0.25,
      max: 0.75,
      step: 0.05,
      description: "Fraction of tower height before first setback",
    },
    cornerRadius: {
      type: "number",
      default: 1.4,
      min: 0.2,
      max: 5.0,
      step: 0.1,
      unit: "m",
      description: "Rounded tower corner radius",
    },
    mullionBayWidth: {
      type: "number",
      default: 2.4,
      min: 1.2,
      max: 5.0,
      step: 0.2,
      unit: "m",
      description: "Spacing between exterior vertical mullions",
    },
    mullionDepth: {
      type: "number",
      default: 0.28,
      min: 0.1,
      max: 0.75,
      step: 0.02,
      unit: "m",
      description: "Projection depth of vertical facade mullions",
    },
    spandrelHeight: {
      type: "number",
      default: 0.68,
      min: 0.28,
      max: 1.4,
      step: 0.04,
      unit: "m",
      description: "Height of solid horizontal floor spandrel bands",
    },
    windowRecess: {
      type: "number",
      default: 0.24,
      min: 0.06,
      max: 0.6,
      step: 0.02,
      unit: "m",
      description: "Curtain-wall glass setback behind floor slabs",
    },
    hasPodiumCanopy: {
      type: "boolean",
      default: true,
      description: "Add cantilevered lobby entry canopy",
    },
    hasCornerColumns: {
      type: "boolean",
      default: true,
      description: "Include vertical corner piers on podium",
    },
    hasPenthouse: {
      type: "boolean",
      default: true,
      description: "Include rooftop mechanical penthouse enclosure",
    },
    penthouseHeight: {
      type: "number",
      default: 5.2,
      min: 2.8,
      max: 9.0,
      step: 0.2,
      unit: "m",
      description: "Mechanical penthouse height",
    },
    spireHeight: {
      type: "number",
      default: 14,
      min: 0,
      max: 36,
      step: 1,
      unit: "m",
      description: "Rooftop tapered architectural spire height",
    },
    parapetHeight: {
      type: "number",
      default: 1.15,
      min: 0.4,
      max: 2.4,
      step: 0.05,
      unit: "m",
      description: "Terrace and roof parapet wall height",
    },
    facadeFinish: {
      type: "enum",
      default: "concrete",
      options: [
        "concrete",
        "stone",
        "charcoal",
        "anodized_alu",
        "bronze",
        "white",
        "brick",
      ],
      description: "Spandrel and structural pier finish",
    },
    glassTint: {
      type: "enum",
      default: "blue",
      options: ["blue", "tinted", "smoke", "green", "clear"],
      description: "Curtain wall glazing tint",
    },
    frameFinish: {
      type: "enum",
      default: "charcoal",
      options: ["charcoal", "bronze", "oak", "white", "black", "stone"],
      description: "Mullion and canopy frame finish",
    },
    roofFinish: {
      type: "enum",
      default: "concrete",
      options: ["concrete", "slate", "metal_dark", "copper"],
      description: "Mechanical roof finish",
    },
  },
  estimateTris: (p, detail) => {
    const ds = getTrisDetail(detail);
    const totalFloors = p.podiumFloors + p.towerFloors;
    const estMullions = Math.min(
      200,
      Math.round(((p.baseWidth + p.baseDepth) * 2) / p.mullionBayWidth),
    );
    const coreTris = (p.setbackCount + 2) * triCountLoft(2, ds.radial);
    const spandrelTris = totalFloors * (triCountBox(ds.bevel) * 2 + 64);
    const mullionTris = estMullions * (p.setbackCount + 1) * triCountBox(1);
    const spireTris =
      p.spireHeight > 0.5
        ? triCountRevolve(8, ds.radial) + triCountSphere(12, 8)
        : 0;
    return coreTris + spandrelTris + mullionTris + spireTris + ds.tier * 600;
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Tower (${p.towerFloors} floors, ${p.setbackCount} setbacks)`,
    );
    const ds = sb.spec;
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const cornerSegs = Math.max(2, Math.round(ds.curveSegs / 4));

    const facadeMat =
      p.facadeFinish === "charcoal"
        ? mat("anodizedBlack")
        : p.facadeFinish === "anodized_alu"
          ? mat("anodizedAluminum")
          : p.facadeFinish === "bronze"
            ? mat("bronze")
            : p.facadeFinish === "white"
              ? mat("plaster")
              : p.facadeFinish === "stone"
                ? mat("stone")
                : p.facadeFinish === "brick"
                  ? mat("brick")
                  : mat("concrete");
    const frameMat = resolveTrimMat(p.frameFinish);
    const glassMat = resolveGlassMat(p.glassTint);
    const roofMat = resolveRoofMat(p.roofFinish);

    // 1. Ground plaza plinth.
    sb.setGroup("tower/plaza");
    sb.part(
      "plaza_plinth",
      chamferedPlate(p.baseWidth + 6, p.baseDepth + 6, 0.4, 1.2, 0.08, detail, {
        z0: 0,
      }),
      { mat: mat("stone"), tris: 96 },
    );

    const podiumTopZ = 0.4 + p.podiumFloors * p.podiumHeight;
    // 2. Podium lobby & glazing volume.
    sb.setGroup("tower/podium");
    const podCorner = clamp(
      p.cornerRadius * 0.65,
      0.15,
      Math.min(p.baseWidth, p.baseDepth) * 0.2,
    );
    sb.part(
      "podium_glass_core",
      extrudeProfile(
        roundedRect2d(
          p.baseWidth - p.windowRecess * 2,
          p.baseDepth - p.windowRecess * 2,
          podCorner,
          cornerSegs,
        ),
        0.4,
        podiumTopZ,
      ),
      { mat: glassMat, tris: cornerSegs * 16 },
    );

    // Podium spandrel bands.
    const podBandProto = sb.temp(
      "podium_spandrel",
      chamferedPlate(
        p.baseWidth,
        p.baseDepth,
        p.spandrelHeight,
        podCorner,
        0.06,
        detail,
        {
          z0: 0,
        },
      ),
      facadeMat,
    );
    const podZs: Vec3[] = [];
    for (let i = 1; i <= p.podiumFloors; i++) {
      podZs.push([0, 0, 0.4 + i * p.podiumHeight - p.spandrelHeight * 0.5]);
    }
    sb.inst(podBandProto, podZs, { trisPerInst: 160 });

    if (p.hasCornerColumns) {
      let cols = "";
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const expr = roundedCyl(
            0.55,
            podiumTopZ - 0.4,
            0.05,
            ds.radialSegs,
            2,
            {
              at: [
                sx * (p.baseWidth / 2 - 0.8),
                sy * (p.baseDepth / 2 - 0.8),
                0.4,
              ],
            },
          );
          cols = cols ? cols + add(expr) : expr;
        }
      }
      sb.part("podium_corner_columns", cols, {
        mat: facadeMat,
        tris: triCountCyl(ds.radialSegs, 2) * 4,
      });
    }

    if (p.hasPodiumCanopy) {
      const canW = Math.min(p.baseWidth * 0.52, 11.5);
      const canD = 4.2;
      const canZ = 0.4 + p.podiumHeight;
      sb.part(
        "entrance_canopy",
        chamferedPlate(canW, canD, 0.34, 0.4, 0.06, detail, {
          at: [0, -p.baseDepth / 2 - canD * 0.42, canZ],
        }),
        { mat: frameMat, tris: 120 },
      );
      sb.part(
        "canopy_glass_soffit",
        `box(${fmt(canW - 0.7)},${fmt(canD - 0.7)},0.06,at=${tuple(0, -p.baseDepth / 2 - canD * 0.42, canZ - 0.02)})`,
        { mat: mat("emissiveWarm"), tris: 12 },
      );
      // Canopy diagonal tie rods.
      if (ds.showSecondary) {
        let rods = "";
        for (const s of [-1, 1]) {
          const rx = s * canW * 0.38;
          const expr = capsule(
            [rx, -p.baseDepth / 2 + 0.1, canZ + 2.3],
            [rx, -p.baseDepth / 2 - canD * 0.72, canZ + 0.25],
            0.055,
            0.055,
            10,
            2,
          );
          rods = rods ? rods + add(expr) : expr;
        }
        sb.part("canopy_tie_rods", rods, {
          mat: mat("stainlessSteel"),
          tris: triCountLoft(5, 10) * 2,
        });
      }
    }

    // 3. Multi-tier setback tower shaft.
    const tierCount = p.setbackCount + 1;
    const tierFloors: number[] = [];
    let remaining = p.towerFloors;
    if (tierCount === 1) {
      tierFloors.push(remaining);
    } else {
      const first = Math.max(
        2,
        Math.round(p.towerFloors * p.setbackHeightFrac),
      );
      tierFloors.push(Math.min(remaining - (tierCount - 1), first));
      remaining -= tierFloors[0]!;
      for (let t = 1; t < tierCount; t++) {
        const left = tierCount - t;
        const share = Math.max(1, Math.round(remaining / left));
        tierFloors.push(share);
        remaining -= share;
      }
    }

    let zCursor = podiumTopZ;
    let curW = p.baseWidth * 0.86;
    let curD = p.baseDepth * 0.86;
    for (let t = 0; t < tierCount; t++) {
      sb.setGroup(`tower/tier_${t + 1}`);
      const floors = Math.max(1, tierFloors[t]!);
      const tH = floors * p.floorHeight;
      const tCorner = clamp(
        p.cornerRadius * Math.pow(p.setbackRatio, t * 0.5),
        0.12,
        Math.min(curW, curD) * 0.24,
      );
      const gW = Math.max(4, curW - p.windowRecess * 2);
      const gD = Math.max(4, curD - p.windowRecess * 2);

      // Curtain-wall glass volume.
      sb.part(
        `tier_${t + 1}_glazing`,
        extrudeProfile(
          roundedRect2d(gW, gD, tCorner, cornerSegs),
          zCursor,
          zCursor + tH,
        ),
        { mat: glassMat, tris: cornerSegs * 24 },
      );

      // Horizontal floor spandrel bands (instanced for speed!).
      const spProto = sb.temp(
        `tier_${t + 1}_spandrel`,
        chamferedPlate(curW, curD, p.spandrelHeight, tCorner, 0.05, detail, {
          z0: 0,
        }),
        facadeMat,
      );
      const spPositions: Vec3[] = [];
      for (let f = 1; f <= floors; f++) {
        spPositions.push([
          0,
          0,
          zCursor + f * p.floorHeight - p.spandrelHeight * 0.6,
        ]);
      }
      sb.inst(spProto, spPositions, { trisPerInst: 140 });

      // Vertical mullions along X and Y facades (instanced!).
      const bay = clamp(p.mullionBayWidth, 1.4, 6.0);
      const nx = Math.max(
        2,
        Math.min(18, Math.floor((curW - tCorner * 2) / bay)),
      );
      const ny = Math.max(
        2,
        Math.min(18, Math.floor((curD - tCorner * 2) / bay)),
      );
      const mulW = clamp(p.mullionDepth * 0.55, 0.08, 0.26);
      const mulD = clamp(p.mullionDepth, 0.1, 0.65);

      const mulXProto = sb.temp(
        `tier_${t + 1}_mul_x`,
        roundedBox(mulW, mulD, tH, mulW * 0.15, 1, { z0: 0 }),
        frameMat,
      );
      const mulXPos: Vec3[] = [];
      for (let i = 0; i <= nx; i++) {
        const mx = -(curW / 2 - tCorner) + (i / nx) * (curW - tCorner * 2);
        mulXPos.push([mx, -curD / 2 + mulD * 0.25, zCursor]);
        mulXPos.push([mx, curD / 2 - mulD * 0.25, zCursor]);
      }
      sb.inst(mulXProto, mulXPos, { trisPerInst: triCountBox(1) });

      const mulYProto = sb.temp(
        `tier_${t + 1}_mul_y`,
        roundedBox(mulD, mulW, tH, mulW * 0.15, 1, { z0: 0 }),
        frameMat,
      );
      const mulYPos: Vec3[] = [];
      for (let j = 0; j <= ny; j++) {
        const my = -(curD / 2 - tCorner) + (j / ny) * (curD - tCorner * 2);
        mulYPos.push([-curW / 2 + mulD * 0.25, my, zCursor]);
        mulYPos.push([curW / 2 - mulD * 0.25, my, zCursor]);
      }
      sb.inst(mulYProto, mulYPos, { trisPerInst: triCountBox(1) });

      // Terrace parapet around the top rim of each tier.
      const parTopZ = zCursor + tH;
      const parShell = extrudeProfile(
        roundedRect2d(curW + 0.18, curD + 0.18, tCorner, cornerSegs),
        parTopZ - 0.1,
        parTopZ + p.parapetHeight,
        {
          holes: [
            roundedRect2d(
              Math.max(2, curW - 0.72),
              Math.max(2, curD - 0.72),
              Math.max(0.08, tCorner - 0.28),
              cornerSegs,
            ),
          ],
          bevelWidth: 0.05,
          bevelEdges: "top_rim",
          bevelSegs: 1,
        },
      );
      sb.part(`tier_${t + 1}_parapet`, parShell, {
        mat: facadeMat,
        tris: cornerSegs * 40,
      });

      zCursor += tH;
      if (t < tierCount - 1) {
        curW = Math.max(6, curW * p.setbackRatio);
        curD = Math.max(6, curD * p.setbackRatio);
      }
    }

    // 4. Rooftop mechanical penthouse, cooling units, and architectural spire.
    sb.setGroup("tower/crown");
    sb.part(
      "roof_deck",
      chamferedPlate(
        curW - 0.5,
        curD - 0.5,
        0.3,
        Math.max(0.1, p.cornerRadius * 0.4),
        0.04,
        detail,
        {
          z0: zCursor - 0.12,
        },
      ),
      { mat: roofMat, tris: 120 },
    );

    let topZ = zCursor + 0.18;
    if (p.hasPenthouse) {
      const phW = curW * 0.56;
      const phD = curD * 0.52;
      sb.part(
        "mechanical_penthouse",
        roundedBox(phW, phD, p.penthouseHeight, 0.22, bSeg, { z0: topZ }),
        { mat: facadeMat, tris: triCountBox(bSeg) },
      );
      if (ds.showSecondary) {
        // Louver mechanical screen strips on front/back of penthouse.
        const louverProto = sb.temp(
          "penthouse_louver",
          roundedBox(phW * 0.72, 0.14, 0.18, 0.02, 1),
          frameMat,
        );
        const lvPos: Vec3[] = [];
        for (let k = 0; k < 5; k++) {
          const lz = topZ + 1.2 + k * 0.48;
          if (lz < topZ + p.penthouseHeight - 0.6) {
            lvPos.push([0, -phD / 2 - 0.04, lz], [0, phD / 2 + 0.04, lz]);
          }
        }
        sb.inst(louverProto, lvPos, { trisPerInst: triCountBox(1) });
      }
      topZ += p.penthouseHeight;
    }

    if (p.spireHeight > 0.5) {
      const sH = p.spireHeight;
      const baseR = clamp(Math.min(curW, curD) * 0.09, 0.45, 1.8);
      const spireProf: Vec2[] = [
        [0, topZ],
        [baseR * 1.4, topZ],
        [baseR * 1.2, topZ + sH * 0.08],
        [baseR * 0.68, topZ + sH * 0.18],
        [baseR * 0.46, topZ + sH * 0.45],
        [baseR * 0.18, topZ + sH * 0.85],
        [0.06, topZ + sH],
        [0, topZ + sH],
      ];
      sb.part(
        "rooftop_spire",
        `revolve([${spireProf.map(([r, z]) => tuple(r, z)).join(",")}],segs=${ds.radialSegs})` +
          smooth(48),
        {
          mat: mat("stainlessSteel"),
          tris: triCountRevolve(spireProf.length, ds.radialSegs),
        },
      );
      sb.part(
        "spire_beacon",
        ellipsoid(
          0.22,
          0.22,
          0.22,
          Math.max(10, Math.round(ds.radialSegs / 2)),
          8,
          {
            at: [0, 0, topZ + sH + 0.14],
          },
        ),
        { mat: mat("emissiveRed"), tris: triCountSphere(12, 8) },
      );
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 3. Bridge generator (24 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const bridgeTemplate = defineTemplate({
  id: "bridge",
  category: "architecture",
  title: "Architectural Bridge",
  description:
    "Multi-span suspension, cable-stayed, arch, or beam bridge with aerodynamic lofted girder deck, sidewalks, curbs, railings, piers, abutments, cables, and optional deck lamps.",
  keywords: [
    "bridge",
    "overpass",
    "viaduct",
    "suspension bridge",
    "arch bridge",
    "cable stayed",
    "walkway",
  ],
  unit: "m",
  params: {
    style: {
      type: "enum",
      default: "cable_stayed",
      options: ["suspension", "cable_stayed", "arch", "beam"],
      description: "Primary structural bridge system",
    },
    spanLength: {
      type: "number",
      default: 84,
      min: 20,
      max: 180,
      step: 2,
      unit: "m",
      description: "Total clear length of the bridge along X",
    },
    deckWidth: {
      type: "number",
      default: 12.6,
      min: 4,
      max: 28,
      step: 0.4,
      unit: "m",
      description: "Overall bridge deck width along Y",
    },
    deckThickness: {
      type: "number",
      default: 1.45,
      min: 0.5,
      max: 3.4,
      step: 0.1,
      unit: "m",
      description: "Structural box-girder depth",
    },
    deckElevation: {
      type: "number",
      default: 11.5,
      min: 3.5,
      max: 28,
      step: 0.5,
      unit: "m",
      description: "Deck surface height above ground/waterline z=0",
    },
    pierCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 6,
      description: "Number of intermediate concrete piers/pylons",
    },
    pierWidth: {
      type: "number",
      default: 1.5,
      min: 0.7,
      max: 3.2,
      step: 0.1,
      unit: "m",
      description: "Longitudinal thickness of each pier shaft",
    },
    sidewalkWidth: {
      type: "number",
      default: 1.6,
      min: 0.4,
      max: 3.5,
      step: 0.1,
      unit: "m",
      description: "Pedestrian sidewalk width on each side",
    },
    railingHeight: {
      type: "number",
      default: 1.2,
      min: 0.85,
      max: 1.8,
      step: 0.05,
      unit: "m",
      description: "Guardrail / balustrade height",
    },
    postSpacing: {
      type: "number",
      default: 3.0,
      min: 1.5,
      max: 6.0,
      step: 0.2,
      unit: "m",
      description: "Longitudinal spacing between railing posts",
    },
    towerHeight: {
      type: "number",
      default: 28,
      min: 10,
      max: 58,
      step: 1,
      unit: "m",
      description: "Pylon height above deck (suspension / cable-stayed)",
    },
    archRise: {
      type: "number",
      default: 9.2,
      min: 3.0,
      max: 22,
      step: 0.5,
      unit: "m",
      description: "Rise height of the arch rib curve",
    },
    cableCount: {
      type: "integer",
      default: 9,
      min: 3,
      max: 18,
      description: "Stay cables or suspenders per pylon side",
    },
    mainCableRadius: {
      type: "number",
      default: 0.26,
      min: 0.08,
      max: 0.55,
      step: 0.02,
      unit: "m",
      description: "Main suspension cable radius",
    },
    suspenderRadius: {
      type: "number",
      default: 0.065,
      min: 0.025,
      max: 0.16,
      step: 0.005,
      unit: "m",
      description: "Vertical suspender or stay cable radius",
    },
    hasCenterMedian: {
      type: "boolean",
      default: true,
      description: "Include raised Jersey barrier divider down center",
    },
    hasDeckLamps: {
      type: "boolean",
      default: true,
      description: "Place architectural lamp standards along sides",
    },
    hasCrossBracing: {
      type: "boolean",
      default: true,
      description: "Connect twin pylon shafts and arch ribs with struts",
    },
    abutmentLength: {
      type: "number",
      default: 5.5,
      min: 2.0,
      max: 12.0,
      step: 0.5,
      unit: "m",
      description: "Concrete approach abutment length at both ends",
    },
    deckFinish: {
      type: "enum",
      default: "concrete",
      options: ["concrete", "stone", "charcoal", "oak"],
      description: "Girder superstructure PBR finish",
    },
    pierFinish: {
      type: "enum",
      default: "concrete",
      options: ["concrete", "stone", "brick", "charcoal"],
      description: "Pier and abutment PBR finish",
    },
    steelFinish: {
      type: "enum",
      default: "white",
      options: ["white", "charcoal", "bronze", "stone", "black"],
      description: "Pylon / arch steel finish",
    },
    cableFinish: {
      type: "enum",
      default: "alloy",
      options: ["alloy", "stainless", "charcoal", "white"],
      description: "Cable finish",
    },
    railingFinish: {
      type: "enum",
      default: "stainless",
      options: ["stainless", "charcoal", "bronze", "white"],
      description: "Guardrail finish",
    },
  },
  estimateTris: (p, detail) => {
    const ds = getTrisDetail(detail);
    const posts = Math.min(80, Math.round(p.spanLength / p.postSpacing)) * 2;
    const deckTris = triCountLoft(5, ds.radial) + triCountBox(ds.bevel) * 6;
    const pierTris = (p.pierCount + 2) * triCountBox(ds.bevel) * 6;
    const railTris = posts * triCountBox(1) + triCountCyl(ds.radial, 0) * 6;
    const cableTris =
      p.cableCount * 4 * triCountLoft(5, 10) +
      (p.style === "suspension" || p.style === "arch"
        ? triCountLoft(20, ds.radial) * 2
        : 0);
    return deckTris + pierTris + railTris + cableTris + ds.tier * 400;
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Bridge (${p.style}, ${p.spanLength}m span)`,
    );
    const ds = sb.spec;
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const L = p.spanLength;
    const W = p.deckWidth;
    p = {
      ...p,
      deckThickness: Math.min(p.deckThickness, p.deckElevation * 0.38),
      pierWidth: Math.min(p.pierWidth, (L / (p.pierCount + 1)) * 0.48),
      abutmentLength: Math.min(p.abutmentLength, L * 0.12),
      archRise: Math.min(p.archRise, p.deckElevation * 0.81),
      mainCableRadius: Math.min(p.mainCableRadius, W * 0.035),
      towerHeight: Math.min(p.towerHeight, L * 0.58),
    };
    const T = p.deckThickness;
    const Z = p.deckElevation;
    const sw = clamp(p.sidewalkWidth, 0.35, W * 0.28);

    const girderMat =
      p.deckFinish === "oak"
        ? woodMat("oak")
        : p.deckFinish === "charcoal"
          ? mat("concreteDark")
          : mat(p.deckFinish === "stone" ? "stone" : "concrete");
    const pierMat =
      p.pierFinish === "charcoal"
        ? mat("concreteDark")
        : mat(
            p.pierFinish === "stone"
              ? "stone"
              : p.pierFinish === "brick"
                ? "brick"
                : "concrete",
          );
    const steelMat = resolveTrimMat(p.steelFinish);
    const cableMat =
      p.cableFinish === "stainless"
        ? mat("stainlessSteel")
        : p.cableFinish === "charcoal"
          ? mat("anodizedBlack")
          : p.cableFinish === "white"
            ? woodMat("white")
            : mat("forgedAlloy");
    const railMat =
      p.railingFinish === "stainless"
        ? mat("stainlessSteel")
        : resolveTrimMat(p.railingFinish);

    // 1. Aerodynamic chamfered box-girder deck lofted along X with slight camber.
    sb.setGroup("bridge/deck");
    const deckStations = [-0.5, -0.25, 0, 0.25, 0.5].map((u) => {
      const camber = 0.28 * (1 - 4 * u * u);
      return {
        pos: u * L,
        halfWidth: W * 0.5,
        bottom: Z - T + camber,
        top: Z + camber,
        expTop: 0.22,
        expBottom: 0.44,
      };
    });
    sb.part(
      "bridge_girder_deck",
      loftShell(deckStations, Math.max(16, ds.loftSegs), "x"),
      {
        mat: girderMat,
        tris: triCountLoft(5, ds.loftSegs),
      },
    );

    // Dark asphalt roadway slab seated cleanly along deck crown.
    const roadW = Math.max(1.8, W - sw * 2 - 0.3);
    sb.part(
      "asphalt_roadway",
      roundedBox(L - 0.4, roadW, 0.14, 0.02, 1, { at: [0, 0, Z + 0.16] }),
      { mat: mat("asphalt"), tris: triCountBox(1) },
    );

    // Raised concrete sidewalks on both sides.
    for (const s of [-1, 1]) {
      sb.part(
        s < 0 ? "sidewalk_south" : "sidewalk_north",
        roundedBox(L, sw, 0.28, 0.03, bSeg, {
          at: [0, s * (W / 2 - sw / 2), Z + 0.21],
        }),
        { mat: mat("concrete"), tris: triCountBox(bSeg) },
      );
    }

    if (p.hasCenterMedian) {
      sb.part(
        "center_median_barrier",
        roundedBox(L - 1, 0.46, 0.72, 0.08, bSeg, { at: [0, 0, Z + 0.5] }),
        { mat: mat("concrete"), tris: triCountBox(bSeg) },
      );
    }

    // 2. End abutments seated at z = 0.
    sb.setGroup("bridge/abutments");
    for (const s of [-1, 1]) {
      const ax = s * (L / 2 + p.abutmentLength * 0.48);
      let ab = roundedBox(p.abutmentLength, W + 2.4, Z + 0.22, 0.08, bSeg, {
        at: [ax, 0, (Z + 0.22) / 2],
      });
      ab += add(
        roundedBox(p.abutmentLength + 1.2, W + 3.2, 1.1, 0.08, 1, {
          z0: 0,
          at: [ax, 0, 0.55],
        }),
      );
      sb.part(s < 0 ? "abutment_west" : "abutment_east", ab, {
        mat: pierMat,
        tris: triCountBox(bSeg) * 2,
      });
    }

    // 3. Intermediate piers / pylons.
    const effectivePiers =
      p.style === "suspension" || p.style === "cable_stayed"
        ? Math.max(2, Math.min(2, p.pierCount || 2))
        : p.style === "arch"
          ? 0
          : p.pierCount;
    const pierXs: number[] = [];
    if (effectivePiers === 1) {
      pierXs.push(0);
    } else if (effectivePiers === 2) {
      pierXs.push(-L * 0.26, L * 0.26);
    } else if (effectivePiers > 2) {
      for (let i = 0; i < effectivePiers; i++) {
        pierXs.push(-L * 0.34 + (i / (effectivePiers - 1)) * L * 0.68);
      }
    }

    sb.setGroup("bridge/piers");
    pierXs.forEach((px, idx) => {
      // Footing & twin concrete shafts rising to underside of deck.
      sb.part(
        `pier_${idx + 1}_footing`,
        roundedBox(p.pierWidth * 2.2, W + 2.6, 1.4, 0.14, bSeg, {
          z0: 0,
          at: [px, 0, 0.7],
        }),
        { mat: pierMat, tris: triCountBox(bSeg) },
      );
      for (const s of [-1, 1]) {
        const sy = s * (W * 0.42);
        const topShaftZ =
          p.style === "suspension" || p.style === "cable_stayed"
            ? Z + p.towerHeight
            : Z - T * 0.7;
        const shaftPts: Vec3[] = [
          [px, sy, 1.0],
          [px, sy * (p.style === "cable_stayed" ? 0.94 : 1.0), Z],
          [px, sy * (p.style === "cable_stayed" ? 0.72 : 1.0), topShaftZ],
        ];
        if (p.style === "suspension" || p.style === "cable_stayed") {
          const pylonStations = shaftPts.map((pt, k) => ({
            pos: pt[2],
            halfWidth: p.pierWidth * lerp(0.85, 0.56, k / 2),
            bottom: pt[1] - p.pierWidth * lerp(0.7, 0.48, k / 2),
            top: pt[1] + p.pierWidth * lerp(0.7, 0.48, k / 2),
            // axis="z": profile x comes from centerOffset, so place the shaft at its pier x.
            centerOffset: pt[0],
            expTop: 0.32,
            expBottom: 0.32,
          }));
          // Build along Z: swap (halfWidth=X, bottom..top=Y).
          sb.part(
            `pylon_${idx + 1}_shaft_${s < 0 ? "s" : "n"}`,
            loftShell(
              pylonStations,
              Math.max(12, Math.round(ds.loftSegs * 0.75)),
              "z",
            ),
            { mat: steelMat, tris: triCountLoft(3, 12) },
          );
        } else {
          sb.part(
            `pier_${idx + 1}_shaft_${s < 0 ? "s" : "n"}`,
            roundedBox(
              p.pierWidth,
              p.pierWidth * 1.35,
              Z - T * 0.5,
              0.09,
              bSeg,
              {
                at: [px, sy, (Z - T * 0.5) / 2],
              },
            ),
            { mat: pierMat, tris: triCountBox(bSeg) },
          );
        }
      }
      // Crossbeam cap supporting deck.
      sb.part(
        `pier_${idx + 1}_crosshead`,
        roundedBox(p.pierWidth * 1.6, W + 0.8, 1.2, 0.1, bSeg, {
          at: [px, 0, Z - T - 0.38],
        }),
        { mat: pierMat, tris: triCountBox(bSeg) },
      );

      // Pylon portal struts for suspension & cable-stayed styles.
      if (
        p.hasCrossBracing &&
        (p.style === "suspension" || p.style === "cable_stayed")
      ) {
        const struts = p.style === "suspension" ? [0.46, 0.88] : [0.58, 0.9];
        for (let k = 0; k < struts.length; k++) {
          const sz = Z + p.towerHeight * struts[k]!;
          const spanY =
            p.style === "cable_stayed"
              ? W * lerp(0.94, 0.72, struts[k]!)
              : W * 0.88;
          sb.part(
            `pylon_${idx + 1}_strut_${k + 1}`,
            roundedBox(p.pierWidth * 0.95, spanY, 1.25, 0.12, bSeg, {
              at: [px, 0, sz],
            }),
            { mat: steelMat, tris: triCountBox(bSeg) },
          );
        }
      }
    });

    // 4. Style-specific structural system (cables / arch ribs / beam girders).
    sb.setGroup("bridge/structure");
    const cableSegs = Math.max(8, Math.round(ds.radialSegs * 0.5));
    if (p.style === "suspension" && pierXs.length === 2) {
      const pxL = pierXs[0]!;
      const pxR = pierXs[1]!;
      const pylonTop = Z + p.towerHeight - 0.8;
      const steps = Math.max(8, ds.arcSteps);

      for (const s of [-1, 1]) {
        const cy = s * (W * 0.44);
        const pts: Vec3[] = [];
        // Left backstay -> main catenary span -> right backstay.
        for (let i = 0; i <= Math.round(steps / 2); i++) {
          const u = i / Math.round(steps / 2);
          pts.push([
            lerp(-L / 2, pxL, u),
            cy,
            lerp(Z + 1.0, pylonTop, Math.pow(u, 1.15)),
          ]);
        }
        for (let i = 1; i <= steps; i++) {
          const u = i / steps;
          const sag = 4 * u * (1 - u);
          const cz = pylonTop - (pylonTop - (Z + 1.8)) * sag;
          pts.push([lerp(pxL, pxR, u), cy, cz]);
        }
        for (let i = 1; i <= Math.round(steps / 2); i++) {
          const u = i / Math.round(steps / 2);
          pts.push([
            lerp(pxR, L / 2, u),
            cy,
            lerp(pylonTop, Z + 1.0, Math.pow(u, 0.85)),
          ]);
        }
        sb.part(
          `main_cable_${s < 0 ? "south" : "north"}`,
          tubeAlongPath(pts, p.mainCableRadius, {
            radialSegs: cableSegs,
            smoothCurve: true,
            samplesPerSeg: 2,
          }),
          { mat: cableMat, tris: pts.length * cableSegs * 2 },
        );

        // Vertical suspender hangers along center span.
        const suspCount = Math.max(4, p.cableCount);
        let hangers = "";
        for (let i = 1; i <= suspCount; i++) {
          const u = i / (suspCount + 1);
          const hx = lerp(pxL, pxR, u);
          const sag = 4 * u * (1 - u);
          const topH = pylonTop - (pylonTop - (Z + 1.8)) * sag;
          const expr = capsule(
            [hx, cy, Z + 0.15],
            [hx, cy, topH],
            p.suspenderRadius,
            p.suspenderRadius,
            8,
            2,
          );
          hangers = hangers ? hangers + add(expr) : expr;
        }
        sb.part(`suspenders_${s < 0 ? "south" : "north"}`, hangers, {
          mat: cableMat,
          tris: suspCount * triCountLoft(5, 8),
        });
      }
    } else if (p.style === "cable_stayed" && pierXs.length >= 1) {
      pierXs.forEach((px, idx) => {
        for (const s of [-1, 1]) {
          const pyDeck = s * (W * 0.45);
          const stayList: string[] = [];
          const halfSpan = Math.min(L * 0.24, (L / 2 - Math.abs(px)) * 0.95);
          for (let c = 1; c <= p.cableCount; c++) {
            const u = c / p.cableCount;
            const anchorZ = Z + p.towerHeight * lerp(0.36, 0.94, u);
            const anchorY = s * W * lerp(0.42, 0.31, u);
            const deckOffset = halfSpan * lerp(0.22, 1.0, u);
            const cL = capsule(
              [px - deckOffset, pyDeck, Z + 0.2],
              [px, anchorY, anchorZ],
              p.suspenderRadius,
              p.suspenderRadius,
              8,
              2,
            );
            const cR = capsule(
              [px + deckOffset, pyDeck, Z + 0.2],
              [px, anchorY, anchorZ],
              p.suspenderRadius,
              p.suspenderRadius,
              8,
              2,
            );
            stayList.push(cL, cR);
          }
          // One scene-tree part per cable. Boolean-unioning the fan into a single
          // solid fails the strict shifted-tool check when cables graze where
          // they meet at the pylon anchor or deck edge.
          const side = s < 0 ? "s" : "n";
          stayList.forEach((cable, k) => {
            sb.part(`stay_cables_${idx + 1}_${side}_${k + 1}`, cable, {
              mat: cableMat,
              tris: triCountLoft(5, 8),
            });
          });
        }
      });
    } else if (p.style === "arch") {
      const archSteps = Math.max(12, ds.arcSteps);
      const archBaseZ = 0.6;
      const crownZ = Math.max(archBaseZ + p.archRise, Z - T - 0.15);
      for (const s of [-1, 1]) {
        const ay = s * (W * 0.4);
        const pts: Vec3[] = Array.from({ length: archSteps + 1 }, (_, i) => {
          const u = i / archSteps;
          const x = lerp(-L * 0.47, L * 0.47, u);
          const z =
            archBaseZ + (crownZ - archBaseZ) * (1 - Math.pow(2 * u - 1, 2));
          return [x, ay, z] as const;
        });
        sb.part(
          `arch_rib_${s < 0 ? "south" : "north"}`,
          tubeAlongPath(pts, Math.max(0.45, p.mainCableRadius * 2.2), {
            radialSegs: Math.max(12, ds.radialSegs / 2),
            smoothCurve: false,
          }),
          { mat: steelMat, tris: archSteps * 28 },
        );

        // Vertical spandrel columns carrying deck from arch ribs.
        const colN = Math.max(4, Math.min(12, p.cableCount));
        let spCols = "";
        for (let k = 1; k < colN; k++) {
          const u = k / colN;
          const x = lerp(-L * 0.44, L * 0.44, u);
          const zArch =
            archBaseZ + (crownZ - archBaseZ) * (1 - Math.pow(2 * u - 1, 2));
          if (Z - T - zArch > 0.35) {
            const expr = roundedBox(0.42, 0.42, Z - T - zArch + 0.3, 0.04, 1, {
              at: [x, ay, (zArch + Z - T) / 2],
            });
            spCols = spCols ? spCols + add(expr) : expr;
          }
        }
        if (spCols) {
          sb.part(`spandrel_columns_${s < 0 ? "south" : "north"}`, spCols, {
            mat: steelMat,
            tris: colN * triCountBox(1),
          });
        }
      }
      if (p.hasCrossBracing) {
        let struts = "";
        for (let k = 1; k <= 5; k++) {
          const u = k / 6;
          const x = lerp(-L * 0.44, L * 0.44, u);
          const zArch =
            archBaseZ + (crownZ - archBaseZ) * (1 - Math.pow(2 * u - 1, 2));
          const expr = roundedBox(0.45, W * 0.8, 0.45, 0.05, 1, {
            at: [x, 0, zArch],
          });
          struts = struts ? struts + add(expr) : expr;
        }
        sb.part("arch_cross_bracing", struts, {
          mat: steelMat,
          tris: 5 * triCountBox(1),
        });
      }
    } else {
      // Twin deep steel under-deck girders for beam bridge.
      for (const s of [-1, 1]) {
        sb.part(
          `steel_girder_${s < 0 ? "south" : "north"}`,
          roundedBox(L, 0.42, T * 0.9, 0.04, 1, {
            at: [0, s * (W * 0.33), Z - T * 1.1],
          }),
          { mat: steelMat, tris: triCountBox(1) },
        );
      }
    }

    // 5. Perimeter guardrails & instanced posts.
    sb.setGroup("bridge/railings");
    const postCount = Math.max(4, Math.min(48, Math.round(L / p.postSpacing)));
    const postProto = sb.temp(
      "rail_post",
      roundedBox(0.09, 0.09, p.railingHeight, 0.015, 1, { z0: 0 }),
      railMat,
    );
    const postPts: Vec3[] = [];
    for (let i = 0; i <= postCount; i++) {
      const rx = -L / 2 + 0.5 + (i / postCount) * (L - 1);
      postPts.push([rx, -W / 2 + 0.14, Z + 0.34]);
      postPts.push([rx, W / 2 - 0.14, Z + 0.34]);
    }
    sb.inst(postProto, postPts, { trisPerInst: triCountBox(1) });

    for (const s of [-1, 1]) {
      const ry = s * (W / 2 - 0.14);
      sb.part(
        s < 0 ? "handrail_south" : "handrail_north",
        roundedBox(L - 0.4, 0.11, 0.08, 0.02, 1, {
          at: [0, ry, Z + 0.34 + p.railingHeight],
        }) +
          add(
            roundedBox(L - 0.4, 0.06, 0.05, 0.01, 1, {
              at: [0, ry, Z + 0.34 + p.railingHeight * 0.52],
            }),
          ),
        { mat: railMat, tris: triCountBox(1) * 2 },
      );
    }

    // 6. Optional deck street lamps at secondary+ detail.
    if (p.hasDeckLamps && ds.showSecondary) {
      sb.setGroup("bridge/lighting");
      const lampCount = Math.max(2, Math.min(8, Math.round(L / 16)));
      const lampProto = sb.temp(
        "bridge_lamp_post",
        roundedCyl(0.065, 4.6, 0.01, 10, 1, { z0: 0 }) +
          add(roundedBox(0.18, 0.85, 0.12, 0.03, 1, { at: [0, 0.35, 4.6] })),
        mat("castIron"),
      );
      const lampGlowProto = sb.temp(
        "bridge_lamp_glow",
        ellipsoid(0.14, 0.24, 0.08, 10, 6),
        mat("emissiveWarm"),
      );
      const ptsS: Vec3[] = [];
      const glowPts: Vec3[] = [];
      for (let i = 0; i < lampCount; i++) {
        const lx =
          -L * 0.42 + (lampCount === 1 ? 0 : (i / (lampCount - 1)) * L * 0.84);
        ptsS.push([lx, -W / 2 + 0.28, Z + 0.34]);
        glowPts.push([lx, -W / 2 + 0.88, Z + 4.88]);
      }
      sb.inst(lampProto, ptsS, {
        trisPerInst: triCountCyl(10, 1) + triCountBox(1),
      });
      sb.inst(lampGlowProto, glowPts, { trisPerInst: triCountSphere(10, 6) });
    }

    return sb.build();
  },
});

// ---------------------------------------------------------------------------
// 4. Interior Room generator (25 typed, range-clamped parameters)
// ---------------------------------------------------------------------------

const interiorRoomTemplate = defineTemplate({
  id: "interior_room",
  category: "architecture",
  title: "Interior Room Shell",
  description:
    "Cutaway-ready architectural room featuring planked/tiled floor, thick walls, skirting baseboards, crown molding, paneled doorway with handle, framed windows with glass, optional wainscoting, ceiling beams, and lighting.",
  keywords: [
    "room",
    "interior",
    "living room",
    "bedroom",
    "office room",
    "apartment",
    "studio",
    "floorplan",
    "hallway",
  ],
  unit: "m",
  params: {
    width: {
      type: "number",
      default: 5.6,
      min: 2.5,
      max: 14,
      step: 0.2,
      unit: "m",
      description: "Interior clear width along X",
    },
    depth: {
      type: "number",
      default: 4.8,
      min: 2.5,
      max: 14,
      step: 0.2,
      unit: "m",
      description: "Interior clear depth along Y",
    },
    height: {
      type: "number",
      default: 2.85,
      min: 2.2,
      max: 4.8,
      step: 0.05,
      unit: "m",
      description: "Floor-to-ceiling clear height",
    },
    wallThickness: {
      type: "number",
      default: 0.18,
      min: 0.1,
      max: 0.4,
      step: 0.02,
      unit: "m",
      description: "Wall thickness",
    },
    openFront: {
      type: "boolean",
      default: true,
      description: "Leave front (-Y) wall open as diorama cutaway",
    },
    openCeiling: {
      type: "boolean",
      default: true,
      description: "Leave ceiling open for unobstructed preview",
    },
    floorFinish: {
      type: "enum",
      default: "oak",
      options: [
        "oak",
        "walnut",
        "birch",
        "concrete",
        "marble",
        "stone",
        "terracotta",
      ],
      description: "Floor surface PBR finish",
    },
    wallFinish: {
      type: "enum",
      default: "plaster",
      options: [
        "plaster",
        "stucco",
        "brick",
        "concrete",
        "wood_white",
        "stone",
      ],
      description: "Interior wall PBR finish",
    },
    trimFinish: {
      type: "enum",
      default: "white",
      options: ["white", "oak", "walnut", "charcoal", "black"],
      description: "Baseboard, casing, and crown trim finish",
    },
    ceilingFinish: {
      type: "enum",
      default: "plaster",
      options: ["plaster", "wood_white", "oak", "concrete"],
      description: "Ceiling finish",
    },
    skirtingHeight: {
      type: "number",
      default: 0.13,
      min: 0.05,
      max: 0.28,
      step: 0.01,
      unit: "m",
      description: "Baseboard / skirting height",
    },
    skirtingThickness: {
      type: "number",
      default: 0.024,
      min: 0.012,
      max: 0.05,
      step: 0.004,
      unit: "m",
      description: "Baseboard thickness protruding into room",
    },
    hasCrownMolding: {
      type: "boolean",
      default: true,
      description: "Add stepped crown molding cornice near ceiling",
    },
    crownSize: {
      type: "number",
      default: 0.09,
      min: 0.04,
      max: 0.22,
      step: 0.01,
      unit: "m",
      description: "Crown molding height & projection",
    },
    doorWidth: {
      type: "number",
      default: 0.9,
      min: 0.72,
      max: 1.4,
      step: 0.02,
      unit: "m",
      description: "Interior door opening width",
    },
    doorHeight: {
      type: "number",
      default: 2.08,
      min: 1.85,
      max: 2.45,
      step: 0.02,
      unit: "m",
      description: "Interior door opening height",
    },
    doorOffset: {
      type: "number",
      default: -0.18,
      min: -0.35,
      max: 0.35,
      step: 0.02,
      description: "Normalized door position along left wall",
    },
    windowCount: {
      type: "integer",
      default: 2,
      min: 0,
      max: 4,
      description: "Number of windows along rear (+Y) wall",
    },
    windowWidth: {
      type: "number",
      default: 1.3,
      min: 0.6,
      max: 2.6,
      step: 0.05,
      unit: "m",
      description: "Window opening width",
    },
    windowHeight: {
      type: "number",
      default: 1.35,
      min: 0.65,
      max: 2.2,
      step: 0.05,
      unit: "m",
      description: "Window opening height",
    },
    windowSillHeight: {
      type: "number",
      default: 0.88,
      min: 0.4,
      max: 1.35,
      step: 0.02,
      unit: "m",
      description: "Window sill height above floor",
    },
    windowMullions: {
      type: "integer",
      default: 1,
      min: 0,
      max: 3,
      description: "Mullion count per window",
    },
    hasWainscoting: {
      type: "boolean",
      default: true,
      description: "Include chair-rail dado trim around walls",
    },
    hasCeilingBeams: {
      type: "boolean",
      default: false,
      description: "Add exposed oak timber rafters overhead",
    },
    hasLighting: {
      type: "boolean",
      default: true,
      description: "Add pendant ceiling lamp fixture",
    },
  },
  estimateTris: (p, detail) => {
    const ds = getTrisDetail(detail);
    const floorTris =
      triCountBox(ds.bevel) +
      (ds.micro ? Math.round(p.width * 6) * triCountBox(1) : 0);
    const wallTris = 160 + p.windowCount * 80;
    const winTris =
      p.windowCount * (triCountBox(ds.bevel) * (5 + p.windowMullions) + 12);
    const trimTris = triCountBox(1) * 14;
    const lightTris = p.hasLighting
      ? triCountRevolve(10, ds.radial) + triCountCyl(12, 0)
      : 0;
    return (
      floorTris + wallTris + winTris + trimTris + lightTris + ds.tier * 220
    );
  },
  generate: (p, detail) => {
    const sb = new ScriptBuilder(
      "m",
      detail,
      `Interior Room (${p.width}x${p.depth}x${p.height}m)`,
    );
    const ds = sb.spec;
    const bSeg = Math.max(1, Math.min(3, ds.bevelSegs));
    const W = p.width;
    const D = p.depth;
    const H = p.height;
    const T = p.wallThickness;
    const floorT = 0.16;

    const floorMat = resolveFloorMat(p.floorFinish);
    const wallMat = resolveWallMat(p.wallFinish);
    const trimMat = resolveTrimMat(p.trimFinish);
    const ceilingMat =
      p.ceilingFinish === "oak"
        ? woodMat("oak")
        : p.ceilingFinish === "wood_white"
          ? woodMat("white")
          : p.ceilingFinish === "concrete"
            ? mat("concrete")
            : mat("plaster");

    // 1. Floor slab seated at z = 0 (top surface at floorT).
    sb.setGroup("room/floor");
    sb.part(
      "floor_slab",
      roundedBox(W + T * 2, D + T * 2, floorT, 0.015, bSeg, { z0: 0 }),
      { mat: floorMat, tris: triCountBox(bSeg) },
    );
    // Subtle instanced wood-plank bevel grooves at high+ detail.
    if (
      ds.showMicro &&
      (p.floorFinish === "oak" ||
        p.floorFinish === "walnut" ||
        p.floorFinish === "birch")
    ) {
      const plankW = 0.22;
      const plankCount = Math.min(32, Math.floor(W / plankW));
      const stripProto = sb.temp(
        "floor_plank_seam",
        `box(0.008,${fmt(D - 0.04)},0.006)`,
        mat("woodCharred"),
      );
      const pts: Vec3[] = [];
      for (let i = 1; i < plankCount; i++) {
        pts.push([-W / 2 + i * (W / plankCount), 0, floorT + 0.001]);
      }
      sb.inst(stripProto, pts, { trisPerInst: 12 });
    }

    // 2. Plan window openings on rear (+Y) wall and door on left (-X) wall.
    const winW = clamp(
      p.windowWidth,
      0.5,
      (W - 0.6) / Math.max(1.2, p.windowCount + 0.4),
    );
    const winH = clamp(p.windowHeight, 0.6, H - 0.6);
    const sillH = clamp(
      p.windowSillHeight,
      0.35,
      Math.max(0.4, H - winH - 0.25),
    );
    const winXs: number[] = [];
    for (let i = 0; i < p.windowCount; i++) {
      winXs.push(
        p.windowCount === 1
          ? 0
          : -W * 0.32 + (i / (p.windowCount - 1)) * W * 0.64,
      );
    }

    const doorW = clamp(p.doorWidth, 0.72, Math.min(1.4, D * 0.5));
    const doorH = clamp(p.doorHeight, 1.8, H - 0.22);
    const doorY = clamp(
      p.doorOffset * D,
      -(D / 2 - doorW / 2 - 0.22),
      D / 2 - doorW / 2 - 0.22,
    );

    // 3. Thick room walls.
    sb.setGroup("room/walls");
    let backWall = `box(${fmt(W + T * 2)},${fmt(T)},${fmt(H)},at=${tuple(0, D / 2 + T / 2, floorT + H / 2)})`;
    if (winXs.length > 0) {
      backWall += cut(
        `box(${fmt(winW)},${fmt(T + 0.16)},${fmt(winH)})`,
        winXs.map(
          (wx) => [wx, D / 2 + T / 2, floorT + sillH + winH / 2] as const,
        ),
      );
    }
    sb.part("rear_wall", backWall, {
      mat: wallMat,
      tris: 24 + winXs.length * 48,
    });

    let leftWall = `box(${fmt(T)},${fmt(D)},${fmt(H)},at=${tuple(-W / 2 - T / 2, 0, floorT + H / 2)})`;
    leftWall += cut(`box(${fmt(T + 0.16)},${fmt(doorW)},${fmt(doorH)})`, [
      -W / 2 - T / 2,
      doorY,
      floorT + doorH / 2,
    ]);
    sb.part("left_wall", leftWall, { mat: wallMat, tris: 48 });

    sb.part(
      "right_wall",
      `box(${fmt(T)},${fmt(D)},${fmt(H)},at=${tuple(W / 2 + T / 2, 0, floorT + H / 2)})`,
      { mat: wallMat, tris: 12 },
    );

    if (!p.openFront) {
      sb.part(
        "front_wall",
        `box(${fmt(W + T * 2)},${fmt(T)},${fmt(H)},at=${tuple(0, -D / 2 - T / 2, floorT + H / 2)})`,
        { mat: wallMat, tris: 12 },
      );
    }

    // 4. Skirting baseboards, wainscoting chair-rail, and crown molding.
    sb.setGroup("room/trim");
    const skH = p.skirtingHeight;
    const skT = p.skirtingThickness;
    sb.part(
      "skirting_rear",
      roundedBox(W, skT, skH, 0.004, 1, {
        at: [0, D / 2 - skT / 2, floorT + skH / 2],
      }),
      { mat: trimMat, tris: triCountBox(1) },
    );
    sb.part(
      "skirting_right",
      roundedBox(skT, D, skH, 0.004, 1, {
        at: [W / 2 - skT / 2, 0, floorT + skH / 2],
      }),
      { mat: trimMat, tris: triCountBox(1) },
    );
    // Split left-wall skirting around the doorway.
    const leftSeg1 = doorY - doorW / 2 - -D / 2;
    if (leftSeg1 > 0.05) {
      sb.part(
        "skirting_left_front",
        roundedBox(skT, leftSeg1, skH, 0.004, 1, {
          at: [-W / 2 + skT / 2, -D / 2 + leftSeg1 / 2, floorT + skH / 2],
        }),
        { mat: trimMat, tris: triCountBox(1) },
      );
    }
    const leftSeg2 = D / 2 - (doorY + doorW / 2);
    if (leftSeg2 > 0.05) {
      sb.part(
        "skirting_left_rear",
        roundedBox(skT, leftSeg2, skH, 0.004, 1, {
          at: [-W / 2 + skT / 2, D / 2 - leftSeg2 / 2, floorT + skH / 2],
        }),
        { mat: trimMat, tris: triCountBox(1) },
      );
    }

    if (p.hasWainscoting) {
      const dadoZ = floorT + 0.92;
      let dado = roundedBox(W, 0.032, 0.065, 0.008, 1, {
        at: [0, D / 2 - 0.016, dadoZ],
      });
      dado += add(
        roundedBox(0.032, D, 0.065, 0.008, 1, {
          at: [W / 2 - 0.016, 0, dadoZ],
        }),
      );
      sb.part("wainscot_chair_rail", dado, {
        mat: trimMat,
        tris: triCountBox(1) * 2,
      });
    }

    if (p.hasCrownMolding) {
      const cs = p.crownSize;
      const cz = floorT + H - cs / 2;
      const trim = (x: number, y: number, dx: number, dy: number) =>
        sb.part(
          "crown_molding",
          roundedBox(dx, dy, cs, cs * 0.22, bSeg, { at: [x, y, cz] }),
          { mat: trimMat, tris: triCountBox(bSeg) },
        );
      trim(0, (D - cs) / 2, W, cs);
      if (!p.openFront) trim(0, -(D - cs) / 2, W, cs);
      for (const side of [-1, 1])
        trim(
          (side * (W - cs)) / 2,
          p.openFront ? -cs / 2 : 0,
          cs,
          D - (p.openFront ? cs : cs * 2),
        );
    }

    // 5. Door & window assemblies.
    sb.setGroup("room/openings");
    emitDoorAssembly(
      sb,
      "room_door",
      [-W / 2 - T / 2, doorY, floorT],
      "+x",
      doorW,
      doorH,
      T,
      {
        trimMat,
        doorMat: woodMat("oak"),
        thresholdMat: mat("stone"),
        hardwareMat: mat("brass"),
      },
    );
    winXs.forEach((wx, idx) =>
      emitWindowAssembly(
        sb,
        `room_window_${idx + 1}`,
        [wx, D / 2 + T / 2, floorT + sillH + winH / 2],
        "-y",
        winW,
        winH,
        T,
        p.windowMullions,
        {
          trimMat,
          glassMat: resolveGlassMat("clear"),
          lintelMat: trimMat,
          hasShutters: false,
        },
      ),
    );

    // 6. Ceiling, exposed timber beams, and pendant light fixture.
    if (!p.openCeiling) {
      sb.setGroup("room/ceiling");
      sb.part(
        "ceiling_slab",
        `box(${fmt(W + T * 2)},${fmt(D + T * 2)},0.16,at=${tuple(0, 0, floorT + H + 0.08)})`,
        { mat: ceilingMat, tris: 12 },
      );
    }
    if (p.hasCeilingBeams) {
      sb.setGroup("room/ceiling");
      const beamCount = Math.max(2, Math.round(W / 1.4));
      let beams = "";
      for (let i = 0; i < beamCount; i++) {
        const bx = -W * 0.38 + (i / Math.max(1, beamCount - 1)) * W * 0.76;
        const expr = roundedBox(0.14, D, 0.2, 0.015, 1, {
          at: [bx, 0, floorT + H - 0.1],
        });
        beams = beams ? beams + add(expr) : expr;
      }
      sb.part("ceiling_beams", beams, {
        mat: woodMat("oak"),
        tris: beamCount * triCountBox(1),
      });
    }
    if (p.hasLighting) {
      sb.setGroup("room/lighting");
      const dropLen = 0.56;
      const shadeZ = floorT + H - dropLen;
      const shadeProf: Vec2[] = [
        [0.04, shadeZ + 0.18],
        [0.08, shadeZ + 0.14],
        [0.24, shadeZ],
        [0.22, shadeZ],
        [0.07, shadeZ + 0.13],
        [0.03, shadeZ + 0.17],
      ];
      sb.part(
        "pendant_rod",
        roundedCyl(0.012, dropLen - 0.12, 0.002, 12, 1, {
          at: [0, 0, shadeZ + 0.15],
        }) +
          add(
            roundedCyl(0.07, 0.03, 0.006, 16, 1, {
              at: [0, 0, floorT + H - 0.03],
            }),
          ),
        { mat: mat("brass"), tris: triCountCyl(16, 1) * 2 },
      );
      sb.part(
        "pendant_shade",
        `revolve([${shadeProf.map(([r, z]) => tuple(r, z)).join(",")}],segs=${ds.radialSegs})` +
          smooth(48),
        {
          mat: paintMat("#242a32", 0.35, 0.32),
          tris: triCountRevolve(shadeProf.length, ds.radialSegs),
        },
      );
      sb.part(
        "pendant_bulb",
        ellipsoid(
          0.065,
          0.065,
          0.075,
          Math.max(10, Math.round(ds.radialSegs / 2)),
          8,
          {
            at: [0, 0, shadeZ + 0.05],
          },
        ),
        { mat: mat("emissiveWarm"), tris: triCountSphere(12, 8) },
      );
      // Unused import sanity kept tidy.
      void archPoints;
      void tubeAlongPath;
    }

    return sb.build();
  },
});

/** Ordered registry export for architecture templates. */
export const architectureTemplates: readonly TemplateEntry[] = Object.freeze([
  houseTemplate,
  towerTemplate,
  bridgeTemplate,
  interiorRoomTemplate,
]);
