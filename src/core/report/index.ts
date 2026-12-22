import type { Report } from "../types.ts";
import { toHtml } from "./html.ts";
import { toJson } from "./json.ts";
import { toMarkdown } from "./markdown.ts";

export type ReportFormat = "md" | "json" | "html";
export const REPORT_FORMATS: readonly ReportFormat[] = ["md", "json", "html"];

export function renderReport(report: Report, format: ReportFormat): string {
  if (format === "json") return toJson(report);
  return format === "html" ? toHtml(report) : toMarkdown(report);
}
