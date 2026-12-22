import { basename, dirname } from "../text.ts";

export interface ReadmeLink {
  target: string;
  kind: "link" | "image";
  line: number;
}

export interface ReadmeFacts {
  title: string | null;
  description: string | null;
  hasInstall: boolean;
  hasUsage: boolean;
  imageCount: number;
  links: ReadmeLink[];
}

/** Picks the README GitHub would show: .github, then the root, then docs. */
export function findReadme(paths: readonly string[]): string | null {
  const readmes = paths.filter((path) => /^readme(?:\.(?:md|markdown|rst|txt|adoc))?$/i.test(basename(path)));
  for (const folder of [".github", "", "docs"]) {
    const found = readmes.filter((path) => dirname(path) === folder).sort((a, b) => Number(/\.md$/i.test(b)) - Number(/\.md$/i.test(a)) || (a < b ? -1 : 1))[0];
    if (found) return found;
  }
  return null;
}

const INLINE = /(!?)\[((?:[^[\]\\]|\\.|\[[^[\]]{0,300}\]){0,500})\]\(\s{0,5}(?:<([^<>\n]{1,1000})>|([^\s()]{1,1000}(?:\([^\s()]{0,200}\)[^\s()]{0,300})?))(?:\s{1,5}(?:"[^"]{0,300}"|'[^']{0,300}'))?\s{0,5}\)/g;
const REFERENCE = /^ {0,3}\[([^\]]{1,200})\]:\s{1,10}<?([^\s>]{1,1000})>?/;
const HTML_IMAGE = /<(?:img|source)\b[^>]{0,1000}?\s(?:src|srcset)\s{0,5}=\s{0,5}["']([^"'\s]{1,1000})/gi;
const HTML_LINK = /<a\b[^>]{0,1000}?\shref\s{0,5}=\s{0,5}["']([^"']{1,1000})["']/gi;

/** Blanks code so example links are not checked, keeping line numbers intact. */
function withoutCode(lines: string[]): string[] {
  let fence: string | null = null;
  let comment = false;
  return lines.map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
      return "";
    }
    if (marker) {
      fence = marker;
      return "";
    }
    let out = line;
    if (comment) {
      const end = out.indexOf("-->");
      if (end === -1) return "";
      comment = false;
      out = out.slice(end + 3);
    }
    out = out.replace(/<!--.*?-->/g, "");
    const open = out.indexOf("<!--");
    if (open !== -1) {
      comment = true;
      out = out.slice(0, open);
    }
    return out.replace(/(`{1,3})(?!`).{1,500}?\1/g, (code) => " ".repeat(code.length));
  });
}

function plain(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]{0,300}\]\([^)]{0,1000}\)/g, "")
    .replace(/\[([^\]]{0,300})\]\([^)]{0,1000}\)/g, "$1")
    .replace(/<[^>]{0,1000}>/g, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function analyzeReadme(content: string): ReadmeFacts {
  const raw = content.split(/\r\n|\n|\r/);
  const lines = withoutCode(raw.map((line) => line.slice(0, 5000)));
  const links: ReadmeLink[] = [];
  const headings: { text: string; line: number }[] = [];
  let description: string | null = null;
  let title: string | null = null;
  for (const [index, line] of lines.entries()) {
    const number = index + 1;
    const collect = (text: string): void => {
      for (const match of text.matchAll(INLINE)) {
        links.push({ target: match[3] ?? match[4] ?? "", kind: match[1] === "!" ? "image" : "link", line: number });
        // A badge or thumbnail is an image nested inside a link label.
        if (match[2]?.includes("![")) collect(match[2]);
      }
    };
    collect(line);
    const reference = REFERENCE.exec(line);
    if (reference?.[2] && !reference[1]?.startsWith("^")) {
      const used = raw.some((other) => other.includes(`![`) && other.includes(`[${reference[1]}]`));
      links.push({ target: reference[2], kind: used ? "image" : "link", line: number });
    }
    for (const match of line.matchAll(HTML_IMAGE)) links.push({ target: match[1] ?? "", kind: "image", line: number });
    for (const match of line.matchAll(HTML_LINK)) links.push({ target: match[1] ?? "", kind: "link", line: number });

    const heading = /^ {0,3}#{1,6}\s+(.*?)\s*#*$/.exec(line) ?? /<h[1-6][^>]*>(.*?)<\/h[1-6]>/i.exec(line);
    const setext = /^ {0,3}(?:=+|-{3,})\s*$/.test(lines[index + 1] ?? "") && line.trim() !== "" && !line.startsWith("|");
    if (heading || setext) {
      const text = plain(heading?.[1] ?? line);
      headings.push({ text, line: number });
      title ??= text;
      continue;
    }
    if (description === null && !reference && !/^\s*(?:[-*+]\s|\d+[.)]\s|\||=+\s*$|-{3,}\s*$)/.test(line)) {
      const text = plain(line.replace(/^\s*>\s?/, ""));
      if (text.split(" ").length >= 4 && text.length >= 20) description = text;
    }
  }
  const mentions = (pattern: RegExp): boolean => headings.some((heading) => pattern.test(heading.text));
  return {
    title,
    description,
    hasInstall: mentions(/install|setup|set up|getting started|quick ?start|build|requirements|prerequisites/i),
    hasUsage: mentions(/usage|how to use|using|example|quick ?start|getting started|running|run |commands|demo|tutorial/i),
    imageCount: links.filter((link) => link.kind === "image" && !/shields\.io|badge/i.test(link.target)).length,
    links,
  };
}

/** Returns the project-relative part of a link, or null when the link points somewhere else. */
export function relativeTarget(target: string): string | null {
  if (target === "" || target.startsWith("#") || target.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
  const path = target.replace(/[?#].*$/, "");
  if (path === "") return null;
  // GitHub resolves links such as ../../issues against the repository page.
  if (/^(?:\.\.\/){2,}(?:issues|pulls?|releases|wiki|actions|discussions|tree|blob|projects|security|compare|commits?)(?:\/|$)/.test(path)) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
