import { RigidVelocity } from "./velocity";
import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { N8AOPostPass } from "n8ao";
import {
  BloomEffect,
  DepthCopyPass,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import * as T from "three";
import {
  ExposureEffect,
  GodRaysEffect,
  MotionBlurEffect,
  SSREffect,
} from "./effects";
import { evToLinear } from "./presets";
import type {
  AoMode,
  EnvPresetConfig,
  LayerFlags,
  QualityPresetConfig,
  ToneMapMode,
} from "./types";

export interface PostPipelineProps {
  enabled: boolean;
  paused: boolean;
  layers: LayerFlags;
  quality: QualityPresetConfig;
  env: EnvPresetConfig;
  toneMapping: ToneMapMode;
  exposureEv: number;
  bloomIntensity: number;
  bloomThreshold: number;
  godRaysIntensity: number;
  motionBlurStrength: number;
  motionBlurOverride: boolean;
  span: number;
  onFrameDeltaMs: (deltaMs: number) => void;
  composerRef?: { current: EffectComposer | null };
}

interface PipelineBundle {
  composer: EffectComposer;
  aoPass: N8AOPostPass | null;
  ssrEffect: SSREffect;
  godRaysEffect: GodRaysEffect;
  velocity: RigidVelocity;
  motionBlurEffect: MotionBlurEffect;
  bloomEffect: BloomEffect;
  exposureEffect: ExposureEffect;
  toneMappingEffect: ToneMappingEffect;
  vignetteEffect: VignetteEffect;
}

function aoQualityLabel(mode: AoMode): "Medium" | "High" | "Ultra" {
  if (mode === "n8ao-full") return "Ultra";
  if (mode === "n8ao-half") return "High";
  return "Medium";
}

/**
 * Imperative pmndrs/postprocessing pipeline hosting RenderPass, N8AOPostPass,
 * SSREffect, GodRaysEffect, MotionBlurEffect, selective HDR BloomEffect,
 * linear EV ExposureEffect, ToneMappingEffect (AgX / ACES), SMAAEffect, and
 * subtle VignetteEffect.
 */
export function PostPipeline(props: PostPipelineProps) {
  const { gl, scene, camera, size } = useThree();
  const bundleRef = useRef<PipelineBundle | null>(null);
  const sunDirRef = useRef(new T.Vector3());
  const sunColorRef = useRef(new T.Color());
  const lastNowRef = useRef<number | null>(null);

  const useN8Ao =
    props.layers.ao &&
    (props.quality.aoMode === "n8ao-half" ||
      props.quality.aoMode === "n8ao-full");

  useEffect(() => {
    if (!props.enabled || props.paused) {
      if (bundleRef.current) {
        bundleRef.current.composer.dispose();
        bundleRef.current = null;
      }
      if (props.composerRef) props.composerRef.current = null;
      gl.toneMapping =
        props.toneMapping === "agx"
          ? T.AgXToneMapping
          : T.ACESFilmicToneMapping;
      gl.toneMappingExposure = evToLinear(
        props.exposureEv + props.env.exposureBiasEv,
      );
      return;
    }

    // ToneMappingEffect inside EffectComposer owns tone mapping + sRGB encode.
    gl.toneMapping = T.NoToneMapping;
    gl.toneMappingExposure = 1;

    const composer = new EffectComposer(gl, {
      frameBufferType: T.HalfFloatType,
      multisampling: 0,
    });
    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    // The second ping-pong target can also own the original depth attachment.
    // Sample a separate texture during AO, reflection and velocity passes.
    const depth = new DepthCopyPass({ depthPacking: T.BasicDepthPacking });
    composer.addPass(depth);

    let aoPass: N8AOPostPass | null = null;
    if (useN8Ao) {
      aoPass = new N8AOPostPass(scene, camera, size.width, size.height);
      aoPass.configuration.gammaCorrection = false;
      aoPass.configuration.depthAwareUpsampling = true;
      aoPass.configuration.halfRes = props.quality.aoMode === "n8ao-half";
      aoPass.configuration.aoRadius = Math.max(0.25, props.span * 0.22);
      aoPass.configuration.distanceFalloff = 0.85;
      aoPass.configuration.intensity = 2.15;
      aoPass.setQualityMode(aoQualityLabel(props.quality.aoMode));
      composer.addPass(aoPass);
    }

    const ssrEffect = new SSREffect({
      intensity: 0.55,
      steps: props.quality.ssrSteps,
      thickness: Math.max(0.08, props.span * 0.14),
      maxDist: Math.max(1.5, props.span * 2.4),
    });
    const godRaysEffect = new GodRaysEffect(
      props.godRaysIntensity,
      props.quality.godRaysSamples,
    );
    const motionBlurEffect = new MotionBlurEffect(
      props.motionBlurStrength,
      props.quality.motionBlurSamples,
    );

    const effectPassA = new EffectPass(camera, ssrEffect, godRaysEffect);
    composer.addPass(effectPassA);

    const bloomEffect = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: props.bloomThreshold,
      luminanceSmoothing: 0.22,
      intensity: props.layers.bloom ? props.bloomIntensity : 0,
      levels: props.quality.bloomMipLevels,
    });
    const exposureEffect = new ExposureEffect(
      evToLinear(props.exposureEv + props.env.exposureBiasEv),
    );
    const toneMappingEffect = new ToneMappingEffect({
      mode:
        props.toneMapping === "agx"
          ? ToneMappingMode.AGX
          : ToneMappingMode.ACES_FILMIC,
    });
    const smaaEffect = new SMAAEffect({ preset: SMAAPreset.MEDIUM });
    const vignetteEffect = new VignetteEffect({
      darkness: props.quality.vignette ? 0.3 : 0,
      offset: 0.38,
    });

    const effectPassB = props.quality.smaa
      ? new EffectPass(
          camera,
          motionBlurEffect,
          bloomEffect,
          exposureEffect,
          toneMappingEffect,
          smaaEffect,
          vignetteEffect,
        )
      : new EffectPass(
          camera,
          motionBlurEffect,
          bloomEffect,
          exposureEffect,
          toneMappingEffect,
          vignetteEffect,
        );
    composer.addPass(effectPassB);
    for (const pass of [aoPass, effectPassA, effectPassB])
      pass?.setDepthTexture(depth.texture, T.BasicDepthPacking);

    composer.setSize(size.width, size.height);
    const velocity = new RigidVelocity();
    bundleRef.current = {
      velocity,
      composer,
      aoPass,
      ssrEffect,
      godRaysEffect,
      motionBlurEffect,
      bloomEffect,
      exposureEffect,
      toneMappingEffect,
      vignetteEffect,
    };
    if (props.composerRef) props.composerRef.current = composer;

    return () => {
      velocity.dispose();
      composer.dispose();
      bundleRef.current = null;
      if (props.composerRef) props.composerRef.current = null;
    };
  }, [
    gl,
    scene,
    camera,
    props.enabled,
    props.paused,
    useN8Ao,
    props.quality.id,
    props.quality.aoMode,
    props.quality.bloomMipLevels,
    props.quality.smaa,
    props.toneMapping,
    props.span,
  ]);

  useEffect(() => {
    const bundle = bundleRef.current;
    if (!bundle) return;
    bundle.composer.setSize(size.width, size.height);
  }, [size.width, size.height]);

  useFrame(
    (_, delta) => {
      const now = performance.now();
      if (lastNowRef.current !== null && !props.paused) {
        props.onFrameDeltaMs(now - lastNowRef.current);
      }
      lastNowRef.current = now;

      if (props.paused) return;

      if (!props.enabled) {
        gl.toneMapping =
          props.toneMapping === "agx"
            ? T.AgXToneMapping
            : T.ACESFilmicToneMapping;
        gl.toneMappingExposure = evToLinear(
          props.exposureEv + props.env.exposureBiasEv,
        );
        return;
      }

      const bundle = bundleRef.current;
      if (!bundle) return;

      const ssrActive =
        props.layers.reflections && props.quality.ssrMode !== "off";
      const ssrScale = props.quality.ssrMode === "half" ? 0.5 : 1.0;
      bundle.ssrEffect.updateCamera(
        camera,
        size.width * ssrScale,
        size.height * ssrScale,
        Math.max(1.5, props.span * 2.4),
        props.quality.ssrSteps,
        ssrActive ? 0.52 : 0,
      );

      sunDirRef.current.set(...props.env.sunDirection).normalize();
      sunColorRef.current.set(props.env.sunColor);
      const raysActive =
        props.layers.atmosphere &&
        props.quality.godRays &&
        props.quality.godRaysSamples > 0;
      bundle.godRaysEffect.updateSun(
        camera,
        sunDirRef.current,
        sunColorRef.current,
        raysActive ? props.godRaysIntensity : 0,
        props.quality.godRaysSamples,
      );

      const blurActive = props.layers.motionBlur || props.motionBlurOverride;
      const blurSamples = Math.max(8, props.quality.motionBlurSamples);
      const rigid = bundle.motionBlurEffect.uniforms.get("uRigidVelocity");
      if (rigid)
        rigid.value = blurActive
          ? bundle.velocity.sample(gl, scene, camera)
          : null;
      bundle.motionBlurEffect.updateMatrices(
        camera,
        blurActive ? props.motionBlurStrength : 0,
        blurActive ? blurSamples : 0,
      );

      bundle.bloomEffect.intensity = props.layers.bloom
        ? props.bloomIntensity
        : 0;
      bundle.bloomEffect.luminanceMaterial.threshold = props.bloomThreshold;
      bundle.exposureEffect.setExposure(
        evToLinear(props.exposureEv + props.env.exposureBiasEv),
      );
      bundle.vignetteEffect.darkness = props.quality.vignette ? 0.3 : 0;

      bundle.composer.render(delta);
    },
    props.enabled || props.paused ? 1 : 0,
  );

  return null;
}
