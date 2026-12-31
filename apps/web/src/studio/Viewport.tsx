import "@/render/render.css";
import { RenderPanel } from "@/render/RenderPanel";
import { RenderScene } from "@/render/RenderScene";
import { releaseMaterialProceduralMaps } from "@/render/materials";
import {
  QUALITY_PRESETS,
  isPostProcessingNeeded,
  resolveEffectiveLayers,
} from "@/render/presets";
import { useRenderStore } from "@/render/store";
import type { RenderSceneHandle } from "@/render/types";
import { TerrainStream } from "./TerrainStream";
import { mapNodes } from "@forgen/engine";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import {
  OrbitControls,
  TransformControls,
  Edges,
  Outlines,
  Grid,
} from "@react-three/drei";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { studioView } from "./lighting";
import * as T from "three";
import {
  Axis3D,
  Box,
  ChevronDown,
  Focus,
  Grid2X2,
  Magnet,
  Minus,
  MousePointer2,
  Move3D,
  Plus,
  Redo2,
  Rotate3D,
  Scaling,
  Slice,
  Undo2,
} from "lucide-react";
import { Action, Icon, Menu, Separator, Failure } from "@/components/ui";
import { num, pretty } from "@/lib/utils";
import { toMeters, useView, type Tool, type View } from "./state";
import type { SceneData } from "./geometry";
import type { Vec } from "@forgen/shared";

export type Transform = (
  tool: Exclude<Tool, "select">,
  delta: Vec,
  center: Vec,
) => void;

type Props = {
  data?: SceneData;
  onTransform: Transform;
  disabled: boolean;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
};

type Piece = {
  mesh: T.Mesh;
  name: string;
  index: number;
  center: T.Vector3;
  instance: boolean;
};

const direction: Record<View, Vec> = {
  iso: studioView,
  front: [0, 0, 1],
  right: [1, 0, 0],
  top: [0, 1, 0.00001],
};

const baseEmissiveHex = new WeakMap<T.Material, number>();

async function loadModel(data: SceneData) {
  const nodes = mapNodes(data.bytes);
  const byIndex = new Map(nodes.map((n) => [n.index, n]));
  const byName = new Map(nodes.map((n) => [n.node, n]));
  const doc = await new GLTFLoader().parseAsync(data.bytes.slice().buffer, "");
  doc.scene.updateMatrixWorld(true);
  const pieces: Piece[] = [];
  const bounds = new T.Box3();
  const repeats = new Map<string, { objects: T.Mesh[]; name: string }>();
  doc.scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    const index = doc.parser.associations.get(o)?.nodes;
    const n =
      (index !== undefined ? byIndex.get(index) : undefined) ??
      byName.get(o.name);
    if (n?.instance) {
      const name = n.part === n.node ? n.part.replace(/_\d+$/, "") : n.part;
      const key = o.geometry.uuid + ":" + name;
      const batch = repeats.get(key) ?? { objects: [], name };
      batch.objects.push(o);
      repeats.set(key, batch);
      return;
    }
    const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
    geometry.computeBoundingBox();
    const center = geometry.boundingBox!.getCenter(new T.Vector3());
    bounds.union(geometry.boundingBox!);
    geometry.translate(-center.x, -center.y, -center.z);
    const mat = (o.material as T.MeshStandardMaterial).clone();
    mat.envMapIntensity = 0.92;
    const mesh = new T.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.copy(center);
    pieces.push({
      mesh,
      name: n?.part ?? o.name,
      index: pieces.length,
      center,
      instance: !!n?.instance,
    });
  });
  for (const { objects, name } of repeats.values()) {
    const first = objects[0];
    const mesh = new T.InstancedMesh(
      first.geometry,
      (first.material as T.MeshStandardMaterial).clone(),
      objects.length,
    );
    objects.forEach((o, i) => mesh.setMatrixAt(i, o.matrixWorld));
    mesh.computeBoundingBox();
    bounds.union(mesh.boundingBox!);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    pieces.push({
      mesh,
      name,
      center: mesh.boundingBox!.getCenter(new T.Vector3()),
      instance: true,
      index: pieces.length,
    });
  }
  if (!pieces.length) throw Error("No visible geometry in the model.");
  return {
    pieces,
    bounds,
    units: data.units,
    bytes: data.bytes,
    world: data.world,
  };
}

