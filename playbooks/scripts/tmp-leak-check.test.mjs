import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EXIT_INTERNAL_ERROR, UsageError, exitCodeFor, parseArgs, summarize } from './tmp-leak-check.mjs';

const SCRIPT = fileURLToPath(new URL('./tmp-leak-check.mjs', import.meta.url));

// A scratch folder for the files this test file writes. It is not the helper's private folder.
const SCRATCH = mkdtempSync(join(tmpdir(), 'tmp-leak-check-test-'));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

let seq = 0;

// spawnSync blocks the event loop, so a timeout option on test() could not fire on a hang: the
// timeout has to be on the spawn itself.
function runNode(args, options = {}) {
  return spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, ...options });
}

// A dead or hung helper gives a readable assertion here, not a SyntaxError from JSON.parse.
function parseResult(r, what) {
  assert.notEqual(r.status, null, `${what} did not exit (signal ${r.signal}, ${r.error?.message ?? 'no spawn error'}):\n${r.stderr}`);
  assert.match(r.stdout, /^\{ "leaked": /, `${what} printed no result line (exit ${r.status}):\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(r.stdout);
}
// Runs the helper over a node one-liner. The one-liner gets the path of a file to write its TMPDIR to.
function runHelper(body, { args = [] } = {}) {
  const record = join(SCRATCH, `tmpdir-${seq++}.txt`);
  const r = runNode([SCRIPT, '--', process.execPath, '-e', body, record, ...args]);
  const seen = existsSync(record) ? readFileSync(record, 'utf8').split('\n') : [];
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, leaked: parseResult(r, 'the helper').leaked, seen: { tmpdir: seen[0], tmp: seen[1], temp: seen[2], entries: seen[3] } };
}

const RECORD = "const fs=require('fs');fs.writeFileSync(process.argv[1],[process.env.TMPDIR,process.env.TMP,process.env.TEMP].join('\\n'));";
const LEAK_ONE = "fs.mkdirSync(require('path').join(process.env.TMPDIR,'leaky-one'));";
const LEAK_FILE = "fs.writeFileSync(require('path').join(process.env.TMPDIR,'stray.txt'),'x');";

test('a command that leaves a folder fails and names it', () => {
  const r = runHelper(RECORD + LEAK_ONE);
  assert.equal(r.status, 1);
  assert.deepEqual(r.leaked, ['leaky-one']);
  assert.match(r.stdout, /^\{ "leaked": \["leaky-one"\] \}\n$/);
  assert.match(r.stderr, /tmp-leak-check: left behind: leaky-one\n/);
});

test('a file left behind counts as a leak, and names come back sorted', () => {
  const r = runHelper(`${RECORD}${LEAK_FILE}fs.mkdirSync(require('path').join(process.env.TMPDIR,'a-dir'));`);
  assert.equal(r.status, 1);
  assert.deepEqual(r.leaked, ['a-dir', 'stray.txt']);
  assert.match(r.stderr, /tmp-leak-check: left behind: a-dir, stray\.txt\n/);
});

test('a command that cleans up after itself passes', () => {
  const r = runHelper(`${RECORD}const d=fs.mkdtempSync(require('path').join(process.env.TMPDIR,'tmp'));fs.writeFileSync(require('path').join(d,'f'),'x');fs.rmSync(d,{recursive:true});`);
  assert.equal(r.status, 0);
  assert.deepEqual(r.leaked, []);
  assert.equal(r.stdout, '{ "leaked": [] }\n');
  assert.doesNotMatch(r.stderr, /left behind/);
});

test('a failing command keeps its exit code, with or without a leak', () => {
  const plain = runHelper(`${RECORD}process.exit(7)`);
  assert.equal(plain.status, 7);
  assert.deepEqual(plain.leaked, []);
  const leaky = runHelper(`${RECORD}${LEAK_ONE}process.exit(7)`);
  assert.equal(leaky.status, 7);
  assert.deepEqual(leaky.leaked, ['leaky-one']);
});

test('the command sees one private, empty TMPDIR, TMP and TEMP, not the shared one', () => {
  const r = runHelper(`${RECORD}fs.appendFileSync(process.argv[1],'\\n'+fs.readdirSync(process.env.TMPDIR).length)`);
  assert.equal(r.status, 0);
  assert.ok(r.seen.tmpdir && r.seen.tmpdir !== process.env.TMPDIR && r.seen.tmpdir !== tmpdir());
  assert.equal(r.seen.tmp, r.seen.tmpdir);
  assert.equal(r.seen.temp, r.seen.tmpdir);
  assert.equal(r.seen.entries, '0');
});

test('the private folder is removed after a clean run, a leaking run and a failing run', () => {
  for (const body of [RECORD, RECORD + LEAK_ONE, RECORD + LEAK_ONE + 'process.exit(3)']) {
    const r = runHelper(body);
    assert.ok(r.seen.tmpdir, 'the command recorded its TMPDIR');
    assert.equal(existsSync(r.seen.tmpdir), false, `${r.seen.tmpdir} still exists after: ${body}`);
  }
});

test('it removes only its own folder: a folder next to it in the shared temp dir survives and is not reported', () => {
  const bystander = mkdtempSync(join(tmpdir(), 'tmp-leak-check-bystander-'));
  try {
    const r = runHelper(RECORD + LEAK_ONE);
    assert.deepEqual(r.leaked, ['leaky-one']);
    assert.equal(existsSync(bystander), true);
  } finally {
    rmSync(bystander, { recursive: true, force: true });
  }
});

test('a command that cannot be started exits 127 and still removes the private folder', () => {
  const r = runNode([SCRIPT, '--', join(SCRATCH, 'no-such-command')]);
  assert.equal(r.status, 127);
  assert.equal(r.stdout, '{ "leaked": [] }\n');
  assert.match(r.stderr, /cannot start/);
});

test('a command ended by a signal exits 128 plus the signal number', () => {
  const r = runNode([SCRIPT, '--', process.execPath, '-e', "process.kill(process.pid,'SIGTERM')"]);
  assert.equal(r.status, 143);
});

test('it runs the command when the script is started through a symlink', () => {
  const real = join(SCRATCH, 'real-dir');
  mkdirSync(real);
  copyFileSync(SCRIPT, join(real, 'tmp-leak-check.mjs'));
  symlinkSync(real, join(SCRATCH, 'linked-dir'));
  symlinkSync(join(real, 'tmp-leak-check.mjs'), join(SCRATCH, 'linked-file.mjs'));
  for (const entry of [join(SCRATCH, 'linked-dir', 'tmp-leak-check.mjs'), join(SCRATCH, 'linked-file.mjs')]) {
    const marker = join(SCRATCH, `ran-${seq++}`);
    const r = runNode([entry, '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'ran')`]);
    assert.equal(existsSync(marker), true, `the command did not run when started as ${entry}: exit ${r.status}, stdout ${r.stdout}`);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '{ "leaked": [] }\n');
  }
});

