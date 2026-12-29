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
  const origin =
    mode === "e2e"
      ? "http://localhost:8787"
      : loadEnv(mode, root, "VITE_").VITE_API_URL || "";
  if (
    origin &&
    (!/^https?:\/\//.test(origin) || new URL(origin).origin !== origin)
  )
    throw Error("VITE_API_URL must be an origin without a trailing slash");
  if (
    mode === "production" &&
    process.env.NETLIFY &&
    !origin.startsWith("https://")
  )
    throw Error("Set VITE_API_URL to the HTTPS API origin");
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' blob: data: " + origin,
    "connect-src 'self' blob: data: " + origin,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
  return {
    define: { "import.meta.env.VITE_API_URL": JSON.stringify(origin) },
    envDir: root,
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    plugins: [
      standaloneEditor(),
      react(),
      tailwindcss(),
      {
        name: "forgen-headers",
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
      port: 4173,
      strictPort: true,
      headers: { "Content-Security-Policy": csp },
    },
  };
});
