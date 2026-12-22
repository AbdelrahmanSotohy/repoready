import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/core/config.ts";
import { audit } from "../src/core/engine.ts";
import type { Report } from "../src/core/types.ts";
import { demoFiles, demoSource } from "../src/demo/project.ts";
import { scan } from "../src/node/scan.ts";
import { git, NOW, tempProject } from "./helpers/project.ts";

describe("real files on disk", () => {
  it("rates the clean fixture as ready", async () => {
    const report = await scan({ target: path.resolve("fixtures/clean-project") });
    expect(report.findings).toEqual([]);
    expect(report).toMatchObject({ status: "ready", license: "MIT", score: { overall: 100 }, coverage: { scannedText: 4, complete: true } });
  });

  it("finds the same problems on disk as the browser demo does in memory", async () => {
    const files = demoFiles();
    const project = tempProject({ ...Object.fromEntries(files.map((file) => [file.path, file.content])), "server/__pycache__/app.pyc": new Uint8Array(4), "web/node_modules/a/index.js": "x" });
    git(project, "init");
    git(project, "add", "--", ...files.filter((file) => file.git === "tracked").map((file) => file.path), "server/__pycache__");
    const disk = await scan({ target: project });
    const config = files.find((file) => file.path === "repoready.config.json")?.content as string;
    const demo = await audit(demoSource(), { config: parseConfig(config), generatedAt: NOW });
    const view = (report: Report) => ({ findings: report.findings, suppressed: report.suppressed, score: report.score, status: report.status, checklist: report.checklist, dependencies: report.dependencies });
    expect(view(disk)).toEqual(view(demo));
    expect(disk.counts).toEqual({ high: 7, medium: 6, low: 8, info: 0 });
  });
});
