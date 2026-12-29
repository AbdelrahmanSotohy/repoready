import type { Severity } from "../types.ts";
import { basename } from "../text.ts";
import type { RawMatch } from "./content.ts";

const CREDIT_FILE = /^(?:.*licen[cs]es?|copying|notice|third[-_ ]?party.*|authors|contributors|credits|patents)(?:[.-][\w.-]+)?$/i;
const CREDIT_LINE = /copyright|\(c\)|©|@author\b/i;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures?|__fixtures__|testdata|mocks?|__mocks__)\/|\.(?:test|spec)\.[a-z]+$|(?:^|\/)test_[^/]+\.py$|_test\.(?:go|py|dart|exs)$/i;
/** Passwords made up for a test are short. A longer value deserves the full warning everywhere. */
const SHORT_VALUE = 12;

/**
 * Lowers a finding where its surroundings make an accident unlikely. Nothing is hidden: the
 * finding stays in the report and says why it counts less. Recognizable tokens are never lowered.
 */
export function weigh({ ruleId, secrets }: RawMatch, path: string, line: string): { severity: Severity; note: string } | null {
  if (ruleId === "privacy/email-address" && (CREDIT_FILE.test(basename(path)) || CREDIT_LINE.test(line))) return { severity: "low", note: "in an author credit" };
  if (!TEST_FILE.test(path)) return null;
  if (ruleId === "privacy/email-address" || ruleId === "privacy/phone-number") return { severity: "low", note: "in a test file" };
  if (ruleId !== "security/sensitive-assignment" && ruleId !== "security/url-credentials") return null;
  const value = secrets.find(({ label }) => label === "value" || label === "password")?.value ?? "";
  return value.length < SHORT_VALUE ? { severity: "medium", note: "in a test file" } : null;
}
