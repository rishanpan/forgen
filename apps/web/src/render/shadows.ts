import * as T from "three";
import type { ShadowMode } from "./types";

let pcssRefCount = 0;
let originalShadowParsChunk: string | null = null;
let pcssPatched = false;

const PCSS_GLSL_HELPERS = /* glsl */ `
const int FORGEN_PCSS_SAMPLES = 16;

float forgenIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 forgenVogelDisk(int idx, int count, float phi) {
  float r = sqrt((float(idx) + 0.5) / float(count));
  float theta = float(idx) * 2.399963229728653 + phi;
  return vec2(cos(theta), sin(theta)) * r;
}

float forgenPcssDirectional(
  sampler2D shadowMap,
  vec2 shadowMapSize,
  float shadowBias,
  float shadowRadius,
  vec4 shadowCoord
) {
  vec2 texelSize = vec2(1.0) / shadowMapSize;
  float receiverDepth = shadowCoord.z + shadowBias;
  float angle = forgenIgn(gl_FragCoord.xy) * 6.2831853;
  float searchRadius = max(shadowRadius, 2.0) * 2.2;

  float avgBlocker = 0.0;
  float blockers = 0.0;
  for (int i = 0; i < FORGEN_PCSS_SAMPLES; i++) {
    vec2 offset = forgenVogelDisk(i, FORGEN_PCSS_SAMPLES, angle) * searchRadius * texelSize;
    float d = unpackRGBAToDepth(texture2D(shadowMap, shadowCoord.xy + offset));
    if (d < receiverDepth) {
      avgBlocker += d;
      blockers += 1.0;
    }
  }
  if (blockers < 0.5) {
    return 1.0;
  }
  avgBlocker /= blockers;
  float penumbra = clamp((receiverDepth - avgBlocker) / max(avgBlocker, 0.001), 0.0, 1.0);
  float filterRadius = mix(1.0, max(shadowRadius, 3.0) * 3.8, penumbra);

  float lit = 0.0;
  for (int i = 0; i < FORGEN_PCSS_SAMPLES; i++) {
    vec2 offset = forgenVogelDisk(i, FORGEN_PCSS_SAMPLES, angle + 1.5707963) * filterRadius * texelSize;
    float d = unpackRGBAToDepth(texture2D(shadowMap, shadowCoord.xy + offset));
    lit += step(receiverDepth, d);
  }
  return lit / float(FORGEN_PCSS_SAMPLES);
}
`;

/**
 * Installs a ref-counted PCSS filter patch into Three.js's shadow chunk.
 * Falls back cleanly without throwing if future Three.js internals shift.
 */
export function installPcssPatch(): boolean {
  pcssRefCount++;
  if (pcssPatched) return true;

  const chunk = T.ShaderChunk.shadowmap_pars_fragment;
  if (
    !chunk.includes("float getShadow(") ||
    !chunk.includes("SHADOWMAP_TYPE_PCF_SOFT")
  ) {
    pcssRefCount--;
    return false;
  }

  originalShadowParsChunk = chunk;
  const anchor = "#if defined( SHADOWMAP_TYPE_PCF_SOFT )";
  if (!chunk.includes(anchor)) {
    originalShadowParsChunk = null;
    pcssRefCount--;
    return false;
  }

  const replacement = `${anchor}
    return forgenPcssDirectional( shadowMap, shadowMapSize, shadowBias, shadowRadius, shadowCoord );
  #elif defined( FORGEN_SHADOWMAP_PCF_FALLBACK )`;

  T.ShaderChunk.shadowmap_pars_fragment = `${PCSS_GLSL_HELPERS}\n${chunk.replace(
    anchor,
    replacement,
  )}`;
  pcssPatched = true;
  return true;
}

export function uninstallPcssPatch(): void {
  if (pcssRefCount <= 0) return;
  pcssRefCount--;
  if (pcssRefCount === 0 && pcssPatched && originalShadowParsChunk !== null) {
    T.ShaderChunk.shadowmap_pars_fragment = originalShadowParsChunk;
    originalShadowParsChunk = null;
    pcssPatched = false;
  }
}

export function getPcssPatchRefCount(): number {
  return pcssRefCount;
}

export function configureRendererShadows(
  gl: T.WebGLRenderer,
  enabled: boolean,
  mode: ShadowMode,
): void {
  gl.shadowMap.enabled = enabled;
  if (!enabled) {
    uninstallPcssPatch();
    return;
  }

  if (mode === "vsm") {
    uninstallPcssPatch();
    gl.shadowMap.type = T.VSMShadowMap;
  } else if (mode === "pcss") {
    installPcssPatch();
    gl.shadowMap.type = T.PCFSoftShadowMap;
  } else {
    uninstallPcssPatch();
    gl.shadowMap.type = T.PCFSoftShadowMap;
  }
  gl.shadowMap.needsUpdate = true;
}
