import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { main, type Io } from "../src/cli/main.ts";
import { toTerminal } from "../src/cli/terminal.ts";
import { Redactor, splitEvidence } from "../src/core/redact.ts";
import { toBadge } from "../src/core/report/badge.ts";
import { renderReport, REPORT_FORMATS } from "../src/core/report/index.ts";
import { scan } from "../src/node/scan.ts";
import { auditDropped } from "../src/web/local.ts";
import { startServer } from "../src/server/server.ts";
import { FAKE, join, PATHS, TOKENS } from "./helpers/fakes.ts";
import { auditFiles, tempFolder, tempProject } from "./helpers/project.ts";
import { makeZip } from "./helpers/zip.ts";

/** Every raw value planted in the project below. None may appear in any output. */
const PERSONAL = { username: join("quill", "feather"), string: join("Vault", " Folder ", "Seven"), id: join("Q", "7755", "331") };
const RAW = [
  ...Object.values(TOKENS).flat(), FAKE.password, FAKE.user, FAKE.host, FAKE.email, FAKE.uaePhone, FAKE.uaeLocal, FAKE.usPhone,
  FAKE.account, FAKE.emiratesId, FAKE.studentId, FAKE.awsSecret, ...Object.values(PERSONAL),
];

function leakyFiles(): Record<string, string> {
  const token = TOKENS["security/github-token"]?.[0] ?? "";
  return {
    // The description is reused as a suggestion, so secrets in it are the most likely to escape.
    "README.md": `# ${FAKE.account} tool\n\nWrite to ${FAKE.email} or call ${FAKE.uaePhone} about this tool by ${PERSONAL.username} with ${token}.\n\n![x](${FAKE.account}/${PERSONAL.username}.png) [y](docs/${FAKE.email}.md)\n`,
    "src/tokens.ts": Object.values(TOKENS).flat().map((value) => `use("${value}");`).join("\n"),
    "src/personal.txt": [FAKE.uaePhone, FAKE.uaeLocal, FAKE.usPhone, FAKE.emiratesId, FAKE.studentId, PERSONAL.id, PERSONAL.string, ...Object.values(PATHS)].join("\n"),
    "app.env": `API_KEY=${FAKE.password}\nDATABASE_URL=postgres://${FAKE.user}:${FAKE.password}@${FAKE.host}/x\n`,
    "aws.ini": `aws_secret_access_key = "${FAKE.awsSecret}"\n`,
    [`docs/${PERSONAL.username}-${FAKE.email}.txt`]: "x",
    [`docs/${token}.txt`]: "x",
    [`${FAKE.account}/notes.txt`]: "x",
    "package.json": JSON.stringify({ dependencies: { "private-lib": `git+https://${FAKE.user}:${FAKE.password}@${FAKE.host}/lib.git`, [PERSONAL.username]: "1.0.0" } }),
    "requirements.txt": `lib @ https://${FAKE.user}:${FAKE.password}@${FAKE.host}/lib.whl\n`,
    "repoready.config.json": JSON.stringify({ idPatterns: [{ label: FAKE.account, format: "@########" }], suppressions: [{ rule: "privacy/phone-number", path: "src/personal.txt", reason: `Agreed with ${FAKE.email} and ${PERSONAL.username}` }] }),
    "repoready.personal.json": JSON.stringify({ usernames: [PERSONAL.username], strings: [PERSONAL.string], idFormats: ["@#######"] }),
  };
}

const squash = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Looks for fragments, not only whole values: any 9 letters or digits in a row, ignoring
 * punctuation. This catches values that were cut short or lost their underscores.
 */
function expectNoLeak(output: string, where: string): void {
  const text = squash(output);
  const leaked = RAW.flatMap((value, index) => {
    const raw = squash(value.replace(/^https:\/\/[^/]+/, ""));
    const size = Math.min(9, raw.length);
    return Array.from({ length: raw.length - size + 1 }, (_, at) => raw.slice(at, at + size)).some((part) => text.includes(part)) ? [index] : [];
  });
  // Only positions are printed, so a failure does not write the value to a CI log.
  expect(leaked.map((index) => `raw value ${index}`), where).toEqual([]);
}

