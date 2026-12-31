/**
 * Parametric realism templates for the `aircraft_boats` category.
 *
 * Includes 8 fully-detailed, watertight, multi-material templates in metres:
 *   - fighter_jet      (modern stealth/4.5-gen twin-tail air-superiority fighter)
 *   - airliner         (twin/quad-turbofan commercial airliner)
 *   - propeller_plane  (high/low-wing general-aviation / float / taildragger)
 *   - helicopter       (utility/SAR rotorcraft, skids/wheels, conventional/fenestron)
 *   - speedboat        (deep-V planing sport cruiser with outboards or sterndrive)
 *   - sailboat         (modern offshore sloop/cutter/ketch with billowed lofted sails)
 *   - fishing_boat     (commercial trawler with bulwarks, wheelhouse, gantry, winch)
 *   - cargo_ship       (ocean-going container/bulk vessel with instanced ISO stacks)
 *
 * Coordinate convention across all templates:
 *   +X = nose / bow (forward)
 *   -X = tail / stern (aft)
 *   +Y = port (left)       -> red navigation light
 *   -Y = starboard (right) -> green navigation light
 *   +Z = up                -> lowest resting surface seated at z = 0
 *
 * Every template strictly scales geometric density across
 * `draft -> standard -> high -> ultra -> extreme`, keeps Ultra triangle counts
 * well below MAX_ULTRA_TRIS, keeps scripts well under MAX_SCRIPT_BYTES, uses
 * PBR materials per semantic sub-part, and avoids fragile booleans on high-poly
 * lofts so every emitted solid remains watertight and manifold.
 */
import {
  defineTemplate,
  type Detail,
  type InferParams,
  type TemplateEntry,
} from "./types";
import {
  customMat,
  mat,
  metalMat,
  paintMat,
  woodMat,
  type Rgb,
} from "./materials";
import {
  add,
  capsule,
  chamferedPlate,
  circle2d,
  clamp,
  degToRad,
  ellipsoid,
  getDetailSpec,
  lathe,
  lerp,
  loftRaw,
  loftShell,
  move,
  mulberry32,
  rot,
  roundedBox,
  roundedCyl,
  ScriptBuilder,
  torusRing,
  tubeAlongPath,
  triCountBox,
  triCountLoft,
  triCountRevolve,
  triCountSphere,
  triCountTorus,
  type DetailSpec,
  type LoftStation,
  type ShellStation,
  type Vec2,
  type Vec3,
} from "./polish";

// ---------------------------------------------------------------------------
// Shared aerospace / marine geometry & sub-assembly helpers
// ---------------------------------------------------------------------------

/** Resolve a wing/fin/hull circumferential ring count growing strictly per detail. */
function airfoilSegs(ds: DetailSpec, factor = 1): number {
  const raw = Math.round(ds.loftSegs * factor);
  return Math.round(clamp(raw, 10, 56));
}

/** Resolve a fuselage/hull circumferential ring count growing strictly per detail. */
function hullSegs(ds: DetailSpec, factor = 1): number {
  const raw = Math.round(ds.loftSegs * factor);
  return Math.round(clamp(raw, 12, 64));
}

/** Resolve a small-hardware segment count (bolts, rivets, ribs) capped for budget. */
function smallSegs(ds: DetailSpec, max = 16): number {
  return Math.round(clamp(ds.minorSegs, 6, max));
}

/** Resolve bevel segments capped for high-frequency instanced/repeated hardware. */
function smallBevel(ds: DetailSpec, max = 2): number {
  return Math.min(max, ds.bevelSegs);
}

/**
 * Sample a non-degenerate, blunt-trailing-edge NACA 4-digit cambered airfoil
 * with exact vertex count `count`.
 *
 * Uses half-step cosine phase `(j + 0.5)` so no vertex ever collapses onto the
 * razor trailing/leading edge point, keeping every loft watertight.
 *
 * Winding:
 *   - `winding === "cw"`  for `loftRaw(..., "y")` (maps `(u,-v)` -> CCW XY)
 *   - `winding === "ccw"` for `loftRaw(..., "z")` (maps `(u,v)`  -> CCW XY)
 */
function naca4Profile(opts: {
  readonly chord: number;
  readonly thicknessRatio: number;
  readonly camber?: number;
  readonly camberPos?: number;
  readonly count: number;
  readonly xLE: number;
  readonly zCenter: number;
  readonly twistDeg?: number;
  readonly minThickness?: number;
  readonly winding: "cw" | "ccw";
}): Vec2[] {
  const n = Math.round(clamp(opts.count, 8, 96));
  const c = Math.max(0.04, opts.chord);
  const t = clamp(opts.thicknessRatio, 0.04, 0.35);
  const m = clamp(opts.camber ?? 0, -0.08, 0.12);
  const p = clamp(opts.camberPos ?? 0.4, 0.15, 0.75);
  const minHalfT = Math.max(0.004, (opts.minThickness ?? 0.01) * 0.5);
  const twist = degToRad(opts.twistDeg ?? 0);
  const cosT = Math.cos(twist);
  const sinT = Math.sin(twist);
  const xPivot = opts.xLE - 0.25 * c;
  const zPivot = opts.zCenter;
  const dir = opts.winding === "cw" ? 1 : -1;

  const pts: Vec2[] = [];
  for (let j = 0; j < n; j++) {
    const theta = dir * (j + 0.5) * ((Math.PI * 2) / n);
    const xc = 0.5 * (1 + Math.cos(theta));
    const upper = Math.sin(theta) >= 0;
    const ytRaw =
      5 *
      t *
      c *
      (0.2969 * Math.sqrt(Math.max(1e-5, xc)) -
        0.126 * xc -
        0.3516 * xc * xc +
        0.2843 * xc * xc * xc -
        0.1015 * xc * xc * xc * xc);
    // Keep finite thickness even at trailing edge for manifoldness.
    const yt = Math.max(minHalfT, ytRaw);

    let yc = 0;
    let dyc = 0;
    if (Math.abs(m) > 1e-5) {
      if (xc < p) {
        yc = ((m * c) / (p * p)) * (2 * p * xc - xc * xc);
        dyc = ((2 * m) / (p * p)) * (p - xc);
      } else {
        yc =
          ((m * c) / ((1 - p) * (1 - p))) *
          (1 - 2 * p + 2 * p * xc - xc * xc);
        dyc = ((2 * m) / ((1 - p) * (1 - p))) * (p - xc);
      }
    }
    const ang = Math.atan(dyc);
    const sgn = upper ? 1 : -1;
    const lx = (xc * c - sgn * yt * Math.sin(ang));
    const lz = yc + sgn * yt * Math.cos(ang);

    const wx = opts.xLE - lx;
    const wz = opts.zCenter + lz;
    if (Math.abs(twist) > 1e-5) {
      const dx = wx - xPivot;
      const dz = wz - zPivot;
      // Positive twist = nose up (+Z at leading edge when +X is forward).
      pts.push([xPivot + dx * cosT - dz * sinT, zPivot + dx * sinT + dz * cosT]);
    } else {
      pts.push([wx, wz]);
    }
  }
  return pts;
}

/**
 * Symmetric or cambered lenticular profile for lofted sails with guaranteed
 * positive thickness (`>= minThickness`) so sails are watertight solids.
 */
function sailProfile(opts: {
  readonly chord: number;
  readonly luffX: number;
  readonly luffY: number;
  readonly billowY: number;
  readonly thickness: number;
  readonly trimAngleDeg: number;
  readonly count: number;
}): Vec2[] {
  const n = Math.round(clamp(opts.count, 10, 48));
  const c = Math.max(0.1, opts.chord);
  const halfT = Math.max(0.014, opts.thickness * 0.5);
  const trim = degToRad(opts.trimAngleDeg);
  const cosA = Math.cos(trim);
  const sinA = Math.sin(trim);

  const pts: Vec2[] = [];
  for (let j = 0; j < n; j++) {
    // Negative angle yields CCW order in (x, y) for axis="z" loftRaw.
    const theta = -(j + 0.5) * ((Math.PI * 2) / n);
    const u = 0.5 * (1 + Math.cos(theta)); // 0 at luff (+X), 1 at leech (-X)
    const side = Math.sin(theta) >= 0 ? 1 : -1;
    // Asymmetric aerodynamic draft peaking near 38% chord behind the luff.
    const camberShape = Math.sin(Math.PI * Math.pow(u, 0.78));
    const localX = -u * c;
    const localY = opts.billowY * camberShape + side * halfT * (0.65 + 0.55 * camberShape);
    pts.push([
      opts.luffX + localX * cosA - localY * sinA,
      opts.luffY + localX * sinA + localY * cosA,
    ]);
  }
  return pts;
}

/**
 * Marine hull cross-section in (y, z) ordered CCW so `loftRaw(..., "x")`
 * produces outward-facing normals. Supports sharp deep-V planing bottoms,
 * rounded wineglass sailing sections, and full-bodied cargo box hulls.
 */
function marineHullProfile(opts: {
  readonly halfBeam: number;
  readonly keelZ: number;
  readonly chineZ: number;
  readonly deckZ: number;
  readonly chineRatio?: number;
  readonly bottomFullness?: number;
  readonly topsideFlare?: number;
  readonly deckCamber?: number;
  readonly count: number;
}): Vec2[] {
  const n = Math.round(clamp(opts.count, 12, 64));
  const hb = Math.max(0.02, opts.halfBeam);
  const kz = opts.keelZ;
  const dz = Math.max(kz + 0.04, opts.deckZ);
  const cz = clamp(opts.chineZ, kz + 0.02, dz - 0.02);
  const cr = clamp(opts.chineRatio ?? 0.86, 0.35, 1.0);
  const fullness = clamp(opts.bottomFullness ?? 1.0, 0.15, 2.2);
  const flare = clamp(opts.topsideFlare ?? 0.08, -0.1, 0.45);
  const camber = Math.max(0, opts.deckCamber ?? 0.03 * hb);

  const chineY = hb * cr;
  // Build starboard->port? Wait: CCW in (y, z) goes:
  //   keel (0, kz) -> port (+y) bottom -> port chine -> port gunwale ->
  //   port deck -> crown (0, dz+camber) -> starboard deck -> starboard gunwale ->
  //   starboard chine -> starboard bottom -> back toward keel.
  const pts: Vec2[] = [];
  const bottomPts = Math.max(3, Math.round(n * 0.28));
  const sidePts = Math.max(2, Math.round(n * 0.12));
  const deckPts = Math.max(2, Math.round(n * 0.1));

  // Port bottom (from near keel outward to chine)
  for (let i = 0; i < bottomPts; i++) {
    const t = (i + 0.5) / bottomPts;
    const y = chineY * t;
    // fullness < 1 rounds bilges fuller; fullness == 1 is crisp V; > 1 hollows wineglass.
    const zCurve = Math.pow(t, fullness);
    pts.push([y, lerp(kz, cz, zCurve)]);
  }
  // Port topside (from chine up to gunwale)
  for (let i = 1; i <= sidePts; i++) {
    const t = i / sidePts;
    const y = lerp(chineY, hb, t) + hb * flare * Math.sin(t * Math.PI) * 0.25;
    pts.push([y, lerp(cz, dz, t)]);
  }
  // Port deck (gunwale inward to crown)
  for (let i = 1; i < deckPts; i++) {
    const t = i / deckPts;
    const y = hb * (1 - t);
    pts.push([y, dz + camber * Math.sin(t * Math.PI * 0.5)]);
  }
  // Center deck crown
  pts.push([0, dz + camber]);
  // Starboard deck (crown outward to gunwale)
  for (let i = 1; i < deckPts; i++) {
    const t = i / deckPts;
    const y = -hb * t;
    pts.push([y, dz + camber * Math.cos(t * Math.PI * 0.5)]);
  }
  // Starboard topside (gunwale down to chine)
  for (let i = 0; i < sidePts; i++) {
    const t = i / sidePts;
    const y = -lerp(hb, chineY, t) - hb * flare * Math.sin((1 - t) * Math.PI) * 0.25;
    pts.push([y, lerp(dz, cz, t)]);
  }
  // Starboard bottom (chine back toward keel)
  for (let i = 0; i < bottomPts; i++) {
    const t = 1 - (i + 0.5) / bottomPts;
    const y = -chineY * t;
    const zCurve = Math.pow(t, fullness);
    pts.push([y, lerp(kz, cz, zCurve)]);
  }
  return pts;
}

/** Resample a closed 2D loop cleanly to exact vertex count `target`. */
function resampleLoop(pts: readonly Vec2[], target: number): Vec2[] {
  const m = pts.length;
  const k = Math.max(3, Math.round(target));
  if (m === k) return [...pts];
  const cum: number[] = [0];
  let total = 0;
  for (let i = 0; i < m; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % m]!;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(total);
  }
  if (total < 1e-9) return pts.slice(0, k);
  const out: Vec2[] = [];
  let seg = 0;
  for (let i = 0; i < k; i++) {
    const dist = (i * total) / k;
    while (seg < m - 1 && cum[seg + 1]! < dist) seg++;
    const d0 = cum[seg]!;
    const d1 = cum[seg + 1]!;
    const frac = d1 > d0 ? (dist - d0) / (d1 - d0) : 0;
    const a = pts[seg]!;
    const b = pts[(seg + 1) % m]!;
    out.push([lerp(a[0], b[0], frac), lerp(a[1], b[1], frac)]);
  }
  return out;
}

/**
 * Faceted stealth cross-section in (y, z) ordered CCW for fighter fuselages.
 * Produces crisp radar-deflecting chines, sloped upper flanks, and flat belly.
 */
function chineFuselageProfile(opts: {
  readonly halfWidth: number;
  readonly bottom: number;
  readonly top: number;
  readonly chineZ: number;
  readonly crownWidthRatio?: number;
  readonly chineSharpness?: number;
  readonly count: number;
}): Vec2[] {
  const n = Math.round(clamp(opts.count, 12, 64));
  const hw = Math.max(0.03, opts.halfWidth);
  const bot = opts.bottom;
  const top = Math.max(bot + 0.05, opts.top);
  const cz = clamp(opts.chineZ, bot + 0.015, top - 0.015);
  const crown = hw * clamp(opts.crownWidthRatio ?? 0.34, 0.08, 0.72);
  const hipW = hw * 0.78;
  const bellyW = hw * 0.56;

  // CCW diamond-chine polygon in (y, z):
  const raw: Vec2[] = [
    [0, bot],
    [bellyW, lerp(bot, cz, 0.14)],
    [hw, cz],
    [hipW, lerp(cz, top, 0.58)],
    [crown, lerp(cz, top, 0.92)],
    [0, top],
    [-crown, lerp(cz, top, 0.92)],
    [-hipW, lerp(cz, top, 0.58)],
    [-hw, cz],
    [-bellyW, lerp(bot, cz, 0.14)],
  ];
  // Mild rounding near corners controlled by sharpness (0 = crisp faceted, 1 = soft).
  const softness = clamp(opts.chineSharpness ?? 0.35, 0.05, 0.85);
  const smoothed: Vec2[] = [];
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[(i - 1 + raw.length) % raw.length]!;
    const curr = raw[i]!;
    const next = raw[(i + 1) % raw.length]!;
    // Keep chines (index 2 and 8) sharper than upper/lower hips.
    const localSoft = i === 2 || i === 8 ? softness * 0.35 : softness;
    smoothed.push([
      lerp(curr[0], prev[0], localSoft * 0.25),
      lerp(curr[1], prev[1], localSoft * 0.25),
    ]);
    smoothed.push([
      lerp(curr[0], next[0], localSoft * 0.25),
      lerp(curr[1], next[1], localSoft * 0.25),
    ]);
  }
  return resampleLoop(smoothed, n);
}

/** Build a closed loft along Y (span) from root `y0` to tip `y1` with NACA stations. */
function loftWingHalf(opts: {
  readonly side: -1 | 1;
  readonly yRoot: number;
  readonly yTip: number;
  readonly xRootLE: number;
  readonly zRoot: number;
  readonly rootChord: number;
  readonly tipChord: number;
  readonly sweepBack: number;
  readonly dihedralRise: number;
  readonly thicknessRoot: number;
  readonly thicknessTip?: number;
  readonly camber?: number;
  readonly twistTipDeg?: number;
  readonly stations: number;
  readonly segs: number;
  readonly minThickness?: number;
  readonly curveOffsetFn?: (t: number) => readonly [number, number];
}): string {
  const sCount = Math.max(2, Math.round(opts.stations));
  const segs = airfoilSegs({ loftSegs: opts.segs } as DetailSpec, 1);
  const stations: LoftStation[] = [];
  for (let i = 0; i < sCount; i++) {
    const t = i / (sCount - 1);
    const yAbs = lerp(opts.yRoot, opts.yTip, t);
    const chord = Math.max(0.08, lerp(opts.rootChord, opts.tipChord, t));
    const [dxExtra, dzExtra] = opts.curveOffsetFn
      ? opts.curveOffsetFn(t)
      : [0, 0];
    const xLE = opts.xRootLE - opts.sweepBack * t + dxExtra;
    const zC = opts.zRoot + opts.dihedralRise * t + dzExtra;
    const tRatio = lerp(
      opts.thicknessRoot,
      opts.thicknessTip ?? opts.thicknessRoot * 0.85,
      t,
    );
    const twist = (opts.twistTipDeg ?? 0) * t;
    stations.push({
      pos: opts.side * yAbs,
      profile: naca4Profile({
        chord,
        thicknessRatio: tRatio,
        camber: opts.camber ?? 0.015,
        count: segs,
        xLE,
        zCenter: zC,
        twistDeg: twist,
        minThickness: opts.minThickness ?? 0.02,
        winding: "cw",
      }),
    });
  }
  return loftRaw(stations, "y", { count: segs, smoothAngle: 46 });
}

/** Build a vertical airfoil fin along Z from `z0` to `z1`. */
function loftFinZ(opts: {
  readonly z0: number;
  readonly z1: number;
  readonly xRootLE: number;
  readonly yCenter: number;
  readonly rootChord: number;
  readonly tipChord: number;
  readonly sweepBack: number;
  readonly cantOffsetY?: number;
  readonly thicknessRoot: number;
  readonly thicknessTip?: number;
  readonly stations: number;
  readonly segs: number;
  readonly minThickness?: number;
}): string {
  const sCount = Math.max(2, Math.round(opts.stations));
  const segs = Math.round(clamp(opts.segs, 10, 56));
  const stations: LoftStation[] = [];
  for (let i = 0; i < sCount; i++) {
    const t = i / (sCount - 1);
    const z = lerp(opts.z0, opts.z1, t);
    const chord = Math.max(0.08, lerp(opts.rootChord, opts.tipChord, t));
    const xLE = opts.xRootLE - opts.sweepBack * t;
    const yC = opts.yCenter + (opts.cantOffsetY ?? 0) * t;
    const tRatio = lerp(
      opts.thicknessRoot,
      opts.thicknessTip ?? opts.thicknessRoot * 0.85,
      t,
    );
    const profX = naca4Profile({
      chord,
      thicknessRatio: tRatio,
      camber: 0,
      count: segs,
      xLE,
      zCenter: yC,
      minThickness: opts.minThickness ?? 0.02,
      winding: "ccw",
    });
    stations.push({ pos: z, profile: profX });
  }
  return loftRaw(stations, "z", { count: segs, smoothAngle: 44 });
}

/** Emit a pair of authentic navigation lights (+Y port red, -Y starboard green). */
function emitNavLights(
  b: ScriptBuilder,
  prefix: string,
  x: number,
  yAbs: number,
  z: number,
  radius: number,
  ds: DetailSpec,
  groupName?: string,
): number {
  const segs = smallSegs(ds, 20);
  const rings = Math.max(6, Math.round(segs / 2));
  const r = Math.max(0.025, radius);
  const grp = groupName ? { group: groupName } : {};
  b.part(
    `${prefix}_nav_port_red`,
    ellipsoid(r * 1.4, r, r, segs, rings, { at: [x, yAbs, z] }),
    { mat: mat("emissiveRed"), tris: triCountSphere(segs, rings), ...grp },
  );
  b.part(
    `${prefix}_nav_stbd_green`,
    ellipsoid(r * 1.4, r, r, segs, rings, { at: [x, -yAbs, z] }),
    { mat: mat("emissiveGreen"), tris: triCountSphere(segs, rings), ...grp },
  );
  if (ds.showMicro) {
    const collar = roundedCyl(r * 1.15, r * 0.9, r * 0.15, segs, 1, {
      axis: "x",
      z0: x - r * 1.35,
    });
    b.part(`${prefix}_nav_bezel_p`, collar + move(0, yAbs, z), {
      mat: metalMat("chrome"),
      tris: triCountRevolve(6, segs),
      ...grp,
    });
    b.part(`${prefix}_nav_bezel_s`, collar + move(0, -yAbs, z), {
      mat: metalMat("chrome"),
      tris: triCountRevolve(6, segs),
      ...grp,
    });
    return 2 * triCountSphere(segs, rings) + 2 * triCountRevolve(6, segs);
  }
  return 2 * triCountSphere(segs, rings);
}

/** Emit a sleek aircraft wheel (rubber tire + forged alloy hub + optional bolt ring). */
function emitAircraftWheel(
  b: ScriptBuilder,
  name: string,
  cx: number,
  cy: number,
  cz: number,
  outerR: number,
  width: number,
  ds: DetailSpec,
  groupName: string,
): number {
  const segs = Math.round(clamp(ds.radialSegs * 0.8, 12, 48));
  const rimR = outerR * 0.56;
  const hw = width * 0.5;
  const tireMat = mat("rubber");
  const hubMat = metalMat("alloy");
  let tris = 0;

  // Main tire torus profile paired with flat sidewall fillet disc.
  const minorR = Math.max(outerR * 0.24, width * 0.44);
  const majorR = Math.max(rimR * 0.85, outerR - minorR);
  b.part(
    `${name}_tire`,
    torusRing(majorR, minorR, segs, Math.max(8, Math.round(ds.minorSegs * 0.85)), {
      rot: [90, 0, 0],
      at: [cx, cy, cz],
    }),
    {
      mat: tireMat,
      group: groupName,
      tris: triCountTorus(segs, Math.max(8, Math.round(ds.minorSegs * 0.85))),
    },
  );
  tris += triCountTorus(segs, Math.max(8, Math.round(ds.minorSegs * 0.85)));

  b.part(
    `${name}_hub`,
    roundedCyl(rimR * 1.02, width * 0.82, Math.min(rimR * 0.14, hw * 0.22), segs, 2, {
      axis: "y",
      z0: cy - width * 0.41,
      at: [cx, 0, cz],
    }),
    {
      mat: hubMat,
      group: groupName,
      tris: triCountRevolve(8, segs),
    },
  );
  tris += triCountRevolve(8, segs);

  // Brake disc / axle cap + radial lug bolts at high+ detail.
  if (ds.showMicro) {
    const boltR = Math.max(0.012, rimR * 0.085);
    const boltH = width * 0.16;
    const bSegs = Math.min(10, smallSegs(ds, 10));
    const proto = b.temp(
      `${name}_lug`,
      roundedCyl(boltR, boltH, boltR * 0.2, bSegs, 1, {
        axis: "y",
        z0: -boltH * 0.5,
      }),
      metalMat("chrome"),
    );
    const lugPositions: Vec3[] = [];
    const lugCount = 6;
    const ringR = rimR * 0.6;
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < lugCount; i++) {
        const a = (i * Math.PI * 2) / lugCount;
        lugPositions.push([
          cx + ringR * Math.cos(a),
          cy + side * (width * 0.43),
          cz + ringR * Math.sin(a),
        ]);
      }
    }
    b.inst(proto, lugPositions, { group: groupName, trisPerInst: triCountRevolve(6, bSegs) });
    tris += lugPositions.length * triCountRevolve(6, bSegs);
  }
  return tris;
}

/** Emit a clean stanchion-and-lifeline railing along a 3D polyline. */
function emitRailingRun(
  b: ScriptBuilder,
  name: string,
  points: readonly Vec3[],
  height: number,
  railR: number,
  ds: DetailSpec,
  groupName: string,
  opts?: {
    readonly midRail?: boolean;
    readonly railMat?: string;
    readonly postProtoName?: string;
  },
): number {
  if (points.length < 2) return 0;
  const matClause = opts?.railMat ?? metalMat("stainless");
  const segs = Math.round(clamp(ds.minorSegs, 8, 20));
  const topPts: Vec3[] = points.map(([x, y, z]) => [x, y, z + height]);
  let tris = 0;

  // Stanchion posts via instanced prototype.
  const postR = Math.max(0.012, railR * 0.92);
  const proto = b.temp(
    opts?.postProtoName ?? `${name}_stanchion`,
    roundedCyl(postR, height + 0.02, postR * 0.18, segs, 1, { z0: -0.02 }),
    matClause,
  );
  b.inst(proto, points, { group: groupName, trisPerInst: triCountRevolve(6, segs) });
  tris += points.length * triCountRevolve(6, segs);

  // Top continuous rail tube.
  b.part(
    `${name}_top_rail`,
    tubeAlongPath(topPts, railR, {
      radialSegs: segs,
      smoothCurve: topPts.length >= 3,
      samplesPerSeg: Math.max(2, Math.round(ds.arcSteps / 4)),
    }),
    { mat: matClause, group: groupName, tris: (topPts.length * 4) * segs * 2 },
  );
  tris += topPts.length * 4 * segs * 2;

  // Mid lifeline cable/bar at standard+ detail.
  if ((opts?.midRail ?? true) && ds.showSecondary) {
    const midPts: Vec3[] = points.map(([x, y, z]) => [x, y, z + height * 0.52]);
    const midR = Math.max(0.008, railR * 0.52);
    b.part(
      `${name}_mid_rail`,
      tubeAlongPath(midPts, midR, {
        radialSegs: Math.max(6, segs - 4),
        smoothCurve: midPts.length >= 3,
        samplesPerSeg: Math.max(2, Math.round(ds.arcSteps / 4)),
      }),
      { mat: matClause, group: groupName, tris: midPts.length * 4 * Math.max(6, segs - 4) * 2 },
    );
    tris += midPts.length * 4 * Math.max(6, segs - 4) * 2;
  }

  // Base mounting flanges at high+ detail.
  if (ds.showMicro) {
    const flangeR = postR * 2.2;
    const flangeH = Math.max(0.015, railR * 0.7);
    const fProto = b.temp(
      `${name}_flange`,
      roundedCyl(flangeR, flangeH, flangeH * 0.25, Math.max(6, segs - 2), 1, { z0: -0.005 }),
      matClause,
    );
    b.inst(fProto, points, { group: groupName, trisPerInst: triCountRevolve(6, Math.max(6, segs - 2)) });
    tris += points.length * triCountRevolve(6, Math.max(6, segs - 2));
  }
  return tris;
}

/** Emit a classic marine double-horn cleat oriented along X. */
function emitCleat(
  b: ScriptBuilder,
  name: string,
  positions: readonly Vec3[],
  scaleFactor: number,
  ds: DetailSpec,
  groupName: string,
): number {
  if (positions.length === 0) return 0;
  const s = Math.max(0.08, scaleFactor);
  const bSegs = smallBevel(ds, 2);
  const base = roundedBox(0.32 * s, 0.1 * s, 0.045 * s, 0.012 * s, bSegs, { z0: 0 });
  const horn = roundedBox(0.56 * s, 0.075 * s, 0.055 * s, 0.018 * s, bSegs, { z0: 0.065 * s });
  const neck = roundedBox(0.16 * s, 0.065 * s, 0.065 * s, 0.012 * s, bSegs, { z0: 0.02 * s });
  const proto = b.temp(name, base + add(neck) + add(horn), metalMat("stainless"));
  const perInst = 3 * triCountBox(bSegs);
  b.inst(proto, positions, { group: groupName, trisPerInst: perInst });
  return positions.length * perInst;
}

/** Emit a maritime twin-post bitt bollard pair. */
function emitBollardPair(
  b: ScriptBuilder,
  name: string,
  x: number,
  y: number,
  z: number,
  radius: number,
  height: number,
  ds: DetailSpec,
  groupName: string,
): number {
  const segs = smallSegs(ds, 20);
  const plate = roundedBox(radius * 5.2, radius * 2.8, height * 0.14, radius * 0.25, smallBevel(ds, 2), {
    z0: z,
    at: [x, y, 0],
  });
  b.part(`${name}_plate`, plate, {
    mat: metalMat("iron"),
    group: groupName,
    tris: triCountBox(smallBevel(ds, 2)),
  });
  let tris = triCountBox(smallBevel(ds, 2));
  for (const dir of [-1, 1] as const) {
    const px = x + dir * radius * 1.45;
    b.part(
      `${name}_post_${dir > 0 ? "f" : "a"}`,
      roundedCyl(radius, height, radius * 0.18, segs, 1, { z0: z + height * 0.1, at: [px, y, 0] }),
      { mat: mat("castIron"), group: groupName, tris: triCountRevolve(6, segs) },
    );
    b.part(
      `${name}_cap_${dir > 0 ? "f" : "a"}`,
      roundedCyl(radius * 1.32, height * 0.16, radius * 0.14, segs, 1, { z0: z + height * 0.96, at: [px, y, 0] }),
      { mat: mat("castIron"), group: groupName, tris: triCountRevolve(6, segs) },
    );
    tris += 2 * triCountRevolve(6, segs);
  }
  return tris;
}

/** Emit a safety-orange lifebuoy ring mounted vertically or horizontally. */
function emitLifebuoy(
  b: ScriptBuilder,
  name: string,
  pos: Vec3,
  majorR: number,
  rotDeg: Vec3,
  ds: DetailSpec,
  groupName: string,
): number {
  const segs = Math.round(clamp(ds.radialSegs * 0.65, 12, 32));
  const rings = Math.max(8, Math.round(ds.minorSegs * 0.75));
  const minorR = majorR * 0.24;
  b.part(
    `${name}_ring`,
    torusRing(majorR, minorR, segs, rings, { rot: rotDeg, at: pos }),
    {
      mat: customMat("lifebuoy_orange", [0.95, 0.28, 0.04], 0.04, 0.42),
      group: groupName,
      tris: triCountTorus(segs, rings),
    },
  );
  let tris = triCountTorus(segs, rings);
  if (ds.showSecondary) {
    const bandR = minorR * 1.08;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const dx = majorR * Math.cos(a);
      const dy = majorR * Math.sin(a);
      // Simple reflective tape bead placed in ring's local frame (before rotation).
      const local = roundedCyl(bandR, minorR * 0.55, minorR * 0.1, Math.max(8, Math.round(segs / 2)), 1, {
        axis: "y",
        z0: -minorR * 0.275,
        rot: [0, 0, (a * 180) / Math.PI],
      });
      b.part(
        `${name}_tape_${i}`,
        local + move(dx, dy, 0) + rot(rotDeg[0], rotDeg[1], rotDeg[2]) + move(pos[0], pos[1], pos[2]),
        { mat: mat("plasticGlossWhite"), group: groupName, tris: triCountRevolve(6, Math.max(8, Math.round(segs / 2))) },
      );
      tris += triCountRevolve(6, Math.max(8, Math.round(segs / 2)));
    }
  }
  return tris;
}

/** Resolve tinted glass material matching cockpit/window preset names. */
function canopyGlassMat(kind: "smoke" | "gold" | "clear" | "blue"): string {
  switch (kind) {
    case "gold":
      return customMat("canopy_gold", [0.68, 0.5, 0.14], 0.72, 0.08, { alpha: 0.62 });
    case "blue":
      return customMat("canopy_blue", [0.06, 0.18, 0.34], 0.35, 0.08, { alpha: 0.64 });
    case "clear":
      return mat("glassClear", { alpha: 0.42 });
    case "smoke":
    default:
      return mat("glassSmoke", { alpha: 0.7 });
  }
}

