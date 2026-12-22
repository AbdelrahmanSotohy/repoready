import type { Category, Confidence, RuleMeta, Severity } from "../types.ts";

const ROTATE =
  "Revoke or rotate the credential first, because it may already have been copied. Then load it from an environment variable or a secret store. If it was ever committed, remove it from git history before publishing.";
const UNTRACK = "Add it to .gitignore and run `git rm -r --cached <path>` if git already tracks it.";

function rule(
  id: string,
  title: string,
  severity: Severity,
  confidence: Confidence,
  description: string,
  remediation: string,
): RuleMeta {
  return { id, title, category: id.slice(0, id.indexOf("/")) as Category, severity, confidence, description, remediation };
}

/** Every rule RepoReady knows. Counts quoted in the documentation are read from this list. */
export const RULES: readonly RuleMeta[] = [
  // Security: provider credentials with a recognizable shape
  rule("security/aws-access-key", "AWS access key ID", "high", "high", "Matches the fixed prefix and length of AWS access key IDs.", ROTATE),
  rule("security/aws-secret-key", "AWS secret access key", "high", "high", "A 40-character value assigned to an AWS secret key name.", ROTATE),
  rule("security/github-token", "GitHub token", "high", "high", "Matches classic, fine-grained, OAuth and app tokens issued by GitHub.", ROTATE),
  rule("security/gitlab-token", "GitLab token", "high", "high", "Matches GitLab personal, project and group access tokens.", ROTATE),
  rule("security/google-api-key", "Google API key", "high", "high", "Matches Google Cloud, Maps and Firebase API keys.", `${ROTATE} If the key must ship in client code, restrict it by referrer and API.`),
  rule("security/google-oauth-secret", "Google OAuth client secret", "high", "high", "Matches the prefix of Google OAuth client secrets.", ROTATE),
  rule("security/slack-token", "Slack token", "high", "high", "Matches Slack bot, user, app and refresh tokens.", ROTATE),
  rule("security/webhook-url", "Chat webhook URL", "high", "high", "Slack and Discord webhook URLs let anyone post to the channel.", ROTATE),
  rule("security/stripe-key", "Stripe secret key", "high", "high", "Matches Stripe secret and restricted keys, live or test.", ROTATE),
  rule("security/ai-provider-key", "AI provider API key", "high", "high", "Matches OpenAI, Anthropic and Hugging Face style keys.", ROTATE),
  rule("security/messaging-api-key", "Messaging service key", "high", "high", "Matches SendGrid, Mailgun, Twilio and Telegram bot credentials.", ROTATE),
  rule("security/package-registry-token", "Package registry token", "high", "high", "Matches npm and PyPI publish tokens.", ROTATE),
  rule("security/azure-storage-key", "Azure storage account key", "high", "high", "An AccountKey value inside an Azure storage connection string.", ROTATE),
  rule("security/private-key", "Private key block", "high", "high", "A PEM or OpenSSH private key header.", ROTATE),
  rule("security/connection-string", "Connection string with password", "high", "high", "A database or broker URL that contains a user name and password.", ROTATE),
  rule("security/url-credentials", "Credentials in a URL", "high", "medium", "An http(s) URL that contains a user name and password or token.", ROTATE),
  rule("security/json-web-token", "JSON Web Token", "medium", "medium", "A signed token. It can grant access until it expires and often contains personal claims.", ROTATE),
  rule("security/wifi-credentials", "Wi-Fi credentials", "high", "medium", "A network password passed directly to a Wi-Fi connect call, common in microcontroller sketches.", "Move the network name and password to a git-ignored header such as secrets.h and commit a secrets.example.h instead. Change the Wi-Fi password if it was shared."),
  rule("security/sensitive-assignment", "Hard-coded sensitive value", "high", "medium", "A literal value assigned to a name such as PASSWORD, API_KEY, SECRET or TOKEN.", ROTATE),
  rule("security/high-entropy-string", "Random-looking string", "low", "low", "A long string with high Shannon entropy. It may be a key without a known shape, or a harmless hash or ID.", "Check what this value is. If it is a credential, rotate it. If it is harmless, add a suppression with a reason."),
  // Security: files that should not be published at all
  rule("security/env-file", "Environment file", "high", "high", "Files named .env usually hold live settings and credentials. Contents are not shown.", `Commit a .env.example with empty values instead. ${UNTRACK}`),
  rule("security/key-file", "Key or certificate file", "high", "high", "Private key, keystore or certificate file. Contents are not shown.", `Replace the key and keep the new one outside the project. ${UNTRACK}`),
  rule("security/credential-file", "Credential-like file name", "high", "medium", "The file name suggests stored credentials, such as credentials.json or .netrc. Contents are not shown.", `Check the file, rotate anything it contains and move it out of the project. ${UNTRACK}`),
  rule("security/database-file", "Local database", "medium", "medium", "Local databases often contain real user records. Contents are not shown.", `Publish a schema or synthetic seed data instead. ${UNTRACK}`),
  rule("security/browser-session-file", "Browser or session data", "high", "medium", "Cookies, HAR captures and saved sessions can let someone sign in as you. Contents are not shown.", `Delete the file and sign out of the captured sessions. ${UNTRACK}`),
  rule("security/unsafe-archive-path", "Unsafe path in archive", "high", "high", "The zip contains an entry that would be written outside its folder when extracted.", "Recreate the zip from a clean folder. Do not extract this archive with a tool that does not check paths."),
  rule("security/unscanned-text-file", "Text file too large to scan", "low", "high", "The file is above the content limit, so nobody has checked it for secrets or personal data.", "Review it by hand, or raise --max-text-mb and scan again."),
  // Privacy
  rule("privacy/email-address", "Email address", "medium", "medium", "An email-like string that is not a documentation address.", "Replace it with a role address, a GitHub noreply address or an example.com address."),
  rule("privacy/phone-number", "Phone number", "medium", "medium", "A phone-like number in international, UAE or North American format.", "Remove it, or use an obviously fictional number in examples."),
  rule("privacy/local-path", "Personal folder path", "medium", "high", "An absolute path that contains an account name on Windows, macOS or Linux.", "Use a path relative to the project, or build it from the home folder at run time."),
  rule("privacy/cloud-drive-path", "Cloud-drive path", "low", "medium", "A path inside a synced OneDrive, Dropbox, Google Drive or iCloud folder.", "Use a path relative to the project."),
  rule("privacy/id-number", "Identity number", "high", "medium", "Matches the Emirates ID format or an ID format from your configuration.", "Remove the number. If it was already public, treat it as exposed."),
  rule("privacy/personal-match", "Match from your personal rule pack", "high", "high", "Text or a file name matches an entry in your personal rule pack. The entry itself is never shown.", "Remove or replace the text, or rename the file."),
  rule("privacy/personal-pack-exposed", "Personal rule pack would be published", "high", "high", "Your personal rule pack lists your own sensitive values and git does not ignore it.", `Add repoready.personal.json to .gitignore. ${UNTRACK}`),
  rule("privacy/image-location", "Photo contains GPS location", "high", "high", "The image metadata includes GPS coordinates. The coordinates are not shown.", "Run `repoready clean-images <project> --out <folder>` and publish the cleaned copy."),
  rule("privacy/image-owner", "Photo contains owner details", "medium", "high", "The image metadata names an author, owner or device serial number. The values are not shown.", "Run `repoready clean-images <project> --out <folder>` and publish the cleaned copy."),
  rule("privacy/image-metadata", "Photo contains camera metadata", "low", "high", "The image metadata includes camera, software or capture-time details. The values are not shown.", "Run `repoready clean-images <project> --out <folder>` and publish the cleaned copy."),
  // Hygiene
  rule("hygiene/dependency-folder", "Dependency folder included", "medium", "high", "Installed packages such as node_modules or a virtual environment do not belong in the repository.", UNTRACK),
  rule("hygiene/cache-folder", "Cache folder included", "low", "high", "Tool caches such as __pycache__ are regenerated and add noise.", UNTRACK),
  rule("hygiene/build-output", "Build output included", "low", "medium", "Generated output is usually rebuilt from source and should not be committed.", UNTRACK),
  rule("hygiene/log-file", "Log file included", "low", "high", "Logs add noise and often record paths, user names or tokens.", UNTRACK),
  rule("hygiene/os-junk", "Operating system file included", "low", "high", "Files such as .DS_Store and Thumbs.db are created by the system and can reveal folder names.", UNTRACK),
  rule("hygiene/backup-file", "Backup or temporary file included", "low", "medium", "Editor backups and temporary files often hold old versions of sensitive text.", `Delete it if it is not needed. ${UNTRACK}`),
  rule("hygiene/large-file", "Large file", "medium", "high", "The file is above the large-file threshold and slows down every clone.", "Shrink it, host it elsewhere or use Git LFS."),
  rule("hygiene/exceeds-github-limit", "File above GitHub's 100 MB limit", "high", "high", "GitHub rejects pushes that contain a file larger than 100 MB.", "Remove it from the repository or use Git LFS."),
  rule("hygiene/nested-archive", "Archive file included", "low", "high", "RepoReady does not look inside archives stored in the project.", "Commit the extracted source instead, or scan the archive separately if it is a zip."),
  rule("hygiene/git-folder-in-zip", "Zip includes the .git folder", "medium", "high", "The archive carries the full git history, which RepoReady does not scan.", "Create the zip with `git archive --format=zip -o project.zip HEAD`."),
  rule("hygiene/gitignore-missing", "No .gitignore", "medium", "high", "Without a .gitignore it is easy to publish secrets, caches and dependencies by accident.", "Add a .gitignore for your language. GitHub offers templates when you create a repository."),
  rule("hygiene/gitignore-incomplete", "Weak .gitignore", "low", "medium", "The .gitignore does not cover files that this kind of project normally creates.", "Add the listed patterns."),
  rule("hygiene/lockfile-missing", "No lockfile", "low", "medium", "Without a lockfile other people may install different dependency versions than you tested.", "Commit the lockfile that your package manager creates."),
  rule("hygiene/case-conflict", "File names differ only by case", "medium", "high", "Two paths differ only by letter case, so one overwrites the other on Windows and macOS.", "Rename one of the files."),
  // Documentation
  rule("documentation/readme-missing", "No README", "medium", "high", "A README is the first thing visitors look for.", "Add a README.md that says what the project does, how to install it and how to use it."),
  rule("documentation/readme-description", "README has no description", "medium", "medium", "The README does not explain the project in a sentence or two near the top.", "Add a short paragraph under the title that says what the project does and who it is for."),
  rule("documentation/readme-install", "README has no install section", "low", "medium", "No heading about installation, setup or getting started was found.", "Add an Installation or Getting started section with the exact commands."),
  rule("documentation/readme-usage", "README has no usage section", "low", "medium", "No heading about usage, examples or running the project was found.", "Add a Usage section with one working example."),
  rule("documentation/broken-link", "Broken relative link", "medium", "high", "The README links to a file that does not exist in the published project.", "Fix the path, add the file or remove the link."),
  rule("documentation/missing-image", "Missing README image", "medium", "high", "The README shows an image that does not exist in the published project.", "Add the image or remove the reference."),
  rule("documentation/license-missing", "No license", "medium", "high", "No license file was found. RepoReady does not give legal advice.", "Choose a license at choosealicense.com and add it as LICENSE."),
  rule("documentation/license-unrecognized", "License text not recognized", "info", "medium", "A license file exists but its text does not match a license RepoReady knows. This is not a legal assessment.", "Check that the file contains the full, unmodified license text."),
];

const BY_ID = new Map(RULES.map((entry) => [entry.id, entry]));

export function getRule(id: string): RuleMeta {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown rule: ${id}`);
  return found;
}

export function isRuleId(id: string): boolean {
  return BY_ID.has(id);
}
