import { useEffect, useRef, useState, type ReactNode } from "react";
import { splitEvidence } from "../core/redact.ts";
import { SEVERITY_LABEL } from "../core/report/labels.ts";
import type { Severity } from "../core/types.ts";

/** Draws masked parts as ink bars. The label inside says what was hidden, never the value. */
export function Evidence({ text }: { text: string }) {
  return (
    <span className="evidence">
      {splitEvidence(text).map((part, index) =>
        part.masked ? (
          <mark key={index}>
            <span className="visually-hidden">hidden: </span>
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}

const SHAPES: Record<Severity, ReactNode> = {
  high: <path d="M8 1 15 8 8 15 1 8z" />,
  medium: <path d="M8 2 15 14H1z" />,
  low: <circle cx="8" cy="8" r="5.5" />,
  info: <circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" />,
};

/** Shows `code` in RepoReady's own fixed texts as code. */
export function Prose({ text }: { text: string }) {
  return text.split("`").map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
}

/** Severity has its own shape as well as its own color. */
export function SeverityMark({ severity }: { severity: Severity }) {
  return (
    <svg className={`shape ${severity}`} viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
      {SHAPES[severity]}
    </svg>
  );
}

export function SeverityTag({ severity }: { severity: Severity }) {
  return (
    <span className={`severity ${severity}`}>
      <SeverityMark severity={severity} />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setState("idle"); }, 2500);
  };
  return (
    <button type="button" className="button" onClick={() => { void copy(); }}>
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Copy failed, select the text instead" : label}</span>
    </button>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}
