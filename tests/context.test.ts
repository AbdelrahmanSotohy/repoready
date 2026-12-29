import { describe, expect, it } from "vitest";
import { FAKE, join, TOKENS } from "./helpers/fakes.ts";
import { auditFiles, CLEAN, MIT } from "./helpers/project.ts";

const found = async (path: string, content: string) =>
  (await auditFiles({ ...CLEAN, [path]: content })).findings.map((finding) => `${finding.severity} ${finding.ruleId.split("/")[1]}`);
const token = TOKENS["security/github-token"]?.[0] ?? "";
const long = `${FAKE.password}-${FAKE.password}`;

describe("surroundings of a match", () => {
  it.each([["LICENSE", `${MIT}\n${FAKE.email}`], ["vendor/LICENSE.md", FAKE.email], ["THIRD-PARTY-LICENSES", FAKE.email], ["AUTHORS", FAKE.email], ["src/a.js", `// Copyright (c) 2020 A <${FAKE.email}>`], ["src/b.js", ` * @author A <${FAKE.email}>`]])("treats an email in %s as a credit", async (path, content) => {
    expect(await found(path, content)).toEqual(["low email-address"]);
  });

  it.each(["src/a.js", "package.json.txt", "docs/notes.md", "src/licenses/list.ts"])("keeps an email in %s", async (path) => {
    expect(await found(path, FAKE.email)).toEqual(["medium email-address"]);
  });

  // The .gitignore finding belongs to Python projects.
  it.each(["tests/a.ts", "web/__tests__/a.js", "src/a.test.ts", "test_login.py", "pkg/login_test.go"])("lowers made-up looking values in %s", async (path) => {
    expect(await found(path, join('password = ', '"abc7xq"'))).toContain("medium sensitive-assignment");
    expect(await found(path, FAKE.email)).toContain("low email-address");
  });

  it("keeps tokens and long values in test files", async () => {
    expect(await found("tests/a.ts", token)).toEqual(["high github-token"]);
    expect(await found("tests/a.ts", `password = "${long}"`)).toEqual(["high sensitive-assignment"]);
    expect(await found("src/latest/a.ts", join('password = ', '"abc7xq"'))).toEqual(["high sensitive-assignment"]);
  });

  it("still finds an email of the personal rule pack in a license", async () => {
    const report = await auditFiles({ ...CLEAN, LICENSE: `${MIT}\n${FAKE.email}` }, { personal: { emails: [FAKE.email] } });
    expect(report.findings.map((finding) => finding.severity)).toContain("high");
  });

  it("ignores pieces of packed data", async () => {
    expect(await found("src/a.js", join('"OAO?O@', 'P.OAO"'))).toEqual([]);
  });
});