const collect = () => {
  const text = { out: "", err: "" };
  const io: Io = { out: (part) => { text.out += part; }, err: (part) => { text.err += part; }, color: false };
  return { text, io };
};

describe("no output contains a raw value", () => {
  it("a zip checked in the browser", async () => {
    const zip = (files: Record<string, string>) => new Uint8Array(makeZip(Object.entries(files).map(([name, data]) => ({ name, data }))));
    const name = `${PERSONAL.username}-app.zip`;
    const report = await auditDropped(new File([zip(leakyFiles())], name));
    expect(report.findings.length).toBeGreaterThan(30);
    for (const format of REPORT_FORMATS) expectNoLeak(renderReport(report, format), format);
    expectNoLeak(JSON.stringify(report), "report");
    for (const broken of [zip({ "repoready.personal.json": `{"${PERSONAL.username}": ` }), zip({ "repoready.config.json": `{"${FAKE.account}": 1}` }), new Uint8Array(4)]) {
      const error: unknown = await auditDropped(new File([broken], name)).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(Error);
      expectNoLeak(String(error), "error");
    }
  });

  it("reports, terminal text and badge", async () => {
    const parent = tempFolder();
    const target = path.join(parent, `${PERSONAL.username}-app`);
    mkdirSync(target);
    for (const [name, content] of Object.entries(leakyFiles())) {
      mkdirSync(path.dirname(path.join(target, name)), { recursive: true });
      writeFileSync(path.join(target, name), content);
    }
    const report = await scan({ target });
    expect(report.findings.length).toBeGreaterThan(30);
    expect(report.suppressedCount).toBeGreaterThan(0);
    for (const format of REPORT_FORMATS) {
      const text = renderReport(report, format);
      expectNoLeak(text, format);
      expect(text).not.toContain(parent);
    }
    expectNoLeak(toTerminal(report, true), "terminal");
    expectNoLeak(toBadge(report), "badge");
  });

  it("zip reports", async () => {
    const file = path.join(tempFolder(), "x.zip");
    writeFileSync(file, makeZip(Object.entries(leakyFiles()).map(([name, data]) => ({ name, data }))));
    expectNoLeak(JSON.stringify(await scan({ target: file })), "zip");
  });

  it("command line output and errors", async () => {
    const target = tempProject(leakyFiles());
    const secretPath = path.join(tempFolder(), FAKE.account, `${FAKE.password}.json`);
    const broken = path.join(tempFolder(), "broken.json");
    writeFileSync(broken, `{"usernames": ["${PERSONAL.username}", ${FAKE.password}`);
    for (const args of [
      ["scan", target], ["scan", target, "--format", "md"], ["scan", secretPath], ["scan", target, "--personal", secretPath], ["scan", target, "--personal", broken],
      ["scan", target, "--config", broken], ["scan", target, `--${FAKE.password}`], [FAKE.password], ["scan", target, "--output", path.join(target, `${FAKE.password}.md`)], ["scan", target, "--format", FAKE.password],
    ]) {
      const { text, io } = collect();
      await main(args, io);
      expect(text.out + text.err).not.toBe("");
      expectNoLeak(text.out + text.err, `command ${args.length}`);
    }
  });

  it("dashboard API", async () => {
    const target = tempProject(leakyFiles());
    const assets = tempProject({ "index.html": "<!doctype html>" });
    const server = await startServer({ scan: () => scan({ target }), scanZip: (zip) => scan({ target: zip }), port: 0, assets });
    try {
      // The name of an opened zip is private data too.
      const zip = makeZip(Object.entries(leakyFiles()).map(([name, data]) => ({ name, data })));
      const opened = await fetch(`http://127.0.0.1:${server.port}/api/open`, { method: "POST", body: new Uint8Array(zip), headers: { authorization: `Bearer ${server.token}`, "x-file-name": encodeURIComponent(`${FAKE.email} ${FAKE.uaePhone}.zip`) } });
      expect(opened.status).toBe(200);
      expectNoLeak(await opened.text(), "open");
      expectNoLeak(await (await fetch(`http://127.0.0.1:${server.port}/api/export?format=md`, { headers: { authorization: `Bearer ${server.token}` } })).text(), "export of an opened zip");
      for (const [method, route] of [["GET", "report"], ["POST", "rescan"], ["GET", "export?format=md"], ["GET", "export?format=json"], ["GET", "export?format=html"], ["GET", "export?format=svg"], ["GET", `x?${FAKE.password}`]] as const) {
        const response = await fetch(`http://127.0.0.1:${server.port}/api/${route}`, { method, headers: { authorization: `Bearer ${server.token}` } });
        expectNoLeak(await response.text(), route);
      }
    } finally {
      await server.close();
    }
  });
});

