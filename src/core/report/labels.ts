import type { Category, GitState, Severity, SkipReason } from "../types.ts";

export const CATEGORY_LABEL: Record<Category, string> = { security: "Security", privacy: "Privacy", documentation: "Documentation", hygiene: "Hygiene" };
export const SEVERITY_LABEL: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low", info: "Info" };
export const GIT_LABEL: Record<GitState, string> = { tracked: "Tracked", untracked: "Untracked", ignored: "Ignored", unknown: "No git data" };
export const REASON_LABEL: Record<SkipReason, string> = {
  "git-internals": "Git internals",
  "dependency-folder": "Dependency folder",
  "cache-folder": "Cache folder",
  "excluded-by-config": "Excluded in config",
  "git-ignored": "Ignored by git",
  symlink: "Symbolic link, not followed",
  "special-file": "Not a regular file",
  binary: "Binary content",
  "too-large": "Above the content limit",
  "personal-rule-pack": "Personal rule pack",
  "limit-reached": "Scan limit reached",
  unreadable: "Could not be read",
  "unsafe-archive-entry": "Unsafe archive path",
  "encrypted-archive-entry": "Encrypted archive entry",
};
