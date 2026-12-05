import * as path from 'path';
import * as vscode from 'vscode';
import { GuardClient } from './guardClient';

export interface WorkspaceFile {
  cwd: string;
  relPath: string;
  uri: vscode.Uri;
}

export function getActiveWorkspaceFile(): WorkspaceFile | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return undefined;
  }
  return toWorkspaceFile(editor.document.uri);
}

export function toWorkspaceFile(uri: vscode.Uri): WorkspaceFile | undefined {
  if (uri.scheme !== 'file') {
    return undefined;
  }
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) {
    return undefined;
  }
  const cwd = folder.uri.fsPath;
  const relPath = path.relative(cwd, uri.fsPath).split(path.sep).join('/');
  return { cwd, relPath, uri };
}

export class GuardStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly client: GuardClient;
  private readonly logError: (line: string) => void;
  private requestId = 0;

  constructor(client: GuardClient, logError: (line: string) => void) {
    this.client = client;
    this.logError = logError;
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.command = 'guard.commitFile';
  }

  async refresh(): Promise<void> {
    const file = getActiveWorkspaceFile();
    const currentId = ++this.requestId;
    if (!file) {
      this.item.hide();
      return;
    }
    try {
      const status = await this.client.status(file.cwd, file.relPath);
      if (currentId !== this.requestId) {
        return;
      }
      if (status.kind === 'matches') {
        this.item.text = `$(check) Guard #${status.commit}`;
        this.item.backgroundColor =
          status.status === 'BAD'
            ? new vscode.ThemeColor('statusBarItem.warningBackground')
            : undefined;
      } else if (status.kind === 'changed') {
        this.item.text = '$(diff-modified) Guard';
        this.item.backgroundColor = undefined;
      } else {
        this.item.text = '$(circle-outline) Guard';
        this.item.backgroundColor = undefined;
      }
      this.item.tooltip = status.raw;
      this.item.show();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logError(`Status bar refresh error: ${message}`);
      if (currentId === this.requestId) {
        this.item.text = '$(warning) Guard';
        this.item.tooltip = message;
        this.item.backgroundColor = undefined;
        this.item.show();
      }
    }
  }

  dispose(): void {
    this.item.dispose();
  }
}