type Model = Awaited<ReturnType<typeof loadModel>>;

function ClippingSetup() {
  const { gl } = useThree();
  useEffect(() => {
    gl.localClippingEnabled = true;
  }, [gl]);
  return null;
}

function PieceView({
  piece,
  clip,
  onTransform,
  disabled,
  unit,
  drag,
}: {
  piece: Piece;
  clip: T.Plane[];
  onTransform: Transform;
  disabled: boolean;
  unit: number;
  drag: RefObject<boolean>;
}) {
  const { selected, tool, mode, select, hidden, locked, isolate, angle, snap } =
    useView();
  const { name, mesh, center } = piece;
  const active = selected === name;
  const [hover, setHover] = useState(false);
  const { invalidate } = useThree();
  const visible = !hidden.includes(name) && (!isolate || name === isolate);
  useLayoutEffect(() => {
    const mat = mesh.material as T.MeshStandardMaterial;
    mat.wireframe = mode === "Wireframe";
    mat.clippingPlanes = clip;
    mat.side = clip.length ? T.DoubleSide : T.FrontSide;
    if (!baseEmissiveHex.has(mat)) {
      baseEmissiveHex.set(mat, mat.emissive.getHex());
    }
    const baseHex = baseEmissiveHex.get(mat) ?? 0;
    mat.emissive.set(hover && !active ? 0x302619 : baseHex);
    mat.needsUpdate = true;
    invalidate();
  }, [mesh, mode, clip, hover, active, invalidate]);
  if (!visible) return null;
  return (
    <>
      <primitive
        object={mesh}
        onPointerOver={(e: { stopPropagation: () => void }) => {
          e.stopPropagation();
          if (!drag.current) setHover(true);
        }}
        onPointerOut={() => setHover(false)}
        onClick={(e: { stopPropagation: () => void; delta: number }) => {
          e.stopPropagation();
          if (!drag.current && e.delta < 4) select(name);
        }}
      >
        {mode === "Edges" && (
          <Edges threshold={24} color="#161614" clippingPlanes={clip} />
        )}
        {active && (
          <Outlines
            thickness={2.4}
            color="#e0874f"
            toneMapped={false}
            clippingPlanes={clip}
          />
        )}
      </primitive>
      {active &&
        !disabled &&
        !piece.instance &&
        tool !== "select" &&
        !locked.includes(name) && (
          <TransformControls
            object={mesh}
            mode={tool}
            size={0.87}
            translationSnap={snap ? unit : null}
            rotationSnap={angle ? Math.PI / 12 : null}
            scaleSnap={snap ? 0.1 : null}
            onMouseDown={() => {
              drag.current = true;
            }}
            onMouseUp={() => {
              const move = mesh.position.clone().sub(center);
              const pivot: Vec = [
                center.x / unit,
                -center.z / unit,
                center.y / unit,
              ];
              const basis = new T.Quaternion().setFromAxisAngle(
                new T.Vector3(1, 0, 0),
                Math.PI / 2,
              );
              const rot = new T.Euler().setFromQuaternion(
                basis
                  .clone()
                  .multiply(mesh.quaternion)
                  .multiply(basis.invert()),
                "ZYX",
              );
              const d: Vec =
                tool === "translate"
                  ? [move.x / unit, -move.z / unit, move.y / unit]
                  : tool === "scale"
                    ? [mesh.scale.x, mesh.scale.z, mesh.scale.y]
                    : ([rot.x, rot.y, rot.z].map(T.MathUtils.radToDeg) as Vec);
              requestAnimationFrame(() => {
                drag.current = false;
              });
              if (
                d.every((x) => Number.isFinite(x)) &&
                d.some((x) => Math.abs(x - (tool === "scale" ? 1 : 0)) > 1e-6)
              ) {
                onTransform(tool, d, pivot);
              }
              mesh.position.copy(center);
              mesh.quaternion.identity();
              mesh.scale.setScalar(1);
              invalidate();
            }}
          />
        )}
    </>
  );
}

