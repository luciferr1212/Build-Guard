# Guard

Guard is a VS Code extension for the `guard` command-line tool. It saves snapshots of individual workspace files, shows per-file history in the Guard Activity Bar view, opens read-only diffs, and rolls back files with confirmation.

The extension runs the `guard` binary directly and serializes all CLI calls in a queue.

## Install

Install the packaged `.vsix` file from the command line:

```bash
code --install-extension vscode-guard-0.2.0.vsix
```

Or open the Extensions view, choose **Install from VSIX...** from the `...` menu, and pick the `.vsix` file.

## Pointing to guard.exe

The extension resolves the executable in this order:

1. `guard.executablePath`, if non-empty.
2. `<extension folder>/bin/guard.exe` on Windows (or `bin/guard` on Linux/macOS), if present.
3. `guard` on `PATH`.

If `guard` cannot be started, VS Code shows an error with an **Open Settings** button for `guard.executablePath`.

## Commands

| Command                                | Description                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| `Guard: Commit File`                   | Save the active file if dirty, prompt for an optional name, and save a snapshot.        |
| `Guard: Roll Back File...`             | Save the active file, pick a commit or last `GOOD` commit, confirm, and restore it.     |
| `Guard: Roll Back to This Commit`      | Roll back to the selected commit item in the History view.                              |
| `Guard: Roll Back to Last GOOD Commit` | Confirm and restore the active file to its latest `GOOD` commit.                        |
| `Guard: Compare with Working File`     | Open a read-only diff between a snapshot and the working file.                          |
| `Guard: Compare with Previous Commit`  | Open a read-only diff between the selected commit and the previous commit of that file. |
| `Guard: Name Commit...`                | Set or clear the name of an existing commit.                                            |
| `Guard: Show Storage Stats`            | Show commit count, referenced lines, unique lines, and space saved.                     |
| `Guard: Refresh History`               | Clear the diff cache and reload the History view and status bar.                        |

## Settings

- `guard.executablePath` (string, default `""`): path to the `guard` executable.
- `guard.commitOnSave` (boolean, default `false`): commit a tracked file 500 ms after save when it has changes. Files under `.guard/` are skipped.

## Known Limits

- There is no locking, so never run two `guard` processes on the same folder.
- There is no `fsync` and no recovery of a half-written `blobs.dat` (commands stop with a corruption error).
- `GOOD` means only that `g++ -fsyntax-only` passed; a link error still gives `GOOD`.
- The `.guard` folder belongs to the folder where the command is run.
- A symbolic link is treated as a different file.
- Rollback keeps the permissions of the file it replaces, and on Windows a read-only target makes the rollback fail without damaging the file.
