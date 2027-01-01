// Post-deploy check: node scripts/smoke-deploy.mjs [site-url] [--screenshots dir]
// Pre-upload check:  node scripts/smoke-deploy.mjs --dir release/frontend/dist
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { clerkOrigin } from "./web-config.mjs";

const args = process.argv.slice(2);
function option(name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  assert.ok(value && !value.startsWith("--"), name + " needs a value");
  args.splice(i, 2);
  return value;
}
const dir = option("--dir");
const screenshots = option("--screenshots");
assert.ok(
  args.length <= 1 && !args.some((a) => a.startsWith("--")),
  "Unexpected arguments",
);

function meta(html, name) {
  const tag = html
    .match(/<meta\b[^>]*>/gi)
    ?.find((t) => t.includes('name="' + name + '"'));
  return tag?.match(/\bcontent="([^"]*)"/i)?.[1] ?? "";
}
function directives(csp) {
  return new Map(
    csp
      .split(";")
      .map((s) => s.trim().split(/\s+/))
      .filter((s) => s[0])
      .map(([name, ...values]) => [name, values]),
  );
}
function configuration(html, csp) {
  const api = meta(html, "forgen-api");
  const key = meta(html, "forgen-clerk");
  assert.ok(
    api,
    "Frontend has no API URL. Configure VITE_API_URL before publishing.",
  );
  assert.ok(
    key,
    "Frontend has no Clerk publishable key. Configure VITE_CLERK_PUBLISHABLE_KEY before publishing.",
  );
  const clerk = clerkOrigin(key);
  if (process.env.VITE_API_URL)
    assert.equal(
      api,
      process.env.VITE_API_URL,
      "API URL differs from VITE_API_URL",
    );
  if (process.env.VITE_CLERK_PUBLISHABLE_KEY)
    assert.ok(
      key === process.env.VITE_CLERK_PUBLISHABLE_KEY,
      "Clerk key differs from VITE_CLERK_PUBLISHABLE_KEY",
    );
  assert.ok(csp, "Content-Security-Policy is missing");
  const policy = directives(csp);
  assert.ok(
    policy.get("connect-src")?.includes(api),
    "CSP does not allow the API",
  );
  assert.ok(
    policy.get("script-src")?.includes(clerk),
    "CSP does not allow Clerk",
  );
  assert.ok(
    policy.get("frame-src")?.includes(clerk),
    "CSP does not allow Clerk frames",
  );
  return { api, key };
}

async function get(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(20000),
    headers: { "Cache-Control": "no-cache", ...init.headers },
  });
  assert.ok(response.ok, url + " returned HTTP " + response.status);
  return response;
}
async function library(url, origin) {
  const response = await get(url, {
    headers: origin ? { Origin: origin } : {},
  });
  const type = response.headers.get("content-type") ?? "";
  assert.match(
    type,
    /application\/json/i,
    url + " did not return JSON (" + type + ")",
  );
  if (origin)
    assert.equal(
      response.headers.get("access-control-allow-origin"),
      origin,
      "API does not allow requests from " + origin,
    );
  const data = await response.json();
  assert.ok(
    Array.isArray(data) && data.length > 0,
    url + " returned an empty library",
  );
  return data;
}

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log("PASS " + name);
  } catch (error) {
    failures++;
    console.error(
      "FAIL " +
        name +
        ": " +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}

function redirects(text, api) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  const proxy = lines.indexOf("/api/* " + api + "/api/:splat 200!");
  const fallback = lines.indexOf("/* /index.html 200");
  assert.ok(proxy >= 0, "_redirects has no proxy for /api/*");
  assert.ok(fallback > proxy, "SPA fallback must come after the API proxy");
}

const outdated =
  /outdated version of Clerk|signing (?:up|in) isn.t available|upgrade your Clerk SDK/i;

// Clerk only shows its "outdated version" notice once a sign-in is attempted,
// so start the Google flow and require that it leaves for Google.
async function googleStarts(page, path) {
  const button = page.getByRole("button", { name: /Continue with Google/i });
  assert.ok(await button.isEnabled(), "Continue with Google is disabled on " + path);
  await button.click();
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const host = new URL(page.url()).hostname;
    if (host === "accounts.google.com") return;
    const text = await page.locator("body").innerText().catch(() => "");
    assert.doesNotMatch(text, outdated, "Clerk reports an outdated SDK on " + path);
    await page.waitForTimeout(500);
  }
  assert.fail(
    "Continue with Google on " +
      path +
      " did not reach Google (stopped at " +
      new URL(page.url()).hostname +
      ")",
  );
}

