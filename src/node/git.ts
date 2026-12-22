import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";

export interface GitListing {
  tracked: Set<string>;
  staged: Set<string>;
  untracked: Set<string>;
  /** Ignored files, and ignored folders without their trailing slash. */
  ignored: Set<string>;
}

export type GitResult = { kind: "repository"; listing: GitListing } | { kind: "no-repository" } | { kind: "no-git" } | { kind: "failed" };

/**
 * Settings that stop a scanned repository from running programs through its own config. These are
 * placed before every command.
 */
const SAFE_SETTINGS = ["--no-optional-locks", "--no-pager", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=", "-c", "core.untrackedCache=false", "-c", "submodule.recurse=false"] as const;

/** The complete list of git commands RepoReady can run. All of them only read. */
export const GIT_COMMANDS = {
  inside: ["rev-parse", "--is-inside-work-tree"],
  selfIgnored: ["check-ignore", "-q", "."],
  tracked: ["ls-files", "-z", "--cached"],
  staged: ["diff", "--cached", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "--relative", "-z"],
  untracked: ["ls-files", "-z", "--others", "--exclude-standard"],
  ignored: ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
} as const;

/**
 * Finds git on PATH. The lookup is done here because Windows would otherwise try the current folder
 * first, where a scanned project could have planted its own git.exe.
 */
export function findGit(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "";
  const name = process.platform === "win32" ? "git.exe" : "git";
  for (const raw of value.split(path.delimiter)) {
    const folder = raw.replace(/^"|"$/g, "");
    if (!path.isAbsolute(folder)) continue;
    const candidate = path.join(folder, name);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not in this folder.
    }
  }
  return null;
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function safeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // Inherited GIT_* variables could point git at another repository or another program.
  for (const [key, value] of Object.entries(process.env)) if (!key.toUpperCase().startsWith("GIT_")) env[key] = value;
  return { ...env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_PAGER: "", LC_ALL: "C" };
}

function run(git: string, folder: string, args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      git,
      [...SAFE_SETTINGS, "-C", folder, ...args],
      { cwd: path.dirname(git), env: safeEnvironment(), shell: false, windowsHide: true, timeout: 60_000, maxBuffer: 256 * 1024 * 1024, encoding: "utf8" },
      // Git's own messages contain absolute paths, so they are dropped.
      (error, stdout) => { resolve(error ? null : stdout); },
    );
  });
}

const parse = (output: string): Set<string> => new Set(output.split("\0").filter((entry) => entry !== "").map((entry) => entry.replace(/\/$/, "")));

export async function readGit(folder: string, git: string | null = findGit()): Promise<GitResult> {
  if (git === null || isInside(folder, git)) return { kind: "no-git" };
  const inside = await run(git, folder, GIT_COMMANDS.inside);
  if (inside?.trim() !== "true") return { kind: "no-repository" };
  // When an outer repository ignores the whole folder, its answers say nothing about this project.
  if ((await run(git, folder, GIT_COMMANDS.selfIgnored)) !== null) return { kind: "no-repository" };
  const [tracked, staged, untracked, ignored] = await Promise.all([
    run(git, folder, GIT_COMMANDS.tracked),
    run(git, folder, GIT_COMMANDS.staged),
    run(git, folder, GIT_COMMANDS.untracked),
    run(git, folder, GIT_COMMANDS.ignored),
  ]);
  if (tracked === null || staged === null || untracked === null || ignored === null) return { kind: "failed" };
  return { kind: "repository", listing: { tracked: parse(tracked), staged: parse(staged), untracked: parse(untracked), ignored: parse(ignored) } };
}
