import { execFile, ExecFileException } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import {
  CommitEntry,
  CommitResult,
  FileStatus,
  PinResult,
  RollbackResult,
  parseCommit,
  parseList,
  parsePin,
  parseRollback,
  parseStatus,
  splitOutputLines,
} from './parse';

const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

export type GuardErrorCode = 'CLI_ERROR' | 'ENOENT' | 'TIMEOUT' | 'EXEC_FAILED';

export class GuardError extends Error {
  constructor(
    message: string,
    readonly code: GuardErrorCode,
    readonly exitCode?: number,
  ) {
    super(message);
    this.name = 'GuardError';
  }
}

export function resolveGuardExecutable(
  configuredPath: string,
  extensionDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const trimmed = configuredPath.trim();
  if (trimmed !== '') {
    return trimmed;
  }
  const binaryName = platform === 'win32' ? 'guard.exe' : 'guard';
  const bundled = path.join(extensionDir, 'bin', binaryName);
  return fs.existsSync(bundled) ? bundled : 'guard';
}

export class GuardClient {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly getExecutable: () => string,
    private readonly logLine: (line: string) => void = () => undefined,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  // guard has no internal locking, so all CLI calls run one at a time.
  private run(cwd: string, args: string[]): Promise<string> {
    const task = this.queue.then(() => this.execOnce(cwd, args));
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private execOnce(cwd: string, args: string[]): Promise<string> {
    const exe = this.getExecutable();
    const opts = {
      cwd,
      windowsHide: true,
      timeout: this.timeoutMs,
      maxBuffer: MAX_BUFFER_BYTES,
      encoding: 'utf8' as const,
    };
    return new Promise<string>((resolve, reject) => {
      execFile(exe, args, opts, (err, stdout, stderr) => {
        const exitCode = !err ? 0 : typeof err.code === 'number' ? err.code : undefined;
        const codeText = exitCode === undefined ? 'error' : String(exitCode);
        this.logLine(`[${cwd}] ${exe} ${args.join(' ')} (exit ${codeText})`);
        for (const line of splitOutputLines(stderr)) {
          if (line.startsWith('Warning: ')) {
            this.logLine(line);
          }
        }
        if (!err) {
          resolve(stdout);
          return;
        }
        reject(toGuardError(err, stderr, exitCode));
      });
    });
  }

  async commit(cwd: string, file: string, name?: string): Promise<CommitResult> {
    const args = name !== undefined && name !== '' ? ['commit', file, name] : ['commit', file];
    return parseCommit(await this.run(cwd, args));
  }

  async rollback(cwd: string, file: string, target: number | '--good'): Promise<RollbackResult> {
    return parseRollback(await this.run(cwd, ['rollback', file, String(target)]));
  }

  async list(cwd: string, file?: string): Promise<CommitEntry[]> {
    return parseList(await this.run(cwd, file !== undefined ? ['list', file] : ['list']));
  }

  async status(cwd: string, file: string): Promise<FileStatus> {
    return parseStatus(await this.run(cwd, ['status', file]));
  }

  async pin(cwd: string, commitNumber: number, name: string): Promise<PinResult> {
    return parsePin(await this.run(cwd, ['pin', String(commitNumber), name]));
  }

  async show(cwd: string, commitNumber: number): Promise<string> {
    return this.run(cwd, ['show', String(commitNumber)]);
  }

  async stats(cwd: string): Promise<string[]> {
    return splitOutputLines(await this.run(cwd, ['stats']));
  }
}

function toGuardError(
  err: ExecFileException,
  stderr: string,
  exitCode: number | undefined,
): GuardError {
  if (err.code === 'ENOENT') {
    return new GuardError('Could not start the guard executable.', 'ENOENT');
  }
  if (err.killed) {
    return new GuardError('Guard command timed out after 30 seconds.', 'TIMEOUT');
  }
  const lines = splitOutputLines(stderr);
  const errorLine = lines.find((line) => line.startsWith('Error: '));
  if (errorLine) {
    return new GuardError(errorLine.slice('Error: '.length), 'CLI_ERROR', exitCode);
  }
  return new GuardError(
    lines[0] || err.message || 'Guard command failed.',
    'EXEC_FAILED',
    exitCode,
  );
}
