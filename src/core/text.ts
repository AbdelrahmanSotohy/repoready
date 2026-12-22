/** Decodes text, or returns null when the content is binary. Handles UTF-8 and UTF-16 with a BOM. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 8192).includes(0)) return null;
  return new TextDecoder("utf-8").decode(bytes);
}

export interface TextWindow {
  /** 1-based line number. */
  line: number;
  /** 0-based offset of this window inside its line. */
  offset: number;
  text: string;
}

const WINDOW = 4000;
const OVERLAP = 512;

/** Yields lines, cutting very long ones into overlapping windows so matching time stays bounded. */
export function* textWindows(text: string): Generator<TextWindow> {
  const lines = text.split(/\r\n|\n|\r/);
  for (const [index, line] of lines.entries()) {
    if (line.length <= WINDOW) {
      if (line.trim() !== "") yield { line: index + 1, offset: 0, text: line };
      continue;
    }
    for (let start = 0; start < line.length; start += WINDOW - OVERLAP) {
      yield { line: index + 1, offset: start, text: line.slice(start, start + WINDOW) };
      if (start + WINDOW >= line.length) break;
    }
  }
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function extension(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function dirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** Resolves a relative link against a folder. Returns null when it leaves the project. */
export function resolveRelative(folder: string, link: string): string | null {
  const parts = link.startsWith("/") || folder === "" ? [] : folder.split("/");
  for (const part of link.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
