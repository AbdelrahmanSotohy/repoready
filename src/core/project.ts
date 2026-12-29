import { CONFIG_FILE, defaultConfig, parseConfig } from "./config.ts";
import { audit, type AuditOptions } from "./engine.ts";
import { parsePersonalPack, PERSONAL_FILE, type PersonalPack } from "./personal.ts";
import { decodeText } from "./text.ts";
import { ScanProblem, type Config, type Limits, type OpenProject, type ProjectSource, type Report } from "./types.ts";

export const MAX_SETTINGS_BYTES = 1024 * 1024;

export interface ProjectRequest extends Omit<AuditOptions, "config" | "personal"> {
  open: (config: Config) => Promise<OpenProject>;
  /** Replaces the config file stored in the project. */
  config?: Config;
  /** Ignore the config file stored in the project. */
  noConfig?: boolean;
  limits?: Partial<Limits>;
  /** Replaces the rule pack stored in the project. */
  personal?: PersonalPack;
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

/** Opens a project, applies its own settings and audits it. */
export async function auditProject({ open, config: given, noConfig = false, limits = {}, personal: pack, ...options }: ProjectRequest): Promise<Report> {
  let config = given ?? defaultConfig();
  let opened = await open(config);
  try {
    const own = given || noConfig ? null : await readOwn(opened.source, CONFIG_FILE, "config file");
    if (own !== null) config = parseConfig(own);
    if (own !== null || Object.keys(limits).length > 0) {
      // Limits and excluded folders change what is listed, so the project is opened again.
      Object.assign(config.limits, limits);
      await opened.close();
      opened = await open(config);
    }
    let personal = pack ?? null;
    if (!personal) {
      const text = await readOwn(opened.source, PERSONAL_FILE, "personal rule pack");
      if (text !== null) personal = parsePersonalPack(text);
    }
    return await audit(opened.source, { ...options, config, personal });
  } finally {
    await opened.close();
  }
}
