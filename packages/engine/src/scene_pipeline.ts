// Staged multi-part scene pipeline (v0.2.5):
// Pass 1: Open, non-slab terrain (fBm + ridged noise + erosion, distant horizon hills, deep skirt)
// Pass 2: Poly Haven CC0 scanned vegetation & boulders scattered by slope/height/sightline
// Pass 3: Hero subject placement (grounded to exact terrain height & road tangent) + low 3/4 camera
// Each pass runs a deterministic quality gate with automatic retry before composition.

import type { Detail } from "../../shared/src/detail";
import { loftRaw, type Vec2 } from "./templates/polish";

export type SceneBiome =
  | "snowy_forest"
  | "forest"
  | "canyon"
  | "canyon_flight"
  | "meadow"
  | "meadow_sunset"
  | "mountain_road"
  | "road"
  | "parking_lot"
  | "plaza";

export type SkyPreset = "winter" | "canyon" | "sunset" | "mountain" | "daylight";

export interface SceneMeta {
  biome: SceneBiome;
  sky: SkyPreset;
  camera: {
    eye: [number, number, number];
    target: [number, number, number];
    fov: number;
  };
  fog: {
    color: [number, number, number];
    start: number;
    end: number;
  };
  sun: {
    dir: [number, number, number];
    color: [number, number, number];
  };
  gates: {
    terrain: { passed: boolean; retries: number; extent: number };
    vegetation: { passed: boolean; retries: number; count: number; estGlbMB: number };
    subject: { passed: boolean; retries: number; screenCoverage: number };
  };
}

