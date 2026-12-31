import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import type { Mesh } from "@forgen/engine/world";
import { useView } from "./state";

function geometry(mesh: Mesh) {
  const result = new T.BufferGeometry();
  result.setIndex(new T.BufferAttribute(mesh.index, 1));
  result.setAttribute("position", new T.BufferAttribute(mesh.position, 3));
  if (mesh.normal)
    result.setAttribute("normal", new T.BufferAttribute(mesh.normal, 3));
  else result.computeVertexNormals();
  if (mesh.color)
    result.setAttribute("color", new T.BufferAttribute(mesh.color, 4, true));
  result.computeBoundingSphere();
  return result;
}
type Tile = {
  id: number;
  lod: number;
  mesh: Mesh;
  water?: Mesh;
  size?: number;
  height?: number;
  error?: boolean;
};
type Props = {
  code: string;
  scale: number;
  clip: T.Plane[];
  report: (s: string) => void;
};
export function TerrainStream({ code, scale, clip, report }: Props) {
  const root = useRef<T.Group>(null);
  const { camera, invalidate, get } = useThree();
  const draw = useRef<(() => void) | undefined>(undefined);
  const style = useRef<(planes: T.Plane[], wire: boolean) => void>(undefined);
  const { mode, hidden, isolate, select } = useView();
  useEffect(() => {
    const group = root.current!;
    const worker = new Worker(new URL("./world.worker.ts", import.meta.url), {
      type: "module",
    });
    const earth = new T.MeshStandardMaterial({
      side: T.DoubleSide,
      vertexColors: true,
      roughness: 0.92,
    });
    const lake = new T.MeshStandardMaterial({
      side: T.DoubleSide,
      color: new T.Color(0.052, 0.32, 0.44),
      transparent: true,
      opacity: 0.66,
      roughness: 0.18,
      depthWrite: false,
    });
    const levels = new Int8Array(64).fill(-1);
    const parts = new Map<number, T.Mesh[]>();
    let busy = true,
      span = 0,
      height = 0,
      closed = false;
    const target = new T.Vector3();
    // Back-pressure limits uploads to one tile per frame. Keep the stored
    // surface until every tile has a coarse replacement, then refine in place.
    const next = () => {
      if (closed || busy || !span) return;
      const width = span / 8;
      const orthographic = camera instanceof T.OrthographicCamera;
      const range = orthographic
        ? get().size.height / camera.zoom
        : Math.max(0.01 * span, Math.abs(camera.position.y - height * 0.38));
      camera.getWorldDirection(target);
      const distance =
        Math.abs(target.y) > 0.02
          ? (height * 0.38 - camera.position.y) / target.y
          : span;
      target.multiplyScalar(Math.max(0, distance)).add(camera.position);
      let best = Infinity,
        id = -1,
        lod = 3;
      const initial = parts.size < 64;
      for (let i = 0; i < 64; i++) {
        const dx = ((i % 8) - 3.5) * width - target.x,
          dz = ((i >> 3) - 3.5) * width - target.z;
        const radius = Math.hypot(dx, dz, range * 0.4) / width;
        const desired = initial
          ? 3
          : radius < 1.45
            ? 0
            : radius < 2.8
              ? 1
              : radius < 5.4
                ? 2
                : 3;
        if (desired === levels[i] || radius >= best) continue;
        best = radius;
        id = i;
        lod = desired;
      }
      if (id < 0) return;
      busy = true;
      worker.postMessage({ id, lod, scale });
    };
    function dispose(id: number) {
      for (const mesh of parts.get(id) ?? []) {
        group.remove(mesh);
        mesh.geometry.dispose();
      }
      parts.delete(id);
    }
    function fail() {
      if (!closed) {
        busy = true;
        group.visible = false;
        report("Tile loading failed · showing preview");
        worker.terminate();
        invalidate();
      }
    }
    worker.onerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Tile>) => {
      if (closed) return;
      if (data.error) return fail();
      busy = false;
      if (data.size) {
        span = data.size;
        height = data.height!;
        next();
        return;
      }
      const { id, lod } = data;
      const pieces = [new T.Mesh(geometry(data.mesh), earth)];
      if (data.water) pieces.push(new T.Mesh(geometry(data.water), lake));
      dispose(id);
      for (const mesh of pieces) {
        mesh.name = "tile_" + id + "_LOD" + lod;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
      levels[id] = lod;
      parts.set(id, pieces);
      if (parts.size < 64) {
        next();
        return;
      }
      group.visible = true;
      report("64 tiles · Adaptive LOD");
      invalidate();
    };
    style.current = (planes, wire) => {
      for (const m of [earth, lake]) {
        m.wireframe = wire;
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      }
      invalidate();
    };
    report("Preparing terrain…");
    group.visible = false;
    draw.current = next;
    worker.postMessage({ code, scale });
    return () => {
      closed = true;
      worker.terminate();
      draw.current = undefined;
      style.current = undefined;
      for (const id of parts.keys()) dispose(id);
      earth.dispose();
      lake.dispose();
    };
  }, [code, scale, camera, report, invalidate, get]);
  useEffect(
    () => style.current?.(clip, mode === "Wireframe"),
    [clip, mode, code, scale, camera, get],
  );
  useFrame(() => draw.current?.());
  return (
    <group
      visible={
        !hidden.includes("land_0_0") && (!isolate || isolate === "land_0_0")
      }
    >
      <group
        ref={root}
        onClick={(event) => {
          if (event.delta < 4) {
            event.stopPropagation();
            select("land_0_0");
          }
        }}
      />
    </group>
  );
}
