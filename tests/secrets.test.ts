import { describe, expect, it } from "vitest";
import { BASE64_THRESHOLD, isHighEntropy, shannonEntropy } from "../src/core/entropy.ts";
import { isPlaceholder } from "../src/core/placeholders.ts";
import { scanContent } from "../src/core/rules/content.ts";
import { FAKE, join, TOKENS } from "./helpers/fakes.ts";

const scan = (text: string, path = "src/app.ts") => scanContent(text, { path, idPatterns: [] }).matches;
const ids = (text: string, path?: string) => scan(text, path).map((match) => match.ruleId);

describe("credential patterns", () => {
  for (const [ruleId, samples] of Object.entries(TOKENS)) {
    it.each(samples.map((sample, index) => [index + 1, sample] as const))(`${ruleId} sample %i is found and masked`, (_, sample) => {
      const matches = scan(`const value = load("${sample}");`);
      expect(matches.map((match) => match.ruleId)).toEqual([ruleId]);
      expect(matches[0]?.evidence).not.toContain(sample.slice(8));
      expect(matches[0]?.column).toBe(21);
    });
  }

  it("does not match a token inside a longer word", () => {
    const token = TOKENS["security/aws-access-key"]?.[0] ?? "";
    expect(ids(`x${token}`)).toEqual([]);
    expect(ids(`${token}Z`)).toEqual([]);
  });

  it("finds a private key header", () => {
    expect(ids(FAKE.privateKeyHeader, "notes.txt")).toEqual(["security/private-key"]);
    expect(ids("-----BEGIN PUBLIC KEY-----")).toEqual([]);
  });

  it("finds an AWS secret key by its name", () => {
    expect(ids(`aws_secret_access_key = "${FAKE.awsSecret}"`)).toEqual(["security/aws-secret-key"]);
  });

  it("finds connection strings and URL credentials", () => {
    const [match] = scan(`postgres://${FAKE.user}:${FAKE.password}@${FAKE.host}:5432/app`);
    expect(match?.ruleId).toBe("security/connection-string");
    for (const secret of [FAKE.user, FAKE.password, FAKE.host]) expect(match?.evidence).not.toContain(secret);
    expect(ids(`git clone https://${FAKE.user}:${FAKE.password}@git.plantmail.dev/x.git`)).toEqual(["security/url-credentials"]);
  });

  it("finds Azure storage keys", () => {
    expect(ids(`AccountName=x;AccountKey=${FAKE.awsSecret}${FAKE.awsSecret}==;`)).toContain("security/azure-storage-key");
  });

  it("finds Wi-Fi passwords in sketches", () => {
    expect(ids(`WiFi.begin("HomeNet", "${FAKE.password}");`, "main.ino")).toEqual(["security/wifi-credentials"]);
    expect(ids(`WiFi.begin(ssid, password);`, "main.ino")).toEqual([]);
    expect(ids(`#define WIFI_PASSWORD "${join("two ", "words ", "here")}"`, "config.h")).toEqual(["security/sensitive-assignment"]);
  });
});

describe("sensitive assignments", () => {
  it.each([
    ["app.ts", `const API_KEY = "${FAKE.password}"`],
    ["app.ts", `const apiKey: string = '${FAKE.password}'`],
    ["app.py", `DB_PASSWORD = "${FAKE.password}"`],
    ["app.py", `config["secret_key"] = "${FAKE.password}"`],
    ["app.json", `"clientSecret": "${FAKE.password}"`],
    [".env", `PASSWORD=${FAKE.password}`],
    [".env", `export AUTH_TOKEN=${FAKE.password} # note`],
    ["conf.yml", `  password: ${FAKE.password}`],
    ["run.ps1", `$env:API_SECRET="${FAKE.password}"`],
  ])("flags %s: case", (path, text) => {
    expect(ids(text, path)).toEqual(["security/sensitive-assignment"]);
    expect(scan(text, path)[0]?.evidence).not.toContain(FAKE.password);
  });

  it.each([
    ["app.ts", `const password = getPassword();`],
    ["app.ts", `if (password === "") return;`],
    ["app.ts", `password: "Password is required"`],
    ["app.ts", `const TOKEN_URL = "https://auth.example.com/token"`],
    ["app.ts", `token: "token"`],
    ["app.ts", `tokenType: "bearer-token"`],
    ["app.ts", `const maxTokens = "4096000"`],
    ["app.ts", `secretary: "Someone Else"`],
    ["app.ts", `fetch(url, { credentials: "include" })`],
    ["app.ts", `lastToken = "?InterpolationInTemplate"`],
    ["package.json", `"@scope/canceltoken": "^1.0.0"`],
    ["app.py", `password = os.environ["DB_PASSWORD"]`],
    ["conf.yml", `password: \${DB_PASSWORD}`],
    ["ci.yml", `token: \${{ secrets.DEPLOY_TOKEN }}`],
    [".env", `SECRET_FILE=/run/secrets/app`],
    ["notes.md", `The token: remember to rotate it`],
  ])("ignores harmless code in %s: %s", (path, text) => {
    expect(ids(text, path)).toEqual([]);
  });
});

