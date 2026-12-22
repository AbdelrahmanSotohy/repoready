import { STATUS_LABEL } from "../score.ts";
import type { Report } from "../types.ts";
import { escapeHtml } from "./html.ts";

const COLOR = { ready: "#1f6b43", "needs-attention": "#7a4a00", "not-ready": "#a1241c", incomplete: "#4a5650" } as const;

/** A static SVG that states the result of one local scan on one date. It is not a certificate. */
export function toBadge(report: Report): string {
  const left = "Checked with RepoReady";
  const right = `${STATUS_LABEL[report.status].toLowerCase()} · ${report.generatedAt.slice(0, 10)}`;
  const leftWidth = 152;
  const rightWidth = Math.round(right.length * 6.4 + 18);
  const width = leftWidth + rightWidth;
  const label = escapeHtml(`${left}: ${right}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="22" viewBox="0 0 ${width} 22" role="img" aria-label="${label}">
<title>${label}</title>
<rect width="${width}" height="22" rx="3" fill="#141b17"/>
<path d="M${leftWidth} 0h${rightWidth - 3}a3 3 0 0 1 3 3v16a3 3 0 0 1-3 3h-${rightWidth - 3}z" fill="${COLOR[report.status]}"/>
<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11">
<text x="9" y="15" textLength="${leftWidth - 18}">${left}</text>
<text x="${leftWidth + 9}" y="15" textLength="${rightWidth - 18}">${escapeHtml(right)}</text>
</g>
</svg>
`;
}
