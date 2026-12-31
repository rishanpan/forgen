import { Effect, EffectAttribute } from "postprocessing";
import * as T from "three";

const EXPOSURE_FRAGMENT = /* glsl */ `
uniform float uExposure;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(inputColor.rgb * uExposure, inputColor.a);
}
`;

export class ExposureEffect extends Effect {
  constructor(exposureLinear = 1.0) {
    super("ForgenExposureEffect", EXPOSURE_FRAGMENT, {
      uniforms: new Map<string, T.Uniform<unknown>>([
        ["uExposure", new T.Uniform(exposureLinear)],
      ]),
    });
  }

  public setExposure(exposureLinear: number): void {
    const u = this.uniforms.get("uExposure");
    if (u) u.value = exposureLinear;
  }
}

const SSR_FRAGMENT = /* glsl */ `
uniform mat4 uProjection;
uniform mat4 uInverseProjection;
uniform float uIntensity;
uniform float uSteps;
uniform float uThickness;
uniform float uMaxDist;
uniform vec2 uTexelSize;

vec3 forgenViewPosFromDepth(vec2 uv, float depth) {
  vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 view = uInverseProjection * clip;
  return view.xyz / max(view.w, 1e-5);
}

vec3 forgenEstimateNormal(vec2 uv, vec3 centerPos) {
  vec2 dx = vec2(uTexelSize.x, 0.0);
  vec2 dy = vec2(0.0, uTexelSize.y);
  float dR = readDepth(clamp(uv + dx, 0.0, 1.0));
  float dL = readDepth(clamp(uv - dx, 0.0, 1.0));
  float dU = readDepth(clamp(uv + dy, 0.0, 1.0));
  float dD = readDepth(clamp(uv - dy, 0.0, 1.0));

  vec3 pR = forgenViewPosFromDepth(uv + dx, dR) - centerPos;
  vec3 pL = centerPos - forgenViewPosFromDepth(uv - dx, dL);
  vec3 pU = forgenViewPosFromDepth(uv + dy, dU) - centerPos;
  vec3 pD = centerPos - forgenViewPosFromDepth(uv - dy, dD);

  vec3 dpdx = (abs(pR.z) < abs(pL.z)) ? pR : pL;
  vec3 dpdy = (abs(pU.z) < abs(pD.z)) ? pU : pD;
  return normalize(cross(dpdx, dpdy));
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uIntensity <= 0.001 || uSteps < 1.0) {
    outputColor = inputColor;
    return;
  }

  float rawDepth = readDepth(uv);
  if (rawDepth >= 0.9999) {
    outputColor = inputColor;
    return;
  }

  vec3 viewPos = forgenViewPosFromDepth(uv, rawDepth);
  vec3 N = forgenEstimateNormal(uv, viewPos);
  vec3 V = normalize(viewPos);
  vec3 R = normalize(reflect(V, N));

  // Skip rays strongly facing back toward the camera.
  if (R.z > 0.35) {
    outputColor = inputColor;
    return;
  }

  float ndotv = clamp(dot(-V, N), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 3.2);
  float stepLen = uMaxDist / uSteps;

  vec3 hitColor = vec3(0.0);
  float hitWeight = 0.0;
  vec3 rayPos = viewPos + N * 0.03;

  for (int i = 1; i <= 32; i++) {
    if (float(i) > uSteps) break;
    rayPos += R * stepLen * (1.0 + float(i) * 0.08);
    vec4 clip = uProjection * vec4(rayPos, 1.0);
    if (clip.w <= 0.0001) break;
    vec2 sampleUv = (clip.xy / clip.w) * 0.5 + 0.5;
    if (sampleUv.x < 0.002 || sampleUv.x > 0.998 || sampleUv.y < 0.002 || sampleUv.y > 0.998) {
      break;
    }

    float sceneDepth = readDepth(sampleUv);
    if (sceneDepth >= 0.9999) continue;
    vec3 scenePos = forgenViewPosFromDepth(sampleUv, sceneDepth);
    float diff = scenePos.z - rayPos.z;
    if (diff > 0.0 && diff < uThickness) {
      vec2 edgeFade = smoothstep(vec2(0.0), vec2(0.1), sampleUv) *
        smoothstep(vec2(0.0), vec2(0.1), vec2(1.0) - sampleUv);
      float distFade = 1.0 - float(i) / uSteps;
      hitColor = texture2D(inputBuffer, sampleUv).rgb;
      hitWeight = edgeFade.x * edgeFade.y * distFade * (1.0 - diff / uThickness);
      break;
    }
  }

  float mixAmount = clamp(hitWeight * fresnel * uIntensity, 0.0, 0.65);
  outputColor = vec4(mix(inputColor.rgb, hitColor, mixAmount), inputColor.a);
}
`;

