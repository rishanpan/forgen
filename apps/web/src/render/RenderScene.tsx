import { useEffect, useMemo, useRef, type RefObject } from "react";
import { ContactShadows } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import type { EffectComposer } from "postprocessing";
import * as T from "three";
import { AdaptivePerformanceController } from "./adaptive";
import { createProceduralSkyMesh, loadEnvironmentPreset } from "./environment";
import {
  applyPresetToMaterial,
  boostEmissiveByConvention,
  inferMaterialPresetFromName,
  releaseMaterialProceduralMaps,
  upgradeToPhysical,
} from "./materials";
import { applyOrmCondition, ensureAoUv1 } from "./orm";
import { ParticleSystem } from "./particles";
import { PathTracerSession, triggerDownloadUrl } from "./pathTracer";
import { PostPipeline } from "./PostPipeline";
import {
  ENV_PRESETS,
  QUALITY_PRESETS,
  evToLinear,
  isPostProcessingNeeded,
  resolveEffectiveLayers,
} from "./presets";
import {
  attachProceduralDetail,
  updateProceduralDetail,
} from "./proceduralDetail";
import {
  acquireProceduralTexturePair,
  inferProceduralNormalKind,
  releaseProceduralTexturePair,
  type ProceduralTexturePair,
} from "./proceduralNormals";
import { configureRendererShadows } from "./shadows";
import { useRenderStore } from "./store";
import type { RenderSceneHandle } from "./types";
import {
  createReflectiveWater,
  createPlanarMirror,
  isMirrorMeshName,
  isWaterMeshName,
  type AnimatedWaterHandle,
} from "./waterReflector";

export interface ScenePieceRef {
  mesh: T.Mesh;
  name: string;
}

export interface RenderSceneProps {
  pieces: readonly ScenePieceRef[];
  center: T.Vector3;
  span: number;
  ground: number;
  selectedPartName: string;
  sceneHandleRef: RefObject<RenderSceneHandle | null>;
  onOrbitTargetSync?: (target: T.Vector3) => void;
}

const bakedNormalMapRef = new WeakMap<T.Material, T.Texture | null>();
const proceduralNormalRef = new WeakMap<T.Material, ProceduralTexturePair>();

