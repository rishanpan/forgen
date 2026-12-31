import * as T from "three";

export interface ProceduralDetailUniforms {
  detailEnabled: number;
  detailStrength: number;
  detailScale: number;
  detailRidged: number;
  fogEnabled: number;
  fogColor: T.Color;
  fogDensity: number;
  fogHeight: number;
  fogBaseY: number;
  sunDir: T.Vector3;
  sunColor: T.Color;
  sunScatter: number;
}

interface UniformRefMap {
  uForgenDetailEnabled: { value: number };
  uForgenDetailStrength: { value: number };
  uForgenDetailScale: { value: number };
  uForgenDetailRidged: { value: number };
  uForgenFogEnabled: { value: number };
  uForgenFogColor: { value: T.Color };
  uForgenFogDensity: { value: number };
  uForgenFogHeight: { value: number };
  uForgenFogBaseY: { value: number };
  uForgenSunDir: { value: T.Vector3 };
  uForgenSunColor: { value: T.Color };
  uForgenSunScatter: { value: number };
}

interface DetailBinding {
  uniforms: UniformRefMap;
  state: ProceduralDetailUniforms;
  previousCacheKey: () => string;
  previousOnBeforeCompile: T.Material["onBeforeCompile"];
}

const bindings = new WeakMap<T.Material, DetailBinding>();

const GLSL_NOISE_LIB = /* glsl */ `
varying vec3 vForgenWorldPos;
varying vec3 vForgenWorldNormal;

uniform float uForgenDetailEnabled;
uniform float uForgenDetailStrength;
uniform float uForgenDetailScale;
uniform float uForgenDetailRidged;
uniform float uForgenFogEnabled;
uniform vec3 uForgenFogColor;
uniform float uForgenFogDensity;
uniform float uForgenFogHeight;
uniform float uForgenFogBaseY;
uniform vec3 uForgenSunDir;
uniform vec3 uForgenSunColor;
uniform float uForgenSunScatter;

float forgenHash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float forgenNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(forgenHash3(i + vec3(0.0, 0.0, 0.0)), forgenHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(forgenHash3(i + vec3(0.0, 1.0, 0.0)), forgenHash3(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(forgenHash3(i + vec3(0.0, 0.0, 1.0)), forgenHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(forgenHash3(i + vec3(0.0, 1.0, 1.0)), forgenHash3(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

float forgenFbm(vec3 p) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amp * forgenNoise3(p);
    p = p * 2.03 + vec3(13.7, -7.3, 5.1);
    amp *= 0.5;
  }
  return value;
}

float forgenRidged(vec3 p) {
  float value = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(forgenNoise3(p) * 2.0 - 1.0);
    value += amp * n * n;
    p = p * 2.11 + vec3(-4.2, 9.5, 2.7);
    amp *= 0.5;
  }
  return value;
}

float forgenDetailSample(vec3 wp, vec3 wn) {
  vec3 w = abs(wn);
  w = pow(max(w, vec3(0.001)), vec3(3.0));
  w /= (w.x + w.y + w.z);
  vec3 p = wp * max(uForgenDetailScale, 0.01);
  float base = mix(forgenFbm(p), forgenRidged(p), uForgenDetailRidged);
  float fine = forgenNoise3(p * 4.2);
  float strata = sin(wp.y * uForgenDetailScale * 3.1 + base * 2.2) * 0.5 + 0.5;
  float sideFactor = clamp(w.x + w.z, 0.0, 1.0);
  return mix(base * 0.78 + fine * 0.22, base * 0.55 + strata * 0.28 + fine * 0.17, sideFactor);
}
`;

export function defaultProceduralDetailState(): ProceduralDetailUniforms {
  return {
    detailEnabled: 0,
    detailStrength: 0.25,
    detailScale: 0.65,
    detailRidged: 0.35,
    fogEnabled: 0,
    fogColor: new T.Color("#b87f62"),
    fogDensity: 0.01,
    fogHeight: 8,
    fogBaseY: 0,
    sunDir: new T.Vector3(-0.82, 0.22, -0.53).normalize(),
    sunColor: new T.Color("#ffb877"),
    sunScatter: 0.65,
  };
}

/**
 * Attaches Layer 1 (world-space triplanar fBm / ridged noise detail) and
 * Layer 9 (exponential atmospheric height fog with Mie sun scattering) to a
 * MeshStandardMaterial or MeshPhysicalMaterial via onBeforeCompile.
 */
