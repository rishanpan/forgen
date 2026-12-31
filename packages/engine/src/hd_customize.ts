// On-the-fly deterministic customization for HD bundled assets:
// - Per-part colour parsing & material tinting (paint, trim, wheel, fur, top, bottom)
// - Skeletal animation clip & humanoid pose baking into static glTF vertices
// - Procedural sit pose for unrigged quadrupeds
// - Car wheel scale & ride height tweaks
// - GLB copyright attribution injection

export type Rgb = [number, number, number];

export interface HdCustomization {
  asset?: string;
  paint?: Rgb;
  trim?: Rgb;
  wheel?: Rgb;
  fur?: Rgb;
  top?: Rgb;
  bottom?: Rgb;
  pose?: string;
  wheelScale?: number;
  rideHeight?: number;
  copyright?: string;
}

const NAMED_COLORS: Record<string, Rgb> = {
  red: [0.76, 0.05, 0.04],
  crimson: [0.64, 0.04, 0.08],
  scarlet: [0.82, 0.09, 0.05],
  maroon: [0.38, 0.04, 0.06],
  burgundy: [0.42, 0.05, 0.12],
  blue: [0.06, 0.24, 0.72],
  cobalt: [0.05, 0.22, 0.68],
  navy: [0.05, 0.1, 0.28],
  sky: [0.25, 0.56, 0.88],
  teal: [0.06, 0.44, 0.48],
  cyan: [0.08, 0.65, 0.76],
  green: [0.09, 0.42, 0.18],
  forest: [0.07, 0.28, 0.12],
  olive: [0.34, 0.38, 0.15],
  emerald: [0.05, 0.48, 0.26],
  yellow: [0.88, 0.72, 0.06],
  gold: [0.78, 0.6, 0.16],
  amber: [0.85, 0.48, 0.06],
  orange: [0.88, 0.34, 0.05],
  purple: [0.42, 0.12, 0.62],
  violet: [0.46, 0.16, 0.72],
  pink: [0.86, 0.36, 0.56],
  white: [0.92, 0.92, 0.92],
  pearl: [0.88, 0.88, 0.9],
  ivory: [0.9, 0.87, 0.78],
  silver: [0.68, 0.71, 0.75],
  gray: [0.42, 0.44, 0.47],
  grey: [0.42, 0.44, 0.47],
  graphite: [0.22, 0.24, 0.27],
  charcoal: [0.16, 0.17, 0.19],
  black: [0.06, 0.06, 0.07],
  brown: [0.38, 0.22, 0.12],
  chestnut: [0.46, 0.18, 0.09],
  bay: [0.44, 0.2, 0.1],
  tan: [0.68, 0.54, 0.36],
  beige: [0.76, 0.68, 0.54],
  cream: [0.88, 0.82, 0.68],
  bronze: [0.54, 0.36, 0.18],
  chrome: [0.85, 0.87, 0.9],
  gunmetal: [0.26, 0.29, 0.33],
};

export const HD_COLOR_OPTIONS = [
  "default",
  "red",
  "blue",
  "green",
  "black",
  "white",
  "silver",
  "gray",
  "yellow",
  "orange",
  "navy",
  "forest",
  "gold",
  "brown",
  "tan",
  "burgundy",
  "purple",
  "teal",
  "charcoal",
  "bronze",
  "chrome",
  "crimson",
  "cobalt",
] as const;

