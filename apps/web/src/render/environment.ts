import * as T from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import {
  DEFAULT_HDRI_BASE_URL,
  ENV_PRESETS,
  buildHdriUrl,
  normalizeHdriBaseUrl,
} from "./presets";
import type { EnvPresetConfig, EnvPresetId } from "./types";

let configuredBaseUrl = DEFAULT_HDRI_BASE_URL;

export function setHdriBaseUrl(url: string): void {
  configuredBaseUrl = normalizeHdriBaseUrl(url);
}

export function getHdriBaseUrl(): string {
  return configuredBaseUrl;
}

interface RawHdriCacheEntry {
  texture: T.DataTexture;
  refs: number;
}

const rawHdriCache = new Map<string, RawHdriCacheEntry>();

export interface LoadedEnvironment {
  pmremMap: T.WebGLRenderTarget;
  rawEquirect: T.DataTexture | null;
  source: "hdri" | "fallback";
  preset: EnvPresetConfig;
  url: string | null;
  dispose: () => void;
}

export interface LoadEnvironmentOptions {
  baseUrl?: string;
  useRemoteHdri?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vWorldDir;

uniform vec3 uTopColor;
uniform vec3 uHorizonColor;
uniform vec3 uGroundColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uIsNight;
uniform float uIsStudio;
uniform float uCloudCover;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbmClouds(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p = p * 2.08 + vec2(3.1, -1.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vWorldDir);
  vec3 sun = normalize(uSunDir);

  if (uIsStudio > 0.5) {
    float g = smoothstep(-0.35, 0.85, d.y);
    vec3 col = mix(uGroundColor, uTopColor, g);
    // Crisp studio softboxes for metallic reflections.
    float keyBox = smoothstep(0.92, 0.96, dot(d, normalize(vec3(0.55, 0.65, 0.52))));
    float rimBox = smoothstep(0.9, 0.95, dot(d, normalize(vec3(-0.7, 0.42, -0.56))));
    float topStrip = smoothstep(0.84, 0.9, d.y) * smoothstep(0.7, 0.25, abs(d.x));
    col += vec3(2.4, 2.35, 2.25) * keyBox;
    col += vec3(1.8, 1.82, 1.88) * rimBox;
    col += vec3(1.3, 1.28, 1.24) * topStrip;
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  float elev = clamp(d.y, 0.0, 1.0);
  float horizonBlend = pow(1.0 - elev, 2.8);
  vec3 sky = mix(uTopColor, uHorizonColor, horizonBlend);

  if (d.y < 0.0) {
    float groundFade = smoothstep(0.0, -0.22, d.y);
    sky = mix(uHorizonColor * 0.65, uGroundColor, groundFade);
  }

  // Forward Mie glow around sun or moon.
  float sunCos = max(dot(d, sun), 0.0);
  float mie = pow(sunCos, 9.0) * 0.85 + pow(sunCos, 64.0) * 1.4;
  float disc = smoothstep(0.9991, 0.99965, sunCos);
  float horizonLift = smoothstep(-0.08, 0.06, d.y);
  sky += uSunColor * (mie * 0.55 + disc * uSunIntensity * 3.8) * horizonLift;

  // High altitude wispy clouds.
  if (d.y > 0.01 && uCloudCover > 0.01) {
    vec2 uv = d.xz / (d.y + 0.22) * 1.6;
    float c = fbmClouds(uv);
    float mask = smoothstep(0.72 - uCloudCover * 0.5, 0.96 - uCloudCover * 0.25, c);
    mask *= smoothstep(0.01, 0.18, d.y);
    vec3 cloudLit = mix(uHorizonColor, uSunColor * 1.35 + uHorizonColor * 0.3, pow(sunCos, 3.0));
    vec3 cloudShadow = mix(uTopColor * 0.65, uHorizonColor * 0.55, 0.45);
    vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(c * 0.9 + 0.15, 0.0, 1.0));
    sky = mix(sky, cloudCol, mask * clamp(uCloudCover * 1.25, 0.0, 0.92));
  }

  // Crisp stars for night scenes.
  if (uIsNight > 0.5 && d.y > 0.02) {
    vec2 starUv = floor(d.xz / max(d.y + 0.15, 0.15) * 180.0);
    float s = hash21(starUv);
    float twinkle = smoothstep(0.9965, 0.9998, s);
    sky += vec3(0.85, 0.9, 1.0) * twinkle * 2.4 * smoothstep(0.02, 0.2, d.y);
  }

  gl_FragColor = vec4(sky, 1.0);
}
`;

export function createProceduralSkyMaterial(
  preset: EnvPresetConfig,
  side: T.Side = T.BackSide,
): T.ShaderMaterial {
  return new T.ShaderMaterial({
    name: `forgen-sky-${preset.id}`,
    side,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new T.Color(preset.skyTop) },
      uHorizonColor: { value: new T.Color(preset.skyHorizon) },
      uGroundColor: { value: new T.Color(preset.skyGround) },
      uSunDir: { value: new T.Vector3(...preset.sunDirection).normalize() },
      uSunColor: { value: new T.Color(preset.sunColor) },
      uSunIntensity: { value: preset.sunIntensity },
      uIsNight: { value: preset.isNight ? 1 : 0 },
      uIsStudio: { value: preset.isStudio ? 1 : 0 },
      uCloudCover: { value: preset.cloudCover },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
  });
}

export function createProceduralSkyMesh(
  preset: EnvPresetConfig,
  radius = 400,
): T.Mesh<T.SphereGeometry, T.ShaderMaterial> {
  const geom = new T.SphereGeometry(radius, 36, 20);
  const mat = createProceduralSkyMaterial(preset, T.BackSide);
  const mesh = new T.Mesh(geom, mat);
  mesh.name = "forgen-procedural-sky";
  mesh.userData.forgenHelper = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  return mesh;
}

function bakeProceduralPmrem(
  gl: T.WebGLRenderer,
  preset: EnvPresetConfig,
): T.WebGLRenderTarget {
  const pmrem = new T.PMREMGenerator(gl);
  pmrem.compileEquirectangularShader();
  const skyScene = new T.Scene();
  const dome = createProceduralSkyMesh(preset, 40);
  skyScene.add(dome);
  const rt = pmrem.fromScene(skyScene, 0.01);
  dome.geometry.dispose();
  dome.material.dispose();
  pmrem.dispose();
  return rt;
}

async function fetchHdriTexture(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T.DataTexture> {
  const cached = rawHdriCache.get(url);
  if (cached) {
    cached.refs++;
    return cached.texture;
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const onExternalAbort = () => abort.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(url, { signal: abort.signal, mode: "cors" });
    if (!response.ok) {
      throw new Error(`HDRI fetch failed (${response.status}): ${url}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const loader = new HDRLoader();
    loader.setDataType(T.HalfFloatType);
    const parsed = loader.parse(arrayBuffer);
    const tex = new T.DataTexture(
      parsed.data,
      parsed.width,
      parsed.height,
      T.RGBAFormat,
      T.HalfFloatType,
    );
    tex.mapping = T.EquirectangularReflectionMapping;
    tex.colorSpace = T.LinearSRGBColorSpace;
    tex.magFilter = T.LinearFilter;
    tex.minFilter = T.LinearFilter;
    tex.flipY = true;
    tex.needsUpdate = true;
    rawHdriCache.set(url, { texture: tex, refs: 1 });
    return tex;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

function releaseHdriTexture(url: string | null): void {
  if (!url) return;
  const entry = rawHdriCache.get(url);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    entry.texture.dispose();
    rawHdriCache.delete(url);
  }
}

