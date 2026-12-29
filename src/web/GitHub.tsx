export const REPOSITORY = "https://github.com/AbdelrahmanSotohy/repoready";

/** A plain link. GitHub's own star button would load a script and count visitors. */
export function StarLink({ compact = false }: { compact?: boolean }) {
  return (
    <a className={`button star ${compact ? "compact" : ""}`} href={REPOSITORY} target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 1.2l2.05 4.3 4.7.6-3.45 3.25.88 4.65L8 11.7 3.82 14l.88-4.65L1.25 6.1l4.7-.6z" /></svg>
      <span>Star on GitHub</span>
    </a>
  );
}

/** Closes the online result, when the visitor knows whether RepoReady is useful. */
export function StarBand() {
  return (
    <section className="star-band" aria-labelledby="star-title">
      <div>
        <h2 id="star-title">Was this useful?</h2>
        <p>RepoReady is free and open source. A star helps other people find it.</p>
      </div>
      <div className="actions">
        <StarLink />
        <a className="button" href={`${REPOSITORY}/issues/new/choose`} target="_blank" rel="noopener noreferrer">Report a false alarm</a>
      </div>
    </section>
  );
}
