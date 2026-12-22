/**
 * Central redaction. Every detector registers the raw text it matched here, and every free-text
 * field of a report passes through `clean` before it leaves the engine. Evidence is built from
 * labels and lengths, so this is a second barrier, not the only one.
 */

const OPEN = "‹";
const CLOSE = "›";

export function mask(label: string, raw?: string): string {
  return raw === undefined ? `${OPEN}${label}${CLOSE}` : `${OPEN}${label} · ${raw.length} chars${CLOSE}`;
}

/** Splits evidence into plain and masked parts so a UI can draw the masked parts differently. */
export function splitEvidence(evidence: string): { text: string; masked: boolean }[] {
  return evidence
    .split(/(‹[^‹›]*›)/)
    .filter((part) => part !== "")
    .map((part) =>
      part.startsWith(OPEN) && part.endsWith(CLOSE)
        ? { text: part.slice(1, -1), masked: true }
        : { text: part, masked: false },
    );
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** Matches a literal string regardless of case, slash direction, escaped slashes or URL-encoded spaces. */
export function literalPattern(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const char = value.charAt(i);
    if (char === "\\" || char === "/") {
      while (value[i + 1] === "\\" || value[i + 1] === "/") i++;
      out += "[\\\\/]{1,4}";
    } else if (/\s/.test(char)) {
      while (/\s/.test(value[i + 1] ?? "")) i++;
      out += "(?:\\s|%20|\\+){1,4}";
    } else if (char === "@") {
      out += "(?:@|%40)";
    } else {
      out += escapeRegExp(char);
    }
  }
  return out;
}

/** Control characters and bidirectional overrides could rewrite a terminal line or disguise a filename. */
export function stripControl(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "\uFFFD");
}

const MIN_LENGTH = 3;
/** These can be short, common words, so they are only replaced as whole words. */
const WHOLE_WORD_LABELS = new Set(["account name", "user", "host", "network name", "password"]);
const CHUNK = 400;

export class Redactor {
  readonly #values = new Map<string, string>();
  #compiled: { pattern: RegExp; labels: Map<string, string> }[] | null = null;

  /** Registers a raw value. The label replaces it wherever it would otherwise appear. */
  add(raw: string, label: string): void {
    const value = raw.trim();
    if (value.length < MIN_LENGTH || this.#values.has(value)) return;
    this.#values.set(value, label);
    this.#compiled = null;
  }

  get size(): number {
    return this.#values.size;
  }

  #compile(): { pattern: RegExp; labels: Map<string, string> }[] {
    if (this.#compiled) return this.#compiled;
    const entries = [...this.#values].sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1));
    const compiled = [];
    for (let i = 0; i < entries.length; i += CHUNK) {
      const labels = new Map<string, string>();
      const parts = entries.slice(i, i + CHUNK).map(([value, label], index) => {
        labels.set(`v${index}`, label);
        const body = literalPattern(value);
        return `(?<v${index}>${WHOLE_WORD_LABELS.has(label) ? `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])` : body})`;
      });
      compiled.push({ pattern: new RegExp(parts.join("|"), "giu"), labels });
    }
    this.#compiled = compiled;
    return compiled;
  }

  /** Cleans text line by line. Used before anything is derived from file content. */
  cleanLines(text: string): string {
    return text.split(/\r\n|\n|\r/).map((line) => this.clean(line.replaceAll("\t", " "))).join("\n");
  }

  /** Returns the text with every registered value replaced and control characters removed. */
  clean(text: string): string {
    let out = stripControl(text);
    for (const { pattern, labels } of this.#compile()) {
      out = out
        .split(/(‹[^‹›]*›)/)
        .map((part) =>
          part.startsWith(OPEN) && part.endsWith(CLOSE)
            ? part
            : part.replace(pattern, (...args: unknown[]) => {
                const groups = args.at(-1) as Record<string, string | undefined>;
                const hit = Object.keys(groups).find((key) => groups[key] !== undefined);
                return mask(labels.get(hit ?? "") ?? "redacted");
              }),
        )
        .join("");
    }
    return out;
  }
}
