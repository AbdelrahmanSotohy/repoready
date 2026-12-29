import { skippedFolder } from "./rules/files.ts";
import { basename } from "./text.ts";
import { ScanProblem, type Config, type OpenProject, type SkippedEntry, type SourceFile } from "./types.ts";

/** Fixed safety limits, applied before anything is decompressed. */
export const ZIP_LIMITS = {
  maxArchiveBytes: 2 * 1024 * 1024 * 1024,
  maxDirectoryBytes: 64 * 1024 * 1024,
  /** Highest allowed ratio of unpacked to packed size, for entries above `ratioFloor`. */
  maxRatio: 200,
  ratioFloor: 1024 * 1024,
} as const;

/**
 * What the reader needs from its surroundings. Node reads a file or bytes in memory, the browser
 * reads a file that the person chose. Everything else, including every limit, is shared.
 */
export interface Archive {
  size: number;
  /** Returns fewer bytes when the archive ends early. */
  read: (position: number, length: number) => Promise<Uint8Array>;
  /**
   * Unpacks raw deflate data. It must fail when there is more output than `limit`. With `head`,
   * only about that many bytes from the start are needed and `limit` does not apply.
   */
  inflate: (position: number, packed: number, limit: number, head?: number) => Promise<Uint8Array>;
  crc32: (bytes: Uint8Array) => number;
  close: () => Promise<void>;
}

interface Entry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
  symlink: boolean;
}

/** Returns a clean relative path, or null when extracting the entry could write outside its folder. */
export function safeEntryName(name: string): string | null {
  if (name === "" || name.includes("\0") || name.startsWith("/") || /^[A-Za-z]:/.test(name)) return null;
  // Some old Windows tools write backslashes, which other tools treat as folder separators.
  const parts = name.replace(/\\/g, "/").split("/").filter((part) => part !== "" && part !== ".");
  if (name.startsWith("\\") || parts.length === 0 || parts.includes("..") || parts.some((part) => /^[A-Za-z]:/.test(part))) return null;
  return parts.join("/");
}

async function readAt(archive: Archive, position: number, length: number): Promise<Uint8Array> {
  const bytes = await archive.read(position, length);
  if (bytes.length !== length) throw new ScanProblem("The zip file is truncated.");
  return bytes;
}

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function readDirectory(archive: Archive, size: number, maxEntries: number): Promise<{ entries: Entry[]; total: number }> {
  if (size < 22) throw new ScanProblem("The file is not a zip archive.");
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = view(await readAt(archive, size - tailLength, tailLength));
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50 && i + 22 + tail.getUint16(i + 20, true) === tail.byteLength) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new ScanProblem("The file is not a zip archive.");
  const total = tail.getUint16(end + 10, true);
  const length = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (total === 0xffff || length === 0xffffffff || start === 0xffffffff) throw new ScanProblem("ZIP64 archives are not supported. Extract the project and scan the folder instead.");
  if (length > ZIP_LIMITS.maxDirectoryBytes || start + length > size) throw new ScanProblem("The zip directory is damaged or too large.");
  const bytes = await readAt(archive, start, length);
  const directory = view(bytes);
  const decoder = new TextDecoder();
  const entries: Entry[] = [];
  let at = 0;
  for (let i = 0; i < total && entries.length < maxEntries; i++) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== 0x02014b50) throw new ScanProblem("The zip directory is damaged.");
    const nameLength = directory.getUint16(at + 28, true);
    const next = at + 46 + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
    if (next > directory.byteLength) throw new ScanProblem("The zip directory is damaged.");
    const madeBy = directory.getUint8(at + 5);
    const mode = directory.getUint32(at + 38, true) >>> 16;
    entries.push({
      name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      flags: directory.getUint16(at + 8, true),
      method: directory.getUint16(at + 10, true),
      crc: directory.getUint32(at + 16, true),
      packed: directory.getUint32(at + 20, true),
      size: directory.getUint32(at + 24, true),
      offset: directory.getUint32(at + 42, true),
      symlink: madeBy === 3 && (mode & 0o170000) === 0o120000,
    });
    at = next;
  }
  return { entries, total };
}

