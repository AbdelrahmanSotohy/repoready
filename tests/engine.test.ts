import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/core/config.ts";
import { globToRegExp } from "../src/core/glob.ts";
import { RULES } from "../src/core/rules/registry.ts";
import { computeScore, computeStatus, meetsThreshold } from "../src/core/score.ts";
import type { Finding } from "../src/core/types.ts";
import { demoSource } from "../src/demo/project.ts";
import { audit } from "../src/core/engine.ts";
import { FAKE, TOKENS } from "./helpers/fakes.ts";
import { auditFiles, CLEAN, NOW, ruleIds } from "./helpers/project.ts";

const finding = (over: Partial<Finding>): Finding => ({
  id: "x", ruleId: "security/github-token", title: "", category: "security", severity: "high", confidence: "high", path: "a", line: 1, column: 1, evidence: "", remediation: "", git: "tracked", additionalMatches: 0, ...over,
});

describe("rules", () => {
  it("have unique ids, a matching category and complete text", () => {
    expect(new Set(RULES.map((rule) => rule.id)).size).toBe(RULES.length);
    for (const rule of RULES) {
      expect(rule.id).toMatch(new RegExp(`^${rule.category}/[a-z0-9-]+$`));
      expect(rule.description.length).toBeGreaterThan(20);
      expect(rule.remediation.length).toBeGreaterThan(15);
    }
  });
});

