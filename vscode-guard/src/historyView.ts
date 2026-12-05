import * as vscode from 'vscode';
import { findCurrentCommitNumber } from './commitState';
import { GuardClient } from './guardClient';
import { BuildStatus, CommitEntry } from './parse';
import { WorkspaceFile, getActiveWorkspaceFile } from './statusBar';

function iconForStatus(status: BuildStatus): vscode.ThemeIcon {
  if (status === 'GOOD') {
    return new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
  }
  if (status === 'BAD') {
    return new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'));
  }
  return new vscode.ThemeIcon('question', new vscode.ThemeColor('testing.iconQueued'));
}

export class CommitTreeItem extends vscode.TreeItem {
  readonly entry: CommitEntry;
  readonly file: WorkspaceFile;

  constructor(entry: CommitEntry, file: WorkspaceFile, isCurrent: boolean) {
    const label = entry.name ? `#${entry.number} ${entry.name}` : `#${entry.number}`;
    super(label, vscode.TreeItemCollapsibleState.None);
    this.entry = entry;
    this.file = file;
    const base = `${entry.status}, ${entry.lineCount} lines`;
    this.description = isCurrent ? `${base}, current` : base;
    this.contextValue = 'commit';
    this.iconPath = iconForStatus(entry.status);
  }
}

export class ErrorTreeItem extends vscode.TreeItem {
  constructor(message: string) {
    super('Guard is not available', vscode.TreeItemCollapsibleState.None);
    this.description = message;
    this.tooltip = message;
    this.iconPath = new vscode.ThemeIcon('warning');
    this.contextValue = 'error';
  }
}

export type HistoryItem = CommitTreeItem | ErrorTreeItem;

export class HistoryTreeProvider
  implements vscode.TreeDataProvider<HistoryItem>, vscode.Disposable
{
  private readonly client: GuardClient;
  private readonly logError: (line: string) => void;
  private readonly emitter = new vscode.EventEmitter<HistoryItem | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(client: GuardClient, logError: (line: string) => void) {
    this.client = client;
    this.logError = logError;
  }

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(element: HistoryItem): vscode.TreeItem {
    return element;
  }

  async getChildren(): Promise<HistoryItem[]> {
    const file = getActiveWorkspaceFile();
    if (!file) {
      return [];
    }
    try {
      const commits = await this.client.list(file.cwd, file.relPath);
      const status = await this.client.status(file.cwd, file.relPath);
      const currentNumber = findCurrentCommitNumber(status);
      return commits
        .reverse()
        .map((entry) => new CommitTreeItem(entry, file, entry.number === currentNumber));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logError(`History refresh error: ${message}`);
      return [new ErrorTreeItem(message)];
    }
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
