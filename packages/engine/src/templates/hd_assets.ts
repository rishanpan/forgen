import { defineTemplate, type ParamSpec, type TemplateEntry } from "./types";
import { HD_ASSET_BY_ID } from "../hd_manifest";
import { buildStagedScene, type SceneBiome } from "../scene_pipeline";
import { HD_COLOR_OPTIONS, parseColorRgb, type HdCustomization } from "../hd_customize";

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

const CAR_MODELS = [
  "pickup",
  "coupe",
  "concept",
  "sedan",
  "suv",
  "mini",
  "hatchback",
] as const;

const ANIMAL_SPECIES = [
  "husky",
  "german_shepherd",
  "labrador",
  "golden_retriever",
  "arctic_wolf",
  "gray_wolf",
  "red_deer_stag",
  "red_fox",
  "maine_coon_cat",
  "bay_horse",
  "arabian_horse",
  "bald_eagle",
  "crow",
  "owl",
  "street_rat",
] as const;

const CHARACTER_MODELS = [
  "police_officer",
  "female_business",
  "female_casual",
  "female_jacket",
  "male_casual",
  "male_construction",
  "male_suit",
  "male_vest",
] as const;

const ANIMAL_POSES = [
  "default",
  "idle",
  "sit",
  "walk",
  "run",
  "howl",
  "jump",
  "canter",
  "sleep",
  "eat",
  "wag-tail",
  "look-around",
  "act-cute",
] as const;

const CHARACTER_POSES = [
  "standing",
  "walking",
  "running",
  "sitting",
  "waving",
  "heroic",
  "crouching",
] as const;

const FORMATIONS = [
  "single",
  "pack",
  "line",
  "parking",
  "grid",
  "circle",
  "scatter",
] as const;

const SCENES = [
  "none",
  "canyon",
  "snowy_forest",
  "forest",
  "road",
  "parking_lot",
  "meadow",
  "meadow_sunset",
  "mountain_road",
  "plaza",
] as const;

function placementOffsets(
  count: number,
  formation: string,
  spacing: number,
  isCar: boolean,
): { x: number; y: number; yaw: number; s: number }[] {
  const n = Math.max(1, Math.min(12, Math.round(count)));
  if (n === 1) return [{ x: 0, y: 0, yaw: 0, s: 1 }];
  const out: { x: number; y: number; yaw: number; s: number }[] = [];
  if (formation === "parking" || (isCar && formation === "grid")) {
    const cols = Math.min(4, Math.ceil(Math.sqrt(n * 1.5)));
    const rows = Math.ceil(n / cols);
    const sx = isCar ? Math.max(spacing, 5.8) : spacing;
    const sy = isCar ? Math.max(spacing * 0.62, 3.2) : spacing;
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = (c - (cols - 1) / 2) * sy;
      const y = (r - (rows - 1) / 2) * sx;
      const yaw = r % 2 === 0 ? 90 : -90;
      out.push({ x, y, yaw, s: 1 });
    }
    return out;
  }
  if (formation === "line") {
    for (let i = 0; i < n; i++) {
      out.push({ x: (i - (n - 1) / 2) * spacing, y: 0, yaw: 0, s: 1 });
    }
    return out;
  }
  if (formation === "circle") {
    const rad = Math.max(spacing * 0.8, (n * spacing) / (2 * Math.PI));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      out.push({
        x: Math.cos(a) * rad,
        y: Math.sin(a) * rad,
        yaw: (a * 180) / Math.PI + 90,
        s: 1,
      });
    }
    return out;
  }
  if (formation === "grid") {
    const cols = Math.ceil(Math.sqrt(n));
    const rows = Math.ceil(n / cols);
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      out.push({
        x: (c - (cols - 1) / 2) * spacing,
        y: (r - (rows - 1) / 2) * spacing,
        yaw: 0,
        s: 1,
      });
    }
    return out;
  }
  // "pack" / "scatter" — clean staggered group with clear separation in 3/4 hero camera
  if (n === 3) {
    return [
      { x: -0.25, y: spacing * 0.45, yaw: 24, s: 1.05 },
      { x: -spacing * 1.38, y: -spacing * 0.42, yaw: 42, s: 0.98 },
      { x: spacing * 1.35, y: spacing * 0.12, yaw: -22, s: 0.96 },
    ];
  }
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      out.push({ x: 0, y: spacing * 0.35, yaw: 12, s: 1.04 });
    } else {
      const side = i % 2 === 1 ? -1 : 1;
      const tier = Math.ceil(i / 2);
      const x = side * tier * spacing * 0.95;
      const y = -tier * spacing * 0.52 + (i % 3) * 0.15;
      const yaw = side * (16 + tier * 6);
      const s = 0.94 + ((i * 37) % 13) * 0.008;
      out.push({ x, y, yaw, s });
    }
  }
  return out;
}

