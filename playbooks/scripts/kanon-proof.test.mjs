import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'kanon-proof.mjs');
const GIT = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();

// Every folder this file makes is removed in one `after`, also when a test fails.
const madeFolders = [];
const makeTmp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  madeFolders.push(dir);
  return dir;
};
after(() => {
  for (const dir of madeFolders) rmSync(dir, { recursive: true, force: true });
});

// No background git maintenance in the test repositories, see tests/gitconfig.
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: fileURLToPath(new URL('../../tests/gitconfig', import.meta.url)), GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
};

function git(cwd, ...args) {
  const r = spawnSync(GIT, args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

// A fake compile.mjs, committed on main, logs its arguments and exits with $FAKE_PROVE_EXIT.
const FAKE_COMPILE = `import { appendFileSync } from 'node:fs';
appendFileSync(process.env.FAKE_LOG, 'compile ' + process.argv.slice(2).join(' ') + '\\n');
process.exit(Number(process.env.FAKE_PROVE_EXIT ?? 0));
`;

// A bare origin with main, plus a work clone on branch `feature`.
function makeRepo() {
  const root = makeTmp('kanon-proof-');
  const origin = join(root, 'origin.git');
  const work = join(root, 'work');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, work);
  git(work, 'checkout', '-q', '-b', 'main');
  put(work, {
    'README.md': 'x\n', 'kanon/catalog/a.md': 'a\n', 'kanon/kanon-compile/rules.txt': 'r\n',
    'kanon/scripts/fixtures/f.txt': 'f\n', 'kanon/kanon-compile/scripts/compile.mjs': FAKE_COMPILE,
  });
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'init');
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '-b', 'feature');
  const repo = { root, origin, work };
  // Move origin/main from a second clone, as another merged PR would.
  repo.moveMain = (files) => {
    const other = join(root, `other-${Math.random().toString(36).slice(2)}`);
    git(root, 'clone', '-q', origin, other);
    put(other, files);
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'main moves');
    git(other, 'push', '-q', 'origin', 'main');
  };
  repo.commit = (files, message = 'change') => {
    put(work, files);
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', message);
  };
  return repo;
}

// A private PATH: git plus the fake tools asked for. Nothing real can be found on it.
function makeTools(opts = {}) {
  const { php = '8.5.1', composer = true, npm = true, ping = 0, composerExit = 0 } = opts;
  const bin = makeTmp('kanon-proof-bin-');
  const log = join(makeTmp('kanon-proof-log-'), 'log');
  writeFileSync(log, '');
  symlinkSync(GIT, join(bin, 'git'));
  const tool = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  if (php) tool('php', `echo "php $*" >> "$FAKE_LOG"; echo ${php}`);
  if (composer) tool('composer', `echo "composer $*" >> "$FAKE_LOG"; case "$1" in install) exit ${composerExit};; esac; exit 0`);
  if (npm) tool('npm', `echo "npm $*" >> "$FAKE_LOG"; case "$1" in ping) exit ${ping};; esac; exit 0`);
  return { bin, log };
}

function run(repo, args, { tools = makeTools(), proveExit = 0, script = SCRIPT, cwd = repo.work } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd, encoding: 'utf8',
    env: { PATH: tools.bin, HOME: repo.root, FAKE_LOG: tools.log, FAKE_PROVE_EXIT: String(proveExit), ...GIT_ENV },
  });
  let json;
  try { json = JSON.parse(r.stdout); } catch { json = undefined; }
  const log = readFileSync(tools.log, 'utf8').split('\n').filter(Boolean);
  return { code: r.status, json, stderr: r.stderr, stdout: r.stdout, log, compileRuns: log.filter((l) => l.startsWith('compile')) };
}

