import { describe, expect, it } from "vitest";
import { IgnoreMatcher } from "../src/core/gitignore.ts";
import { readManifest } from "../src/core/rules/dependencies.ts";
import { detectLicense } from "../src/core/rules/license.ts";
import { analyzeReadme, relativeTarget } from "../src/core/rules/readme.ts";
import { auditFiles, CLEAN, GOOD_README, MIT, ruleIds } from "./helpers/project.ts";

describe("README", () => {
  it("accepts a complete README", async () => {
    const report = await auditFiles(CLEAN);
    expect(report.findings).toEqual([]);
    expect(report.status).toBe("ready");
    expect(report.score.overall).toBe(100);
  });

  it("reports missing parts", async () => {
    expect(ruleIds(await auditFiles({ LICENSE: MIT, ".gitignore": ".env" }))).toEqual(["documentation/readme-missing"]);
    expect(ruleIds(await auditFiles({ ...CLEAN, "README.md": "# Title\n" }))).toEqual(["documentation/readme-description", "documentation/readme-install", "documentation/readme-usage"]);
  });

  it("finds broken links and images with line numbers", async () => {
    const readme = `${GOOD_README}
![Screen](docs/missing.png)
[Guide](docs/guide.md) [Gone](docs/gone.md#part) [Out](../../secret.txt)
[![Thumb](docs/thumb.png)](docs/guide.md)
<img alt="x" src="docs/html.png">
[ref]: docs/ref.md
[Space](docs/with%20space.md) [Case](docs/GUIDE.md) [Folder](docs/) [Ignored](local.md)
[Web](https://example.com) [Mail](mailto:a@example.com) [Anchor](#usage) [Issues](../../issues)
\`[code](nope.md)\`
\`\`\`
[fenced](nope.md)
\`\`\`
<!-- [comment](nope.md) -->
`;
    const report = await auditFiles({ ...CLEAN, "README.md": readme, "docs/guide.md": "x", "docs/with space.md": "x", "local.md": "x" }, { states: { "local.md": "ignored" } });
    const list = report.findings.map((finding) => `${finding.line} ${finding.ruleId.split("/")[1]} ${finding.evidence}`);
    expect(list).toEqual([
      "13 missing-image docs/missing.png does not exist",
      "14 broken-link docs/gone.md does not exist",
      "14 broken-link ../../secret.txt points outside the project",
      "15 missing-image docs/thumb.png does not exist",
      "16 missing-image docs/html.png does not exist",
      "17 broken-link docs/ref.md does not exist",
      "18 broken-link docs/GUIDE.md exists with different letter case, which breaks on GitHub",
      "18 broken-link local.md exists here but is ignored by git, so it would be missing on GitHub",
    ]);
  });

  it("reads the title and description", () => {
    expect(analyzeReadme("Name\n====\n\n[![b](https://img.shields.io/x.svg)](x)\n\n> A **small** tool for [people](x) who test.\n")).toMatchObject({ title: "Name", description: "A small tool for people who test.", imageCount: 0 });
  });

  it("leaves links to other places alone", () => {
    for (const target of ["https://x.dev", "//x.dev/a", "mailto:x", "#a", "../../releases/latest"]) expect(relativeTarget(target)).toBeNull();
    expect(relativeTarget("a%20b.md?raw=true#x")).toBe("a b.md");
  });
});

describe("licenses", () => {
  it.each([
    ["MIT", MIT],
    ["Apache-2.0", "Apache License\nVersion 2.0, January 2004"],
    ["GPL-3.0", "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007"],
    ["GPL-2.0", "GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991"],
    ["AGPL-3.0", "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3"],
    ["LGPL-3.0", "GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3"],
    ["MPL-2.0", "Mozilla Public License Version 2.0"],
    ["BSD-3-Clause", "Redistribution and use in source and binary forms ... Neither the name of"],
    ["BSD-2-Clause", "Redistribution and use in source and binary forms"],
    ["Unlicense", "This is free and unencumbered software released into the public domain."],
  ])("detects %s", (name, text) => {
    expect(detectLicense(text)).toBe(name);
  });

  it("reports a missing or unknown license", async () => {
    expect(ruleIds(await auditFiles({ "README.md": GOOD_README, ".gitignore": ".env" }))).toEqual(["documentation/license-missing"]);
    const unknown = await auditFiles({ ...CLEAN, LICENSE: "All rights reserved." });
    expect(ruleIds(unknown)).toEqual(["documentation/license-unrecognized"]);
    expect(unknown.status).toBe("ready");
  });
});

