import * as vscode from 'vscode';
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

  constructor(entry: CommitEntry, file: WorkspaceFile) {
    const label = entry.name ? `#${entry.number} ${entry.name}` : `#${entry.number}`;
    super(label, vscode.TreeItemCollapsibleState.None);
    this.entry = entry;
    this.file = file;
    this.description = `${entry.status}, ${entry.lineCount} lines`;
    this.contextValue = 'commit';
    this.iconPath = iconForStatus(entry.status);
  }
}

export class HistoryTreeProvider
  implements vscode.TreeDataProvider<CommitTreeItem>, vscode.Disposable
{
  private readonly client: GuardClient;
  private readonly emitter = new vscode.EventEmitter<CommitTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(client: GuardClient) {
    this.client = client;
  }

  refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(element: CommitTreeItem): vscode.TreeItem {
    return element;
  }

  async getChildren(): Promise<CommitTreeItem[]> {
    const file = getActiveWorkspaceFile();
    if (!file) {
      return [];
    }
    try {
      const commits = await this.client.list(file.cwd, file.relPath);
      return commits.reverse().map((entry) => new CommitTreeItem(entry, file));
    } catch {
      return [];
    }
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
