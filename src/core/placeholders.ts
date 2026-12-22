import { shannonEntropy } from "./entropy.ts";

const EXACT = new Set([
  "password", "passwd", "pass", "pwd", "secret", "token", "apikey", "api_key", "api-key", "key", "value", "string",
  "admin", "root", "test", "testing", "dummy", "sample", "demo", "none", "null", "nil", "undefined", "true", "false",
  "todo", "tbd", "fixme", "redacted", "hidden", "empty", "default", "required", "optional", "bearer", "basic",
  "username", "user", "user:pass", "foobar", "foo", "bar",
]);

const CONTAINS =
  /x{4,}|\*{3,}|•{2,}|\.{3}|…|change[_-]?(?:me|this|it)|replace[_-]?(?:me|this|with)|your[_-]|[_-]your|yourpassword|yourkey|yoursecret|yourtoken|example|placeholder|dummy|insert[_-]|enter[_-]|_here\b|-here\b|goes[_-]?here|not[_-]?a[_-]?real|<[^>]*>|\$\{|\$\(|\{\{|%\w+%|process\.env|os\.environ|getenv|env\(|secrets\./i;

/** True for values that are clearly documentation stand-ins and not real credentials. */
export function isPlaceholder(value: string): boolean {
  const text = value.trim().replace(/^["'`]|["'`]$/g, "");
  if (text.length < 4) return true;
  if (EXACT.has(text.toLowerCase())) return true;
  if (CONTAINS.test(text)) return true;
  if (/^\$\w+$/.test(text)) return true;
  // One character repeated, such as 00000000 or --------.
  if (new Set(text.toLowerCase()).size <= 2) return true;
  // Counting sequences, such as 1234567890 or abcdef.
  if (isSequence(text)) return true;
  return false;
}

function isSequence(text: string): boolean {
  if (text.length < 6) return false;
  let steps = 0;
  for (let i = 1; i < text.length; i++) {
    const delta = text.charCodeAt(i) - text.charCodeAt(i - 1);
    if (delta === 1 || (text[i - 1] === "9" && text[i] === "0")) steps++;
  }
  return steps === text.length - 1;
}

/** Token bodies with almost no variety are documentation examples even when the prefix is right. */
export function isPlaceholderToken(token: string): boolean {
  const body = token.replace(/^[A-Za-z]+[_-]/, "");
  return CONTAINS.test(token) || shannonEntropy(body) < 2;
}
