// guard-lab.js
// Runs real scenarios against the guard executable and prints PASS / FAIL / SKIP.
//
// Usage:  node guard-lab.js <path to guard exe> [<path to guard weak-hash exe>] [--keep]
// Needs:  Node.js 18 or newer. g++ on PATH is needed only for the build-check tests.
//
// Every test runs in its own empty folder under ./guard-lab-work (deleted at the end
// unless --keep is given), so nothing in your project is touched.

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const isWindows = process.platform === 'win32';
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const positional = args.filter((a) => !a.startsWith('--'));

const guardExe = path.resolve(positional[0] || (isWindows ? 'guard.exe' : 'guard'));
const weakExe = positional[1] ? path.resolve(positional[1]) : null;

if (!fs.existsSync(guardExe)) {
  console.error(`Cannot find the guard executable: ${guardExe}`);
  console.error('Usage: node guard-lab.js <path to guard exe> [<path to guard weak-hash exe>]');
  process.exit(2);
}

const labRoot = path.join(__dirname, 'guard-lab-work');
const hasGpp = spawnSync('g++', ['--version']).status === 0;
const tests = [];

function test(name, fn, needs) {
  tests.push({ name, fn, needs: needs || [] });
}

function same(actual, wanted, label) {
  if (actual !== wanted) {
    throw new Error(
      `${label}\n      expected: ${JSON.stringify(wanted)}\n      got:      ${JSON.stringify(actual)}`,
    );
  }
}

function expect(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function strip(text) {
  return text.replace(/\r\n/g, '\n');
}

function walk(dir) {
  const found = [];
  if (!fs.existsSync(dir)) {
    return found;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...walk(full));
    } else {
      found.push(full);
    }
  }
  return found.sort();
}

