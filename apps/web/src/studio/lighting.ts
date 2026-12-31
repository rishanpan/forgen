import * as T from "three";
import { loadEnvironmentPreset } from "@/render/environment";
import { ENV_PRESETS } from "@/render/presets";
import type { EnvPresetId } from "@/render/types";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const studioView: [number, number, number] = [0.72, 0.49, 1.22];

export function lightStudio(gl: T.WebGLRenderer, scene: T.Scene): () => void {
  const pmrem = new T.PMREMGenerator(gl);
  const room = new RoomEnvironment();
  const map = pmrem.fromScene(room, 0.04);
  scene.environment = map.texture;
  room.dispose();
  pmrem.dispose();
  const sky = new T.HemisphereLight("#fff8eb", "#9c9a91", 0.65);
  const key = new T.DirectionalLight(0xffffff, 1.9);
  const rim = new T.DirectionalLight(0xffffff, 2.3);
  key.position.set(4, 7, 4);
  rim.position.set(-4, 3, -5);
  scene.add(sky, key, rim);
  return () => {
    scene.remove(sky, key, rim);
    scene.environment = null;
    map.dispose();
  };
}

/**
 * Extended preset-aware lighting helper backed by Poly Haven HDRIs with
 * automatic procedural sky fallback when offline or blocked by CORS.
 */
export async function lightPreset(
  gl: T.WebGLRenderer,
  scene: T.Scene,
  presetId: EnvPresetId,
  options?: { baseUrl?: string; useRemoteHdri?: boolean; signal?: AbortSignal },
): Promise<{ source: "hdri" | "fallback"; dispose: () => void }> {
  const preset = ENV_PRESETS[presetId];
  const env = await loadEnvironmentPreset(gl, presetId, options);
  scene.environment = env.pmremMap.texture;
  scene.environmentIntensity = preset.envIntensity;
  scene.userData.forgenRawEnv = env.rawEquirect;

  const hemi = new T.HemisphereLight(
    preset.hemiSky,
    preset.hemiGround,
    preset.hemiIntensity,
  );
  const key = new T.DirectionalLight(preset.sunColor, preset.sunIntensity);
  key.position.set(...preset.sunDirection).multiplyScalar(12);
  const rim = new T.DirectionalLight(preset.rimColor, preset.rimIntensity);
  rim.position.set(-preset.sunDirection[0] * 8, 4, -preset.sunDirection[2] * 8);
  scene.add(hemi, key, rim);

  return {
    source: env.source,
    dispose: () => {
      scene.remove(hemi, key, rim);
      scene.environment = null;
      scene.userData.forgenRawEnv = null;
      env.dispose();
    },
  };
}
