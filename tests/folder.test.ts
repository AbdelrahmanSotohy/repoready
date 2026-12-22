import { chmodSync, existsSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findGit, GIT_COMMANDS, readGit } from "../src/node/git.ts";
import { scan } from "../src/node/scan.ts";
import { TOKENS } from "./helpers/fakes.ts";
import { CLEAN, git, ruleIds, tempFolder, tempProject, writeFiles } from "./helpers/project.ts";

const token = TOKENS["security/github-token"]?.[0] ?? "";
const noGit = () => Promise.resolve({ kind: "no-git" as const });

function snapshot(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const full = path.join(entry.parentPath, entry.name);
      const info = statSync(full);
      return `${path.relative(folder, full)} ${info.mtimeMs} ${entry.isFile() ? readFileSync(full).toString("base64") : ""}`;
    })
    .sort();
}

describe("folder scan", () => {
  it("scans real files, skips heavy folders and explains the coverage", async () => {
    const project = tempProject({ ...CLEAN, "src/a.ts": `const t = "${token}"`, "node_modules/x/index.js": token, "web/__pycache__/a.pyc": token, "logo.bin": new Uint8Array(20) });
    const report = await scan({ target: project, git: noGit });
    expect(ruleIds(report, "src/a.ts")).toEqual(["security/github-token"]);
    expect(report.findings.filter((entry) => entry.path.includes("node_modules")).map((entry) => entry.ruleId)).toEqual(["hygiene/dependency-folder"]);
    expect(report.coverage).toMatchObject({ totalFiles: 5, scannedText: 4, skippedFiles: 1, skippedFolders: 2, complete: true });
    expect(report.coverage.skippedByReason).toEqual([{ reason: "binary", count: 1 }, { reason: "cache-folder", count: 1 }, { reason: "dependency-folder", count: 1 }]);
  });

  it("does not change the project", async () => {
    const project = tempProject({ ...CLEAN, "src/a.ts": "x" });
    git(project, "init");
    git(project, "add", ".");
    const before = snapshot(project);
    await scan({ target: project });
    expect(snapshot(project)).toEqual(before);
  });

  it("does not follow links out of the project", async () => {
    const outside = tempFolder();
    writeFiles(outside, { "secret.txt": token });
    const project = tempProject(CLEAN);
    // Junctions work on Windows without special rights.
    symlinkSync(outside, path.join(project, "linked"), "junction");
    const report = await scan({ target: project, git: noGit });
    expect(report.findings).toEqual([]);
    expect(report.inventory.find((entry) => entry.path === "linked")).toMatchObject({ reason: "symlink", scan: "skipped" });
  });

  it("reads UTF-16 text", async () => {
    const project = tempProject({ ...CLEAN, "out.txt": new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`key ${token}`, "utf16le")])) });
    expect(ruleIds(await scan({ target: project, git: noGit }), "out.txt")).toEqual(["security/github-token"]);
  });

  it("marks the scan incomplete when a file limit is reached", async () => {
    const project = tempProject({ ...CLEAN, "repoready.config.json": `{"limits":{"maxFiles":3}}` });
    expect((await scan({ target: project, git: noGit })).status).toBe("incomplete");
    expect((await scan({ target: project, git: noGit, noConfig: true })).status).toBe("ready");
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("marks the scan incomplete when a file cannot be read", async () => {
    const project = tempProject({ ...CLEAN, "locked.txt": "x" });
    chmodSync(path.join(project, "locked.txt"), 0);
    expect(await scan({ target: project, git: noGit })).toMatchObject({ status: "incomplete" });
  });

  it("loads the personal rule pack from the project", async () => {
    const project = tempProject({ ...CLEAN, ".gitignore": ".env\nrepoready.personal.json\n", "repoready.personal.json": `{"usernames":["zedqwerty"]}`, "a.txt": "by zedqwerty" });
    const report = await scan({ target: project, git: noGit });
    expect(report.findings.map((entry) => [entry.path, entry.ruleId])).toEqual([["a.txt", "privacy/personal-match"]]);
  });
});