async function readEntry(archive: Archive, entry: Entry, head?: number): Promise<Uint8Array> {
  const local = view(await readAt(archive, entry.offset, 30));
  if (local.getUint32(0, true) !== 0x04034b50) throw new ScanProblem("An archive entry is damaged.", "unreadable");
  const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
  if (start + entry.packed > archive.size) throw new ScanProblem("An archive entry is damaged.", "unreadable");
  if (head !== undefined) {
    if (entry.method === 0) return readAt(archive, start, Math.min(head, entry.packed));
    return (await archive.inflate(start, entry.packed, entry.size, head)).subarray(0, head);
  }
  // The output may never exceed the size that was checked against the limits.
  const bytes = entry.method === 0 ? await readAt(archive, start, entry.packed) : await archive.inflate(start, entry.packed, entry.size);
  if (bytes.length !== entry.size || archive.crc32(bytes) !== entry.crc) throw new ScanProblem("An archive entry is damaged.", "unreadable");
  return bytes;
}

/** Reads a zip one entry at a time. Nothing is extracted to disk. */
export async function openArchive(name: string, archive: Archive, config: Config): Promise<OpenProject> {
  try {
    const { size } = archive;
    if (size > ZIP_LIMITS.maxArchiveBytes) throw new ScanProblem("The zip file is larger than 2 GB. Extract it and scan the folder instead.");
    const { entries, total } = await readDirectory(archive, size, config.limits.maxFiles);
    const files: SourceFile[] = [];
    const skipped: SkippedEntry[] = [];
    if (total > entries.length) skipped.push({ path: "(remaining entries)", reason: "limit-reached", isDirectory: false });

    const named: { path: string; entry: Entry }[] = [];
    const seen = new Set<string>();
    let unsafe = 0;
    for (const entry of entries) {
      const directory = /[\\/]$/.test(entry.name);
      const name = safeEntryName(entry.name);
      if (name === null || (!directory && seen.has(name))) {
        // The original name is not repeated because it can contain an absolute path.
        skipped.push({ path: `(unsafe entry ${++unsafe})`, reason: "unsafe-archive-entry", isDirectory: false, size: entry.size });
        continue;
      }
      if (directory) continue;
      seen.add(name);
      named.push({ path: name, entry });
    }
    // Zips made by GitHub, Windows and macOS usually wrap everything in one folder.
    const first = named[0]?.path.split("/")[0];
    const relevant = named.filter(({ path: name }) => !name.startsWith("__MACOSX/"));
    const wrapped = first !== undefined && skippedFolder(first) === null && relevant.length > 0 && relevant.every(({ path: name }) => name.startsWith(`${first}/`));
    const strip = (name: string): string => (wrapped && name.startsWith(`${first}/`) ? name.slice(first.length + 1) : name);

    const folders = new Map<string, SkippedEntry>();
    let declared = 0;
    for (const { path: original, entry } of named) {
      const name = strip(original);
      const parts = name.split("/");
      const index = parts.slice(0, -1).findIndex((part) => skippedFolder(part) !== null || config.excludeFolders.includes(part));
      if (index !== -1) {
        const folder = parts.slice(0, index + 1).join("/");
        if (!folders.has(folder)) folders.set(folder, { path: folder, reason: skippedFolder(parts[index] ?? "") ?? "excluded-by-config", isDirectory: true, git: "unknown" });
        continue;
      }
      const skip = (reason: SkippedEntry["reason"]): void => { skipped.push({ path: name, reason, isDirectory: false, size: entry.size, git: "unknown" }); };
      if (entry.symlink) skip("symlink");
      else if ((entry.flags & 0x41) !== 0) skip("encrypted-archive-entry");
      else if (entry.method !== 0 && entry.method !== 8) skip("unreadable");
      else if (entry.size === 0xffffffff || entry.packed === 0xffffffff) skip("limit-reached");
      else if (entry.size > ZIP_LIMITS.ratioFloor && entry.size > entry.packed * ZIP_LIMITS.maxRatio) skip("limit-reached");
      else if (declared + entry.size > config.limits.maxTotalBytes) skip("limit-reached");
      else {
        declared += entry.size;
        files.push({ path: name, size: entry.size, git: "unknown", staged: false, load: (head) => readEntry(archive, entry, head) });
      }
    }
    skipped.push(...folders.values());
    return {
      source: {
        name: basename(name.replace(/\\/g, "/")).replace(/\.zip$/i, "") || "archive",
        kind: "zip",
        files,
        skipped,
        git: { mode: "none", gitAvailable: true, note: "This is a zip archive, so every file in it is treated as if it would be published. Git history was not scanned." },
      },
      close: () => archive.close(),
    };
  } catch (error) {
    await archive.close();
    if (error instanceof ScanProblem) throw error;
    throw new ScanProblem("The zip file could not be read.");
  }
}
