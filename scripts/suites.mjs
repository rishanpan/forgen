import { readFileSync } from "node:fs";
export const entryFor = (id) =>
  JSON.parse(readFileSync("packages/library/entries/" + id + ".json", "utf8"));
const examples = (category, ...ids) =>
  ids.map((id) => ({ id, category, prompt: entryFor(id).prompt }));
const tube = {
  script:
    'tube_len = 210  # @param tube_len mm 120..250 "Optical tube length" step=1\nunits("mm")\nbarrel = cyl(20,tube_len) | rot(0,90,0)',
  units: "mm",
};
export const suites = {
  realism: [
    ...examples(
      "model",
      "red-front-engine-coupe",
      "blue-sedan",
      "utility-pickup",
      "silver-suv",
      "timber-crate",
      "oak-cask",
      "studio-chair",
      "task-light",
      "channel-bed",
      "mountain-pine",
      "kit-fox",
      "clothed-man",
      "clothed-woman",
      "bronze-horse",
      "garden-cat",
      "rock-escarpment",
      "granite-outcrop",
      "patrol-fighter",
      "coastal-cruiser",
      "sunset-run",
    ),
    ...examples("engineering", "open-bearing"),
    ...examples("space", "courtyard-house"),
  ],
  game: [
    ...examples(
      "model",
      "scarlet-midship",
      "orbital-rover",
      "rangefinder",
      "field-radio",
    ),
    ...examples(
      "landscape",
      "red-gorge",
      "tidal-island",
      "caldera-lake",
      "cirque",
    ),
  ],
  detail: [
    ...examples(
      "model",
      "orbital-rover",
      "field-radio",
      "rangefinder",
      "banquet",
    ),
    ...examples("engineering", "index-coupling", "inspection-port"),
    ...examples("model", "scarlet-midship"),
  ],
  terrain: examples(
    "landscape",
    "tidal-island",
    "red-gorge",
    "caldera-lake",
    "cirque",
  ),
  space: examples("space", "oak-library", "linen-suite", "court-loggia"),
  edit: [
    [
      "telescope",
      "Make the optical tube 25% longer and add a small finder scope on top",
      "tube_len",
      262.5,
    ],
    ["desk-clock", "Set the radius to 75 mm", "radius", 75],
    ["angle-cleat", "Increase the rise to 58 mm", "rise", 58],
    ["rangefinder", "Set the focus travel to 26 mm", "reach", 26],
  ].map(([id, prompt, name, value]) => ({
    id,
    prompt,
    name,
    value,
    category: "model",
    base: id === "telescope" ? tube : entryFor(id),
  })),
};
