import { request } from "node:http";
import { networkInterfaces } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "../src/cli/main.ts";
import type { Report } from "../src/core/types.ts";
import { scan } from "../src/node/scan.ts";
import { startServer, type RunningServer } from "../src/server/server.ts";
import { CLEAN, tempProject, writeFiles } from "./helpers/project.ts";

let server: RunningServer;
let project: string;

beforeAll(async () => {
  project = tempProject(CLEAN);
  server = await startServer({ scan: () => scan({ target: project }), port: 0, assets: tempProject({ "index.html": "<!doctype html><title>x</title>", "assets/a.js": "1", "notes.secret": "x" }) });
});
afterAll(() => server.close());

/** fetch does not allow a custom Host header, so requests are made with node:http. */
function call(path: string, { method = "GET", headers = {}, host = "127.0.0.1" }: { method?: string; headers?: Record<string, string>; host?: string } = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const message = request({ host, port: server.port, path, method, headers, timeout: 3000 }, (response) => {
      let body = "";
      response.setEncoding("utf8").on("data", (part: string) => { body += part; }).on("end", () => { resolve({ status: response.statusCode ?? 0, body, headers: response.headers }); });
    });
    message.on("error", reject).on("timeout", () => message.destroy(new Error("timeout")));
    message.end();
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
    expect((JSON.parse(body) as Report).counts.low).toBe(1);
    const { content } = JSON.parse((await call("/api/export?format=md", { headers: auth() })).body) as { content: string };
    expect(content).toContain("run.log");
  });
});

describe("serve command", () => {
  it("prints the link and stops cleanly", async () => {
    let out = "";
    const code = await main(["serve", project, "--port", "0"], { out: (text) => { out += text; }, err: () => undefined, color: false, assets: tempProject({ "index.html": "x" }), onServer: (running) => { void running.close(); } });
    expect(code).toBe(0);
    expect(out).toMatch(/^RepoReady dashboard: http:\/\/127\.0\.0\.1:\d+\/#key=/);
  });
});
