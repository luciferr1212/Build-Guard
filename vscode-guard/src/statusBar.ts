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
  private requestId = 0;

  constructor(client: GuardClient) {
    this.client = client;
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
      } else if (status.kind === 'changed') {
        this.item.text = '$(diff-modified) Guard';
      } else {
        this.item.text = '$(circle-outline) Guard';
      }
      this.item.tooltip = status.raw;
      this.item.show();
    } catch {
      if (currentId === this.requestId) {
        this.item.hide();
      }
    }
  }

  dispose(): void {
    this.item.dispose();
  }
}