function forceRemove(dir) {
  // a read-only file left by a test would block the delete on Windows
  for (const file of walk(dir)) {
    try {
      fs.chmodSync(file, 0o666);
    } catch {
      // nothing to do: rmSync below reports a real problem
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

function makeContext(dir, exe) {
  const ctx = {
    dir,
    note: '',
    runIn(cwd, ...a) {
      const r = spawnSync(exe, a, { cwd, encoding: 'utf8' });
      const raw = strip(r.stdout || '');
      const err = strip(r.stderr || '').replace(/\n$/, '');
      const out = raw.replace(/\n$/, '');
      return { raw, out, err, code: r.status, all: [out, err].filter(Boolean).join('\n') };
    },
    run(...a) {
      return ctx.runIn(dir, ...a);
    },
    runBytes(...a) {
      return spawnSync(exe, a, { cwd: dir });
    },
    put(name, data) {
      const p = path.join(dir, name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, data);
    },
    read(name) {
      return fs.readFileSync(path.join(dir, name));
    },
    text(name) {
      return ctx.read(name).toString('latin1');
    },
    exists(name) {
      return fs.existsSync(path.join(dir, name));
    },
    resetStore() {
      fs.rmSync(path.join(dir, '.guard'), { recursive: true, force: true });
    },
    commitFiles() {
      const folder = path.join(dir, '.guard', 'commits');
      return fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
    },
    listLines(output) {
      return output.split('\n').filter((l) => /^\d+ \|/.test(l));
    },
    snapshot() {
      const hash = crypto.createHash('sha256');
      for (const file of walk(path.join(dir, '.guard'))) {
        hash.update(path.relative(dir, file));
        hash.update(fs.readFileSync(file));
      }
      return hash.digest('hex');
    },
  };
  return ctx;
}

// ---------------------------------------------------------------- basics

test('01 list on an empty folder', (c) => {
  const r = c.run('list');
  same(r.out, 'No commits yet', 'list output');
  same(r.code, 0, 'exit code');
});

test('02 commit of a missing file fails', (c) => {
  const r = c.run('commit', 'nofile.cpp');
  same(r.all, "Error: cannot open file 'nofile.cpp'", 'message');
  same(r.code, 1, 'exit code');
});

test('03 usage text and exit code 1 when no command is given', (c) => {
  const r = c.run();
  same(r.code, 1, 'exit code');
  expect(r.all.length > 0, 'nothing was printed');
});

test('04 build check gives GOOD, BAD and UNKNOWN', (c) => {
  c.put('good.cpp', 'int main(){return 0;}\n');
  c.put('bad.cpp', 'int main(){ oops }\n');
  c.put('t.txt', 'hi\n');
  same(c.run('commit', 'good.cpp').out, 'Commit 1 saved [GOOD]', 'good.cpp');
  same(c.run('commit', 'bad.cpp').out, 'Commit 2 saved [BAD]', 'bad.cpp');
  same(c.run('commit', 't.txt').out, 'Commit 3 saved [UNKNOWN]', 't.txt');
}, ['gpp']);

test('05 GOOD only means the syntax is valid (link error stays GOOD)', (c) => {
  c.put('l.cpp', 'void missing();\nint main(){ missing(); }\n');
  same(c.run('commit', 'l.cpp').out, 'Commit 1 saved [GOOD]', 'link error file');
}, ['gpp']);

test('06 an unchanged file writes nothing', (c) => {
  c.put('f.txt', 'a\nb\n');
  c.run('commit', 'f.txt');
  const before = c.snapshot();
  const r = c.run('commit', 'f.txt');
  same(r.out, 'No changes since commit 1', 'message');
  same(c.snapshot(), before, '.guard changed');
});

test('07 status in its four situations', (c) => {
  c.put('f.txt', 'v1\n');
  same(c.run('status', 'f.txt').out, "'f.txt' has no commits yet", 'no commits');
  c.run('commit', 'f.txt');
  same(c.run('status', 'f.txt').out, 'Matches commit 1 [UNKNOWN]', 'matches');
  c.put('f.txt', 'v2\n');
  same(c.run('status', 'f.txt').out, 'Changed since the last commit (1)', 'changed');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'v1\n');
  same(c.run('status', 'f.txt').out, 'Matches commit 1 [UNKNOWN]', 'matches an older commit');
});

test('08 show prints the exact content', (c) => {
  c.put('f.txt', 'a\nb');
  c.run('commit', 'f.txt');
  same(c.run('show', '1').raw, 'a\nb', 'show output (no final newline expected)');
});

test('09 pin and list, including an empty name', (c) => {
  c.put('f.txt', 'a\n');
  c.run('commit', 'f.txt');
  same(c.run('pin', '1', 'stable').out, "Commit 1 is now named 'stable'", 'pin');
  expect(c.run('list').out.includes('| stable |'), 'list does not show the name');
  same(c.run('pin', '1', '').out, "Commit 1 is now named '-'", 'empty name');
  expect(c.run('list').out.includes('| - |'), 'list does not show the dash');
  const missing = c.run('pin', '99', 'x');
  same(missing.code, 1, 'exit code for a missing commit');
  expect(missing.all.includes('not found'), 'no "not found" message');
});

// ---------------------------------------------------------------- storage

test('10 storage: 100 lines, 2 changed, only 2 lines added', (c) => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`);
  c.put('big.txt', lines.join('\n') + '\n');
  c.run('commit', 'big.txt');
  same(c.text('.guard/blobs.dat').split('\n').length - 1, 100, 'blobs after the first commit');
  lines[9] = 'changed ten';
  lines[49] = 'changed fifty';
  c.put('big.txt', lines.join('\n') + '\n');
  c.run('commit', 'big.txt');
  same(c.text('.guard/blobs.dat').split('\n').length - 1, 102, 'blobs after the second commit');
  same(
    c.run('stats').out,
    'Commits: 2\nTotal lines referenced: 200\nUnique lines stored: 102\nSpace saved: 49.0%',
    'stats',
  );
});

test('11 stats numbers on a small case', (c) => {
  c.put('f.txt', 'a\nb\nc\nd\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'a\nb\nc\ne\n');
  c.run('commit', 'f.txt');
  same(
    c.run('stats').out,
    'Commits: 2\nTotal lines referenced: 8\nUnique lines stored: 5\nSpace saved: 37.5%',
    'stats',
  );
});

test('12 stats never goes negative after a commit file is lost', (c) => {
  c.put('big.txt', Array.from({ length: 10 }, (_, i) => `ten ${i}`).join('\n') + '\n');
  c.put('small.txt', 'one\n');
  c.run('commit', 'big.txt');
  c.run('commit', 'small.txt');
  fs.rmSync(path.join(c.dir, '.guard', 'commits', '1.txt'));
  expect(c.run('stats').out.endsWith('Space saved: 0.0%'), 'stats did not show 0.0%');
});

test('13 weak hash build keeps colliding lines apart', (c) => {
  c.put('f.txt', 'abc\nxyz\n');
  c.run('commit', 'f.txt');
  same(c.text('.guard/blobs.dat').split('\n').length - 1, 2, 'blobs lines');
  c.put('f.txt', 'q\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'junk\n');
  c.run('rollback', 'f.txt', '1');
  same(c.text('f.txt'), 'abc\nxyz\n', 'restored content');
}, ['weak']);

// ---------------------------------------------------------------- rollback

test('14 rollback gives the file back byte for byte (9 shapes)', (c) => {
  const shapes = [
    ['no final newline', 'a\nb'],
    ['final newline', 'a\nb\n'],
    ['empty file', ''],
    ['one newline', '\n'],
    ['two newlines', '\n\n'],
    ['LF lines', 'l1\nl2\nl3\n'],
    ['CRLF lines', 'l1\r\nl2\r\nl3\r\n'],
    ['mixed endings', 'l1\nl2\r\nl3\n'],
    ['CRLF without final newline', 'l1\r\nl2'],
  ];
  const failed = [];
  for (const [label, content] of shapes) {
    c.resetStore();
    c.put('f.txt', Buffer.from(content, 'latin1'));
    c.run('commit', 'f.txt');
    c.put('f.txt', 'junk\n');
    c.run('rollback', 'f.txt', '1');
    if (c.read('f.txt').toString('latin1') !== content) {
      failed.push(label);
    }
  }
  expect(failed.length === 0, `not identical after rollback: ${failed.join(', ')}`);
});

test('15 a file that differs only by the final newline is a different commit', (c) => {
  c.put('f.txt', 'a\nb\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'a\nb');
  same(c.run('status', 'f.txt').out, 'Changed since the last commit (1)', 'status');
  same(c.run('commit', 'f.txt').out, 'Commit 2 saved [UNKNOWN]', 'second commit');
  c.put('f.txt', 'junk\n');
  c.run('rollback', 'f.txt', '1');
  same(c.text('f.txt'), 'a\nb\n', 'commit 1 content');
  c.put('f.txt', 'junk2\n');
  c.run('rollback', 'f.txt', '2');
  same(c.text('f.txt'), 'a\nb', 'commit 2 content');
});

test('16 rollback saves a backup first, and the rollback can be undone', (c) => {
  c.put('f.txt', 'v1\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'v2\n');
  same(
    c.run('rollback', 'f.txt', '1').out,
    "Current state saved as commit 2\nRestored 'f.txt' to commit 1 [UNKNOWN]",
    'first rollback',
  );
  same(c.text('f.txt'), 'v1\n', 'content after rollback');
  same(c.run('rollback', 'f.txt', '2').out, "Restored 'f.txt' to commit 2 [UNKNOWN]", 'undo');
  same(c.text('f.txt'), 'v2\n', 'content after undo');
});

test('17 no duplicate backup when the state is already a commit', (c) => {
  c.put('f.txt', 'v1\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'v2\n');
  c.run('commit', 'f.txt');
  c.run('rollback', 'f.txt', '1');
  const again = c.run('rollback', 'f.txt', '1');
  expect(!again.out.includes('Current state saved'), 'a backup was made again');
  same(c.commitFiles().length, 2, 'number of commit files');
  c.put('f.txt', 'v3\n');
  expect(
    c.run('rollback', 'f.txt', '1').out.includes('Current state saved as commit 3'),
    'no backup for a really new state',
  );
});

test('18 rollback --good picks the latest GOOD commit of that file only', (c) => {
  c.put('a.cpp', 'int main(){return 0;}\n');
  c.run('commit', 'a.cpp');
  c.put('a.cpp', 'int main(){ oops }\n');
  c.run('commit', 'a.cpp');
  c.put('b.cpp', 'int main(){return 1;}\n');
  c.run('commit', 'b.cpp');
  c.put('a.cpp', 'junk\n');
  const r = c.run('rollback', 'a.cpp', '--good');
  expect(r.out.includes("Restored 'a.cpp' to commit 1 [GOOD]"), `unexpected output: ${r.out}`);
  same(c.text('a.cpp'), 'int main(){return 0;}\n', 'content');
}, ['gpp']);

test('19 invalid rollback targets', (c) => {
  c.put('f.txt', 'v1\n');
  c.run('commit', 'f.txt');
  for (const bad of ['0', '-1', 'abc', '3x']) {
    const r = c.run('rollback', 'f.txt', bad);
    same(r.all, `Error: '${bad}' is not a valid commit number`, `target ${bad}`);
    same(r.code, 1, `exit code for ${bad}`);
  }
  same(c.run('rollback', 'f.txt', '999').all, 'Error: commit 999 not found', 'target 999');
  same(
    c.run('rollback', 'other.txt', '--good').all,
    "Error: no GOOD commit found for 'other.txt'",
    '--good without a GOOD commit',
  );
});

test("20 a commit of another file is refused", (c) => {
  c.put('a.txt', 'a\n');
  c.put('b.txt', 'b\n');
  c.run('commit', 'a.txt');
  c.run('commit', 'b.txt');
  const r = c.run('rollback', 'a.txt', '2');
  same(r.all, "Error: commit 2 belongs to 'b.txt', not 'a.txt'", 'message');
  same(r.code, 1, 'exit code');
});

test('21 rollback works after the parent folder was deleted', (c) => {
  c.put('src/app.txt', 'x\n');
  c.run('commit', 'src/app.txt');
  fs.rmSync(path.join(c.dir, 'src'), { recursive: true, force: true });
  const r = c.run('rollback', 'src/app.txt', '1');
  same(r.code, 0, `exit code (${r.all})`);
  same(c.text('src/app.txt'), 'x\n', 'content');
});

test('22 rollback refuses to overwrite a user file named <file>.guard_tmp', (c) => {
  c.put('f.txt', 'v1\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'v2\n');
  c.put('f.txt.guard_tmp', 'precious');
  const before = c.commitFiles().length;
  const r = c.run('rollback', 'f.txt', '1');
  same(
    r.all,
    "Error: temporary file 'f.txt.guard_tmp' already exists, remove it and try again",
    'message',
  );
  same(r.code, 1, 'exit code');
  same(c.text('f.txt.guard_tmp'), 'precious', 'user file');
  same(c.text('f.txt'), 'v2\n', 'target file');
  same(c.commitFiles().length, before, 'a backup commit was created');
});

test('23 permissions survive a rollback (755, 644, 600, 700)', (c) => {
  for (const mode of [0o755, 0o644, 0o600, 0o700]) {
    c.resetStore();
    c.put('f.sh', 'v1\n');
    fs.chmodSync(path.join(c.dir, 'f.sh'), mode);
    c.run('commit', 'f.sh');
    c.put('f.sh', 'v2\n');
    c.run('rollback', 'f.sh', '1');
    const got = fs.statSync(path.join(c.dir, 'f.sh')).mode & 0o777;
    same(got.toString(8), mode.toString(8), `mode after rollback`);
  }
}, ['posix']);

test('24 read-only target: the file is never damaged and no temp file stays', (c) => {
  c.put('f.txt', 'v1\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'v2\n');
  const target = path.join(c.dir, 'f.txt');
  fs.chmodSync(target, 0o444);
  const r = c.run('rollback', 'f.txt', '1');
  fs.chmodSync(target, 0o666);
  const content = c.text('f.txt');
  c.note = `observed: exit ${r.code}, content ${JSON.stringify(content)}`;
  expect(content === 'v1\n' || content === 'v2\n', 'file content is damaged');
  expect(!c.exists('f.txt.guard_tmp'), 'f.txt.guard_tmp was left behind');
});

// ---------------------------------------------------------------- names and paths

test('25 the same file under different spellings is one history', (c) => {
  c.put('a.txt', 'x\n');
  fs.mkdirSync(path.join(c.dir, 'sub'));
  same(c.run('commit', 'a.txt').out, 'Commit 1 saved [UNKNOWN]', 'first');
  const spellings = [`.${path.sep}a.txt`, `sub${path.sep}..${path.sep}a.txt`];
  if (!/[^\x00-\x7F]/.test(c.dir)) {
    spellings.push(path.join(c.dir, 'a.txt'));
  }
  for (const spelling of spellings) {
    same(c.run('commit', spelling).out, 'No changes since commit 1', spelling);
  }
  if (isWindows) {
    same(c.run('commit', 'A.TXT').out, 'No changes since commit 1', 'A.TXT (case)');
  }
});

test('26 unsafe file names are never given to the shell', (c) => {
  const names = ['a$b.cpp', 'a%b.cpp', 'a&b.cpp', 'a(b).cpp', "a'b.cpp", '-x.cpp', '$(touch MARK).cpp'];
  if (!isWindows) {
    names.push('a"b.cpp', 'a`b.cpp');
  }
  for (const name of names) {
    c.put(name, 'int main(){}\n');
    same(c.run('commit', name).out, `Commit ${names.indexOf(name) + 1} saved [UNKNOWN]`, name);
  }
  expect(!c.exists('MARK'), 'a command inside a file name was executed');
}, ['gpp']);

