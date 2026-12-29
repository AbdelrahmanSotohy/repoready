import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { CONFIG_FILE, defaultConfig, parseConfig } from "../core/config.ts";
import { audit } from "../core/engine.ts";
import { parsePersonalPack, PERSONAL_FILE, type PersonalPack } from "../core/personal.ts";
import { decodeText } from "../core/text.ts";
import { ScanProblem, type Config, type Limits, type ProjectSource, type Report } from "../core/types.ts";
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

const MAX_SETTINGS_BYTES = 1024 * 1024;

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

/** Reads a settings file from inside the project, or null when there is none. */
async function readOwn(source: ProjectSource, name: string, what: string): Promise<string | null> {
  const file = source.files.find((entry) => entry.path === name);
  if (!file) return null;
  if (file.size > MAX_SETTINGS_BYTES) throw new ScanProblem(`The ${what} is larger than 1 MB.`);
  const text = decodeText(await file.load());
  if (text === null) throw new ScanProblem(`The ${what} is not a text file.`);
  return text;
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
  let config: Config = request.config ? parseConfig(await readSettings(request.config, "config file")) : defaultConfig();
  const open = async (): Promise<{ source: ProjectSource; close: () => Promise<void> }> =>
    zip ? openZip(archive, config) : { source: await openFolder(root, { config, includeIgnored: request.includeIgnored ?? false, ...(request.git ? { git: request.git } : {}) }), close: () => Promise.resolve() };

  let opened = await open();
  try {
    if (!request.config && !request.noConfig) {
      const own = await readOwn(opened.source, CONFIG_FILE, "config file");
      if (own !== null) {
        config = parseConfig(own);
        // Limits and excluded folders change what is listed, so the project is opened again.
        await opened.close();
        opened = await open();
      }
    }
    Object.assign(config.limits, request.limits);
    if (request.limits && Object.keys(request.limits).length > 0) {
      await opened.close();
      opened = await open();
    }
    let personal: PersonalPack | null = null;
    let personalPath: string | null = null;
    if (request.personal) {
      personal = parsePersonalPack(await readSettings(request.personal, "personal rule pack"));
      if (!zip) personalPath = path.relative(root, path.resolve(request.personal)).split(path.sep).join("/");
    } else {
      const own = await readOwn(opened.source, PERSONAL_FILE, "personal rule pack");
      if (own !== null) personal = parsePersonalPack(own);
    }
    return await audit(opened.source, {
      config, personal, personalPath,
      includeIgnored: request.includeIgnored ?? false,
      generatedAt: (request.now ?? new Date()).toISOString(),
      ...(request.onProgress ? { onProgress: request.onProgress } : {}),
    });
  } finally {
    await opened.close();
  }
}
