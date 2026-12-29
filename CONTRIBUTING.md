# Contributing

Thanks for helping. Bug reports about false alarms and missed secrets are the most useful.

## Never include real data

Do not paste a real credential, name, phone number or email address into an issue, test or commit. Describe the shape instead, for example "a 40-character token that starts with `abc_`".

## Set up

```bash
npm install
npm run check
```

`npm run dev` starts the website with live reload. To work on it with a real folder, run `npm run build` and then `node dist/cli/index.js serve <folder>`.

## Add a rule

1. Add its id, texts, severity and confidence to `src/core/rules/registry.ts`.
2. Add the detection in `src/core/rules/`. Content rules belong in `content.ts` and must list every raw value in `secrets`, so the redactor knows it.
3. Use bounded repetition in regular expressions, such as `{1,200}`. The scanner reads files that somebody else may have written.
4. Add tests for a match, a near miss and a placeholder. Join fake credentials from pieces with `join()` from `tests/helpers/fakes.ts`, so no file contains something that looks like a real one.
5. Add the fake value to `RAW` in `tests/leaks.test.ts`.

## Ground rules

- `src/core` and `src/demo` run in the browser. They cannot import Node modules.
- Nothing may write inside the audited project.
- Error messages are fixed sentences without file content or absolute paths.
- Only `src/node/git.ts` and `src/server/open-link.ts` may start a process.
- The website may not make network requests.

## Before a pull request

Run `npm run check`, `npm run test:e2e`, `npm run self-audit` and `npm run privacy-audit`. After changing a dependency, run `npm run licenses`. After changing the dashboard, run `npm run build` and `node scripts/screenshots.mjs`.
