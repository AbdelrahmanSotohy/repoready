import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toBadge } from "../core/report/badge.ts";
import { renderReport, REPORT_FORMATS, type ReportFormat } from "../core/report/index.ts";
import { ScanProblem, type Report } from "../core/types.ts";

export interface ServerOptions {
  /** Runs the scan that was chosen on the command line. The browser cannot choose another path. */
  scan: () => Promise<Report>;
  port: number;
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

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const assets = await loadAssets(options.assets ?? fileURLToPath(new URL("../web", import.meta.url)));
  const token = randomBytes(32).toString("base64url");
  const expected = digest(`Bearer ${token}`);
  let report = await options.scan();
  let running: Promise<Report> | null = null;
  let port = 0;

  const send = (response: ServerResponse, status: number, body: string | Buffer, type = "application/json; charset=utf-8"): void => {
    response.writeHead(status, { ...HEADERS, "Content-Type": type });
    response.end(body);
  };
  const fail = (response: ServerResponse, status: number, error: string): void => { send(response, status, JSON.stringify({ error })); };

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
      send(response, 200, JSON.stringify(report));
    } else if (route === "POST /api/rescan") {
      running ??= options.scan().finally(() => { running = null; });
      try {
        report = await running;
        send(response, 200, JSON.stringify(report));
      } catch (error) {
        fail(response, 500, error instanceof ScanProblem ? error.message : "The scan failed.");
      }
    } else if (route === "GET /api/export") {
      const format = url.searchParams.get("format");
      if (format === "svg") send(response, 200, JSON.stringify({ content: toBadge(report) }));
      else if (REPORT_FORMATS.includes(format as ReportFormat)) send(response, 200, JSON.stringify({ content: renderReport(report, format as ReportFormat) }));
      else fail(response, 400, "Unknown format.");
    } else {
      fail(response, 404, "Not found.");
    }
  };

  const server = createServer((request, response) => {
    request.resume();
    handle(request, response).catch(() => {
      if (!response.headersSent) fail(response, 500, "Request failed.");
      else response.end();
    });
  });
  server.requestTimeout = 30_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(new ScanProblem(error.code === "EADDRINUSE" ? "The port is already in use. Choose another one with --port, or use --port 0." : "The dashboard server could not start."));
    });
    server.listen(options.port, "127.0.0.1", resolve);
  });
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
