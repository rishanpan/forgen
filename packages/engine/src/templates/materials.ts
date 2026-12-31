/**
 * PBR material library emitting Sculta `mat(...)` pipeline fragments matching
 * the exact syntax established in vehicle.ts:
 *   ` | mat("name",color=(r,g,b),metallic=m,roughness=r[,alpha=a][,emissive=(er,eg,eb)])`
 *
 * Colors are sRGB in [0, 1] (Sculta converts sRGB -> linear on GLB export).
 * Includes name-based auto-assignment for meaningful scene-tree part names.
 */

export type Rgb = readonly [number, number, number];

/** Physically-based material specification mapped to Sculta mat() arguments. */
export interface MaterialSpec {
  readonly id: string;
  readonly name: string;
  readonly color: Rgb;
  readonly metallic: number;
  readonly roughness: number;
  readonly alpha?: number;
  readonly emissive?: Rgb;
  readonly description: string;
}

/** Optional overrides when formatting a preset material. */
export interface MaterialOverrides {
  readonly name?: string;
  readonly color?: Rgb;
  readonly metallic?: number;
  readonly roughness?: number;
  readonly alpha?: number;
  readonly emissive?: Rgb;
}

/** Clamp a numeric channel to [lo, hi] safely against NaN/Infinity. */
function clampUnit(value: number, lo = 0, hi = 1): number {
  if (!Number.isFinite(value)) return lo;
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}

/** Format a number compactly without trailing zeros or scientific notation. */
function fmtMatNum(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = Math.abs(safe) < 1e-6 ? 0 : safe;
  return rounded.toFixed(4).replace(/\.?0+$/, "");
}

/** Format an RGB tuple as `r,g,b` for Sculta material arguments. */
function fmtRgb(rgb: Rgb): string {
  return `${fmtMatNum(clampUnit(rgb[0], 0, 2))},${fmtMatNum(clampUnit(rgb[1], 0, 2))},${fmtMatNum(clampUnit(rgb[2], 0, 2))}`;
}

/** Strip characters unsafe inside double-quoted Sculta material names. */
function safeMatName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  return cleaned.length > 0 ? cleaned : "default";
}

/**
 * Curated PBR material presets grounded in real-world reflectance values.
 * Covers automotive clearcoats, bare/anodized metals, elastomers, plastics,
 * glass, woods, masonry/stone, organics, textiles, ceramics, and emissives.
 */
