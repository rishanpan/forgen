import * as T from "three";
import type { OrmCondition } from "./types";

interface MaterialOrmSnapshot {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  colorHex: number;
  clearcoat: number;
  clearcoatRoughness: number;
  aoMapIntensity: number;
}

const snapshots = new WeakMap<T.Material, MaterialOrmSnapshot>();

export interface OrmDetectionResult {
  hasOrmMap: boolean;
  hasSeparateRoughness: boolean;
  hasSeparateMetalness: boolean;
  hasBakedAo: boolean;
  sharedOrmTexture: T.Texture | null;
}

/**
 * Inspects a PBR material to detect whether glTF packed ORM channels
 * (R=AO, G=Roughness, B=Metalness) or separate maps are bound.
 */
export function detectOrmMaps(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
): OrmDetectionResult {
  const r = material.roughnessMap;
  const m = material.metalnessMap;
  const ao = material.aoMap;
  const packedRM = r !== null && m !== null && r === m;
  const packedORM = packedRM && ao !== null && ao === r;
  return {
    hasOrmMap: packedRM || packedORM,
    hasSeparateRoughness: r !== null && !packedRM,
    hasSeparateMetalness: m !== null && !packedRM,
    hasBakedAo: ao !== null,
    sharedOrmTexture: packedRM ? r : null,
  };
}

/**
 * Ensures a BufferGeometry has a second UV attribute (`uv1`) whenever a baked
 * `aoMap` is present on its material (required by Three.js r151+ / r180).
 */
export function ensureAoUv1(geometry: T.BufferGeometry): boolean {
  const uv = geometry.getAttribute("uv");
  const uv1 = geometry.getAttribute("uv1");
  if (!uv || uv1) return false;
  geometry.setAttribute("uv1", uv.clone());
  return true;
}

export function captureOrmSnapshot(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
): MaterialOrmSnapshot {
  const existing = snapshots.get(material);
  if (existing) return existing;
  const snap: MaterialOrmSnapshot = {
    roughness: material.roughness,
    metalness: material.metalness,
    envMapIntensity: material.envMapIntensity,
    colorHex: material.color.getHex(),
    clearcoat:
      material instanceof T.MeshPhysicalMaterial ? material.clearcoat : 0,
    clearcoatRoughness:
      material instanceof T.MeshPhysicalMaterial
        ? material.clearcoatRoughness
        : 0,
    aoMapIntensity: material.aoMapIntensity,
  };
  snapshots.set(material, snap);
  return snap;
}

/**
 * Non-destructively applies an ORM surface finish preset while preserving the
 * original material values in a WeakMap so switching back is lossless.
 */
export function applyOrmCondition(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
  condition: OrmCondition,
  aoEnabled = true,
): void {
  const base = captureOrmSnapshot(material);
  material.aoMapIntensity = aoEnabled ? Math.max(base.aoMapIntensity, 0.9) : 0;

  if (condition === "original") {
    material.roughness = base.roughness;
    material.metalness = base.metalness;
    material.envMapIntensity = base.envMapIntensity;
    material.color.setHex(base.colorHex);
    if (material instanceof T.MeshPhysicalMaterial) {
      material.clearcoat = base.clearcoat;
      material.clearcoatRoughness = base.clearcoatRoughness;
    }
    material.needsUpdate = true;
    return;
  }

  // Restore base albedo before applying condition multipliers.
  material.color.setHex(base.colorHex);

  switch (condition) {
    case "painted": {
      material.metalness = Math.min(base.metalness, 0.12);
      material.roughness = Math.max(
        0.22,
        Math.min(0.42, base.roughness * 0.72),
      );
      material.envMapIntensity = base.envMapIntensity * 1.15;
      if (material instanceof T.MeshPhysicalMaterial) {
        material.clearcoat = Math.max(base.clearcoat, 0.85);
        material.clearcoatRoughness = 0.09;
      }
      break;
    }
    case "bareMetal": {
      material.metalness = Math.max(base.metalness, 0.94);
      material.roughness = Math.max(0.1, Math.min(0.38, base.roughness * 0.65));
      material.envMapIntensity = base.envMapIntensity * 1.35;
      if (material instanceof T.MeshPhysicalMaterial) {
        material.clearcoat = 0;
        material.clearcoatRoughness = 0;
      }
      break;
    }
    case "wet": {
      material.color.multiplyScalar(0.68);
      material.roughness = Math.max(0.06, base.roughness * 0.28);
      material.metalness = base.metalness;
      material.envMapIntensity = base.envMapIntensity * 1.45;
      if (material instanceof T.MeshPhysicalMaterial) {
        material.clearcoat = Math.max(base.clearcoat, 0.92);
        material.clearcoatRoughness = 0.05;
      }
      break;
    }
    case "dry": {
      material.color.multiplyScalar(1.06);
      material.roughness = Math.min(
        0.96,
        Math.max(0.58, base.roughness * 1.25),
      );
      material.metalness = base.metalness * 0.85;
      material.envMapIntensity = base.envMapIntensity * 0.85;
      if (material instanceof T.MeshPhysicalMaterial) {
        material.clearcoat = 0;
        material.clearcoatRoughness = 0.3;
      }
      break;
    }
    case "weathered": {
      material.color.multiplyScalar(0.88);
      material.roughness = Math.min(0.92, Math.max(0.5, base.roughness * 1.2));
      material.metalness = Math.min(0.75, base.metalness * 0.82);
      material.envMapIntensity = base.envMapIntensity * 0.92;
      if (material instanceof T.MeshPhysicalMaterial) {
        material.clearcoat = base.clearcoat * 0.25;
        material.clearcoatRoughness = Math.max(base.clearcoatRoughness, 0.38);
      }
      break;
    }
  }

  material.needsUpdate = true;
}

export function restoreOrmCondition(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
): void {
  const snap = snapshots.get(material);
  if (!snap) return;
  material.roughness = snap.roughness;
  material.metalness = snap.metalness;
  material.envMapIntensity = snap.envMapIntensity;
  material.color.setHex(snap.colorHex);
  material.aoMapIntensity = snap.aoMapIntensity;
  if (material instanceof T.MeshPhysicalMaterial) {
    material.clearcoat = snap.clearcoat;
    material.clearcoatRoughness = snap.clearcoatRoughness;
  }
  material.needsUpdate = true;
}

export function hasOrmSnapshot(material: T.Material): boolean {
  return snapshots.has(material);
}
