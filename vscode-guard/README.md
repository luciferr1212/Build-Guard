# Guard

Guard is a VS Code extension for the `guard` command-line tool. It lets you save snapshots ("commits") of individual workspace files, inspect their history in the Explorer sidebar, diff snapshots against the working file, and roll back to any snapshot.

The extension runs the `guard` executable directly and does not reimplement storage or version-control logic.

## Install

Package the extension or install an existing `.vsix` file from VS Code:

```bash
code --install-extension vscode-guard-0.1.0.vsix
```

Or open the Extensions view, choose **Install from VSIX...** from the `...` menu, and select the `.vsix` file.

## Executable Setup

The extension locates `guard` in this order:

1. The `guard.executablePath` setting, if non-empty.
2. `<extension folder>/bin/guard.exe` (Windows) or `<extension folder>/bin/guard` (Linux/macOS), if present.
3. `guard` on your system `PATH`.

If `guard` cannot be started, VS Code shows an error with an **Open Settings** button pointing to `guard.executablePath`.

## Commands

| Command                            | Description                                                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `Guard: Commit File`               | Save the active file if dirty, ask for an optional name, and create a snapshot.           |
| `Guard: Roll Back File...`         | Save the active file, choose a commit or the last `GOOD` commit, confirm, and restore it. |
| `Guard: Compare with Working File` | Open a read-only diff between a snapshot and the current file.                            |
| `Guard: Name Commit...`            | Set or clear the name of an existing commit.                                              |
| `Guard: Show Storage Stats`        | Display commit count, referenced lines, unique lines, and space saved.                    |
| `Guard: Refresh History`           | Reload the History view and status bar indicator.                                         |

## Settings

- `guard.executablePath` (string, default `""`): full path to the `guard` binary.
- `guard.commitOnSave` (boolean, default `false`): commit a file 500 ms after saving, only if it already has at least one commit. Files inside `.guard/` are ignored.

## Known Limits

- `guard` stores its `.guard/` directory per workspace folder; files outside an open workspace folder are not supported.
- A `GOOD` status only means `g++ -fsyntax-only` exited with code 0; it does not link or run tests.
- `guard` has no internal file locking; the extension serializes all calls it starts, but running the CLI concurrently in a terminal is not coordinated.
