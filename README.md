# RepoReady

**Know what you are publishing before you publish it.**

[![CI](https://github.com/AbdelrahmanSotohy/repoready/actions/workflows/ci.yml/badge.svg)](https://github.com/AbdelrahmanSotohy/repoready/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

RepoReady checks a project before it goes public on GitHub. It finds leaked keys, personal data such as your phone number or the GPS position in a photo, junk files and missing docs. For each problem it names the file and line, hides the value and says how to fix it.

### [Check your project in the browser](https://abdelrahmansotohy.github.io/repoready/)

Drop a zip or a folder on the page. There is nothing to install and nothing is uploaded: the page blocks its own network connections and works with the internet turned off.

![A zip is dropped on the RepoReady website. The result says "Not ready", draws every file as a pillar in a night lake and opens a finding with its fix](docs/screenshots/demo.gif)

Or run it in your project folder, with [Node.js](https://nodejs.org) 22.13 or newer:

```bash
npx --yes github:AbdelrahmanSotohy/repoready serve . --open
```

The first run takes a minute or two, because it downloads and builds RepoReady. In Windows PowerShell, write `npx.cmd` instead of `npx`.

## Why I built it

Before every GitHub upload I went through the same list by hand: API keys, personal paths such as `C:\Users\<name>\`, usernames, student IDs, phone numbers, emails, GPS data in photos, missing screenshots, licenses and junk files. RepoReady does that check for anyone who publishes code.

## Website or your computer?

| | Website | Your computer |
| --- | --- | --- |
| Install | Nothing | Node.js |
| Checks | The same 59 rules | The same 59 rules |
| Ignored files | Predicted from `.gitignore` in folders | Asks git which files would be published |
| Zip | Treats every file as published | Treats every file as published |
| Reports | Markdown, JSON, HTML, badge | The same, plus exit codes for CI |
| Clean photos | No | Yes |

RepoReady does not replace a secret scanner such as [gitleaks](https://github.com/gitleaks/gitleaks), which searches the whole git history. It checks the files as they are now, and also looks for the personal data and missing docs that secret scanners leave out.

## Features

- **59 rules** in four categories: 27 security, 10 privacy, 14 hygiene and 8 documentation.
- **Credentials:** cloud keys, tokens, private keys, connection strings, Wi-Fi passwords in microcontroller sketches, values assigned to names like `API_KEY`, and random-looking strings to review.
- **Personal data:** emails, phone numbers (including UAE formats), paths with account names, Emirates ID format and your own ID formats.
- **Personal rule pack:** a git-ignored file with your own usernames, IDs and private strings. Matches are flagged, the values are never shown.
- **Photos:** finds GPS, camera and owner data in JPG, PNG, WebP and HEIC, and can write cleaned copies of JPG, PNG and WebP.
- **README and license:** missing sections, broken relative links, missing images, wrong letter case, and license detection.
- **Git awareness:** separates tracked, staged, untracked and ignored files.
- **Zip files:** read in memory with limits against zip bombs and unsafe paths.
- **Reports** in Markdown, JSON and HTML, a static SVG badge, and exit codes for CI.
- **Local dashboard** with search, filters, file inventory, publish checklist and export preview.

![The same project checked in the terminal](docs/screenshots/terminal.png)

## Install

`npx` as shown above is the quickest way. To keep a copy:

### Windows, without typing commands

1. Download the project from GitHub with **Code → Download ZIP** and extract it.
2. Double-click `Start RepoReady.cmd`. The first start installs and builds RepoReady, which needs the internet and can take a few minutes.
3. Your browser opens the dashboard. Drop a `.zip` of your project on the page, or choose one with the button.
4. Close the black window when you are done.

### With commands

```bash
git clone https://github.com/AbdelrahmanSotohy/repoready.git
cd repoready
npm install
node dist/cli/index.js serve ~/path/to/your-project
```

`npm install` also builds it. Run `npm link` once to use `repoready` in every folder. If PowerShell says that running scripts is disabled, write `npm.cmd` and `repoready.cmd`.

### In GitHub Actions

This stops a build when something at Medium severity or above is found:

```yaml
- uses: actions/checkout@v7
- uses: actions/setup-node@v7
  with:
    node-version: 24
- run: npx --yes github:AbdelrahmanSotohy/repoready scan . --fail-on medium
```

### Try it on sample data

This writes a made-up student project with planted problems and scans it:

```bash
npm run fixture
node dist/cli/index.js scan .tmp/smart-plant-monitor
```

## Command line

```text
repoready scan <folder|zip>                     Check a project
repoready serve [folder|zip]                    Open the local dashboard
repoready clean-images <folder> --out <folder>  Write copies of photos without metadata
repoready badge <folder|zip> --output <file>    Write a "Checked with RepoReady" SVG
repoready rules                                 List every rule
```

| Option | Meaning |
| --- | --- |
| `--format md\|json\|html` | Print a report instead of the terminal summary |
| `--output <file>` | Write the report to a file outside the project |
| `--force` | Replace an existing output file |
| `--fail-on low\|medium\|high` | Exit with code 1 at this severity or above. Default: `high` |
| `--personal <file>` | Use this personal rule pack |
| `--config <file>` | Use this config file instead of the project's own |
| `--no-config` | Ignore the project's `repoready.config.json` |
| `--include-ignored` | Also read files that git ignores |
| `--max-text-mb <n>` | Largest text file to read. Default: 2 |
| `--large-file-mb <n>` | Report files from this size. Default: 10 |
| `--port <n>` | Dashboard port. Default: 4177, or a free one when that is taken |
| `--open` | Open the dashboard in your browser |

| Exit code | Meaning |
| --- | --- |
| 0 | Nothing at or above the `--fail-on` severity |
| 1 | At least one finding at or above it |
| 2 | The scan was incomplete or something went wrong |

## Configuration

### Personal rule pack

Create `repoready.personal.json` in the project you check, or anywhere else and pass it with `--personal`. Add the file name to `.gitignore`. RepoReady reports a High finding if git would publish it.

```json
{
  "usernames": ["my-windows-name"],
  "strings": ["Name of a private folder"],
  "emails": ["your email address"],
  "paths": ["OneDrive - My University"],
  "idFormats": ["S########"],
  "phoneFormats": ["05#-###-####"]
}
```

In formats, `#` is a digit, `@` is a letter and `?` is either. Everything else is matched as written.

### Project config

`repoready.config.json` can be committed. All sections are optional.

```json
{
  "limits": { "maxTextMb": 2, "maxImageMb": 40, "largeFileMb": 10, "maxFiles": 50000, "maxTotalMb": 1024 },
  "excludeFolders": ["third_party"],
  "idPatterns": [{ "label": "Student ID", "format": "S########" }],
  "suppressions": [
    { "rule": "privacy/email-address", "path": "docs/credits.md", "reason": "Public address of the course office." }
  ]
}
```

A suppression hides one rule at one path and needs a reason. Paths may use `*` and `**`, but a pattern that covers everything is rejected. The number of suppressed findings is shown in every report.

## Dashboard

![A finding with its fix and the entry to suppress it](docs/screenshots/findings.png)

The picture on the overview is drawn from the scan. Each pillar is a file: its height shows the size and its color the most serious finding. Point at a pillar to see the file and click it to open its findings.

You can open another zip at any time by dropping it on the page or with the "Open a zip" button. It can be up to 256 MB. For larger files, start RepoReady with the path.

Keys `1` to `5` change the page, `/` jumps to the search and the arrow keys move through findings. It starts in the dark theme and remembers your choice if you switch to the light one.

![The dashboard in the light theme](docs/screenshots/overview-light.png)

### The website

The website runs the same engine inside the browser. Its content policy blocks every network connection, and there is no server, account or analytics. It forgets your project when you close or reload the page.

`npm run dev` starts it on your computer. To publish your own copy, set Pages to deploy from GitHub Actions and run the "Deploy website" workflow. If your repository is not named `repoready`, change `base` in [vite.config.ts](vite.config.ts).

## How the score works

Each category starts at 100 points.

```text
rule penalty   = severity × confidence × (1 + 0.25 × min(matches − 1, 4))
category score = max(0, 100 − sum of rule penalties)
overall score  = 0.40 × security + 0.25 × privacy + 0.20 × documentation + 0.15 × hygiene
```

| | High | Medium | Low | Info |
| --- | ---: | ---: | ---: | ---: |
| Severity points | 40 | 15 | 4 | 0 |
| Confidence factor | 1 | 0.75 | 0.5 | |

While a High finding is open, the overall score is at most 59.

Some matches count less because of where they are: an email in a license or copyright line is Low, and so are emails and phone numbers in test files. A made-up looking password in a test file is Medium. Recognizable tokens stay High everywhere.

| Status | Condition |
| --- | --- |
| Scan incomplete | Something could not be read or a limit was reached |
| Not ready | At least one High finding |
| Needs attention | At least one Medium finding, or a score below 85 |
| Ready | None of the above |

Suppressed findings do not count. Findings in files that git ignores are lowered to Info, because a push does not publish them.

## Architecture

```mermaid
flowchart LR
  folder[Project folder] --> walker
  zip[Zip file] --> reader
  drop[Zip or folder in the browser] --> page[src/web/local.ts]
  git[git, read-only] --> walker
  subgraph node [src/node]
    walker[Folder walker]
    reader[File access]
  end
  walker --> engine
  reader --> zipcore
  page --> zipcore
  page --> engine
  sample[Synthetic project, src/demo] --> engine
  subgraph core [src/core, no Node imports]
    zipcore[Zip reader] --> engine
    engine[Audit engine] --> rules[59 rules]
    rules --> redactor[Redactor]
    redactor --> score[Score and status]
  end
  score --> report[Redacted report]
  report --> cli[Command line]
  report --> server[Server on 127.0.0.1]
  server --> ui[React dashboard]
  report --> demo[Website]
```

The engine is shared by the command line, the local server and the website. Only redacted reports leave it.

## Security and privacy

- **Read-only.** RepoReady opens files for reading only. It refuses to write a report or cleaned photo inside the project.
- **No project code runs.** It does not install dependencies or start scripts. It runs git with six fixed reading commands, without a shell, and switches off repository settings that could start programs (hooks, `core.fsmonitor`, external diff tools). With `--open` it also asks the system to open the dashboard link in your browser.
- **No network.** There are no uploads, update checks or analytics. The "Star on GitHub" button on the website is a plain link.
- **Links are not followed.** Symbolic links and Windows junctions are listed and skipped.
- **Values are hidden.** Evidence contains a label and a length, such as `API_KEY = ‹value · 40 chars›`. File names, project names, dependency lists and suggested texts pass through the same redactor. Error messages never repeat file content or absolute paths.
- **The dashboard is local.** It listens on `127.0.0.1`, needs a random key for each session, checks the Host and Origin headers, sends no CORS headers and has no endpoint that takes a file path. A zip that you open in the dashboard goes from the browser to the RepoReady program on the same computer. It stays in memory for that one scan and is not written to disk.

Treat a report as private anyway. It shows which files contain sensitive data.

## Limitations

- **Git history is not scanned.** A secret that was committed and later deleted is still in the history and RepoReady does not report it. Use a history scanner such as gitleaks for that.
- A clean result means that no rule matched. It does not prove that a project is safe to publish.
- Only the working files are read. A staged version that differs from the file on disk is not checked separately.
- PDF and Office files are not opened. Text inside images is not read.
- Files that git ignores are listed but not read unless you use `--include-ignored`.
- Passwords that contain spaces are only found in C macros and Wi-Fi calls. Unquoted values are only checked in config, script and text files.
- The website cannot ask git, so it predicts ignored files. Very large projects take longer there, about 3 seconds for 1,500 small files.
- Phone, ID and random-string checks go by shape, so expect some false alarms and some misses.
- HEIC photos are checked but cannot be cleaned. ZIP64 archives are not supported.
- License detection compares text. It is not legal advice.
- Developed and tested on Windows 11. The CI workflow is set up to run the checks on Linux and macOS too.

## Tests

```bash
npm run lint
npm run typecheck
npm test
npm run build && npm run build:demo && npm run test:e2e
npm run self-audit
npm run privacy-audit
```

The browser tests use an installed Chrome. Set `BROWSER_CHANNEL=msedge` to use Edge. `privacy-audit` checks this repository with code that is independent of RepoReady. Results of the last run are in [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md).

## Roadmap

- Scan git history
- Read text in PDF and Office files
- Check links in all Markdown files, including section anchors
- Clean HEIC photos
- Publish to npm

## Contributing

False alarms and missed secrets are the most useful reports: [open an issue](https://github.com/AbdelrahmanSotohy/repoready/issues/new/choose). To change the code, see [CONTRIBUTING.md](CONTRIBUTING.md). Design choices are explained in [docs/DECISIONS.md](docs/DECISIONS.md).

If RepoReady saved you from publishing something, a star helps others find it.

## Author

Abdelrahman Sotohy: [GitHub](https://github.com/AbdelrahmanSotohy) and [LinkedIn](https://www.linkedin.com/in/abdelrahman-sotohy-6986b8369/)

## License

[MIT](LICENSE). Bundled packages and fonts are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
