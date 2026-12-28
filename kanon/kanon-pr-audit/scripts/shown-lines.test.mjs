// node --test kanon/kanon-pr-audit/scripts/shown-lines.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, neverShown, shownText } from './shown-lines.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// No background git maintenance in the test repositories, see tests/gitconfig.
const gitconfig = path.join(here, '..', '..', '..', 'tests', 'gitconfig');
const scratch = mkdtempSync(path.join(tmpdir(), 'shown-lines-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;

const git = (dir, args) => {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_SYSTEM: '/dev/null' };
  const result = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
};
const write = (dir, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
};
const commit = (dir, files) => {
  write(dir, files);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'c']);
  return git(dir, ['rev-parse', 'HEAD']).trim();
};
const repoWith = (files) => {
  const dir = path.join(scratch, `repo-${counter++}`);
  mkdirSync(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  return { dir, base: commit(dir, files) };
};

// Made-up transcripts, in the form Claude Code writes: one JSON object per line, tool results in user messages.
const result = (content) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content }] } });
const transcript = (...records) => {
  const file = path.join(scratch, `transcript-${counter++}.jsonl`);
  writeFileSync(file, records.map((record) => (typeof record === 'string' ? record : JSON.stringify(record))).join('\n'));
  return file;
};
const run = (repo, families, transcripts, head = ['--head', 'HEAD']) => {
  const plan = path.join(scratch, `plan-${counter++}.json`);
  const out = path.join(scratch, `shown-${counter++}.json`);
  writeFileSync(plan, JSON.stringify({ families }));
  const args = Object.entries(transcripts).flatMap(([family, file]) => ['--transcript', `${family}=${file}`]);
  const done = spawnSync('node', [path.join(here, 'shown-lines.mjs'), '--repo', repo.dir, '--base', repo.base, ...head, '--plan', plan, ...args, '--out', out], { encoding: 'utf8' });
  return { ...done, out, json: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null };
};
const ok = (...args) => {
  const done = run(...args);
  assert.equal(done.status, 0, done.stderr);
  return done;
};

const body = (stem, n) => Array.from({ length: n }, (_, i) => `export const ${stem}${i + 1} = 'value ${i + 1}';\n`).join('');

test('one auditor was shown the file in full, one half of it', () => {
  const repo = repoWith({ 'src/a.test.ts': '// tests\n' });
  commit(repo.dir, { 'src/a.test.ts': `// tests\n${body('line', 40)}` });
  const numbered = readFileSync(path.join(repo.dir, 'src/a.test.ts'), 'utf8').split('\n').map((line, i) => `${String(i + 1).padStart(6)}\t${line}`);
  const full = transcript({ type: 'user', message: { role: 'user', content: 'Audit.' } }, result(numbered.join('\n')));
  const half = transcript(result(numbered.slice(0, 21).join('\n')));
  const files = ['src/a.test.ts'];
  const { json, stdout } = ok(repo, { core: files, 'ts-tests': files }, { core: full, 'ts-tests': half });
  assert.deepEqual(json.families, [
    { family: 'core', transcript: true, added: 40, unseen: 0, files: [], not_counted: [] },
    { family: 'ts-tests', transcript: true, added: 40, unseen: 20, files: [{ file: 'src/a.test.ts', unseen: 20 }], not_counted: [] },
  ]);
  assert.equal(stdout, 'core: 0 of 40 added lines never shown\nts-tests: 20 of 40 added lines never shown: `src/a.test.ts` 20\n');
});

test('an auditor with several families passes one transcript for each of them, and each family counts all its files', () => {
  const repo = repoWith({ 'src/A.php': '<?php\n', 'src/B.php': '<?php\n' });
  commit(repo.dir, { 'src/A.php': `<?php\n${body('a', 4)}`, 'src/B.php': `<?php\n${body('b', 4)}` });
  const one = transcript(result(readFileSync(path.join(repo.dir, 'src/A.php'), 'utf8')));
  const files = ['src/A.php', 'src/B.php'];
  const { json } = ok(repo, { 'symfony-di': files, 'symfony-isolation': files }, { 'symfony-di': one, 'symfony-isolation': one });
  const expected = { transcript: true, added: 8, unseen: 4, files: [{ file: 'src/B.php', unseen: 4 }], not_counted: [] };
  assert.deepEqual(json.families, [{ family: 'symfony-di', ...expected }, { family: 'symfony-isolation', ...expected }]);
});

