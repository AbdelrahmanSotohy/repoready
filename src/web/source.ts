import type { ReportFormat } from "../core/report/index.ts";
import type { Dropped } from "./local.ts";
import type { Report, Session } from "../core/types.ts";

export type ExportFormat = ReportFormat | "svg";

/** Where the dashboard gets its data: the local server, or the engine itself in the demo. */
export interface DataSource {
  /** The public web page, which runs every check in the browser and starts with an example. */
  online: boolean;
  /** A project was open before the online page was reloaded. */
  forgotten: boolean;
  load(): Promise<Session>;
  /** Scans the project from the command line again, or goes back to the example. */
  rescan(): Promise<Session>;
  /** Scans a zip from this computer. The online page also takes folders. */
  open(item: Dropped, onProgress: (done: number, total: number) => void): Promise<Session>;
  export(format: ExportFormat): Promise<string>;
}

/** The server has the same limit. Checking it here avoids sending a file that will be refused. */
const MAX_ZIP_BYTES = 256 * 1024 * 1024;
const OPENED_KEY = "repoready-opened";
const STORAGE_KEY = "repoready-session";

/** Takes the session key out of the address bar, so it is not kept in history or copied by accident. */
function takeKey(): string {
  const match = /^#key=([\w-]+)$/.exec(location.hash);
  if (match?.[1]) {
    sessionStorage.setItem(STORAGE_KEY, match[1]);
    history.replaceState(null, "", "#/overview");
  }
  return sessionStorage.getItem(STORAGE_KEY) ?? "";
}

export function serverSource(): DataSource {
  const key = takeKey();
  const call = async <T>(path: string, method = "GET", extra: { body?: Blob; headers?: Record<string, string> } = {}): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(path, { method, headers: { authorization: `Bearer ${key}`, ...extra.headers }, ...(extra.body ? { body: extra.body } : {}) });
    } catch {
      throw new Error("The RepoReady server is not running. Start it again and open the new link.");
    }
    const body = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "The request failed.");
    return body;
  };
  return {
    online: false,
    forgotten: false,
    load: () => call<Session>("/api/report"),
    rescan: () => call<Session>("/api/rescan", "POST"),
    open: async (file) => {
      if (!(file instanceof File) || !/\.zip$/i.test(file.name)) throw new Error("Only .zip files can be opened here. Right-click a folder in File Explorer and choose Compress to make one.");
      if (file.size > MAX_ZIP_BYTES) throw new Error("This zip is larger than 256 MB. Start RepoReady with its path instead: repoready serve <zip>");
      // Reading it here first gives a clear message when the file was moved or is locked.
      const body = new Blob([await file.arrayBuffer().catch(() => { throw new Error("The file could not be read. Check that it still exists and is not open in another program."); })]);
      return call<Session>("/api/open", "POST", { body, headers: { "content-type": "application/zip", "x-file-name": encodeURIComponent(file.name) } });
    },
    export: async (format) => (await call<{ content: string }>(`/api/export?format=${format}`)).content,
  };
}

export async function demoDataSource(): Promise<DataSource> {
  const [{ audit }, { demoSource }, { parseConfig, CONFIG_FILE }, { renderReport }, { toBadge }, { auditDropped }] = await Promise.all([
    import("../core/engine.ts"),
    import("../demo/project.ts"),
    import("../core/config.ts"),
    import("../core/report/index.ts"),
    import("../core/report/badge.ts"),
    import("./local.ts"),
  ]);
  // The page keeps no project data. It only remembers that there was one, because showing the
  // example in its place after a reload would be misleading.
  const forgotten = sessionStorage.getItem(OPENED_KEY) !== null;
  sessionStorage.removeItem(OPENED_KEY);
  if (forgotten) history.replaceState(null, "", "#/");
  let current: Report | null = null;
  const run = async (): Promise<Session> => {
    const source = demoSource();
    const file = source.files.find((entry) => entry.path === CONFIG_FILE);
    const config = parseConfig(file ? new TextDecoder().decode(await file.load()) : "{}");
    current = await audit(source, { config, generatedAt: new Date().toISOString() });
    return { report: current, start: "shown" };
  };
  return {
    online: true,
    forgotten,
    load: run,
    rescan: () => {
      sessionStorage.removeItem(OPENED_KEY);
      return run();
    },
    open: async (item, onProgress) => {
      current = await auditDropped(item, onProgress);
      sessionStorage.setItem(OPENED_KEY, "yes");
      return { report: current, start: "hidden" };
    },
    export: async (format) => {
      if (!current) await run();
      const report = current as Report;
      return format === "svg" ? toBadge(report) : renderReport(report, format);
    },
  };
}
