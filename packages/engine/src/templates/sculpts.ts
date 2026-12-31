import { asset, type Kit } from "./kit";
import { scale, move, rot, subsurf } from "./polish";

function sculpt(name: string, k: Kit, soft = true) {
  const level =
    k.q < 1 ? "L" : k.q === 1 || (k.q === 2 && name === "granite") ? "M" : "H";
  const subdiv =
    soft && (k.q >= 3 || (name === "granite" && k.q === 2)) ? subsurf(1) : "";
  return 'sculpt("' + name + level + '")' + subdiv + " | smooth(52)";
}
function eyes(k: Kit, x: number, y: number, z: number) {
  for (const side of [-1, 1]) {
    k.ball("sclera", "eyeWhite", [0.012, 0.012, 0.012], [side * x, y, z]);
    k.ball(
      "iris",
      "eyeIris",
      [0.00595, 0.0019, 0.00595],
      [side * x, y - 0.01076, z],
    );
    k.ball(
      "pupil",
      "hairDark",
      [0.0027, 0.0007, 0.0027],
      [side * x, y - 0.0121, z],
    );
    for (let i = 0; i < k.q + 3; i++) {
      const t = i / (k.q + 2);
      k.ball(
        "eyebrow",
        "hairBrown",
        [0.006, 0.0026, 0.0018],
        [
          side * (x - 0.017 + 0.035 * t),
          y - 0.014 + 0.006 * t,
          z + 0.02 + 0.004 * Math.sin(t * 3.14),
        ],
        undefined,
        10,
      );
    }
  }
}
export const figureBases = [
  ...["man", "woman"].map((id) =>
    asset(
      "characters",
      id,
      "Clothed studio " + id,
      [
        id,
        "realistic " + id,
        id === "man" ? "human" : "female",
        "person",
        "clothed figure",
        "realistic person",
      ],
      (k, p) => {
        const f = id === "woman",
          key = f ? "f" : "m",
          ratio = f ? 1.6413 / 1.6844 : 1;
        k.part("boots", "leatherBlack", sculpt(key + "boots", k, false));
        k.part("trousers", "fabricCharcoal", sculpt(key + "pants", k, false));
        k.part(
          "jacket",
          f ? "fabricBurgundy" : "fabricNavy",
          sculpt(key + "coat", k, false),
        );
        k.part("head", "skinWarm", sculpt(key + "head", k, false));
        const z = f ? 1.53445 : 1.5737;
        eyes(k, 0.0329, f ? -0.12145 : -0.12185, z);
        k.part(
          "collar",
          "fabricCharcoal",
          "cyl(.085,.036,segs=" +
            k.n +
            ",z0=0) | smooth(43)" +
            scale(1, 0.99, 1) +
            move(0, -0.039, 1.408 * ratio),
        );
        k.part(
          "belt",
          "leather",
          "cyl(.191,.043,segs=" +
            k.n +
            ",z0=0) | smooth(43)" +
            scale(1, 0.795, 1) +
            move(0, -0.026, 0.916 * ratio),
        );
        k.box(
          "clasp",
          p.trim,
          [0.072, 0.009, 0.043],
          [0, -0.178, 0.937 * ratio],
          0.003,
        );
        if (p.decoration) {
          k.ball(
            "cap",
            "fabricCharcoal",
            [0.096, 0.113, 0.067],
            [0, -0.039, z + 0.065],
          );
          k.ball(
            "brim",
            "fabricCharcoal",
            [0.09, 0.082, 0.006],
            [0, -0.136, z + 0.044],
            [4, 0, 0],
          );
        }
      },
    ),
  ),
  asset(
    "characters",
    "portrait",
    "Sculpted human portrait",
    ["bust", "human head", "face", "portrait"],
    (k) => {
      k.part("head", "skinMedium", sculpt("portrait", k));
      eyes(k, 0.03215, -0.1247, 0.25155);
      k.cyl("plinth", "darkSteel", 0.169, 0.032, [0, 0, -0.013]);
      k.ring("rim", "brass", 0.167, 0.0025, [0, 0, -0.016]);
    },
  ),
  ...["cat", "horse"].map((id) =>
    asset(
      "characters",
      "sculpted_" + id,
      "Sculpted " + id,
      [id, "realistic " + id, id + " sculpture", "animal sculpture"],
      (k) => {
        const h = id === "cat" ? 0.44 : 1.78;
        k.part(
          id,
          id === "cat" ? "rock" : "bronze",
          sculpt(id, k) + scale(h, h, h),
        );
        k.cyl("plinth", "darkSteel", h * 0.53, h * 0.046, [0, 0, -0.022 * h]);
        k.ring("inlay", "brass", h * 0.528, h * 0.004, [0, 0, -0.026 * h]);
      },
    ),
  ),
];
export const sceneryBases = [
  asset(
    "nature",
    "scan_rock",
    "Scanned granite boulder",
    ["scanned rock", "realistic boulder", "granite rock", "photogrammetry"],
    (k) => {
      k.part("granite", "rock", sculpt("granite", k));
      for (let i = 0; i <= k.q; i++) {
        const r = 0.12 + 0.08 * k.rand(),
          a = i * 2.4;
        k.part(
          "rubble",
          "rockMossy",
          sculpt("scree", k, false) +
            scale(r, r, r) +
            rot(0, 0, i * 52) +
            move(0.74 * Math.cos(a), 0.78 * Math.sin(a), 0),
        );
      }
    },
  ),
  asset(
    "nature",
    "scan_cliff",
    "Scanned rock face",
    ["scanned cliff", "realistic cliff", "outcrop", "rock face"],
    (k) => {
      k.part("cliff", "rock", sculpt("cliff", k) + scale(4, 4, 4));
      for (let i = 0; i <= k.q; i++) {
        const r = 0.4 + 0.35 * k.rand();
        k.part(
          "fallen_stone",
          "rockMossy",
          sculpt("scree", k, false) +
            scale(r, r, r) +
            rot(0, 0, i * 43) +
            move(-2 + i, -1.5, 0),
        );
      }
    },
  ),
];