export function parseColorRgb(color?: string): Rgb | undefined {
  if (!color || color === "default" || color === "none") return undefined;
  const low = color.trim().toLowerCase();
  if (low in NAMED_COLORS) return NAMED_COLORS[low];
  const hex = /^#?([0-9a-f]{6})$/i.exec(low);
  if (hex) {
    const v = parseInt(hex[1], 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }
  return undefined;
}

export function extractHdCustomization(script: string): HdCustomization | undefined {
  for (const line of script.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("# @forgen-hd ")) {
      try {
        return JSON.parse(trimmed.slice("# @forgen-hd ".length)) as HdCustomization;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Minimal GLB reader / writer & math helpers for pose baking and wheel tweaks
// ---------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GDoc = Record<string, any>;

function readGlb(bytes: Uint8Array): { doc: GDoc; bin: Uint8Array } | null {
  if (bytes.length < 20) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return null;
  const jlen = dv.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jlen))) as GDoc;
  return { doc, bin: bytes.subarray(20 + jlen + 8) };
}

function writeGlb(doc: GDoc, bin: Uint8Array): Uint8Array {
  const bp = (4 - (bin.length % 4)) % 4;
  const binLen = bin.length + bp;
  doc.buffers = [{ byteLength: binLen }];
  let json: Uint8Array = new TextEncoder().encode(JSON.stringify(doc));
  const jp = (4 - (json.length % 4)) % 4;
  if (jp) {
    const j2 = new Uint8Array(json.length + jp);
    j2.set(json);
    j2.fill(0x20, json.length);
    json = j2;
  }
  const total = 12 + 8 + json.length + 8 + binLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  const bo = 20 + json.length;
  dv.setUint32(bo, binLen, true);
  dv.setUint32(bo + 4, 0x004e4942, true);
  out.set(bin, bo + 8);
  return out;
}

const TYPE_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(doc: GDoc, bin: Uint8Array, idx: number): Float32Array {
  const a = doc.accessors[idx];
  const bv = doc.bufferViews[a.bufferView];
  const n = TYPE_N[a.type];
  const ct: number = a.componentType;
  const cs = ct === 5120 || ct === 5121 ? 1 : ct === 5122 || ct === 5123 ? 2 : 4;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const stride = bv.byteStride || n * cs;
  const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const out = new Float32Array(a.count * n);
  for (let i = 0; i < a.count; i++) {
    for (let k = 0; k < n; k++) {
      const o = start + i * stride + k * cs;
      let v =
        ct === 5126 ? dv.getFloat32(o, true) :
        ct === 5123 ? dv.getUint16(o, true) :
        ct === 5122 ? dv.getInt16(o, true) :
        ct === 5121 ? dv.getUint8(o) :
        ct === 5120 ? dv.getInt8(o) :
        dv.getUint32(o, true);
      if (a.normalized && ct !== 5126) {
        if (ct === 5121) v /= 255;
        else if (ct === 5123) v /= 65535;
        else if (ct === 5120) v = Math.max(v / 127, -1);
        else if (ct === 5122) v = Math.max(v / 32767, -1);
      }
      out[i * n + k] = v;
    }
  }
  return out;
}

// Column-major 4x4 matrix helpers (matching glTF spec)
type Mat4 = Float64Array;

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4FromTrs(t: number[], q: number[], s: number[]): Mat4 {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const [sx, sy, sz] = s;
  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * sx;
  m[1] = (xy + wz) * sx;
  m[2] = (xz - wy) * sx;
  m[3] = 0;
  m[4] = (xy - wz) * sy;
  m[5] = (1 - (xx + zz)) * sy;
  m[6] = (yz + wx) * sy;
  m[7] = 0;
  m[8] = (xz + wy) * sz;
  m[9] = (yz - wx) * sz;
  m[10] = (1 - (xx + yy)) * sz;
  m[11] = 0;
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  m[15] = 1;
  return m;
}

function quatFromEulerXYZ(rxDeg: number, ryDeg: number, rzDeg: number): [number, number, number, number] {
  const rx = (rxDeg * Math.PI) / 360;
  const ry = (ryDeg * Math.PI) / 360;
  const rz = (rzDeg * Math.PI) / 360;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function quatMul(a: number[], b: number[]): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  const x = aw * bx + ax * bw + ay * bz - az * by;
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const z = aw * bz + ax * by - ay * bx + az * bw;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

function quatSlerp(a: number[], b: number[], t: number): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  let [bx, by, bz, bw] = b;
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    const x = ax + t * (bx - ax);
    const y = ay + t * (by - ay);
    const z = az + t * (bz - az);
    const w = aw + t * (bw - aw);
    const len = Math.hypot(x, y, z, w) || 1;
    return [x / len, y / len, z / len, w / len];
  }
  const theta = Math.acos(Math.min(1, dot));
  const sinT = Math.sin(theta);
  const w0 = Math.sin((1 - t) * theta) / sinT;
  const w1 = Math.sin(t * theta) / sinT;
  return [w0 * ax + w1 * bx, w0 * ay + w1 * by, w0 * az + w1 * bz, w0 * aw + w1 * bw];
}

