import { useEffect, useState } from "react";
import { formatBytes } from "../../core/text.ts";
import type { Report } from "../../core/types.ts";
import { CopyButton } from "../parts.tsx";
import { replaceParams } from "../route.ts";
import type { DataSource, ExportFormat } from "../source.ts";

const FORMATS: { id: ExportFormat; label: string; file: string; type: string; use: string }[] = [
  { id: "md", label: "Markdown", file: "repoready-report.md", type: "text/markdown", use: "For an issue or a pull request" },
  { id: "json", label: "JSON", file: "repoready-report.json", type: "application/json", use: "For scripts and CI" },
  { id: "html", label: "HTML", file: "repoready-report.html", type: "text/html", use: "One file that opens in any browser" },
  { id: "svg", label: "Badge", file: "repoready-badge.svg", type: "image/svg+xml", use: "Shows the result and date of this scan" },
];

type Preview = { key: string; content: string } | { key: string; error: string };

export function Export({ report, source, params }: { report: Report; source: DataSource; params: URLSearchParams }) {
  const format = FORMATS.find((entry) => entry.id === params.get("format")) ?? (FORMATS[0] as (typeof FORMATS)[number]);
  const key = `${format.id} ${report.generatedAt}`;
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    let current = true;
    source.export(format.id).then(
      (content) => { if (current) setPreview({ key, content }); },
      (error: unknown) => { if (current) setPreview({ key, error: error instanceof Error ? error.message : "The preview failed." }); },
    );
    return () => { current = false; };
  }, [source, format.id, key]);

  const ready = preview?.key === key ? preview : null;
  const content = ready && "content" in ready ? ready.content : null;
  const download = (text: string): void => {
    const url = URL.createObjectURL(new Blob([text], { type: `${format.type};charset=utf-8` }));
    const link = document.createElement("a");
    link.href = url;
    link.download = format.file;
    link.click();
    setTimeout(() => { URL.revokeObjectURL(url); }, 10_000);
  };
  return (
    <>
      <h1>Export</h1>
      <p className="lead">The preview is the exact content of the file. Nothing is saved until you download it.</p>
      <fieldset className="formats">
        <legend className="visually-hidden">Format</legend>
        {FORMATS.map((entry) => (
          <label key={entry.id}>
            <input type="radio" name="format" checked={entry.id === format.id} onChange={() => { replaceParams("export", { format: entry.id }); }} />
            <span><b>{entry.label}</b><small>{entry.use}</small></span>
          </label>
        ))}
      </fieldset>
      {content !== null && (
        <>
          {format.id === "svg" && <img className="badge" src={`data:image/svg+xml,${encodeURIComponent(content)}`} alt="Badge preview" />}
          <div className="export-bar">
            <p><code>{format.file}</code> {formatBytes(new TextEncoder().encode(content).length)}</p>
            <button type="button" className="button primary" onClick={() => { download(content); }}>Download</button>
            <CopyButton text={content} label="Copy" />
          </div>
          {/* A scrollable region has to be reachable with the keyboard. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          <pre className="preview" tabIndex={0} role="region" aria-label={`Preview of ${format.file}`}>{content}</pre>
        </>
      )}
      {ready && "error" in ready && <p className="problem" role="alert">{ready.error}</p>}
      {!ready && <p role="status">Preparing the preview</p>}
    </>
  );
}
