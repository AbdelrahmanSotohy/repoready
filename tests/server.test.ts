import { request } from "node:http";
import { networkInterfaces } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "../src/cli/main.ts";
import type { Session } from "../src/core/types.ts";
import { scan } from "../src/node/scan.ts";
import { startServer, type RunningServer } from "../src/server/server.ts";
import { CLEAN, tempProject, writeFiles } from "./helpers/project.ts";
import { makeZip } from "./helpers/zip.ts";

const LIMIT = 64 * 1024;
let server: RunningServer;
let project: string;

beforeAll(async () => {
  project = tempProject(CLEAN);
  server = await startServer({ scan: () => scan({ target: project }), scanZip: (zip) => scan({ target: zip }), maxDroppedBytes: LIMIT, port: 0, assets: tempProject({ "index.html": "<!doctype html><title>x</title>", "assets/a.js": "1", "notes.secret": "x" }) });
});
afterAll(() => server.close());

/** fetch does not allow a custom Host header, so requests are made with node:http. */
function call(path: string, { method = "GET", headers = {}, host = "127.0.0.1", body: content, port = server.port }: { method?: string; headers?: Record<string, string>; host?: string; body?: Buffer; port?: number } = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const message = request({ host, port, path, method, headers, timeout: 3000 }, (response) => {
      let body = "";
      response.setEncoding("utf8").on("data", (part: string) => { body += part; }).on("end", () => { resolve({ status: response.statusCode ?? 0, body, headers: response.headers }); });
    });
    message.on("error", reject).on("timeout", () => message.destroy(new Error("timeout")));
    message.end(content);
  });
}
const auth = () => ({ authorization: `Bearer ${server.token}` });

