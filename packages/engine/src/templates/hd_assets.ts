import { defineTemplate, type Detail, type ParamSpec, type TemplateEntry } from "./types";
import { HD_ASSET_BY_ID } from "../hd_manifest";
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
  // "pack" / "scatter" — natural staggered group with leader in front
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      out.push({ x: 0, y: spacing * 0.35, yaw: 6, s: 1.04 });
    } else {
      const side = i % 2 === 1 ? -1 : 1;
      const tier = Math.ceil(i / 2);
      const x = side * tier * spacing * 0.72;
      const y = -tier * spacing * 0.58 + (i % 3) * 0.15;
      const yaw = side * (12 + tier * 5);
      const s = 0.94 + ((i * 37) % 13) * 0.008;
      out.push({ x, y, yaw, s });
    }
  }
  return out;
}

function emitSceneEnvironment(
  scene: string,
  span: number,
  detail: Detail,
): string[] {
  if (!scene || scene === "none") return [];
  const lines: string[] = [];
  const rad = Math.max(5.5, span * 1.35);
  const seg = detail === "draft" ? 12 : 20;

  if (scene === "snowy_forest" || scene === "forest") {
    const snowy = scene === "snowy_forest";
    const gColor = snowy ? "0.91,0.94,0.98" : "0.18,0.29,0.14";
    const gRough = snowy ? "0.78" : "0.92";
    lines.push(
      'scene_ground = box(' +
        fmt(rad * 2.4) +
        "," +
        fmt(rad * 2.4) +
        ',0.35) | move(0,0,-0.175) | mat("ground",color=(' +
        gColor +
        "),roughness=" +
        gRough +
        ') | group("scene/ground")',
    );
    // Scattered snow-dusted or green pines in a natural clearing ring around the subjects
    const treeCount = detail === "draft" ? 7 : 10;
    const pts: string[] = [];
    const rots: string[] = [];
    const scs: string[] = [];
    for (let i = 0; i < treeCount; i++) {
      // Backdrop arc behind the subjects (leaves front-right iso camera view open)
      const a = ((35 + (i / Math.max(1, treeCount - 1)) * 220) * Math.PI) / 180;
      const r = Math.max(3.2, span * 0.78) + ((i * 1.73) % 1) * 3.2;
      pts.push("(" + fmt(Math.cos(a) * r) + "," + fmt(Math.sin(a) * r) + ",0)");
      rots.push("(0,0," + fmt((i * 47) % 360) + ")");
      const s = 1.6 + ((i * 0.61) % 1) * 1.4;
      scs.push("(" + fmt(s) + "," + fmt(s) + "," + fmt(s * 1.15) + ")");
    }
    const foliageColor = snowy ? "0.14,0.26,0.20" : "0.10,0.28,0.14";
    lines.push(
      '_pine_trunk = cylinder(0.11,0.9,segs=8) | move(0,0,0.45) | mat("bark",color=(0.26,0.18,0.12),roughness=0.92)',
      '_pine_crown = revolve([(0,0.55),(0.72,0.55),(0.34,1.25),(0.58,1.25),(0.24,1.95),(0.40,1.95),(0.12,2.55),(0,3.15)],segs=9) | mat("foliage",color=(' +
        foliageColor +
        "),roughness=0.86)",
      "_pine = union(_pine_trunk, _pine_crown)",
      "inst(_pine,at=[" +
        pts.join(",") +
        "],rot=[" +
        rots.join(",") +
        "],scale=[" +
        scs.join(",") +
        '],name="pines",group="scene/trees")',
    );
    if (snowy) {
      lines.push(
        '_snow_cap = revolve([(0,1.32),(0.54,1.32),(0.24,1.98),(0.36,1.98),(0.12,2.58),(0,3.18)],segs=9) | mat("snow",color=(0.93,0.96,0.99),roughness=0.72)',
        "inst(_snow_cap,at=[" +
          pts.join(",") +
          "],rot=[" +
          rots.join(",") +
          "],scale=[" +
          scs.join(",") +
          '],name="snow_caps",group="scene/trees")',
      );
    }
    // Add two Poly Haven boulders at the edge of the clearing
    lines.push(
      'bundled_scene_rock_1 = load("forgen_rock_boulder_01.glb") | scale(1.2,1.2,1.0) | move(' +
        fmt(-Math.max(3.4, span * 0.7)) +
        "," +
        fmt(Math.max(3.0, span * 0.6)) +
        ',-0.1) | group("scene/rocks")',
      'bundled_scene_rock_2 = load("forgen_rock_namaqualand_boulder_02.glb") | scale(0.95,0.95,0.85) | move(' +
        fmt(Math.max(3.8, span * 0.75)) +
        "," +
        fmt(-Math.max(2.6, span * 0.55)) +
        ',-0.08) | group("scene/rocks")',
    );
    return lines;
  }

  if (scene === "canyon") {
    lines.push(
      'canyon_floor = box(18,14,0.35) | move(0,0,-0.175) | mat("canyon_sand",color=(0.76,0.46,0.28),roughness=0.92) | group("scene/canyon")',
      'canyon_road = box(18,3.6,0.05) | move(0,0,0.01) | mat("asphalt",color=(0.17,0.17,0.19),roughness=0.84) | group("scene/road")',
      'canyon_stripe = box(18,0.12,0.06) | move(0,0,0.015) | mat("lane_yellow",color=(0.88,0.72,0.14),roughness=0.6) | group("scene/road")',
      'bundled_canyon_wall_back = load("forgen_rock_namaqualand_cliff_01.glb") | scale(1.35,0.95,1.25) | move(-2.8,5.6,-0.25) | group("scene/canyon")',
      'bundled_canyon_boulder_l = load("forgen_rock_namaqualand_boulder_02.glb") | scale(0.95,0.9,0.85) | move(-5.2,-3.6,-0.08) | group("scene/canyon")',
      'bundled_canyon_boulder_r = load("forgen_rock_boulder_01.glb") | scale(0.85,0.85,0.75) | move(5.4,3.8,-0.08) | group("scene/canyon")',
    );
    return lines;
  }

  if (scene === "road" || scene === "parking_lot") {
    const w = scene === "parking_lot" ? Math.max(14, span * 2.2) : 6.4;
    const l = Math.max(18, span * 2.8);
    lines.push(
      'scene_asphalt = box(' +
        fmt(l) +
        "," +
        fmt(w) +
        ',0.22) | move(0,0,-0.11) | mat("asphalt",color=(0.16,0.16,0.18),roughness=0.86) | group("scene/asphalt")',
      'scene_curb_l = box(' +
        fmt(l) +
        ',0.35,0.18) | move(0,' +
        fmt(w / 2 + 0.175) +
        ',0.06) | mat("concrete",color=(0.64,0.63,0.60),roughness=0.88) | group("scene/curb")',
      'scene_curb_r = box(' +
        fmt(l) +
        ',0.35,0.18) | move(0,' +
        fmt(-w / 2 - 0.175) +
        ',0.06) | mat("concrete",color=(0.64,0.63,0.60),roughness=0.88) | group("scene/curb")',
    );
    if (scene === "parking_lot") {
      // Painted parking bay lines
      const bays = Math.min(6, Math.max(3, Math.ceil(span / 3)));
      for (let i = -bays; i <= bays; i++) {
        lines.push(
          "bay_line_" +
            (i + bays) +
            " = box(0.12," +
            fmt(w * 0.85) +
            ",0.02) | move(" +
            fmt(i * 3.2) +
            ',0,0.01) | mat("lane_paint",color=(0.92,0.92,0.88),roughness=0.6) | group("scene/markings")',
        );
      }
    }
    return lines;
  }

  if (scene === "meadow" || scene === "plaza") {
    const isPlaza = scene === "plaza";
    const col = isPlaza ? "0.62,0.60,0.57" : "0.24,0.40,0.18";
    lines.push(
      "scene_pad = cylinder(" +
        fmt(rad) +
        ",0.25,segs=" +
        seg +
        ') | move(0,0,-0.125) | mat("ground",color=(' +
        col +
        '),roughness=0.88) | group("scene/ground")',
    );
    return lines;
  }

  return lines;
}

