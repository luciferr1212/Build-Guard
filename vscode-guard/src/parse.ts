export type BuildStatus = 'GOOD' | 'BAD' | 'UNKNOWN';

export interface CommitEntry {
  number: number;
  file: string;
  status: BuildStatus;
  name: string;
  lineCount: number;
}

export type CommitResult =
  | { kind: 'saved'; number: number; status: BuildStatus; raw: string }
  | { kind: 'unchanged'; number: number; raw: string };

export interface RollbackResult {
  backupCommit?: number;
  file: string;
  restoredCommit: number;
  status: BuildStatus;
  lines: string[];
}

export type FileStatus =
  | { kind: 'matches'; commit: number; status: BuildStatus; raw: string }
  | { kind: 'changed'; lastCommit: number; raw: string }
  | { kind: 'untracked'; raw: string };

export interface PinResult {
  number: number;
  name: string;
  raw: string;
}

const LIST_LINE_RE = /^(\d+) \| (.+?) \| (GOOD|BAD|UNKNOWN) \| (.*) \| (\d+) lines$/;
const COMMIT_SAVED_RE = /^Commit (\d+) saved \[(GOOD|BAD|UNKNOWN)\]$/;
const COMMIT_UNCHANGED_RE = /^No changes since commit (\d+)$/;
const BACKUP_RE = /^Current state saved as commit (\d+)$/;
const RESTORED_RE = /^Restored '(.+)' to commit (\d+) \[(GOOD|BAD|UNKNOWN)\]$/;
const STATUS_MATCH_RE = /^Matches commit (\d+) \[(GOOD|BAD|UNKNOWN)\]$/;
const STATUS_CHANGED_RE = /^Changed since the last commit \((\d+)\)$/;
const STATUS_UNTRACKED_RE = /^'(.+)' has no commits yet$/;
const PIN_RE = /^Commit (\d+) is now named '(.*)'$/;

export function splitOutputLines(stdout: string): string[] {
  const normalized = stdout.replace(/\r\n/g, '\n').trim();
  if (normalized === '') {
    return [];
  }
  return normalized.split('\n');
}

export function parseList(stdout: string): CommitEntry[] {
  const lines = splitOutputLines(stdout);
  if (lines.length === 0 || (lines.length === 1 && lines[0] === 'No commits yet')) {
    return [];
  }
  const entries: CommitEntry[] = [];
  for (const line of lines) {
    const match = LIST_LINE_RE.exec(line);
    if (!match) {
      throw new Error(`Unexpected list output: ${line}`);
    }
    const rawName = match[4];
    entries.push({
      number: Number(match[1]),
      file: match[2],
      status: match[3] as BuildStatus,
      name: rawName === '-' ? '' : rawName,
      lineCount: Number(match[5]),
    });
  }
  return entries;
}

export function parseCommit(stdout: string): CommitResult {
  const lines = splitOutputLines(stdout);
  const raw = lines[lines.length - 1] ?? '';
  const saved = COMMIT_SAVED_RE.exec(raw);
  if (saved) {
    return { kind: 'saved', number: Number(saved[1]), status: saved[2] as BuildStatus, raw };
  }
  const unchanged = COMMIT_UNCHANGED_RE.exec(raw);
  if (unchanged) {
    return { kind: 'unchanged', number: Number(unchanged[1]), raw };
  }
  throw new Error(`Unexpected commit output: ${raw}`);
}

export function parseRollback(stdout: string): RollbackResult {
  const lines = splitOutputLines(stdout);
  let backupCommit: number | undefined;
  let restoredMatch: RegExpExecArray | null = null;
  for (const line of lines) {
    const backup = BACKUP_RE.exec(line);
    if (backup) {
      backupCommit = Number(backup[1]);
      continue;
    }
    const restored = RESTORED_RE.exec(line);
    if (restored) {
      restoredMatch = restored;
    }
  }
  if (!restoredMatch) {
    throw new Error(`Unexpected rollback output: ${stdout.trim()}`);
  }
  return {
    backupCommit,
    file: restoredMatch[1],
    restoredCommit: Number(restoredMatch[2]),
    status: restoredMatch[3] as BuildStatus,
    lines,
  };
}

export function parseStatus(stdout: string): FileStatus {
  const lines = splitOutputLines(stdout);
  const raw = lines[lines.length - 1] ?? '';
  const match = STATUS_MATCH_RE.exec(raw);
  if (match) {
    return { kind: 'matches', commit: Number(match[1]), status: match[2] as BuildStatus, raw };
  }
  const changed = STATUS_CHANGED_RE.exec(raw);
  if (changed) {
    return { kind: 'changed', lastCommit: Number(changed[1]), raw };
  }
  if (STATUS_UNTRACKED_RE.test(raw)) {
    return { kind: 'untracked', raw };
  }
  throw new Error(`Unexpected status output: ${raw}`);
}

export function parsePin(stdout: string): PinResult {
  const lines = splitOutputLines(stdout);
  const raw = lines[lines.length - 1] ?? '';
  const match = PIN_RE.exec(raw);
  if (!match) {
    throw new Error(`Unexpected pin output: ${raw}`);
  }
  return { number: Number(match[1]), name: match[2], raw };
}
