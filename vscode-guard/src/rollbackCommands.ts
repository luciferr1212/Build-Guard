import * as vscode from 'vscode';
import { pickCommit, requireWorkspaceFile, saveIfDirty, showGuardError } from './commands';
import { findPreviousCommit, withBusyPath } from './commitState';
import { buildGuardUri } from './contentProvider';
import { GuardClient } from './guardClient';
import { CommitTreeItem } from './historyView';

async function confirmAndRollback(
  client: GuardClient,
  cwd: string,
  relPath: string,
  target: number | '--good',
  onChanged: () => void,
): Promise<void> {
  const label = target === '--good' ? 'the last good commit' : `commit ${target}`;
  const choice = await vscode.window.showWarningMessage(
    `Replace ${relPath} with ${label}?`,
    { modal: true, detail: 'The current state is saved as a backup commit first.' },
    'Roll Back',
  );
  if (choice !== 'Roll Back') {
    return;
  }
  const result = await client.rollback(cwd, relPath, target);
  void vscode.window.showInformationMessage(result.lines.join('\n'));
  onChanged();
}

export async function runRollbackFile(
  client: GuardClient,
  busyPaths: Set<string>,
  onChanged: () => void,
  item?: CommitTreeItem,
): Promise<void> {
  const file = requireWorkspaceFile(item);
  if (!file) {
    return;
  }
  try {
    await withBusyPath(busyPaths, file.uri.toString(), async () => {
      if (!(await saveIfDirty(file.uri))) {
        return;
      }
      const picked = item
        ? undefined
        : await pickCommit(client, file, true, `Select a snapshot to restore ${file.relPath}`);
      const target = item ? item.entry.number : picked?.target;
      if (target === undefined) {
        return;
      }
      await confirmAndRollback(client, file.cwd, file.relPath, target, onChanged);
    });
  } catch (err) {
    showGuardError(err);
  }
}

export async function runRollbackToLastGood(
  client: GuardClient,
  busyPaths: Set<string>,
  onChanged: () => void,
): Promise<void> {
  const file = requireWorkspaceFile();
  if (!file) {
    return;
  }
  try {
    await withBusyPath(busyPaths, file.uri.toString(), async () => {
      if (!(await saveIfDirty(file.uri))) {
        return;
      }
      await confirmAndRollback(client, file.cwd, file.relPath, '--good', onChanged);
    });
  } catch (err) {
    showGuardError(err);
  }
}

export async function runCompareWithWorking(
  client: GuardClient,
  item?: CommitTreeItem,
): Promise<void> {
  const file = requireWorkspaceFile(item);
  if (!file) {
    return;
  }
  try {
    const picked = item
      ? undefined
      : await pickCommit(client, file, false, `Compare ${file.relPath}`);
    const commitNum = item
      ? item.entry.number
      : typeof picked?.target === 'number'
        ? picked.target
        : undefined;
    if (commitNum === undefined) {
      return;
    }
    const left = buildGuardUri(file.cwd, file.relPath, commitNum);
    const title = `${file.relPath} (commit ${commitNum}) <-> ${file.relPath} (working)`;
    await vscode.commands.executeCommand('vscode.diff', left, file.uri, title);
  } catch (err) {
    showGuardError(err);
  }
}

export async function runCompareWithPrevious(
  client: GuardClient,
  item?: CommitTreeItem,
): Promise<void> {
  const file = requireWorkspaceFile(item);
  if (!file || !item) {
    return;
  }
  try {
    const commits = await client.list(file.cwd, file.relPath);
    const prev = findPreviousCommit(commits, item.entry.number);
    if (!prev) {
      void vscode.window.showInformationMessage('This is the oldest commit of the file.');
      return;
    }
    const left = buildGuardUri(file.cwd, file.relPath, prev.number);
    const right = buildGuardUri(file.cwd, file.relPath, item.entry.number);
    const title = `${file.relPath} (commit ${prev.number}) <-> ${file.relPath} (commit ${item.entry.number})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title);
  } catch (err) {
    showGuardError(err);
  }
}
