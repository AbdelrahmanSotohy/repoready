import { escapeRegExp } from "./redact.ts";

/**
 * Small glob dialect: `*` matches within one path segment, `**` matches across segments and `?`
 * matches one character. Runs of stars are collapsed so a pattern cannot cause heavy backtracking.
 */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  const text = glob.replace(/\*{3,}/g, "**").replace(/(?:\*\*\/){2,}/g, "**/");
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === "*") {
      if (text[i + 1] === "*") {
        i++;
        if (text[i + 1] === "/") {
          i++;
          out += "(?:[^/]+/)*";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (char === "?") {
      out += "[^/]";
    } else {
      out += escapeRegExp(char);
    }
  }
  return new RegExp(`^${out}$`, "u");
}