describe("access", () => {
  it("needs the session token for the API", async () => {
    expect((await call("/api/report")).status).toBe(401);
    expect((await call("/api/report", { headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    expect((await call(`/api/report?key=${server.token}`)).status).toBe(401);
    expect((await call("/api/report", { headers: auth() })).status).toBe(200);
  });

  it("rejects other hosts and origins, even with the token", async () => {
    expect((await call("/api/report", { headers: { ...auth(), host: "evil.example" } })).status).toBe(403);
    expect((await call("/", { headers: { host: `evil.example:${server.port}` } })).status).toBe(403);
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1:1", `https://127.0.0.1:${server.port}`]) expect((await call("/api/report", { headers: { ...auth(), origin } })).status).toBe(403);
    expect((await call("/api/report", { headers: { ...auth(), "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await call("/api/report", { headers: { ...auth(), origin: `http://127.0.0.1:${server.port}`, "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });

  it("sends no CORS headers and a strict content policy", async () => {
    const { headers } = await call("/", { method: "GET" });
    expect(Object.keys(headers).filter((name) => name.startsWith("access-control"))).toEqual([]);
    expect(headers["content-security-policy"]).toContain("default-src 'none'");
    expect((await call("/api/report", { method: "OPTIONS", headers: auth() })).status).toBe(404);
  });

  it("listens on the loopback address only", async () => {
    const address = Object.values(networkInterfaces()).flat().find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
    if (address) await expect(call("/", { host: address })).rejects.toThrow();
  });

  it("keeps the token out of the part of the link that is sent to servers", () => {
    expect(new URL(server.url).hash).toBe(`#key=${server.token}`);
    expect(server.token.length).toBeGreaterThanOrEqual(43);
  });
});

describe("routes", () => {
  it("serves only the built dashboard files", async () => {
    expect((await call("/")).body).toContain("<title>");
    expect((await call("/assets/a.js")).status).toBe(200);
    for (const path of ["/notes.secret", "/../package.json", "/..%2fpackage.json", "/assets/..%5c..%5cx", "/C:/Windows/win.ini", "/README.md", "//etc/passwd"]) expect((await call(path)).status, path).toBe(404);
  });

  it("has no route that reads a file or picks a folder", async () => {
    for (const path of ["/api/file?path=README.md", "/api/read", "/api/scan?path=/"]) expect((await call(path, { headers: auth() })).status).toBe(404);
    expect((await call("/api/export?format=../../x", { headers: auth() })).status).toBe(400);
  });

  it("scans the same project again and exports the current report", async () => {
    writeFiles(project, { "run.log": "x" });
    const { status, body } = await call("/api/rescan", { method: "POST", headers: auth() });
    expect(status).toBe(200);
    expect((JSON.parse(body) as Session).report?.counts.low).toBe(1);
    const { content } = JSON.parse((await call("/api/export?format=md", { headers: auth() })).body) as { content: string };
    expect(content).toContain("run.log");
  });
});

describe("opening a zip in the dashboard", () => {
  const open = (body: Buffer, headers: Record<string, string> = {}) => call("/api/open", { method: "POST", body, headers: { ...auth(), "x-file-name": "demo.zip", ...headers } });
  const zip = makeZip([{ name: "demo/README.md", data: CLEAN["README.md"] ?? "" }, { name: "demo/run.log", data: "x" }]);

  it("scans it, exports it and goes back to the first project", async () => {
    const opened = JSON.parse((await open(zip)).body) as Session;
    expect(opened.report?.project).toMatchObject({ name: "demo", kind: "zip" });
    expect(opened.report?.findings.some((finding) => finding.path === "run.log")).toBe(true);
    expect(opened.start).toBe("hidden");
    expect((JSON.parse((await call("/api/report", { headers: auth() })).body) as Session).report?.project.name).toBe("demo");
    expect((await call("/api/export?format=md", { headers: auth() })).body).toContain("RepoReady report: demo");
    const back = JSON.parse((await call("/api/rescan", { method: "POST", headers: auth() })).body) as Session;
    expect(back).toMatchObject({ start: "shown", report: { project: { kind: "folder" } } });
  });

  it("is protected like every other route", async () => {
    expect((await open(zip, { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await open(zip, { origin: "https://evil.example" })).status).toBe(403);
    expect((await open(zip, { host: "evil.example" })).status).toBe(403);
    expect((await call("/api/open", { headers: auth() })).status).toBe(404);
  });

  it("never treats the name as a path", async () => {
    for (const name of ["../../secret/demo.zip", "D:\\work\\demo.zip", "/etc/demo.zip"]) {
      const { status, body } = await open(zip, { "x-file-name": encodeURIComponent(name) });
      expect(status).toBe(200);
      expect((JSON.parse(body) as Session).report?.project.name).toBe("demo");
    }
    expect((await open(zip, { "x-file-name": "%E0%A4%A" })).status).toBe(200);
  });

  it("refuses large, damaged and other files and keeps the last report", async () => {
    await open(zip);
    expect((await open(Buffer.alloc(LIMIT + 1))).status).toBe(413);
    // Without a length the size is counted while the file arrives.
    expect((await open(Buffer.alloc(LIMIT + 1), { "transfer-encoding": "chunked" })).status).toBe(413);
    for (const bytes of [Buffer.alloc(0), Buffer.from("not a zip"), zip.subarray(0, zip.length - 30)]) expect((await open(bytes)).status).toBe(422);
    expect((JSON.parse((await call("/api/report", { headers: auth() })).body) as Session).report?.project.name).toBe("demo");
  });

  it("applies the same zip limits as the command line", async () => {
    const { body } = await open(makeZip([{ name: "a/../../x.txt", data: "x" }, { name: "bomb.txt", data: Buffer.alloc(30 * 1024 * 1024) }, { name: "ok.txt", data: "x" }]));
    const { report } = JSON.parse(body) as Session;
    expect(report?.status).toBe("incomplete");
    expect(report?.coverage.skippedByReason.map((entry) => entry.reason).sort()).toEqual(["limit-reached", "unsafe-archive-entry"]);
  });

  it("works without a first project", async () => {
    const empty = await startServer({ scanZip: (file) => scan({ target: file }), port: 0, assets: tempProject({ "index.html": "x" }) });
    const headers = { authorization: `Bearer ${empty.token}` };
    try {
      expect(JSON.parse((await call("/api/report", { headers, port: empty.port })).body)).toEqual({ report: null, start: "none" });
      expect((await call("/api/export?format=md", { headers, port: empty.port })).status).toBe(409);
      expect((await call("/api/rescan", { method: "POST", headers, port: empty.port })).status).toBe(409);
      expect((JSON.parse((await call("/api/open", { method: "POST", headers, body: zip, port: empty.port })).body) as Session).start).toBe("none");
    } finally {
      await empty.close();
    }
  });
});

describe("serve command", () => {
  const io = (ports: number[], opened: string[] = []) => ({ out: () => undefined, err: () => undefined, color: false, assets: tempProject({ "index.html": "x" }), openLink: (url: string) => { opened.push(url); }, onServer: (running: RunningServer) => { ports.push(running.port); void running.close(); } });

  it("starts without a project and opens the link only when asked", async () => {
    const [ports, opened] = [[] as number[], [] as string[]];
    expect(await main(["serve", "--port", "0"], io(ports, opened))).toBe(0);
    expect(opened).toEqual([]);
    expect(await main(["serve", "--port", "0", "--open"], io(ports, opened))).toBe(0);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#key=/);
  });

  it("picks a free port when the usual one is taken, but not when a port was asked for", async () => {
    const ports: number[] = [];
    const first = await startServer({ scanZip: (file) => scan({ target: file }), port: 0, assets: tempProject({ "index.html": "x" }) });
    try {
      const second = await startServer({ scanZip: (file) => scan({ target: file }), port: first.port, anyPort: true, assets: tempProject({ "index.html": "x" }) });
      expect(second.port).not.toBe(first.port);
      await second.close();
      expect(await main(["serve", "--port", String(first.port)], io(ports))).toBe(2);
      expect(ports).toEqual([]);
    } finally {
      await first.close();
    }
  });

  it("prints the link and stops cleanly", async () => {
    let out = "";
    const code = await main(["serve", project, "--port", "0"], { out: (text) => { out += text; }, err: () => undefined, color: false, assets: tempProject({ "index.html": "x" }), onServer: (running) => { void running.close(); } });
    expect(code).toBe(0);
    expect(out).toMatch(/^RepoReady dashboard: http:\/\/127\.0\.0\.1:\d+\/#key=/);
  });
});
