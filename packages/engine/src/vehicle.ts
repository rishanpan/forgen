import type { ScultaObservation } from "sculta-3d";
import type { Detail } from "../../shared/src/detail";

const finishes: Record<string, string> = {
  red: "0.82,0.028,0.018",
  blue: "0.045,0.24,0.63",
  gold: "0.98,0.48,0.045",
  silver: "0.54,0.61,0.68",
  black: "0.025,0.029,0.038",
  white: "0.91,0.92,0.93",
  green: "0.04,0.38,0.25",
};
const tuple = (...xs: number[]) =>
  "(" + xs.map((x) => +x.toFixed(7)).join(",") + ")";
const move = (...xs: number[]) => " | move" + tuple(...xs);
const panel = (a: number, b: number, c: number) => "box" + tuple(a, b, c);
function material(
  name: string,
  color: string,
  metal = 0,
  rough = 0.4,
  extra = "",
) {
  return ` | mat("${name}",color=(${color}),metallic=${metal},roughness=${rough}${extra})`;
}
const tyre = material("rubber", "0.032,0.036,0.043", 0, 0.81),
  trim = material("carbon", "0.052,0.063,0.08", 0.38, 0.32),
  seam = material("panel_seam", "0.018,0.02,0.025", 0.15, 0.55),
  alloy = material("forged", "0.65,0.68,0.73", 0.84, 0.23),
  chrome = material("chrome", "0.82,0.84,0.87", 0.96, 0.12),
  brake = material("ceramic", "0.28,0.31,0.35", 0.67, 0.48);

