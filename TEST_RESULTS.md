# Test results

First run on 22 December 2026, last run on 29 December 2026, with Windows 11, Node.js 24.14.0, npm 11.9.0, git 2.48.1 and Google Chrome.

On 22 December every check was run twice: in the repository, and in a clean folder extracted from the source zip after `npm ci`. The results were the same.

On 29 December 2026, after adding the project links and removing example email addresses, every check was run again in the repository only, with the same results.

Later that day the dashboard was redesigned and one browser test was added. Every check was run again in the repository only.

Last, opening a zip in the dashboard was added, with 8 new server tests and 3 new browser tests. Every check was run again in the repository, and the start file was run in a clean folder extracted from the source zip. The tables show those results.

| Check | Command | Result |
| --- | --- | --- |
| Lint | `npm run lint` | Passed, 0 errors and 0 warnings |
| Type check | `npm run typecheck` | Passed, strict mode, core also checked without Node types |
| Unit and integration tests | `npm test` | 270 passed, 1 skipped, 0 failed |
| Build | `npm run build` | Passed |
| Demo build | `npm run build:demo` | Passed, base path `/repoready/` |
| Browser tests | `npm run test:e2e` | 21 passed, 0 failed |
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
| zip.test.ts | 16 | 0 | Unsafe paths, zip bombs, false sizes, damage, encryption, links |
| folder.test.ts | 14 | 1 | Links out of the project, git states, no git, hostile git config, nothing modified |
| images.test.ts | 13 | 0 | EXIF, GPS, XMP, damaged images, cleaned copies |
| leaks.test.ts | 11 | 0 | No fragment of a planted value in any report, terminal text, error, badge or API response |
| server.test.ts | 17 | 0 | Session key, Host and Origin checks, loopback only, no file access, opening a zip with its size and safety limits, busy port |
| cli.test.ts | 8 | 0 | Exit codes, formats, output files |
| fixtures.test.ts | 2 | 0 | Real folders on disk, same result as the browser demo |

## Browser tests

Nine tests run against the real server with a project on disk: result page, missing key, filters, keyboard use, inventory, checklist, downloads that match their preview, a new scan after a change, and a search for planted values on every page. Three open a zip with the button, by dropping it and with the keyboard. Nine run against the demo build: the picture on the overview and its links, no outside requests, no sideways scrolling at 320, 390, 768 and 1280 pixels, theme, and text contrast of at least 4.5:1 in both themes.

The contrast test cannot see the picture behind the headline. That text was measured once by hand from screenshots, for three results, both themes and six widths from 320 to 1920 pixels. The lowest contrast was above 4.5:1.

## Not tested

- The GitHub Actions workflows have not run, because the repository has not been published.
- RepoReady has not been run on Linux or macOS.
- HEIC detection was tested with a synthetic file, not with a photo from a phone.