export function attachProceduralDetail(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
  initial: Partial<ProceduralDetailUniforms> = {},
): void {
  const existing = bindings.get(material);
  if (existing) {
    updateProceduralDetail(material, initial);
    return;
  }

  const state: ProceduralDetailUniforms = {
    ...defaultProceduralDetailState(),
    ...initial,
    fogColor: (
      initial.fogColor ?? defaultProceduralDetailState().fogColor
    ).clone(),
    sunDir: (initial.sunDir ?? defaultProceduralDetailState().sunDir)
      .clone()
      .normalize(),
    sunColor: (
      initial.sunColor ?? defaultProceduralDetailState().sunColor
    ).clone(),
  };

  const uniforms: UniformRefMap = {
    uForgenDetailEnabled: { value: state.detailEnabled },
    uForgenDetailStrength: { value: state.detailStrength },
    uForgenDetailScale: { value: state.detailScale },
    uForgenDetailRidged: { value: state.detailRidged },
    uForgenFogEnabled: { value: state.fogEnabled },
    uForgenFogColor: { value: state.fogColor },
    uForgenFogDensity: { value: state.fogDensity },
    uForgenFogHeight: { value: state.fogHeight },
    uForgenFogBaseY: { value: state.fogBaseY },
    uForgenSunDir: { value: state.sunDir },
    uForgenSunColor: { value: state.sunColor },
    uForgenSunScatter: { value: state.sunScatter },
  };

  const previousCacheKey = material.customProgramCacheKey.bind(material);
  const previousOnBeforeCompile = material.onBeforeCompile;

  const binding: DetailBinding = {
    uniforms,
    state,
    previousCacheKey,
    previousOnBeforeCompile,
  };
  bindings.set(material, binding);

  material.customProgramCacheKey = () =>
    `${previousCacheKey()}|forgen-detail-fog-v1`;

  material.onBeforeCompile = (shader, renderer) => {
    previousOnBeforeCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vForgenWorldPos;
varying vec3 vForgenWorldNormal;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vec4 forgenLocalPos = vec4(transformed, 1.0);
vec3 forgenLocalNormal = objectNormal;
#ifdef USE_INSTANCING
  forgenLocalPos = instanceMatrix * forgenLocalPos;
  forgenLocalNormal = mat3(instanceMatrix) * forgenLocalNormal;
#endif
vForgenWorldPos = (modelMatrix * forgenLocalPos).xyz;
vForgenWorldNormal = normalize(mat3(modelMatrix) * forgenLocalNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${GLSL_NOISE_LIB}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float forgenDetailVal = 0.5;
if (uForgenDetailEnabled > 0.5 && uForgenDetailStrength > 0.001) {
  forgenDetailVal = forgenDetailSample(vForgenWorldPos, vForgenWorldNormal);
  float shade = 1.0 + (forgenDetailVal - 0.5) * uForgenDetailStrength * 0.9;
  diffuseColor.rgb *= clamp(shade, 0.55, 1.45);
  vec3 warmTint = mix(vec3(0.92, 0.88, 0.84), vec3(1.06, 1.01, 0.95), forgenDetailVal);
  diffuseColor.rgb *= mix(vec3(1.0), warmTint, uForgenDetailStrength * 0.45);
}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
if (uForgenDetailEnabled > 0.5 && uForgenDetailStrength > 0.001) {
  roughnessFactor = clamp(
    roughnessFactor + (0.5 - forgenDetailVal) * uForgenDetailStrength * 0.35,
    0.04,
    1.0
  );
}`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
if (uForgenDetailEnabled > 0.5 && uForgenDetailStrength > 0.001) {
  float eps = 0.08 / max(uForgenDetailScale, 0.05);
  float h0 = forgenDetailSample(vForgenWorldPos, vForgenWorldNormal);
  float hx = forgenDetailSample(vForgenWorldPos + vec3(eps, 0.0, 0.0), vForgenWorldNormal);
  float hy = forgenDetailSample(vForgenWorldPos + vec3(0.0, eps, 0.0), vForgenWorldNormal);
  float hz = forgenDetailSample(vForgenWorldPos + vec3(0.0, 0.0, eps), vForgenWorldNormal);
  vec3 gradWorld = vec3(hx - h0, hy - h0, hz - h0) * (uForgenDetailStrength * 2.1);
  vec3 gradView = normalize(normal - (viewMatrix * vec4(gradWorld, 0.0)).xyz);
  normal = normalize(mix(normal, gradView, 0.55));
}`,
      )
      .replace(
        "#include <fog_fragment>",
        `#include <fog_fragment>
if (uForgenFogEnabled > 0.5 && uForgenFogDensity > 0.00001) {
  vec3 toFrag = vForgenWorldPos - cameraPosition;
  float dist = length(toFrag);
  vec3 rayDir = dist > 0.0001 ? toFrag / dist : vec3(0.0, 1.0, 0.0);
  float hFalloff = max(uForgenFogHeight, 0.1);
  float camAlt = max(0.0, cameraPosition.y - uForgenFogBaseY);
  float fragAlt = max(0.0, vForgenWorldPos.y - uForgenFogBaseY);
  float avgDecay = 0.5 * (exp(-camAlt / hFalloff) + exp(-fragAlt / hFalloff));
  float opticalDepth = dist * uForgenFogDensity * avgDecay;
  float fogAmount = clamp(1.0 - exp(-opticalDepth * opticalDepth * 1.15 - opticalDepth * 0.45), 0.0, 0.94);
  float sunCos = max(dot(rayDir, normalize(uForgenSunDir)), 0.0);
  float mie = pow(sunCos, 6.0) * uForgenSunScatter;
  vec3 hazeColor = uForgenFogColor + uForgenSunColor * mie * 0.55;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor, fogAmount);
}`,
      );
  };

  material.needsUpdate = true;
}

