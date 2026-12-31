import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { build } from "esbuild";
test("reference thumbnails and render controls stay in the viewport", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message.slice(0, 250)));
  page.on("console", (m) => {
    if (/feedback loop|GL_INVALID|shader error/i.test(m.text()))
      failures.push(m.text().slice(0, 200));
  });
  await page.goto("/");
  await page
    .getByLabel("Reference image", { exact: true })
    .setInputFiles([
      "../../packages/library/previews/channel-bed.png",
      "../../packages/library/previews/angle-cleat.png",
    ]);
  await expect(page.locator(".ref-thumb")).toHaveCount(2);
  await page.getByLabel("Remove reference 2").click();
  await page.getByLabel("Describe your model").fill("Rangefinder camera");
  await page.getByRole("button", { name: "Create model", exact: true }).click();
  await page
    .getByLabel("Email address")
    .fill("render" + randomBytes(6).toString("hex") + "@example.org");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(page.locator('[data-model="ready"]')).toBeVisible({
    timeout: 120000,
  });
  await page.locator(".fg-render-toggle").click();
  const panel = page.locator(".fg-render-panel");
  await expect(panel).toBeVisible();
  if (test.info().project.name === "chromium") {
    await page.setViewportSize({ width: 960, height: 630 });
    await page
      .getByRole("group", { name: "Quality preset" })
      .getByText("High", { exact: true })
      .click();
    await page.waitForTimeout(1200);
    await page
      .getByRole("group", { name: "Quality preset" })
      .getByText("Draft", { exact: true })
      .click();
  }
  await page.waitForTimeout(350);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = await panel.boundingBox(),
      vp = await page.locator(".viewport").boundingBox();
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(vp!.x + vp!.width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(
      vp!.y + vp!.height + 1,
    );
    if (process.env.FORGEN_SCREENSHOTS)
      await page.screenshot({
        path: "../../docs/screenshots/render-" + width + ".png",
        timeout: 90000,
      });
  }
  await page.getByLabel("Close render panel").click();
  expect(failures.slice(0, 4)).toEqual([]);
});
test("WebCodecs exports both camera paths with decodable frames", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Use Chromium's WebCodecs VP9 encoder");
  const js = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
 import {exportCameraVideo} from './src/render/videoExport'
 import * as T from 'three'
 window.runVideo=async(mode)=>{
 const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
 renderer.setSize(320,180)
 const camera=new T.PerspectiveCamera(45,16/9,.01,500),scene=new T.Scene()
 camera.position.set(4,3,2)
 scene.add(new T.Mesh(new T.TorusKnotGeometry(.52,.15,64,12),new T.MeshNormalMaterial()))
 let result
 const states=new Set()
 const draw=()=>{renderer.render(scene,camera);states.add(camera.position.toArray().join())}
 await exportCameraVideo({camera,sourceCanvas:renderer.domElement,center:new T.Vector3(),span:2,signal:new AbortController().signal,renderFrame:draw,stepSimulation:()=>{},onProgress:s=>result=s,options:{mode,resolution:"720p",fps:24,durationSec:.5,format:"webm"}})
 const video=document.createElement("video");video.muted=true;video.src=result.outputUrl
 await video.play()
 await new Promise((ok,fail)=>{video.onended=ok;video.onerror=fail})
 const frames=video.getVideoPlaybackQuality().totalVideoFrames
 URL.revokeObjectURL(result.outputUrl);renderer.dispose()
 return {frames,codec:result.codecLabel,positions:states.size,restored:camera.position.toArray()}
 }`,
    },
    bundle: true,
    write: false,
    format: "iife",
  });
  await page.goto("/");
  await page.route("**/camera-test.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: js.outputFiles[0].text,
    }),
  );
  await page.addScriptTag({ url: "/camera-test.js" });
  for (const mode of ["turntable", "flythrough"]) {
    const result = await page.evaluate(
      (m) =>
        (
          window as unknown as {
            runVideo: (
              mode: string,
            ) => Promise<{
              frames: number;
              positions: number;
              codec: string;
              restored: number[];
            }>;
          }
        ).runVideo(m),
      mode,
    );
    expect(result.frames).toBeGreaterThan(1);
    expect(result.positions).toBeGreaterThan(9);
    expect(result.codec).toMatch(/VP/);
    expect(result.restored).toEqual([4, 3, 2]);
  }
});