/** Emit a simple bolt/rivet line along X on a surface using `inst()`. */
function emitFastenerLine(
  b: ScriptBuilder,
  name: string,
  positions: readonly Vec3[],
  boltR: number,
  boltH: number,
  axis: "x" | "y" | "z",
  ds: DetailSpec,
  groupName: string,
  matClause?: string,
): number {
  if (positions.length === 0) return 0;
  const segs = Math.min(8, Math.max(6, Math.round(ds.minorSegs * 0.5)));
  const proto = b.temp(
    name,
    roundedCyl(boltR, boltH, boltR * 0.25, segs, 1, { axis, z0: -boltH * 0.5 }),
    matClause ?? metalMat("titanium"),
  );
  b.inst(proto, positions, { group: groupName, trisPerInst: triCountRevolve(6, segs) });
  return positions.length * triCountRevolve(6, segs);
}

/** Emit a raised, chamfered deck/cargo hatch with dogging hinges and corner bolts. */
function emitHatch(
  b: ScriptBuilder,
  name: string,
  cx: number,
  cy: number,
  deckZ: number,
  lx: number,
  wy: number,
  coamingH: number,
  lidT: number,
  ds: DetailSpec,
  groupName: string,
  coamingMat: string,
  lidMat: string,
): number {
  const bSegs = Math.max(1, ds.bevelSegs);
  const cR = Math.min(lx, wy) * 0.08;
  b.part(
    `${name}_coaming`,
    roundedBox(lx, wy, coamingH, cR * 0.45, Math.min(2, bSegs), {
      edges: "vertical",
      z0: deckZ - 0.04,
      at: [cx, cy, 0],
    }),
    { mat: coamingMat, group: groupName, tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    `${name}_lid`,
    chamferedPlate(lx * 1.05, wy * 1.05, lidT, cR, Math.min(lidT * 0.35, 0.06), ds.level, {
      z0: deckZ + coamingH - 0.04,
      at: [cx, cy, 0],
    }),
    { mat: lidMat, group: groupName, tris: triCountBox(bSegs) * 2 },
  );
  let tris = triCountBox(Math.min(2, bSegs)) + triCountBox(bSegs) * 2;

  if (ds.showMicro) {
    const hSegs = smallSegs(ds, 12);
    const hingeR = Math.max(0.025, lidT * 0.42);
    const hLen = Math.min(0.28, lx * 0.16);
    for (const s of [-0.32, 0.32] as const) {
      b.part(
        `${name}_hinge_${s > 0 ? "f" : "a"}`,
        roundedCyl(hingeR, hLen, hingeR * 0.2, hSegs, 1, {
          axis: "x",
          z0: cx + s * lx - hLen * 0.5,
          at: [0, cy + wy * 0.53, deckZ + coamingH - 0.04 + lidT * 0.5],
        }),
        { mat: metalMat("steel"), group: groupName, tris: triCountRevolve(6, hSegs) },
      );
      tris += triCountRevolve(6, hSegs);
    }
    const boltPts: Vec3[] = [];
    for (const sx of [-0.42, 0, 0.42] as const) {
      for (const sy of [-0.42, 0.42] as const) {
        boltPts.push([
          cx + sx * lx,
          cy + sy * wy,
          deckZ + coamingH - 0.04 + lidT + 0.01,
        ]);
      }
    }
    tris += emitFastenerLine(
      b,
      `${name}_bolts`,
      boltPts,
      Math.max(0.018, Math.min(lx, wy) * 0.018),
      0.03,
      "z",
      ds,
      groupName,
      metalMat("steel"),
    );
  }
  return tris;
}

// ===========================================================================
// 1. FIGHTER JET
// ===========================================================================

const fighterJetParams = {
  length: {
    type: "number",
    default: 16.0,
    min: 11.0,
    max: 22.0,
    step: 0.2,
    unit: "m",
    label: "Length",
    description: "Overall airframe length from radome tip to exhaust nozzles.",
  },
  wingspan: {
    type: "number",
    default: 11.4,
    min: 7.5,
    max: 16.0,
    step: 0.2,
    unit: "m",
    label: "Wingspan",
    description: "Tip-to-tip main wingspan.",
  },
  fuselage_width: {
    type: "number",
    default: 3.2,
    min: 2.2,
    max: 4.4,
    step: 0.1,
    unit: "m",
    label: "Fuselage Width",
    description: "Maximum chine-to-chine fuselage width including intake sponsons.",
  },
  fuselage_height: {
    type: "number",
    default: 1.85,
    min: 1.3,
    max: 2.6,
    step: 0.05,
    unit: "m",
    label: "Fuselage Height",
    description: "Central fuselage structural height excluding canopy and tails.",
  },
  wing_sweep: {
    type: "number",
    default: 36,
    min: 22,
    max: 52,
    step: 1,
    unit: "deg",
    label: "Wing Sweep",
    description: "Leading-edge sweep angle of the main wings.",
  },
  wing_taper: {
    type: "number",
    default: 0.28,
    min: 0.18,
    max: 0.55,
    step: 0.02,
    label: "Wing Taper Ratio",
    description: "Tip chord divided by root chord.",
  },
  wing_dihedral: {
    type: "number",
    default: -1,
    min: -6,
    max: 6,
    step: 0.5,
    unit: "deg",
    label: "Wing Dihedral",
    description: "Wing dihedral/anhedral angle from root to tip.",
  },
  tail_cant: {
    type: "number",
    default: 24,
    min: 0,
    max: 38,
    step: 1,
    unit: "deg",
    label: "Tail Cant Angle",
    description: "Outward cant angle for twin vertical stabilizers.",
  },
  twin_tail: {
    type: "boolean",
    default: true,
    label: "Twin Vertical Tail",
    description: "Use twin canted vertical fins instead of a single center fin.",
  },
  engines: {
    type: "enum",
    default: "2",
    options: ["1", "2"] as const,
    label: "Engine Count",
    description: "Number of turbofan afterburner exhaust nozzles.",
  },
  canards: {
    type: "boolean",
    default: false,
    label: "Forward Canards",
    description: "Add steerable forward delta canard foreplanes ahead of the main wing.",
  },
  canopy_tint: {
    type: "enum",
    default: "gold",
    options: ["gold", "smoke", "blue", "clear"] as const,
    label: "Canopy Tint",
    description: "Stealth metallic-gold, smoked, blue, or clear cockpit glazing.",
  },
  ordnance_count: {
    type: "integer",
    default: 4,
    min: 0,
    max: 6,
    step: 2,
    label: "Missiles",
    description: "Total air-to-air missiles mounted on tip rails and wing pylons.",
  },
  drop_tanks: {
    type: "boolean",
    default: false,
    label: "Drop Tanks",
    description: "Mount external streamlined fuel drop tanks under the inner wing pylons.",
  },
  gear_down: {
    type: "boolean",
    default: true,
    label: "Landing Gear Down",
    description: "Extend tricycle landing gear so tires rest on z = 0.",
  },
  afterburner: {
    type: "boolean",
    default: true,
    label: "Afterburner Glow",
    description: "Enable glowing orange-amber afterburner turbine cores.",
  },
  livery: {
    type: "enum",
    default: "gray",
    options: ["gray", "slate", "black", "olive", "sand", "blue"] as const,
    label: "Airframe Livery",
    description: "Primary low-observability tactical coating.",
  },
  accent: {
    type: "enum",
    default: "red",
    options: ["red", "orange", "gold", "silver", "black"] as const,
    label: "Squadron Accent",
    description: "Trim color for intake chevrons, tail tips, and missile bands.",
  },
} as const;

type FighterJetParams = InferParams<typeof fighterJetParams>;

function resolveFighterJet(p: FighterJetParams) {
  const L = p.length;
  const fw = clamp(p.fuselage_width, 2.2, L * 0.28);
  const fh = clamp(p.fuselage_height, 1.3, fw * 0.72);
  const span = clamp(p.wingspan, fw * 2.15, Math.min(16.0, L * 1.15));
  const halfSpan = span * 0.5;
  const yRoot = fw * 0.42;
  const wingHalfLen = Math.max(1.2, halfSpan - yRoot);
  const sweepRad = degToRad(clamp(p.wing_sweep, 22, 52));
  const rootChord = clamp(L * 0.34, 3.2, 7.6);
  const tipChord = Math.max(0.65, rootChord * p.wing_taper);
  const maxSweepBack = Math.max(1.0, L * 0.36);
  const sweepBack = Math.min(maxSweepBack, wingHalfLen * Math.tan(sweepRad));
  const dihedralRise = wingHalfLen * Math.tan(degToRad(p.wing_dihedral));
  const engineCount = p.engines === "2" ? 2 : 1;
  const nozzleY = engineCount === 2 ? clamp(fw * 0.21, 0.46, 0.85) : 0;
  const nozzleR = engineCount === 2
    ? clamp(Math.min(fh * 0.3, nozzleY * 0.84), 0.32, 0.62)
    : clamp(fh * 0.36, 0.44, 0.74);
  const wheelR = clamp(L * 0.025, 0.3, 0.52);
  const noseWheelR = wheelR * 0.74;
  // Centerline vertical reference: keeps tires at z = 0 when gear is down.
  const bellyClearance = p.gear_down ? clamp(fh * 0.68, 0.95, 1.65) : 0.14;
  const zRef = bellyClearance + fh * 0.45;
  const ordCount = Math.floor(clamp(p.ordnance_count, 0, 6) / 2) * 2;
  return {
    L,
    fw,
    fh,
    span,
    halfSpan,
    yRoot,
    wingHalfLen,
    rootChord,
    tipChord,
    sweepBack,
    dihedralRise,
    engineCount,
    nozzleY,
    nozzleR,
    wheelR,
    noseWheelR,
    bellyZ: bellyClearance,
    zRef,
    ordCount,
    tailCantDeg: p.twin_tail ? clamp(p.tail_cant, 0, 38) : 0,
  };
}

function fighterAirframeMat(livery: FighterJetParams["livery"]): string {
  switch (livery) {
    case "slate":
      return customMat("jet_slate", [0.24, 0.27, 0.31], 0.26, 0.56);
    case "black":
      return customMat("jet_stealth_black", [0.09, 0.1, 0.12], 0.28, 0.52);
    case "olive":
      return mat("mattePaintOlive");
    case "sand":
      return mat("mattePaintSand");
    case "blue":
      return customMat("jet_flanker_blue", [0.26, 0.38, 0.48], 0.22, 0.58);
    case "gray":
    default:
      return mat("mattePaintGray");
  }
}

function buildFighterJet(p: FighterJetParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveFighterJet(p);
  const b = new ScriptBuilder("m", detail, "Forgen fighter_jet template");
  const baseMat = fighterAirframeMat(p.livery);
  const accentMat = paintMat(p.accent, 0.22, 0.38, "jet_accent");
  const radomeMat = customMat("radome_composite", [0.16, 0.17, 0.19], 0.14, 0.48);
  const tiMat = metalMat("titanium");
  const darkMetal = metalMat("steel");
  const canopyMat = canopyGlassMat(p.canopy_tint);
  const fSegs = hullSegs(ds, 1.0);
  const wSegs = airfoilSegs(ds, 0.85);
  const rSegs = Math.round(clamp(ds.radialSegs * 0.75, 12, 44));
  const bSegs = Math.max(1, ds.bevelSegs);
  const wStations = Math.max(3, Math.round(ds.loftStations * 0.5));
  let tris = 0;

  const xNose = c.L * 0.5;
  const xTail = -c.L * 0.5 + 0.4;
  const zMid = c.zRef;
  const zBelly = c.bellyZ;

  // --- Fuselage group ---
  b.setGroup("airframe/fuselage");
  const fuseDefs: readonly (readonly [number, number, number, number, number, number])[] = [
    [xTail + 0.1, c.engineCount === 2 ? c.fw * 0.38 : c.fw * 0.24, zMid - c.fh * 0.24, zMid + c.fh * 0.28, zMid - c.fh * 0.04, 0.38],
    [xTail + c.L * 0.12, c.fw * 0.44, zBelly + 0.05, zMid + c.fh * 0.44, zMid - c.fh * 0.04, 0.4],
    [-c.L * 0.18, c.fw * 0.5, zBelly, zMid + c.fh * 0.5, zMid - c.fh * 0.02, 0.34],
    [0, c.fw * 0.5, zBelly, zMid + c.fh * 0.53, zMid - c.fh * 0.02, 0.32],
    [c.L * 0.12, c.fw * 0.46, zBelly + 0.04, zMid + c.fh * 0.52, zMid - c.fh * 0.02, 0.34],
    [c.L * 0.24, c.fw * 0.3, zBelly + c.fh * 0.12, zMid + c.fh * 0.44, zMid + c.fh * 0.04, 0.42],
    [c.L * 0.34, c.fw * 0.18, zMid - c.fh * 0.18, zMid + c.fh * 0.26, zMid + c.fh * 0.02, 0.55],
    [xNose - c.L * 0.1, c.fw * 0.14, zMid - c.fh * 0.14, zMid + c.fh * 0.17, zMid + c.fh * 0.01, 0.65],
  ];
  const fuseStations: LoftStation[] = fuseDefs.map(([x, hw, bot, top, chZ, sharp]) => ({
    pos: x,
    profile: chineFuselageProfile({
      halfWidth: hw,
      bottom: bot,
      top,
      chineZ: chZ,
      chineSharpness: sharp,
      count: fSegs,
    }),
  }));
  b.part("fuselage_body", loftRaw(fuseStations, "x", { count: fSegs, smoothAngle: 42 }), {
    mat: baseMat,
    tris: triCountLoft(fuseStations.length, fSegs),
  });
  tris += triCountLoft(fuseStations.length, fSegs);

  // Dark stealth radar nose radome cone + pitot probe.
  const radomeStations: LoftStation[] = [
    [xNose - c.L * 0.11, c.fw * 0.155, 0.175],
    [xNose - c.L * 0.06, c.fw * 0.11, 0.125],
    [xNose - c.L * 0.02, c.fw * 0.055, 0.06],
    [xNose, 0.028, 0.032],
  ].map(([x, ry, rz]) => ({
    pos: x!,
    profile: circle2d(ry!, fSegs, 0, zMid + c.fh * 0.01).map(
      ([py, pz]) => [py, zMid + c.fh * 0.01 + (pz - (zMid + c.fh * 0.01)) * (rz! / ry!)] as const,
    ),
  }));
  b.part("nose_radome", loftRaw(radomeStations, "x", { count: fSegs, smoothAngle: 52 }), {
    mat: radomeMat,
    tris: triCountLoft(radomeStations.length, fSegs),
  });
  tris += triCountLoft(radomeStations.length, fSegs);

  if (ds.showSecondary) {
    const pitotLen = c.L * 0.055;
    b.part(
      "nose_pitot_boom",
      capsule([xNose - 0.05, 0, zMid + c.fh * 0.01], [xNose + pitotLen, 0, zMid + c.fh * 0.01], 0.026, 0.009, smallSegs(ds, 12), 2),
      { mat: tiMat, tris: triCountLoft(6, smallSegs(ds, 12)) },
    );
    tris += triCountLoft(6, smallSegs(ds, 12));
  }

  // Dorsal spine fairing behind canopy.
  const spineStations: ShellStation[] = [
    { pos: xTail + 0.45, halfWidth: c.fw * 0.08, bottom: zMid + c.fh * 0.16, top: zMid + c.fh * 0.46, expTop: 0.6 },
    { pos: -c.L * 0.06, halfWidth: c.fw * 0.14, bottom: zMid + c.fh * 0.25, top: zMid + c.fh * 0.62, expTop: 0.65 },
    { pos: c.L * 0.07, halfWidth: c.fw * 0.18, bottom: zMid + c.fh * 0.26, top: zMid + c.fh * 0.72, expTop: 0.72 },
  ];
  b.part("dorsal_spine", loftShell(spineStations, Math.max(12, Math.round(fSegs * 0.75)), "x"), {
    mat: baseMat,
    tris: triCountLoft(spineStations.length, Math.max(12, Math.round(fSegs * 0.75))),
  });
  tris += triCountLoft(spineStations.length, Math.max(12, Math.round(fSegs * 0.75)));

  // Twin side supersonic air intakes + dark recessed ducts.
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "port" : "stbd";
    const iy = side * c.fw * 0.34;
    const xIntF = c.L * 0.19;
    const xIntR = -c.L * 0.08;
    const intH = c.fh * 0.56;
    const intW = c.fw * 0.24;
    const intZ = zMid - c.fh * 0.08;
    const intakeOuter = roundedBox(xIntF - xIntR, intW, intH, Math.min(intW, intH) * 0.16, bSegs, {
      edges: "all",
      at: [0.5 * (xIntF + xIntR), iy, intZ],
      rot: [0, 0, side * -1.8],
    });
    b.part(`intake_cowl_${label}`, intakeOuter, {
      mat: baseMat,
      tris: triCountBox(bSegs),
    });
    tris += triCountBox(bSegs);

    // Swept beveled splitter lip face & dark inlet aperture recessed cleanly.
    b.part(
      `intake_duct_${label}`,
      roundedBox(0.18, intW * 0.76, intH * 0.74, 0.05, Math.min(2, bSegs), {
        at: [xIntF - 0.04, iy, intZ],
      }),
      { mat: mat("anodizedBlack"), tris: triCountBox(Math.min(2, bSegs)) },
    );
    tris += triCountBox(Math.min(2, bSegs));

    if (ds.showSecondary) {
      b.part(
        `intake_accent_${label}`,
        roundedBox(0.32, intW * 0.94, intH * 0.1, 0.02, 1, {
          at: [xIntF - 0.22, iy, intZ + intH * 0.44],
        }),
        { mat: accentMat, tris: triCountBox(1) },
      );
      tris += triCountBox(1);
    }
  }

  // --- Cockpit & Canopy group ---
  b.setGroup("airframe/cockpit");
  const xCanF = c.L * 0.29;
  const xCanR = c.L * 0.04;
  const zCanBase = zMid + c.fh * 0.36;
  const canW = c.fw * 0.185;
  const canH = c.fh * 0.56;

  // Cockpit interior tub & seat (visible through translucent canopy!).
  b.part(
    "cockpit_tub",
    roundedBox((xCanF - xCanR) * 0.78, canW * 1.48, canH * 0.28, 0.06, Math.min(2, bSegs), {
      at: [0.5 * (xCanF + xCanR), 0, zCanBase + 0.04],
    }),
    { mat: mat("plasticMatte"), tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "ejection_seat_back",
    roundedBox(0.18, canW * 0.78, canH * 0.58, 0.04, Math.min(2, bSegs), {
      rot: [0, -14, 0],
      at: [xCanR + (xCanF - xCanR) * 0.36, 0, zCanBase + canH * 0.34],
    }),
    { mat: mat("fabricCharcoal"), tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "hud_display",
    roundedBox(0.06, canW * 0.52, canH * 0.22, 0.015, 1, {
      rot: [0, 32, 0],
      at: [xCanF - (xCanF - xCanR) * 0.34, 0, zCanBase + canH * 0.38],
    }),
    { mat: mat("emissiveGreen", { alpha: 0.58 }), tris: triCountBox(1) },
  );
  tris += triCountBox(Math.min(2, bSegs)) * 2 + triCountBox(1);

  // Sculpted bubble canopy loft.
  const canSegs = Math.round(clamp(ds.loftSegs * 0.85, 12, 48));
  const canopyStations: ShellStation[] = [
    { pos: xCanR, halfWidth: canW * 0.82, bottom: zCanBase - 0.06, top: zCanBase + canH * 0.62, expTop: 0.92, expBottom: 0.55 },
    { pos: lerp(xCanR, xCanF, 0.28), halfWidth: canW, bottom: zCanBase - 0.04, top: zCanBase + canH * 0.96, expTop: 0.95, expBottom: 0.55 },
    { pos: lerp(xCanR, xCanF, 0.58), halfWidth: canW * 0.98, bottom: zCanBase - 0.03, top: zCanBase + canH * 1.0, expTop: 0.95, expBottom: 0.55 },
    { pos: lerp(xCanR, xCanF, 0.82), halfWidth: canW * 0.72, bottom: zCanBase - 0.04, top: zCanBase + canH * 0.66, expTop: 0.92, expBottom: 0.55 },
    { pos: xCanF, halfWidth: canW * 0.36, bottom: zCanBase - 0.06, top: zCanBase + canH * 0.22, expTop: 0.88, expBottom: 0.6 },
  ];
  b.part("canopy_glass", loftShell(canopyStations, canSegs, "x", { smoothAngle: 62 }), {
    mat: canopyMat,
    tris: triCountLoft(canopyStations.length, canSegs),
  });
  tris += triCountLoft(canopyStations.length, canSegs);

  // Metallic canopy sill frame & windscreen bow arch.
  if (ds.showSecondary) {
    const bowPts: Vec3[] = [];
    const bowSteps = Math.max(6, Math.round(ds.arcSteps * 0.7));
    for (let i = 0; i <= bowSteps; i++) {
      const a = Math.PI * (i / bowSteps);
      bowPts.push([
        lerp(xCanR, xCanF, 0.66) - 0.14 * Math.sin(a),
        canW * 0.96 * Math.cos(a),
        zCanBase + canH * 0.98 * Math.sin(a) + 0.02,
      ]);
    }
    b.part(
      "canopy_arch_frame",
      tubeAlongPath(bowPts, 0.038, { radialSegs: smallSegs(ds, 16), smoothCurve: false }),
      { mat: darkMetal, tris: bowSteps * 2 * smallSegs(ds, 16) },
    );
    tris += bowSteps * 2 * smallSegs(ds, 16);
  }
  if (ds.showMicro) {
    for (let k = 0; k < 2; k++) {
      b.part(
        `canopy_hinge_${k}`,
        roundedCyl(0.038, 0.2, 0.008, smallSegs(ds, 12), 1, {
          axis: "y",
          z0: (k === 0 ? -1 : 1) * canW * 0.42 - 0.1,
          at: [xCanR + 0.04, 0, zCanBase + canH * 0.56],
        }),
        { mat: tiMat, tris: triCountRevolve(6, smallSegs(ds, 12)) },
      );
      tris += triCountRevolve(6, smallSegs(ds, 12));
    }
  }

  // --- Main Wings, Canards & Control Surfaces ---
  b.setGroup("airframe/wings");
  const xWingLE = c.L * 0.08;
  const zWing = zMid - c.fh * 0.04;
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "port" : "stbd";
    b.part(
      `wing_main_${label}`,
      loftWingHalf({
        side,
        yRoot: c.yRoot * 0.72,
        yTip: c.halfSpan,
        xRootLE: xWingLE,
        zRoot: zWing,
        rootChord: c.rootChord,
        tipChord: c.tipChord,
        sweepBack: c.sweepBack,
        dihedralRise: c.dihedralRise,
        thicknessRoot: 0.068,
        thicknessTip: 0.048,
        camber: 0.01,
        twistTipDeg: -1.5,
        stations: wStations,
        segs: wSegs,
        minThickness: 0.032,
      }),
      { mat: baseMat, tris: triCountLoft(wStations, wSegs) },
    );
    tris += triCountLoft(wStations, wSegs);

    // Flaperon seam strip & hinge fairings.
    if (ds.showSecondary) {
      const yA = c.yRoot * 1.15;
      const yB = c.halfSpan * 0.88;
      const tA = (yA - c.yRoot * 0.72) / (c.halfSpan - c.yRoot * 0.72);
      const tB = (yB - c.yRoot * 0.72) / (c.halfSpan - c.yRoot * 0.72);
      const xA = xWingLE - c.sweepBack * tA - lerp(c.rootChord, c.tipChord, tA) * 0.78;
      const xB = xWingLE - c.sweepBack * tB - lerp(c.rootChord, c.tipChord, tB) * 0.78;
      const zA = zWing + c.dihedralRise * tA + 0.05;
      const zB = zWing + c.dihedralRise * tB + 0.04;
      b.part(
        `wing_flap_seam_${label}`,
        capsule([xA, side * yA, zA], [xB, side * yB, zB], 0.022, 0.016, smallSegs(ds, 10), 2),
        { mat: darkMetal, tris: triCountLoft(6, smallSegs(ds, 10)) },
      );
      tris += triCountLoft(6, smallSegs(ds, 10));
    }
    if (ds.showMicro) {
      for (let h = 0; h < 3; h++) {
        const tf = 0.25 + h * 0.28;
        const yh = side * lerp(c.yRoot, c.halfSpan * 0.88, tf);
        const chordH = lerp(c.rootChord, c.tipChord, tf);
        const xh = xWingLE - c.sweepBack * tf - chordH * 0.82;
        const zh = zWing + c.dihedralRise * tf - chordH * 0.026;
        b.part(
          `wing_hinge_${label}_${h}`,
          roundedBox(0.32, 0.07, 0.08, 0.02, 1, { at: [xh, yh, zh] }),
          { mat: tiMat, tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      }
    }

    // Optional forward delta canards.
    if (p.canards) {
      b.part(
        `canard_${label}`,
        loftWingHalf({
          side,
          yRoot: c.fw * 0.26,
          yTip: c.fw * 0.76,
          xRootLE: c.L * 0.26,
          zRoot: zMid + c.fh * 0.14,
          rootChord: c.L * 0.095,
          tipChord: c.L * 0.032,
          sweepBack: c.L * 0.068,
          dihedralRise: 0.12,
          thicknessRoot: 0.06,
          camber: 0,
          stations: Math.max(2, wStations - 1),
          segs: Math.max(10, Math.round(wSegs * 0.75)),
          minThickness: 0.024,
        }),
        { mat: baseMat, tris: triCountLoft(Math.max(2, wStations - 1), Math.max(10, Math.round(wSegs * 0.75))) },
      );
      tris += triCountLoft(Math.max(2, wStations - 1), Math.max(10, Math.round(wSegs * 0.75)));
    }

    // All-moving horizontal stabilators.
    const xStabLE = xTail + c.L * 0.17;
    b.part(
      `stabilator_${label}`,
      loftWingHalf({
        side,
        yRoot: c.engineCount === 2 ? c.nozzleY + c.nozzleR * 0.75 : c.nozzleR * 0.7,
        yTip: c.halfSpan * 0.56,
        xRootLE: xStabLE,
        zRoot: zMid - c.fh * 0.02,
        rootChord: c.L * 0.155,
        tipChord: c.L * 0.055,
        sweepBack: c.L * 0.115,
        dihedralRise: -0.06,
        thicknessRoot: 0.058,
        camber: 0,
        stations: Math.max(2, wStations - 1),
        segs: Math.max(10, Math.round(wSegs * 0.75)),
        minThickness: 0.026,
      }),
      { mat: baseMat, tris: triCountLoft(Math.max(2, wStations - 1), Math.max(10, Math.round(wSegs * 0.75))) },
    );
    tris += triCountLoft(Math.max(2, wStations - 1), Math.max(10, Math.round(wSegs * 0.75)));
  }

  // Wingtip nav lights & launch rails.
  const xTipLE = xWingLE - c.sweepBack;
  const zTip = zWing + c.dihedralRise;
  tris += emitNavLights(b, "wing", xTipLE - c.tipChord * 0.18, c.halfSpan + 0.06, zTip, 0.055, ds, "airframe/lights");

  // --- Vertical Stabilizers ---
  b.setGroup("airframe/tail");
  const finH = clamp(c.L * 0.175, 1.8, 3.6);
  const finRootC = c.L * 0.175;
  const finTipC = finRootC * 0.36;
  const xFinLE = xTail + c.L * 0.21;
  const zFinBase = zMid + c.fh * 0.22;
  const finSegs = Math.max(10, Math.round(wSegs * 0.8));

  if (p.twin_tail) {
    const cantOffset = finH * Math.tan(degToRad(c.tailCantDeg));
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "port" : "stbd";
      const yFinBase = side * clamp(c.fw * 0.28, 0.65, 1.25);
      b.part(
        `vertical_fin_${label}`,
        loftFinZ({
          z0: zFinBase,
          z1: zFinBase + finH,
          xRootLE: xFinLE,
          yCenter: yFinBase,
          rootChord: finRootC,
          tipChord: finTipC,
          sweepBack: c.L * 0.105,
          cantOffsetY: side * cantOffset,
          thicknessRoot: 0.068,
          thicknessTip: 0.048,
          stations: Math.max(3, wStations - 1),
          segs: finSegs,
          minThickness: 0.032,
        }),
        { mat: baseMat, tris: triCountLoft(Math.max(3, wStations - 1), finSegs) },
      );
      tris += triCountLoft(Math.max(3, wStations - 1), finSegs);

      // Accent tip stripe cap.
      b.part(
        `fin_tip_accent_${label}`,
        loftFinZ({
          z0: zFinBase + finH * 0.86,
          z1: zFinBase + finH + 0.03,
          xRootLE: xFinLE - c.L * 0.105 * 0.86,
          yCenter: yFinBase + side * cantOffset * 0.86,
          rootChord: lerp(finRootC, finTipC, 0.86) * 1.04,
          tipChord: finTipC * 1.04,
          sweepBack: c.L * 0.105 * 0.14,
          cantOffsetY: side * cantOffset * 0.14,
          thicknessRoot: 0.056,
          stations: 2,
          segs: finSegs,
          minThickness: 0.034,
        }),
        { mat: accentMat, tris: triCountLoft(2, finSegs) },
      );
      tris += triCountLoft(2, finSegs);
    }
    b.part(
      "tail_strobe_beacon",
      ellipsoid(0.06, 0.045, 0.065, smallSegs(ds, 14), 8, {
        at: [xFinLE - c.L * 0.105 - finTipC * 0.3, c.fw * 0.28 + cantOffset, zFinBase + finH + 0.055],
      }),
      { mat: mat("emissiveRed"), tris: triCountSphere(smallSegs(ds, 14), 8) },
    );
    tris += triCountSphere(smallSegs(ds, 14), 8);
  } else {
    b.part(
      "vertical_fin_center",
      loftFinZ({
        z0: zFinBase,
        z1: zFinBase + finH * 1.12,
        xRootLE: xFinLE,
        yCenter: 0,
        rootChord: finRootC * 1.08,
        tipChord: finTipC * 1.05,
        sweepBack: c.L * 0.11,
        thicknessRoot: 0.072,
        stations: Math.max(3, wStations - 1),
        segs: finSegs,
        minThickness: 0.036,
      }),
      { mat: baseMat, tris: triCountLoft(Math.max(3, wStations - 1), finSegs) },
    );
    b.part(
      "tail_strobe_beacon",
      ellipsoid(0.06, 0.045, 0.07, smallSegs(ds, 14), 8, {
        at: [xFinLE - c.L * 0.11 - finTipC * 0.3, 0, zFinBase + finH * 1.12 + 0.05],
      }),
      { mat: mat("emissiveRed"), tris: triCountSphere(smallSegs(ds, 14), 8) },
    );
    tris += triCountLoft(Math.max(3, wStations - 1), finSegs) + triCountSphere(smallSegs(ds, 14), 8);
  }

  // --- Vectoring Titanium Exhaust Nozzles & Afterburner Cores ---
  b.setGroup("propulsion/nozzles");
  const nozzleLen = c.L * 0.068;
  const petalCount = ds.tier >= 4 ? 14 : ds.tier >= 2 ? 12 : 8;
  const ys = c.engineCount === 2 ? [-c.nozzleY, c.nozzleY] : [0];
  for (let ei = 0; ei < ys.length; ei++) {
    const ny = ys[ei]!;
    const nz = zMid - c.fh * 0.02;
    const tag = c.engineCount === 2 ? (ny > 0 ? "port" : "stbd") : "center";
    // Outer metallic collar shroud.
    b.part(
      `nozzle_collar_${tag}`,
      roundedCyl(c.nozzleR * 1.06, nozzleLen * 0.55, c.nozzleR * 0.08, rSegs, 2, {
        axis: "x",
        z0: xTail - nozzleLen * 0.35,
        at: [0, ny, nz],
      }),
      { mat: tiMat, tris: triCountRevolve(8, rSegs) },
    );
    tris += triCountRevolve(8, rSegs);

    // Individual turkey-feather nozzle petals arranged radially.
    const petalTilt = p.afterburner ? 8 : -7;
    const petalW = (2 * Math.PI * c.nozzleR * 0.86) / petalCount;
    for (let k = 0; k < petalCount; k++) {
      const ang = (360 * k) / petalCount;
      const rad = degToRad(ang);
      const pr = c.nozzleR * 0.9;
      const py = ny + pr * Math.cos(rad);
      const pz = nz + pr * Math.sin(rad);
      const petal =
        roundedBox(nozzleLen * 0.82, 0.036, petalW * 0.86, 0.01, Math.min(1, bSegs)) +
        rot(0, 0, petalTilt * 0.0) +
        move(-nozzleLen * 0.62, pr, 0) +
        rot(ang, 0, 0) +
        move(xTail, ny, nz);
      // Keep clean outward tilt by using explicit cosine/sine placement.
      void py;
      void pz;
      b.part(`nozzle_petal_${tag}_${k}`, petal, {
        mat: k % 2 === 0 ? darkMetal : tiMat,
        tris: triCountBox(Math.min(1, bSegs)),
      });
      tris += triCountBox(Math.min(1, bSegs));
    }

    // Inner exhaust cone / glowing afterburner flame holder.
    b.part(
      `nozzle_core_${tag}`,
      roundedCyl(c.nozzleR * 0.72, 0.22, 0.04, rSegs, 1, {
        axis: "x",
        z0: xTail - nozzleLen * 0.68,
        at: [0, ny, nz],
      }),
      {
        mat: p.afterburner ? mat("emissiveAfterburner") : mat("anodizedBlack"),
        tris: triCountRevolve(6, rSegs),
      },
    );
    tris += triCountRevolve(6, rSegs);
  }

  // --- Ordnance (wingtip rails, air-to-air missiles, drop tanks) ---
  b.setGroup("ordnance");
  if (c.ordCount > 0) {
    const mSegs = smallSegs(ds, 16);
    const missilePts: { x: number; y: number; z: number; tag: string }[] = [];
    // First pair on wingtip rails.
    for (const side of [-1, 1] as const) {
      missilePts.push({
        x: xTipLE - c.tipChord * 0.45,
        y: side * (c.halfSpan + 0.02),
        z: zTip,
        tag: side > 0 ? "tip_p" : "tip_s",
      });
    }
    // Remaining pairs under main wing pylons.
    const underPairs = Math.max(0, (c.ordCount - 2) / 2);
    for (let u = 0; u < underPairs; u++) {
      const tf = 0.68 - u * 0.24;
      const yAbs = lerp(c.yRoot, c.halfSpan, tf);
      const chordU = lerp(c.rootChord, c.tipChord, tf);
      const xU = xWingLE - c.sweepBack * tf - chordU * 0.36;
      const zU = zWing + c.dihedralRise * tf - 0.32;
      for (const side of [-1, 1] as const) {
        missilePts.push({ x: xU, y: side * yAbs, z: zU, tag: `pylon_${u}_${side > 0 ? "p" : "s"}` });
      }
    }
    for (const mp of missilePts) {
      const mLen = mp.tag.startsWith("tip") ? 2.85 : 3.25;
      const mRad = mp.tag.startsWith("tip") ? 0.068 : 0.095;
      // Rail / pylon mount.
      if (mp.tag.startsWith("pylon")) {
        b.part(
          `pylon_${mp.tag}`,
          roundedBox(1.15, 0.09, 0.28, 0.025, 1, { at: [mp.x + 0.1, mp.y, mp.z + 0.19] }),
          { mat: baseMat, tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      } else {
        b.part(
          `tip_rail_${mp.tag}`,
          roundedBox(1.65, 0.06, 0.09, 0.02, 1, { at: [mp.x - 0.05, mp.y, mp.z] }),
          { mat: darkMetal, tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      }
      const mProf: Vec2[] = [
        [0, -mLen * 0.5],
        [mRad, -mLen * 0.5],
        [mRad, mLen * 0.34],
        [mRad * 0.52, mLen * 0.45],
        [0, mLen * 0.5],
      ];
      b.part(
        `missile_body_${mp.tag}`,
        lathe(mProf, mSegs, { axis: "x", at: [mp.x, mp.y, mp.z - (mp.tag.startsWith("tip") ? 0.0 : 0.04)] }),
        { mat: mat("plasticMatteWhite"), tris: triCountRevolve(mProf.length, mSegs) },
      );
      tris += triCountRevolve(mProf.length, mSegs);

      if (ds.showSecondary) {
        // Missile nose band + cruciform tail fins.
        b.part(
          `missile_band_${mp.tag}`,
          roundedCyl(mRad * 1.05, 0.1, 0.01, mSegs, 1, {
            axis: "x",
            z0: mp.x + mLen * 0.18,
            at: [0, mp.y, mp.z - (mp.tag.startsWith("tip") ? 0.0 : 0.04)],
          }),
          { mat: accentMat, tris: triCountRevolve(6, mSegs) },
        );
        for (const rDeg of [0, 90] as const) {
          b.part(
            `missile_fin_${mp.tag}_${rDeg}`,
            roundedBox(0.32, mRad * 4.4, 0.022, 0.005, 1, {
              rot: [rDeg, 0, 0],
              at: [mp.x - mLen * 0.42, mp.y, mp.z - (mp.tag.startsWith("tip") ? 0.0 : 0.04)],
            }),
            { mat: darkMetal, tris: triCountBox(1) },
          );
          tris += triCountBox(1);
        }
        tris += triCountRevolve(6, mSegs);
      }
    }
  }

  if (p.drop_tanks) {
    const dtSegs = Math.round(clamp(ds.radialSegs * 0.65, 12, 32));
    for (const side of [-1, 1] as const) {
      const ty = side * lerp(c.yRoot, c.halfSpan, 0.28);
      const tx = xWingLE - c.sweepBack * 0.28 - c.rootChord * 0.35;
      const tz = zWing + c.dihedralRise * 0.28 - 0.56;
      const tLen = c.L * 0.28;
      const tR = 0.27;
      const tankProf: Vec2[] = [
        [0, -tLen * 0.5],
        [tR * 0.42, -tLen * 0.36],
        [tR, -tLen * 0.12],
        [tR, tLen * 0.18],
        [tR * 0.55, tLen * 0.38],
        [0, tLen * 0.5],
      ];
      b.part(
        `drop_tank_${side > 0 ? "port" : "stbd"}`,
        lathe(tankProf, dtSegs, { axis: "x", at: [tx, ty, tz] }),
        { mat: baseMat, tris: triCountRevolve(tankProf.length, dtSegs) },
      );
      b.part(
        `drop_tank_pylon_${side > 0 ? "port" : "stbd"}`,
        roundedBox(1.2, 0.12, 0.42, 0.03, 1, { at: [tx + 0.12, ty, tz + 0.36] }),
        { mat: baseMat, tris: triCountBox(1) },
      );
      tris += triCountRevolve(tankProf.length, dtSegs) + triCountBox(1);
    }
  }

  // --- Retractable Tricycle Landing Gear ---
  if (p.gear_down) {
    b.setGroup("landing_gear");
    const noseX = c.L * 0.28;
    const mainX = -c.L * 0.07;
    const mainY = clamp(c.fw * 0.48, 1.35, 2.15);
    const strutSegs = smallSegs(ds, 16);

    // Nose gear strut, dual wheels, bay door & landing light.
    b.part(
      "nose_gear_strut",
      capsule([noseX, 0, zBelly + 0.22], [noseX, 0, c.noseWheelR], 0.065, 0.048, strutSegs, 2),
      { mat: mat("chrome"), tris: triCountLoft(6, strutSegs) },
    );
    tris += triCountLoft(6, strutSegs);
    if (ds.showSecondary) {
      b.part(
        "nose_gear_brace",
        capsule([noseX - 0.55, 0, zBelly + 0.15], [noseX, 0, c.noseWheelR * 1.9], 0.036, 0.03, strutSegs, 2),
        { mat: metalMat("steel"), tris: triCountLoft(6, strutSegs) },
      );
      b.part(
        "nose_gear_door",
        roundedBox(1.25, 0.04, 0.42, 0.015, 1, { at: [noseX - 0.05, 0.24, zBelly - 0.18] }),
        { mat: baseMat, tris: triCountBox(1) },
      );
      tris += triCountLoft(6, strutSegs) + triCountBox(1);
    }
    tris += emitAircraftWheel(b, "nose_wheel_l", noseX, 0.14, c.noseWheelR, c.noseWheelR, c.noseWheelR * 0.48, ds, "landing_gear");
    tris += emitAircraftWheel(b, "nose_wheel_r", noseX, -0.14, c.noseWheelR, c.noseWheelR, c.noseWheelR * 0.48, ds, "landing_gear");

    // Main landing gear legs & wide tires.
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "port" : "stbd";
      const my = side * mainY;
      b.part(
        `main_gear_strut_${label}`,
        capsule([mainX, side * c.fw * 0.28, zBelly + 0.24], [mainX, my, c.wheelR], 0.088, 0.068, strutSegs, 2),
        { mat: mat("chrome"), tris: triCountLoft(6, strutSegs) },
      );
      b.part(
        `main_gear_brace_${label}`,
        capsule([mainX + 0.65, side * c.fw * 0.34, zBelly + 0.16], [mainX, my * 0.85, lerp(c.wheelR, zBelly, 0.4)], 0.044, 0.036, strutSegs, 2),
        { mat: darkMetal, tris: triCountLoft(6, strutSegs) },
      );
      tris += 2 * triCountLoft(6, strutSegs);
      tris += emitAircraftWheel(b, `main_wheel_${label}`, mainX, my, c.wheelR, c.wheelR, c.wheelR * 0.56, ds, "landing_gear");
    }
  }

  // --- Secondary / Hero Surface Details (panel rivets, arresting hook) ---
  if (ds.showSecondary) {
    b.setGroup("airframe/details");
    b.part(
      "arresting_hook",
      capsule([xTail + 1.4, 0, zBelly + 0.1], [xTail - 0.15, 0, zBelly + 0.08], 0.035, 0.025, smallSegs(ds, 10), 2),
      { mat: darkMetal, tris: triCountLoft(6, smallSegs(ds, 10)) },
    );
    tris += triCountLoft(6, smallSegs(ds, 10));
  }
  if (ds.showHero) {
    const rivetPts: Vec3[] = [];
    for (let i = 0; i < 12; i++) {
      const rx = lerp(-c.L * 0.24, c.L * 0.22, i / 11);
      rivetPts.push([rx, c.fw * 0.34, zMid + c.fh * 0.36]);
      rivetPts.push([rx, -c.fw * 0.34, zMid + c.fh * 0.36]);
    }
    tris += emitFastenerLine(b, "skin_rivets", rivetPts, 0.022, 0.02, "z", ds, "airframe/details", tiMat);
  }

  return { script: b.build(), tris };
}

export const fighterJetTemplate = defineTemplate({
  id: "fighter_jet",
  category: "aircraft_boats",
  title: "Fighter Jet",
  description:
    "Modern stealth/4.5-generation fighter jet with chine fuselage, bubble canopy over cockpit interior, swept wings, vectoring titanium nozzles, missiles, and retractable landing gear.",
  keywords: [
    "fighter jet",
    "jet",
    "fighter",
    "stealth jet",
    "supersonic",
    "military plane",
    "warplane",
    "f22",
    "f35",
    "aircraft",
    "plane",
  ],
  unit: "m",
  params: fighterJetParams,
  estimateTris: (params, detail) => buildFighterJet(params, detail).tris,
  generate: (params, detail) => buildFighterJet(params, detail).script,
});

// ===========================================================================
// 2. AIRLINER
// ===========================================================================

const airlinerParams = {
  length: {
    type: "number",
    default: 38.0,
    min: 24.0,
    max: 58.0,
    step: 0.5,
    unit: "m",
    label: "Length",
    description: "Overall fuselage length from radome tip to APU tailcone.",
  },
  wingspan: {
    type: "number",
    default: 36.0,
    min: 22.0,
    max: 54.0,
    step: 0.5,
    unit: "m",
    label: "Wingspan",
    description: "Main wingspan tip to tip.",
  },
  fuselage_diameter: {
    type: "number",
    default: 3.9,
    min: 2.8,
    max: 5.6,
    step: 0.1,
    unit: "m",
    label: "Fuselage Diameter",
    description: "Outer cabin tube diameter.",
  },
  wing_sweep: {
    type: "number",
    default: 28,
    min: 18,
    max: 36,
    step: 1,
    unit: "deg",
    label: "Wing Sweep",
    description: "Quarter-chord/leading-edge sweep angle.",
  },
  wing_dihedral: {
    type: "number",
    default: 5,
    min: 2,
    max: 8,
    step: 0.5,
    unit: "deg",
    label: "Wing Dihedral",
    description: "Upward dihedral angle of the swept wings.",
  },
  wing_taper: {
    type: "number",
    default: 0.28,
    min: 0.22,
    max: 0.48,
    step: 0.02,
    label: "Wing Taper",
    description: "Wingtip chord divided by root chord.",
  },
  winglet_style: {
    type: "enum",
    default: "blended",
    options: ["none", "blended", "split"] as const,
    label: "Winglet Style",
    description: "Wingtip aerodynamic drag-reduction winglet type.",
  },
  engines: {
    type: "enum",
    default: "2",
    options: ["2", "4"] as const,
    label: "Engine Count",
    description: "Number of high-bypass turbofan nacelles (tail mount forces 2).",
  },
  engine_diameter: {
    type: "number",
    default: 2.1,
    min: 1.3,
    max: 3.0,
    step: 0.05,
    unit: "m",
    label: "Engine Diameter",
    description: "Outer turbofan nacelle cowling diameter.",
  },
  engine_mount: {
    type: "enum",
    default: "underwing",
    options: ["underwing", "tail"] as const,
    label: "Engine Mount",
    description: "Classic underwing pylon pods or aft fuselage regional T-tail layout.",
  },
  window_rows: {
    type: "integer",
    default: 20,
    min: 8,
    max: 32,
    step: 1,
    label: "Window Rows",
    description: "Passenger cabin oval window count per side.",
  },
  gear_down: {
    type: "boolean",
    default: true,
    label: "Landing Gear Down",
    description: "Extend nose and bogie main landing gear so tires rest on z = 0.",
  },
  satcom_dome: {
    type: "boolean",
    default: true,
    label: "SATCOM Dome",
    description: "Mount dorsal Ku/Ka-band satellite internet radome hump.",
  },
  flap_fairings: {
    type: "integer",
    default: 3,
    min: 0,
    max: 5,
    step: 1,
    label: "Flap Track Fairings",
    description: "Streamlined flap track actuator canoes beneath each wing.",
  },
  livery_base: {
    type: "enum",
    default: "white",
    options: ["white", "silver", "blue", "gray", "cream"] as const,
    label: "Base Paint",
    description: "Main fuselage clearcoat paint color.",
  },
  cheatline_color: {
    type: "enum",
    default: "blue",
    options: ["blue", "red", "gold", "navy", "green", "orange"] as const,
    label: "Cheatline Color",
    description: "Horizontal airline fuselage stripe color.",
  },
  tail_color: {
    type: "enum",
    default: "navy",
    options: ["navy", "blue", "red", "gold", "green", "black"] as const,
    label: "Tail Fin Color",
    description: "Vertical stabilizer airline livery paint.",
  },
  belly_color: {
    type: "enum",
    default: "silver",
    options: ["silver", "gray", "blue", "white"] as const,
    label: "Belly Fairing Color",
    description: "Wing-to-body belly fairing paint.",
  },
} as const;

type AirlinerParams = InferParams<typeof airlinerParams>;

function resolveAirliner(p: AirlinerParams) {
  const L = p.length;
  const D = clamp(p.fuselage_diameter, 2.8, L * 0.145);
  const R = D * 0.5;
  const span = clamp(p.wingspan, D * 5.2, Math.min(54.0, L * 1.28));
  const halfSpan = span * 0.5;
  const wingHalfLen = Math.max(4.0, halfSpan - R * 0.85);
  const rootChord = clamp(L * 0.165, 3.8, 9.2);
  const tipChord = Math.max(1.1, rootChord * p.wing_taper);
  const sweepBack = Math.min(L * 0.25, wingHalfLen * Math.tan(degToRad(p.wing_sweep)));
  const dihedralRise = wingHalfLen * Math.tan(degToRad(p.wing_dihedral));
  const engCount = p.engine_mount === "tail" ? 2 : p.engines === "4" ? 4 : 2;
  const engD = clamp(p.engine_diameter, 1.3, D * 0.62);
  const engR = engD * 0.5;
  const wheelR = clamp(D * 0.135, 0.42, 0.8);
  // Guarantee ground clearance under underwing turbofans when gear is extended.
  const minClearance = p.engine_mount === "underwing" ? engD + 0.55 : R * 0.55 + 0.6;
  const bellyClearance = p.gear_down ? Math.max(D * 0.52, minClearance) : 0.18;
  const zAxis = bellyClearance + R;
  const wingX = p.engine_mount === "tail" ? -L * 0.01 : L * 0.08;
  return {
    L,
    D,
    R,
    span,
    halfSpan,
    wingHalfLen,
    rootChord,
    tipChord,
    sweepBack,
    dihedralRise,
    engCount,
    engD,
    engR,
    wheelR,
    bellyZ: bellyClearance,
    zAxis,
    wingX,
  };
}

function buildAirliner(p: AirlinerParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveAirliner(p);
  const b = new ScriptBuilder("m", detail, "Forgen airliner template");
  const baseMat = paintMat(p.livery_base, 0.22, 0.24, "airliner_body");
  const cheatMat = paintMat(p.cheatline_color, 0.34, 0.22, "airliner_stripe");
  const tailMat = paintMat(p.tail_color, 0.32, 0.24, "airliner_tail");
  const bellyMat = paintMat(p.belly_color, 0.38, 0.28, "airliner_belly");
  const aluMat = metalMat("alloy");
  const chromeMat = metalMat("chrome");
  const darkMat = mat("anodizedBlack");
  const fSegs = hullSegs(ds, 1.0);
  const wSegs = airfoilSegs(ds, 0.88);
  const rSegs = Math.round(clamp(ds.radialSegs * 0.72, 12, 44));
  const bSegs = Math.max(1, ds.bevelSegs);
  const wStations = Math.max(3, Math.round(ds.loftStations * 0.52));
  let tris = 0;

  const xNose = c.L * 0.5;
  const xTail = -c.L * 0.5;

  // --- Fuselage tube + ogive nose + swept tailcone ---
  b.setGroup("airframe/fuselage");
  const fuseProf: Vec2[] = [
    [0, xTail],
    [c.R * 0.14, xTail + 0.35],
    [c.R * 0.38, xTail + c.L * 0.08],
    [c.R * 0.72, xTail + c.L * 0.18],
    [c.R, xTail + c.L * 0.27],
    [c.R, xNose - c.L * 0.18],
    [c.R * 0.92, xNose - c.L * 0.12],
    [c.R * 0.68, xNose - c.L * 0.068],
    [c.R * 0.36, xNose - c.L * 0.025],
    [0, xNose],
  ];
  b.part(
    "fuselage_body",
    lathe(fuseProf, fSegs, { axis: "x", at: [0, 0, c.zAxis], smoothAngle: 56 }),
    { mat: baseMat, tris: triCountRevolve(fuseProf.length, fSegs) },
  );
  tris += triCountRevolve(fuseProf.length, fSegs);

  // Tailcone APU exhaust nozzle + weather radome nose cap seam.
  b.part(
    "nose_radome_cap",
    lathe(
      [
        [0, xNose - c.L * 0.042],
        [c.R * 0.52, xNose - c.L * 0.042],
        [c.R * 0.35, xNose - c.L * 0.024],
        [0, xNose + 0.04],
      ],
      fSegs,
      { axis: "x", at: [0, 0, c.zAxis] },
    ),
    { mat: baseMat, tris: triCountRevolve(4, fSegs) },
  );
  b.part(
    "apu_exhaust",
    roundedCyl(c.R * 0.11, 0.55, 0.03, smallSegs(ds, 16), 1, {
      axis: "x",
      z0: xTail - 0.18,
      at: [0, 0, c.zAxis + 0.08],
    }),
    { mat: metalMat("titanium"), tris: triCountRevolve(6, smallSegs(ds, 16)) },
  );
  tris += triCountRevolve(4, fSegs) + triCountRevolve(6, smallSegs(ds, 16));

  // Airline cheatline stripe band along fuselage sides.
  for (const side of [-1, 1] as const) {
    b.part(
      `cheatline_${side > 0 ? "port" : "stbd"}`,
      roundedBox(c.L * 0.62, 0.07, c.R * 0.14, 0.02, 1, {
        at: [c.L * 0.01, side * (c.R - 0.015), c.zAxis - c.R * 0.18],
      }),
      { mat: cheatMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }

  // Wing-to-body aerodynamic belly fairing.
  const bellyStations: ShellStation[] = [
    { pos: c.wingX - c.rootChord * 1.15, halfWidth: c.R * 0.72, bottom: c.bellyZ + 0.06, top: c.zAxis - c.R * 0.36, expBottom: 0.52 },
    { pos: c.wingX - c.rootChord * 0.4, halfWidth: c.R * 1.12, bottom: c.bellyZ - 0.12, top: c.zAxis - c.R * 0.16, expBottom: 0.48 },
    { pos: c.wingX + c.rootChord * 0.16, halfWidth: c.R * 1.1, bottom: c.bellyZ - 0.1, top: c.zAxis - c.R * 0.18, expBottom: 0.48 },
    { pos: c.wingX + c.rootChord * 0.7, halfWidth: c.R * 0.66, bottom: c.bellyZ + 0.08, top: c.zAxis - c.R * 0.4, expBottom: 0.52 },
  ];
  b.part(
    "belly_fairing",
    loftShell(bellyStations, Math.max(12, Math.round(fSegs * 0.75)), "x", { smoothAngle: 50 }),
    { mat: bellyMat, tris: triCountLoft(bellyStations.length, Math.max(12, Math.round(fSegs * 0.75))) },
  );
  tris += triCountLoft(bellyStations.length, Math.max(12, Math.round(fSegs * 0.75)));

  // Cockpit wrap-around multi-pane windshield.
  b.setGroup("airframe/windows");
  const xCockpit = xNose - c.L * 0.115;
  const zCockpit = c.zAxis + c.R * 0.42;
  const paneAngles = [-56, -28, 0, 28, 56] as const;
  for (let i = 0; i < paneAngles.length; i++) {
    const a = degToRad(paneAngles[i]!);
    const wy = c.R * 0.78 * Math.sin(a);
    const wx = xCockpit + Math.cos(a) * c.L * 0.032;
    b.part(
      `cockpit_pane_${i}`,
      roundedBox(0.18, c.R * 0.34, c.R * 0.28, 0.03, 1, {
        rot: [0, -26, paneAngles[i]!],
        at: [wx, wy, zCockpit],
      }),
      { mat: mat("glassSmoke", { alpha: 0.88 }), tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }

  // Passenger cabin windows via shared instanced prototypes (port & starboard).
  const winPositionsP: Vec3[] = [];
  const winPositionsS: Vec3[] = [];
  const xWinStart = xTail + c.L * 0.29;
  const xWinEnd = xNose - c.L * 0.21;
  const rowCount = clamp(p.window_rows, 8, 32);
  for (let i = 0; i < rowCount; i++) {
    const wx = lerp(xWinStart, xWinEnd, rowCount > 1 ? i / (rowCount - 1) : 0.5);
    winPositionsP.push([wx, c.R * 0.99, c.zAxis + c.R * 0.12]);
    winPositionsS.push([wx, -c.R * 0.99, c.zAxis + c.R * 0.12]);
  }
  const winProto = b.temp(
    "cabin_window",
    roundedBox(Math.min(0.32, (xWinEnd - xWinStart) / (rowCount * 2.1)), 0.08, 0.42, 0.09, Math.min(2, bSegs)),
    mat("glassSmoke", { alpha: 0.88 }),
  );
  b.inst(winProto, [...winPositionsP, ...winPositionsS], {
    group: "airframe/windows",
    trisPerInst: triCountBox(Math.min(2, bSegs)),
  });
  tris += (winPositionsP.length + winPositionsS.length) * triCountBox(Math.min(2, bSegs));

  // Boarding door outlines + SATCOM dome at secondary+.
  if (ds.showSecondary) {
    for (const dx of [xWinEnd + c.L * 0.025, xWinStart - c.L * 0.02] as const) {
      for (const side of [-1, 1] as const) {
        b.part(
          `door_frame_${dx > 0 ? "f" : "a"}_${side > 0 ? "p" : "s"}`,
          roundedBox(1.02, 0.06, 1.88, 0.16, 1, {
            at: [dx, side * (c.R - 0.02), c.zAxis + 0.08],
          }),
          { mat: aluMat, tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      }
    }
    if (p.satcom_dome) {
      b.part(
        "satcom_radome",
        ellipsoid(1.55, 0.56, 0.34, smallSegs(ds, 20), 10, {
          at: [c.L * 0.04, 0, c.zAxis + c.R + 0.06],
        }),
        { mat: mat("plasticMatteWhite"), tris: triCountSphere(smallSegs(ds, 20), 10) },
      );
      tris += triCountSphere(smallSegs(ds, 20), 10);
    }
    b.part(
      "vhf_blade_antenna",
      roundedBox(0.55, 0.05, 0.38, 0.015, 1, { at: [c.L * 0.24, 0, c.zAxis + c.R + 0.16] }),
      { mat: baseMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }

  // --- Main Supercritical Wings, Winglets & Flap Track Fairings ---
  b.setGroup("airframe/wings");
  const zWingRoot = c.bellyZ + 0.42;
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "port" : "stbd";
    b.part(
      `wing_main_${label}`,
      loftWingHalf({
        side,
        yRoot: c.R * 0.65,
        yTip: c.halfSpan,
        xRootLE: c.wingX,
        zRoot: zWingRoot,
        rootChord: c.rootChord,
        tipChord: c.tipChord,
        sweepBack: c.sweepBack,
        dihedralRise: c.dihedralRise,
        thicknessRoot: 0.125,
        thicknessTip: 0.088,
        camber: 0.022,
        twistTipDeg: -2.5,
        stations: wStations,
        segs: wSegs,
        minThickness: 0.055,
      }),
      { mat: baseMat, tris: triCountLoft(wStations, wSegs) },
    );
    tris += triCountLoft(wStations, wSegs);

    // Optional blended or split-scimitar winglet.
    const xTipLE = c.wingX - c.sweepBack;
    const zTip = zWingRoot + c.dihedralRise;
    if (p.winglet_style !== "none") {
      const wlH = c.tipChord * 1.48;
      b.part(
        `winglet_up_${label}`,
        loftFinZ({
          z0: zTip - 0.02,
          z1: zTip + wlH,
          xRootLE: xTipLE,
          yCenter: side * c.halfSpan,
          rootChord: c.tipChord * 0.96,
          tipChord: c.tipChord * 0.34,
          sweepBack: c.tipChord * 0.82,
          cantOffsetY: side * wlH * 0.24,
          thicknessRoot: 0.075,
          stations: 3,
          segs: Math.max(10, Math.round(wSegs * 0.72)),
          minThickness: 0.04,
        }),
        { mat: tailMat, tris: triCountLoft(3, Math.max(10, Math.round(wSegs * 0.72))) },
      );
      tris += triCountLoft(3, Math.max(10, Math.round(wSegs * 0.72)));
      if (p.winglet_style === "split") {
        b.part(
          `winglet_down_${label}`,
          loftFinZ({
            z0: zTip - wlH * 0.56,
            z1: zTip + 0.02,
            xRootLE: xTipLE - c.tipChord * 0.36,
            yCenter: side * (c.halfSpan + wlH * 0.14),
            rootChord: c.tipChord * 0.26,
            tipChord: c.tipChord * 0.72,
            sweepBack: -c.tipChord * 0.32,
            cantOffsetY: -side * wlH * 0.14,
            thicknessRoot: 0.068,
            stations: 2,
            segs: Math.max(10, Math.round(wSegs * 0.68)),
            minThickness: 0.036,
          }),
          { mat: tailMat, tris: triCountLoft(2, Math.max(10, Math.round(wSegs * 0.68))) },
        );
        tris += triCountLoft(2, Math.max(10, Math.round(wSegs * 0.68)));
      }
    }

    // Flap track actuator fairings underneath wing trailing edge.
    const fc = clamp(p.flap_fairings, 0, 5);
    if (fc > 0 && ds.showSecondary) {
      for (let f = 0; f < fc; f++) {
        const tf = lerp(0.18, 0.72, fc > 1 ? f / (fc - 1) : 0.4);
        const fy = side * lerp(c.R * 0.85, c.halfSpan, tf);
        const ch = lerp(c.rootChord, c.tipChord, tf);
        const fx = c.wingX - c.sweepBack * tf - ch * 0.84;
        const fz = zWingRoot + c.dihedralRise * tf - ch * 0.075;
        b.part(
          `flap_fairing_${label}_${f}`,
          ellipsoid(ch * 0.22, ch * 0.032, ch * 0.045, smallSegs(ds, 16), 8, { at: [fx, fy, fz] }),
          { mat: bellyMat, tris: triCountSphere(smallSegs(ds, 16), 8) },
        );
        tris += triCountSphere(smallSegs(ds, 16), 8);
      }
    }
  }
  tris += emitNavLights(
    b,
    "airliner_tip",
    c.wingX - c.sweepBack - c.tipChord * 0.24,
    c.halfSpan + 0.08,
    zWingRoot + c.dihedralRise,
    0.1,
    ds,
    "airframe/lights",
  );

  // --- Turbofan Engine Nacelles (chrome lip + dark duct + spinner + fan blades!) ---
  b.setGroup("propulsion/engines");
  const engPlacements: { x: number; y: number; z: number; tag: string; side: -1 | 1; tailMount: boolean }[] = [];
  if (p.engine_mount === "tail") {
    for (const side of [-1, 1] as const) {
      engPlacements.push({
        x: xTail + c.L * 0.22,
        y: side * (c.R + c.engR * 1.15),
        z: c.zAxis + c.R * 0.26,
        tag: side > 0 ? "tail_p" : "tail_s",
        side,
        tailMount: true,
      });
    }
  } else {
    const fracs = c.engCount === 4 ? [0.3, 0.56] : [0.34];
    for (let fi = 0; fi < fracs.length; fi++) {
      const tf = fracs[fi]!;
      const ch = lerp(c.rootChord, c.tipChord, tf);
      const wy = lerp(c.R * 0.72, c.halfSpan, tf);
      const wx = c.wingX - c.sweepBack * tf + ch * 0.24;
      const wz = zWingRoot + c.dihedralRise * tf - c.engR * 1.16 - 0.14;
      for (const side of [-1, 1] as const) {
        engPlacements.push({
          x: wx,
          y: side * wy,
          z: wz,
          tag: `${fi}_${side > 0 ? "p" : "s"}`,
          side,
          tailMount: false,
        });
      }
    }
  }

  for (const ep of engPlacements) {
    const eLen = c.engD * 1.85;
    // Aerodynamic engine pylon.
    if (ep.tailMount) {
      b.part(
        `pylon_${ep.tag}`,
        roundedBox(eLen * 0.62, c.engR * 1.15, 0.28, 0.05, 1, {
          at: [ep.x - 0.1, ep.y - ep.side * c.engR * 0.92, ep.z],
        }),
        { mat: baseMat, tris: triCountBox(1) },
      );
    } else {
      b.part(
        `pylon_${ep.tag}`,
        roundedBox(eLen * 0.72, c.engR * 0.28, c.engR * 0.95, 0.06, 1, {
          at: [ep.x - eLen * 0.22, ep.y, ep.z + c.engR * 0.95],
        }),
        { mat: bellyMat, tris: triCountBox(1) },
      );
    }
    tris += triCountBox(1);

    // Outer nacelle cowling barrel (revolved closed profile).
    const cowlProf: Vec2[] = [
      [0, -eLen * 0.56],
      [c.engR * 0.42, -eLen * 0.56],
      [c.engR * 0.84, -eLen * 0.34],
      [c.engR * 1.0, -eLen * 0.06],
      [c.engR * 0.99, eLen * 0.28],
      [c.engR * 0.92, eLen * 0.46],
      [0, eLen * 0.46],
    ];
    b.part(
      `nacelle_${ep.tag}`,
      lathe(cowlProf, rSegs, { axis: "x", at: [ep.x, ep.y, ep.z] }),
      { mat: baseMat, tris: triCountRevolve(cowlProf.length, rSegs) },
    );
    tris += triCountRevolve(cowlProf.length, rSegs);

    // Chrome intake lip torus framing dark recessed fan face.
    const lipMinor = c.engR * 0.125;
    b.part(
      `intake_lip_${ep.tag}`,
      torusRing(c.engR * 0.85, lipMinor, rSegs, Math.max(8, Math.round(ds.minorSegs * 0.75)), {
        rot: [0, 90, 0],
        at: [ep.x + eLen * 0.43, ep.y, ep.z],
      }),
      {
        mat: chromeMat,
        tris: triCountTorus(rSegs, Math.max(8, Math.round(ds.minorSegs * 0.75))),
      },
    );
    b.part(
      `fan_duct_back_${ep.tag}`,
      roundedCyl(c.engR * 0.8, 0.14, 0.02, rSegs, 1, {
        axis: "x",
        z0: ep.x + eLen * 0.36,
        at: [0, ep.y, ep.z],
      }),
      { mat: darkMat, tris: triCountRevolve(6, rSegs) },
    );
    // Conical spinner hub inside lip.
    b.part(
      `fan_spinner_${ep.tag}`,
      lathe(
        [
          [0, 0],
          [c.engR * 0.22, 0],
          [c.engR * 0.12, c.engR * 0.28],
          [0, c.engR * 0.36],
        ],
        Math.max(10, Math.round(rSegs * 0.65)),
        { axis: "x", at: [ep.x + eLen * 0.38, ep.y, ep.z] },
      ),
      { mat: aluMat, tris: triCountRevolve(4, Math.max(10, Math.round(rSegs * 0.65))) },
    );
    tris +=
      triCountTorus(rSegs, Math.max(8, Math.round(ds.minorSegs * 0.75))) +
      triCountRevolve(6, rSegs) +
      triCountRevolve(4, Math.max(10, Math.round(rSegs * 0.65)));

    // Individual sculpted turbofan blades visible inside chrome intake lip!
    if (ds.showSecondary) {
      const fanBlades = ds.tier >= 4 ? 14 : 10;
      for (let k = 0; k < fanBlades; k++) {
        const ang = (360 * k) / fanBlades;
        b.part(
          `fan_blade_${ep.tag}_${k}`,
          roundedBox(0.06, c.engR * 0.62, c.engR * 0.14, 0.015, 1, {
            rot: [28, 0, 0],
          }) +
            move(0, c.engR * 0.44, 0) +
            rot(ang, 0, 0) +
            move(ep.x + eLen * 0.47, ep.y, ep.z),
          { mat: metalMat("titanium"), tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      }
    }

    // Core titanium exhaust plug cone aft.
    b.part(
      `exhaust_plug_${ep.tag}`,
      lathe(
        [
          [0, -eLen * 0.8],
          [c.engR * 0.34, -eLen * 0.56],
          [c.engR * 0.58, -eLen * 0.44],
          [0, -eLen * 0.44],
        ],
        Math.max(10, Math.round(rSegs * 0.7)),
        { axis: "x", at: [ep.x, ep.y, ep.z] },
      ),
      { mat: metalMat("titanium"), tris: triCountRevolve(4, Math.max(10, Math.round(rSegs * 0.7))) },
    );
    tris += triCountRevolve(4, Math.max(10, Math.round(rSegs * 0.7)));
  }

  // --- Empennage (Vertical Tail + Horizontal Stabilizers) ---
  b.setGroup("airframe/tail");
  const vFinH = clamp(c.L * 0.175, 4.4, 9.8);
  const vRootC = c.L * 0.145;
  const vTipC = vRootC * 0.38;
  const xVLE = xTail + c.L * 0.21;
  const zVBase = c.zAxis + c.R * 0.65;
  b.part(
    "vertical_stabilizer",
    loftFinZ({
      z0: zVBase - 0.15,
      z1: zVBase + vFinH,
      xRootLE: xVLE,
      yCenter: 0,
      rootChord: vRootC,
      tipChord: vTipC,
      sweepBack: vFinH * 0.62,
      thicknessRoot: 0.11,
      thicknessTip: 0.085,
      stations: Math.max(3, wStations - 1),
      segs: Math.max(10, Math.round(wSegs * 0.8)),
      minThickness: 0.05,
    }),
    { mat: tailMat, tris: triCountLoft(Math.max(3, wStations - 1), Math.max(10, Math.round(wSegs * 0.8))) },
  );
  tris += triCountLoft(Math.max(3, wStations - 1), Math.max(10, Math.round(wSegs * 0.8)));

  const hSpan = c.halfSpan * 0.36;
  const hZ = p.engine_mount === "tail" ? zVBase + vFinH * 0.96 : c.zAxis + c.R * 0.12;
  const hX = p.engine_mount === "tail" ? xVLE - vFinH * 0.56 : xTail + c.L * 0.14;
  for (const side of [-1, 1] as const) {
    b.part(
      `h_stabilizer_${side > 0 ? "port" : "stbd"}`,
      loftWingHalf({
        side,
        yRoot: p.engine_mount === "tail" ? 0.05 : c.R * 0.24,
        yTip: hSpan,
        xRootLE: hX,
        zRoot: hZ,
        rootChord: c.L * 0.095,
        tipChord: c.L * 0.036,
        sweepBack: hSpan * 0.56,
        dihedralRise: p.engine_mount === "tail" ? -0.15 : hSpan * 0.09,
        thicknessRoot: 0.095,
        camber: 0,
        stations: Math.max(2, wStations - 1),
        segs: Math.max(10, Math.round(wSegs * 0.72)),
        minThickness: 0.04,
      }),
      { mat: baseMat, tris: triCountLoft(Math.max(2, wStations - 1), Math.max(10, Math.round(wSegs * 0.72))) },
    );
    tris += triCountLoft(Math.max(2, wStations - 1), Math.max(10, Math.round(wSegs * 0.72)));
  }

  // Red anti-collision beacon top & belly.
  b.part(
    "beacon_top",
    ellipsoid(0.18, 0.12, 0.16, smallSegs(ds, 16), 8, { at: [c.L * 0.09, 0, c.zAxis + c.R + 0.05] }),
    { mat: mat("emissiveRed"), tris: triCountSphere(smallSegs(ds, 16), 8) },
  );
  b.part(
    "beacon_belly",
    ellipsoid(0.18, 0.12, 0.16, smallSegs(ds, 16), 8, { at: [c.L * 0.04, 0, c.bellyZ - 0.1] }),
    { mat: mat("emissiveRed"), tris: triCountSphere(smallSegs(ds, 16), 8) },
  );
  tris += 2 * triCountSphere(smallSegs(ds, 16), 8);

  // --- Retractable Landing Gear (dual nose + bogie main trucks) ---
  if (p.gear_down) {
    b.setGroup("landing_gear");
    const noseX = xNose - c.L * 0.13;
    const mainX = c.wingX - c.rootChord * 0.42;
    const mainY = clamp(c.halfSpan * 0.21, c.R * 0.9, c.R * 1.9);
    const strutS = smallSegs(ds, 18);
    const nwR = c.wheelR * 0.76;

    // Nose strut + twin tires.
    b.part(
      "nose_strut",
      capsule([noseX, 0, c.bellyZ + 0.2], [noseX, 0, nwR], 0.13, 0.095, strutS, 2),
      { mat: chromeMat, tris: triCountLoft(6, strutS) },
    );
    tris += triCountLoft(6, strutS);
    tris += emitAircraftWheel(b, "nose_l", noseX, nwR * 0.56, nwR, nwR, nwR * 0.5, ds, "landing_gear");
    tris += emitAircraftWheel(b, "nose_r", noseX, -nwR * 0.56, nwR, nwR, nwR * 0.5, ds, "landing_gear");

    // Main gear bogie trucks (4-wheel truck for large wide-body >= 4.5m diameter!).
    const quadBogie = c.D >= 4.5;
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "port" : "stbd";
      const my = side * mainY;
      b.part(
        `main_strut_${label}`,
        capsule([mainX, my, zWingRoot + 0.1], [mainX, my, c.wheelR], 0.17, 0.125, strutS, 2),
        { mat: chromeMat, tris: triCountLoft(6, strutS) },
      );
      b.part(
        `main_brace_${label}`,
        capsule([mainX, side * c.R * 0.42, c.bellyZ + 0.1], [mainX, my, lerp(c.wheelR, zWingRoot, 0.35)], 0.08, 0.065, strutS, 2),
        { mat: aluMat, tris: triCountLoft(6, strutS) },
      );
      tris += 2 * triCountLoft(6, strutS);
      const axX = quadBogie ? [mainX - c.wheelR * 1.15, mainX + c.wheelR * 1.15] : [mainX];
      for (let ai = 0; ai < axX.length; ai++) {
        for (const ws of [-1, 1] as const) {
          tris += emitAircraftWheel(
            b,
            `main_${label}_${ai}_${ws > 0 ? "o" : "i"}`,
            axX[ai]!,
            my + ws * c.wheelR * 0.62,
            c.wheelR,
            c.wheelR,
            c.wheelR * 0.52,
            ds,
            "landing_gear",
          );
        }
      }
      if (quadBogie) {
        b.part(
          `bogie_beam_${label}`,
          roundedBox(c.wheelR * 2.5, c.wheelR * 0.42, c.wheelR * 0.34, 0.06, 1, { at: [mainX, my, c.wheelR] }),
          { mat: aluMat, tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      }
    }
  }

  return { script: b.build(), tris };
}

export const airlinerTemplate = defineTemplate({
  id: "airliner",
  category: "aircraft_boats",
  title: "Commercial Airliner",
  description:
    "Twin- or quad-turbofan passenger airliner with ogive radome, cockpit wrap windows, instanced passenger cabin windows, swept wings with winglets, detailed turbofan nacelles, and bogie landing gear.",
  keywords: [
    "airliner",
    "commercial plane",
    "passenger jet",
    "jetliner",
    "boeing",
    "airbus",
    "jumbo jet",
    "airplane",
    "aeroplane",
    "aircraft",
  ],
  unit: "m",
  params: airlinerParams,
  estimateTris: (params, detail) => buildAirliner(params, detail).tris,
  generate: (params, detail) => buildAirliner(params, detail).script,
});

// ===========================================================================
// 3. PROPELLER PLANE
// ===========================================================================

const propellerPlaneParams = {
  length: {
    type: "number",
    default: 8.4,
    min: 6.0,
    max: 12.0,
    step: 0.2,
    unit: "m",
    label: "Length",
    description: "Overall aircraft length from spinner tip to rudder trailing edge.",
  },
  wingspan: {
    type: "number",
    default: 11.2,
    min: 7.5,
    max: 15.0,
    step: 0.2,
    unit: "m",
    label: "Wingspan",
    description: "Main wingspan tip to tip.",
  },
  fuselage_width: {
    type: "number",
    default: 1.28,
    min: 1.0,
    max: 1.7,
    step: 0.04,
    unit: "m",
    label: "Fuselage Width",
    description: "Maximum cabin width.",
  },
  fuselage_height: {
    type: "number",
    default: 1.38,
    min: 1.1,
    max: 1.8,
    step: 0.04,
    unit: "m",
    label: "Fuselage Height",
    description: "Maximum cabin structural height.",
  },
  wing_config: {
    type: "enum",
    default: "high",
    options: ["high", "low"] as const,
    label: "Wing Configuration",
    description: "High-wing strut-braced trainer or low-wing cantilever tourer.",
  },
  wing_dihedral: {
    type: "number",
    default: 2.0,
    min: 0,
    max: 6,
    step: 0.5,
    unit: "deg",
    label: "Wing Dihedral",
    description: "Upward angle of the wings from root to tip.",
  },
  wing_sweep: {
    type: "number",
    default: 2,
    min: -2,
    max: 16,
    step: 1,
    unit: "deg",
    label: "Wing Sweep",
    description: "Leading-edge sweep angle.",
  },
  blade_count: {
    type: "integer",
    default: 3,
    min: 2,
    max: 4,
    step: 1,
    label: "Propeller Blades",
    description: "Number of nose-mounted propeller blades.",
  },
  prop_diameter: {
    type: "number",
    default: 1.98,
    min: 1.5,
    max: 2.5,
    step: 0.04,
    unit: "m",
    label: "Propeller Diameter",
    description: "Tip-to-tip propeller disc diameter.",
  },
  tail_style: {
    type: "enum",
    default: "conventional",
    options: ["conventional", "t_tail", "v_tail"] as const,
    label: "Tail Style",
    description: "Conventional cruciform, T-tail, or butterfly V-tail empennage.",
  },
  undercarriage: {
    type: "enum",
    default: "tricycle",
    options: ["tricycle", "taildragger", "floats"] as const,
    label: "Undercarriage",
    description: "Tricycle nose-wheel, classic taildragger, or twin amphibious floats.",
  },
  wheel_pants: {
    type: "boolean",
    default: true,
    label: "Wheel Fairings",
    description: "Add aerodynamic wheel pant fairings (ignored when floats are active).",
  },
  landing_light: {
    type: "boolean",
    default: true,
    label: "Landing Light",
    description: "Mount bright cool-white LED landing light in the wing/cowling.",
  },
  exhaust_stubs: {
    type: "boolean",
    default: true,
    label: "Exhaust Pipes",
    description: "Show twin lower cowling exhaust pipes.",
  },
  paint_base: {
    type: "enum",
    default: "white",
    options: ["white", "cream", "silver", "yellow", "red", "blue"] as const,
    label: "Base Paint",
    description: "Main fuselage and wing gloss enamel color.",
  },
  paint_stripe: {
    type: "enum",
    default: "red",
    options: ["red", "blue", "navy", "gold", "green", "black"] as const,
    label: "Accent Stripe",
    description: "Side fuselage stripe, wheel pant trim, and rudder tip color.",
  },
  prop_color: {
    type: "enum",
    default: "black",
    options: ["black", "silver", "wood"] as const,
    label: "Propeller Material",
    description: "Black composite, polished metal, or laminated wood blades.",
  },
  interior_leather: {
    type: "enum",
    default: "tan",
    options: ["tan", "brown", "black"] as const,
    label: "Seat Leather",
    description: "Pilot and passenger cabin seat upholstery.",
  },
} as const;

type PropellerPlaneParams = InferParams<typeof propellerPlaneParams>;

function resolvePropellerPlane(p: PropellerPlaneParams) {
  const L = p.length;
  const fw = clamp(p.fuselage_width, 1.0, L * 0.22);
  const fh = clamp(p.fuselage_height, 1.1, fw * 1.32);
  const span = clamp(p.wingspan, fw * 5.2, Math.min(15.0, L * 1.65));
  const halfSpan = span * 0.5;
  const propR = clamp(p.prop_diameter * 0.5, 0.72, 1.32);
  const wheelR = clamp(L * 0.03, 0.22, 0.36);
  const isFloats = p.undercarriage === "floats";
  const wheelPants = p.wheel_pants && !isFloats;
  // Ensure propeller tips clear ground by >= 0.25m in every configuration.
  const minHubZ = propR + 0.28;
  const floatH = isFloats ? clamp(fw * 0.42, 0.46, 0.68) : 0;
  const bellyClearance = isFloats
    ? Math.max(floatH + 0.56, minHubZ - fh * 0.48)
    : Math.max(wheelR * 2 + 0.42, minHubZ - fh * 0.48);
  const hubZ = bellyClearance + fh * 0.48;
  return {
    L,
    fw,
    fh,
    span,
    halfSpan,
    propR,
    wheelR,
    isFloats,
    wheelPants,
    floatH,
    bellyZ: bellyClearance,
    hubZ,
    bladeCount: Math.round(clamp(p.blade_count, 2, 4)),
  };
}

function buildPropellerPlane(p: PropellerPlaneParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolvePropellerPlane(p);
  const b = new ScriptBuilder("m", detail, "Forgen propeller_plane template");
  const baseMat = paintMat(p.paint_base, 0.24, 0.22, "prop_base");
  const stripeMat = paintMat(p.paint_stripe, 0.34, 0.22, "prop_stripe");
  const propBladeMat =
    p.prop_color === "wood"
      ? woodMat("mahogany", -0.1)
      : p.prop_color === "silver"
        ? metalMat("chrome")
        : mat("carbonFiber");
  const seatMat =
    p.interior_leather === "black"
      ? mat("leatherBlack")
      : p.interior_leather === "brown"
        ? mat("leather")
        : mat("leatherTan");
  const fSegs = hullSegs(ds, 0.92);
  const wSegs = airfoilSegs(ds, 0.85);
  const rSegs = Math.round(clamp(ds.radialSegs * 0.72, 12, 42));
  const bSegs = Math.max(1, ds.bevelSegs);
  const wStations = Math.max(3, Math.round(ds.loftStations * 0.48));
  let tris = 0;

  const xNose = c.L * 0.44;
  const xTail = -c.L * 0.5;
  const zBelly = c.bellyZ;

  // --- Fuselage, cowling & interior ---
  b.setGroup("airframe/fuselage");
  const fuseStations: ShellStation[] = [
    { pos: xTail, halfWidth: c.fw * 0.08, bottom: c.hubZ - 0.14, top: c.hubZ + c.fh * 0.24, power: 0.65 },
    { pos: xTail + c.L * 0.22, halfWidth: c.fw * 0.24, bottom: zBelly + c.fh * 0.18, top: c.hubZ + c.fh * 0.34, power: 0.62 },
    { pos: xTail + c.L * 0.42, halfWidth: c.fw * 0.44, bottom: zBelly + 0.04, top: zBelly + c.fh * 0.86, power: 0.55 },
    { pos: c.L * 0.06, halfWidth: c.fw * 0.5, bottom: zBelly, top: zBelly + c.fh * 0.98, power: 0.5 },
    { pos: c.L * 0.22, halfWidth: c.fw * 0.48, bottom: zBelly, top: zBelly + c.fh * 0.96, power: 0.52 },
    { pos: xNose - c.L * 0.1, halfWidth: c.fw * 0.42, bottom: zBelly + 0.08, top: c.hubZ + c.fh * 0.3, power: 0.6 },
    { pos: xNose, halfWidth: c.fw * 0.27, bottom: c.hubZ - c.fh * 0.26, top: c.hubZ + c.fh * 0.22, power: 0.82 },
  ];
  b.part("fuselage_body", loftShell(fuseStations, fSegs, "x", { smoothAngle: 50 }), {
    mat: baseMat,
    tris: triCountLoft(fuseStations.length, fSegs),
  });
  tris += triCountLoft(fuseStations.length, fSegs);

  // Side accent stripes.
  for (const side of [-1, 1] as const) {
    b.part(
      `fuselage_stripe_${side > 0 ? "p" : "s"}`,
      roundedBox(c.L * 0.68, 0.04, c.fh * 0.1, 0.012, 1, {
        at: [-c.L * 0.02, side * (c.fw * 0.46), c.hubZ - 0.06],
      }),
      { mat: stripeMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }

  // Windshield & cabin glass + visible twin leather seats.
  b.setGroup("airframe/cockpit");
  b.part(
    "windshield_glass",
    roundedBox(c.L * 0.11, c.fw * 0.82, c.fh * 0.46, 0.05, Math.min(2, bSegs), {
      rot: [0, -34, 0],
      at: [c.L * 0.185, 0, zBelly + c.fh * 0.82],
    }),
    { mat: mat("glassTinted", { alpha: 0.64 }), tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "side_windows",
    roundedBox(c.L * 0.24, c.fw * 0.99, c.fh * 0.34, 0.06, Math.min(2, bSegs), {
      at: [c.L * 0.04, 0, zBelly + c.fh * 0.72],
    }),
    { mat: mat("glassSmoke", { alpha: 0.72 }), tris: triCountBox(Math.min(2, bSegs)) },
  );
  tris += 2 * triCountBox(Math.min(2, bSegs));

  if (ds.showSecondary) {
    for (const side of [-1, 1] as const) {
      b.part(
        `pilot_seat_${side > 0 ? "l" : "r"}`,
        roundedBox(0.18, c.fw * 0.3, c.fh * 0.42, 0.03, 1, {
          rot: [0, -10, 0],
          at: [c.L * 0.05, side * c.fw * 0.22, zBelly + c.fh * 0.56],
        }),
        { mat: seatMat, tris: triCountBox(1) },
      );
      tris += triCountBox(1);
    }
    b.part(
      "instrument_panel",
      roundedBox(0.14, c.fw * 0.72, c.fh * 0.2, 0.025, 1, {
        at: [c.L * 0.16, 0, zBelly + c.fh * 0.58],
      }),
      { mat: mat("emissiveScreen"), tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }

  // Nose exhaust stubs & landing light.
  if (p.exhaust_stubs) {
    for (const side of [-1, 1] as const) {
      b.part(
        `exhaust_stub_${side > 0 ? "p" : "s"}`,
        capsule([xNose - 0.52, side * c.fw * 0.24, c.hubZ - c.fh * 0.26], [xNose - 0.84, side * c.fw * 0.31, c.hubZ - c.fh * 0.36], 0.034, 0.028, smallSegs(ds, 12), 2),
        { mat: metalMat("titanium"), tris: triCountLoft(6, smallSegs(ds, 12)) },
      );
      tris += triCountLoft(6, smallSegs(ds, 12));
    }
  }
  if (p.landing_light) {
    b.part(
      "cowling_landing_light",
      roundedCyl(0.085, 0.1, 0.015, smallSegs(ds, 14), 1, {
        axis: "x",
        z0: xNose - 0.06,
        at: [0, 0, c.hubZ - c.fh * 0.2],
      }),
      { mat: mat("emissiveCool"), tris: triCountRevolve(6, smallSegs(ds, 14)) },
    );
    tris += triCountRevolve(6, smallSegs(ds, 14));
  }

  // --- Nose Spinner & Twisted Propeller Blades ---
  b.setGroup("propulsion/propeller");
  const spinLen = c.L * 0.072;
  const spinR = Math.min(c.fw * 0.22, 0.26);
  const spinProf: Vec2[] = [
    [0, 0],
    [spinR, 0],
    [spinR * 0.88, spinLen * 0.34],
    [spinR * 0.56, spinLen * 0.72],
    [0, spinLen],
  ];
  b.part(
    "prop_spinner",
    lathe(spinProf, rSegs, { axis: "x", at: [xNose, 0, c.hubZ] }),
    { mat: metalMat("chrome"), tris: triCountRevolve(spinProf.length, rSegs) },
  );
  tris += triCountRevolve(spinProf.length, rSegs);

  const hubX = xNose + spinLen * 0.28;
  const bSegsAir = Math.max(10, Math.round(wSegs * 0.65));
  for (let i = 0; i < c.bladeCount; i++) {
    const ang = (360 * i) / c.bladeCount;
    const bladeStations: LoftStation[] = [
      { pos: spinR * 0.62, profile: naca4Profile({ chord: 0.13, thicknessRatio: 0.32, count: bSegsAir, xLE: 0.065, zCenter: 0, twistDeg: 32, minThickness: 0.02, winding: "cw" }) },
      { pos: c.propR * 0.42, profile: naca4Profile({ chord: 0.175, thicknessRatio: 0.16, count: bSegsAir, xLE: 0.088, zCenter: 0, twistDeg: 22, minThickness: 0.014, winding: "cw" }) },
      { pos: c.propR * 0.84, profile: naca4Profile({ chord: 0.125, thicknessRatio: 0.11, count: bSegsAir, xLE: 0.062, zCenter: 0, twistDeg: 14, minThickness: 0.01, winding: "cw" }) },
      { pos: c.propR * 0.96, profile: naca4Profile({ chord: 0.085, thicknessRatio: 0.1, count: bSegsAir, xLE: 0.042, zCenter: 0, twistDeg: 11, minThickness: 0.009, winding: "cw" }) },
    ];
    b.part(
      `prop_blade_${i}`,
      loftRaw(bladeStations, "y", { count: bSegsAir, smoothAngle: 46 }) +
        rot(ang, 0, 0) +
        move(hubX, 0, c.hubZ),
      { mat: propBladeMat, tris: triCountLoft(bladeStations.length, bSegsAir) },
    );
    tris += triCountLoft(bladeStations.length, bSegsAir);

    // High-visibility yellow safety tips.
    if (ds.showSecondary) {
      const tipStations: LoftStation[] = [
        { pos: c.propR * 0.93, profile: naca4Profile({ chord: 0.098, thicknessRatio: 0.11, count: bSegsAir, xLE: 0.049, zCenter: 0, twistDeg: 12, minThickness: 0.011, winding: "cw" }) },
        { pos: c.propR, profile: naca4Profile({ chord: 0.068, thicknessRatio: 0.11, count: bSegsAir, xLE: 0.034, zCenter: 0, twistDeg: 10, minThickness: 0.01, winding: "cw" }) },
      ];
      b.part(
        `prop_tip_${i}`,
        loftRaw(tipStations, "y", { count: bSegsAir, smoothAngle: 46 }) +
          rot(ang, 0, 0) +
          move(hubX, 0, c.hubZ),
        { mat: paintMat("yellow", 0.12, 0.36, "safety_tip"), tris: triCountLoft(2, bSegsAir) },
      );
      tris += triCountLoft(2, bSegsAir);
    }
  }
  if (ds.showMicro) {
    const bpPts: Vec3[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      bpPts.push([xNose - 0.01, spinR * 0.72 * Math.cos(a), c.hubZ + spinR * 0.72 * Math.sin(a)]);
    }
    tris += emitFastenerLine(b, "spinner_screws", bpPts, 0.012, 0.025, "x", ds, "propulsion/propeller", metalMat("steel"));
  }

  // --- Main Wings (+ lift struts for high-wing configuration!) ---
  b.setGroup("airframe/wings");
  const zWing = p.wing_config === "high" ? zBelly + c.fh * 0.94 : zBelly + c.fh * 0.14;
  const xWingLE = c.L * 0.145;
  const rootChord = clamp(c.L * 0.195, 1.35, 2.35);
  const tipChord = rootChord * 0.68;
  const dihedralRise = c.halfSpan * Math.tan(degToRad(p.wing_dihedral));
  const sweepBack = c.halfSpan * Math.tan(degToRad(p.wing_sweep));

  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "port" : "stbd";
    b.part(
      `wing_main_${label}`,
      loftWingHalf({
        side,
        yRoot: p.wing_config === "high" ? 0.02 : c.fw * 0.25,
        yTip: c.halfSpan,
        xRootLE: xWingLE,
        zRoot: zWing,
        rootChord,
        tipChord,
        sweepBack,
        dihedralRise,
        thicknessRoot: 0.14,
        thicknessTip: 0.11,
        camber: 0.028,
        twistTipDeg: -2.0,
        stations: wStations,
        segs: wSegs,
        minThickness: 0.032,
      }),
      { mat: baseMat, tris: triCountLoft(wStations, wSegs) },
    );
    tris += triCountLoft(wStations, wSegs);

    // Iconic Cessna-style diagonal lift struts on high-wing planes.
    if (p.wing_config === "high") {
      const yStrut = c.halfSpan * 0.54;
      const zStrutTop = zWing + dihedralRise * 0.54 - 0.04;
      b.part(
        `wing_strut_${label}`,
        capsule(
          [xWingLE - rootChord * 0.36, side * c.fw * 0.42, zBelly + 0.1],
          [xWingLE - sweepBack * 0.54 - lerp(rootChord, tipChord, 0.54) * 0.38, side * yStrut, zStrutTop],
          0.034,
          0.03,
          smallSegs(ds, 12),
          2,
        ),
        { mat: stripeMat, tris: triCountLoft(6, smallSegs(ds, 12)) },
      );
      tris += triCountLoft(6, smallSegs(ds, 12));
    }
  }
  tris += emitNavLights(b, "prop_tip", xWingLE - sweepBack - tipChord * 0.25, c.halfSpan + 0.05, zWing + dihedralRise, 0.042, ds, "airframe/lights");

  // --- Tail Empennage (conventional / t_tail / v_tail) ---
  b.setGroup("airframe/tail");
  const finH = clamp(c.L * 0.17, 1.15, 2.0);
  const finRootC = c.L * 0.16;
  const finTipC = finRootC * 0.52;
  const xFinLE = xTail + finRootC * 1.15;
  const zTailRoot = c.hubZ + c.fh * 0.12;
  const tSegs = Math.max(10, Math.round(wSegs * 0.78));

  if (p.tail_style === "v_tail") {
    const vSpan = c.halfSpan * 0.3;
    for (const side of [-1, 1] as const) {
      b.part(
        `v_tail_${side > 0 ? "port" : "stbd"}`,
        loftWingHalf({
          side,
          yRoot: 0.02,
          yTip: vSpan,
          xRootLE: xFinLE,
          zRoot: zTailRoot,
          rootChord: finRootC * 0.85,
          tipChord: finTipC * 0.85,
          sweepBack: vSpan * 0.28,
          dihedralRise: vSpan * 0.76,
          thicknessRoot: 0.11,
          camber: 0,
          stations: 3,
          segs: tSegs,
          minThickness: 0.028,
        }),
        { mat: baseMat, tris: triCountLoft(3, tSegs) },
      );
      tris += triCountLoft(3, tSegs);
    }
  } else {
    b.part(
      "vertical_fin",
      loftFinZ({
        z0: zTailRoot - 0.06,
        z1: zTailRoot + finH,
        xRootLE: xFinLE,
        yCenter: 0,
        rootChord: finRootC,
        tipChord: finTipC,
        sweepBack: finH * 0.38,
        thicknessRoot: 0.11,
        stations: 3,
        segs: tSegs,
        minThickness: 0.028,
      }),
      { mat: baseMat, tris: triCountLoft(3, tSegs) },
    );
    b.part(
      "rudder_accent",
      loftFinZ({
        z0: zTailRoot + finH * 0.76,
        z1: zTailRoot + finH + 0.02,
        xRootLE: xFinLE - finH * 0.38 * 0.76,
        yCenter: 0,
        rootChord: lerp(finRootC, finTipC, 0.76) * 1.03,
        tipChord: finTipC * 1.03,
        sweepBack: finH * 0.38 * 0.24,
        thicknessRoot: 0.095,
        stations: 2,
        segs: tSegs,
        minThickness: 0.03,
      }),
      { mat: stripeMat, tris: triCountLoft(2, tSegs) },
    );
    tris += triCountLoft(3, tSegs) + triCountLoft(2, tSegs);

    const hZ = p.tail_style === "t_tail" ? zTailRoot + finH * 0.94 : zTailRoot + 0.06;
    const hX = p.tail_style === "t_tail" ? xFinLE - finH * 0.32 : xFinLE - 0.08;
    const hSpan = c.halfSpan * 0.31;
    for (const side of [-1, 1] as const) {
      b.part(
        `h_stabilizer_${side > 0 ? "port" : "stbd"}`,
        loftWingHalf({
          side,
          yRoot: 0.02,
          yTip: hSpan,
          xRootLE: hX,
          zRoot: hZ,
          rootChord: finRootC * 0.78,
          tipChord: finTipC * 0.85,
          sweepBack: hSpan * 0.14,
          dihedralRise: 0,
          thicknessRoot: 0.1,
          camber: 0,
          stations: 2,
          segs: tSegs,
          minThickness: 0.026,
        }),
        { mat: baseMat, tris: triCountLoft(2, tSegs) },
      );
      tris += triCountLoft(2, tSegs);
    }
  }

  // --- Undercarriage (tricycle / taildragger / amphibious floats) ---
  b.setGroup("landing_gear");
  const sSegs = smallSegs(ds, 14);
  if (c.isFloats) {
    const floatLen = clamp(c.L * 0.76, 4.6, 8.8);
    const floatW = clamp(c.fw * 0.44, 0.48, 0.78);
    const floatY = clamp(c.fw * 0.95, 1.05, 1.65);
    const fX = c.L * 0.08;
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "port" : "stbd";
      const fy = side * floatY;
      const floatStations: LoftStation[] = [
        { pos: fX - floatLen * 0.5, profile: marineHullProfile({ halfBeam: floatW * 0.24, keelZ: 0.08, chineZ: 0.22, deckZ: c.floatH * 0.78, count: fSegs }) },
        { pos: fX - floatLen * 0.1, profile: marineHullProfile({ halfBeam: floatW * 0.5, keelZ: 0, chineZ: c.floatH * 0.34, deckZ: c.floatH, count: fSegs }) },
        { pos: fX + floatLen * 0.24, profile: marineHullProfile({ halfBeam: floatW * 0.48, keelZ: 0, chineZ: c.floatH * 0.34, deckZ: c.floatH * 0.98, count: fSegs }) },
        { pos: fX + floatLen * 0.44, profile: marineHullProfile({ halfBeam: floatW * 0.22, keelZ: 0.12, chineZ: c.floatH * 0.46, deckZ: c.floatH * 0.85, count: fSegs }) },
        { pos: fX + floatLen * 0.5, profile: marineHullProfile({ halfBeam: 0.06, keelZ: c.floatH * 0.44, chineZ: c.floatH * 0.56, deckZ: c.floatH * 0.72, count: fSegs }) },
      ].map((st) => ({
        pos: st.pos,
        profile: st.profile.map(([py, pz]) => [py + fy, pz] as const),
      }));
      b.part(`float_${label}`, loftRaw(floatStations, "x", { count: fSegs, smoothAngle: 46 }), {
        mat: baseMat,
        tris: triCountLoft(floatStations.length, fSegs),
      });
      tris += triCountLoft(floatStations.length, fSegs);

      // Forward & aft attachment struts.
      for (const sx of [c.L * 0.16, -c.L * 0.08] as const) {
        b.part(
          `float_strut_${label}_${sx > 0 ? "f" : "a"}`,
          capsule([sx, side * c.fw * 0.34, zBelly + 0.08], [sx, fy, c.floatH * 0.92], 0.032, 0.032, sSegs, 2),
          { mat: metalMat("alloy"), tris: triCountLoft(6, sSegs) },
        );
        tris += triCountLoft(6, sSegs);
      }
    }
    // Cross spreader bars connecting twin pontoons.
    for (const sx of [c.L * 0.16, -c.L * 0.08] as const) {
      b.part(
        `float_spreader_${sx > 0 ? "f" : "a"}`,
        capsule([sx, -floatY, c.floatH * 0.92], [sx, floatY, c.floatH * 0.92], 0.028, 0.028, sSegs, 2),
        { mat: metalMat("steel"), tris: triCountLoft(6, sSegs) },
      );
      tris += triCountLoft(6, sSegs);
    }
  } else {
    const isTaildragger = p.undercarriage === "taildragger";
    const mainX = isTaildragger ? c.L * 0.18 : c.L * 0.02;
    const mainY = clamp(c.fw * 0.92, 0.95, 1.55);
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "port" : "stbd";
      const my = side * mainY;
      b.part(
        `main_leg_${label}`,
        capsule([mainX, side * c.fw * 0.36, zBelly + 0.06], [mainX, my, c.wheelR], 0.036, 0.028, sSegs, 2),
        { mat: baseMat, tris: triCountLoft(6, sSegs) },
      );
      tris += triCountLoft(6, sSegs);
      tris += emitAircraftWheel(b, `main_wheel_${label}`, mainX, my, c.wheelR, c.wheelR, c.wheelR * 0.56, ds, "landing_gear");
      if (c.wheelPants) {
        b.part(
          `wheel_pant_${label}`,
          ellipsoid(c.wheelR * 1.9, c.wheelR * 0.52, c.wheelR * 0.72, smallSegs(ds, 18), 10, {
            at: [mainX - c.wheelR * 0.1, my, c.wheelR * 1.15],
          }),
          { mat: stripeMat, tris: triCountSphere(smallSegs(ds, 18), 10) },
        );
        tris += triCountSphere(smallSegs(ds, 18), 10);
      }
    }
    if (isTaildragger) {
      const twR = c.wheelR * 0.42;
      b.part(
        "tailwheel_strut",
        capsule([xTail + 0.65, 0, c.hubZ - 0.08], [xTail + 0.2, 0, twR], 0.022, 0.018, sSegs, 2),
        { mat: metalMat("steel"), tris: triCountLoft(6, sSegs) },
      );
      tris += triCountLoft(6, sSegs);
      tris += emitAircraftWheel(b, "tail_wheel", xTail + 0.2, 0, twR, twR, twR * 0.56, ds, "landing_gear");
    } else {
      const noseX = xNose - c.L * 0.08;
      const nwR = c.wheelR * 0.84;
      b.part(
        "nose_strut",
        capsule([noseX, 0, zBelly + 0.18], [noseX, 0, nwR], 0.036, 0.028, sSegs, 2),
        { mat: mat("chrome"), tris: triCountLoft(6, sSegs) },
      );
      tris += triCountLoft(6, sSegs);
      tris += emitAircraftWheel(b, "nose_wheel", noseX, 0, nwR, nwR, nwR * 0.54, ds, "landing_gear");
      if (c.wheelPants) {
        b.part(
          "nose_wheel_pant",
          ellipsoid(nwR * 1.85, nwR * 0.5, nwR * 0.72, smallSegs(ds, 18), 10, {
            at: [noseX - nwR * 0.1, 0, nwR * 1.15],
          }),
          { mat: stripeMat, tris: triCountSphere(smallSegs(ds, 18), 10) },
        );
        tris += triCountSphere(smallSegs(ds, 18), 10);
      }
    }
  }

  return { script: b.build(), tris };
}

export const propellerPlaneTemplate = defineTemplate({
  id: "propeller_plane",
  category: "aircraft_boats",
  title: "Propeller Plane",
  description:
    "General-aviation propeller aircraft supporting high-wing strut-braced or low-wing layouts, twisted airfoil propeller blades, conventional/T/V tails, and tricycle, taildragger, or amphibious float undercarriage.",
  keywords: [
    "propeller plane",
    "prop plane",
    "cessna",
    "light aircraft",
    "bush plane",
    "floatplane",
    "seaplane",
    "single engine",
    "general aviation",
    "aircraft",
    "plane",
  ],
  unit: "m",
  params: propellerPlaneParams,
  estimateTris: (params, detail) => buildPropellerPlane(params, detail).tris,
  generate: (params, detail) => buildPropellerPlane(params, detail).script,
});

// ===========================================================================
// 4. HELICOPTER
// ===========================================================================

const helicopterParams = {
  fuselage_length: {
    type: "number",
    default: 6.5,
    min: 5.0,
    max: 9.0,
    step: 0.2,
    unit: "m",
    label: "Cabin Length",
    description: "Forward fuselage pod length from nose dome to aft bulkhead.",
  },
  cabin_width: {
    type: "number",
    default: 2.15,
    min: 1.6,
    max: 2.8,
    step: 0.05,
    unit: "m",
    label: "Cabin Width",
    description: "Maximum cabin beam.",
  },
  cabin_height: {
    type: "number",
    default: 1.78,
    min: 1.4,
    max: 2.3,
    step: 0.04,
    unit: "m",
    label: "Cabin Height",
    description: "Cabin shell height excluding landing gear and engine doghouse.",
  },
  tail_boom_length: {
    type: "number",
    default: 5.4,
    min: 4.0,
    max: 7.5,
    step: 0.2,
    unit: "m",
    label: "Tail Boom Length",
    description: "Aft boom length behind the cabin bulkhead.",
  },
  rotor_diameter: {
    type: "number",
    default: 11.0,
    min: 8.0,
    max: 15.0,
    step: 0.2,
    unit: "m",
    label: "Main Rotor Diameter",
    description: "Main rotor disc diameter tip to tip.",
  },
  main_blades: {
    type: "integer",
    default: 4,
    min: 2,
    max: 6,
    step: 1,
    label: "Main Blades",
    description: "Number of main rotor airfoil blades.",
  },
  blade_chord: {
    type: "number",
    default: 0.36,
    min: 0.24,
    max: 0.52,
    step: 0.02,
    unit: "m",
    label: "Blade Chord",
    description: "Main rotor blade chord width.",
  },
  blade_droop: {
    type: "number",
    default: 2.0,
    min: 0,
    max: 6,
    step: 0.5,
    unit: "deg",
    label: "Blade Droop",
    description: "Static elastic parabolic droop toward rotor tips.",
  },
  tail_type: {
    type: "enum",
    default: "conventional",
    options: ["conventional", "fenestron"] as const,
    label: "Tail Rotor Type",
    description: "Open side-mounted tail rotor or ducted Fenestron fan shroud.",
  },
  tail_rotor_radius: {
    type: "number",
    default: 1.02,
    min: 0.65,
    max: 1.4,
    step: 0.04,
    unit: "m",
    label: "Tail Rotor Radius",
    description: "Tail rotor / Fenestron blade radius.",
  },
  tail_blades: {
    type: "integer",
    default: 4,
    min: 2,
    max: 4,
    step: 1,
    label: "Tail Rotor Blades",
    description: "Number of anti-torque tail rotor blades.",
  },
  landing_type: {
    type: "enum",
    default: "skids",
    options: ["skids", "wheels"] as const,
    label: "Landing Gear",
    description: "Tubular steel landing skids or fixed tricycle wheeled gear.",
  },
  flir_turret: {
    type: "boolean",
    default: true,
    label: "FLIR Gimbal Turret",
    description: "Mount nose electro-optical search/thermal camera turret.",
  },
  rescue_hoist: {
    type: "boolean",
    default: true,
    label: "Rescue Hoist",
    description: "Mount side winch hoist boom above the starboard sliding door.",
  },
  engine_count: {
    type: "enum",
    default: "2",
    options: ["1", "2"] as const,
    label: "Turboshaft Engines",
    description: "Single or twin overhead turboshaft engine intakes and exhausts.",
  },
  livery: {
    type: "enum",
    default: "red",
    options: ["red", "white", "blue", "olive", "black", "orange", "yellow"] as const,
    label: "Body Paint",
    description: "Primary fuselage and tail boom paint scheme.",
  },
  accent: {
    type: "enum",
    default: "white",
    options: ["white", "black", "silver", "gold", "yellow"] as const,
    label: "Accent Stripe",
    description: "Contrast stripe, skids accent, and cabin cowling trim.",
  },
  tint: {
    type: "enum",
    default: "smoke",
    options: ["smoke", "clear", "blue"] as const,
    label: "Cockpit Glass",
    description: "Panoramic windscreen and chin glass tint.",
  },
} as const;

type HelicopterParams = InferParams<typeof helicopterParams>;

function resolveHelicopter(p: HelicopterParams) {
  const fL = p.fuselage_length;
  const cw = clamp(p.cabin_width, 1.6, fL * 0.48);
  const ch = clamp(p.cabin_height, 1.4, cw * 1.05);
  const rMain = p.rotor_diameter * 0.5;
  const rTail = clamp(p.tail_rotor_radius, 0.65, Math.min(1.4, rMain * 0.28));
  const rotorX = fL * 0.04;
  // Cross-parameter safety: ensure tail boom keeps tail rotor disc clear of main rotor disc!
  const minTailX = rotorX - (rMain + rTail + 0.35);
  const rawBoomRearX = -fL * 0.5 - p.tail_boom_length;
  const tailHubX = Math.min(rawBoomRearX + 0.35, minTailX);
  const boomLen = Math.max(p.tail_boom_length, -fL * 0.5 - tailHubX + 0.35);
  const bellyClear = clamp(ch * 0.44, 0.68, 1.05);
  const skidHalfW = clamp(cw * 0.54, 0.96, 1.65);
  return {
    fL,
    cw,
    ch,
    rMain,
    rTail,
    rotorX,
    boomLen,
    tailHubX,
    bellyZ: bellyClear,
    skidHalfW,
    mainBlades: Math.round(clamp(p.main_blades, 2, 6)),
    tailBlades: Math.round(clamp(p.tail_blades, 2, 4)),
    droopRise: rMain * Math.tan(degToRad(p.blade_droop)),
  };
}

function buildHelicopter(p: HelicopterParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveHelicopter(p);
  const b = new ScriptBuilder("m", detail, "Forgen helicopter template");
  const baseMat = p.livery === "olive" ? mat("mattePaintOlive") : paintMat(p.livery, 0.36, 0.22, "heli_body");
  const accentMat = paintMat(p.accent, 0.22, 0.28, "heli_accent");
  const darkMetal = metalMat("steel");
  const tiMat = metalMat("titanium");
  const fSegs = hullSegs(ds, 1.0);
  const bSegsAir = Math.max(10, Math.round(airfoilSegs(ds, 0.72)));
  const rSegs = Math.round(clamp(ds.radialSegs * 0.72, 12, 42));
  const bSegs = Math.max(1, ds.bevelSegs);
  let tris = 0;

  const xNose = c.fL * 0.5;
  const xAft = -c.fL * 0.5;
  const zFloor = c.bellyZ;
  const zTop = zFloor + c.ch;
  const zMid = zFloor + c.ch * 0.5;

  // --- Fuselage Cabin Pod ---
  b.setGroup("airframe/cabin");
  const cabStations: ShellStation[] = [
    { pos: xAft - 0.15, halfWidth: c.cw * 0.28, bottom: zFloor + c.ch * 0.28, top: zTop - c.ch * 0.08, power: 0.6 },
    { pos: xAft + c.fL * 0.18, halfWidth: c.cw * 0.44, bottom: zFloor + 0.08, top: zTop, power: 0.52 },
    { pos: 0, halfWidth: c.cw * 0.5, bottom: zFloor, top: zTop, power: 0.48 },
    { pos: c.fL * 0.22, halfWidth: c.cw * 0.48, bottom: zFloor + 0.02, top: zTop - 0.04, power: 0.5 },
    { pos: c.fL * 0.36, halfWidth: c.cw * 0.38, bottom: zFloor + 0.14, top: zMid + c.ch * 0.3, power: 0.6 },
    { pos: xNose - 0.24, halfWidth: c.cw * 0.22, bottom: zFloor + 0.3, top: zMid + c.ch * 0.08, power: 0.78 },
    { pos: xNose, halfWidth: c.cw * 0.09, bottom: zMid - 0.14, top: zMid + 0.06, power: 0.85 },
  ];
  b.part("cabin_pod", loftShell(cabStations, fSegs, "x", { smoothAngle: 52 }), {
    mat: baseMat,
    tris: triCountLoft(cabStations.length, fSegs),
  });
  tris += triCountLoft(cabStations.length, fSegs);

  // Side accent livery stripe + sliding cabin doors.
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "p" : "s";
    b.part(
      `cabin_stripe_${label}`,
      roundedBox(c.fL * 0.52, 0.05, c.ch * 0.12, 0.015, 1, {
        at: [-c.fL * 0.02, side * (c.cw * 0.485), zMid - c.ch * 0.12],
      }),
      { mat: accentMat, tris: triCountBox(1) },
    );
    b.part(
      `sliding_door_win_${label}`,
      roundedBox(c.fL * 0.24, 0.06, c.ch * 0.34, 0.06, Math.min(2, bSegs), {
        at: [-c.fL * 0.04, side * (c.cw * 0.488), zMid + c.ch * 0.1],
      }),
      { mat: canopyGlassMat(p.tint), tris: triCountBox(Math.min(2, bSegs)) },
    );
    tris += triCountBox(1) + triCountBox(Math.min(2, bSegs));
    if (ds.showSecondary) {
      b.part(
        `door_rail_${label}`,
        capsule([-c.fL * 0.26, side * (c.cw * 0.5), zFloor + 0.24], [c.fL * 0.08, side * (c.cw * 0.5), zFloor + 0.24], 0.022, 0.022, smallSegs(ds, 10), 2),
        { mat: darkMetal, tris: triCountLoft(6, smallSegs(ds, 10)) },
      );
      tris += triCountLoft(6, smallSegs(ds, 10));
    }
  }

  // Panoramic curved cockpit windscreen glass + interior dash & crew seats.
  b.part(
    "cockpit_windscreen",
    ellipsoid(c.fL * 0.22, c.cw * 0.42, c.ch * 0.34, fSegs, Math.max(8, Math.round(ds.minorSegs * 0.7)), {
      at: [xNose - c.fL * 0.2, 0, zMid + c.ch * 0.14],
    }),
    { mat: canopyGlassMat(p.tint), tris: triCountSphere(fSegs, Math.max(8, Math.round(ds.minorSegs * 0.7))) },
  );
  tris += triCountSphere(fSegs, Math.max(8, Math.round(ds.minorSegs * 0.7)));
  if (ds.showSecondary) {
    b.part(
      "cockpit_mullion_center",
      capsule([xNose - c.fL * 0.07, 0, zMid + 0.06], [xNose - c.fL * 0.3, 0, zTop - 0.04], 0.032, 0.028, smallSegs(ds, 10), 2),
      { mat: darkMetal, tris: triCountLoft(6, smallSegs(ds, 10)) },
    );
    tris += triCountLoft(6, smallSegs(ds, 10));
  }

  // Overhead engine transmission doghouse cowling + turboshaft intakes/exhausts.
  const dogH = c.ch * 0.38;
  const dogL = c.fL * 0.48;
  const dogW = c.cw * 0.6;
  b.part(
    "engine_doghouse",
    roundedBox(dogL, dogW, dogH, Math.min(dogW, dogH) * 0.28, Math.min(3, bSegs), {
      edges: "all",
      at: [-c.fL * 0.04, 0, zTop + dogH * 0.34],
    }),
    { mat: baseMat, tris: triCountBox(Math.min(3, bSegs)) },
  );
  tris += triCountBox(Math.min(3, bSegs));

  const engYs = p.engine_count === "2" ? [-dogW * 0.32, dogW * 0.32] : [0];
  for (let ei = 0; ei < engYs.length; ei++) {
    const ey = engYs[ei]!;
    const tag = p.engine_count === "2" ? (ey > 0 ? "p" : "s") : "c";
    b.part(
      `turbine_intake_${tag}`,
      roundedCyl(0.19, 0.26, 0.03, rSegs, 1, {
        axis: "x",
        z0: dogL * 0.44 - c.fL * 0.04,
        at: [0, ey, zTop + dogH * 0.36],
      }),
      { mat: mat("anodizedBlack"), tris: triCountRevolve(6, rSegs) },
    );
    b.part(
      `turbine_exhaust_${tag}`,
      roundedCyl(0.16, 0.48, 0.025, rSegs, 1, {
        axis: "x",
        z0: -dogL * 0.54 - c.fL * 0.04,
        at: [0, ey, zTop + dogH * 0.4],
      }),
      { mat: tiMat, tris: triCountRevolve(6, rSegs) },
    );
    tris += 2 * triCountRevolve(6, rSegs);
  }

  // Optional nose FLIR gimbal camera turret & side rescue hoist.
  if (p.flir_turret) {
    b.part(
      "flir_mount",
      roundedBox(0.28, 0.28, 0.14, 0.03, 1, { at: [xNose - 0.55, 0, zFloor + 0.12] }),
      { mat: darkMetal, tris: triCountBox(1) },
    );
    b.part(
      "flir_ball",
      ellipsoid(0.22, 0.22, 0.22, smallSegs(ds, 20), 12, { at: [xNose - 0.55, 0, zFloor - 0.08] }),
      { mat: mat("anodizedBlack"), tris: triCountSphere(smallSegs(ds, 20), 12) },
    );
    b.part(
      "flir_lens",
      roundedCyl(0.085, 0.08, 0.015, smallSegs(ds, 16), 1, {
        axis: "x",
        z0: xNose - 0.38,
        at: [0, 0, zFloor - 0.08],
      }),
      { mat: mat("screenGlass"), tris: triCountRevolve(6, smallSegs(ds, 16)) },
    );
    tris += triCountBox(1) + triCountSphere(smallSegs(ds, 20), 12) + triCountRevolve(6, smallSegs(ds, 16));
  }
  if (p.rescue_hoist) {
    b.part(
      "rescue_hoist_arm",
      capsule([-0.05, -c.cw * 0.42, zTop - 0.04], [-0.05, -c.cw * 0.72, zTop + 0.1], 0.042, 0.034, smallSegs(ds, 12), 2),
      { mat: darkMetal, tris: triCountLoft(6, smallSegs(ds, 12)) },
    );
    b.part(
      "rescue_hoist_drum",
      roundedCyl(0.14, 0.36, 0.025, smallSegs(ds, 16), 1, {
        axis: "x",
        z0: -0.23,
        at: [0, -c.cw * 0.72, zTop + 0.1],
      }),
      { mat: accentMat, tris: triCountRevolve(6, smallSegs(ds, 16)) },
    );
    tris += triCountLoft(6, smallSegs(ds, 12)) + triCountRevolve(6, smallSegs(ds, 16));
  }

  // --- Main Rotor Mast, Swashplate, Forged Hub & Blades ---
  b.setGroup("propulsion/main_rotor");
  const zMastBase = zTop + dogH * 0.72;
  const zHub = zMastBase + 0.56;
  b.part(
    "rotor_mast_shaft",
    roundedCyl(0.11, 0.68, 0.02, rSegs, 1, { z0: zMastBase - 0.12, at: [c.rotorX, 0, 0] }),
    { mat: metalMat("stainless"), tris: triCountRevolve(6, rSegs) },
  );
  b.part(
    "swashplate_ring",
    roundedCyl(0.28, 0.1, 0.02, rSegs, 1, { z0: zMastBase + 0.16, at: [c.rotorX, 0, 0] }),
    { mat: darkMetal, tris: triCountRevolve(6, rSegs) },
  );
  b.part(
    "rotor_hub_plate",
    roundedCyl(0.42, 0.18, 0.04, rSegs, 2, { z0: zHub - 0.09, at: [c.rotorX, 0, 0] }),
    { mat: tiMat, tris: triCountRevolve(8, rSegs) },
  );
  b.part(
    "rotor_hub_cap",
    ellipsoid(0.32, 0.32, 0.14, rSegs, 10, { at: [c.rotorX, 0, zHub + 0.11] }),
    { mat: mat("anodizedBlack"), tris: triCountSphere(rSegs, 10) },
  );
  tris += 2 * triCountRevolve(6, rSegs) + triCountRevolve(8, rSegs) + triCountSphere(rSegs, 10);

  if (ds.showMicro) {
    const boltPts: Vec3[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI * 2) / 8;
      boltPts.push([c.rotorX + 0.28 * Math.cos(a), 0.28 * Math.sin(a), zHub + 0.1]);
    }
    tris += emitFastenerLine(b, "hub_bolts", boltPts, 0.024, 0.04, "z", ds, "propulsion/main_rotor", metalMat("chrome"));
  }

  for (let i = 0; i < c.mainBlades; i++) {
    const ang = (360 * i) / c.mainBlades;
    // Build blade extending along +Y with parabolic elastic droop, then rotate around Z!
    const bladeStations: LoftStation[] = [];
    const nSt = Math.max(3, Math.round(ds.loftStations * 0.36));
    for (let s = 0; s < nSt; s++) {
      const t = s / (nSt - 1);
      const yPos = lerp(0.45, c.rMain, t);
      const droopZ = -c.droopRise * t * t;
      bladeStations.push({
        pos: yPos,
        profile: naca4Profile({
          chord: p.blade_chord * lerp(0.86, 1.0, Math.min(1, t * 2)),
          thicknessRatio: 0.125,
          camber: 0.015,
          count: bSegsAir,
          xLE: p.blade_chord * 0.35,
          zCenter: droopZ,
          twistDeg: lerp(7, 1, t),
          minThickness: 0.026,
          winding: "cw",
        }),
      });
    }
    b.part(
      `main_blade_${i}`,
      loftRaw(bladeStations, "y", { count: bSegsAir, smoothAngle: 44 }) +
        rot(0, 0, ang) +
        move(c.rotorX, 0, zHub),
      { mat: mat("carbonFiber"), tris: triCountLoft(nSt, bSegsAir) },
    );
    tris += triCountLoft(nSt, bSegsAir);

    // Root blade grip clevis + safety yellow tip cap.
    b.part(
      `blade_grip_${i}`,
      roundedBox(p.blade_chord * 0.65, 0.34, 0.11, 0.02, 1) +
        move(0, 0.44, 0) +
        rot(0, 0, ang) +
        move(c.rotorX, 0, zHub),
      { mat: tiMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
    if (ds.showSecondary) {
      b.part(
        `blade_tip_stripe_${i}`,
        roundedBox(p.blade_chord * 0.96, 0.36, 0.068, 0.015, 1) +
          move(0, c.rMain - 0.18, -c.droopRise) +
          rot(0, 0, ang) +
          move(c.rotorX, 0, zHub),
        { mat: paintMat("yellow", 0.14, 0.34, "heli_tip"), tris: triCountBox(1) },
      );
      tris += triCountBox(1);
    }
  }

  // --- Tail Boom, Stabilizers, Fin & Tail Rotor ---
  b.setGroup("airframe/tail");
  const zBoom = zTop - c.ch * 0.24;
  const boomStations: ShellStation[] = [
    { pos: c.tailHubX + 0.1, halfWidth: 0.16, bottom: zBoom - 0.18, top: zBoom + 0.2, power: 0.85 },
    { pos: lerp(c.tailHubX, xAft, 0.45), halfWidth: 0.28, bottom: zBoom - 0.28, top: zBoom + 0.3, power: 0.82 },
    { pos: xAft + 0.12, halfWidth: c.cw * 0.27, bottom: zFloor + c.ch * 0.34, top: zTop - 0.12, power: 0.65 },
  ];
  b.part("tail_boom", loftShell(boomStations, Math.max(12, Math.round(fSegs * 0.72)), "x", { smoothAngle: 52 }), {
    mat: baseMat,
    tris: triCountLoft(boomStations.length, Math.max(12, Math.round(fSegs * 0.72))),
  });
  tris += triCountLoft(boomStations.length, Math.max(12, Math.round(fSegs * 0.72)));

  // Horizontal tailplane + endplates.
  const hsX = lerp(c.tailHubX, xAft, 0.22);
  const hsSpan = clamp(c.cw * 0.56, 0.95, 1.55);
  b.part(
    "tail_stabilizer",
    roundedBox(0.55, hsSpan * 2, 0.08, 0.025, Math.min(2, bSegs), { at: [hsX, 0, zBoom + 0.02] }),
    { mat: baseMat, tris: triCountBox(Math.min(2, bSegs)) },
  );
  for (const side of [-1, 1] as const) {
    b.part(
      `tail_endplate_${side > 0 ? "p" : "s"}`,
      roundedBox(0.48, 0.05, 0.42, 0.015, 1, { at: [hsX - 0.02, side * hsSpan, zBoom + 0.12] }),
      { mat: accentMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }
  tris += triCountBox(Math.min(2, bSegs));

  // Tail vertical fin + conventional rotor or Fenestron ducted fan.
  if (p.tail_type === "fenestron") {
    const ductMajor = c.rTail * 1.12;
    const ductMinor = Math.max(0.18, c.rTail * 0.22);
    b.part(
      "fenestron_shroud",
      torusRing(ductMajor, ductMinor, rSegs, Math.max(8, Math.round(ds.minorSegs * 0.8)), {
        rot: [90, 0, 0],
        at: [c.tailHubX, 0, zBoom + 0.26],
      }),
      { mat: baseMat, tris: triCountTorus(rSegs, Math.max(8, Math.round(ds.minorSegs * 0.8))) },
    );
    b.part(
      "fenestron_fin_cap",
      loftFinZ({
        z0: zBoom + 0.26 + ductMajor * 0.82,
        z1: zBoom + 0.26 + ductMajor * 1.55,
        xRootLE: c.tailHubX + 0.45,
        yCenter: 0,
        rootChord: 0.9,
        tipChord: 0.46,
        sweepBack: 0.48,
        thicknessRoot: 0.12,
        stations: 2,
        segs: bSegsAir,
        minThickness: 0.04,
      }),
      { mat: baseMat, tris: triCountLoft(2, bSegsAir) },
    );
    tris +=
      triCountTorus(rSegs, Math.max(8, Math.round(ds.minorSegs * 0.8))) +
      triCountLoft(2, bSegsAir);
  } else {
    const finH = Math.max(1.5, c.rTail * 1.55);
    b.part(
      "tail_vertical_fin",
      loftFinZ({
        z0: zBoom - 0.15,
        z1: zBoom + finH,
        xRootLE: c.tailHubX + 0.56,
        yCenter: 0,
        rootChord: 0.98,
        tipChord: 0.48,
        sweepBack: 0.62,
        thicknessRoot: 0.12,
        stations: 3,
        segs: bSegsAir,
        minThickness: 0.04,
      }),
      { mat: baseMat, tris: triCountLoft(3, bSegsAir) },
    );
    b.part(
      "tail_stinger_skid",
      capsule([c.tailHubX + 0.35, 0, zBoom - 0.18], [c.tailHubX - 0.2, 0, zBoom - 0.68], 0.036, 0.025, smallSegs(ds, 10), 2),
      { mat: darkMetal, tris: triCountLoft(6, smallSegs(ds, 10)) },
    );
    tris += triCountLoft(3, bSegsAir) + triCountLoft(6, smallSegs(ds, 10));
  }

  // Anti-torque tail rotor hub & blades.
  const tRotorY = p.tail_type === "fenestron" ? 0 : 0.24;
  const tRotorZ = p.tail_type === "fenestron" ? zBoom + 0.26 : zBoom + 0.58;
  b.part(
    "tail_rotor_hub",
    roundedCyl(0.14, 0.28, 0.03, smallSegs(ds, 16), 1, {
      axis: "y",
      z0: tRotorY - 0.14,
      at: [c.tailHubX, 0, tRotorZ],
    }),
    { mat: tiMat, tris: triCountRevolve(6, smallSegs(ds, 16)) },
  );
  tris += triCountRevolve(6, smallSegs(ds, 16));
  const trBlades = p.tail_type === "fenestron" ? Math.max(6, c.tailBlades * 2) : c.tailBlades;
  for (let i = 0; i < trBlades; i++) {
    const ang = (360 * i) / trBlades;
    const bLen = p.tail_type === "fenestron" ? c.rTail * 0.92 : c.rTail;
    b.part(
      `tail_blade_${i}`,
      roundedBox(0.14, 0.04, bLen, 0.012, 1) +
        move(0, 0, bLen * 0.52) +
        rot(0, ang, 0) +
        move(c.tailHubX, tRotorY + (p.tail_type === "fenestron" ? 0 : 0.12), tRotorZ),
      { mat: i % 2 === 0 ? mat("carbonFiber") : accentMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }
  b.part(
    "tail_beacon",
    ellipsoid(0.06, 0.05, 0.075, smallSegs(ds, 14), 8, {
      at: [c.tailHubX - 0.22, 0, zBoom + (p.tail_type === "fenestron" ? c.rTail * 1.78 + 0.26 : Math.max(1.5, c.rTail * 1.55)) + 0.06],
    }),
    { mat: mat("emissiveRed"), tris: triCountSphere(smallSegs(ds, 14), 8) },
  );
  tris += triCountSphere(smallSegs(ds, 14), 8);
  tris += emitNavLights(b, "heli", hsX, hsSpan + 0.05, zBoom + 0.14, 0.05, ds, "airframe/lights");

  // --- Landing Gear (tubular skids OR rugged wheeled gear) ---
  b.setGroup("landing_gear");
  const sSegs = smallSegs(ds, 14);
  if (p.landing_type === "skids") {
    const skidR = 0.055;
    const skidLen = c.fL * 0.68;
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "p" : "s";
      const sy = side * c.skidHalfW;
      // Straight runner seated at z = 0 + upturned front ski toe.
      const skidPts: Vec3[] = [
        [-skidLen * 0.45, sy, skidR],
        [skidLen * 0.34, sy, skidR],
        [skidLen * 0.5, sy, skidR + 0.24],
        [skidLen * 0.58, sy, skidR + 0.44],
      ];
      b.part(
        `skid_runner_${label}`,
        tubeAlongPath(skidPts, skidR, { radialSegs: sSegs, smoothCurve: true, samplesPerSeg: 4 }),
        { mat: darkMetal, tris: skidPts.length * 4 * sSegs * 2 },
      );
      tris += skidPts.length * 4 * sSegs * 2;
      // Front & rear angled cross-tubes tying skids into fuselage belly.
      for (const tx of [skidLen * 0.22, -skidLen * 0.26] as const) {
        b.part(
          `skid_cross_${label}_${tx > 0 ? "f" : "a"}`,
          capsule([tx, side * c.cw * 0.32, zFloor + 0.1], [tx, sy, skidR + 0.02], 0.044, 0.042, sSegs, 2),
          { mat: darkMetal, tris: triCountLoft(6, sSegs) },
        );
        tris += triCountLoft(6, sSegs);
      }
      if (ds.showSecondary) {
        b.part(
          `boarding_step_${label}`,
          roundedBox(skidLen * 0.36, 0.14, 0.032, 0.01, 1, {
            at: [0, side * (c.skidHalfW - 0.18), zFloor * 0.52],
          }),
          { mat: metalMat("alloy"), tris: triCountBox(1) },
        );
        tris += triCountBox(1);
      }
    }
  } else {
    const wR = clamp(c.ch * 0.18, 0.26, 0.38);
    const noseX = c.fL * 0.32;
    const mainX = -c.fL * 0.12;
    b.part(
      "nose_wheel_strut",
      capsule([noseX, 0, zFloor + 0.16], [noseX, 0, wR], 0.052, 0.04, sSegs, 2),
      { mat: mat("chrome"), tris: triCountLoft(6, sSegs) },
    );
    tris += triCountLoft(6, sSegs);
    tris += emitAircraftWheel(b, "heli_nose_w", noseX, 0, wR, wR, wR * 0.56, ds, "landing_gear");
    for (const side of [-1, 1] as const) {
      const label = side > 0 ? "p" : "s";
      const my = side * c.skidHalfW * 0.94;
      b.part(
        `main_wheel_strut_${label}`,
        capsule([mainX, side * c.cw * 0.42, zFloor + 0.18], [mainX, my, wR], 0.06, 0.045, sSegs, 2),
        { mat: darkMetal, tris: triCountLoft(6, sSegs) },
      );
      tris += triCountLoft(6, sSegs);
      tris += emitAircraftWheel(b, `heli_main_${label}`, mainX, my, wR, wR, wR * 0.58, ds, "landing_gear");
    }
  }

  return { script: b.build(), tris };
}

export const helicopterTemplate = defineTemplate({
  id: "helicopter",
  category: "aircraft_boats",
  title: "Helicopter",
  description:
    "Utility/search-and-rescue helicopter with panoramic cockpit glass, overhead engine doghouse, forged rotor hub and airfoil blades with droop, tail boom, conventional or Fenestron tail rotor, skids or wheeled gear, FLIR turret, and rescue hoist.",
  keywords: [
    "helicopter",
    "chopper",
    "heli",
    "rotorcraft",
    "rescue helicopter",
    "air ambulance",
    "bell",
    "airbus h145",
    "aircraft",
  ],
  unit: "m",
  params: helicopterParams,
  estimateTris: (params, detail) => buildHelicopter(params, detail).tris,
  generate: (params, detail) => buildHelicopter(params, detail).script,
});

// ===========================================================================
// 5. SPEEDBOAT
// ===========================================================================

const speedboatParams = {
  length: {
    type: "number",
    default: 8.6,
    min: 5.5,
    max: 14.0,
    step: 0.2,
    unit: "m",
    label: "Length",
    description: "Overall hull length including transom.",
  },
  beam: {
    type: "number",
    default: 2.55,
    min: 1.9,
    max: 3.8,
    step: 0.05,
    unit: "m",
    label: "Beam",
    description: "Maximum hull width at midships gunwale.",
  },
  hull_depth: {
    type: "number",
    default: 1.28,
    min: 0.9,
    max: 1.85,
    step: 0.04,
    unit: "m",
    label: "Hull Depth",
    description: "Vertical hull depth from keel bottom to sheer gunwale.",
  },
  deadrise_deg: {
    type: "number",
    default: 20,
    min: 12,
    max: 26,
    step: 1,
    unit: "deg",
    label: "Deadrise Angle",
    description: "Deep-V planing bottom angle at the transom.",
  },
  bow_flare: {
    type: "number",
    default: 0.28,
    min: 0.1,
    max: 0.45,
    step: 0.02,
    label: "Bow Flare",
    description: "Outward topside flare near the forward sheer.",
  },
  propulsion: {
    type: "enum",
    default: "outboard",
    options: ["outboard", "inboard"] as const,
    label: "Propulsion",
    description: "Transom-mounted outboard motors or inboard sterndrive.",
  },
  engine_count: {
    type: "integer",
    default: 2,
    min: 1,
    max: 3,
    step: 1,
    label: "Engine Count",
    description: "Number of outboards (1..3) or sterndrives (capped at 2).",
  },
  wake_tower: {
    type: "boolean",
    default: true,
    label: "Wakeboard Arch Tower",
    description: "Add swept anodized wake/radar arch with speakers and anchor light.",
  },
  bow_rail: {
    type: "boolean",
    default: true,
    label: "Bow Pulpit Rail",
    description: "Add split stainless steel bow safety rails.",
  },
  swim_platform: {
    type: "boolean",
    default: true,
    label: "Swim Platform",
    description: "Extend stern swim deck with telescoping boarding ladder.",
  },
  sunpad: {
    type: "boolean",
    default: true,
    label: "Aft Sunpad",
    description: "Include padded aft lounging sunpad over engine bay.",
  },
  deck_wood: {
    type: "enum",
    default: "teak",
    options: ["teak", "white", "gray"] as const,
    label: "Deck Flooring",
    description: "Teak plank, bright fiberglass white, or non-skid gray decking.",
  },
  hull_color: {
    type: "enum",
    default: "white",
    options: ["white", "navy", "red", "black", "blue", "silver", "orange"] as const,
    label: "Hull Color",
    description: "Gloss gelcoat topside hull color.",
  },
  stripe_color: {
    type: "enum",
    default: "navy",
    options: ["navy", "red", "gold", "black", "blue", "orange", "teal"] as const,
    label: "Hull Stripe",
    description: "Waterline boot stripe and topside accent swoosh color.",
  },
  upholstery: {
    type: "enum",
    default: "cream",
    options: ["cream", "gray", "tan", "navy", "red"] as const,
    label: "Upholstery",
    description: "Marine vinyl color for helm seats, benches, and sunpad.",
  },
  windshield_tint: {
    type: "enum",
    default: "smoke",
    options: ["smoke", "blue", "clear"] as const,
    label: "Windshield Tint",
    description: "Swept wrap-around windshield glazing tint.",
  },
  cleat_count: {
    type: "integer",
    default: 4,
    min: 2,
    max: 6,
    step: 2,
    label: "Mooring Cleats",
    description: "Stainless steel pop-up cleat count across both gunwales.",
  },
  fenders: {
    type: "boolean",
    default: false,
    label: "Side Fenders",
    description: "Hang cylindrical rubber dock fenders along hull flanks.",
  },
} as const;

type SpeedboatParams = InferParams<typeof speedboatParams>;

function resolveSpeedboat(p: SpeedboatParams) {
  const L = p.length;
  const B = clamp(p.beam, L * 0.22, L * 0.42);
  const H = clamp(p.hull_depth, 0.9, B * 0.65);
  const engCount = p.propulsion === "inboard" ? Math.min(2, p.engine_count) : p.engine_count;
  const cleatPairs = Math.max(1, Math.round(clamp(p.cleat_count, 2, 6) / 2));
  const deadriseRise = Math.min(H * 0.45, (B * 0.42) * Math.tan(degToRad(p.deadrise_deg)));
  return { L, B, H, hb: B * 0.5, engCount, cleatPairs, deadriseRise };
}

function marineUpholsteryMat(color: SpeedboatParams["upholstery"]): string {
  switch (color) {
    case "gray":
      return mat("fabric");
    case "tan":
      return mat("leatherTan");
    case "navy":
      return mat("fabricNavy");
    case "red":
      return mat("fabricBurgundy");
    case "cream":
    default:
      return mat("fabricLinen");
  }
}

function buildSpeedboat(p: SpeedboatParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveSpeedboat(p);
  const b = new ScriptBuilder("m", detail, "Forgen speedboat template");
  const hullMat = paintMat(p.hull_color, 0.28, 0.16, "speed_hull");
  const stripeMat = paintMat(p.stripe_color, 0.34, 0.18, "speed_stripe");
  const deckMat =
    p.deck_wood === "teak"
      ? woodMat("teak")
      : p.deck_wood === "gray"
        ? mat("plasticMatteGray")
        : mat("clearcoatWhite");
  const vinylMat = marineUpholsteryMat(p.upholstery);
  const rubMat = mat("rubber");
  const ssMat = metalMat("stainless");
  const fSegs = hullSegs(ds, 1.0);
  const bSegs = Math.max(1, ds.bevelSegs);
  const sSegs = smallSegs(ds, 16);
  let tris = 0;

  const xBow = c.L * 0.5;
  const xStern = -c.L * 0.5;

  // --- Deep-V Planing Hull ---
  b.setGroup("hull");
  const hullDefs: readonly (readonly [number, number, number, number, number])[] = [
    [xStern, c.hb * 0.88, 0.06, 0.06 + c.deadriseRise * 0.85, c.H * 0.9],
    [xStern + c.L * 0.28, c.hb * 0.98, 0.02, 0.02 + c.deadriseRise, c.H * 0.96],
    [0, c.hb, 0, c.deadriseRise * 1.08, c.H * 1.02],
    [c.L * 0.24, c.hb * 0.82, 0.04, 0.08 + c.deadriseRise * 1.2, c.H * 1.12],
    [c.L * 0.38, c.hb * 0.44, 0.22, 0.38 + c.deadriseRise * 0.9, c.H * 1.2],
    [xBow - 0.15, c.hb * 0.1, 0.58, 0.82, c.H * 1.24],
    [xBow, 0.04, c.H * 0.98, c.H * 1.12, c.H * 1.26],
  ];
  const hullStations: LoftStation[] = hullDefs.map(([x, hw, kz, cz, dz]) => ({
    pos: x,
    profile: marineHullProfile({
      halfBeam: hw,
      keelZ: kz,
      chineZ: cz,
      deckZ: dz,
      chineRatio: 0.84,
      bottomFullness: 1.08,
      topsideFlare: p.bow_flare,
      deckCamber: 0.03 * hw,
      count: fSegs,
    }),
  }));
  b.part("planing_hull", loftRaw(hullStations, "x", { count: fSegs, smoothAngle: 44 }), {
    mat: hullMat,
    tris: triCountLoft(hullStations.length, fSegs),
  });
  tris += triCountLoft(hullStations.length, fSegs);

  // Accent topside hull stripe & heavy rubber sheer rub-rail wrapping both sides.
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "p" : "s";
    const stripePts: Vec3[] = hullDefs.slice(0, 6).map(([x, hw, , , dz]) => [
      x,
      side * (hw * 0.985),
      dz - c.H * 0.28,
    ]);
    b.part(
      `hull_stripe_${label}`,
      tubeAlongPath(stripePts, 0.065, { radialSegs: Math.max(8, sSegs - 2), smoothCurve: true, samplesPerSeg: 4 }),
      { mat: stripeMat, tris: stripePts.length * 4 * sSegs * 2 },
    );
    const railPts: Vec3[] = hullDefs.map(([x, hw, , , dz]) => [x, side * (hw + 0.01), dz]);
    b.part(
      `rub_rail_${label}`,
      tubeAlongPath(railPts, 0.048, { radialSegs: Math.max(8, sSegs - 2), smoothCurve: true, samplesPerSeg: 4 }),
      { mat: rubMat, tris: railPts.length * 4 * sSegs * 2 },
    );
    tris += 2 * stripePts.length * 4 * sSegs * 2;
  }

  // Swim platform & telescoping stainless boarding ladder.
  if (p.swim_platform) {
    const platL = clamp(c.L * 0.1, 0.65, 1.15);
    b.part(
      "swim_platform",
      chamferedPlate(platL, c.B * 0.78, 0.12, 0.16, 0.025, detail, {
        z0: c.H * 0.34,
        at: [xStern - platL * 0.42, 0, 0],
      }),
      { mat: deckMat, tris: triCountBox(bSegs) * 2 },
    );
    tris += triCountBox(bSegs) * 2;
    if (ds.showSecondary) {
      for (const s of [-0.18, 0.18] as const) {
        b.part(
          `swim_ladder_rail_${s > 0 ? "p" : "s"}`,
          capsule([xStern - platL * 0.88, s, c.H * 0.36], [xStern - platL * 0.88, s, 0.14], 0.018, 0.018, sSegs, 2),
          { mat: ssMat, tris: triCountLoft(6, sSegs) },
        );
        tris += triCountLoft(6, sSegs);
      }
      for (let r = 0; r < 2; r++) {
        b.part(
          `swim_ladder_rung_${r}`,
          roundedCyl(0.016, 0.36, 0.005, 8, 1, {
            axis: "y",
            z0: -0.18,
            at: [xStern - platL * 0.88, 0, 0.18 + r * 0.16],
          }),
          { mat: rubMat, tris: triCountRevolve(6, 8) },
        );
        tris += triCountRevolve(6, 8);
      }
    }
  }

  // --- Teak Cockpit Sole, Foredeck Hatch, Helm & Upholstery ---
  b.setGroup("deck/cockpit");
  b.part(
    "cockpit_floor",
    roundedBox(c.L * 0.56, c.B * 0.74, 0.08, 0.08, 1, { at: [-c.L * 0.1, 0, c.H * 0.88] }),
    { mat: deckMat, tris: triCountBox(1) },
  );
  // Sculpted sunpad over engine compartment aft.
  if (p.sunpad) {
    b.part(
      "aft_sunpad",
      roundedBox(c.L * 0.18, c.B * 0.78, 0.22, 0.08, Math.min(2, bSegs), {
        at: [xStern + c.L * 0.13, 0, c.H * 1.0],
      }),
      { mat: vinylMat, tris: triCountBox(Math.min(2, bSegs)) },
    );
    tris += triCountBox(Math.min(2, bSegs));
  }
  // Aft bench sofa + dual captain/copilot bucket seats.
  b.part(
    "aft_bench_seat",
    roundedBox(0.56, c.B * 0.72, 0.28, 0.08, Math.min(2, bSegs), {
      at: [xStern + c.L * 0.26, 0, c.H * 0.98],
    }),
    { mat: vinylMat, tris: triCountBox(Math.min(2, bSegs)) },
  );
  tris += triCountBox(1) + triCountBox(Math.min(2, bSegs));
  for (const side of [-1, 1] as const) {
    const sy = side * c.hb * 0.42;
    b.part(
      `bucket_seat_${side > 0 ? "p" : "s"}`,
      roundedBox(0.58, 0.54, 0.18, 0.06, Math.min(2, bSegs), { at: [c.L * 0.0, sy, c.H * 1.05] }),
      { mat: vinylMat, tris: triCountBox(Math.min(2, bSegs)) },
    );
    b.part(
      `bucket_back_${side > 0 ? "p" : "s"}`,
      roundedBox(0.16, 0.52, 0.52, 0.06, Math.min(2, bSegs), {
        rot: [0, -14, 0],
        at: [-0.22, sy, c.H * 1.32],
      }),
      { mat: vinylMat, tris: triCountBox(Math.min(2, bSegs)) },
    );
    tris += 2 * triCountBox(Math.min(2, bSegs));
  }

  // Helm dashboard console, steering wheel & chartplotter screen.
  b.part(
    "helm_console",
    roundedBox(0.75, c.B * 0.34, 0.52, 0.08, Math.min(2, bSegs), {
      at: [c.L * 0.11, -c.hb * 0.42, c.H * 1.18],
    }),
    { mat: mat("plasticMatte"), tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "helm_plotter",
    roundedBox(0.06, 0.32, 0.18, 0.015, 1, {
      rot: [0, -28, 0],
      at: [c.L * 0.11 - 0.36, -c.hb * 0.42, c.H * 1.32],
    }),
    { mat: mat("emissiveScreen"), tris: triCountBox(1) },
  );
  b.part(
    "steering_wheel",
    torusRing(0.18, 0.022, smallSegs(ds, 20), 8, {
      rot: [0, 62, 0],
      at: [c.L * 0.11 - 0.45, -c.hb * 0.42, c.H * 1.24],
    }),
    { mat: ssMat, tris: triCountTorus(smallSegs(ds, 20), 8) },
  );
  tris += triCountBox(Math.min(2, bSegs)) + triCountBox(1) + triCountTorus(smallSegs(ds, 20), 8);

  // Swept wrap-around windshield + stainless frame.
  const wsPts: Vec3[] = [
    [c.L * 0.06, c.hb * 0.86, c.H * 1.18],
    [c.L * 0.16, c.hb * 0.72, c.H * 1.32],
    [c.L * 0.22, 0, c.H * 1.38],
    [c.L * 0.16, -c.hb * 0.72, c.H * 1.32],
    [c.L * 0.06, -c.hb * 0.86, c.H * 1.18],
  ];
  b.part(
    "windshield_frame",
    tubeAlongPath(wsPts, 0.032, { radialSegs: Math.max(8, sSegs - 2), smoothCurve: true, samplesPerSeg: 4 }),
    { mat: ssMat, tris: wsPts.length * 4 * sSegs * 2 },
  );
  b.part(
    "windshield_center_glass",
    roundedBox(0.55, c.B * 0.56, 0.04, 0.02, 1, {
      rot: [0, -34, 0],
      at: [c.L * 0.17, 0, c.H * 1.24],
    }),
    { mat: canopyGlassMat(p.windshield_tint), tris: triCountBox(1) },
  );
  for (const side of [-1, 1] as const) {
    b.part(
      `windshield_side_${side > 0 ? "p" : "s"}`,
      roundedBox(0.95, 0.04, 0.42, 0.02, 1, {
        rot: [side * 16, -12, side * 12],
        at: [c.L * 0.09, side * c.hb * 0.72, c.H * 1.2],
      }),
      { mat: canopyGlassMat(p.windshield_tint), tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }
  tris += wsPts.length * 4 * sSegs * 2 + triCountBox(1);

  // Flush foredeck hatch.
  tris += emitHatch(
    b,
    "foredeck_hatch",
    c.L * 0.3,
    0,
    c.H * 1.15,
    0.58,
    0.58,
    0.06,
    0.04,
    ds,
    "deck/cockpit",
    metalMat("aluminum"),
    mat("glassSmoke"),
  );

  // --- Wakeboard / Radar Arch Tower ---
  if (p.wake_tower) {
    b.setGroup("deck/tower");
    const tZ = c.H * 2.16;
    const archPts: Vec3[] = [
      [-c.L * 0.08, c.hb * 0.84, c.H * 1.04],
      [-c.L * 0.14, c.hb * 0.68, tZ * 0.88],
      [-c.L * 0.16, 0, tZ],
      [-c.L * 0.14, -c.hb * 0.68, tZ * 0.88],
      [-c.L * 0.08, -c.hb * 0.84, c.H * 1.04],
    ];
    b.part(
      "wake_arch_main",
      tubeAlongPath(archPts, 0.052, { radialSegs: sSegs, smoothCurve: true, samplesPerSeg: 5 }),
      { mat: metalMat("anodized_black"), tris: archPts.length * 5 * sSegs * 2 },
    );
    b.part(
      "tower_anchor_light",
      ellipsoid(0.05, 0.05, 0.075, 12, 8, { at: [-c.L * 0.16, 0, tZ + 0.12] }),
      { mat: mat("emissiveCool"), tris: triCountSphere(12, 8) },
    );
    tris += archPts.length * 5 * sSegs * 2 + triCountSphere(12, 8);
    if (ds.showSecondary) {
      for (const side of [-1, 1] as const) {
        b.part(
          `wake_speaker_${side > 0 ? "p" : "s"}`,
          roundedCyl(0.11, 0.24, 0.03, sSegs, 1, {
            axis: "x",
            z0: -c.L * 0.16 - 0.12,
            at: [0, side * c.hb * 0.42, tZ - 0.16],
          }),
          { mat: mat("plasticGlossBlack"), tris: triCountRevolve(6, sSegs) },
        );
        tris += triCountRevolve(6, sSegs);
      }
    }
  }

  // --- Bow Split Safety Rails, Cleats, Nav Lights & Fenders ---
  b.setGroup("deck/hardware");
  if (p.bow_rail) {
    for (const side of [-1, 1] as const) {
      const rPts: Vec3[] = [
        [c.L * 0.18, side * c.hb * 0.82, c.H * 1.09],
        [c.L * 0.29, side * c.hb * 0.62, c.H * 1.15],
        [c.L * 0.4, side * c.hb * 0.34, c.H * 1.2],
        [xBow - 0.12, side * 0.14, c.H * 1.24],
      ];
      tris += emitRailingRun(b, `bow_rail_${side > 0 ? "p" : "s"}`, rPts, 0.32, 0.02, ds, "deck/hardware", {
        midRail: false,
      });
    }
  }
  const cleatPts: Vec3[] = [];
  for (let i = 0; i < c.cleatPairs; i++) {
    const cx = lerp(xStern + c.L * 0.12, c.L * 0.34, c.cleatPairs > 1 ? i / (c.cleatPairs - 1) : 0.5);
    const cy = c.hb * (cx > c.L * 0.2 ? 0.64 : 0.9);
    const cz = c.H * (cx > c.L * 0.2 ? 1.12 : 1.0);
    cleatPts.push([cx, cy, cz], [cx, -cy, cz]);
  }
  tris += emitCleat(b, "deck_cleat", cleatPts, 0.42, ds, "deck/hardware");
  tris += emitNavLights(b, "speed_nav", c.L * 0.3, c.hb * 0.72, c.H * 1.12, 0.04, ds, "deck/hardware");

  if (p.fenders) {
    for (const side of [-1, 1] as const) {
      for (const fx of [-c.L * 0.14, c.L * 0.16] as const) {
        b.part(
          `fender_${fx > 0 ? "f" : "a"}_${side > 0 ? "p" : "s"}`,
          roundedCyl(0.11, 0.46, 0.09, sSegs, 2, { at: [fx, side * (c.hb + 0.12), c.H * 0.52] }),
          { mat: mat("plasticGlossWhite"), tris: triCountRevolve(8, sSegs) },
        );
        tris += triCountRevolve(8, sSegs);
      }
    }
  }

  // --- Propulsion (1..3 Outboard Motors OR Sterndrive Outdrives) ---
  b.setGroup("propulsion");
  const spread = c.engCount === 1 ? [0] : c.engCount === 2 ? [-0.46, 0.46] : [-0.74, 0, 0.74];
  for (let i = 0; i < spread.length; i++) {
    const ey = spread[i]!;
    if (p.propulsion === "outboard") {
      const mx = xStern - 0.32;
      b.part(
        `outboard_cowl_${i}`,
        roundedBox(0.68, 0.42, 0.56, 0.12, Math.min(3, bSegs), { at: [mx, ey, c.H * 1.06] }),
        { mat: mat("plasticGlossBlack"), tris: triCountBox(Math.min(3, bSegs)) },
      );
      b.part(
        `outboard_leg_${i}`,
        roundedBox(0.32, 0.16, 0.85, 0.04, 1, { at: [mx + 0.04, ey, c.H * 0.48] }),
        { mat: mat("anodizedBlack"), tris: triCountBox(1) },
      );
      b.part(
        `outboard_gearcase_${i}`,
        ellipsoid(0.28, 0.09, 0.1, sSegs, 8, { at: [mx + 0.04, ey, 0.14] }),
        { mat: mat("anodizedBlack"), tris: triCountSphere(sSegs, 8) },
      );
      b.part(
        `outboard_prop_${i}`,
        roundedCyl(0.16, 0.09, 0.015, 10, 1, { axis: "x", z0: mx - 0.24, at: [0, ey, 0.14] }),
        { mat: ssMat, tris: triCountRevolve(6, 10) },
      );
      tris += triCountBox(Math.min(3, bSegs)) + triCountBox(1) + triCountSphere(sSegs, 8) + triCountRevolve(6, 10);
    } else {
      const sx = xStern - 0.22;
      b.part(
        `sterndrive_${i}`,
        roundedBox(0.42, 0.22, 0.58, 0.05, 1, { at: [sx, ey, 0.34] }),
        { mat: mat("anodizedBlack"), tris: triCountBox(1) },
      );
      b.part(
        `sterndrive_prop_${i}`,
        roundedCyl(0.17, 0.1, 0.018, 10, 1, { axis: "x", z0: sx - 0.24, at: [0, ey, 0.18] }),
        { mat: metalMat("bronze"), tris: triCountRevolve(6, 10) },
      );
      tris += triCountBox(1) + triCountRevolve(6, 10);
    }
  }

  return { script: b.build(), tris };
}

export const speedboatTemplate = defineTemplate({
  id: "speedboat",
  category: "aircraft_boats",
  title: "Speedboat",
  description:
    "Deep-V planing sport cruiser with rub rail, swim platform and ladder, swept wrap-around windshield, teak sole, helm console with plotter and wheel, bucket seats, wakeboard tower, bow rails, cleats, and outboard or sterndrive propulsion.",
  keywords: [
    "speedboat",
    "speed boat",
    "motorboat",
    "powerboat",
    "wake boat",
    "sport boat",
    "launch",
    "boat",
    "watercraft",
  ],
  unit: "m",
  params: speedboatParams,
  estimateTris: (params, detail) => buildSpeedboat(params, detail).tris,
  generate: (params, detail) => buildSpeedboat(params, detail).script,
});

// ===========================================================================
// 6. SAILBOAT
// ===========================================================================

const sailboatParams = {
  length: {
    type: "number",
    default: 12.4,
    min: 7.5,
    max: 22.0,
    step: 0.4,
    unit: "m",
    label: "Hull Length",
    description: "Length overall of the yacht hull from bow stem to transom.",
  },
  beam: {
    type: "number",
    default: 3.85,
    min: 2.3,
    max: 6.2,
    step: 0.1,
    unit: "m",
    label: "Beam",
    description: "Maximum hull beam.",
  },
  freeboard: {
    type: "number",
    default: 1.18,
    min: 0.75,
    max: 1.75,
    step: 0.04,
    unit: "m",
    label: "Freeboard",
    description: "Height from waterline up to deck gunwale.",
  },
  draft: {
    type: "number",
    default: 2.05,
    min: 1.1,
    max: 3.4,
    step: 0.05,
    unit: "m",
    label: "Draft",
    description: "Total vertical depth from waterline down to keel ballast tip (z = 0).",
  },
  keel_type: {
    type: "enum",
    default: "fin",
    options: ["fin", "wing", "shoal"] as const,
    label: "Keel Type",
    description: "Deep torpedo fin keel, hydrofoil wing keel, or stub shoal keel.",
  },
  mast_height: {
    type: "number",
    default: 15.8,
    min: 9.0,
    max: 28.0,
    step: 0.4,
    unit: "m",
    label: "Mast Height",
    description: "Height of the main mast above the cabin deck.",
  },
  spreader_pairs: {
    type: "integer",
    default: 2,
    min: 1,
    max: 3,
    step: 1,
    label: "Spreader Pairs",
    description: "Number of mast spreader cross-arm tiers.",
  },
  sails_up: {
    type: "boolean",
    default: true,
    label: "Sails Raised",
    description: "Hoist full billowed mainsail and jib (or stow with boom bag).",
  },
  sail_trim_deg: {
    type: "number",
    default: 18,
    min: 0,
    max: 45,
    step: 1,
    unit: "deg",
    label: "Sail Trim Angle",
    description: "Wind angle swinging the boom and clews off centerline.",
  },
  sail_billow: {
    type: "number",
    default: 0.11,
    min: 0.04,
    max: 0.22,
    step: 0.01,
    label: "Sail Billow",
    description: "Aerodynamic windward camber ratio of the sails.",
  },
  rig_type: {
    type: "enum",
    default: "sloop",
    options: ["sloop", "cutter", "ketch"] as const,
    label: "Rig Type",
    description: "Single-mast sloop, inner-stay cutter, or twin-mast ketch.",
  },
  helm_count: {
    type: "enum",
    default: "2",
    options: ["1", "2"] as const,
    label: "Helm Wheels",
    description: "Single center wheel or twin offshore pedestals (beam >= 3m).",
  },
  hull_color: {
    type: "enum",
    default: "navy",
    options: ["navy", "white", "blue", "burgundy", "green", "black", "cream"] as const,
    label: "Hull Color",
    description: "Topside gelcoat hull paint.",
  },
  stripe_color: {
    type: "enum",
    default: "white",
    options: ["white", "gold", "red", "silver", "cream"] as const,
    label: "Cove & Boot Stripe",
    description: "Accent waterline boot stripe and hull sheer cove line.",
  },
  deck_wood: {
    type: "enum",
    default: "teak",
    options: ["teak", "white", "oak"] as const,
    label: "Deck Surface",
    description: "Cockpit benches and foredeck planking.",
  },
  sail_color: {
    type: "enum",
    default: "cream",
    options: ["cream", "white", "gray", "black"] as const,
    label: "Sail Cloth",
    description: "Dacron cream/white or carbon-laminate dark racing sails.",
  },
  railing_enabled: {
    type: "boolean",
    default: true,
    label: "Lifelines & Pulpits",
    description: "Include stainless bow pulpit, stern pushpit, stanchions, and lifelines.",
  },
  coachroof_windows: {
    type: "integer",
    default: 3,
    min: 2,
    max: 5,
    step: 1,
    label: "Salon Windows",
    description: "Number of tinted coachroof portlights per side.",
  },
} as const;

type SailboatParams = InferParams<typeof sailboatParams>;

function resolveSailboat(p: SailboatParams) {
  const L = p.length;
  const B = clamp(p.beam, L * 0.24, L * 0.42);
  const mastH = clamp(p.mast_height, L * 1.05, L * 1.65);
  const draft = clamp(p.draft, 1.1, Math.min(3.4, L * 0.28));
  const helmCount = p.helm_count === "2" && B >= 3.0 ? 2 : 1;
  const hullBottomZ = draft * 0.44;
  const deckZ = draft + p.freeboard;
  return { L, B, hb: B * 0.5, mastH, draft, hullBottomZ, deckZ, helmCount };
}

function buildSailboat(p: SailboatParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveSailboat(p);
  const b = new ScriptBuilder("m", detail, "Forgen sailboat template");
  const hullMat = paintMat(p.hull_color, 0.28, 0.17, "sail_hull");
  const stripeMat = paintMat(p.stripe_color, 0.24, 0.22, "sail_stripe");
  const bottomMat = customMat("antifoul_oxide", [0.44, 0.1, 0.09], 0.05, 0.58);
  const deckMat = p.deck_wood === "teak" ? woodMat("teak") : p.deck_wood === "oak" ? woodMat("oak") : mat("clearcoatWhite");
  const sailMat =
    p.sail_color === "black"
      ? customMat("sail_carbon", [0.1, 0.11, 0.13], 0.16, 0.54)
      : p.sail_color === "gray"
        ? customMat("sail_gray", [0.56, 0.58, 0.6], 0.08, 0.62)
        : p.sail_color === "white"
          ? mat("fabricLinen", { color: [0.94, 0.94, 0.92] })
          : mat("fabricLinen", { color: [0.91, 0.87, 0.78] });
  const mastMat = metalMat("aluminum");
  const ssMat = metalMat("stainless");
  const fSegs = hullSegs(ds, 1.0);
  const sSegs = smallSegs(ds, 16);
  const bSegs = Math.max(1, ds.bevelSegs);
  let tris = 0;

  const xBow = c.L * 0.5;
  const xStern = -c.L * 0.5;

  // --- Wineglass Monohull ---
  b.setGroup("hull");
  const hullDefs: readonly (readonly [number, number, number, number, number])[] = [
    [xStern, c.hb * 0.74, c.draft - 0.04, c.draft + 0.16, c.deckZ * 0.97],
    [xStern + c.L * 0.2, c.hb * 0.94, c.hullBottomZ + 0.12, c.draft - 0.1, c.deckZ * 0.985],
    [0, c.hb, c.hullBottomZ, c.draft - 0.18, c.deckZ],
    [c.L * 0.22, c.hb * 0.84, c.hullBottomZ + 0.08, c.draft - 0.12, c.deckZ + 0.12],
    [c.L * 0.38, c.hb * 0.42, c.draft - 0.36, c.draft + 0.18, c.deckZ + 0.24],
    [xBow - 0.12, 0.09, c.draft + 0.12, c.deckZ - 0.25, c.deckZ + 0.32],
    [xBow, 0.03, c.deckZ - 0.2, c.deckZ + 0.05, c.deckZ + 0.35],
  ];
  const hullStations: LoftStation[] = hullDefs.map(([x, hw, kz, cz, dz]) => ({
    pos: x,
    profile: marineHullProfile({
      halfBeam: hw,
      keelZ: kz,
      chineZ: cz,
      deckZ: dz,
      chineRatio: 0.9,
      bottomFullness: 0.65,
      topsideFlare: 0.08,
      deckCamber: 0.04 * hw,
      count: fSegs,
    }),
  }));
  b.part("yacht_hull", loftRaw(hullStations, "x", { count: fSegs, smoothAngle: 52 }), {
    mat: hullMat,
    tris: triCountLoft(hullStations.length, fSegs),
  });
  tris += triCountLoft(hullStations.length, fSegs);

  // Boot stripe & teak sheer deck pad.
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "p" : "s";
    const bootPts: Vec3[] = hullDefs.slice(0, 5).map(([x, hw]) => [x, side * (hw * 0.98), c.draft + 0.1]);
    b.part(
      `boot_stripe_${label}`,
      tubeAlongPath(bootPts, 0.045, { radialSegs: Math.max(8, sSegs - 2), smoothCurve: true, samplesPerSeg: 4 }),
      { mat: stripeMat, tris: bootPts.length * 4 * sSegs * 2 },
    );
    tris += bootPts.length * 4 * sSegs * 2;
  }

  // Fin / Wing / Shoal keel resting at z = 0 + spade rudder aft!
  const kRootC = p.keel_type === "shoal" ? c.L * 0.28 : c.L * 0.19;
  const kTipC = p.keel_type === "shoal" ? c.L * 0.22 : c.L * 0.12;
  b.part(
    "keel_fin",
    loftFinZ({
      z0: p.keel_type === "fin" ? 0.14 : 0.04,
      z1: c.hullBottomZ + 0.24,
      xRootLE: c.L * 0.08,
      yCenter: 0,
      rootChord: kRootC,
      tipChord: kTipC,
      sweepBack: p.keel_type === "shoal" ? 0.35 : 0.65,
      thicknessRoot: 0.14,
      stations: 3,
      segs: Math.max(10, Math.round(fSegs * 0.6)),
      minThickness: 0.06,
    }),
    { mat: bottomMat, tris: triCountLoft(3, Math.max(10, Math.round(fSegs * 0.6))) },
  );
  tris += triCountLoft(3, Math.max(10, Math.round(fSegs * 0.6)));

  if (p.keel_type === "fin") {
    b.part(
      "keel_bulb",
      ellipsoid(kTipC * 0.72, 0.24, 0.19, sSegs, 10, { at: [c.L * 0.08 - 0.65 - kTipC * 0.42, 0, 0.19] }),
      { mat: bottomMat, tris: triCountSphere(sSegs, 10) },
    );
    tris += triCountSphere(sSegs, 10);
  } else if (p.keel_type === "wing") {
    b.part(
      "keel_wings",
      roundedBox(kTipC * 0.9, 1.35, 0.09, 0.03, 1, { at: [c.L * 0.08 - 0.65 - kTipC * 0.45, 0, 0.05] }),
      { mat: bottomMat, tris: triCountBox(1) },
    );
    tris += triCountBox(1);
  }

  // Spade rudder blade aft.
  b.part(
    "spade_rudder",
    loftFinZ({
      z0: c.hullBottomZ * 0.85,
      z1: c.draft + 0.18,
      xRootLE: xStern + c.L * 0.13,
      yCenter: 0,
      rootChord: c.L * 0.075,
      tipChord: c.L * 0.042,
      sweepBack: 0.18,
      thicknessRoot: 0.14,
      stations: 2,
      segs: Math.max(10, Math.round(fSegs * 0.55)),
      minThickness: 0.04,
    }),
    { mat: bottomMat, tris: triCountLoft(2, Math.max(10, Math.round(fSegs * 0.55))) },
  );
  tris += triCountLoft(2, Math.max(10, Math.round(fSegs * 0.55)));

  // --- Coachroof Cabin Trunk, Deck Hatches & Cockpit ---
  b.setGroup("deck/cabin");
  const cabL = c.L * 0.4;
  const cabW = c.B * 0.58;
  const cabH = 0.58;
  const cabX = c.L * 0.06;
  b.part(
    "coachroof_trunk",
    roundedBox(cabL, cabW, cabH, 0.22, Math.min(3, bSegs), {
      edges: "all",
      at: [cabX, 0, c.deckZ + cabH * 0.35],
    }),
    { mat: mat("clearcoatWhite"), tris: triCountBox(Math.min(3, bSegs)) },
  );
  tris += triCountBox(Math.min(3, bSegs));

  // Tinted coachroof salon windows.
  const winCount = clamp(p.coachroof_windows, 2, 5);
  for (let i = 0; i < winCount; i++) {
    const wx = lerp(cabX - cabL * 0.32, cabX + cabL * 0.28, winCount > 1 ? i / (winCount - 1) : 0.5);
    for (const side of [-1, 1] as const) {
      b.part(
        `salon_win_${i}_${side > 0 ? "p" : "s"}`,
        roundedBox(cabL / (winCount * 1.65), 0.06, 0.2, 0.04, 1, {
          at: [wx, side * (cabW * 0.49), c.deckZ + cabH * 0.42],
        }),
        { mat: mat("glassSmoke"), tris: triCountBox(1) },
      );
      tris += triCountBox(1);
    }
  }
  tris += emitHatch(
    b,
    "fore_deck_hatch",
    cabX + cabL * 0.42 + 0.65,
    0,
    c.deckZ + 0.14,
    0.58,
    0.58,
    0.07,
    0.04,
    ds,
    "deck/cabin",
    metalMat("aluminum"),
    mat("glassSmoke"),
  );

  // Cockpit benches + helm pedestal(s) & spoked stainless wheels.
  b.part(
    "cockpit_sole",
    roundedBox(c.L * 0.28, c.B * 0.64, 0.08, 0.06, 1, { at: [xStern + c.L * 0.2, 0, c.deckZ - 0.02] }),
    { mat: deckMat, tris: triCountBox(1) },
  );
  tris += triCountBox(1);
  const wheelYs = c.helmCount === 2 ? [-c.hb * 0.42, c.hb * 0.42] : [0];
  for (let i = 0; i < wheelYs.length; i++) {
    const wy = wheelYs[i]!;
    const wx = xStern + c.L * 0.13;
    b.part(
      `helm_pedestal_${i}`,
      roundedCyl(0.11, 0.92, 0.02, sSegs, 1, { z0: c.deckZ, at: [wx, wy, 0] }),
      { mat: mat("clearcoatWhite"), tris: triCountRevolve(6, sSegs) },
    );
    b.part(
      `helm_wheel_${i}`,
      torusRing(0.42, 0.024, Math.max(14, sSegs), 8, { rot: [0, 90, 0], at: [wx - 0.18, wy, c.deckZ + 0.88] }),
      { mat: ssMat, tris: triCountTorus(Math.max(14, sSegs), 8) },
    );
    tris += triCountRevolve(6, sSegs) + triCountTorus(Math.max(14, sSegs), 8);
    if (ds.showSecondary) {
      for (let sp = 0; sp < 6; sp++) {
        const a = (sp * Math.PI) / 3;
        b.part(
          `wheel_spoke_${i}_${sp}`,
          capsule(
            [wx - 0.18, wy, c.deckZ + 0.88],
            [wx - 0.18, wy + 0.41 * Math.cos(a), c.deckZ + 0.88 + 0.41 * Math.sin(a)],
            0.012,
            0.012,
            6,
            1,
          ),
          { mat: ssMat, tris: triCountLoft(5, 6) },
        );
        tris += triCountLoft(5, 6);
      }
    }
  }

  // Primary sheet winches on coaming.
  if (ds.showSecondary) {
    for (const side of [-1, 1] as const) {
      b.part(
        `winch_${side > 0 ? "p" : "s"}`,
        roundedCyl(0.11, 0.19, 0.02, sSegs, 1, {
          z0: c.deckZ + 0.06,
          at: [xStern + c.L * 0.28, side * c.hb * 0.72, 0],
        }),
        { mat: metalMat("chrome"), tris: triCountRevolve(6, sSegs) },
      );
      tris += triCountRevolve(6, sSegs);
    }
  }

  // --- Lifelines, Pulpits & Cleats ---
  if (p.railing_enabled) {
    b.setGroup("deck/railings");
    for (const side of [-1, 1] as const) {
      const rPts: Vec3[] = [
        [xStern + 0.25, side * c.hb * 0.74, c.deckZ],
        [xStern + c.L * 0.26, side * c.hb * 0.94, c.deckZ + 0.02],
        [0, side * c.hb * 0.96, c.deckZ + 0.05],
        [c.L * 0.22, side * c.hb * 0.8, c.deckZ + 0.14],
        [c.L * 0.4, side * c.hb * 0.36, c.deckZ + 0.25],
        [xBow - 0.12, side * 0.14, c.deckZ + 0.34],
      ];
      tris += emitRailingRun(b, `lifeline_${side > 0 ? "p" : "s"}`, rPts, 0.62, 0.02, ds, "deck/railings");
    }
  }
  tris += emitNavLights(b, "sail_nav", xBow - 0.28, 0.22, c.deckZ + 0.66, 0.045, ds, "deck/hardware");
  tris += emitCleat(
    b,
    "sail_cleat",
    [
      [xStern + 0.5, c.hb * 0.68, c.deckZ + 0.04],
      [xStern + 0.5, -c.hb * 0.68, c.deckZ + 0.04],
      [xBow - 0.85, c.hb * 0.36, c.deckZ + 0.26],
      [xBow - 0.85, -c.hb * 0.36, c.deckZ + 0.26],
    ],
    0.48,
    ds,
    "deck/hardware",
  );

  // --- Mast, Spreaders, Boom, Rigging & Billowed Lofted Sails ---
  b.setGroup("rig");
  const mastX = c.L * 0.1;
  const mastBaseZ = c.deckZ + cabH * 0.8;
  const mastTopZ = mastBaseZ + c.mastH;
  const boomZ = mastBaseZ + 1.55;
  const boomLen = c.L * 0.37;
  const trimRad = degToRad(p.sail_trim_deg);

  b.part(
    "main_mast",
    capsule([mastX, 0, mastBaseZ - 0.2], [mastX, 0, mastTopZ], 0.115, 0.068, sSegs, 2),
    { mat: mastMat, tris: triCountLoft(6, sSegs) },
  );
  b.part(
    "masthead_light",
    ellipsoid(0.055, 0.055, 0.08, 12, 8, { at: [mastX, 0, mastTopZ + 0.16] }),
    { mat: mat("emissiveCool"), tris: triCountSphere(12, 8) },
  );
  tris += triCountLoft(6, sSegs) + triCountSphere(12, 8);

  // Boom swung out by `sail_trim_deg`.
  const boomEndX = mastX - boomLen * Math.cos(trimRad);
  const boomEndY = boomLen * Math.sin(trimRad);
  b.part(
    "main_boom",
    capsule([mastX, 0, boomZ], [boomEndX, boomEndY, boomZ + 0.08], 0.072, 0.055, sSegs, 2),
    { mat: mastMat, tris: triCountLoft(6, sSegs) },
  );
  tris += triCountLoft(6, sSegs);

  // Spreaders.
  const spPairs = clamp(p.spreader_pairs, 1, 3);
  for (let i = 0; i < spPairs; i++) {
    const f = (i + 1) / (spPairs + 1);
    const sz = lerp(boomZ + 1.5, mastTopZ - 1.2, f);
    const sw = c.hb * lerp(0.95, 0.56, f);
    for (const side of [-1, 1] as const) {
      b.part(
        `spreader_${i}_${side > 0 ? "p" : "s"}`,
        capsule([mastX, 0, sz], [mastX - 0.14, side * sw, sz + 0.06], 0.036, 0.022, 8, 2),
        { mat: mastMat, tris: triCountLoft(6, 8) },
      );
      tris += triCountLoft(6, 8);
    }
  }

  // Standing wire rigging (forestay, backstay, shrouds).
  b.part(
    "forestay",
    capsule([mastX, 0, mastTopZ - 0.3], [xBow - 0.08, 0, c.deckZ + 0.38], 0.016, 0.016, 8, 1),
    { mat: ssMat, tris: triCountLoft(5, 8) },
  );
  b.part(
    "backstay",
    capsule([mastX, 0, mastTopZ - 0.1], [xStern + 0.12, 0, c.deckZ + 0.12], 0.015, 0.015, 8, 1),
    { mat: ssMat, tris: triCountLoft(5, 8) },
  );
  for (const side of [-1, 1] as const) {
    b.part(
      `shroud_${side > 0 ? "p" : "s"}`,
      capsule([mastX, 0, mastTopZ - 0.4], [mastX - 0.25, side * c.hb * 0.92, c.deckZ + 0.06], 0.014, 0.014, 8, 1),
      { mat: ssMat, tris: triCountLoft(5, 8) },
    );
    tris += triCountLoft(5, 8);
  }
  tris += 2 * triCountLoft(5, 8);

  if (p.rig_type === "cutter") {
    b.part(
      "cutter_inner_stay",
      capsule([mastX, 0, lerp(boomZ, mastTopZ, 0.72)], [xBow - c.L * 0.14, 0, c.deckZ + 0.26], 0.014, 0.014, 8, 1),
      { mat: ssMat, tris: triCountLoft(5, 8) },
    );
    tris += triCountLoft(5, 8);
  }

  // Optional Mizzen mast on ketch rig.
  const mizX = xStern + c.L * 0.18;
  const mizH = c.mastH * 0.62;
  if (p.rig_type === "ketch") {
    b.part(
      "mizzen_mast",
      capsule([mizX, 0, c.deckZ - 0.05], [mizX, 0, c.deckZ + mizH], 0.08, 0.048, sSegs, 2),
      { mat: mastMat, tris: triCountLoft(6, sSegs) },
    );
    b.part(
      "mizzen_boom",
      capsule([mizX, 0, boomZ - 0.15], [mizX - c.L * 0.19 * Math.cos(trimRad), c.L * 0.19 * Math.sin(trimRad), boomZ - 0.08], 0.052, 0.042, sSegs, 2),
      { mat: mastMat, tris: triCountLoft(6, sSegs) },
    );
    tris += 2 * triCountLoft(6, sSegs);
  }

  // Billowed watertight 3D lofted sails (or reefed sail cover bag!).
  b.setGroup("sails");
  const sailSegs = Math.round(clamp(ds.loftSegs * 0.78, 12, 36));
  const sailSt = Math.max(8, Math.round(ds.loftStations * 1.1));
  if (p.sails_up) {
    // Mainsail
    const mainStations: LoftStation[] = [];
    for (let i = 0; i < sailSt; i++) {
      const t = i / (sailSt - 1);
      const z = lerp(boomZ + 0.08, mastTopZ - 0.25, t);
      const chord = Math.max(0.28, lerp(boomLen * 0.96, 0.34, Math.pow(t, 0.92)));
      const billow = chord * p.sail_billow * 0.55 * Math.sin(Math.PI * (0.1 + 0.85 * t));
      mainStations.push({
        pos: z,
        profile: sailProfile({
          chord,
          luffX: mastX - 0.08,
          luffY: 0,
          billowY: billow,
          thickness: clamp(chord * 0.015, 0.032, 0.068),
          trimAngleDeg: -p.sail_trim_deg,
          count: sailSegs,
        }),
      });
    }
    b.part("mainsail", loftRaw(mainStations, "z", { count: sailSegs, smoothAngle: 58 }), {
      mat: sailMat,
      tris: triCountLoft(sailSt, sailSegs),
    });
    tris += triCountLoft(sailSt, sailSegs);

    // Headsail (Jib / Genoa)
    const jibStations: LoftStation[] = [];
    const jibFootX = xBow - 0.14;
    const jibFootZ = c.deckZ + 0.55;
    const jibTopX = mastX + 0.04;
    const jibTopZ = mastTopZ - 0.45;
    for (let i = 0; i < sailSt; i++) {
      const t = i / (sailSt - 1);
      const z = lerp(jibFootZ, jibTopZ, t);
      const luffX = lerp(jibFootX, jibTopX, t);
      const chord = Math.max(0.22, lerp((jibFootX - mastX) * 1.18, 0.26, t));
      const billow = chord * p.sail_billow * 0.6 * Math.sin(Math.PI * (0.12 + 0.82 * t));
      jibStations.push({
        pos: z,
        profile: sailProfile({
          chord,
          luffX,
          luffY: 0,
          billowY: billow,
          thickness: clamp(chord * 0.015, 0.028, 0.06),
          trimAngleDeg: -(p.sail_trim_deg * 0.82),
          count: sailSegs,
        }),
      });
    }
    b.part("jib_headsail", loftRaw(jibStations, "z", { count: sailSegs, smoothAngle: 58 }), {
      mat: sailMat,
      tris: triCountLoft(sailSt, sailSegs),
    });
    tris += triCountLoft(sailSt, sailSegs);

    if (p.rig_type === "ketch") {
      const mizStations: LoftStation[] = [];
      for (let i = 0; i < sailSt; i++) {
        const t = i / (sailSt - 1);
        const z = lerp(boomZ - 0.06, c.deckZ + mizH - 0.2, t);
        const chord = Math.max(0.22, lerp(c.L * 0.18, 0.26, t));
        mizStations.push({
          pos: z,
          profile: sailProfile({
            chord,
            luffX: mizX - 0.06,
            luffY: 0,
            billowY: chord * p.sail_billow * 0.5 * Math.sin(Math.PI * t),
            thickness: 0.036,
            trimAngleDeg: -p.sail_trim_deg,
            count: sailSegs,
          }),
        });
      }
      b.part("mizzen_sail", loftRaw(mizStations, "z", { count: sailSegs, smoothAngle: 58 }), {
        mat: sailMat,
        tris: triCountLoft(sailSt, sailSegs),
      });
      tris += triCountLoft(sailSt, sailSegs);
    }
  } else {
    // Stowed boom sail bag & roller-furled forestay jib.
    b.part(
      "boom_sail_bag",
      capsule([mastX - 0.15, 0, boomZ + 0.18], [boomEndX + 0.1, boomEndY, boomZ + 0.22], 0.2, 0.13, sSegs, 2),
      { mat: mat("fabricNavy"), tris: triCountLoft(6, sSegs) },
    );
    b.part(
      "furled_jib_roll",
      capsule([xBow - 0.12, 0, c.deckZ + 0.48], [mastX, 0, mastTopZ - 0.35], 0.068, 0.052, sSegs, 2),
      { mat: sailMat, tris: triCountLoft(6, sSegs) },
    );
    tris += 2 * triCountLoft(6, sSegs);
  }

  return { script: b.build(), tris };
}

export const sailboatTemplate = defineTemplate({
  id: "sailboat",
  category: "aircraft_boats",
  title: "Sailboat",
  description:
    "Modern offshore sailing yacht with wineglass monohull, fin/wing/shoal keel, spade rudder, coachroof cabin with salon windows, cockpit helm wheel(s), stainless pulpits and lifelines, mast with spreaders and standing rigging, and billowed 3D lofted sails.",
  keywords: [
    "sailboat",
    "sail boat",
    "sailing yacht",
    "yacht",
    "sloop",
    "cutter",
    "ketch",
    "cruiser",
    "boat",
    "vessel",
  ],
  unit: "m",
  params: sailboatParams,
  estimateTris: (params, detail) => buildSailboat(params, detail).tris,
  generate: (params, detail) => buildSailboat(params, detail).script,
});

// ===========================================================================
// 7. FISHING BOAT
// ===========================================================================

const fishingBoatParams = {
  length: {
    type: "number",
    default: 15.0,
    min: 9.5,
    max: 26.0,
    step: 0.5,
    unit: "m",
    label: "Length",
    description: "Overall trawler length from bow stem to flat stern transom.",
  },
  beam: {
    type: "number",
    default: 4.9,
    min: 3.2,
    max: 7.6,
    step: 0.1,
    unit: "m",
    label: "Beam",
    description: "Maximum seaworthy hull beam.",
  },
  hull_depth: {
    type: "number",
    default: 2.35,
    min: 1.6,
    max: 3.4,
    step: 0.05,
    unit: "m",
    label: "Hull Depth",
    description: "Depth from bar keel bottom to working deck sheer.",
  },
  draft: {
    type: "number",
    default: 1.45,
    min: 0.9,
    max: 2.3,
    step: 0.05,
    unit: "m",
    label: "Draft",
    description: "Approximate waterline height above keel bottom.",
  },
  bulwark_height: {
    type: "number",
    default: 0.8,
    min: 0.5,
    max: 1.15,
    step: 0.05,
    unit: "m",
    label: "Bulwark Height",
    description: "Protective gunwale bulwark wall height above the working deck.",
  },
  cabin_length_ratio: {
    type: "number",
    default: 0.34,
    min: 0.24,
    max: 0.44,
    step: 0.02,
    label: "Wheelhouse Length",
    description: "Wheelhouse cabin length as a fraction of hull length.",
  },
  cabin_tiers: {
    type: "enum",
    default: "1",
    options: ["1", "2"] as const,
    label: "Bridge Tiers",
    description: "Single-deck pilothouse or two-tier offshore trawler bridge.",
  },
  stern_gantry: {
    type: "boolean",
    default: true,
    label: "Stern A-Frame Gantry",
    description: "Mount heavy hydraulic A-frame trawl gantry across stern.",
  },
  outriggers: {
    type: "boolean",
    default: true,
    label: "Outrigger Booms",
    description: "Deploy angled steel outrigger trolling booms left and right.",
  },
  net_winch: {
    type: "boolean",
    default: true,
    label: "Net Drum Winch",
    description: "Mount hydraulic trawling rope/net drum winch on aft deck.",
  },
  crate_count: {
    type: "integer",
    default: 4,
    min: 0,
    max: 8,
    step: 1,
    label: "Fish Crates",
    description: "Number of stacked catch crates secured on the working aft deck.",
  },
  fender_tires: {
    type: "integer",
    default: 4,
    min: 0,
    max: 6,
    step: 2,
    label: "Tire Fenders",
    description: "Rubber tire fenders hung along port and starboard hull flanks.",
  },
  porthole_count: {
    type: "integer",
    default: 2,
    min: 1,
    max: 4,
    step: 1,
    label: "Hull Portholes",
    description: "Brass-ringed portholes per side along the forward cabin wall.",
  },
  hull_color: {
    type: "enum",
    default: "blue",
    options: ["blue", "red", "green", "navy", "white", "black", "orange"] as const,
    label: "Hull Topsides",
    description: "Primary painted steel/wood hull color above waterline.",
  },
  lower_hull_color: {
    type: "enum",
    default: "red",
    options: ["red", "black", "green", "blue"] as const,
    label: "Anti-Fouling Lower Hull",
    description: "Underwater oxide anti-fouling paint.",
  },
  cabin_color: {
    type: "enum",
    default: "white",
    options: ["white", "cream", "gray", "yellow"] as const,
    label: "Wheelhouse Paint",
    description: "Superstructure wheelhouse paint color.",
  },
  deck_wood: {
    type: "enum",
    default: "oak",
    options: ["oak", "teak", "gray"] as const,
    label: "Working Deck",
    description: "Planked timber or non-skid steel grey working deck.",
  },
  trim_color: {
    type: "enum",
    default: "orange",
    options: ["orange", "yellow", "red", "black", "white"] as const,
    label: "Safety Trim Color",
    description: "Gantry, funnel band, caprail, and buoy trim accent.",
  },
} as const;

type FishingBoatParams = InferParams<typeof fishingBoatParams>;

function resolveFishingBoat(p: FishingBoatParams) {
  const L = p.length;
  const B = clamp(p.beam, L * 0.27, L * 0.42);
  const H = clamp(p.hull_depth, 1.6, B * 0.62);
  const keelH = clamp(H * 0.14, 0.22, 0.42);
  const deckZ = H;
  return {
    L,
    B,
    hb: B * 0.5,
    H,
    keelH,
    deckZ,
    fenderPairs: Math.round(clamp(p.fender_tires, 0, 6) / 2),
  };
}

function buildFishingBoat(p: FishingBoatParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveFishingBoat(p);
  const b = new ScriptBuilder("m", detail, "Forgen fishing_boat template");
  const hullMat = paintMat(p.hull_color, 0.18, 0.36, "trawler_hull");
  const lowerMat = paintMat(p.lower_hull_color, 0.08, 0.56, "trawler_bottom");
  const cabinMat = paintMat(p.cabin_color, 0.12, 0.38, "trawler_cabin");
  const trimMat = paintMat(p.trim_color, 0.14, 0.34, "trawler_trim");
  const deckMat = p.deck_wood === "oak" ? woodMat("oak") : p.deck_wood === "teak" ? woodMat("teak") : mat("concreteDark");
  const steelMat = metalMat("steel");
  const fSegs = hullSegs(ds, 1.0);
  const sSegs = smallSegs(ds, 16);
  const bSegs = Math.max(1, ds.bevelSegs);
  let tris = 0;

  const xBow = c.L * 0.5;
  const xStern = -c.L * 0.5;

  // --- Displacement Trawler Hull + Bar Keel + Bronze Prop & Rudder ---
  b.setGroup("hull");
  const hullDefs: readonly (readonly [number, number, number, number, number])[] = [
    [xStern, c.hb * 0.86, c.keelH + 0.32, c.keelH + 0.65, c.deckZ * 0.96],
    [xStern + c.L * 0.24, c.hb * 0.98, c.keelH + 0.08, c.keelH + 0.52, c.deckZ * 0.98],
    [0, c.hb, c.keelH, c.keelH + 0.45, c.deckZ],
    [c.L * 0.24, c.hb * 0.86, c.keelH + 0.06, c.keelH + 0.56, c.deckZ * 1.12],
    [c.L * 0.4, c.hb * 0.46, c.keelH + 0.28, c.keelH + 0.88, c.deckZ * 1.24],
    [xBow - 0.16, 0.12, c.keelH + 0.78, c.keelH + 1.2, c.deckZ * 1.3],
    [xBow, 0.05, c.deckZ * 0.98, c.deckZ * 1.16, c.deckZ * 1.33],
  ];
  const hullStations: LoftStation[] = hullDefs.map(([x, hw, kz, cz, dz]) => ({
    pos: x,
    profile: marineHullProfile({
      halfBeam: hw,
      keelZ: kz,
      chineZ: cz,
      deckZ: dz,
      chineRatio: 0.88,
      bottomFullness: 0.52,
      topsideFlare: 0.14,
      deckCamber: 0.025 * hw,
      count: fSegs,
    }),
  }));
  b.part("trawler_hull", loftRaw(hullStations, "x", { count: fSegs, smoothAngle: 48 }), {
    mat: hullMat,
    tris: triCountLoft(hullStations.length, fSegs),
  });
  b.part(
    "bar_keel",
    roundedBox(c.L * 0.74, 0.24, c.keelH + 0.22, 0.04, 1, {
      z0: 0,
      at: [0.2, 0, 0],
    }),
    { mat: lowerMat, tris: triCountBox(1) },
  );
  b.part(
    "rudder_blade",
    roundedBox(c.L * 0.055, 0.12, c.H * 0.44, 0.025, 1, {
      z0: 0.04,
      at: [xStern + 0.35, 0, 0],
    }),
    { mat: lowerMat, tris: triCountBox(1) },
  );
  b.part(
    "propeller_hub",
    roundedCyl(0.14, 0.34, 0.02, sSegs, 1, { axis: "x", z0: xStern + 0.72, at: [0, 0, c.keelH + 0.24] }),
    { mat: metalMat("bronze"), tris: triCountRevolve(6, sSegs) },
  );
  tris += triCountLoft(hullStations.length, fSegs) + 2 * triCountBox(1) + triCountRevolve(6, sSegs);

  // Bulwark walls along aft & mid working deck sides + transom stern rail.
  const bh = p.bulwark_height;
  for (const side of [-1, 1] as const) {
    const label = side > 0 ? "p" : "s";
    b.part(
      `bulwark_${label}`,
      roundedBox(c.L * 0.74, 0.16, bh, 0.03, 1, {
        at: [xStern + c.L * 0.37, side * (c.hb * 0.9), c.deckZ + bh * 0.45],
      }),
      { mat: hullMat, tris: triCountBox(1) },
    );
    b.part(
      `caprail_${label}`,
      roundedBox(c.L * 0.75, 0.24, 0.08, 0.02, 1, {
        at: [xStern + c.L * 0.37, side * (c.hb * 0.9), c.deckZ + bh * 0.94],
      }),
      { mat: trimMat, tris: triCountBox(1) },
    );
    tris += 2 * triCountBox(1);
  }
  b.part(
    "stern_bulwark",
    roundedBox(0.18, c.B * 0.86, bh, 0.03, 1, { at: [xStern + 0.12, 0, c.deckZ + bh * 0.42] }),
    { mat: hullMat, tris: triCountBox(1) },
  );
  b.part(
    "working_deck_planks",
    roundedBox(c.L * 0.54, c.B * 0.82, 0.08, 0.04, 1, { at: [xStern + c.L * 0.28, 0, c.deckZ + 0.02] }),
    { mat: deckMat, tris: triCountBox(1) },
  );
  tris += 2 * triCountBox(1);

  // Rubber hanging tire fenders on hull sides.
  for (let i = 0; i < c.fenderPairs; i++) {
    const fx = lerp(xStern + c.L * 0.18, c.L * 0.24, c.fenderPairs > 1 ? i / (c.fenderPairs - 1) : 0.5);
    for (const side of [-1, 1] as const) {
      b.part(
        `tire_fender_${i}_${side > 0 ? "p" : "s"}`,
        torusRing(0.28, 0.12, sSegs, 8, {
          rot: [90, 0, 0],
          at: [fx, side * (c.hb + 0.1), c.deckZ - 0.35],
        }),
        { mat: mat("rubber"), tris: triCountTorus(sSegs, 8) },
      );
      tris += triCountTorus(sSegs, 8);
    }
  }

  // --- Forward Wheelhouse Cabin, Stack Funnel & Radar Mast ---
  b.setGroup("superstructure");
  const cabL = c.L * p.cabin_length_ratio;
  const cabW = c.B * 0.62;
  const cabH = 2.15;
  const cabX = c.L * 0.16;
  b.part(
    "wheelhouse_lower",
    roundedBox(cabL, cabW, cabH, 0.12, Math.min(2, bSegs), {
      edges: "vertical",
      z0: c.deckZ,
      at: [cabX, 0, 0],
    }),
    { mat: cabinMat, tris: triCountBox(Math.min(2, bSegs)) },
  );
  tris += triCountBox(Math.min(2, bSegs));

  let bridgeTopZ = c.deckZ + cabH;
  if (p.cabin_tiers === "2") {
    const upperH = 1.9;
    b.part(
      "wheelhouse_upper",
      roundedBox(cabL * 0.72, cabW * 0.84, upperH, 0.1, Math.min(2, bSegs), {
        edges: "vertical",
        z0: bridgeTopZ - 0.04,
        at: [cabX + cabL * 0.05, 0, 0],
      }),
      { mat: cabinMat, tris: triCountBox(Math.min(2, bSegs)) },
    );
    bridgeTopZ += upperH - 0.04;
    tris += triCountBox(Math.min(2, bSegs));
  }

  // Forward-raked classic trawler bridge windshield & visor brow.
  const winW = cabW * (p.cabin_tiers === "2" ? 0.76 : 0.9);
  const winX = cabX + cabL * (p.cabin_tiers === "2" ? 0.41 : 0.5);
  b.part(
    "bridge_windshield",
    roundedBox(0.14, winW, 0.68, 0.03, 1, {
      rot: [0, 12, 0],
      at: [winX, 0, bridgeTopZ - 0.66],
    }),
    { mat: mat("glassTinted", { alpha: 0.72 }), tris: triCountBox(1) },
  );
  b.part(
    "bridge_visor",
    roundedBox(0.62, cabW * (p.cabin_tiers === "2" ? 0.92 : 1.08), 0.1, 0.03, 1, {
      at: [winX + 0.12, 0, bridgeTopZ + 0.04],
    }),
    { mat: cabinMat, tris: triCountBox(1) },
  );
  tris += 2 * triCountBox(1);

  // Brass-ringed hull/cabin portholes.
  const phCount = clamp(p.porthole_count, 1, 4);
  for (let i = 0; i < phCount; i++) {
    const px = lerp(cabX - cabL * 0.3, cabX + cabL * 0.3, phCount > 1 ? i / (phCount - 1) : 0.5);
    for (const side of [-1, 1] as const) {
      b.part(
        `porthole_ring_${i}_${side > 0 ? "p" : "s"}`,
        torusRing(0.16, 0.032, sSegs, 8, {
          rot: [90, 0, 0],
          at: [px, side * (cabW * 0.5 + 0.01), c.deckZ + 1.18],
        }),
        { mat: metalMat("brass"), tris: triCountTorus(sSegs, 8) },
      );
      tris += triCountTorus(sSegs, 8);
    }
  }

  // Lifebuoys mounted on cabin flanks.
  for (const side of [-1, 1] as const) {
    tris += emitLifebuoy(
      b,
      `cabin_buoy_${side > 0 ? "p" : "s"}`,
      [cabX - cabL * 0.32, side * (cabW * 0.5 + 0.12), c.deckZ + 1.25],
      0.32,
      [90, 0, 0],
      ds,
      "superstructure",
    );
  }

  // Exhaust funnel stack + radar mast.
  const stackX = cabX - cabL * 0.36;
  b.part(
    "exhaust_funnel",
    roundedBox(0.95, 0.65, 1.55, 0.14, Math.min(2, bSegs), {
      z0: c.deckZ + cabH - 0.15,
      at: [stackX, 0, 0],
    }),
    { mat: trimMat, tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "funnel_pipe",
    roundedCyl(0.14, 0.72, 0.02, sSegs, 1, { z0: c.deckZ + cabH + 1.3, at: [stackX - 0.1, 0, 0] }),
    { mat: steelMat, tris: triCountRevolve(6, sSegs) },
  );
  const mastTopZ = bridgeTopZ + 3.4;
  b.part(
    "radar_mast",
    capsule([cabX, 0, bridgeTopZ - 0.05], [cabX - 0.18, 0, mastTopZ], 0.1, 0.06, sSegs, 2),
    { mat: cabinMat, tris: triCountLoft(6, sSegs) },
  );
  b.part(
    "radar_scanner",
    roundedBox(0.24, 1.25, 0.16, 0.04, 1, { at: [cabX + 0.18, 0, bridgeTopZ + 1.95] }),
    { mat: mat("plasticGlossWhite"), tris: triCountBox(1) },
  );
  b.part(
    "masthead_light",
    ellipsoid(0.08, 0.08, 0.1, 12, 8, { at: [cabX - 0.18, 0, mastTopZ + 0.12] }),
    { mat: mat("emissiveWarm"), tris: triCountSphere(12, 8) },
  );
  tris +=
    triCountBox(Math.min(2, bSegs)) +
    triCountRevolve(6, sSegs) +
    triCountLoft(6, sSegs) +
    triCountBox(1) +
    triCountSphere(12, 8);
  tris += emitNavLights(b, "trawler_nav", cabX + cabL * 0.25, cabW * 0.54, bridgeTopZ - 0.12, 0.07, ds, "superstructure");

  // --- Working Aft Deck Equipment (Hatch, Winch, Gantry, Outriggers, Crates) ---
  b.setGroup("deck/gear");
  tris += emitHatch(
    b,
    "fish_hold_hatch",
    cabX - cabL * 0.5 - 1.5,
    0,
    c.deckZ + 0.06,
    1.5,
    1.6,
    0.26,
    0.08,
    ds,
    "deck/gear",
    steelMat,
    deckMat,
  );

  if (p.net_winch) {
    const wx = xStern + c.L * 0.24;
    b.part(
      "net_winch_drum",
      roundedCyl(0.42, 1.38, 0.04, sSegs, 1, { axis: "y", z0: -0.69, at: [wx, 0, c.deckZ + 0.62] }),
      { mat: mat("fabricLinen"), tris: triCountRevolve(6, sSegs) },
    );
    for (const side of [-1, 1] as const) {
      b.part(
        `winch_flange_${side > 0 ? "p" : "s"}`,
        roundedCyl(0.68, 0.1, 0.02, sSegs, 1, { axis: "y", z0: side * 0.72 - 0.05, at: [wx, 0, c.deckZ + 0.62] }),
        { mat: trimMat, tris: triCountRevolve(6, sSegs) },
      );
      tris += triCountRevolve(6, sSegs);
    }
    tris += triCountRevolve(6, sSegs);
  }

  if (p.stern_gantry) {
    const gx = xStern + 0.85;
    const gy = c.hb * 0.84;
    const gzTop = c.deckZ + bh + 3.2;
    for (const side of [-1, 1] as const) {
      b.part(
        `gantry_leg_${side > 0 ? "p" : "s"}`,
        capsule([gx + 0.3, side * gy, c.deckZ + 0.05], [gx - 0.65, side * gy * 0.86, gzTop], 0.11, 0.09, sSegs, 2),
        { mat: trimMat, tris: triCountLoft(6, sSegs) },
      );
      tris += triCountLoft(6, sSegs);
    }
    b.part(
      "gantry_crossbeam",
      capsule([gx - 0.65, -gy * 0.88, gzTop], [gx - 0.65, gy * 0.88, gzTop], 0.11, 0.11, sSegs, 2),
      { mat: trimMat, tris: triCountLoft(6, sSegs) },
    );
    tris += triCountLoft(6, sSegs);
  }

  if (p.outriggers) {
    for (const side of [-1, 1] as const) {
      b.part(
        `outrigger_${side > 0 ? "p" : "s"}`,
        capsule(
          [cabX - 0.25, side * (cabW * 0.45), c.deckZ + cabH * 0.9],
          [cabX - 1.6, side * (c.B * 0.98), c.deckZ + cabH + 3.4],
          0.075,
          0.032,
          smallSegs(ds, 12),
          2,
        ),
        { mat: metalMat("steel"), tris: triCountLoft(6, smallSegs(ds, 12)) },
      );
      tris += triCountLoft(6, smallSegs(ds, 12));
    }
  }

  // Stacked wooden fish crates on working deck.
  const cc = clamp(p.crate_count, 0, 8);
  if (cc > 0) {
    const cratePts: Vec3[] = [];
    for (let i = 0; i < cc; i++) {
      const col = i % 2;
      const layer = Math.floor(i / 4);
      const row = Math.floor((i % 4) / 2);
      cratePts.push([
        xStern + 1.8 + row * 0.95,
        (col === 0 ? -1 : 1) * (c.hb * 0.56),
        c.deckZ + 0.34 + layer * 0.5,
      ]);
    }
    const cProto = b.temp(
      "fish_crate",
      roundedBox(0.84, 0.6, 0.48, 0.03, Math.min(1, bSegs)),
      woodMat("pine"),
    );
    b.inst(cProto, cratePts, { group: "deck/gear", trisPerInst: triCountBox(Math.min(1, bSegs)) });
    tris += cratePts.length * triCountBox(Math.min(1, bSegs));
  }

  // Bow bollards + railing.
  tris += emitBollardPair(b, "bow_bitt", xBow - 1.35, 0, c.deckZ * 1.24, 0.09, 0.42, ds, "deck/gear");
  return { script: b.build(), tris };
}

export const fishingBoatTemplate = defineTemplate({
  id: "fishing_boat",
  category: "aircraft_boats",
  title: "Fishing Boat / Trawler",
  description:
    "Commercial offshore trawler with full-bodied displacement hull, bar keel, rudder and bronze prop, gunwale bulwarks, tire fenders, wheelhouse with raked bridge glass and portholes, lifebuoys, radar mast, fish-hold hatch, net drum winch, A-frame gantry, outriggers, and stacked fish crates.",
  keywords: [
    "fishing boat",
    "trawler",
    "shrimp boat",
    "lobster boat",
    "fishing vessel",
    "workboat",
    "tug",
    "boat",
    "vessel",
  ],
  unit: "m",
  params: fishingBoatParams,
  estimateTris: (params, detail) => buildFishingBoat(params, detail).tris,
  generate: (params, detail) => buildFishingBoat(params, detail).script,
});

// ===========================================================================
// 8. CARGO SHIP
// ===========================================================================

const cargoShipParams = {
  length: {
    type: "number",
    default: 72.0,
    min: 42.0,
    max: 130.0,
    step: 2.0,
    unit: "m",
    label: "Length",
    description: "Overall ship length from bow stem to stern transom.",
  },
  beam: {
    type: "number",
    default: 13.6,
    min: 8.5,
    max: 24.0,
    step: 0.4,
    unit: "m",
    label: "Beam",
    description: "Maximum ship hull breadth.",
  },
  hull_depth: {
    type: "number",
    default: 6.2,
    min: 4.0,
    max: 9.5,
    step: 0.2,
    unit: "m",
    label: "Hull Depth",
    description: "Keel bottom to main cargo weather deck height.",
  },
  draft: {
    type: "number",
    default: 3.4,
    min: 2.2,
    max: 5.5,
    step: 0.1,
    unit: "m",
    label: "Draft",
    description: "Waterline height dividing anti-fouling lower hull from topsides.",
  },
  bulbous_bow: {
    type: "boolean",
    default: true,
    label: "Bulbous Bow",
    description: "Include submerged hydrodynamic bulbous bow protrusion.",
  },
  cargo_mode: {
    type: "enum",
    default: "containers",
    options: ["containers", "bulk_hatches", "mixed"] as const,
    label: "Cargo Mode",
    description: "Stacked ISO containers, flat bulk-carrier hatches, or mixed load.",
  },
  container_bays: {
    type: "integer",
    default: 5,
    min: 2,
    max: 8,
    step: 1,
    label: "Container Bays",
    description: "Number of longitudinal cargo bays along the deck well.",
  },
  container_rows: {
    type: "integer",
    default: 4,
    min: 2,
    max: 5,
    step: 1,
    label: "Container Rows",
    description: "Number of transverse container rows across the beam.",
  },
  container_tiers: {
    type: "integer",
    default: 3,
    min: 1,
    max: 5,
    step: 1,
    label: "Max Container Tiers",
    description: "Maximum vertical stack height of containers above hatch covers.",
  },
  container_fill: {
    type: "number",
    default: 0.85,
    min: 0.35,
    max: 1.0,
    step: 0.05,
    unit: "",
    label: "Fill Ratio",
    description: "Probability of filling each deck container slot.",
  },
  crane_count: {
    type: "integer",
    default: 2,
    min: 0,
    max: 4,
    step: 1,
    label: "Deck Cranes",
    description: "Slewing pedestal cargo cranes mounted between bays.",
  },
  deck_tiers: {
    type: "integer",
    default: 4,
    min: 3,
    max: 6,
    step: 1,
    label: "Superstructure Tiers",
    description: "Number of accommodation decks below the navigation bridge.",
  },
  bridge_pos: {
    type: "enum",
    default: "aft",
    options: ["aft", "mid_aft"] as const,
    label: "Bridge Position",
    description: "Classic far-aft superstructure or twin-island mid-aft placement.",
  },
  lifeboats: {
    type: "boolean",
    default: true,
    label: "Lifeboats",
    description: "Mount bright orange davit lifeboats flanking the superstructure.",
  },
  hull_color: {
    type: "enum",
    default: "navy",
    options: ["navy", "black", "red", "green", "gray", "blue"] as const,
    label: "Hull Freeboard Color",
    description: "Main painted hull topsides color.",
  },
  lower_hull_color: {
    type: "enum",
    default: "red",
    options: ["red", "black", "green"] as const,
    label: "Lower Hull Color",
    description: "Submerged anti-fouling paint.",
  },
  superstructure_color: {
    type: "enum",
    default: "white",
    options: ["white", "cream", "gray"] as const,
    label: "Superstructure Color",
    description: "Accommodation tower and bridge wing paint.",
  },
  funnel_color: {
    type: "enum",
    default: "orange",
    options: ["orange", "red", "blue", "yellow", "green", "black"] as const,
    label: "Funnel Livery",
    description: "Shipping line smokestack funnel color.",
  },
  seed: {
    type: "integer",
    default: 42,
    min: 1,
    max: 999,
    step: 1,
    label: "Cargo Seed",
    description: "Deterministic seed controlling container colors and stack fill pattern.",
  },
} as const;

type CargoShipParams = InferParams<typeof cargoShipParams>;

function resolveCargoShip(p: CargoShipParams) {
  const L = p.length;
  const B = clamp(p.beam, L * 0.14, L * 0.25);
  const H = clamp(p.hull_depth, 4.0, B * 0.65);
  const draft = clamp(p.draft, 2.2, H * 0.72);
  const supL = clamp(L * 0.16, 8.5, 16.5);
  const supX = p.bridge_pos === "aft" ? -L * 0.5 + supL * 0.72 : -L * 0.18;
  const bowFocL = L * 0.14;
  const wellStartX = p.bridge_pos === "aft" ? supX + supL * 0.55 + 1.5 : -L * 0.44;
  const wellEndX = L * 0.5 - bowFocL - 1.2;
  return { L, B, hb: B * 0.5, H, draft, supL, supX, bowFocL, wellStartX, wellEndX };
}

const CONTAINER_PALETTE: readonly (readonly [string, Rgb])[] = [
  ["iso_blue", [0.06, 0.26, 0.56]],
  ["iso_rust", [0.64, 0.17, 0.12]],
  ["iso_green", [0.09, 0.36, 0.22]],
  ["iso_amber", [0.84, 0.46, 0.08]],
  ["iso_silver", [0.76, 0.78, 0.81]],
];

function buildCargoShip(p: CargoShipParams, detail: Detail): { script: string; tris: number } {
  const ds = getDetailSpec(detail);
  const c = resolveCargoShip(p);
  const rnd = mulberry32(p.seed * 7919);
  const b = new ScriptBuilder("m", detail, "Forgen cargo_ship template");
  const hullMat = paintMat(p.hull_color, 0.2, 0.4, "cargo_hull");
  const lowerMat = paintMat(p.lower_hull_color, 0.08, 0.56, "cargo_bottom");
  const supMat = paintMat(p.superstructure_color, 0.12, 0.38, "cargo_sup");
  const funnelMat = paintMat(p.funnel_color, 0.22, 0.32, "cargo_funnel");
  const deckMat = customMat("cargo_deck_gray", [0.22, 0.25, 0.28], 0.12, 0.72);
  const fSegs = hullSegs(ds, 0.96);
  const sSegs = smallSegs(ds, 16);
  const bSegs = Math.max(1, ds.bevelSegs);
  let tris = 0;

  const xBow = c.L * 0.5;
  const xStern = -c.L * 0.5;

  // --- Long Wall-Sided Cargo Hull + Bulbous Bow + Rudder & Propeller ---
  b.setGroup("hull");
  const hullDefs: readonly (readonly [number, number, number, number, number])[] = [
    [xStern, c.hb * 0.72, c.draft * 0.68, c.draft * 0.88, c.H],
    [xStern + c.L * 0.12, c.hb * 0.96, 0.15, c.draft * 0.55, c.H],
    [-c.L * 0.24, c.hb, 0, 0.6, c.H],
    [c.L * 0.22, c.hb, 0, 0.6, c.H],
    [c.L * 0.36, c.hb * 0.84, 0.08, 1.05, c.H + 0.6],
    [c.L * 0.45, c.hb * 0.44, 0.35, 1.85, c.H + 1.45],
    [xBow - 0.3, 0.18, 1.15, 2.6, c.H + 1.85],
    [xBow, 0.08, 2.0, 3.2, c.H + 1.95],
  ];
  const hullStations: LoftStation[] = hullDefs.map(([x, hw, kz, cz, dz]) => ({
    pos: x,
    profile: marineHullProfile({
      halfBeam: hw,
      keelZ: kz,
      chineZ: cz,
      deckZ: dz,
      chineRatio: 0.95,
      bottomFullness: 0.28,
      topsideFlare: 0.06,
      deckCamber: 0.015 * hw,
      count: fSegs,
    }),
  }));
  b.part("cargo_hull", loftRaw(hullStations, "x", { count: fSegs, smoothAngle: 40 }), {
    mat: hullMat,
    tris: triCountLoft(hullStations.length, fSegs),
  });
  tris += triCountLoft(hullStations.length, fSegs);

  // Submerged oxide anti-fouling lower hull band (distinct material contrast!).
  b.part(
    "lower_hull_band",
    roundedBox(c.L * 0.66, c.B * 1.01, c.draft * 0.55, 0.24, 1, {
      z0: 0.04,
      at: [-c.L * 0.02, 0, 0],
    }),
    { mat: lowerMat, tris: triCountBox(1) },
  );
  tris += triCountBox(1);

  if (p.bulbous_bow) {
    b.part(
      "bulbous_bow",
      ellipsoid(c.L * 0.042, c.B * 0.115, c.draft * 0.28, sSegs, 10, {
        at: [xBow - 0.35, 0, c.draft * 0.4],
      }),
      { mat: lowerMat, tris: triCountSphere(sSegs, 10) },
    );
    tris += triCountSphere(sSegs, 10);
  }

  // Main rudder & giant 5-blade bronze propeller aft.
  b.part(
    "stern_rudder",
    roundedBox(c.L * 0.04, 0.38, c.draft * 0.68, 0.08, 1, {
      z0: 0.22,
      at: [xStern + c.L * 0.035, 0, 0],
    }),
    { mat: lowerMat, tris: triCountBox(1) },
  );
  b.part(
    "stern_prop_hub",
    roundedCyl(0.45, 0.9, 0.08, sSegs, 1, { axis: "x", z0: xStern + c.L * 0.068, at: [0, 0, c.draft * 0.36] }),
    { mat: metalMat("bronze"), tris: triCountRevolve(6, sSegs) },
  );
  tris += triCountBox(1) + triCountRevolve(6, sSegs);

  // Weather deck overlay + forecastle breakwater shield.
  b.part(
    "main_cargo_deck",
    roundedBox(c.wellEndX - c.wellStartX + 2.0, c.B * 0.93, 0.18, 0.08, 1, {
      at: [0.5 * (c.wellStartX + c.wellEndX), 0, c.H],
    }),
    { mat: deckMat, tris: triCountBox(1) },
  );
  b.part(
    "breakwater_shield",
    roundedBox(0.38, c.B * 0.62, 1.35, 0.05, 1, {
      rot: [0, -18, 0],
      at: [c.wellEndX + 1.15, 0, c.H + 1.6],
    }),
    { mat: hullMat, tris: triCountBox(1) },
  );
  tris += 2 * triCountBox(1);

  // Bow anchors, jackstaff & bollards.
  if (ds.showSecondary) {
    for (const side of [-1, 1] as const) {
      b.part(
        `anchor_${side > 0 ? "p" : "s"}`,
        roundedBox(0.48, 0.18, 1.05, 0.04, 1, { at: [c.L * 0.43, side * (c.hb * 0.62), c.H * 0.92] }),
        { mat: mat("castIron"), tris: triCountBox(1) },
      );
      tris += triCountBox(1);
    }
    b.part(
      "bow_jackstaff",
      capsule([xBow - 0.8, 0, c.H + 1.85], [xBow - 0.8, 0, c.H + 5.2], 0.09, 0.05, 8, 2),
      { mat: supMat, tris: triCountLoft(6, 8) },
    );
    tris += triCountLoft(6, 8);
  }
  tris += emitBollardPair(b, "bow_bollards_p", xBow - 3.6, c.hb * 0.4, c.H + 1.45, 0.18, 0.72, ds, "deck/hardware");
  tris += emitBollardPair(b, "bow_bollards_s", xBow - 3.6, -c.hb * 0.4, c.H + 1.45, 0.18, 0.72, ds, "deck/hardware");

  // --- Cargo Bays (Hatches + Instanced Color-Grouped ISO Containers!) ---
  b.setGroup("cargo");
  const wellSpan = Math.max(8.0, c.wellEndX - c.wellStartX);
  const bays = clamp(p.container_bays, 2, 8);
  const rows = clamp(p.container_rows, 2, 5);
  const tiers = clamp(p.container_tiers, 1, 5);
  const craneCount = clamp(p.crane_count, 0, 4);
  const craneGap = craneCount > 0 ? 1.8 : 0.4;
  const bayLen = Math.max(2.6, (wellSpan - craneGap * Math.max(1, bays - 1)) / bays);
  const usableW = c.B - 2.2;
  const contW = Math.max(1.2, (usableW - 0.18 * (rows - 1)) / rows);
  const contH = clamp(bayLen * 0.36, 1.8, 2.65);
  const hatchTopZ = c.H + 0.92;

  const colorBuckets: Vec3[][] = CONTAINER_PALETTE.map(() => []);
  const craneXs: number[] = [];

  for (let bi = 0; bi < bays; bi++) {
    const bx = c.wellStartX + bayLen * 0.5 + bi * (bayLen + craneGap);
    if (bi < bays - 1 && craneXs.length < craneCount) {
      craneXs.push(bx + bayLen * 0.5 + craneGap * 0.5);
    }

    // Raised cargo hold hatch coaming + lid under every bay.
    tris += emitHatch(
      b,
      `cargo_hatch_${bi}`,
      bx,
      0,
      c.H + 0.08,
      bayLen * 0.92,
      usableW * 0.96,
      0.66,
      0.18,
      ds,
      "cargo",
      hullMat,
      lowerMat,
    );

    const hasContainers =
      p.cargo_mode === "containers" || (p.cargo_mode === "mixed" && bi < Math.ceil(bays * 0.65));
    if (!hasContainers) continue;

    for (let ri = 0; ri < rows; ri++) {
      const ry = -usableW * 0.5 + contW * 0.5 + ri * (contW + 0.18);
      // Randomize stack height deterministically up to `tiers` respecting `container_fill`.
      const stackH = rnd() <= p.container_fill ? Math.max(1, Math.min(tiers, Math.ceil(rnd() * tiers + (p.container_fill - 0.5) * 1.5))) : 0;
      for (let ti = 0; ti < stackH; ti++) {
        const cz = hatchTopZ + contH * 0.5 + ti * (contH + 0.04);
        const palIdx = Math.floor(rnd() * CONTAINER_PALETTE.length);
        colorBuckets[palIdx]!.push([bx, ry, cz]);
      }
    }
  }

  // Emit one instanced box prototype per container color (tiny script, massive detail!).
  const cbSegs = Math.min(1, ds.bevelSegs);
  for (let pi = 0; pi < CONTAINER_PALETTE.length; pi++) {
    const pts = colorBuckets[pi]!;
    if (pts.length === 0) continue;
    const [cname, crgb] = CONTAINER_PALETTE[pi]!;
    const proto = b.temp(
      `container_${cname}`,
      roundedBox(bayLen * 0.88, contW * 0.96, contH, 0.05, cbSegs),
      customMat(cname, crgb, 0.16, 0.48),
    );
    b.inst(proto, pts, { group: "cargo/containers", trisPerInst: triCountBox(cbSegs) });
    tris += pts.length * triCountBox(cbSegs);
  }

  // --- Slewing Pedestal Deck Cranes ---
  if (craneXs.length > 0) {
    b.setGroup("deck/cranes");
    for (let ci = 0; ci < craneXs.length; ci++) {
      const cx = craneXs[ci]!;
      const pedH = tiers * contH + 3.8;
      b.part(
        `crane_pedestal_${ci}`,
        roundedCyl(0.68, pedH, 0.08, sSegs, 1, { z0: c.H, at: [cx, 0, 0] }),
        { mat: paintMat("yellow", 0.18, 0.34, "crane_yellow"), tris: triCountRevolve(6, sSegs) },
      );
      b.part(
        `crane_cab_${ci}`,
        roundedBox(2.2, 1.85, 2.0, 0.12, 1, { z0: c.H + pedH - 0.1, at: [cx, 0, 0] }),
        { mat: paintMat("yellow", 0.18, 0.34, "crane_yellow"), tris: triCountBox(1) },
      );
      const jibLen = Math.min(bayLen * 1.4, c.B * 0.72);
      b.part(
        `crane_jib_${ci}`,
        capsule(
          [cx + 0.6, 0, c.H + pedH + 1.0],
          [cx + 0.6 + jibLen * 0.82, 0, c.H + pedH + 1.0 + jibLen * 0.48],
          0.32,
          0.18,
          Math.max(8, sSegs - 4),
          2,
        ),
        { mat: paintMat("yellow", 0.18, 0.34, "crane_yellow"), tris: triCountLoft(6, Math.max(8, sSegs - 4)) },
      );
      tris += triCountRevolve(6, sSegs) + triCountBox(1) + triCountLoft(6, Math.max(8, sSegs - 4));
    }
  }

  // --- Superstructure Accommodation Tower, Bridge Wings, Funnel & Lifeboats ---
  b.setGroup("superstructure");
  const deckH = 2.45;
  const tiersSup = clamp(p.deck_tiers, 3, 6);
  let zCur = c.H;
  const winPts: Vec3[] = [];
  for (let d = 0; d < tiersSup; d++) {
    const tFrac = d / tiersSup;
    const dl = c.supL * lerp(1.0, 0.72, tFrac);
    const dw = c.B * lerp(0.92, 0.72, tFrac);
    b.part(
      `deck_tier_${d}`,
      roundedBox(dl, dw, deckH, 0.14, Math.min(2, bSegs), {
        edges: "vertical",
        z0: zCur,
        at: [c.supX, 0, 0],
      }),
      { mat: supMat, tris: triCountBox(Math.min(2, bSegs)) },
    );
    tris += triCountBox(Math.min(2, bSegs));

    // Cabin windows instanced along front bulkhead.
    const cols = 5;
    for (let wi = 0; wi < cols; wi++) {
      winPts.push([
        c.supX + dl * 0.5 + 0.02,
        lerp(-dw * 0.38, dw * 0.38, wi / (cols - 1)),
        zCur + deckH * 0.56,
      ]);
    }
    zCur += deckH;
  }
  const winProto = b.temp(
    "sup_window",
    roundedBox(0.12, 0.72, 0.65, 0.04, 1),
    mat("glassSmoke", { alpha: 0.85 }),
  );
  b.inst(winProto, winPts, { group: "superstructure", trisPerInst: triCountBox(1) });
  tris += winPts.length * triCountBox(1);

  // Overhanging navigation bridge house + wing cabs.
  const bridgeH = 2.65;
  b.part(
    "nav_bridge",
    roundedBox(c.supL * 0.52, c.B * 1.18, bridgeH, 0.12, Math.min(2, bSegs), {
      edges: "vertical",
      z0: zCur,
      at: [c.supX + c.supL * 0.16, 0, 0],
    }),
    { mat: supMat, tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "bridge_glazing",
    roundedBox(0.24, c.B * 1.14, 1.15, 0.04, 1, {
      at: [c.supX + c.supL * 0.42, 0, zCur + bridgeH * 0.62],
    }),
    { mat: mat("glassTinted", { alpha: 0.78 }), tris: triCountBox(1) },
  );
  zCur += bridgeH;
  tris += triCountBox(Math.min(2, bSegs)) + triCountBox(1);

  // Ship's smokestack funnel + radar mast + SATCOM domes.
  const fx = c.supX - c.supL * 0.24;
  b.part(
    "funnel_casing",
    roundedBox(c.supL * 0.34, c.B * 0.32, 4.4, 0.36, Math.min(2, bSegs), {
      z0: zCur - 2.6,
      at: [fx, 0, 0],
    }),
    { mat: funnelMat, tris: triCountBox(Math.min(2, bSegs)) },
  );
  b.part(
    "funnel_cap",
    roundedBox(c.supL * 0.35, c.B * 0.33, 0.55, 0.12, 1, { z0: zCur + 1.5, at: [fx, 0, 0] }),
    { mat: mat("anodizedBlack"), tris: triCountBox(1) },
  );
  b.part(
    "radar_mast_main",
    capsule([c.supX + c.supL * 0.12, 0, zCur], [c.supX + c.supL * 0.04, 0, zCur + 7.2], 0.26, 0.1, sSegs, 2),
    { mat: supMat, tris: triCountLoft(6, sSegs) },
  );
  b.part(
    "radar_bar_main",
    roundedBox(0.35, 3.2, 0.28, 0.05, 1, { at: [c.supX + c.supL * 0.18, 0, zCur + 4.4] }),
    { mat: mat("plasticGlossWhite"), tris: triCountBox(1) },
  );
  tris += triCountBox(Math.min(2, bSegs)) + 2 * triCountBox(1) + triCountLoft(6, sSegs);

  if (ds.showSecondary) {
    for (const side of [-1, 1] as const) {
      b.part(
        `satcom_ball_${side > 0 ? "p" : "s"}`,
        ellipsoid(0.62, 0.62, 0.62, sSegs, 10, {
          at: [c.supX + 0.5, side * c.B * 0.22, zCur + 0.62],
        }),
        { mat: mat("plasticMatteWhite"), tris: triCountSphere(sSegs, 10) },
      );
      tris += triCountSphere(sSegs, 10);
    }
  }
  tris += emitNavLights(b, "bridge_nav", c.supX + c.supL * 0.18, c.B * 0.59, zCur - 0.5, 0.18, ds, "superstructure");

  // Side free-fall / davit lifeboats.
  if (p.lifeboats) {
    for (const side of [-1, 1] as const) {
      b.part(
        `lifeboat_${side > 0 ? "p" : "s"}`,
        ellipsoid(2.6, 0.85, 0.88, sSegs, 10, {
          at: [c.supX, side * (c.hb + 0.35), c.H + deckH * 1.4],
        }),
        { mat: customMat("lifeboat_orange", [0.95, 0.28, 0.04], 0.05, 0.36), tris: triCountSphere(sSegs, 10) },
      );
      tris += triCountSphere(sSegs, 10);
    }
  }

  return { script: b.build(), tris };
}

export const cargoShipTemplate = defineTemplate({
  id: "cargo_ship",
  category: "aircraft_boats",
  title: "Cargo Ship",
  description:
    "Ocean-going container and bulk cargo ship featuring bulbous bow, anti-fouling lower hull, spade rudder and bronze propeller, cargo hatch coamings, color-grouped instanced ISO shipping containers, slewing deck cranes, multi-tier accommodation tower with overhanging bridge wings, funnel, radar mast, and lifeboats.",
  keywords: [
    "cargo ship",
    "container ship",
    "freighter",
    "merchant ship",
    "bulk carrier",
    "tanker",
    "cargo vessel",
    "ship",
    "vessel",
  ],
  unit: "m",
  params: cargoShipParams,
  estimateTris: (params, detail) => buildCargoShip(params, detail).tris,
  generate: (params, detail) => buildCargoShip(params, detail).script,
});

// ===========================================================================
// Category Export (Canonical Order)
// ===========================================================================

export const aircraftBoatsTemplates: readonly TemplateEntry[] = Object.freeze([
  fighterJetTemplate,
  airlinerTemplate,
  propellerPlaneTemplate,
  helicopterTemplate,
  speedboatTemplate,
  sailboatTemplate,
  fishingBoatTemplate,
  cargoShipTemplate,
]);