export const MATERIALS = {
  // --- Automotive / clearcoat paints (calibrated to vehicle.ts) ---
  clearcoatRed: {
    id: "clearcoatRed",
    name: "clearcoat_red",
    color: [0.82, 0.028, 0.018],
    metallic: 0.49,
    roughness: 0.2,
    description: "Gloss automotive red clearcoat enamel",
  },
  clearcoatBlue: {
    id: "clearcoatBlue",
    name: "clearcoat_blue",
    color: [0.045, 0.24, 0.63],
    metallic: 0.49,
    roughness: 0.2,
    description: "Gloss automotive sapphire blue clearcoat enamel",
  },
  clearcoatGold: {
    id: "clearcoatGold",
    name: "clearcoat_gold",
    color: [0.98, 0.48, 0.045],
    metallic: 0.52,
    roughness: 0.2,
    description: "Metallic amber-gold clearcoat paint",
  },
  clearcoatSilver: {
    id: "clearcoatSilver",
    name: "clearcoat_silver",
    color: [0.58, 0.63, 0.69],
    metallic: 0.62,
    roughness: 0.21,
    description: "Metallic silver clearcoat paint",
  },
  clearcoatBlack: {
    id: "clearcoatBlack",
    name: "clearcoat_black",
    color: [0.025, 0.029, 0.038],
    metallic: 0.49,
    roughness: 0.18,
    description: "Deep obsidian gloss clearcoat paint",
  },
  clearcoatWhite: {
    id: "clearcoatWhite",
    name: "clearcoat_white",
    color: [0.91, 0.92, 0.93],
    metallic: 0.18,
    roughness: 0.2,
    description: "Pearl white automotive clearcoat paint",
  },
  clearcoatGreen: {
    id: "clearcoatGreen",
    name: "clearcoat_green",
    color: [0.04, 0.38, 0.25],
    metallic: 0.49,
    roughness: 0.2,
    description: "British racing green clearcoat paint",
  },
  clearcoatOrange: {
    id: "clearcoatOrange",
    name: "clearcoat_orange",
    color: [0.89, 0.26, 0.03],
    metallic: 0.46,
    roughness: 0.2,
    description: "Vibrant automotive orange clearcoat paint",
  },
  clearcoatGunmetal: {
    id: "clearcoatGunmetal",
    name: "clearcoat_gunmetal",
    color: [0.16, 0.18, 0.22],
    metallic: 0.68,
    roughness: 0.24,
    description: "Metallic dark gunmetal clearcoat finish",
  },
  mattePaintGray: {
    id: "mattePaintGray",
    name: "matte_gray",
    color: [0.34, 0.37, 0.4],
    metallic: 0.18,
    roughness: 0.64,
    description: "Tactical low-gloss gray airframe/industrial coating",
  },
  mattePaintOlive: {
    id: "mattePaintOlive",
    name: "matte_olive",
    color: [0.24, 0.28, 0.18],
    metallic: 0.1,
    roughness: 0.72,
    description: "Matte olive drab protective paint",
  },
  mattePaintSand: {
    id: "mattePaintSand",
    name: "matte_sand",
    color: [0.68, 0.59, 0.44],
    metallic: 0.06,
    roughness: 0.74,
    description: "Matte desert sand coating",
  },

  // --- Bare, brushed, cast & anodized metals ---
  chrome: {
    id: "chrome",
    name: "chrome",
    color: [0.9, 0.91, 0.93],
    metallic: 1.0,
    roughness: 0.06,
    description: "Mirror-polished electroplated chrome",
  },
  brushedMetal: {
    id: "brushedMetal",
    name: "brushed_metal",
    color: [0.64, 0.67, 0.7],
    metallic: 0.9,
    roughness: 0.31,
    description: "Directional satin brushed steel / machined metal",
  },
  stainlessSteel: {
    id: "stainlessSteel",
    name: "stainless_steel",
    color: [0.74, 0.76, 0.79],
    metallic: 0.95,
    roughness: 0.22,
    description: "Polished-satin 304/316 stainless steel",
  },
  darkSteel: {
    id: "darkSteel",
    name: "dark_steel",
    color: [0.2, 0.22, 0.25],
    metallic: 0.88,
    roughness: 0.34,
    description: "Blued / blackened tool steel",
  },
  castIron: {
    id: "castIron",
    name: "cast_iron",
    color: [0.14, 0.15, 0.16],
    metallic: 0.78,
    roughness: 0.62,
    description: "Sand-cast matte dark iron for frames and posts",
  },
  forgedAlloy: {
    id: "forgedAlloy",
    name: "forged",
    color: [0.65, 0.68, 0.73],
    metallic: 0.84,
    roughness: 0.23,
    description: "Forged aluminum alloy (matches vehicle.ts)",
  },
  anodizedAluminum: {
    id: "anodizedAluminum",
    name: "anodized_alu",
    color: [0.58, 0.62, 0.68],
    metallic: 0.86,
    roughness: 0.28,
    description: "Bead-blasted natural anodized aluminum",
  },
  anodizedBlack: {
    id: "anodizedBlack",
    name: "anodized_black",
    color: [0.08, 0.09, 0.11],
    metallic: 0.85,
    roughness: 0.3,
    description: "Black anodized aluminum housing finish",
  },
  anodizedBlue: {
    id: "anodizedBlue",
    name: "anodized_blue",
    color: [0.12, 0.34, 0.64],
    metallic: 0.86,
    roughness: 0.29,
    description: "Cobalt anodized aluminum",
  },
  anodizedRed: {
    id: "anodizedRed",
    name: "anodized_red",
    color: [0.68, 0.11, 0.1],
    metallic: 0.86,
    roughness: 0.29,
    description: "Crimson anodized aluminum",
  },
  titanium: {
    id: "titanium",
    name: "titanium",
    color: [0.5, 0.48, 0.46],
    metallic: 0.9,
    roughness: 0.32,
    description: "Warm grey aerospace titanium",
  },
  brass: {
    id: "brass",
    name: "brass",
    color: [0.78, 0.58, 0.22],
    metallic: 0.94,
    roughness: 0.26,
    description: "Satin machined brass",
  },
  bronze: {
    id: "bronze",
    name: "bronze",
    color: [0.52, 0.36, 0.18],
    metallic: 0.88,
    roughness: 0.34,
    description: "Architectural weathered bronze",
  },
  copper: {
    id: "copper",
    name: "copper",
    color: [0.84, 0.43, 0.27],
    metallic: 0.96,
    roughness: 0.24,
    description: "Brushed metallic copper",
  },
  gold: {
    id: "gold",
    name: "gold",
    color: [0.94, 0.73, 0.24],
    metallic: 0.98,
    roughness: 0.18,
    description: "Polished metallic gold trim",
  },
  carbonFiber: {
    id: "carbonFiber",
    name: "carbon",
    color: [0.052, 0.063, 0.08],
    metallic: 0.38,
    roughness: 0.32,
    description: "Clear-satin carbon composite weave (matches vehicle.ts)",
  },

  // --- Rubber & plastics ---
  rubber: {
    id: "rubber",
    name: "rubber",
    color: [0.032, 0.036, 0.043],
    metallic: 0,
    roughness: 0.81,
    description: "Vulcanized dark matte rubber / tires (matches vehicle.ts)",
  },
  rubberSoft: {
    id: "rubberSoft",
    name: "rubber_soft",
    color: [0.06, 0.065, 0.072],
    metallic: 0,
    roughness: 0.88,
    description: "Soft matte grip elastomer / gasket",
  },
  plasticGlossBlack: {
    id: "plasticGlossBlack",
    name: "plastic_gloss_black",
    color: [0.035, 0.038, 0.045],
    metallic: 0.04,
    roughness: 0.16,
    description: "Piano-black glossy injection-molded polymer",
  },
  plasticGlossWhite: {
    id: "plasticGlossWhite",
    name: "plastic_gloss_white",
    color: [0.88, 0.89, 0.9],
    metallic: 0,
    roughness: 0.18,
    description: "Glossy white ABS / acrylic polymer",
  },
  plasticMatte: {
    id: "plasticMatte",
    name: "plastic_matte",
    color: [0.16, 0.17, 0.19],
    metallic: 0,
    roughness: 0.64,
    description: "Textured charcoal matte ABS plastic",
  },
  plasticMatteGray: {
    id: "plasticMatteGray",
    name: "plastic_matte_gray",
    color: [0.42, 0.44, 0.47],
    metallic: 0,
    roughness: 0.66,
    description: "Neutral textured matte polymer (safe default)",
  },
  plasticMatteWhite: {
    id: "plasticMatteWhite",
    name: "plastic_matte_white",
    color: [0.82, 0.83, 0.84],
    metallic: 0,
    roughness: 0.62,
    description: "Matte off-white molded polymer",
  },
  plasticRed: {
    id: "plasticRed",
    name: "plastic_red",
    color: [0.68, 0.08, 0.07],
    metallic: 0.02,
    roughness: 0.42,
    description: "Semi-gloss industrial red plastic / toolbox paint",
  },

  // --- Glass & liquids ---
  glassClear: {
    id: "glassClear",
    name: "glass_clear",
    color: [0.82, 0.92, 0.96],
    metallic: 0.06,
    roughness: 0.05,
    alpha: 0.28,
    description: "Low-iron clear architectural / vessel glass",
  },
  glassTinted: {
    id: "glassTinted",
    name: "glass_tinted",
    color: [0.07, 0.13, 0.18],
    metallic: 0.22,
    roughness: 0.08,
    alpha: 0.68,
    description: "Dark blue-slate tinted canopy / architectural glass",
  },
  glassSmoke: {
    id: "glassSmoke",
    name: "smoke",
    color: [0.045, 0.105, 0.15],
    metallic: 0.35,
    roughness: 0.12,
    alpha: 0.81,
    description: "Heavy smoked automotive glass (matches vehicle.ts)",
  },
  glassGreen: {
    id: "glassGreen",
    name: "glass_green",
    color: [0.08, 0.28, 0.14],
    metallic: 0.05,
    roughness: 0.08,
    alpha: 0.62,
    description: "Bottle-green translucent glass",
  },
  glassAmber: {
    id: "glassAmber",
    name: "glass_amber",
    color: [0.45, 0.22, 0.05],
    metallic: 0.05,
    roughness: 0.08,
    alpha: 0.65,
    description: "Amber apothecary / beverage glass",
  },
  water: {
    id: "water",
    name: "water",
    color: [0.06, 0.24, 0.34],
    metallic: 0.08,
    roughness: 0.09,
    alpha: 0.72,
    description: "Reflective translucent water surface",
  },
  screenGlass: {
    id: "screenGlass",
    name: "screen_glass",
    color: [0.03, 0.04, 0.06],
    metallic: 0.15,
    roughness: 0.07,
    description: "Dark glossy OLED / smartphone glass surface",
  },

  // --- Woods ---
  woodOak: {
    id: "woodOak",
    name: "wood_oak",
    color: [0.54, 0.37, 0.21],
    metallic: 0,
    roughness: 0.62,
    description: "Warm natural satin oak timber",
  },
  woodWalnut: {
    id: "woodWalnut",
    name: "wood_walnut",
    color: [0.22, 0.13, 0.08],
    metallic: 0,
    roughness: 0.56,
    description: "Rich dark American walnut hardwood",
  },
  woodPine: {
    id: "woodPine",
    name: "wood_pine",
    color: [0.72, 0.56, 0.35],
    metallic: 0,
    roughness: 0.68,
    description: "Light raw pine lumber / crate wood",
  },
  woodBirch: {
    id: "woodBirch",
    name: "wood_birch",
    color: [0.78, 0.68, 0.52],
    metallic: 0,
    roughness: 0.64,
    description: "Pale Scandinavian birch wood",
  },
  woodMahogany: {
    id: "woodMahogany",
    name: "wood_mahogany",
    color: [0.31, 0.11, 0.07],
    metallic: 0,
    roughness: 0.48,
    description: "Varnished reddish-brown mahogany",
  },
  woodTeak: {
    id: "woodTeak",
    name: "wood_teak",
    color: [0.44, 0.27, 0.14],
    metallic: 0,
    roughness: 0.58,
    description: "Oiled marine teak decking wood",
  },
  woodPaintedWhite: {
    id: "woodPaintedWhite",
    name: "wood_white",
    color: [0.89, 0.88, 0.85],
    metallic: 0,
    roughness: 0.46,
    description: "Satin painted architectural wood trim",
  },
  woodCharred: {
    id: "woodCharred",
    name: "wood_charred",
    color: [0.09, 0.08, 0.07],
    metallic: 0,
    roughness: 0.78,
    description: "Shou sugi ban charred dark timber",
  },

  // --- Masonry, stone, concrete & ground ---
  concrete: {
    id: "concrete",
    name: "concrete",
    color: [0.54, 0.54, 0.52],
    metallic: 0,
    roughness: 0.86,
    description: "Weathered architectural poured concrete",
  },
  concreteDark: {
    id: "concreteDark",
    name: "concrete_dark",
    color: [0.32, 0.33, 0.34],
    metallic: 0,
    roughness: 0.88,
    description: "Dark structural foundation concrete",
  },
  asphalt: {
    id: "asphalt",
    name: "asphalt",
    color: [0.11, 0.115, 0.125],
    metallic: 0,
    roughness: 0.9,
    description: "Matte roadway asphalt surface",
  },
  plaster: {
    id: "plaster",
    name: "plaster",
    color: [0.84, 0.82, 0.77],
    metallic: 0,
    roughness: 0.82,
    description: "Warm matte interior drywall / lime plaster",
  },
  stucco: {
    id: "stucco",
    name: "stucco",
    color: [0.76, 0.71, 0.63],
    metallic: 0,
    roughness: 0.87,
    description: "Textured exterior sand stucco",
  },
  brick: {
    id: "brick",
    name: "brick",
    color: [0.48, 0.19, 0.13],
    metallic: 0,
    roughness: 0.84,
    description: "Classic fired red clay masonry brick",
  },
  brickDark: {
    id: "brickDark",
    name: "brick_dark",
    color: [0.29, 0.13, 0.1],
    metallic: 0,
    roughness: 0.86,
    description: "Deep kiln-fired brown-red brick",
  },
  terracotta: {
    id: "terracotta",
    name: "terracotta",
    color: [0.6, 0.26, 0.16],
    metallic: 0,
    roughness: 0.78,
    description: "Unglazed terracotta roof tiles and planters",
  },
  roofSlate: {
    id: "roofSlate",
    name: "roof_slate",
    color: [0.18, 0.2, 0.23],
    metallic: 0.02,
    roughness: 0.76,
    description: "Dark blue-charcoal natural roof slate",
  },
  stone: {
    id: "stone",
    name: "stone",
    color: [0.5, 0.49, 0.46],
    metallic: 0,
    roughness: 0.85,
    description: "Cut limestone / architectural stone",
  },
  marble: {
    id: "marble",
    name: "marble",
    color: [0.86, 0.85, 0.83],
    metallic: 0,
    roughness: 0.24,
    description: "Honed light countertop marble",
  },
  rock: {
    id: "rock",
    name: "rock",
    color: [0.36, 0.35, 0.33],
    metallic: 0,
    roughness: 0.9,
    description: "Raw rough granite / field boulder",
  },
  rockMossy: {
    id: "rockMossy",
    name: "rock_mossy",
    color: [0.28, 0.31, 0.24],
    metallic: 0,
    roughness: 0.91,
    description: "Damp moss-tinted woodland stone",
  },
  soil: {
    id: "soil",
    name: "soil",
    color: [0.22, 0.16, 0.11],
    metallic: 0,
    roughness: 0.95,
    description: "Matte dark garden soil / earth",
  },
  sand: {
    id: "sand",
    name: "sand",
    color: [0.74, 0.66, 0.5],
    metallic: 0,
    roughness: 0.92,
    description: "Dry beach or sandstone grit",
  },

  // --- Nature & character organics ---
  bark: {
    id: "bark",
    name: "bark",
    color: [0.24, 0.17, 0.12],
    metallic: 0,
    roughness: 0.92,
    description: "Rough furrowed oak / pine tree bark",
  },
  barkBirch: {
    id: "barkBirch",
    name: "bark_birch",
    color: [0.82, 0.8, 0.75],
    metallic: 0,
    roughness: 0.84,
    description: "Chalky papery white birch bark",
  },
  foliage: {
    id: "foliage",
    name: "foliage",
    color: [0.16, 0.32, 0.11],
    metallic: 0,
    roughness: 0.78,
    description: "Natural broadleaf canopy green",
  },
  foliagePine: {
    id: "foliagePine",
    name: "foliage_pine",
    color: [0.09, 0.2, 0.1],
    metallic: 0,
    roughness: 0.8,
    description: "Deep evergreen conifer needles",
  },
  foliagePalm: {
    id: "foliagePalm",
    name: "foliage_palm",
    color: [0.18, 0.36, 0.12],
    metallic: 0,
    roughness: 0.72,
    description: "Sunlit waxy tropical palm frond",
  },
  foliageAutumn: {
    id: "foliageAutumn",
    name: "foliage_autumn",
    color: [0.58, 0.28, 0.08],
    metallic: 0,
    roughness: 0.78,
    description: "Warm russet-amber autumn canopy",
  },
  foliageDark: {
    id: "foliageDark",
    name: "foliage_dark",
    color: [0.1, 0.21, 0.09],
    metallic: 0,
    roughness: 0.82,
    description: "Shaded boxwood / dense shrub foliage",
  },
  grass: {
    id: "grass",
    name: "grass",
    color: [0.21, 0.38, 0.12],
    metallic: 0,
    roughness: 0.84,
    description: "Meadow grass blades",
  },
  petalRed: {
    id: "petalRed",
    name: "petal_red",
    color: [0.74, 0.11, 0.16],
    metallic: 0,
    roughness: 0.58,
    description: "Soft crimson flower petal",
  },
  petalYellow: {
    id: "petalYellow",
    name: "petal_yellow",
    color: [0.9, 0.72, 0.12],
    metallic: 0,
    roughness: 0.56,
    description: "Bright golden flower petal",
  },
  petalWhite: {
    id: "petalWhite",
    name: "petal_white",
    color: [0.92, 0.9, 0.86],
    metallic: 0,
    roughness: 0.54,
    description: "Soft cream-white flower petal",
  },
  petalPink: {
    id: "petalPink",
    name: "petal_pink",
    color: [0.84, 0.38, 0.52],
    metallic: 0,
    roughness: 0.56,
    description: "Rose-pink flower petal",
  },
  petalPurple: {
    id: "petalPurple",
    name: "petal_purple",
    color: [0.48, 0.22, 0.62],
    metallic: 0,
    roughness: 0.58,
    description: "Violet flower petal",
  },
  skinLight: {
    id: "skinLight",
    name: "skin_light",
    color: [0.87, 0.72, 0.62],
    metallic: 0,
    roughness: 0.56,
    description: "Fair stylized matte skin tone",
  },
  skinWarm: {
    id: "skinWarm",
    name: "skin_warm",
    color: [0.78, 0.58, 0.46],
    metallic: 0,
    roughness: 0.58,
    description: "Warm beige-olive stylized skin tone",
  },
  skinMedium: {
    id: "skinMedium",
    name: "skin_medium",
    color: [0.6, 0.42, 0.3],
    metallic: 0,
    roughness: 0.58,
    description: "Medium brown stylized skin tone",
  },
  skinDeep: {
    id: "skinDeep",
    name: "skin_deep",
    color: [0.34, 0.22, 0.15],
    metallic: 0,
    roughness: 0.56,
    description: "Deep brown stylized skin tone",
  },
  hairDark: {
    id: "hairDark",
    name: "hair_dark",
    color: [0.09, 0.07, 0.06],
    metallic: 0,
    roughness: 0.62,
    description: "Espresso-black hair / mane",
  },
  hairBrown: {
    id: "hairBrown",
    name: "hair_brown",
    color: [0.26, 0.16, 0.09],
    metallic: 0,
    roughness: 0.64,
    description: "Chestnut brown hair / mane",
  },
  hairBlonde: {
    id: "hairBlonde",
    name: "hair_blonde",
    color: [0.68, 0.53, 0.3],
    metallic: 0,
    roughness: 0.6,
    description: "Golden blonde hair",
  },
  eyeWhite: {
    id: "eyeWhite",
    name: "eye_white",
    color: [0.92, 0.92, 0.91],
    metallic: 0,
    roughness: 0.18,
    description: "Glossy sclera surface",
  },
  eyeIris: {
    id: "eyeIris",
    name: "eye_iris",
    color: [0.14, 0.28, 0.42],
    metallic: 0,
    roughness: 0.12,
    description: "Glossy dark iris / eye lens",
  },
  scaleHide: {
    id: "scaleHide",
    name: "scale_hide",
    color: [0.22, 0.3, 0.24],
    metallic: 0.08,
    roughness: 0.52,
    description: "Semi-matte reptilian creature hide",
  },
  furWarm: {
    id: "furWarm",
    name: "fur_warm",
    color: [0.42, 0.29, 0.18],
    metallic: 0,
    roughness: 0.86,
    description: "Matte mammal coat / fur",
  },
  clawHorn: {
    id: "clawHorn",
    name: "claw_horn",
    color: [0.62, 0.56, 0.44],
    metallic: 0,
    roughness: 0.48,
    description: "Keratin claw, beak, or horn",
  },

  // --- Fabrics, leathers & ceramics ---
  fabric: {
    id: "fabric",
    name: "fabric",
    color: [0.32, 0.36, 0.42],
    metallic: 0,
    roughness: 0.9,
    description: "Woven matte slate upholstery fabric",
  },
  fabricLinen: {
    id: "fabricLinen",
    name: "fabric_linen",
    color: [0.78, 0.74, 0.66],
    metallic: 0,
    roughness: 0.92,
    description: "Natural oatmeal woven linen",
  },
  fabricCharcoal: {
    id: "fabricCharcoal",
    name: "fabric_charcoal",
    color: [0.14, 0.15, 0.17],
    metallic: 0,
    roughness: 0.9,
    description: "Charcoal wool-blend upholstery",
  },
  fabricNavy: {
    id: "fabricNavy",
    name: "fabric_navy",
    color: [0.1, 0.16, 0.29],
    metallic: 0,
    roughness: 0.9,
    description: "Deep navy woven textile",
  },
  fabricSage: {
    id: "fabricSage",
    name: "fabric_sage",
    color: [0.34, 0.42, 0.34],
    metallic: 0,
    roughness: 0.9,
    description: "Muted sage green upholstery fabric",
  },
  fabricBurgundy: {
    id: "fabricBurgundy",
    name: "fabric_burgundy",
    color: [0.36, 0.1, 0.12],
    metallic: 0,
    roughness: 0.9,
    description: "Rich burgundy woven fabric",
  },
  fabricVelvet: {
    id: "fabricVelvet",
    name: "fabric_velvet",
    color: [0.18, 0.24, 0.34],
    metallic: 0.04,
    roughness: 0.96,
    description: "Soft dusty-blue velvet",
  },
  leather: {
    id: "leather",
    name: "leather",
    color: [0.26, 0.14, 0.08],
    metallic: 0,
    roughness: 0.48,
    description: "Conditioned saddle-brown leather",
  },
  leatherBlack: {
    id: "leatherBlack",
    name: "leather_black",
    color: [0.06, 0.06, 0.07],
    metallic: 0,
    roughness: 0.44,
    description: "Smooth black grain leather",
  },
  leatherTan: {
    id: "leatherTan",
    name: "leather_tan",
    color: [0.54, 0.35, 0.2],
    metallic: 0,
    roughness: 0.5,
    description: "Warm cognac tan leather",
  },
  ceramic: {
    id: "ceramic",
    name: "ceramic",
    color: [0.88, 0.87, 0.84],
    metallic: 0,
    roughness: 0.16,
    description: "Glazed warm-white ceramic",
  },
  ceramicBrake: {
    id: "ceramicBrake",
    name: "ceramic_brake",
    color: [0.28, 0.31, 0.35],
    metallic: 0.67,
    roughness: 0.48,
    description: "Carbon-ceramic disc rotor (matches vehicle.ts)",
  },
  porcelain: {
    id: "porcelain",
    name: "porcelain",
    color: [0.93, 0.93, 0.92],
    metallic: 0,
    roughness: 0.1,
    description: "High-gloss sanitary / tableware porcelain",
  },
  clay: {
    id: "clay",
    name: "clay",
    color: [0.56, 0.36, 0.25],
    metallic: 0,
    roughness: 0.86,
    description: "Unglazed raw pottery clay",
  },

  // --- Emissives ---
  emissiveWarm: {
    id: "emissiveWarm",
    name: "emissive_warm",
    color: [1.0, 0.92, 0.76],
    metallic: 0,
    roughness: 0.2,
    emissive: [1.0, 0.82, 0.48],
    description: "Warm 3000K tungsten / lantern glow",
  },
  emissiveCool: {
    id: "emissiveCool",
    name: "lamp",
    color: [0.9, 0.97, 1.0],
    metallic: 0.1,
    roughness: 0.11,
    emissive: [0.7, 0.84, 1.0],
    description: "Cool daylight LED / headlamp glow (matches vehicle.ts)",
  },
  emissiveRed: {
    id: "emissiveRed",
    name: "tail",
    color: [0.64, 0.004, 0.01],
    metallic: 0.1,
    roughness: 0.2,
    emissive: [0.86, 0, 0],
    description: "Crimson tail-lamp / beacon glow (matches vehicle.ts)",
  },
  emissiveAmber: {
    id: "emissiveAmber",
    name: "emissive_amber",
    color: [0.95, 0.52, 0.06],
    metallic: 0,
    roughness: 0.22,
    emissive: [1.0, 0.48, 0.04],
    description: "Amber indicator / navigation beacon glow",
  },
  emissiveBlue: {
    id: "emissiveBlue",
    name: "emissive_blue",
    color: [0.25, 0.62, 1.0],
    metallic: 0,
    roughness: 0.14,
    emissive: [0.18, 0.58, 1.0],
    description: "Cool cyan-blue accent glow",
  },
  emissiveGreen: {
    id: "emissiveGreen",
    name: "emissive_green",
    color: [0.16, 0.88, 0.38],
    metallic: 0,
    roughness: 0.2,
    emissive: [0.12, 0.9, 0.34],
    description: "Status LED green glow",
  },
  emissiveAfterburner: {
    id: "emissiveAfterburner",
    name: "afterburner",
    color: [0.98, 0.62, 0.24],
    metallic: 0,
    roughness: 0.22,
    emissive: [1.0, 0.46, 0.1],
    description: "Jet nozzle / turbine core emissive orange glow",
  },
  emissiveScreen: {
    id: "emissiveScreen",
    name: "display_glow",
    color: [0.12, 0.22, 0.34],
    metallic: 0.12,
    roughness: 0.08,
    emissive: [0.18, 0.34, 0.56],
    description: "Soft backlit LCD / OLED display panel",
  },
} as const satisfies Readonly<Record<string, MaterialSpec>>;

