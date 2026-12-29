import { buildChecklist } from "./checklist.ts";
import { IgnoreMatcher } from "./gitignore.ts";
import { globToRegExp } from "./glob.ts";
import { readImageMetadata } from "./images.ts";
import { matchPersonal, PERSONAL_FILE, type PersonalPack } from "./personal.ts";
import { mask, Redactor } from "./redact.ts";
import { scanContent } from "./rules/content.ts";
import { isManifest, readManifest } from "./rules/dependencies.ts";
import { buildFolder, IGNORE_EXPECTATIONS, IMAGE_EXTENSIONS, junkFileRule, sensitiveFileRule } from "./rules/files.ts";
import { weigh } from "./rules/context.ts";
import { detectLicense, isLicenseFile } from "./rules/license.ts";
import { analyzeReadme, findReadme, relativeTarget, type ReadmeFacts } from "./rules/readme.ts";
import { getRule } from "./rules/registry.ts";
import { computeScore, computeStatus, severityRank } from "./score.ts";
import { basename, compareText, decodeText, dirname, extension, formatBytes, plural, resolveRelative } from "./text.ts";
import {
  INCOMPLETE_REASONS, ScanProblem,
  type Config, type DependencyManifest, type Finding, type GitState, type InventoryFile, type ProjectSource, type Report,
  type Severity, type SkippedEntry, type SkipReason, type SourceFile, type SuppressedFinding,
} from "./types.ts";
import { VERSION } from "./version.ts";

export interface AuditOptions {
  config: Config;
  personal?: PersonalPack | null;
  /** Project-relative path of the pack when it is stored inside the project under another name. */
  personalPath?: string | null;
  includeIgnored?: boolean;
  /** Passed in so the same input always gives the same report. */
  generatedAt: string;
  onProgress?: (done: number, total: number) => void;
}

const MAX_PER_RULE_AND_FILE = 20;
const GITHUB_LIMIT = 100 * 1024 * 1024;
const HEAD_BYTES = 8192;

interface Draft {
  ruleId: string;
  path: string;
  line?: number;
  column?: number;
  evidence: string;
  git: GitState;
  severity?: Severity;
}

function hashId(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0").slice(0, 12);
}

function isPathMatch(ruleId: string): boolean {
  return ruleId === "privacy/email-address" || ruleId === "privacy/id-number" ||
    (ruleId.startsWith("security/") && ruleId !== "security/high-entropy-string" && ruleId !== "security/sensitive-assignment");
}

/** Masks personal strings, emails and credentials in a path that is shown outside a report. */
export function safePath(path: string, personal: PersonalPack | null): string {
  const redactor = new Redactor();
  for (const match of personal ? matchPersonal(path, personal) : []) redactor.add(match.value, match.label);
  for (const match of scanContent(path, { path: "", idPatterns: [] }).matches) {
    if (isPathMatch(match.ruleId)) for (const { value, label } of match.secrets) redactor.add(value, label);
  }
  return redactor.clean(path);
}

