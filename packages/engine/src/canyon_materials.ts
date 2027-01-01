// Canyon flight walls are generated as plain coloured lofts. On GLB export,
// give them triplanar-projected Poly Haven CC0 sandstone maps (albedo, normal,
// occlusion/roughness), splitting upward-facing plateau faces onto a sandstone
// ground texture, and give the river a rippled water material.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

export const CANYON_TEXTURE_FILES = [
  "forgen_tex_sandstone_cliff_diff.jpg",
  "forgen_tex_sandstone_cliff_nor.jpg",
  "forgen_tex_sandstone_cliff_orm.jpg",
  "forgen_tex_sandstone_top_diff.jpg",
  "forgen_tex_sandstone_top_nor.jpg",
  "forgen_tex_sandstone_top_orm.jpg",
  "forgen_tex_river_water_diff.png",
  "forgen_tex_river_water_nor.png",
] as const;

let decoded: Promise<Map<string, Uint8Array>> | undefined;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readFile_(name: string): Promise<Uint8Array> {
  const file = name + ".gz";
  const here = new URL("./bundled/" + file, import.meta.url);
  if (here.protocol === "file:") {
    const { readFile } = (
      process as unknown as {
        getBuiltinModule(id: string): typeof import("node:fs/promises");
      }
    ).getBuiltinModule("node:fs/promises");
    const candidates = [
      here,
      new URL("../packages/engine/assets/bundled/" + file, import.meta.url),
      new URL("../../packages/engine/assets/bundled/" + file, import.meta.url),
    ];
    let last: unknown;
    for (const c of candidates) {
      try {
        return new Uint8Array(await readFile(c));
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }
  const urls = [here, new URL("/bundled/" + file, here)];
  for (const u of urls) {
    const res = await fetch(u);
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
  }
  throw Error("Bundled texture missing: " + name);
}

export function canyonTextures(): Promise<Map<string, Uint8Array>> {
  decoded ??= (async () => {
    const map = new Map<string, Uint8Array>();
    for (const name of CANYON_TEXTURE_FILES)
      map.set(name, await gunzip(await readFile_(name)));
    return map;
  })();
  return decoded;
}

function splitGlb(bytes: Uint8Array): { doc: GDoc; bin: Uint8Array } | null {
  if (bytes.length < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jlen)),
  ) as GDoc;
  return { doc, bin: bytes.subarray(20 + jlen + 8) };
}

function pad4(n: number) {
  return (4 - (n % 4)) % 4;
}

