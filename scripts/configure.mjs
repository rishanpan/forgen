import { readFileSync, writeFileSync } from "node:fs";
const origin = process.env.VITE_API_URL;
if (
  !origin ||
  !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(origin) ||
  new URL(origin).origin !== origin
)
  throw Error(
    "Set VITE_API_URL to the HTTPS API origin without a trailing slash",
  );
const dir = new URL("./frontend/dist/", import.meta.url);
const html = new URL("index.html", dir),
  headers = new URL("_headers", dir);
const page = readFileSync(html, "utf8"),
  rules = readFileSync(headers, "utf8");
const meta = /<meta name="forgen-api" content="[^"]*"/;
const policy = /(img-src|connect-src) 'self' blob: data:[^;\n]*/g;
if (!meta.test(page) || rules.match(policy)?.length !== 2)
  throw Error("Unexpected frontend build");
writeFileSync(
  html,
  page.replace(meta, '<meta name="forgen-api" content="' + origin + '"'),
);
writeFileSync(
  headers,
  rules.replace(policy, "$1 'self' blob: data: " + origin),
);
