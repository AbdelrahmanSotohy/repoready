# Decisions

Choices made while building RepoReady, with the reason for each.

## Structure

- **One package, no workspaces.** `src/core` has no Node imports, so the CLI, the local server and the browser demo run the same engine. ESLint and a separate `tsconfig.core.json` enforce this.
- **No runtime dependencies.** The zip reader, image metadata reader, glob matcher and HTTP server are small enough to own. React and the fonts are bundled at build time.
- **Node 22.13 or newer.** Needed by Vite 8 and for `zlib.crc32`.
- **ESLint 9, not 10.** The accessibility plugin does not support ESLint 10 yet. TypeScript is 6.0 because typescript-eslint supports versions below 6.1.

## Scanning

- **Files that git ignores are listed but not read.** They would not be published by a push. `--include-ignored` reads them and reports what it finds as Info.
- **Folders that are not a repository yet** use a built-in reading of `.gitignore`. Lines with more than five wildcards are skipped there, because matching them can become very slow.
- **Everything in a zip counts as published**, even when a `.gitignore` in the zip would exclude it.
- **`node_modules`, virtual environments and caches are not read**, but they are reported when git would publish them. Build output such as `dist` is read, because it can contain baked-in keys.
- **If an outer repository ignores the chosen folder**, its answers are not used. Otherwise a project inside an ignored folder would look clean.
- **Unreadable files, reached limits and unsafe or encrypted zip entries make a scan incomplete** (exit code 2). Text files above the size limit are a Low finding instead, because the limit is a user setting.
- **ZIP64 is not supported.** The tool says so and asks for the folder.

## Safety

- **git is found on PATH by RepoReady itself.** On Windows a plain `git` lookup tries the current folder first, where a project could have placed its own `git.exe`.
- **Repository settings that start programs are switched off** (`core.fsmonitor`, hooks, external diff, text conversion, pager, lazy fetch).
- **ID formats are templates, not regular expressions.** `@########` cannot stall the scanner the way a hostile pattern could.
- **Evidence is built from labels and lengths**, never from the source line. Every matched value is also registered with a central redactor that cleans paths, project names, dependency names and the suggested description.
- **`--output` and `--out` refuse locations inside the audited project**, so "never modifies the project" has no exceptions.
- **The dashboard cannot choose a path.** A folder comes from the command line, so there is no endpoint that takes a path.
- **A zip can be opened in the dashboard.** The browser sends the bytes, not a path, to the local server, which needs the same session key, Origin and Host checks as every other request. The bytes are kept in memory for one scan, one file at a time and up to 256 MB, and go through the same zip limits as on the command line. The file name is only shown, after redaction. "Scan again" is not offered for such a zip, because the page cannot see later changes to the file.
- **The local dashboard does not take folders.** The command line can ask git about a folder, so it gives a better result. The website has no command line, so it accepts folders there and predicts ignored files.
- **A busy default port is not an error.** RepoReady takes a free one, unless `--port` asks for a certain port.
- **`--open` starts the default browser** with a fixed system program and the link as an argument, without a shell. `src/server/open-link.ts` is the only file besides the git module that may start a process.
- **Downloads** are created in the browser from the preview text.
- **The session key is in the link fragment**, which browsers do not send to servers.

## Website

- **The website checks real projects.** The zip format is read by `src/core/zip.ts` everywhere. Node and the browser only supply file access, unpacking and the checksum, and the zip tests require the same report from both.
- **Nothing can leave the page.** The content policy forbids connections. A browser test turns the network off, checks a zip and requires zero requests. The icon is part of the page for the same reason.
- **The page forgets a project on reload** and says so. Keeping it would mean storing private file names in the browser. One marker, without any project data, is kept for the tab so that the example is not mistaken for the own project.
- **GitHub links are plain links.** The official star button would load a script and could count visitors.

## Rules and score

- **Surroundings can lower a finding.** On 15 well-known npm packages, nearly every one was marked because of emails in license texts, and one was "Not ready" because of short passwords in its tests. Those now count less and say why (`src/core/rules/context.ts`). Provider tokens and long values are never lowered.
- **Lines get a cheap first look** before the detailed patterns run, which made scanning about three times faster. Old and new results were compared on 4,325 files and were identical.

- **A missing README, license or .gitignore is Medium.** They block "Ready" but not as strongly as a credential.
- **An open High finding caps the score at 59**, so the number never contradicts the status.
- **Image metadata that only names a program** (common in plots) is Info.
- **A `.env.example` or similar template is not flagged as an environment file**, but its content is still scanned.

## Tests and demo

- **Fake credentials are joined from pieces in source code.** No committed file contains a string with the shape of a credential, so GitHub push protection and other scanners stay quiet. `npm run fixture` writes the full synthetic project to disk.
- **Playwright uses an installed Chrome or Edge locally** and downloads Chromium only in CI.

- **The dashboard was redesigned on 29 December 2026** after two references chosen by the author, the home pages of Refero and Prime Intellect. It takes over ideas (dark surfaces, thin grid lines, small monospace tags, a large serif headline, one atmospheric picture) but no code, images or text from them.
- **The picture on the overview is code, not an image file.** `src/web/scene.ts` draws it on a canvas from the scan result, so it needs no download and no license. Projects with more than 90 files show the files with findings first and then the largest ones, and the page says so. The water stands still when the system asks for reduced motion.
- **The dashboard starts in the dark theme** instead of following the system, because the picture is designed as a night scene.
- **The terminal screenshot is drawn from captured output.** `scripts/screenshots.mjs` runs the real command, keeps its text and colors and renders them in a browser page. The prompt line above it is added. The dashboard screenshots come directly from the running dashboard.
- **Suggested texts are derived from redacted text.** An earlier version redacted the README description after shortening it, and a stricter leak test showed that parts of a token could survive. The leak tests now look for any nine-character fragment of a planted value.

## Simplified

- HEIC metadata is detected by searching for its EXIF header. Cleaning HEIC files is not supported.
- `pyproject.toml` and `platformio.ini` are read with small line-based parsers that cover the common dependency tables.
- README checks cover the main README only. Links inside other Markdown files and `#section` anchors are not checked.
- PDF and Office files are treated as binary. Only their names and, with a personal rule pack, their uncompressed text are checked.

## Repository

- **Commits use the private address that GitHub gives every account** so that no personal email address enters the history.
