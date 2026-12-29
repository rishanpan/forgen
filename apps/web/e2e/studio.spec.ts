import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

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
  await page.getByLabel("Describe your model").fill("Rangefinder camera");
  await button("Create model").click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page).toHaveTitle(/Create account/);
  await accessible(page);
  await page
    .getByLabel("Email address")
    .fill("7" + randomBytes(9).toString("hex") + "@example.org");
  await page
    .getByLabel("Password", { exact: true })
    .fill(randomBytes(16).toString("hex"));
  await button("Create account").click();
  await ready();
  expect(
    (await context.cookies()).some(
      (c) => c.httpOnly && c.sameSite === "None" && c.secure,
    ),
  ).toBe(true);
  await expect(page.locator(".stats")).toContainText("46 parts");
  await accessible(page);
  const width = page.getByLabel("Body width", { exact: true });
  await width.fill("150");
  await width.press("Enter");
  await expect(page.locator(".version")).toHaveText("v2");
  await ready();
  await button("casework").click();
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
  for (const w of [320, 390]) {
    await size(w, 844);
    await filterFits("Category");
  }
  await accessible(page);
  await size(1440, 900);
  await page.getByLabel("Search models").fill("Rangefinder");
  await page.locator(".model-card").first().click();
  await button("Open as project").click();
  await page
    .getByLabel("Email address")
    .fill("studio" + randomBytes(8).toString("hex") + "@example.org");
  await page
    .getByLabel("Password", { exact: true })
    .fill(randomBytes(16).toString("hex"));
  await button("Create account").click();
  await expect(page.locator('[data-model="ready"]')).toBeVisible();
  await size(390, 844);
  await expect(
    page.getByText("Full manual editing works best on a larger screen."),
  ).toBeVisible();
  await expect(button("Move (G)")).toBeHidden();
  await accessible(page);
  await button("Parameters").click();
  await expect(page.getByLabel("Body width", { exact: true })).toHaveValue(
    "144",
  );
  await button("Close inspector").click();
  await page.getByLabel("Back to projects").click();
  await expect(page.locator(".project")).toHaveCount(1);
  await filterFits("Sort projects");
  await accessible(page);
  await size(1280, 800);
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
