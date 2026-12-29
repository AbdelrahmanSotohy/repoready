import path from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { setLimit } from "../core/config.ts";
import { toBadge } from "../core/report/badge.ts";
import { renderReport, REPORT_FORMATS, type ReportFormat } from "../core/report/index.ts";
import { RULES } from "../core/rules/registry.ts";
import { meetsThreshold, STATUS_LABEL } from "../core/score.ts";
import { plural } from "../core/text.ts";
import { DEFAULT_LIMITS, ScanProblem, type Limits, type Report } from "../core/types.ts";
import { VERSION } from "../core/version.ts";
import { cleanImages } from "../node/clean-images.ts";
import type { GitResult } from "../node/git.ts";
import { requireOutside, writeOutput } from "../node/output.ts";
import { scan, type ScanRequest } from "../node/scan.ts";
import { openLink } from "../server/open-link.ts";
import { startServer, type RunningServer } from "../server/server.ts";
import { toTerminal } from "./terminal.ts";

export const EXIT = { pass: 0, threshold: 1, error: 2 } as const;

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  color: boolean;
  /** Test hooks. */
  git?: (folder: string) => Promise<GitResult>;
  assets?: string;
  onServer?: (server: RunningServer) => void;
  openLink?: (url: string) => void;
}

const HELP = `RepoReady ${VERSION}
Know what you are publishing before you publish it.

Usage
  repoready scan <folder|zip> [options]           Check a project
  repoready serve [folder|zip] [options]          Open the local dashboard
  repoready clean-images <folder> --out <folder>  Write copies of photos without metadata
  repoready badge <folder|zip> --output <file>    Write a "Checked with RepoReady" SVG
  repoready rules                                 List every rule

Scan options
  --format md|json|html      Print a report instead of the terminal summary
  --output <file>            Write the report to a file outside the project
  --force                    Replace an existing output file
  --fail-on low|medium|high  Exit with code 1 at this severity or above (default: high)
  --personal <file>          Use this personal rule pack
  --config <file>            Use this config file instead of the project's own
  --no-config                Ignore the project's repoready.config.json
  --include-ignored          Also read files that git ignores
  --max-text-mb <n>          Largest text file to read (default: 2)
  --large-file-mb <n>        Report files from this size (default: 10)

Serve options
  --open                     Open the dashboard in your browser
  --port <n>                 Port on 127.0.0.1 (default: 4177 or a free one)
  --personal, --config, --no-config, --include-ignored, --max-text-mb, --large-file-mb

Exit codes
  0  Nothing at or above the --fail-on severity
  1  At least one finding at or above the --fail-on severity
  2  The scan was incomplete or something went wrong

RepoReady reads files only. It never changes the project and never uploads anything.
`;

const OPTIONS = {
  format: { type: "string" },
  output: { type: "string", short: "o" },
  force: { type: "boolean" },
  "fail-on": { type: "string" },
  personal: { type: "string" },
  config: { type: "string" },
  "no-config": { type: "boolean" },
  "include-ignored": { type: "boolean" },
  "max-text-mb": { type: "string" },
  "large-file-mb": { type: "string" },
  port: { type: "string" },
  open: { type: "boolean" },
  out: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const satisfies ParseArgsConfig["options"];

const SCAN_OPTIONS = ["personal", "config", "no-config", "include-ignored", "max-text-mb", "large-file-mb"];
const COMMANDS: Record<string, readonly string[]> = {
  scan: [...SCAN_OPTIONS, "format", "output", "force", "fail-on"],
  serve: [...SCAN_OPTIONS, "port", "open"],
  "clean-images": ["out", "force"],
  badge: [...SCAN_OPTIONS, "output", "force"],
  rules: [],
};

class UsageError extends Error {}

type Values = ReturnType<typeof parse>["values"];

function parse(args: string[]) {
  try {
    return parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });
  } catch {
    // Node's message repeats the argument, which could be a pasted secret.
    throw new UsageError("Unknown option or missing value.");
  }
}

function numberOption(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number)) throw new UsageError(`--${name} must be a number.`);
  return number;
}

function toRequest(target: ScanRequest["target"], values: Values, io: Io): ScanRequest {
  const limits: Limits = { ...DEFAULT_LIMITS };
  const changed: Partial<Limits> = {};
  const text = numberOption(values["max-text-mb"], "max-text-mb");
  if (text !== undefined) {
    setLimit(limits, "maxTextMb", text);
    changed.maxTextBytes = limits.maxTextBytes;
  }
  const large = numberOption(values["large-file-mb"], "large-file-mb");
  if (large !== undefined) {
    setLimit(limits, "largeFileMb", large);
    changed.largeFileBytes = limits.largeFileBytes;
  }
  return {
    target,
    ...(values.personal ? { personal: values.personal } : {}),
    ...(values.config ? { config: values.config } : {}),
    noConfig: values["no-config"] ?? false,
    includeIgnored: values["include-ignored"] ?? false,
    limits: changed,
    ...(io.git ? { git: io.git } : {}),
  };
}

