import { useEffect, useId, useRef } from "react";
import { CATEGORY_LABEL, GIT_LABEL, SEVERITY_LABEL } from "../../core/report/labels.ts";
import { location } from "../../core/report/markdown.ts";
import { CATEGORIES, SEVERITIES, type Finding, type Report, type SuppressedFinding } from "../../core/types.ts";
import { CopyButton, Empty, Evidence, Prose, SeverityTag } from "../parts.tsx";
import { href, replaceParams } from "../route.ts";

function Row({ finding, open, onToggle }: { finding: Finding | SuppressedFinding; open: boolean; onToggle: () => void }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    // Bring a finding into view when it was opened through a link.
    if (open && !scrolled.current && document.activeElement !== button.current) button.current?.scrollIntoView({ block: "center" });
    scrolled.current = true;
  }, [open]);
  const reason = "reason" in finding ? finding.reason : null;
  const masked = finding.path.includes("‹");
  return (
    <li className={open ? "finding open" : "finding"}>
      <h2 className="finding-head">
        <button ref={button} type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} data-finding>
          <SeverityTag severity={finding.severity} />
          <span className="finding-title">{finding.title}</span>
          <span className="finding-where">{location(finding)}</span>
        </button>
      </h2>
      <p className="finding-evidence">
        <Evidence text={finding.evidence} />
        {finding.additionalMatches > 0 && <span className="quiet"> and {finding.additionalMatches} more in this file</span>}
      </p>
      {reason !== null && <p className="finding-reason">Suppressed: {reason}</p>}
      <div id={id} hidden={!open} className="finding-body">
        <h3>How to fix it</h3>
        <p><Prose text={finding.remediation} /></p>
        <dl>
          <div><dt>Rule</dt><dd><code>{finding.ruleId}</code></dd></div>
          <div><dt>Category</dt><dd>{CATEGORY_LABEL[finding.category]}</dd></div>
          <div><dt>Confidence</dt><dd>{SEVERITY_LABEL[finding.confidence]}</dd></div>
          <div><dt>Git</dt><dd>{GIT_LABEL[finding.git]}</dd></div>
        </dl>
        {reason === null && finding.severity !== "info" && !masked && (
          <div className="suppress">
            <p>Not a problem? Add this entry to <code>suppressions</code> in <code>repoready.config.json</code> and write down why.</p>
            <CopyButton label="Copy suppression" text={JSON.stringify({ rule: finding.ruleId, path: finding.path, reason: "Explain why this is safe to publish" }, null, 2)} />
          </div>
        )}
      </div>
    </li>
  );
}

export function Findings({ report, params }: { report: Report; params: URLSearchParams }) {
  const get = (name: string): string => params.get(name) ?? "";
  const filters = { text: get("text"), severity: get("severity"), category: get("category"), rule: get("rule"), show: get("show"), open: get("open") };
  const change = (next: Partial<typeof filters>): void => { replaceParams("findings", { ...filters, ...next }); };
  const all: (Finding | SuppressedFinding)[] = filters.show === "suppressed" ? report.suppressed : report.findings;
  const rules = [...new Map(all.map((finding) => [finding.ruleId, finding.title]))].sort((a, b) => a[1].localeCompare(b[1]));
  const words = filters.text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter((finding) => {
    const text = `${finding.path} ${finding.title} ${finding.ruleId} ${finding.evidence}`.toLowerCase();
    return (!filters.severity || finding.severity === filters.severity) && (!filters.category || finding.category === filters.category) &&
      (!filters.rule || finding.ruleId === filters.rule) && words.every((word) => text.includes(word));
  });
  const filtered = Boolean(filters.text || filters.severity || filters.category || filters.rule);

  const move = (event: React.KeyboardEvent<HTMLUListElement>): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined || !(event.target instanceof HTMLButtonElement) || !event.target.matches("[data-finding]")) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-finding]")];
    buttons[buttons.indexOf(event.target) + step]?.focus();
    event.preventDefault();
  };

  return (
    <>
      <h1>Findings</h1>
      <form className="filters" role="search" onSubmit={(event) => { event.preventDefault(); }}>
        <label className="grow">
          <span className="visually-hidden">Path or text</span>
          <input id="finding-search" type="search" value={filters.text} placeholder="Search by path or text" onChange={(event) => { change({ text: event.target.value }); }} />
        </label>
        <label>
          <span>Severity</span>
          <select value={filters.severity} onChange={(event) => { change({ severity: event.target.value }); }}>
            <option value="">All</option>
            {SEVERITIES.map((severity) => <option key={severity} value={severity}>{SEVERITY_LABEL[severity]}</option>)}
          </select>
        </label>
        <label>
          <span>Category</span>
          <select value={filters.category} onChange={(event) => { change({ category: event.target.value }); }}>
            <option value="">All</option>
            {CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_LABEL[category]}</option>)}
          </select>
        </label>
        <label>
          <span>Rule</span>
          <select value={filters.rule} onChange={(event) => { change({ rule: event.target.value }); }}>
            <option value="">All</option>
            {rules.map(([rule, title]) => <option key={rule} value={rule}>{title}</option>)}
          </select>
        </label>
        <label>
          <span>Show</span>
          <select value={filters.show} onChange={(event) => { change({ show: event.target.value, rule: "" }); }}>
            <option value="">Open ({report.findings.length})</option>
            <option value="suppressed">Suppressed ({report.suppressed.length})</option>
          </select>
        </label>
      </form>
      <p className="result-line" role="status">
        {shown.length} of {all.length} {filters.show === "suppressed" ? "suppressed" : "open"} findings
        {filtered && <> <a href={href("findings", { show: filters.show })}>Clear filters</a></>}
      </p>
      {shown.length > 0 ? (
        // The handler only adds arrow keys on top of the buttons, which stay reachable with Tab.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <ul className="findings" onKeyDown={move}>
          {shown.map((finding) => (
            <Row key={finding.id} finding={finding} open={filters.open === finding.id} onToggle={() => { change({ open: filters.open === finding.id ? "" : finding.id }); }} />
          ))}
        </ul>
      ) : filtered ? (
        <Empty title="No finding matches these filters"><p>Clear a filter or search for a shorter part of the path.</p></Empty>
      ) : filters.show === "suppressed" ? (
        <Empty title="Nothing is suppressed"><p>Suppressions live in <code>repoready.config.json</code>. Each one names a rule, a path and a reason.</p></Empty>
      ) : (
        <Empty title="No findings"><p>No rule matched in the scanned files. Git history was not checked.</p></Empty>
      )}
    </>
  );
}
