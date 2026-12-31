import { MeshoptSimplifier } from "meshoptimizer";
let ready: Promise<unknown> | undefined;
export function prepareSimplifier(): Promise<unknown> {
  ready ??= MeshoptSimplifier.ready.then(() => {
    MeshoptSimplifier.useExperimentalFeatures = true;
  });
  return ready;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
function readGlb(b: Uint8Array) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jlen)));
  return { doc, bin: b.subarray(20 + jlen + 8), dv, base: 0 };
}
const COMP: Record<number, string> = { 5121: "getUint8", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" };
const NUM: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function accessor(doc: Any, bin: Uint8Array, idx: number) {
  const a = doc.accessors[idx];
  const bv = doc.bufferViews[a.bufferView];
  const n = NUM[a.type];
  const fn = COMP[a.componentType];
  const cs = a.componentType === 5121 ? 1 : a.componentType === 5123 ? 2 : 4;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const stride = bv.byteStride || n * cs;
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = new Float32Array(a.count * n);
  for (let i = 0; i < a.count; i++)
    for (let k = 0; k < n; k++) {
      let v = (dv as Any)[fn](start + i * stride + k * cs, true);
      if (a.normalized && a.componentType !== 5126) v /= a.componentType === 5123 ? 65535 : 255;
      out[i * n + k] = v;
    }
  return out;
}
export function simplifyGlb(bytes: Uint8Array, ratio: number): Uint8Array {
  if (ratio >= 0.999) return bytes;
  const b = bytes;
  const { doc, bin } = readGlb(b);
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const views: Any[] = [];
  const push = (buf: Uint8Array, target?: number) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); offset += pad; }
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
    chunks.push(buf); offset += buf.length;
    return views.length - 1;
  };
  const accessors: Any[] = [];
  const meshes: Any[] = [];
  const nodeOf = new Map<number, Any>();
  for (const n of doc.nodes ?? []) if (n.mesh !== undefined) nodeOf.set(n.mesh, n);
  for (let mi = 0; mi < doc.meshes.length; mi++) {
    const mesh = doc.meshes[mi];
    const node = nodeOf.get(mi) ?? {};
    const prims: Any[] = [];
    for (const prim of mesh.primitives) {
      const pos = accessor(doc, bin, (prim.attributes as Any).POSITION);
      if (node.scale || node.translation) {
        const sc = node.scale ?? [1, 1, 1];
        const tr = node.translation ?? [0, 0, 0];
        for (let i = 0; i < pos.length; i += 3)
          for (let k = 0; k < 3; k++) pos[i + k] = pos[i + k] * sc[k] + tr[k];
      }
      const uv = (prim.attributes as Any).TEXCOORD_0 !== undefined ? accessor(doc, bin, (prim.attributes as Any).TEXCOORD_0) : null;
      const indices = Uint32Array.from(accessor(doc, bin, prim.indices));
      const target = Math.max(12, Math.floor((indices.length / 3) * ratio)) * 3;
      let res;
      if (uv) [res] = MeshoptSimplifier.simplifyWithAttributes(indices, pos, 3, uv, 2, [0.5, 0.5], null, target, 0.05);
      else [res] = MeshoptSimplifier.simplify(indices, pos, 3, target, 0.05);
      const remap = new Map<number, number>();
      const P: number[] = [], U: number[] = [];
      const outIdx = new Uint32Array(res.length);
      for (let i = 0; i < res.length; i++) {
        const v = res[i];
        let m = remap.get(v);
        if (m === undefined) {
          m = remap.size; remap.set(v, m);
          P.push(pos[v*3], pos[v*3+1], pos[v*3+2]);
          if (uv) U.push(uv[v*2], uv[v*2+1]);
        }
        outIdx[i] = m;
      }
      const nv = remap.size;
      const pa = Float32Array.from(P);
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pa[i*3+k]); mx[k] = Math.max(mx[k], pa[i*3+k]); }
      const attrs: Record<string, number> = {};
      attrs.POSITION = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(pa.buffer), 34962), componentType: 5126, count: nv, type: "VEC3", min: mn, max: mx });
      if (uv) {
        const ua = Float32Array.from(U);
        attrs.TEXCOORD_0 = accessors.length;
        accessors.push({ bufferView: push(new Uint8Array(ua.buffer), 34962), componentType: 5126, count: nv, type: "VEC2" });
      }
      const ii = accessors.length;
      accessors.push({ bufferView: push(new Uint8Array(outIdx.buffer, 0, outIdx.byteLength), 34963), componentType: 5125, count: outIdx.length, type: "SCALAR" });
      prims.push({ attributes: attrs, indices: ii, ...(prim.material !== undefined ? { material: prim.material } : {}) });
    }
    meshes.push({ ...mesh, primitives: prims });
  }
  // copy images
  const images = (doc.images || []).map((im: Any) => {
    const bv = doc.bufferViews[im.bufferView];
    const data = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    return { ...im, bufferView: push(new Uint8Array(data)) };
  });
  if (doc.nodes)
    doc.nodes = doc.nodes.map((n: Any) => {
      if (n.mesh === undefined) return n;
      const { scale, translation, rotation, matrix, ...rest } = n;
      void scale; void translation; void rotation; void matrix;
      return rest;
    });
  const out: Any = { ...doc, meshes, accessors, bufferViews: views, buffers: [{ byteLength: 0 }] };
  if (images.length) out.images = images;
  let binLen = chunks.reduce((n, c) => n + c.length, 0);
  binLen += (4 - (binLen % 4)) % 4;
  out.buffers[0].byteLength = binLen;
  let json: Uint8Array = new TextEncoder().encode(JSON.stringify(out));
  const jp = (4 - (json.length % 4)) % 4;
  if (jp) {
    const j2 = new Uint8Array(json.length + jp);
    j2.set(json);
    j2.fill(0x20, json.length);
    json = j2;
  }
  const total = 12 + 8 + json.length + 8 + binLen;
  const o = new Uint8Array(total);
  const dv = new DataView(o.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  o.set(json, 20);
  const bo = 20 + json.length;
  dv.setUint32(bo, binLen, true);
  dv.setUint32(bo + 4, 0x004e4942, true);
  let p = bo + 8;
  for (const c of chunks) {
    o.set(c, p);
    p += c.length;
  }
  return o;
}
