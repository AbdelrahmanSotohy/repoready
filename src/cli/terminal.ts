import { splitEvidence } from "../core/redact.ts";
import { CATEGORY_LABEL, REASON_LABEL, SEVERITY_LABEL } from "../core/report/labels.ts";
import { location } from "../core/report/markdown.ts";
import { STATUS_LABEL } from "../core/score.ts";
import { formatBytes, plural } from "../core/text.ts";
import type { Report, Severity, Status } from "../core/types.ts";

type Style = (text: string) => string;

const paint = (enabled: boolean, open: number, close: number): Style => (text) => (enabled ? `\u001b[${open}m${text}\u001b[${close}m` : text);

export function shortEvidence(evidence: string, masked: Style = (text) => text): string {
  return splitEvidence(evidence).map((part) => (part.masked ? masked(`[${part.text}]`) : part.text)).join("");
}

/** The default human-readable summary. */
export function toTerminal(report: Report, color: boolean): string {
  const bold = paint(color, 1, 22);
  const dim = paint(color, 2, 22);
  const inverse = paint(color, 7, 27);
  const red = paint(color, 31, 39);
  const yellow = paint(color, 33, 39);
  const blue = paint(color, 36, 39);
  const green = paint(color, 32, 39);
  const bySeverity: Record<Severity, Style> = { high: red, medium: yellow, low: blue, info: dim };
  const byStatus: Record<Status, Style> = { ready: green, "needs-attention": yellow, "not-ready": red, incomplete: yellow };
  const { coverage, score } = report;
  const out = [
    "",
    `${bold(report.project.name)}   ${byStatus[report.status](bold(STATUS_LABEL[report.status].toUpperCase()))}   ${score.overall}/100`,
    "",
    ...score.categories.map((entry) => {
      const filled = Math.round(entry.score / 5);
      return `  ${CATEGORY_LABEL[entry.category].padEnd(14)} ${"█".repeat(filled)}${dim("░".repeat(20 - filled))} ${String(entry.score).padStart(3)}`;
    }),
    "",
  ];
  for (const severity of ["high", "medium", "low", "info"] as const) {
    const group = report.findings.filter((finding) => finding.severity === severity);
    if (group.length === 0) continue;
    out.push(bySeverity[severity](bold(`${SEVERITY_LABEL[severity]} (${group.length})`)));
    if (severity === "info") {
      out.push(dim("  Informational items do not affect the score. Use --format md to list them."), "");
      continue;
    }
    for (const finding of group) {
      out.push(`  ${location(finding)}  ${dim(finding.ruleId)}`);
      out.push(`    ${finding.title}: ${shortEvidence(finding.evidence, inverse)}${finding.additionalMatches > 0 ? dim(` and ${finding.additionalMatches} more`) : ""}`);
    }
    out.push("");
  }
  if (report.findings.length === 0) out.push("No findings.", "");
  out.push(
    `${bold("Coverage")}  ${plural(coverage.totalFiles, "file")}: ${coverage.scannedText} text, ${plural(coverage.checkedImages, "image")}, ${coverage.skippedFiles} skipped; ${plural(coverage.skippedFolders, "folder")} skipped; ${formatBytes(coverage.bytesRead)} read`,
    ...coverage.skippedByReason.map((entry) => dim(`  ${REASON_LABEL[entry.reason]}: ${entry.count}`)),
    ...coverage.problems.map((problem) => yellow(`  Incomplete: ${problem}`)),
    `${bold("Suppressed")}  ${report.suppressedCount}`,
    "",
    dim(report.git.note),
    ...report.notes.map((note) => dim(note)),
    "",
  );
  return out.join("\n");
}
