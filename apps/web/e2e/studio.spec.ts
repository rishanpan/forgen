import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

async function capture(page: Page, name: string) {
  if (
    process.env.FORGEN_SCREENSHOTS &&
    test.info().project.name === "chromium"
  ) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(650);
    await page.screenshot({
      path: "../../docs/screenshots/" + name + ".png",
      animations: "disabled",
      timeout: name === "extreme-world" ? 180000 : 60000,
    });
  }
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect
    .soft(
      result.violations.map((v) => [
        v.id,
        v.nodes.map((n) => [n.target, n.html, n.failureSummary]),
      ]),
    )
    .toEqual([]);
}
test("prompt to editable solid and STL", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const ready = () =>
    expect(page.locator('[data-model="ready"] canvas').first()).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await accessible(page);
  await capture(page, "landing");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "landing-mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel("Describe your model").fill("Rangefinder camera");
  await button("Create model").click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page).toHaveTitle(/Create account/);
  await accessible(page);
  await page
    .getByLabel("Email address")
    .fill("7" + randomBytes(9).toString("hex") + "@example.org");
  await button("Create account").click();
  await ready();
  expect(await context.cookies()).toEqual([]);
  await expect(page.locator(".stats")).toContainText("46 parts");
  await accessible(page);
  await capture(page, "studio");
  const width = page.getByLabel("Body width", { exact: true });
  await width.fill("150");
  await width.press("Enter");
  await expect(page.locator(".version")).toHaveText("v2");
  await ready();
  await button("casework").click();
  await capture(page, "inspector");
  await page.keyboard.press("g");
  await page.waitForTimeout(800);
  // Projected vertical handle on the camera body, using the default isometric view.
  const box = (await page.locator(".viewport").boundingBox())!;
  const x = box.x + box.width * 0.5 + 29,
    y = box.y + box.height * 0.5 - 46;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 36, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".version")).toHaveText("v3");
  await expect(page.locator(".version")).toHaveAttribute(
    "title",
    "Move casework",
  );
  await page.reload();
  await ready();
  await expect(width).toHaveValue("150");
  await expect(page.locator(".version")).toHaveText("v3");
  await button("casework").click();
  await page
    .getByLabel("Edit instruction")
    .fill("Increase focus travel to 26 mm");
  const sent = page.waitForRequest(
    (r) => r.url().endsWith("/edit") && r.method() === "POST",
  );
  await button("Send edit").click();
  expect((await sent).postDataJSON().part).toBe("casework");
  await expect(page.getByRole("dialog")).toContainText("Review edit");
  await expect(page.locator(".diff")).toContainText("reach = 26");
  await expect(page.getByLabel("Requested changes")).toContainText("Applied");
  await expect(page.getByLabel("Requested changes")).toContainText(
    "Focus travel = 26 mm",
  );
  await expect(page.getByAltText("Proposed model")).toHaveAttribute(
    "src",
    /^blob:/,
  );
  await button("Accept edit").click();
  await expect(page.locator(".version")).toHaveText("v4");
  await expect(page.getByLabel("Focus travel", { exact: true })).toHaveValue(
    "26",
  );
  await button("Version history").click();
  await page.locator(".versions button").last().click();
  await button("Compare").click();
  await expect(page.locator(".diff")).toContainText("casework");
  await button("Restore version").click();
  await expect(page.locator(".version")).toHaveText("v5");
  await expect(width).toHaveValue("144");
  await page.keyboard.press("/");
  await expect(page.getByLabel("Edit instruction")).toBeFocused();
  await button("Actions for casework").click();
  await page.getByRole("menuitem", { name: "Isolate" }).click();
  await button("Hide casework").click();
  await expect(
    page.getByRole("button", { name: /^Hide / }).first(),
  ).toBeAttached();
  await button("Show casework").click();
  await button("Script").click();
  await page.locator(".monaco-editor .view-lines").click();
  await page.keyboard.press("Space");
  await expect(button("Export")).toBeDisabled();
  await button("Discard").click();
  await expect(button("Export")).toBeEnabled();
  await button("Export").click();
  await page
    .getByRole("combobox", { name: "Format", exact: true })
    .selectOption("stl");
  await button("Prepare export").click();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download STL" }).click();
  const data = await readFile(await (await download).path());
  expect(data.length).toBeGreaterThan(84);
  expect(data.length).toEqual(84 + data.readUInt32LE(80) * 50);
  await page
    .getByRole("combobox", { name: "Preset", exact: true })
    .selectOption("game");
  await page.getByLabel("LOD0 triangle budget").selectOption("5000");
  await page
    .getByRole("combobox", { name: "Pivot", exact: true })
    .selectOption("center");
  await page.getByLabel("Merge by material").check();
  await button("Prepare export").click();
  await expect(page.getByText("Exported triangles")).toBeVisible();
  await expect(page.locator(".lod-report strong")).toHaveCount(4);
  await expect(page.getByRole("link", { name: "Download GLB" })).toBeVisible();
  await accessible(page);
  await capture(page, "game-export");
  await button("Close dialog").click();
  await button("Script").click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
  await page.getByLabel("Back to projects").click();
  await expect(page.locator(".project")).toHaveCount(1);
  await accessible(page);
  expect(errors).toEqual([]);
});

