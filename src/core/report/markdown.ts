import { STATUS_LABEL } from "../score.ts";
import { formatBytes, plural } from "../text.ts";
import type { Finding, Report } from "../types.ts";
import { CATEGORY_LABEL, REASON_LABEL, SEVERITY_LABEL } from "./labels.ts";

/** Project text such as file names must not be able to add formatting, links or table cells. */
export function escapeMarkdown(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/([\\`*_[\]|~#!])/g, "\\$1").replace(/@/g, "&#64;").replace(/:\/\//g, ":&#47;&#47;");
}

export function location(finding: Pick<Finding, "path" | "line">): string {
  return finding.line === null ? finding.path : `${finding.path}:${finding.line}`;
}

function more(finding: Finding): string {
  return finding.additionalMatches > 0 ? ` (and ${finding.additionalMatches} more in this file)` : "";
}

export function toMarkdown(report: Report): string {
  const e = escapeMarkdown;
  const { coverage, score } = report;
  const out: string[] = [
    `# RepoReady report: ${e(report.project.name)}`,
    "",
    `**Status: ${STATUS_LABEL[report.status]}** · Score ${score.overall}/100 · ${report.generatedAt}`,
    "",
    "| Category | Score |",
    "| --- | ---: |",
    ...score.categories.map((entry) => `| ${CATEGORY_LABEL[entry.category]} | ${entry.score} |`),
    "",
    `Findings: ${report.counts.high} high, ${report.counts.medium} medium, ${report.counts.low} low, ${report.counts.info} info. Suppressed: ${report.suppressedCount}.`,
    "",
    "## Findings",
    "",
  ];
  if (report.findings.length === 0) out.push("No findings.", "");
  for (const finding of report.findings) {
    out.push(
      `### ${SEVERITY_LABEL[finding.severity]}: ${e(finding.title)}`,
      "",
      `- Where: ${e(location(finding))}${more(finding)}`,
      `- Evidence: ${e(finding.evidence)}`,
      `- Rule: ${finding.ruleId} (${finding.confidence} confidence)`,
      `- Fix: ${e(finding.remediation)}`,
      "",
    );
  }
  out.push("## Suppressed findings", "");
  if (report.suppressed.length === 0) out.push("None.", "");
  else out.push("| Rule | Where | Reason |", "| --- | --- | --- |", ...report.suppressed.map((finding) => `| ${finding.ruleId} | ${e(location(finding))}${more(finding)} | ${e(finding.reason)} |`), "");
  out.push(
    "## Coverage",
    "",
    `${plural(coverage.totalFiles, "file")} found. ${coverage.scannedText} scanned as text, ${plural(coverage.checkedImages, "image")} checked for metadata, ${coverage.skippedFiles} skipped, ${plural(coverage.skippedFolders, "folder")} skipped. ${formatBytes(coverage.bytesRead)} read.`,
    "",
    ...(coverage.complete ? [] : ["**This scan is incomplete:**", "", ...coverage.problems.map((problem) => `- ${problem}`), ""]),
    ...(coverage.skippedByReason.length === 0 ? [] : ["| Skipped because | Count |", "| --- | ---: |", ...coverage.skippedByReason.map((entry) => `| ${REASON_LABEL[entry.reason]} | ${entry.count} |`), ""]),
    "## Publish checklist",
    "",
    ...report.checklist.items.map((item) => `- [${item.state === "done" ? "x" : " "}] ${item.label}: ${e(item.detail)}`),
    "",
    "## Notes",
    "",
    `- ${report.git.note}`,
    ...report.notes.map((note) => `- ${note}`),
    "",
    `Generated locally by RepoReady ${report.tool.version}.`,
    "",
  );
  return out.join("\n");
}
