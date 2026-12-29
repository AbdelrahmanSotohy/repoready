// Captures the README screenshots from the real dashboard and the real command line output.
// Usage: npm run build && node scripts/screenshots.mjs [output folder]
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { writeFixture } from "./make-fixture.mjs";

const out = path.resolve(process.argv[2] ?? "docs/screenshots");
const cli = path.resolve("dist/cli/index.js");
mkdirSync(out, { recursive: true });
const parent = mkdtempSync(path.join(tmpdir(), "repoready-shots-"));
const project = path.join(parent, "smart-plant-monitor");
writeFixture(project, { git: true });

const server = spawn(process.execPath, [cli, "serve", project, "--port", "0"], { stdio: ["ignore", "pipe", "ignore"] });
const url = await new Promise((resolve, reject) => {
  server.stdout.on("data", (data) => {
    const match = /http:\S+/.exec(String(data));
    if (match) resolve(match[0]);
  });
  server.on("exit", () => reject(new Error("The server stopped.")));
});
const base = url.slice(0, url.indexOf("#"));
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "chrome" });

async function shoot(name, { route = "overview", theme = "dark", viewport = { width: 1280, height: 900 }, fullPage = false, before } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1.5 });
  await page.addInitScript((value) => globalThis.localStorage.setItem("repoready-theme", value), theme);
  await page.goto(url);
  await page.locator("h1").first().waitFor();
  await page.goto(`${base}#/${route}`);
  await page.evaluate(() => globalThis.document.fonts.ready.then(() => true));
  if (before) await before(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage });
  await page.close();
}

/** Turns the colors of the real terminal output into HTML. The text itself is not changed. */
function ansiToHtml(text) {
  const classes = { 1: "b", 2: "d", 7: "i", 31: "r", 32: "g", 33: "y", 36: "c" };
  const active = new Set();
  let html = "";
  for (const part of text.split(/(\u001b\[\d+m)/)) {
    const code = /^\u001b\[(\d+)m$/.exec(part)?.[1];
    if (code === undefined) html += `<span class="${[...active].join(" ")}">${part.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span>`;
    else if (classes[code]) active.add(classes[code]);
    else for (const name of { 22: ["b", "d"], 27: ["i"], 39: ["r", "g", "y", "c"] }[code] ?? []) active.delete(name);
  }
  return html;
}

try {
  await Promise.all([
    shoot("overview"),
    shoot("overview-light", { theme: "light" }),
    shoot("findings", { route: "findings", before: async (page) => { await page.getByRole("button", { name: /Wi-Fi credentials/ }).click(); } }),
    shoot("inventory", { route: "inventory" }),
    shoot("checklist", { route: "checklist" }),
    shoot("export", { route: "export" }),
    shoot("mobile", { viewport: { width: 390, height: 844 } }),
  ]);
  // REPOREADY_COLOR makes the CLI keep its colors when it is not attached to a terminal.
  const { stdout } = spawnSync(process.execPath, [cli, "scan", project], { encoding: "utf8", env: { ...process.env, REPOREADY_COLOR: "1" } });
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1.5 });
  await page.setContent(`<style>body{margin:0;background:#0c100e}pre{margin:0;padding:24px 28px;color:#dbe3de;font:14px/1.5 Consolas,"DejaVu Sans Mono",monospace;white-space:pre-wrap}.b{font-weight:700}.d{color:#8b9890}.r{color:#ff8d82}.g{color:#62c793}.y{color:#f0b354}.c{color:#7fc4d8}.i{background:#dbe3de;color:#0c100e}</style><pre><span class="g">PS&gt;</span> repoready scan smart-plant-monitor\n${ansiToHtml(stdout)}</pre>`);
  // Only the first part fits a README, so the picture is cut at the bottom.
  await page.screenshot({ path: path.join(out, "terminal.png"), clip: { x: 0, y: 0, width: 1100, height: 880 } });
} finally {
  await browser.close();
  server.kill();
  rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log("Screenshots written.");
