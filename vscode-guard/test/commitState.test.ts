import * as assert from 'assert';
import { describe, it } from 'node:test';
import {
  findCurrentCommitNumber,
  findPreviousCommit,
  isBusy,
  withBusyPath,
} from '../src/commitState';
import { CommitEntry } from '../src/parse';

const sampleCommits: CommitEntry[] = [
  { number: 1, file: 'a.cpp', status: 'GOOD', name: 'init', lineCount: 3 },
  { number: 4, file: 'a.cpp', status: 'BAD', name: '', lineCount: 4 },
  { number: 7, file: 'a.cpp', status: 'GOOD', name: 'fix', lineCount: 5 },
];

describe('findCurrentCommitNumber', () => {
  it('returns the commit number only when status matches a commit', () => {
    assert.strictEqual(
      findCurrentCommitNumber({
        kind: 'matches',
        commit: 4,
        status: 'BAD',
        raw: 'Matches commit 4 [BAD]',
      }),
      4,
    );
    assert.strictEqual(
      findCurrentCommitNumber({
        kind: 'changed',
        lastCommit: 4,
        raw: 'Changed since the last commit (4)',
      }),
      undefined,
    );
    assert.strictEqual(
      findCurrentCommitNumber({ kind: 'untracked', raw: "'a.cpp' has no commits yet" }),
      undefined,
    );
  });
});

describe('findPreviousCommit', () => {
  it('picks the closest lower commit number even when commit numbers have gaps', () => {
    assert.strictEqual(findPreviousCommit(sampleCommits, 7)?.number, 4);
    assert.strictEqual(findPreviousCommit(sampleCommits, 4)?.number, 1);
    assert.strictEqual(findPreviousCommit(sampleCommits, 1), undefined);
  });
});

describe('withBusyPath', () => {
  it('marks the path busy during the action and always clears it in finally', async () => {
    const busy = new Set<string>();
    const key = 'file:///a.cpp';
    assert.strictEqual(isBusy(busy, key), false);

    await withBusyPath(busy, key, async () => {
      assert.strictEqual(isBusy(busy, key), true);
    });
    assert.strictEqual(isBusy(busy, key), false);

    await assert.rejects(
      () =>
        withBusyPath(busy, key, async () => {
          assert.strictEqual(isBusy(busy, key), true);
          throw new Error('boom');
        }),
      /boom/,
    );
    assert.strictEqual(isBusy(busy, key), false);
  });
});
