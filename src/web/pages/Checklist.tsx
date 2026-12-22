import type { ChecklistItem, Report } from "../../core/types.ts";
import { CopyButton } from "../parts.tsx";

const STATE: Record<ChecklistItem["state"], { label: string; icon: string }> = {
  done: { label: "Done", icon: "M3 8.5 6.5 12 13 4.5" },
  missing: { label: "To do", icon: "M4 4l8 8M12 4l-8 8" },
  review: { label: "Review", icon: "M8 3v6M8 12v1" },
};

export function PublishChecklist({ report }: { report: Report }) {
  const { items, suggestedDescription, suggestedTopics } = report.checklist;
  const done = items.filter((item) => item.state === "done").length;
  return (
    <>
      <h1>Publish checklist</h1>
      <p className="lead">{done} of {items.length} done</p>
      <ul className="checklist">
        {items.map((item) => (
          <li key={item.id} className={item.state}>
            <svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d={STATE[item.state].icon} /></svg>
            <span className="check-state">{STATE[item.state].label}</span>
            <span className="check-label">{item.label}</span>
            <span className="check-detail">{item.detail}</span>
          </li>
        ))}
      </ul>
      <h2>For the GitHub “About” box</h2>
      <div className="suggestion">
        <h3>Description</h3>
        <p>{suggestedDescription}</p>
        <CopyButton text={suggestedDescription} label="Copy description" />
      </div>
      <div className="suggestion">
        <h3>Topics</h3>
        {suggestedTopics.length === 0 ? (
          <p className="quiet">No suggestion. The languages in this project were not recognized.</p>
        ) : (
          <>
            <ul className="topics">{suggestedTopics.map((topic) => <li key={topic}>{topic}</li>)}</ul>
            <CopyButton text={suggestedTopics.join(" ")} label="Copy topics" />
          </>
        )}
      </div>
    </>
  );
}
