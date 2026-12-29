import { describe, expect, it } from "vitest";
import { crc32 as nodeCrc32 } from "node:zlib";
import { defaultConfig, parseConfig } from "../src/core/config.ts";
import { scan } from "../src/node/scan.ts";
import { auditDropped, crc32, openDropped } from "../src/web/local.ts";
import { TOKENS } from "./helpers/fakes.ts";
import { CLEAN, ruleIds, tempProject } from "./helpers/project.ts";

const token = TOKENS["security/github-token"]?.[0] ?? "";
const PORTION = 100;

/** Behaves like the folder a browser hands out: callbacks, and at most 100 entries at a time. */
function folderEntry(name: string, files: Record<string, string>, broken = ""): FileSystemDirectoryEntry {
  const children = new Map<string, Record<string, string> | string>();
  for (const [path, content] of Object.entries(files)) {
    const [head = "", ...rest] = path.split("/");
    if (rest.length === 0) children.set(head, content);
    else children.set(head, { ...(children.get(head) as Record<string, string> | undefined), [rest.join("/")]: content });
  }
  const entries = [...children].map(([child, value]) =>
    typeof value === "string"
      ? { name: child, isFile: true, isDirectory: false, file: (done: (file: File) => void, fail: (error: Error) => void) => { if (child === broken) fail(new Error("gone")); else done(new File([value], child)); } }
      : folderEntry(child, value, broken));
  return {
    name, isFile: false, isDirectory: true,
    createReader: () => {
      let at = 0;
      return { readEntries: (done: (list: unknown[]) => void, fail: (error: Error) => void) => { if (name === broken) fail(new Error("locked")); else done(entries.slice(at, (at += PORTION))); } };
    },
  } as unknown as FileSystemDirectoryEntry;
}

describe("a folder dropped on the web page", () => {
  const files = {
    ...CLEAN, ".gitignore": `${CLEAN[".gitignore"] ?? ""}\nprivate/\n*.secret\n`, "src/a.ts": token, "private/b.ts": token, "c.secret": token,
    "sub/.gitignore": "local.txt\n", "sub/local.txt": token, "sub/deep/x.txt": token, "node_modules/x/index.js": "x", ".git/config": token, "old.bak": "x",
  };

  it("gives the same findings as the command line does without git", async () => {
    const web = await auditDropped(folderEntry("app", files));
    const local = await scan({ target: tempProject(files), git: () => Promise.resolve({ kind: "no-git" }) });
    expect(web.findings).toEqual(local.findings);
    expect(web.inventory).toEqual(local.inventory);
    expect(web.score).toEqual(local.score);
    expect(ruleIds(web, "sub/deep/x.txt")).toEqual(["security/github-token"]);
    expect(web.project).toEqual({ name: "app", kind: "folder" });
    expect(web.git).toMatchObject({ mode: "gitignore-only", gitAvailable: false });
  });

  it("reads folders with more entries than one portion", async () => {
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, index) => [`data/${index}.txt`, index === 249 ? token : "x"]));
    const report = await auditDropped(folderEntry("app", { ...CLEAN, ...many }));
    expect(report.coverage.totalFiles).toBe(Object.keys(CLEAN).length + 250);
    expect(ruleIds(report)).toContain("security/github-token");
  });

  it("applies the settings of the project and stops at the file limit", async () => {
    const report = await auditDropped(folderEntry("app", { ...CLEAN, "vendor/a.ts": token, "repoready.config.json": JSON.stringify({ excludeFolders: ["vendor"] }) }));
    expect(ruleIds(report)).not.toContain("security/github-token");
    const limited = await openDropped(folderEntry("app", { a: "1", b: "2", c: "3" }), parseConfig('{"limits":{"maxFiles":2}}'));
    expect(limited.files).toHaveLength(2);
    expect(limited.skipped).toMatchObject([{ path: "c", reason: "limit-reached" }]);
  });

  it("is incomplete when something cannot be read", async () => {
    for (const broken of ["src", "gone.txt"]) {
      const report = await auditDropped(folderEntry("app", { ...CLEAN, "src/a.ts": "x", "gone.txt": "x" }, broken));
      expect(report.status, broken).toBe("incomplete");
    }
    await expect(openDropped(folderEntry("app", {}, "app"), defaultConfig())).rejects.toThrow("The folder cannot be read.");
  });

  it("explains single files", () => {
    expect(() => auditDropped(new File(["x"], "notes.txt"))).toThrow(/Drop a \.zip file or a whole folder/);
  });
});

it("computes the same checksum as Node", () => {
  const bytes = Uint8Array.from({ length: 5000 }, (_, index) => (index * 7919) & 255);
  for (const part of [bytes, bytes.subarray(3, 260), new Uint8Array()]) expect(crc32(part)).toBe(nodeCrc32(part));
});
