import { CATEGORY_LABEL, REASON_LABEL, SEVERITY_LABEL } from "../../core/report/labels.ts";
import { location } from "../../core/report/markdown.ts";
import { HIGH_FINDING_CAP, STATUS_LABEL } from "../../core/score.ts";
import { formatBytes, plural } from "../../core/text.ts";
import { SEVERITIES, type Report } from "../../core/types.ts";
import { Lake } from "../Lake.tsx";
import { Evidence, SeverityMark, SeverityTag } from "../parts.tsx";
import { href } from "../route.ts";
import type { Theme } from "../theme.ts";

function summary(report: Report): string {
  const { high, medium, low } = report.counts;
  if (report.status === "incomplete") return "Part of the project could not be checked, so this result is not final.";
  if (report.status === "not-ready") return `Resolve ${plural(high, "high-severity finding")} before you publish this project.`;
  if (medium > 0) return `Nothing critical matched. Look at ${plural(medium, "medium finding")} before you publish.`;
  if (report.status === "needs-attention") return "Nothing critical matched, but the smaller findings add up.";
  return low > 0 ? `No rule blocks publishing. ${plural(low, "small finding")} left to tidy up.` : "No rule matched in the files that were scanned.";
}

const level = (score: number): string => (score >= 85 ? "good" : score >= 60 ? "fair" : "poor");

export function Overview({ report, theme }: { report: Report; theme: Theme }) {
  const { coverage, score, counts } = report;
  const first = report.findings.filter((finding) => finding.severity === "high" || finding.severity === "medium").slice(0, 6);
  const checked = coverage.scannedText + coverage.checkedImages;
  return (
    <>
      <section className="verdict" aria-labelledby="verdict-title">
        <Lake report={report} theme={theme} />
        <div className="verdict-words">
          <h1 id="verdict-title" className={"verdict-title"}>{STATUS_LABEL[report.status]}</h1>
          <p className="verdict-text">{summary(report)}</p>
          {coverage.problems.map((problem) => <p key={problem} className="problem">{problem}</p>)}
          {counts.high + counts.medium > 0 && <a className="button primary" href={href("findings", { severity: counts.high > 0 ? "high" : "medium" })}>See what to fix</a>}
        </div>
        <p className="total">
          <span className="total-value">{score.overall}</span>
          <span className="total-label">of 100</span>
        </p>
      </section>

      <ul className="counts" aria-label="Findings by severity">
        {SEVERITIES.map((severity) => (
          <li key={severity}>
            <a href={href("findings", { severity })}>
              <span className="count-value">{counts[severity]}</span>
              <span className="count-label"><SeverityMark severity={severity} /> {SEVERITY_LABEL[severity]}</span>
              <span className="corner" aria-hidden="true">View</span>
            </a>
          </li>
        ))}
        <li>
          <a href={href("findings", { show: "suppressed" })}>
            <span className="count-value">{report.suppressedCount}</span>
            <span className="count-label">Suppressed</span>
            <span className="corner" aria-hidden="true">View</span>
          </a>
        </li>
      </ul>

      <div className="page">
      <section aria-labelledby="first-title">
        <div className="section-head">
          <h2 id="first-title">Fix these first</h2>
          {report.findings.length > 0 && <a href={href("findings")}>All {report.findings.length} findings</a>}
        </div>
        {first.length === 0 ? (
          <p className="quiet">No high or medium findings.</p>
        ) : (
          <ol className="proof">
            {first.map((finding) => (
              <li key={finding.id}>
                <a href={href("findings", { open: finding.id })}>
                  <span className="proof-where">{location(finding)}</span>
                  <Evidence text={finding.evidence} />
                  <span className="proof-what"><SeverityTag severity={finding.severity} /> {finding.title}</span>
                </a>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="scores-title">
        <div className="section-head"><h2 id="scores-title">Score by category</h2></div>
          <ul className="scores">
            {score.categories.map((entry) => (
              <li key={entry.category}>
                <span className="score-name" id={`score-${entry.category}`}>{CATEGORY_LABEL[entry.category]}</span>
                <span className="score-value">{entry.score}</span>
                <span className={`meter ${level(entry.score)}`} role="meter" aria-labelledby={`score-${entry.category}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={entry.score}>
                  <span style={{ width: `${entry.score}%` }} />
                </span>
                <span className="quiet">{entry.deductions.length === 0 ? "No rule took points off" : `${plural(entry.deductions.length, "rule")} took points off`}</span>
              </li>
            ))}
          </ul>
      </section>
      <div className="columns">
        <section>
          <details open>
            <summary>How the score is calculated</summary>
            <p>Each category starts at 100. A rule takes off points for its severity and confidence, plus a quarter more for each of up to four repeat matches. The total is a weighted average.</p>
            {score.uncapped !== score.overall && <p>The average is {score.uncapped}. An open high-severity finding limits the total to {HIGH_FINDING_CAP}.</p>}
            <table>
              <thead><tr><th scope="col">Rule</th><th scope="col" className="number">Matches</th><th scope="col" className="number">Points</th></tr></thead>
              <tbody>
                {score.categories.flatMap((entry) => entry.deductions).map((entry) => (
                  <tr key={entry.ruleId}><td><code>{entry.ruleId}</code></td><td className="number">{entry.count}</td><td className="number">−{entry.points}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>

        <section aria-labelledby="coverage-title">
          <h2 id="coverage-title">What was checked</h2>
          <p>
            {checked} of {plural(coverage.totalFiles, "file")} read ({formatBytes(coverage.bytesRead)}): {coverage.scannedText} as text and {plural(coverage.checkedImages, "image")} for metadata.
          </p>
          {coverage.skippedByReason.length > 0 && (
            <table>
              <thead><tr><th scope="col">Not read because</th><th scope="col" className="number">Entries</th></tr></thead>
              <tbody>
                {coverage.skippedByReason.map((entry) => (
                  <tr key={entry.reason}><td>{REASON_LABEL[entry.reason]}</td><td className="number">{entry.count}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <ul className="notes">
            {[report.git.note, ...report.notes].map((note) => <li key={note}>{note}</li>)}
          </ul>
        </section>
      </div>
      </div>
    </>
  );
}
