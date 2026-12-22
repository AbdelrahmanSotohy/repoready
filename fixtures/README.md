# Fixtures

All data here is synthetic.

- `clean-project` is a small project that RepoReady rates as ready. The tests scan it from disk.
- The student project with planted problems is defined in `src/demo/project.ts`. Its fake credentials are joined from pieces, so they are not stored here. Write it to disk with `npm run build:node` and `npm run fixture -- .tmp/smart-plant-monitor --git`.