export type MaterialKey = keyof typeof MATERIALS;

/** Named sRGB palette shortcuts used by paintMat() and template color enums. */
export const NAMED_COLORS: Readonly<Record<string, Rgb>> = {
  red: [0.82, 0.028, 0.018],
  blue: [0.045, 0.24, 0.63],
  gold: [0.98, 0.48, 0.045],
  silver: [0.58, 0.63, 0.69],
  black: [0.03, 0.034, 0.042],
  white: [0.91, 0.92, 0.93],
  cream: [0.88, 0.85, 0.78],
  green: [0.04, 0.38, 0.25],
  orange: [0.89, 0.26, 0.03],
  yellow: [0.92, 0.72, 0.1],
  gray: [0.42, 0.44, 0.47],
  grey: [0.42, 0.44, 0.47],
  charcoal: [0.14, 0.15, 0.17],
  gunmetal: [0.18, 0.2, 0.24],
  navy: [0.08, 0.15, 0.32],
  olive: [0.24, 0.28, 0.18],
  sand: [0.72, 0.63, 0.48],
  teal: [0.06, 0.42, 0.44],
  burgundy: [0.38, 0.08, 0.11],
  brown: [0.3, 0.18, 0.1],
  tan: [0.58, 0.4, 0.24],
  sage: [0.34, 0.43, 0.34],
  terracotta: [0.6, 0.26, 0.16],
  slate: [0.2, 0.23, 0.27],
} as const;

