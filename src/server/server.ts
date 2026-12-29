import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toBadge } from "../core/report/badge.ts";
import { formatBytes } from "../core/text.ts";
import { renderReport, REPORT_FORMATS, type ReportFormat } from "../core/report/index.ts";
import { ScanProblem, type Report, type Session } from "../core/types.ts";
import type { ZipBytes } from "../node/zip.ts";

/** Largest zip that the dashboard accepts, because it is kept in memory. Larger ones can be opened by path. */
export const MAX_DROPPED_BYTES = 256 * 1024 * 1024;

export interface ServerOptions {
  /** Runs the scan that was chosen on the command line, if there was one. The browser cannot choose another path. */
  scan?: () => Promise<Report>;
  /** Scans a zip that was opened in the dashboard. */
  scanZip: (zip: ZipBytes) => Promise<Report>;
  maxDroppedBytes?: number;
  port: number;
  /** Use a free port when the wanted one is taken. */
  anyPort?: boolean;
  /** Folder with the built dashboard. */
  assets?: string;
}

export interface RunningServer {
  /** Address with the session token in the fragment, which browsers do not send to servers. */
  url: string;
  port: number;
  token: string;
  close: () => Promise<void>;
  closed: Promise<void>;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png",
};

const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
} as const;

/** Loads the dashboard once at start, so no request ever turns into a file path. */
async function loadAssets(folder: string): Promise<Map<string, { type: string; body: Buffer }>> {
  const assets = new Map<string, { type: string; body: Buffer }>();
  try {
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      const type = TYPES[path.extname(entry.name)];
      if (!entry.isFile() || !type) continue;
      const full = path.join(entry.parentPath, entry.name);
      assets.set(`/${path.relative(folder, full).split(path.sep).join("/")}`, { type, body: await readFile(full) });
    }
  } catch {
    // Reported below as a missing build.
  }
  const index = assets.get("/index.html");
  if (!index) throw new ScanProblem("The dashboard has not been built. Run `npm run build` first.");
  assets.set("/", index);
  return assets;
}

/** Reads an uploaded zip into memory. Nothing is written to disk. */
async function readBody(request: IncomingMessage, limit: number): Promise<Buffer | null> {
  if (Number(request.headers["content-length"] ?? 0) > limit) return null;
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > limit) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** The name is only shown, never used as a path. The report passes it through the redactor like any project name. */
function fileName(header: string | string[] | undefined): string {
  try {
    const name = decodeURIComponent(String(header ?? "")).split(/[\\/]/).at(-1) ?? "";
    return name.replace(/\p{Cc}/gu, "").slice(0, 200) || "archive.zip";
  } catch {
    return "archive.zip";
  }
}

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const assets = await loadAssets(options.assets ?? fileURLToPath(new URL("../web", import.meta.url)));
  const token = randomBytes(32).toString("base64url");
  const expected = digest(`Bearer ${token}`);
  const limit = options.maxDroppedBytes ?? MAX_DROPPED_BYTES;
  let report = options.scan ? await options.scan() : null;
  let start: Session["start"] = options.scan ? "shown" : "none";
  let opening = false;
  let running: Promise<Report> | null = null;
  let port = 0;

  const send = (response: ServerResponse, status: number, body: string | Buffer, type = "application/json; charset=utf-8"): void => {
    response.writeHead(status, { ...HEADERS, "Content-Type": type });
    response.end(body);
  };
  const fail = (response: ServerResponse, status: number, error: string): void => { send(response, status, JSON.stringify({ error })); };

  const sendSession = (response: ServerResponse): void => { send(response, 200, JSON.stringify({ report, start } satisfies Session)); };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    // A page on another site can point its own domain at 127.0.0.1. The Host header gives that away.
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const { host, origin } = request.headers;
    if (host === undefined || !hosts.includes(host)) { fail(response, 403, "Wrong host."); return; }
    if (origin !== undefined && origin !== `http://${host}`) { fail(response, 403, "Wrong origin."); return; }
    const site = request.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin" && site !== "none") { fail(response, 403, "Wrong origin."); return; }

    const url = new URL(request.url ?? "/", `http://${host}`);
    if (!url.pathname.startsWith("/api/")) {
      const asset = assets.get(url.pathname);
      if (request.method !== "GET" || !asset) { send(response, 404, "Not found", "text/plain; charset=utf-8"); return; }
      send(response, 200, asset.body, asset.type);
      return;
    }
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) { fail(response, 401, "Missing or wrong session key. Use the link printed in the terminal."); return; }

    const route = `${request.method ?? ""} ${url.pathname}`;
    if (route === "GET /api/report") {
      sendSession(response);
    } else if (route === "POST /api/open") {
      // One at a time, so that several large files cannot fill the memory.
      if (opening || running) { fail(response, 409, "Another scan is still running. Try again in a moment."); return; }
      opening = true;
      try {
        const bytes = await readBody(request, limit);
        if (!bytes) { fail(response, 413, `The zip file is larger than ${formatBytes(limit)}. Start RepoReady with its path instead.`); return; }
        report = await options.scanZip({ name: fileName(request.headers["x-file-name"]), bytes });
        if (start === "shown") start = "hidden";
        sendSession(response);
      } catch (error) {
        fail(response, 422, error instanceof ScanProblem ? error.message : "The zip file could not be checked.");
      } finally {
        opening = false;
      }
    } else if (route === "POST /api/rescan") {
      if (!options.scan) { fail(response, 409, "No project was chosen when RepoReady was started."); return; }
      if (opening) { fail(response, 409, "Another scan is still running. Try again in a moment."); return; }
      running ??= options.scan().finally(() => { running = null; });
      try {
        report = await running;
        start = "shown";
        sendSession(response);
      } catch (error) {
        fail(response, 500, error instanceof ScanProblem ? error.message : "The scan failed.");
      }
    } else if (route === "GET /api/export") {
      if (!report) { fail(response, 409, "Open a project first."); return; }
      const format = url.searchParams.get("format");
      if (format === "svg") send(response, 200, JSON.stringify({ content: toBadge(report) }));
      else if (REPORT_FORMATS.includes(format as ReportFormat)) send(response, 200, JSON.stringify({ content: renderReport(report, format as ReportFormat) }));
      else fail(response, 400, "Unknown format.");
    } else {
      fail(response, 404, "Not found.");
    }
  };

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) fail(response, 500, "Request failed.");
      else response.end();
    }).finally(() => {
      // A body that was refused or not expected is thrown away.
      request.resume();
    });
  });
  server.requestTimeout = 30_000;
  const listen = (wanted: number): Promise<void> => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(wanted, "127.0.0.1", () => {
      resolve();
    });
  });
  try {
    await listen(options.port).catch((error: unknown) => {
      // Another dashboard is probably still open. Only a port that was asked for has to be that port.
      if (!options.anyPort || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
      return listen(0);
    });
  } catch (error) {
    throw new ScanProblem((error as NodeJS.ErrnoException).code === "EADDRINUSE" ? "The port is already in use. Choose another one with --port, or use --port 0." : "The dashboard server could not start.");
  }
  port = (server.address() as AddressInfo).port;
  const closed = new Promise<void>((resolve) => server.once("close", () => { resolve(); }));
  return {
    url: `http://127.0.0.1:${port}/#key=${token}`,
    port,
    token,
    close: () => {
      server.close();
      server.closeAllConnections();
      return closed;
    },
    closed,
  };
}
