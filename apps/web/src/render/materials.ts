import * as T from "three";
import {
  attachProceduralDetail,
  updateProceduralDetail,
} from "./proceduralDetail";
import {
  acquireProceduralTexturePair,
  releaseProceduralTexturePair,
  type ProceduralTexturePair,
} from "./proceduralNormals";
import type { MaterialPreset, MaterialPresetId } from "./types";

const BUILTIN_PRESETS: Readonly<Record<MaterialPresetId, MaterialPreset>> = {
  carClearcoatPaint: {
    id: "carClearcoatPaint",
    label: "Car paint",
    category: "painted",
    swatchHex: "#9e3a26",
    color: "#9e3a26",
    roughness: 0.32,
    metalness: 0.45,
    envMapIntensity: 1.35,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "panelLines",
    normalScale: 0.35,
    normalRepeat: 2,
    detailStrength: 0.05,
    detailScale: 2.0,
    detailRidged: false,
    recommendedCondition: "painted",
    requiresPhysical: true,
  },
  chrome: {
    id: "chrome",
    label: "Chrome",
    category: "metal",
    swatchHex: "#e6eaef",
    color: "#e6eaef",
    roughness: 0.05,
    metalness: 1.0,
    envMapIntensity: 1.55,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 2.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "none",
    normalScale: 0,
    normalRepeat: 1,
    detailStrength: 0.02,
    detailScale: 4.0,
    detailRidged: false,
    recommendedCondition: "bareMetal",
    requiresPhysical: false,
  },
  brushedMetal: {
    id: "brushedMetal",
    label: "Brushed metal",
    category: "metal",
    swatchHex: "#9ba1a6",
    color: "#9ba1a6",
    roughness: 0.28,
    metalness: 0.96,
    envMapIntensity: 1.25,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 2.2,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "brushed",
    normalScale: 0.45,
    normalRepeat: 3,
    detailStrength: 0.1,
    detailScale: 3.0,
    detailRidged: false,
    recommendedCondition: "bareMetal",
    requiresPhysical: false,
  },
  rubber: {
    id: "rubber",
    label: "Rubber",
    category: "soft",
    swatchHex: "#242523",
    color: "#242523",
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.55,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 1.52,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.6,
    normalKind: "concrete",
    normalScale: 0.28,
    normalRepeat: 6,
    detailStrength: 0.12,
    detailScale: 5.0,
    detailRidged: false,
    recommendedCondition: "dry",
    requiresPhysical: false,
  },
  glass: {
    id: "glass",
    label: "Glass",
    category: "transparent",
    swatchHex: "#b8d6e3",
    color: "#e6f2f6",
    roughness: 0.04,
    metalness: 0,
    envMapIntensity: 1.4,
    clearcoat: 0.35,
    clearcoatRoughness: 0.03,
    transmission: 0.96,
    ior: 1.52,
    thickness: 0.35,
    attenuationColor: "#cfe5ed",
    attenuationDistance: 1.6,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "none",
    normalScale: 0,
    normalRepeat: 1,
    detailStrength: 0,
    detailScale: 1,
    detailRidged: false,
    recommendedCondition: "original",
    requiresPhysical: true,
  },
  plastic: {
    id: "plastic",
    label: "Plastic",
    category: "painted",
    swatchHex: "#d6d1c6",
    color: "#d6d1c6",
    roughness: 0.38,
    metalness: 0,
    envMapIntensity: 0.92,
    clearcoat: 0.25,
    clearcoatRoughness: 0.2,
    transmission: 0,
    ior: 1.49,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "none",
    normalScale: 0,
    normalRepeat: 1,
    detailStrength: 0.05,
    detailScale: 4.0,
    detailRidged: false,
    recommendedCondition: "original",
    requiresPhysical: true,
  },
  wood: {
    id: "wood",
    label: "Wood",
    category: "natural",
    swatchHex: "#7c5737",
    color: "#7c5737",
    roughness: 0.72,
    metalness: 0,
    envMapIntensity: 0.75,
    clearcoat: 0.08,
    clearcoatRoughness: 0.45,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "woodGrain",
    normalScale: 0.75,
    normalRepeat: 3,
    detailStrength: 0.22,
    detailScale: 1.8,
    detailRidged: false,
    recommendedCondition: "dry",
    requiresPhysical: true,
  },
  concrete: {
    id: "concrete",
    label: "Concrete",
    category: "architectural",
    swatchHex: "#87847d",
    color: "#87847d",
    roughness: 0.88,
    metalness: 0,
    envMapIntensity: 0.65,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "concrete",
    normalScale: 0.9,
    normalRepeat: 3,
    detailStrength: 0.3,
    detailScale: 1.2,
    detailRidged: false,
    recommendedCondition: "weathered",
    requiresPhysical: false,
  },
  rock: {
    id: "rock",
    label: "Canyon rock",
    category: "natural",
    swatchHex: "#8c6148",
    color: "#8c6148",
    roughness: 0.91,
    metalness: 0.02,
    envMapIntensity: 0.68,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "rockGrain",
    normalScale: 1.35,
    normalRepeat: 3,
    detailStrength: 0.45,
    detailScale: 0.55,
    detailRidged: true,
    recommendedCondition: "dry",
    requiresPhysical: false,
  },
  grass: {
    id: "grass",
    label: "Grass",
    category: "natural",
    swatchHex: "#556d3d",
    color: "#556d3d",
    roughness: 0.86,
    metalness: 0,
    envMapIntensity: 0.6,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 1.45,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0.35,
    sheenRoughness: 0.72,
    sheenColor: "#8fb573",
    normalKind: "rockGrain",
    normalScale: 0.8,
    normalRepeat: 6,
    detailStrength: 0.38,
    detailScale: 1.4,
    detailRidged: false,
    recommendedCondition: "dry",
    requiresPhysical: true,
  },
  snow: {
    id: "snow",
    label: "Snow",
    category: "natural",
    swatchHex: "#e9edf2",
    color: "#e9edf2",
    roughness: 0.56,
    metalness: 0,
    envMapIntensity: 0.95,
    clearcoat: 0.18,
    clearcoatRoughness: 0.42,
    transmission: 0,
    ior: 1.31,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0.25,
    sheenRoughness: 0.65,
    sheenColor: "#f7faff",
    normalKind: "sandRipples",
    normalScale: 0.42,
    normalRepeat: 4,
    detailStrength: 0.24,
    detailScale: 1.1,
    detailRidged: false,
    recommendedCondition: "original",
    requiresPhysical: true,
  },
  sand: {
    id: "sand",
    label: "Sand",
    category: "natural",
    swatchHex: "#b99c72",
    color: "#b99c72",
    roughness: 0.88,
    metalness: 0,
    envMapIntensity: 0.68,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "sandRipples",
    normalScale: 0.95,
    normalRepeat: 4,
    detailStrength: 0.28,
    detailScale: 1.0,
    detailRidged: false,
    recommendedCondition: "dry",
    requiresPhysical: false,
  },
  water: {
    id: "water",
    label: "Water",
    category: "transparent",
    swatchHex: "#2a5d67",
    color: "#1f4e59",
    roughness: 0.06,
    metalness: 0.05,
    envMapIntensity: 1.5,
    clearcoat: 0.6,
    clearcoatRoughness: 0.04,
    transmission: 0.78,
    ior: 1.333,
    thickness: 1.5,
    attenuationColor: "#1d5866",
    attenuationDistance: 2.2,
    opacity: 0.92,
    transparent: true,
    sheen: 0,
    sheenRoughness: 0.5,
    normalKind: "sandRipples",
    normalScale: 0.24,
    normalRepeat: 6,
    detailStrength: 0.08,
    detailScale: 2.5,
    detailRidged: false,
    recommendedCondition: "wet",
    requiresPhysical: true,
    doubleSided: true,
  },
  fabric: {
    id: "fabric",
    label: "Fabric",
    category: "soft",
    swatchHex: "#4e5352",
    color: "#4e5352",
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.55,
    clearcoat: 0,
    clearcoatRoughness: 0,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0.85,
    sheenRoughness: 0.58,
    sheenColor: "#c5c3ba",
    normalKind: "fabricWeave",
    normalScale: 0.8,
    normalRepeat: 8,
    detailStrength: 0.14,
    detailScale: 3.5,
    detailRidged: false,
    recommendedCondition: "dry",
    requiresPhysical: true,
  },
  leather: {
    id: "leather",
    label: "Leather",
    category: "soft",
    swatchHex: "#513527",
    color: "#513527",
    roughness: 0.56,
    metalness: 0,
    envMapIntensity: 0.85,
    clearcoat: 0.16,
    clearcoatRoughness: 0.42,
    transmission: 0,
    ior: 1.52,
    thickness: 0,
    opacity: 1,
    transparent: false,
    sheen: 0.28,
    sheenRoughness: 0.52,
    sheenColor: "#8a604a",
    normalKind: "rockGrain",
    normalScale: 0.48,
    normalRepeat: 7,
    detailStrength: 0.18,
    detailScale: 4.5,
    detailRidged: false,
    recommendedCondition: "weathered",
    requiresPhysical: true,
  },
};

