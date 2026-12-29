import { useEffect, useRef, useState } from "react";
import { startScene } from "./scene.ts";
import type { Theme } from "./theme.ts";

/** A file picker that looks like a button. The input itself stays in place for the keyboard and screen readers. */
export function OpenZip({ label, primary = false, busy, onFile }: { label: string; primary?: boolean; busy: boolean; onFile: (file: File) => void }) {
  return (
    <label className={`button file ${primary ? "primary" : ""}`}>
      <input
        type="file"
        accept=".zip"
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Choosing the same file twice has to work after it was changed.
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      {label}
    </label>
  );
}

/** Accepts a file that is dropped anywhere on the page and says whether one is being dragged. */
export function useDrop(onFile: ((file: File) => void) | null): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!onFile) return undefined;
    const hasFile = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false;
    const over = (event: DragEvent): void => {
      if (!hasFile(event)) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent): void => { if (event.relatedTarget === null) setDragging(false); };
    const drop = (event: DragEvent): void => {
      if (!hasFile(event)) return;
      event.preventDefault();
      setDragging(false);
      const file = event.dataTransfer?.files[0];
      if (file) onFile(file);
    };
    addEventListener("dragover", over);
    addEventListener("dragleave", leave);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("dragleave", leave);
      removeEventListener("drop", drop);
    };
  }, [onFile]);
  return dragging;
}

const EMPTY = { left: 0.46, right: 0.93, water: 0.66, tallest: 0.44 };

/** Shown when RepoReady was started without a project: the same lake, still empty. */
export function Start({ theme, busy, onFile }: { theme: Theme; busy: boolean; onFile: (file: File) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => (canvas.current ? startScene(canvas.current, { theme, status: "ready", pillars: [], stage: () => EMPTY }) : undefined), [theme]);
  return (
    <section className="verdict start" aria-labelledby="start-title">
      <canvas ref={canvas} className="lake" aria-hidden="true" />
      <div className="verdict-words">
        <h1 id="start-title" className="verdict-title">Open a project</h1>
        <p className="verdict-text">Drop a .zip anywhere on this page, or choose one. RepoReady reads it on this computer and does not change it.</p>
        <OpenZip primary label={busy ? "Checking" : "Choose a zip"} busy={busy} onFile={onFile} />
        <p className="start-note">To check a folder, compress it to a zip first, or give its path when you start RepoReady.</p>
      </div>
    </section>
  );
}
