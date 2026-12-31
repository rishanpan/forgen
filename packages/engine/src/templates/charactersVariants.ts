import { asset } from "./kit";
import { ellipsoid, subsurf } from "./polish";
const character = asset.bind(null, "characters");
export const charactersVariants = [
  ...["creature", "dragon", "bear", "humanoid"].map((id) =>
    character(
      id,
      {
        creature: "Meadow fox",
        dragon: "Little forest dragon",
        bear: "Honey bear",
        humanoid: "Stylized explorer",
      }[id]!,
      [id, id === "humanoid" ? "character" : id === "creature" ? "fox" : id],
      (k, p) => {
        const human = id === "humanoid",
          dragon = id === "dragon",
          bear = id === "bear";
        const fur = human ? "skinWarm" : dragon ? "scaleHide" : "furWarm",
          cloth = human ? "fabricSage" : fur;
        const voxel = [0.1, 0.075, 0.054, 0.042, 0.035][k.q];
        const oval = (a: number, b: number, c: number, z: number) =>
          ellipsoid(a, b, c, 14, 10, { at: [0, 0, z] });
        k.part(
          "torso",
          cloth,
          oval(0.49, 0.41, 0.58, 0.8) +
            " | smooth_add(" +
            oval(0.38, 0.354, 0.52, 1.19) +
            ",0.15,voxel_size=" +
            voxel +
            ") | smooth(70)",
        );
        k.ball("head", fur, [0.647, 0.54, 0.566], [0, 0, 1.94]);
        k.ball(
          "face",
          human ? fur : "fabricLinen",
          [0.32, 0.173, 0.196],
          [0, -0.425, 1.76],
        );
        k.ball(
          "nose",
          human ? "skinMedium" : "leatherBlack",
          [0.099, 0.058, 0.061],
          [0, -0.592, 1.825],
        );
        k.ring("scarf", "fabricBurgundy", 0.352, 0.09, [0, 0, 1.428]);
        k.ball("brooch", p.accent, [0.085, 0.042, 0.088], [0.2, -0.36, 1.407]);
        for (const s of [-1, 1]) {
          k.ball(
            "boot",
            human ? "leather" : fur,
            [0.238, 0.326, 0.255],
            [s * 0.236, -0.086, 0.255],
          );
          k.ball(
            "arm",
            cloth,
            [0.158, 0.2, 0.389],
            [s * 0.435, 0, 1.019],
            [0, -s * 19, 0],
          );
          k.ball("paw", fur, [0.165, 0.19, 0.169], [s * 0.527, -0.026, 0.735]);
          k.ball(
            "eye",
            "eyeIris",
            [0.09, 0.069, 0.118],
            [s * 0.263, -0.48, 1.997],
          );
          k.ball(
            "pupil",
            "plasticGlossBlack",
            [0.066, 0.049, 0.091],
            [s * 0.263, -0.518, 2],
          );
          k.ball(
            "catchlight",
            "eyeWhite",
            [0.021, 0.015, 0.023],
            [s * 0.263 - 0.023, -0.56, 2.045],
          );
          if (human || bear) {
            const e = bear ? 0.208 : 0.1;
            k.ball(
              "ear",
              fur,
              [e, 0.109, e * 1.23],
              [s * (bear ? 0.461 : 0.62), 0.01, bear ? 2.316 : 1.94],
            );
            if (bear)
              k.ball(
                "inner_ear",
                "leatherTan",
                [0.124, 0.05, 0.146],
                [s * 0.461, -0.061, 2.34],
              );
          } else {
            const ear = (r: number, h: number, y: number) =>
              "cone(" +
              r +
              ",0.038," +
              h +
              ",segs=" +
              k.n +
              ")" +
              subsurf(k.q >= 3 ? 2 : 1) +
              " | rot(0," +
              s * 18 +
              ",0) | move(" +
              s * 0.403 +
              "," +
              y +
              ",2.421) | smooth(60)";
            k.part("ear", dragon ? "clawHorn" : fur, ear(0.225, 0.685, 0));
            if (!dragon)
              k.part("inner_ear", "leatherTan", ear(0.144, 0.466, -0.081));
          }
          if (dragon)
            k.ball(
              "wing",
              "foliage",
              [0.278, 0.128, 0.504],
              [s * 0.594, 0.282, 1.19],
              [0, s * 34, 0],
            );
        }
        if (human) {
          k.ball("hair", "hairBrown", [0.663, 0.549, 0.321], [0, 0.022, 2.246]);
          for (let i = 0; i < p.density; i++)
            k.ball(
              "curl",
              "hairBrown",
              [0.134, 0.097, 0.178],
              [
                0.95 * ((i + 0.5) / p.density - 0.5),
                -0.416 + 0.07 * Math.cos(i),
                2.316,
              ],
              [0, 22, 0],
            );
        } else {
          k.ball(
            "tail",
            fur,
            [0.216, 0.46, 0.204],
            [0.34, 0.46, 0.53],
            [22, 0, -40],
          );
          k.ball(
            "tail_tip",
            "fabricLinen",
            [0.162, 0.25, 0.163],
            [0.602, 0.763, 0.728],
            [36, 0, -40],
          );
        }
      },
    ),
  ),
];
