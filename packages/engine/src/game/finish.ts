import { png } from "./binary";
import type { Detail } from "../../../shared/src/detail";

type Texture = { index: number; scale?: number; strength?: number };
interface Surface {
  name?: string;
  pbrMetallicRoughness?: {
    baseColorFactor?: number[];
    roughnessFactor?: number;
    metallicFactor?: number;
    metallicRoughnessTexture?: Texture;
  };
  emissiveFactor?: number[];
  normalTexture?: Texture;
  occlusionTexture?: Texture;
  emissiveTexture?: Texture;
  extensions?: Record<string, unknown>;
}
type View = {
  byteOffset?: number;
  byteLength: number;
  buffer: number;
  target?: number;
};
interface Document {
  buffers: { byteLength: number }[];
  bufferViews: View[];
  accessors: {
    bufferView: number;
    count: number;
    type: string;
    componentType: number;
    byteOffset?: number;
    normalized?: boolean;
  }[];
  materials?: Surface[];
  meshes: {
    name?: string;
    primitives: { material?: number; attributes: Record<string, number> }[];
  }[];
  images?: { bufferView: number; mimeType: string }[];
  textures?: { source: number }[];
  extensionsUsed?: string[];
}
const cache = new Map<string, Buffer[]>();
// A periodic height tile, sampled with wrapping finite differences. Keeping the period
// short allows PNG to compress adjacent rows and repeated details across a 2K sheet.
function maps(n: number, kind: string) {
  const key = kind + n;
  const hit = cache.get(key);
  if (hit) return hit;
  const period = 128,
    h = new Float32Array(period ** 2),
    normal = new Uint8Array(n * n * 3),
    orm = new Uint8Array(normal.length);
  let state = 6457;
  const noise = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5;
  const at = (x: number, y: number) => (y & 127) * 128 + (x & 127);
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const a = (x * Math.PI) / 4,
        b = (y * Math.PI) / 4,
        j = noise();
      h[at(x, y)] =
        kind === "cloth"
          ? 0.42 *
              (Math.sin(a) * Math.cos(0.5 * b) +
                Math.sin(b) * Math.cos(0.5 * a)) +
            0.13 * j
          : kind === "stone"
            ? 0.4 * Math.sin(0.5 * a + Math.sin(0.25 * b)) +
              0.31 * Math.cos(0.25 * b + Math.sin(0.5 * a)) +
              0.52 * j
            : kind === "wood"
              ? 0.48 * Math.sin(0.5 * a + 0.65 * Math.sin(0.125 * b)) + 0.21 * j
              : kind === "metal"
                ? 0.1 * j +
                  0.045 * Math.sin(2 * b) -
                  (x < 2 || y < 2 ? 0.34 : 0) +
                  0.34 *
                    Math.max(
                      0,
                      1 - (((x % 32) - 6) ** 2 + ((y % 32) - 6) ** 2) / 8,
                    )
                : kind === "rubber"
                  ? 0.13 * j - ((x + y + 128) % 32 < 3 ? 0.61 : 0)
                  : 0.29 * j;
    }
  const tile = [new Uint8Array(128 * 128 * 3), new Uint8Array(128 * 128 * 3)];
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const i = at(x, y),
        dx = h[at(x - 1, y)] - h[at(x + 1, y)],
        dy = h[at(x, y - 1)] - h[at(x, y + 1)],
        inv = 127 / Math.hypot(dx, dy, 1);
      const cavity = Math.max(
        0,
        (h[at(x - 2, y)] +
          h[at(x + 2, y)] +
          h[at(x, y + 2)] +
          h[at(x, y - 2)]) *
          0.25 -
          h[i],
      );
      tile[0].set([128 + inv * dx, 128 + inv * dy, 128 + inv], 3 * i);
      tile[1].set(
        [
          255 - Math.min(76, cavity * 60),
          Math.max(80, Math.min(255, 234 - 25 * h[i] + 18 * cavity)),
          Math.min(255, 249 + 6 * h[i]),
        ],
        3 * i,
      );
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x += period) {
      const off = (y & 127) * 384;
      normal.set(tile[0].subarray(off, off + 384), (y * n + x) * 3);
      orm.set(tile[1].subarray(off, off + 384), (y * n + x) * 3);
    }
  const pair = [png(n, normal, 3), png(n, orm, 3)];
  if (cache.size >= 12) cache.delete(cache.keys().next().value!);
  cache.set(key, pair);
  return pair;
}
export function finishScene(bytes: Uint8Array, level: Detail) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length),
    len = b.readUInt32LE(12);
  const doc: Document = JSON.parse(b.toString("utf8", 20, 20 + len));
  const n = level === "draft" || level === "standard" ? 1024 : 2048;
  const binary = b.subarray(28 + len),
    chunks = [binary];
  let size = binary.length;
  const views = doc.bufferViews;
  function append(a: Uint8Array | Float32Array, target?: number) {
    const index =
      views.push({
        buffer: 0,
        byteLength: a.byteLength,
        byteOffset: size,
        target,
      }) - 1;
    chunks.push(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    size += a.byteLength;
    const pad = -size & 3;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      size += pad;
    }
    return index;
  }
  const texture = (image: Buffer) => {
    const source =
      (doc.images ??= []).push({
        bufferView: append(image),
        mimeType: "image/png",
      }) - 1;
    return (doc.textures ??= []).push({ source }) - 1;
  };
  const packed = new Map<string, number[]>(),
    extensions = new Set(doc.extensionsUsed);
  const materials = (doc.materials ??= []);
  let light: number | undefined;
  for (const [index, m] of materials.entries()) {
    const tag = m.name ?? "",
      base = (m.pbrMetallicRoughness ??= {});
    const add = (name: string, values: object) => {
      (m.extensions ??= {})[name] ??= values;
      extensions.add(name);
    };
    if (/enamel|clearcoat|paint|lacquer/i.test(tag))
      add("KHR_materials_clearcoat", {
        clearcoatFactor: 1,
        clearcoatRoughnessFactor: 0.056,
      });
    if (/glass|smoke|lens|water|canopy|windscreen|windshield/i.test(tag)) {
      add("KHR_materials_transmission", {
        transmissionFactor: /water/i.test(tag) ? 0.36 : 0.56,
      });
      add("KHR_materials_ior", { ior: /water/i.test(tag) ? 1.333 : 1.5 });
    }
    if (/brushed/i.test(tag))
      add("KHR_materials_anisotropy", { anisotropyStrength: 0.35 });
    if (m.emissiveFactor?.some((v) => v > 0)) {
      light ??= texture(png(16, new Uint8Array(768).fill(255), 3));
      m.emissiveTexture ??= { index: light };
    }
    const kind = /linen|fabric|velvet|cotton|cloth|upholster/i.test(tag)
      ? "cloth"
      : /rock|stone|brick|soil|terracotta|asphalt|concrete/.test(
            tag.toLowerCase(),
          )
        ? "stone"
        : /wood|oak|pine|teak|walnut|bark/i.test(tag)
          ? "wood"
          : /rubber|tyre/.test(tag)
            ? "rubber"
            : /steel|alloy|titanium|anodized|matte_paint/i.test(tag)
              ? "metal"
              : "flake";
    if (!packed.has(kind)) packed.set(kind, maps(n, kind).map(texture));
    const [normal, orm] = packed.get(kind)!;
    m.normalTexture ??= {
      index: normal,
      scale: kind === "flake" ? 0.068 : kind === "cloth" ? 0.32 : 0.43,
    };
    m.occlusionTexture ??= { index: orm, strength: 0.81 };
    base.metallicRoughnessTexture ??= { index: orm };
    if (base.metallicFactor === undefined) base.metallicFactor = 0;
    if (/chrome|aluminum/i.test(tag)) base.metallicFactor = 1;
    if (/rubber/i.test(tag)) base.roughnessFactor = 0.92;
    if (index > 1024) throw Error("Material budget exceeded");
  }
  if (!materials.length) return bytes;
  for (const mesh of doc.meshes)
    for (const p of mesh.primitives) {
      const a = p.attributes;
      if (a.TEXCOORD_0 !== undefined || p.material === undefined) continue;
      const attr = doc.accessors[a.POSITION];
      const read = (id: number) => {
        const e = doc.accessors[id],
          view = views[e.bufferView];
        return new Float32Array(
          binary.buffer,
          binary.byteOffset + (view.byteOffset ?? 0) + (e.byteOffset ?? 0),
          e.count * 3,
        );
      };
      const xyz = read(a.POSITION),
        norm = a.NORMAL === undefined ? undefined : read(a.NORMAL);
      const uv = new Float32Array(attr.count * 2);
      for (let i = 0; i < attr.count; i++) {
        const j = 3 * i,
          x = xyz[j],
          y = xyz[j + 1],
          z = xyz[j + 2];
        const nx = Math.abs(norm?.[j] ?? 0),
          ny = Math.abs(norm?.[j + 1] ?? 1),
          nz = Math.abs(norm?.[j + 2] ?? 0);
        const horizontal = ny > nx && ny > nz;
        uv[2 * i] = (nx > nz && !horizontal ? z : x) * 1.7;
        uv[2 * i + 1] = (horizontal ? z : -y) * 1.7;
      }
      a.TEXCOORD_0 =
        doc.accessors.push({
          bufferView: append(uv, 34962),
          count: attr.count,
          type: "VEC2",
          componentType: 5126,
        }) - 1;
    }
  doc.buffers[0].byteLength = size;
  if (extensions.size) doc.extensionsUsed = [...extensions];
  const json = Buffer.from(JSON.stringify(doc)),
    aligned = (json.length + 3) & ~3;
  const head = Buffer.alloc(28 + aligned, 32);
  head.write("glTF");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(head.length + size, 8);
  head.writeUInt32LE(aligned, 12);
  head.write("JSON", 16);
  head.set(json, 20);
  head.writeUInt32LE(size, 20 + aligned);
  head.writeUInt32LE(0x004e4942, 24 + aligned);
  return Buffer.concat([head, ...chunks]);
}