test('a diff, a list of text blocks and parts read one after the other all count as shown', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `x\n${body('line', 9)}` });
  const lines = body('line', 9).trimEnd().split('\n');
  const file = transcript(
    result(`@@ -1,0 +2,3 @@\n${lines.slice(0, 3).map((line) => `+${line}`).join('\n')}`),
    result([{ type: 'text', text: lines.slice(3, 6).join('\r\n') }]),
    result(lines.slice(6).map((line, i) => `src/a.ts:${i + 8}:${line}`).join('\n'))
  );
  assert.equal(ok(repo, { core: ['src/a.ts'] }, { core: file }).json.families[0].unseen, 0);
});

test('only tool results count: not the brief, not what the auditor wrote or ran', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `x\n${body('line', 3)}` });
  const text = body('line', 3);
  const file = transcript(
    { type: 'user', message: { role: 'user', content: text } },
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text }, { type: 'document', content: text }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, { type: 'tool_use', id: 't', name: 'Bash', input: { command: text } }] } },
    { type: 'user', toolUseResult: { stdout: text }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'nothing' }] } }
  );
  assert.equal(ok(repo, { core: ['src/a.ts'] }, { core: file }).json.families[0].unseen, 3);
  assert.equal(shownText(''), null);
});

test('very short lines, a lockfile and an image are left out; a file with an attribute or a NUL byte is not', () => {
  const repo = repoWith({ 'a.txt': 'x\n' });
  const long = 'export const visible = true;\n';
  commit(repo.dir, {
    'src/a.ts': `{\n  });\n\n  return;\n${long}`, 'src/hidden.ts': long, 'src/nul.ts': `${long}// \0\n`, '.gitattributes': 'src/hidden.ts -diff\n',
    'pnpm-lock.yaml': `lockfileVersion: '9.0'\n${long}`, 'src/logo.png': `\0${long}`,
  });
  const files = ['src/a.ts', 'src/hidden.ts', 'src/nul.ts', 'pnpm-lock.yaml', 'src/logo.png'];
  const [core] = ok(repo, { core: files }, { core: transcript(result('nothing')) }).json.families;
  assert.deepEqual(core, { family: 'core', transcript: true, added: 3, unseen: 3, files: ['src/a.ts', 'src/hidden.ts', 'src/nul.ts'].map((file) => ({ file, unseen: 1 })), not_counted: [] });
});

test('a line counts from 10 characters on, without its indentation, once for each time it is new, in a file listed twice too', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': 'x\n    123456789\n    1234567890\n12345678901\n12345678901\n12345678901\n', 'apps/web/pnpm-lock.yaml': body('line', 5) });
  const count = (...results) => ok(repo, { core: ['src/a.ts', 'src/a.ts', 'apps/web/pnpm-lock.yaml'] }, { core: transcript(...results.map(result)) }).json.families[0];
  assert.deepEqual([count('nothing').added, count('nothing').unseen], [4, 4]);
  assert.equal(count('\t1234567890').unseen, 3, 'shown with another indentation, as the last text of all');
  assert.equal(count('12345', '67890').unseen, 4, 'two results do not make one line');
});

test('a line ending that changed is not an added line', () => {
  const repo = repoWith({ 'src/a.ts': body('line', 5) });
  commit(repo.dir, { 'src/a.ts': `${body('line', 5)}${body('fresh', 1)}`.replaceAll('\n', '\r\n') });
  const added = () => ok(repo, { core: ['src/a.ts'] }, { core: transcript(result('nothing')) }).json.families[0].added;
  assert.equal(added(), 1);
  repo.base = git(repo.dir, ['rev-parse', 'HEAD']).trim();
  commit(repo.dir, { 'src/a.ts': `${body('line', 5)}${body('fresh', 2)}` });
  assert.equal(added(), 1);
});

test('an auditor that called no tool was shown nothing; the others are counted', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `x\n${body('line', 3)}` });
  const files = ['src/a.ts'];
  const idle = transcript({ type: 'user', message: { role: 'user', content: 'Audit.' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '{"clean":true}' }] } });
  const { json } = ok(repo, { core: files, types: files }, { core: idle, types: transcript(result(body('line', 3))) });
  assert.deepEqual(json.families.map((entry) => entry.unseen), [3, 0]);
});