describe("git", () => {
  it("classifies tracked, staged, untracked and ignored files", async () => {
    const project = tempProject({ ...CLEAN, ".gitignore": ".env\nprivate/\n*.tmp\n", "old.txt": "x", "forced.tmp": "x" });
    git(project, "init");
    git(project, "add", ".");
    git(project, "add", "-f", "forced.tmp");
    git(project, "commit", "-m", "first");
    writeFiles(project, { "staged.txt": "x", "new.txt": token, "scratch.tmp": token, "private/a.txt": token, "ünï çödé.txt": "x" });
    git(project, "add", "staged.txt");
    const report = await scan({ target: project });
    const state = Object.fromEntries(report.inventory.map((entry) => [entry.path, `${entry.git}${entry.staged ? "+staged" : ""}`]));
    expect(state).toMatchObject({ "old.txt": "tracked", "forced.tmp": "tracked", "staged.txt": "tracked+staged", "new.txt": "untracked", "scratch.tmp": "ignored", private: "ignored", "ünï çödé.txt": "untracked" });
    expect(report.git.mode).toBe("repository");
    expect(report.git.note).toContain("history was not scanned");
    expect(report.findings.map((entry) => entry.path)).toEqual(["new.txt", "forced.tmp"]);
  });

  it("works in a repository without commits and in a subfolder", async () => {
    const project = tempProject({ "app/README.md": "x", "app/.gitignore": "x.txt\n", "app/x.txt": token, "other.txt": token });
    git(project, "init");
    git(project, "add", "app/README.md");
    const report = await scan({ target: path.join(project, "app") });
    expect(report.inventory.map((entry) => [entry.path, entry.git, entry.staged])).toEqual([[".gitignore", "untracked", false], ["README.md", "tracked", true], ["x.txt", "ignored", false]]);
  });

  it("does not trust an outer repository that ignores the project", async () => {
    const outer = tempProject({ ".gitignore": "inner/\n", "inner/a.txt": token });
    git(outer, "init");
    const report = await scan({ target: path.join(outer, "inner") });
    expect(report.git.mode).toBe("none");
    expect(ruleIds(report, "a.txt")).toEqual(["security/github-token"]);
  });

  it("predicts ignored files without a repository", async () => {
    const project = tempProject({ ...CLEAN, ".gitignore": ".env\nlocal/\n", ".env": "A=1", "local/a.txt": token, "sub/.gitignore": "*.txt", "sub/b.txt": token });
    const report = await scan({ target: project });
    expect(report.git.mode).toBe("gitignore-only");
    expect(report.status).toBe("ready");
    expect(report.inventory.filter((entry) => entry.git === "ignored").map((entry) => entry.path)).toEqual([".env", "local", "sub/b.txt"]);
  });

  it("works when git is not installed", async () => {
    expect(findGit({ PATH: tempFolder() })).toBeNull();
    const report = await scan({ target: tempProject(CLEAN), git: (folder) => readGit(folder, null) });
    expect(report.git).toMatchObject({ gitAvailable: false });
    expect(report.status).toBe("ready");
  });

  it("never picks a git program from the project or a relative PATH entry", async () => {
    const project = tempProject({ "git.exe": "x", git: "x" });
    expect(findGit({ PATH: "." })).toBeNull();
    expect(await readGit(project, path.join(project, "git.exe"))).toEqual({ kind: "no-git" });
  });

  it("does not run programs named in the repository's own config", async () => {
    const project = tempProject({ ...CLEAN, "a.txt": "x" });
    git(project, "init");
    git(project, "add", ".");
    const marker = path.join(project, "..", "ran").replace(/\\/g, "/");
    const command = `touch '${marker}'`;
    writeFileSync(path.join(project, ".git", "hooks", "fsmonitor-watchman"), `#!/bin/sh\n${command}\n`, { mode: 0o755 });
    for (const key of ["core.fsmonitor", "diff.external", "core.pager", "filter.x.clean", "filter.x.process"]) git(project, "config", key, `sh -c "${command}"`);
    writeFiles(project, { ".gitattributes": "* filter=x diff=x\n", "a.txt": "changed" });
    const report = await scan({ target: project });
    expect(report.git.mode).toBe("repository");
    expect(existsSync(marker)).toBe(false);
  });

  it("only knows reading commands", () => {
    expect(Object.values(GIT_COMMANDS).map((args) => args[0])).toEqual(["rev-parse", "check-ignore", "ls-files", "diff", "ls-files", "ls-files"]);
  });
});