test('an unrelated change is not needed and runs nothing', () => {
  const repo = makeRepo();
  repo.commit({ 'docs/x.md': 'x\n' });
  const r = run(repo, [], { tools: makeTools({ php: null, composer: false, npm: false }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.status, 'not_needed');
  assert.deepEqual(r.json.paths, []);
  assert.equal(r.json.head, git(repo.work, 'rev-parse', 'HEAD'));
  assert.deepEqual(r.log, []);
});

for (const path of ['kanon/catalog/new.md', 'kanon/kanon-compile/rules2.txt', 'kanon/scripts/fixtures/g.txt']) {
  test(`a change under ${path.split('/').slice(0, -1).join('/')}/ needs the proof`, () => {
    const repo = makeRepo();
    repo.commit({ [path]: 'n\n' });
    const r = run(repo, ['--decide']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json.status, 'needed');
    assert.deepEqual(r.json.paths, [path]);
  });
}

test('a deleted file needs the proof', () => {
  const repo = makeRepo();
  git(repo.work, 'rm', '-q', 'kanon/catalog/a.md');
  git(repo.work, 'commit', '-q', '-m', 'delete');
  const r = run(repo, ['--decide']);
  assert.equal(r.json.status, 'needed');
  assert.deepEqual(r.json.paths, ['kanon/catalog/a.md']);
});

test('a file moved out of a folder needs the proof', () => {
  const repo = makeRepo();
  git(repo.work, 'mv', 'kanon/catalog/a.md', 'docs-a.md');
  git(repo.work, 'commit', '-q', '-m', 'move');
  const r = run(repo, ['--decide']);
  assert.equal(r.json.status, 'needed');
  assert.deepEqual(r.json.paths, ['kanon/catalog/a.md']);
});

// git C-quotes these names in a plain `diff --name-only`, which would hide the folder prefix.
for (const [what, path] of [['a double quote', 'kanon/catalog/a"b.md'], ['a backslash', 'kanon/catalog/a\\b.md']]) {
  test(`a catalog file with ${what} in its name needs the proof`, () => {
    const repo = makeRepo();
    repo.commit({ [path]: 'n\n' });
    const r = run(repo, ['--decide']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json.status, 'needed');
    assert.deepEqual(r.json.paths, [path]);
  });

  test(`a base that added a catalog file with ${what} in its name is behind`, () => {
    const repo = makeRepo();
    repo.commit({ 'kanon/catalog/new.md': 'n\n' });
    repo.moveMain({ [path]: 'o\n' });
    const r = run(repo, ['--decide']);
    assert.equal(r.code, 1, r.stderr);
    assert.equal(r.json.status, 'behind');
    assert.deepEqual(r.json.behind, [path]);
  });
}

// A case-insensitive disk opens the real folder for these names. skip-worktree keeps the tree clean on any disk.
for (const path of ['Kanon/catalog/b.json', 'kanon/KANON-COMPILE/b.txt', 'kanon/\u017fcripts/fixtures/b.txt', 'kanon/scripts/\ufb01xtures/b.txt']) {
  test(`a change under ${path}, a proof folder in other letter case, needs the proof`, () => {
    const repo = makeRepo();
    git(repo.work, 'update-index', '--add', '--cacheinfo', `100644,${git(repo.work, 'rev-parse', 'HEAD:README.md')},${path}`);
    git(repo.work, 'commit', '-q', '-m', 'other case');
    git(repo.work, 'update-index', '--skip-worktree', path);
    assert.equal(git(repo.work, 'status', '--porcelain'), '');
    const r = run(repo, ['--decide']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json.status, 'needed');
    assert.deepEqual(r.json.paths, [path]);
  });
}

test('a path that only shares a prefix is not needed', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog-notes.md': 'n\n', 'kanon/kanon-compile-notes.md': 'n\n', 'kanon/scripts/fixtures-old/x': 'n\n' });
  const r = run(repo, ['--decide']);
  assert.equal(r.json.status, 'not_needed');
});

test('a missing base is exit 1 with the reason, never not needed', () => {
  const repo = makeRepo();
  const r = run(repo, ['--base', 'no-such-ref']);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'error');
  assert.match(r.json.reason, /no-such-ref/);
});

test('a base with no merge base is exit 1', () => {
  const repo = makeRepo();
  git(repo.work, 'checkout', '-q', '--orphan', 'island');
  git(repo.work, 'commit', '-q', '--allow-empty', '-m', 'island');
  const r = run(repo, ['--base', 'main']);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'error');
});

test('a dirty tree is exit 1', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  put(repo.work, { 'stray.txt': 's\n' });
  const r = run(repo, ['--decide']);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'dirty');
});

test('a fetch that fails is exit 1 and names the network or the remote', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  git(repo.work, 'remote', 'set-url', 'origin', join(repo.root, 'gone.git'));
  const r = run(repo, ['--decide']);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'error');
  assert.match(r.json.reason, /network or the remote/);
});

test('the default base is refreshed before it is compared', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  repo.moveMain({ 'docs/other.md': 'o\n' });
  const r = run(repo, ['--decide']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.base, 'origin/main');
  assert.equal(git(repo.work, 'rev-parse', 'origin/main'), git(repo.root + '/origin.git', 'rev-parse', 'main'));
});

test('a base that changed the folders HEAD lacks is behind, exit 1, and runs nothing', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  repo.moveMain({ 'kanon/catalog/other.md': 'o\n' });
  const r = run(repo, []);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'behind');
  assert.deepEqual(r.json.behind, ['kanon/catalog/other.md']);
  assert.match(r.stderr, /Merge .* first/);
  assert.deepEqual(r.log, []);
});

test('--decide exits 1 when behind', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  repo.moveMain({ 'kanon/kanon-compile/other.txt': 'o\n' });
  const r = run(repo, ['--decide']);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'behind');
});

