import { open } from "node:fs/promises";
import path from "node:path";
import { crc32, inflateRaw, constants as zlib } from "node:zlib";
import { skippedFolder } from "../core/rules/files.ts";
import { ScanProblem, type Config, type ProjectSource, type SkippedEntry, type SourceFile } from "../core/types.ts";

/** Fixed safety limits, applied before anything is decompressed. */
export const ZIP_LIMITS = {
  maxArchiveBytes: 2 * 1024 * 1024 * 1024,
  maxDirectoryBytes: 64 * 1024 * 1024,
  /** Highest allowed ratio of unpacked to packed size, for entries above `ratioFloor`. */
  maxRatio: 200,
  ratioFloor: 1024 * 1024,
} as const;

/** A zip that is already in memory, such as one dropped on the dashboard. */
export interface ZipBytes {
  name: string;
  bytes: Uint8Array;
}

/** The part of a file handle that the reader needs, so that bytes in memory work the same way. */
interface Archive {
  read: (buffer: Uint8Array, offset: number, length: number, position: number) => Promise<{ bytesRead: number }>;
  stat: () => Promise<{ size: number }>;
  close: () => Promise<void>;
}

function inMemory(bytes: Uint8Array): Archive {
  return {
    read: (buffer, offset, length, position) => {
      const part = bytes.subarray(position, position + length);
      buffer.set(part, offset);
      return Promise.resolve({ bytesRead: part.length });
    },
    stat: () => Promise.resolve({ size: bytes.length }),
    close: () => Promise.resolve(),
  };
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

async function readAt(handle: Archive, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(buffer, done, length - done, position + done);
    if (bytesRead === 0) throw new ScanProblem("The zip file is truncated.");
    done += bytesRead;
  }
  return buffer;
}

async function readDirectory(handle: Archive, size: number, maxEntries: number): Promise<{ entries: Entry[]; total: number }> {
  if (size < 22) throw new ScanProblem("The file is not a zip archive.");
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = await readAt(handle, size - tailLength, tailLength);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new ScanProblem("The file is not a zip archive.");
  const total = tail.readUInt16LE(end + 10);
  const length = tail.readUInt32LE(end + 12);
  const start = tail.readUInt32LE(end + 16);
  if (total === 0xffff || length === 0xffffffff || start === 0xffffffff) throw new ScanProblem("ZIP64 archives are not supported. Extract the project and scan the folder instead.");
  if (length > ZIP_LIMITS.maxDirectoryBytes || start + length > size) throw new ScanProblem("The zip directory is damaged or too large.");
  const directory = await readAt(handle, start, length);
  const entries: Entry[] = [];
  let at = 0;
  for (let i = 0; i < total && entries.length < maxEntries; i++) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== 0x02014b50) throw new ScanProblem("The zip directory is damaged.");
    const nameLength = directory.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
    if (next > directory.length) throw new ScanProblem("The zip directory is damaged.");
    const madeBy = directory.readUInt8(at + 5);
    const mode = directory.readUInt32LE(at + 38) >>> 16;
    entries.push({
      name: directory.toString("utf8", at + 46, at + 46 + nameLength),
      flags: directory.readUInt16LE(at + 8),
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      packed: directory.readUInt32LE(at + 20),
      size: directory.readUInt32LE(at + 24),
      offset: directory.readUInt32LE(at + 42),
      symlink: madeBy === 3 && (mode & 0o170000) === 0o120000,
    });
    at = next;
  }
  return { entries, total };
}

function inflate(data: Buffer, maxOutputLength: number, partial: boolean): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    inflateRaw(data, { maxOutputLength: Math.max(maxOutputLength, 1), ...(partial ? { finishFlush: zlib.Z_SYNC_FLUSH } : {}) }, (error, result) => {
      if (error) reject(new ScanProblem("An archive entry could not be unpacked.", "unreadable"));
      else resolve(result);
    });
  });
}

async function readEntry(handle: Archive, archiveSize: number, entry: Entry, head?: number): Promise<Uint8Array> {
  const local = await readAt(handle, entry.offset, 30);
  if (local.readUInt32LE(0) !== 0x04034b50) throw new ScanProblem("An archive entry is damaged.", "unreadable");
  const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  if (start + entry.packed > archiveSize) throw new ScanProblem("An archive entry is damaged.", "unreadable");
  if (head !== undefined) {
    if (entry.method === 0) return readAt(handle, start, Math.min(head, entry.packed));
    // Deflate expands at most about 1032 times, so a small input keeps the preview small too.
    const data = await readAt(handle, start, Math.min(entry.packed, 4096));
    return (await inflate(data, 8 * 1024 * 1024, true)).subarray(0, head);
  }
  const data = await readAt(handle, start, entry.packed);
  // The output may never exceed the size that was checked against the limits.
  const bytes = entry.method === 0 ? data : await inflate(data, entry.size, false);
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new ScanProblem("An archive entry is damaged.", "unreadable");
  return bytes;
}

export interface OpenZip {
  source: ProjectSource;
  close: () => Promise<void>;
}

/** Reads a zip in memory, one entry at a time. Nothing is extracted to disk. */
export async function openZip(file: string | ZipBytes, config: Config): Promise<OpenZip> {
  let handle: Archive;
  try {
    handle = typeof file === "string" ? await open(file, "r") : inMemory(file.bytes);
  } catch {
    throw new ScanProblem("The zip file does not exist or cannot be opened.");
  }
  try {
    const { size } = await handle.stat();
    if (size > ZIP_LIMITS.maxArchiveBytes) throw new ScanProblem("The zip file is larger than 2 GB. Extract it and scan the folder instead.");
    const { entries, total } = await readDirectory(handle, size, config.limits.maxFiles);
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
        files.push({ path: name, size: entry.size, git: "unknown", staged: false, load: (head) => readEntry(handle, size, entry, head) });
      }
    }
    skipped.push(...folders.values());
    return {
      source: {
        name: path.basename(typeof file === "string" ? file : file.name).replace(/\.zip$/i, "") || "archive",
        kind: "zip",
        files,
        skipped,
        git: { mode: "none", gitAvailable: true, note: "This is a zip archive, so every file in it is treated as if it would be published. Git history was not scanned." },
      },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();
    if (error instanceof ScanProblem) throw error;
    throw new ScanProblem("The zip file could not be read.");
  }
}
