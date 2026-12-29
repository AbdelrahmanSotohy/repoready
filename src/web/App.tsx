import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "../core/types.ts";
import { OpenZip, Start, useDrop } from "./OpenZip.tsx";
import { PublishChecklist } from "./pages/Checklist.tsx";
import { Export } from "./pages/Export.tsx";
import { Findings } from "./pages/Findings.tsx";
import { Inventory } from "./pages/Inventory.tsx";
import { Overview } from "./pages/Overview.tsx";
import { href, PAGES, useRoute, type PageId } from "./route.ts";
import type { DataSource } from "./source.ts";
import { currentTheme, setTheme, type Theme } from "./theme.ts";

const ICONS: Record<PageId, string> = {
  overview: "M2 13.5h12M3.5 13.5V7M8 13.5v-11M12.5 13.5V9",
  findings: "M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.8 10.8 14 14",
  inventory: "M2 4.5h12M2 8h12M2 11.5h12",
  checklist: "M2 4.5l1.5 1.5L6 3.2M2 11l1.5 1.5L6 9.7M8.5 4.7H14M8.5 11.2H14",
  export: "M8 2v8M4.8 7 8 10.2 11.2 7M2.5 13.5h11",
};
const KIND = { folder: "Folder", zip: "Zip archive", demo: "Simulated project" } as const;

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.matches("input, select, textarea");
}

export function App({ source }: { source: DataSource }) {
  const { page, params } = useRoute();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<{ title: string; text: string } | null>(null);
  const report = session?.report ?? null;
  const [busy, setBusy] = useState(true);
  const [theme, updateTheme] = useState<Theme>(currentTheme);

  const settle = useCallback((request: Promise<Session>, title = "The report could not be loaded") => {
    request
      .then((next) => {
        setSession(next);
        setError(null);
      })
      .catch((reason: unknown) => { setError({ title, text: reason instanceof Error ? reason.message : "The scan failed." }); })
      .finally(() => { setBusy(false); });
  }, []);
  useEffect(() => { settle(source.load()); }, [source, settle]);

  const wantsSearch = useRef(false);
  useEffect(() => {
    document.title = `${PAGES.find((entry) => entry.id === page)?.label ?? ""} · RepoReady`;
    scrollTo(0, 0);
    // Effects run after the page is drawn, so the search field exists by now.
    if (wantsSearch.current) document.getElementById("finding-search")?.focus();
    wantsSearch.current = false;
  }, [page]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      const target = PAGES[Number(event.key) - 1];
      if (target) location.hash = href(target.id);
      else if (event.key === "/") {
        event.preventDefault();
        if (page === "findings") document.getElementById("finding-search")?.focus();
        else {
          wantsSearch.current = true;
          location.hash = href("findings");
        }
      }
    };
    addEventListener("keydown", onKey);
    return () => { removeEventListener("keydown", onKey); };
  }, [page]);

  const rescan = (): void => {
    setBusy(true);
    settle(source.rescan());
  };
  const openZip = useCallback((file: File): void => {
    if (busy || !source.open) return;
    setBusy(true);
    settle(source.open(file).then((next) => {
      // Filters of the previous project would hide findings of this one.
      location.hash = href("overview");
      return next;
    }), "The zip could not be checked");
  }, [busy, source, settle]);
  const dragging = useDrop(source.open && session ? openZip : null);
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
      <header className="side">
        <p className="brand"><span aria-hidden="true" className="brand-mark" />RepoReady</p>
        <nav aria-label="Pages" hidden={!report}>
          <ul>
            {PAGES.map((entry, index) => (
              <li key={entry.id}>
                <a href={href(entry.id)} aria-current={entry.id === page ? "page" : undefined} aria-keyshortcuts={String(index + 1)}>
                  <svg viewBox="0 0 16 16" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d={ICONS[entry.id]} /></svg>
                  <span>{entry.label}</span>
                  {entry.id === "findings" && report && <span className="nav-count">{report.findings.length}</span>}
                  <span className="nav-key" aria-hidden="true">{index + 1}</span>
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
            <div className="project-actions">
              {source.open && <OpenZip label="Open a zip" busy={busy} onFile={openZip} />}
              {session && session.start !== "none" && <button type="button" className="button" onClick={rescan} disabled={busy}>{busy ? "Scanning" : session.start === "shown" ? "Scan again" : "Back to first project"}</button>}
            </div>
          </div>
        )}
        {error && (
          <div className="problem-box" role="alert">
            <p className="empty-title">{error.title}</p>
            <p>{error.text}</p>
          </div>
        )}
        {session && !report && <Start theme={theme} busy={busy} onFile={openZip} />}
        {!session && !error && <p className="loading" role="status">Scanning the project</p>}
        {report && page === "overview" && <Overview report={report} theme={theme} />}
        {report && page !== "overview" && <div className="page">
        {page === "findings" && <Findings report={report} params={params} />}
        {page === "inventory" && <Inventory report={report} params={params} />}
        {page === "checklist" && <PublishChecklist report={report} />}
        {page === "export" && <Export report={report} source={source} params={params} />}
        </div>}
      </main>
      {dragging && <div className="drop"><p>Drop the zip to check it</p></div>}
      <footer>
        <p>Runs on your computer. Files are read, never changed or uploaded. Press <kbd>1</kbd> to <kbd>5</kbd> to change page and <kbd>/</kbd> to search.</p>
      </footer>
    </div>
  );
}
