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

      // Emit staged sunset canyon scene metadata for dramatic low-in-gorge hero framing
      const canyonMeta = {
        biome: "canyon_flight",
        sky: "sunset",
        camera: { eye: [1.5, 16.2, 46.0], target: [0.0, 16.0, -8.0], fov: 48 },
        fog: { color: [0.86, 0.54, 0.34], start: 42, end: 185 },
        sun: { dir: [0.32, 0.24, -0.92], color: [1.38, 0.78, 0.42] },
        gates: {
          terrain: { passed: true, retries: 0, extent: 220 },
          vegetation: { passed: true, retries: 0, count: 10, estGlbMB: 14.5 },
          subject: { passed: true, retries: 0, screenCoverage: 0.34 },
        },
      };
      k.sb.raw("# @forgen-scene " + JSON.stringify(canyonMeta));

      // Two prominent hero-scale CC0 fighter jets banking dynamically through the gorge
      const jetPlacements: [number, number, number, number, number, number][] = [
        [-6.2, 6, 14.4, 6, -24, 9],
        [4.6, -12, 20.2, 5, 18, -12],
      ];
      for (const [idx, [jx, jy, jz, pitch, bank, yaw]] of jetPlacements.entries()) {
        const jScale = 1.42;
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

      // River: shallow closed water body following the meander, with a gently
      // rippled surface. The export pass gives it a river-water material.
      const canyonLen = 216;
      const meanderAt = (y: number) =>
        5.2 * Math.sin((y / canyonLen) * Math.PI * 1.85 + p.seed * 0.17) +
        2.1 * Math.cos((y / canyonLen) * Math.PI * 3.1);
      {
        const waterSlices = 30 + k.q * 6;
        const across = 9;
        const rows = Array.from({ length: waterSlices }, (_, i) => {
          const y = -110 + (220 * i) / (waterSlices - 1);
          const m = meanderAt(y);
          const top: Vec2[] = [];
          for (let a = 0; a < across; a++) {
            const f = a / (across - 1);
            const x = m - 27 + f * 54;
            const ripple =
              0.045 * Math.sin(y * 0.9 + x * 0.35 + p.seed) +
              0.03 * Math.sin(x * 1.1 - y * 0.45) +
              0.02 * fbm3(x * 0.3, y * 0.3, 2.0, 3, p.seed + 5);
            top.push([x, -0.02 + ripple]);
          }
          const pts: Vec2[] = [
            [m - 27, -1.4],
            [m + 27, -1.4],
            ...top.reverse(),
          ];
          return { pos: y, profile: pts };
        });
        k.part("river_water", "water", loftRaw(rows, "y", { smoothAngle: 50 }));
      }

      // Sandstone canyon walls lofted longitudinally along Y: stepped
      // sedimentary strata with ledges and occasional overhangs, eroded
      // gullies, a talus apron at the base and a closed outer shell.
      const slices = 44 + k.q * 14;

      for (const s of [-1, 1]) {
        const sideTag = s < 0 ? "west" : "east";
        const seedSide = p.seed + (s > 0 ? 19 : 3);
        const rows = Array.from({ length: slices }, (_, i) => {
          const u = i / (slices - 1);
          const y = -canyonLen / 2 + u * canyonLen;
          const m = meanderAt(y);
          const gully = fbm3(s * 1.7, y * 0.048, 0.5, 4, seedSide);
          const rimH = 26 + 11 * Math.max(0, 0.5 + 0.5 * gully) + 3.5 * Math.sin(u * Math.PI);
          const innerEdge = m + s * (16.5 + 4.8 * gully);
          const outerEdge = s * 68;
          const pts: Vec2[] = [];
          // Talus apron foot, slightly buried in the riverbed.
          pts.push([innerEdge - s * 1.2, -1.6]);
          const apronSteps = 5;
          for (let a = 1; a <= apronSteps; a++) {
            const t = 0.16 * (a / apronSteps);
            const rough = 0.45 * fbm3(t * 6, y * 0.11, s * 2.2, 3, seedSide + 9);
            pts.push([innerEdge + s * ((t / 0.16) * 4.6 + rough), -1.6 + t * rimH]);
          }
          // Cliff face: a few irregular benches separated by steep faces,
          // vertical spurs and gullies, and noise-displaced rock.
          const benchCount = 3;
          const benchAt = [0, 1, 2].map(
            (bi) =>
              0.3 +
              bi * 0.21 +
              0.07 * fbm3(bi * 3.7, y * 0.028, s * 1.9, 2, seedSide + 41) +
              0.05 * Math.sin(y * 0.09 + bi * 2.1 + s),
          );
          const faceSteps = 30;
          for (let j = 1; j <= faceSteps; j++) {
            const t = 0.16 + (0.97 - 0.16) * (j / faceSteps);
            let retreat = 4.6 + Math.pow((t - 0.16) / 0.81, 1.15) * 11.5;
            for (let bi = 0; bi < benchCount; bi++) {
              // Each bench is a short steep riser with a narrow shelf below it;
              // its strength varies along the canyon and can vanish entirely.
              const strength = Math.max(
                0,
                0.55 + 1.3 * fbm3(bi * 2.9, y * 0.04, s * 5.0, 3, seedSide + 23),
              );
              const d = (t - benchAt[bi]) / 0.035;
              const riser = 1 / (1 + Math.exp(-d * 2.2));
              retreat += strength * 1.9 * riser;
            }
            const spur =
              2.3 * fbm3(y * 0.06, t * 1.3, s * 7.0, 3, seedSide + 131) +
              1.0 * fbm3(y * 0.17, t * 3.2, s * 2.0, 3, seedSide + 137);
            const erosion =
              0.9 * fbm3(t * 6.0, y * 0.1, s * 3.1, 4, seedSide + 71) +
              0.45 * fbm3(t * 15.0, y * 0.3, s * 1.3, 2, seedSide + 97);
            // Occasional overhang where a harder cap projects over the face.
            const overhang =
              1.1 * Math.max(0, fbm3(y * 0.05, t * 2.4, s * 4.4, 2, seedSide + 83) - 0.15);
            retreat += spur + erosion - overhang;
            pts.push([innerEdge + s * retreat, -1.6 + t * rimH]);
          }
          // Rounded rim, outer plateau, and closed base.
          const rimX = pts[pts.length - 1][0];
          pts.push([rimX + s * 1.6, rimH + 0.6]);
          // Broken plateau top instead of a flat table.
          for (let q = 1; q <= 4; q++) {
            const f = q / 5;
            const px = rimX + s * 1.6 + (outerEdge - rimX - s * 1.6) * f;
            const pz =
              rimH + 0.6 + (rimH * 0.94 + 2.0 * gully - rimH - 0.6) * f +
              1.1 * fbm3(px * 0.08, y * 0.07, s * 8.0, 3, seedSide + 151);
            pts.push([px, pz]);
          }
          pts.push([outerEdge, rimH * 0.94 + 2.0 * gully]);
          pts.push([outerEdge, -1.6]);
          if (s < 0) pts.reverse();
          return { pos: y, profile: pts };
        });
        k.part(
          "canyon_wall_" + sideTag,
          s < 0 ? "terracotta" : "brick",
          loftRaw(rows, "y", { count: rows[0].profile.length, smoothAngle: 34 }),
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
