// v0.2.6: compact exported scenes.
// Sculta's inst() writes one full copy of the mesh per placement. Repeated copies of the
// same mesh are rewritten as EXT_mesh_gpu_instancing nodes, and TANGENT attributes are
// dropped (viewers derive tangents for normal mapping), then the binary chunk is compacted.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

function pad4(n: number): number {
  return (4 - (n % 4)) % 4;
}

export function splitGlb(bytes: Uint8Array): { doc: GDoc; bin: Uint8Array } | null {
  if (bytes.length < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jlen))) as GDoc;
  return { doc, bin: bytes.subarray(20 + jlen + 8) };
}

export function joinGlb(doc: GDoc, bin: Uint8Array): Uint8Array {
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

/** Appends data to the binary chunk and returns the new bufferView index. */
export function appendView(doc: GDoc, bin: Uint8Array, data: Uint8Array, target?: number): { bin: Uint8Array; view: number } {
  const start = bin.length + pad4(bin.length);
  const out = new Uint8Array(start + data.length);
  out.set(bin, 0);
  out.set(data, start);
  const bv: GDoc = { buffer: 0, byteOffset: start, byteLength: data.length };
  if (target) bv.target = target;
  doc.bufferViews.push(bv);
  return { bin: out, view: doc.bufferViews.length - 1 };
}

function instanceSceneMeshes(doc: GDoc, binIn: Uint8Array): Uint8Array {
  let bin = binIn;
  const nodes: GDoc[] = doc.nodes ?? [];
  const parent = new Map<number, number>();
  nodes.forEach((n, i) => (n.children ?? []).forEach((c: number) => parent.set(c, i)));
  const groups = new Map<string, number[]>();
  nodes.forEach((n, i) => {
    if (n.mesh === undefined || !/^scene_/.test(String(n.name ?? ""))) return;
    if (n.extensions || n.children || n.skin !== undefined) return;
    const p = parent.get(i);
    // Only collapse when the parent carries no transform.
    if (p !== undefined) {
      const pn = nodes[p];
      if (pn.matrix || pn.translation || pn.rotation || pn.scale) return;
    }
    const key = p + ":" + n.mesh;
    const list = groups.get(key) ?? [];
    list.push(i);
    groups.set(key, list);
  });
  let used = false;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const t = new Float32Array(list.length * 3);
    const r = new Float32Array(list.length * 4);
    const s = new Float32Array(list.length * 3);
    list.forEach((ni, k) => {
      const n = nodes[ni];
      const tr = n.translation ?? [0, 0, 0];
      const ro = n.rotation ?? [0, 0, 0, 1];
      const sc = n.scale ?? [1, 1, 1];
      t.set(tr, k * 3);
      r.set(ro, k * 4);
      s.set(sc, k * 3);
    });
    const attrs: GDoc = {};
    for (const [name, arr, type] of [["TRANSLATION", t, "VEC3"], ["ROTATION", r, "VEC4"], ["SCALE", s, "VEC3"]] as const) {
      const a = appendView(doc, bin, new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), 34962);
      bin = a.bin;
      doc.accessors.push({ bufferView: a.view, componentType: 5126, count: list.length, type });
      attrs[name] = doc.accessors.length - 1;
    }
    const keep = nodes[list[0]];
    delete keep.translation;
    delete keep.rotation;
    delete keep.scale;
    delete keep.matrix;
    keep.extensions = { ...(keep.extensions ?? {}), EXT_mesh_gpu_instancing: { attributes: attrs } };
    for (const ni of list.slice(1)) {
      const n = nodes[ni];
      delete n.mesh;
      n.extras = { ...(n.extras ?? {}), forgenInstancedInto: list[0] };
    }
    used = true;
  }
  if (used) {
    doc.extensionsUsed = Array.from(new Set([...(doc.extensionsUsed ?? []), "EXT_mesh_gpu_instancing"]));
  }
  return bin;
}


const COMP_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COUNT: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/**
 * Stores NORMAL as normalized int16, TEXCOORD_0 as normalized uint16 (when within 0..1)
 * and COLOR_0 as normalized uint16. Viewers and the preview renderer de-normalize these.
 */
