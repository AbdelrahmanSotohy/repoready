import { splitEvidence } from "../redact.ts";
import { STATUS_LABEL } from "../score.ts";
import { formatBytes, plural } from "../text.ts";
import type { Report } from "../types.ts";
import { CATEGORY_LABEL, REASON_LABEL, SEVERITY_LABEL } from "./labels.ts";
import { location } from "./markdown.ts";

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const STYLE = `
:root{color-scheme:light dark;--bg:#f4f6f4;--panel:#fff;--ink:#141b17;--soft:#53605a;--line:#d3dbd6;--bar:#141b17;--bar-ink:#fff;--high:#b3261e;--medium:#8a5300;--low:#2b5c9e;--info:#53605a}
@media (prefers-color-scheme:dark){:root{--bg:#101512;--panel:#18201b;--ink:#e6ece8;--soft:#9fada5;--line:#2d3831;--bar:#dfe7e2;--bar-ink:#101512;--high:#ff8f85;--medium:#f0b457;--low:#8fbcf5;--info:#9fada5}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,"Segoe UI",sans-serif}
main{max-width:60rem;margin:0 auto;padding:2.5rem 1.25rem}h1{font-size:1.9rem;line-height:1.2;margin:0 0 .5rem;overflow-wrap:anywhere}h2{font-size:1.25rem;margin:2.5rem 0 .75rem}h3{font-size:1rem;margin:0 0 .4rem}
.status{font-size:1.15rem;margin:0 0 1.25rem}.soft{color:var(--soft)}table{border-collapse:collapse;width:100%;background:var(--panel)}th,td{text-align:left;padding:.5rem .75rem;border:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
article{background:var(--panel);border:1px solid var(--line);padding:1rem 1.15rem;margin:0 0 .75rem}article p{margin:.35rem 0}code,.evidence{font-family:ui-monospace,Consolas,monospace;font-size:.9rem;overflow-wrap:anywhere}
.sev{font-weight:700}.high{color:var(--high)}.medium{color:var(--medium)}.low{color:var(--low)}.info{color:var(--info)}mark{background:var(--bar);color:var(--bar-ink);padding:.1em .45em}
`;

function evidence(text: string): string {
  return splitEvidence(text).map((part) => (part.masked ? `<mark>${escapeHtml(part.text)}</mark>` : escapeHtml(part.text))).join("");
}

/** Turns `code` in RepoReady's own fixed texts into elements. */
function code(text: string): string {
  return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** A single file with no scripts and no external requests. */
export function toHtml(report: Report): string {
  const h = escapeHtml;
  const { coverage } = report;
  const findings = report.findings
    .map(
      (finding) => `<article>
<h3><span class="sev ${finding.severity}">${SEVERITY_LABEL[finding.severity]}</span> ${h(finding.title)}</h3>
<p><code>${h(location(finding))}</code>${finding.additionalMatches > 0 ? ` <span class="soft">and ${finding.additionalMatches} more in this file</span>` : ""}</p>
<p class="evidence">${evidence(finding.evidence)}</p>
<p>${code(finding.remediation)}</p>
<p class="soft">${finding.ruleId}, ${finding.confidence} confidence</p>
</article>`,
    )
    .join("\n");
  const suppressed = report.suppressed.map((finding) => `<tr><td>${finding.ruleId}</td><td>${h(location(finding))}</td><td>${h(finding.reason)}</td></tr>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>RepoReady report: ${h(report.project.name)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>RepoReady report: ${h(report.project.name)}</h1>
<p class="status"><strong>${STATUS_LABEL[report.status]}</strong>, score ${report.score.overall} of 100</p>
<p class="soft">${h(report.generatedAt)}. ${report.counts.high} high, ${report.counts.medium} medium, ${report.counts.low} low, ${report.counts.info} info, ${report.suppressedCount} suppressed.</p>
<table><thead><tr><th>Category</th><th class="n">Score</th></tr></thead><tbody>${report.score.categories.map((entry) => `<tr><td>${CATEGORY_LABEL[entry.category]}</td><td class="n">${entry.score}</td></tr>`).join("")}</tbody></table>
<h2>Findings</h2>
${findings || "<p>No findings.</p>"}
<h2>Suppressed findings</h2>
${suppressed ? `<table><thead><tr><th>Rule</th><th>Where</th><th>Reason</th></tr></thead><tbody>${suppressed}</tbody></table>` : "<p>None.</p>"}
<h2>Coverage</h2>
<p>${plural(coverage.totalFiles, "file")} found. ${coverage.scannedText} scanned as text, ${plural(coverage.checkedImages, "image")} checked for metadata, ${coverage.skippedFiles} skipped, ${plural(coverage.skippedFolders, "folder")} skipped. ${formatBytes(coverage.bytesRead)} read.</p>
${coverage.complete ? "" : `<p><strong>This scan is incomplete.</strong> ${coverage.problems.map(h).join(" ")}</p>`}
${coverage.skippedByReason.length === 0 ? "" : `<table><thead><tr><th>Skipped because</th><th class="n">Count</th></tr></thead><tbody>${coverage.skippedByReason.map((entry) => `<tr><td>${REASON_LABEL[entry.reason]}</td><td class="n">${entry.count}</td></tr>`).join("")}</tbody></table>`}
<h2>Publish checklist</h2>
<ul>${report.checklist.items.map((item) => `<li><strong>${{ done: "Done", missing: "To do", review: "Review" }[item.state]}:</strong> ${h(item.label)}. <span class="soft">${h(item.detail)}</span></li>`).join("")}</ul>
<h2>Notes</h2>
<ul>${[report.git.note, ...report.notes].map((note) => `<li>${h(note)}</li>`).join("")}</ul>
<p class="soft">Generated locally by RepoReady ${h(report.tool.version)}.</p>
</main>
</body>
</html>
`;
}
