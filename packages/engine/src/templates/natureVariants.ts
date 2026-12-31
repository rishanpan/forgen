import { asset, type Kit } from "./kit";
import { loftRaw, fbm3, scale, rot, move, type Vec2 } from "./polish";
import type { MaterialKey } from "./materials";
const tau = Math.PI * 2;
function crown(k: Kit, pine: boolean, birch = false) {
  const { p, rand } = k,
    bark = birch ? "barkBirch" : "bark",
    h = pine ? 5 : 3.45;
  k.rod("trunk", bark, [0, 0, 0], [0, 0, h], 0.205, 0.042);
  for (let j = 0; j < p.density; j++) {
    const a = j * 2.4,
      x = Math.cos(a),
      y = Math.sin(a);
    k.rod("root", bark, [x * 0.46, y * 0.46, 0.032], [0, 0, 0.38], 0.032, 0.16);
  }
  const count = p.density + 3 * k.q;
  for (let i = 0; i < count; i++) {
    const t = i / count,
      a = i * 2.4 + rand() * 0.22,
      z = h * (0.24 + t * 0.71),
      r = pine ? 1.48 * (1 - 0.85 * t) : 1.34 * Math.sqrt(1 - t * t),
      x = r * Math.cos(a),
      y = r * Math.sin(a);
    k.rod(
      "bough",
      bark,
      [0, 0, z],
      [x, y, z + (pine ? 0.07 : 0.85)],
      0.082 * (1 - t * 0.7),
      0.027,
    );
    if (pine) {
      const s = r * 0.69;
      for (let j = 0; j < 3; j++) {
        const u = 0.45 + j * 0.23;
        const foliage = j === 0 ? "foliageDark" : "foliagePine";
        k.part(
          "needles",
          foliage,
          "icosphere(1,subdiv=" +
            (1 + Math.floor(k.q / 2)) +
            ') | deform("noise",amount=.33,scale=4,seed=' +
            (1 + i + j) +
            ")" +
            scale(s * 0.59, s * 0.33, s * 0.21) +
            rot(0, -12, (a * 180) / Math.PI + j * 17 - 17) +
            move(x * u, y * u, z + 0.05 + j * 0.018),
        );
        for (let l = 0; l < k.q * 2; l++) {
          const angle = a + (l % 2 ? 1 : -1) * (0.31 + l * 0.12);
          k.part(
            "sprig",
            l % 3 ? "foliagePine" : "foliageDark",
            "cone(.132,.005,.79,segs=" +
              (5 + k.q) +
              ")" +
              scale(s, s * 0.54, s) +
              rot(0, 95 - l * 4, (angle * 180) / Math.PI) +
              move(
                x * u + 0.31 * s * Math.cos(angle),
                y * u + 0.31 * s * Math.sin(angle),
                z + 0.06,
              ),
          );
        }
      }
    } else {
      const m: MaterialKey = birch
        ? "foliageAutumn"
        : i % 3
          ? "foliage"
          : "foliageDark";
      k.ball(
        "canopy",
        m,
        [0.73, 0.64, 0.84],
        [x, y, z + 0.83],
        [0, 18, i * 57],
      );
      for (let j = 0; j < k.q * 2; j++) {
        const b = j * 2.4;
        k.ball(
          "leaf_cluster",
          m,
          [0.32, 0.28, 0.37],
          [
            x + 0.56 * Math.cos(b),
            y + 0.49 * Math.sin(b),
            z + 0.45 + 0.75 * rand(),
          ],
          undefined,
          Math.round(k.n * 0.47),
        );
      }
    }
  }
  if (pine)
    k.rod(
      "tip",
      "foliagePine",
      [0, 0, h - 0.62],
      [0, 0, h + 0.35],
      0.38,
      0.008,
    );
}
function rock(k: Kit, cliff: boolean) {
  const n = 2 * k.n,
    h = cliff ? 4 : 1;
  const rows = Array.from({ length: k.n }, (_, j) => {
    const u = j / (k.n - 1),
      z = h * u;
    const profile: Vec2[] = Array.from({ length: n }, (_, i) => {
      const a = (tau * i) / n,
        x = Math.cos(a),
        y = Math.sin(a),
        r =
          (1 -
            0.18 * u +
            0.09 * Math.sin(u * 29) +
            0.24 * fbm3(x * 2, y * 2, z, 4, k.p.seed)) *
          (cliff ? 1 : Math.sqrt(1 - (u * 0.99) ** 2));
      return [r * x + 0.21 * u, r * y * 0.78];
    });
    return { pos: z, profile };
  });
  k.part("strata", "rock", loftRaw(rows, "z", { smoothAngle: 38 }));
}
export const natureVariants = [
  asset(
    "nature",
    "tree",
    "Mountain pine",
    ["pine", "conifer", "evergreen"],
    (k) => crown(k, true),
  ),
  asset("nature", "oak_tree", "Broadleaf oak", ["oak", "deciduous"], (k) =>
    crown(k, false),
  ),
  asset("nature", "birch", "Autumn birch", ["yellow birch"], (k) =>
    crown(k, false, true),
  ),
  asset("nature", "compact_rock", "Eroded boulder", ["stone", "boulder"], (k) =>
    rock(k, false),
  ),
  asset("nature", "cliff", "Stratified cliff", ["crag"], (k) => rock(k, true)),
  asset("nature", "compact_bush", "Hedgerow shrub", ["shrub"], (k, p) => {
    for (let j = 0; j < p.density + 6; j++) {
      const a = j * 2.4,
        r = 0.55 * k.rand(),
        x = r * Math.cos(a),
        y = r * Math.sin(a),
        z = 0.75 - r * 0.72;
      k.rod("twig", "bark", [0, 0, 0], [x, y, z], 0.03, 0.01);
      k.ball(
        "foliage",
        j % 2 ? "foliageDark" : "foliage",
        [0.25, 0.23, 0.28],
        [x, y, z],
      );
    }
  }),
  ...["grass", "flowers"].map((id) =>
    asset(
      "nature",
      id,
      id === "grass" ? "Meadow grass" : "Wildflower clump",
      ["meadow", id],
      (k, p) => {
        for (let i = 0; i < p.density * 2; i++) {
          const a = i * 2.4,
            r = k.rand() * 0.18,
            x = r * Math.cos(a),
            y = r * Math.sin(a),
            z = 0.19 + k.rand() * 0.19;
          k.rod(
            "blade",
            "grass",
            [x, y, 0],
            [x + Math.cos(a) * 0.12, y + Math.sin(a) * 0.12, z],
            0.014,
            0.001,
          );
          if (id === "grass" || i % 3) continue;
          k.rod("stem", "foliage", [x, y, 0], [x, y, z + 0.13], 0.005);
          k.ball(
            "pollen",
            "petalYellow",
            [0.028, 0.028, 0.02],
            [x, y, z + 0.13],
          );
          for (let j = 0; j < 7; j++) {
            const b = (j * tau) / 7;
            k.ball(
              "petal",
              i % 2 ? "petalWhite" : "petalPurple",
              [0.037, 0.021, 0.009],
              [x + 0.032 * Math.cos(b), y + 0.032 * Math.sin(b), z + 0.13],
              [0, -13, (j * 360) / 7],
              Math.round(k.n * 0.62),
            );
          }
        }
      },
    ),
  ),
];