export function RenderScene({
  pieces,
  center,
  span,
  ground,
  selectedPartName,
  sceneHandleRef,
  onOrbitTargetSync,
}: RenderSceneProps) {
  const { gl, scene, camera, invalidate } = useThree();

  const qualityId = useRenderStore((s) => s.quality);
  const layerOverrides = useRenderStore((s) => s.layerOverrides);
  const adaptiveEnabled = useRenderStore((s) => s.adaptiveEnabled);
  const pinnedLayers = useRenderStore((s) => s.pinnedLayers);
  const envPresetId = useRenderStore((s) => s.envPreset);
  const hdriBaseUrl = useRenderStore((s) => s.hdriBaseUrl);
  const showSkyBackground = useRenderStore((s) => s.showSkyBackground);
  const toneMapping = useRenderStore((s) => s.toneMapping);
  const exposureEv = useRenderStore((s) => s.exposureEv);
  const shadowMode = useRenderStore((s) => s.shadowMode);
  const ormCondition = useRenderStore((s) => s.ormCondition);
  const particlePreset = useRenderStore((s) => s.particlePreset);
  const fogDensityScale = useRenderStore((s) => s.fogDensityScale);
  const godRaysIntensity = useRenderStore((s) => s.godRaysIntensity);
  const bloomIntensity = useRenderStore((s) => s.bloomIntensity);
  const bloomThreshold = useRenderStore((s) => s.bloomThreshold);
  const motionBlurStrength = useRenderStore((s) => s.motionBlurStrength);
  const pathTracerStatus = useRenderStore((s) => s.pathTracer.status);
  const materialRequest = useRenderStore((s) => s.materialRequest);

  const quality = QUALITY_PRESETS[qualityId];
  const env = ENV_PRESETS[envPresetId];
  const adaptiveDisabled = useRenderStore((s) => s.adaptiveDisabled);
  // Memoized: resolveEffectiveLayers returns a new object, which must not be a
  // store selector result (it would re-render forever).
  const layers = useMemo(
    () => resolveEffectiveLayers(qualityId, layerOverrides, adaptiveDisabled),
    [qualityId, layerOverrides, adaptiveDisabled],
  );

  const ptPaused =
    pathTracerStatus === "initializing" || pathTracerStatus === "rendering";

  const composerRef = useRef<EffectComposer | null>(null);
  const ptSessionRef = useRef<PathTracerSession>(new PathTracerSession());
  const adaptiveRef = useRef<AdaptivePerformanceController>(
    new AdaptivePerformanceController({ minFps: 40, sustainMs: 2000 }),
  );
  const lastUiFpsUpdateRef = useRef(0);
  const motionBlurOverrideRef = useRef(false);
  const particleRef = useRef<ParticleSystem | null>(null);
  const waterRef = useRef<AnimatedWaterHandle | null>(null);
  const timeRef = useRef(0);
  const lastAppliedSeqRef = useRef(0);

  const sunDir = useMemo(
    () => new T.Vector3(...env.sunDirection).normalize(),
    [env.sunDirection],
  );
  const sunColor = useMemo(() => new T.Color(env.sunColor), [env.sunColor]);
  const fogColor = useMemo(() => new T.Color(env.fogColor), [env.fogColor]);

  // Keep adaptive controller pinned/base layer sets in sync.
  useEffect(() => {
    adaptiveRef.current.setPinnedLayers(pinnedLayers);
    adaptiveRef.current.setBaseLayers(
      resolveEffectiveLayers(qualityId, layerOverrides, []),
    );
  }, [pinnedLayers, qualityId, layerOverrides]);

  // Reset adaptive controller when switching quality presets manually.
  useEffect(() => {
    adaptiveRef.current.reset();
  }, [qualityId]);

  // Configure soft/VSM/PCSS shadows on the WebGLRenderer.
  useEffect(() => {
    configureRendererShadows(gl, true, layers.softShadows ? shadowMode : "pcf");
    return () => {
      configureRendererShadows(gl, true, "pcf");
    };
  }, [gl, layers.softShadows, shadowMode]);

  // Load HDRI environment (or fallback procedural sky) + optional sky dome.
  useEffect(() => {
    const abort = new AbortController();
    let activeEnv: { dispose: () => void } | null = null;
    let skyMesh: T.Mesh<T.SphereGeometry, T.ShaderMaterial> | null = null;

    useRenderStore.getState().setEnvSourceStatus("loading");
    if (showSkyBackground && !env.isStudio) {
      skyMesh = createProceduralSkyMesh(env, Math.max(200, span * 90));
      scene.add(skyMesh);
    }

    void loadEnvironmentPreset(gl, envPresetId, {
      baseUrl: hdriBaseUrl,
      useRemoteHdri: layers.hdri,
      signal: abort.signal,
    }).then(
      (loaded) => {
        if (abort.signal.aborted) {
          loaded.dispose();
          return;
        }
        activeEnv = loaded;
        scene.environment = loaded.pmremMap.texture;
        scene.environmentIntensity = env.envIntensity;
        scene.userData.forgenRawEnv = loaded.rawEquirect;
        useRenderStore.getState().setEnvSourceStatus(loaded.source);
        invalidate();
      },
      () => {
        if (!abort.signal.aborted) {
          useRenderStore.getState().setEnvSourceStatus("fallback");
        }
      },
    );

    return () => {
      abort.abort();
      if (skyMesh) {
        scene.remove(skyMesh);
        skyMesh.geometry.dispose();
        skyMesh.material.dispose();
      }
      if (activeEnv) {
        activeEnv.dispose();
      }
      scene.userData.forgenRawEnv = null;
    };
  }, [
    gl,
    scene,
    envPresetId,
    hdriBaseUrl,
    layers.hdri,
    showSkyBackground,
    env,
    span,
    invalidate,
  ]);

  // Apply layered material pipeline across active GLB pieces.
  useEffect(() => {
    const effectiveFogDensity =
      (layers.atmosphere && quality.heightFog
        ? env.fogDensity * fogDensityScale
        : 0) / Math.max(0.5, span * 0.25);

    for (const piece of pieces) {
      const mat = piece.mesh.material;
      if (!(mat instanceof T.MeshStandardMaterial)) continue;

      if (mat.aoMap) {
        ensureAoUv1(piece.mesh.geometry);
      }

      if (!bakedNormalMapRef.has(mat)) {
        bakedNormalMapRef.set(mat, mat.normalMap);
      }

      // Layer 2: runtime procedural normal map when GLB has none.
      const bakedNormal = bakedNormalMapRef.get(mat) ?? null;
      const existingProc = proceduralNormalRef.get(mat);
      if (layers.proceduralNormals && !bakedNormal) {
        const inferredKind = inferProceduralNormalKind(piece.name);
        if (inferredKind !== "none") {
          if (!existingProc || existingProc.kind !== inferredKind) {
            if (existingProc) releaseProceduralTexturePair(existingProc);
            const pair = acquireProceduralTexturePair(
              inferredKind,
              256,
              2.2,
              3,
            );
            proceduralNormalRef.set(mat, pair);
            mat.normalMap = pair.normalMap;
            mat.normalScale.set(0.85, 0.85);
            mat.needsUpdate = true;
          }
        }
      } else if (!layers.proceduralNormals && existingProc) {
        releaseProceduralTexturePair(existingProc);
        proceduralNormalRef.delete(mat);
        mat.normalMap = bakedNormal;
        mat.needsUpdate = true;
      }

      // Layer 1 (procedural detail) & Layer 9 (atmospheric height fog).
      const inferredPreset = inferMaterialPresetFromName(piece.name);
      const isNatural =
        inferredPreset === "rock" ||
        inferredPreset === "sand" ||
        inferredPreset === "grass" ||
        inferredPreset === "snow" ||
        inferredPreset === "concrete" ||
        inferredPreset === "wood";

      attachProceduralDetail(mat, {
        detailEnabled: layers.proceduralDetail ? 1 : 0,
        detailStrength: isNatural ? 0.36 : 0.08,
        detailScale: Math.max(0.15, 2.2 / Math.max(1, span)),
        detailRidged: inferredPreset === "rock" ? 1 : 0.25,
        fogEnabled: layers.atmosphere && quality.heightFog ? 1 : 0,
        fogColor,
        fogDensity: effectiveFogDensity,
        fogHeight: Math.max(2, span * 0.9),
        fogBaseY: ground,
        sunDir,
        sunColor,
        sunScatter: env.isNight ? 0.15 : 0.65,
      });

      updateProceduralDetail(mat, {
        detailEnabled: layers.proceduralDetail ? 1 : 0,
        fogEnabled: layers.atmosphere && quality.heightFog ? 1 : 0,
        fogColor,
        fogDensity: effectiveFogDensity,
        fogHeight: Math.max(2, span * 0.9),
        fogBaseY: ground,
        sunDir,
        sunColor,
      });

      // Layer 3 & 4: ORM presets & baked AO intensity.
      if (layers.ormPresets) {
        applyOrmCondition(mat, ormCondition, layers.ao);
      } else {
        applyOrmCondition(mat, "original", layers.ao);
      }

      // Layer 10: selective bloom emissive tagging.
      boostEmissiveByConvention(piece.name, mat, layers.bloom);
    }
    invalidate();
  }, [
    pieces,
    layers.proceduralDetail,
    layers.proceduralNormals,
    layers.ormPresets,
    layers.ao,
    layers.atmosphere,
    layers.bloom,
    quality.heightFog,
    ormCondition,
    env.fogDensity,
    env.isNight,
    fogDensityScale,
    fogColor,
    sunDir,
    sunColor,
    span,
    ground,
    invalidate,
  ]);

  // Apply explicit PBR swatch material requests from RenderPanel.
  useEffect(() => {
    if (!materialRequest || materialRequest.seq === lastAppliedSeqRef.current)
      return;
    lastAppliedSeqRef.current = materialRequest.seq;

    for (const piece of pieces) {
      const targetMatch =
        materialRequest.scope === "all" ||
        (selectedPartName.length > 0 && piece.name === selectedPartName);
      if (!targetMatch) continue;
      if (!(piece.mesh.material instanceof T.MeshStandardMaterial)) continue;

      const upgraded = upgradeToPhysical(piece.mesh.material);
      if (upgraded !== piece.mesh.material) {
        releaseMaterialProceduralMaps(piece.mesh.material);
        piece.mesh.material.dispose();
        piece.mesh.material = upgraded;
      }
      applyPresetToMaterial(upgraded, materialRequest.presetId, {
        withProceduralTextures: layers.proceduralNormals,
        withProceduralDetail: layers.proceduralDetail,
      });
    }
    invalidate();
  }, [
    materialRequest,
    pieces,
    selectedPartName,
    layers.proceduralNormals,
    layers.proceduralDetail,
    invalidate,
  ]);

  useEffect(() => {
    if (!layers.reflections || !quality.planarReflectors) return;
    const mirrors = pieces
      .filter(
        ({ name }) =>
          isMirrorMeshName(name) &&
          !pieces.some((p) => p.name === name + "_glass"),
      )
      .slice(0, 6)
      .map(({ mesh }) => {
        const bounds = new T.Box3().setFromObject(mesh),
          dims = bounds.getSize(new T.Vector3()),
          center = bounds.getCenter(new T.Vector3());
        const narrow = Math.min(dims.x, dims.y, dims.z);
        const mirror = createPlanarMirror(
          narrow === dims.x ? dims.z : dims.x,
          narrow === dims.y ? dims.z : dims.y,
          quality.planarResolution,
        );
        mirror.position.copy(center);
        const normal =
          narrow === dims.x
            ? new T.Vector3(-1, 0, 0)
            : narrow === dims.y
              ? new T.Vector3(0, 1, 0)
              : new T.Vector3(0, 0, 1);
        mirror.position.addScaledVector(normal, narrow / 2 + span * 0.00005);
        mirror.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
        scene.add(mirror);
        return mirror;
      });
    // Do not recursively render adjacent reflectors into each other's targets.
    for (const mirror of mirrors) {
      const render = mirror.onBeforeRender;
      mirror.onBeforeRender = function (...args) {
        const helpers = [...mirrors, waterRef.current?.reflector].filter(
          (m) => m && m !== mirror && m.visible,
        );
        for (const peer of helpers) peer!.visible = false;
        try {
          render.apply(mirror, args);
        } finally {
          for (const peer of helpers) peer!.visible = true;
        }
      };
    }
    return () => {
      for (const mirror of mirrors) {
        scene.remove(mirror);
        mirror.dispose();
        mirror.geometry.dispose();
      }
    };
  }, [
    pieces,
    scene,
    layers.reflections,
    quality.planarReflectors,
    quality.planarResolution,
    span,
  ]);

  // Layer 7: Planar reflective water surface when water mesh exists.
  useEffect(() => {
    const waterPiece = pieces.find((p) => isWaterMeshName(p.name));
    if (!waterPiece || !layers.reflections || !quality.planarReflectors) {
      if (waterRef.current) {
        scene.remove(waterRef.current.reflector);
        waterRef.current.dispose();
        waterRef.current = null;
      }
      return;
    }

    const box = new T.Box3().setFromObject(waterPiece.mesh);
    const sz = box.getSize(new T.Vector3());
    const c = box.getCenter(new T.Vector3());

    const handle = createReflectiveWater({
      width: Math.max(sz.x, 1),
      depth: Math.max(sz.z, 1),
      textureSize: quality.planarResolution,
      sunDirection: env.sunDirection,
      sunColor: env.sunColor,
    });
    handle.reflector.position.set(c.x, box.max.y + 0.002 * span, c.z);
    scene.add(handle.reflector);
    waterRef.current = handle;

    return () => {
      scene.remove(handle.reflector);
      handle.dispose();
      waterRef.current = null;
    };
  }, [
    scene,
    pieces,
    layers.reflections,
    quality.planarReflectors,
    quality.planarResolution,
    env.sunDirection,
    env.sunColor,
    span,
  ]);

  // Layer 8: GPU instanced particle emitter.
  useEffect(() => {
    if (
      !layers.particles ||
      particlePreset === "off" ||
      quality.particleDensity <= 0
    ) {
      if (particleRef.current) {
        scene.remove(particleRef.current.mesh);
        particleRef.current.dispose();
        particleRef.current = null;
      }
      return;
    }

    const system = new ParticleSystem(
      particlePreset,
      quality.particleDensity,
      center,
      span,
    );
    scene.add(system.mesh);
    particleRef.current = system;

    return () => {
      scene.remove(system.mesh);
      system.dispose();
      particleRef.current = null;
    };
  }, [
    scene,
    layers.particles,
    particlePreset,
    quality.particleDensity,
    center,
    span,
  ]);

  useFrame((_, delta) => {
    if (ptPaused) return;
    const dt = Math.min(0.1, delta);
    timeRef.current += dt;
    particleRef.current?.update(dt);
    waterRef.current?.update(timeRef.current, sunDir, sunColor);
  });

  // Clean up path tracer session on unmount.
  useEffect(() => {
    const session = ptSessionRef.current;
    return () => {
      session.dispose();
    };
  }, []);

  // Expose imperative handle for RenderPanel (path tracing & video export).
  useEffect(() => {
    sceneHandleRef.current = {
      renderFrame: (cam) => {
        if (composerRef.current) {
          composerRef.current.render(1 / 60);
        } else {
          gl.render(scene, cam);
        }
      },
      getCanvas: () => gl.domElement,
      getBounds: () => ({
        center: center.clone(),
        span,
        ground,
      }),
      getCamera: () => camera as T.PerspectiveCamera | T.OrthographicCamera,
      syncOrbitTarget: (target) => {
        onOrbitTargetSync?.(target);
      },
      stepSimulation: (dt) => {
        timeRef.current += dt;
        particleRef.current?.update(dt);
        waterRef.current?.update(timeRef.current, sunDir, sunColor);
      },
      setMotionBlurOverride: (enabled) => {
        motionBlurOverrideRef.current = enabled;
      },
      startPathTrace: async (targetSamples) => {
        const tm =
          toneMapping === "agx" ? T.AgXToneMapping : T.ACESFilmicToneMapping;
        await ptSessionRef.current.start({
          gl,
          scene,
          camera,
          targetSamples,
          toneMapping: tm,
          exposureLinear: evToLinear(exposureEv + env.exposureBiasEv),
          bounces: qualityId === "cinematic" ? 8 : 6,
          onProgress: (state) => {
            useRenderStore.getState().setPathTracerState(state);
          },
        });
      },
      cancelPathTrace: () => {
        ptSessionRef.current.cancel();
        useRenderStore.getState().setPathTracerState({
          status: "cancelled",
          etaMs: null,
        });
        invalidate();
      },
      downloadPathTracePng: async () => {
        const state = useRenderStore.getState().pathTracer;
        const url =
          state.pngUrl ?? (await ptSessionRef.current.captureCurrentPng());
        if (url) {
          triggerDownloadUrl(url, `forgen-cinematic-${state.samples}spp.png`);
        }
      },
    };
  }, [
    sceneHandleRef,
    gl,
    scene,
    camera,
    center,
    span,
    ground,
    toneMapping,
    exposureEv,
    env.exposureBiasEv,
    qualityId,
    sunDir,
    sunColor,
    onOrbitTargetSync,
    invalidate,
  ]);

  const handleFrameDeltaMs = (deltaMs: number) => {
    const controller = adaptiveRef.current;
    const dropped = adaptiveEnabled ? controller.recordFrame(deltaMs) : null;
    if (dropped) {
      useRenderStore.getState().setAdaptiveSnapshot(dropped);
      return;
    }
    const now = performance.now();
    if (now - lastUiFpsUpdateRef.current > 500) {
      lastUiFpsUpdateRef.current = now;
      if (!adaptiveEnabled) {
        controller.recordFrame(deltaMs);
      }
      const snap = controller.getSnapshot();
      useRenderStore.setState((s) => ({
        adaptive: {
          ...s.adaptive,
          rollingFps: snap.rollingFps,
          currentFps: snap.currentFps,
        },
      }));
    }
  };

  const postEnabled = isPostProcessingNeeded(layers, quality);
  const shadowRadius =
    shadowMode === "pcss" ? 4.5 : shadowMode === "vsm" ? 6 : 3.5;

  return (
    <>
      <hemisphereLight
        args={[env.hemiSky, env.hemiGround, env.hemiIntensity]}
      />
      <directionalLight
        position={[
          center.x + sunDir.x * span * 3.5,
          center.y + Math.max(0.5, sunDir.y) * span * 3.5,
          center.z + sunDir.z * span * 3.5,
        ]}
        color={env.sunColor}
        intensity={env.sunIntensity}
        castShadow
        shadow-mapSize={[quality.shadowMapSize, quality.shadowMapSize]}
        shadow-camera-left={-span * 1.4}
        shadow-camera-right={span * 1.4}
        shadow-camera-top={span * 1.4}
        shadow-camera-bottom={-span * 1.4}
        shadow-camera-near={0.01 * span}
        shadow-camera-far={9 * span}
        shadow-normalBias={span * 0.0025}
        shadow-bias={-0.0003}
        shadow-radius={shadowRadius}
        shadow-blurSamples={shadowMode === "vsm" ? 12 : 8}
      />
      <directionalLight
        position={[
          center.x - sunDir.x * span * 2.6,
          center.y + span * 1.4,
          center.z - sunDir.z * span * 2.6,
        ]}
        color={env.rimColor}
        intensity={env.rimIntensity}
      />

      {layers.softShadows && quality.contactShadows && !ptPaused && (
        <ContactShadows
          position={[center.x, ground - span * 0.002, center.z]}
          scale={span * 3.4}
          blur={2.2}
          opacity={0.42}
          far={span * 1.8}
          resolution={
            qualityId === "ultra" || qualityId === "cinematic" ? 512 : 256
          }
          color="#161412"
          frames={1}
        />
      )}

      <PostPipeline
        enabled={postEnabled}
        paused={ptPaused}
        layers={layers}
        quality={quality}
        env={env}
        toneMapping={toneMapping}
        exposureEv={exposureEv}
        bloomIntensity={bloomIntensity}
        bloomThreshold={bloomThreshold}
        godRaysIntensity={godRaysIntensity}
        motionBlurStrength={motionBlurStrength}
        motionBlurOverride={motionBlurOverrideRef.current}
        span={span}
        onFrameDeltaMs={handleFrameDeltaMs}
        composerRef={composerRef}
      />
    </>
  );
}
