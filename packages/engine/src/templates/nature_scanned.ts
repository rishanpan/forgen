/**
 * Poly Haven CC0 1.0 photoscanned rock, boulder, cliff and ground builders for:
 *   - rock            (boulder_01 / rock_07 / namaqualand_boulder_02 scans)
 *   - boulder_cluster (boulder_01 + rock_07 + namaqualand_boulder_02 scans, rock_moss_set_01 ground scatter)
 *   - cliff_face      (namaqualand_cliff_01 / namaqualand_cliff_02 / mountainside scans, boulder talus)
 *
 * Bundled scans keep their source UVs and ship their diffuse maps (normal and
 * occlusion/roughness maps are re-attached on GLB export). Parts are prefixed
 * bundled_ so the organic-asset topology rules apply to them.
 */
import type { Detail } from "./types";
import { ScriptBuilder, clamp, fmt } from "./polish";

function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type ScanId =
  | "boulder_01"
  | "rock_07"
  | "namaqualand_boulder_02"
  | "rock_face_01"
  | "namaqualand_cliff_01"
  | "namaqualand_cliff_02"
  | "mountainside"
  | "rock_moss_set_01";

/** Loaded (Z-up) bounds of each scan: size and minimum corner. */
const SCAN: Record<ScanId, { size: [number, number, number]; min: [number, number, number]; tris: number }> = {
  boulder_01: { size: [1.27, 1.83, 1.0], min: [-0.75, -0.88, -0.07], tris: 66122 },
  rock_07: { size: [0.169, 0.320, 0.144], min: [-0.088, -0.178, -0.002], tris: 14844 },
  namaqualand_boulder_02: { size: [2.53, 1.23, 0.88], min: [-1.18, -0.63, -0.06], tris: 97964 },
  rock_face_01: { size: [4.95, 3.83, 3.56], min: [-2.13, -0.36, -0.03], tris: 20174 },
  namaqualand_cliff_01: { size: [8.28, 4.39, 4.96], min: [-3.87, -0.78, -0.42], tris: 94369 },
  namaqualand_cliff_02: { size: [20.23, 6.59, 7.18], min: [-9.68, -2.19, -0.16], tris: 194080 },
  mountainside: { size: [10.21, 5.25, 10.52], min: [-5.03, -1.57, -0.2], tris: 153472 },
  rock_moss_set_01: { size: [8.0, 6.95, 1.77], min: [-3.91, -3.12, -0.66], tris: 63127 },
};

const LOD_RATIO: Record<Detail, number> = { draft: 0.08, standard: 0.18, high: 0.35, ultra: 0.65, extreme: 1 };

interface ScannedRockLod {
  readonly suffix: string;
  readonly subdiv: 0;
  readonly estTris: number;
  readonly showExtras: boolean;
}

export function getScannedRockLod(detail: Detail): ScannedRockLod {
  return { suffix: "scan", subdiv: 0, estTris: Math.round(66122 * LOD_RATIO[detail]), showExtras: detail !== "draft" };
}

export function getScannedClusterLod(detail: Detail): ScannedRockLod {
  return { suffix: "scan", subdiv: 0, estTris: Math.round(40000 * LOD_RATIO[detail]), showExtras: detail !== "draft" };
}

/** Load a scan, centre it on XY, put its lowest point at z=0, then scale. */
function scanExpr(id: ScanId, sx: number, sy: number, sz: number): string {
  const s = SCAN[id];
  const cx = s.min[0] + s.size[0] / 2;
  const cy = s.min[1] + s.size[1] / 2;
  return (
    'load("forgen_rock_' + id + '.glb")' +
    " | move(" + fmt(-cx) + ", " + fmt(-cy) + ", " + fmt(-s.min[2]) + ")" +
    " | scale(" + fmt(sx) + ", " + fmt(sy) + ", " + fmt(sz) + ")"
  );
}

function fitExpr(id: ScanId, w: number, d: number, h: number): string {
  const s = SCAN[id].size;
  return scanExpr(id, w / s[0], d / s[1], h / s[2]);
}

export interface ScannedRockInput {
  width: number;
  depth: number;
  height: number;
  rockType: string;
  strataCount: number;
  tiltDeg: number;
  mossAmount: number;
  chipCount: number;
  seed: number;
}