test('27 file names with a space and an upper-case extension are checked', (c) => {
  c.put('my file.cpp', 'int main(){}\n');
  c.put('a.CPP', 'int main(){}\n');
  same(c.run('commit', 'my file.cpp').out, 'Commit 1 saved [GOOD]', 'space in the name');
  same(c.run('commit', 'a.CPP').out, 'Commit 2 saved [GOOD]', '.CPP good');
  c.put('a.CPP', 'int main(){ oops }\n');
  same(c.run('commit', 'a.CPP').out, 'Commit 3 saved [BAD]', '.CPP bad');
}, ['gpp']);

test('28 line breaks in a commit name are refused', (c) => {
  c.put('f.txt', 'a\n');
  const noStore = c.snapshot();
  const r = c.run('commit', 'f.txt', 'a\nb');
  same(r.all, 'Error: commit name must not contain line breaks', 'commit message');
  same(r.code, 1, 'commit exit code');
  same(c.snapshot(), noStore, 'commit changed .guard');
  c.run('commit', 'f.txt');
  const before = c.snapshot();
  const p = c.run('pin', '1', 'x\ny');
  same(p.all, 'Error: commit name must not contain line breaks', 'pin message');
  same(c.snapshot(), before, 'pin changed .guard');
});

test('29 a folder is not accepted as a file', (c) => {
  fs.mkdirSync(path.join(c.dir, 'd'));
  for (const command of ['commit', 'status']) {
    const r = c.run(command, 'd');
    same(r.all, "Error: cannot open file 'd'", command);
    same(r.code, 1, `${command} exit code`);
  }
  same(c.commitFiles().length, 0, 'a commit file was written');
});