function Compass({ host }: { host: RefObject<HTMLCanvasElement | null> }) {
  useFrame(({ camera }) => {
    const ctx = host.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, 160, 160);
    ctx.font = "600 21px Geist";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const rot = camera.quaternion.clone().invert();
    const colors = ["#D9584A", "#8FB573", "#5B8FD9"];
    [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ].forEach((a, i) => {
      const v = new T.Vector3(...a).applyQuaternion(rot);
      ctx.strokeStyle = ctx.fillStyle = colors[i];
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(80, 80);
      ctx.lineTo(80 + 45 * v.x, 80 - 45 * v.y);
      ctx.stroke();
      ctx.fillText("XYZ"[i], 80 + 62 * v.x, 80 - 62 * v.y);
    });
  });
  return null;
}

function World({
  model,
  tiles,
  reportTiles,
  onTransform,
  disabled,
  compass,
  drag,
  sceneHandleRef,
}: {
  model?: Model;
  tiles: string;
  reportTiles: (v: string) => void;
  onTransform: Transform;
  disabled: boolean;
  compass: RefObject<HTMLCanvasElement | null>;
  drag: RefObject<boolean>;
  sceneHandleRef: RefObject<RenderSceneHandle | null>;
}) {
  const { fit, view, ortho, grid, section, axes, zoomStep, selected } =
    useView();
  const { size, camera, invalidate } = useThree();
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const frame = useRef({ distance: 1, zoom: 1, step: zoomStep });
  const { center, span, ground, unit } = useMemo(() => {
    const b =
      model?.bounds ??
      new T.Box3(new T.Vector3(-1, -0.5, -1), new T.Vector3(1, 0.5, 1));
    return {
      center: b.getCenter(new T.Vector3()),
      span: Math.max(...b.getSize(new T.Vector3()).toArray()),
      ground: b.min.y,
      unit: model ? toMeters[model.units] : 1,
    };
  }, [model]);
  const clip = useMemo(
    () => (section ? [new T.Plane(new T.Vector3(-1, 0, 0), center.x)] : []),
    [section, center],
  );
  const init = useRef(false);
  const modelRef = useRef(model);
  const fitRef = useRef("");

  const visiblePieces = useMemo(
    () =>
      (model?.pieces ?? []).filter(
        (p) =>
          !model?.world ||
          !tiles.startsWith("64 tiles") ||
          !["land_0_0", "river", "lake", "sea"].includes(p.name),
      ),
    [model, tiles],
  );

  useLayoutEffect(() => {
    const c = controls.current;
    if (!c) return;
    const signature = [fit, view, ortho, size.width, size.height].join("-");
    if (
      init.current &&
      signature === fitRef.current &&
      !!model === !!modelRef.current
    )
      return;
    init.current = true;
    fitRef.current = signature;
    modelRef.current = model;
    const b = model?.bounds.clone();
    const { isolate } = useView.getState();
    if (b && isolate) {
      const part = model?.pieces.find((p) => p.name === isolate);
      if (part) b.setFromObject(part.mesh);
    }
    const focus = b?.getCenter(new T.Vector3()) ?? center;
    const scale = b ? Math.max(...b.getSize(new T.Vector3()).toArray()) : span;
    const factor = Math.max(1, size.height / size.width);
    const distance = scale * 2.45 * factor;
    camera.position
      .copy(focus)
      .addScaledVector(new T.Vector3(...direction[view]).normalize(), distance);
    camera.near = span * 0.001;
    camera.far = span * 180;
    camera.zoom = ortho
      ? Math.min(size.width, size.height) / (scale * 1.68)
      : 1;
    frame.current = {
      distance,
      zoom: camera.zoom,
      step: useView.getState().zoomStep,
    };
    camera.lookAt(focus);
    camera.updateProjectionMatrix();
    c.target.copy(focus);
    c.update();
    invalidate();
  }, [camera, size, model, fit, view, ortho, span, center, invalidate]);

  useEffect(() => {
    const c = controls.current;
    const delta = zoomStep - frame.current.step;
    if (!c || !delta) return;
    frame.current.step = zoomStep;
    const ratio = 1.18 ** delta;
    if (ortho) {
      camera.zoom = T.MathUtils.clamp(
        camera.zoom * ratio,
        frame.current.zoom * 0.1,
        frame.current.zoom * 20,
      );
      camera.updateProjectionMatrix();
    } else camera.position.sub(c.target).divideScalar(ratio).add(c.target);
    c.update();
    invalidate();
  }, [zoomStep, camera, ortho, invalidate]);

  return (
    <>
      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        dampingFactor={0.16}
        minDistance={span * 0.08}
        maxDistance={span * 30}
        onChange={() => {
          const c = controls.current;
          if (!c) return;
          const zoom = Math.round(
            100 *
              (ortho
                ? camera.zoom / frame.current.zoom
                : frame.current.distance /
                  camera.position.distanceTo(c.target)),
          );
          if (Number.isFinite(zoom) && useView.getState().zoom !== zoom)
            useView.setState({ zoom });
        }}
      />
      <ClippingSetup />
      <RenderScene
        pieces={visiblePieces}
        center={center}
        span={span}
        ground={ground}
        selectedPartName={selected}
        sceneHandleRef={sceneHandleRef}
        onOrbitTargetSync={(target) => {
          const c = controls.current;
          if (!c) return;
          c.target.copy(target);
          c.update();
        }}
      />
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[center.x, ground - span * 0.004, center.z]}
        receiveShadow
        userData={{ forgenHelper: true }}
      >
        <planeGeometry args={[span * 8, span * 8]} />
        <shadowMaterial transparent opacity={0.26} />
      </mesh>
      {grid && (
        <Grid
          userData={{ forgenHelper: true }}
          args={[span * 12, span * 12]}
          position={[center.x, ground - span * 0.003, center.z]}
          cellSize={span * 0.1}
          sectionSize={span * 0.5}
          cellColor="#474b44"
          sectionColor="#50544b"
          cellThickness={0.56}
          sectionThickness={0.72}
          fadeDistance={span * 4.5}
          fadeFrom={0}
          fadeStrength={1.7}
        />
      )}
      {model?.world && (
        <TerrainStream
          code={model.world}
          report={reportTiles}
          scale={unit}
          clip={clip}
        />
      )}
      {visiblePieces.map((p) => (
        <PieceView
          key={p.index}
          piece={p}
          clip={clip}
          unit={unit}
          drag={drag}
          disabled={disabled}
          onTransform={onTransform}
        />
      ))}
      {axes && <Compass host={compass} />}
    </>
  );
}