test("library project, phone controls, duplication, rename, search and deletion", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const size = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  };
  async function filterFits(label: string) {
    const fits = await page
      .getByLabel(label, { exact: true })
      .evaluate((el: HTMLSelectElement) => {
        const style = getComputedStyle(el);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = style.fontSize + " " + style.fontFamily;
        const width = context.measureText(el.selectedOptions[0].text).width;
        return (
          el.clientWidth >=
          width +
            parseFloat(style.paddingLeft) +
            parseFloat(style.paddingRight) +
            14
        );
      });
    expect(fits).toBe(true);
  }
  await page.goto("/library");
  await expect(page.locator(".model-card").first()).toBeVisible();
  await accessible(page);
  await capture(page, "library");
  for (const w of [320, 390]) {
    await size(w, 844);
    await filterFits("Category");
  }
  await accessible(page);
  await capture(page, "library-mobile");
  await size(1440, 900);
  await page.getByLabel("Search models").fill("Rangefinder");
  await page.locator(".model-card").first().click();
  await button("Open as project").click();
  await page
    .getByLabel("Email address")
    .fill("studio" + randomBytes(8).toString("hex") + "@example.org");
  await button("Create account").click();
  await expect(page.locator('[data-model="ready"]')).toBeVisible();
  await size(390, 844);
  await expect(
    page.getByText("Full manual editing works best on a larger screen."),
  ).toBeVisible();
  await expect(button("Move (G)")).toBeHidden();
  await accessible(page);
  await capture(page, "mobile");
  await button("Parameters").click();
  await expect(page.getByLabel("Body width", { exact: true })).toHaveValue(
    "144",
  );
  await button("Close inspector").click();
  await page.getByLabel("Back to projects").click();
  await expect(page.locator(".project")).toHaveCount(1);
  await filterFits("Sort projects");
  await accessible(page);
  await capture(page, "dashboard-mobile");
  await size(1280, 800);
  await capture(page, "dashboard");
  await button("Options for Rangefinder").click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await button("Duplicate").click();
  await expect(page.locator(".project")).toHaveCount(2);
  await button("Options for Rangefinder copy").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Project name").fill("Camera study");
  await button("Save changes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button("Options for Camera study")).toBeVisible();
  await page.getByLabel("Search projects").fill("study");
  await expect(page.locator(".project")).toHaveCount(1);
  await button("Options for Camera study").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await button("Delete project").click();
  await expect(page.getByText("No projects match this search.")).toBeVisible();
  await page.getByLabel("Search projects").clear();
  await expect(page.locator(".project")).toHaveCount(1);
});