test('30 commit numbering survives a missing commit file', (c) => {
  for (const v of ['v1', 'v2', 'v3']) {
    c.put('f.txt', `${v}\n`);
    c.run('commit', 'f.txt');
  }
  fs.rmSync(path.join(c.dir, '.guard', 'commits', '2.txt'));
  c.put('f.txt', 'v4\n');
  same(c.run('commit', 'f.txt').out, 'Commit 4 saved [UNKNOWN]', 'after the gap');
  same(c.run('commit', 'f.txt').out, 'No changes since commit 4', 'repeat');
  same(c.listLines(c.run('list').out).length, 3, 'commits in list');
  fs.writeFileSync(path.join(c.dir, '.guard', 'commits', '9.txt.guard_tmp'), '');
  c.put('f.txt', 'v5\n');
  same(c.run('commit', 'f.txt').out, 'Commit 5 saved [UNKNOWN]', 'a stray temp file is ignored');
  same(c.commitFiles().filter((n) => n.endsWith('.guard_tmp')).length, 1, 'leftover temp files');
});

// ---------------------------------------------------------------- damage

test('31 a damaged blobs.dat stops every command and changes nothing', (c) => {
  c.put('f.txt', 'alpha\nbeta\n');
  c.run('commit', 'f.txt');
  const blobs = path.join(c.dir, '.guard', 'blobs.dat');
  fs.writeFileSync(blobs, fs.readFileSync(blobs, 'latin1').replace('alpha', 'alphX'), 'latin1');
  const before = c.snapshot();
  for (const command of [['commit', 'f.txt'], ['rollback', 'f.txt', '1'], ['status', 'f.txt'], ['show', '1']]) {
    const r = c.run(...command);
    same(r.code, 1, `${command[0]} exit code`);
    expect(r.all.includes('corrupted'), `${command[0]} did not say corrupted: ${r.all}`);
  }
  same(c.snapshot(), before, '.guard changed');
});

