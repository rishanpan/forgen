import { asset } from "./kit";
const prop = asset.bind(null, "props");
export const propsVariants = [
  prop(
    "compact_crate",
    "Reinforced shipping crate",
    ["cargo", "packing box"],
    (k, p) => {
      const d = p.density;
      for (let j = 0; j < d; j++)
        k.box(
          "plank",
          j % 3 ? "woodOak" : "woodTeak",
          [1.16 / d - 0.002, 0.774, 0.742],
          [((j + 0.5) * 1.16) / d - 0.58, 0, 0.4],
          0.004,
        );
      for (const s of [-1, 1]) {
        for (const z of [0.045, 0.755])
          k.box("batten", "woodWalnut", [1.22, 0.058, 0.09], [0, s * 0.404, z]);
        for (const t of [-1, 1]) {
          k.box(
            "corner",
            p.trim,
            [0.078, 0.066, 0.78],
            [s * 0.568, t * 0.392, 0.4],
          );
          for (const z of [0.05, 0.75])
            k.cyl(
              "rivet",
              p.accent,
              0.016,
              0.019,
              [s * 0.568, t * 0.431, z],
              [90, 0, 0],
            );
        }
        k.box(
          "brace",
          "woodTeak",
          [1.16, 0.044, 0.078],
          [0, s * 0.406, 0.4],
          0.006,
          [0, 30 * s, 0],
        );
        if (p.decoration)
          k.box(
            "plate",
            p.accent,
            [0.27, 0.022, 0.12],
            [-0.32, s * 0.404, 0.56],
          );
      }
    },
  ),
  prop("compact_barrel", "Coopered oak barrel", ["keg", "cask"], (k, p) => {
    k.turned("staves", "woodOak", [
      [0, 0],
      [0.28, 0],
      [0.296, 0.09],
      [0.324, 0.28],
      [0.33, 0.47],
      [0.324, 0.66],
      [0.296, 0.85],
      [0.28, 0.94],
      [0.264, 0.94],
      [0.264, 0.918],
      [0, 0.918],
    ]);
    for (const z of [0.055, 0.22, 0.72, 0.885])
      k.turned(
        "hoop",
        p.trim,
        [
          [0.284, -0.027],
          [z === 0.22 || z === 0.72 ? 0.327 : 0.301, -0.027],
          [z === 0.22 || z === 0.72 ? 0.327 : 0.301, 0.027],
          [0.284, 0.027],
        ],
        [0, 0, z],
      );
    k.cyl("bung", "woodWalnut", 0.042, 0.027, [0.15, 0, 0.926]);
    for (let i = 0; i < 2 * p.density; i++) {
      const a = (i * Math.PI) / p.density;
      k.ball(
        "stave_seam",
        "woodWalnut",
        [0.048, 0.003, 0.405],
        [0.283 * Math.cos(a), 0.283 * Math.sin(a), 0.47],
        [0, 0, (a * 180) / Math.PI],
      );
    }
  }),
  prop(
    "weapon_prop",
    "Crystal game sword",
    ["sword", "weapon", "blade"],
    (k, p) => {
      k.cyl("grip", "leather", 0.039, 0.29, [0, 0, 0.19]);
      for (let i = 0; i < p.density; i++)
        k.ring("wrap", "leatherTan", 0.038, 0.006, [
          0,
          0,
          0.07 + (i * 0.24) / p.density,
        ]);
      k.ball("pommel", p.accent, [0.06, 0.05, 0.055], [0, 0, 0.055]);
      k.box("guard", p.trim, [0.38, 0.068, 0.074], [0, 0, 0.36], 0.022);
      k.rod("beam", "emissiveBlue", [0, 0, 0.36], [0, 0, 1.21], 0.027, 0.002);
      for (const s of [-1, 1]) {
        k.rod(
          "edge",
          "titanium",
          [s * 0.065, 0, 0.37],
          [s * 0.017, 0, 1.08],
          0.036,
          0.021,
        );
        k.rod(
          "crystal",
          "emissiveCool",
          [s * 0.017, 0, 1.08],
          [0, 0, 1.22],
          0.021,
          0.001,
        );
        k.ball(
          "quillon",
          p.accent,
          [0.06, 0.046, 0.04],
          [s * 0.164, 0, 0.38],
          [0, -35 * s, 0],
        );
      }
    },
  ),
  ...["glassware", "mug", "bottle"].map((id) =>
    prop(
      id,
      id === "mug"
        ? "Porcelain mug"
        : id === "bottle"
          ? "Apothecary bottle"
          : "Stemmed glass",
      ["cup", id],
      (k, p) => {
        if (id === "mug") {
          k.turned("porcelain", "porcelain", [
            [0, 0],
            [0.036, 0],
            [0.041, 0.007],
            [0.045, 0.1],
            [0.044, 0.102],
            [0.041, 0.102],
            [0.037, 0.01],
            [0, 0.01],
          ]);
          k.ring(
            "handle",
            "porcelain",
            0.032,
            0.006,
            [0.058, 0, 0.054],
            [90, 0, 0],
          );
          if (p.decoration)
            k.ring("rim", p.accent, 0.043, 0.0015, [0, 0, 0.102]);
        } else if (id === "bottle") {
          k.turned("vessel", "glassGreen", [
            [0, 0],
            [0.038, 0],
            [0.042, 0.01],
            [0.042, 0.17],
            [0.038, 0.184],
            [0.019, 0.205],
            [0.015, 0.22],
            [0.015, 0.26],
            [0.012, 0.26],
            [0.012, 0.21],
            [0.038, 0.17],
            [0.038, 0.01],
            [0, 0.01],
          ]);
          k.cyl("cap", p.accent, 0.018, 0.026, [0, 0, 0.26]);
        } else
          k.turned("goblet", "glassClear", [
            [0, 0],
            [0.039, 0],
            [0.04, 0.003],
            [0.012, 0.007],
            [0.004, 0.015],
            [0.004, 0.092],
            [0.011, 0.1],
            [0.036, 0.111],
            [0.046, 0.138],
            [0.047, 0.166],
            [0.038, 0.205],
            [0.036, 0.205],
            [0.045, 0.164],
            [0.044, 0.14],
            [0.033, 0.114],
            [0, 0.102],
          ]);
      },
    ),
  ),
  ...["phone", "laptop"].map((id) =>
    prop(
      id,
      id === "phone" ? "Triple camera smartphone" : "Ultrabook laptop",
      ["electronics", id],
      (k, p) => {
        if (id === "phone") {
          k.box(
            "chassis",
            "titanium",
            [0.078, 0.011, 0.158],
            [0, 0, 0.079],
            0.004,
          );
          k.box(
            "screen",
            "emissiveScreen",
            [0.073, 0.002, 0.152],
            [0, -0.0055, 0.079],
            0.001,
          );
          k.box(
            "speaker",
            p.trim,
            [0.022, 0.002, 0.006],
            [0, -0.006, 0.149],
            0.001,
          );
          for (const [x, z] of [
            [-0.022, 0.14],
            [-0.022, 0.115],
            [0, 0.128],
          ]) {
            k.cyl(
              "lens_mount",
              p.trim,
              0.011,
              0.004,
              [x, 0.006, z],
              [90, 0, 0],
            );
            k.cyl(
              "lens",
              "glassTinted",
              0.008,
              0.002,
              [x, 0.008, z],
              [90, 0, 0],
            );
          }
        } else {
          k.box(
            "base",
            "anodizedAluminum",
            [0.34, 0.236, 0.016],
            [0, 0, 0.008],
            0.006,
          );
          k.box(
            "trackpad",
            "brushedMetal",
            [0.128, 0.081, 0.002],
            [0, -0.064, 0.016],
          );
          for (let y = 0; y < 6; y++)
            for (let x = 0; x < 14; x++)
              k.box(
                "key",
                p.trim,
                [0.019, 0.016, 0.003],
                [(x - 6.5) * 0.022, y * 0.019, 0.017],
                0.001,
              );
          k.box(
            "lid",
            p.trim,
            [0.34, 0.009, 0.224],
            [0, 0.14, 0.122],
            0.004,
            [-14, 0, 0],
          );
          k.box(
            "screen",
            "emissiveScreen",
            [0.329, 0.002, 0.205],
            [0, 0.135, 0.122],
            0.001,
            [-14, 0, 0],
          );
        }
      },
    ),
  ),
  prop("toolbox", "Mechanic's toolbox", ["tool", "tool chest"], (k, p) => {
    for (const s of [-1, 1]) {
      k.box("handle_support", p.trim, [0.026, 0.04, 0.07], [s * 0.1, 0, 0.295]);
      k.box(
        "latch",
        "chrome",
        [0.053, 0.018, 0.077],
        [s * 0.165, -0.138, 0.185],
        0.007,
      );
      k.cyl("hinge", p.trim, 0.012, 0.114, [s * 0.15, 0.134, 0.18], [0, 90, 0]);
    }
    k.box("case", "clearcoatRed", [0.54, 0.275, 0.185], [0, 0, 0.0925], 0.018);
    k.box("seal", "rubber", [0.54, 0.274, 0.009], [0, 0, 0.185]);
    k.box("lid", "clearcoatRed", [0.54, 0.275, 0.085], [0, 0, 0.231], 0.024);
    k.cyl("handle", "rubber", 0.021, 0.226, [0, 0, 0.33], [0, 90, 0]);
  }),
  prop(
    "compact_street_lamp",
    "Lantern street light",
    ["lamppost", "streetlight"],
    (k, p) => {
      k.turned("post", p.trim, [
        [0, 0],
        [0.24, 0],
        [0.24, 0.08],
        [0.19, 0.09],
        [0.15, 0.56],
        [0.079, 0.72],
        [0.054, 3],
        [0.26, 3.16],
        [0, 3.16],
      ]);
      k.cyl("light", "emissiveWarm", 0.121, 0.48, [0, 0, 3.39]);
      k.rod("lantern", "glassClear", [0, 0, 3.13], [0, 0, 3.69], 0.21, 0.29);
      for (let i = 0; i < 6; i++) {
        const x = Math.cos((i * Math.PI) / 3),
          y = Math.sin((i * Math.PI) / 3);
        k.rod(
          "frame",
          p.trim,
          [x * 0.21, y * 0.21, 3.13],
          [x * 0.29, y * 0.29, 3.69],
          0.014,
        );
      }
      k.turned("cap", p.trim, [
        [0, 3.65],
        [0.36, 3.65],
        [0.36, 3.68],
        [0.11, 3.84],
        [0, 3.87],
      ]);
      k.ball("finial", p.accent, [0.07, 0.07, 0.09], [0, 0, 3.9]);
    },
  ),
  prop(
    "compact_bench",
    "Slatted park bench",
    ["park bench", "outdoor seat"],
    (k, p) => {
      for (const s of [-1, 1]) {
        for (const t of [-1, 1])
          k.box(
            "foot",
            p.trim,
            [0.06, 0.06, 0.43],
            [0.74 * s, 0.195 * t, 0.215],
          );
        k.box("rail", p.trim, [0.074, 0.53, 0.068], [s * 0.74, 0, 0.397]);
        k.rod(
          "support",
          p.trim,
          [s * 0.74, 0.2, 0.39],
          [s * 0.74, 0.32, 0.919],
          0.031,
        );
        k.rod(
          "arm",
          p.trim,
          [s * 0.74, -0.21, 0.43],
          [s * 0.74, -0.21, 0.66],
          0.024,
        );
        k.box(
          "rest",
          "woodTeak",
          [0.084, 0.51, 0.052],
          [s * 0.74, 0.023, 0.675],
        );
      }
      for (let i = 0; i < p.density; i++)
        k.box(
          "slat",
          "woodTeak",
          [1.83, 0.45 / p.density, 0.044],
          [0, ((i + 0.5) * 0.5) / p.density - 0.25, 0.45],
        );
      for (let i = 0; i < 4; i++)
        k.box(
          "back",
          "woodTeak",
          [1.83, 0.043, 0.083],
          [0, 0.19 + 0.022 * i, 0.567 + 0.1 * i],
          0.009,
          [-13, 0, 0],
        );
    },
  ),
];
