# Changelog

## 0.2.0 - 2026-12-05

### CLI 1.1

- Preserve the original file name letter case on rollback while comparing paths case-insensitively on Windows using `pathKey` (W1).
- Switch `stdout` to binary mode on Windows in `guard show` so line endings are written without CRLF translation (W2).
- Sync `vscode-guard/bin/guard.exe` with the rebuilt CLI binary.
- Tests: add binary `show` and Windows path case checks in `guard-lab.js`; retire superseded P5 and P6 checks in `tests/run_tests.ps1`.

### Extension 0.2.0

- Move the History view into a dedicated Guard Activity Bar container.
- Add `Guard: Roll Back to Last GOOD Commit` and `Guard: Compare with Previous Commit` commands.
- Mark the matching commit as `current` in the History view and show warning indicators on errors or `BAD` commits.
- Watch `.guard/commits/*.txt` for external changes and clear the diff content cache on refresh.
- Track busy file paths during commit and rollback to prevent `commitOnSave` races, with unit tests in `vscode-guard/test/commitState.test.ts`.
- Bump extension version to 0.2.0 and update documentation.
