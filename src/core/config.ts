import { isRuleId } from "./rules/registry.ts";
import { isValidTemplate } from "./template.ts";
import { DEFAULT_LIMITS, ScanProblem, type Config, type Limits, type Suppression } from "./types.ts";

export const CONFIG_FILE = "repoready.config.json";

export function defaultConfig(): Config {
  return { limits: { ...DEFAULT_LIMITS }, excludeFolders: [], idPatterns: [], suppressions: [] };
}

const LIMIT_KEYS: Record<string, { key: keyof Limits; unit: number; max: number }> = {
  maxTextMb: { key: "maxTextBytes", unit: 1024 * 1024, max: 50 },
  maxImageMb: { key: "maxImageBytes", unit: 1024 * 1024, max: 200 },
  largeFileMb: { key: "largeFileBytes", unit: 1024 * 1024, max: 100 },
  maxFiles: { key: "maxFiles", unit: 1, max: 1_000_000 },
  maxTotalMb: { key: "maxTotalBytes", unit: 1024 * 1024, max: 20_000 },
};

export function setLimit(limits: Limits, name: string, value: unknown): void {
  const limit = LIMIT_KEYS[name];
  if (!limit) throw new ScanProblem(`Unknown limit. Allowed limits: ${Object.keys(LIMIT_KEYS).join(", ")}.`);
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > limit.max) {
    throw new ScanProblem(`Limit "${name}" must be a number above 0 and at most ${limit.max}.`);
  }
  limits[limit.key] = Math.floor(value * limit.unit);
}

/** A suppression must name one rule and a specific path. Returns the problem, or null when valid. */
export function suppressionProblem(entry: Suppression): string | null {
  if (!isRuleId(entry.rule)) return "it does not name a known rule";
  const path = entry.path.trim();
  if (path === "" || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
    return "its path must be relative to the project and use forward slashes";
  }
  if (path.replace(/[*?/.]/g, "").length < 3) return "its path is too broad";
  if ((path.match(/\*+/g) ?? []).length > 3) return "its path has too many wildcards";
  if (entry.reason.trim().length < 10) return "it needs a reason of at least 10 characters";
  return null;
}

function list(record: Record<string, unknown>, key: string): unknown[] {
  const value = record[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ScanProblem(`"${key}" in the config file must be a list.`);
  return value;
}

/** Parses repoready.config.json. Problems are errors, so a typo cannot silently weaken a scan. */
export function parseConfig(text: string): Config {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ScanProblem("The config file is not valid JSON.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new ScanProblem("The config file must be a JSON object.");
  const record = data as Record<string, unknown>;
  const allowed = ["$schema", "comment", "limits", "excludeFolders", "idPatterns", "suppressions"];
  if (Object.keys(record).some((key) => !allowed.includes(key))) {
    throw new ScanProblem(`The config file has an unknown section. Allowed sections: ${allowed.slice(2).join(", ")}.`);
  }
  const config = defaultConfig();
  if (record["limits"] !== undefined) {
    if (typeof record["limits"] !== "object" || record["limits"] === null) throw new ScanProblem(`"limits" in the config file must be an object.`);
    for (const [name, value] of Object.entries(record["limits"])) setLimit(config.limits, name, value);
  }
  for (const folder of list(record, "excludeFolders")) {
    if (typeof folder !== "string" || !/^[^\\/*?]{2,100}$/.test(folder) || folder === "..") {
      throw new ScanProblem(`Entries in "excludeFolders" must be plain folder names.`);
    }
    config.excludeFolders.push(folder);
  }
  for (const [index, entry] of list(record, "idPatterns").entries()) {
    const { label, format } = (entry ?? {}) as { label?: unknown; format?: unknown };
    if (typeof label !== "string" || typeof format !== "string" || !isValidTemplate(format)) {
      throw new ScanProblem(`Entry ${index + 1} in "idPatterns" needs a label and a format with at least three placeholders (# digit, @ letter, ? either).`);
    }
    config.idPatterns.push({ label, format });
  }
  for (const [index, entry] of list(record, "suppressions").entries()) {
    const { rule, path, reason } = (entry ?? {}) as { rule?: unknown; path?: unknown; reason?: unknown };
    if (typeof rule !== "string" || typeof path !== "string" || typeof reason !== "string") {
      throw new ScanProblem(`Suppression ${index + 1} needs a rule, a path and a reason.`);
    }
    const suppression = { rule, path: path.trim(), reason: reason.trim() };
    const problem = suppressionProblem(suppression);
    if (problem) throw new ScanProblem(`Suppression ${index + 1} was rejected because ${problem}.`);
    config.suppressions.push(suppression);
  }
  return config;
}
