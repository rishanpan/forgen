import { asset, type Kit } from "./kit";
import {
  loftShell,
  loftRaw,
  fbm3,
  type Vec2,
  move,
  rot,
  scale,
} from "./polish";
function jet(k: Kit, x = 0, y = 0, z = 0, bank = 0) {
  const offset = rot(0, bank, 0) + move(x, y, z);
  const body = loftShell(
    [
      [-7.3, 1.21, -0.64, 0.61],
      [-6.4, 1.53, -0.84, 0.76],
      [-3.8, 1.69, -0.89, 0.97],
      [0, 1.48, -0.736, 0.86],
      [1.6, 1.21, -0.66, 0.74],
      [2.66, 0.812, -0.575, 0.745],
      [4.7, 0.63, -0.51, 0.524],
      [5.9, 0.446, -0.43, 0.304],
      [7.52, 0.019, -0.16, -0.11],
    ].map(([pos, halfWidth, bottom, top]) => ({
      pos,
      halfWidth,
      bottom,
      top,
      expTop: 0.75,
      expBottom: 0.54,
    })),
    k.n,
    "y",
    { smoothAngle: 56 },
  );
  const add = (name: string, m: Parameters<Kit["part"]>[1], expr: string) =>
    k.part(name, m, expr + offset);
  add("fuselage", "mattePaintGray", body);
  const bubble = (sx: number, sy: number, sz: number) =>
    "sphere(1,segs=" + k.n * 2 + ",rings=" + k.n + ")" + scale(sx, sy, sz);
  add("canopy", "glassSmoke", bubble(0.72, 2.28, 0.88) + move(0, 2.74, 0.543));
  add(
    "radome",
    "darkSteel",
    bubble(0.33, 0.936, 0.246) + move(0, 6.22, -0.067),
  );
  for (const s of [-1, 1]) {
    const wing = (pts: number[][], width: number, z: number) =>
      loftShell(
        pts.map(([u, w, b, t]) => ({
          pos: s * u * width,
          halfWidth: w,
          bottom: b,
          top: t,
          expTop: 0.4,
          expBottom: 0.56,
        })),
        Math.max(12, k.n),
        "x",
        { smoothAngle: 43 },
      ) +
      rot(90, 0, 0) +
      move(0, 0, z);
    add(
      "swept_wing",
      "mattePaintGray",
      wing(
        [
          [0.65, 0.26, -1.94, 4.9],
          [1.75, 0.153, -0.41, 4.92],
          [5.69, 0.071, 3.4, 4.89],
          [5.89, 0.041, 3.72, 4.63],
        ],
        1,
        0.02,
      ),
    );
    add(
      "tailplane",
      "titanium",
      wing(
        [
          [0.703, 0.14, 4.62, 7.02],
          [3.61, 0.047, 6.56, 7.59],
        ],
        1,
        0.17,
      ),
    );
    const fin = loftRaw(
      [
        {
          pos: 0,
          profile: [
            [-0.09, -1.6],
            [0.09, -1.6],
            [0.062, 1.81],
            [-0.062, 1.81],
          ],
        },
        {
          pos: 2.85,
          profile: [
            [-0.056, -2.12],
            [0.056, -2.12],
            [0.032, -0.81],
            [-0.032, -0.81],
          ],
        },
      ],
      "z",
      { count: 8 },
    );
    add(
      "vertical_stabilizer",
      "darkSteel",
      fin + rot(0, s * 19, 0) + move(1.05 * s, -5.1, 0.21),
    );
    add(
      "intake_lip",
      "titanium",
      bubble(0.57, 1.48, 0.478) + move(s * 1.12, 0.71, -0.394),
    );
    add(
      "intake",
      "anodizedBlack",
      bubble(0.488, 0.238, 0.36) + move(s * 1.12, 1.84, -0.394),
    );
    add(
      "engine",
      "darkSteel",
      "cone(0.667,0.544,1.55,segs=" +
        k.n +
        ") | smooth(45) | rot(90,0,0)" +
        move(0.665 * s, -6.847, 0),
    );
    add(
      "nozzle",
      "emissiveAfterburner",
      "cyl(0.458,0.076,segs=" + k.n + ",axis=y)" + move(0.665 * s, -7.62, 0),
    );
    for (let j = 0; j < k.p.density; j++)
      add(
        "turbine",
        "titanium",
        "box(0.074,0.15,0.032)" +
          move(0, 0, 0.506) +
          rot(0, (j * 360) / k.p.density, 0) +
          move(0.665 * s, -7.586, 0),
      );
    add(
      "navigation",
      s < 0 ? "emissiveRed" : "emissiveGreen",
      bubble(0.09, 0.28, 0.068) + move(5.81 * s, -4.18, 0.019),
    );
  }
}
const craft = asset.bind(null, "aircraft_boats");
export const aircraftBoatsVariants = [
  craft(
    "compact_fighter_jet",
    "Twin engine fighter jet",
    ["jet", "fighter", "aircraft", "plane"],
    (k) => jet(k),
  ),
  craft(
    "compact_speedboat",
    "Offshore speedboat",
    ["boat", "motorboat"],
    (k) => {
      const rows = [
        [-3, 1.12, 0.14, 0.974],
        [-2.7, 1.24, 0.04, 1.08],
        [-1, 1.23, 0, 1.092],
        [1, 1.15, 0.086, 1.17],
        [2.65, 0.49, 0.49, 1.27],
        [3.46, 0.046, 1.19, 1.34],
      ];
      k.part(
        "hull",
        "clearcoatBlue",
        loftShell(
          rows.map(([pos, halfWidth, bottom, top]) => ({
            pos,
            halfWidth,
            bottom,
            top,
            expTop: 0.25,
            expBottom: 1.23,
          })),
          k.n,
          "y",
        ),
      );
      k.part(
        "foredeck",
        "plasticGlossWhite",
        loftShell(
          rows.map(([pos, halfWidth, , top]) => ({
            pos,
            halfWidth,
            bottom: top - 0.119,
            top: top + 0.036,
            expTop: 0.37,
          })),
          k.n,
          "y",
        ),
      );
      k.box(
        "windscreen",
        "glassTinted",
        [2, 0.062, 0.568],
        [0, 0.416, 1.34],
        0.022,
        [30, 0, 0],
      );
      for (const s of [-1, 1]) {
        k.ball(
          "seat",
          "leatherTan",
          [0.382, 0.36, 0.176],
          [0.54 * s, -0.75, 1.186],
        );
        k.ball(
          "back",
          "leatherTan",
          [0.382, 0.169, 0.412],
          [0.54 * s, -1.016, 1.39],
        );
        k.box(
          "outboard",
          "anodizedBlack",
          [0.622, 0.63, 1.06],
          [0.54 * s, -3.12, 0.83],
          0.165,
        );
        k.rod("rail", "chrome", [s, 0, 1.101], [s * 0.32, 2.85, 1.26], 0.03);
      }
    },
  ),
  craft("bike", "City bicycle", ["bike", "bicycle", "cycle"], (k, p) => {
    for (const s of [-1, 1]) {
      const x = 0.57 * s;
      k.ring("tyre", "rubber", 0.326, 0.029, [x, 0, 0.355], [90, 0, 0]);
      k.ring("rim", "chrome", 0.301, 0.012, [x, 0, 0.355], [90, 0, 0]);
      k.cyl("hub", p.trim, 0.048, 0.17, [x, 0, 0.355], [90, 0, 0]);
      for (let i = 0; i < p.density * 3; i++) {
        const a = (i * 2 * Math.PI) / (p.density * 3);
        k.rod(
          "spoke",
          "chrome",
          [x, 0, 0.355],
          [x + 0.304 * Math.cos(a), 0, 0.355 + 0.304 * Math.sin(a)],
          0.003,
        );
      }
      k.rod("stay", p.trim, [x, s * 0.07, 0.355], [-0.035, 0, 0.325], 0.019);
      k.rod(
        "frame",
        "clearcoatRed",
        [x, 0, 0.355],
        [s * 0.292, 0, 0.846],
        0.024,
      );
      k.rod(
        "tube",
        "clearcoatRed",
        [-0.035, 0, 0.325],
        [s * 0.292, 0, 0.846],
        0.027,
      );
    }
    k.rod(
      "crossbar",
      "clearcoatRed",
      [-0.292, 0, 0.826],
      [0.292, 0, 0.826],
      0.023,
    );
    k.rod("stem", "chrome", [0.292, 0, 0.826], [0.23, 0, 1], 0.024);
    k.cyl("bars", p.trim, 0.025, 0.55, [0.23, 0, 1], [90, 0, 0]);
    k.ball("saddle", "leatherTan", [0.154, 0.084, 0.053], [-0.283, 0, 0.87]);
  }),
  craft(
    "canyon_flight",
    "Two fighter jets through a river canyon at sunset",
    [
      "jets canyon",
      "jets through a canyon",
      "fighter jets",
      "canyon at sunset",
      "jets in a canyon",
    ],
    (k, p) => {
      const worldXform =
        scale(
          p.size * p.widthScale,
          p.size * p.depthScale,
          p.size * p.heightScale,
        ) +
        rot(0, 0, p.yaw) +
        move(p.x, p.y, p.z);
      const addBundled = (name: string, expr: string) => {
        k.sb.part("bundled_" + name, expr + worldXform, { autoMat: false });
      };

      // Two prominent realistic CC0 fighter jets banking dynamically through the upper gorge
      const jetPlacements: [number, number, number, number, number, number][] = [
        [-5.5, -10, 17.5, 5, -24, 8],
        [7.5, 13, 21.5, 7, 26, -10],
      ];
      for (const [idx, [jx, jy, jz, pitch, bank, yaw]] of jetPlacements.entries()) {
        const jScale = 1.55;
        addBundled(
          "fighter_jet_" + idx,
          'load("forgen_fighter_jet.glb")' +
            scale(jScale, jScale, jScale) +
            rot(pitch, bank, yaw) +
            move(jx, jy, jz),
        );
        for (const side of [-1, 1]) {
          k.part(
            "afterburner_" + idx + "_" + (side > 0 ? "r" : "l"),
            "emissiveAmber",
            "cone(0.58,0.06,3.8,segs=16) | rot(90,0,0)" +
              move(side * 1.25, -12.6, -0.15) +
              rot(pitch, bank, yaw) +
              move(jx, jy, jz),
          );
        }
      }

      // River water surface + sandy riverbed floor
      k.box("river_water", "water", [88, 108, 1.4], [0, 0, -0.7], 0.05);

      // Continuous sculpted red-sandstone canyon walls lofted longitudinally along Y
      // with S-curve river meander, sedimentary strata terraces, gullies and talus aprons
      const slices = 18 + k.q * 8;
      const canyonLen = 104;
      const meanderAt = (y: number) =>
        5.2 * Math.sin((y / canyonLen) * Math.PI * 1.85 + p.seed * 0.17) +
        2.1 * Math.cos((y / canyonLen) * Math.PI * 3.1);

      for (const s of [-1, 1]) {
        const sideTag = s < 0 ? "west" : "east";
        const rows = Array.from({ length: slices }, (_, i) => {
          const u = i / (slices - 1);
          const y = -canyonLen / 2 + u * canyonLen;
          const m = meanderAt(y);
          const gully = fbm3(s * 1.7, y * 0.048, 0.5, 4, p.seed + (s > 0 ? 19 : 3));
          const rimH = 26 + 11 * Math.max(0, 0.5 + 0.5 * gully) + 3.5 * Math.sin(u * Math.PI);
          const innerEdge = m + s * (16.5 + 4.8 * gully);
          const outerEdge = s * 46;
          // Closed cross-section in XZ plane: inner talus -> terraced sandstone cliffs -> rim -> outer plateau -> base
          const pts: Vec2[] = [];
          const steps = 11;
          for (let j = 0; j <= steps; j++) {
            const t = j / steps; // 0 = river talus, 1 = canyon rim
            // Sedimentary strata ledges via stepped cosine + fBm erosion
            const strata = 0.85 * Math.sin(t * Math.PI * 7.5 + gully * 2.1);
            const erosion = 2.6 * fbm3(t * 2.4, y * 0.065, s * 3.1, 3, p.seed + 71);
            // Concave talus at bottom (t < 0.25), steep stepped cliff wall (0.25..0.88), rounded rim
            const retreat = t < 0.25
              ? t * 18.0
              : 4.5 + Math.pow((t - 0.25) / 0.75, 1.35) * 14.0 + strata + erosion;
            const x = innerEdge + s * retreat;
            const z = -1.6 + t * rimH + (t > 0.15 && t < 0.9 ? 0.55 * Math.sin(t * Math.PI * 8) : 0);
            pts.push([x, z]);
          }
          // Rim plateau to outer edge and down to solid base
          pts.push([outerEdge, rimH * 0.94 + 2.0 * gully]);
          pts.push([outerEdge, -1.6]);
          if (s < 0) pts.reverse();
          return { pos: y, profile: pts };
        });
        k.part(
          "canyon_wall_" + sideTag,
          s < 0 ? "terracotta" : "brick",
          loftRaw(rows, "y", { smoothAngle: 28 }),
        );

        // Photoscanned Poly Haven CC0 talus boulders along the waterline
        const boulderCount = k.q === 0 ? 2 : 3;
        for (let b = 0; b < boulderCount; b++) {
          const u = (b + 0.45) / boulderCount;
          const by = -42 + u * 84;
          const bx = meanderAt(by) + s * (17.5 + 2.5 * k.rand());
          const bFile =
            b % 2 === 0
              ? "forgen_rock_namaqualand_boulder_02.glb"
              : "forgen_rock_boulder_01.glb";
          const bs = 2.4 + 1.8 * k.rand();
          addBundled(
            "canyon_talus_" + sideTag + "_" + b,
            'load("' +
              bFile +
              '")' +
              scale(bs, bs * (0.85 + 0.3 * k.rand()), bs * (0.75 + 0.35 * k.rand())) +
              rot(0, 0, k.rand() * 360) +
              move(bx, by, -0.9),
          );
        }
      }
    },
  ),
];