/** Runs every rule over a project and returns a fully redacted report. */
export async function audit(source: ProjectSource, options: AuditOptions): Promise<Report> {
  const { config, personal = null, generatedAt } = options;
  const { limits } = config;
  const redactor = new Redactor();
  for (const rule of personal?.rules ?? []) if (rule.literal) redactor.add(rule.literal, rule.label);

  const files = [...source.files].sort((a, b) => compareText(a.path, b.path));
  const skipped = new Map<string, SkippedEntry>(source.skipped.map((entry) => [entry.path, entry]));
  const drafts: Draft[] = [];
  const inventory: InventoryFile[] = [];
  const manifests: { raw: DependencyManifest; text: string }[] = [];
  let readmeText = "";
  const allPaths = new Set(files.map((file) => file.path));
  const published = files.filter((file) => file.git !== "ignored").map((file) => file.path);
  const readmePath = findReadme(published);
  let readme: ReadmeFacts | null = null;
  let license: string | null = null;
  const licensePath = published.find(isLicenseFile) ?? null;
  let rootIgnore: string | null = null;
  let scannedText = 0;
  let checkedImages = 0;
  let bytesRead = 0;

  const isPack = (path: string): boolean => basename(path) === PERSONAL_FILE || path === options.personalPath;

  const checkName = (path: string, git: GitState): void => {
    if (personal) {
      for (const match of matchPersonal(path, personal)) {
        redactor.add(match.value, match.label);
        drafts.push({ ruleId: "privacy/personal-match", path, evidence: `file path contains ${match.evidence}`, git });
      }
    }
    for (const match of scanContent(path, { path: "", idPatterns: config.idPatterns }).matches) {
      if (!isPathMatch(match.ruleId)) continue;
      for (const { value, label } of match.secrets) redactor.add(value, label);
      drafts.push({ ruleId: match.ruleId, path, evidence: `file path contains ${match.evidence}`, git });
    }
  };

  const scanText = (file: SourceFile, text: string): void => {
    scannedText++;
    const { matches, secrets } = scanContent(text, { path: file.path, idPatterns: config.idPatterns });
    for (const { value, label } of secrets) redactor.add(value, label);
    const lines = matches.length > 0 || personal ? text.split(/\r\n|\n|\r/) : [];
    for (const match of matches) {
      const { ruleId, line, column, evidence } = match;
      const lowered = weigh(match, file.path, (lines[line - 1] ?? "").slice(Math.max(0, column - 200), column + 200));
      drafts.push({ ruleId, path: file.path, line, column, git: file.git, evidence: lowered ? `${evidence} ${lowered.note}` : evidence, ...(lowered ? { severity: lowered.severity } : {}) });
    }
    if (personal) {
      for (const [index, line] of lines.entries()) {
        for (const match of matchPersonal(line, personal)) {
          redactor.add(match.value, match.label);
          drafts.push({ ruleId: "privacy/personal-match", path: file.path, line: index + 1, column: match.start + 1, evidence: match.evidence, git: file.git });
        }
      }
    }
    if (isManifest(file.path)) {
      const manifest = readManifest(file.path, text, allPaths);
      if (manifest) manifests.push({ raw: manifest, text });
      if (manifest?.lockfile === false) {
        drafts.push({ ruleId: "hygiene/lockfile-missing", path: file.path, evidence: `${plural(manifest.dependencies.length, "dependency", "dependencies")} without a lockfile`, git: file.git });
      }
    }
    if (file.path === readmePath) {
      readmeText = text;
      readme = analyzeReadme(text);
    }
    if (file.path === licensePath) license = detectLicense(text);
    if (file.path === ".gitignore") rootIgnore = text;
  };

  const scanImage = (file: SourceFile, bytes: Uint8Array): void => {
    const found = readImageMetadata(bytes);
    if (!found) return;
    checkedImages++;
    if (found.damaged) drafts.push({ ruleId: "privacy/image-metadata", path: file.path, evidence: "The image is damaged, so its metadata could not be fully checked", git: file.git });
    if (found.location) drafts.push({ ruleId: "privacy/image-location", path: file.path, evidence: `GPS position: ${mask("coordinates")}`, git: file.git });
    if (found.owner) drafts.push({ ruleId: "privacy/image-owner", path: file.path, evidence: `Author, owner or serial number: ${mask("owner details")}`, git: file.git });
    const kinds = [found.camera && "camera model", found.captureTime && "capture time", found.software && "software name", found.other && "embedded notes"].filter((kind) => kind !== false);
    if (kinds.length > 0) {
      // Plotting libraries and editors write their own name, which says little about a person.
      const minor = !found.camera && !found.captureTime && !found.other;
      drafts.push({ ruleId: "privacy/image-metadata", path: file.path, evidence: `Contains ${kinds.join(", ")}`, git: file.git, ...(minor ? { severity: "info" as const } : {}) });
    }
  };

  /** Personal strings can also sit in binary files. Removing NUL bytes covers UTF-16 text. */
  const scanBinary = (file: SourceFile, bytes: Uint8Array): void => {
    if (!personal) return;
    const text = new TextDecoder("latin1").decode(bytes).replaceAll("\0", "");
    for (const label of new Set(matchPersonal(text, personal).map((match) => match.label))) {
      drafts.push({ ruleId: "privacy/personal-match", path: file.path, evidence: `binary content contains ${mask(label)}`, git: file.git });
    }
  };

  const skip = (file: SourceFile, reason: SkipReason): InventoryFile => {
    skipped.set(file.path, { path: file.path, reason, isDirectory: false, size: file.size, git: file.git });
    return { path: file.path, size: file.size, git: file.git, staged: file.staged, scan: "skipped", reason, isDirectory: false };
  };

  const visit = async (file: SourceFile): Promise<InventoryFile> => {
    const { path, size, git } = file;
    if (isPack(path)) {
      if (git !== "ignored") drafts.push({ ruleId: "privacy/personal-pack-exposed", path, evidence: "The rule pack is not ignored by git. Its content is not shown", git });
      return skip(file, "personal-rule-pack");
    }
    const sensitive = sensitiveFileRule(path);
    if (sensitive) drafts.push({ ruleId: sensitive, path, evidence: `${formatBytes(size)}, contents are not shown`, git });
    if (git === "ignored" && !options.includeIgnored) return skip(file, "git-ignored");
    checkName(path, git);
    if (git !== "ignored") {
      const junk = junkFileRule(path);
      if (junk && !sensitive) drafts.push({ ruleId: junk, path, evidence: formatBytes(size), git });
      if (size > GITHUB_LIMIT) drafts.push({ ruleId: "hygiene/exceeds-github-limit", path, evidence: formatBytes(size), git });
      else if (size >= limits.largeFileBytes) drafts.push({ ruleId: "hygiene/large-file", path, evidence: `${formatBytes(size)}, threshold ${formatBytes(limits.largeFileBytes)}`, git });
    }
    const image = IMAGE_EXTENSIONS.has(extension(path));
    const limit = image ? limits.maxImageBytes : limits.maxTextBytes;
    if (bytesRead + Math.min(size, limit) > limits.maxTotalBytes) return skip(file, "limit-reached");
    try {
      if (size > limit) {
        const text = image ? null : decodeText(await file.load(HEAD_BYTES));
        if (text !== null) drafts.push({ ruleId: "security/unscanned-text-file", path, evidence: `${formatBytes(size)}, content limit ${formatBytes(limit)}`, git });
        return skip(file, text === null && !image ? "binary" : "too-large");
      }
      const bytes = await file.load();
      bytesRead += bytes.length;
      if (image && readImageMetadata(bytes)) {
        scanImage(file, bytes);
        scanBinary(file, bytes);
        return { path, size, git, staged: file.staged, scan: "metadata-only", reason: null, isDirectory: false };
      }
      const text = decodeText(bytes);
      if (text === null) {
        scanBinary(file, bytes);
        return skip(file, "binary");
      }
      scanText(file, text);
      return { path, size, git, staged: file.staged, scan: "scanned", reason: null, isDirectory: false };
    } catch (error) {
      if (error instanceof ScanProblem) return skip(file, error.reason ?? "unreadable");
      return skip(file, "unreadable");
    }
  };

  for (const [index, file] of files.entries()) {
    inventory.push(await visit(file));
    if (index % 50 === 0) options.onProgress?.(index, files.length);
  }
  options.onProgress?.(files.length, files.length);

  // Findings about folders and files the source did not offer for reading
  for (const entry of source.skipped) {
    inventory.push({ path: entry.path, size: entry.size ?? 0, git: entry.git ?? "unknown", staged: false, scan: "skipped", reason: entry.reason, isDirectory: entry.isDirectory });
    const git = entry.git ?? "unknown";
    if (entry.reason === "unsafe-archive-entry") drafts.push({ ruleId: "security/unsafe-archive-path", path: entry.path, evidence: "The entry was not read", git });
    if (git === "ignored") continue;
    checkName(entry.path, git);
    if (entry.reason === "dependency-folder") drafts.push({ ruleId: "hygiene/dependency-folder", path: entry.path, evidence: "Folder is not ignored by git. Its content was not scanned", git });
    if (entry.reason === "cache-folder") drafts.push({ ruleId: "hygiene/cache-folder", path: entry.path, evidence: "Folder is not ignored by git. Its content was not scanned", git });
    if (entry.reason === "git-internals" && source.kind === "zip") drafts.push({ ruleId: "hygiene/git-folder-in-zip", path: entry.path, evidence: "History inside the archive was not scanned", git });
  }

  const publishedFiles = files.filter((file) => file.git !== "ignored");
  const builds = new Map<string, { count: number; git: GitState }>();
  const folded = new Map<string, string>();
  for (const { path, git } of publishedFiles) {
    const folder = buildFolder(path);
    if (folder) builds.set(folder, { count: (builds.get(folder)?.count ?? 0) + 1, git });
    const lower = path.toLowerCase();
    const other = folded.get(lower);
    if (other !== undefined) drafts.push({ ruleId: "hygiene/case-conflict", path, evidence: `Conflicts with ${other}`, git });
    else folded.set(lower, path);
  }
  for (const [path, { count, git }] of builds) drafts.push({ ruleId: "hygiene/build-output", path, evidence: `${plural(count, "generated file")} not ignored by git`, git });

  // Project-level checks
  if (rootIgnore === null) {
    drafts.push({ ruleId: "hygiene/gitignore-missing", path: ".gitignore", evidence: "File not found at the top of the project", git: "unknown" });
  } else {
    const matcher = new IgnoreMatcher();
    matcher.add("", rootIgnore);
    const missing = IGNORE_EXPECTATIONS.filter((entry) => entry.when(published) && !matcher.ignores(entry.probe, entry.isDirectory)).map((entry) => entry.pattern);
    if (missing.length > 0) drafts.push({ ruleId: "hygiene/gitignore-incomplete", path: ".gitignore", evidence: `Not covered: ${missing.join(", ")}`, git: "unknown" });
  }
  if (licensePath === null) drafts.push({ ruleId: "documentation/license-missing", path: "LICENSE", evidence: "File not found at the top of the project", git: "unknown" });
  else if (license === null) drafts.push({ ruleId: "documentation/license-unrecognized", path: licensePath, evidence: "Text does not match a known license", git: "unknown" });
  checkReadme(readmePath, readme, source, files, drafts, redactor);

  // Turn drafts into findings: masked, numbered and in a stable order
  const grouped = new Map<string, { finding: Finding; rawPath: string }[]>();
  for (const draft of drafts) {
    const rule = getRule(draft.ruleId);
    // Ignored files stay on this machine when the project is pushed with git.
    const severity = draft.git === "ignored" ? "info" : (draft.severity ?? rule.severity);
    const path = redactor.clean(draft.path);
    const key = `${draft.ruleId}\n${draft.path}`;
    const group = grouped.get(key) ?? [];
    grouped.set(key, group);
    const line = draft.line ?? null;
    const column = draft.column ?? null;
    if (group.length >= MAX_PER_RULE_AND_FILE) {
      const last = group.at(-1);
      if (last) last.finding.additionalMatches++;
      continue;
    }
    group.push({
      rawPath: draft.path,
      finding: {
        id: hashId(`${draft.ruleId}|${path}|${line}|${column}|${group.length}`),
        ruleId: rule.id, title: rule.title, category: rule.category, severity, confidence: rule.confidence,
        path, line, column, evidence: redactor.clean(draft.evidence), remediation: rule.remediation, git: draft.git, additionalMatches: 0,
      },
    });
  }
  const suppressions = config.suppressions.map((entry) => ({ ...entry, pattern: globToRegExp(entry.path), used: 0 }));
  const findings: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];
  for (const { finding, rawPath } of [...grouped.values()].flat()) {
    const match = suppressions.find((entry) => entry.rule === finding.ruleId && entry.pattern.test(rawPath));
    if (match) {
      match.used++;
      suppressed.push({ ...finding, reason: redactor.clean(match.reason) });
    } else {
      findings.push(finding);
    }
  }
  const order = (a: Finding, b: Finding): number =>
    severityRank(b.severity) - severityRank(a.severity) || compareText(a.category, b.category) || compareText(a.path, b.path) ||
    (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0) || compareText(a.ruleId, b.ruleId);
  findings.sort(order);
  suppressed.sort(order);

  const skippedList = [...skipped.values()];
  const byReason = new Map<SkipReason, number>();
  for (const entry of skippedList) byReason.set(entry.reason, (byReason.get(entry.reason) ?? 0) + 1);
  const problems = [...byReason].filter(([reason]) => INCOMPLETE_REASONS.has(reason)).map(([reason, count]) => PROBLEM_TEXT[reason]?.(count) ?? reason).sort(compareText);
  const complete = problems.length === 0;
  const score = computeScore(findings);
  const unused = suppressions.filter((entry) => entry.used === 0).length;
  // Descriptions and versions are shortened and reformatted, which could turn a secret into a
  // fragment the redactor no longer recognizes. They are therefore read from redacted text.
  const shownReadme: ReadmeFacts | null = readme === null ? null : { ...(readme as ReadmeFacts), description: analyzeReadme(redactor.cleanLines(readmeText)).description };
  const shownManifests = manifests.map(({ raw, text }) => ({ ...raw, dependencies: readManifest(raw.path, redactor.cleanLines(text), allPaths)?.dependencies ?? [] }));
  const checklist = buildChecklist({ findings, paths: published, manifests: shownManifests, readme: shownReadme, license, hasLicenseFile: licensePath !== null });
  const suppressedCount = suppressed.reduce((sum, finding) => sum + 1 + finding.additionalMatches, 0);

  return {
    schemaVersion: 1,
    tool: { name: "RepoReady", version: VERSION },
    generatedAt,
    project: { name: redactor.clean(source.name), kind: source.kind },
    status: computeStatus(findings, score, complete),
    score,
    counts: {
      high: findings.filter((finding) => finding.severity === "high").length,
      medium: findings.filter((finding) => finding.severity === "medium").length,
      low: findings.filter((finding) => finding.severity === "low").length,
      info: findings.filter((finding) => finding.severity === "info").length,
    },
    suppressedCount,
    findings,
    suppressed,
    coverage: {
      totalFiles: files.length,
      scannedText,
      checkedImages,
      skippedFiles: skippedList.filter((entry) => !entry.isDirectory).length,
      skippedFolders: skippedList.filter((entry) => entry.isDirectory).length,
      bytesRead,
      skippedByReason: [...byReason].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || compareText(a.reason, b.reason)),
      complete,
      problems,
    },
    git: source.git,
    license,
    inventory: inventory.sort((a, b) => compareText(a.path, b.path)).map((entry) => ({ ...entry, path: redactor.clean(entry.path) })),
    dependencies: shownManifests.map((manifest) => ({
      ...manifest,
      path: redactor.clean(manifest.path),
      lockfile: typeof manifest.lockfile === "string" ? redactor.clean(manifest.lockfile) : manifest.lockfile,
      dependencies: manifest.dependencies.map((entry) => ({ name: redactor.clean(entry.name), version: redactor.clean(entry.version), group: redactor.clean(entry.group) })),
    })),
    checklist: { ...checklist, suggestedDescription: redactor.clean(checklist.suggestedDescription) },
    notes: [
      "A clean report means no rule matched. It does not prove that the project contains nothing sensitive.",
      ...(personal ? [`Your personal rule pack was used (${plural(personal.rules.length, "entry", "entries")}).`] : []),
      ...(unused > 0 ? [`${plural(unused, "suppression")} in the config file did not match anything and can be removed.`] : []),
    ],
  };
}

