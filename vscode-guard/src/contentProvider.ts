import * as vscode from 'vscode';
import { GuardClient } from './guardClient';

export const GUARD_SCHEME = 'guard';

export function buildGuardUri(cwd: string, relPath: string, commitNumber: number): vscode.Uri {
  const params = new URLSearchParams({
    cwd,
    file: relPath,
    commit: String(commitNumber),
  });
  return vscode.Uri.from({
    scheme: GUARD_SCHEME,
    path: `/${relPath}`,
    query: params.toString(),
  });
}

export class GuardContentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly client: GuardClient;
  private readonly cache = new Map<string, string>();
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;

  constructor(client: GuardClient) {
    this.client = client;
  }

  clearCache(): void {
    this.cache.clear();
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.uri.scheme === GUARD_SCHEME) {
        this.emitter.fire(doc.uri);
      }
    }
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const cwd = params.get('cwd') ?? '';
    const file = params.get('file') ?? '';
    const commitNumber = Number(params.get('commit'));
    if (!cwd || !Number.isInteger(commitNumber) || commitNumber <= 0) {
      return '';
    }
    const cacheKey = `${cwd}\0${file}\0${commitNumber}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const content = await this.client.show(cwd, commitNumber);
    this.cache.set(cacheKey, content);
    return content;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