describe("dependencies", () => {
  const read = (path: string, text: string, others: string[] = []) => readManifest(path, text, new Set(others));

  it("reads package.json and its lockfile", () => {
    const text = `{"dependencies":{"react":"^19"},"devDependencies":{"vite":"8.0.0"}}`;
    expect(read("web/package.json", text)).toMatchObject({ ecosystem: "npm", lockfile: false, dependencies: [{ name: "react", version: "^19" }, { name: "vite" }] });
    expect(read("web/package.json", text, ["pnpm-lock.yaml"])?.lockfile).toBe("pnpm-lock.yaml");
    expect(read("package.json", "{ broken")).toBeNull();
  });

  it("reads requirements.txt, pyproject.toml and platformio.ini", () => {
    expect(read("requirements.txt", "# note\nflask==3.1.0\n-r other.txt\nrequests[socks]>=2 ; python_version > '3'\nnumpy")?.dependencies.map((entry) => `${entry.name}|${entry.version}`)).toEqual(["flask|==3.1.0", "requests|>=2", "numpy|any"]);
    const pyproject = `[project]\nname = "x"\ndependencies = [\n  "flask>=3", # web\n  "rich",\n]\n[project.optional-dependencies]\ndev = ["pytest"]\n[tool.poetry.dependencies]\npython = "^3.12"\nhttpx = { version = "^0.27" }\n`;
    expect(read("pyproject.toml", pyproject, ["uv.lock"])).toMatchObject({ lockfile: "uv.lock", dependencies: [{ name: "flask" }, { name: "rich" }, { name: "pytest", group: "dev" }, { name: "httpx", version: "^0.27" }] });
    expect(read("platformio.ini", "[env:x]\nplatform = espressif32@6.9.0\nlib_deps =\n  a/Json@^7 ; note\n  b/Mqtt\nmonitor_speed = 115200\n")?.dependencies).toMatchObject([{ name: "espressif32", version: "6.9.0" }, { name: "a/Json", version: "^7" }, { name: "b/Mqtt", version: "any" }]);
  });
});

describe("gitignore prediction", () => {
  const ignores = (content: string, path: string) => {
    const matcher = new IgnoreMatcher();
    matcher.add("", content);
    return matcher.ignoresFile(path);
  };
  it.each([
    ["*.log", "a/b.log", true], ["/build", "build/x", true], ["/build", "src/build/x", false], ["node_modules/", "web/node_modules/a.js", true],
    ["cache/", "cache", false], ["*.env\n!demo.env", "demo.env", false], ["docs/**/tmp", "docs/a/b/tmp", true], ["a?c", "abc", true], ["[ab].txt", "a.txt", true],
    ["# note", "# note", false], ["foo", "foobar", false], ["", "x", false],
  ])("%j on %s is %s", (content, path, expected) => {
    expect(ignores(content, path)).toBe(expected);
  });
});

describe("hygiene", () => {
  it("flags junk, build output, logs, large files and folders that would be published", async () => {
    const report = await auditFiles(
      { ...CLEAN, "dist/app.js": "x", "dist/app.css": "x", "src/build/tool.ts": "x", "run.log": "x", "Thumbs.db": "x", "old.bak": "x", "big.bin": new Uint8Array(3000), "data.zip": new Uint8Array(4), "Readme2.md": "a", "README2.md": "b" },
      { config: { limits: { maxTextBytes: 1e6, maxImageBytes: 1e6, largeFileBytes: 2000, maxFiles: 1e4, maxTotalBytes: 1e8 } }, skipped: [{ path: "node_modules", reason: "dependency-folder", isDirectory: true, git: "tracked" }, { path: ".cache", reason: "cache-folder", isDirectory: true, git: "ignored" }] },
    );
    expect(report.findings.map((finding) => `${finding.path} ${finding.ruleId.slice(8)}`).sort()).toEqual([
      "Readme2.md case-conflict", "Thumbs.db os-junk", "big.bin large-file", "data.zip nested-archive", "dist build-output", "node_modules dependency-folder", "old.bak backup-file", "run.log log-file",
    ]);
  });

  it("flags sensitive files without showing content", async () => {
    const report = await auditFiles({ ...CLEAN, ".env.local": "A=1", ".env.example": "A=", "server.pem": "x", "credentials.json": "{}", "users.sqlite": "x", "cookies.txt": "x", "id_ed25519": "x", "tokenizer.json": "{}" });
    expect(report.findings.map((finding) => `${finding.path} ${finding.ruleId.slice(9)}`).sort()).toEqual([
      ".env.local env-file", "cookies.txt browser-session-file", "credentials.json credential-file", "id_ed25519 key-file", "server.pem key-file", "users.sqlite database-file",
    ]);
  });

  it("lists missing .gitignore patterns for the kind of project", async () => {
    const report = await auditFiles({ ...CLEAN, "app.py": "x", "package.json": "{}" });
    expect(report.findings.map((finding) => finding.evidence)).toEqual(["Not covered: node_modules/, __pycache__/"]);
  });
});