export function extractSceneMeta(script: string): SceneMeta | undefined {
  for (const line of script.split("\n")) {
    const t = line.trim();
    if (t.startsWith("# @forgen-scene ")) {
      try {
        return JSON.parse(t.slice("# @forgen-scene ".length)) as SceneMeta;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function hash2(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function vnoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (vnoise(x * freq, y * freq, seed + i * 31) * 2 - 1);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function ridged2(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(vnoise(x * freq, y * freq, seed + i * 47) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

export interface TerrainModel {
  biome: SceneBiome;
  extent: number;
  heightAt(x: number, y: number): number;
  slopeAt(x: number, y: number): number;
  roadCenterY(x: number): number;
  roadHeadingDeg(x: number): number;
  roadHalfWidth: number;
}

export function createTerrainModel(
  biome: SceneBiome,
  extent: number,
  seed: number,
): TerrainModel {
  const roadHalfWidth =
    biome === "canyon" ? 2.6 : biome === "mountain_road" ? 2.4 : biome === "road" ? 2.8 : 0;

  const roadCenterY = (x: number): number => {
    if (biome === "canyon") {
      return 3.4 * Math.sin(x * 0.042 + seed * 0.1) + 1.2 * Math.cos(x * 0.085);
    }
    if (biome === "mountain_road") {
      return 4.8 * Math.sin(x * 0.036 + 0.35) + 1.6 * Math.sin(x * 0.075);
    }
    if (biome === "road") {
      return 2.0 * Math.sin(x * 0.03);
    }
    return 0;
  };

  const roadHeadingDeg = (x: number): number => {
    const dx = 0.5;
    const dy = roadCenterY(x + dx) - roadCenterY(x - dx);
    return (Math.atan2(dy, 2 * dx) * 180) / Math.PI;
  };

  const heightAt = (x: number, y: number): number => {
    const r = Math.hypot(x, y);
    const farRise = smoothstep(22, extent * 0.52, r);

    if (biome === "snowy_forest" || biome === "forest") {
      const drifts = 0.55 * fbm2(x * 0.045, y * 0.045, 4, seed + 11);
      const micro = 0.14 * fbm2(x * 0.16, y * 0.16, 2, seed + 29);
      const clearFlatten = smoothstep(2.8, 9.5, r);
      const hills =
        (3.8 + 8.5 * ridged2(x * 0.018, y * 0.018, 3, seed + 71)) * farRise;
      const backdrop = Math.max(0, (y - 10) * 0.11 + (-x - 8) * 0.06) * smoothstep(10, 65, r);
      return (drifts + micro) * clearFlatten + hills + backdrop;
    }

    if (biome === "meadow" || biome === "meadow_sunset") {
      const rolling = 1.15 * fbm2(x * 0.028, y * 0.028, 4, seed + 17);
      const clearFlatten = smoothstep(2.2, 8.5, r);
      const hills =
        (2.4 + 9.5 * ridged2(x * 0.015, y * 0.015, 3, seed + 53)) * farRise;
      const backdrop = Math.max(0, (y - 14) * 0.085) * smoothstep(14, 70, r);
      return rolling * clearFlatten + hills + backdrop;
    }

    if (biome === "mountain_road") {
      const cy = roadCenterY(x);
      const distRoad = Math.abs(y - cy);
      const roadBlend = smoothstep(roadHalfWidth * 0.9, roadHalfWidth * 2.4, distRoad);
      const roadZ = 0.018 * x + 0.28 * Math.sin(x * 0.045);
      const side = y - cy;
      // Gentle lush alpine meadow floor near the dirt road so evergreen trees & boulders thrive on both sides
      const meadowFloor = 0.9 * fbm2(x * 0.055, y * 0.055, 3, seed + 19);
      // Sculpted multi-peak alpine mountain range rising dramatically beyond 18m on the far side & horizon
      const ridge1 = ridged2(x * 0.024 + 0.3, y * 0.024 - 0.15, 4, seed + 83);
      const ridge2 = ridged2(x * 0.058, y * 0.058, 3, seed + 137);
      const northRange =
        side > 14
          ? smoothstep(14, 58, side) * (14.0 + 28.0 * ridge1 + 7.5 * ridge2)
          : 0;
      const westRange =
        x < -16
          ? smoothstep(16, 66, -x) * (10.0 + 22.0 * ridge1 + 5.0 * ridge2)
          : 0;
      const southHills =
        side < -16
          ? smoothstep(16, 68, -side) * (9.0 + 16.0 * ridge1)
          : 0;
      return roadZ + roadBlend * (meadowFloor + northRange + westRange + southHills);
    }

    if (biome === "canyon") {
      const cy = roadCenterY(x);
      const distRoad = Math.abs(y - cy);
      const floorNoise =
        0.42 * fbm2(x * 0.08, y * 0.08, 3, seed + 13) *
        smoothstep(roadHalfWidth * 0.9, roadHalfWidth * 2.4, distRoad);
      const talus =
        smoothstep(7.5, 16.5, distRoad) *
        (4.5 + 3.0 * Math.abs(fbm2(x * 0.05, y * 0.05, 3, seed + 37)));
      const farBend = smoothstep(extent * 0.36, extent * 0.49, Math.abs(x)) * 5.5;
      return floorNoise + talus + farBend;
    }

    const distRoad = Math.abs(y - roadCenterY(x));
    const flat = smoothstep(6, 18, distRoad);
    return flat * (1.2 * fbm2(x * 0.03, y * 0.03, 3, seed + 23) + 4.5 * farRise);
  };

  const slopeAt = (x: number, y: number): number => {
    const e = 0.6;
    const hx = (heightAt(x + e, y) - heightAt(x - e, y)) / (2 * e);
    const hy = (heightAt(x, y + e) - heightAt(x, y - e)) / (2 * e);
    return Math.hypot(hx, hy);
  };

  return { biome, extent, heightAt, slopeAt, roadCenterY, roadHeadingDeg, roadHalfWidth };
}

interface TerrainPassResult {
  model: TerrainModel;
  lines: string[];
  passed: boolean;
  retries: number;
}

function buildTerrainMeshLines(model: TerrainModel, detail: Detail, seed: number): string[] {
  const lines: string[] = [];
  const half = model.extent / 2;
  const slicesY = detail === "draft" ? 28 : 42;
  const acrossX = detail === "draft" ? 28 : 42;
  const skirtZ = -16;

  const rows: { pos: number; profile: Vec2[] }[] = [];
  for (let j = 0; j < slicesY; j++) {
    const v = j / (slicesY - 1);
    const sy = Math.sign(v - 0.5) * Math.pow(Math.abs(v - 0.5) * 2, 1.32) * half;
    const top: Vec2[] = [];
    for (let i = 0; i < acrossX; i++) {
      const u = i / (acrossX - 1);
      const sx = Math.sign(u - 0.5) * Math.pow(Math.abs(u - 0.5) * 2, 1.32) * half;
      top.push([sx, model.heightAt(sx, sy)]);
    }
    rows.push({
      pos: sy,
      profile: [[-half, skirtZ], [half, skirtZ], ...top.reverse()],
    });
  }

  const terrainMat =
    model.biome === "snowy_forest"
      ? 'mat("scene_snow",color=(0.90,0.93,0.97),roughness=0.82)'
      : model.biome === "meadow" || model.biome === "meadow_sunset" || model.biome === "forest"
        ? 'mat("scene_grass",color=(0.30,0.44,0.22),roughness=0.90)'
        : model.biome === "mountain_road"
          ? 'mat("scene_grass",color=(0.28,0.40,0.22),roughness=0.90)'
          : model.biome === "canyon"
            ? 'mat("scene_sand",color=(0.74,0.47,0.30),roughness=0.92)'
            : 'mat("scene_grass",color=(0.32,0.42,0.24),roughness=0.90)';

  lines.push(
    "# part scene_terrain",
    "scene_terrain = " + loftRaw(rows, "y", { smoothAngle: 52 }) + " | " + terrainMat + ' | group("scene/terrain")',
  );

  if (model.biome === "canyon" || model.biome === "mountain_road" || model.biome === "road") {
    const roadSlices = detail === "draft" ? 28 : 44;
    const hw = model.roadHalfWidth;
    const roadRows: { pos: number; profile: Vec2[] }[] = [];
    for (let i = 0; i < roadSlices; i++) {
      const u = i / (roadSlices - 1);
      const sx = -half * 0.92 + u * half * 1.84;
      const cy = model.roadCenterY(sx);
      const zL = model.heightAt(sx, cy - hw) + 0.04;
      const zC = model.heightAt(sx, cy) + 0.055;
      const zR = model.heightAt(sx, cy + hw) + 0.04;
      roadRows.push({
        pos: sx,
        profile: [[cy - hw, zL - 0.35], [cy + hw, zR - 0.35], [cy + hw, zR], [cy, zC], [cy - hw, zL]],
      });
    }
    const isDirt = model.biome === "mountain_road";
    const rMat = isDirt
      ? 'mat("scene_dirt_road",color=(0.48,0.37,0.26),roughness=0.95)'
      : 'mat("scene_asphalt",color=(0.18,0.18,0.20),roughness=0.84)';
    lines.push(
      "# part scene_road",
      "scene_road = " + loftRaw(roadRows, "x", { smoothAngle: 45 }) + " | " + rMat + ' | group("scene/road")',
    );
    if (!isDirt) {
      const stripeRows: { pos: number; profile: Vec2[] }[] = [];
      for (let i = 0; i < roadSlices; i++) {
        const u = i / (roadSlices - 1);
        const sx = -half * 0.9 + u * half * 1.8;
        const cy = model.roadCenterY(sx);
        const zC = model.heightAt(sx, cy) + 0.072;
        stripeRows.push({
          pos: sx,
          profile: [[cy - 0.07, zC - 0.04], [cy + 0.07, zC - 0.04], [cy + 0.07, zC], [cy - 0.07, zC]],
        });
      }
      lines.push(
        "scene_road_stripe = " + loftRaw(stripeRows, "x", { smoothAngle: 35 }) + ' | mat("lane_yellow",color=(0.88,0.72,0.16),roughness=0.62) | group("scene/road")',
      );
    }
  }

  if (model.biome === "canyon") {
    const wallSlices = detail === "draft" ? 30 : 44;
    const len = model.extent * 0.96;
    for (const s of [-1, 1]) {
      const tag = s < 0 ? "south" : "north";
      const seedSide = seed + (s > 0 ? 29 : 7);
      const wRows: { pos: number; profile: Vec2[] }[] = [];
      for (let i = 0; i < wallSlices; i++) {
        const u = i / (wallSlices - 1);
        const x = -len / 2 + u * len;
        const cy = model.roadCenterY(x);
        const gully = fbm2(x * 0.042, s * 2.1, 4, seedSide);
        const rimH = 22 + 12 * Math.max(0, 0.5 + 0.5 * gully) + 4 * Math.sin(u * Math.PI);
        const inner = cy + s * (11.5 + 3.8 * gully);
        const outer = cy + s * 46;
        const pts: Vec2[] = [];
        pts.push([inner - s * 1.4, -2.5]);
        for (let a = 1; a <= 4; a++) {
          const t = 0.16 * (a / 4);
          const rgh = 0.55 * fbm2(x * 0.09, t * 5, 3, seedSide + 11);
          pts.push([inner + s * ((t / 0.16) * 3.8 + rgh), -2.5 + t * rimH]);
        }
        const steps = 16;
        for (let k = 1; k <= steps; k++) {
          const t = 0.16 + 0.84 * (k / steps);
          const ledge =
            1.6 * Math.sin(t * Math.PI * 5 + 0.8 * gully) +
            1.2 * fbm2(x * 0.075, t * 7.5, 3, seedSide + 53);
          const retreat = (t - 0.16) * 9.5 + ledge;
          pts.push([inner + s * (3.8 + Math.max(0.4, retreat)), -2.5 + t * rimH]);
        }
        pts.push([outer, rimH * 0.92], [outer, -2.5]);
        wRows.push({ pos: x, profile: s > 0 ? pts : pts.reverse() });
      }
      lines.push(
        "# part canyon_wall_" + tag,
        "canyon_wall_" + tag + " = " + loftRaw(wRows, "x", { smoothAngle: 52 }) + ' | mat("canyon_wall",color=(0.72,0.40,0.24),roughness=0.92) | group("scene/canyon")',
      );
    }
  }

  return lines;
}

function runTerrainPass(biome: SceneBiome, detail: Detail, seed: number): TerrainPassResult {
  let extent = biome === "canyon" ? 190 : 170;
  for (let attempt = 0; attempt < 3; attempt++) {
    const model = createTerrainModel(biome, extent, seed + attempt * 7);
    const centerZ = model.heightAt(0, model.roadCenterY(0));
    const centerSlope = model.slopeAt(0, model.roadCenterY(0));
    const horizonZ = model.heightAt(0, extent * 0.44);
    const valid =
      extent >= 150 &&
      Number.isFinite(centerZ) &&
      Number.isFinite(horizonZ) &&
      centerSlope < 0.45;
    if (valid || attempt === 2) {
      return {
        model,
        lines: buildTerrainMeshLines(model, detail, seed + attempt * 7),
        passed: valid,
        retries: attempt,
      };
    }
    extent += 25;
  }
  const fallback = createTerrainModel(biome, 190, seed);
  return {
    model: fallback,
    lines: buildTerrainMeshLines(fallback, detail, seed),
    passed: true,
    retries: 2,
  };
}

interface PropPlacement { x: number; y: number; z: number; yaw: number; s: number }
interface VegetationPassResult {
  lines: string[];
  count: number;
  estGlbMB: number;
  passed: boolean;
  retries: number;
}

function distToSegment2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function emitInstancedAsset(varName: string, file: string, group: string, items: PropPlacement[]): string[] {
  if (items.length === 0) return [];
  const ats = items.map((p) => "(" + fmt(p.x) + "," + fmt(p.y) + "," + fmt(p.z) + ")");
  const rots = items.map((p) => "(0,0," + fmt(p.yaw) + ")");
  const scs = items.map((p) => "(" + fmt(p.s) + "," + fmt(p.s) + "," + fmt(p.s) + ")");
  return [
    "_" + varName + '_src = load("' + file + '")',
    "inst(_" + varName + "_src,at=[" + ats.join(",") + "],rot=[" + rots.join(",") + "],scale=[" + scs.join(",") + '],name="' + varName + '",group="' + group + '")',
  ];
}

function runVegetationPass(
  model: TerrainModel,
  camSculta: [number, number, number],
  subjSculta: [number, number, number],
  subjectRadius: number,
  detail: Detail,
  seed: number,
): VegetationPassResult {
  const isDraft = detail === "draft";
  let densityMult = 1.0;

  for (let attempt = 0; attempt < 3; attempt++) {
    const firs: PropPlacement[] = [];
    const pines: PropPlacement[] = [];
    const broadleafs: PropPlacement[] = [];
    const shrubs: PropPlacement[] = [];
    const grasses: PropPlacement[] = [];
    const rocksA: PropPlacement[] = [];
    const rocksB: PropPlacement[] = [];

    const clearRadius = Math.max(3.4, subjectRadius * 1.45);
    const sightCorridor = Math.max(2.8, subjectRadius * 1.05);

    const canPlace = (x: number, y: number, minRoadDist: number, maxSlope: number): boolean => {
      if (Math.hypot(x - subjSculta[0], y - subjSculta[1]) < clearRadius) return false;
      if (Math.hypot(x - camSculta[0], y - camSculta[1]) < 4.5) return false;
      if (distToSegment2D(x, y, camSculta[0], camSculta[1], subjSculta[0], subjSculta[1]) < sightCorridor) return false;
      if (model.roadHalfWidth > 0 && Math.abs(y - model.roadCenterY(x)) < model.roadHalfWidth + minRoadDist) return false;
      if (model.slopeAt(x, y) > maxSlope) return false;
      return true;
    };

    const scatter = (
      target: PropPlacement[],
      count: number,
      rMin: number,
      rMax: number,
      sMin: number,
      sMax: number,
      minRoadDist: number,
      maxSlope: number,
      sink: number,
      salt: number,
    ) => {
      const want = Math.max(1, Math.round(count * densityMult));
      let tries = 0;
      let idx = 0;
      while (target.length < want && tries < want * 14) {
        tries++;
        idx++;
        const a = hash2(idx, salt, seed) * Math.PI * 2;
        const rr = rMin + Math.sqrt(hash2(idx + 71, salt + 13, seed)) * (rMax - rMin);
        const x = subjSculta[0] + Math.cos(a) * rr;
        const y = subjSculta[1] + Math.sin(a) * rr;
        if (!canPlace(x, y, minRoadDist, maxSlope)) continue;
        let tooClose = false;
        for (const p of target) {
          if (Math.hypot(p.x - x, p.y - y) < 2.2) { tooClose = true; break; }
        }
        if (tooClose) continue;
        const z = model.heightAt(x, y) - sink;
        const yaw = hash2(idx + 33, salt + 29, seed) * 360;
        const s = sMin + hash2(idx + 97, salt + 41, seed) * (sMax - sMin);
        target.push({ x, y, z, yaw, s });
      }
    };

    if (model.biome === "snowy_forest" || model.biome === "forest") {
      scatter(firs, isDraft ? 6 : 12, 5.5, 46, 0.85, 1.6, 1.5, 0.55, 0.18, 11);
      scatter(pines, isDraft ? 5 : 9, 6.5, 52, 0.85, 1.5, 1.5, 0.55, 0.16, 23);
      scatter(rocksA, isDraft ? 3 : 5, 4.2, 26, 0.65, 1.35, 1.0, 0.8, 0.22, 37);
      scatter(rocksB, isDraft ? 2 : 4, 5.0, 32, 0.6, 1.25, 1.0, 0.8, 0.18, 43);
      if (model.biome === "forest") scatter(shrubs, isDraft ? 4 : 7, 4.5, 24, 0.8, 1.3, 1.0, 0.6, 0.08, 59);
    } else if (model.biome === "meadow" || model.biome === "meadow_sunset") {
      scatter(broadleafs, isDraft ? 5 : 9, 11.0, 48, 0.9, 1.5, 1.5, 0.45, 0.18, 17);
      scatter(pines, isDraft ? 3 : 5, 18.0, 56, 0.9, 1.35, 1.5, 0.5, 0.16, 29);
      scatter(shrubs, isDraft ? 5 : 8, 5.5, 26, 0.75, 1.25, 1.0, 0.5, 0.08, 41);
      scatter(grasses, isDraft ? 6 : 12, 3.2, 18, 0.8, 1.4, 0.6, 0.5, 0.05, 53);
      scatter(rocksA, isDraft ? 2 : 3, 7.0, 28, 0.5, 0.95, 1.0, 0.7, 0.18, 67);
    } else if (model.biome === "mountain_road") {
      scatter(firs, isDraft ? 7 : 11, 7.5, 48, 0.9, 1.55, 2.2, 0.75, 0.22, 19);
      scatter(pines, isDraft ? 5 : 8, 8.5, 52, 0.85, 1.45, 2.2, 0.75, 0.2, 31);
      scatter(rocksA, isDraft ? 4 : 6, 5.5, 30, 0.75, 1.55, 1.4, 1.1, 0.25, 47);
      scatter(rocksB, isDraft ? 3 : 5, 6.5, 34, 0.7, 1.4, 1.4, 1.1, 0.22, 61);
      scatter(shrubs, isDraft ? 4 : 7, 5.5, 26, 0.75, 1.2, 1.2, 0.7, 0.1, 73);
    } else if (model.biome === "canyon") {
      scatter(rocksA, isDraft ? 4 : 7, 5.5, 34, 0.8, 1.85, 1.5, 1.2, 0.24, 13);
      scatter(rocksB, isDraft ? 4 : 7, 6.5, 38, 0.75, 1.7, 1.5, 1.2, 0.22, 27);
      scatter(shrubs, isDraft ? 3 : 5, 5.5, 26, 0.65, 1.05, 1.2, 0.7, 0.08, 39);
    } else {
      scatter(broadleafs, isDraft ? 4 : 6, 10.0, 42, 0.85, 1.35, 2.0, 0.45, 0.18, 15);
      scatter(shrubs, isDraft ? 3 : 5, 7.0, 26, 0.75, 1.15, 1.5, 0.5, 0.08, 35);
    }

    // Foreground grass: dense alpha-cutout blade clumps across the near ground in front of the
    // preview camera (camera-relative placement), kept off roads and away from the subject.
    if (model.biome === "meadow" || model.biome === "meadow_sunset" || model.biome === "mountain_road" || model.biome === "forest") {
      const want = isDraft ? 50 : 150;
      const fx = subjSculta[0] - camSculta[0], fy = subjSculta[1] - camSculta[1];
      const fl = Math.max(0.1, Math.hypot(fx, fy));
      const ux = fx / fl, uy = fy / fl; // camera -> subject
      const px = -uy, py = ux;
      let placed = 0;
      for (let i = 1; placed < want && i < want * 10; i++) {
        const dist = 1.4 + 10.5 * Math.pow(Math.min(1, hash2(i, 5, seed + 211) * 2), 1.1);
        const halfW = 1.2 + dist * 0.95;
        const lateral = (Math.min(1, hash2(i, 9, seed + 223) * 2) - 0.5) * 2 * halfW;
        const gx = camSculta[0] + ux * dist + px * lateral;
        const gy = camSculta[1] + uy * dist + py * lateral;
        if (Math.hypot(gx - subjSculta[0], gy - subjSculta[1]) < Math.max(1.8, subjectRadius * 0.8)) continue;
        if (model.roadHalfWidth > 0 && Math.abs(gy - model.roadCenterY(gx)) < model.roadHalfWidth + 0.3) continue;
        if (model.slopeAt(gx, gy) > 0.65) continue;
        const gs = 1.3 + Math.min(1, hash2(i, 13, seed + 227) * 2) * 1.2;
        grasses.push({ x: gx, y: gy, z: model.heightAt(gx, gy) - 0.03, yaw: hash2(i, 17, seed + 229) * 720, s: gs });
        placed++;
      }
    }

    // Forest layers: trees placed in camera space so they land inside the preview frame.
    // Depth layers: flanking mid-ground beside the subject, a band behind the subject, and a
    // far tree line, with larger trees further back so the forest reads as dense woodland.
    if (model.biome === "snowy_forest" || model.biome === "forest" || model.biome === "mountain_road") {
      const fx = subjSculta[0] - camSculta[0], fy = subjSculta[1] - camSculta[1];
      const fl = Math.max(0.1, Math.hypot(fx, fy));
      const ux = fx / fl, uy = fy / fl;
      const px = -uy, py = ux;
      const forest = model.biome !== "mountain_road";
      const layers: { d0: number; d1: number; lat: number; gap: number; want: number; s0: number; s1: number; clear: number }[] = forest
        ? [
            { d0: fl * 0.55, d1: fl + 4, lat: 0.62, gap: 2.2, want: isDraft ? 4 : 8, s0: 0.95, s1: 1.35, clear: 3.0 },
            { d0: fl + 4, d1: fl + 18, lat: 0.7, gap: 2.3, want: isDraft ? 5 : 12, s0: 1.05, s1: 1.5, clear: clearRadius + 1.0 },
            { d0: fl + 18, d1: fl + 42, lat: 0.8, gap: 2.4, want: isDraft ? 6 : 16, s0: 1.15, s1: 1.65, clear: 0 },
            { d0: fl + 42, d1: fl + 75, lat: 0.9, gap: 2.6, want: isDraft ? 6 : 16, s0: 1.2, s1: 1.8, clear: 0 },
          ]
        : [
            { d0: fl + 6, d1: fl + 30, lat: 0.75, gap: 3.4, want: isDraft ? 2 : 4, s0: 1.0, s1: 1.45, clear: clearRadius },
            { d0: fl + 30, d1: fl + 65, lat: 0.9, gap: 3.6, want: isDraft ? 3 : 6, s0: 1.1, s1: 1.6, clear: 0 },
          ];
      let salt = 700;
      for (const L of layers) {
        let placed = 0;
        for (let i = 1; placed < L.want && i < L.want * 14; i++) {
          const depth = L.d0 + (L.d1 - L.d0) * Math.min(1, hash2(i, 23, seed + salt) * 2);
          const halfW = 3.5 + depth * L.lat;
          const lateral = (Math.min(1, hash2(i, 29, seed + salt + 1) * 2) - 0.5) * 2 * halfW;
          const gx = camSculta[0] + ux * depth + px * lateral;
          const gy = camSculta[1] + uy * depth + py * lateral;
          if (L.clear > 0 && Math.hypot(gx - subjSculta[0], gy - subjSculta[1]) < L.clear) continue;
          if (Math.hypot(gx - camSculta[0], gy - camSculta[1]) < 6) continue;
          // keep the near sight line to the subject open
          if (depth < fl + 2 && distToSegment2D(gx, gy, camSculta[0], camSculta[1], subjSculta[0], subjSculta[1]) < sightCorridor * 1.15) continue;
          if (model.roadHalfWidth > 0 && Math.abs(gy - model.roadCenterY(gx)) < model.roadHalfWidth + 2.0) continue;
          if (model.slopeAt(gx, gy) > 0.62) continue;
          let tooClose = false;
          for (const q of [...firs, ...pines]) {
            if (Math.hypot(q.x - gx, q.y - gy) < L.gap) { tooClose = true; break; }
          }
          if (tooClose) continue;
          const pine = hash2(i, 31, seed + salt + 2) * 2 > 1.15;
          const sc = L.s0 + Math.min(1, hash2(i, 37, seed + salt + 3) * 2) * (L.s1 - L.s0);
          (pine ? pines : firs).push({ x: gx, y: gy, z: model.heightAt(gx, gy) - 0.17, yaw: hash2(i, 41, seed + salt + 4) * 720, s: sc });
          placed++;
        }
        salt += 11;
      }
    }

    // Ground detail: small scanned rocks, pebble clusters and sticks scattered over the
    // near ground in front of the camera, kept off roads and away from the subject.
    const pebbles: PropPlacement[] = [];
    const detailRocks: PropPlacement[] = [];
    const sticks: PropPlacement[] = [];
    {
      const fx = subjSculta[0] - camSculta[0], fy = subjSculta[1] - camSculta[1];
      const fl = Math.max(0.1, Math.hypot(fx, fy));
      const ux = fx / fl, uy = fy / fl;
      const px = -uy, py = ux;
      const scatterDetail = (target: PropPlacement[], want: number, salt: number, sMin: number, sMax: number, sink: number, dMax: number) => {
        let placed = 0;
        for (let i = 1; placed < want && i < want * 12; i++) {
          const dist = 1.2 + dMax * Math.pow(Math.min(1, hash2(i, 3, seed + salt) * 2), 1.2);
          const halfW = 1.4 + dist * 1.0;
          const lateral = (Math.min(1, hash2(i, 7, seed + salt + 1) * 2) - 0.5) * 2 * halfW;
          const gx = camSculta[0] + ux * dist + px * lateral;
          const gy = camSculta[1] + uy * dist + py * lateral;
          if (Math.hypot(gx - subjSculta[0], gy - subjSculta[1]) < Math.max(1.5, subjectRadius * 0.75)) continue;
          if (Math.hypot(gx - camSculta[0], gy - camSculta[1]) < 1.0) continue;
          if (model.roadHalfWidth > 0 && Math.abs(gy - model.roadCenterY(gx)) < model.roadHalfWidth + 0.15) continue;
          if (model.slopeAt(gx, gy) > 0.7) continue;
          const sc = sMin + Math.min(1, hash2(i, 11, seed + salt + 2) * 2) * (sMax - sMin);
          target.push({ x: gx, y: gy, z: model.heightAt(gx, gy) - sink * sc, yaw: hash2(i, 19, seed + salt + 3) * 720, s: sc });
          placed++;
        }
      };
      const snowy = model.biome === "snowy_forest";
      const canyon = model.biome === "canyon";
      scatterDetail(pebbles, isDraft ? 18 : (canyon ? 70 : 46), 401, 0.35, 0.9, 0.03, 16);
      scatterDetail(detailRocks, isDraft ? 6 : (snowy ? 16 : 12), 431, snowy ? 0.7 : 0.5, snowy ? 1.8 : 1.4, 0.12, 20);
      if (!canyon) scatterDetail(sticks, isDraft ? 6 : 16, 461, 0.6, 1.2, 0.01, 16);
    }

    const lines = [
      ...emitInstancedAsset("scene_firs", "forgen_tree_fir.glb", "scene/trees", firs),
      ...emitInstancedAsset("scene_pines", "forgen_tree_pine.glb", "scene/trees", pines),
      ...emitInstancedAsset("scene_broadleaf", "forgen_tree_broadleaf.glb", "scene/trees", broadleafs),
      ...emitInstancedAsset("scene_shrubs", "forgen_shrub_01.glb", "scene/shrubs", shrubs),
      ...emitInstancedAsset("scene_grass", "forgen_grass_01.glb", "scene/grass", grasses),
      ...emitInstancedAsset("scene_rocks_a", "forgen_rock_boulder_01.glb", "scene/rocks", rocksA),
      ...emitInstancedAsset("scene_rocks_b", "forgen_rock_namaqualand_boulder_02.glb", "scene/rocks", rocksB),
      ...emitInstancedAsset("scene_pebbles", "forgen_detail_pebbles.glb", "scene/detail", pebbles),
      ...emitInstancedAsset("scene_detailrocks", model.biome === "snowy_forest" ? "forgen_detail_snowrock.glb" : "forgen_detail_rock.glb", "scene/detail", detailRocks),
    ];

    const totalCount = firs.length + pines.length + broadleafs.length + shrubs.length + grasses.length + rocksA.length + rocksB.length;
    const uniqueAssets =
      (firs.length > 0 ? 1 : 0) + (pines.length > 0 ? 1 : 0) + (broadleafs.length > 0 ? 1 : 0) +
      (shrubs.length > 0 ? 1 : 0) + (grasses.length > 0 ? 1 : 0) + (rocksA.length > 0 ? 1 : 0) + (rocksB.length > 0 ? 1 : 0);
    const estGlbMB = Number((uniqueAssets * 1.15 + totalCount * 0.16).toFixed(2));
    const minRequired = model.biome === "canyon" ? 6 : 8;
    const ok = totalCount >= minRequired && estGlbMB < 36;
    if (ok || attempt === 2) {
      return { lines, count: totalCount, estGlbMB, passed: ok, retries: attempt };
    }
    densityMult = estGlbMB >= 36 ? densityMult * 0.72 : densityMult * 1.25;
  }
  return { lines: [], count: 0, estGlbMB: 0, passed: false, retries: 2 };
}

function toGltf(p: [number, number, number]): [number, number, number] {
  return [p[0], p[2], -p[1]];
}

function biomeAtmosphere(biome: SceneBiome): {
  sky: SkyPreset;
  fog: SceneMeta["fog"];
  sun: SceneMeta["sun"];
} {
  switch (biome) {
    case "snowy_forest":
      return {
        sky: "winter",
        fog: { color: [0.74, 0.81, 0.90], start: 55, end: 260 },
        sun: { dir: [0.55, 0.62, 0.56], color: [1.05, 0.98, 0.90] },
      };
    case "canyon":
      return {
        sky: "canyon",
        fog: { color: [0.80, 0.68, 0.58], start: 60, end: 280 },
        sun: { dir: [0.64, 0.52, -0.56], color: [1.22, 0.94, 0.68] },
      };
    case "canyon_flight":
      return {
        sky: "sunset",
        fog: { color: [0.80, 0.62, 0.50], start: 90, end: 420 },
        sun: { dir: [0.42, 0.28, -0.86], color: [1.35, 0.76, 0.42] },
      };
    case "meadow_sunset":
      return {
        sky: "sunset",
        fog: { color: [0.86, 0.68, 0.52], start: 50, end: 240 },
        sun: { dir: [0.35, 0.26, -0.90], color: [1.32, 0.82, 0.48] },
      };
    case "mountain_road":
      return {
        sky: "mountain",
        fog: { color: [0.68, 0.77, 0.88], start: 55, end: 260 },
        sun: { dir: [0.62, 0.68, 0.39], color: [1.12, 1.04, 0.92] },
      };
    default:
      return {
        sky: "daylight",
        fog: { color: [0.72, 0.81, 0.91], start: 55, end: 260 },
        sun: { dir: [0.58, 0.72, 0.38], color: [1.10, 1.04, 0.96] },
      };
  }
}

export interface StagedSceneBuild {
  model: TerrainModel;
  meta: SceneMeta;
  headerLine: string;
  envLines: string[];
  subjectBaseZ: number;
  subjectYawOffset: number;
}

export function buildStagedScene(opts: {
  biome: SceneBiome;
  detail: Detail;
  seed?: number;
  subjectRadius: number;
  subjectHeight: number;
  subjectCenterX?: number;
  subjectCenterY?: number;
}): StagedSceneBuild {
  const seed = opts.seed ?? 42;
  const tPass = runTerrainPass(opts.biome, opts.detail, seed);
  const model = tPass.model;

  const sx = opts.subjectCenterX ?? 0;
  const sy = opts.subjectCenterY ?? model.roadCenterY(sx);
  const sz = model.heightAt(sx, sy);
  const subjYawOffset = model.roadHalfWidth > 0 ? model.roadHeadingDeg(sx) : 0;

  const fov = 44;
  const tanHalf = Math.tan((fov * Math.PI) / 360);
  const azRad =
    opts.biome === "canyon" || opts.biome === "mountain_road"
      ? (-28 * Math.PI) / 180
      : (-48 * Math.PI) / 180;
  let dist = Math.max(4.6, opts.subjectRadius * 3.15);
  const camElev = Math.max(1.35, opts.subjectHeight * 0.92 + 0.55);
  let camSculta: [number, number, number] = [0, 0, 0];
  let targetSculta: [number, number, number] = [sx, sy, sz + opts.subjectHeight * 0.52];
  let coverage = 0;
  let camRetries = 0;
  let camPassed = false;

  for (let attempt = 0; attempt < 4; attempt++) {
    const cx = sx + Math.cos(azRad) * dist;
    const cy = sy + Math.sin(azRad) * dist;
    const cz = Math.max(sz + camElev, model.heightAt(cx, cy) + 1.15);
    camSculta = [cx, cy, cz];
    targetSculta = [sx, sy, sz + opts.subjectHeight * 0.48];
    const actualDist = Math.hypot(cx - sx, cy - sy, cz - targetSculta[2]);
    coverage = (opts.subjectRadius * 2) / (2 * actualDist * tanHalf);
    if (coverage >= 0.16 && coverage <= 0.48) {
      camPassed = true;
      camRetries = attempt;
      break;
    }
    camRetries = attempt + 1;
    if (coverage < 0.16) dist *= 0.78;
    else dist *= 1.24;
  }

  const vPass = runVegetationPass(model, camSculta, [sx, sy, sz], opts.subjectRadius, opts.detail, seed);
  const atmo = biomeAtmosphere(opts.biome);
  const meta: SceneMeta = {
    biome: opts.biome,
    sky: atmo.sky,
    camera: { eye: toGltf(camSculta), target: toGltf(targetSculta), fov },
    fog: atmo.fog,
    sun: atmo.sun,
    gates: {
      terrain: { passed: tPass.passed, retries: tPass.retries, extent: model.extent },
      vegetation: { passed: vPass.passed, retries: vPass.retries, count: vPass.count, estGlbMB: vPass.estGlbMB },
      subject: { passed: camPassed, retries: camRetries, screenCoverage: Number(coverage.toFixed(3)) },
    },
  };

  return {
    model,
    meta,
    headerLine: "# @forgen-scene " + JSON.stringify(meta),
    envLines: [...tPass.lines, ...vPass.lines],
    subjectBaseZ: sz,
    subjectYawOffset: subjYawOffset,
  };
}