describe("text that is reshaped before it is shown", () => {
  it("a suggested description that is cut anywhere", async () => {
    const values = [TOKENS["security/github-token"]?.[0], FAKE.uaePhone, FAKE.email, PATHS.windows, `postgres://${FAKE.user}:${FAKE.password}@${FAKE.host}/x`];
    for (let words = 0; words < 34; words++) {
      const report = await auditFiles({ "README.md": `# T\n\n${"word ".repeat(words)}**${values.join("** _and_ ")}** at the end\n` });
      expectNoLeak(JSON.stringify(report), `after ${words} words`);
    }
  });

  it("dependency versions and percent-encoded links", async () => {
    const url = `https://${FAKE.user}:${FAKE.password}@${FAKE.host}`;
    const report = await auditFiles({
      "README.md": `# T\n\n[x](docs/${FAKE.email.replace("@", "%40")}.md)\n`,
      "pyproject.toml": `[tool.poetry.dependencies]\nlib = { git = "${"https://git.example.com/".padEnd(50, "a")}", x = "${url}" }\n[project]\ndependencies = ["b @ ${url};c"]\n`,
      "platformio.ini": `[env:a]\nplatform = ${url}/x.git@1.0\nlib_deps =\n  ${url}/y.git\n`,
      "requirements.txt": `b @ ${url}/x.whl ; python_version > "3"\n`,
    });
    expect(report.dependencies).toHaveLength(3);
    expectNoLeak(JSON.stringify(report), "dependencies");
  });
});

describe("redactor", () => {
  it("replaces every spelling and leaves masks alone", () => {
    const redactor = new Redactor();
    redactor.add("My Folder/Sub", "personal path #1");
    redactor.add("path", "value");
    expect(redactor.clean("x my%20folder\\\\sub y")).toBe("x ‹personal path #1› y");
    expect(redactor.clean("‹personal path #1› path")).toBe("‹personal path #1› ‹value›");
  });

  it("replaces short account names only as whole words", () => {
    const redactor = new Redactor();
    redactor.add("ann", "account name");
    expect(redactor.clean("planning/ann/ANN_cv")).toBe("planning/‹account name›/‹account name›_cv");
  });

  it("removes control characters that could rewrite a terminal or hide a name", () => {
    expect(new Redactor().clean("a\u001b[2Jb\u202ec\n")).toBe("a\uFFFD[2Jb\uFFFDc\uFFFD");
  });

  it("splits evidence for display", () => {
    expect(splitEvidence("a = ‹value · 3 chars›!")).toEqual([{ text: "a = ", masked: false }, { text: "value · 3 chars", masked: true }, { text: "!", masked: false }]);
  });
});

describe("report escaping", () => {
  it("does not let file names inject markup", async () => {
    const report = await scan({ target: tempProject({ "a[x](y) `b`.log": "x" }) });
    const hostile = { ...report, project: { ...report.project, name: `<script>alert(1)</script>"'|` } };
    expect(renderReport(hostile, "html")).not.toContain("<script");
    const markdown = renderReport(hostile, "md");
    expect(markdown).not.toContain("<script");
    expect(markdown).toContain("a\\[x\\](y) \\`b\\`.log");
    expect(toBadge(hostile)).not.toContain("<script");
  });
});
