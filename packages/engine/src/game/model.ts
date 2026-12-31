import { MeshoptSimplifier as simplify } from "meshoptimizer";
import { BinaryScene, bounds, png, type Mesh } from "./binary";
import type { GameOptions } from "../../../shared/src";
type Node = {
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  children?: number[];
  name: string;
  mesh?: number;
};
type Material = {
  name?: string;
  pbrMetallicRoughness?: { baseColorFactor?: number[] };
  alphaMode?: string;
  emissiveFactor?: number[];
};
type Part = Mesh & { name: string; material: number };
type Doc = {
  textures?: { source: number }[];
  images?: { bufferView: number }[];
  extensionsUsed?: string[];
  accessors: {
    bufferView: number;
    componentType: number;
    count: number;
    type: string;
    byteOffset?: number;
  }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
  nodes: Node[];
  scenes: { nodes: number[] }[];
  scene?: number;
  meshes: {
    primitives: {
      attributes: Record<string, number>;
      indices: number;
      material?: number;
    }[];
  }[];
  materials?: Material[];
};
// The stock exporter emits tightly packed, metre-scaled, Y-up TRS scenes.
function apply(a: Float32Array, path: Node[], normal = false) {
  for (let i = 0; i < a.length; i += 3) {
    let x = a[i],
      y = a[i + 1],
      z = a[i + 2];
    for (const { scale: s, rotation: q, translation: t } of path) {
      if (s) {
        x *= normal ? 1 / s[0] : s[0];
        y *= normal ? 1 / s[1] : s[1];
        z *= normal ? 1 / s[2] : s[2];
      }
      if (q) {
        const [u, v, w, r] = q,
          A = 2 * (v * z - w * y),
          B = 2 * (w * x - u * z),
          C = 2 * (u * y - v * x);
        x += r * A + v * C - w * B;
        y += r * B + w * A - u * C;
        z += r * C + u * B - v * A;
      }
      if (!normal && t) {
        x += t[0];
        y += t[1];
        z += t[2];
      }
    }
    if (normal) {
      const len = Math.hypot(x, y, z);
      if (len) {
        x /= len;
        y /= len;
        z /= len;
      } else y = 1;
    }
    a[i] = x;
    a[i + 1] = y;
    a[i + 2] = z;
  }
  return a;
}
function read(bytes: Uint8Array, out: BinaryScene, merge: boolean) {
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  const doc: Doc = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + n)),
  );
  out.extensionsUsed = doc.extensionsUsed;
  for (const tex of doc.textures ?? []) {
    const view = doc.bufferViews[doc.images![tex.source].bufferView],
      pos = n + 28 + (view.byteOffset ?? 0);
    out.texture(bytes.subarray(pos, pos + view.byteLength));
  }
  const materials = doc.materials?.slice() ?? [];
  if (
    doc.meshes.some((m) => m.primitives.some((p) => p.material === undefined))
  )
    materials.push({ name: "Default" });
  const used = new Map<string, number>();
  const ids = materials.map((m) => {
    const key = JSON.stringify({ ...m, name: undefined });
    const prior = used.get(key);
    if (prior !== undefined) return prior;
    const [r, g, b, a] = m.pbrMetallicRoughness?.baseColorFactor ?? [
      1, 1, 1, 1,
    ];
    const sample = [r, g, b].map((x) =>
      Math.round(
        255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055),
      ),
    );
    const tex = out.texture(
      png(
        4,
        Uint8Array.from({ length: 64 }, (_, i) => [...sample, 255][i % 4]),
        4,
      ),
    );
    const id =
      out.materials.push({
        ...m,
        pbrMetallicRoughness: {
          ...m.pbrMetallicRoughness,
          baseColorFactor: [1, 1, 1, a],
          baseColorTexture: { index: tex },
        },
      }) - 1;
    used.set(key, id);
    return id;
  });
  const groups = new Map<string, Part[]>();
  function attr(id: number) {
    const a = doc.accessors[id],
      v = doc.bufferViews[a.bufferView],
      start =
        bytes.byteOffset + n + 28 + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const length =
      a.count * (a.type === "SCALAR" ? 1 : Number(a.type.slice(-1)));
    const T =
      a.componentType === 5126
        ? Float32Array
        : a.componentType === 5123
          ? Uint16Array
          : a.componentType === 5125
            ? Uint32Array
            : Uint8Array;
    return new T(bytes.buffer as ArrayBuffer, start, length);
  }
  function visit(index: number, parents: Node[]) {
    const node = doc.nodes[index],
      path = [node, ...parents];
    if (node.mesh !== undefined)
      for (const prim of doc.meshes[node.mesh].primitives) {
        const material = ids[prim.material ?? ids.length - 1],
          name = merge ? "Material_" + material : node.name || "Part_" + index;
        const at = prim.attributes;
        const chunk: Part = {
          name,
          material,
          position: apply(new Float32Array(attr(at.POSITION)), path),
          index: new Uint32Array(attr(prim.indices)),
        };
        if (at.TEXCOORD_0 !== undefined)
          chunk.uv = new Float32Array(attr(at.TEXCOORD_0));
        if (at.NORMAL !== undefined)
          chunk.normal = apply(new Float32Array(attr(at.NORMAL)), path, true);
        if (at.COLOR_0 !== undefined) {
          const c = attr(at.COLOR_0),
            width = c.length / (chunk.position.length / 3);
          chunk.color = Uint8Array.from(
            { length: (chunk.position.length / 3) * 4 },
            (_, i) =>
              i % 4 >= width
                ? 255
                : Math.round(
                    c[Math.floor(i / 4) * width + (i % 4)] *
                      (c instanceof Float32Array ? 255 : 1),
                  ),
          );
        }
        const key = name + "-" + material;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(chunk);
      }
    for (const child of node.children ?? []) visit(child, path);
  }
  for (const i of doc.scenes[doc.scene ?? 0].nodes) visit(i, []);
  return Array.from(groups.values(), combine);
}
function combine(parts: Part[]): Part {
  if (parts.length === 1) return parts[0];
  const n = parts.reduce((s, x) => s + x.position.length, 0);
  const position = new Float32Array(n),
    index = new Uint32Array(parts.reduce((s, x) => s + x.index.length, 0)),
    normal = parts.every((p) => p.normal) ? new Float32Array(n) : undefined,
    color = parts.some((p) => p.color)
      ? new Uint8Array((n / 3) * 4).fill(255)
      : undefined;
  const uv = parts.every((m) => m.uv)
    ? new Float32Array((n / 3) * 2)
    : undefined;
  let a = 0,
    j = 0;
  for (const m of parts) {
    if (m.uv) uv?.set(m.uv, (a / 3) * 2);
    position.set(m.position, a);
    if (m.normal) normal?.set(m.normal, a);
    if (m.color) color?.set(m.color, (a / 3) * 4);
    for (const i of m.index) index[j++] = i + a / 3;
    a += m.position.length;
  }
  return {
    name: parts[0].name,
    material: parts[0].material,
    index,
    position,
    normal,
    color,
    uv,
  };
}
// Weld coincident UV and normal seams before edge collapse. Keep original
// indices at LOD0. Project the surviving vertices onto their dominant plane.
function reduce(m: Part, target: number): Mesh {
  const full = m.index.length / 3 <= target;
  let index = m.index;
  if (!full) {
    const seen = new Map<string, number>();
    const welded = index.map((i) => {
      const k = 3 * i,
        key = m.position[k] + "," + m.position[k + 1] + "," + m.position[k + 2];
      const prior = seen.get(key);
      if (prior !== undefined) return prior;
      seen.set(key, i);
      return i;
    });
    let [smaller] = simplify.simplify(welded, m.position, 3, 3 * target, 1);
    if (smaller.length > 3 * target) {
      const [pruned] = simplify.simplify(welded, m.position, 3, 3 * target, 1, [
        "Prune",
      ]);
      if (pruned.length) smaller = pruned;
    }
    if (smaller.length) index = smaller;
  }
  const remap = new Map<number, number>(),
    ids = index.map((i) => {
      if (!remap.has(i)) remap.set(i, remap.size);
      return remap.get(i)!;
    });
  const position = new Float32Array(remap.size * 3),
    normal = full && m.normal ? new Float32Array(position.length) : undefined,
    color = m.color ? new Uint8Array(remap.size * 4) : undefined;
  for (const [old, i] of remap) {
    position.set(m.position.subarray(old * 3, old * 3 + 3), i * 3);
    if (m.normal) normal?.set(m.normal.subarray(old * 3, old * 3 + 3), i * 3);
    if (m.color) color?.set(m.color.subarray(old * 4, old * 4 + 4), i * 4);
  }
  const normals = normal ?? new Float32Array(position.length);
  if (!normal) {
    for (let j = 0; j < ids.length; j += 3) {
      const a = ids[j] * 3,
        b = ids[j + 1] * 3,
        c = ids[j + 2] * 3;
      for (let k = 0; k < 3; k++) {
        const u = (k + 1) % 3,
          v = (k + 2) % 3;
        const area =
          (position[b + u] - position[a + u]) *
            (position[c + v] - position[a + v]) -
          (position[b + v] - position[a + v]) *
            (position[c + u] - position[a + u]);
        normals[a + k] += area;
        normals[b + k] += area;
        normals[c + k] += area;
      }
    }
  }
  const uv = new Float32Array(remap.size * 2),
    { min, max } = bounds(position);
  for (let i = 0; i < remap.size; i++) {
    const j = i * 3,
      l = Math.hypot(normals[j], normals[j + 1], normals[j + 2]);
    let axis = 0;
    if (!l) normals[j + 1] = 1;
    for (let k = 0; k < 3; k++) {
      normals[j + k] /= l || 1;
      if (Math.abs(normals[j + k]) > Math.abs(normals[j + axis])) axis = k;
    }
    for (let k = 0; k < 2; k++) {
      const d = (axis + 1 + k) % 3;
      uv[i * 2 + k] = (position[j + d] - min[d]) / (max[d] - min[d] || 1);
    }
  }
  if (m.uv)
    for (const [old, i] of remap)
      uv.set(m.uv.subarray(old * 2, old * 2 + 2), i * 2);
  return { position, normal: normals, uv, color, index: ids };
}
export async function gameModel(source: Uint8Array, options: GameOptions) {
  await simplify.ready;
  simplify.useExperimentalFeatures = true;
  const out = new BinaryScene(),
    parts = read(source, out, options.merge);
  const min = [Infinity, Infinity, Infinity],
    max = min.map(() => -Infinity);
  let count = 0;
  const ranked = parts
    .map((m) => {
      const b = bounds(m.position);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], b.min[k]);
        max[k] = Math.max(max[k], b.max[k]);
      }
      count += m.index.length / 3;
      const span = Math.hypot(...b.max.map((v, k) => v - b.min[k]));
      return {
        m,
        span,
        weight: Math.sqrt(m.index.length / 3) * Math.sqrt(span),
      };
    })
    .sort((a, b) => b.span - a.span);
  const pivot = min.map((n, k) =>
    options.pivot === "base" && k === 1 ? n : (n + max[k]) / 2,
  );
  for (const m of parts)
    for (let i = 0; i < m.position.length; i++) m.position[i] -= pivot[i % 3];
  const collision: Part[] = [];
  const limit = Math.min(options.budget || count, count),
    counts: number[] = [];
  for (let level = 0; level < 4; level++) {
    let left = Math.max(Math.min(limit, 12), Math.floor(limit / 2 ** level)),
      sum = 0;
    const minPerPart = Math.min(12, left);
    const active =
      limit === count && !level
        ? ranked
        : ranked.slice(0, Math.max(1, Math.floor(left / minPerPart)));
    let weight = active.reduce((s, v) => s + v.weight, 0);
    for (const [i, { m, weight: w }] of active.entries()) {
      const reserve = minPerPart * (active.length - 1 - i);
      const target =
        limit === count && !level
          ? m.index.length / 3
          : Math.max(
              minPerPart,
              Math.min(
                left - reserve,
                Math.floor(((left - reserve) * w) / weight) + minPerPart,
              ),
            );
      weight -= w;
      let mesh = reduce(m, target);
      if (
        mesh.index.length / 3 > left - reserve &&
        !(limit === count && !level)
      ) {
        if (left - reserve < 12) continue;
        mesh = hull(m);
      }
      const n = mesh.index.length / 3;
      if (level === 3 && i < 24) collision.push({ ...m, ...reduce(m, 48) });

      out.add(m.name + "_LOD" + level, mesh, m.material, !level);
      sum += n;
      left -= n;
    }
    if (!sum)
      throw Error("Mesh cannot meet this budget. Use a larger triangle limit.");
    counts.push(sum);
  }
  const collider = combine(collision);
  out.add(
    "Hull_COL",
    { position: collider.position, index: collider.index },
    undefined,
    false,
  );
  return out.finish({ units: "m", up: "Y", pivot: options.pivot, counts });
}
// Use a closed bounding hull for disconnected groups whose individual
// components cannot collapse far enough without tearing holes.
function hull(m: Mesh): Mesh {
  const { min, max } = bounds(m.position);
  const position = new Float32Array(24);
  for (let i = 0; i < 8; i++)
    for (let k = 0; k < 3; k++)
      position[3 * i + k] = ((i >> k) & 1 ? max : min)[k];
  return {
    position,
    uv: Float32Array.from({ length: 16 }, (_, i) =>
      i % 2 ? (i >> 2) & 1 : (i >> 1) & 1,
    ),
    index: new Uint32Array([
      0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0,
      4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
    ]),
  };
}