/** Parse a `#rgb` or `#rrggbb` hex string into sRGB channels in [0, 1]. */
export function hexToSrgb(hex: string): Rgb {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0]! + clean[0]!, 16) / 255;
    const g = parseInt(clean[1]! + clean[1]!, 16) / 255;
    const b = parseInt(clean[2]! + clean[2]!, 16) / 255;
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    return [r, g, b];
  }
  return [0.5, 0.5, 0.5];
}

/** Multiply an RGB color by a brightness factor and clamp to [0, 1]. */
export function tintColor(color: Rgb, factor: number): Rgb {
  const f = Number.isFinite(factor) ? factor : 1;
  return [
    clampUnit(color[0] * f),
    clampUnit(color[1] * f),
    clampUnit(color[2] * f),
  ];
}

/** Emit the Sculta ` | mat(...)` pipe clause for a MaterialSpec. */
export function formatMat(
  spec: MaterialSpec,
  overrides?: MaterialOverrides,
): string {
  const name = safeMatName(overrides?.name ?? spec.name);
  const color = overrides?.color ?? spec.color;
  const metallic = clampUnit(overrides?.metallic ?? spec.metallic);
  const roughness = clampUnit(overrides?.roughness ?? spec.roughness);
  const alpha = overrides?.alpha ?? spec.alpha;
  const emissive = overrides?.emissive ?? spec.emissive;

  let extra = "";
  if (alpha !== undefined) {
    extra += `,alpha=${fmtMatNum(clampUnit(alpha))}`;
  }
  if (emissive !== undefined) {
    extra += `,emissive=(${fmtRgb(emissive)})`;
  }
  return ` | mat("${name}",color=(${fmtRgb(color)}),metallic=${fmtMatNum(metallic)},roughness=${fmtMatNum(roughness)}${extra})`;
}

