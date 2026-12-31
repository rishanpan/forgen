import { webConfig } from "../../scripts/web-config.mjs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
// The standalone script editor has no pull requests or hosted completion UI.
function standaloneEditor() {
  return {
    name: "forgen-standalone-editor",
    transform(source: string, id: string) {
      if (id.endsWith("/base/common/codiconsLibrary.js")) {
        const glyphs = /0xec(?:1e|38|3[a-e]|42|4[c-e]|52)\)/;
        return source
          .split("\n")
          .filter((line) => !glyphs.test(line))
          .join("\n");
      }
      if (id.endsWith("/base/common/network.js"))
        return source.replace(/Schemas\.\w+Pr = '[^']+-pr';/g, "");
    },
  };
}
const root = fileURLToPath(new URL("../../", import.meta.url));
export default defineConfig(({ mode }) => {
  const test = mode === "e2e";
  const { page, csp } = webConfig(
    test
      ? { VITE_API_URL: "http://localhost:8787" }
      : loadEnv(mode, root, "VITE_"),
    !!process.env.NETLIFY && mode === "production",
  );
  return {
    envDir: root,
    resolve: {
      alias: {
        ...(test
          ? {
              "@/lib/identity": fileURLToPath(
                new URL("./e2e/identity.tsx", import.meta.url),
              ),
            }
          : {}),
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    plugins: [
      standaloneEditor(),
      react(),
      tailwindcss(),
      {
        name: "forgen-headers",
        transformIndexHtml(html) {
          return page(html);
        },
        transform(code, id) {
          // Strip trailing GLSL notes from the embedded line material.
          if (id.endsWith("/lines/LineMaterial.js"))
            return code.replace(/discard;[ \t]*\/\/[^\n]*/g, "discard;");
        },
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "_headers",
            source: [
              "/*",
              "  Content-Security-Policy: " + csp,
              "  X-Frame-Options: DENY",
              "  X-Content-Type-Options: nosniff",
              "  Referrer-Policy: strict-origin-when-cross-origin",
              "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
              "/assets/*",
              "  Cache-Control: public, max-age=31536000, immutable",
              "/assets/*.wasm",
              "  Content-Type: application/wasm",
              "/objects/*",
              "  Cache-Control: public, max-age=3600, must-revalidate",
              "",
            ].join("\n"),
          });
        },
      },
    ],
    worker: { format: "es", plugins: () => [standaloneEditor()] },
    build: {
      outDir: test ? ".e2e" : "dist",
      license: { fileName: "licenses/dependencies.md" },
      target: "es2022",
      sourcemap: false,
      chunkSizeWarningLimit: 2650,
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: { "/api": "http://localhost:8787" },
    },
    preview: {
      proxy: test
        ? { "/__forgen_test_token": "http://localhost:8788" }
        : undefined,
      port: 4173,
      strictPort: true,
      headers: { "Content-Security-Policy": csp },
    },
  };
});