// Cross sections are rounded rectangles on the YZ plane, lofted along +X.
// Each station gives longitudinal position, half-width, floor and crown.
function shell(stations: number[][], count: number) {
  const power = (t: number) => Math.sign(t) * Math.pow(Math.abs(t), 0.59);
  const rows = stations.map(([x, w, b, t]) => {
    const profile = Array.from({ length: count }, (_, j) => {
      const a = (j * Math.PI * 2) / count;
      return tuple(
        -(b + t) / 2 + ((t - b) / 2) * power(Math.cos(a)),
        w * power(Math.sin(a)),
      );
    });
    return "(" + x + ",[" + profile.join(",") + "])";
  });
  return "loft([" + rows.join(",") + "]) | rot(0,90,0)";
}
// Bounded style controls share the original chassis and contact validator.
export const coachwork = {
  overhang: [2.55, 2.3, 2.8],
  noseHeight: [1.47, 1.41, 1.62],
  deck: [0.96, 0.94, 1],
  belt: [2.39, 2.35, 2.48],
  noseWidth: [0.67, 0.62, 0.74],
  tailWidth: [0.84, 0.8, 0.88],
  waist: [0.946, 0.94, 0.96],
  shoulder: [1.018, 1.006, 1.033],
  archGap: [0.047, 0.039, 0.063],
  wheelWidth: [2.48, 2.42, 2.52],
  roofRise: [1.19, 1.13, 1.29],
  roofWidth: [0.651, 0.61, 0.68],
  rake: [0.324, 0.299, 0.345],
  tint: [0.51, 0.4, 0.77],
  metallic: [0.6, 0.15, 0.84],
  roughness: [0.176, 0.11, 0.28],
  spokes: [10, 5, 14],
  spokeWidth: [0.069, 0.06, 0.091],
  rotor: [0.589, 0.53, 0.62],
  lugCount: [5, 4, 7],
  grilleWidth: [1.08, 0.94, 1.16],
  grilleHeight: [0.52, 0.46, 0.57],
  slats: [5, 3, 6],
  headSize: [0.272, 0.244, 0.3],
  tailSize: [0.181, 0.159, 0.193],
  exhaustSize: [0.136, 0.115, 0.152],
  aero: [1, 0, 1],
  wipers: [1, 0, 1],
  handles: [1, 0, 1],
  hoodVent: [1, 0, 1],
  gap: [0.004, 0.003, 0.005],
  treadBlocks: [46, 32, 60],
  mirrorSize: [0.39, 0.36, 0.416],
  spoilerWidth: [1.72, 1.55, 1.9],
  spoilerHeight: [0.404, 0.383, 0.427],
  splitterWidth: [1.66, 1.48, 1.78],
  splitterDepth: [0.46, 0.4, 0.55],
  seatWidth: [1.08, 0.95, 1.17],
  intake: [1, 0, 1],
  exhaustCount: [4, 2, 4],
};
type Tuning = Record<keyof typeof coachwork, number>;
function refine(rows: number[][], steps: number) {
  return rows.flatMap((p, i) => {
    if (i === rows.length - 1) return [p];
    const q = rows[i + 1],
      a = rows[Math.max(i - 1, 0)],
      b = rows[Math.min(i + 2, rows.length - 1)];
    return Array.from({ length: steps }, (_, k) =>
      p.map((v, j) => {
        const t = k / steps,
          w = q[j];
        if (!j) return v + t * (w - v);
        const u =
          v +
          0.5 *
            t *
            (w -
              a[j] +
              t *
                (2 * a[j] -
                  5 * v +
                  4 * w -
                  b[j] +
                  t * (3 * (v - w) + b[j] - a[j])));
        return Math.max(Math.min(v, w), Math.min(Math.max(v, w), u));
      }),
    );
  });
}
export function vehicle(
  args: string,
  scalar: (name: string) => number,
  level: Detail,
) {
  const v = {
    wheelbase: 2.72,
    track: 1.65,
    ride: 0.125,
    radius: 0.35,
    spoiler: 1,
    procedural: 0,
  };
  const tune = Object.fromEntries(
    Object.entries(coachwork).map(([k, [v]]) => [k, v]),
  ) as Tuning;
  let style = "sport",
    color = "red";
  for (const arg of args.split(",").filter(Boolean)) {
    const [key, value, ...rest] = arg.split("=").map((s) => s.trim());
    if (!value || rest.length) throw Error("Expected named vehicle arguments");
    if (key === "style") style = value.replace(/^"(\w+)"$/, "$1");
    else if (key === "color") color = value.replace(/^"(\w+)"$/, "$1");
    else if (Object.hasOwn(v, key)) v[key as keyof typeof v] = scalar(value);
    else if (Object.hasOwn(coachwork, key)) {
      const k = key as keyof Tuning;
      const [, lo, hi] = coachwork[k];
      tune[k] = Math.max(lo, Math.min(hi, scalar(value)));
    } else throw Error("Unknown vehicle control " + key);
  }
  if (
    ![
      "sport",
      "gt",
      "roadster",
      "truck",
      "mid",
      "front",
      "sedan",
      "suv",
      "pickup",
      "coupe",
      "mini",
      "hatchback",
    ].includes(style) ||
    !Object.hasOwn(finishes, color)
  )
    throw Error("Unknown body or paint");
  const { wheelbase: b, track: t, ride: h, radius: r } = v,
    truck = style === "truck" || style === "pickup",
    suv = style === "suv",
    sedan = style === "sedan",
    tall = truck || suv,
    front = style === "front";
    const cabBack = style === "front" || style === "gt";
  if (
    b < 1 ||
    b > 8 ||
    r < b * 0.095 ||
    r > b * 0.17 ||
    t < 3.5 * r ||
    t > b * 0.85 ||
    h <= 0 ||
    h > r * 0.8 ||
    v.spoiler < 0 ||
    v.spoiler > 1
  )
    throw Error("Incompatible wheelbase, tire, track or ride height in metres");
  const paintRgb = finishes[color].split(",").map(Number) as [number, number, number];
  if (v.procedural < 0.5) {
    const asset = truck
      ? { file: "forgen_hd_car_pickup.glb", baseL: 5.269, baseW: 2.065, baseH: 2.158 }
      : sedan
        ? { file: "forgen_hd_car_sedan.glb", baseL: 4.733, baseW: 1.918, baseH: 1.286 }
        : suv
          ? { file: "forgen_hd_car_suv.glb", baseL: 4.997, baseW: 2.316, baseH: 2.461 }
          : style === "coupe"
            ? { file: "forgen_hd_car_coupe.glb", baseL: 4.523, baseW: 1.884, baseH: 1.289 }
            : style === "mini"
              ? { file: "forgen_hd_car_mini.glb", baseL: 3.848, baseW: 1.726, baseH: 1.36 }
              : style === "hatchback"
                ? { file: "forgen_hd_car_hatchback.glb", baseL: 4.018, baseW: 1.922, baseH: 1.474 }
                : { file: "forgen_car_coupe.glb", baseL: 4.46, baseW: 2.602, baseH: 1.176 };
    const targetL = asset.baseL * (b / 2.72);
    const targetW = (sedan ? 1.88 : tall ? 1.96 : 2.06) * (t / 1.65);
    const targetH = asset.baseH * (0.75 + 0.25 * (r / 0.35) + (h - 0.125) * 0.4);
    const sx = targetL / asset.baseL;
    const sy = targetW / asset.baseW;
    const sz = targetH / asset.baseH;
    const lines = [
      'bundled_vehicle = load("' +
        asset.file +
        '") | scale' +
        tuple(sx, sy, sz) +
        ' | group("vehicle/frame")',
    ];
    return {
      lines,
      parents: new Map<string, string>(),
      L: targetL * 0.5,
      w: targetW * 0.5,
      roof: targetH,
      r,
      bundled: true,
      paintRgb,
    };
  }
  const d =
    level === "draft" ? 1 : level === "standard" ? 2 : level === "high" ? 3 : 4;
  // C6 front-engine coupe has a noticeably wider, lower, planted stance
  const w = t / 2 + (front ? 0.56 : 0.45) * r,
    L =
      b * 0.5 +
      (truck ? 2.14 : style === "roadster" ? 2.31 : front ? 2.52 : tune.overhang) *
        r,
    top = r * (tall ? 3.22 : sedan ? 2.65 : front ? 2.26 : tune.belt),
    nose = r * (tall ? 2.91 : sedan ? 2.06 : front ? 1.24 : tune.noseHeight);
  // "enamel" triggers KHR_materials_clearcoat + metallic flake in finish.ts
  const paint = material(
    "enamel",
    front && color === "red" ? "0.78,0.022,0.015" : finishes[color],
    front ? Math.min(0.56, tune.metallic) : tune.metallic,
    front ? Math.min(0.135, tune.roughness) : tune.roughness,
  );
  const lines: string[] = [],
    parents = new Map<string, string>();
  let group = "frame";
  function add(name: string, s: string, mat: string, parent = "body") {
    lines.push(name + " = " + s + mat + ' | group("vehicle/' + group + '")');
    if (name !== "body") parents.set(name, parent);
  }
  const round = (x: number) => " | bevel(all," + x + "," + d + ")";
  const cyl = (rad: number, len: number) =>
    "cyl(" + [rad, len] + ",segs=" + d * 24 + ",axis=y)";
  const axle = b / 2;

  // Sculpted body stations: for front (C6), tapered Kammback rear, wide rear haunches,
  // coke-bottle waist, muscular front fenders, and long low pointed nose.
  const rawStations = front
    ? [
        [-L, 0.78 * w, h + 0.34 * r, top * 0.99],
        [-L + 0.18 * r, 0.88 * w, h + 0.16 * r, top * 1.02],
        [-axle - 0.55 * r, 0.99 * w, h + 0.03 * r, top * 1.03],
        [-axle, 1.035 * w, h, top * 1.055],
        [-axle + 0.88 * r, 0.975 * w, h, top * 0.995],
        [-0.14 * b, 0.915 * w, h, top * 0.91],
        [0.12 * b, 0.922 * w, h, top * 0.915],
        [axle - 0.92 * r, 0.98 * w, h, top * 0.965],
        [axle, 1.015 * w, h, top * 1.025],
        [axle + 0.55 * r, 0.985 * w, h + 0.015 * r, top * 0.94],
        [L - 1.18 * r, 0.955 * w, h + 0.02 * r, nose + (top - nose) * 0.62],
        [L - 0.68 * r, 0.885 * w, h + 0.032 * r, nose + (top - nose) * 0.34],
        [L - 0.28 * r, 0.76 * w, h + 0.055 * r, nose + (top - nose) * 0.14],
        [L, 0.58 * w, h + 0.11 * r, nose],
      ]
    : [
        [-L, tune.tailWidth * w, h + 0.23 * r, top * tune.deck],
        [-L + 0.23 * r, 0.93 * w, h + 0.07 * r, top * 0.98],
        [-axle - 0.5 * r, w, h, top],
        [-axle, w, h, top * tune.shoulder],
        [-axle + 0.92 * r, 0.975 * w, h, top * 0.98],
        [-0.08 * b, tune.waist * w, h, top * 0.89],
        [0.17 * b, 0.947 * w, h, top * 0.9],
        [axle - 0.9 * r, 0.99 * w, h, top * 0.96],
        [axle, w, h, top * tune.shoulder],
        [axle + 0.48 * r, 0.99 * w, h, top * 0.94],
        [L - 1.13 * r, w * 0.98, h, nose + (top - nose) * 0.64],
        [L - 0.6 * r, w * 0.93, h + 0.028 * r, nose + (top - nose) * 0.28],
        [L - 0.24 * r, w * 0.84, h + 0.046 * r, nose + (top - nose) * 0.117],
        [L, w * tune.noseWidth, h + 0.08 * r, nose],
      ];

  const stations = refine(
    rawStations.sort((a, b) => a[0] - b[0]),
    d,
  );
  const surface = (x: number) => {
    const j = Math.min(
      stations.length - 1,
      Math.max(
        1,
        stations.findIndex((row) => row[0] >= x),
      ),
    );
    const a = stations[j - 1],
      b = stations[j];
    return a.map((v, i) => v + ((b[i] - v) * (x - a[0])) / (b[0] - a[0]));
  };
  const power = (a: number) =>
    Math.sign(a) * Math.abs(a) ** (front ? 0.465 : 0.438);
  const bodyProfile = (row: number[], j: number) => {
    const [x, width, base, high] = row,
      angle = (j / (d * 12)) * Math.PI * 2;
    const y = power(Math.sin(angle)),
      u = -power(Math.cos(angle));
    const fender = Math.exp(-((Math.abs(x) - axle) ** 2) / (r * r * (front ? 2.2 : 2.64)));
    // Subtle central hood power-bulge on C6 front-engine coupe
    const hoodDome =
      front && x > 0.04 * b && x < L - 0.45 * r
        ? 0.095 *
          r *
          Math.exp(-((x - (axle - 0.25 * r)) ** 2) / (r * r * 3.8)) *
          Math.exp(-(y * y) * 9) *
          Math.max(0, u)
        : 0;
    const dip =
      (tall ? 0 : (front ? 0.35 : 0.31) * r * fender) *
        (1 - y * y) *
        Math.max(0, u) -
      hoodDome;
    // Slight tumblehome on upper flanks for sleeker C6 shoulder line
    const flankTaper = front && u > 0.2 ? 1 - 0.045 * (u - 0.2) : 1;
    return tuple(
      -((base + high) / 2 + (u * (high - base)) / 2 - dip),
      width * y * flankTaper,
    );
  };
  let body =
    "loft([" +
    stations
      .map(
        (row) =>
          "(" +
          row[0] +
          ",[" +
          Array.from({ length: d * 12 }, (_, j) => bodyProfile(row, j)).join(
            ",",
          ) +
          "])",
      )
      .join(",") +
    "]) | rot(0,90,0)";

  for (const x of [-axle, axle])
    for (const side of [-1, 1])
      body +=
        " | cut(" +
        cyl(r * (1 + (front ? 0.042 : tune.archGap)), (front ? 1.72 : 1.52) * r) +
        move(x, (side * t) / 2, r) +
        ")";
  add("body", body + " | smooth(" + (front ? 42 : 38) + ")", paint);
  add(
    "undertray",
    panel(L * 1.88, t - 1.68 * r, r * 0.36) +
      round(0.05 * r) +
      move(0, 0, h + 0.12 * r),
    trim,
  );
  for (const [end, x] of [
    ["rear", -axle],
    ["front", axle],
  ] as const) {
    add(end + "_axle", cyl(0.17 * r, t + 0.25 * r) + move(x, 0, r), brake);
    for (const s of [-1, 1]) {
      const prefix = end + (s === 1 ? "_left" : "_right");
      group = "wheels/" + prefix;
      const part = (
        id: string,
        shape: string,
        finish: string,
        parent: string,
        offset = 0,
      ) =>
        add(
          prefix + "_" + id,
          shape + move(x, s * (t / 2 + r * offset), r),
          finish,
          parent === "axle" ? end + "_axle" : prefix + "_" + parent,
        );
      const ring = (rad: number, minor: number) =>
        "torus(" +
        [r * rad, r * minor] +
        ",segs=" +
        24 * d +
        ",rings=" +
        12 * d +
        ") | rot(90,0,0) | smooth(60)";
      part("hub", cyl(0.218 * r, 0.76 * r) + round(0.024 * r), alloy, "axle");
      part(
        "disc",
        cyl(tune.rotor * r, 0.09 * r) + round(0.014 * r),
        brake,
        "hub",
        0.075,
      );
      part(
        "caliper",
        panel(0.25 * r, 0.16 * r, 0.39 * r) +
          round(0.045 * r) +
          move(-0.46 * r, 0, 0.12 * r),
        material("caliper", front ? "0.86,0.06,0.03" : "0.95,0.25,0.02", 0.35),
        "disc",
        0.13,
      );
      const spoke = front
        ? // Classic C6 5-split-spoke wheel
          "union([" +
          panel(0.62 * r, 0.105 * r, 0.056 * r) +
          round(0.018 * r) +
          move(0.415 * r, 0, 0.055 * r) +
          "," +
          panel(0.62 * r, 0.105 * r, 0.056 * r) +
          round(0.018 * r) +
          move(0.415 * r, 0, -0.055 * r) +
          "]) | radial(5,0,axis=y)"
        : panel(0.61 * r, 0.112 * r, tune.spokeWidth * r) +
          round(0.025 * r) +
          move(0.416 * r, 0, 0) +
          " | radial(" +
          (truck ? 6 : Math.round(tune.spokes)) +
          ",0,axis=y)";
      part("spokes", spoke, alloy, "hub", 0.266);
      part(
        "rim",
        "pipe(" +
          (front ? [0.778 * r, 0.682 * r, 0.65 * r] : [0.768 * r, 0.673 * r, 0.64 * r]) +
          ",segs=" +
          d * 24 +
          ") | rot(90,0,0) | smooth(30)",
        alloy,
        "spokes",
      );
      part(
        "tire",
        ring(0.857, 0.143) +
          " | scale(1," +
          (front && end === "rear" ? Math.min(2.52, tune.wheelWidth * 1.04) : tune.wheelWidth) +
          ",1)",
        tyre,
        "rim",
      );
      if (d >= 2) part("lip", front ? ring(0.72, 0.046) : ring(0.715, 0.048), front ? chrome : alloy, "rim", 0.299);
      if (d >= 3) {
        part(
          "blocks",
          panel(0.071 * r, 0.34 * r, 0.029 * r) +
            " | rot(0,0,22)" +
            move(0, 0, 0.984 * r) +
            " | radial(" +
            Math.round(tune.treadBlocks) +
            ",0,axis=y)",
          tyre,
          "tire",
        );
        part("sidewall", ring(0.841, 0.019), tyre, "tire", 0.346);
        for (const k of [-1, 1])
          part("tread" + (k + 1), ring(0.966, 0.018), tyre, "tire", k * 0.185);
        part(
          "lugs",
          "cyl(" +
            [r * 0.036, r * 0.072] +
            ",axis=y,segs=" +
            d * 6 +
            ")" +
            move(0.145 * r, 0, 0) +
            " | radial(" +
            Math.round(tune.lugCount) +
            ",0,axis=y)",
          front ? chrome : trim,
          "hub",
          0.383,
        );
      }
    }
  }
  group = "cabin";
  // Low, sleek C6 fastback greenhouse positioned rearward for long-hood proportion
  const roof =
    top +
    (tall
      ? 1.99
      : sedan
        ? 1.45
        : style === "roadster"
          ? 0.84
          : front
            ? 1.06
            : tune.roofRise) *
      r;
  const shift = front ? -0.155 : cabBack ? -0.119 : truck ? 0.068 : sedan || suv ? -0.043 : 0;
  const pos = (u: number) => b * (u + shift);
  const rear = truck
    ? -0.19
    : suv
      ? -0.508
      : sedan
        ? -0.397
        : front
          ? -0.405
          : -0.351;
  const finishGlass = material(
    "smoke",
    front ? "0.08,0.12,0.17" : "0.14,0.21,0.28",
    front ? 0.12 : 0.1,
    front ? 0.075 : 0.115,
    ",alpha=" + (front ? 0.62 : tune.tint),
  );
  const glassRows = refine(
    front
      ? [
          // C6 wraparound bubble-fastback rear hatch glass sweeping smoothly into rear deck
          [pos(rear), 0.56 * w, top * 0.82, top * 1.005],
          [pos(rear + 0.095), 0.65 * w, top * 0.82, top + (roof - top) * 0.56],
          [pos(-0.22), 0.715 * w, top * 0.825, roof * 0.965],
          [pos(-0.11), 0.745 * w, top * 0.83, roof * 0.996],
          [pos(0.025), 0.74 * w, top * 0.83, roof * 0.992],
          [pos(0.1), 0.725 * w, top * 0.83, roof * 0.955],
          [pos(0.225), 0.71 * w, top * 0.835, top + (roof - top) * 0.44],
          [pos(0.345), 0.695 * w, top * 0.84, top * 0.955],
        ]
      : [
          [pos(rear), 0.68 * w, top * 0.785, top * 0.99],
          [
            pos(truck ? -0.182 : suv ? -0.49 : rear + 0.085),
            0.772 * w,
            top * 0.786,
            roof * (tall ? 0.957 : 0.87),
          ],
          [
            pos(suv ? -0.4 : truck ? -0.164 : -0.16),
            0.8 * w,
            top * 0.8,
            roof * 0.982,
          ],
          [pos(-0.078), 0.81 * w, top * 0.8, roof],
          [pos(0.045), 0.8 * w, top * 0.803, roof * 0.994],
          [pos(0.105), 0.78 * w, top * 0.806, roof * (tall ? 0.975 : 0.957)],
          [pos(0.224), 0.765 * w, top * 0.81, top + (roof - top) * 0.48],
          [pos(tune.rake), 0.748 * w, top * 0.82, top * 0.946],
        ],
    d,
  );
  add("canopy", shell(glassRows, 12 * d) + " | smooth(" + (front ? 58 : 53) + ")", finishGlass);
  const roofStart = suv ? -0.46 : truck ? -0.187 : front ? -0.155 : -0.204;
  if (style !== "roadster")
    add(
      "roof",
      shell(
        refine(
          front
            ? [
                // C6 targa roof panel + rear halo hoop blended smoothly into fastback glass
                [pos(roofStart), w * 0.58, roof - 0.18 * r, roof - 0.025 * r],
                [pos(roofStart + 0.045), w * 0.635, roof - 0.13 * r, roof + 0.008 * r],
                [pos(-0.04), w * 0.64, roof - 0.12 * r, roof + 0.015 * r],
                [pos(0.055), w * 0.625, roof - 0.13 * r, roof + 0.006 * r],
                [pos(0.108), w * 0.585, roof - 0.17 * r, roof - 0.06 * r],
              ]
            : [
                [pos(roofStart), w * 0.58, roof - 0.34 * r, roof - 0.034 * r],
                [
                  pos(roofStart + 0.048),
                  w * tune.roofWidth,
                  roof - 0.19 * r,
                  roof + 0.022 * r,
                ],
                [
                  pos(-0.055),
                  w * tune.roofWidth,
                  roof - 0.158 * r,
                  roof + 0.055 * r,
                ],
                [pos(0.057), w * tune.roofWidth, roof - 0.18 * r, roof + 0.033 * r],
                [pos(0.105), w * 0.61, roof - 0.221 * r, roof - 0.083 * r],
              ],
          d,
        ),
        d * 8,
      ) + " | smooth(" + (front ? 52 : 50) + ")",
      paint,
      "canopy",
    );
  // C6 targa B-pillar halo seam
  if (front && d >= 2) {
    add(
      "targa_seam",
      panel(0.012 * r, w * 1.18, 0.055 * r) +
        move(pos(-0.095), 0, roof + 0.012 * r),
      seam,
      "roof",
    );
  }
  const lens = material(
    "lens",
    front ? "0.78,0.86,0.93" : "0.57,0.72,0.86",
    front ? 0.18 : 0.23,
    front ? 0.06 : 0.13,
    ",alpha=" + (front ? 0.38 : 0.54),
  );
  const led = material(
    "daylight",
    front ? "0.86,0.95,1" : "0.77,0.92,1",
    front ? 0.18 : 0.15,
    front ? 0.12 : 0.16,
    front ? ",emissive=(0.82,0.96,1)" : ",emissive=(0.73,0.94,1)",
  );
  const amber = material(
    "amber_marker",
    "0.95,0.48,0.03",
    0.15,
    0.18,
    ",emissive=(0.88,0.42,0.02)",
  );
  const tail = material(
    "tail",
    front ? "0.68,0.012,0.008" : "0.55,0.012,0.008",
    front ? 0.22 : 0.25,
    front ? 0.14 : 0.16,
    front ? ",emissive=(0.95,0.012,0.005)" : ",emissive=(0.85,0.009,0)",
  );
  const oval = (a: number, b: number, c: number) =>
    "sphere(1,segs=" +
    d * 12 +
    ",rings=" +
    d * 6 +
    ") | scale" +
    tuple(a, b, c) +
    " | smooth(60)";
  const post = (a: number[], b: number[], rr: number) => {
    const [x, y, z] = b.map((v, j) => v - a[j]);
    return (
      "cyl(" +
      [rr, Math.hypot(x, y, z) + rr, "segs=" + d * 8] +
      ") | rot" +
      tuple(
        0,
        (Math.atan2(Math.hypot(x, y), z) * 180) / Math.PI,
        (Math.atan2(y, x) * 180) / Math.PI,
      ) +
      move(...b.map((v, j) => (a[j] + v) / 2))
    );
  };
  for (const side of [-1, 1]) {
    const id = side > 0 ? "left" : "right",
      y = side * w;
    add(
      id + "_seat",
      panel(0.54 * r, tune.seatWidth * r, (front ? 1.35 : 1.52) * r) +
        round(0.21 * r) +
        " | rot(0," + (front ? -14 : -12) + ",0)" +
        move(pos(-0.042), y * (front ? 0.36 : 0.377), top * (front ? 0.99 : 1.035)),
      material("leather", front ? "0.08,0.08,0.09" : "0.186,0.115,0.083"),
    );
    add(
      id + "_headrest",
      (front ? oval(0.23 * r, 0.39 * r, 0.28 * r) : oval(0.25 * r, 0.424 * r, 0.315 * r)) +
        move(pos(front ? -0.068 : -0.062), y * (front ? 0.36 : 0.377), top + (front ? 0.49 : 0.576) * r),
      trim,
      id + "_seat",
    );
    add(
      id + "_stalk",
      post(
        [pos(0.198), y * (front ? 0.72 : 0.77), top * (front ? 0.85 : 0.82)],
        [pos(0.198), y * (front ? 0.88 : 0.923), top * (front ? 1.01 : 1.035)],
        (front ? 0.052 : 0.06) * r,
      ),
      front ? paint : trim,
    );
    add(
      id + "_mirror",
      oval((front ? 0.24 : 0.25) * r, tune.mirrorSize * w * (front ? 0.42 : 0.5), (front ? 0.138 : 0.156) * r) +
        move(pos(0.198), y * (front ? 0.89 : 0.928), top * (front ? 1.01 : 1.035)),
      paint,
      id + "_stalk",
    );
    add(
      id + "_mirror_glass",
      panel((front ? 0.03 : 0.032) * r, (front ? 0.22 : 0.26) * w, (front ? 0.165 : 0.189) * r) +
        move(pos(0.198) - (front ? 0.175 : 0.189) * r, y * (front ? 0.886 : 0.924), top * (front ? 1.014 : 1.04)),
      alloy,
      id + "_mirror",
    );
    if (style !== "roadster") {
      add(
        id + "_pillar",
        post(
          [pos(front ? 0.325 : 0.307), y * (front ? 0.675 : 0.716), top * (front ? 0.91 : 0.901)],
          [pos(front ? 0.095 : 0.081), y * (front ? 0.575 : 0.613), roof - (front ? 0.072 : 0.075) * r],
          (front ? 0.058 : 0.087) * r,
        ),
        front ? trim : paint,
        "canopy",
      );
      if (front) {
        // C6 blacked-out B-pillar targa halo post (keeps bubble-fastback rear glass clean)
        add(
          id + "_sail",
          post(
            [pos(-0.145), y * 0.705, top * 0.905],
            [pos(-0.115), y * 0.585, roof - 0.08 * r],
            0.095 * r,
          ),
          trim,
          "canopy",
        );
      } else {
        add(
          id + "_sail",
          post(
            [pos(rear), y * 0.65, top * 0.914],
            [pos(roofStart + 0.034), y * 0.584, roof - 0.19 * r],
            0.194 * r,
          ),
          paint,
          "canopy",
        );
      }
    }
    if (d > 1) {
      if (tune.wipers > 0.5)
        add(
          id + "_wiper",
          post(
            [pos(front ? 0.265 : 0.25), 0, top * (front ? 0.985 : 0.99)],
            [pos(front ? 0.272 : 0.256), y * (front ? 0.61 : 0.651), top * (front ? 0.955 : 0.952)],
            (front ? 0.019 : 0.022) * r,
          ),
          trim,
          "canopy",
        );
      if (tune.handles > 0.5 && !front)
        add(
          id + "_handle",
          oval(0.21 * r, 0.082 * r, 0.042 * r) +
            move(-0.174 * b, y * 0.936, top * 0.726),
          alloy,
        );
      if (tune.intake > 0.5) {
        if (front) {
          // Iconic C6 front-fender side-cove vent directly behind the front wheel arch
          const coveX = axle - 1.18 * r;
          const coveW = surface(coveX)[1];
          add(
            id + "_cove_vent",
            shell(
              [
                [coveX - 0.85 * r, 0.036 * w, -0.14 * r, 0.09 * r],
                [coveX - 0.28 * r, 0.062 * w, -0.24 * r, 0.26 * r],
                [coveX + 0.06 * r, 0.072 * w, -0.28 * r, 0.34 * r],
              ],
              d * 6,
            ) + move(0, side * coveW * 0.935, top * 0.56),
            trim,
          );
          add(
            id + "_cove_blade",
            panel(0.52 * r, 0.038 * w, 0.042 * r) +
              round(0.012 * r) +
              " | rot(0,-8,0)" +
              move(coveX - 0.22 * r, side * coveW * 0.962, top * 0.57),
            paint,
            id + "_cove_vent",
          );
        } else {
          add(
            id + "_scoop",
            shell(
              [
                [-0.31 * b, 0.105 * w, -0.34 * r, 0.34 * r],
                [-0.244 * b, 0.094 * w, -0.3 * r, 0.35 * r],
                [-0.117 * b, 0.064 * w, -0.25 * r, -0.16 * r],
              ],
              d * 6,
            ) + move(0, y * 0.891, top * 0.54),
            trim,
          );
        }
      }
      // Crisp automotive door & hood panel gaps
      const doorXs = front ? [-0.24 * b, 0.16 * b] : [-0.203 * b, 0.205 * b];
      for (const [j, x] of doorXs.entries()) {
        const width = surface(x)[1];
        add(
          id + "_door_gap" + j,
          panel(tune.gap, (front ? 0.075 : 0.107) * w, (front ? 1.02 : 1.08) * r) +
            move(x, side * width * (front ? 0.955 : 0.947), top * (front ? 0.56 : 0.555)),
          front ? seam : trim,
        );
      }

      add(
        id + "_sill",
        panel(0.58 * b, (front ? 0.135 : 0.162) * w, (front ? 0.105 : 0.128) * r) +
          round((front ? 0.03 : 0.035) * r) +
          move(0, y * (front ? 0.875 : 0.862), h + (front ? 0.105 : 0.117) * r),
        trim,
      );
    }

    // Headlights: C6 exposed fixed swept teardrop headlights with body-colored inner bezel
    if (front) {
      const lampX = L - 0.84 * r,
        lampY = y * 0.655,
        lampZ = surface(lampX)[3] - 0.135 * r;
      add(
        id + "_lamp_housing",
        oval(0.92 * r, tune.headSize * r * 1.32, 0.125 * r) +
          " | rot" +
          tuple(0, 17, -side * 16) +
          move(lampX, lampY, lampZ),
        paint,
      );
      add(
        id + "_lamp_bezel",
        oval(0.84 * r, tune.headSize * r * 1.18, 0.095 * r) +
          " | rot" +
          tuple(0, 17, -side * 16) +
          move(lampX + 0.02 * r, lampY, lampZ + 0.028 * r),
        trim,
        id + "_lamp_housing",
      );
      add(
        id + "_lens",
        oval(0.82 * r, tune.headSize * r * 1.15, 0.095 * r) +
          " | rot" +
          tuple(0, 17, -side * 16) +
          move(lampX + 0.025 * r, lampY, lampZ + 0.052 * r),
        lens,
        id + "_lamp_housing",
      );
      // Twin round HID projector bulbs + amber outer turn marker inside clear lens
      for (const k of [-1, 1]) {
        const xx = lampX + k * 0.24 * r,
          yy = lampY - side * k * 0.075 * r,
          zz = lampZ + 0.058 * r - k * 0.068 * r;
        add(
          id + "_diode" + (1 + k),
          oval(0.175 * r, 0.172 * r, 0.105 * r) + move(xx, yy, zz),
          led,
          id + "_lens",
        );
      }
      add(
        id + "_marker",
        oval(0.11 * r, 0.09 * r, 0.06 * r) +
          move(lampX - 0.14 * r, lampY + side * 0.15 * r, lampZ + 0.052 * r),
        amber,
        id + "_lens",
      );
    } else {
      const lampX = L - 0.66 * r,
        lampY = y * 0.705,
        lampZ = surface(lampX)[3] - 0.109 * r;
      const tilt = tall ? 11 : 24;
      add(
        id + "_lamp_housing",
        oval(0.852 * r, tune.headSize * r * 1.42, 0.16 * r) +
          " | rot" +
          tuple(0, tilt, -side * 22) +
          move(lampX, lampY, lampZ),
        trim,
      );
      add(
        id + "_lens",
        oval(0.739 * r, tune.headSize * r * 1.268, 0.124 * r) +
          " | rot" +
          tuple(0, tilt, -side * 22) +
          move(lampX, lampY, lampZ + 0.089 * r),
        lens,
        id + "_lamp_housing",
      );
      for (const k of [-1, 1]) {
        const xx = lampX + k * 0.215 * r,
          yy = lampY - side * k * 0.101 * r,
          zz = lampZ + 0.113 * r - k * 0.084 * r;
        add(
          id + "_diode" + (1 + k),
          oval(0.179 * r, 0.177 * r, 0.119 * r) + move(xx, yy, zz),
          led,
          id + "_lens",
        );
      }
    }

    // Taillights & Exhausts: C6 quad round taillights with bezels + quad center-grouped exhausts
    for (const k of [-1, 1]) {
      const ty = front ? y * (0.525 + k * 0.125) : y * (0.55 + k * 0.123);
      const tz = front ? top * 0.785 : top * 0.719;
      if (front) {
        add(
          id + "_tail_ring" + (k + 1),
          "pipe(" +
            [tune.tailSize * r * 1.12, tune.tailSize * r * 0.88, 0.18 * r] +
            ",segs=" +
            d * 14 +
            ") | rot(0,90,0)" +
            move(-L + 0.065 * r, ty, tz),
          trim,
        );
      }
      add(
        id + "_tail" + (k + 1),
        "cyl(" +
          [tune.tailSize * r * (front ? 0.94 : 1), (front ? 0.22 : 0.23) * r, "axis=x,segs=" + d * (front ? 14 : 12)] +
          ")" +
          move(-L + 0.056 * r, ty, tz),
        tail,
      );
      if (k < 0 || tune.exhaustCount >= 3) {
        const exY = front
          ? side * r * (0.245 + k * 0.118)
          : side * r * (0.427 + k * 0.179);
        add(
          id + "_exhaust" + (1 + k),
          "pipe(" +
            [r * (front ? 0.118 : tune.exhaustSize), r * (front ? 0.088 : 0.103), r * 0.64] +
            ",segs=" +
            d * 16 +
            ") | rot(0,90,0)" +
            move(-L + r * (front ? 0.22 : 0.21), exY, h + (front ? 0.42 : 0.438) * r),
          front ? chrome : alloy,
        );
      }
    }
  }
  if (d > 1) {
    add(
      "steering",
      "torus(" +
        [(front ? 0.41 : 0.434) * r, (front ? 0.048 : 0.05) * r, "segs=" + d * 16, "rings=" + d * 4] +
        ") | rot(0,65,0)" +
        move(pos(0.133), w * (front ? 0.355 : 0.372), top * (front ? 0.98 : 1.018)),
      trim,
    );
    if (tune.hoodVent > 0.5 && !tall && !front) {
      const xx = axle - 0.31 * r,
        zz = surface(xx)[3] - 0.276 * r;
      add(
        "hood_vent",
        oval(0.42 * r, 0.429 * w, 0.084 * r) + move(xx, 0, zz),
        trim,
      );
    }
  }
  group = "aero";
  if (front) {
    // Wide, low C6 smiling lower front air-dam grille + flanking fog-lamp/brake-duct recesses
    add(
      "grille",
      panel(0.36 * r, 1.06 * w, 0.34 * r) +
        round(0.095 * r) +
        move(L - 0.12 * r, 0, h + 0.36 * r),
      trim,
    );
    for (const side of [-1, 1]) {
      const id = side > 0 ? "left" : "right";
      add(
        id + "_fog_duct",
        panel(0.26 * r, 0.26 * w, 0.18 * r) +
          round(0.045 * r) +
          move(L - 0.24 * r, side * w * 0.61, h + 0.37 * r),
        trim,
      );
    }
    // Recessed rear license-plate cove between inner quad taillights
    add(
      "plate_cove",
      panel(0.16 * r, 0.42 * w, 0.32 * r) +
        round(0.03 * r) +
        move(-L + 0.06 * r, 0, top * 0.72),
      trim,
    );
    // Lower black C6 rear valence / diffuser framing the quad center exhausts
    add(
      "diffuser",
      panel(0.95 * r, w * 1.42, 0.36 * r) +
        round(0.05 * r) +
        move(-L + 0.4 * r, 0, h + 0.32 * r),
      trim,
    );
  } else {
    add(
      "grille",
      panel(0.32 * r, tune.grilleWidth * w, tune.grilleHeight * r) +
        round(0.113 * r) +
        move(L - 0.135 * r, 0, h + 0.62 * r),
      trim,
    );
    add(
      "diffuser",
      panel(0.99 * r, w * 1.34, 0.29 * r) +
        round(0.04 * r) +
        move(-L + 0.42 * r, 0, h + 0.218 * r),
      trim,
    );
  }
  if (tune.aero > 0.5)
    add(
      "splitter",
      panel(
        (front ? 0.38 : tune.splitterDepth) * r,
        (front ? 1.52 : tune.splitterWidth) * w,
        (front ? 0.072 : 0.096) * r,
      ) +
        round((front ? 0.022 : 0.027) * r) +
        move(L - (front ? 0.26 : 0.157) * r, 0, h + (front ? 0.105 : 0.112) * r),
      trim,
    );
  if (d >= 2) {
    add(
      "slats",
      panel((front ? 0.08 : 0.09) * r, (front ? 1.0 : 0.98) * w, (front ? 0.026 : 0.032) * r) +
        " | array(" +
        (front ? 4 : Math.round(tune.slats)) +
        ",(0,0," +
        (front ? 0.068 : 0.076) * r +
        "))" +
        move(L + (front ? 0.045 : 0.013) * r, 0, h + (front ? 0.25 : 0.458) * r),
      brake,
      "grille",
    );
    add(
      "dash",
      panel(0.58 * r, w * (front ? 1.18 : 1.29), (front ? 0.48 : 0.53) * r) +
        round((front ? 0.11 : 0.12) * r) +
        move(pos(0.212), 0, top * (front ? 0.91 : 0.92)),
      trim,
    );
  }
  if (v.spoiler > 0.5) {
    if (front) {
      // Sleek integrated C6 body-colored rear ducktail lip spoiler (no tall black sticks)
      add(
        "spoiler",
        panel(0.32 * r, 1.46 * w, 0.115 * r) +
          round(0.036 * r) +
          " | rot(0,-14,0)" +
          move(-L + 0.21 * r, 0, top * 1.01),
        paint,
      );
    } else {
      for (const s of [-1, 1])
        add(
          s > 0 ? "port_post" : "starboard_post",
          panel(0.14 * r, 0.089 * r, 0.78 * r) +
            move(-L + 0.47 * r, s * w * 0.531, top + 0.063 * r),
          trim,
        );
      add(
        "spoiler",
        panel(0.58 * r, tune.spoilerWidth * w, 0.105 * r) +
          round(0.038 * r) +
          move(-L + 0.47 * r, 0, top + tune.spoilerHeight * r),
        trim,
        "port_post",
      );
    }
  }
  if (truck)
    add(
      "bed_liner",
      panel(0.462 * b, 1.54 * w, 0.39 * r) +
        round(0.12 * r) +
        move(-0.405 * b, 0, top * 0.966),
      trim,
    );
  return { lines, parents, L, w, roof, r, bundled: false, paintRgb };
}
export type Car = ReturnType<typeof vehicle>;
export function verifyCar(car: Car, parts: ScultaObservation["parts"]) {
  const { L, w, roof, r } = car;
  if (car.bundled) {
    if (!parts.bundled_vehicle) throw Error("Missing vehicle component");
    return "";
  }
  if (!parts.body || [...car.parents.keys()].some((k) => !parts[k]))
    throw Error("Missing vehicle component");
  const assertions: string[] = [];
  for (const [id, p] of Object.entries(parts)) {
    if (
      p.bbox_min[0] < -L - 0.25 * r ||
      p.bbox_max[0] > L + 0.25 * r ||
      p.bbox_min[1] < -w * 1.15 ||
      p.bbox_max[1] > w * 1.15 ||
      p.bbox_min[2] < -0.003 * r ||
      p.bbox_max[2] > roof + 0.12 * r
    )
      throw Error("Outside vehicle envelope: " + id);
    if (id !== "body")
      assertions.push(
        "assert clearance(" +
          id +
          "," +
          (car.parents.get(id) ?? "body") +
          ") <= " +
          r * 0.0001 +
          ', "Detached ' +
          id +
          '"',
      );
  }
  return assertions.join("\n");
}