describe("placeholders", () => {
  it.each(["changeme", "your_key_here", "xxxxxxxx", "<token>", "EXAMPLE_VALUE", "${TOKEN}", "{{ token }}", "%TOKEN%", "00000000", "1234567890", "abc", "dummy-value", "replace-me", "******"])("%s is a placeholder", (value) => {
    expect(isPlaceholder(value)).toBe(true);
    expect(ids(`API_KEY="${value}"`)).toEqual([]);
  });

  it("does not treat a real-looking value as a placeholder", () => {
    expect(isPlaceholder(FAKE.password)).toBe(false);
  });

  it("ignores documentation tokens with the right shape", () => {
    expect(ids(join("ghp", "_", "x".repeat(36)))).toEqual([]);
    expect(ids(join("AKIA", "IOSFODNN7", "EXAMPLE"))).toEqual([]);
  });
});

describe("entropy", () => {
  it("computes Shannon entropy", () => {
    expect(shannonEntropy("")).toBe(0);
    expect(shannonEntropy("aaaa")).toBe(0);
    expect(shannonEntropy("abab")).toBe(1);
    expect(shannonEntropy("abcdefgh")).toBe(3);
  });

  it("uses the threshold as an inclusive limit", () => {
    // 24 characters: 21 single ones and one repeated three times gives about 4.39 bits.
    const below = "aaabcdefgABCDEFG12345678";
    const above = join("zabcdefgh", "ABCDEFGH", "1234567");
    expect(shannonEntropy(below)).toBeLessThan(BASE64_THRESHOLD);
    expect(isHighEntropy(below)).toBe(false);
    expect(shannonEntropy(above)).toBeGreaterThanOrEqual(BASE64_THRESHOLD);
    expect(isHighEntropy(above)).toBe(true);
  });

  const random = join("q7Zp2Lk9Xv4R", "b8Nc1Wd6Ty3", "Hf5Jg0Ms");
  it("reports random strings with low confidence", () => {
    expect(ids(`const blob = "${random}"`)).toEqual(["security/high-entropy-string"]);
  });

  it.each([
    ["a hash", `sha256: "${"0123456789abcdef".repeat(4)}"`],
    ["an integrity value", `integrity="sha512-${random}"`],
    ["a data URI", `src="data:image/png;base64,${random}"`],
    ["an alphabet", `const CHARS = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk"`],
    ["an identifier made of words", `"Importing_a_JSON_file_into_an_ECMAScript_module_123"`],
    ["a named hash", `"baseHash": "89ba57fa07876230a8da067603e79e30281af544"`],
    ["a long identifier", `someVeryLongFunctionNameThatKeepsGoing1()`],
    ["a path", `"src/components/Button2/Icon3/Large4/index"`],
  ])("ignores %s", (_, text) => {
    expect(ids(text)).toEqual([]);
  });

  it("ignores hashes in lockfiles but still finds tokens there", () => {
    const token = TOKENS["security/package-registry-token"]?.[0] ?? "";
    expect(ids(`"x": "${random}"`, "package-lock.json")).toEqual([]);
    expect(ids(`"resolved": "https://host/${token}"`, "package-lock.json")).toEqual(["security/package-registry-token"]);
  });
});

describe("scanning limits", () => {
  it("finds a secret deep inside one very long line and reports the right column", () => {
    const token = TOKENS["security/github-token"]?.[0] ?? "";
    for (const before of [3490, 3990, 50_000]) {
      const matches = scan(`${"a ".repeat(before / 2)}${token} ${"b ".repeat(3000)}`);
      expect(matches.map((match) => [match.ruleId, match.column])).toEqual([["security/github-token", before + 1]]);
    }
  });

  it("stays fast on hostile input", () => {
    const start = performance.now();
    for (const piece of ["a", "a.", "password", "-", "0", "eyJ", "a@", "[", "://a:", "+1 "]) scan(piece.repeat(200_000 / piece.length));
    expect(performance.now() - start).toBeLessThan(15_000);
  });
});