/** Look up a preset MaterialKey (or direct spec) and emit its Sculta clause. */
export function mat(
  idOrSpec: MaterialKey | MaterialSpec,
  overrides?: MaterialOverrides,
): string {
  const spec = typeof idOrSpec === "string" ? MATERIALS[idOrSpec] : idOrSpec;
  return formatMat(spec, overrides);
}

/** Emit a bespoke Sculta ` | mat(...)` clause from raw PBR parameters. */
export function customMat(
  name: string,
  color: Rgb,
  metallic = 0,
  roughness = 0.45,
  extra?: { readonly alpha?: number; readonly emissive?: Rgb },
): string {
  return formatMat({
    id: name,
    name,
    color,
    metallic,
    roughness,
    ...(extra?.alpha !== undefined ? { alpha: extra.alpha } : {}),
    ...(extra?.emissive !== undefined ? { emissive: extra.emissive } : {}),
    description: "",
  });
}

/** Build a clearcoat or matte painted surface from a color preset name or hex. */
export function paintMat(
  colorNameOrHex: string,
  metallic = 0.45,
  roughness = 0.22,
  name = "paint",
): string {
  const lower = colorNameOrHex.trim().toLowerCase();
  const rgb = lower.startsWith("#")
    ? hexToSrgb(lower)
    : (NAMED_COLORS[lower] ?? [0.58, 0.63, 0.69]);
  return customMat(
    `${name}_${lower.replace(/[^a-z0-9]/g, "") || "c"}`,
    rgb,
    metallic,
    roughness,
  );
}

