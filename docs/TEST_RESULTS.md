# Test results

First run on 22 December 2026, last run on 29 December 2026, with Windows 11, Node.js 24.14.0, npm 11.9.0, git 2.48.1 and Google Chrome.

These are the results of the last run, after the website learned to check real zips and folders.

| Check | Command | Result |
| --- | --- | --- |
| Lint | `npm run lint` | Passed, 0 errors and 0 warnings |
| Type check | `npm run typecheck` | Passed, strict mode, core also checked without Node types |
| Unit and integration tests | `npm test` | 295 passed, 1 skipped, 0 failed |
| Build | `npm run build` | Passed |
| Website build | `npm run build:demo` | Passed, base path `/repoready/` |
| Browser tests | `npm run test:e2e` | 26 passed, 0 failed |
| RepoReady on its own source | `npm run self-audit` | Ready, 100/100, no findings, no suppressions |
| Independent privacy audit | `npm run privacy-audit` | Passed for all files and all zip entries (repository only, it needs git) |

The skipped test makes a file unreadable with Unix permissions. That does not work on Windows, so the test runs on Linux and macOS only.

## Unit and integration tests

| File | Passed | Skipped | Covers |
| --- | ---: | ---: | --- |
| secrets.test.ts | 83 | 0 | Credential patterns, false positives, placeholders, entropy thresholds, long lines, hostile input |
| privacy.test.ts | 54 | 0 | Emails, phone numbers, personal paths, ID formats, personal rule pack |
| docs.test.ts | 33 | 0 | README links and images, licenses, dependencies, `.gitignore` prediction, junk files |
| engine.test.ts | 19 | 0 | Score formula, stable results, suppressions, config, limits |
| context.test.ts | 18 | 0 | Emails in credits, made-up values in test files, tokens that are never lowered |
| zip.test.ts | 16 | 0 | The same report from the Node and browser readers for unsafe paths, zip bombs, false sizes, damage, encryption, links |
| folder.test.ts | 14 | 1 | Links out of the project, git states, no git, hostile git config, nothing modified |
| images.test.ts | 13 | 0 | EXIF, GPS, XMP, damaged images, cleaned copies |
| local.test.ts | 6 | 0 | Folders dropped on the website, same findings as the command line without git |
| leaks.test.ts | 12 | 0 | No fragment of a planted value in any report, browser check, terminal text, error, badge or API response |
| server.test.ts | 17 | 0 | Session key, Host and Origin checks, loopback only, no file access, opening a zip with its size and safety limits, busy port |
| cli.test.ts | 8 | 0 | Exit codes, formats, output files |
| fixtures.test.ts | 2 | 0 | Real folders on disk, same result as the example on the website |

## Browser tests

Nine tests run against the real server with a project on disk: result page, missing key, filters, keyboard use, inventory, checklist, downloads that match their preview, a new scan after a change, and a search for planted values on every page. Three open a zip with the button, by dropping it and with the keyboard. Fourteen run against the website: a zip checked with the network turned off and zero requests, a content policy that refuses connections, a folder dropped from the disk with the browser's own drag events, wrong and damaged files, the example, forgetting a project on reload, GitHub links, the picture and its links, no sideways scrolling at 320, 390, 768 and 1280 pixels, theme, and text contrast of at least 4.5:1 in both themes.

The contrast test cannot see the picture behind the headline. That text was measured from screenshots, on the start page of the website and for three results, in both themes and at six widths from 320 to 1920 pixels. The lowest contrast was above 4.5:1. The three results were measured before the website was added.

## False alarms and speed

The rules were tried on 15 published npm packages. No package is "Not ready" any more. All still get "Needs attention", often for an email address in `package.json` or a README, or for a missing `.gitignore`, which npm leaves out of packages.

In Chrome without a visible window, the website checked 1,500 source files of 6 KB in about 3 seconds and 6,000 in about 22 seconds. A zip with a 300 MB file inside took under a second, because large files are not read.

## Other systems

On 29 December 2026 GitHub Actions ran lint, type check, unit tests, both builds and both audits on Linux, macOS and Windows, and the browser tests on Linux. Everything passed.

## Not tested

- The website has only been tested in Chrome, not in Firefox or Safari.
- The browser tests have not been run on macOS.
- HEIC detection was tested with a synthetic file, not with a photo from a phone.
