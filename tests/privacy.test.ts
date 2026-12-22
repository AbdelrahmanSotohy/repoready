import { describe, expect, it } from "vitest";
import { scanContent } from "../src/core/rules/content.ts";
import { FAKE, join, PATHS } from "./helpers/fakes.ts";
import { auditFiles, CLEAN, ruleIds } from "./helpers/project.ts";

const scan = (text: string, idPatterns: { label: string; format: string }[] = []) => scanContent(text, { path: "notes.txt", idPatterns }).matches;
const ids = (text: string) => scan(text).map((match) => match.ruleId);

describe("email addresses", () => {
  it("finds and masks an address", () => {
    const [match] = scan(`Contact ${FAKE.email}.`);
    expect(match?.ruleId).toBe("privacy/email-address");
    expect(match?.evidence).toBe(`‹email address · ${FAKE.email.length} chars›`);
  });

  it("finds an address used as a file name", () => {
    expect(ids(`docs/${FAKE.email}.md`)).toEqual(["privacy/email-address"]);
  });

  it.each(["app@1.min.js", "you@example.com.txt", "you@example.com", "test@sub.example.org", "a@b.test", "icon@2x.png", "1234+user@users.noreply.github.com", "git@github.com:a/b.git", join("your.name", "@company.com"), "@scope/package", "pkg@1.2.3"])("ignores %s", (text) => {
    expect(ids(text)).toEqual([]);
  });
});

describe("phone numbers", () => {
  it.each([
    FAKE.uaePhone, FAKE.uaeLocal, FAKE.usPhone,
    join("+971", "501234567"), join("00971", " 50 123 4567"), join("050", "1234567"), join("+971", " 4 ", "123 4567"),
    join("+44", " 20 ", "7946 0958"), join("+1", " 212-", "867-5309"),
  ])("finds %#", (phone) => {
    const matches = scan(`Call ${phone} today`);
    expect(matches.map((match) => match.ruleId)).toEqual(["privacy/phone-number"]);
    expect(matches[0]?.evidence).not.toMatch(/\d{4}/);
  });

  it.each(["2026-01-02 03:04:05", "1.2.3.4", "192.168.100.200", "id 1234567890123456", "0.0501234567", "0x0501234567", "+1 212 555 0142", "+971 50 000 0000", "v2.0.0+20260101", "a+1234567890", "1700000000000", "width: 1000px"])("ignores %s", (text) => {
    expect(ids(text)).toEqual([]);
  });
});

describe("personal paths", () => {
  it.each(Object.entries(PATHS))("finds a %s path and hides the account name", (_, path) => {
    const matches = scan(`open("${path}")`);
    expect(matches.map((match) => match.ruleId)).toEqual(["privacy/local-path"]);
    expect(matches[0]?.evidence).not.toContain(FAKE.account);
  });

  it("finds OneDrive folders", () => {
    const matches = scan(join("D:", "\\OneDrive - ", "Plant University", "\\report.docx"));
    expect(matches.map((match) => match.ruleId)).toEqual(["privacy/cloud-drive-path"]);
    expect(matches[0]?.evidence).not.toContain("Plant");
  });

  it.each(["C:\\Users\\<name>\\file", "C:\\Users\\%USERNAME%\\file", "C:\\Users\\Public\\file", "/home/runner/work/x", "/home/$USER/x", "https://site.dev/home/about/team", "/api/users/list", "C:\\Windows\\System32"])("ignores %s", (text) => {
    expect(ids(text)).toEqual([]);
  });
});

describe("identity numbers", () => {
  it("finds the Emirates ID format", () => {
    expect(ids(`ID ${FAKE.emiratesId}`)).toEqual(["privacy/id-number"]);
  });

  it("supports configured formats", () => {
    const matches = scan(`id=${FAKE.studentId};`, [{ label: "Student ID", format: "@########" }]);
    expect(matches.map((match) => match.ruleId)).toEqual(["privacy/id-number"]);
    expect(matches[0]?.evidence).not.toContain(FAKE.studentId);
    expect(scan(`x${FAKE.studentId}9`, [{ label: "Student ID", format: "@########" }])).toEqual([]);
  });
});

describe("personal rule pack", () => {
  const personal = { usernames: [FAKE.account], strings: ["Cloud Folder/My Stuff"], emails: [FAKE.email], idFormats: ["@########"], phoneFormats: ["###-###-####"] };

  it("matches text, other letter case, other slashes, file names and binary files", async () => {
    const wide = new Uint8Array(Buffer.from(`\u0001\u0000${FAKE.account}`, "utf16le"));
    const report = await auditFiles(
      { ...CLEAN, "a.txt": `by ${FAKE.account.toUpperCase()}`, "b.txt": "cloud folder\\\\my%20stuff", [`docs/${FAKE.account}_cv.txt`]: "x", "c.bin": wide, "d.txt": FAKE.studentId, "e.txt": FAKE.uaeLocal },
      { personal },
    );
    const paths = report.findings.filter((finding) => finding.ruleId === "privacy/personal-match").map((finding) => finding.path);
    expect(paths.sort()).toEqual(["a.txt", "b.txt", "c.bin", "d.txt", "docs/‹personal username #1›_cv.txt", "e.txt"]);
    expect(report.status).toBe("not-ready");
    const text = JSON.stringify(report).toLowerCase();
    for (const secret of [FAKE.account, FAKE.studentId, FAKE.uaeLocal, "my%20stuff", "cloud folder"]) expect(text).not.toContain(secret.toLowerCase());
  });

  it("is never scanned and must be ignored by git", async () => {
    const pack = JSON.stringify(personal);
    const exposed = await auditFiles({ ...CLEAN, "repoready.personal.json": pack }, { personal });
    expect(ruleIds(exposed, "repoready.personal.json")).toEqual(["privacy/personal-pack-exposed"]);
    const ignored = await auditFiles({ ...CLEAN, "repoready.personal.json": pack }, { personal, states: { "repoready.personal.json": "ignored" } });
    expect(ruleIds(ignored, "repoready.personal.json")).toEqual([]);
    for (const report of [exposed, ignored]) expect(JSON.stringify(report)).not.toContain(FAKE.account);
  });

  it("hides a personal string in the project name", async () => {
    const report = await auditFiles(CLEAN, { personal, name: `${FAKE.account}-app` });
    expect(report.project.name).toBe("‹personal username #1›-app");
  });

  it("never repeats file content in errors", async () => {
    await expect(async () => auditFiles(CLEAN, { personal: { usernames: [42, FAKE.account] } })).rejects.toThrow(/Entry 1 in section "usernames"/);
    const { parsePersonalPack } = await import("../src/core/personal.ts");
    for (const text of [`{"usernames": ["${FAKE.account}"`, `{"${FAKE.account}": []}`, `{"idFormats": ["${FAKE.account}"]}`, `"${FAKE.account}"`]) {
      let message = "";
      try {
        parsePersonalPack(text);
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain("personal rule pack");
      expect(message).not.toContain(FAKE.account);
    }
  });
});
