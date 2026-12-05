import * as vscode from 'vscode';
import { runCommitFile, runNameCommit, runShowStats } from './commands';
import { isBusy } from './commitState';
import { GUARD_SCHEME, GuardContentProvider } from './contentProvider';
import { GuardClient, resolveGuardExecutable } from './guardClient';
import { CommitTreeItem, HistoryTreeProvider } from './historyView';
import {
  runCompareWithPrevious,
  runCompareWithWorking,
  runRollbackFile,
  runRollbackToLastGood,
} from './rollbackCommands';
import { GuardStatusBar, toWorkspaceFile } from './statusBar';

const SAVE_DEBOUNCE_MS = 500;
const WATCHER_DEBOUNCE_MS = 300;

function createCommitWatchers(onExternalChange: () => void): vscode.Disposable {
  const watchers: vscode.FileSystemWatcher[] = [];
  let timer: NodeJS.Timeout | undefined;

  const schedule = (): void => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      onExternalChange();
    }, WATCHER_DEBOUNCE_MS);
  };

  const resetWatchers = (): void => {
    for (const w of watchers.splice(0)) {
      w.dispose();
    }
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const pattern = new vscode.RelativePattern(folder, '.guard/commits/*.txt');
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      watcher.onDidCreate(schedule);
      watcher.onDidChange(schedule);
      watcher.onDidDelete(schedule);
      watchers.push(watcher);
    }
  };

  resetWatchers();
  const folderSub = vscode.workspace.onDidChangeWorkspaceFolders(resetWatchers);
  return new vscode.Disposable(() => {
    folderSub.dispose();
    if (timer) {
      clearTimeout(timer);
    }
    for (const w of watchers) {
      w.dispose();
    }
  });
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Guard');
  const log = (line: string): void => output.appendLine(line);
  const client = new GuardClient(() => {
    const configured = vscode.workspace.getConfiguration('guard').get<string>('executablePath', '');
    return resolveGuardExecutable(configured, context.extensionPath);
  }, log);

  const statusBar = new GuardStatusBar(client, log);
  const history = new HistoryTreeProvider(client, log);
  const contentProvider = new GuardContentProvider(client);
  const busyPaths = new Set<string>();
  const saveTimers = new Map<string, NodeJS.Timeout>();

  const refreshAll = (): void => {
    void statusBar.refresh();
    history.refresh();
  };

  const scheduleCommitOnSave = (doc: vscode.TextDocument): void => {
    const key = doc.uri.toString();
    const prev = saveTimers.get(key);
    if (prev) {
      clearTimeout(prev);
      saveTimers.delete(key);
    }
    if (isBusy(busyPaths, key)) {
      return;
    }
    if (!vscode.workspace.getConfiguration('guard').get<boolean>('commitOnSave', false)) {
      return;
    }
    const file = toWorkspaceFile(doc.uri);
    if (!file || file.relPath === '.guard' || file.relPath.startsWith('.guard/')) {
      return;
    }
    saveTimers.set(
      key,
      setTimeout(async () => {
        saveTimers.delete(key);
        if (isBusy(busyPaths, key)) {
          return;
        }
        try {
          const st = await client.status(file.cwd, file.relPath);
          if (st.kind === 'changed' && !isBusy(busyPaths, key)) {
            await client.commit(file.cwd, file.relPath);
            refreshAll();
          }
        } catch (err) {
          log(`Auto-commit error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }, SAVE_DEBOUNCE_MS),
    );
  };

  const watcherDisposable = createCommitWatchers(() => {
    contentProvider.clearCache();
    refreshAll();
  });

  context.subscriptions.push(
    output,
    statusBar,
    history,
    contentProvider,
    watcherDisposable,
    vscode.window.registerTreeDataProvider('guard.history', history),
    vscode.workspace.registerTextDocumentContentProvider(GUARD_SCHEME, contentProvider),
    vscode.commands.registerCommand('guard.commitFile', () =>
      runCommitFile(client, busyPaths, refreshAll),
    ),
    vscode.commands.registerCommand('guard.rollbackFile', () =>
      runRollbackFile(client, busyPaths, refreshAll),
    ),
    vscode.commands.registerCommand('guard.rollbackToCommit', (item?: CommitTreeItem) =>
      runRollbackFile(client, busyPaths, refreshAll, item),
    ),
    vscode.commands.registerCommand('guard.rollbackToLastGood', () =>
      runRollbackToLastGood(client, busyPaths, refreshAll),
    ),
    vscode.commands.registerCommand('guard.compareWithWorking', (item?: CommitTreeItem) =>
      runCompareWithWorking(client, item),
    ),
    vscode.commands.registerCommand('guard.compareWithPrevious', (item?: CommitTreeItem) =>
      runCompareWithPrevious(client, item),
    ),
    vscode.commands.registerCommand('guard.nameCommit', (item?: CommitTreeItem) =>
      runNameCommit(client, refreshAll, item),
    ),
    vscode.commands.registerCommand('guard.showStats', () => runShowStats(client)),
    vscode.commands.registerCommand('guard.refreshHistory', () => {
      contentProvider.clearCache();
      refreshAll();
    }),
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
