import * as T from "three";
import type { ParticlePresetId } from "./types";

interface EmitterConfig {
  maxCount: number;
  additive: boolean;
  sizeMin: number;
  sizeMax: number;
  lifeMin: number;
  lifeMax: number;
  colorStart: string;
  colorEnd: string;
  opacity: number;
  speed: number;
  spread: number;
  gravity: number;
  mode: number;
}

const EMITTER_CONFIGS: Readonly<
  Record<Exclude<ParticlePresetId, "off">, EmitterConfig>
> = {
  spray: {
    maxCount: 220,
    additive: false,
    sizeMin: 0.05,
    sizeMax: 0.16,
    lifeMin: 0.65,
    lifeMax: 1.45,
    colorStart: "#d9e6ec",
    colorEnd: "#99b3be",
    opacity: 0.42,
    speed: 1.35,
    spread: 1.25,
    gravity: -2.2,
    mode: 0,
  },
  dust: {
    maxCount: 180,
    additive: false,
    sizeMin: 0.03,
    sizeMax: 0.14,
    lifeMin: 2.5,
    lifeMax: 6.0,
    colorStart: "#d8b490",
    colorEnd: "#9e7c5d",
    opacity: 0.3,
    speed: 0.22,
    spread: 2.4,
    gravity: 0.02,
    mode: 1,
  },
  smoke: {
    maxCount: 140,
    additive: false,
    sizeMin: 0.12,
    sizeMax: 0.42,
    lifeMin: 2.0,
    lifeMax: 4.5,
    colorStart: "#7b7a75",
    colorEnd: "#2e2f2d",
    opacity: 0.38,
    speed: 0.65,
    spread: 0.65,
    gravity: 0.28,
    mode: 2,
  },
  sparks: {
    maxCount: 260,
    additive: true,
    sizeMin: 0.015,
    sizeMax: 0.045,
    lifeMin: 0.35,
    lifeMax: 1.15,
    colorStart: "#ffe6a8",
    colorEnd: "#ff6b26",
    opacity: 0.95,
    speed: 2.4,
    spread: 1.4,
    gravity: -3.2,
    mode: 3,
  },
  exhaust: {
    maxCount: 180,
    additive: true,
    sizeMin: 0.08,
    sizeMax: 0.26,
    lifeMin: 0.22,
    lifeMax: 0.55,
    colorStart: "#cfe6ff",
    colorEnd: "#ff7e2e",
    opacity: 0.88,
    speed: 4.2,
    spread: 0.18,
    gravity: 0.0,
    mode: 4,
  },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aOffset;
attribute vec3 aVelocity;
attribute vec2 aLifeAge;
attribute float aSize;
attribute float aSeed;

uniform float uTime;
uniform float uGravity;
uniform float uScale;
uniform float uMode;

varying vec2 vUv;
varying float vT;
varying float vSeed;

void main() {
  vUv = uv;
  vSeed = aSeed;

  float life = max(aLifeAge.x, 0.05);
  float t = fract((aLifeAge.y + uTime) / life);
  vT = t;
  float age = t * life;

  vec3 pos = aOffset + aVelocity * age;
  pos.y += 0.5 * uGravity * age * age;

  // Curl-like drift for smoke / dust.
  if (uMode > 0.5 && uMode < 2.5) {
    pos.x += sin(age * 1.4 + aSeed * 18.0) * 0.12 * uScale * t;
    pos.z += cos(age * 1.1 + aSeed * 11.0) * 0.12 * uScale * t;
  }

  float grow = uMode < 2.6 ? mix(0.45, 1.8, t) : mix(1.0, 0.28, t);
  float size = aSize * uScale * grow;

  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  vec3 localBillboard;
  if (uMode > 2.5 && uMode < 3.5) {
    // Sparks stretch along vertical/velocity axis.
    localBillboard = right * (position.x * size * 0.45) + up * (position.y * size * 2.2);
  } else {
    localBillboard = right * (position.x * size) + up * (position.y * size);
  }

  vec4 worldPos = modelMatrix * vec4(pos + localBillboard, 1.0);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColorStart;
uniform vec3 uColorEnd;
uniform float uOpacity;
uniform float uMode;

varying vec2 vUv;
varying float vT;
varying float vSeed;

void main() {
  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  if (r > 1.0) discard;

  float soft = pow(1.0 - r, 2.2);
  float fade = smoothstep(0.0, 0.12, vT) * (1.0 - smoothstep(0.58, 1.0, vT));

  vec3 col = mix(uColorStart, uColorEnd, vT);

  if (uMode > 3.5) {
    // Jet exhaust core + Mach shock diamond rings.
    float diamond = abs(sin((vT * 5.0 + vSeed * 0.2) * 3.14159));
    float core = exp(-r * r * 5.0);
    col = mix(col, vec3(2.8, 3.1, 4.2), core * (1.0 - vT) * (0.45 + 0.55 * diamond));
    soft = exp(-r * r * 2.6);
  } else if (uMode > 2.5) {
    // Bright HDR sparks for selective bloom.
    col *= 3.2;
  }

  float alpha = soft * fade * uOpacity;
  if (alpha < 0.005) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * GPU-driven instanced billboard particle system with zero per-frame JS
 * matrix rebuilds or heap allocations.
 */
export class ParticleSystem {
  public readonly mesh: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial>;
  private readonly geometry: T.InstancedBufferGeometry;
  private readonly material: T.ShaderMaterial;
  private elapsed = 0;

  constructor(
    preset: Exclude<ParticlePresetId, "off">,
    density: number,
    origin: T.Vector3,
    span: number,
  ) {
    const cfg = EMITTER_CONFIGS[preset];
    const count = Math.max(
      12,
      Math.round(cfg.maxCount * Math.max(0.2, density)),
    );
    const rng = mulberry32(preset.charCodeAt(0) * 199 + preset.length * 73);

    const baseQuad = new T.PlaneGeometry(1, 1);
    this.geometry = new T.InstancedBufferGeometry();
    this.geometry.index = baseQuad.index;
    this.geometry.setAttribute("position", baseQuad.getAttribute("position"));
    this.geometry.setAttribute("uv", baseQuad.getAttribute("uv"));
    this.geometry.instanceCount = count;
    baseQuad.dispose();

    const offsets = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const lifeAge = new Float32Array(count * 2);
    const sizes = new Float32Array(count);
    const seeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const i2 = i * 2;
      const life = cfg.lifeMin + rng() * (cfg.lifeMax - cfg.lifeMin);
      lifeAge[i2] = life;
      lifeAge[i2 + 1] = rng() * life;
      sizes[i] = cfg.sizeMin + rng() * (cfg.sizeMax - cfg.sizeMin);
      seeds[i] = rng();

      if (preset === "dust") {
        offsets[i3] = origin.x + (rng() - 0.5) * span * 2.2;
        offsets[i3 + 1] = origin.y + (rng() - 0.2) * span * 0.9;
        offsets[i3 + 2] = origin.z + (rng() - 0.5) * span * 2.2;
        velocities[i3] = (rng() - 0.35) * cfg.speed * span * 0.3;
        velocities[i3 + 1] = (rng() - 0.5) * cfg.speed * span * 0.08;
        velocities[i3 + 2] = (rng() - 0.5) * cfg.speed * span * 0.25;
      } else if (preset === "exhaust") {
        offsets[i3] = origin.x + (rng() - 0.5) * span * 0.06;
        offsets[i3 + 1] = origin.y + (rng() - 0.5) * span * 0.06;
        offsets[i3 + 2] = origin.z - span * 0.42;
        velocities[i3] = (rng() - 0.5) * cfg.spread * span;
        velocities[i3 + 1] = (rng() - 0.5) * cfg.spread * span;
        velocities[i3 + 2] = -cfg.speed * span * (0.75 + rng() * 0.5);
      } else if (preset === "spray") {
        offsets[i3] = origin.x + (rng() - 0.5) * span * 0.9;
        offsets[i3 + 1] = origin.y - span * 0.25;
        offsets[i3 + 2] = origin.z + (rng() - 0.5) * span * 0.9;
        velocities[i3] = (rng() - 0.5) * cfg.spread * span * 0.45;
        velocities[i3 + 1] = cfg.speed * span * (0.4 + rng() * 0.6);
        velocities[i3 + 2] = (rng() - 0.5) * cfg.spread * span * 0.45;
      } else {
        offsets[i3] = origin.x + (rng() - 0.5) * span * 0.24;
        offsets[i3 + 1] = origin.y + span * 0.05;
        offsets[i3 + 2] = origin.z + (rng() - 0.5) * span * 0.24;
        velocities[i3] = (rng() - 0.5) * cfg.spread * span * 0.5;
        velocities[i3 + 1] = cfg.speed * span * (0.55 + rng() * 0.6);
        velocities[i3 + 2] = (rng() - 0.5) * cfg.spread * span * 0.5;
      }
    }

    this.geometry.setAttribute(
      "aOffset",
      new T.InstancedBufferAttribute(offsets, 3),
    );
    this.geometry.setAttribute(
      "aVelocity",
      new T.InstancedBufferAttribute(velocities, 3),
    );
    this.geometry.setAttribute(
      "aLifeAge",
      new T.InstancedBufferAttribute(lifeAge, 2),
    );
    this.geometry.setAttribute(
      "aSize",
      new T.InstancedBufferAttribute(sizes, 1),
    );
    this.geometry.setAttribute(
      "aSeed",
      new T.InstancedBufferAttribute(seeds, 1),
    );

    this.material = new T.ShaderMaterial({
      name: `forgen-particles-${preset}`,
      transparent: true,
      depthWrite: false,
      blending: cfg.additive ? T.AdditiveBlending : T.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uGravity: { value: cfg.gravity * Math.max(0.25, span * 0.15) },
        uScale: { value: Math.max(0.2, span) },
        uMode: { value: cfg.mode },
        uColorStart: { value: new T.Color(cfg.colorStart) },
        uColorEnd: { value: new T.Color(cfg.colorEnd) },
        uOpacity: { value: cfg.opacity },
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
    });

    this.mesh = new T.Mesh(this.geometry, this.material);
    this.mesh.name = `forgen-particles-${preset}`;
    this.mesh.frustumCulled = false;
    this.mesh.userData.forgenHelper = true;
    this.mesh.renderOrder = 10;
  }

  public update(deltaSec: number): void {
    const clamped = Math.max(0, Math.min(0.1, deltaSec));
    this.elapsed += clamped;
    this.material.uniforms.uTime.value = this.elapsed;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
