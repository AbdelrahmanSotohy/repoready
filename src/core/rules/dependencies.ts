import type { DependencyManifest } from "../types.ts";
import { basename, dirname } from "../text.ts";

type Dependency = DependencyManifest["dependencies"][number];

const LOCKS = {
  npm: ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"],
  pyproject: ["poetry.lock", "uv.lock", "pdm.lock", "pylock.toml"],
};

function findLock(path: string, names: readonly string[], all: ReadonlySet<string>): string | false {
  // Workspaces keep one lockfile at the top, so parent folders count too.
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    for (const name of names) {
      const candidate = folder === "" ? name : `${folder}/${name}`;
      if (all.has(candidate)) return candidate;
    }
    if (folder === "") return false;
  }
}

function fromPackageJson(text: string): Dependency[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const out: Dependency[] = [];
  for (const group of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const entries = (data as Record<string, unknown>)[group];
    if (typeof entries !== "object" || entries === null) continue;
    for (const [name, version] of Object.entries(entries)) out.push({ name, version: typeof version === "string" ? version : "?", group });
  }
  return out;
}

function requirement(line: string, group: string): Dependency | null {
  const text = line.replace(/(?:^|\s)#.*$/, "").trim();
  if (text === "" || text.startsWith("-")) return null;
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(.*)$/.exec(text.split(";")[0]?.trim() ?? "");
  return match?.[1] ? { name: match[1], version: match[2]?.trim() || "any", group } : null;
}

/** Reads the common dependency tables of pyproject.toml without a full TOML parser. */
function fromPyproject(text: string): Dependency[] {
  const out: Dependency[] = [];
  let section = "";
  let listGroup: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (listGroup === null) {
      const header = /^\[+([^\]]+)\]+$/.exec(line);
      if (header) {
        section = header[1]?.trim() ?? "";
        continue;
      }
    }
    let rest = line;
    if (listGroup === null) {
      const assignment = /^"?([A-Za-z0-9_.-]+)"?\s*=\s*(.*)$/.exec(line);
      if (!assignment) continue;
      const [, key = "", value = ""] = assignment;
      if (/^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies$/.test(section)) {
        if (key !== "python") out.push({ name: key, version: /version\s*=\s*"([^"]*)"/.exec(value)?.[1] ?? value.replace(/^"|"$/g, "").slice(0, 80), group: section.replace("tool.poetry.", "") });
        continue;
      }
      const isList = (section === "project" && key === "dependencies") || section === "project.optional-dependencies" || section === "dependency-groups";
      if (!isList || !value.startsWith("[")) continue;
      listGroup = section === "project" ? "dependencies" : key;
      rest = value.slice(1);
    }
    for (const match of rest.matchAll(/"([^"]*)"|'([^']*)'/g)) {
      const entry = requirement(match[1] ?? match[2] ?? "", listGroup);
      if (entry) out.push(entry);
    }
    if (/\]\s*(?:#.*)?$/.test(rest.replace(/"[^"]*"|'[^']*'/g, ""))) listGroup = null;
  }
  return out;
}

function fromPlatformio(text: string): Dependency[] {
  const out: Dependency[] = [];
  let inside = false;
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(?:^|\s)[;#].*$/, "");
    const header = /^\[([^\]]+)\]/.exec(line);
    if (header) {
      section = header[1] ?? "";
      inside = false;
      continue;
    }
    const start = /^(lib_deps|platform)\s*=\s*(.*)$/.exec(line);
    let value = line.trim();
    if (start) {
      inside = start[1] === "lib_deps";
      value = start[2]?.trim() ?? "";
      if (!inside) {
        out.push({ name: value.split("@")[0]?.trim() ?? "", version: value.split("@")[1]?.trim() ?? "any", group: section });
        continue;
      }
    } else if (!/^\s/.test(line)) {
      inside = false;
    }
    if (!inside || value === "" || value.startsWith("${")) continue;
    const at = value.lastIndexOf("@");
    out.push(at > 0 && !value.includes("://") ? { name: value.slice(0, at).trim(), version: value.slice(at + 1).trim(), group: section } : { name: value, version: "any", group: section });
  }
  return out;
}

export function isManifest(path: string): boolean {
  return /^(?:package\.json|requirements(?:[-_.][a-z0-9]+)?\.txt|pyproject\.toml|platformio\.ini)$/i.test(basename(path));
}

export function readManifest(path: string, text: string, all: ReadonlySet<string>): DependencyManifest | null {
  const name = basename(path).toLowerCase();
  if (name === "package.json") {
    const dependencies = fromPackageJson(text);
    return dependencies && { path, ecosystem: "npm", dependencies, lockfile: dependencies.length === 0 ? null : findLock(path, LOCKS.npm, all) };
  }
  if (name === "pyproject.toml") {
    const dependencies = fromPyproject(text);
    return { path, ecosystem: "python", dependencies, lockfile: dependencies.length === 0 ? null : findLock(path, LOCKS.pyproject, all) };
  }
  if (name === "platformio.ini") return { path, ecosystem: "platformio", dependencies: fromPlatformio(text), lockfile: null };
  return { path, ecosystem: "python", dependencies: text.split(/\r?\n/).map((line) => requirement(line, "requirements")).filter((entry) => entry !== null), lockfile: null };
}
