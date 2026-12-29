import { expect, test } from "@playwright/test";

const DEMO = "http://127.0.0.1:4188/repoready/";
const ROUTES = ["", "overview", "findings", "inventory", "checklist", "export"];

test("starts with the landing page and shows the example without network requests", async ({ page }) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(DEMO);
  await expect(page.getByRole("heading", { level: 1, name: "Know what you are publishing" })).toBeVisible();
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByText("These are real results for a made-up student project.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
  await expect(page.getByRole("link", { name: /7 High/ })).toBeVisible();
  await page.goto(`${DEMO}#/export`);
  await expect(page.locator("pre")).toContainText("RepoReady report: smart-plant-monitor");
  expect(requests.every((request) => request.startsWith(DEMO) || request.startsWith("data:"))).toBe(true);
  expect(errors).toEqual([]);
});

for (const width of [320, 390, 768, 1280]) {
  test(`has no sideways scrolling at ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const route of ROUTES) {
      await page.goto(`${DEMO}#/${route}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(0);
    }
  });
}

test("remembers the theme", async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Light theme" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("draws one pillar for each file and links it to its findings", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${DEMO}#/overview`);
  const canvas = page.locator("canvas.lake");
  await expect(canvas).toBeVisible();
  const count = await page.locator(".pillar").count();
  expect(count).toBeGreaterThan(10);
  await expect(canvas).toHaveAttribute("aria-label", new RegExp(`each of ${count} files`));
  const picture = () => canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL());
  const first = await picture();
  await page.waitForTimeout(300);
  expect(await picture() === first, "the water stands still").toBe(true);
  const pillar = page.locator(".pillar", { hasText: "scripts/upload.sh" });
  await pillar.hover();
  await expect(page.locator(".pillar-label")).toContainText("High");
  await pillar.click();
  await expect(page.getByLabel("Path or text")).toHaveValue("scripts/upload.sh");
});

for (const theme of ["light", "dark"] as const) {
  test(`text has enough contrast in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((value) => { localStorage.setItem("repoready-theme", value); }, theme);
    for (const route of [...ROUTES, "findings?show=suppressed"]) {
      await page.goto(`${DEMO}#/${route}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForTimeout(200);
      const weak = await page.evaluate(() => {
        const channels = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
        const luminance = (color: string) => channels(color).slice(0, 3).reduce((sum, value, index) => {
          const part = value / 255;
          return sum + (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4) * ([0.2126, 0.7152, 0.0722][index] ?? 0);
        }, 0);
        const background = (element: Element | null): string => {
          for (let current = element; current; current = current.parentElement) {
            const color = getComputedStyle(current).backgroundColor;
            if (channels(color)[3] !== 0) return color;
          }
          return "rgb(255, 255, 255)";
        };
        const found: string[] = [];
        for (const element of document.querySelectorAll("body *")) {
          const own = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
          if (!own || !(element as HTMLElement).offsetParent) continue;
          const [a, b] = [luminance(getComputedStyle(element).color), luminance(background(element))];
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) found.push(`${element.className || element.tagName} ${ratio.toFixed(2)}`);
        }
        return found;
      });
      expect(weak, route).toEqual([]);
    }
  });
}
