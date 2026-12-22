import type { ReportFormat } from "../core/report/index.ts";
import type { Report } from "../core/types.ts";

export type ExportFormat = ReportFormat | "svg";

/** Where the dashboard gets its data: the local server, or the engine itself in the demo. */
export interface DataSource {
  demo: boolean;
  load(): Promise<Report>;
  rescan(): Promise<Report>;
  export(format: ExportFormat): Promise<string>;
}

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
  const call = async <T>(path: string, method = "GET"): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(path, { method, headers: { authorization: `Bearer ${key}` } });
    } catch {
      throw new Error("The RepoReady server is not running. Start it again with `repoready serve <folder>` and open the new link.");
    }
    const body = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "The request failed.");
    return body;
  };
  return {
    demo: false,
    load: () => call<Report>("/api/report"),
    rescan: () => call<Report>("/api/rescan", "POST"),
    export: async (format) => (await call<{ content: string }>(`/api/export?format=${format}`)).content,
  };
}

export async function demoDataSource(): Promise<DataSource> {
  const [{ audit }, { demoSource }, { parseConfig, CONFIG_FILE }, { renderReport }, { toBadge }] = await Promise.all([
    import("../core/engine.ts"),
    import("../demo/project.ts"),
    import("../core/config.ts"),
    import("../core/report/index.ts"),
    import("../core/report/badge.ts"),
  ]);
  let current: Report | null = null;
  const run = async (): Promise<Report> => {
    const source = demoSource();
    const file = source.files.find((entry) => entry.path === CONFIG_FILE);
    const config = parseConfig(file ? new TextDecoder().decode(await file.load()) : "{}");
    current = await audit(source, { config, generatedAt: new Date().toISOString() });
    return current;
  };
  return {
    demo: true,
    load: run,
    rescan: run,
    export: async (format) => {
      const report = current ?? (await run());
      return format === "svg" ? toBadge(report) : renderReport(report, format);
    },
  };
}
