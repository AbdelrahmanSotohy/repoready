import { open } from "node:fs/promises";
import { crc32, inflateRaw, constants as zlib } from "node:zlib";
import { ScanProblem, type Config, type OpenProject } from "../core/types.ts";
import { openArchive, type Archive } from "../core/zip.ts";

/** A zip that is already in memory, such as one dropped on the dashboard. */
export interface ZipBytes {
  name: string;
  bytes: Uint8Array;
}

function inflate(data: Uint8Array, maxOutputLength: number, partial: boolean): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    inflateRaw(data, { maxOutputLength: Math.max(maxOutputLength, 1), ...(partial ? { finishFlush: zlib.Z_SYNC_FLUSH } : {}) }, (error, result) => {
      if (error) reject(new ScanProblem("An archive entry could not be unpacked.", "unreadable"));
      else resolve(result);
    });
  });
}

function toArchive(size: number, read: Archive["read"], close: Archive["close"]): Archive {
  return {
    size, read, close, crc32,
    inflate: async (position, packed, limit, head) =>
      // Deflate expands at most about 1032 times, so a small input keeps the preview small too.
      head === undefined ? inflate(await read(position, packed), limit, false) : inflate(await read(position, Math.min(packed, 4096)), 8 * 1024 * 1024, true),
  };
}

async function fromFile(file: string): Promise<Archive> {
  try {
    const handle = await open(file, "r");
    const read: Archive["read"] = async (position, length) => {
      const buffer = Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const { bytesRead } = await handle.read(buffer, done, length - done, position + done);
        if (bytesRead === 0) break;
        done += bytesRead;
      }
      return buffer.subarray(0, done);
    };
    return toArchive((await handle.stat()).size, read, () => handle.close());
  } catch {
    throw new ScanProblem("The zip file does not exist or cannot be opened.");
  }
}

export async function openZip(file: string | ZipBytes, config: Config): Promise<OpenProject> {
  if (typeof file === "string") return openArchive(file, await fromFile(file), config);
  const { name, bytes } = file;
  return openArchive(name, toArchive(bytes.length, (position, length) => Promise.resolve(bytes.subarray(position, position + length)), () => Promise.resolve()), config);
}