export function buildScannedRock(p: ScannedRockInput, detail: Detail): string {
  const lod = getScannedRockLod(detail);
  const rng = mulberry32(p.seed);
  const angular = p.rockType === "granite" || p.rockType === "basalt" || p.rockType === "slate";
  const baseName: ScanId = angular ? (rng() < 0.5 ? "rock_07" : "boulder_01") : rng() < 0.5 ? "boulder_01" : "namaqualand_boulder_02";
  const yaw = rng() * 360;
  const sb = new ScriptBuilder(
    "m",
    detail,
    "rock (Poly Haven CC0 " + baseName + ") type=" + p.rockType + " w=" + p.width + "m h=" + p.height + "m seed=" + p.seed,
  );
  sb.setGroup("rock");
  sb.part(
    "bundled_rock_body",
    fitExpr(baseName, clamp(p.width, 0.25, 12), clamp(p.depth, 0.25, 12), clamp(p.height, 0.2, 10)) +
      " | rotate(0, " + fmt(clamp(p.tiltDeg, 0, 18) * 0.4) + ", " + fmt(yaw) + ")",
    { autoMat: false },
  );

  if (p.chipCount > 0 && lod.showExtras) {
    sb.setGroup("talus");
    const nChips = Math.min(6, Math.max(1, Math.round(p.chipCount)));
    for (let i = 0; i < nChips; i++) {
      const ang = (i / nChips) * Math.PI * 2 + rng() * 0.7;
      const dist = 0.38 * Math.max(p.width, p.depth) * (0.85 + rng() * 0.5);
      const cs = clamp(Math.min(p.width, p.depth) * (0.08 + rng() * 0.08), 0.05, 0.45);
      sb.part(
        "bundled_talus_chip_" + (i + 1),
        fitExpr(i % 2 ? "rock_07" : "boulder_01", cs, cs * (0.7 + rng() * 0.5), cs * (0.5 + rng() * 0.5)) +
          " | rotate(0, 0, " + fmt(rng() * 360) + ") | move(" + fmt(Math.cos(ang) * dist) + ", " + fmt(Math.sin(ang) * dist) + ", 0)",
        { autoMat: false },
      );
    }
  }
  return sb.build();
}

export interface ScannedBoulderClusterInput {
  spreadRadius: number;
  boulderCount: number;
  heroHeight: number;
  heroWidth: number;
  sizeFalloff: number;
  rockType: string;
  pebbleCount: number;
  mossAmount: number;
  elongation: number;
  verticality: number;
  seed: number;
}

const CLUSTER_SCANS: ScanId[] = ["boulder_01", "namaqualand_boulder_02", "boulder_01"];

export function buildScannedBoulderCluster(p: ScannedBoulderClusterInput, detail: Detail): string {
  const lod = getScannedClusterLod(detail);
  const rng = mulberry32(p.seed);
  const sb = new ScriptBuilder(
    "m",
    detail,
    "boulder_cluster (Poly Haven CC0) n=" + p.boulderCount + " type=" + p.rockType + " seed=" + p.seed,
  );
  const nBoulders = clamp(Math.round(p.boulderCount), 2, 12);
  const effSpread = Math.max(p.spreadRadius, p.heroWidth * 0.65);

  // rock_moss_set_01 is a wide, low ground patch; squashing it to a thin sheet
  // made the cluster read as flat slabs, so the cluster is built from boulders only.
  void lod;

  sb.setGroup("boulders");
  for (let i = 0; i < nBoulders; i++) {
    const id = CLUSTER_SCANS[i % CLUSTER_SCANS.length];
    const t = i === 0 ? 1.0 : Math.pow(clamp(p.sizeFalloff, 0.35, 0.92), 0.55 + (i - 1) * 0.42);
    const w = clamp(p.heroWidth * t * (0.85 + rng() * 0.3), 0.35, 10);
    const d = clamp(w * clamp(p.elongation, 0.65, 1.65) * (0.78 + rng() * 0.3), 0.3, 10);
    const h = clamp(p.heroHeight * t * clamp(p.verticality, 0.5, 1.5) * (0.82 + rng() * 0.32), 0.25, 8);
    let x = 0;
    let y = 0;
    if (i > 0) {
      const ang = (i / Math.max(1, nBoulders - 1)) * Math.PI * 2 + rng() * 0.65;
      const dist = effSpread * (0.26 + 0.4 * (i / nBoulders)) * (0.75 + rng() * 0.35);
      x = Math.cos(ang) * dist;
      y = Math.sin(ang) * dist;
    }
    sb.part(
      "bundled_boulder_" + (i + 1),
      fitExpr(id, w, d, h) + " | rotate(0, 0, " + fmt(rng() * 360) + ") | move(" + fmt(x) + ", " + fmt(y) + ", " + fmt(i > 0 ? 0 : 0.02) + ")",
      { autoMat: false },
    );
  }

  if (p.pebbleCount > 0 && lod.showExtras) {
    sb.setGroup("scree");
    const nPeb = clamp(Math.round(p.pebbleCount * (detail === "standard" ? 0.35 : 0.55)), 2, 10);
    for (let i = 0; i < nPeb; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = effSpread * (0.45 + rng() * 0.72);
      const ps = clamp(p.heroWidth * (0.06 + rng() * 0.08), 0.06, 0.38);
      sb.part(
        "bundled_pebble_" + (i + 1),
        fitExpr("rock_07", ps, ps * (0.7 + rng() * 0.5), ps * (0.45 + rng() * 0.45)) +
          " | rotate(0, 0, " + fmt(rng() * 360) + ") | move(" + fmt(Math.cos(ang) * dist) + ", " + fmt(Math.sin(ang) * dist) + ", 0)",
        { autoMat: false },
      );
    }
  }
  return sb.build();
}