export interface SSREffectOptions {
  intensity?: number;
  steps?: number;
  thickness?: number;
  maxDist?: number;
}

export class SSREffect extends Effect {
  constructor(options: SSREffectOptions = {}) {
    super("ForgenSSREffect", SSR_FRAGMENT, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, T.Uniform<unknown>>([
        ["uProjection", new T.Uniform(new T.Matrix4())],
        ["uInverseProjection", new T.Uniform(new T.Matrix4())],
        ["uIntensity", new T.Uniform(options.intensity ?? 0.55)],
        ["uSteps", new T.Uniform(options.steps ?? 16)],
        ["uThickness", new T.Uniform(options.thickness ?? 0.45)],
        ["uMaxDist", new T.Uniform(options.maxDist ?? 6.0)],
        ["uTexelSize", new T.Uniform(new T.Vector2(1 / 1280, 1 / 720))],
      ]),
    });
  }

  public updateCamera(
    camera: T.Camera,
    width: number,
    height: number,
    maxDist: number,
    steps: number,
    intensity: number,
  ): void {
    const uProj = this.uniforms.get("uProjection");
    const uInvProj = this.uniforms.get("uInverseProjection");
    const uTexel = this.uniforms.get("uTexelSize");
    const uMaxDist = this.uniforms.get("uMaxDist");
    const uSteps = this.uniforms.get("uSteps");
    const uIntensity = this.uniforms.get("uIntensity");
    if (uProj) (uProj.value as T.Matrix4).copy(camera.projectionMatrix);
    if (uInvProj)
      (uInvProj.value as T.Matrix4).copy(camera.projectionMatrixInverse);
    if (uTexel)
      (uTexel.value as T.Vector2).set(
        1 / Math.max(1, width),
        1 / Math.max(1, height),
      );
    if (uMaxDist) uMaxDist.value = maxDist;
    if (uSteps) uSteps.value = steps;
    if (uIntensity) uIntensity.value = intensity;
  }
}

const GOD_RAYS_FRAGMENT = /* glsl */ `
uniform vec2 uSunScreen;
uniform vec3 uSunColor;
uniform float uIntensity;
uniform float uSamples;
uniform float uDensity;
uniform float uDecay;
uniform float uWeight;
uniform float uSunVisible;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uIntensity <= 0.001 || uSunVisible <= 0.001 || uSamples < 1.0) {
    outputColor = inputColor;
    return;
  }

  vec2 delta = (uv - uSunScreen) * (uDensity / uSamples);
  vec2 sampleUv = uv;
  float illumination = 1.0;
  vec3 accum = vec3(0.0);

  for (int i = 0; i < 56; i++) {
    if (float(i) >= uSamples) break;
    sampleUv -= delta;
    if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) {
      illumination *= uDecay;
      continue;
    }
    float d = readDepth(sampleUv);
    float skyMask = smoothstep(0.985, 0.9995, d);
    vec3 c = texture2D(inputBuffer, sampleUv).rgb;
    float lum = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    accum += skyMask * clamp(lum, 0.0, 2.5) * illumination * uWeight;
    illumination *= uDecay;
  }

  vec3 shafts = accum * uSunColor * uIntensity * uSunVisible;
  outputColor = vec4(inputColor.rgb + shafts, inputColor.a);
}
`;

export class GodRaysEffect extends Effect {
  private readonly projected = new T.Vector3();
  private readonly sunWorld = new T.Vector3();
  private readonly camForward = new T.Vector3();

