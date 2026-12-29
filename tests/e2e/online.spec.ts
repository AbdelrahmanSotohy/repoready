import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { demoFiles } from "../../src/demo/project.ts";
import { makeZip } from "../helpers/zip.ts";

const DEMO = "http://127.0.0.1:4188/repoready/";
const zip = () => ({
  name: "my-project.zip",
  mimeType: "application/zip",
  buffer: makeZip(demoFiles().map((file) => ({ name: `my-project/${file.path}`, data: file.content }))),
});

/** Drops a real file or folder from the disk with the browser's own drag events. */
async function dropPath(page: Page, target: string): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [target], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await session.send("Input.dispatchDragEvent", { type, x: 600, y: 300, data });
    if (type === "dragOver") await expect(page.getByText("Drop the zip or folder to check it")).toBeVisible();
  }
}

test("checks a zip with the internet turned off and sends nothing", async ({ page, context }) => {
  await page.goto(DEMO);
  await expect(page.getByRole("heading", { level: 1, name: "Know what you are publishing" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await context.setOffline(true);
  const requests: string[] = [];
  const problems: string[] = [];
  page.on("request", (request) => { if (!request.url().startsWith("data:")) requests.push(request.url()); });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  await page.getByLabel("Choose a zip").setInputFiles(zip());
  await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
  await expect(page.getByText("my-project", { exact: true })).toBeVisible();
  await expect(page.getByText("made-up student project")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Was this useful?" })).toBeVisible();
  for (const name of [/^Findings/, /^Inventory/, /^Publish checklist/, /^Export/]) {
    await page.getByRole("link", { name }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  await expect(page.locator("pre")).toContainText("RepoReady report: my-project");
  expect(requests).toEqual([]);
  expect(problems).toEqual([]);
});

test("the content policy refuses every kind of connection", async ({ page }) => {
  await page.goto(DEMO);
  const blocked = await page.evaluate(async () => {
    const seen: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) => seen.push(event.effectiveDirective));
    const failed = await fetch(location.href).then(() => false, () => true);
    navigator.sendBeacon(location.href, "x");
    new Image().src = "https://example.com/x.png";
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { failed, seen };
  });
  expect(blocked.failed).toBe(true);
  expect(blocked.seen.filter((entry) => entry === "connect-src")).toHaveLength(2);
  expect(blocked.seen).toContain("img-src");
});

test("checks a folder dropped from the disk", async ({ page }) => {
  const parent = mkdtempSync(path.join(tmpdir(), "repoready-drop-"));
  try {
    const root = path.join(parent, "dropped-project");
    for (const file of demoFiles()) {
      mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true });
      writeFileSync(path.join(root, file.path), file.content);
    }
    await page.goto(DEMO);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await dropPath(page, root);
    await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
    await expect(page.getByText("dropped-project", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Folder, scanned/)).toBeVisible();
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("explains wrong files, returns to the example and forgets the project on reload", async ({ page }) => {
  await page.goto(DEMO);
  await page.getByLabel("Choose a zip").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText("Drop a .zip file or a whole folder");
  await page.getByLabel("Choose a zip").setInputFiles({ name: "broken.zip", mimeType: "application/zip", buffer: Buffer.from("not a zip") });
  await expect(page.getByRole("alert")).toContainText("The file is not a zip archive");
  await page.getByLabel("Choose a zip").setInputFiles(zip());
  await expect(page.getByText("my-project", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "your project was forgotten" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Know what you are publishing" })).toBeVisible();
  await page.getByLabel("Choose a zip").setInputFiles(zip());
  await expect(page.getByText("my-project", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "See the example" }).click();
  await expect(page.getByText("smart-plant-monitor", { exact: true })).toBeVisible();
  await expect(page.getByText("made-up student project")).toBeVisible();
});

test("links to GitHub with plain links", async ({ page }) => {
  await page.goto(DEMO);
  const stars = page.getByRole("link", { name: "Star on GitHub" });
  await expect(stars).toHaveCount(2);
  for (const link of await stars.all()) {
    await expect(link).toHaveAttribute("href", "https://github.com/AbdelrahmanSotohy/repoready");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
});