/** Emit a wood species PBR material clause. */
export function woodMat(
  species:
    | "oak"
    | "walnut"
    | "pine"
    | "birch"
    | "mahogany"
    | "teak"
    | "white"
    | "charred",
  roughnessOffset = 0,
): string {
  const map: Readonly<Record<typeof species, MaterialKey>> = {
    oak: "woodOak",
    walnut: "woodWalnut",
    pine: "woodPine",
    birch: "woodBirch",
    mahogany: "woodMahogany",
    teak: "woodTeak",
    white: "woodPaintedWhite",
    charred: "woodCharred",
  };
  const spec = MATERIALS[map[species]];
  return formatMat(spec, {
    roughness: clampUnit(spec.roughness + roughnessOffset, 0.08, 1),
  });
}

/** Emit a textile upholstery PBR material clause. */
export function fabricMat(
  swatch:
    | "gray"
    | "linen"
    | "charcoal"
    | "navy"
    | "sage"
    | "burgundy"
    | "velvet"
    | "cream",
): string {
  const map: Readonly<Record<typeof swatch, MaterialKey>> = {
    gray: "fabric",
    linen: "fabricLinen",
    charcoal: "fabricCharcoal",
    navy: "fabricNavy",
    sage: "fabricSage",
    burgundy: "fabricBurgundy",
    velvet: "fabricVelvet",
    cream: "fabricLinen",
  };
  return mat(map[swatch]);
}

/** Emit a metal finish PBR material clause. */
export function metalMat(
  kind:
    | "chrome"
    | "brushed"
    | "stainless"
    | "steel"
    | "iron"
    | "alloy"
    | "aluminum"
    | "anodized_black"
    | "anodized_blue"
    | "anodized_red"
    | "titanium"
    | "brass"
    | "bronze"
    | "copper"
    | "gold"
    | "carbon",
): string {
  const map: Readonly<Record<typeof kind, MaterialKey>> = {
    chrome: "chrome",
    brushed: "brushedMetal",
    stainless: "stainlessSteel",
    steel: "darkSteel",
    iron: "castIron",
    alloy: "forgedAlloy",
    aluminum: "anodizedAluminum",
    anodized_black: "anodizedBlack",
    anodized_blue: "anodizedBlue",
    anodized_red: "anodizedRed",
    titanium: "titanium",
    brass: "brass",
    bronze: "bronze",
    copper: "copper",
    gold: "gold",
    carbon: "carbonFiber",
  };
  return mat(map[kind]);
}

interface AutoRule {
  readonly material: MaterialKey;
  readonly substrings?: readonly string[];
  readonly tokens?: readonly string[];
}

/**
 * Ordered matching rules from most specific to most general.
 * Substrings handle compound identifiers like `rearWindowGlass` or `chromeTrim`;
 * tokens avoid accidental partial hits (e.g. `ear` inside `gear`).
 */