export interface ScannedCliffFaceInput {
  width: number;
  depth: number;
  height: number;
  rockType: string;
  columnCount: number;
  strataLayers: number;
  overhang: number;
  ridgeProfile: string;
  talusCount: number;
  talusSpread: number;
  mossTop: number;
  seed: number;
}

export function buildScannedCliffFace(p: ScannedCliffFaceInput, detail: Detail): string {
  const lod = getScannedClusterLod(detail);
  const rng = mulberry32(p.seed);
  const sb = new ScriptBuilder(
    "m",
    detail,
    "cliff_face (Poly Haven CC0) type=" + p.rockType + " w=" + p.width + "m h=" + p.height + "m seed=" + p.seed,
  );
  const spanW = clamp(p.width, 2, 30);
  const spanD = clamp(p.depth, 1.2, 16);
  const spanH = clamp(p.height, 1.5, 24);

  sb.setGroup("cliff");
  // Single coherent Poly Haven cliff scan (no mismatched rock materials or patches).
  const main: ScanId = rng() < 0.5 ? "namaqualand_cliff_02" : "namaqualand_cliff_01";
  sb.part("bundled_cliff_main", fitExpr(main, spanW, spanD, spanH), { autoMat: false });

  const cols = clamp(Math.round(p.columnCount), 2, 10);
  if (lod.showExtras && cols >= 4) {
    // Optional flanking buttress from the exact same cliff scan so colour and grain match seamlessly.
    sb.part(
      "bundled_cliff_side",
      fitExpr(main, spanW * 0.48, spanD * 0.65, spanH * 0.68) +
        " | rotate(0, 0, " + fmt((rng() - 0.5) * 18) + ") | move(" + fmt(spanW * 0.36) + ", " + fmt(spanD * 0.16) + ", 0)",
      { autoMat: false },
    );
  }

  if (p.talusCount > 0 && lod.showExtras) {
    sb.setGroup("talus");
    const nTalus = clamp(Math.round(p.talusCount * (detail === "standard" ? 0.35 : 0.55)), 2, 8);
    for (let i = 0; i < nTalus; i++) {
      const tx = (rng() - 0.5) * spanW * 0.88;
      const ty = spanD * 0.44 + rng() * clamp(p.talusSpread, 0.3, 3.0);
      const ts = clamp(spanH * (0.06 + rng() * 0.08), 0.18, 1.2);
      sb.part(
        "bundled_talus_" + (i + 1),
        fitExpr("namaqualand_boulder_02", ts, ts * 0.85, ts * 0.65) +
          " | rotate(0, 0, " + fmt(rng() * 360) + ") | move(" + fmt(tx) + ", " + fmt(ty) + ", 0)",
        { autoMat: false },
      );
    }
  }
  return sb.build();
}
