import { constants, type Dirent } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { IgnoreMatcher } from "../core/gitignore.ts";
import { skippedFolder } from "../core/rules/files.ts";
import { compareText, dirname } from "../core/text.ts";
import { ScanProblem, type Config, type GitInfo, type GitState, type ProjectSource, type SkippedEntry, type SourceFile } from "../core/types.ts";
import { readGit, type GitListing, type GitResult } from "./git.ts";

const NOTES: Record<string, GitInfo> = {
  repository: { mode: "repository", gitAvailable: true, note: "Files were classified with git. The full git history was not scanned, so a secret that was committed and later removed is not reported." },
  "gitignore-only": { mode: "gitignore-only", gitAvailable: true, note: "This folder is not a git repository yet. Ignored files were predicted from its .gitignore files." },
  none: { mode: "none", gitAvailable: true, note: "This folder is not a git repository and has no .gitignore, so every file is treated as if it would be published." },
};

export function gitInfo(result: GitResult["kind"], hasIgnoreFile: boolean): GitInfo {
  if (result === "repository") return NOTES["repository"] as GitInfo;
  const base = (hasIgnoreFile ? NOTES["gitignore-only"] : NOTES["none"]) as GitInfo;
  if (result === "no-git") {
    return { mode: base.mode, gitAvailable: false, note: hasIgnoreFile ? "Git was not found on this computer. Ignored files were predicted from the .gitignore files." : "Git was not found on this computer and there is no .gitignore, so every file is treated as if it would be published." };
  }
  if (result === "failed") return { ...base, note: "Git could not list this repository. Ignored files were predicted from the .gitignore files where possible." };
  return base;
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

/** Opens a file for reading only, after checking that it still resolves inside the project. */
async function readInside(root: string, full: string, limit: number, head?: number): Promise<Uint8Array> {
  try {
    if (!isWithin(root, await realpath(full))) throw new ScanProblem("The file resolves outside the project.", "symlink");
    // O_NOFOLLOW does not exist on Windows, where the realpath check above does the same job.
    const noFollow = (constants as Partial<typeof constants>).O_NOFOLLOW ?? 0;
    const handle = await open(full, constants.O_RDONLY | noFollow);
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new ScanProblem("Not a regular file.", "special-file");
      if (head === undefined && info.size > limit) throw new ScanProblem("The file grew during the scan.", "too-large");
      const wanted = Math.min(info.size, head ?? info.size);
      const buffer = new Uint8Array(wanted);
      let offset = 0;
      while (offset < wanted) {
        const { bytesRead } = await handle.read(buffer, offset, wanted - offset, offset);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      return buffer.subarray(0, offset);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof ScanProblem) throw error;
    throw new ScanProblem("The file could not be read.", "unreadable");
  }
}

/** Resolves the chosen folder. Error messages never repeat the path. */
export async function resolveRoot(folder: string): Promise<string> {
  try {
    const root = await realpath(path.resolve(folder));
    if (!(await lstat(root)).isDirectory()) throw new Error("not a folder");
    return root;
  } catch {
    throw new ScanProblem("The project folder does not exist or cannot be opened.");
  }
}

export interface FolderOptions {
  config: Config;
  includeIgnored?: boolean;
  /** Replaces the git lookup. Used by tests. */
  git?: (folder: string) => Promise<GitResult>;
}

/** Lists a folder without following links, running project code or writing anything. */
export async function openFolder(root: string, { config, includeIgnored = false, git = readGit }: FolderOptions): Promise<ProjectSource> {
  const result = await git(root);
  const listing: GitListing | null = result.kind === "repository" ? result.listing : null;
  const matcher = new IgnoreMatcher();
  const files: SourceFile[] = [];
  const skipped: SkippedEntry[] = [];
  const excluded = new Set(config.excludeFolders.map((name) => name.toLowerCase()));
  const maxRead = Math.max(config.limits.maxTextBytes, config.limits.maxImageBytes);
  const trackedFolders = new Set<string>();
  for (const file of listing?.tracked ?? []) for (let folder = dirname(file); folder !== ""; folder = dirname(folder)) trackedFolders.add(folder);
  const untrackedFolders = new Set<string>();
  for (const file of listing?.untracked ?? []) for (let folder = dirname(file); folder !== ""; folder = dirname(folder)) untrackedFolders.add(folder);

  const folderState = (relative: string, parentIgnored: boolean): GitState => {
    if (listing) {
      if (trackedFolders.has(relative)) return "tracked";
      if (parentIgnored || listing.ignored.has(relative)) return "ignored";
      return untrackedFolders.has(relative) ? "untracked" : "unknown";
    }
    return parentIgnored || matcher.ignores(relative, true) ? "ignored" : "unknown";
  };
  const fileState = (relative: string, parentIgnored: boolean): GitState => {
    if (listing) {
      if (listing.tracked.has(relative)) return "tracked";
      if (listing.untracked.has(relative)) return "untracked";
      return parentIgnored || listing.ignored.has(relative) ? "ignored" : "unknown";
    }
    return parentIgnored || matcher.ignores(relative, false) ? "ignored" : "unknown";
  };

  const pending: { relative: string; ignored: boolean }[] = [{ relative: "", ignored: false }];
  let limitReached = false;
  while (pending.length > 0 && !limitReached) {
    const { relative: folder, ignored } = pending.pop() ?? { relative: "", ignored: false };
    let entries: Dirent[];
    try {
      entries = await readdir(path.join(root, folder), { withFileTypes: true });
    } catch {
      if (folder === "") throw new ScanProblem("The project folder cannot be read.");
      skipped.push({ path: folder, reason: "unreadable", isDirectory: true, git: ignored ? "ignored" : "unknown" });
      continue;
    }
    entries.sort((a, b) => compareText(a.name, b.name));
    if (!listing && entries.some((entry) => entry.name === ".gitignore" && entry.isFile())) {
      try {
        const bytes = await readInside(root, path.join(root, folder, ".gitignore"), 1024 * 1024);
        matcher.add(folder, new TextDecoder().decode(bytes));
      } catch {
        // The file itself is reported as unreadable when the engine reaches it.
      }
    }
    const folders: typeof pending = [];
    for (const entry of entries) {
      const relative = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (files.length + skipped.length >= config.limits.maxFiles) {
        skipped.push({ path: relative, reason: "limit-reached", isDirectory: entry.isDirectory(), git: "unknown" });
        limitReached = true;
        break;
      }
      // Windows junctions are reported as symbolic links as well.
      if (entry.isSymbolicLink()) {
        skipped.push({ path: relative, reason: "symlink", isDirectory: false, git: fileState(relative, ignored) });
      } else if (entry.isDirectory()) {
        const state = folderState(relative, ignored);
        const reason = skippedFolder(entry.name) ?? (excluded.has(entry.name.toLowerCase()) ? ("excluded-by-config" as const) : null);
        if (reason) skipped.push({ path: relative, reason, isDirectory: true, git: reason === "git-internals" ? "ignored" : state });
        else if (state === "ignored" && !includeIgnored) skipped.push({ path: relative, reason: "git-ignored", isDirectory: true, git: state });
        else folders.push({ relative, ignored: state === "ignored" });
      } else if (entry.isFile()) {
        // A submodule or linked worktree has a .git file that only points at the real git folder.
        if (entry.name === ".git") {
          skipped.push({ path: relative, reason: "git-internals", isDirectory: false, git: "ignored" });
          continue;
        }
        const full = path.join(root, relative);
        let size: number;
        try {
          size = (await lstat(full)).size;
        } catch {
          skipped.push({ path: relative, reason: "unreadable", isDirectory: false, git: fileState(relative, ignored) });
          continue;
        }
        files.push({ path: relative, size, git: fileState(relative, ignored), staged: listing?.staged.has(relative) ?? false, load: (head) => readInside(root, full, maxRead, head) });
      } else {
        skipped.push({ path: relative, reason: "special-file", isDirectory: false, git: "unknown" });
      }
    }
    pending.push(...folders.reverse());
  }
  return { name: path.basename(root) || "project", kind: "folder", files, skipped, git: gitInfo(result.kind, !matcher.empty) };
}
