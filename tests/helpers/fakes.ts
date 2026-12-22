/**
 * Fake credentials and personal data. Each value is joined from pieces, so no file in this
 * repository contains something that looks like a credential.
 */
export const join = (...parts: string[]): string => parts.join("");

const BODY = join("Fk3Zq8Xw1Lm5T", "b7Rv2Hn9Jc4Yd", "6Gp0SaUeKoIi"); // 38 varied characters
const body = (length: number): string => (BODY + BODY.split("").reverse().join("") + BODY.repeat(6)).slice(0, length);

export const TOKENS: Record<string, string[]> = {
  "security/aws-access-key": [join("AKIA", "FK3ZQ8XW", "1LM5TB7R"), join("ASIA", "FK3ZQ8XW", "1LM5TB7R")],
  "security/github-token": [join("ghp", "_", body(36)), join("gho", "_", body(36)), join("github", "_pat_", body(60))],
  "security/gitlab-token": [join("glpat", "-", body(20))],
  "security/google-api-key": [join("AI", "za", body(35))],
  "security/google-oauth-secret": [join("GOC", "SPX-", body(28))],
  "security/slack-token": [join("xox", "b-", "1234567890-", body(24))],
  "security/webhook-url": [
    join("https://hooks.", "slack.com/services/", "T0FAKE123/", "B0FAKE123/", body(24)),
    join("https://discord", ".com/api/webhooks/", "123456789012345678/", body(68)),
  ],
  "security/stripe-key": [join("sk", "_live_", body(24)), join("rk", "_test_", body(24))],
  "security/ai-provider-key": [join("sk-", "ant-", body(40)), join("sk-", "proj-", body(48)), join("sk", "-", body(48)), join("hf", "_", body(34))],
  "security/messaging-api-key": [join("SG", ".", body(22), ".", body(43)), join("1234567890", ":AA", body(33))],
  "security/package-registry-token": [join("npm", "_", body(36)), join("pypi-", "AgEIcHlwaS5vcmc", body(60))],
  "security/json-web-token": [join("eyJ", body(20), ".", "eyJ", body(30), ".", body(43))],
};

export const FAKE = {
  password: join("Tr0ub", "4dor", "-zebra"),
  user: join("svc", "account9"),
  host: join("db7.", "plantmail.dev"),
  email: join("jane.roe", "@", "plantmail.dev"),
  uaePhone: join("+971", " 50 ", "123", " 4567"),
  uaeLocal: join("050", "-123-", "4567"),
  usPhone: join("(212) ", "867", "-5309"),
  account: join("zed", "qwerty"),
  emiratesId: join("784", "-1990-", "1234567", "-1"),
  studentId: join("S", "2099", "0042"),
  awsSecret: join("Fk3Zq8Xw1Lm5Tb7R", "/v2Hn9Jc4Yd6Gp0", "SaUeKoI+x"),
  privateKeyHeader: join("-----BEGIN ", "RSA PRIVATE", " KEY-----"),
};
export const PATHS = {
  windows: join("C:", "\\Users\\", FAKE.account, "\\Documents\\thing.txt"),
  windowsEscaped: join("C:", "\\\\Users\\\\", FAKE.account, "\\\\thing.txt"),
  windowsSlash: join("c:", "/Users/", FAKE.account, "/thing.txt"),
  mac: join("/Us", "ers/", FAKE.account, "/thing.txt"),
  linux: join("/ho", "me/", FAKE.account, "/thing.txt"),
};