test("returns to settings on a phone, signs out and redirects retired links", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const requests: boolean[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/usage") && r.method() === "GET")
      requests.push(/^Bearer /.test(r.headers().authorization ?? ""));
  });
  for (const route of ["forgot", "reset", "verify"]) {
    await page.goto("/" + route);
    await expect(page).toHaveURL(/\/signin$/);
  }
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/signin$/);
  await page.getByLabel("Email address").fill("account@example.org");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("progressbar", { name: "Today" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Manage account" }),
  ).toBeVisible();
  expect(requests).toEqual([true]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: /Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL("http://localhost:4173/");
  await page.goto("/app");
  await expect(page).toHaveURL(/\/signin$/);
});
test("landscape detail survives signup, reopen and viewport switch", async ({
  page,
}) => {
  await page.goto("/");
  const selector = page.getByLabel("Detail level");
  await expect(selector).toHaveValue("standard");
  await page.getByLabel("Model kind").selectOption({ label: "Landscape" });
  await selector.selectOption("high");
  await page.getByLabel("Describe your model").fill("Tidal island");
  await page.getByRole("button", { name: "Create model" }).click();
  await page
    .getByLabel("Email address")
    .fill("land" + randomBytes(8).toString("hex") + "@example.org");
  const sent = page.waitForRequest(
    (r) => r.url().endsWith("/generate") && r.method() === "POST",
    { timeout: 60000 },
  );
  await page.getByRole("button", { name: "Create account" }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    prompt: "Tidal island",
    kind: "landscape",
    detail: "high",
  });
  await expect(page.locator('[data-model="ready"]')).toBeVisible({
    timeout: 90000,
  });
  await expect(page.locator(".stats")).toContainText("High");
  await expect(page.getByLabel("Relief", { exact: true })).toHaveValue("17");
  await accessible(page);
  await page.reload();
  await expect(page.locator('[data-model="ready"]')).toBeVisible();
  const toggle = page.getByRole("button", { name: "Full quality" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await capture(page, "landscape");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Preset", exact: true })
    .selectOption("game");
  await page.getByLabel("Terrain heightmap").selectOption("513");
  await page.getByRole("button", { name: "Prepare export" }).click();
  await expect(
    page.getByRole("link", { name: "Download terrain ZIP" }),
  ).toBeVisible({ timeout: 120000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await accessible(page);
  await capture(page, "terrain-package-mobile");
  await page.keyboard.press("Escape");
});

test("Extreme streams 64 tiles into the viewport", async ({ page }) => {
  test.setTimeout(480000);
  await page.goto("/");
  await page.getByLabel("Model kind").selectOption({ label: "Landscape" });
  await page.getByLabel("Detail level").selectOption("extreme");
  await page.getByLabel("Describe your model").fill("Tidal island");
  await page.getByRole("button", { name: "Create model" }).click();
  await page
    .getByLabel("Email address")
    .fill("world" + randomBytes(7).toString("hex") + "@example.org");
  await page.getByRole("button", { name: "Create account" }).click();
  const stats = page.locator(".stats");
  await expect(stats).toContainText("64 tiles", { timeout: 420000 });
  const canvas = page.locator(".viewport canvas").first();
  await canvas.hover();
  await page.mouse.wheel(0, -380);
  await expect(stats).toContainText("Adaptive LOD");
  await capture(page, "extreme-world");
});

test("MCP account setup and one-time personal credentials", async ({
  page,
}) => {
  await page.goto("/settings");
  await page.getByLabel("Email address").fill("connector@example.org");
  await page.getByRole("button", { name: "Sign in" }).click();
  const section = page.getByRole("region", {
    name: "Connect to ChatGPT / Claude",
  });
  await expect(
    section.getByText("http://localhost:8787/mcp", { exact: true }),
  ).toBeVisible();
  await section.getByText("Claude Code and Cursor", { exact: true }).click();
  await expect(section.getByText(/"mcpServers"/)).toBeVisible();
  await accessible(page);
  await section.scrollIntoViewIfNeeded();
  await capture(page, "connections");
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await section.getByRole("button", { name: "Create token" }).click();
  await page.getByLabel("Token name").fill("Workbench");
  await page.getByLabel("Export files").check();
  await accessible(page);
  await capture(page, "create-token-mobile");
  await page.getByRole("button", { name: "Generate token" }).click();
  await expect(page.locator("dialog code, [role=dialog] code")).toHaveText(
    /^fgn_[\w-]{43}$/,
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await expect(section.getByText(/read · export/)).toBeVisible();
  await expect(page.getByText(/^fgn_/)).toHaveCount(0);
  await page.getByRole("button", { name: "Revoke Workbench" }).click();
  await page.getByRole("button", { name: "Revoke token", exact: true }).click();
  await expect(section.getByText("No tokens created.")).toBeVisible();
});
