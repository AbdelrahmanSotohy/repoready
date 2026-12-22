import { useState } from "react";
import { GIT_LABEL, REASON_LABEL } from "../../core/report/labels.ts";
import { formatBytes, plural } from "../../core/text.ts";
import type { InventoryFile, Report } from "../../core/types.ts";
import { Empty } from "../parts.tsx";
import { replaceParams } from "../route.ts";

const PAGE_SIZE = 200;
const LARGE = 1024 * 1024;
const GROUPS: { id: string; label: string; test: (file: InventoryFile) => boolean }[] = [
  { id: "", label: "All", test: () => true },
  { id: "tracked", label: "Tracked", test: (file) => file.git === "tracked" },
  { id: "staged", label: "Staged", test: (file) => file.staged },
  { id: "untracked", label: "Untracked", test: (file) => file.git === "untracked" },
  { id: "ignored", label: "Ignored", test: (file) => file.git === "ignored" },
  { id: "large", label: "Over 1 MB", test: (file) => file.size >= LARGE },
  { id: "skipped", label: "Not read", test: (file) => file.scan === "skipped" },
];

export function Inventory({ report, params }: { report: Report; params: URLSearchParams }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const active = GROUPS.find((group) => group.id === (params.get("group") ?? "")) ?? GROUPS[0];
  const files = report.inventory.filter((file) => active?.test(file));
  if (active?.id === "large") files.sort((a, b) => b.size - a.size);
  return (
    <>
      <h1>Inventory</h1>
      <p className="lead">{report.git.note}</p>
      <fieldset className="segments">
        <legend className="visually-hidden">Show files</legend>
        {GROUPS.map((group) => (
          <label key={group.id}>
            <input type="radio" name="group" checked={group.id === active?.id} onChange={() => { setLimit(PAGE_SIZE); replaceParams("inventory", { group: group.id }); }} />
            <span>{group.label} <b>{report.inventory.filter(group.test).length}</b></span>
          </label>
        ))}
      </fieldset>
      {files.length === 0 ? (
        <Empty title="No files in this group" />
      ) : (
        <table className="files">
          <thead><tr><th scope="col">Path</th><th scope="col">Git</th><th scope="col">Checked</th><th scope="col" className="number">Size</th></tr></thead>
          <tbody>
            {files.slice(0, limit).map((file, index) => (
              <tr key={`${file.path}-${index}`}>
                <td className="path">{file.path}{file.isDirectory ? "/" : ""}</td>
                <td>{GIT_LABEL[file.git]}{file.staged && ", staged"}</td>
                <td>{file.reason ? REASON_LABEL[file.reason] : file.scan === "scanned" ? "Read as text" : "Image metadata"}</td>
                <td className="number">{file.isDirectory ? "" : formatBytes(file.size)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {files.length > limit && <button type="button" className="button" onClick={() => { setLimit(limit + PAGE_SIZE * 5); }}>Show more of {files.length} files</button>}

      <h2>Dependencies</h2>
      {report.dependencies.length === 0 ? (
        <p className="quiet">No package.json, requirements.txt, pyproject.toml or platformio.ini found.</p>
      ) : (
        report.dependencies.map((manifest) => (
          <details key={manifest.path} className="manifest">
            <summary>
              <span className="path">{manifest.path}</span> {plural(manifest.dependencies.length, "dependency", "dependencies")},{" "}
              {manifest.lockfile === null ? "no lockfile expected" : manifest.lockfile === false ? "lockfile missing" : `lockfile ${manifest.lockfile}`}
            </summary>
            {manifest.dependencies.length > 0 && (
              <table>
                <thead><tr><th scope="col">Name</th><th scope="col">Version</th><th scope="col">Group</th></tr></thead>
                <tbody>
                  {manifest.dependencies.map((entry, index) => (
                    <tr key={index}><td className="path">{entry.name}</td><td className="path">{entry.version}</td><td>{entry.group}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>
        ))
      )}
    </>
  );
}