// Humanoid pose presets (Euler degrees applied locally to Godot-humanoid bones on Rocketbox)
// Rocketbox default rest is T-pose; "standing" lowers arms to a natural relaxed stance.
const HUMANOID_POSES: Record<string, Record<string, [number, number, number]>> = {
  standing: {
    LeftUpperArm: [0, 36, -6],
    LeftLowerArm: [0, 6, -10],
    RightUpperArm: [0, -36, -6],
    RightLowerArm: [0, -6, -10],
    LeftUpperLeg: [0, 0, -2],
    RightUpperLeg: [0, 0, 2],
    Head: [0, 4, 0],
  },
  walking: {
    LeftUpperArm: [24, 0, -64],
    LeftLowerArm: [-22, 0, 0],
    RightUpperArm: [26, 0, -64],
    RightLowerArm: [-18, 0, 0],
    LeftUpperLeg: [-24, 0, -2],
    LeftLowerLeg: [18, 0, 0],
    RightUpperLeg: [22, 0, 2],
    RightLowerLeg: [12, 0, 0],
    Spine: [4, 6, 0],
  },
  running: {
    LeftUpperArm: [48, 0, -58],
    LeftLowerArm: [-70, 0, 0],
    RightUpperArm: [44, 0, -58],
    RightLowerArm: [-65, 0, 0],
    LeftUpperLeg: [-44, 0, 0],
    LeftLowerLeg: [52, 0, 0],
    RightUpperLeg: [36, 0, 0],
    RightLowerLeg: [40, 0, 0],
    Spine: [14, 0, 0],
  },
  sitting: {
    LeftUpperArm: [-18, 0, -62],
    LeftLowerArm: [-48, 0, 0],
    RightUpperArm: [-18, 0, -62],
    RightLowerArm: [-48, 0, 0],
    LeftUpperLeg: [-84, 0, -4],
    LeftLowerLeg: [86, 0, 0],
    RightUpperLeg: [-84, 0, 4],
    RightLowerLeg: [86, 0, 0],
    Spine: [-4, 0, 0],
  },
  waving: {
    LeftUpperArm: [0, 0, -68],
    LeftLowerArm: [0, 10, -8],
    RightUpperArm: [-16, 0, -42],
    RightLowerArm: [0, 0, -74],
    Head: [-4, -8, 4],
  },
  heroic: {
    LeftUpperArm: [6, 0, -52],
    LeftLowerArm: [-30, 0, 24],
    RightUpperArm: [6, 0, -52],
    RightLowerArm: [-30, 0, -24],
    LeftUpperLeg: [0, 0, -10],
    RightUpperLeg: [0, 0, 10],
    Chest: [-6, 0, 0],
    Head: [-5, 6, 0],
  },
  crouching: {
    LeftUpperArm: [-24, 0, -58],
    LeftLowerArm: [-52, 0, 0],
    RightUpperArm: [-24, 0, -58],
    RightLowerArm: [-52, 0, 0],
    LeftUpperLeg: [-66, 0, -4],
    LeftLowerLeg: [92, 0, 0],
    RightUpperLeg: [-42, 0, 4],
    RightLowerLeg: [74, 0, 0],
    Spine: [22, 0, 0],
  },
};

