import { isHighEntropy } from "../entropy.ts";
import { isPlaceholder, isPlaceholderToken } from "../placeholders.ts";
import { mask } from "../redact.ts";
import { templatePattern } from "../template.ts";
import { basename, extension, textWindows } from "../text.ts";

/** A raw match. It never leaves the engine: `secrets` goes to the redactor and `evidence` is masked. */
export interface RawMatch {
  ruleId: string;
  line: number;
  column: number;
  start: number;
  end: number;
  evidence: string;
  secrets: { value: string; label: string }[];
}

export interface ContentContext {
  path: string;
  idPatterns: readonly { label: string; format: string }[];
}

interface Candidate {
  ruleId: string;
  /** Lower wins when two candidates overlap. */
  rank: number;
  start: number;
  end: number;
  evidence: string;
  secrets: { value: string; label: string }[];
}

interface TokenRule {
  id: string;
  label: string;
  pattern: RegExp;
}

const B = "(?<![A-Za-z0-9_-])";
const E = "(?![A-Za-z0-9_-])";

const TOKENS: readonly TokenRule[] = [
  { id: "security/aws-access-key", label: "AWS access key", pattern: new RegExp(`${B}(?:AKIA|ASIA)[0-9A-Z]{16}${E}`, "g") },
  { id: "security/github-token", label: "GitHub token", pattern: new RegExp(`${B}(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})${E}`, "g") },
  { id: "security/gitlab-token", label: "GitLab token", pattern: new RegExp(`${B}gl(?:pat|dt|rt|ptt)-[A-Za-z0-9_-]{20,128}${E}`, "g") },
  { id: "security/google-api-key", label: "Google API key", pattern: new RegExp(`${B}AIza[0-9A-Za-z_-]{35}${E}`, "g") },
  { id: "security/google-oauth-secret", label: "Google OAuth secret", pattern: new RegExp(`${B}GOCSPX-[A-Za-z0-9_-]{28}${E}`, "g") },
  { id: "security/slack-token", label: "Slack token", pattern: new RegExp(`${B}xox[abeoprs]-[A-Za-z0-9-]{10,250}${E}`, "g") },
  { id: "security/webhook-url", label: "webhook URL", pattern: /https:\/\/(?:hooks\.slack\.com\/services\/T[A-Za-z0-9]{6,14}\/B[A-Za-z0-9]{6,14}\/[A-Za-z0-9]{16,48}|(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9_-]{50,90})/g },
  { id: "security/stripe-key", label: "Stripe key", pattern: new RegExp(`${B}[rs]k_(?:live|test)_[A-Za-z0-9]{16,247}${E}`, "g") },
  { id: "security/ai-provider-key", label: "AI provider key", pattern: new RegExp(`${B}(?:sk-ant-[A-Za-z0-9_-]{24,200}|sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{24,250}|sk-[A-Za-z0-9]{40,64}|hf_[A-Za-z0-9]{30,64})${E}`, "g") },
  { id: "security/messaging-api-key", label: "messaging service key", pattern: new RegExp(`${B}(?:SG\\.[A-Za-z0-9_-]{16,32}\\.[A-Za-z0-9_-]{32,64}|key-[0-9a-f]{32}|SK[0-9a-f]{32}|\\d{8,10}:AA[A-Za-z0-9_-]{32,34})${E}`, "g") },
  { id: "security/package-registry-token", label: "registry token", pattern: new RegExp(`${B}(?:npm_[A-Za-z0-9]{36}|pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,250})${E}`, "g") },
  { id: "security/json-web-token", label: "JSON Web Token", pattern: new RegExp(`${B}eyJ[A-Za-z0-9_-]{10,1200}\\.eyJ[A-Za-z0-9_-]{10,2000}\\.[A-Za-z0-9_-]{10,700}`, "g") },
];

/**
 * Cheap first looks. Running every pattern on every line made large projects slow, although most
 * lines cannot match any of them. A hint has to be true for every text that its patterns match.
 */
