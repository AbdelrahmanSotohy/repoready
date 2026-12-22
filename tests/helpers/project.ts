import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import { defaultConfig } from "../../src/core/config.ts";
import { audit } from "../../src/core/engine.ts";
import { parsePersonalPack } from "../../src/core/personal.ts";
import type { Config, GitState, ProjectSource, Report, SkippedEntry } from "../../src/core/types.ts";

const created: string[] = [];
afterAll(() => {
  for (const folder of created.splice(0)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

export const NOW = "2026-01-02T03:04:05.000Z";

/** A new temporary folder, removed after the test file finishes. */
export function tempFolder(): string {
  const folder = realpathSync.native(mkdtempSync(path.join(tmpdir(), "repoready-test-")));
  created.push(folder);
  return folder;
}

export function writeFiles(folder: string, files: Record<string, string | Uint8Array>): void {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(folder, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}

export function tempProject(files: Record<string, string | Uint8Array>): string {
  const folder = path.join(tempFolder(), "project");
  mkdirSync(folder);
  writeFiles(folder, files);
  return folder;
}

export function git(folder: string, ...args: string[]): void {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(folder, "..", "no-global-config"), GIT_CONFIG_NOSYSTEM: "1" };
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: folder, env, stdio: "ignore" });
}

export const GOOD_README = `# Sample tool

A sample tool that turns plain input files into tidy output files.

## Installation

Run the installer.

## Usage

Run the tool.
`;

export const MIT = `MIT License

Copyright (c) 2026 Example

Permission is hereby granted, free of charge, to any person obtaining a copy of this software.
The above copyright notice and this permission notice shall be included in all copies.
`;

export const CLEAN: Record<string, string> = { "README.md": GOOD_README, LICENSE: MIT, ".gitignore": ".env\n" };

export interface MemoryOptions {
  config?: Partial<Config>;
  personal?: object;
  states?: Record<string, GitState>;
  skipped?: SkippedEntry[];
  kind?: ProjectSource["kind"];
  name?: string;
  includeIgnored?: boolean;
}

/** Audits files held in memory. */
export function auditFiles(files: Record<string, string | Uint8Array>, options: MemoryOptions = {}): Promise<Report> {
  const source: ProjectSource = {
    name: options.name ?? "sample",
    kind: options.kind ?? "folder",
    files: Object.entries(files).map(([name, content]) => {
      const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
      return { path: name, size: bytes.length, git: options.states?.[name] ?? "tracked", staged: false, load: (head?: number) => Promise.resolve(head === undefined ? bytes : bytes.subarray(0, head)) };
    }),
    skipped: options.skipped ?? [],
    git: { mode: "repository", gitAvailable: true, note: "Test note." },
  };
  return audit(source, {
    config: { ...defaultConfig(), ...options.config },
    personal: options.personal ? parsePersonalPack(JSON.stringify(options.personal)) : null,
    generatedAt: NOW,
    includeIgnored: options.includeIgnored ?? false,
  });
}

export function ruleIds(report: Report, path?: string): string[] {
  return [...new Set(report.findings.filter((finding) => path === undefined || finding.path === path).map((finding) => finding.ruleId))].sort();
}
