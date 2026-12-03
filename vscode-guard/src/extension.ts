import * as vscode from 'vscode';
import {
  runCommitFile,
  runCompareWithWorking,
  runNameCommit,
  runRollbackFile,
  runShowStats,
} from './commands';
import { GUARD_SCHEME, GuardContentProvider } from './contentProvider';
import { GuardClient, resolveGuardExecutable } from './guardClient';
import { CommitTreeItem, HistoryTreeProvider } from './historyView';
import { GuardStatusBar, toWorkspaceFile } from './statusBar';

const SAVE_DEBOUNCE_MS = 500;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Guard');
  const client = new GuardClient(
    () => {
      const configured = vscode.workspace
        .getConfiguration('guard')
        .get<string>('executablePath', '');
      return resolveGuardExecutable(configured, context.extensionPath);
    },
    (line) => output.appendLine(line),
  );

  const statusBar = new GuardStatusBar(client);
  const history = new HistoryTreeProvider(client);
  const contentProvider = new GuardContentProvider(client);
  const saveTimers = new Map<string, NodeJS.Timeout>();

  const refreshAll = (): void => {
    void statusBar.refresh();
    history.refresh();
  };

  const scheduleCommitOnSave = (doc: vscode.TextDocument): void => {
    const enabled = vscode.workspace.getConfiguration('guard').get<boolean>('commitOnSave', false);
    if (!enabled) {
      return;
    }
    const file = toWorkspaceFile(doc.uri);
    if (!file || file.relPath === '.guard' || file.relPath.startsWith('.guard/')) {
      return;
    }
    const key = doc.uri.toString();
    const prev = saveTimers.get(key);
    if (prev) {
      clearTimeout(prev);
    }
    saveTimers.set(
      key,
      setTimeout(async () => {
        saveTimers.delete(key);
        try {
          const st = await client.status(file.cwd, file.relPath);
          if (st.kind === 'changed') {
            await client.commit(file.cwd, file.relPath);
            refreshAll();
          }
        } catch {
          // Errors from background auto-commit are already logged to the Guard output channel.
        }
      }, SAVE_DEBOUNCE_MS),
    );
  };

  context.subscriptions.push(
    output,
    statusBar,
    history,
    vscode.window.registerTreeDataProvider('guard.history', history),
    vscode.workspace.registerTextDocumentContentProvider(GUARD_SCHEME, contentProvider),
    vscode.commands.registerCommand('guard.commitFile', () => runCommitFile(client, refreshAll)),
    vscode.commands.registerCommand('guard.rollbackFile', () =>
      runRollbackFile(client, refreshAll),
    ),
    vscode.commands.registerCommand('guard.rollbackToCommit', (item?: CommitTreeItem) =>
      runRollbackFile(client, refreshAll, item),
    ),
    vscode.commands.registerCommand('guard.compareWithWorking', (item?: CommitTreeItem) =>
      runCompareWithWorking(client, item),
    ),
    vscode.commands.registerCommand('guard.nameCommit', (item?: CommitTreeItem) =>
      runNameCommit(client, refreshAll, item),
    ),
    vscode.commands.registerCommand('guard.showStats', () => runShowStats(client)),
    vscode.commands.registerCommand('guard.refreshHistory', () => refreshAll()),
    vscode.window.onDidChangeActiveTextEditor(() => refreshAll()),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      refreshAll();
      scheduleCommitOnSave(doc);
    }),
    new vscode.Disposable(() => {
      for (const timer of saveTimers.values()) {
        clearTimeout(timer);
      }
      saveTimers.clear();
    }),
  );

  refreshAll();
}

export function deactivate(): void {}
