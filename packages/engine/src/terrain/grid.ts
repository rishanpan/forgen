import { quality, type Detail } from "../../../shared/src/detail";
export const clamp = (n: number, hi = 1) => Math.max(0, Math.min(hi, n));
export function random(seed: number) {
  let n = seed | 0;
  return () => {
    n = (Math.imul(1664525, n) + 1013904223) | 0;
    return (n >>> 0) / 4294967296;
  };
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
// Reuse lattice gradients across adjacent samples. A direct-mapped cache
// stays bounded even when high octaves cover millions of lattice points.
const gradients = new Float64Array(32768 * 3);
function noise(x: number, y: number, seed: number) {
  const i = Math.floor(x),
    j = Math.floor(y);
  function dot(a: number, b: number) {
    let h =
      Math.imul(a, 374761393) ^
      Math.imul(b, 668265263) ^
      Math.imul(seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const angle = (h ^ (h >>> 16)) * 0.000014;
    const key = (h & 32767) * 3;
    if (gradients[key] !== angle || angle === 0) {
      gradients[key] = angle;
      gradients[key + 1] = Math.cos(angle);
      gradients[key + 2] = Math.sin(angle);
    }
    return gradients[key + 1] * (x - a) + gradients[key + 2] * (y - b);
  }
  const smooth = (t: number) => t * t * (3 - 2 * t),
    u = smooth(x - i),
    v = smooth(y - j);
  return (
    mix(
      mix(dot(i, j), dot(i + 1, j), u),
      mix(dot(i, j + 1), dot(i + 1, j + 1), u),
      v,
    ) * 1.6
  );
}
export type Settings = {
  size: number;
  height: number;
  seed: number;
  shape: string;
  octaves: number;
  gain: number;
  lacunarity: number;
  warp: number;
  erosion: number;
  sea: number;
  lake: number;
  river: number;
  scatter: number;
  palette: string;
  terraces: number;
  cliffs: number;
  trees: number;
  rocks: number;
  grass: number;
};
export type Grid = ReturnType<typeof generate>;
function generate(p: Settings, level: Detail) {
  const q = quality[level],
    n = q.grid,
    cell = p.size / (n - 1),
    z = new Float64Array(n * n),
    flow = new Float32Array(n * n),
    sediment = new Float32Array(n * n);
  const rand = random(p.seed);
  for (let i = 0; i < n * n; i++) {
    const x = (2 * (i % n)) / (n - 1) - 1,
      y = (2 * Math.floor(i / n)) / (n - 1) - 1;
    const u = x + p.warp * noise(x * 1.6, y * 1.6, p.seed),
      v = y + p.warp * noise(x * 1.5, y * 1.5, p.seed + 27);
    let a = 1,
      f = 1.8,
      total = 0,
      h = 0,
      weight = 1;
    for (let o = 0; o < p.octaves; o++) {
      const t = noise(u * f, v * f, p.seed + o);
      const ridge = (1 - Math.abs(t)) ** 2;
      h +=
        a *
        (p.shape === "mountains"
          ? ridge * weight
          : p.shape === "dunes"
            ? Math.abs(t)
            : 0.48 + 0.52 * t);
      weight = clamp(ridge * 2);
      total += a;
      f *= p.lacunarity;
      a *= p.gain;
    }
    h /= total;
    const r = Math.hypot(u, v);
    switch (p.shape) {
      case "archipelago": {
        const islands = Math.sin(7 * u + v) * Math.cos(6 * v - u);
        h = clamp(0.19 + 0.48 * islands + 0.55 * h - 0.23 * r ** 2);
        break;
      }
      case "glacial":
        h =
          0.048 +
          0.11 * (v + 0.12) ** 2 +
          Math.min(1, (u * 2.3) ** 2) * (0.26 + 0.72 * h) +
          0.16 * Math.exp(-70 * (v - 0.65) ** 2);
        break;
      case "island":
        h = clamp(h * 1.5 + 0.24 - r ** 1.6);
        break;
      case "coast":
        h *= clamp(0.64 + 1.8 * u);
        break;
      case "valley":
        h = 0.05 + h * clamp(Math.abs(u) * 1.35);
        break;
      case "plateau":
        h = Math.min(0.64, h * 1.6) + h * 0.09;
        break;
      case "canyon":
        h = 0.07 + 0.17 * h + 0.62 * clamp((Math.abs(u) - 0.11) * 5);
        break;
      case "crater":
        h =
          h * 0.38 +
          0.62 * Math.exp(-65 * (r - 0.55) ** 2) -
          0.18 * clamp(1 - 2 * r);
        break;
    }
    if (p.terraces) {
      const u = h * p.terraces,
        a = u - Math.floor(u);
      h = (Math.floor(u) + a * a * (3 - 2 * a)) / p.terraces;
    }
    if (p.cliffs) h += 0.1 * p.cliffs * Math.tanh((h - 0.47) * 30);
    const beach = p.sea / p.height;
    if (p.sea > 0 && Math.abs(h - beach) < 0.045)
      h = beach + (h - beach) * (0.54 + (0.46 * Math.abs(h - beach)) / 0.045);
    z[i] = clamp(h) * p.height;
  }
  const droplets = Math.floor(q.droplets * p.erosion),
    thermal = Math.ceil(q.thermal * p.erosion);
  // Discrete droplets carry sediment down the steepest neighboring gradient.
  const steps = [1, -1, n, -n, n + 1, n - 1, -n + 1, -n - 1];
  for (let d = 0; d < droplets; d++) {
    let i = Math.floor(rand() * z.length),
      load = 0,
      water = 1;
    for (let t = 0; t < 40; t++) {
      if (i % n === 0 || i % n === n - 1 || i < n || i >= z.length - n) break;
      flow[i] += water;
      let next = i;
      for (const step of steps) if (z[i + step] < z[next]) next = i + step;
      if (next === i) break;
      const capacity = (z[i] - z[next]) * water * 0.48,
        change = (capacity - load) * 0.32;
      z[i] -= change;
      load += change;
      sediment[i] += Math.max(0, -change);
      water *= 0.94;
      i = next;
    }
    z[i] += load;
    sediment[i] += load;
  }
  for (let t = 0; t < thermal; t++)
    for (let i = n + 1; i < z.length - n - 1; i++) {
      if (!(i % n) || i % n === n - 1) continue;
      for (const step of [1, n]) {
        const diff = z[i] - z[i + step],
          slide =
            Math.sign(diff) * Math.max(0, Math.abs(diff) - 0.72 * cell) * 0.21;
        z[i] -= slide;
        z[i + step] += slide;
      }
    }
  const water = drainage(z, flow, n, p);
  const point = (i: number) => [
    ((i % n) - (n - 1) / 2) * cell,
    ((n - 1) / 2 - Math.floor(i / n)) * cell,
    z[i],
  ];
  function sample(x: number, y: number) {
    const u = clamp(x / cell + (n - 1) / 2, n - 1),
      v = clamp((n - 1) / 2 - y / cell, n - 1);
    const i = Math.min(n - 2, Math.floor(u)),
      j = Math.min(n - 2, Math.floor(v)),
      k = j * n + i;
    // Match Sculta's top face diagonal from upper left to lower right.
    const a = u - i,
      b = v - j;
    return (
      (1 - Math.max(a, b)) * z[k] +
      Math.min(a, b) * z[k + n + 1] +
      Math.max(0, a - b) * z[k + 1] +
      Math.max(0, b - a) * z[k + n]
    );
  }
  const slope = (i: number) =>
    Math.hypot(
      z[Math.min(z.length - 1, i + n)] - z[Math.max(0, i - n)],
      z[i % n === n - 1 ? i : i + 1] - z[i % n ? i - 1 : i],
    ) /
    (cell * 2);
  return {
    n,
    z,
    flow,
    sediment,
    water,
    cell,
    droplets,
    thermal,
    point,
    sample,
    slope,
  };
}
// Canonical parameter tuple is the key, avoiding hash collisions across seeds.
const grids = new Map<string, Grid>();
export function grid(p: Settings, level: Detail) {
  const key = JSON.stringify([
    level,
    p.size,
    p.height,
    p.seed,
    p.shape,
    p.octaves,
    p.gain,
    p.lacunarity,
    p.warp,
    p.erosion,
    p.river,
    p.lake,
    p.sea,
    p.terraces,
    p.cliffs,
  ]);
  const g = grids.get(key) ?? generate(p, level);
  grids.delete(key);
  grids.set(key, g);
  if (grids.size > 4 || (level === "extreme" && grids.size > 1))
    grids.delete(grids.keys().next().value!);
  return g;
}
export function* tiles(g: Grid, stride = 1) {
  const n = (g.n - 1) / stride + 1,
    cell = g.cell * stride;
  const z =
    stride === 1
      ? g.z
      : Float64Array.from(
          { length: n * n },
          (_, i) => g.z[(Math.floor(i / n) * g.n + (i % n)) * stride],
        );
  for (let y = 0; y < n - 1; y += 191)
    for (let x = 0; x < n - 1; x += 191) {
      const w = Math.min(192, n - x),
        h = Math.min(192, n - y);
      const rows = Array.from({ length: h }, (_, j) =>
        Array.from(z.subarray((y + j) * n + x, (y + j) * n + x + w), (v) =>
          v.toFixed(7),
        ).join(" "),
      );
      yield {
        name: "land_" + x + "_" + y,
        rows,
        x: (x + (w - n) / 2) * cell,
        y: ((n - h) / 2 - y) * cell,
      };
    }
}

// Priority flood visits the exterior first. Each cell inherits its lowest
// reachable spill elevation. Reverse traversal accumulates upstream area.
export function drainage(
  z: Float64Array,
  flow: Float32Array,
  n: number,
  p: Settings,
) {
  const water = new Float32Array(z.length).fill(p.sea);
  if (!p.lake && !p.river) return water;
  const order = new Int32Array(z.length),
    heap = new Int32Array(z.length),
    parent = new Int32Array(z.length).fill(-2),
    spill = new Float64Array(z.length),
    area = new Uint32Array(z.length).fill(1);
  let size = 0,
    length = 0;
  function add(i: number, from: number) {
    if (parent[i] !== -2) return;
    parent[i] = from;
    spill[i] = from < 0 ? z[i] : Math.max(z[i], spill[from]);
    let j = size++;
    while (j > 0 && spill[heap[(j - 1) >> 1]] > spill[i]) {
      heap[j] = heap[(j - 1) >> 1];
      j = (j - 1) >> 1;
    }
    heap[j] = i;
  }
  for (let i = 0; i < n; i++) {
    add(i, -1);
    add(n * (n - 1) + i, -1);
    add(n * i, -1);
    add(n * i + n - 1, -1);
  }
  while (size) {
    const i = heap[0],
      last = heap[--size];
    order[length++] = i;
    let j = 0;
    while (j * 2 + 1 < size) {
      let k = 2 * j + 1;
      if (k + 1 < size && spill[heap[k + 1]] < spill[heap[k]]) k++;
      if (spill[last] <= spill[heap[k]]) break;
      heap[j] = heap[k];
      j = k;
    }
    heap[j] = last;
    if (i % n) add(i - 1, i);
    if (i % n !== n - 1) add(i + 1, i);
    if (i >= n) add(i - n, i);
    if (i < z.length - n) add(i + n, i);
  }
  for (let j = length - 1; j >= 0; j--) {
    const i = order[j],
      down = parent[i];
    if (down >= 0) area[down] += area[i];
    if (p.lake && z[i] < spill[i] && spill[i] <= p.lake)
      water[i] = Math.max(p.sea, spill[i]);
    const f = clamp(Math.log2(1 + area[i] / Math.max(12, n * n * 0.0003)) / 6);
    flow[i] += f * 12;
    if (f > 0.2 && p.river) {
      const cut = (f - 0.2) * p.river * p.height * 0.036;
      if (f > 0.45) water[i] = Math.max(water[i], z[i] - cut * 0.33);
      z[i] = Math.max(0, z[i] - cut);
    }
  }
  return water;
}