const customRegistry = new Map<string, MaterialPreset>();
const ownedProceduralPairs = new WeakMap<T.Material, ProceduralTexturePair>();

export const MATERIAL_PRESET_ORDER: readonly MaterialPresetId[] = [
  "carClearcoatPaint",
  "chrome",
  "brushedMetal",
  "rubber",
  "glass",
  "plastic",
  "wood",
  "concrete",
  "rock",
  "grass",
  "snow",
  "sand",
  "water",
  "fabric",
  "leather",
] as const;

export const MATERIAL_PRESETS: Readonly<
  Record<MaterialPresetId, MaterialPreset>
> = BUILTIN_PRESETS;

export function getMaterialPreset(id: MaterialPresetId): MaterialPreset {
  const custom = customRegistry.get(id);
  if (custom) return { ...custom };
  return { ...BUILTIN_PRESETS[id] };
}

export function listMaterialPresets(): MaterialPreset[] {
  const list: MaterialPreset[] = MATERIAL_PRESET_ORDER.map((id) => ({
    ...BUILTIN_PRESETS[id],
  }));
  for (const preset of customRegistry.values()) {
    list.push({ ...preset });
  }
  return list;
}

export function registerMaterialPreset(preset: MaterialPreset): void {
  customRegistry.set(preset.id, { ...preset });
}