function quantizeAttributes(doc: GDoc, binIn: Uint8Array): Uint8Array {
  let bin = binIn;
  const done = new Map<number, number>();
  const jobs: { acc: number; kind: "snorm16" | "unorm16" }[] = [];
  for (const m of doc.meshes ?? [])
    for (const p of m.primitives ?? []) {
      const a = p.attributes ?? {};
      if (a.NORMAL !== undefined) jobs.push({ acc: a.NORMAL, kind: "snorm16" });
      if (a.TANGENT !== undefined) jobs.push({ acc: a.TANGENT, kind: "snorm16" });
      if (a.COLOR_0 !== undefined) jobs.push({ acc: a.COLOR_0, kind: "unorm16" });
      if (a.TEXCOORD_0 !== undefined) jobs.push({ acc: a.TEXCOORD_0, kind: "unorm16" });
    }
  for (const job of jobs) {
    if (done.has(job.acc)) continue;
    const a = doc.accessors[job.acc];
    if (!a || a.componentType !== 5126 || a.sparse || a.bufferView === undefined) continue;
    const n = TYPE_COUNT[a.type];
    const bv = doc.bufferViews[a.bufferView];
    const stride = bv.byteStride ?? n * 4;
    const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const vals = new Float32Array(a.count * n);
    let ok = true;
    for (let i = 0; i < a.count && ok; i++)
      for (let k = 0; k < n; k++) {
        const v = dv.getFloat32(start + i * stride + k * 4, true);
        if (job.kind === "snorm16" ? Math.abs(v) > 1.001 : v < -0.0005 || v > 1.0005) ok = false;
        vals[i * n + k] = v;
      }
    if (!ok) continue;
    const out = new Uint8Array(a.count * n * 2);
    const od = new DataView(out.buffer);
    for (let i = 0; i < vals.length; i++) {
      const v = Math.max(job.kind === "snorm16" ? -1 : 0, Math.min(1, vals[i]));
      if (job.kind === "snorm16") od.setInt16(i * 2, Math.round(v * 32767), true);
      else od.setUint16(i * 2, Math.round(v * 65535), true);
    }
    const r = appendView(doc, bin, out, 34962);
    bin = r.bin;
    doc.accessors.push({
      bufferView: r.view,
      componentType: job.kind === "snorm16" ? 5122 : 5123,
      normalized: true,
      count: a.count,
      type: a.type,
    });
    done.set(job.acc, doc.accessors.length - 1);
  }
  if (done.size === 0) return bin;
  for (const m of doc.meshes ?? [])
    for (const p of m.primitives ?? [])
      for (const k of ["NORMAL", "TANGENT", "COLOR_0", "TEXCOORD_0"])
        if (p.attributes?.[k] !== undefined && done.has(p.attributes[k])) p.attributes[k] = done.get(p.attributes[k]);
  return bin;
}

function dropTangents(doc: GDoc): void {
  for (const m of doc.meshes ?? [])
    for (const p of m.primitives ?? [])
      if (p.attributes?.TANGENT !== undefined && p.attributes?.NORMAL !== undefined && p.attributes?.TEXCOORD_0 !== undefined)
        delete p.attributes.TANGENT;
}

