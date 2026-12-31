import type { ScultaObservation } from "sculta-3d";
import type { Vec } from "../../shared/src/index";
export function summarize(o: ScultaObservation) {
  // Bundled CC0 organic assets (bundled_* parts) keep their source topology:
  // hair cards, mane and tail strands and cloth shells are intentionally open.
  // They only need finite geometry; generated parts stay fully checked.
  const parts = Object.entries(o.parts)
    .filter(
      ([name, p]) =>
        !(name.startsWith("bundled_") && p.nan_verts === 0 && p.tris > 0),
    )
    .map(([, p]) => p);
  const allParts = Object.values(o.parts);
  if (
    !o.ok ||
    !allParts.length ||
    o.boolean_approximate ||
    parts.some(
      (p) =>
        !p.watertight ||
        p.non_manifold_edges ||
        p.boundary_edges ||
        p.nan_verts ||
        !Number.isFinite(p.volume) ||
        p.volume <= 0,
    )
  )
    throw Error(o.ok ? "Expected a nonempty watertight solid" : o.text);
  const size = [0, 1, 2].map(
    (i) =>
      Math.max(...allParts.map((p) => p.bbox_max[i])) -
      Math.min(...allParts.map((p) => p.bbox_min[i])),
  ) as Vec;
  return {
    faces: allParts.reduce((n, p) => n + p.faces, 0),
    tris:
      (o as ScultaObservation & { sceneTris?: number }).sceneTris ??
      allParts.reduce((n, p) => n + p.tris, 0),
    parts: allParts.length,
    watertight: parts.length === allParts.length,
    size,
  };
}
export function mapNodes(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (
    dv.getUint32(0, true) !== 0x46546c67 ||
    dv.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error("Invalid GLB");
  const doc = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true))),
  ) as {
    nodes: {
      name?: string;
      children?: number[];
      mesh?: number;
      extras?: { sculta?: unknown };
    }[];
    scenes: { nodes: number[] }[];
    scene?: number;
  };
  const sources = new Map<number, string>(),
    seen = new Set<number>();
  for (const n of doc.nodes)
    if (n.mesh !== undefined && n.extras?.sculta && n.name)
      sources.set(n.mesh, n.name);
  const result: {
    index: number;
    node: string;
    part: string;
    group: string;
    instance: boolean;
  }[] = [];
  function walk(i: number, path: string[]) {
    if (seen.has(i)) return;
    seen.add(i);
    const n = doc.nodes[i],
      name = n.name ?? "";
    if (n.mesh !== undefined)
      result.push({
        index: i,
        node: name,
        part: n.extras?.sculta ? name : (sources.get(n.mesh) ?? name),
        group: path.join("/"),
        instance: !n.extras?.sculta,
      });
    for (const child of n.children ?? [])
      walk(child, name ? [...path, name] : path);
  }
  for (const i of doc.scenes[doc.scene ?? 0].nodes) walk(i, []);
  return result;
}
