import { CATEGORY_LABEL } from "../../core/report/labels.ts";
import { RULES } from "../../core/rules/registry.ts";
import { CATEGORIES, type Category, type Report } from "../../core/types.ts";
import { StarBand } from "../GitHub.tsx";
import { Lake } from "../Lake.tsx";
import { OpenZip } from "../OpenZip.tsx";
import { CopyButton, Evidence } from "../parts.tsx";
import type { Theme } from "../theme.ts";

const COMMAND = "npx --yes github:AbdelrahmanSotohy/repoready serve . --open";
const LOOKS_FOR: Record<Category, string> = {
  security: "API keys, tokens, private keys, database addresses with passwords and Wi-Fi passwords in sketches.",
  privacy: "Emails, phone numbers, ID numbers, paths with your username and GPS positions in photos.",
  documentation: "A missing README section or license, broken links and images that do not exist.",
  hygiene: "Junk files, build folders, very large files, missing lockfiles and gaps in .gitignore.",
};

/** First page of the online version. The lake behind the title shows the example project. */
export function Landing({ report, theme, busy, progress, onFile, onExample }: { report: Report; theme: Theme; busy: boolean; progress: string | null; onFile: (file: File) => void; onExample: () => void }) {
  return (
    <>
      <section className="verdict landing" aria-labelledby="landing-title">
        <Lake report={report} theme={theme} landing />
        <div className="verdict-words">
          <h1 id="landing-title" className="verdict-title">Know what you are publishing</h1>
          <p className="verdict-text">Before a project goes public on GitHub, RepoReady checks it for leaked keys, personal data and missing docs.</p>
          <div className="actions">
            <OpenZip primary label={busy ? (progress ?? "Checking") : "Choose a zip"} busy={busy} onFile={onFile} />
            <button type="button" className="button" onClick={onExample} disabled={busy}>See an example</button>
          </div>
          <p className="start-note">Or drop a zip or a whole folder anywhere on this page. Your files stay in this browser.</p>
        </div>
      </section>
      <div className="page">
        <section aria-labelledby="looks-title">
          <div className="section-head"><h2 id="looks-title">{RULES.length} checks in four groups</h2></div>
          <ul className="scores">
            {CATEGORIES.map((category) => (
              <li key={category}>
                <h3 className="score-name">{CATEGORY_LABEL[category]}</h3>
                <span className="score-value">{RULES.filter((rule) => rule.category === category).length}</span>
                <p className="quiet">{LOOKS_FOR[category]}</p>
              </li>
            ))}
          </ul>
        </section>
        <div className="columns">
          <section aria-labelledby="hidden-title">
            <h2 id="hidden-title">Reports never repeat a secret</h2>
            <p>You see the file, the line and what kind of value it is. The value itself stays hidden, so a report cannot leak it again.</p>
            <p className="sample"><span className="quiet">server/.env:3</span><Evidence text="API_KEY = ‹value · 40 chars›" /></p>
          </section>
          <section aria-labelledby="private-title">
            <h2 id="private-title">Nothing is uploaded</h2>
            <p>The checks run inside this page. There is no server to send files to, no account and no analytics, and the page blocks its own connections. You can turn off your internet and it still works.</p>
          </section>
        </div>
        <section aria-labelledby="run-title">
          <h2 id="run-title">Better on your computer</h2>
          <p className="lead">Run it in the folder of a git project and it also asks git which files would be published. It can stop a CI build too. You need Node.js 22.13 or newer, and the first run takes a minute or two.</p>
          <div className="command"><code>{COMMAND}</code><CopyButton text={COMMAND} label="Copy" /></div>
        </section>
      </div>
      <StarBand />
    </>
  );
}
