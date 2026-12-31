import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";
import {
  createSession,
  evalScript,
  tx,
  summarize,
  exportScene,
} from "../../dist/engine.js";

const missing = JSON.parse(
  readFileSync("packages/library/index.json", "utf8"),
).filter((item) => !existsSync("apps/web/public/objects/" + item.id + ".webp"));
if (missing.length) {
  const bundle = await build({
    entryPoints: ["apps/web/gallery.ts"],
    bundle: true,
    format: "iife",
    globalName: "Gallery",
    write: false,
  });
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  });
  let session;
  try {
    session = await createSession();
    const page = await browser.newPage();
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    for (const item of missing) {
      await tx(session, "reset");
      deepStrictEqual(
        summarize(
          await evalScript(session, item.script, undefined, item.detail),
        ),
        item.stats,
      );
      const glb = Buffer.from(await exportScene(session, "glb"));
      const image = await page.evaluate(
        (data) => window.Gallery.render(data),
        glb.toString("base64"),
      );
      writeFileSync(
        "apps/web/public/objects/" + item.id + ".webp",
        Buffer.from(image, "base64"),
        { flag: "wx" },
      );
      console.log(item.id);
    }
  } finally {
    session?.close();
    await browser.close();
  }
}
