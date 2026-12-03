import * as vscode from 'vscode';
import { buildGuardUri } from './contentProvider';
import { GuardClient, GuardError } from './guardClient';
import { CommitTreeItem } from './historyView';
import { CommitEntry } from './parse';
import { WorkspaceFile, getActiveWorkspaceFile } from './statusBar';

interface CommitPickItem extends vscode.QuickPickItem {
  target: number | '--good';
  entry?: CommitEntry;
}

const noLineBreaks = (val: string): string | null =>
  /[\r\n]/.test(val) ? 'Name must not contain line breaks.' : null;

export function showGuardError(err: unknown): void {
  if (err instanceof GuardError && err.code === 'ENOENT') {
    void vscode.window
      .showErrorMessage('Could not start the guard executable.', 'Open Settings')
      .then((choice) => {
        if (choice === 'Open Settings') {
          void vscode.commands.executeCommand(
            'workbench.action.openSettings',
            'guard.executablePath',
          );
        }
      });
    return;
  }
  void vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
}

async function saveIfDirty(uri: vscode.Uri): Promise<boolean> {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  return !doc || !doc.isDirty ? true : doc.save();
}

function requireWorkspaceFile(item?: CommitTreeItem): WorkspaceFile | undefined {
  const file = item ? item.file : getActiveWorkspaceFile();
  if (!file) {
    void vscode.window.showInformationMessage('Open a workspace file to use Guard.');
  }
  return file;
}

async function pickCommit(
  client: GuardClient,
  file: WorkspaceFile,
  includeLastGood: boolean,
  placeHolder: string,
): Promise<CommitPickItem | undefined> {
  const commits = await client.list(file.cwd, file.relPath);
  if (commits.length === 0) {
    void vscode.window.showInformationMessage('No commits for this file yet.');
    return undefined;
  }
  const items: CommitPickItem[] = includeLastGood
    ? [
        {
          label: 'Last good commit',
          description: 'GOOD',
          detail: 'Latest compiling commit',
          target: '--good',
        },
      ]
    : [];
  for (let i = commits.length - 1; i >= 0; i--) {
    const c = commits[i];
    items.push({
      label: c.name ? `#${c.number} ${c.name}` : `#${c.number}`,
      description: c.status,
      detail: `${c.lineCount} lines`,
      target: c.number,
      entry: c,
    });
  }
  return vscode.window.showQuickPick(items, { placeHolder });
}

export async function runCommitFile(client: GuardClient, onChanged: () => void): Promise<void> {
  const file = requireWorkspaceFile();
  if (!file) {
    return;
  }
  try {
    if (!(await saveIfDirty(file.uri))) {
      return;
    }
    const name = await vscode.window.showInputBox({
      prompt: 'Optional commit name',
      placeHolder: 'Leave empty for unnamed commit',
      validateInput: noLineBreaks,
    });
    if (name === undefined) {
      return;
    }
    const result = await client.commit(file.cwd, file.relPath, name);
    if (result.kind === 'saved' && result.status === 'BAD') {
      void vscode.window.showWarningMessage(
        `Saved as commit ${result.number}, but the file does not compile`,
      );
    } else {
      void vscode.window.showInformationMessage(result.raw);
    }
    onChanged();
  } catch (err) {
    showGuardError(err);
  }
}

export async function runRollbackFile(
  client: GuardClient,
  onChanged: () => void,
  item?: CommitTreeItem,
): Promise<void> {
  const file = requireWorkspaceFile(item);
  if (!file) {
    return;
  }
  try {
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
    const label = target === '--good' ? 'the last good commit' : `commit ${target}`;
    const choice = await vscode.window.showWarningMessage(
      `Replace ${file.relPath} with ${label}?`,
      { modal: true, detail: 'The current state is saved as a backup commit first.' },
      'Roll Back',
    );
    if (choice !== 'Roll Back') {
      return;
    }
    const result = await client.rollback(file.cwd, file.relPath, target);
    void vscode.window.showInformationMessage(result.lines.join('\n'));
    onChanged();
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

export async function runNameCommit(
  client: GuardClient,
  onChanged: () => void,
  item?: CommitTreeItem,
): Promise<void> {
  const file = requireWorkspaceFile(item);
  if (!file) {
    return;
  }
  try {
    const picked = item
      ? undefined
      : await pickCommit(client, file, false, 'Select a commit to name');
    const commitNum = item
      ? item.entry.number
      : typeof picked?.target === 'number'
        ? picked.target
        : undefined;
    if (commitNum === undefined) {
      return;
    }
    const newName = await vscode.window.showInputBox({
      prompt: `New name for commit #${commitNum}`,
      value: item ? item.entry.name : (picked?.entry?.name ?? ''),
      placeHolder: 'Leave empty to clear the name',
      validateInput: noLineBreaks,
    });
    if (newName === undefined) {
      return;
    }
    const result = await client.pin(file.cwd, commitNum, newName);
    void vscode.window.showInformationMessage(result.raw);
    onChanged();
  } catch (err) {
    showGuardError(err);
  }
}

export async function runShowStats(client: GuardClient): Promise<void> {
  const file = requireWorkspaceFile();
  if (!file) {
    return;
  }
  try {
    const lines = await client.stats(file.cwd);
    void vscode.window.showInformationMessage(lines.join('\n'));
  } catch (err) {
    showGuardError(err);
  }
}
