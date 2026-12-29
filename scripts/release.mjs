import { build, transformSync } from "esbuild";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, dirname, resolve } from "node:path";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  existsSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
const require = createRequire(import.meta.url);
const [major, minor] = process.versions.node.split(".").map(Number);
if (
  major < 22 ||
  (major === 22 && minor < 13) ||
  process.platform !== "linux" ||
  process.arch !== "x64" ||
  !process.report.getReport().header.glibcVersionRuntime
)
  throw Error("Build on Linux x86-64 with glibc and Node 22.13 or later");
const base = "release/backend",
  out = join(base, "dist");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const write = (p, data) =>
  writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
rmSync("release", { force: true, recursive: true });
mkdirSync(out, { recursive: true });
const opts = {
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  minify: true,
  keepNames: true,
  legalComments: "linked",
  metafile: true,
  loader: { ".sculta": "text" },
  banner: {
    js: 'import {createRequire as __req} from "node:module"; const require=__req(import.meta.url);',
  },
};
// Keep the workflow framework separate so application updates can be inspected independently.
const vendor = await build({
  ...opts,
  stdin: {
    contents: [
      'export {Mastra} from "@mastra/core/mastra";',
      'export {createStep,createWorkflow} from "@mastra/core/workflows";',
      'export {LibSQLStore} from "@mastra/libsql";',
    ].join("\n"),
    resolveDir: process.cwd(),
  },
  outfile: join(out, "workflows.mjs"),
  external: ["libsql", "*/auth/ee/fga-check.js"],
});
// Verify the bundled native driver actually matches this build runtime.
const probe = new (require("better-sqlite3"))(":memory:");
probe.close();
const api = await build({
  define: { FORGEN_BUILD_ABI: JSON.stringify(process.versions.modules) },
  ...opts,
  entryPoints: ["apps/server/src/index.ts", "packages/engine/src/worker.ts"],
  entryNames: "[name]",
  outdir: out,
  external: ["better-sqlite3", "argon2"],
  plugins: [
    {
      name: "workflow-dependency",
      setup(build) {
        build.onResolve({ filter: /^@mastra\// }, () => ({
          path: "./workflows.mjs",
          external: true,
        }));
      },
    },
  ],
});
const inventory = new Map();
function notice(root) {
  const m = json(join(root, "package.json")),
    id = m.name + "@" + m.version;
  if (inventory.has(id)) return;
  const dest = join(base, "licenses", id.replaceAll("/", "-"));
  const files = readdirSync(root).filter(
    (n) =>
      /^(licen[cs]e|notice|copyright|copying)([.-]|$)/i.test(n) &&
      !n.endsWith(".ts"),
  );
  for (const name of files)
    cpSync(join(root, name), join(dest, name), { recursive: true });
  inventory.set(id, m.license ?? "See package notices");
}
function collect(bundle) {
  for (const path of Object.keys(bundle.metafile.inputs)) {
    if (!path.includes("node_modules/")) continue;
    if (path.includes("/ee/")) throw Error("Unexpected optional module");
    const i = path.lastIndexOf("node_modules/") + 13;
    const parts = path.slice(i).split("/");
    notice(
      path.slice(0, i) +
        parts.slice(0, parts[0].startsWith("@") ? 2 : 1).join("/"),
    );
  }
}
collect(api);
collect(vendor);
// Resolve each native loader from its parent to respect pnpm's pinned transitive versions.
function native(name, files, from = process.cwd()) {
  const entry = createRequire(resolve(from, "package.json")).resolve(name);
  let dir = dirname(entry);
  while (
    !existsSync(join(dir, "package.json")) ||
    json(join(dir, "package.json")).name !== name
  ) {
    if (dirname(dir) === dir) throw Error("Package root missing: " + name);
    dir = dirname(dir);
  }
  const { version, main, type, license, exports } = json(
    join(dir, "package.json"),
  );
  const dst = join(base, "node_modules", name);
  mkdirSync(dst, { recursive: true });
  write(join(dst, "package.json"), {
    name,
    version,
    main,
    type,
    license,
    exports,
  });
  for (const f of files) {
    if (f.endsWith(".js") || f.endsWith(".cjs")) {
      const code = transformSync(readFileSync(join(dir, f), "utf8"), {
        target: "node22",
        minifyWhitespace: true,
        legalComments: "inline",
      }).code;
      mkdirSync(dirname(join(dst, f)), { recursive: true });
      writeFileSync(join(dst, f), code);
    } else cpSync(join(dir, f), join(dst, f), { recursive: true });
  }
  notice(dir);
  return dir;
}
const db = native("better-sqlite3", [
  "lib",
  "build/Release/better_sqlite3.node",
]);
native(
  "file-uri-to-path",
  ["index.js"],
  native("bindings", ["bindings.js"], db),
);
const hash = native("argon2", [
  "argon2.cjs",
  "prebuilds/linux-x64/argon2.glibc.node",
]);
native("@phc/format", ["index.js"], hash);
native("node-gyp-build", ["index.js", "node-gyp-build.js"], hash);
const client = createRequire(
  realpathSync("node_modules/@mastra/libsql/package.json"),
).resolve("@libsql/client");
const adapter = await build({
  ...opts,
  format: "cjs",
  banner: {},
  entryPoints: [client],
  outfile: join(base, "node_modules/@libsql/client/index.js"),
  external: ["libsql"],
});
collect(adapter);
const sql = native(
  "libsql",
  ["index.js", "promise.js", "auth.js", "sqlite-error.js"],
  dirname(client),
);
native("@libsql/linux-x64-gnu", ["index.node"], sql);
native("detect-libc", ["lib"], sql);
native("@neon-rs/load", ["dist/index.js"], sql);
write(
  join(base, "licenses/index.json"),
  Object.fromEntries([...inventory].sort()),
);
write(join(base, "package.json"), {
  name: "forgen",
  version: json("package.json").version,
  type: "module",
  private: true,
  engines: { node: ">=22.13" },
  scripts: { start: "node dist/index.js" },
});
for (const f of ["LICENSE", "NOTICE"]) cpSync(f, join(base, f));
cpSync(require.resolve("sculta-3d/sculta.wasm"), join(out, "sculta.wasm"));
for (const f of ["previews", "index.json"])
  cpSync(join("packages/library", f), join(out, "library", f), {
    recursive: true,
  });
cpSync("deploy", "release/deploy", { recursive: true });
cpSync(".env.example", "release/environment.example");
cpSync("scripts/configure.mjs", "release/configure.mjs");
execFileSync("pnpm", ["build:web"], {
  stdio: "inherit",
  env: { ...process.env, NETLIFY: "", VITE_API_URL: "" },
});
cpSync("apps/web/dist", "release/frontend/dist", { recursive: true });
writeFileSync("release/frontend/dist/_redirects", "/* /index.html 200\n");
console.log("Release staged in release/");
