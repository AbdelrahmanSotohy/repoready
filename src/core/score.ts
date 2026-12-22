import { CATEGORIES, type Category, type Confidence, type Finding, type Score, type Severity, type Status } from "./types.ts";
import { compareText } from "./text.ts";

/**
 * Scoring formula, published in the README:
 *   rule penalty   = severity points x confidence factor x (1 + 0.25 x min(matches - 1, 4))
 *   category score = max(0, 100 - sum of rule penalties)
 *   overall        = weighted average of the categories, capped at 59 while a high finding is open
 */
export const SEVERITY_POINTS: Record<Severity, number> = { high: 40, medium: 15, low: 4, info: 0 };
export const CONFIDENCE_FACTOR: Record<Confidence, number> = { high: 1, medium: 0.75, low: 0.5 };
export const CATEGORY_WEIGHT: Record<Category, number> = { security: 0.4, privacy: 0.25, documentation: 0.2, hygiene: 0.15 };
export const HIGH_FINDING_CAP = 59;
export const READY_SCORE = 85;

export function computeScore(findings: readonly Finding[]): Score {
  const categories = CATEGORIES.map((category) => {
    const byRule = new Map<string, { count: number; worst: number }>();
    for (const finding of findings) {
      if (finding.category !== category) continue;
      const points = SEVERITY_POINTS[finding.severity] * CONFIDENCE_FACTOR[finding.confidence];
      const entry = byRule.get(finding.ruleId) ?? { count: 0, worst: 0 };
      entry.count += 1 + finding.additionalMatches;
      entry.worst = Math.max(entry.worst, points);
      byRule.set(finding.ruleId, entry);
    }
    const deductions = [...byRule]
      .map(([ruleId, { count, worst }]) => ({ ruleId, count, points: Math.round(worst * (1 + 0.25 * Math.min(count - 1, 4)) * 10) / 10 }))
      .filter((entry) => entry.points > 0)
      .sort((a, b) => b.points - a.points || compareText(a.ruleId, b.ruleId));
    const total = deductions.reduce((sum, entry) => sum + entry.points, 0);
    return { category, weight: CATEGORY_WEIGHT[category], score: Math.max(0, Math.round(100 - total)), deductions };
  });
  const uncapped = Math.round(categories.reduce((sum, entry) => sum + entry.score * entry.weight, 0));
  const hasHigh = findings.some((finding) => finding.severity === "high");
  return { overall: hasHigh ? Math.min(uncapped, HIGH_FINDING_CAP) : uncapped, uncapped, categories };
}

export function computeStatus(findings: readonly Finding[], score: Score, complete: boolean): Status {
  if (!complete) return "incomplete";
  if (findings.some((finding) => finding.severity === "high")) return "not-ready";
  if (findings.some((finding) => finding.severity === "medium") || score.overall < READY_SCORE) return "needs-attention";
  return "ready";
}

export const STATUS_LABEL: Record<Status, string> = {
  ready: "Ready",
  "needs-attention": "Needs attention",
  "not-ready": "Not ready",
  incomplete: "Scan incomplete",
};

const RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1, info: 0 };

export function meetsThreshold(findings: readonly Finding[], threshold: Severity): boolean {
  return findings.some((finding) => RANK[finding.severity] >= RANK[threshold]);
}

export function severityRank(severity: Severity): number {
  return RANK[severity];
}