function joinGlb(doc: GDoc, bin: Uint8Array): Uint8Array {
  const binLen = bin.length + pad4(bin.length);
  doc.buffers[0].byteLength = binLen;
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const jsonLen = json.length + pad4(json.length);
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const o = new Uint8Array(total);
  const dv = new DataView(o.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  o.set(json, 20);
  o.fill(0x20, 20 + json.length, 20 + jsonLen);
  const bo = 20 + jsonLen;
  dv.setUint32(bo, binLen, true);
  dv.setUint32(bo + 4, 0x004e4942, true);
  o.set(bin, bo + 8);
  return o;
}

class Builder {
  doc: GDoc;
  chunks: Uint8Array[] = [];
  length: number;
  constructor(doc: GDoc, bin: Uint8Array) {
    this.doc = doc;
    this.bin0 = bin;
    this.length = bin.length + pad4(bin.length);
    doc.bufferViews ??= [];
    doc.accessors ??= [];
  }
  bin0: Uint8Array;
  append(data: Uint8Array, target?: number): number {
    const pad = pad4(this.length);
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    const bv: GDoc = {
      buffer: 0,
      byteOffset: this.length,
      byteLength: data.length,
    };
    if (target) bv.target = target;
    this.doc.bufferViews.push(bv);
    this.chunks.push(data);
    this.length += data.length;
    return this.doc.bufferViews.length - 1;
  }
  finish(): Uint8Array {
    const out = new Uint8Array(this.length);
    out.set(this.bin0, 0);
    let p = this.bin0.length;
    for (const c of this.chunks) {
      out.set(c, p);
      p += c.length;
    }
    return out;
  }
  floats(doc: GDoc, i: number): Float32Array {
    const a = doc.accessors[i];
    const bv = doc.bufferViews[a.bufferView];
    const n = a.type === "VEC2" ? 2 : a.type === "VEC3" ? 3 : 1;
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const src = this.bin0;
    const out = new Float32Array(a.count * n);
    const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
    const stride = bv.byteStride ?? n * 4;
    for (let k = 0; k < a.count; k++)
      for (let c = 0; c < n; c++)
        out[k * n + c] = dv.getFloat32(off + k * stride + c * 4, true);
    return out;
  }
  indices(doc: GDoc, i: number): Uint32Array {
    const a = doc.accessors[i];
    const bv = doc.bufferViews[a.bufferView];
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const dv = new DataView(
      this.bin0.buffer,
      this.bin0.byteOffset,
      this.bin0.byteLength,
    );
    const out = new Uint32Array(a.count);
    for (let k = 0; k < a.count; k++) {
      if (a.componentType === 5125) out[k] = dv.getUint32(off + k * 4, true);
      else if (a.componentType === 5123)
        out[k] = dv.getUint16(off + k * 2, true);
      else out[k] = dv.getUint8(off + k);
    }
    return out;
  }
  addFloats(data: Float32Array, type: "VEC2" | "VEC3"): number {
    const bv = this.append(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 34962);
    const n = type === "VEC2" ? 2 : 3;
    const acc: GDoc = {
      bufferView: bv,
      componentType: 5126,
      count: data.length / n,
      type,
    };
    if (type === "VEC3") {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let k = 0; k < data.length; k += 3)
        for (let c = 0; c < 3; c++) {
          min[c] = Math.min(min[c], data[k + c]);
          max[c] = Math.max(max[c], data[k + c]);
        }
      acc.min = min;
      acc.max = max;
    }
    this.doc.accessors.push(acc);
    return this.doc.accessors.length - 1;
  }
  addIndices(data: Uint32Array): number {
    const bv = this.append(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      34963,
    );
    this.doc.accessors.push({
      bufferView: bv,
      componentType: 5125,
      count: data.length,
      type: "SCALAR",
    });
    return this.doc.accessors.length - 1;
  }
  addImage(data: Uint8Array, mime: string): number {
    const bv = this.append(data);
    this.doc.images ??= [];
    this.doc.textures ??= [];
    this.doc.images.push({ bufferView: bv, mimeType: mime });
    this.doc.textures.push({ source: this.doc.images.length - 1 });
    return this.doc.textures.length - 1;
  }
}

type Tri = [number, number, number];

