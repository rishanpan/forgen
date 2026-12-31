import * as T from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";

export interface WaterReflectorOptions {
  width: number;
  depth: number;
  textureSize: number;
  deepColor?: string;
  shallowColor?: string;
  sunDirection?: [number, number, number];
  sunColor?: string;
}

export interface AnimatedWaterHandle {
  reflector: Reflector;
  update: (timeSec: number, sunDir?: T.Vector3, sunColor?: T.Color) => void;
  dispose: () => void;
}

export function isWaterMeshName(name: string): boolean {
  return /(^|_)(river|lake|sea|ocean|water|pond|pool)(_|\d|$)/i.test(name);
}

export function isMirrorMeshName(name: string): boolean {
  return /(^|_)(mirror|chrome_plane|reflector)(_|\d|$)/i.test(name);
}

const WATER_REFLECTOR_SHADER = {
  name: "ForgenWaterReflectorShader",
  uniforms: {
    color: { value: new T.Color("#2b5c66") },
    tDiffuse: { value: null as T.Texture | null },
    textureMatrix: { value: new T.Matrix4() },
    uTime: { value: 0 },
    uDeepColor: { value: new T.Color("#14343f") },
    uShallowColor: { value: new T.Color("#2d6c75") },
    uSunDir: { value: new T.Vector3(-0.82, 0.22, -0.53).normalize() },
    uSunColor: { value: new T.Color("#ffc082") },
  },
  vertexShader: /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vUvReflect;
varying vec3 vWorldPos;

void main() {
  vUvReflect = textureMatrix * vec4(position, 1.0);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;

varying vec4 vUvReflect;
varying vec3 vWorldPos;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.12);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

vec3 computeWaveNormal(vec2 p, float t) {
  float eps = 0.08;
  float h0 =
    noise2(p * 0.55 + vec2(t * 0.42, t * 0.16)) * 0.55 +
    noise2(p * 1.45 - vec2(t * 0.28, -t * 0.51)) * 0.30 +
    noise2(p * 3.1 + vec2(t * 0.65, t * 0.33)) * 0.15;
  float hx =
    noise2((p + vec2(eps, 0.0)) * 0.55 + vec2(t * 0.42, t * 0.16)) * 0.55 +
    noise2((p + vec2(eps, 0.0)) * 1.45 - vec2(t * 0.28, -t * 0.51)) * 0.30 +
    noise2((p + vec2(eps, 0.0)) * 3.1 + vec2(t * 0.65, t * 0.33)) * 0.15;
  float hz =
    noise2((p + vec2(0.0, eps)) * 0.55 + vec2(t * 0.42, t * 0.16)) * 0.55 +
    noise2((p + vec2(0.0, eps)) * 1.45 - vec2(t * 0.28, -t * 0.51)) * 0.30 +
    noise2((p + vec2(0.0, eps)) * 3.1 + vec2(t * 0.65, t * 0.33)) * 0.15;

  return normalize(vec3((h0 - hx) * 1.65, 1.0, (h0 - hz) * 1.65));
}

void main() {
  vec3 N = computeWaveNormal(vWorldPos.xz, uTime);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec4 projUv = vUvReflect;
  projUv.xy += N.xz * projUv.w * 0.032;
  vec3 refl = texture2DProj(tDiffuse, projUv).rgb;

  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);

  // Subtle depth/color gradient across camera angle + sun specular glint.
  vec3 waterBody = mix(uDeepColor, uShallowColor, pow(1.0 - ndotv, 1.6));
  vec3 H = normalize(L + V);
  float specTight = pow(max(dot(N, H), 0.0), 260.0) * 3.2;
  float specBroad = pow(max(dot(N, H), 0.0), 28.0) * 0.35;

  vec3 col = mix(waterBody, refl, clamp(fresnel * 1.05, 0.18, 0.96));
  col += uSunColor * (specTight + specBroad);

  gl_FragColor = vec4(col, 0.96);
}
`,
};

/**
 * Builds a planar Reflector configured as an animated canyon river / lake
 * surface with Fresnel reflection blending and sun glints.
 */
export function createReflectiveWater(
  options: WaterReflectorOptions,
): AnimatedWaterHandle {
  const geom = new T.PlaneGeometry(options.width, options.depth);
  const reflector = new Reflector(geom, {
    clipBias: 0.004,
    textureWidth: options.textureSize,
    textureHeight: options.textureSize,
    color: 0xffffff,
    shader: WATER_REFLECTOR_SHADER,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.name = "forgen-water-reflector";
  reflector.userData.forgenHelper = true;

  const mat = reflector.material as T.ShaderMaterial;
  mat.transparent = true;
  if (options.deepColor) mat.uniforms.uDeepColor.value.set(options.deepColor);
  if (options.shallowColor)
    mat.uniforms.uShallowColor.value.set(options.shallowColor);
  if (options.sunDirection) {
    mat.uniforms.uSunDir.value.set(...options.sunDirection).normalize();
  }
  if (options.sunColor) mat.uniforms.uSunColor.value.set(options.sunColor);

  return {
    reflector,
    update: (timeSec, sunDir, sunColor) => {
      mat.uniforms.uTime.value = timeSec;
      if (sunDir) mat.uniforms.uSunDir.value.copy(sunDir).normalize();
      if (sunColor) mat.uniforms.uSunColor.value.copy(sunColor);
    },
    dispose: () => {
      reflector.dispose();
      geom.dispose();
      mat.dispose();
    },
  };
}

/**
 * Builds a crisp planar mirror using Three.js Reflector for mirror-tagged meshes.
 */
export function createPlanarMirror(
  width: number,
  height: number,
  textureSize: number,
  tint = "#dce2e6",
): Reflector {
  const geom = new T.PlaneGeometry(width, height);
  const reflector = new Reflector(geom, {
    clipBias: 0.003,
    textureWidth: textureSize,
    textureHeight: textureSize,
    color: new T.Color(tint).getHex(),
  });
  reflector.name = "forgen-planar-mirror";
  reflector.userData.forgenHelper = true;
  return reflector;
}
