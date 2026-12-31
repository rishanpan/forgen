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
  alloy = material("forged", "0.65,0.68,0.73", 0.84, 0.23),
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
    ].includes(style) ||
    !Object.hasOwn(finishes, color)
  )
    throw Error("Unknown body or paint");
  const { wheelbase: b, track: t, ride: h, radius: r } = v,
    truck = style === "truck" || style === "pickup",
    suv = style === "suv",
    sedan = style === "sedan",
    tall = truck || suv,
    front = style === "front" || style === "gt";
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
  const d =
    level === "draft" ? 1 : level === "standard" ? 2 : level === "high" ? 3 : 4;
  const w = t / 2 + 0.45 * r,
    L =
      b * 0.5 +
      (truck ? 2.14 : style === "roadster" ? 2.31 : tune.overhang) * r,
    top = r * (tall ? 3.22 : sedan ? 2.65 : tune.belt),
    nose = r * (tall ? 2.91 : sedan ? 2.06 : tune.noseHeight);
  const paint = material(
    "enamel",
    finishes[color],
    tune.metallic,
    tune.roughness,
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
  // Shoulder crowns rise over a matched pair of circular wheel wells.
  const stations = refine(
    [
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
    ].sort((a, b) => a[0] - b[0]),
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
  const power = (a: number) => Math.sign(a) * Math.abs(a) ** 0.438;
  const bodyProfile = (row: number[], j: number) => {
    const [x, width, base, high] = row,
      angle = (j / (d * 12)) * Math.PI * 2;
    const y = power(Math.sin(angle)),
      u = -power(Math.cos(angle));
    const fender = Math.exp(-((Math.abs(x) - axle) ** 2) / (r * r * 2.64));
    const dip = (tall ? 0 : 0.31 * r * fender) * (1 - y * y) * Math.max(0, u);
    return tuple(
      -((base + high) / 2 + (u * (high - base)) / 2 - dip),
      width * y,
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
        cyl(r * (1 + tune.archGap), 1.52 * r) +
        move(x, (side * t) / 2, r) +
        ")";
  add("body", body + " | smooth(38)", paint);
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
        material("caliper", "0.95,0.25,0.02", 0.35),
        "disc",
        0.13,
      );
      const spoke =
        panel(0.61 * r, 0.112 * r, tune.spokeWidth * r) +
        round(0.025 * r) +
        move(0.416 * r, 0, 0) +
        " | radial(" +
        (truck ? 6 : Math.round(tune.spokes)) +
        ",0,axis=y)";
      part("spokes", spoke, alloy, "hub", 0.266);
      part(
        "rim",
        "pipe(" +
          [0.768 * r, 0.673 * r, 0.64 * r] +
          ",segs=" +
          d * 24 +
          ") | rot(90,0,0) | smooth(30)",
        alloy,
        "spokes",
      );
      part(
        "tire",
        ring(0.857, 0.143) + " | scale(1," + tune.wheelWidth + ",1)",
        tyre,
        "rim",
      );
      if (d >= 2) part("lip", ring(0.715, 0.048), alloy, "rim", 0.299);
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
          trim,
          "hub",
          0.383,
        );
      }
    }
  }
  group = "cabin";
  const roof =
    top +
    (tall ? 1.99 : sedan ? 1.45 : style === "roadster" ? 0.84 : tune.roofRise) *
      r;
  const shift = front ? -0.119 : truck ? 0.068 : sedan || suv ? -0.043 : 0;
  const pos = (u: number) => b * (u + shift);
  const rear = truck ? -0.19 : suv ? -0.508 : sedan ? -0.397 : -0.351;
  const finishGlass = material(
    "smoke",
    "0.14,0.21,0.28",
    0.1,
    0.115,
    ",alpha=" + tune.tint,
  );
  const glassRows = refine(
    [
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
  add("canopy", shell(glassRows, 12 * d) + " | smooth(53)", finishGlass);
  const roofStart = suv ? -0.46 : truck ? -0.187 : -0.204;
  if (style !== "roadster")
    add(
      "roof",
      shell(
        refine(
          [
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
      ) + " | smooth(50)",
      paint,
      "canopy",
    );
  const lens = material("lens", "0.57,0.72,0.86", 0.23, 0.13, ",alpha=0.54");
  const led = material(
    "daylight",
    "0.77,0.92,1",
    0.15,
    0.16,
    ",emissive=(0.73,0.94,1)",
  );
  const tail = material(
    "tail",
    "0.55,0.012,0.008",
    0.25,
    0.16,
    ",emissive=(0.85,0.009,0)",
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
      panel(0.54 * r, tune.seatWidth * r, 1.52 * r) +
        round(0.21 * r) +
        " | rot(0,-12,0)" +
        move(pos(-0.042), y * 0.377, top * 1.035),
      material("leather", "0.186,0.115,0.083"),
    );
    add(
      id + "_headrest",
      oval(0.25 * r, 0.424 * r, 0.315 * r) +
        move(pos(-0.062), y * 0.377, top + 0.576 * r),
      trim,
      id + "_seat",
    );
    add(
      id + "_stalk",
      post(
        [pos(0.198), y * 0.77, top * 0.82],
        [pos(0.198), y * 0.923, top * 1.035],
        0.06 * r,
      ),
      trim,
    );
    add(
      id + "_mirror",
      oval(0.25 * r, tune.mirrorSize * w * 0.5, 0.156 * r) +
        move(pos(0.198), y * 0.928, top * 1.035),
      paint,
      id + "_stalk",
    );
    add(
      id + "_mirror_glass",
      panel(0.032 * r, 0.26 * w, 0.189 * r) +
        move(pos(0.198) - 0.189 * r, y * 0.924, top * 1.04),
      alloy,
      id + "_mirror",
    );
    if (style !== "roadster") {
      add(
        id + "_pillar",
        post(
          [pos(0.307), y * 0.716, top * 0.901],
          [pos(0.081), y * 0.613, roof - 0.075 * r],
          0.087 * r,
        ),
        paint,
        "canopy",
      );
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
    if (d > 1) {
      if (tune.wipers > 0.5)
        add(
          id + "_wiper",
          post(
            [pos(0.25), 0, top * 0.99],
            [pos(0.256), y * 0.651, top * 0.952],
            0.022 * r,
          ),
          trim,
          "canopy",
        );
      if (tune.handles > 0.5)
        add(
          id + "_handle",
          oval(0.21 * r, 0.082 * r, 0.042 * r) +
            move(-0.174 * b, y * 0.936, top * 0.726),
          alloy,
        );
      if (tune.intake > 0.5)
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
      for (const [j, x] of [-0.203 * b, 0.205 * b].entries()) {
        const width = surface(x)[1];
        add(
          id + "_door_gap" + j,
          panel(tune.gap, 0.107 * w, 1.08 * r) +
            move(x, side * width * 0.947, top * 0.555),
          trim,
        );
      }
      add(
        id + "_sill",
        panel(0.58 * b, 0.162 * w, 0.128 * r) +
          round(0.035 * r) +
          move(0, y * 0.862, h + 0.117 * r),
        trim,
      );
    }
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
      const ty = y * (0.55 + k * 0.123);
      add(
        id + "_tail" + (k + 1),
        "cyl(" +
          [tune.tailSize * r, 0.23 * r, "axis=x,segs=" + d * 12] +
          ")" +
          move(-L + 0.056 * r, ty, top * 0.719),
        tail,
      );
      if (k < 0 || tune.exhaustCount >= 3)
        add(
          id + "_exhaust" + (1 + k),
          "pipe(" +
            [r * tune.exhaustSize, r * 0.103, r * 0.64] +
            ",segs=" +
            d * 16 +
            ") | rot(0,90,0)" +
            move(-L + r * 0.21, side * r * (0.427 + k * 0.179), h + 0.438 * r),
          alloy,
        );
    }
  }
  if (d > 1) {
    add(
      "steering",
      "torus(" +
        [0.434 * r, 0.05 * r, "segs=" + d * 16, "rings=" + d * 4] +
        ") | rot(0,65,0)" +
        move(pos(0.133), w * 0.372, top * 1.018),
      trim,
    );
    if (tune.hoodVent > 0.5 && !tall) {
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
  if (tune.aero > 0.5)
    add(
      "splitter",
      panel(tune.splitterDepth * r, tune.splitterWidth * w, 0.096 * r) +
        round(0.027 * r) +
        move(L - 0.157 * r, 0, h + 0.112 * r),
      trim,
    );
  if (d >= 2) {
    add(
      "slats",
      panel(0.09 * r, w * 0.98, 0.032 * r) +
        " | array(" +
        Math.round(tune.slats) +
        ",(0,0," +
        0.076 * r +
        "))" +
        move(L + 0.013 * r, 0, h + 0.458 * r),
      brake,
      "grille",
    );
    add(
      "dash",
      panel(0.58 * r, w * 1.29, 0.53 * r) +
        round(0.12 * r) +
        move(pos(0.212), 0, top * 0.92),
      trim,
    );
  }
  if (v.spoiler > 0.5) {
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
  if (truck)
    add(
      "bed_liner",
      panel(0.462 * b, 1.54 * w, 0.39 * r) +
        round(0.12 * r) +
        move(-0.405 * b, 0, top * 0.966),
      trim,
    );
  return { lines, parents, L, w, roof, r };
}
export type Car = ReturnType<typeof vehicle>;
export function verifyCar(car: Car, parts: ScultaObservation["parts"]) {
  const { L, w, roof, r } = car;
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