function emitInstances(
  file: string,
  baseName: string,
  group: string,
  scale: number,
  offsets: { x: number; y: number; yaw: number; s: number }[],
): string[] {
  const lines: string[] = [];
  if (offsets.length === 1) {
    const o = offsets[0];
    const s = scale * o.s;
    let expr = 'load("' + file + '")';
    if (Math.abs(s - 1) > 1e-3)
      expr += " | scale(" + fmt(s) + "," + fmt(s) + "," + fmt(s) + ")";
    if (Math.abs(o.yaw) > 1e-2) expr += " | rot(0,0," + fmt(o.yaw) + ")";
    if (Math.abs(o.x) > 1e-3 || Math.abs(o.y) > 1e-3)
      expr += " | move(" + fmt(o.x) + "," + fmt(o.y) + ",0)";
    lines.push("bundled_" + baseName + " = " + expr + ' | group("' + group + '")');
    return lines;
  }
  for (let i = 0; i < offsets.length; i++) {
    const o = offsets[i];
    const s = scale * o.s;
    let expr = 'load("' + file + '")';
    if (Math.abs(s - 1) > 1e-3)
      expr += " | scale(" + fmt(s) + "," + fmt(s) + "," + fmt(s) + ")";
    if (Math.abs(o.yaw) > 1e-2) expr += " | rot(0,0," + fmt(o.yaw) + ")";
    expr += " | move(" + fmt(o.x) + "," + fmt(o.y) + ",0)";
    lines.push(
      "bundled_" + baseName + "_" + (i + 1) + " = " + expr + ' | group("' + group + '")',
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
  title: "HD Vehicle (Pickup, Coupe, Sedan, SUV, Mini, Hatchback)",
  category: "aircraft_boats",
  description:
    "High-detail badge-stripped PBR vehicles with customizable paint, wheel and trim finishes, wheel scale, ride height, multi-car formations and scene placement.",
  keywords: [
    "pickup",
    "pickup truck",
    "truck",
    "hilux",
    "sports coupe",
    "coupe",
    "bmw",
    "m2",
    "luxury sedan",
    "sedan",
    "audi",
    "a8",
    "compact suv",
    "suv",
    "crossover",
    "karoq",
    "mini",
    "mini cooper",
    "hatchback",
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
    const span = Math.max(5.5, Math.sqrt(count) * spacing);
    const lines = [
      "# @forgen-hd " + JSON.stringify(custom),
      'units("m")',
      ...emitInstances(entry.file, "vehicle_" + model, "vehicle/body", scale, offsets),
      ...emitSceneEnvironment(scene, span, detail),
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
    const lines = [
      "# @forgen-hd " + JSON.stringify(custom),
      'units("m")',
      ...emitInstances(entry.file, "animal_" + species, "character/animal", scale, offsets),
      ...emitSceneEnvironment(scene, span, detail),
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
    const lines = [
      "# @forgen-hd " + JSON.stringify(custom),
      'units("m")',
      ...emitInstances(entry.file, "character_" + character, "character/human", scale, offsets.map((o) => ({ ...o, yaw: o.yaw + 180 }))),
      ...emitSceneEnvironment(scene, span, detail),
    ];
    return lines.join("\n");
  },
});

export const hdAssetsTemplates: readonly TemplateEntry[] = [
  hdVehicleTemplate,
  hdAnimalTemplate,
  hdCharacterTemplate,
];