test('32 a damaged commit file is reported, not hidden', (c) => {
  for (const v of ['v1', 'v2', 'v3']) {
    c.put('f.txt', `${v}\n`);
    c.run('commit', 'f.txt');
  }
  fs.appendFileSync(path.join(c.dir, '.guard', 'commits', '2.txt'), 'abc\n');
  const warning = 'Warning: commit 2 is corrupted and was skipped';
  const list = c.run('list');
  same(list.code, 0, 'list exit code');
  expect(list.err.includes(warning), 'list gave no warning');
  same(c.listLines(list.out).length, 2, 'commits shown by list');
  expect(c.run('status', 'f.txt').err.includes(warning), 'status gave no warning');
  expect(c.run('stats').err.includes(warning), 'stats gave no warning');
  for (const command of [['show', '2'], ['pin', '2', 'x'], ['rollback', 'f.txt', '2']]) {
    same(c.run(...command).all, 'Error: commit 2 is corrupted', command[0]);
  }
  expect(c.run('show', '99').all.includes('not found'), 'show 99 should say not found');
});

test('33 a commit file with a bad status, flag or path is corrupted', (c) => {
  const edits = [
    ['bad status word', 1, 'FOO'],
    ['bad final-newline flag', 3, '2'],
    ['empty path', 0, ''],
  ];
  for (const [label, index, value] of edits) {
    c.resetStore();
    c.put('f.txt', 'a\n');
    c.run('commit', 'f.txt');
    const file = path.join(c.dir, '.guard', 'commits', '1.txt');
    const lines = fs.readFileSync(file, 'latin1').split('\n');
    lines[index] = value;
    fs.writeFileSync(file, lines.join('\n'), 'latin1');
    same(c.run('show', '1').all, 'Error: commit 1 is corrupted', label);
  }
});