export function hasCustomMaterialPreset(id: string): boolean {
  return customRegistry.has(id);
}

export function clearCustomMaterialPresets(): void {
  customRegistry.clear();
}

export function upgradeToPhysical(
  source: T.MeshStandardMaterial,
): T.MeshPhysicalMaterial {
  if (source instanceof T.MeshPhysicalMaterial) {
    return source;
  }
  const phys = new T.MeshPhysicalMaterial();
  phys.name = source.name;
  phys.color.copy(source.color);
  phys.roughness = source.roughness;
  phys.metalness = source.metalness;
  phys.envMapIntensity = source.envMapIntensity;
  phys.map = source.map;
  phys.normalMap = source.normalMap;
  phys.normalScale.copy(source.normalScale);
  phys.roughnessMap = source.roughnessMap;
  phys.metalnessMap = source.metalnessMap;
  phys.aoMap = source.aoMap;
  phys.aoMapIntensity = source.aoMapIntensity;
  phys.emissive.copy(source.emissive);
  phys.emissiveIntensity = source.emissiveIntensity;
  phys.emissiveMap = source.emissiveMap;
  phys.opacity = source.opacity;
  phys.transparent = source.transparent;
  phys.side = source.side;
  phys.clippingPlanes = source.clippingPlanes;
  phys.wireframe = source.wireframe;
  phys.vertexColors = source.vertexColors;
  return phys;
}

export interface CreateMaterialOptions {
  withProceduralTextures?: boolean;
  withProceduralDetail?: boolean;
  textureSize?: number;
}

export function releaseMaterialProceduralMaps(material: T.Material): void {
  const prev = ownedProceduralPairs.get(material);
  if (prev) {
    releaseProceduralTexturePair(prev);
    ownedProceduralPairs.delete(material);
  }
}