describe("score", () => {
  it("follows the published formula", () => {
    expect(computeScore([])).toMatchObject({ overall: 100, uncapped: 100 });
    const medium = finding({ severity: "medium", confidence: "medium", category: "privacy", ruleId: "privacy/email-address" });
    // 15 x 0.75 = 11.25, shown as 11.3. Privacy becomes 89 and the total 0.25 x 89 + 75 = 97.25.
    expect(computeScore([medium])).toMatchObject({ overall: 97, categories: [{ score: 100 }, { score: 89, deductions: [{ points: 11.3, count: 1 }] }, {}, {}] });
    // Three matches: 11.25 x 1.5 = 16.875
    expect(computeScore([medium, medium, medium]).categories[1]).toMatchObject({ score: 83, deductions: [{ points: 16.9, count: 3 }] });
    // Repeats stop counting after five matches.
    expect(computeScore([finding({ additionalMatches: 500 })]).categories[0]?.score).toBe(20);
    expect(computeScore([finding({ severity: "info" })]).overall).toBe(100);
  });

  it("caps the total while a high finding is open", () => {
    expect(computeScore([finding({})])).toMatchObject({ overall: 59, uncapped: 84 });
  });

  it("blocks Ready for high findings and incomplete scans", () => {
    const status = (findings: Finding[], complete = true) => computeStatus(findings, computeScore(findings), complete);
    expect(status([])).toBe("ready");
    expect(status([finding({ severity: "low" })])).toBe("ready");
    expect(status([finding({ severity: "medium" })])).toBe("needs-attention");
    expect(status([finding({})])).toBe("not-ready");
    expect(status([], false)).toBe("incomplete");
  });

  it("compares severities with a threshold", () => {
    expect(meetsThreshold([finding({ severity: "medium" })], "high")).toBe(false);
    expect(meetsThreshold([finding({ severity: "medium" })], "medium")).toBe(true);
    expect(meetsThreshold([finding({ severity: "info" })], "low")).toBe(false);
  });

  it("gives the same report for the same input, whatever the file order", async () => {
    const run = (reverse: boolean) => {
      const source = demoSource();
      if (reverse) source.files.reverse();
      return audit(source, { config: parseConfig("{}"), generatedAt: NOW });
    };
    expect(JSON.stringify(await run(true))).toBe(JSON.stringify(await run(false)));
    const ids = (await run(false)).findings.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("git state", () => {
  const token = TOKENS["security/github-token"]?.[0] ?? "";
  it("does not read ignored files by default and lowers them to info when asked", async () => {
    const files = { ...CLEAN, "local.txt": token, ".env": "X=1" };
    const states = { "local.txt": "ignored", ".env": "ignored" } as const;
    const normal = await auditFiles(files, { states });
    expect(normal.findings.map((entry) => [entry.path, entry.severity])).toEqual([[".env", "info"]]);
    expect(normal.status).toBe("ready");
    const full = await auditFiles(files, { states, includeIgnored: true });
    expect(full.findings.map((entry) => [entry.path, entry.severity])).toEqual([[".env", "info"], ["local.txt", "info"]]);
  });
});

describe("suppressions", () => {
  const files = { ...CLEAN, "docs/a.md": `mail ${FAKE.email}`, "docs/b.md": `mail ${FAKE.email}` };
  const rule = "privacy/email-address";

  it("hide one rule in one place and stay visible", async () => {
    const config = parseConfig(JSON.stringify({ suppressions: [{ rule, path: "docs/a.md", reason: `Public address ${FAKE.email}` }, { rule, path: "docs/old.md", reason: "Not used any more" }] }));
    const report = await auditFiles(files, { config });
    expect(report.findings.map((entry) => entry.path)).toEqual(["docs/b.md"]);
    expect(report.suppressedCount).toBe(1);
    expect(report.suppressed).toMatchObject([{ path: "docs/a.md", ruleId: rule, reason: "Public address ‹email address›" }]);
    expect(report.notes.join(" ")).toContain("1 suppression in the config file did not match");
  });

  it.each([
    [{ rule: "*", path: "a.md", reason: "long enough reason" }, /known rule/],
    [{ rule, path: "**", reason: "long enough reason" }, /too broad/],
    [{ rule, path: "**/*.md", reason: "long enough reason" }, /too broad/],
    [{ rule, path: "../a.md", reason: "long enough reason" }, /relative/],
    [{ rule, path: "docs/a.md", reason: "short" }, /reason/],
    [{ rule, path: "docs/a.md" }, /needs a rule, a path and a reason/],
  ])("rejects %j", (entry, message) => {
    expect(() => parseConfig(JSON.stringify({ suppressions: [entry] }))).toThrow(message);
  });

  it("matches paths with a small glob dialect", () => {
    expect(globToRegExp("docs/*.md").test("docs/a.md")).toBe(true);
    expect(globToRegExp("docs/*.md").test("docs/x/a.md")).toBe(false);
    expect(globToRegExp("docs/**/a.md").test("docs/a.md")).toBe(true);
    expect(globToRegExp("docs/**").test("docs/x/a.md")).toBe(true);
    expect(globToRegExp("a.b").test("axb")).toBe(false);
  });
});

describe("config", () => {
  it("rejects typos and unsafe values", () => {
    expect(() => parseConfig("{")).toThrow(/not valid JSON/);
    expect(() => parseConfig(`{"supressions": []}`)).toThrow(/unknown section/);
    expect(() => parseConfig(`{"limits": {"maxTextMb": -1}}`)).toThrow(/maxTextMb/);
    expect(() => parseConfig(`{"limits": {"nope": 1}}`)).toThrow(/Unknown limit/);
    expect(() => parseConfig(`{"idPatterns": [{"label": "x", "format": "abc"}]}`)).toThrow(/idPatterns/);
    expect(() => parseConfig(`{"excludeFolders": ["../x"]}`)).toThrow(/excludeFolders/);
  });
});

describe("limits", () => {
  const limits = { maxTextBytes: 100, maxImageBytes: 100, largeFileBytes: 1e6, maxFiles: 100, maxTotalBytes: 1e6 };
  it("lists oversized text for manual review and skips large binaries", async () => {
    const report = await auditFiles({ ...CLEAN, "README.md": "# T", "big.txt": "a ".repeat(100), "big.bin": new Uint8Array(200) }, { config: { limits: { ...limits, maxTextBytes: 190 } } });
    expect(ruleIds(report, "big.txt")).toEqual(["security/unscanned-text-file"]);
    expect(report.inventory.filter((entry) => entry.reason).map((entry) => [entry.path, entry.reason])).toEqual([["LICENSE", "too-large"], ["big.bin", "binary"], ["big.txt", "too-large"]]);
  });

  it("marks the scan incomplete when the total limit is reached", async () => {
    const report = await auditFiles({ ...CLEAN, "a.txt": "x".repeat(400), "b.txt": "x".repeat(400) }, { config: { limits: { ...limits, maxTextBytes: 1000, maxTotalBytes: 900 } } });
    expect(report.status).toBe("incomplete");
    expect(report.coverage.problems[0]).toMatch(/limit was reached/);
  });

  it("groups many matches in one file", async () => {
    const report = await auditFiles({ ...CLEAN, "list.txt": Array.from({ length: 50 }, (_, i) => `u${i}${FAKE.email}`).join("\n") });
    expect(report.findings).toHaveLength(20);
    expect(report.findings.at(-1)?.additionalMatches).toBe(30);
  });
});