test('a bad transcript is named; without it the others are counted and its auditor shows as not counted', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `x\n${body('line', 3)}` });
  const families = { core: ['src/a.ts'], types: ['src/a.ts'] };
  const core = transcript(result(body('line', 3)));
  for (const types of [transcript(''), path.join(scratch, 'nowhere.jsonl')]) {
    const failed = run(repo, families, { core, types });
    assert.equal(failed.status, 2);
    assert.match(failed.stderr, /the transcript of types/);
  }
  assert.equal(ok(repo, families, { core }).stdout, 'core: 0 of 3 added lines never shown\ntypes: not counted, no transcript, 3 added lines assigned\n');
});

test('a deleted file and the old name of a renamed one have no added lines; an unknown name is not counted, and the count goes on', () => {
  const repo = repoWith({ 'src/gone.ts': body('gone', 5), 'src/old.ts': body('old', 5), 'src/a.ts': 'x\n' });
  for (const file of ['src/gone.ts', 'src/old.ts']) git(repo.dir, ['rm', '-q', file]);
  write(repo.dir, { 'src/a.ts': `x\n${body('line', 2)}`, 'src/new.ts': body('new', 3) });
  const plan = { core: ['src/gone.ts', 'src/old.ts', 'src/new.ts', 'src/a.ts', '"src/Caf\\303\\251.ts"', 'src', 'src/'], types: ['src/typo.ts'], none: ['src/gone.ts'] };
  const file = transcript(result(body('new', 3)));
  const check = (head) => {
    const { json, stdout } = ok(repo, plan, { core: file, types: file }, head);
    assert.deepEqual(json.families, [
      { family: 'core', transcript: true, added: 5, unseen: 2, files: [{ file: 'src/a.ts', unseen: 2 }], not_counted: ['"src/Caf\\303\\251.ts"', 'src', 'src/'] },
      { family: 'types', transcript: true, added: 0, unseen: 0, files: [], not_counted: ['src/typo.ts'] },
      { family: 'none', transcript: false, added: 0, unseen: null, files: [], not_counted: [] },
    ]);
    assert.equal(stdout, 'core: 2 of 5 added lines never shown: `src/a.ts` 2; not counted: `"src/Caf\\303\\251.ts"`, `src`, `src/`\ntypes: no countable added lines; not counted: `src/typo.ts`\nnone: not counted, no transcript, no countable added lines\n');
  };
  check(['--worktree']);
  commit(repo.dir, {});
  check(['--head', 'HEAD']);
});

test('a file that cannot be read is not counted', { skip: process.getuid?.() === 0 }, () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  write(repo.dir, { 'src/a.ts': body('line', 2) });
  chmodSync(path.join(repo.dir, 'src/a.ts'), 0);
  assert.deepEqual(ok(repo, { core: ['src/a.ts'] }, { core: transcript(result('nothing')) }, ['--worktree']).json.families[0].not_counted, ['src/a.ts']);
});

test('--worktree counts edits and untracked files; a renamed file counts in full, as its diff shows it', () => {
  const repo = repoWith({ 'src/old.ts': body('old', 4), 'src/a.ts': 'x\n' });
  git(repo.dir, ['mv', 'src/old.ts', 'src/new.ts']);
  write(repo.dir, { 'src/a.ts': `x\n${body('edit', 2)}`, 'src/untracked.ts': body('fresh', 3) });
  const files = ['src/new.ts', 'src/a.ts', 'src/untracked.ts'];
  const [core] = ok(repo, { core: files }, { core: transcript(result('nothing')) }, ['--worktree']).json.families;
  assert.deepEqual([core.added, core.files], [9, [{ file: 'src/a.ts', unseen: 2 }, { file: 'src/new.ts', unseen: 4 }, { file: 'src/untracked.ts', unseen: 3 }]]);
});