export function applyPresetToMaterial(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
  presetId: MaterialPresetId,
  options: CreateMaterialOptions = {},
): void {
  const preset = getMaterialPreset(presetId);
  material.color.set(preset.color);
  material.roughness = preset.roughness;
  material.metalness = preset.metalness;
  material.envMapIntensity = preset.envMapIntensity;
  material.opacity = preset.opacity;
  material.transparent = preset.transparent;
  if (preset.doubleSided) {
    material.side = T.DoubleSide;
  }
  if (preset.emissive) {
    material.emissive.set(preset.emissive);
    material.emissiveIntensity = preset.emissiveIntensity ?? 1.5;
  }

  if (material instanceof T.MeshPhysicalMaterial) {
    material.clearcoat = preset.clearcoat;
    material.clearcoatRoughness = preset.clearcoatRoughness;
    material.transmission = preset.transmission;
    material.ior = preset.ior;
    material.thickness = preset.thickness;
    if (preset.attenuationColor) {
      material.attenuationColor.set(preset.attenuationColor);
    }
    material.attenuationDistance = preset.attenuationDistance ?? Infinity;
    material.sheen = preset.sheen;
    material.sheenRoughness = preset.sheenRoughness;
    if (preset.sheenColor) {
      material.sheenColor.set(preset.sheenColor);
    }
  }

  releaseMaterialProceduralMaps(material);
  if (options.withProceduralTextures && preset.normalKind !== "none") {
    const pair = acquireProceduralTexturePair(
      preset.normalKind,
      options.textureSize ?? 256,
      2.4,
      preset.normalRepeat,
    );
    ownedProceduralPairs.set(material, pair);
    material.normalMap = pair.normalMap;
    material.normalScale.set(preset.normalScale, preset.normalScale);
  } else if (options.withProceduralTextures === false && !material.normalMap) {
    material.normalScale.set(1, 1);
  }

  if (options.withProceduralDetail) {
    attachProceduralDetail(material, {
      detailEnabled: preset.detailStrength > 0 ? 1 : 0,
      detailStrength: preset.detailStrength,
      detailScale: preset.detailScale,
      detailRidged: preset.detailRidged ? 1 : 0,
    });
  } else {
    updateProceduralDetail(material, { detailEnabled: 0 });
  }

  material.needsUpdate = true;
}

export function createPresetMaterial(
  presetId: MaterialPresetId,
  options: CreateMaterialOptions = {},
): T.MeshStandardMaterial | T.MeshPhysicalMaterial {
  const preset = getMaterialPreset(presetId);
  const mat = preset.requiresPhysical
    ? new T.MeshPhysicalMaterial()
    : new T.MeshStandardMaterial();
  mat.name = preset.id;
  applyPresetToMaterial(mat, presetId, options);
  return mat;
}

export function inferMaterialPresetFromName(
  meshName: string,
): MaterialPresetId | null {
  const lower = meshName.toLowerCase();
  if (/river|lake|sea|ocean|water|pond|pool/.test(lower)) return "water";
  if (/glass|canopy|window|windshield|lens|visor/.test(lower)) return "glass";
  if (/chrome|mirror/.test(lower)) return "chrome";
  if (/tire|tyre|rubber|gasket|hose/.test(lower)) return "rubber";
  if (/rock|cliff|canyon|stone|boulder|mountain|terrain|land_/.test(lower)) {
    return "rock";
  }
  if (/sand|dune|beach|desert/.test(lower)) return "sand";
  if (/snow|ice|glacier/.test(lower)) return "snow";
  if (/grass|lawn|field|moss|foliage|leaf|leaves/.test(lower)) return "grass";
  if (/wood|plank|timber|bark|trunk|deck/.test(lower)) return "wood";
  if (/concrete|cement|pillar|dam|asphalt|road/.test(lower)) return "concrete";
  if (/seat|leather|saddle|grip/.test(lower)) return "leather";
  if (/cloth|fabric|banner|flag|sail/.test(lower)) return "fabric";
  if (/nozzle|exhaust|steel|titanium|alu|turbine|blade|metal/.test(lower)) {
    return "brushedMetal";
  }
  if (/car|chassis|fuselage|body|hull|wing/.test(lower)) {
    return "carClearcoatPaint";
  }
  return null;
}

const EMISSIVE_CONVENTION_RE =
  /emissive|glow|afterburner|thruster|burner|beacon|strobe|headlight|taillight|lamp|neon|navlight/i;

/**
 * Layer 10 helper: boosts HDR emissive energy on materials whose mesh or
 * material name follows emissive conventions so selective bloom picks them up.
 */
export function boostEmissiveByConvention(
  meshName: string,
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
  enabled: boolean,
): boolean {
  const matches =
    EMISSIVE_CONVENTION_RE.test(meshName) ||
    EMISSIVE_CONVENTION_RE.test(material.name) ||
    material.emissive.getHex() !== 0;

  if (!matches) return false;
  if (enabled) {
    if (material.emissive.getHex() === 0) {
      material.emissive.set("#ff9d52");
    }
    material.emissiveIntensity = Math.max(material.emissiveIntensity, 2.2);
    material.toneMapped = false;
  } else {
    material.toneMapped = true;
    material.emissiveIntensity = Math.min(material.emissiveIntensity, 1.0);
  }
  material.needsUpdate = true;
  return true;
}
