// Final privacy check for this repository. It deliberately shares no code with RepoReady, so a bug
// in the scanner cannot hide a problem in its own source. It checks every file that git would
// publish, plus the entries of repoready.zip when that file exists.
// Extra private strings can be passed in REPOREADY_AUDIT_TERMS, separated by semicolons.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { inflateRawSync } from "node:zlib";

const failures = [];
const PUBLIC_AUTHOR = /Abdelrahman Sotohy|linkedin\.com\/in\/abdelrahman-sotohy-6986b8369|github\.com\/AbdelrahmanSotohy/g;
const CHECKS = [
  ["email address", /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi, (hit) => /@(?:[\w-]+\.)*example\.(?:com|org|invalid)(?:\.txt)?$|@example\.invalid$|\.test$|^noreply@anthropic\.com$|@users\.noreply\.github\.com$|\.(?:png|tgz|git|js)$|^git@github\.com$/i.test(hit)],
  ["Windows user path", /[a-z]:[\\/]+users[\\/]+([^\\/\s"'`<>|]+)/gi, (hit) => /users[\\/]+(?:$|public$|someone$|%username%$|\[|\()/i.test(hit)],
  ["macOS or Linux home path", /(?<![\w.])\/(?:Users|home)\/([A-Za-z][\w.-]+)\//g, (hit) => /\/(?:runner|name|about|dashboard)\/$/.test(hit)],
  ["phone number", /(?<![\w.+])(?:\+|00)\d{1,3}[ .-]?\d{1,3}[ .-]?\d{3}[ .-]?\d{3,4}(?!\w)|(?<![\w.])05\d[ .-]?\d{3}[ .-]?\d{4}(?!\w)/g, (hit) => /(?:0{6}|555 01\d\d)$|^\+?971 50 000 0000$/.test(hit)],
  ["Emirates ID", /784-?(?:19|20)\d\d-?\d{7}-?\d/g, () => false],
  ["credential", /AKIA[0-9A-Z]{16}|gh[pousr]_\w{36}|github_pat_\w{50}|xox[bap]-\w{10}|sk_live_\w{16}|AIza[\w-]{35}|sk-ant-[\w-]{20}|-----BEGIN [A-Z ]*PRIVATE KEY-----\n/g, () => false],
];
// The account and computer name of whoever runs the audit must not be published either.
const machine = [userInfo().username, hostname()].filter((name) => name.length >= 4 && !/^(?:runner|runneradmin|root|user|admin)$/i.test(name));
const terms = [...machine.map((term) => ["machine or account name", term]), ...(process.env.REPOREADY_AUDIT_TERMS ?? "").split(";").filter(Boolean).map((term) => ["private term", term])];

function check(name, bytes) {
  // The author name and these two profile links are meant to be public.
  const text = `${name}\n${bytes.toString("latin1")}`.replace(PUBLIC_AUTHOR, "AUTHOR");
  const report = (what, index) => failures.push(`${name}:${text.slice(0, index).split("\n").length - 1} ${what}`);
  const binary = bytes.subarray(0, 8000).includes(0);
  if (!binary) for (const [what, pattern, allowed] of CHECKS) for (const match of text.matchAll(pattern)) if (!allowed(match[0])) report(what, match.index);
  for (const [what, term] of terms) {
    const pattern = new RegExp(`(?<![a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "gi");
    // Common words, such as a color, are only a problem inside a path.
    const word = /^[a-z]{4,8}$/.test(term);
    for (const match of text.matchAll(pattern)) if (!word || /[\\/@]/.test(text.charAt(match.index - 1))) report(what, match.index);
  }
  if (/\.(?:jpe?g|png|webp)$/i.test(name) && /Exif\0\0|eXIf|GPSLatitude|tEXt|iTXt/.test(text)) failures.push(`${name} image metadata`);
  if (/(?:^|\/)(?:\.env(?!\.example)|.*\.pem|.*\.key|repoready\.personal\.json)$/.test(name)) failures.push(`${name} private file`);
}

try {
  execFileSync("git", ["rev-parse", "HEAD"], { stdio: "ignore" });
} catch {
  console.error("This check needs a git repository with at least one commit.");
  process.exit(2);
}
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\0").filter(Boolean).filter((file) => existsSync(file));
for (const file of files) check(file, readFileSync(file));

let zipped = 0;
if (existsSync("repoready.zip")) {
  const zip = readFileSync("repoready.zip");
  for (let at = zip.indexOf("PK\x01\x02", 0, "latin1"); at !== -1 && zip.readUInt32LE(at) === 0x02014b50; ) {
    const [nameLength, extra, comment] = [28, 30, 32].map((offset) => zip.readUInt16LE(at + offset));
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    if (!name.endsWith("/")) {
      check(name, zip.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data));
      if (/(?:^|\/)(?:node_modules|\.git|dist|dist-demo|\.tmp)\//.test(name)) failures.push(`${name} does not belong in the zip`);
      zipped++;
    }
    at += 46 + nameLength + extra + comment;
  }
}

const authors = execFileSync("git", ["log", "--format=%ae%n%ce"], { encoding: "utf8" }).split("\n").filter(Boolean);
const leaked = authors.filter((email) => !/@example\.invalid$|noreply/.test(email)).length;
if (leaked > 0 && !process.env.CI) failures.push(`${leaked} commit(s) contain a personal email address`);

console.log(`Checked ${files.length} files and ${zipped} zip entries.`);
if (failures.length > 0) {
  // Values are not printed.
  console.error([...new Set(failures)].join("\n"));
  process.exitCode = 1;
} else {
  console.log("No credentials, personal paths, names, phone numbers or email addresses found.");
}