function triplanarWall(
  b: Builder,
  prim: GDoc,
  scale: number,
  topScale: number,
  subdivLen: number,
): { side: GDoc; top: GDoc } {
  const doc = b.doc;
  const pos = b.floats(doc, prim.attributes.POSITION);
  const idx = b.indices(doc, prim.indices);
  let P: number[] = Array.from(pos);
  let tris: Tri[] = [];
  for (let i = 0; i < idx.length; i += 3) tris.push([idx[i], idx[i + 1], idx[i + 2]]);
  const dist = (a: number, c: number) =>
    Math.hypot(
      P[a * 3] - P[c * 3],
      P[a * 3 + 1] - P[c * 3 + 1],
      P[a * 3 + 2] - P[c * 3 + 2],
    );
  for (let pass = 0; pass < 6; pass++) {
    const out: Tri[] = [];
    const cache = new Map<number, number>();
    let changed = false;
    const mid = (a: number, c: number) => {
      const key = Math.min(a, c) * 4194304 + Math.max(a, c);
      let m = cache.get(key);
      if (m === undefined) {
        m = P.length / 3;
        P.push(
          (P[a * 3] + P[c * 3]) / 2,
          (P[a * 3 + 1] + P[c * 3 + 1]) / 2,
          (P[a * 3 + 2] + P[c * 3 + 2]) / 2,
        );
        cache.set(key, m);
      }
      return m;
    };
    for (const [a, c, d] of tris) {
      const e = [dist(a, c), dist(c, d), dist(d, a)];
      let k = 0;
      if (e[1] > e[k]) k = 1;
      if (e[2] > e[k]) k = 2;
      if (e[k] > subdivLen) {
        changed = true;
        if (k === 0) {
          const m = mid(a, c);
          out.push([a, m, d], [m, c, d]);
        } else if (k === 1) {
          const m = mid(c, d);
          out.push([a, c, m], [a, m, d]);
        } else {
          const m = mid(d, a);
          out.push([a, c, m], [m, c, d]);
        }
      } else out.push([a, c, d]);
    }
    tris = out;
    if (!changed) break;
  }
  P = P;
  const newP: number[] = [];
  const newN: number[] = [];
  const newUV: number[] = [];
  const topUV: number[] = [];
  const sideIdx: number[] = [];
  const topIdx: number[] = [];
  for (const [a, c, d] of tris) {
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const bx = P[c * 3], by = P[c * 3 + 1], bz = P[c * 3 + 2];
    const cx = P[d * 3], cy = P[d * 3 + 1], cz = P[d * 3 + 2];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) continue;
    nx /= l;
    ny /= l;
    nz /= l;
    const anx = Math.abs(nx), any = Math.abs(ny), anz = Math.abs(nz);
    const isTop = ny > 0.86;
    const base = newP.length / 3;
    for (const v of [a, c, d]) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      let u: number, w: number;
      if (any >= anx && any >= anz) {
        u = x;
        w = z;
      } else if (anx >= anz) {
        u = z;
        w = -y;
      } else {
        u = x;
        w = -y;
      }
      newP.push(x, y, z);
      newN.push(nx, ny, nz);
      newUV.push(u * scale, w * scale);
      topUV.push(x * topScale, z * topScale);
    }
    (isTop ? topIdx : sideIdx).push(base, base + 1, base + 2);
  }
  const attrs = {
    POSITION: b.addFloats(new Float32Array(newP), "VEC3"),
    NORMAL: b.addFloats(new Float32Array(newN), "VEC3"),
    TEXCOORD_0: b.addFloats(new Float32Array(newUV), "VEC2"),
  };
  const side: GDoc = { ...prim, attributes: attrs, indices: b.addIndices(new Uint32Array(sideIdx)) };
  const top: GDoc = {
    ...prim,
    attributes: { ...attrs, TEXCOORD_0: b.addFloats(new Float32Array(topUV), "VEC2") },
    indices: b.addIndices(new Uint32Array(topIdx)),
  };
  delete side.extras;
  delete top.extras;
  return { side, top };
}

function waterUvs(b: Builder, prim: GDoc, scale: number) {
  const doc = b.doc;
  const pos = b.floats(doc, prim.attributes.POSITION);
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < pos.length / 3; i++) {
    uv[i * 2] = pos[i * 3] * scale;
    uv[i * 2 + 1] = pos[i * 3 + 2] * scale;
  }
  prim.attributes = { ...prim.attributes, TEXCOORD_0: b.addFloats(uv, "VEC2") };
}