test('no filter program of the repository runs, for uncommitted changes and for a commit', () => {
  for (const kind of ['clean', 'process']) {
    const ran = path.join(scratch, `ran-${counter++}`);
    const program = path.join(scratch, `filter-${counter++}.sh`);
    writeFileSync(program, `#!/bin/sh\necho x >> '${ran}'\ncat\n`, { mode: 0o755 });
    const repo = repoWith({ '.gitattributes': '*.ts filter=x\n', 'src/a.ts': 'x\n' });
    const other = commit(repo.dir, { 'src/a.ts': `x\n${body('line', 1)}` });
    write(repo.dir, { 'src/a.ts': `x\n${body('line', 3)}` });
    git(repo.dir, ['config', `filter.x.${kind}`, program]);
    const file = transcript(result(body('line', 1)));
    const count = (head) => ok(repo, { core: ['src/a.ts'] }, { core: file }, head).json.families[0];
    assert.deepEqual([count(['--worktree']).added, count(['--worktree']).unseen, count(['--head', other]).unseen], [3, 2, 0]);
    assert.equal(existsSync(ran), false, kind);
    spawnSync('git', ['-C', repo.dir, 'diff', repo.base], { encoding: 'utf8' });
    assert.equal(existsSync(ran), true, 'the test program does run under plain git diff');
  }
});

test('a line counts as added once for each time it is new in the file; main going on does not matter', () => {
  const twice = "export const same = 'same';\n";
  const repo = repoWith({ 'src/a.ts': `${twice}${body('kept', 2)}` });
  git(repo.dir, ['checkout', '-q', '-b', 'work']);
  commit(repo.dir, { 'src/a.ts': `${twice}${twice}  ${twice}${body('kept', 2)}` });
  git(repo.dir, ['checkout', '-q', 'main']);
  repo.base = commit(repo.dir, { 'src/a.ts': `${twice}${twice}${twice}` });
  assert.equal(ok(repo, { core: ['src/a.ts'] }, { core: transcript(result('nothing')) }, ['--head', 'work']).json.families[0].added, 2);
});

test('a link of the working tree is not read, and a changed submodule has no lines', () => {
  const outside = path.join(scratch, `outside-${counter++}`);
  write(outside, { 'secret.ts': body('secret', 3) });
  const inner = repoWith({ 'a.txt': 'x\n' });
  const repo = repoWith({ 'a.txt': 'x\n' });
  git(repo.dir, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner.dir, 'sub']);
  const head = commit(repo.dir, {});
  symlinkSync(path.join(outside, 'secret.ts'), path.join(repo.dir, 'linked.ts'));
  symlinkSync(outside, path.join(repo.dir, 'folder'));
  const file = transcript(result('nothing'));
  assert.equal(ok(repo, { core: ['linked.ts', 'folder/secret.ts', 'sub'] }, { core: file }, ['--worktree']).json.families[0].added, 0);
  assert.equal(ok(repo, { core: ['sub'] }, { core: file }, ['--head', head]).json.families[0].added, 0);
});

test('an auditor without a transcript is named, with the lines it was given', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `x\n${body('line', 3)}` });
  const { json, stdout } = ok(repo, { core: ['src/a.ts'], types: ['src/a.ts'] }, { core: transcript(result(body('line', 3))) });
  assert.deepEqual(json.families[1], { family: 'types', transcript: false, added: 3, unseen: null, files: [], not_counted: [] });
  assert.match(stdout, /^types: not counted, no transcript, 3 added lines assigned$/m);
});

test('it prints counts and file names, never what a transcript or a changed line holds', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': "x\nexport const key = 'MARKER-in-the-change';\n" });
  const files = { core: ['src/a.ts'] };
  const broken = transcript(result('MARKER-in-a-result'), '{"message": MARKER-in-a-broken-line', 'MARKER');
  const good = ok(repo, files, { core: broken });
  assert.equal(good.json.families[0].unseen, 1);
  const none = run(repo, files, { core: transcript('MARKER not JSON at all') });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /holds no readable record/);
  for (const text of [good.stdout, good.stderr, readFileSync(good.out, 'utf8'), none.stdout, none.stderr]) assert.doesNotMatch(text, /MARKER/);
});

test('a file name cannot break out of its line', () => {
  const odd = 'src/a`\n## Heading.ts';
  const repo = repoWith({ 'a.txt': 'x\n' });
  commit(repo.dir, { [odd]: body('line', 1) });
  const { stdout } = ok(repo, { core: [odd] }, { core: transcript(result('nothing')) });
  assert.equal(stdout.split('\n').length, 2);
});

