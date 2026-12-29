import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/core/config.ts";
import { auditProject } from "../src/core/project.ts";
import { openArchive, safeEntryName } from "../src/core/zip.ts";
import { scan } from "../src/node/scan.ts";
import { samplePhoto } from "../src/demo/project.ts";
import { browserArchive } from "../src/web/local.ts";
import type { Report } from "../src/core/types.ts";
import { TOKENS } from "./helpers/fakes.ts";
import { CLEAN, ruleIds, tempFolder } from "./helpers/project.ts";
import { makeZip, type ZipInput } from "./helpers/zip.ts";

const token = TOKENS["security/github-token"]?.[0] ?? "";
const clean: ZipInput[] = Object.entries(CLEAN).map(([name, data]) => ({ name, data }));

/** Checks the archive with Node and with the browser reader, which have to agree on everything. */
async function scanZip(entries: ZipInput[] | Buffer, config?: object) {
  const folder = tempFolder();
  const file = path.join(folder, "project.zip");
  const bytes = Buffer.isBuffer(entries) ? entries : makeZip(entries);
  writeFileSync(file, bytes);
  const settings = path.join(folder, "config.json");
  if (config) writeFileSync(settings, JSON.stringify(config));
  const now = new Date();
  const inBrowser = auditProject({
    open: (current) => openArchive("project.zip", browserArchive(new Blob([new Uint8Array(bytes)])), current),
    ...(config ? { config: parseConfig(JSON.stringify(config)) } : {}),
    generatedAt: now.toISOString(),
  }).catch((error: unknown) => error);
  const report = await scan({ target: file, now, ...(config ? { config: settings } : {}) }).catch((error: unknown) => error);
  expect(await inBrowser).toEqual(report);
  if (report instanceof Error) throw report;
  // Nothing may be extracted next to the archive.
  expect(readdirSync(folder).sort()).toEqual(config ? ["config.json", "project.zip"] : ["project.zip"]);
  return report as Report;
}

describe("zip scan", () => {
  it("finds the same problems as a folder scan and unwraps a top folder", async () => {
    const report = await scanZip([...clean, { name: "src/a.ts", data: token }, { name: "b.txt", data: token, store: true }, { name: "p.jpg", data: samplePhoto() }].map((entry) => ({ ...entry, name: `app-main/${entry.name}` })));
    expect(report.project).toEqual({ name: "project", kind: "zip" });
    expect(ruleIds(report, "src/a.ts")).toEqual(["security/github-token"]);
    expect(ruleIds(report, "b.txt")).toEqual(["security/github-token"]);
    expect(ruleIds(report, "p.jpg")).toContain("privacy/image-location");
    expect(ruleIds(report, "README.md")).toEqual([]);
  });

  it("reports node_modules and .git inside the archive", async () => {
    const report = await scanZip([...clean, { name: "node_modules/a.js", data: "x" }, { name: ".git/config", data: token }]);
    expect(ruleIds(report)).toEqual(["hygiene/dependency-folder", "hygiene/git-folder-in-zip"]);
  });

  it.each(["../evil.txt", "a/../../evil.txt", "/etc/evil.txt", "C:\\evil.txt", "..\\evil.txt", "\\\\host\\evil.txt", "a\0b.txt"])("rejects the path %j", async (name) => {
    expect(safeEntryName(name)).toBeNull();
    const report = await scanZip([...clean, { name, data: token }]);
    expect(report.status).toBe("incomplete");
    expect(ruleIds(report)).toEqual(["security/unsafe-archive-path"]);
    expect(JSON.stringify(report)).not.toContain("evil");
  });

  it("rejects duplicate names", async () => {
    expect((await scanZip([...clean, { name: "a.txt", data: "x" }, { name: "a.txt", data: token }])).status).toBe("incomplete");
  });

  it("does not unpack a zip bomb", async () => {
    const report = await scanZip([...clean, { name: "bomb.txt", data: new Uint8Array(20 * 1024 * 1024) }]);
    expect(report.status).toBe("incomplete");
    expect(report.inventory.find((entry) => entry.path === "bomb.txt")?.reason).toBe("limit-reached");
  });

  it("stops when an entry is larger than it claims", async () => {
    const report = await scanZip([...clean, { name: "liar.txt", data: "a".repeat(500_000), declaredSize: 10 }]);
    expect(report.inventory.find((entry) => entry.path === "liar.txt")?.reason).toBe("unreadable");
    expect(report.status).toBe("incomplete");
  });

  it("enforces entry and total size limits", async () => {
    expect((await scanZip([...clean, { name: "a.txt", data: "x" }], { limits: { maxFiles: 3 } })).status).toBe("incomplete");
    const incompressible = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7919 + (i >> 3)) & 255);
    expect((await scanZip([...clean, { name: "a.dat", data: incompressible }, { name: "b.dat", data: incompressible }], { limits: { maxTotalMb: 0.4 } })).status).toBe("incomplete");
  });

  it("handles links, encryption and damage", async () => {
    const report = await scanZip([...clean, { name: "link", data: "/etc/passwd", unixMode: 0o120777 }, { name: "locked.txt", data: "x", flags: 1 }, { name: "bad.txt", data: "x", badCrc: true }]);
    const reasons = Object.fromEntries(report.inventory.filter((entry) => entry.reason).map((entry) => [entry.path, entry.reason]));
    expect(reasons).toEqual({ link: "symlink", "locked.txt": "encrypted-archive-entry", "bad.txt": "unreadable" });
    expect(report.status).toBe("incomplete");
  });

  it("previews large text entries without reading them completely", async () => {
    const lines = Array.from({ length: 60_000 }, (_, i) => `row ${i} ${(i * 7919) % 1000}`).join("\n");
    const report = await scanZip([...clean, { name: "big.csv", data: lines }], { limits: { maxTextMb: 0.1 } });
    expect(ruleIds(report)).toEqual(["security/unscanned-text-file"]);
  });

  it("refuses files that are not zips and truncated archives", async () => {
    await expect(scanZip(Buffer.from("not a zip at all, just text"))).rejects.toThrow(/not a zip/);
    await expect(scanZip(makeZip(clean).subarray(40))).rejects.toThrow(/zip|damaged/);
  });
});
