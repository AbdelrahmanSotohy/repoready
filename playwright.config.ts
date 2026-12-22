import { defineConfig, devices } from "@playwright/test";

// CI installs Chromium. Locally an installed browser is used, so nothing has to be downloaded.
const channel = process.env["CI"] ? undefined : (process.env["BROWSER_CHANNEL"] ?? "chrome");

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  forbidOnly: Boolean(process.env["CI"]),
  fullyParallel: true,
  workers: 4,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], ...(channel ? { channel } : {}), trace: "off", screenshot: "off" },
  webServer: { command: "npm run preview:demo -- --port 4188 --strictPort", url: "http://127.0.0.1:4188/repoready/", reuseExistingServer: false },
});
