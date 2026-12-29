import { useEffect, useMemo, useRef, useState } from "react";
import { SEVERITY_LABEL } from "../core/report/labels.ts";
import { formatBytes, plural } from "../core/text.ts";
import { SEVERITIES, type Report, type Severity } from "../core/types.ts";
import { SeverityMark } from "./parts.tsx";
import { href } from "./route.ts";
import { startScene, type Stage } from "./scene.ts";
import type { Theme } from "./theme.ts";

const MOST = 90;
const WIDE: Stage = { left: 0.46, right: 0.93, water: 0.66, tallest: 0.44 };
const NARROW: Stage = { left: 0.08, right: 0.92, water: 0.44, tallest: 0.32 };
/** The landing page has more text below the water. */
const NARROW_LANDING: Stage = { ...NARROW, water: 0.36, tallest: 0.27 };
const isNarrow = (): boolean => matchMedia("(max-width: 60rem)").matches;

/** The picture on the overview: every pillar in the lake is a file of the scanned project. */
export function Lake({ report, theme, landing = false }: { report: Report; theme: Theme; landing?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const narrow = landing ? NARROW_LANDING : NARROW;
  const [stage, setStage] = useState<Stage>(() => (isNarrow() ? narrow : WIDE));
  const [hovered, setHovered] = useState<number | null>(null);

  const files = useMemo(() => {
    const worst = new Map<string, Severity>();
    for (const finding of report.findings) {
      const known = worst.get(finding.path);
      if (!known || SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf(known)) worst.set(finding.path, finding.severity);
    }
    const all = report.inventory.filter((file) => !file.isDirectory).map((file, order) => ({ path: file.path, bytes: file.size, severity: worst.get(file.path) ?? null, order }));
    // A large project shows the files with findings first, then the largest ones.
    const rank = (severity: Severity | null): number => (severity ? SEVERITIES.indexOf(severity) : SEVERITIES.length);
    const chosen = all.length > MOST ? all.sort((a, b) => rank(a.severity) - rank(b.severity) || b.bytes - a.bytes).slice(0, MOST).sort((a, b) => a.order - b.order) : all;
    const largest = Math.log(Math.max(2, ...chosen.map((file) => file.bytes + 1)));
    return chosen.map((file) => ({ ...file, size: Math.log(file.bytes + 1) / largest }));
  }, [report]);
  const total = report.inventory.filter((file) => !file.isDirectory).length;

  useEffect(() => {
    const query = matchMedia("(max-width: 60rem)");
    const update = (): void => { setStage(query.matches ? narrow : WIDE); };
    query.addEventListener("change", update);
    return () => { query.removeEventListener("change", update); };
  }, [narrow]);
  useEffect(() => {
    if (!canvas.current) return undefined;
    return startScene(canvas.current, { theme, status: report.status, pillars: files, stage: () => stage });
  }, [theme, report.status, files, stage]);

  const slot = ((stage.right - stage.left) * 100) / Math.max(files.length, 1);
  // The label grows towards the middle of the picture, so long paths stay inside it.
  const start = stage.left * 100 + slot * (hovered ?? 0);
  const side = start < 50 ? { left: `${start}%` } : { right: `${100 - start - slot}%` };
  const file = hovered === null ? undefined : files[hovered];
  const withFindings = files.filter((entry) => entry.severity !== null).length;
  return (
    <>
      <canvas ref={canvas} className="lake" role="img" aria-label={`A lake with one pillar for each of ${plural(files.length, "file")}. ${withFindings} of them have findings.`} />
      {/* A shortcut for the mouse. The same files are listed below and on the Findings page. */}
      <div aria-hidden="true" className="pillars">
        {files.map((entry, index) => {
          const height = stage.tallest * 100 * (0.16 + 0.84 * entry.size);
          return (
            <a
              key={entry.order}
              className="pillar"
              tabIndex={-1}
              href={entry.severity ? href("findings", { text: entry.path }) : href("inventory")}
              style={{ left: `${stage.left * 100 + slot * index}%`, width: `${slot}%`, top: `${stage.water * 100 - height}%`, height: `${height}%` }}
              onPointerEnter={() => { setHovered(index); }}
              onPointerLeave={() => { setHovered(null); }}
            >
              <span className="visually-hidden">{entry.path}</span>
            </a>
          );
        })}
        {file && (
          <p className="pillar-label" style={{ ...side, top: `${stage.water * 100 + 2}%` }}>
            <span>{file.path}</span>
            <span className="quiet">{formatBytes(file.bytes)}</span>
            {file.severity ? <span className={`severity ${file.severity}`}><SeverityMark severity={file.severity} />{SEVERITY_LABEL[file.severity]}</span> : <span className="quiet">No findings</span>}
          </p>
        )}
      </div>
      <p className="lake-note">
        Each pillar is a file, taller when it is larger and lit in the color of its most serious finding.
        {total > files.length && ` Showing ${files.length} of ${total} files.`}
      </p>
    </>
  );
}
