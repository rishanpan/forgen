import { build } from "esbuild";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function buildViewer(out) {
  const bundle = await build({
    entryPoints: ["apps/web/src/mcp/viewer.ts"],
    bundle: true,
    minify: true,
    legalComments: "inline",
    target: "es2022",
    format: "iife",
    platform: "browser",
    metafile: true,
    write: false,
  });
  const code = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  writeFileSync(
    join(out, "viewer.html"),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Forgen model</title>
  <style>*{box-sizing:border-box}body{margin:0;color:#f4f3ed;background:#171917;font:14px system-ui,sans-serif}header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px}strong{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}main{display:grid;place-items:center;height:clamp(220px,54vw,380px);width:100%;background:#232623}img,canvas{max-height:100%;max-width:100%;object-fit:contain}output{color:#c5c7bd;font-variant-numeric:tabular-nums}button{white-space:nowrap;border:1px solid #858b80;color:inherit;background:none;border-radius:6px;padding:10px 12px;font:inherit;cursor:pointer}#open{background:#ed9e63;color:#191913;border:0}button:focus-visible{outline:2px solid white;outline-offset:2px}</style>
  <header><strong>Forgen</strong><button hidden id="fit">Reset view</button></header><main></main><footer><output aria-live="polite">Loading model…</output><button hidden id="open">Open in Forgen</button></footer><script>${code}</script></html>`,
  );
  return bundle;
}