test('it runs the command under --preserve-symlinks-main when started through a symlink', () => {
  const real = join(SCRATCH, 'preserve-real');
  mkdirSync(real);
  copyFileSync(SCRIPT, join(real, 'tmp-leak-check.mjs'));
  symlinkSync(real, join(SCRATCH, 'preserve-linked'));
  const entry = join(SCRATCH, 'preserve-linked', 'tmp-leak-check.mjs');
  const marker = join(SCRATCH, `ran-${seq++}`);
  const r = runNode(['--preserve-symlinks-main', entry, '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'ran');process.exit(5)`]);
  assert.equal(existsSync(marker), true, `the command did not run: exit ${r.status}, stdout ${r.stdout}, stderr ${r.stderr}`);
  assert.equal(r.status, 5);
  assert.equal(r.stdout, '{ "leaked": [] }\n');
});

// Starts the helper over a node child that records when it gets SIGTERM, waits until the child is
// running, and sends SIGTERM to the helper (not to the child).
async function terminateHelperWhileChildRuns() {
  const ready = join(SCRATCH, `ready-${seq++}`);
  const got = join(SCRATCH, `got-${seq++}`);
  const where = join(SCRATCH, `where-${seq++}`);
  const body = `const fs=require('fs');fs.writeFileSync(${JSON.stringify(where)},process.env.TMPDIR);`
    + `process.once('SIGTERM',()=>{fs.writeFileSync(${JSON.stringify(got)},'SIGTERM');process.kill(process.pid,'SIGTERM');});`
    + `fs.mkdirSync(require('path').join(process.env.TMPDIR,'half-done'));fs.writeFileSync(${JSON.stringify(ready)},'');setInterval(()=>{},1000);`;
  const helper = spawn(process.execPath, [SCRIPT, '--', process.execPath, '-e', body], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  helper.stdout.on('data', (d) => { stdout += d; });
  helper.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((resolve) => helper.on('close', (code, signal) => resolve({ code, signal })));
  const giveUp = setTimeout(() => helper.kill('SIGKILL'), 30_000);
  try {
    while (!existsSync(ready) && helper.exitCode === null) await new Promise((r) => setTimeout(r, 20));
    helper.kill('SIGTERM');
    const { code, signal } = await closed;
    return { code, signal, stdout, stderr, childGotSigterm: existsSync(got), privateDir: readFileSync(where, 'utf8') };
  } finally {
    clearTimeout(giveUp);
  }
}

test('SIGTERM sent to the helper reaches the command, the helper exits 143 and the private folder is removed', async () => {
  const r = await terminateHelperWhileChildRuns();
  assert.equal(r.childGotSigterm, true, `the command never saw SIGTERM; helper stderr: ${r.stderr}`);
  assert.equal(r.code, 143, `signal ${r.signal}, stderr: ${r.stderr}`);
  assert.equal(r.stdout, '{ "leaked": ["half-done"] }\n');
  assert.equal(existsSync(r.privateDir), false);
});

test('an internal error exits 70 and still prints one JSON line with an error field', () => {
  const missing = join(SCRATCH, 'no-such-folder');
  const marker = join(SCRATCH, `ran-${seq++}`);
  const r = runNode([SCRIPT, '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'')`], { env: { ...process.env, TMPDIR: missing } });
  assert.equal(r.status, 70, r.stderr);
  const lines = r.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, r.stdout);
  const out = JSON.parse(lines[0]);
  assert.deepEqual(out.leaked, []);
  assert.match(out.error, /ENOENT/);
  assert.match(r.stderr, /internal error/);
  assert.equal(existsSync(marker), false, 'the command ran although the private folder could not be created');
});

test('a large leak list reaches a slow stdout reader as complete JSON, and stderr names only the first 20', async () => {
  const COUNT = 3000;
  const body = `const fs=require('fs');for(let i=0;i<${COUNT};i++)fs.writeFileSync(require('path').join(process.env.TMPDIR,'n'+String(i).padStart(4,'0')+'-'+'x'.repeat(110)),'');`;
  const helper = spawn(process.execPath, [SCRIPT, '--', process.execPath, '-e', body], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  helper.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((resolve) => helper.on('close', (code, signal) => resolve({ code, signal })));
  const giveUp = setTimeout(() => helper.kill('SIGKILL'), 60_000);
  // Nobody reads stdout for a while, so the result line (about 350 KB) cannot fit in the pipe buffer.
  await new Promise((r) => setTimeout(r, 1500));
  helper.stdout.on('data', (d) => { stdout += d; });
  const { code, signal } = await closed;
  clearTimeout(giveUp);
  assert.equal(code, 1, `exit ${code}, signal ${signal}, stderr: ${stderr.slice(-500)}`);
  assert.ok(stdout.endsWith('\n'), `stdout was cut after ${stdout.length} bytes`);
  const { leaked } = JSON.parse(stdout);
  assert.equal(leaked.length, COUNT);
  const line = stderr.split('\n').find((l) => l.startsWith('tmp-leak-check: left behind: '));
  assert.ok(line, stderr.slice(-500));
  assert.match(line, new RegExp(`^tmp-leak-check: left behind: n0000-x+, n0001-.*, n0019-x+, and ${COUNT - 20} more$`));
  assert.doesNotMatch(line, /n0020-/);
  assert.ok(line.length < 4000 - 200, `the stderr line is ${line.length} characters`);
});

test('control characters in a leaked name are escaped on the stderr line', () => {
  const r = runHelper(`${RECORD}fs.writeFileSync(require('path').join(process.env.TMPDIR,'bad\\nname\\x1b[31m'),'')`);
  assert.equal(r.status, 1);
  assert.deepEqual(r.leaked, ['bad\nname\x1b[31m']);
  assert.match(r.stderr, /tmp-leak-check: left behind: bad\\x0aname\\x1b\[31m\n/);
  assert.equal(r.stderr.split('\n').filter((l) => l.startsWith('name')).length, 0);
  assert.equal(r.stderr.includes('\x1b'), false);
});

test('summarize lists up to 20 names and counts the rest', () => {
  const names = Array.from({ length: 25 }, (_, i) => `d${i}`);
  assert.equal(summarize(names.slice(0, 20)), names.slice(0, 20).join(', '));
  assert.equal(summarize(names), `${names.slice(0, 20).join(', ')}, and 5 more`);
  assert.equal(summarize(['a']), 'a');
});

test('the command output goes to stderr, so stdout is only the result line', () => {
  const r = runNode([SCRIPT, '--', process.execPath, '-e', "console.log('from the command')"]);
  assert.equal(r.stdout, '{ "leaked": [] }\n');
  assert.match(r.stderr, /from the command/);
});

test('usage errors exit 2 and run nothing', () => {
  const marker = join(SCRATCH, 'ran-anyway');
  for (const argv of [[], ['--'], ['node', '-e', '0'], ['--help'], ['x', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)},'')`]]) {
    const r = runNode([SCRIPT, ...argv]);
    assert.equal(r.status, 2, argv.join(' '));
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /usage|no command/);
  }
  assert.equal(existsSync(marker), false);
});

test('parseArgs takes everything after a leading --', () => {
  assert.deepEqual(parseArgs(['--', 'python3', '-m', 'unittest', '--', 'x']), ['python3', '-m', 'unittest', '--', 'x']);
  assert.throws(() => parseArgs([]), UsageError);
  assert.throws(() => parseArgs(['--']), UsageError);
  assert.throws(() => parseArgs(['a', '--', 'b']), UsageError);
});

test('exitCodeFor: a command failure wins over a leak, a leak wins over success', () => {
  assert.equal(exitCodeFor({ code: 0, leaked: [] }), 0);
  assert.equal(exitCodeFor({ code: 0, leaked: ['x'] }), 1);
  assert.equal(exitCodeFor({ code: 5, leaked: ['x'] }), 5);
  assert.equal(exitCodeFor({ code: null, signal: 'SIGKILL', leaked: [] }), 137);
  assert.equal(exitCodeFor({ spawnFailed: true, leaked: [] }), 127);
  assert.equal(exitCodeFor({ error: 'x', code: 7, leaked: ['y'] }), EXIT_INTERNAL_ERROR);
  assert.equal(EXIT_INTERNAL_ERROR, 70);
});

// #353: the Python factory suites made temp folders with tempfile.mkdtemp() and never removed them.
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PYTHON_SUITES = ['factory/bootstrap/tests', 'factory/factory-onboard/tests'];

test('#353: the bootstrap and factory-onboard suites pass and leave nothing in TMPDIR', () => {
  const runs = PYTHON_SUITES.map((dir) => {
    const r = runNode([SCRIPT, '--', 'python3', '-m', 'unittest', 'discover', '-s', dir], { cwd: REPO_ROOT, timeout: 4 * 60 * 1000 });
    return { dir, status: r.status, stderr: r.stderr, leaked: parseResult(r, dir).leaked };
  });
  const leaks = runs.filter((r) => r.leaked.length > 0).map((r) => `${r.dir} leaked ${r.leaked.length}: ${r.leaked.join(', ')}`);
  assert.deepEqual(leaks, [], `Python suites left folders in TMPDIR:\n${leaks.join('\n')}`);
  for (const r of runs) assert.equal(r.status, 0, `${r.dir} exited ${r.status}:\n${r.stderr.split('\n').slice(-30).join('\n')}`);
});

// #345: these recipe test files called mkdtempSync and never removed the folders. install.test.mjs
// already removes its single root in `after`, so it is not listed.
const RECIPE_TEST_FILES = [
  'capture-ui', 'dev-server', 'kanon-proof', 'lanes', 'pick-up', 'post-merge', 'run-cost', 'run-now',
  'startup-load', 'test-first', 'trial-decision', 'usage-limit',
].map((name) => `playbooks/scripts/${name}.test.mjs`);

// Inside a test file NODE_TEST_CONTEXT is set, and a nested `node --test` then skips running files and
// exits 0. Without it the nested run really runs the file.
const { NODE_TEST_CONTEXT: _context, ...PLAIN_ENV } = process.env;

test('#345: each recipe test file passes and leaves nothing in TMPDIR', () => {
  const runs = RECIPE_TEST_FILES.map((file) => {
    const r = runNode([SCRIPT, '--', process.execPath, '--test', '--test-reporter=tap', file], { cwd: REPO_ROOT, env: PLAIN_ENV, timeout: 4 * 60 * 1000 });
    return { file, status: r.status, stderr: r.stderr, leaked: parseResult(r, file).leaked };
  });
  const shown = (names) => `${names.slice(0, 10).join(', ')}${names.length > 10 ? `, and ${names.length - 10} more` : ''}`;
  const leaks = runs.filter((r) => r.leaked.length > 0).map((r) => `${r.file} leaked ${r.leaked.length}: ${shown(r.leaked)}`);
  assert.deepEqual(leaks, [], `test files left folders in TMPDIR:\n${leaks.join('\n')}`);
  for (const r of runs) assert.equal(r.status, 0, `${r.file} exited ${r.status}:\n${r.stderr.split('\n').slice(-30).join('\n')}`);
  // A run that skipped its file would exit 0 with nothing leaked, so require a count of tests that ran.
  // The explicit tap reporter above fixes the format of this line, whatever the default reporter is.
  for (const r of runs) assert.match(r.stderr, /^# pass [1-9]/m, `${r.file} ran no tests:\n${r.stderr.split('\n').slice(-30).join('\n')}`);
});

// Background git maintenance goes on after `git commit` and `git push` have returned. It breaks the next
// commit and writes into a folder that a test is removing.
const GITCONFIG = fileURLToPath(new URL('../../tests/gitconfig', import.meta.url));

test('tests/gitconfig keeps git from starting maintenance on a commit and on the receiving side of a push', () => {
  const root = join(SCRATCH, 'gitconfig');
  const trace = join(root, 'trace');
  mkdirSync(trace, { recursive: true });
  const env = { ...PLAIN_ENV, GIT_CONFIG_GLOBAL: GITCONFIG, GIT_CONFIG_NOSYSTEM: '1', GIT_TRACE2_EVENT: trace };
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  git('init', '-q', '--bare', '-b', 'main', 'origin.git');
  git('init', '-q', '-b', 'main', 'work');
  git('-C', 'work', 'commit', '-q', '--allow-empty', '-m', 'c1');
  git('-C', 'work', 'push', '-q', join(root, 'origin.git'), 'main');
  const events = readdirSync(trace).flatMap((name) => readFileSync(join(trace, name), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
  const started = events.filter((e) => e.event === 'child_start').map((e) => e.argv.join(' '));
  assert.ok(events.some((e) => e.event === 'cmd_name' && e.name === 'receive-pack'), 'the trace covers the receiving side');
  assert.deepEqual(started.filter((c) => /^git (maintenance|gc)\b/.test(c)), []);
});

test('every test file that runs git switches background maintenance off', () => {
  const r = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '*.test.mjs', '*/tests/*.py'], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const runsGit = r.stdout.split('\n').filter(Boolean).filter((file) => /(['"])git\1,/.test(readFileSync(join(REPO_ROOT, file), 'utf8')));
  assert.ok(runsGit.includes('kanon/scripts/catalog.test.mjs') && runsGit.includes('factory/bootstrap/tests/test_bootstrap.py'), `found only ${runsGit.join(', ')}`);
  // install.test.mjs sets it in each clone; the discovery tests take their environment from fixture_support.py.
  const off = /GIT_CONFIG_GLOBAL\b.*gitconfig|maintenance\.auto=false|import fixture_support\b/i;
  const without = runsGit.filter((file) => !off.test(readFileSync(join(REPO_ROOT, file), 'utf8')));
  assert.deepEqual(without, [], `set GIT_CONFIG_GLOBAL to tests/gitconfig in: ${without.join(', ')}`);
});

// git ignores a GIT_CONFIG_GLOBAL file that does not exist, so a wrong path would bring maintenance back unnoticed.
test('every test file that names tests/gitconfig reaches it, by a path relative to the test file', () => {
  const r = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '*.test.mjs', '*/tests/*.py'], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const files = r.stdout.split('\n').filter(Boolean).map((file) => ({ file, text: readFileSync(join(REPO_ROOT, file), 'utf8') }));
  const naming = files.filter(({ text }) => /GIT_CONFIG_GLOBAL\b.*gitconfig/i.test(text));
  assert.ok(naming.length > 0);
  // Written as '../../tests/gitconfig', or as '..', '..', 'tests', 'gitconfig' in a join.
  const written = /(['"])\.\.(?:\/|\1, \1)(?:[\w.]+(?:\/|\1, \1))*[\w.]*gitconfig\1/g;
  const wrong = naming.filter(({ file, text }) => {
    const paths = (text.match(written) ?? []).map((p) => p.slice(1, -1).replace(/['"], ['"]/g, '/'));
    return paths.length === 0 || paths.some((p) => resolve(REPO_ROOT, dirname(file), p) !== GITCONFIG);
  }).map(({ file }) => file);
  assert.deepEqual(wrong, [], `no or a wrong relative path to tests/gitconfig in: ${wrong.join(', ')}`);
});