function sampleAnimClip(doc: GDoc, bin: Uint8Array, clip: GDoc, fraction: number): Map<number, { t?: number[]; r?: number[]; s?: number[] }> {
  const overrides = new Map<number, { t?: number[]; r?: number[]; s?: number[] }>();
  let maxTime = 0;
  for (const s of clip.samplers ?? []) {
    const inp = doc.accessors[s.input];
    if (inp?.max?.[0] && inp.max[0] > maxTime) maxTime = inp.max[0];
  }
  const time = maxTime * fraction;
  for (const ch of clip.channels ?? []) {
    const target = ch.target;
    if (target?.node === undefined) continue;
    const sampler = clip.samplers[ch.sampler];
    const times = readAccessor(doc, bin, sampler.input);
    const vals = readAccessor(doc, bin, sampler.output);
    const path = target.path as string;
    const dim = path === "rotation" ? 4 : 3;
    if (!times.length) continue;
    let i0 = 0;
    while (i0 + 1 < times.length && times[i0 + 1] <= time) i0++;
    const i1 = Math.min(i0 + 1, times.length - 1);
    const dt = times[i1] - times[i0];
    const alpha = dt > 1e-6 ? Math.max(0, Math.min(1, (time - times[i0]) / dt)) : 0;
    const v0 = Array.from(vals.subarray(i0 * dim, (i0 + 1) * dim));
    const v1 = Array.from(vals.subarray(i1 * dim, (i1 + 1) * dim));
    const entry = overrides.get(target.node) ?? {};
    if (path === "rotation") {
      entry.r = quatSlerp(v0, v1, alpha);
    } else if (path === "translation") {
      entry.t = [0, 1, 2].map((k) => v0[k] + alpha * (v1[k] - v0[k]));
    } else if (path === "scale") {
      entry.s = [0, 1, 2].map((k) => v0[k] + alpha * (v1[k] - v0[k]));
    }
    overrides.set(target.node, entry);
  }
  return overrides;
}

/**
 * Bake a skeletal animation clip (for rigged animals) or humanoid pose (for Rocketbox humans)
 * or procedural sit bend (for unrigged quadrupeds) into static glTF geometry.
 */