const PROBLEM_TEXT: Partial<Record<SkipReason, (count: number) => string>> = {
  "limit-reached": (count) => `${plural(count, "entry was", "entries were")} not scanned because a scan limit was reached.`,
  unreadable: (count) => `${plural(count, "entry", "entries")} could not be read.`,
  "unsafe-archive-entry": (count) => `${plural(count, "archive entry", "archive entries")} had an unsafe or duplicate path and ${count === 1 ? "was" : "were"} not read.`,
  "encrypted-archive-entry": (count) => `${plural(count, "archive entry is", "archive entries are")} encrypted and could not be read.`,
};

function checkReadme(readmePath: string | null, readme: ReadmeFacts | null, source: ProjectSource, files: readonly SourceFile[], drafts: Draft[], redactor: Redactor): void {
  if (readmePath === null) {
    drafts.push({ ruleId: "documentation/readme-missing", path: "README.md", evidence: "File not found", git: "unknown" });
    return;
  }
  if (readme === null) return;
  const add = (ruleId: string, evidence: string, line?: number): void => {
    drafts.push({ ruleId, path: readmePath, evidence, git: "unknown", ...(line === undefined ? {} : { line, column: 1 }) });
  };
  if (!readme.description) add("documentation/readme-description", "No sentence found that describes the project");
  if (!readme.hasInstall) add("documentation/readme-install", "No matching heading found");
  if (!readme.hasUsage) add("documentation/readme-usage", "No matching heading found");

  const present = new Set<string>([""]);
  const ignored = new Set<string>();
  const entries = [...files, ...source.skipped.map((entry) => ({ path: entry.path, git: entry.git ?? "unknown" }))];
  for (const { path, git } of entries) {
    for (let current = path; current !== ""; current = dirname(current)) (git === "ignored" ? ignored : present).add(current);
  }
  const folded = new Set([...present].map((path) => path.toLowerCase()));
  for (const { target, kind, line } of readme.links) {
    const relative = relativeTarget(target);
    if (relative === null) continue;
    const resolved = resolveRelative(dirname(readmePath), relative);
    if (resolved !== null && present.has(resolved)) continue;
    let why = "does not exist";
    if (resolved === null) why = "points outside the project";
    else if (ignored.has(resolved)) why = "exists here but is ignored by git, so it would be missing on GitHub";
    else if (folded.has(resolved.toLowerCase())) why = "exists with different letter case, which breaks on GitHub";
    // Decoding can reveal an address that was percent-encoded in the README.
    for (const { value, label } of scanContent(relative, { path: "", idPatterns: [] }).secrets) redactor.add(value, label);
    add(kind === "image" ? "documentation/missing-image" : "documentation/broken-link", `${relative} ${why}`, line);
  }
}