test('a base that moved outside the folders is not behind', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  repo.moveMain({ 'docs/other.md': 'o\n' });
  const r = run(repo, ['--decide']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.status, 'needed');
});

test('--decide runs no tool and no proof', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--decide']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.log, []);
});

test('an explicit --base is not fetched', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  git(repo.work, 'remote', 'set-url', 'origin', join(repo.root, 'gone.git'));
  const r = run(repo, ['--decide', '--base', 'main']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.base, 'main');
});

for (const [name, opts, named] of [
  ['php', { php: null }, ['php']],
  ['composer', { composer: false }, ['composer']],
  ['npm', { npm: false }, ['npm']],
  ['the network', { ping: 1 }, ['network']],
  ['several at once', { php: null, composer: false, npm: false }, ['php', 'composer', 'npm']],
]) {
  test(`missing ${name} is named and exit 1`, () => {
    const repo = makeRepo();
    repo.commit({ 'kanon/catalog/new.md': 'n\n' });
    const r = run(repo, ['--base', 'main'], { tools: makeTools(opts) });
    assert.equal(r.code, 1);
    assert.equal(r.json.status, 'missing_tools');
    assert.deepEqual(r.json.missing, named);
    for (const n of named) assert.match(r.stderr, new RegExp(n));
    assert.deepEqual(r.compileRuns, []);
    assert.ok(!r.log.some((l) => l.startsWith('composer install')));
  });
}

test('no npm means the network is not tested', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--base', 'main'], { tools: makeTools({ npm: false, ping: 1 }) });
  assert.deepEqual(r.json.missing, ['npm']);
});

test('an old PHP is named with the version found', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--base', 'main'], { tools: makeTools({ php: '8.4.9' }) });
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'missing_tools');
  assert.deepEqual(r.json.missing, ['php']);
  assert.match(r.stderr, /8\.4\.9/);
});

test('composer failing is failed, exit 1, and the proof does not run', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--base', 'main'], { tools: makeTools({ composerExit: 3 }) });
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'failed');
  assert.equal(r.json.step, 'composer install');
  assert.deepEqual(r.compileRuns, []);
});

test('a failing proof is failed, exit 1', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--base', 'main'], { proveExit: 1 });
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'failed');
  assert.equal(r.json.step, 'prove');
  assert.equal(r.compileRuns.length, 1);
});

test('a passing proof runs composer install then prove once, without --only', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--base', 'main']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.status, 'proved');
  assert.deepEqual(r.compileRuns, ['compile prove']);
  assert.ok(r.log.includes('composer install --no-interaction --no-progress --working-dir=kanon/kanon-compile'));
  assert.ok(r.log.indexOf('composer install --no-interaction --no-progress --working-dir=kanon/kanon-compile') < r.log.indexOf('compile prove'));
  assert.equal(r.stdout.trim().split('\n').length, 1, 'stdout is one JSON object');
});

test('the tools run from the top level when started in a subfolder', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const r = run(repo, ['--base', 'main'], { cwd: join(repo.work, 'kanon/catalog') });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.compileRuns, ['compile prove']);
});

test('a HEAD that moved during the proof is exit 1', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  // The fake compile commits, which moves HEAD, then exits 0.
  const moving = `import { spawnSync } from 'node:child_process';
spawnSync('git', ['commit', '--allow-empty', '-q', '-m', 'moved'], { stdio: 'ignore' });
`;
  writeFileSync(join(repo.work, 'kanon/kanon-compile/scripts/compile.mjs'), moving);
  git(repo.work, 'commit', '-q', '-am', 'moving compile');
  const r = run(repo, ['--base', 'main']);
  assert.equal(r.code, 1);
  assert.equal(r.json.status, 'failed');
  assert.match(r.json.reason, /HEAD moved/);
});

test('--only is exit 2 with a message', () => {
  const repo = makeRepo();
  for (const args of [['--only', 'A-1'], ['--only=A-1']]) {
    const r = run(repo, args);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /partial run never replaces the full proof/);
    assert.equal(r.stdout, '');
  }
});

test('bad usage is exit 2', () => {
  const repo = makeRepo();
  for (const args of [['--nope'], ['--base'], ['--base', '--decide'], ['--base', '-Szzz'], ['--base', '-'], ['extra']]) {
    const r = run(repo, args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /usage/);
  }
});

test('run through a symlink still does the work', () => {
  const repo = makeRepo();
  repo.commit({ 'kanon/catalog/new.md': 'n\n' });
  const link = join(makeTmp('kanon-proof-link-'), 'link.mjs');
  symlinkSync(SCRIPT, link);
  const r = run(repo, ['--decide'], { script: link });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.status, 'needed');
});
