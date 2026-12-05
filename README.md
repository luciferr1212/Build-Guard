# Build-Guard

Build-Guard contains `guard`, a single-file C++17 version-control CLI, and `vscode-guard`, a VS Code extension that wraps it.

`guard` saves per-file snapshots in `.guard/`, deduplicates lines in `.guard/blobs.dat`, checks `.cpp` files with `g++ -fsyntax-only`, and restores earlier snapshots with an automatic backup of unsaved changes.

## Build

Requires `g++` with C++17 support:

```powershell
g++ -std=c++17 -Wall -Wextra -pedantic -o guard.exe main.cpp
```

Weak-hash test build (uses line length as the hash):

```powershell
g++ -std=c++17 -Wall -Wextra -pedantic -DGUARD_WEAK_HASH -o guard_weak.exe main.cpp
```

## CLI Commands

| Command | What it does |
| --- | --- |
| `guard commit <file> [name]` | Save a snapshot of `<file>` if changed, and check `.cpp` syntax with `g++`. |
| `guard rollback <file> <N\|--good>` | Restore `<file>` to commit `N` or its latest `GOOD` commit, backing up unsaved edits first. |
| `guard list [file]` | List all commits, or only commits for `<file>`. |
| `guard status <file>` | Report if `<file>` matches a commit, changed since the last commit, or has no commits. |
| `guard pin <N> <name>` | Set or clear the name of commit `N` (empty name stores `-`). |
| `guard show <N>` | Write the exact bytes of commit `N` to stdout. |
| `guard stats` | Print commit count, referenced lines, unique lines, and space saved. |

## Tests

Run the cross-platform Node.js scenario suite:

```powershell
node guard-lab.js guard.exe guard_weak.exe
```

Run the Windows PowerShell test suite:

```powershell
powershell -ExecutionPolicy Bypass -File tests/run_tests.ps1
```

## Project Tree

```text
.
├── main.cpp              # guard C++17 CLI
├── guard-lab.js          # Node.js scenario test runner
├── tests/
│   └── run_tests.ps1     # Windows PowerShell test suite
├── vscode-guard/         # VS Code extension (src/, test/, bin/)
├── CHANGELOG.md
├── LICENSE
└── README.md
```

## Known Limits

- There is no locking, so never run two `guard` processes on the same folder.
- There is no `fsync` and no recovery of a half-written `blobs.dat` (commands stop with a corruption error).
- `GOOD` means only that `g++ -fsyntax-only` passed; a link error still gives `GOOD`.
- The `.guard` folder belongs to the folder where the command is run.
- A symbolic link is treated as a different file.
- Rollback keeps the permissions of the file it replaces, and on Windows a read-only target makes the rollback fail without damaging the file.

## VS Code Extension

See [vscode-guard/README.md](vscode-guard/README.md) for installation, commands, and settings.
