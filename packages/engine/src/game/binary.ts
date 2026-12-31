import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Uint8Array) {
  const buf = Buffer.alloc(data.length + 12);
  buf.writeUInt32BE(data.length);
  buf.write(type, 4);
  buf.set(data, 8);
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4);
  return buf;
}
export function png(n: number, pixels: Uint8Array | Uint16Array, channels = 1) {
  const info = Buffer.alloc(13),
    stride = n * channels * pixels.BYTES_PER_ELEMENT;
  info.writeUInt32BE(n);
  info.writeUInt32BE(n, 4);
  info[8] = 8 * pixels.BYTES_PER_ELEMENT;
  info[9] = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  if (pixels.byteLength !== stride * n)
    throw Error("Image dimensions mismatch");
  const rows = Buffer.alloc((stride + 1) * n),
    data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  for (let i = 0; i < n; i++) {
    const row = rows.subarray(i * (stride + 1) + 1, (i + 1) * (stride + 1));
    row.set(data.subarray(i * stride, (i + 1) * stride));
    if (info[8] === 16) row.swap16();
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", info),
    chunk("IDAT", deflateSync(rows, { level: 3 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export type Mesh = {
  position: Float32Array;
  normal?: Float32Array;
  color?: Uint8Array;
  uv?: Float32Array;
  index: Uint32Array;
};
export function bounds(p: Float32Array) {
  const min = [Infinity, Infinity, Infinity],
    max = min.map(() => -Infinity);
  for (let i = 0; i < p.length; i++) {
    min[i % 3] = Math.min(min[i % 3], p[i]);
    max[i % 3] = Math.max(max[i % 3], p[i]);
  }
  return { min, max };
}
type Entry = Record<string, unknown>;
export class BinaryScene {
  private chunks: Uint8Array[] = [];
  private size = 0;
  private bufferViews: Entry[] = [];
  private accessors: Entry[] = [];
  private meshes: Entry[] = [];
  private nodes: Entry[] = [];
  private roots: number[] = [];
  extensionsUsed?: string[];
  materials: Entry[] = [];
  private images: Entry[] = [];
  private view(a: ArrayBufferView, target?: number) {
    const offset = this.size;
    this.chunks.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    this.size += a.byteLength;
    if (this.size % 4) {
      this.chunks.push(new Uint8Array(4 - (this.size % 4)));
      this.size += 4 - (this.size % 4);
    }
    return (
      this.bufferViews.push({
        buffer: 0,
        byteOffset: offset,
        byteLength: a.byteLength,
        target,
      }) - 1
    );
  }
  texture(bytes: Uint8Array) {
    return (
      this.images.push({
        mimeType: "image/png",
        bufferView: this.view(bytes),
      }) - 1
    );
  }
  private attr(
    a: Float32Array | Uint8Array | Uint32Array,
    k: number,
    limit = false,
  ) {
    return (
      this.accessors.push({
        bufferView: this.view(a, k === 1 ? 34963 : 34962),
        componentType:
          a instanceof Float32Array
            ? 5126
            : a instanceof Uint8Array
              ? 5121
              : 5125,
        normalized: a instanceof Uint8Array || undefined,
        count: a.length / k,
        type: k === 1 ? "SCALAR" : "VEC" + k,
        ...(limit ? bounds(a as Float32Array) : {}),
      }) - 1
    );
  }
  add(name: string, m: Mesh, material?: number, visible = true) {
    const attributes = {
      POSITION: this.attr(m.position, 3, true),
      NORMAL: m.normal && this.attr(m.normal, 3),
      TEXCOORD_0: m.uv && this.attr(m.uv, 2),
      COLOR_0: m.color && this.attr(m.color, 4),
    };
    const mesh =
      this.meshes.push({
        name,
        primitives: [{ attributes, indices: this.attr(m.index, 1), material }],
      }) - 1;
    if (visible) this.roots.push(this.nodes.length);
    this.nodes.push({ name, mesh });
  }
  finish(extras: Entry = {}) {
    const asset = { version: "2.0", generator: "Forgen", extras };
    const textures = this.images.map((_, source) => ({ source }));
    const meta = Buffer.from(
      JSON.stringify({
        asset,
        extensionsUsed: this.extensionsUsed,
        scene: 0,
        scenes: [
          { name: "LOD0", nodes: this.roots },
          ...["LOD1", "LOD2", "LOD3", "COL"]
            .map((name) => ({
              name,
              nodes: this.nodes.flatMap((node, i) =>
                String(node.name).endsWith("_" + name) &&
                !this.roots.includes(i)
                  ? [i]
                  : [],
              ),
            }))
            .filter((v) => v.nodes.length),
        ],
        nodes: this.nodes,
        meshes: this.meshes,
        buffers: [{ byteLength: this.size }],
        bufferViews: this.bufferViews,
        accessors: this.accessors,
        materials: this.materials.length ? this.materials : undefined,
        images: this.images.length ? this.images : undefined,
        textures: textures.length ? textures : undefined,
      }),
    );
    const n = (meta.length + 3) & ~3,
      out = Buffer.alloc(28 + n + this.size);
    out.write("glTF");
    out.writeUInt32LE(2, 4);
    out.writeUInt32LE(out.length, 8);
    out.writeUInt32LE(n, 12);
    out.write("JSON", 16);
    out.fill(32, 20, 20 + n);
    out.set(meta, 20);
    out.writeUInt32LE(this.size, 20 + n);
    out.write("BIN", 24 + n);
    let i = 28 + n;
    for (const chunk of this.chunks) {
      out.set(chunk, i);
      i += chunk.length;
    }
    return out;
  }
}