function exitCode(report: Report, threshold: "low" | "medium" | "high"): number {
  if (report.status === "incomplete") return EXIT.error;
  return meetsThreshold(report.findings, threshold) ? EXIT.threshold : EXIT.pass;
}

async function runScan(target: string, values: Values, io: Io): Promise<number> {
  const format = values.format;
  if (format !== undefined && !REPORT_FORMATS.includes(format as ReportFormat)) throw new UsageError("--format must be md, json or html.");
  const threshold = values["fail-on"] ?? "high";
  if (threshold !== "low" && threshold !== "medium" && threshold !== "high") throw new UsageError("--fail-on must be low, medium or high.");
  // The location is checked first, so a refused output does not cost a full scan.
  const output = values.output === undefined ? null : await requireOutside(target, values.output);
  const byExtension = { ".json": "json", ".html": "html", ".htm": "html" }[path.extname(output ?? "").toLowerCase()] ?? "md";
  const report = await scan(toRequest(target, values, io));
  if (output !== null) {
    await writeOutput(output, renderReport(report, (format ?? byExtension) as ReportFormat), values.force ?? false);
    io.err(`${STATUS_LABEL[report.status]}, score ${report.score.overall}/100. Report written.\n`);
  } else {
    io.out(format ? renderReport(report, format as ReportFormat) : toTerminal(report, io.color));
  }
  if (report.status === "incomplete") io.err("The scan was incomplete, so the result cannot be trusted yet.\n");
  return exitCode(report, threshold);
}

async function runServe(target: string | undefined, values: Values, io: Io): Promise<number> {
  const port = numberOption(values.port, "port") ?? 4177;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new UsageError("--port must be between 0 and 65535.");
  const request = target === undefined ? null : toRequest(target, values, io);
  if (request) io.err("Scanning...\n");
  const server = await startServer({
    ...(request ? { scan: () => scan(request) } : {}),
    scanZip: (zip) => scan(toRequest(zip, values, io)),
    port,
    anyPort: values.port === undefined,
    ...(io.assets ? { assets: io.assets } : {}),
  });
  io.out(`RepoReady dashboard: ${server.url}\n`);
  io.err("The link works on this computer only and contains a key for this session. Press Ctrl+C to stop.\n");
  if (values.open) (io.openLink ?? openLink)(server.url);
  io.onServer?.(server);
  await server.closed;
  return EXIT.pass;
}

async function runCleanImages(target: string, values: Values, io: Io): Promise<number> {
  if (!values.out) throw new UsageError("clean-images needs --out <folder>.");
  const summary = await cleanImages(target, values.out, values.force ?? false);
  io.out(`${plural(summary.checked, "image")} checked, ${plural(summary.written.length, "cleaned copy", "cleaned copies")} written. Originals were not changed.\n`);
  for (const file of summary.written) io.out(`  cleaned  ${file}\n`);
  for (const { path: file, why } of summary.failed) io.err(`  not cleaned  ${file}: ${why}\n`);
  return summary.failed.length > 0 ? EXIT.error : EXIT.pass;
}

async function runBadge(target: string, values: Values, io: Io): Promise<number> {
  if (!values.output) throw new UsageError("badge needs --output <file>.");
  const output = await requireOutside(target, values.output);
  const report = await scan(toRequest(target, values, io));
  await writeOutput(output, toBadge(report), values.force ?? false);
  io.out(`Badge written: ${STATUS_LABEL[report.status].toLowerCase()}.\n`);
  return report.status === "incomplete" ? EXIT.error : EXIT.pass;
}

/** Runs one command and returns its exit code. Never throws and never prints raw error text. */
export async function main(args: string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parse(args);
    if (values.version) {
      io.out(`${VERSION}\n`);
      return EXIT.pass;
    }
    const [command, target, ...rest] = positionals;
    if (values.help || command === undefined || command === "help") {
      io.out(HELP);
      return values.help || command === "help" ? EXIT.pass : EXIT.error;
    }
    const allowed = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
    if (!allowed) throw new UsageError("Unknown command.");
    const wrong = Object.keys(values).find((name) => !allowed.includes(name));
    if (wrong) throw new UsageError(`--${wrong} does not apply to "${command}".`);
    if (command === "rules") {
      for (const rule of RULES) io.out(`${rule.severity.padEnd(7)} ${rule.id.padEnd(38)} ${rule.title}\n`);
      return EXIT.pass;
    }
    if (command === "serve" && rest.length === 0) return await runServe(target, values, io);
    if (target === undefined) throw new UsageError(`"${command}" needs a path.`);
    if (rest.length > 0) throw new UsageError("Give one path only. Put quotes around a path that contains spaces.");
    if (command === "scan") return await runScan(target, values, io);
    if (command === "badge") return await runBadge(target, values, io);
    return await runCleanImages(target, values, io);
  } catch (error) {
    if (error instanceof UsageError) io.err(`${error.message} Run "repoready --help" for usage.\n`);
    else if (error instanceof ScanProblem) io.err(`${error.message}\n`);
    else io.err("Something unexpected went wrong. Details are hidden because they could contain project data.\n");
    return EXIT.error;
  }
}
