import * as assert from 'assert';
import { describe, it } from 'node:test';
import { parseCommit, parseList, parsePin, parseRollback, parseStatus } from '../src/parse';

describe('parseList', () => {
  it('returns empty array for No commits yet with LF or CRLF', () => {
    assert.deepStrictEqual(parseList('No commits yet\n'), []);
    assert.deepStrictEqual(parseList('No commits yet\r\n'), []);
  });

  it('parses standard entries and maps "-" name to empty string', () => {
    const raw =
      '1 | a.cpp | GOOD | - | 3 lines\r\n' +
      '2 | src/b.txt | UNKNOWN | initial draft | 12 lines\r\n';
    assert.deepStrictEqual(parseList(raw), [
      { number: 1, file: 'a.cpp', status: 'GOOD', name: '', lineCount: 3 },
      { number: 2, file: 'src/b.txt', status: 'UNKNOWN', name: 'initial draft', lineCount: 12 },
    ]);
  });

  it('parses names containing " | " without splitting on the separator', () => {
    const raw = '4 | main.cpp | BAD | before | BAD | refactor | 99 lines\n';
    assert.deepStrictEqual(parseList(raw), [
      {
        number: 4,
        file: 'main.cpp',
        status: 'BAD',
        name: 'before | BAD | refactor',
        lineCount: 99,
      },
    ]);
  });
});

describe('parseCommit', () => {
  it('parses saved and unchanged responses', () => {
    assert.deepStrictEqual(parseCommit('Commit 7 saved [GOOD]\r\n'), {
      kind: 'saved',
      number: 7,
      status: 'GOOD',
      raw: 'Commit 7 saved [GOOD]',
    });
    assert.deepStrictEqual(parseCommit('No changes since commit 7\n'), {
      kind: 'unchanged',
      number: 7,
      raw: 'No changes since commit 7',
    });
  });
});

describe('parseRollback', () => {
  it('parses rollback with and without auto-backup line', () => {
    assert.deepStrictEqual(parseRollback("Restored 'a.cpp' to commit 2 [GOOD]\n"), {
      backupCommit: undefined,
      file: 'a.cpp',
      restoredCommit: 2,
      status: 'GOOD',
      lines: ["Restored 'a.cpp' to commit 2 [GOOD]"],
    });
    const withBackup =
      "Current state saved as commit 5\r\nRestored 'a.cpp' to commit 1 [UNKNOWN]\r\n";
    assert.deepStrictEqual(parseRollback(withBackup), {
      backupCommit: 5,
      file: 'a.cpp',
      restoredCommit: 1,
      status: 'UNKNOWN',
      lines: ['Current state saved as commit 5', "Restored 'a.cpp' to commit 1 [UNKNOWN]"],
    });
  });
});

describe('parseStatus', () => {
  it('parses matches, changed, and untracked states', () => {
    assert.deepStrictEqual(parseStatus('Matches commit 3 [BAD]\r\n'), {
      kind: 'matches',
      commit: 3,
      status: 'BAD',
      raw: 'Matches commit 3 [BAD]',
    });
    assert.deepStrictEqual(parseStatus('Changed since the last commit (3)\n'), {
      kind: 'changed',
      lastCommit: 3,
      raw: 'Changed since the last commit (3)',
    });
    assert.deepStrictEqual(parseStatus("'a.cpp' has no commits yet\n"), {
      kind: 'untracked',
      raw: "'a.cpp' has no commits yet",
    });
  });
});

describe('parsePin', () => {
  it('parses pin output including empty-to-dash name', () => {
    assert.deepStrictEqual(parsePin("Commit 2 is now named 'release'\r\n"), {
      number: 2,
      name: 'release',
      raw: "Commit 2 is now named 'release'",
    });
    assert.deepStrictEqual(parsePin("Commit 2 is now named '-'\n"), {
      number: 2,
      name: '-',
      raw: "Commit 2 is now named '-'",
    });
  });
});