async function main() {
  if (dir) {
    const base = resolve(dir);
    const read = (f) => {
      assert.ok(existsSync(join(base, f)), "Missing " + f + " in " + base);
      return readFileSync(join(base, f), "utf8");
    };
    await check("frontend files before publishing", async () => {
      const html = read("index.html");
      const csp =
        read("_headers").match(/Content-Security-Policy:\s*([^\n]+)/)?.[1] ??
        "";
      const { api } = configuration(html, csp);
      redirects(read("_redirects"), api);
      const script = html.match(/<script[^>]+src="(\/assets\/[^"]+)"/)?.[1];
      assert.ok(
        script && existsSync(join(base, script.slice(1))),
        "Frontend entry script is missing",
      );
    });
    return;
  }

  const site = new URL(
    args[0] || process.env.VITE_SITE_URL || "https://forgen-studio.netlify.app",
  ).origin;
  let models = [];
  await check("site configuration", async () => {
    const response = await get(site + "/");
    const { api } = configuration(
      await response.text(),
      response.headers.get("content-security-policy") ?? "",
    );
    assert.ok(
      response.headers.get("x-content-type-options"),
      "Security headers are missing",
    );
    models = await library(api + "/api/library", site);
  });
  await check("library API through the site", async () => {
    const data = await library(site + "/api/library");
    if (!models.length) models = data;
  });

  let browser;
  try {
    const requireWeb = createRequire(
      new URL("../apps/web/package.json", import.meta.url),
    );
    const { chromium } = requireWeb("@playwright/test");
    browser = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: [
        "--enable-unsafe-swiftshader",
        "--use-gl=angle",
        "--use-angle=swiftshader",
      ],
    });
    if (screenshots) mkdirSync(screenshots, { recursive: true });

    await check("library page", async () => {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1000 },
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      try {
        await page.goto(site + "/library", { waitUntil: "domcontentloaded" });
        await page
          .getByRole("heading", { name: "Library", exact: true })
          .waitFor({ timeout: 30000 });
        assert.ok(models.length, "No library data received");
        await page
          .getByText(models[0].title, { exact: true })
          .first()
          .waitFor({ timeout: 30000 });
        const image = page.locator(".cards img, [class*=card] img").first();
        await image.waitFor({ timeout: 30000 });
        await page.waitForFunction(() => {
          const img = document.querySelector("img[src*='/objects/'], main img");
          return (
            img instanceof HTMLImageElement &&
            img.complete &&
            img.naturalWidth > 0
          );
        });
        const body = await page.locator("body").innerText();
        assert.doesNotMatch(
          body,
          /Unexpected token|is not valid JSON|Could not load this view|service is unavailable/i,
        );
        assert.deepEqual(errors, [], "Browser errors on the library page");
        if (screenshots)
          await page.screenshot({ path: join(screenshots, "library.png") });
      } catch (e) {
        if (screenshots)
          await page
            .screenshot({ path: join(screenshots, "library-failed.png") })
            .catch(() => {});
        throw e;
      } finally {
        await page.close();
      }
    });

    for (const [name, path, screenshot] of [
      ["sign-in page", "/signin", "sign-in"],
      ["sign-in alias", "/sign-in", null],
      ["sign-up page", "/signup", "sign-up"],
      ["studio redirects signed-out visitors to sign-in", "/app", "studio"],
    ]) {
      await check(name, async () => {
        const page = await browser.newPage({
          viewport: { width: 1440, height: 1000 },
        });
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        try {
          await page.goto(site + path, { waitUntil: "domcontentloaded" });
          await page
            .getByRole("button", { name: /Continue with Google/i })
            .waitFor({ timeout: 30000 });
          assert.equal(
            new URL(page.url()).pathname,
            path === "/signup" ? "/signup" : "/signin",
          );
          assert.doesNotMatch(
            await page.locator("body").innerText(),
            /Sign-in is unavailable|Could not load this view/i,
          );
          if (path !== "/app") await googleStarts(page, path);
          assert.deepEqual(errors, [], "Browser errors on " + path);
          if (screenshots && screenshot)
            await page.screenshot({
              path: join(screenshots, screenshot + ".png"),
            });
        } finally {
          await page.close();
        }
      });
    }

    await check("studio assets", async () => {
      if (
        process.env.FORGEN_DIST_ASSETS ||
        existsSync("apps/web/dist/assets")
      ) {
        const { readdirSync } = await import("node:fs");
        const assets = process.env.FORGEN_DIST_ASSETS || "apps/web/dist/assets";
        for (const prefix of ["Projects-", "Studio-"]) {
          const files = readdirSync(assets).filter(
            (f) => f.startsWith(prefix) && f.endsWith(".js"),
          );
          assert.ok(files.length, "No local " + prefix + " chunk found");
          for (const file of files) {
            const response = await fetch(site + "/assets/" + file, {
              signal: AbortSignal.timeout(20000),
            });
            assert.ok(response.ok, file + " returned HTTP " + response.status);
            assert.match(
              response.headers.get("content-type") ?? "",
              /javascript/i,
              file + " is not served as JavaScript",
            );
          }
        }
      } else {
        throw Error(
          "Local build assets not found; set FORGEN_DIST_ASSETS to the published assets directory",
        );
      }
    });
  } finally {
    await browser?.close();
  }
}

try {
  await main();
} catch (error) {
  failures++;
  console.error(
    "FAIL " + (error instanceof Error ? error.message : String(error)),
  );
}
if (failures) {
  console.error(failures + " smoke check(s) failed");
  process.exitCode = 1;
} else console.log("Smoke checks passed");