export function bakeGlbPose(bytes: Uint8Array, pose: string | undefined): Uint8Array {
  const g = readGlb(bytes);
  if (!g) return bytes;
  const { doc, bin } = g;
  const normPose = (pose ?? "").trim().toLowerCase();
  const hasSkins = Array.isArray(doc.skins) && doc.skins.length > 0;
  const anims: GDoc[] = doc.animations ?? [];

  // 1. Unrigged quadruped procedural sit bend (e.g. "a husky sitting")
  if (!hasSkins) {
    if (normPose === "sit" || normPose === "sitting") {
      return bakeProceduralQuadrupedSit(doc, bin);
    }
    return bytes;
  }

  // 2. Rigged GLB: choose either animation clip OR humanoid bone pose
  const nodes: GDoc[] = doc.nodes ?? [];
  let overrides = new Map<number, { t?: number[]; r?: number[]; s?: number[] }>();

  if (anims.length > 0) {
    if (!normPose || normPose === "default") return bytes;
    const wanted = normPose === "sitting" ? "sit" : normPose === "howling" ? "howl" : normPose === "running" ? "run" : normPose === "walking" ? "walk" : normPose === "jumping" ? "jump" : normPose === "sleeping" ? "sleep" : normPose === "eating" ? "eat" : normPose;
    const clip =
      anims.find((a) => (a.name ?? "").toLowerCase() === wanted) ??
      anims.find((a) => (a.name ?? "").toLowerCase().includes(wanted)) ??
      anims[0];
    const frac = wanted === "sit" || wanted === "sleep" || wanted === "howl" ? 0.65 : 0.42;
    overrides = sampleAnimClip(doc, bin, clip, frac);
  } else {
    // Rigged humanoid (Rocketbox): default to natural "standing" pose instead of T-pose
    const presetKey = normPose && normPose !== "default" ? (HUMANOID_POSES[normPose] ? normPose : "standing") : "standing";
    const preset = HUMANOID_POSES[presetKey];
    if (!preset) return bytes;
    for (let i = 0; i < nodes.length; i++) {
      const name = nodes[i].name as string | undefined;
      if (!name || !(name in preset)) continue;
      const [rx, ry, rz] = preset[name];
      const baseR = nodes[i].rotation ?? [0, 0, 0, 1];
      const deltaQ = quatFromEulerXYZ(rx, ry, rz);
      overrides.set(i, { r: quatMul(baseR, deltaQ) });
    }
  }

  if (overrides.size === 0) return bytes;

  // Compute world matrices for every node with overrides applied
  const parent = new Map<number, number>();
  for (let i = 0; i < nodes.length; i++) {
    for (const c of nodes[i].children ?? []) parent.set(c, i);
  }
  const world = new Map<number, Mat4>();
  const getWorld = (i: number): Mat4 => {
    const cached = world.get(i);
    if (cached) return cached;
    const n = nodes[i];
    const ov = overrides.get(i);
    let M: Mat4;
    if (!ov && n.matrix) {
      M = new Float64Array(n.matrix);
    } else {
      const t = ov?.t ?? n.translation ?? [0, 0, 0];
      const r = ov?.r ?? n.rotation ?? [0, 0, 0, 1];
      const s = ov?.s ?? n.scale ?? [1, 1, 1];
      M = mat4FromTrs(t, r, s);
    }
    const p = parent.get(i);
    const W = p !== undefined ? mat4Mul(getWorld(p), M) : M;
    world.set(i, W);
    return W;
  };
  for (let i = 0; i < nodes.length; i++) getWorld(i);

  // Append skinned POSITION arrays as new bufferViews/accessors (clean, no corruption of shared buffers)
  const extra: Uint8Array[] = [];
  const binPad = (4 - (bin.length % 4)) % 4;
  let curOff = bin.length + binPad;
  if (binPad) extra.push(new Uint8Array(binPad));

  let minY = Infinity;
  const skinnedAccs: Float32Array[] = [];

  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    if (n.mesh === undefined || n.skin === undefined) continue;
    const skin = doc.skins[n.skin];
    const joints: number[] = skin.joints ?? [];
    const ibms = skin.inverseBindMatrices !== undefined ? readAccessor(doc, bin, skin.inverseBindMatrices) : null;
    const jointMats: Mat4[] = joints.map((ji, k) => {
      const Wj = getWorld(ji);
      if (!ibms) return Wj;
      const ibm = new Float64Array(ibms.subarray(k * 16, (k + 1) * 16));
      return mat4Mul(Wj, ibm);
    });

    const mesh = doc.meshes[n.mesh];
    // Deduplicate by original POSITION accessor index so split top/bottom primitives share one skinned buffer
    const remappedPos = new Map<number, number>();
    for (const prim of mesh.primitives ?? []) {
      const attrs = prim.attributes ?? {};
      const posIdx = attrs.POSITION;
      const jIdx = attrs.JOINTS_0;
      const wIdx = attrs.WEIGHTS_0;
      if (posIdx === undefined || jIdx === undefined || wIdx === undefined) continue;
      if (remappedPos.has(posIdx)) {
        attrs.POSITION = remappedPos.get(posIdx)!;
        delete attrs.JOINTS_0;
        delete attrs.WEIGHTS_0;
        continue;
      }
      const pos = readAccessor(doc, bin, posIdx);
      const jnt = readAccessor(doc, bin, jIdx);
      const wgt = readAccessor(doc, bin, wIdx);
      const vcount = pos.length / 3;
      const outPos = new Float32Array(pos.length);
      for (let v = 0; v < vcount; v++) {
        const px = pos[v * 3], py = pos[v * 3 + 1], pz = pos[v * 3 + 2];
        let ox = 0, oy = 0, oz = 0, wsum = 0;
        for (let k = 0; k < 4; k++) {
          const w = wgt[v * 4 + k];
          if (w <= 0) continue;
          const jm = jointMats[Math.round(jnt[v * 4 + k])];
          if (!jm) continue;
          ox += w * (jm[0] * px + jm[4] * py + jm[8] * pz + jm[12]);
          oy += w * (jm[1] * px + jm[5] * py + jm[9] * pz + jm[13]);
          oz += w * (jm[2] * px + jm[6] * py + jm[10] * pz + jm[14]);
          wsum += w;
        }
        if (wsum > 1e-5) {
          ox /= wsum; oy /= wsum; oz /= wsum;
        } else {
          ox = px; oy = py; oz = pz;
        }
        outPos[v * 3] = ox;
        outPos[v * 3 + 1] = oy;
        outPos[v * 3 + 2] = oz;
        if (oy < minY) minY = oy;
      }
      skinnedAccs.push(outPos);
      // Placeholder: we'll shift Y by -minY after scanning all skinned meshes, then push bufferView
      const newAccIdx = doc.accessors.length;
      doc.accessors.push({ _pending: outPos });
      remappedPos.set(posIdx, newAccIdx);
      attrs.POSITION = newAccIdx;
      delete attrs.JOINTS_0;
      delete attrs.WEIGHTS_0;
      delete attrs.NORMAL; // let loader recompute clean normals
    }
    delete n.skin;
    // Clear local node transform since skinned positions are already in world space
    delete n.translation;
    delete n.rotation;
    delete n.scale;
    delete n.matrix;
  }

  // Ground skinned vertices cleanly at Y=0 and finalize accessors
  const shiftY = Number.isFinite(minY) ? -minY : 0;
  for (let i = 0; i < doc.accessors.length; i++) {
    const a = doc.accessors[i];
    if (!a._pending) continue;
    const arr: Float32Array = a._pending;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity;
    let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let v = 0; v < arr.length; v += 3) {
      arr[v + 1] += shiftY;
      const x = arr[v], y = arr[v + 1], z = arr[v + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const raw = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (curOff % 4)) % 4;
    if (pad) { extra.push(new Uint8Array(pad)); curOff += pad; }
    const bvi = doc.bufferViews.length;
    doc.bufferViews.push({ buffer: 0, byteOffset: curOff, byteLength: raw.length, target: 34962 });
    extra.push(raw);
    curOff += raw.length;
    doc.accessors[i] = {
      bufferView: bvi,
      componentType: 5126,
      count: arr.length / 3,
      type: "VEC3",
      min: [x0, y0, z0],
      max: [x1, y1, z1],
    };
  }

  // Flatten root scene to just the mesh nodes (already in world space)
  const meshNodes: number[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].mesh !== undefined) {
      delete nodes[i].children;
      meshNodes.push(i);
    }
  }
  if (meshNodes.length > 0 && doc.scenes?.[doc.scene ?? 0]) {
    doc.scenes[doc.scene ?? 0].nodes = meshNodes;
  }
  delete doc.skins;
  delete doc.animations;

  const outBin = new Uint8Array(curOff);
  outBin.set(bin);
  let p = bin.length;
  for (const c of extra) {
    outBin.set(c, p);
    p += c.length;
  }
  return writeGlb(doc, outBin);
}

