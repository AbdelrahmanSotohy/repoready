import { IgnoreMatcher } from "../core/gitignore.ts";
import { auditProject } from "../core/project.ts";
import { skippedFolder } from "../core/rules/files.ts";
import { compareText } from "../core/text.ts";
import { ScanProblem, type Config, type GitState, type ProjectSource, type Report, type SkippedEntry, type SourceFile } from "../core/types.ts";
import { openArchive, type Archive } from "../core/zip.ts";

// Checks a zip or folder inside the browser. This module has no way to send anything anywhere.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 255] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const channel = typeof window === "undefined" ? null : new MessageChannel();
let lastPause = 0;
/** Lets the page draw during a long scan. Timers would slow down when the tab is in the background. */
async function breathe(): Promise<void> {
  if (!channel || performance.now() - lastPause < 100) return;
  await new Promise((resolve) => {
    channel.port1.onmessage = resolve;
    channel.port2.postMessage(null);
  });
  lastPause = performance.now();
}

async function unpack(packed: Blob | Uint8Array<ArrayBuffer>, limit: number, head?: number): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate-raw");
  const reader = stream.readable.getReader();
  // Failures while writing also reach the reader below.
  if (packed instanceof Blob) packed.stream().pipeTo(stream.writable).catch(() => undefined);
  else {
    const writer = stream.writable.getWriter();
    writer.write(packed).catch(() => undefined);
    writer.close().catch(() => undefined);
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (head === undefined || size < head) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (head === undefined && size > limit) throw new Error("larger than declared");
      parts.push(value);
    }
  } catch {
    throw new ScanProblem("An archive entry could not be unpacked.", "unreadable");
  } finally {
    // Stops the unpacking when only the beginning was needed or the limit was passed.
    reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

const bytesOf = async (blob: Blob): Promise<Uint8Array<ArrayBuffer>> => {
  await breathe();
  try {
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    throw new ScanProblem("The file could not be read. Check that it still exists and is not open in another program.", "unreadable");
  }
};

const BLOCK = 4 * 1024 * 1024;
const SMALL = 512 * 1024;

/**
 * Reads only the parts of the file that are needed, so a large zip does not have to fit in memory.
 * Every read of a chosen file costs the browser about a millisecond, so small entries are taken
 * from a block that is kept. Entries usually follow each other in the archive.
 */
export function browserArchive(file: Blob): Archive {
  let block: { start: number; bytes: Uint8Array<ArrayBuffer> } | null = null;
  const read = async (position: number, length: number): Promise<Uint8Array<ArrayBuffer>> => {
    if (length > SMALL) return bytesOf(file.slice(position, position + length));
    if (!block || position < block.start || position + length > block.start + block.bytes.length) {
      block = { start: position, bytes: await bytesOf(file.slice(position, position + BLOCK)) };
    } else await breathe();
    return block.bytes.subarray(position - block.start, position - block.start + length);
  };
  return {
    size: file.size,
    read,
    inflate: async (position, packed, limit, head) => unpack(packed > SMALL ? file.slice(position, position + packed) : await read(position, packed), limit, head),
    crc32,
    close: () => Promise.resolve(),
  };
}

const toFile = (entry: FileSystemFileEntry): Promise<File> => new Promise((resolve, reject) => { entry.file(resolve, reject); });

/** The browser hands out the content of a folder in portions of about 100 entries. */
async function listFolder(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const entries: FileSystemEntry[] = [];
  for (;;) {
    const portion = await new Promise<FileSystemEntry[]>((resolve, reject) => { reader.readEntries(resolve, reject); });
    if (portion.length === 0) return entries.sort((a, b) => compareText(a.name, b.name));
    entries.push(...portion);
  }
}

/** Lists a dropped folder. Ignored files are predicted from .gitignore, because a page cannot ask git. */
export async function openDropped(root: FileSystemDirectoryEntry, config: Config): Promise<ProjectSource> {
  const matcher = new IgnoreMatcher();
  const files: SourceFile[] = [];
  const skipped: SkippedEntry[] = [];
  const excluded = new Set(config.excludeFolders.map((name) => name.toLowerCase()));
  const pending: { folder: FileSystemDirectoryEntry; relative: string }[] = [{ folder: root, relative: "" }];
  let full = false;
  while (pending.length > 0 && !full) {
    const { folder, relative } = pending.pop() as (typeof pending)[number];
    let entries: FileSystemEntry[];
    try {
      entries = await listFolder(folder);
    } catch {
      if (relative === "") throw new ScanProblem("The folder cannot be read.");
      skipped.push({ path: relative, reason: "unreadable", isDirectory: true, git: "unknown" });
      continue;
    }
    const rules = entries.find((entry) => entry.name === ".gitignore" && entry.isFile);
    if (rules) {
      try {
        const file = await toFile(rules as FileSystemFileEntry);
        if (file.size <= 1024 * 1024) matcher.add(relative, new TextDecoder().decode(await bytesOf(file)));
      } catch {
        // The file itself is reported as unreadable below.
      }
    }
    const folders: typeof pending = [];
    const listed: Promise<SourceFile | SkippedEntry>[] = [];
    for (const entry of entries) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (files.length + skipped.length + listed.length >= config.limits.maxFiles) {
        skipped.push({ path, reason: "limit-reached", isDirectory: entry.isDirectory, git: "unknown" });
        full = true;
        break;
      }
      const git: GitState = matcher.ignores(path, entry.isDirectory) ? "ignored" : "unknown";
      if (entry.isDirectory) {
        const reason = skippedFolder(entry.name) ?? (excluded.has(entry.name.toLowerCase()) ? ("excluded-by-config" as const) : null);
        if (reason) skipped.push({ path, reason, isDirectory: true, git: reason === "git-internals" ? "ignored" : git });
        else if (git === "ignored") skipped.push({ path, reason: "git-ignored", isDirectory: true, git });
        else folders.push({ folder: entry as FileSystemDirectoryEntry, relative: path });
      } else if (entry.name === ".git") {
        skipped.push({ path, reason: "git-internals", isDirectory: false, git: "ignored" });
      } else {
        listed.push(toFile(entry as FileSystemFileEntry).then(
          (file) => ({ path, size: file.size, git, staged: false, load: (head?: number) => bytesOf(head === undefined ? file : file.slice(0, head)) }),
          () => ({ path, reason: "unreadable" as const, isDirectory: false, git }),
        ));
      }
    }
    for (const item of await Promise.all(listed)) {
      if ("load" in item) files.push(item);
      else skipped.push(item);
    }
    pending.push(...folders.reverse());
  }
  const note = matcher.empty
    ? "This folder has no .gitignore, so every file is treated as if it would be published. Git history was not scanned."
    : "A web page cannot ask git, so ignored files were predicted from the .gitignore files. Git history was not scanned.";
  return { name: root.name || "project", kind: "folder", files, skipped, git: { mode: matcher.empty ? "none" : "gitignore-only", gitAvailable: false, note } };
}

export type Dropped = File | FileSystemDirectoryEntry;

export function auditDropped(item: Dropped, onProgress?: (done: number, total: number) => void): Promise<Report> {
  if (item instanceof File && !/\.zip$/i.test(item.name)) throw new ScanProblem("Drop a .zip file or a whole folder. Single files are not checked.");
  return auditProject({
    open: async (config) =>
      item instanceof File ? openArchive(item.name, browserArchive(item), config)
      : { source: await openDropped(item, config), close: () => Promise.resolve() },
    generatedAt: new Date().toISOString(),
    ...(onProgress ? { onProgress } : {}),
  });
}
