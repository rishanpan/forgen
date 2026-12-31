import type { prepare } from "./index";
import { clamp } from "./grid";
export type Terrain = NonNullable<ReturnType<typeof prepare>["terrain"]>;
type Doc = {
  asset: { extras: { sculta_unit: string } };
  buffers: { byteLength: number }[];
  bufferViews: {
    byteLength: number;
    byteOffset: number;
    buffer: number;
    target: number;
  }[];
  accessors: {
    bufferView: number;
    count: number;
    type: string;
    componentType: number;
    normalized?: boolean;
  }[];
  nodes: { mesh?: number }[];
  meshes: {
    name: string;
    primitives: { attributes: Record<string, number>; indices: number }[];
  }[];
};
export function header(b: Uint8Array) {
  const size = new DataView(b.buffer, b.byteOffset).getUint32(12, true);
  const doc: Doc = JSON.parse(
    new TextDecoder().decode(b.subarray(20, 20 + size)),
  );
  return { doc, start: size + 28 };
}
export function triangles(bytes: Uint8Array) {
  const { doc } = header(bytes);
  return doc.nodes.reduce(
    (count, node) =>
      node.mesh === undefined
        ? count
        : count +
          doc.meshes[node.mesh].primitives.reduce(
            (sum, p) => sum + doc.accessors[p.indices].count / 3,
            0,
          ),
    0,
  );
}
const palettes = {
  alpine: [0xcab48b, 0x83964b, 0x3e6140, 0x746c63, 0xf2f6fa],
  forest: [0xd9c698, 0x94a44c, 0x344f32, 0x66625b, 0xc7cfc7],
  desert: [0xe9cb90, 0xd19961, 0x955137, 0x854431, 0xfadba2],
  tundra: [0x9baca8, 0x808764, 0x5a6052, 0x687077, 0xe4f5ff],
};
function paint({ p, g }: Terrain, x: number, y: number, z: number) {
  const k =
    Math.round(clamp(x / g.cell + (g.n - 1) / 2, g.n - 1)) +
    g.n * Math.round(clamp((g.n - 1) / 2 - y / g.cell, g.n - 1));
  if (z < 0) return [43, 38, 32];
  return tint({ p, g }, k);
}
export function moisture({ g, p }: Terrain, k: number) {
  return clamp(
    0.115 * g.flow[k] +
      g.sediment[k] / g.cell +
      0.43 * (1 - g.z[k] / p.height) +
      (g.water[k] > g.z[k] ? 0.44 : 0),
  );
}
export function weights({ p, g }: Terrain, k: number) {
  const z = g.z[k],
    h = z / p.height,
    s = g.slope(k),
    m = moisture({ p, g }, k);
  const snow = clamp((h - 0.68) * 7 - 0.67 * s),
    rock = clamp((s - 0.33) * 2.5),
    beach = clamp(1 - ((z - g.water[k]) / p.height) * 16);
  const wet = clamp((m - 0.57) * 2.3);
  const layers = [
    beach * 2.5,
    (1 - m * 0.84) * (1 - beach),
    clamp(m + 0.35 * h) * (1 - beach),
    0,
    0,
    wet * clamp(1 - 2 * s),
    clamp(s * 1.6) * 0.48,
    clamp(0.68 - h) * m,
  ];
  const sum = layers.reduce((a, b) => a + b);
  for (let i = 0; i < 8; i++) layers[i] *= ((1 - snow) * (1 - rock)) / sum;
  layers[3] = rock * (1 - snow);
  layers[4] = snow;
  return layers;
}
export function tint(t: Terrain, k: number, blend = weights(t, k)) {
  const colors = [
    ...palettes[t.p.palette as keyof typeof palettes],
    0x534238,
    0x918573,
    0x667340,
  ];
  return [16, 8, 0].map((shift) =>
    Math.round(
      255 *
        blend.reduce(
          (sum, v, i) => sum + v * (((colors[i] >> shift) & 255) / 255) ** 2.2,
          0,
        ),
    ),
  );
}
// Sculta emits packed metre-space positions (X,Z,-Y). Append normalized RGBA
// without reindexing any primitive or changing shared mesh references.
export function colorize(bytes: Uint8Array, terrain: Terrain) {
  const { doc, start } = header(bytes),
    bin = bytes.subarray(start);
  const factor =
    (
      { mm: 0.001, cm: 0.01, um: 0.000001, in: 0.0254, ft: 0.3048 } as Record<
        string,
        number
      >
    )[doc.asset.extras.sculta_unit] ?? 1;
  const chunks = [bin];
  let length = bin.length;
  for (const mesh of doc.meshes)
    if (/^land_\d+_\d+$/.test(mesh.name))
      for (const primitive of mesh.primitives) {
        const a = doc.accessors[primitive.attributes.POSITION],
          view = doc.bufferViews[a.bufferView];
        const xyz = new Float32Array(
          bin.buffer,
          bin.byteOffset + view.byteOffset,
          a.count * 3,
        );
        const colors = new Uint8Array(a.count * 4);
        for (let i = 0; i < a.count; i++) {
          colors.set(
            paint(
              terrain,
              xyz[i * 3] / factor,
              -xyz[i * 3 + 2] / factor,
              xyz[i * 3 + 1] / factor,
            ),
            i * 4,
          );
          colors[i * 4 + 3] = 255;
        }
        primitive.attributes.COLOR_0 = doc.accessors.length;
        doc.accessors.push({
          bufferView: doc.bufferViews.length,
          componentType: 5121,
          count: a.count,
          type: "VEC4",
          normalized: true,
        });
        doc.bufferViews.push({
          buffer: 0,
          byteLength: colors.length,
          byteOffset: length,
          target: 34962,
        });
        chunks.push(colors);
        length += colors.length;
      }
  doc.buffers[0].byteLength = length;
  const json = new TextEncoder().encode(JSON.stringify(doc)),
    size = (json.length + 3) & ~3;
  const out = new Uint8Array(28 + size + length),
    dv = new DataView(out.buffer);
  out.set(bytes.subarray(0, 20));
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, size, true);
  out.fill(32, 20, 20 + size);
  out.set(json, 20);
  dv.setUint32(20 + size, length, true);
  dv.setUint32(24 + size, 0x004e4942, true);
  let offset = 28 + size;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