const HINT = {
  token: /AKIA|ASIA|gh[pousr]_|github_pat_|gl(?:pat|dt|rt|ptt)-|AIza|GOCSPX-|xox|hooks\.slack|discord|[rs]k_|sk-|hf_|SG\.|key-|SK|:AA|npm_|pypi-|eyJ|PRIVATE KEY/,
  assignment: /pass|pwd|secret|key|token|credential|_psk/i,
  long: /[A-Za-z0-9+/_-]{24}/,
  phone: /\d[\d .()-]{6}/,
  users: /Users|Documents and Settings|\/home\//i,
  cloud: /OneDrive|Dropbox|Google|My Drive|iCloud|com~apple/,
};

const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]{1,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----/g;
const AWS_SECRET = /aws.{0,20}(?:secret|sk).{0,20}?["'`\s:=]([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/gi;
const AZURE_KEY = /AccountKey=([A-Za-z0-9+/]{60,120}={0,2})/g;
const CONNECTION = /\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|ftp|sftp):\/\/([^\s:/@"'`<>]{0,80}):([^\s@"'`<>]{1,200})@([^\s"'`<>/?#,;)]{1,200})/gi;
const URL_CREDENTIALS = /\bhttps?:\/\/([^\s:/@"'`<>]{1,100}):([^\s@/"'`<>]{1,200})@[^\s"'`<>/?#]{1,200}/gi;
const WIFI = /\bWiFi(?:Multi)?\s*\.\s*(?:begin|addAP|softAP)\s*\(\s*"([^"\n]{1,64})"\s*,\s*"([^"\n]{8,64})"/gi;

const NAME =
  "[A-Za-z0-9_.-]{0,40}(?:passwords?|passwd|passphrase|pwd|secret|api[_-]?key|apikey|access[_-]?key|auth[_-]?key|encryption[_-]?key|private[_-]?key|token|credentials?|wifi[_-]?pass|_pass|_psk)[A-Za-z0-9_]{0,30}";
const ASSIGN_QUOTED = new RegExp(
  `(?<![A-Za-z0-9_.-])(${NAME})["'\`]?\\]?\\s{0,20}(?::\\s{0,5}(?:string|str|String|&str|const char\\s?\\*)\\s{0,5}=|\\[\\]\\s{0,5}=|:=|=>|={1}(?!=)|:|\\s)\\s{0,20}(["'\`])([^"'\`\\n]{4,300})\\2`,
  "gi",
);
const ASSIGN_BARE = new RegExp(`^\\s{0,20}(?:-\\s{0,4})?(?:export\\s{1,4}|set\\s{1,4}|ENV\\s{1,4}|\\$env:)?(${NAME})\\s{0,20}[:=]\\s{0,20}([^\\s"'\`#;,]{6,300})\\s{0,20}(?:[#;].{0,400})?$`, "gi");
const CONFIG_EXTENSIONS = new Set([
  "env", "ini", "cfg", "conf", "config", "properties", "yml", "yaml", "toml", "sh", "bash", "zsh", "ps1", "bat", "cmd", "txt", "md", "",
]);
/** Names that contain a sensitive word but describe something harmless. */
const HARMLESS_NAME =
  /(?:token[_-]?(?:type|count|limit|size|length|name|url|uri|endpoint|expiry|ttl|budget)|max[_-]?tokens|tokeni[sz]er|(?:password|secret|key|token)[_-]?(?:field|label|hint|length|policy|placeholder|input|id|name|error|regex|pattern|prompt|file|path)|public[_-]?key|secretary|css|class(?:name)?)$/i;

const ENTROPY_TOKEN = /(?<![A-Za-z0-9+/_=.-])[A-Za-z0-9+/_-]{24,128}={0,2}(?![A-Za-z0-9+/_=-])/g;
/** Alphabets used for encoding, and long identifiers made of plain words. */
const KNOWN_ALPHABET = /abcdefgh|bcdfghjk|01234567|12345678/i;
const WORDS = /^(?:[A-Za-z]+|\d+)(?:[_-](?:[A-Za-z]+|\d+)){3,}$/;
const HASH_CONTEXT = /hash|\b(?:sha\d*|md5|integrity|checksum|digest|commit|revision|etag|fingerprint|uuid|guid|resolved)\b|sha\d{1,3}[-:]|data:[a-z]+\/|base64,/i;

const EMAIL = /(?<![A-Za-z0-9._%+-])([A-Za-z0-9](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?)@((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,40}[A-Za-z0-9])?\.){1,5}([A-Za-z]{2,24}))(?![A-Za-z0-9-])/g;
const FILE_SUFFIX = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "css", "js", "ts", "tsx", "jsx", "mjs", "cjs", "json", "html", "map",
  "tgz", "zip", "gz", "scss", "vue", "py", "md", "yml", "yaml", "txt", "lock", "service", "timer",
]);

const PHONE_BEFORE = "(?<![A-Za-z0-9_+./:=#$%&-]|\\d[ ,])";
const PHONE_AFTER = "(?![A-Za-z0-9_%/=]|[.,:-]\\d|[ ]\\d{2})";
const PHONES: readonly { label: string; pattern: RegExp }[] = [
  { label: "UAE phone number", pattern: new RegExp(`${PHONE_BEFORE}(?:(?:\\+|00)971[ .-]?(?:\\(0\\))?[ .-]?(?:5\\d|[2-4679])[ .-]?\\d{3}[ .-]?\\d{4}|05\\d[ .-]?\\d{3}[ .-]?\\d{4})${PHONE_AFTER}`, "g") },
  { label: "phone number", pattern: new RegExp(`${PHONE_BEFORE}\\+[1-9]\\d{0,2}[ .-]?(?:\\(\\d{1,4}\\)[ .-]?)?\\d{2,4}(?:[ .-]?\\d{2,4}){1,4}${PHONE_AFTER}`, "g") },
  { label: "phone number", pattern: new RegExp(`${PHONE_BEFORE}(?:\\(\\d{3}\\) ?|\\d{3}[-.])\\d{3}[-.]\\d{4}${PHONE_AFTER}`, "g") },
];

const WINDOWS_PATH = /(?<![A-Za-z0-9])([A-Za-z]):(\\{1,4}|\/)(?:Users|Documents and Settings)(?:\\{1,4}|\/)([^\\/:*?"'`<>|\s,;()[\]{}]{1,64})/gi;
const WSL_PATH = /(?<![A-Za-z0-9.])\/(?:mnt\/)?[a-z]\/Users\/([^\\/:*?"'`<>|\s,;()[\]{}]{1,64})/g;
const MAC_PATH = /(?<![A-Za-z0-9_.\]}-])\/Users\/([^\\/:*?"'`<>|\s,;()[\]{}]{1,64})/g;
const LINUX_PATH = /(?<![A-Za-z0-9_.\]}-])\/home\/([a-z_][a-z0-9_.-]{0,31})(?=\/)/g;
const CLOUD_PATH = /[\\/](OneDrive(?: - [^\\/"'`<>|\n]{1,60})?|Dropbox(?: \([^\\/"'`<>|\n]{1,40}\))?|Google Drive|GoogleDrive-[^\\/"'`<>|\n]{1,60}|My Drive|iCloudDrive|com~apple~CloudDocs)(?=[\\/])/g;
const GENERIC_ACCOUNT = new Set([
  "public", "default", "all", "shared", "user", "users", "username", "user_name", "your_username", "yourname", "your-name", "yourusername",
  "your_name", "you", "me", "name", "runner", "runneradmin", "vscode", "node", "app", "ubuntu", "pi", "admin", "administrator",
  "root", "circleci", "travis", "jovyan", "container", "linuxbrew", "vagrant", "ec2-user", "example", "...", "…", "xxx",
]);

const EMIRATES_ID = "(?<!\\d)784[- ]?(?:19|20)\\d{2}[- ]?\\d{7}[- ]?\\d(?!\\d)";

const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "poetry.lock", "uv.lock", "pdm.lock",
  "pipfile.lock", "cargo.lock", "composer.lock", "gemfile.lock", "go.sum", "packages.lock.json", "pubspec.lock",
]);

export function isLockfile(path: string): boolean {
  return LOCKFILES.has(basename(path).toLowerCase());
}

function isFictionalEmail(local: string, domain: string, tld: string): boolean {
  let host = domain.toLowerCase();
  // Packed data contains pieces with one character on each side of the @ sign.
  if (local.length === 1 && host.indexOf(".") === 1) return true;
  if (FILE_SUFFIX.has(tld.toLowerCase())) {
    // "2x.png" is a file ending, but in "example.com.txt" a real domain comes before the ending.
    host = host.slice(0, host.lastIndexOf("."));
    if (!/\.(?:com|net|org|edu|gov|mil|info|io|dev|app|ai|co|[a-z]{2})$/.test(host)) return true;
  }
  if (/(?:^|\.)example\.(?:com|org|net|edu)$/.test(host) || /\.(?:example|test|invalid|localhost|local)$/.test(host)) return true;
  if (/(?:^|\.)users\.noreply\.github\.com$/.test(host)) return true;
  if (/^(?:no-?reply|do-?not-?reply|git)$/i.test(local)) return true;
  return /^(?:email|domain|yourdomain|your-domain|yourcompany|company|mail)\.com$/.test(host) && /^(?:you|your|user|name|email|me|someone|john|jane)/i.test(local);
}

function isFictionalPhone(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return true;
  // 555-01xx is reserved for fiction, and a long run of zeros is a stand-in.
  return /555[ .-]?01\d\d$/.test(raw) || /0{6,}$/.test(digits) || new Set(digits.slice(-7)).size === 1;
}

function fromMatch(match: RegExpMatchArray, group: number): { start: number; end: number; value: string } {
  const value = match[group] ?? "";
  const start = (match.index ?? 0) + match[0].lastIndexOf(value);
  return { start, end: start + value.length, value };
}

function* securityCandidates(text: string, path: string): Generator<Candidate> {
  for (const { id, label, pattern } of HINT.token.test(text) ? TOKENS : []) {
    for (const match of text.matchAll(pattern)) {
      if (isPlaceholderToken(match[0])) continue;
      yield { ruleId: id, rank: 1, start: match.index, end: match.index + match[0].length, evidence: mask(label, match[0]), secrets: [{ value: match[0], label }] };
    }
  }
  for (const match of text.includes("PRIVATE KEY") ? text.matchAll(PRIVATE_KEY) : []) {
    yield { ruleId: "security/private-key", rank: 1, start: match.index, end: match.index + match[0].length, evidence: `-----BEGIN ${mask("private key")}`, secrets: [] };
  }
  for (const match of /aws/i.test(text) ? text.matchAll(AWS_SECRET) : []) {
    const { start, end, value } = fromMatch(match, 1);
    if (isPlaceholder(value) || !/\d/.test(value)) continue;
    yield { ruleId: "security/aws-secret-key", rank: 1, start, end, evidence: mask("AWS secret key", value), secrets: [{ value, label: "AWS secret key" }] };
  }
  for (const match of text.includes("AccountKey=") ? text.matchAll(AZURE_KEY) : []) {
    const { start, end, value } = fromMatch(match, 1);
    if (isPlaceholder(value)) continue;
    yield { ruleId: "security/azure-storage-key", rank: 1, start, end, evidence: `AccountKey=${mask("Azure key", value)}`, secrets: [{ value, label: "Azure key" }] };
  }
  const hasUrl = text.includes("://");
  for (const match of hasUrl ? text.matchAll(CONNECTION) : []) {
    const [raw, scheme = "", user = "", password = "", host = ""] = match;
    if (isPlaceholder(password)) continue;
    yield {
      ruleId: "security/connection-string", rank: 1, start: match.index, end: match.index + raw.length,
      evidence: `${scheme}://${mask("user")}:${mask("password", password)}@${mask("host")}`,
      secrets: [{ value: raw, label: "connection string" }, { value: password, label: "password" }, { value: user, label: "user" }, { value: host, label: "host" }],
    };
  }
  for (const match of hasUrl ? text.matchAll(URL_CREDENTIALS) : []) {
    const [raw, user = "", password = ""] = match;
    if (isPlaceholder(password)) continue;
    yield {
      ruleId: "security/url-credentials", rank: 1, start: match.index, end: match.index + raw.length,
      evidence: `https://${mask("user")}:${mask("password", password)}@…`,
      secrets: [{ value: raw, label: "URL with credentials" }, { value: password, label: "password" }, { value: user, label: "user" }],
    };
  }
  for (const match of /wifi/i.test(text) ? text.matchAll(WIFI) : []) {
    const [raw, network = "", password = ""] = match;
    if (isPlaceholder(password)) continue;
    yield {
      ruleId: "security/wifi-credentials", rank: 1, start: match.index, end: match.index + raw.length,
      evidence: `WiFi.begin(${mask("network name")}, ${mask("password", password)})`,
      secrets: [{ value: password, label: "password" }, { value: network, label: "network name" }],
    };
  }

  const ext = extension(path);
  const assigns = HINT.assignment.test(text);
  const assignments = (assigns ? [...text.matchAll(ASSIGN_QUOTED)] : []).map((match) => ({ match, name: match[1] ?? "", value: match[3] ?? "", quoted: true }));
  if (assigns && (CONFIG_EXTENSIONS.has(ext) || basename(path).toLowerCase().startsWith(".env") || basename(path) === "Dockerfile")) {
    assignments.push(...[...text.matchAll(ASSIGN_BARE)].map((match) => ({ match, name: match[1] ?? "", value: match[2] ?? "", quoted: false })));
  }
  for (const { match, name, value, quoted } of assignments) {
    if (isPlaceholder(value) || HARMLESS_NAME.test(name)) continue;
    const define = /#\s*define\s*$/.test(text.slice(0, match.index));
    // A quoted value separated only by a space is a C macro, or it is prose.
    if (quoted && /^["'`]?\s+["'`]/.test(match[0].slice(name.length)) && !define) continue;
    // Sentences are interface text, and dotted identifiers or calls are code.
    if (!define && /\s/.test(value)) continue;
    if (!quoted && /^(?:[A-Za-z_]\w*(?:\.\w+)+\(?.*|[A-Za-z_]\w*\(.*|\/[\w./-]+|https?:\/\/.*|[a-z]+(?:[-_][a-z]+)*)$/.test(value)) continue;
    if (quoted && !define && /^(?:https?:\/\/|\.{0,2}\/|[a-z]+(?:[-_.: ][a-z]+)+$|[A-Z]+(?:_[A-Z]+)+$|[A-Z][a-z]+$)/.test(value)) continue;
    // Tokens almost always contain digits. Words here are modes such as credentials: "include".
    if (/(?:token|credentials?)[A-Za-z0-9_]*$/i.test(name) && !/(?:pass|secret|key)/i.test(name) && !/\d/.test(value)) continue;
    if (/^[\^~<>=v]*\d+\.\d+[\w.-]*$/.test(value)) continue;
    // A value equal to its own name is a label such as `token: "token"`.
    if (value.toLowerCase().replace(/[_-]/g, "") === name.toLowerCase().replace(/[_-]/g, "")) continue;
    const { start, end } = fromMatch(match, quoted ? 3 : 2);
    yield { ruleId: "security/sensitive-assignment", rank: 2, start, end, evidence: `${name} = ${mask("value", value)}`, secrets: [{ value, label: "value" }] };
  }

  if (ext !== "svg" && HINT.long.test(text) && !HASH_CONTEXT.test(text)) {
    for (const match of text.matchAll(ENTROPY_TOKEN)) {
      const value = match[0];
      if (isPlaceholder(value) || KNOWN_ALPHABET.test(value) || WORDS.test(value) || !isHighEntropy(value)) continue;
      // Paths and URLs use the same alphabet as base64.
      if (value.split("/").length > 3 && value.split("/").every((part) => part.length < 24)) continue;
      yield { ruleId: "security/high-entropy-string", rank: 9, start: match.index, end: match.index + value.length, evidence: mask("random-looking string", value), secrets: [{ value, label: "random-looking string" }] };
    }
  }
}

function* privacyCandidates(text: string, context: ContentContext): Generator<Candidate> {
  for (const match of text.includes("@") ? text.matchAll(EMAIL) : []) {
    const [raw, local = "", domain = "", tld = ""] = match;
    if (isFictionalEmail(local, domain, tld)) continue;
    yield { ruleId: "privacy/email-address", rank: 4, start: match.index, end: match.index + raw.length, evidence: mask("email address", raw), secrets: [{ value: raw, label: "email address" }] };
  }
  if (HINT.phone.test(text) && extension(context.path) !== "svg") {
    for (const { label, pattern } of PHONES) {
      for (const match of text.matchAll(pattern)) {
        if (isFictionalPhone(match[0])) continue;
        yield { ruleId: "privacy/phone-number", rank: 5, start: match.index, end: match.index + match[0].length, evidence: mask(label, match[0]), secrets: [{ value: match[0], label: "phone number" }] };
      }
    }
  }
  const paths: { pattern: RegExp; show: (match: RegExpMatchArray) => string; group: number }[] = [
    { pattern: WINDOWS_PATH, show: (match) => `${(match[1] ?? "C").toUpperCase()}:\\Users\\${mask("account name")}\\…`, group: 3 },
    { pattern: WSL_PATH, show: () => `/…/Users/${mask("account name")}/…`, group: 1 },
    { pattern: MAC_PATH, show: () => `/Users/${mask("account name")}/…`, group: 1 },
    { pattern: LINUX_PATH, show: () => `/home/${mask("account name")}/…`, group: 1 },
  ];
  for (const { pattern, show, group } of HINT.users.test(text) ? paths : []) {
    for (const match of text.matchAll(pattern)) {
      const account = (match[group] ?? "").replace(/[.]+$/, "");
      if (account === "" || GENERIC_ACCOUNT.has(account.toLowerCase()) || /[%$~*]|^your/i.test(account)) continue;
      yield { ruleId: "privacy/local-path", rank: 3, start: match.index, end: match.index + match[0].length, evidence: show(match), secrets: [{ value: match[0], label: "personal path" }, { value: account, label: "account name" }] };
    }
  }
  for (const match of HINT.cloud.test(text) ? text.matchAll(CLOUD_PATH) : []) {
    const drive = match[1] ?? "";
    const tenant = drive.replace(/^(?:OneDrive - |GoogleDrive-|Dropbox \()/, "");
    yield {
      ruleId: "privacy/cloud-drive-path", rank: 6, start: match.index, end: match.index + match[0].length, evidence: `…/${mask("cloud-drive folder")}/…`,
      secrets: tenant === drive ? [] : [{ value: tenant.replace(/\)$/, ""), label: "cloud-drive folder" }],
    };
  }
  const ids = [...(text.includes("784") ? [{ label: "Emirates ID format", source: EMIRATES_ID }] : []), ...context.idPatterns.map((entry) => ({ label: "configured ID format", source: templatePattern(entry.format) }))];
  for (const { label, source } of ids) {
    for (const match of text.matchAll(new RegExp(source, "g"))) {
      yield { ruleId: "privacy/id-number", rank: 0, start: match.index, end: match.index + match[0].length, evidence: mask(label, match[0]), secrets: [{ value: match[0], label: "ID number" }] };
    }
  }
}

/** Keeps the most specific candidate where several describe the same characters. */
function resolveOverlaps(candidates: Candidate[]): Candidate[] {
  const kept: Candidate[] = [];
  const ordered = candidates.sort((a, b) => a.rank - b.rank || a.start - b.start || b.end - a.end);
  for (const candidate of ordered) {
    if (!kept.some((other) => candidate.start < other.end && other.start < candidate.end)) kept.push(candidate);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/**
 * Finds secrets and personal data in text. All matches register their raw text for redaction, even
 * those dropped in favour of a more specific rule.
 */
export function scanContent(text: string, context: ContentContext): { matches: RawMatch[]; secrets: { value: string; label: string }[] } {
  const matches: RawMatch[] = [];
  const secrets: { value: string; label: string }[] = [];
  const seen = new Set<string>();
  const lockfile = isLockfile(context.path);
  for (const { line, offset, text: windowText } of textWindows(text)) {
    let candidates = [...securityCandidates(windowText, context.path)];
    // Lockfiles are full of hashes and maintainer addresses that are already public.
    if (lockfile) candidates = candidates.filter((candidate) => candidate.rank === 1);
    else candidates.push(...privacyCandidates(windowText, context));
    for (const candidate of candidates) secrets.push(...candidate.secrets);
    for (const { ruleId, start, end, evidence, secrets: raw } of resolveOverlaps(candidates)) {
      const key = `${ruleId}:${line}:${offset + start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ ruleId, line, column: offset + start + 1, start: offset + start, end: offset + end, evidence, secrets: raw });
    }
  }
  return { matches, secrets };
}
