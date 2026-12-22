import { escapeRegExp } from "./redact.ts";

interface IgnoreRule {
  negated: boolean;
  directoryOnly: boolean;
  pattern: RegExp;
}

function compile(line: string): IgnoreRule | null {
  let text = line.replace(/(?<!\\)\s+$/, "");
  if (text === "" || text.startsWith("#")) return null;
  const negated = text.startsWith("!");
  if (negated) text = text.slice(1);
  text = text.replace(/^\\([#!])/, "$1");
  const directoryOnly = text.endsWith("/");
  if (directoryOnly) text = text.slice(0, -1);
  const anchored = text.includes("/");
  text = text.replace(/^\//, "");
  // Many wildcards in one line can make matching very slow, so such lines are left to real git.
  if (text === "" || (text.match(/\*+/g) ?? []).length > 5) return null;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === "*") {
      const start = i;
      while (text[i + 1] === "*") i++;
      if (i === start) out += "[^/]*";
      else if (text[i + 1] === "/") {
        i++;
        out += "(?:[^/]+/)*";
      } else out += ".*";
    } else if (char === "?") {
      out += "[^/]";
    } else if (char === "[") {
      const end = text.indexOf("]", i + 2);
      if (end === -1) out += "\\[";
      else {
        const body = text.slice(i + 1, end).replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/^!/, "^");
        out += `[${body}]`;
        i = end;
      }
    } else if (char === "\\" && i + 1 < text.length) {
      i++;
      out += escapeRegExp(text.charAt(i));
    } else {
      out += escapeRegExp(char);
    }
  }
  try {
    return { negated, directoryOnly, pattern: new RegExp(`^${anchored ? "" : "(?:.*/)?"}${out}$`) };
  } catch {
    return null;
  }
}

/**
 * Approximates git's ignore rules for folders that are not a repository yet. Real git answers are
 * always preferred when a repository exists.
 */
export class IgnoreMatcher {
  readonly #levels: { folder: string; rules: IgnoreRule[] }[] = [];

  add(folder: string, content: string): void {
    const rules = content.split(/\r?\n/).map(compile).filter((rule) => rule !== null);
    this.#levels.push({ folder, rules });
  }

  get empty(): boolean {
    return this.#levels.length === 0;
  }

  /** Checks one path. Callers walk top-down, so a parent that is ignored was already pruned. */
  ignores(path: string, isDirectory: boolean): boolean {
    let ignored = false;
    for (const { folder, rules } of this.#levels) {
      if (folder !== "" && !path.startsWith(`${folder}/`)) continue;
      const relative = folder === "" ? path : path.slice(folder.length + 1);
      for (const rule of rules) {
        if (rule.directoryOnly && !isDirectory) continue;
        if (rule.pattern.test(relative)) ignored = !rule.negated;
      }
    }
    return ignored;
  }

  /** Checks a file and each of its parent folders. */
  ignoresFile(path: string): boolean {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      if (this.ignores(parts.slice(0, i).join("/"), true)) return true;
    }
    return this.ignores(path, false);
  }
}