const tools = [
  ["select", "Select (V)", MousePointer2],
  ["translate", "Move (G)", Move3D],
  ["rotate", "Rotate (R)", Rotate3D],
  ["scale", "Scale (S)", Scaling],
] as const;

export function Toolbar(props: Props) {
  const v = useView();
  return (
    <div className="toolbar row" role="group" aria-label="Viewport tools">
      {tools.map(([id, label, Symbol]) => (
        <Icon
          key={id}
          label={label}
          aria-pressed={v.tool === id}
          onClick={() => v.set({ tool: id })}
        >
          <Symbol />
        </Icon>
      ))}
      <b />
      <Menu
        trigger={<Magnet />}
        label="Snapping"
        className={"icon " + (v.snap || v.angle ? "on" : "")}
      >
        <Action onSelect={() => v.set({ snap: !v.snap })}>
          Grid · 1 unit / 10% {v.snap ? "✓" : ""}
        </Action>
        <Action onSelect={() => v.set({ angle: !v.angle })}>
          Angle · 15° {v.angle ? "✓" : ""}
        </Action>
      </Menu>
      <b />
      <Menu
        label={"View presets · " + pretty(v.view)}
        className="quiet btn"
        trigger={
          <>
            {pretty(v.view)}
            <ChevronDown />
          </>
        }
      >
        {(["iso", "front", "right", "top"] as const).map((view) => (
          <Action key={view} onSelect={() => v.set({ view, fit: v.fit + 1 })}>
            {pretty(view)}
          </Action>
        ))}
        <Separator />
        <Action onSelect={() => v.set({ ortho: !v.ortho })}>
          {v.ortho ? "Perspective" : "Orthographic"}
        </Action>
        <Action onSelect={() => v.set({ axes: !v.axes })}>
          {v.axes ? "Hide" : "Show"} axes
        </Action>
      </Menu>
      <Icon label="Fit view (F)" onClick={() => v.set({ fit: v.fit + 1 })}>
        <Focus />
      </Icon>
      <div className="row zoom">
        <b />
        <Icon
          label="Zoom out"
          onClick={() => v.set({ zoomStep: v.zoomStep - 1 })}
        >
          <Minus />
        </Icon>
        <span className="mono">{v.zoom}%</span>
        <Icon
          label="Zoom in"
          onClick={() => v.set({ zoomStep: v.zoomStep + 1 })}
        >
          <Plus />
        </Icon>
      </div>
      <div className="row small-history">
        <b />
        <Icon
          label="Undo in viewport"
          disabled={!props.canUndo}
          onClick={props.undo}
        >
          <Undo2 />
        </Icon>
        <Icon
          label="Redo in viewport"
          disabled={!props.canRedo}
          onClick={props.redo}
        >
          <Redo2 />
        </Icon>
      </div>
    </div>
  );
}