  constructor(intensity = 0.42, samples = 24) {
    super("ForgenGodRaysEffect", GOD_RAYS_FRAGMENT, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, T.Uniform<unknown>>([
        ["uSunScreen", new T.Uniform(new T.Vector2(0.5, 0.5))],
        ["uSunColor", new T.Uniform(new T.Color("#ffb877"))],
        ["uIntensity", new T.Uniform(intensity)],
        ["uSamples", new T.Uniform(samples)],
        ["uDensity", new T.Uniform(0.78)],
        ["uDecay", new T.Uniform(0.95)],
        ["uWeight", new T.Uniform(0.085)],
        ["uSunVisible", new T.Uniform(1.0)],
      ]),
    });
  }

  public updateSun(
    camera: T.Camera,
    sunDirection: T.Vector3,
    sunColor: T.Color,
    intensity: number,
    samples: number,
  ): void {
    camera.getWorldDirection(this.camForward);
    const facing = this.camForward.dot(sunDirection);
    const facingFade = T.MathUtils.smoothstep(facing, -0.1, 0.45);

    this.sunWorld.copy(camera.position).addScaledVector(sunDirection, 200);
    this.projected.copy(this.sunWorld).project(camera);

    const sx = this.projected.x * 0.5 + 0.5;
    const sy = this.projected.y * 0.5 + 0.5;
    const edgeDist = Math.max(Math.abs(sx - 0.5), Math.abs(sy - 0.5));
    const edgeFade = 1 - T.MathUtils.smoothstep(edgeDist, 0.55, 1.35);

    const uScreen = this.uniforms.get("uSunScreen");
    const uColor = this.uniforms.get("uSunColor");
    const uIntensity = this.uniforms.get("uIntensity");
    const uSamples = this.uniforms.get("uSamples");
    const uVisible = this.uniforms.get("uSunVisible");
    if (uScreen) (uScreen.value as T.Vector2).set(sx, sy);
    if (uColor) (uColor.value as T.Color).copy(sunColor);
    if (uIntensity) uIntensity.value = intensity;
    if (uSamples) uSamples.value = samples;
    if (uVisible) uVisible.value = facingFade * edgeFade;
  }
}

const MOTION_BLUR_FRAGMENT = /* glsl */ `
uniform mat4 uCurrentViewProjInverse;
uniform mat4 uPreviousViewProj;
uniform sampler2D uRigidVelocity;
uniform float uStrength;
uniform float uSamples;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uStrength <= 0.001 || uSamples < 2.0) {
    outputColor = inputColor;
    return;
  }

  float rawDepth = readDepth(uv);
  vec4 clipNow = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 worldPos = uCurrentViewProjInverse * clipNow;
  worldPos /= max(worldPos.w, 1e-5);

  vec4 clipPrev = uPreviousViewProj * worldPos;
  vec2 prevUv = (clipPrev.xy / max(clipPrev.w, 1e-5)) * 0.5 + 0.5;
  vec4 rigid=texture2D(uRigidVelocity,uv);
  vec2 objectDelta = rigid.a > .5 && abs(rigid.b-rawDepth)<.0006 ? rigid.rg : vec2(0.);
  vec2 velocity = (uv - prevUv + objectDelta) * uStrength;

  float mag = length(velocity);
  if (mag < 0.0005) {
    outputColor = inputColor;
    return;
  }
  if (mag > 0.04) {
    velocity = velocity * (0.04 / mag);
  }

  vec3 accum = inputColor.rgb;
  float count = 1.0;
  for (int i = 1; i < 16; i++) {
    if (float(i) >= uSamples) break;
    float t = (float(i) / (uSamples - 1.0)) - 0.5;
    vec2 sampleUv = clamp(uv + velocity * t, 0.001, 0.999);
    accum += texture2D(inputBuffer, sampleUv).rgb;
    count += 1.0;
  }

  outputColor = vec4(accum / count, inputColor.a);
}
`;

export class MotionBlurEffect extends Effect {
  private readonly currViewProj = new T.Matrix4();
  private readonly prevViewProj = new T.Matrix4();
  private initialized = false;

  constructor(strength = 0.35, samples = 8) {
    super("ForgenMotionBlurEffect", MOTION_BLUR_FRAGMENT, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, T.Uniform<unknown>>([
        ["uCurrentViewProjInverse", new T.Uniform(new T.Matrix4())],
        ["uRigidVelocity", new T.Uniform(null)],
        ["uPreviousViewProj", new T.Uniform(new T.Matrix4())],
        ["uStrength", new T.Uniform(strength)],
        ["uSamples", new T.Uniform(samples)],
      ]),
    });
  }

  public updateMatrices(
    camera: T.Camera,
    strength: number,
    samples: number,
  ): void {
    this.currViewProj.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    if (!this.initialized) {
      this.prevViewProj.copy(this.currViewProj);
      this.initialized = true;
    }

    const uInv = this.uniforms.get("uCurrentViewProjInverse");
    const uPrev = this.uniforms.get("uPreviousViewProj");
    const uStr = this.uniforms.get("uStrength");
    const uSamples = this.uniforms.get("uSamples");

    if (uInv) (uInv.value as T.Matrix4).copy(this.currViewProj).invert();
    if (uPrev) (uPrev.value as T.Matrix4).copy(this.prevViewProj);
    if (uStr) uStr.value = strength;
    if (uSamples) uSamples.value = samples;

    this.prevViewProj.copy(this.currViewProj);
  }

  public resetHistory(): void {
    this.initialized = false;
  }
}