/** Removes unreferenced meshes, accessors and bufferViews and rewrites the binary chunk. */
export function compactGlb(doc: GDoc, bin: Uint8Array): Uint8Array {
  const nodes: GDoc[] = doc.nodes ?? [];
  const usedMeshes = new Set<number>();
  for (const n of nodes) if (n.mesh !== undefined) usedMeshes.add(n.mesh);
  const meshMap = new Map<number, number>();
  const meshes: GDoc[] = [];
  (doc.meshes ?? []).forEach((m: GDoc, i: number) => {
    if (usedMeshes.has(i)) {
      meshMap.set(i, meshes.length);
      meshes.push(m);
    }
  });
  for (const n of nodes) if (n.mesh !== undefined) n.mesh = meshMap.get(n.mesh);
  if (doc.meshes) doc.meshes = meshes;

  const usedAcc = new Set<number>();
  for (const m of meshes)
    for (const p of m.primitives ?? []) {
      if (p.indices !== undefined) usedAcc.add(p.indices);
      for (const a of Object.values(p.attributes ?? {})) usedAcc.add(a as number);
      for (const t of p.targets ?? []) for (const a of Object.values(t)) usedAcc.add(a as number);
    }
  for (const n of nodes) {
    const inst = n.extensions?.EXT_mesh_gpu_instancing?.attributes;
    if (inst) for (const a of Object.values(inst)) usedAcc.add(a as number);
  }
  for (const s of doc.skins ?? []) if (s.inverseBindMatrices !== undefined) usedAcc.add(s.inverseBindMatrices);
  for (const an of doc.animations ?? []) for (const sm of an.samplers ?? []) { usedAcc.add(sm.input); usedAcc.add(sm.output); }

  const accMap = new Map<number, number>();
  const accessors: GDoc[] = [];
  (doc.accessors ?? []).forEach((a: GDoc, i: number) => {
    if (usedAcc.has(i)) {
      accMap.set(i, accessors.length);
      accessors.push(a);
    }
  });
  const remapAcc = (i: number) => accMap.get(i)!;
  for (const m of meshes)
    for (const p of m.primitives ?? []) {
      if (p.indices !== undefined) p.indices = remapAcc(p.indices);
      for (const k of Object.keys(p.attributes ?? {})) p.attributes[k] = remapAcc(p.attributes[k]);
      for (const t of p.targets ?? []) for (const k of Object.keys(t)) t[k] = remapAcc(t[k]);
    }
  for (const n of nodes) {
    const inst = n.extensions?.EXT_mesh_gpu_instancing?.attributes;
    if (inst) for (const k of Object.keys(inst)) inst[k] = remapAcc(inst[k]);
  }
  for (const s of doc.skins ?? []) if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = remapAcc(s.inverseBindMatrices);
  for (const an of doc.animations ?? []) for (const sm of an.samplers ?? []) { sm.input = remapAcc(sm.input); sm.output = remapAcc(sm.output); }
  doc.accessors = accessors;

  const usedViews = new Set<number>();
  for (const a of accessors) {
    if (a.bufferView !== undefined) usedViews.add(a.bufferView);
    if (a.sparse) {
      usedViews.add(a.sparse.indices.bufferView);
      usedViews.add(a.sparse.values.bufferView);
    }
  }
  for (const im of doc.images ?? []) if (im.bufferView !== undefined) usedViews.add(im.bufferView);
  const viewMap = new Map<number, number>();
  const views: GDoc[] = [];
  const chunks: Uint8Array[] = [];
  let len = 0;
  (doc.bufferViews ?? []).forEach((bv: GDoc, i: number) => {
    if (!usedViews.has(i)) return;
    const pad = pad4(len);
    if (pad) {
      chunks.push(new Uint8Array(pad));
      len += pad;
    }
    const off = bv.byteOffset ?? 0;
    chunks.push(bin.subarray(off, off + bv.byteLength));
    viewMap.set(i, views.length);
    views.push({ ...bv, byteOffset: len });
    len += bv.byteLength;
  });
  for (const a of accessors) {
    if (a.bufferView !== undefined) a.bufferView = viewMap.get(a.bufferView);
    if (a.sparse) {
      a.sparse.indices.bufferView = viewMap.get(a.sparse.indices.bufferView);
      a.sparse.values.bufferView = viewMap.get(a.sparse.values.bufferView);
    }
  }
  for (const im of doc.images ?? []) if (im.bufferView !== undefined) im.bufferView = viewMap.get(im.bufferView);
  doc.bufferViews = views;
  const out = new Uint8Array(len);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

export function optimizeSceneGlb(glb: Uint8Array, sceneMeta: unknown): Uint8Array {
  if (!sceneMeta) return glb;
  const split = splitGlb(glb);
  if (!split) return glb;
  const { doc } = split;
  let bin = instanceSceneMeshes(doc, split.bin);
  dropTangents(doc);
  bin = quantizeAttributes(doc, bin);
  bin = compactGlb(doc, bin);
  return joinGlb(doc, bin);
}