test('bad input exits 2 and names the problem', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `x\n${body('line', 1)}` });
  const files = { core: ['src/a.ts'] };
  const file = transcript(result('nothing'));
  const bad = (done, message) => {
    assert.equal(done.status, 2, done.stderr);
    assert.match(done.stderr, message);
    assert.equal(done.json, null);
  };
  for (const name of [path.join(repo.dir, 'src/a.ts'), '/src/a.ts', '../a.ts', 'src/../src/a.ts', '', 'a\0b']) {
    for (const head of [['--head', 'HEAD'], ['--worktree']]) bad(run(repo, { core: [name] }, { core: file }, head), /the plan names .*, which is not a path from the repository root/);
  }
  bad(run(repo, files, { types: file }), /--transcript names types, which is not in the plan/);
  bad(run(repo, files, { core: path.join(scratch, 'none.jsonl') }), /cannot read the transcript of core/);
  bad(run(repo, 'x', {}), /the plan has no "families"/);
  const mixedUp = spawnSync('node', [path.join(here, 'shown-lines.mjs'), '--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--plan', transcript('MARKER'), '--out', path.join(scratch, 'none.json')], { encoding: 'utf8' });
  assert.equal(mixedUp.status, 2);
  assert.match(mixedUp.stderr, /cannot read --plan/);
  assert.doesNotMatch(mixedUp.stderr, /MARKER/, 'a transcript given as the plan is not quoted');
  bad(run(repo, files, { core: file }, ['--head', 'none']), /--head none is not a commit/);
  bad(run(repo, files, { core: file }, []), /exactly one of/);
});

test('two commits without a common one exit 2, say what helps and write nothing: an orphan branch and a shallow clone', () => {
  const repo = repoWith({ 'package.json': JSON.stringify({ name: 'api', scripts: { start: 'node src/main.ts' } }), 'src/a.ts': '// @generated\n' });
  git(repo.dir, ['checkout', '-q', '--orphan', 'alone']);
  commit(repo.dir, { 'src/a.ts': '// @generated\nexport const alone = 1;\n' });
  git(repo.dir, ['checkout', '-q', '-b', 'work', 'main']);
  commit(repo.dir, { 'src/a.ts': '// @generated\nexport const work = 1;\n' });
  git(repo.dir, ['checkout', '-q', 'main']);
  for (const text of ['one', 'two']) commit(repo.dir, { 'other.txt': text });
  const shallow = path.join(scratch, `shallow-${counter++}`);
  git(scratch, ['clone', '-q', '--depth', '1', '--no-single-branch', `file://${repo.dir}`, shallow]);
  const plan = path.join(scratch, `plan-${counter++}.json`);
  writeFileSync(plan, JSON.stringify({ families: { core: ['src/a.ts'] } }));
  for (const [dir, base, head] of [[repo.dir, 'main', 'alone'], [shallow, 'origin/main', 'origin/work']]) {
    for (const [script, extra] of [['changes', () => []], ['node-packages', (out) => ['--out', out]], ['shown-lines', (out) => ['--plan', plan, '--out', out]]]) {
      const out = path.join(scratch, `out-${counter++}`);
      const done = spawnSync('node', [path.join(here, `${script}.mjs`), '--repo', dir, '--base', base, '--head', head, ...extra(out)], { encoding: 'utf8' });
      assert.equal(done.status, 2, `${script}: ${done.stderr}`);
      assert.match(done.stderr, /have no common commit.*git fetch --unshallow/, script);
      assert.deepEqual([done.stdout, existsSync(out)], ['', false], script);
    }
  }
});

test('a big change is counted in seconds', () => {
  const repo = repoWith({ 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': body('line', 20_000) });
  const start = Date.now();
  const [core] = ok(repo, { core: ['src/a.ts'] }, { core: transcript(result(body('other', 60_000))) }).json.families;
  assert.equal(core.unseen, 20_000);
  assert.ok(Date.now() - start < 30_000, `${Date.now() - start} ms`);
});

test('crafted lines that share their start and differ in length end in seconds, or in "not counted"', (t) => {
  const crafted = Array.from({ length: 600 }, (_, i) => 'a'.repeat(10 + i));
  const repo = repoWith({ 'src/a.ts': 'x\n', 'src/b.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': `${crafted.join('\n')}\nnever shown to anybody\n`, 'src/b.ts': body('line', 2) });
  const start = Date.now();
  const families = { core: ['src/a.ts'], types: ['src/b.ts'] };
  const files = { core: transcript(result(crafted.join('\n'))), types: transcript(result('nothing')) };
  assert.equal(ok(repo, families, files).json.families[0].unseen, 1);
  assert.ok(Date.now() - start < 30_000, `${Date.now() - start} ms`);

  const plan = path.join(scratch, `plan-${counter++}.json`);
  const out = path.join(scratch, `shown-${counter++}.json`);
  writeFileSync(plan, JSON.stringify({ families }));
  const log = t.mock.method(console, 'log', () => {});
  const status = main(['--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--plan', plan, '--transcript', `core=${files.core}`, '--transcript', `types=${files.types}`, '--out', out], 1000);
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).families.map((entry) => entry.unseen), [null, 2]);
  assert.match(log.mock.calls[0].arguments[0], /^core: not counted, the comparison would take too long, 601 added lines assigned$/m);
});

