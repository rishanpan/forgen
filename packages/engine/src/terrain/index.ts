import { sculptReader } from "../sculpt";
import { directive } from "../templates/directives";
import { vehicle, type Car } from "../vehicle";
import { parseParameters } from "../edit";
import { grid, tiles, random, type Settings, type Grid } from "./grid";
import { quality, type Detail } from "../../../shared/src/detail";
export const defaults: Settings = {
  terraces: 0,
  cliffs: 0,
  trees: 1,
  rocks: 1,
  grass: 1,
  size: 100,
  height: 20,
  seed: 7,
  shape: "mountains",
  octaves: 6,
  lacunarity: 2,
  gain: 0.5,
  warp: 0.18,
  erosion: 0.75,
  sea: 0,
  lake: 0,
  river: 0,
  scatter: 1,
  palette: "alpine",
};
const ranges = {
  terraces: [0, 48],
  cliffs: [0, 1],
  trees: [0, 1],
  rocks: [0, 1],
  grass: [0, 1],
  size: [1, 100000],
  height: [0.01, 50000],
  seed: [0, 2147483647],
  octaves: [1, 10],
  lacunarity: [1, 3],
  gain: [0, 1],
  warp: [0, 1],
  erosion: [0, 1],
  sea: [0, 50000],
  lake: [0, 50000],
  river: [0, 1],
  scatter: [0, 1],
};
const vector = (v: number[]) =>
  "(" + v.map((x) => +x.toFixed(7)).join(",") + ")";
const water =
  ' | mat("water",color=(0.075,0.42,0.54),alpha=0.66,roughness=0.18) | group("water")';