/**
 * Loads a Poly Haven CC0 1k HDRI using Three.js r180 HDRLoader and bakes a
 * PMREM map. Automatically falls back to the GLSL procedural atmospheric sky
 * when disabled, offline, or timed out.
 */
export async function loadEnvironmentPreset(
  gl: T.WebGLRenderer,
  presetId: EnvPresetId,
  options: LoadEnvironmentOptions = {},
): Promise<LoadedEnvironment> {
  const preset = ENV_PRESETS[presetId];
  const baseUrl = normalizeHdriBaseUrl(options.baseUrl ?? configuredBaseUrl);
  const useRemote = options.useRemoteHdri ?? true;
  const url = buildHdriUrl(presetId, baseUrl);

  if (useRemote) {
    try {
      const rawEquirect = await fetchHdriTexture(
        url,
        options.timeoutMs ?? 6000,
        options.signal,
      );
      if (options.signal?.aborted) {
        releaseHdriTexture(url);
        throw new Error("Environment load aborted");
      }
      const pmrem = new T.PMREMGenerator(gl);
      pmrem.compileEquirectangularShader();
      const pmremMap = pmrem.fromEquirectangular(rawEquirect);
      pmrem.dispose();
      return {
        pmremMap,
        rawEquirect,
        source: "hdri",
        preset,
        url,
        dispose: () => {
          pmremMap.dispose();
          releaseHdriTexture(url);
        },
      };
    } catch {
      if (options.signal?.aborted) {
        throw new Error("Environment load aborted");
      }
      // Graceful offline / CORS fallback below.
    }
  }

  const pmremMap = bakeProceduralPmrem(gl, preset);
  return {
    pmremMap,
    rawEquirect: null,
    source: "fallback",
    preset,
    url: null,
    dispose: () => {
      pmremMap.dispose();
    },
  };
}
