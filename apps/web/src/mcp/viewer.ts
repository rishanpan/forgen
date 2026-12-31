import { App } from "@modelcontextprotocol/ext-apps";
import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

const app = new App({ name: "Forgen", version: "0.2.0" }, {});
const stage = document.querySelector("main")!;
const status = document.querySelector("output")!;
const label = document.querySelector("strong")!;
const reset = document.querySelector<HTMLButtonElement>("#fit")!;
const open = document.querySelector<HTMLButtonElement>("#open")!;
let serial = 0,
  dispose = () => {};
function clear() {
  dispose();
  dispose = () => {};
  stage.replaceChildren();
  reset.hidden = true;
}
async function display(data: string, seq: number) {
  const binary = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const scene = (await new GLTFLoader().parseAsync(binary.buffer, "")).scene;
  if (serial !== seq) return;
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  stage.replaceChildren(renderer.domElement);
  renderer.domElement.setAttribute(
    "aria-label",
    "3D preview. Drag to orbit and scroll to zoom.",
  );
  const camera = new T.PerspectiveCamera(38, 1, 0.01, 100);
  const bounds = new T.Box3().setFromObject(scene);
  const center = bounds.getCenter(new T.Vector3()),
    span = Math.max(bounds.getSize(new T.Vector3()).length(), 1e-7);
  const sun = new T.DirectionalLight(0xfff5ec, 2.4);
  sun.position.set(4, 6, 3);
  scene.add(new T.HemisphereLight(0xffffff, 0xb2b9ab, 1.8), sun);
  const controls = new OrbitControls(camera, renderer.domElement);
  function draw() {
    renderer.render(scene, camera);
  }
  function fit() {
    camera.near = span / 1000;
    camera.far = span * 100;
    camera.updateProjectionMatrix();
    camera.position
      .copy(center)
      .addScaledVector(
        new T.Vector3(1, 0.72, 1).normalize(),
        (span * 1.65) / Math.min(1, camera.aspect),
      );
    controls.target.copy(center);
    controls.minDistance = span / 20;
    controls.maxDistance = span * 20;
    controls.update();
    draw();
  }
  const observer = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = stage;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    fit();
  });
  controls.addEventListener("change", draw);
  observer.observe(stage);
  reset.hidden = false;
  reset.onclick = fit;
  dispose = () => {
    observer.disconnect();
    controls.dispose();
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh) {
        obj.geometry.dispose();
        for (const mat of [obj.material].flat()) {
          mat.map?.dispose();
          mat.dispose();
        }
      }
    });
    renderer.dispose();
    renderer.forceContextLoss();
  };
}
app.ontoolresult = async (response) => {
  const seq = ++serial;
  clear();
  open.hidden = true;
  let value = response.structuredContent as Record<string, unknown> | undefined;
  try {
    if (value?.jobId && value.status !== "done") {
      while (value?.jobId && value.status === "running" && seq === serial) {
        status.textContent = String(value.stage ?? "Creating model");
        const job = await app.callServerTool({
          name: "get_job",
          arguments: { jobId: value.jobId, waitSeconds: 5 },
        });
        value = job.structuredContent as Record<string, unknown> | undefined;
      }
      if (seq !== serial) return;
      if (value?.status !== "done") throw Error();
      response = await app.callServerTool({
        name: "get_project",
        arguments: { projectId: value.projectId },
      });
      value = response.structuredContent as Record<string, unknown> | undefined;
    }
    if (seq !== serial) return;
    if (!value) throw Error();
    label.textContent = String(value.name ?? "Forgen");
    const url = new URL(String(value.url));
    if (url.protocol === "https:" || url.hostname === "localhost") {
      open.hidden = false;
      open.onclick = () => void app.openLink({ url: url.href });
    }
    status.textContent =
      Number(value.triangles).toLocaleString() + " triangles";
    if (typeof response._meta?.model === "string") {
      try {
        await display(response._meta.model, seq);
        return;
      } catch {
        if (seq !== serial) return;
      }
    }
    const image = response.content.find((x) => x.type === "image");
    if (image?.type !== "image") throw Error();
    const img = new Image();
    img.alt = label.textContent;
    img.src = "data:image/png;base64," + image.data;
    stage.replaceChildren(img);
  } catch {
    if (seq === serial)
      status.textContent = "Preview unavailable. Check the job in Forgen.";
  }
};
app.onteardown = async () => {
  serial++;
  clear();
  return {};
};
app.connect().catch(() => {
  status.textContent = "Open this preview in an MCP Apps client.";
});
