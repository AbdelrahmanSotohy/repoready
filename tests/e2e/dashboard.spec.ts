import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { demoFiles } from "../../src/demo/project.ts";

let parent: string;
let project: string;
let server: ChildProcess;
let url: string;

test.beforeAll(async () => {
  const { writeFixture } = (await import("../../scripts/make-fixture.mjs" as string)) as { writeFixture: (target: string, options: { git: boolean }) => void };
  parent = mkdtempSync(path.join(tmpdir(), "repoready-e2e-"));
  project = path.join(parent, "smart-plant-monitor");
  writeFixture(project, { git: true });
  const child = spawn(process.execPath, ["dist/cli/index.js", "serve", project, "--port", "0"], { stdio: ["ignore", "pipe", "inherit"] });
  server = child;
  url = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (data: Buffer) => {
      const match = /http:\S+/.exec(data.toString());
      if (match) resolve(match[0]);
    });
    child.on("exit", () => { reject(new Error("The server stopped.")); });
  });
});
test.afterAll(() => {
  server.kill();
  rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("request", (request) => { if (!/^(?:http:\/\/127\.0\.0\.1|data:|blob:)/.test(request.url())) problems.push(`outside request`); });
  return problems;
}

test("shows the result, removes the key from the address and survives a reload", async ({ page }) => {
  const problems = watch(page);
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
  expect(page.url()).not.toContain("key=");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
  await expect(page.getByRole("link", { name: /7 High/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test("explains a missing key", async ({ page }) => {
  await page.goto(url.slice(0, url.indexOf("#")));
  await expect(page.getByRole("alert")).toContainText("Use the link printed in the terminal");
});

test("filters findings, opens details and keeps filters in the address", async ({ page }) => {
  await page.goto(url);
  await page.getByRole("link", { name: /7 High/ }).click();
  await expect(page.getByRole("status")).toContainText("7 of 21");
  await page.getByLabel("Path or text").fill("server/");
  await expect(page.getByRole("status")).toContainText("4 of 21");
  await page.reload();
  await expect(page.getByLabel("Path or text")).toHaveValue("server/");
  await page.getByRole("button", { name: /AWS access key/ }).click();
  await expect(page.locator(".finding.open").getByText("Revoke or rotate the credential first")).toBeVisible();
  await page.getByLabel("Path or text").fill("nothing-matches-this");
  await expect(page.getByText("No finding matches these filters")).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await page.getByLabel("Rule").selectOption({ label: "Phone number" });
  await expect(page.getByRole("status")).toContainText("1 of 21");
  await page.getByLabel("Show").selectOption("suppressed");
  await expect(page.getByText("Suppressed: Public lab address")).toBeVisible();
});

test("works with the keyboard", async ({ page }) => {
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("3");
  await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.getByLabel("Path or text")).toBeFocused();
  await page.keyboard.type("1");
  await expect(page.getByRole("heading", { level: 1, name: "Findings" })).toBeVisible();
  await page.getByLabel("Path or text").fill("");
  const rows = page.locator("[data-finding]");
  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "true");
});

test("lists files by git state and shows dependencies", async ({ page }) => {
  await page.goto(url);
  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByText(/^Untracked/).first().click();
  await expect(page.getByRole("cell", { name: "scripts/upload.sh" })).toBeVisible();
  await expect(page.locator("table.files tbody tr")).toHaveCount(1);
  await page.getByText("web/package.json").click();
  await expect(page.getByRole("cell", { name: "react" })).toBeVisible();
});

test("shows the checklist with suggestions", async ({ page }) => {
  await page.goto(url);
  await page.getByRole("link", { name: "Publish checklist" }).click();
  await expect(page.getByText("2 of 10 done")).toBeVisible();
  await expect(page.locator(".topics")).toContainText("esp32");
});

test("downloads exactly what the preview shows", async ({ page }) => {
  await page.goto(url);
  await page.getByRole("link", { name: "Export" }).click();
  for (const [label, file] of [["Markdown", "repoready-report.md"], ["JSON", "repoready-report.json"], ["HTML", "repoready-report.html"], ["Badge", "repoready-badge.svg"]] as const) {
    await page.getByText(label, { exact: true }).click();
    const preview = page.getByRole("region", { name: `Preview of ${file}` });
    await expect(preview).toBeVisible();
    const waiting = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download" }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe(file);
    expect(readFileSync(await download.path(), "utf8")).toBe(await preview.evaluate((element) => element.textContent));
  }
});

test("scans again after a change", async ({ page }) => {
  await page.goto(url);
  await page.getByRole("link", { name: /^Findings/ }).click();
  await expect(page.getByRole("status")).toContainText("21 of 21");
  writeFileSync(path.join(project, "extra.log"), "x");
  await page.getByRole("button", { name: "Scan again" }).click();
  await expect(page.getByRole("status")).toContainText("22 of 22", { timeout: 15_000 });
  rmSync(path.join(project, "extra.log"));
  await page.getByRole("button", { name: "Scan again" }).click();
  await expect(page.getByRole("status")).toContainText("21 of 21", { timeout: 15_000 });
});

test("never shows a planted value on any page", async ({ page }) => {
  // Pulls the fake secrets out of the synthetic files, so the list cannot go stale.
  const text = demoFiles().map((file) => (typeof file.content === "string" ? file.content : "")).join("\n");
  const secrets = [/AKIA\w{16}/, /ghp_\w+/, /(?<=SESSION_SECRET=).+/, /(?<=plants:)[^@]+/, /(?<="PlantLab", ")[^"]+/, /\+971[\d ]+\d/, /student\.name@[\w.]+/, /lab\.contact@[\w.]+/].map((pattern) => pattern.exec(text)?.[0] ?? "missing");
  expect(secrets).not.toContain("missing");
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const base = url.slice(0, url.indexOf("#"));
  for (const route of ["overview", "findings", "findings?show=suppressed", "inventory", "checklist", "export?format=md", "export?format=json", "export?format=html"]) {
    await page.goto(`${base}#/${route}`);
    if (route.startsWith("export")) await expect(page.locator("pre")).toBeVisible();
    const html = await page.content();
    for (const [index, secret] of secrets.entries()) expect(html.includes(secret), `secret ${index} on ${route}`).toBe(false);
  }
});
