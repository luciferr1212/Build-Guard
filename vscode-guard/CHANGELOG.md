# Changelog

## 0.2.0 - 2026-12-05

- Move the History view into a dedicated Guard Activity Bar container.
- Add `Guard: Roll Back to Last GOOD Commit` and `Guard: Compare with Previous Commit` commands.
- Mark the matching commit as `current` in the History view and show warning indicators on errors or `BAD` commits.
- Watch `.guard/commits/*.txt` for external changes and clear the diff content cache on refresh.
- Track busy file paths during commit and rollback to prevent `commitOnSave` races, with unit tests in `test/commitState.test.ts`.
- Bump extension version to 0.2.0 and update documentation.

## 0.1.0

- Initial release with file snapshots, rollback with confirmation, Explorer History view, read-only diff view, commit naming, storage stats, status bar indicator, and optional commit-on-save.