export function updateProceduralDetail(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
  patch: Partial<ProceduralDetailUniforms>,
): void {
  const binding = bindings.get(material);
  if (!binding) return;
  const { uniforms, state } = binding;

  if (patch.detailEnabled !== undefined) {
    state.detailEnabled = patch.detailEnabled;
    uniforms.uForgenDetailEnabled.value = patch.detailEnabled;
  }
  if (patch.detailStrength !== undefined) {
    state.detailStrength = patch.detailStrength;
    uniforms.uForgenDetailStrength.value = patch.detailStrength;
  }
  if (patch.detailScale !== undefined) {
    state.detailScale = patch.detailScale;
    uniforms.uForgenDetailScale.value = patch.detailScale;
  }
  if (patch.detailRidged !== undefined) {
    state.detailRidged = patch.detailRidged;
    uniforms.uForgenDetailRidged.value = patch.detailRidged;
  }
  if (patch.fogEnabled !== undefined) {
    state.fogEnabled = patch.fogEnabled;
    uniforms.uForgenFogEnabled.value = patch.fogEnabled;
  }
  if (patch.fogColor !== undefined) {
    state.fogColor.copy(patch.fogColor);
    uniforms.uForgenFogColor.value.copy(patch.fogColor);
  }
  if (patch.fogDensity !== undefined) {
    state.fogDensity = patch.fogDensity;
    uniforms.uForgenFogDensity.value = patch.fogDensity;
  }
  if (patch.fogHeight !== undefined) {
    state.fogHeight = patch.fogHeight;
    uniforms.uForgenFogHeight.value = patch.fogHeight;
  }
  if (patch.fogBaseY !== undefined) {
    state.fogBaseY = patch.fogBaseY;
    uniforms.uForgenFogBaseY.value = patch.fogBaseY;
  }
  if (patch.sunDir !== undefined) {
    state.sunDir.copy(patch.sunDir).normalize();
    uniforms.uForgenSunDir.value.copy(state.sunDir);
  }
  if (patch.sunColor !== undefined) {
    state.sunColor.copy(patch.sunColor);
    uniforms.uForgenSunColor.value.copy(patch.sunColor);
  }
  if (patch.sunScatter !== undefined) {
    state.sunScatter = patch.sunScatter;
    uniforms.uForgenSunScatter.value = patch.sunScatter;
  }
}

export function detachProceduralDetail(
  material: T.MeshStandardMaterial | T.MeshPhysicalMaterial,
): void {
  const binding = bindings.get(material);
  if (!binding) return;
  material.customProgramCacheKey = binding.previousCacheKey;
  material.onBeforeCompile = binding.previousOnBeforeCompile;
  bindings.delete(material);
  material.needsUpdate = true;
}

export function hasProceduralDetail(material: T.Material): boolean {
  return bindings.has(material);
}
