import { CommitEntry, FileStatus } from './parse';

export function findCurrentCommitNumber(status: FileStatus): number | undefined {
  return status.kind === 'matches' ? status.commit : undefined;
}

export function findPreviousCommit(
  commits: CommitEntry[],
  commitNumber: number,
): CommitEntry | undefined {
  let previous: CommitEntry | undefined;
  for (const entry of commits) {
    if (entry.number < commitNumber && (!previous || entry.number > previous.number)) {
      previous = entry;
    }
  }
  return previous;
}

export function isBusy(busyPaths: Set<string>, key: string): boolean {
  return busyPaths.has(key);
}

export async function withBusyPath<T>(
  busyPaths: Set<string>,
  key: string,
  action: () => Promise<T>,
): Promise<T> {
  busyPaths.add(key);
  try {
    return await action();
  } finally {
    busyPaths.delete(key);
  }
}