/**
 * Smooth anatomical sit deformation for unrigged quadrupeds (e.g. Siberian Husky).
 * Keeps front paws planted while lowering hindquarters to the ground and pitching
 * the spine/chest up into an alert sitting posture.
 */
function bakeProceduralQuadrupedSit(doc: GDoc, bin: Uint8Array): Uint8Array {
  const extra: Uint8Array[] = [];
  const binPad = (4 - (bin.length % 4)) % 4;
  let curOff = bin.length + binPad;
  if (binPad) extra.push(new Uint8Array(binPad));

  for (const mesh of doc.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const posIdx = prim.attributes?.POSITION;
      if (posIdx === undefined) continue;
      const pos = readAccessor(doc, bin, posIdx);
      let zMin = Infinity, zMax = -Infinity, yMin = Infinity, yMax = -Infinity;
      for (let i = 0; i < pos.length; i += 3) {
        const y = pos[i + 1], z = pos[i + 2];
        if (z < zMin) zMin = z; if (z > zMax) zMax = z;
        if (y < yMin) yMin = y; if (y > yMax) yMax = y;
      }
      const zSpan = Math.max(1e-4, zMax - zMin);
      const ySpan = Math.max(1e-4, yMax - yMin);
      const out = new Float32Array(pos.length);
      let nyMin = Infinity;
      // Detect head end (highest vertex Y is ear/head tip!)
      let headZ = zMax, bestY = -Infinity;
      for (let i = 0; i < pos.length; i += 3) {
        if (pos[i + 1] > bestY) { bestY = pos[i + 1]; headZ = pos[i + 2]; }
      }
      const headAtMaxZ = (headZ - zMin) > (zMax - headZ);
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        // u = 0 at nose/head, 1 at rump/tail
        const u = headAtMaxZ
          ? Math.max(0, Math.min(1, (zMax - z) / zSpan))
          : Math.max(0, Math.min(1, (z - zMin) / zSpan));
        // Smooth weight for hindquarters (starts behind shoulders at u=0.32)
        const rear = Math.max(0, Math.min(1, (u - 0.22) / 0.55));
        const s = rear * rear * (3 - 2 * rear);
        // Drop hindquarters smoothly to sit on the ground & lift chest/head alertly
        const dropY = s * ySpan * 0.58;
        const liftFront = (1 - s) * Math.max(0, (y - yMin) / ySpan - 0.25) * ySpan * 0.22;
        const tuckZ = (headAtMaxZ ? 1 : -1) * s * zSpan * 0.26;
        const ny = Math.max(yMin, y - dropY + liftFront);
        const nz = z + tuckZ;
        out[i] = x;
        out[i + 1] = ny;
        out[i + 2] = nz;
        if (ny < nyMin) nyMin = ny;
      }
      const shift = Number.isFinite(nyMin) ? -nyMin : 0;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity;
      let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < out.length; i += 3) {
        out[i + 1] += shift;
        const x = out[i], y = out[i + 1], z = out[i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      const raw = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
      const pad = (4 - (curOff % 4)) % 4;
      if (pad) { extra.push(new Uint8Array(pad)); curOff += pad; }
      const bvi = doc.bufferViews.length;
      doc.bufferViews.push({ buffer: 0, byteOffset: curOff, byteLength: raw.length, target: 34962 });
      extra.push(raw);
      curOff += raw.length;
      const newAcc = doc.accessors.length;
      doc.accessors.push({
        bufferView: bvi,
        componentType: 5126,
        count: out.length / 3,
        type: "VEC3",
        min: [x0, y0, z0],
        max: [x1, y1, z1],
      });
      prim.attributes.POSITION = newAcc;
      delete prim.attributes.NORMAL;
    }
  }
  const outBin = new Uint8Array(curOff);
  outBin.set(bin);
  let p = bin.length;
  for (const c of extra) { outBin.set(c, p); p += c.length; }
  return writeGlb(doc, outBin);
}

/**
 * Tweak Wheel_FL/FR/RL/RR scale and chassis ride height on an HD car GLB.
 */
export function tweakCarWheels(
  bytes: Uint8Array,
  wheelScale = 1,
  rideHeight = 0,
): Uint8Array {
  if (Math.abs(wheelScale - 1) < 1e-3 && Math.abs(rideHeight) < 1e-3) return bytes;
  const g = readGlb(bytes);
  if (!g) return bytes;
  const { doc, bin } = g;
  let changed = false;
  for (const n of doc.nodes ?? []) {
    const name: string = n.name ?? "";
    if (name.startsWith("Wheel_") && !name.endsWith("_part")) {
      if (Math.abs(wheelScale - 1) >= 1e-3) {
        const s = n.scale ?? [1, 1, 1];
        n.scale = [s[0] * wheelScale, s[1] * wheelScale, s[2] * wheelScale];
        changed = true;
      }
    } else if (name === "forgen_norm_root" && Math.abs(rideHeight) >= 1e-3) {
      const t = n.translation ?? [0, 0, 0];
      n.translation = [t[0], t[1] + rideHeight, t[2]];
      changed = true;
    }
  }
  return changed ? writeGlb(doc, bin) : bytes;
}