export default function Viewport(props: Props) {
  const { data } = props;
  const v = useView();
  const compass = useRef<HTMLCanvasElement>(null);
  const drag = useRef(false);
  const sceneHandleRef = useRef<RenderSceneHandle | null>(null);
  const [tiles, reportTiles] = useState("");
  const [model, show] = useState<Model>();
  const [error, fail] = useState<unknown>();
  const [tries, retry] = useState(0);

  const qualityId = useRenderStore((s) => s.quality);
  const initialized = useRef(false);
  const [software, detectSoftware] = useState<boolean>();
  useLayoutEffect(() => {
    if (software === undefined) {
      useRenderStore.getState().setQuality("draft");
      return;
    }
    if (!data || initialized.current) return;
    initialized.current = true;
    const store = useRenderStore.getState();
    store.setQuality(
      software && store.adaptiveEnabled
        ? "draft"
        : data.detail === "extreme"
          ? "ultra"
          : data.detail,
    );
    if (data.nodes.some((n) => n.part.includes("canyon_rock")))
      store.setEnvPreset("sunset");
  }, [data, software]);

  const layerOverrides = useRenderStore((s) => s.layerOverrides);
  const adaptiveDisabled = useRenderStore((s) => s.adaptiveDisabled);
  const layers = useMemo(
    () => resolveEffectiveLayers(qualityId, layerOverrides, adaptiveDisabled),
    [qualityId, layerOverrides, adaptiveDisabled],
  );
  const toneMapping = useRenderStore((s) => s.toneMapping);
  const particlePreset = useRenderStore((s) => s.particlePreset);
  const quality = QUALITY_PRESETS[qualityId];

  const continuousLoop =
    isPostProcessingNeeded(layers, quality) ||
    (layers.particles && particlePreset !== "off") ||
    layers.reflections;

  useEffect(() => {
    let disposed = false;
    if (!data) {
      show(undefined);
      return;
    }
    fail(undefined);
    loadModel(data).then(
      (m) => {
        if (!disposed) show(m);
      },
      (e) => {
        if (!disposed) fail(e);
      },
    );
    return () => {
      disposed = true;
    };
  }, [data, tries]);

  useEffect(
    () => () => {
      for (const p of model?.pieces ?? []) {
        if (p.mesh instanceof T.InstancedMesh) p.mesh.dispose();
        p.mesh.geometry.dispose();
        const mat = p.mesh.material as T.Material;
        releaseMaterialProceduralMaps(mat);
        mat.dispose();
      }
    },
    [model],
  );

  return (
    <div
      className="viewport"
      data-model={model && model.bytes === data?.bytes ? "ready" : "loading"}
    >
      <Canvas
        key={String(v.ortho)}
        onCreated={({ gl }) => {
          const c = gl.getContext(),
            ext = c.getExtension("WEBGL_debug_renderer_info");
          detectSoftware(
            !ext ||
              /swiftshader|llvmpipe|software rasterizer|softpipe|lavapipe/i.test(
                c.getParameter(ext.UNMASKED_RENDERER_WEBGL),
              ),
          );
        }}
        orthographic={v.ortho}
        frameloop={
          continuousLoop &&
          (!software || (layers.particles && particlePreset !== "off"))
            ? "always"
            : "demand"
        }
        dpr={[1, quality.maxDpr]}
        shadows="soft"
        camera={{ fov: 38, position: [2, 2, 3] }}
        gl={{
          antialias: true,
          alpha: true,
          toneMapping:
            toneMapping === "agx" ? T.AgXToneMapping : T.ACESFilmicToneMapping,
        }}
        onPointerMissed={() => {
          if (!drag.current) v.select("");
        }}
        fallback={<p>Enable WebGL 2 to view this model.</p>}
      >
        <World
          model={model}
          tiles={tiles}
          reportTiles={reportTiles}
          onTransform={props.onTransform}
          disabled={props.disabled}
          compass={compass}
          drag={drag}
          sceneHandleRef={sceneHandleRef}
        />
      </Canvas>
      {error != null && (
        <Failure error={error} retry={() => retry(tries + 1)} />
      )}
      {data && (
        <>
          <Toolbar {...props} />
          <RenderPanel
            sceneHandle={sceneHandleRef}
            selectedPartName={v.selected}
          />
          <div className="stats mono">
            <span>
              {data.detail[0].toUpperCase() + data.detail.slice(1)} ·{" "}
              {data.world ? (
                tiles
              ) : (
                <>
                  {data.stats.parts} parts · {num(data.stats.tris)} tris
                </>
              )}
            </span>
            <span>
              {data.stats.size.map((n) => num(+n.toFixed(2))).join(" × ")}{" "}
              {data.units}
            </span>
            <span className="good">
              <i />
              Watertight
            </span>
          </div>
          {v.axes && (
            <canvas
              className="compass"
              ref={compass}
              width={160}
              height={160}
              aria-label="Model axes"
            />
          )}
          <div className="modes row" role="group" aria-label="Display modes">
            {(["Shaded", "Wireframe", "Edges"] as const).map((mode) => (
              <button
                key={mode}
                aria-pressed={v.mode === mode}
                onClick={() => v.set({ mode })}
              >
                {mode}
              </button>
            ))}
            <b />
            <Icon
              label="Toggle grid"
              aria-pressed={v.grid}
              onClick={() => v.set({ grid: !v.grid })}
            >
              <Grid2X2 />
            </Icon>
            <Icon
              label="Section view"
              aria-pressed={v.section}
              onClick={() => v.set({ section: !v.section })}
            >
              <Slice />
            </Icon>
            <Icon
              label="Toggle projection"
              aria-pressed={v.ortho}
              onClick={() => v.set({ ortho: !v.ortho })}
            >
              {v.ortho ? <Axis3D /> : <Box />}
            </Icon>
          </div>
        </>
      )}
    </div>
  );
}
