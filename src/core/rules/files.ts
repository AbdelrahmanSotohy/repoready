import { basename, extension } from "../text.ts";

export const DEPENDENCY_FOLDERS = new Set(["node_modules", "bower_components", "jspm_packages", ".venv", "venv", "virtualenv", "site-packages", ".pnpm-store"]);
export const CACHE_FOLDERS = new Set([
  "__pycache__", ".cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".nox", ".parcel-cache", ".turbo", ".gradle",
  ".nyc_output", ".ipynb_checkpoints", ".eslintcache", ".sass-cache", ".vs", ".pio", ".pioenvs", ".piolibdeps", ".next", ".nuxt", ".svelte-kit",
]);
const BUILD_FOLDERS = new Set(["dist", "build", "out", "target", "coverage", "bin", "obj", "dist-ssr", "htmlcov", "cmake-build-debug", "cmake-build-release"]);
/** bin, obj, out, build and target can be real source folders, so these need generated-looking content. */
const GENERATED_FILE = /\.(?:exe|dll|pdb|class|o|obj|so|dylib|a|lib|elf|map|min\.js|chunk\.js|jar|war|pyc|wasm|lcov|rmeta|rlib)$|(?:^|\/)(?:lcov\.info|coverage-final\.json|CMakeCache\.txt|\.rustc_info\.json)$|[.-][0-9a-zA-Z_-]{8}\.(?:js|css)$/;

export const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "jpe", "jfif", "png", "webp", "heic", "heif"]);
const ARCHIVES = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz"]);

/** Folders whose content is never read. They are still reported when git would publish them. */
export function skippedFolder(name: string): "dependency-folder" | "cache-folder" | "git-internals" | null {
  const lower = name.toLowerCase();
  if (lower === ".git") return "git-internals";
  if (DEPENDENCY_FOLDERS.has(lower)) return "dependency-folder";
  if (CACHE_FOLDERS.has(lower)) return "cache-folder";
  return null;
}

/** Returns the outermost build folder a generated file sits in. */
export function buildFolder(path: string): string | null {
  const parts = path.split("/");
  const index = parts.slice(0, -1).findIndex((part) => BUILD_FOLDERS.has(part.toLowerCase()));
  if (index === -1) return null;
  const name = (parts[index] ?? "").toLowerCase();
  const certain = name === "dist" || name === "coverage" || name === "htmlcov" || name.startsWith("cmake-build") || name === "dist-ssr";
  return certain || GENERATED_FILE.test(path) ? parts.slice(0, index + 1).join("/") : null;
}

/** Path rules that say a file should not be published because of what it is. */
export function sensitiveFileRule(path: string): { ruleId: string; what: string } | null {
  const name = basename(path).toLowerCase();
  const ext = extension(path);
  const template = /(?:example|sample|template|dist|defaults?)(?:\.|$)/.test(name);
  if (/^\.env(?:\..+)?$|^[^.]+\.env$/.test(name)) return template ? null : { ruleId: "security/env-file", what: "environment file" };
  if (["pem", "key", "p12", "pfx", "jks", "keystore", "ppk", "p8", "asc", "kdbx", "ovpn", "mobileprovision"].includes(ext) || /^id_(?:rsa|dsa|ecdsa|ed25519)$/.test(name)) {
    return template ? null : { ruleId: "security/key-file", what: "key or certificate file" };
  }
  if (
    !template &&
    (/^(?:\.netrc|_netrc|\.pgpass|\.htpasswd|\.git-credentials|\.npmrc\.local|\.dockercfg|credentials|wp-config\.php|secrets?\.h)$/.test(name) ||
      /^(?:.*[-_.])?(?:credentials?|secrets?|service[-_]?account|client[-_]secret|passwords?|adminsdk)(?:[-_.].*)?\.(?:json|ya?ml|txt|csv|xml|ini|xlsx?|docx?|toml|properties)$/.test(name))
  ) {
    return { ruleId: "security/credential-file", what: "credential-like file name" };
  }
  if (["db", "sqlite", "sqlite3", "mdb", "accdb", "rdb", "dump", "bak.sql"].includes(ext) && name !== "thumbs.db") return { ruleId: "security/database-file", what: "local database" };
  if (ext === "har" || /^(?:cookies(?:\.(?:txt|json|sqlite))?|login data|web data|storage[-_]?state\.json|.*\.session(?:-journal)?|places\.sqlite|key4\.db)$/.test(name)) {
    return { ruleId: "security/browser-session-file", what: "browser or session data" };
  }
  return null;
}

export function junkFileRule(path: string): { ruleId: string; what: string } | null {
  const name = basename(path);
  const lower = name.toLowerCase();
  const ext = extension(path);
  if ([".ds_store", "thumbs.db", "desktop.ini", "ehthumbs.db", ".spotlight-v100", ".trashes"].includes(lower) || name.startsWith("._") || path.split("/").includes("__MACOSX")) {
    return { ruleId: "hygiene/os-junk", what: "operating system file" };
  }
  if (ext === "log" || /^(?:npm|yarn|pnpm)-(?:debug|error)\.log/.test(lower)) return { ruleId: "hygiene/log-file", what: "log file" };
  if (/~$/.test(name) || name.startsWith("~$") || ["bak", "old", "orig", "swp", "swo", "tmp", "temp"].includes(ext) || /[- (]copy(?: ?\(\d+\)|\))?\.[a-z0-9]+$/i.test(name)) {
    return { ruleId: "hygiene/backup-file", what: "backup or temporary file" };
  }
  if (["pyc", "pyo"].includes(ext)) return { ruleId: "hygiene/cache-folder", what: "compiled Python file" };
  if (ARCHIVES.has(ext)) return { ruleId: "hygiene/nested-archive", what: "archive file" };
  return null;
}

interface IgnoreExpectation {
  when: (paths: readonly string[]) => boolean;
  pattern: string;
  probe: string;
  isDirectory: boolean;
}

const has = (test: RegExp) => (paths: readonly string[]) => paths.some((path) => test.test(path));

/** What a sensible .gitignore covers for each kind of project. */
export const IGNORE_EXPECTATIONS: readonly IgnoreExpectation[] = [
  { when: () => true, pattern: ".env", probe: ".env", isDirectory: false },
  { when: has(/(?:^|\/)package\.json$/), pattern: "node_modules/", probe: "node_modules", isDirectory: true },
  { when: has(/\.py$/), pattern: "__pycache__/", probe: "__pycache__", isDirectory: true },
  { when: has(/(?:^|\/)(?:requirements\.txt|pyproject\.toml)$/), pattern: ".venv/", probe: ".venv", isDirectory: true },
  { when: has(/(?:^|\/)platformio\.ini$/), pattern: ".pio/", probe: ".pio", isDirectory: true },
];