function emitInstances(
  file: string,
  baseName: string,
  groupName: string,
  scale: number,
  offsets: { x: number; y: number; yaw: number; s: number }[],
  ground?: { heightAt(x: number, y: number): number; cy?: number; yawOffset?: number },
): string[] {
  const lines: string[] = [];
  for (let i = 0; i < offsets.length; i++) {
    const o = offsets[i];
    const s = scale * o.s;
    const nm = "bundled_" + (offsets.length === 1 ? baseName : baseName + "_" + (i + 1));
    const ox = o.x;
    const oy = o.y + (ground?.cy ?? 0);
    const oz = ground ? ground.heightAt(ox, oy) : 0;
    const oyaw = o.yaw + (ground?.yawOffset ?? 0);
    lines.push(
      nm +
        ' = load("' +
        file +
        '") | scale(' +
        fmt(s) +
        "," +
        fmt(s) +
        "," +
        fmt(s) +
        ") | rot(0,0," +
        fmt(oyaw) +
        ") | move(" +
        fmt(ox) +
        "," +
        fmt(oy) +
        "," +
        fmt(oz) +
        ') | group("' +
        groupName +
        '")',
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 1. hd_vehicle — 7 CC-BY HD cars with paint/wheel/trim/scale/count/scene ops
// ---------------------------------------------------------------------------
const hdVehicleParams: Record<string, ParamSpec> = {
  model: {
    type: "enum",
    default: "pickup",
    options: [...CAR_MODELS],
    description: "HD vehicle model: pickup, coupe, concept, sedan, suv, mini, hatchback",
  },
  paint: {
    type: "enum",
    default: "default",
    options: [...HD_COLOR_OPTIONS],
    description: "Body paint colour (clearcoat metallic)",
  },
  wheel_color: {
    type: "enum",
    default: "default",
    options: [...HD_COLOR_OPTIONS],
    description: "Wheel rim finish colour",
  },
  trim_color: {
    type: "enum",
    default: "default",
    options: [...HD_COLOR_OPTIONS],
    description: "Exterior trim and accent colour",
  },
  scale: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2.0,
    unit: "m",
    description: "Uniform vehicle scale multiplier",
  },
  wheel_scale: {
    type: "number",
    default: 1,
    min: 0.8,
    max: 1.3,
    unit: "m",
    description: "Wheel size multiplier on Wheel_FL/FR/RL/RR nodes",
  },
  ride_height: {
    type: "number",
    default: 0,
    min: -0.15,
    max: 0.35,
    unit: "m",
    description: "Suspension lift or drop in metres",
  },
  count: {
    type: "integer",
    default: 1,
    min: 1,
    max: 12,
    description: "Number of vehicles (e.g. parking lot or convoy)",
  },
  formation: {
    type: "enum",
    default: "single",
    options: [...FORMATIONS],
    description: "Multi-vehicle layout: single, line, parking, grid, circle",
  },
  spacing: {
    type: "number",
    default: 5.8,
    min: 2.5,
    max: 16,
    unit: "m",
    description: "Spacing between vehicles when count > 1",
  },
  scene: {
    type: "enum",
    default: "none",
    options: [...SCENES],
    description: "Optional environment scene: none, canyon, road, parking_lot, snowy_forest, meadow",
  },
  x: {
    type: "number",
    default: 0,
    min: -50,
    max: 50,
    unit: "m",
    description: "World X offset in metres",
  },
  y: {
    type: "number",
    default: 0,
    min: -50,
    max: 50,
    unit: "m",
    description: "World Y offset in metres",
  },
  z: {
    type: "number",
    default: 0,
    min: -10,
    max: 20,
    unit: "m",
    description: "World Z elevation offset in metres",
  },
  yaw: {
    type: "number",
    default: 0,
    min: -180,
    max: 180,
    unit: "m",
    description: "Horizontal yaw rotation in degrees",
  },
  seed: {
    type: "integer",
    default: 7,
    min: 0,
    max: 9999,
    description: "Deterministic variation seed for scene scatter",
  },
  density: {
    type: "number",
    default: 1,
    min: 0.25,
    max: 2.0,
    unit: "m",
    description: "Scene foliage and rock scatter density",
  },
  roughness: {
    type: "number",
    default: 0.5,
    min: 0.05,
    max: 1.0,
    unit: "m",
    description: "Surface finish roughness bias",
  },
};

export const hdVehicleTemplate: TemplateEntry = defineTemplate({
  id: "hd_vehicle",
  title: "HD Vehicle (Pickup, Coupe, Sedan, SUV, Mini Hatchback, Hatchback)",
  category: "aircraft_boats",
  description:
    "High-detail badge-stripped PBR vehicles with customizable paint, wheel and trim finishes, wheel scale, ride height, multi-car formations and scene placement.",
  keywords: [
    "pickup",
    "pickup truck",
    "truck",
    "sports coupe",
    "coupe",
    "luxury sedan",
    "sedan",
    "compact suv",
    "suv",
    "crossover",
    "mini",
    "hatchback",
    "mini hatchback",
    "sport sedan",
    "concept car",
    "parking lot",
    "convoy",
    "cars",
  ],
  unit: "m",
  params: hdVehicleParams,
  estimateTris: (_p, detail) => (detail === "draft" ? 28000 : detail === "standard" ? 55000 : 120000),
  generate(raw = {}, detail = "standard") {
    const model = String(raw.model ?? "pickup");
    const entry = HD_ASSET_BY_ID.get("hd_car_" + model) ?? HD_ASSET_BY_ID.get("hd_car_pickup")!;
    const paint = parseColorRgb(String(raw.paint ?? "default"));
    const wheel = parseColorRgb(String(raw.wheel_color ?? "default"));
    const trim = parseColorRgb(String(raw.trim_color ?? "default"));
    const scale = Number(raw.scale ?? 1);
    const wheelScale = Number(raw.wheel_scale ?? 1);
    const rideHeight = Number(raw.ride_height ?? 0);
    const count = Math.max(1, Math.min(12, Math.round(Number(raw.count ?? 1))));
    const formation = String(raw.formation ?? (count > 1 ? "parking" : "single"));
    const spacing = Number(raw.spacing ?? 5.8);
    const scene = String(raw.scene ?? "none");

    const custom: HdCustomization = {
      asset: entry.file,
      ...(paint ? { paint } : {}),
      ...(wheel ? { wheel } : {}),
      ...(trim ? { trim } : {}),
      ...(Math.abs(wheelScale - 1) >= 1e-3 ? { wheelScale } : {}),
      ...(Math.abs(rideHeight) >= 1e-3 ? { rideHeight } : {}),
    };
    const offsets = placementOffsets(count, formation, spacing, true);
    const span = Math.max(4.6, Math.sqrt(count) * spacing * 0.72);
    const staged =
      scene && scene !== "none"
        ? buildStagedScene({
            biome: scene as SceneBiome,
            detail,
            subjectRadius: Math.max(2.4, span * 0.52) * scale,
            subjectHeight: 1.65 * scale,
          })
        : undefined;
    const lines = [
      "# @forgen-hd " + JSON.stringify(custom),
      ...(staged ? [staged.headerLine] : []),
      'units("m")',
      ...emitInstances(
        entry.file,
        "vehicle_" + model,
        "vehicle/body",
        scale,
        offsets,
        staged
          ? {
              heightAt: (x, y) => staged.model.heightAt(x, y) + (staged.model.roadHalfWidth > 0 ? 0.05 : 0),
              cy: staged.model.roadCenterY(0),
              yawOffset: staged.subjectYawOffset,
            }
          : undefined,
      ),
      ...(staged ? staged.envLines : []),
    ];
    return lines.join("\n");
  },
});

// ---------------------------------------------------------------------------
// 2. hd_animal — 15 Grab3D / Poly Haven CC0 HD animals with poses, fur tint, packs & scenes
// ---------------------------------------------------------------------------
const hdAnimalParams: Record<string, ParamSpec> = {
  species: {
    type: "enum",
    default: "husky",
    options: [...ANIMAL_SPECIES],
    description: "HD animal species",
  },
  pose: {
    type: "enum",
    default: "default",
    options: [...ANIMAL_POSES],
    description: "Pose or animation clip (e.g. sit, howl, run, walk, jump, canter, sleep, eat)",
  },
  fur_color: {
    type: "enum",
    default: "default",
    options: [...HD_COLOR_OPTIONS],
    description: "Optional fur/coat tint colour",
  },
  scale: {
    type: "number",
    default: 1,
    min: 0.4,
    max: 3.0,
    unit: "m",
    description: "Uniform scale multiplier",
  },
  count: {
    type: "integer",
    default: 1,
    min: 1,
    max: 12,
    description: "Number of animals (e.g. a pack of wolves or herd)",
  },
  formation: {
    type: "enum",
    default: "pack",
    options: [...FORMATIONS],
    description: "Multi-animal layout: single, pack, line, circle, scatter",
  },
  spacing: {
    type: "number",
    default: 1.9,
    min: 0.5,
    max: 10,
    unit: "m",
    description: "Spacing between animals when count > 1",
  },
  scene: {
    type: "enum",
    default: "none",
    options: [...SCENES],
    description: "Optional environment scene: none, snowy_forest, forest, canyon, meadow",
  },
  x: {
    type: "number",
    default: 0,
    min: -50,
    max: 50,
    unit: "m",
    description: "World X offset in metres",
  },
  y: {
    type: "number",
    default: 0,
    min: -50,
    max: 50,
    unit: "m",
    description: "World Y offset in metres",
  },
  z: {
    type: "number",
    default: 0,
    min: -10,
    max: 20,
    unit: "m",
    description: "World Z elevation offset in metres",
  },
  yaw: {
    type: "number",
    default: 0,
    min: -180,
    max: 180,
    unit: "m",
    description: "Horizontal yaw rotation in degrees",
  },
  seed: {
    type: "integer",
    default: 7,
    min: 0,
    max: 9999,
    description: "Deterministic variation seed for scene scatter",
  },
  density: {
    type: "number",
    default: 1,
    min: 0.25,
    max: 2.0,
    unit: "m",
    description: "Scene foliage and rock scatter density",
  },
  roughness: {
    type: "number",
    default: 0.5,
    min: 0.05,
    max: 1.0,
    unit: "m",
    description: "Surface finish roughness bias",
  },
};

export const hdAnimalTemplate: TemplateEntry = defineTemplate({
  id: "hd_animal",
  title: "HD Animal (Husky, Wolves, Stag, Fox, Dogs, Cat, Horses, Birds)",
  category: "characters",
  description:
    "High-detail CC0 PBR animals with skeletal pose/clip baking, fur tinting, pack/herd multi-instance placement and forest/canyon scenes.",
  keywords: [
    "husky",
    "siberian husky",
    "german shepherd",
    "shepherd",
    "labrador",
    "golden retriever",
    "wolf",
    "wolves",
    "arctic wolf",
    "gray wolf",
    "grey wolf",
    "wolf pack",
    "stag",
    "deer",
    "red deer",
    "buck",
    "elk",
    "fox",
    "red fox",
    "cat",
    "maine coon",
    "kitten",
    "rat",
    "street rat",
    "pack of wolves",
    "snowy forest",
  ],
  unit: "m",
  params: hdAnimalParams,
  estimateTris: (_p, detail) => (detail === "draft" ? 12000 : detail === "standard" ? 28000 : 65000),
  generate(raw = {}, detail = "standard") {
    const species = String(raw.species ?? "husky");
    const entry = HD_ASSET_BY_ID.get("hd_" + species) ?? HD_ASSET_BY_ID.get("hd_husky")!;
    const pose = String(raw.pose ?? "default");
    const fur = parseColorRgb(String(raw.fur_color ?? "default"));
    const scale = Number(raw.scale ?? 1);
    const count = Math.max(1, Math.min(12, Math.round(Number(raw.count ?? 1))));
    const formation = String(raw.formation ?? (count > 1 ? "pack" : "single"));
    const spacing = Number(raw.spacing ?? 1.9);
    const scene = String(raw.scene ?? "none");

    const custom: HdCustomization = {
      asset: entry.file,
      ...(fur ? { fur } : {}),
      ...(pose && pose !== "default" ? { pose } : {}),
    };
    const offsets = placementOffsets(count, formation, spacing, false);
    const span = Math.max(2.5, Math.sqrt(count) * spacing);
    const isHorse = species.startsWith("horse");
    const staged =
      scene && scene !== "none"
        ? buildStagedScene({
            biome: scene as SceneBiome,
            detail,
            subjectRadius: Math.max(isHorse ? 1.8 : 1.4, span * 0.55) * scale,
            subjectHeight: (isHorse ? 1.85 : 0.95) * scale,
          })
        : undefined;
    const lines = [
      "# @forgen-hd " + JSON.stringify(custom),
      ...(staged ? [staged.headerLine] : []),
      'units("m")',
      ...emitInstances(
        entry.file,
        "animal_" + species,
        "character/animal",
        scale,
        offsets,
        staged
          ? {
              heightAt: (x: number, y: number) => staged.model.heightAt(x, y),
              cy: staged.model.roadCenterY(0),
              yawOffset: staged.subjectYawOffset,
            }
          : undefined,
      ),
      ...(staged ? staged.envLines : []),
    ];
    return lines.join("\n");
  },
});

// ---------------------------------------------------------------------------
// 3. hd_character — 8 MIT Microsoft Rocketbox rigged & clothed people
// ---------------------------------------------------------------------------
const hdCharacterParams: Record<string, ParamSpec> = {
  character: {
    type: "enum",
    default: "police_officer",
    options: [...CHARACTER_MODELS],
    description: "Clothed HD character role/outfit",
  },
  pose: {
    type: "enum",
    default: "standing",
    options: [...CHARACTER_POSES],
    description: "Character pose: standing, walking, running, sitting, waving, heroic, crouching",
  },
  top_color: {
    type: "enum",
    default: "default",
    options: [...HD_COLOR_OPTIONS],
    description: "Upper clothing colour tint (shirt/jacket/vest)",
  },
  bottom_color: {
    type: "enum",
    default: "default",
    options: [...HD_COLOR_OPTIONS],
    description: "Lower clothing colour tint (pants/trousers/skirt)",
  },
  scale: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 2.0,
    unit: "m",
    description: "Uniform scale multiplier",
  },
  count: {
    type: "integer",
    default: 1,
    min: 1,
    max: 12,
    description: "Number of characters",
  },
  formation: {
    type: "enum",
    default: "single",
    options: [...FORMATIONS],
    description: "Multi-character layout: single, line, pack, circle",
  },
  spacing: {
    type: "number",
    default: 1.5,
    min: 0.6,
    max: 8,
    unit: "m",
    description: "Spacing between characters when count > 1",
  },
  scene: {
    type: "enum",
    default: "none",
    options: [...SCENES],
    description: "Optional environment scene: none, plaza, forest, snowy_forest, canyon",
  },
  x: {
    type: "number",
    default: 0,
    min: -50,
    max: 50,
    unit: "m",
    description: "World X offset in metres",
  },
  y: {
    type: "number",
    default: 0,
    min: -50,
    max: 50,
    unit: "m",
    description: "World Y offset in metres",
  },
  z: {
    type: "number",
    default: 0,
    min: -10,
    max: 20,
    unit: "m",
    description: "World Z elevation offset in metres",
  },
  yaw: {
    type: "number",
    default: 0,
    min: -180,
    max: 180,
    unit: "m",
    description: "Horizontal yaw rotation in degrees",
  },
  seed: {
    type: "integer",
    default: 7,
    min: 0,
    max: 9999,
    description: "Deterministic variation seed for scene scatter",
  },
  density: {
    type: "number",
    default: 1,
    min: 0.25,
    max: 2.0,
    unit: "m",
    description: "Scene foliage and rock scatter density",
  },
  roughness: {
    type: "number",
    default: 0.5,
    min: 0.05,
    max: 1.0,
    unit: "m",
    description: "Surface finish roughness bias",
  },
};

export const hdCharacterTemplate: TemplateEntry = defineTemplate({
  id: "hd_character",
  title: "HD Clothed Character (Police Officer, Businesswoman, Worker, Suit, Casual)",
  category: "characters",
  description:
    "Rigged, clothed HD people (Microsoft Rocketbox, MIT) with natural pose baking, independent top/bottom clothing tinting, multi-character placement and scenes.",
  keywords: [
    "police officer",
    "police",
    "cop",
    "officer",
    "policeman",
    "security guard",
    "businesswoman",
    "business woman",
    "executive woman",
    "office woman",
    "construction worker",
    "worker",
    "builder",
    "hard hat",
    "businessman",
    "man in suit",
    "suit",
    "woman in jacket",
    "man in vest",
    "vest",
  ],
  unit: "m",
  params: hdCharacterParams,
  estimateTris: () => 9000,
  generate(raw = {}, detail = "standard") {
    const character = String(raw.character ?? "police_officer");
    const entry =
      HD_ASSET_BY_ID.get("hd_" + character) ??
      HD_ASSET_BY_ID.get("hd_police_officer")!;
    const pose = String(raw.pose ?? "standing");
    const top = parseColorRgb(String(raw.top_color ?? "default"));
    const bottom = parseColorRgb(String(raw.bottom_color ?? "default"));
    const scale = Number(raw.scale ?? 1);
    const count = Math.max(1, Math.min(12, Math.round(Number(raw.count ?? 1))));
    const formation = String(raw.formation ?? (count > 1 ? "line" : "single"));
    const spacing = Number(raw.spacing ?? 1.5);
    const scene = String(raw.scene ?? "none");

    const custom: HdCustomization = {
      asset: entry.file,
      pose,
      ...(top ? { top } : {}),
      ...(bottom ? { bottom } : {}),
    };
    const offsets = placementOffsets(count, formation, spacing, false);
    const span = Math.max(2.2, Math.sqrt(count) * spacing);
    const staged =
      scene && scene !== "none"
        ? buildStagedScene({
            biome: scene as SceneBiome,
            detail,
            subjectRadius: Math.max(1.2, span * 0.5) * scale,
            subjectHeight: 1.75 * scale,
          })
        : undefined;
    const lines = [
      "# @forgen-hd " + JSON.stringify(custom),
      ...(staged ? [staged.headerLine] : []),
      'units("m")',
      ...emitInstances(
        entry.file,
        "character_" + character,
        "character/human",
        scale,
        offsets.map((o) => ({ ...o, yaw: o.yaw + 180 })),
        staged
          ? {
              heightAt: (x: number, y: number) => staged.model.heightAt(x, y),
              cy: staged.model.roadCenterY(0),
              yawOffset: staged.subjectYawOffset,
            }
          : undefined,
      ),
      ...(staged ? staged.envLines : []),
    ];
    return lines.join("\n");
  },
});

const LANDSCAPE_PRESETS = [
  "alpine",
  "snow_pass",
  "cirque",
  "canyon",
  "caldera",
  "basalt_shore",
  "dunes",
  "foothills",
  "tidal_island",
  "volcanic_cay",
] as const;

const PRESET_TO_BIOME: Record<(typeof LANDSCAPE_PRESETS)[number], SceneBiome> = {
  alpine: "mountain_road",
  snow_pass: "snowy_forest",
  cirque: "snowy_forest",
  canyon: "canyon",
  caldera: "mountain_road",
  basalt_shore: "meadow",
  dunes: "canyon",
  foothills: "forest",
  tidal_island: "meadow_sunset",
  volcanic_cay: "meadow_sunset",
};

const hdLandscapeParams = {
  preset: { type: "enum" as const, options: LANDSCAPE_PRESETS, default: "alpine", description: "HD landscape biome preset" },
  seed: { type: "number" as const, default: 42, min: 1, max: 999, description: "Terrain and vegetation scatter seed" },
  cliff_scale: { type: "number" as const, default: 1.0, min: 0.4, max: 2.5, description: "Scale multiplier for scanned cliffs and peaks" },
  water_level: { type: "number" as const, default: 0.0, min: -4.0, max: 4.0, description: "Relative water plane elevation offset" },
  tree_density: { type: "number" as const, default: 1.0, min: 0.0, max: 2.0, description: "Conifer and broadleaf vegetation density" },
  rock_density: { type: "number" as const, default: 1.0, min: 0.0, max: 2.0, description: "Scanned boulder and scree scatter density" },
  grass_density: { type: "number" as const, default: 1.0, min: 0.0, max: 2.0, description: "Ground grass clump density" },
  shrub_density: { type: "number" as const, default: 1.0, min: 0.0, max: 2.0, description: "Understory shrub density" },
  pebble_density: { type: "number" as const, default: 1.0, min: 0.0, max: 2.0, description: "Foreground pebble and twig scatter density" },
  relief_scale: { type: "number" as const, default: 1.0, min: 0.4, max: 2.2, description: "Vertical relief multiplier" },
  horizon_scale: { type: "number" as const, default: 1.0, min: 0.6, max: 2.0, description: "Distant ridge horizon scale" },
  fog_density: { type: "number" as const, default: 1.0, min: 0.0, max: 2.0, description: "Atmospheric distance haze factor" },
  sun_elevation: { type: "number" as const, default: 32, min: 5, max: 80, description: "Sun elevation angle in degrees" },
  sun_azimuth: { type: "number" as const, default: 45, min: -180, max: 180, description: "Sun azimuth angle in degrees" },
  exposure: { type: "number" as const, default: 1.0, min: 0.5, max: 1.8, description: "Scene exposure bias" },
} as const satisfies Record<string, ParamSpec>;

export const hdLandscapeTemplate: TemplateEntry = defineTemplate({
  id: "hd_landscape",
  title: "HD Landscape (Alpine, Canyon, Caldera, Coastal, Dunes, Snow Pass)",
  category: "nature",
  description:
    "Staged HD terrain landscape with v0.2.7 PBR textures, sky/fog lighting, scanned cliffs, boulders, and vegetation.",
  keywords: [
    "hd landscape",
    "hd terrain",
    "alpine",
    "canyon",
    "caldera",
    "basalt shore",
    "dune field",
    "snow pass",
    "tidal island",
    "volcanic cay",
  ],
  unit: "m",
  params: hdLandscapeParams,
  estimateTris: (_p, detail) => (detail === "draft" ? 25000 : detail === "standard" ? 65000 : 120000),
  generate(raw, detail = "standard") {
    const preset = String(raw.preset ?? "alpine") as (typeof LANDSCAPE_PRESETS)[number];
    const seed = Math.round(Number(raw.seed ?? 42));
    const biome = PRESET_TO_BIOME[preset] ?? "mountain_road";
    const staged = buildStagedScene({
      biome,
      detail,
      seed,
      subjectRadius: 5.5,
      subjectHeight: 2.8,
    });
    const extras: string[] = [];
    const hz = (x: number, y: number) => staged.model.heightAt(x, y);
    if (preset === "alpine" || preset === "cirque" || preset === "snow_pass") {
      const z1 = hz(-14, 18);
      const z2 = hz(16, 22);
      extras.push(
        '_cliff_a = load("forgen_rock_mountainside.glb") | group("scene/rocks")',
        'inst(_cliff_a, at=[(-14,18,' + fmt(z1 - 1.2) + '),(16,22,' + fmt(z2 - 1.4) + ')], rot=[(0,0,28),(0,0,-42)], scale=[(2.4,2.4,2.6),(2.1,2.1,2.2)], name="landscape_peaks")',
      );
    } else if (preset === "caldera" || preset === "foothills" || preset === "basalt_shore" || preset === "tidal_island" || preset === "volcanic_cay") {
      const wz = preset === "caldera" ? hz(0, 0) - 0.15 : hz(0, 0) + 0.45;
      const waterR = preset === "caldera" ? 24 : 52;
      const wColor =
        preset === "tidal_island" || preset === "volcanic_cay"
          ? "(0.08,0.34,0.44)"
          : "(0.09,0.24,0.33)";
      extras.push(
        'lake_water = cyl(' + waterR + ', 0.25, at=(0,8,' + fmt(wz) + '), segs=48) | mat("water", color=' + wColor + ', metallic=0.1, roughness=0.12) | group("scene/water")',
      );
      const c1 = hz(-11, 14);
      const c2 = hz(12, 16);
      const cliffFile =
        preset === "basalt_shore" || preset === "volcanic_cay"
          ? "forgen_rock_namaqualand_cliff_01.glb"
          : "forgen_rock_namaqualand_cliff_02.glb";
      extras.push(
        '_shore_cliff = load("' + cliffFile + '") | group("scene/rocks")',
        'inst(_shore_cliff, at=[(-11,14,' + fmt(c1 - 0.8) + '),(12,16,' + fmt(c2 - 0.9) + ')], rot=[(0,0,18),(0,0,-32)], scale=[(1.6,1.6,1.7),(1.4,1.4,1.5)], name="landscape_cliffs")',
      );
    } else if (preset === "canyon" || preset === "dunes") {
      const c1 = hz(-10, 12);
      const c2 = hz(14, 15);
      extras.push(
        '_desert_crag = load("forgen_rock_namaqualand_cliff_01.glb") | group("scene/rocks")',
        'inst(_desert_crag, at=[(-10,12,' + fmt(c1 - 0.6) + '),(14,15,' + fmt(c2 - 0.7) + ')], rot=[(0,0,22),(0,0,-54)], scale=[(1.5,1.5,1.5),(1.3,1.3,1.4)], name="landscape_crags")',
      );
    }
    return [
      staged.headerLine,
      'units("m")',
      ...staged.envLines,
      ...extras,
    ].join("\n");
  },
});

export const hdAssetsTemplates: readonly TemplateEntry[] = [
  hdVehicleTemplate,
  hdAnimalTemplate,
  hdCharacterTemplate,
  hdLandscapeTemplate,
];
