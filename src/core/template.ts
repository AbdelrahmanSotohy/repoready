import { escapeRegExp } from "./redact.ts";

/**
 * Turns an ID template into a pattern: `#` is a digit, `@` is a letter, `?` is a letter or digit,
 * everything else is literal. Templates replace user-supplied regular expressions so a config file
 * in a scanned project cannot stall the scanner.
 */
export function templatePattern(format: string): string {
  let out = "";
  for (const char of format) {
    if (char === "#") out += "\\d";
    else if (char === "@") out += "[A-Za-z]";
    else if (char === "?") out += "[A-Za-z0-9]";
    else out += escapeRegExp(char);
  }
  return `(?<![A-Za-z0-9])${out}(?![A-Za-z0-9])`;
}

/** A template needs enough fixed structure to be useful. */
export function isValidTemplate(format: string): boolean {
  return format.length >= 4 && format.length <= 64 && (format.match(/[#@?]/g) ?? []).length >= 3;
}