const AUTO_RULES: readonly AutoRule[] = [
  // Emissives (checked before glass so headlight_glass glows properly).
  {
    material: "emissiveAfterburner",
    substrings: ["afterburner", "thruster_core", "nozzle_glow", "jet_flame"],
    tokens: ["afterburner", "flame", "ember"],
  },
  {
    material: "emissiveScreen",
    substrings: ["screen", "display", "monitor", "lcd", "oled"],
    tokens: ["screen", "display", "lcd", "oled"],
  },
  {
    material: "emissiveRed",
    substrings: [
      "taillight",
      "tail_light",
      "brake_light",
      "warning_light",
      "red_light",
    ],
    tokens: ["tail", "beacon", "stoplight"],
  },
  {
    material: "emissiveAmber",
    substrings: ["turn_signal", "amber_light", "hazard_light", "nav_amber"],
    tokens: ["indicator", "blinker"],
  },
  {
    material: "emissiveCool",
    substrings: ["headlight", "headlamp", "xenon", "led_bar", "daytime_light"],
  },
  {
    material: "emissiveWarm",
    substrings: [
      "lamp_bulb",
      "lantern_core",
      "warm_glow",
      "emissive",
      "filament",
    ],
    tokens: ["bulb", "glow", "led", "sconce"],
  },

  // Glass & liquids.
  {
    material: "glassSmoke",
    substrings: ["smoke_glass", "smoked_glass", "sunroof"],
  },
  {
    material: "glassTinted",
    substrings: [
      "windshield",
      "windscreen",
      "canopy_glass",
      "visor",
      "tinted_glass",
      "canopy",
    ],
  },
  {
    material: "glassGreen",
    substrings: ["green_glass", "wine_bottle"],
  },
  {
    material: "glassAmber",
    substrings: ["amber_glass", "beer_bottle"],
  },
  {
    material: "glassClear",
    substrings: [
      "window_glass",
      "glass",
      "glazing",
      "pane",
      "bottle",
      "wineglass",
      "goblet",
      "tumbler",
      "jar",
      "mirror_pane",
    ],
    tokens: ["lens", "crystal"],
  },
  {
    material: "water",
    tokens: ["water", "pond", "pool", "lake", "river", "liquid"],
  },

  // Elastomers & tires.
  {
    material: "rubber",
    substrings: [
      "tyre",
      "tire",
      "rubber",
      "sidewall",
      "tread",
      "o_ring",
      "gasket",
      "seal_ring",
      "foot_pad",
    ],
    tokens: ["seal", "grip", "pad", "hose"],
  },

  // Chrome & specific metals.
  {
    material: "chrome",
    substrings: ["chrome", "mirror_face", "mirror_glass", "polished_metal"],
    tokens: ["chrome", "mirror"],
  },
  {
    material: "anodizedBlue",
    substrings: ["anodized_blue"],
  },
  {
    material: "anodizedRed",
    substrings: ["anodized_red"],
  },
  {
    material: "anodizedBlack",
    substrings: ["anodized_black"],
  },
  {
    material: "anodizedAluminum",
    substrings: ["anodized", "heatsink", "heat_sink"],
    tokens: ["aluminum", "aluminium", "alu"],
  },
  {
    material: "carbonFiber",
    substrings: ["carbon", "spoiler", "diffuser", "intake", "undertray"],
  },
  {
    material: "brass",
    tokens: ["brass", "valve", "nozzle_tip"],
  },
  {
    material: "bronze",
    tokens: ["bronze", "bushing"],
  },
  {
    material: "copper",
    tokens: ["copper", "coil", "winding"],
  },
  {
    material: "gold",
    tokens: ["gold", "gilded"],
  },
  {
    material: "titanium",
    tokens: ["titanium", "ti"],
  },
  {
    material: "ceramicBrake",
    substrings: ["brake_disc", "rotor", "ceramic_disc"],
    tokens: ["brake", "disc"],
  },
  {
    material: "castIron",
    substrings: [
      "cast_iron",
      "bench_leg",
      "bench_frame",
      "lamp_post",
      "iron_frame",
    ],
    tokens: ["iron", "grate", "grille", "anvil", "crossbar"],
  },
  {
    material: "brushedMetal",
    substrings: [
      "brushed",
      "spur_gear",
      "pinion",
      "keyway",
      "ball_bearing",
      "inner_race",
      "outer_race",
    ],
    tokens: [
      "gear",
      "shaft",
      "bearing",
      "race",
      "flange",
      "bolt",
      "nut",
      "screw",
      "washer",
      "fastener",
      "stud",
      "rivet",
      "blade",
      "fuller",
      "pin",
      "collar",
    ],
  },
  {
    material: "stainlessSteel",
    substrings: ["stainless", "railing", "handrail", "cutlery", "sink_basin"],
    tokens: ["stainless", "rail", "steel", "sword", "hilt", "guard", "pommel"],
  },
  {
    material: "forgedAlloy",
    substrings: [
      "alloy",
      "exhaust",
      "nozzle",
      "bracket",
      "mullion",
      "hardware",
    ],
    tokens: [
      "rim",
      "hub",
      "spoke",
      "hinge",
      "latch",
      "handle",
      "knob",
      "metal",
      "lug",
      "axle",
      "cable",
      "wire",
    ],
  },

  // Ceramics & porcelain.
  {
    material: "porcelain",
    tokens: ["porcelain", "toilet", "basin", "bathtub"],
  },
  {
    material: "ceramic",
    substrings: ["ceramic", "pottery"],
    tokens: ["mug", "plate", "cup", "vase", "tile", "planter", "pot"],
  },

  // Leathers & textiles.
  {
    material: "leather",
    substrings: ["leather", "saddle", "scabbard", "grip_wrap"],
    tokens: ["strap", "belt", "wallet", "boot", "shoe"],
  },
  {
    material: "fabricVelvet",
    tokens: ["velvet"],
  },
  {
    material: "fabricLinen",
    tokens: [
      "linen",
      "duvet",
      "sheet",
      "pillow",
      "curtain",
      "drape",
      "bedspread",
    ],
  },
  {
    material: "fabric",
    substrings: ["cushion", "upholstery", "mattress", "sofa_pad", "seat_pad"],
    tokens: [
      "fabric",
      "cloth",
      "rug",
      "carpet",
      "sofa",
      "blanket",
      "tunic",
      "shirt",
      "pants",
      "robe",
      "cloak",
    ],
  },

  // Woods.
  {
    material: "woodWalnut",
    tokens: ["walnut"],
  },
  {
    material: "woodMahogany",
    tokens: ["mahogany"],
  },
  {
    material: "woodBirch",
    tokens: ["birch"],
  },
  {
    material: "woodTeak",
    tokens: ["teak"],
  },
  {
    material: "woodPine",
    substrings: ["crate", "pallet"],
    tokens: ["pine", "lumber"],
  },
  {
    material: "woodOak",
    substrings: [
      "oak",
      "wood",
      "plank",
      "stave",
      "tabletop",
      "bookshelf",
      "skirting",
      "cabinet",
      "floorboard",
      "door_panel",
    ],
    tokens: [
      "wood",
      "slat",
      "beam",
      "rafter",
      "deck",
      "shelf",
      "table",
      "door",
      "chair",
      "bench",
      "barrel",
      "floor",
    ],
  },

  // Organics & nature.
  {
    material: "barkBirch",
    substrings: ["birch_bark", "birch_trunk"],
  },
  {
    material: "bark",
    tokens: ["bark", "trunk", "branch", "bough", "twig", "root", "log"],
  },
  {
    material: "foliagePine",
    substrings: ["pine_needle", "conifer", "spruce"],
    tokens: ["needle", "pine_crown"],
  },
  {
    material: "foliagePalm",
    substrings: ["palm_frond", "frond"],
  },
  {
    material: "grass",
    tokens: ["grass", "turf", "lawn", "reed", "blade_grass"],
  },
  {
    material: "foliage",
    substrings: ["foliage", "leaf", "leaves", "hedge", "shrub", "bush", "moss"],
    tokens: ["crown", "tree_top", "flora"],
  },
  {
    material: "petalPink",
    tokens: ["petal", "blossom", "flower", "bloom"],
  },
  {
    material: "skinWarm",
    tokens: [
      "skin",
      "face",
      "hand",
      "head",
      "neck",
      "torso",
      "arm",
      "leg",
      "foot",
      "ear",
    ],
  },
  {
    material: "hairBrown",
    tokens: ["hair", "brow", "beard", "mane"],
  },
  {
    material: "clawHorn",
    tokens: ["claw", "horn", "tusk", "beak", "bone", "tooth", "teeth"],
  },
  {
    material: "furWarm",
    tokens: ["fur", "pelt", "hide", "tail_fur"],
  },

  // Masonry, stone & terrain.
  {
    material: "brick",
    substrings: ["brick", "chimney_shaft", "masonry"],
    tokens: ["brick", "chimney"],
  },
  {
    material: "terracotta",
    substrings: ["terracotta", "clay_tile", "roof_tile"],
  },
  {
    material: "roofSlate",
    substrings: ["slate", "shingle", "roof_panel", "roof_slope"],
    tokens: ["roof"],
  },
  {
    material: "asphalt",
    tokens: ["asphalt", "road", "roadway", "tarmac"],
  },
  {
    material: "concrete",
    substrings: [
      "concrete",
      "foundation",
      "sidewalk",
      "curb",
      "slab",
      "abutment",
      "plinth",
    ],
    tokens: ["pier", "pylon", "deck_concrete", "pavement"],
  },
  {
    material: "marble",
    tokens: ["marble", "countertop", "counter"],
  },
  {
    material: "rock",
    tokens: ["rock", "boulder", "pebble", "crag", "cliff", "asteroid"],
  },
  {
    material: "stone",
    tokens: ["stone", "cobble", "parapet", "column", "pillar", "hearth"],
  },
  {
    material: "plaster",
    substrings: ["plaster", "drywall", "stucco", "interior_wall", "ceiling"],
    tokens: ["wall", "room_wall", "cornice", "sill"],
  },
  {
    material: "soil",
    tokens: ["soil", "dirt", "earth", "mulch"],
  },
  {
    material: "sand",
    tokens: ["sand", "dune"],
  },

  // Plastics & painted bodies.
  {
    material: "plasticGlossBlack",
    substrings: ["gloss_black", "bezel", "camera_bump", "piano_black"],
  },
  {
    material: "plasticMatte",
    substrings: [
      "enclosure",
      "housing",
      "casing",
      "toolbox",
      "laptop",
      "phone",
      "keycap",
      "keyboard",
      "plastic",
    ],
    tokens: ["lid", "shell", "button", "switch", "vent", "chassis"],
  },
  {
    material: "clearcoatSilver",
    substrings: [
      "fuselage",
      "airframe",
      "wing",
      "hull",
      "fender",
      "hood",
      "bodywork",
    ],
    tokens: ["body", "hull", "wing", "fin"],
  },
];