export function scatter(p: Settings, g: Grid, level: Detail) {
  const rand = random(p.seed + 17),
    limit = Math.floor(p.scatter * quality[level].instances),
    spacing = p.size * 0.028;
  const out: {
    x: number;
    y: number;
    z: number;
    type: string;
    scale: number;
    angle: number;
  }[] = [];
  for (let a = 0; a < limit * 10 && out.length < limit; a++) {
    const i = Math.floor(rand() * g.z.length),
      [x, y, z] = g.point(i),
      s = g.slope(i);
    if (
      s > 1.4 ||
      Math.abs(x) > p.size * 0.47 ||
      Math.abs(y) > p.size * 0.47 ||
      z <= g.water[i] ||
      g.flow[i] > 6 ||
      out.some((v) => Math.hypot(v.x - x, v.y - y) < spacing)
    )
      continue;
    const type =
      s > 0.66 || z > p.height * 0.74 || rand() < 0.15
        ? "rock"
        : p.palette === "desert" || rand() < 0.22
          ? "shrub"
          : rand() < 0.7
            ? "pine"
            : "grass";
    const cover =
      type === "rock" ? p.rocks : type === "pine" ? p.trees : p.grass;
    if (cover < 1 && rand() >= cover) continue;
    out.push({
      x,
      y,
      z,
      type: type + (rand() < 0.5 ? 1 : 2),
      scale: spacing * (0.42 + rand() * 0.58),
      angle: rand() * 360,
    });
  }
  return out;
}
function vegetation(p: Settings, g: Grid, level: Detail) {
  const points = scatter(p, g, level),
    lines: string[] = [];
  for (const name of new Set(points.map((v) => v.type))) {
    const tall = name.endsWith("1");
    const [mesh, color] = name.startsWith("rock")
      ? [
          "icosphere(0.41,subdiv=1) | scale(1,0.71," +
            (tall ? 0.88 : 0.54) +
            ') | deform("noise",amount=0.052,scale=3,seed=7)',
          "0.39,0.35,0.3",
        ]
      : name.startsWith("pine")
        ? [
            "revolve([(0,-0.12),(0.07,-0.12),(0.07,0.26),(0.43,0.26),(0.21,0.7),(0.35,0.7),(0.15,1.1),(0.26,1.1),(0,1.78)],segs=8) | scale(1,1," +
              (tall ? 1.12 : 0.85) +
              ")",
            tall ? "0.08,0.26,0.16" : "0.14,0.35,0.21",
          ]
        : name.startsWith("grass")
          ? [
              'cone(0.075,0.01,0.42,segs=5,at=[(-0.17,0,0.18),(0,0.1,0.16),(0.17,0,0.2)]) | deform("shear",axis=z,factor=0.23)',
              tall ? "0.58,0.63,0.27" : "0.46,0.52,0.21",
            ]
          : [
              "icosphere(0.32,subdiv=1) | scale(1,0.9,0.73) | move(0,0,0.14)",
              tall ? "0.33,0.46,0.15" : "0.42,0.51,0.26",
            ];
    const set = points.filter((v) => v.type === name);
    lines.push(
      "_" + name + " = " + mesh + " | color(" + color + ")",
      "inst(_" +
        name +
        ",at=[" +
        set.map((v) => vector([v.x, v.y, v.z])) +
        "],rot=[" +
        set.map((v) => vector([0, 0, v.angle])) +
        "],scale=[" +
        set.map((v) => vector([v.scale, v.scale, v.scale])) +
        '],name="' +
        name +
        '",group="vegetation")',
    );
  }
  return lines;
}
function hydrology(
  p: Settings,
  g: Grid,
  register: (key: string, b: Uint8Array) => void,
) {
  const lines: string[] = [],
    { z, n, flow, cell } = g;
  const wet = Math.max(p.sea, p.lake);
  if (p.sea)
    lines.push(
      "sea = box(" + [p.size, p.size, p.sea].join(",") + ",z0=0)" + water,
    );
  if (p.lake > p.sea) {
    // A reduced, closed water surface for CAD previews. Dry samples stay below the soil.
    const m = Math.min(54, n),
      rows = Array.from({ length: m }, (_, j) =>
        Array.from({ length: m }, (_, i) => {
          const k =
            Math.round((j * (n - 1)) / (m - 1)) * n +
            Math.round((i * (n - 1)) / (m - 1));
          return g.water[k] > p.sea
            ? g.water[k]
            : Math.max(0, z[k] - p.height * 0.06);
        }),
      );
    register(
      "spill",
      new TextEncoder().encode(rows.map((row) => row.join(" ")).join("\n")),
    );
    if (g.water.some((x) => x > p.sea))
      lines.push(
        'lake = heightfield("spill",cell=' +
          p.size / (m - 1) +
          ",base=" +
          -0.02 * p.height +
          ")" +
          water,
      );
  }
  if (p.river) {
    let best: number[] = [];
    for (let start = 0; start < z.length; start += 7) {
      if (z[start] <= wet || flow[start] < 0.5) continue;
      let i = start;
      const path = [i];
      while (
        i >= n &&
        i < z.length - n &&
        i % n &&
        i % n !== n - 1 &&
        z[i] > wet &&
        path.length < 96
      ) {
        let next = i;
        for (const d of [1, -1, n, -n, n + 1, n - 1, 1 - n, -n - 1])
          if (z[i + d] < z[next] && (next === i || flow[i + d] > flow[next]))
            next = i + d;
        if (next === i) break;
        path.push(next);
        i = next;
      }
      if (path.length > best.length) best = path;
    }
    if (best.length > 1)
      lines.push(
        "river = tube([" +
          best.map((i) => vector(g.point(i))) +
          "],r=" +
          cell * 0.19 * p.river +
          ")" +
          water,
      );
  }
  return lines;
}
export function prepare(
  code: string,
  level: Detail,
  register: (key: string, b: Uint8Array) => void,
  worldOnly = false,
) {
  // Remove comments only outside quoted strings. Require a literal grid expression,
  // never a string, computed path or positional argument.
  const bare = code
    .replace(/\bload\(\s*"forgen_[a-z0-9_]+\.glb"\s*\)/g, "bundled_mesh")
    .replace(/"(?:[^"\\]|\\.)*"|#[^\n]*/g, (v) =>
      v.startsWith("#") ? "" : '"string"',
    );
  if (
    /\b(?:load\w*|include|import|read\w*|instance_file)\s*\(|\b(?:font|\w*texture|file|path_asset)\s*=|\bheightfield\s*\((?!\s*grid\s*=\s*\[)/i.test(
      bare,
    )
  )
    throw Error("Direct file and asset access is disabled");
  const params = new Map(
    code.includes("@param") || /\b(?:landscape|props|vehicle)\s*\(/.test(bare)
      ? parseParameters(code).map((p) => [p.name, p.value])
      : [],
  );
  const scalar = (arg: string) => {
    const v = params.get(arg.trim()) ?? Number(arg);
    if (!arg.trim() || !Number.isFinite(v))
      throw Error("Use a number or a leading parameter for " + arg);
    return v;
  };
  const map: number[] = [],
    output: string[] = [];
  const readSculpt = sculptReader(register);
  let template = false;
  let car: Car | undefined;
  let terrain: { p: Settings; g: Grid } | undefined;
  const used: { x: number; y: number; r: number }[] = [];
  for (const [i, line] of code.split("\n").entries()) {
    const push = (s: string) => {
      output.push(s.includes("sculpt(") ? readSculpt(s) : s);
      map.push(i + 1);
    };
    try {
      const lines = directive(line, scalar, level);
      if (lines) {
        if (template || car) throw Error("Use one root template per scene");
        template = true;
        lines.forEach(push);
        continue;
      }
      const motor = /^\s*vehicle\((.*)\)\s*(?:#.*)?$/.exec(line);
      if (motor) {
        if (template || car || /\binst\s*\(/.test(bare))
          throw Error("Use one vehicle with named solid parts");
        car = vehicle(motor[1], scalar, level);
        car.lines.forEach(push);
        continue;
      }
      const m = /^\s*landscape\s*\((.*)\)\s*(?:#.*)?$/.exec(line);
      if (m) {
        if (terrain) throw Error("Use one landscape per scene");
        const p = { ...defaults };
        for (const arg of m[1].split(",").filter(Boolean)) {
          const [k, v, ...rest] = arg.split("=").map((x) => x.trim());
          if (!v || rest.length)
            throw Error("Expected named landscape arguments");
          if (k === "shape" || k === "palette") {
            const value = v.replace(/^"([a-z]+)"$/, "$1");
            if (
              !(
                k === "shape"
                  ? [
                      "mountains",
                      "glacial",
                      "archipelago",
                      "dunes",
                      "island",
                      "coast",
                      "canyon",
                      "valley",
                      "plateau",
                      "crater",
                      "hills",
                    ]
                  : ["alpine", "desert", "tundra", "forest"]
              ).includes(value)
            )
              throw Error("Unknown " + k);
            p[k] = value;
          } else {
            if (!Object.hasOwn(ranges, k))
              throw Error("Unknown landscape argument " + k);
            const key = k as keyof typeof ranges,
              num = scalar(v),
              [lo, hi] = ranges[key];
            if (
              num < lo ||
              num > hi ||
              (["seed", "octaves", "terraces"].includes(k) &&
                !Number.isInteger(num))
            )
              throw Error("Invalid " + key);
            p[key] = num;
          }
        }
        const g = grid(p, level);
        terrain = { p, g };
        if (worldOnly) continue;
        const stride = level === "extreme" ? 8 : 1;
        for (const tile of tiles(g, stride)) {
          register(tile.name, new TextEncoder().encode(tile.rows.join("\n")));
          push(
            tile.name +
              ' = heightfield("' +
              tile.name +
              '",cell=' +
              g.cell * stride +
              ",base=" +
              -p.height * 0.09 +
              ") | move" +
              vector([tile.x, tile.y, 0]) +
              ' | smooth(55) | mat("earth",color=(1,1,1),roughness=0.92) | group("terrain")',
          );
        }
        for (const s of [
          ...hydrology(p, g, register),
          ...vegetation(p, g, level),
        ])
          push(s);
        continue;
      }
      // Rectangular furnishing zones with explicit exclusion disks for existing items.
      const props = /^\s*props\((\w+),([^)]*)\)\s*$/.exec(line);
      if (props) {
        const [count, x, y, w, d, r, z, seed, ...avoid] = props[2]
          .split(",")
          .map(scalar);
        if (
          !Number.isInteger(count) ||
          count < 1 ||
          count > 512 ||
          !Number.isFinite(seed) ||
          r <= 0 ||
          w < 2 * r ||
          d < 2 * r ||
          avoid.length % 3
        )
          throw Error("Invalid props zone");
        for (let j = 0; j < avoid.length; j += 3)
          used.push({ x: avoid[j], y: avoid[j + 1], r: avoid[j + 2] });
        const rand = random(seed),
          at: string[] = [];
        for (let j = 0; j < count * 30 && at.length < count; j++) {
          const a = x + (rand() - 0.5) * (w - 2 * r),
            b = y + (rand() - 0.5) * (d - 2 * r);
          if (used.some((u) => Math.hypot(u.x - a, u.y - b) < r + u.r))
            continue;
          used.push({ x: a, y: b, r });
          at.push(vector([a, b, z + (terrain?.g.sample(a, b) ?? 0)]));
        }
        if (!at.length) throw Error("No free space in props zone");
        push(
          "inst(" +
            props[1] +
            ",at=[" +
            at.join(",") +
            '],group="props",name="props_' +
            i +
            '")',
        );
        continue;
      }
      push(
        line.replace(/\bground\(([^,()]+),([^()]+)\)/g, (_, x, y) => {
          if (!terrain) throw Error("Define landscape before ground");
          return String(terrain.g.sample(scalar(x), scalar(y)));
        }),
      );
    } catch (e) {
      throw Error("line " + (i + 1) + ": " + (e as Error).message);
    }
  }
  return { script: output.join("\n"), map, terrain, car };
}