test('34 files written by guard contain no carriage return', (c) => {
  c.put('f.txt', 'p\nq\n');
  c.run('commit', 'f.txt');
  c.put('f.txt', 'p\nq\nr\n');
  c.run('commit', 'f.txt');
  c.run('pin', '1', 'named');
  c.run('rollback', 'f.txt', '1');
  const withCr = walk(path.join(c.dir, '.guard')).filter((f) => fs.readFileSync(f).includes(0x0d));
  expect(withCr.length === 0, `carriage return found in: ${withCr.join(', ')}`);
});

// ---------------------------------------------------------------- size

test('35 a 200,000 line file', (c) => {
  const text = Array.from({ length: 200000 }, (_, i) => `row ${i + 1}`).join('\n') + '\n';
  c.put('big.txt', text);
  const started = Date.now();
  const r = c.run('commit', 'big.txt');
  const seconds = (Date.now() - started) / 1000;
  c.note = `first commit took ${seconds.toFixed(2)} s`;
  same(r.out, 'Commit 1 saved [UNKNOWN]', 'commit');
  expect(seconds < 30, `too slow: ${seconds.toFixed(1)} s`);
  c.put('big.txt', text.replace('row 7\n', 'x\n'));
  same(c.run('commit', 'big.txt').out, 'Commit 2 saved [UNKNOWN]', 'second commit');
});