test('only the first 200 characters of a line are compared', () => {
  const long = 'x'.repeat(200);
  const missing = (line, text) => neverShown([line], text, { left: 1e6 }).has(line);
  assert.equal(missing(`${long}yes`, `${long}no`), false);
  assert.equal(missing(`${long}yes`, long.slice(1)), true);
});

// ---- the texts -----------------------------------------------------------------------------

const flat = (text) => text.replace(/\s+/g, ' ');
const READ_IN_FULL = 'Read every assigned file in full before you return a line: the whole file at the head version, or its whole diff when only the changed lines matter to your rules. The output of `grep`, `head` or `tail`, and output that was cut off, do not count as reading. When a command\'s output is cut off, read the rest in parts (`<command> | sed -n \'1,400p\'`, then `\'401,800p\'`, and so on) until you have seen the last line. Files that your list tells you not to read are the only exception.';

test('the contract and the fan-out ask for full reading in the same words, and a Node prompt holds them once', () => {
  const contract = readFileSync(path.join(here, '..', 'references', 'auditor-contract.md'), 'utf8').split('\n```\n')[1];
  const fanOut = readFileSync(path.join(here, '..', 'references', 'fan-out.md'), 'utf8');
  for (const text of [contract, fanOut]) assert.equal(flat(text).split(READ_IN_FULL).length, 2);
  assert.match(fanOut, /write `\(changed; do not read it\)` behind each `pnpm-lock\.yaml` and each image except SVG, and only there: `plan\.json` holds the names alone/);
  const repo = repoWith({ 'package.json': JSON.stringify({ name: 'api', type: 'module', scripts: { start: 'node src/main.ts' } }), 'src/a.ts': 'x\n' });
  commit(repo.dir, { 'src/a.ts': body('line', 2) });
  const out = path.join(scratch, `node-${counter++}`);
  const planned = spawnSync('node', [path.join(here, 'node-packages.mjs'), '--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--out', out], { encoding: 'utf8' });
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(readFileSync(path.join(out, 'prompts', 'core.md'), 'utf8'), /one full reading of a file is enough/);
  const { families } = JSON.parse(readFileSync(path.join(out, 'plan.json'), 'utf8'));
  assert.ok(Object.keys(families).length > 1);
  for (const family of Object.keys(families)) assert.equal(flat(readFileSync(path.join(out, 'prompts', `${family}.md`), 'utf8')).split(READ_IN_FULL).length, 2, family);
  // The plan of the Node script is a plan for this one.
  const done = spawnSync('node', [path.join(here, 'shown-lines.mjs'), '--repo', repo.dir, '--base', repo.base, '--head', 'HEAD', '--plan', path.join(out, 'plan.json'), '--out', path.join(out, 'shown.json')], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /^core: not counted, no transcript, 2 added lines assigned$/m);
});

test('the skill runs the script and passes its numbers to the report', () => {
  const skill = readFileSync(path.join(here, '..', 'SKILL.md'), 'utf8');
  assert.match(skill, /node <skill>\/scripts\/shown-lines\.mjs --repo "\$PWD" --base <base-sha> --head <head-sha>/);
  assert.match(skill, /\[--shown-lines <scratch>\/shown\.json\]/);
  assert.match(skill, /^git -c core\.quotePath=false diff --name-only --diff-filter=d <base>\.\.\.HEAD$/m);
  assert.match(skill, /`git -c core\.quotePath=false diff --name-only --diff-filter=d <base>` lists/);
  assert.match(skill, /leave out the transcript that the message names and run it again, until it names none/);
  assert.match(skill, /only the transcripts of the auditors of this run/);
});
