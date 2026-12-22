import { expect, test } from "@playwright/test";

const DEMO = "http://127.0.0.1:4188/repoready/";
test.describe.configure({ mode: "parallel" });
const ROUTES = ["overview", "findings", "inventory", "checklist", "export"];

test("runs the real rules in the browser without network requests", async ({ page }) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(DEMO);
  await expect(page.getByText("Simulation.")).toBeVisible();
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
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(DEMO);
  await page.getByRole("button", { name: "Dark theme" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`text has enough contrast in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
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