/** Split camelCase, snake_case, kebab-case, and path separators into tokens. */
function tokenizePartName(partName: string): {
  readonly normalized: string;
  readonly tokens: ReadonlySet<string>;
} {
  const spaced = partName
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const tokens = new Set(spaced.split("_").filter((t) => t.length > 0));
  return { normalized: spaced, tokens };
}

/**
 * Resolve a realistic PBR MaterialSpec from a semantic part name
 * (e.g. "front_left_tyre" -> rubber, "windowGlass" -> glassClear,
 * "chrome_bumper" -> chrome). Falls back to matte gray polymer.
 */
export function autoMaterial(partName: string): MaterialSpec {
  const { normalized, tokens } = tokenizePartName(partName);
  if (normalized.length === 0) return MATERIALS.plasticMatteGray;

  for (const rule of AUTO_RULES) {
    if (rule.substrings) {
      for (const sub of rule.substrings) {
        if (normalized.includes(sub)) {
          return MATERIALS[rule.material];
        }
      }
    }
    if (rule.tokens) {
      for (const tok of rule.tokens) {
        if (tokens.has(tok)) {
          return MATERIALS[rule.material];
        }
      }
    }
  }
  return MATERIALS.plasticMatteGray;
}

/** Convenience wrapper returning the Sculta ` | mat(...)` fragment directly. */
export function autoMat(partName: string): string {
  return formatMat(autoMaterial(partName));
}

/** List all registered preset material keys. */
export function listMaterialKeys(): readonly MaterialKey[] {
  return Object.keys(MATERIALS) as MaterialKey[];
}

/** Compact single-line summary of available preset materials for AI prompts. */
export const MATERIAL_DOCS: string = listMaterialKeys().join(", ");
