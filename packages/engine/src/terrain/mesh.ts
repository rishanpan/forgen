import { type Terrain, tint } from "./glb";
import type { Mesh } from "../game/binary";
import type { Grid } from "./grid";
export const metres = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  um: 0.000001,
  in: 0.0254,
  ft: 0.3048,
};
export function normalAt(g: Grid, k: number) {
  const x = k % g.n,
    dx =
      (g.z[x ? k - 1 : k] - g.z[x < g.n - 1 ? k + 1 : k]) /
      g.cell /
      (x && x < g.n - 1 ? 2 : 1);
  const dz =
    (g.z[k >= g.n ? k - g.n : k] - g.z[k + g.n < g.z.length ? k + g.n : k]) /
    g.cell /
    (k >= g.n && k + g.n < g.z.length ? 2 : 1);
  const l = Math.hypot(dx, 1, dz);
  return [dx / l, 1 / l, dz / l];
}
export function terrainTile(
  t: Terrain,
  col: number,
  row: number,
  lod: number,
  scale = 1,
) {
  const { p, g } = t,
    step = 1 << lod,
    x = col * 191,
    y = row * 191;
  const width = Math.min(191, g.n - 1 - x),
    height = Math.min(191, g.n - 1 - y);
  const w = Math.ceil(width / step) + 1,
    h = Math.ceil(height / step) + 1;
  const rim: number[] = [];
  for (let j = 0; j < w - 1; j++) rim.push(j);
  for (let j = 0; j < h - 1; j++) rim.push(j * w + w - 1);
  for (let j = w - 1; j > 0; j--) rim.push((h - 1) * w + j);
  for (let j = h - 1; j > 0; j--) rim.push(j * w);
  const n = w * h + rim.length,
    position = new Float32Array(n * 3),
    normal = new Float32Array(n * 3),
    color = new Uint8Array(n * 4),
    index = new Uint32Array(6 * ((w - 1) * (h - 1) + rim.length));
  const surface = new Float32Array(w * h * 3),
    wet = new Uint8Array(w * h),
    waterIndex: number[] = [];
  let j = 0;
  for (let i = 0; i < w * h; i++) {
    const a = i % w,
      b = Math.floor(i / w),
      k =
        (y + Math.min(height, b * step)) * g.n + x + Math.min(width, a * step);
    const [u, v, z] = g.point(k);
    position.set([u * scale, z * scale, -v * scale], 3 * i);
    normal.set(normalAt(g, k), 3 * i);
    color.set([...tint(t, k), 255], 4 * i);
    surface.set(
      [
        u * scale,
        (g.water[k] > z ? g.water[k] : z - 0.003 * p.height) * scale,
        -v * scale,
      ],
      3 * i,
    );
    wet[i] = +(g.water[k] > z);
    if (a && b) {
      const A = i - w - 1,
        B = i - w,
        C = i - 1;
      index.set([A, C, i, A, i, B], j);
      j += 6;
      if (wet[A] || wet[B] || wet[C] || wet[i])
        waterIndex.push(A, C, i, A, i, B);
    }
  }
  // Skirts descend below every possible neighbour, including coarse end cells
  // (191 is odd). Sample positions on the shared boundary are never rounded.
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i],
      b = rim[(i + 1) % rim.length],
      c = w * h + i,
      d = w * h + ((i + 1) % rim.length);
    position.set(
      [position[a * 3], -p.height * 0.09 * scale, position[a * 3 + 2]],
      3 * c,
    );
    normal.set(normal.subarray(a * 3, a * 3 + 3), c * 3);
    color.set(color.subarray(a * 4, a * 4 + 4), c * 4);
    index.set([a, b, c, b, d, c], j);
    j += 6;
  }
  const mesh: Mesh = { position, normal, color, index };
  const water: Mesh | undefined = waterIndex.length
    ? { position: surface, index: new Uint32Array(waterIndex) }
    : undefined;
  return { mesh, water, w, h, rim };
}
