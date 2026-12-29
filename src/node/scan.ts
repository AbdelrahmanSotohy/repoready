import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parseConfig } from "../core/config.ts";
import { parsePersonalPack } from "../core/personal.ts";
import { auditProject, MAX_SETTINGS_BYTES } from "../core/project.ts";
import { decodeText } from "../core/text.ts";
import { ScanProblem, type Limits, type Report } from "../core/types.ts";
import { openFolder, resolveRoot } from "./folder.ts";
import type { GitResult } from "./git.ts";
import { openZip, type ZipBytes } from "./zip.ts";

export interface ScanRequest {
  /** Path of a folder or zip, or a zip that is already in memory. */
  target: string | ZipBytes;
  /** Path of a personal rule pack. The project's own pack is used when this is missing. */
  personal?: string;
  config?: string;
  /** Ignore the config file stored in the project. */
  noConfig?: boolean;
  includeIgnored?: boolean;
  limits?: Partial<Limits>;
  now?: Date;
  git?: (folder: string) => Promise<GitResult>;
  onProgress?: (done: number, total: number) => void;
}

async function readSettings(file: string, what: string): Promise<string> {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_SETTINGS_BYTES) throw new Error("unusable");
    const text = decodeText(await readFile(file));
    if (text === null) throw new Error("binary");
    return text;
  } catch {
    throw new ScanProblem(`The ${what} does not exist, cannot be opened or is larger than 1 MB.`);
  }
}

export async function isZip(target: string): Promise<boolean> {
  try {
    const info = await stat(target);
    if (info.isDirectory()) return false;
    if (info.isFile() && /\.zip$/i.test(target)) return true;
  } catch {
    throw new ScanProblem("The path to scan does not exist or cannot be opened.");
  }
  throw new ScanProblem("Choose a folder or a .zip file.");
}

/** Scans a folder or zip and returns the redacted report. */
export async function scan(request: ScanRequest): Promise<Report> {
  const { target } = request;
  const zip = typeof target !== "string" || (await isZip(target));
  const archive = typeof target === "string" ? path.resolve(target) : target;
  const root = zip || typeof target !== "string" ? "" : await resolveRoot(target);
  const config = request.config ? parseConfig(await readSettings(request.config, "config file")) : null;
  const personal = request.personal ? parsePersonalPack(await readSettings(request.personal, "personal rule pack")) : null;
  return auditProject({
    open: async (current) =>
      zip ? openZip(archive, current)
      : { source: await openFolder(root, { config: current, includeIgnored: request.includeIgnored ?? false, ...(request.git ? { git: request.git } : {}) }), close: () => Promise.resolve() },
    ...(config ? { config } : {}),
    ...(personal ? { personal } : {}),
    personalPath: request.personal && !zip ? path.relative(root, path.resolve(request.personal)).split(path.sep).join("/") : null,
    noConfig: request.noConfig ?? false,
    includeIgnored: request.includeIgnored ?? false,
    limits: request.limits ?? {},
    generatedAt: (request.now ?? new Date()).toISOString(),
    ...(request.onProgress ? { onProgress: request.onProgress } : {}),
  });
}
