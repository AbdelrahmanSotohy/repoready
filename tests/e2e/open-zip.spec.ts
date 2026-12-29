import { spawn, type ChildProcess } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { demoFiles } from "../../src/demo/project.ts";
import { makeZip } from "../helpers/zip.ts";

let server: ChildProcess;
let url: string;
const project = () => ({
  name: "my-project.zip",
  mimeType: "application/zip",
  buffer: makeZip(demoFiles().map((file) => ({ name: `my-project/${file.path}`, data: file.content }))),
});

test.beforeAll(async () => {
  const child = spawn(process.execPath, ["dist/cli/index.js", "serve", "--port", "0"], { stdio: ["ignore", "pipe", "inherit"] });
  server = child;
  url = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (data: Buffer) => {
      const match = /http:\S+/.exec(data.toString());
      if (match) resolve(match[0]);
    });
    child.on("exit", () => { reject(new Error("The server stopped.")); });
  });
});
test.afterAll(() => { server.kill(); });
// One server is shared, and the first test needs it before a project was opened.
test.describe.configure({ mode: "serial" });

/** Drops a file on the page the way File Explorer does. */
async function drop(page: Page, name: string, bytes: Buffer): Promise<void> {
  const data = await page.evaluateHandle(([fileName, content]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(content), (character) => character.charCodeAt(0))], fileName));
    return transfer;
  }, [name, bytes.toString("base64")] as const);
  await page.dispatchEvent("body", "dragover", { dataTransfer: data });
  await expect(page.getByText("Drop the zip to check it")).toBeVisible();
  await page.dispatchEvent("body", "drop", { dataTransfer: data });
  await expect(page.getByText("Drop the zip to check it")).toBeHidden();
}

test("starts empty, explains wrong files and opens a zip", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1, name: "Open a project" })).toBeVisible();
  await expect(page.getByRole("navigation")).toBeHidden();
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }

  await page.getByLabel("Choose a zip").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText("Only .zip files can be opened here");
  await page.getByLabel("Choose a zip").setInputFiles({ name: "broken.zip", mimeType: "application/zip", buffer: Buffer.from("not a zip") });
  await expect(page.getByRole("alert")).toContainText("The file is not a zip archive");

  await page.getByLabel("Choose a zip").setInputFiles(project());
  await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(page.getByText("my-project", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan again" })).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Not ready" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("opens a dropped zip from any page and shows its overview", async ({ page }) => {
  await page.goto(url);
  await page.getByRole("link", { name: /^Findings/ }).click();
  await page.getByLabel("Path or text").fill("server/");
  await drop(page, "second.zip", makeZip([{ name: "README.md", data: "# Second\n" }]));
  await expect(page.getByText("second", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Needs attention" })).toBeVisible();
  await page.getByRole("link", { name: /^Findings/ }).click();
  await expect(page.getByLabel("Path or text")).toHaveValue("");
});

test("the button can be reached with the keyboard", async ({ page }) => {
  await page.goto(url);
  const input = page.getByLabel("Open a zip");
  await input.focus();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(project());
  await expect(page.getByText("my-project", { exact: true })).toBeVisible();
});
