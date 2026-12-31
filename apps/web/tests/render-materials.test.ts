import * as T from "three";
import { afterEach, describe, expect, it } from "vitest";
import {
  MATERIAL_PRESET_ORDER,
  applyPresetToMaterial,
  boostEmissiveByConvention,
  clearCustomMaterialPresets,
  createPresetMaterial,
  getMaterialPreset,
  inferMaterialPresetFromName,
  listMaterialPresets,
  registerMaterialPreset,
} from "../src/render/materials";
import {
  applyOrmCondition,
  detectOrmMaps,
  ensureAoUv1,
  restoreOrmCondition,
} from "../src/render/orm";
import {
  generateHeightField,
  heightFieldToNormalBytes,
  heightFieldToRoughnessBytes,
  inferProceduralNormalKind,
} from "../src/render/proceduralNormals";

afterEach(() => {
  clearCustomMaterialPresets();
});

describe("PBR material preset registry", () => {
  it("exposes all 15 required presets with valid physical ranges", () => {
    const expectedIds = [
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
    ];
    expect(MATERIAL_PRESET_ORDER).toHaveLength(15);
    for (const id of expectedIds) {
      expect(MATERIAL_PRESET_ORDER).toContain(id);
    }

    const all = listMaterialPresets();
    expect(all.length).toBe(15);
    for (const p of all) {
      expect(p.roughness).toBeGreaterThanOrEqual(0);
      expect(p.roughness).toBeLessThanOrEqual(1);
      expect(p.metalness).toBeGreaterThanOrEqual(0);
      expect(p.metalness).toBeLessThanOrEqual(1);
      expect(p.clearcoat).toBeGreaterThanOrEqual(0);
      expect(p.clearcoat).toBeLessThanOrEqual(1);
      expect(p.transmission).toBeGreaterThanOrEqual(0);
      expect(p.transmission).toBeLessThanOrEqual(1);
      expect(p.ior).toBeGreaterThanOrEqual(1);
      expect(p.swatchHex).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("sets clearcoat on car paint and transmission on glass/water", () => {
    const car = createPresetMaterial("carClearcoatPaint");
    expect(car).toBeInstanceOf(T.MeshPhysicalMaterial);
    expect((car as T.MeshPhysicalMaterial).clearcoat).toBeCloseTo(1.0);

    const glass = createPresetMaterial("glass");
    expect(glass).toBeInstanceOf(T.MeshPhysicalMaterial);
    expect((glass as T.MeshPhysicalMaterial).transmission).toBeGreaterThan(0.9);
    expect((glass as T.MeshPhysicalMaterial).ior).toBeCloseTo(1.52);

    const water = createPresetMaterial("water");
    expect(water).toBeInstanceOf(T.MeshPhysicalMaterial);
    expect((water as T.MeshPhysicalMaterial).ior).toBeCloseTo(1.333);

    const chrome = createPresetMaterial("chrome");
    expect(chrome.metalness).toBe(1);
    expect(chrome.roughness).toBeLessThan(0.1);
  });

  it("returns isolated clones so mutating lookup results does not corrupt registry", () => {
    const a = getMaterialPreset("rock");
    a.roughness = 0.01;
    const b = getMaterialPreset("rock");
    expect(b.roughness).toBeGreaterThan(0.8);
  });

  it("supports custom preset registration without mutating built-ins", () => {
    const base = getMaterialPreset("brushedMetal");
    registerMaterialPreset({
      ...base,
      id: "brushedMetal",
      label: "Custom titanium",
      roughness: 0.19,
    });
    expect(getMaterialPreset("brushedMetal").label).toBe("Custom titanium");
    expect(getMaterialPreset("brushedMetal").roughness).toBeCloseTo(0.19);
    clearCustomMaterialPresets();
    expect(getMaterialPreset("brushedMetal").label).toBe("Brushed metal");
  });

  it("applies preset values cleanly onto existing physical materials", () => {
    const mat = new T.MeshPhysicalMaterial();
    applyPresetToMaterial(mat, "fabric", { withProceduralTextures: false });
    expect(mat.sheen).toBeGreaterThan(0.5);
    expect(mat.roughness).toBeGreaterThan(0.85);
  });

  it("infers presets and emissive boost by naming convention", () => {
    expect(inferMaterialPresetFromName("river")).toBe("water");
    expect(inferMaterialPresetFromName("canyon_cliff_01")).toBe("rock");
    expect(inferMaterialPresetFromName("cockpit_canopy")).toBe("glass");
    expect(inferMaterialPresetFromName("jet_fuselage")).toBe(
      "carClearcoatPaint",
    );

    const burner = new T.MeshStandardMaterial({ color: "#333333" });
    expect(boostEmissiveByConvention("left_afterburner", burner, true)).toBe(
      true,
    );
    expect(burner.toneMapped).toBe(false);
    expect(burner.emissiveIntensity).toBeGreaterThanOrEqual(2);
    boostEmissiveByConvention("left_afterburner", burner, false);
    expect(burner.toneMapped).toBe(true);
  });
});

describe("ORM condition presets and baked AO", () => {
  it("detects packed ORM texture channels and copies uv -> uv1", () => {
    const shared = new T.Texture();
    const mat = new T.MeshStandardMaterial({
      aoMap: shared,
      roughnessMap: shared,
      metalnessMap: shared,
    });
    const info = detectOrmMaps(mat);
    expect(info.hasOrmMap).toBe(true);
    expect(info.hasBakedAo).toBe(true);
    expect(info.sharedOrmTexture).toBe(shared);

    const geom = new T.BoxGeometry(1, 1, 1);
    expect(geom.getAttribute("uv1")).toBeUndefined();
    expect(ensureAoUv1(geom)).toBe(true);
    expect(geom.getAttribute("uv1")).toBeDefined();
    expect(ensureAoUv1(geom)).toBe(false);
  });

  it("applies wet/dry/painted/bareMetal conditions non-destructively", () => {
    const mat = new T.MeshPhysicalMaterial({
      color: "#8c6148",
      roughness: 0.72,
      metalness: 0.1,
    });
    const origColor = mat.color.getHex();
    applyOrmCondition(mat, "wet");
    expect(mat.roughness).toBeLessThan(0.3);
    expect(mat.clearcoat).toBeGreaterThan(0.8);

    applyOrmCondition(mat, "bareMetal");
    expect(mat.metalness).toBeGreaterThan(0.9);

    restoreOrmCondition(mat);
    expect(mat.roughness).toBeCloseTo(0.72);
    expect(mat.metalness).toBeCloseTo(0.1);
    expect(mat.color.getHex()).toBe(origColor);
  });
});

describe("Procedural normal generator", () => {
  it("produces deterministic normalized RGBA normal maps and roughness maps", () => {
    const h1 = generateHeightField("rockGrain", 32, 17);
    const h2 = generateHeightField("rockGrain", 32, 17);
    expect(h1).toEqual(h2);
    for (let i = 0; i < h1.length; i++) {
      expect(h1[i]).toBeGreaterThanOrEqual(0);
      expect(h1[i]).toBeLessThanOrEqual(1);
    }

    const normals = heightFieldToNormalBytes(h1, 32, 2.5);
    expect(normals.length).toBe(32 * 32 * 4);
    for (let i = 0; i < normals.length; i += 4) {
      const nx = (normals[i] / 255) * 2 - 1;
      const ny = (normals[i + 1] / 255) * 2 - 1;
      const nz = (normals[i + 2] / 255) * 2 - 1;
      const len = Math.hypot(nx, ny, nz);
      expect(len).toBeGreaterThan(0.95);
      expect(len).toBeLessThan(1.05);
      expect(nz).toBeGreaterThan(0);
      expect(normals[i + 3]).toBe(255);
    }

    const rough = heightFieldToRoughnessBytes(h1, 32, 0.35);
    expect(rough.length).toBe(32 * 32 * 4);
  });

  it("maps mesh names to procedural normal kinds", () => {
    expect(inferProceduralNormalKind("canyon_wall_north")).toBe("rockGrain");
    expect(inferProceduralNormalKind("wing_port")).toBe("panelLines");
    expect(inferProceduralNormalKind("armor_rivet_plate")).toBe("rivets");
    expect(inferProceduralNormalKind("sand_dune")).toBe("sandRipples");
    expect(inferProceduralNormalKind("unknown_widget")).toBe("none");
  });
});
