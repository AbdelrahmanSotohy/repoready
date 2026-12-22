import { useCallback, useEffect, useState } from "react";
import type { Report } from "../core/types.ts";
import { PublishChecklist } from "./pages/Checklist.tsx";
import { Export } from "./pages/Export.tsx";
import { Findings } from "./pages/Findings.tsx";
import { Inventory } from "./pages/Inventory.tsx";
import { Overview } from "./pages/Overview.tsx";
import { href, PAGES, useRoute } from "./route.ts";
import type { DataSource } from "./source.ts";
import { currentTheme, setTheme, type Theme } from "./theme.ts";

const KIND = { folder: "Folder", zip: "Zip archive", demo: "Simulated project" } as const;

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.matches("input, select, textarea");
}

export function App({ source }: { source: DataSource }) {
  const { page, params } = useRoute();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [theme, updateTheme] = useState<Theme>(currentTheme);

  const settle = useCallback((request: Promise<Report>) => {
    request
      .then((next) => {
        setReport(next);
        setError(null);
      })
      .catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : "The scan failed."); })
      .finally(() => { setBusy(false); });
  }, []);
  useEffect(() => { settle(source.load()); }, [source, settle]);

  useEffect(() => {
    document.title = `${PAGES.find((entry) => entry.id === page)?.label ?? ""} · RepoReady`;
    scrollTo(0, 0);
  }, [page]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      const target = PAGES[Number(event.key) - 1];
      if (target) location.hash = href(target.id);
      else if (event.key === "/") {
        event.preventDefault();
        if (page !== "findings") location.hash = href("findings");
        requestAnimationFrame(() => requestAnimationFrame(() => { document.getElementById("finding-search")?.focus(); }));
      }
    };
    addEventListener("keydown", onKey);
    return () => { removeEventListener("keydown", onKey); };
  }, [page]);

  const rescan = (): void => {
    setBusy(true);
    settle(source.rescan());
  };
  const toggleTheme = (): void => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    updateTheme(next);
  };

  return (
    <div className="app">
      <a className="skip" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      {source.demo && (
        <p className="simulation"><strong>Simulation.</strong> This page runs the real rules on a made-up student project. Every credential, name and number in it is fake, and nothing leaves your browser.</p>
      )}
      <header className="top">
        <p className="brand"><span aria-hidden="true" className="brand-mark" />RepoReady</p>
        <nav aria-label="Pages">
          <ul>
            {PAGES.map((entry, index) => (
              <li key={entry.id}>
                <a href={href(entry.id)} aria-current={entry.id === page ? "page" : undefined} aria-keyshortcuts={String(index + 1)}>
                  {entry.label}
                  {entry.id === "findings" && report && <span className="nav-count">{report.findings.length}</span>}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <button type="button" className="button theme" onClick={toggleTheme}>{theme === "dark" ? "Light theme" : "Dark theme"}</button>
      </header>
      <main id="main" tabIndex={-1} aria-busy={busy}>
        {report && (
          <div className="project">
            <p><b>{report.project.name}</b><span>{KIND[report.project.kind]}, scanned <time dateTime={report.generatedAt}>{new Date(report.generatedAt).toLocaleString()}</time></span></p>
            <button type="button" className="button" onClick={rescan} disabled={busy}>{busy ? "Scanning" : "Scan again"}</button>
          </div>
        )}
        {error && (
          <div className="problem-box" role="alert">
            <p className="empty-title">The report could not be loaded</p>
            <p>{error}</p>
          </div>
        )}
        {!report && !error && <p className="loading" role="status">Scanning the project</p>}
        {report && page === "overview" && <Overview report={report} />}
        {report && page === "findings" && <Findings report={report} params={params} />}
        {report && page === "inventory" && <Inventory report={report} params={params} />}
        {report && page === "checklist" && <PublishChecklist report={report} />}
        {report && page === "export" && <Export report={report} source={source} params={params} />}
      </main>
      <footer>
        <p>Runs on your computer. Files are read, never changed or uploaded. Press <kbd>1</kbd> to <kbd>5</kbd> to change page and <kbd>/</kbd> to search.</p>
      </footer>
    </div>
  );
}
