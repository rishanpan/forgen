import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { lightStudio, studioView } from "./src/studio/lighting";

export async function render(encoded: string) {
  const { scene: mesh } = await new GLTFLoader().parseAsync(
    Uint8Array.from(atob(encoded), (x) => x.charCodeAt(0)).buffer,
    "",
  );
  const scene = new T.Scene();
  scene.add(mesh);
  const gl = new T.WebGLRenderer({ alpha: true, antialias: true });
  gl.setSize(1440, 1152);
  gl.toneMapping = T.ACESFilmicToneMapping;
  const cleanup = lightStudio(gl, scene);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
  const center = new T.Box3()
    .setFromObject(scene, true)
    .getCenter(new T.Vector3());
  camera.position
    .copy(center)
    .addScaledVector(new T.Vector3(...studioView).normalize(), 5000);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const bounds = new T.Box3(),
    v = new T.Vector3();
  scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    o.material.envMapIntensity = 0.82;
    const coords = o.geometry.getAttribute("position");
    const matrix = new T.Matrix4().multiplyMatrices(
      camera.matrixWorldInverse,
      o.matrixWorld,
    );
    for (let i = 0; i < coords.count; i++)
      bounds.expandByPoint(
        v.fromBufferAttribute(coords, i).applyMatrix4(matrix),
      );
  });
  const size = bounds.getSize(new T.Vector3()),
    mid = bounds.getCenter(v);
  const h = Math.max(size.x / 1.25, size.y) / 1.76;
  camera.left = mid.x - h * 1.25;
  camera.right = mid.x + h * 1.25;
  camera.top = mid.y + h;
  camera.bottom = mid.y - h;
  camera.updateProjectionMatrix();
  gl.render(scene, camera);
  const data = gl.domElement.toDataURL("image/webp", 0.94);
  cleanup();
  gl.dispose();
  gl.forceContextLoss();
  if (!data.startsWith("data:image/webp;base64,"))
    throw Error("WebP unavailable");
  return data.split(",")[1];
}