/** Applies sandstone and river materials when the scene contains canyon walls. */
export function applyCanyonMaterials(
  bytes: Uint8Array,
  textures: Map<string, Uint8Array>,
): Uint8Array {
  const g = splitGlb(bytes);
  if (!g) return bytes;
  const doc = g.doc;
  const names = new Map<number, string>();
  for (const n of doc.nodes ?? [])
    if (n.mesh !== undefined) names.set(n.mesh, n.name ?? "");
  const wallMeshes = [...names.entries()]
    .filter(([, nm]) => nm.startsWith("canyon_wall_"))
    .map(([mi]) => mi);
  if (!wallMeshes.length) return bytes;
  const tex = (name: string) => {
    const data = textures.get(name);
    if (!data) throw Error("Missing canyon texture " + name);
    return data;
  };
  const b = new Builder(doc, g.bin);
  const cliffDiff = b.addImage(tex("forgen_tex_sandstone_cliff_diff.jpg"), "image/jpeg");
  const cliffNor = b.addImage(tex("forgen_tex_sandstone_cliff_nor.jpg"), "image/jpeg");
  const cliffOrm = b.addImage(tex("forgen_tex_sandstone_cliff_orm.jpg"), "image/jpeg");
  const topDiff = b.addImage(tex("forgen_tex_sandstone_top_diff.jpg"), "image/jpeg");
  const topNor = b.addImage(tex("forgen_tex_sandstone_top_nor.jpg"), "image/jpeg");
  const topOrm = b.addImage(tex("forgen_tex_sandstone_top_orm.jpg"), "image/jpeg");
  doc.materials ??= [];
  const rockMaterial = (
    name: string,
    diff: number,
    nor: number,
    orm: number,
    norScale: number,
  ) => {
    doc.materials.push({
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        baseColorTexture: { index: diff },
        metallicFactor: 0,
        roughnessFactor: 1,
        metallicRoughnessTexture: { index: orm },
      },
      normalTexture: { index: nor, scale: norScale },
      occlusionTexture: { index: orm },
    });
    return doc.materials.length - 1;
  };
  for (const mi of wallMeshes) {
    const mesh = doc.meshes[mi];
    const out: GDoc[] = [];
    for (const prim of mesh.primitives) {
      if (prim.indices === undefined || prim.attributes?.POSITION === undefined) {
        out.push(prim);
        continue;
      }
      const { side, top } = triplanarWall(b, prim, 1 / 14, 1 / 6, 1e9);
      side.material = rockMaterial(
        "canyon_sandstone_" + names.get(mi),
        cliffDiff,
        cliffNor,
        cliffOrm,
        1.0,
      );
      out.push(side);
      if (top.indices !== undefined) {
        top.material = rockMaterial(
          "canyon_sandstone_top_" + names.get(mi),
          topDiff,
          topNor,
          topOrm,
          0.8,
        );
        out.push(top);
      }
    }
    mesh.primitives = out;
  }
  for (const [mi, nm] of names) {
    if (nm !== "river_water") continue;
    const waterDiff = b.addImage(tex("forgen_tex_river_water_diff.png"), "image/png");
    const waterNor = b.addImage(tex("forgen_tex_river_water_nor.png"), "image/png");
    for (const prim of doc.meshes[mi].primitives) {
      waterUvs(b, prim, 1 / 5);
      const base = prim.material !== undefined ? doc.materials[prim.material] : {};
      const mat: GDoc = JSON.parse(JSON.stringify(base));
      mat.name = "river_water";
      mat.pbrMetallicRoughness = {
        ...(mat.pbrMetallicRoughness ?? {}),
        baseColorFactor: [0.72, 0.95, 1.0, 1],
        baseColorTexture: { index: waterDiff },
        metallicFactor: 0,
        roughnessFactor: 0.05,
      };
      mat.normalTexture = { index: waterNor, scale: 0.6 };
      mat.alphaMode = "BLEND";
      mat.extensions = {
        ...(mat.extensions ?? {}),
        KHR_materials_transmission: { transmissionFactor: 0.18 },
        KHR_materials_ior: { ior: 1.333 },
      };
      doc.extensionsUsed ??= [];
      for (const e of ["KHR_materials_transmission", "KHR_materials_ior"])
        if (!doc.extensionsUsed.includes(e)) doc.extensionsUsed.push(e);
      prim.material = doc.materials.length;
      doc.materials.push(mat);
    }
  }
  return joinGlb(doc, b.finish());
}
