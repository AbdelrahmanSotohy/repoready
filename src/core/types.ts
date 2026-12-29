export type Category = "security" | "privacy" | "documentation" | "hygiene";
export type Severity = "high" | "medium" | "low" | "info";
export type Confidence = "high" | "medium" | "low";
export type Status = "ready" | "needs-attention" | "not-ready" | "incomplete";

export const CATEGORIES: readonly Category[] = ["security", "privacy", "documentation", "hygiene"];
export const SEVERITIES: readonly Severity[] = ["high", "medium", "low", "info"];

export interface RuleMeta {
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  confidence: Confidence;
  description: string;
  remediation: string;
}

/** How git sees a file. "unknown" means there was no usable git information. */
export type GitState = "tracked" | "untracked" | "ignored" | "unknown";

/** A file offered to the engine. Paths are relative and use forward slashes. */
export interface SourceFile {
  path: string;
  size: number;
  git: GitState;
  staged: boolean;
  /** Reads the content, or only the first `head` bytes. Rejects with a ScanProblem when it cannot. */
  load(head?: number): Promise<Uint8Array>;
}

export type SkipReason =
  | "git-internals"
  | "dependency-folder"
  | "cache-folder"
  | "excluded-by-config"
  | "git-ignored"
  | "symlink"
  | "special-file"
  | "binary"
  | "too-large"
  | "personal-rule-pack"
  | "limit-reached"
  | "unreadable"
  | "unsafe-archive-entry"
  | "encrypted-archive-entry";

/** Reasons that mean RepoReady could not look at something it should have looked at. */
export const INCOMPLETE_REASONS: ReadonlySet<SkipReason> = new Set<SkipReason>([
  "limit-reached",
  "unreadable",
  "unsafe-archive-entry",
  "encrypted-archive-entry",
]);

export interface SkippedEntry {
  path: string;
  reason: SkipReason;
  isDirectory: boolean;
  size?: number;
  git?: GitState;
}

export interface GitInfo {
  mode: "repository" | "gitignore-only" | "none";
  gitAvailable: boolean;
  /** Fixed explanatory sentence, always shown to the user. */
  note: string;
}

export interface ProjectSource {
  name: string;
  kind: "folder" | "zip" | "demo";
  files: SourceFile[];
  skipped: SkippedEntry[];
  git: GitInfo;
}

export interface Limits {
  /** Text files above this size are listed but their content is not read. */
  maxTextBytes: number;
  /** Images above this size are not checked for metadata. */
  maxImageBytes: number;
  /** Files at or above this size are reported as large. */
  largeFileBytes: number;
  maxFiles: number;
  maxTotalBytes: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = {
  maxTextBytes: 2 * 1024 * 1024,
  maxImageBytes: 40 * 1024 * 1024,
  largeFileBytes: 10 * 1024 * 1024,
  maxFiles: 50_000,
  maxTotalBytes: 1024 * 1024 * 1024,
};

export interface Suppression {
  rule: string;
  path: string;
  reason: string;
}

export interface Config {
  limits: Limits;
  /** Extra folder names to skip. */
  excludeFolders: string[];
  /** ID templates: # is a digit, @ is a letter, ? is either, anything else is literal. */
  idPatterns: { label: string; format: string }[];
  suppressions: Suppression[];
}

export interface Finding {
  id: string;
  ruleId: string;
  title: string;
  category: Category;
  severity: Severity;
  confidence: Confidence;
  path: string;
  line: number | null;
  column: number | null;
  /** Masked description of the match. Redacted parts are wrapped in ‹ ›. */
  evidence: string;
  remediation: string;
  git: GitState;
  /** Further matches of this rule in this file that are not listed one by one. */
  additionalMatches: number;
}

export interface SuppressedFinding extends Finding {
  reason: string;
}

export type ScanState = "scanned" | "metadata-only" | "skipped";

export interface InventoryFile {
  path: string;
  size: number;
  git: GitState;
  staged: boolean;
  scan: ScanState;
  reason: SkipReason | null;
  isDirectory: boolean;
}

export interface DependencyManifest {
  path: string;
  ecosystem: "npm" | "python" | "platformio";
  dependencies: { name: string; version: string; group: string }[];
  /** Path of the lockfile, false when missing, null when the ecosystem has none. */
  lockfile: string | false | null;
}

export interface ChecklistItem {
  id: string;
  label: string;
  state: "done" | "missing" | "review";
  detail: string;
}

export interface Checklist {
  items: ChecklistItem[];
  suggestedDescription: string;
  suggestedTopics: string[];
}

export interface CategoryScore {
  category: Category;
  score: number;
  weight: number;
  deductions: { ruleId: string; count: number; points: number }[];
}

export interface Score {
  overall: number;
  /** The weighted average before the high-severity cap was applied. */
  uncapped: number;
  categories: CategoryScore[];
}

export interface Coverage {
  totalFiles: number;
  scannedText: number;
  checkedImages: number;
  skippedFiles: number;
  skippedFolders: number;
  bytesRead: number;
  skippedByReason: { reason: SkipReason; count: number }[];
  complete: boolean;
  problems: string[];
}

export interface Report {
  schemaVersion: 1;
  tool: { name: "RepoReady"; version: string };
  generatedAt: string;
  project: { name: string; kind: ProjectSource["kind"] };
  status: Status;
  score: Score;
  counts: Record<Severity, number>;
  suppressedCount: number;
  findings: Finding[];
  suppressed: SuppressedFinding[];
  coverage: Coverage;
  git: GitInfo;
  license: string | null;
  inventory: InventoryFile[];
  dependencies: DependencyManifest[];
  checklist: Checklist;
  notes: string[];
}

/** An error whose message is a fixed, safe sentence that never includes file content or absolute paths. */
export class ScanProblem extends Error {
  readonly reason: SkipReason | null;
  constructor(message: string, reason: SkipReason | null = null) {
    super(message);
    this.name = "ScanProblem";
    this.reason = reason;
  }
}

/** What the dashboard shows. `start` is the project that was named on the command line. */
export interface Session {
  report: Report | null;
  start: "shown" | "hidden" | "none";
}

export interface OpenProject {
  source: ProjectSource;
  close: () => Promise<void>;
}
