import { readFileSync, writeFileSync } from "node:fs";
import { webConfig } from "./web-config.mjs";
const { csp, page } = webConfig(process.env, true);
const dir = new URL("./frontend/dist/", import.meta.url);
const html = new URL("index.html", dir);
const headers = new URL("_headers", dir);
const content = page(readFileSync(html, "utf8"));
const rules = readFileSync(headers, "utf8");
const policy = /Content-Security-Policy: [^\n]+/g;
if (rules.match(policy)?.length !== 1)
  throw Error("Unexpected frontend headers");
writeFileSync(html, content);
writeFileSync(
  headers,
  rules.replace(policy, "Content-Security-Policy: " + csp),
);
writeFileSync(
  new URL("_redirects", dir),
  [
    "/api/* " + process.env.VITE_API_URL + "/api/:splat 200!",
    "/sign-in /signin 302",
    "/* /index.html 200",
    "",
  ].join("\n"),
);
writeFileSync(new URL("netlify.toml", dir), '[build]\n  publish = "."\n');
console.warn(
  "Frontend configured. Publish the contents of " +
    dir.pathname +
    ", then run pnpm smoke <site-url>.",
);