test('36 show returns the exact bytes (CRLF, mixed, no final newline)', (c) => {
  const shapes = [
    ['CRLF lines', 'l1\r\nl2\r\n'],
    ['no final newline', 'a\nb'],
    ['CRLF without final newline', 'x\r\ny'],
    ['mixed endings', 'a\nb\r\nc\n'],
  ];
  const failed = [];
  for (const [label, content] of shapes) {
    c.resetStore();
    c.put('f.txt', Buffer.from(content, 'latin1'));
    c.run('commit', 'f.txt');
    const got = c.runBytes('show', '1').stdout.toString('latin1');
    if (got !== content) {
      failed.push(`${label} gave ${JSON.stringify(got)}`);
    }
  }
  expect(failed.length === 0, `show differs from the committed bytes: ${failed.join('; ')}`);
});

test('37 rollback keeps the letter case of the file name', (c) => {
  const name = 'Index - Copy.html';
  c.put(name, '<p>1</p>\n');
  c.run('commit', name);
  c.put(name, '<p>2</p>\n');
  c.run('rollback', name, '1');
  const visible = fs.readdirSync(c.dir).filter((n) => !n.startsWith('.'));
  same(visible.join(','), name, 'file name in the folder');
  same(c.text(name), '<p>1</p>\n', 'content');
});

// ---------------------------------------------------------------- runner

function skipReason(needs) {
  if (needs.includes('gpp') && !hasGpp) {
    return 'g++ is not on PATH';
  }
  if (needs.includes('weak') && !weakExe) {
    return 'no weak-hash executable given';
  }
  if (needs.includes('posix') && isWindows) {
    return 'POSIX only';
  }
  return '';
}

function main() {
  forceRemove(labRoot);
  fs.mkdirSync(labRoot, { recursive: true });
  console.log(`guard: ${guardExe}`);
  console.log(`weak : ${weakExe || '(not given)'}   g++ on PATH: ${hasGpp ? 'yes' : 'no'}   system: ${process.platform}\n`);

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  tests.forEach((t, index) => {
    const reason = skipReason(t.needs);
    if (reason) {
      skipped += 1;
      console.log(`SKIP  ${t.name}   (${reason})`);
      return;
    }
    const dir = path.join(labRoot, String(index + 1));
    fs.mkdirSync(dir, { recursive: true });
    const ctx = makeContext(dir, t.needs.includes('weak') ? weakExe : guardExe);
    try {
      t.fn(ctx);
      passed += 1;
      console.log(`PASS  ${t.name}${ctx.note ? `   (${ctx.note})` : ''}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${t.name}\n      ${error.message}${ctx.note ? `\n      ${ctx.note}` : ''}`);
    }
  });

  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (!keep) {
    forceRemove(labRoot);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main();
