import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli/main.ts";
import { RULES } from "../src/core/rules/registry.ts";
import type { Report } from "../src/core/types.ts";
import { FAKE, TOKENS } from "./helpers/fakes.ts";
import { CLEAN, tempFolder, tempProject } from "./helpers/project.ts";

async function run(...args: string[]) {
  let out = "";
  let err = "";
  const code = await main(args, { out: (text) => { out += text; }, err: (text) => { err += text; }, color: false });
  return { code, out, err };
}
const high = () => tempProject({ ...CLEAN, "a.txt": TOKENS["security/github-token"]?.[0] ?? "" });
const medium = () => tempProject({ ...CLEAN, "a.txt": FAKE.email });
const low = () => tempProject({ ...CLEAN, "a.log": "x" });

describe("exit codes", () => {
  it("returns 0 for a clean project", async () => {
    const { code, out } = await run("scan", tempProject(CLEAN));
    expect(code).toBe(0);
    expect(out).toContain("READY   100/100");
  });

  it("compares findings with --fail-on", async () => {
    expect((await run("scan", high())).code).toBe(1);
    expect((await run("scan", medium())).code).toBe(0);
    expect((await run("scan", medium(), "--fail-on", "medium")).code).toBe(1);
    expect((await run("scan", low(), "--fail-on", "medium")).code).toBe(0);
    expect((await run("scan", low(), "--fail-on", "low")).code).toBe(1);
  });

  it("returns 2 for errors and incomplete scans, even with findings", async () => {
    expect((await run("scan", path.join(tempFolder(), "missing"))).code).toBe(2);
    expect((await run("scan")).code).toBe(2);
    expect((await run("scan", low(), "--fail-on", "never")).code).toBe(2);
    expect((await run("scan", low(), "--port", "1")).code).toBe(2);
    expect((await run("nope")).code).toBe(2);
    expect((await run()).code).toBe(2);
    const project = high();
    writeFileSync(path.join(project, "repoready.config.json"), `{"limits":{"maxFiles":2}}`);
    const incomplete = await run("scan", project);
    expect(incomplete.code).toBe(2);
    expect(incomplete.err).toContain("incomplete");
  });
});

describe("output", () => {
  it("prints each format", async () => {
    const project = high();
    const json = JSON.parse((await run("scan", project, "--format", "json")).out) as Report;
    expect(json).toMatchObject({ schemaVersion: 1, status: "not-ready", counts: { high: 1 } });
    expect((await run("scan", project, "--format", "md")).out).toMatch(/^# RepoReady report/);
    expect((await run("scan", project, "--format", "html")).out).toMatch(/^<!doctype html>/);
  });

  it("writes files outside the project only, and replaces them only with --force", async () => {
    const project = low();
    const file = path.join(tempFolder(), "sub", "report.json");
    expect((await run("scan", project, "--output", file)).code).toBe(0);
    expect((JSON.parse(readFileSync(file, "utf8")) as Report).status).toBe("ready");
    expect(await run("scan", project, "--output", file)).toMatchObject({ code: 2, err: expect.stringContaining("already exists") as string });
    expect((await run("scan", project, "--output", file, "--force", "--format", "md")).code).toBe(0);
    expect(readFileSync(file, "utf8")).toMatch(/^# RepoReady/);
    const inside = path.join(project, "report.md");
    expect(await run("scan", project, "--output", inside)).toMatchObject({ code: 2, err: expect.stringContaining("inside the audited project") as string });
    expect(existsSync(inside)).toBe(false);
  });

  it("writes a badge", async () => {
    const file = path.join(tempFolder(), "badge.svg");
    expect((await run("badge", tempProject(CLEAN), "--output", file)).code).toBe(0);
    expect(readFileSync(file, "utf8")).toMatch(/Checked with RepoReady: ready · \d{4}-\d\d-\d\d/);
  });

  it("shows help, version and rules", async () => {
    expect((await run("--help")).out).toContain("Exit codes");
    expect((await run("--version")).out).toBe("1.0.0\n");
    expect((await run("rules")).out.trim().split("\n")).toHaveLength(RULES.length);
  });

  it("uses a separate config and personal rule pack", async () => {
    const project = tempProject({ ...CLEAN, "a.txt": `mail ${FAKE.email} and ${FAKE.account}` });
    const folder = tempFolder();
    writeFileSync(path.join(folder, "c.json"), JSON.stringify({ suppressions: [{ rule: "privacy/email-address", path: "a.txt", reason: "Public address" }] }));
    writeFileSync(path.join(folder, "p.json"), JSON.stringify({ usernames: [FAKE.account] }));
    const { out, code } = await run("scan", project, "--config", path.join(folder, "c.json"), "--personal", path.join(folder, "p.json"));
    expect(code).toBe(1);
    expect(out).toContain("Suppressed  1");
    expect(out).toContain("personal username #1");
  });
});
