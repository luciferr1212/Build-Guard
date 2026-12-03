# Build-Guard

Build-Guard is a lightweight, single-file version-control tool (`guard`) written in C++17, paired with a thin VS Code extension (`vscode-guard`).

It saves snapshots ("commits") of individual source files, deduplicates identical lines across commits, checks whether `.cpp` snapshots compile with `g++`, and rolls back to any earlier snapshot while automatically backing up uncommitted changes.

## Repository Layout

- `main.cpp` — The entire `guard` CLI in a single C++17 source file (standard library only, no third-party dependencies).
- `vscode-guard/` — VS Code extension that wraps the `guard` executable (History view in Explorer, status bar indicator, diff view, rollback confirmation, and optional commit-on-save).
- `tests/run_tests.ps1` — PowerShell test suite for the CLI (including differential tests against earlier revisions).
- `guard-lab.js` — Cross-platform Node.js scenario runner for the `guard` binary.

## How `guard` Works

All data is stored in a `.guard/` folder inside the current working directory:

- `.guard/blobs.dat` — Append-only line store (`<fnv1a-64-hash>\t<line>\n`), read and written in binary mode. Every unique line is stored once and verified by hash on load.
- `.guard/commits/N.txt` — Snapshot metadata (normalized file path, build status `GOOD`/`BAD`/`UNKNOWN`, optional name, final-newline flag) followed by the ordered list of line IDs.

For `.cpp` files with safe paths, `guard commit` runs `g++ -fsyntax-only` to mark the snapshot `GOOD` or `BAD` (non-`.cpp` files or unavailable `g++` are marked `UNKNOWN`). Commits are still saved when `BAD` so broken states are preserved.

## Building the CLI

Requires `g++` with C++17 support:

```bash
g++ -std=c++17 -Wall -Wextra -pedantic -o guard main.cpp
```

To build the test-only weak-hash binary (uses line length as the hash to force hash collisions):

```bash
g++ -std=c++17 -Wall -Wextra -pedantic -DGUARD_WEAK_HASH -o guard_weak main.cpp
```

## CLI Commands

| Command | Description |
| --- | --- |
| `guard commit <file> [name]` | Save a snapshot of `<file>` (skips if unchanged since its latest commit) and run the syntax check on `.cpp` files. |
| `guard rollback <file> <N\|--good>` | Restore `<file>` to commit `N` or its latest `GOOD` commit, saving an automatic backup commit first if the current file has unsaved changes. |
| `guard list [file]` | List all commits, or only commits for `<file>`. |
| `guard status <file>` | Report whether `<file>` matches an existing commit, has changed since its last commit, or has no commits yet. |
| `guard pin <N> <name>` | Set or update the name of commit `N` (an empty name resets it to `-`). |
| `guard show <N>` | Print the exact reconstructed content of commit `N` to stdout. |
| `guard stats` | Print commit count, total referenced lines, distinct referenced lines, and space saved. |

## VS Code Extension (`vscode-guard`)

See [vscode-guard/README.md](vscode-guard/README.md) for full details.

```bash
cd vscode-guard
npm install
npm run compile
npm test
npx vsce package --allow-missing-repository
```

Install the resulting `.vsix` in VS Code and configure `guard.executablePath` (or place `guard` / `guard.exe` in `vscode-guard/bin/` or on your `PATH`).

## Running Tests

- **CLI (PowerShell on Windows):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File tests\run_tests.ps1
  ```
- **CLI (Node.js 18+):**
  ```bash
  node guard-lab.js ./guard
  ```
- **VS Code Extension (Node.js test runner):**
  ```bash
  cd vscode-guard && npm test
  ```

## Known Limitations

- **Single-file scope:** `guard` tracks snapshots per file inside a single `.guard/` directory rather than full multi-file repository trees or branches.
- **Syntax check only:** A `GOOD` status means `g++ -fsyntax-only` exited with code 0; it does not link external libraries or run tests.
- **No concurrent file locking:** `guard` does not lock `.guard/`; the VS Code extension serializes its own calls through a queue, but concurrent manual CLI invocations in the same folder are not coordinated.
- **No crash recovery for torn writes:** Commit files are written atomically via temp files, while `blobs.dat` is append-only without `fsync` or journal recovery.
- **Platform notes:** File permission preservation on rollback works on POSIX (`chmod` modes); on Windows, rolling back over a read-only file fails without modifying the original file.

## License

MIT — see [vscode-guard/LICENSE](vscode-guard/LICENSE).
