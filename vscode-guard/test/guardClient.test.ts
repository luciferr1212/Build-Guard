import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { after, before, describe, it } from 'node:test';
import { GuardClient, GuardError, resolveGuardExecutable } from '../src/guardClient';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-guard-test-'));
const binaryName = process.platform === 'win32' ? 'guard.exe' : 'guard';
const guardBin = path.join(tempRoot, binaryName);
const mainCpp = path.resolve(__dirname, '..', '..', '..', 'main.cpp');

function makeWorkspace(name: string): string {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe('GuardClient against real guard binary', () => {
  before(() => {
    execFileSync('g++', ['-std=c++17', '-O1', '-o', guardBin, mainCpp], {
      windowsHide: true,
    });
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('runs commit, list, status, show, pin, rollback, and stats', async () => {
    const cwd = makeWorkspace('basic');
    const logs: string[] = [];
    const client = new GuardClient(
      () => guardBin,
      (line) => logs.push(line),
    );

    assert.deepStrictEqual(await client.list(cwd), []);

    fs.writeFileSync(path.join(cwd, 'a.txt'), 'line 1\nline 2\n', 'utf8');
    const c1 = await client.commit(cwd, 'a.txt', 'first | snap');
    assert.strictEqual(c1.kind, 'saved');
    assert.strictEqual(c1.number, 1);

    const entries = await client.list(cwd, 'a.txt');
    assert.strictEqual(entries.length, 1);
    assert.strictEqual(entries[0].name, 'first | snap');
    assert.strictEqual(entries[0].lineCount, 2);

    const st1 = await client.status(cwd, 'a.txt');
    assert.strictEqual(st1.kind, 'matches');

    const pinned = await client.pin(cwd, 1, 'renamed | v1');
    assert.strictEqual(pinned.name, 'renamed | v1');

    fs.writeFileSync(path.join(cwd, 'a.txt'), 'changed\r\n', 'utf8');
    const rb = await client.rollback(cwd, 'a.txt', 1);
    assert.strictEqual(rb.backupCommit, 2);
    assert.strictEqual(rb.restoredCommit, 1);

    const shown = await client.show(cwd, 1);
    assert.strictEqual(shown.replace(/\r\n/g, '\n'), 'line 1\nline 2\n');

    const stats = await client.stats(cwd);
    assert.strictEqual(stats.length, 4);
    assert.ok(logs.length >= 6);
  });

  it('maps CLI exit code 1 to GuardError without the Error: prefix', async () => {
    const cwd = makeWorkspace('errors');
    const client = new GuardClient(() => guardBin);

    await assert.rejects(
      () => client.commit(cwd, 'missing.txt'),
      (err: unknown) => {
        assert.ok(err instanceof GuardError);
        assert.strictEqual(err.code, 'CLI_ERROR');
        assert.strictEqual(err.message, "cannot open file 'missing.txt'");
        return true;
      },
    );

    const badClient = new GuardClient(() => path.join(tempRoot, 'does-not-exist-guard'));
    await assert.rejects(
      () => badClient.stats(cwd),
      (err: unknown) => {
        assert.ok(err instanceof GuardError);
        assert.strictEqual(err.code, 'ENOENT');
        assert.strictEqual(err.message, 'Could not start the guard executable.');
        return true;
      },
    );
  });

  it('serializes 8 concurrent commits through the queue with 8 distinct results', async () => {
    const cwd = makeWorkspace('queue');
    const client = new GuardClient(() => guardBin);
    const promises = [];

    for (let i = 1; i <= 8; i++) {
      const file = `f${i}.txt`;
      fs.writeFileSync(path.join(cwd, file), `content ${i}\n`, 'utf8');
      promises.push(client.commit(cwd, file, `c${i}`));
    }

    const results = await Promise.all(promises);
    const numbers = results.map((r) => {
      assert.strictEqual(r.kind, 'saved');
      return r.number;
    });
    assert.deepStrictEqual(numbers, [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('logs stderr warnings without failing the call', async () => {
    const cwd = makeWorkspace('warnings');
    const logs: string[] = [];
    const client = new GuardClient(
      () => guardBin,
      (line) => logs.push(line),
    );

    fs.writeFileSync(path.join(cwd, 'w.txt'), 'ok\n', 'utf8');
    await client.commit(cwd, 'w.txt');
    fs.writeFileSync(path.join(cwd, '.guard', 'commits', '2.txt'), 'corrupted\n', 'utf8');

    const entries = await client.list(cwd);
    assert.strictEqual(entries.length, 1);
    assert.ok(logs.some((l) => l === 'Warning: commit 2 is corrupted and was skipped'));
  });

  it('resolves executable in configured -> bundled -> PATH order', () => {
    assert.strictEqual(resolveGuardExecutable(' /custom/guard ', tempRoot), '/custom/guard');
    assert.strictEqual(resolveGuardExecutable('', tempRoot, 'linux'), 'guard');
  });
});
