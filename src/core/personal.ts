import { literalPattern, mask } from "./redact.ts";
import { isValidTemplate, templatePattern } from "./template.ts";
import { ScanProblem } from "./types.ts";

export const PERSONAL_FILE = "repoready.personal.json";

/** Pack sections and the fixed label each one gets. Labels come from here, never from the user's file. */
const SECTIONS = {
  usernames: "personal username",
  strings: "personal string",
  emails: "personal email",
  paths: "personal path",
  idFormats: "personal ID format",
  phoneFormats: "personal phone format",
} as const;

type Section = keyof typeof SECTIONS;

export interface PersonalRule {
  label: string;
  /** Raw literal value, or null for a format template. */
  literal: string | null;
  pattern: RegExp;
}

export interface PersonalPack {
  rules: PersonalRule[];
}

/**
 * Parses a personal rule pack. Error messages name the section and position only, because the JSON
 * parser's own messages quote the file content.
 */
export function parsePersonalPack(text: string): PersonalPack {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ScanProblem("The personal rule pack is not valid JSON. Its content is not shown.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new ScanProblem("The personal rule pack must be a JSON object.");
  }
  const rules: PersonalRule[] = [];
  const record = data as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !(key in SECTIONS) && key !== "$schema" && key !== "comment").length;
  if (unknown > 0) {
    throw new ScanProblem(`The personal rule pack has ${unknown} unknown section(s). Allowed sections: ${Object.keys(SECTIONS).join(", ")}.`);
  }
  for (const section of Object.keys(SECTIONS) as Section[]) {
    const values = record[section];
    if (values === undefined) continue;
    if (!Array.isArray(values)) throw new ScanProblem(`Section "${section}" of the personal rule pack must be a list of strings.`);
    for (const [index, value] of values.entries()) {
      const where = `Entry ${index + 1} in section "${section}" of the personal rule pack`;
      if (typeof value !== "string") throw new ScanProblem(`${where} must be a string.`);
      const trimmed = value.trim();
      const label = `${SECTIONS[section]} #${index + 1}`;
      if (section === "idFormats" || section === "phoneFormats") {
        if (!isValidTemplate(trimmed)) {
          throw new ScanProblem(`${where} must be 4 to 64 characters with at least three placeholders (# digit, @ letter, ? either).`);
        }
        rules.push({ label, literal: null, pattern: new RegExp(templatePattern(trimmed), "g") });
      } else {
        if (trimmed.length < 3 || trimmed.length > 300) throw new ScanProblem(`${where} must be 3 to 300 characters long.`);
        rules.push({ label, literal: trimmed, pattern: new RegExp(literalPattern(trimmed), "giu") });
      }
    }
  }
  return { rules };
}

export interface PersonalMatch {
  label: string;
  evidence: string;
  start: number;
  value: string;
}

export function matchPersonal(text: string, pack: PersonalPack): PersonalMatch[] {
  const matches: PersonalMatch[] = [];
  for (const { label, pattern } of pack.rules) {
    for (const match of text.matchAll(pattern)) {
      matches.push({ label, evidence: mask(label), start: match.index, value: match[0] });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}
