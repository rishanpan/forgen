import { buildViewer } from "./viewer.mjs";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { cp, mkdir, copyFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
const options = {
  bundle: true,
  entryNames: "[name]",
  format: "esm",
  platform: "node",
  target: "node22",
  outdir: "dist",
  packages: "external",
  loader: { ".sculta": "text" },
  logLevel: "info",
};
await build({
  ...options,
  entryPoints: [
    "packages/engine/src/worker.ts",
    "scripts/library.ts",
    "apps/server/src/index.ts",
    "apps/server/src/server.ts",
    "apps/server/src/config.ts",
  ],
});
await build({
  ...options,
  packages: undefined,
  platform: "browser",
  target: "es2022",
  entryPoints: {
    browser: "packages/engine/src/browser.ts",
    engine: "packages/engine/src/index.ts",
  },
});
await copyFile(require.resolve("sculta-3d/sculta.wasm"), "dist/sculta.wasm");
await cp("packages/engine/assets/bundled", "dist/bundled", { recursive: true });
await cp("packages/engine/assets/bundled", "apps/web/public/bundled", { recursive: true });
await copyFile("NOTICE", "dist/NOTICE");
await cp("packages/library/previews", "dist/library/previews", {
  recursive: true,
});
if (existsSync("packages/library/index.json"))
  await cp("packages/library/index.json", "dist/library/index.json");
await buildViewer("dist");
