// node --test kanon/kanon-drift/scripts/rule-changes.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DUTY_FIELDS, IDENTITY_FIELDS, NO_DUTY_FIELDS, readRuleChanges } from './rule-changes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, 'rule-changes.mjs');
// No background git maintenance in the test repositories, see tests/gitconfig.
const gitconfig = path.join(here, '..', '..', '..', 'tests', 'gitconfig');
const env = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_SYSTEM: '/dev/null' };

const scratch = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rule-changes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const newRepo = (t) => {
  const repo = path.join(scratch(t), 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  return repo;
};
const catalog = (file) => `kanon/catalog/${file}`;
// A null value deletes the file; an object is written as JSON.
const commit = (repo, files) => {
  for (const [file, value] of Object.entries(files)) {
    const target = path.join(repo, file);
    if (value === null) {
      rmSync(target);
      continue;
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'c');
  return git(repo, 'rev-parse', 'HEAD');
};
const rule = (id, more = {}) => ({ id, family: 'one', scope: 'laravel', keyword: 'MUST', rule: `Do ${id}.`, status: 'active', ...more });
// A rule as the catalog writes it, with its keyword in bold in the text.
const bold = (id, keyword, text = `A handler **${keyword}** do ${id}.`) => rule(id, { keyword, rule: text });
const family = (name, ...entries) => ({
  family: name,
  title: name,
  intro: [],
  sections: [{ list: 'bullet', intro: [], entries: entries.map((e) => (e.note ? e : { ...e, family: name })) }],
});

const cli = (args) => {
  const r = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  return { code: r.status, stderr: r.stderr };
};
// Runs both outputs into a fresh folder and returns the parsed JSON and the report.
const compare = (t, repo, from, to) => {
  const dir = scratch(t);
  const json = path.join(dir, 'changes.json');
  const report = path.join(dir, 'changes.md');
  const r = cli(['--repo', repo, '--from', from, '--to', to, '--out-json', json, '--out-report', report]);
  assert.equal(r.code, 0, r.stderr);
  const data = readRuleChanges(json);
  return {
    data,
    text: readFileSync(json, 'utf8'),
    report: readFileSync(report, 'utf8'),
    changes: Object.fromEntries(data.changes.map((c) => [c.id, c])),
    noDuty: Object.fromEntries(data.no_duty.map((c) => [c.id, c])),
  };
};
// A run that must fail: exit 2, one line on stderr that matches, and no output written or changed.
const refuses = (t, args, message) => {
  const dir = scratch(t);
  const json = path.join(dir, 'changes.json');
  const report = path.join(dir, 'changes.md');
  writeFileSync(json, 'old json');
  const r = cli([...args, '--out-json', json, '--out-report', report]);
  assert.equal(r.code, 2, r.stderr);
  assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  assert.match(r.stderr, message);
  assert.equal(readFileSync(json, 'utf8'), 'old json');
  assert.deepEqual(readdirSync(dir), ['changes.json']);
};

const COVERAGE = /^- Only rules with an entry in `kanon\/catalog` are compared\. .*`typescript-kanon`, `node-kanon` and `nestjs-kanon`.* is not covered/m;

test('every change kind, with its violations, fields and sides', (t) => {
  const repo = newRepo(t);
  const from = commit(repo, {
    [catalog('one.json')]: family('one',
      rule('A-001', { status: 'candidate' }),
      rule('A-002', { status: 'deprecated' }),
      rule('A-003'),
      rule('A-004'),
      rule('A-005'),
      bold('A-006', 'MUST'),
      bold('A-007', 'MUST NOT'),
      bold('A-008', 'MUST'),
      rule('A-009'),
      rule('A-010'),
      rule('A-011'),
      rule('A-012', { examples: { bad: 'x' } }),
      rule('A-013', { sources: ['x'] }),
      rule('A-014', { checks: [{ tool: 'a', coverage: 'b', status: 'draft' }] }),
      rule('A-015', { status: 'candidate' }),
      rule('A-016', { status: 'candidate' }),
      rule('A-017', { status: 'candidate' }),
      // Active and gone at `to`, beside A-017, a candidate that is gone.
      rule('A-018'),
      bold('A-019', 'MAY'),
      bold('A-022', 'MUST'),
      bold('A-023', 'MUST', 'A handler **MUST** save, and **MUST** log.'),
      bold('A-024', 'MUST', 'A handler **MUST** save, and **MUST** log.'),
      rule('A-025'),
      { note: 'A note.' }),
  });
  const to = commit(repo, {
    [catalog('one.json')]: family('one',
      rule('A-001'),
      rule('A-002'),
      rule('A-003', { status: 'candidate' }),
      rule('A-004', { status: 'deprecated' }),
      { ...bold('A-006', 'SHOULD'), why: 'Because.' },
      bold('A-007', 'SHOULD NOT'),
      bold('A-008', 'MUST NOT'),
      rule('A-009', { rule: 'Do `this` | **that**.', title: 'New title', items: ['one', 'two'], table: ['| a |', '| --- |'] }),
      rule('A-010', { condition: 'Only on Tuesdays.' }),
      rule('A-011', { keyword: 'SHOULD', rule: 'Other.' }),
      rule('A-012', { examples: { bad: 'y' } }),
      rule('A-013', { sources: ['y'] }),
      rule('A-014', { checks: [{ tool: 'a', coverage: 'c', status: 'draft' }] }),
      rule('A-015', { status: 'candidate', rule: 'Reworded.' }),
      rule('A-016', { status: 'deprecated' }),
      bold('A-019', 'MUST'),
      bold('A-022', 'SHOULD', 'A handler **SHOULD** do A-022 twice.'),
      bold('A-023', 'SHOULD', 'A handler **SHOULD** save, and **MUST** log.'),
      bold('A-024', 'SHOULD', 'A handler **SHOULD** save, and **SHOULD** log.'),
      rule('A-025', { keyword: 'SHOULD' }),
      rule('A-020'),
      rule('A-021', { status: 'candidate' }),
      { note: 'Another note.' }),
  });
  const { changes, noDuty, report, data } = compare(t, repo, from, to);
  assert.equal(data.from, from);
  assert.equal(data.to, to);
  assert.deepEqual(data.changes.map((c) => `${c.id} ${c.change} ${c.violations} ${c.fields.join('+')}`), [
    'A-001 switched-on start ',
    'A-002 switched-on start ',
    'A-003 switched-off stop ',
    'A-004 switched-off stop ',
    'A-005 removed stop ',
    'A-006 edited severity keyword+rule',
    'A-007 edited severity keyword+rule',
    'A-008 edited review keyword+rule',
    'A-009 edited review title+rule+items+table',
    'A-010 edited review condition',
    'A-011 edited review keyword+rule',
    'A-018 removed stop ',
    'A-019 edited review keyword+rule',
    'A-020 new start ',
    // Another word moved with the keyword.
    'A-022 edited review keyword+rule',
    // One of two bold keywords moved.
    'A-023 edited review keyword+rule',
    'A-024 edited severity keyword+rule',
    // No bold keyword in the text.
    'A-025 edited severity keyword',
  ]);
  assert.deepEqual(changes['A-006'].other_fields, ['why']);
  assert.deepEqual(changes['A-001'].from, { status: 'candidate', family: 'one', keyword: 'MUST', rule: 'Do A-001.', scope: 'laravel' });
  assert.equal(changes['A-005'].to, null);
  assert.equal(changes['A-020'].from, null);
  assert.deepEqual(changes['A-005'].other_fields, []);
  assert.equal(changes['A-018'].change, 'removed');
  assert.deepEqual(data.no_duty.map((c) => `${c.id} ${c.change} ${c.fields.join('+')}`), [
    'A-012 edited examples',
    'A-013 edited sources',
    'A-014 edited checks',
    'A-015 edited rule',
    'A-016 edited status',
    'A-017 removed ',
    'A-021 added ',
  ]);
  assert.deepEqual(noDuty['A-016'].status, { from: 'candidate', to: 'deprecated' });

  assert.match(report, /^## one$/m);
  assert.match(report, /^### A-006: edited\n\nKeyword: MUST -> SHOULD\.\nChanged: keyword, rule\.$/m);
  assert.match(report, /^> Do `this` \| \*\*that\*\*\.\n>\n> - one\n> - two\n>\n> \| a \|\n> \| --- \|$/m);
  const section = (id) => report.split(`### ${id}:`)[1].split(/^##/m)[0];
  assert.match(report, COVERAGE);
  assert.match(report, /^- `new` and `switched-on`: .*no active catalog entry.*usually upgrade work.*moved from a skill's Markdown into the catalog also shows as `new`/m);
  for (const id of ['A-001', 'A-020']) {
    assert.match(section(id), /no active catalog entry.*usually upgrade work.*moved from a skill's Markdown into the catalog also shows as `new`/);
  }
  assert.doesNotMatch(section('A-020'), /^Old:/m);
  assert.doesNotMatch(section('A-005'), /^New:/m);
  assert.match(section('A-009'), /Old:[\s\S]*New:/);
  assert.match(report, /^- one: Active rules: A-012 \(examples\), A-013 \(sources\), A-014 \(checks\)\. Candidates: 1 added \(A-021\), 1 removed \(A-017\), 1 edited \(A-015\)\. Deprecated: 1 edited \(A-016\)\.$/m);
  assert.doesNotMatch(report, /A note|Another note/);
});

test('applies_to, allowed_in, scope and a field the script does not know are duties', (t) => {
  const repo = newRepo(t);
  const from = commit(repo, { [catalog('one.json')]: family('one', rule('A-001'), rule('A-002'), rule('A-003'), rule('A-004')) });
  const to = commit(repo, {
    [catalog('one.json')]: family('one',
      rule('A-001', { applies_to: ['app/'] }),
      rule('A-002', { allowed_in: ['tests/'] }),
      rule('A-003', { scope: 'symfony' }),
      rule('A-004', { severity: 'high' })),
  });
  const { changes, report } = compare(t, repo, from, to);
  assert.deepEqual(Object.values(changes).map((c) => [c.id, c.violations, c.fields]), [
    ['A-001', 'review', ['applies_to']],
    ['A-002', 'review', ['allowed_in']],
    ['A-003', 'review', ['scope']],
    ['A-004', 'review', ['severity']],
  ]);
  assert.equal(changes['A-004'].to.severity, 'high');
  assert.match(report, /^> severity: high$/m);
});

test('a renamed family file and a split family give no duty change and nothing removed or added', (t) => {
  const repo = newRepo(t);
  const rules = [rule('S-001'), rule('S-002')];
  const from = commit(repo, { [catalog('symfony.json')]: family('symfony', ...rules), [catalog('old.json')]: family('old', rule('O-001')) });
  renameSync(path.join(repo, catalog('old.json')), path.join(repo, catalog('renamed.json')));
  const to = commit(repo, {
    [catalog('renamed.json')]: family('renamed', rule('O-001')),
    [catalog('symfony.json')]: null,
    [catalog('symfony-di.json')]: family('symfony-di', rules[0]),
    [catalog('symfony-testing.json')]: family('symfony-testing', rules[1]),
  });
  const { data } = compare(t, repo, from, to);
  assert.deepEqual(data.changes, []);
  assert.deepEqual(data.no_duty.map((c) => [c.id, c.change, c.fields, c.families]), [
    ['O-001', 'edited', ['family'], ['renamed']],
    ['S-001', 'edited', ['family'], ['symfony-di']],
    ['S-002', 'edited', ['family'], ['symfony-testing']],
  ]);
});

test('families are the names an audit reports: the view, the includers of a shared family, else its own', (t) => {
  const repo = newRepo(t);
  const table = [
    { family: 'sql', shared: true },
    { family: 'pg', include: ['sql'] },
    { family: 'mysql', include: ['sql'] },
    { family: 'core', view: 'language-agnostic' },
  ];
  const from = commit(repo, { [catalog('families.json')]: table, [catalog('sql.json')]: family('sql') });
  const to = commit(repo, {
    [catalog('families.json')]: table,
    [catalog('sql.json')]: family('sql', rule('SQL-001', { scope: 'sql' })),
    [catalog('one.json')]: family('one', rule('A-001', { scope: 'language-agnostic' }), rule('A-002')),
  });
  const { changes, report } = compare(t, repo, from, to);
  assert.deepEqual(changes['SQL-001'].families, ['mysql', 'pg']);
  assert.deepEqual(changes['A-001'].families, ['core']);
  assert.deepEqual(changes['A-002'].families, ['one']);
  assert.deepEqual(report.match(/^## .*$/gm), ['## How to use this', '## core', '## mysql, pg', '## one', '## Changes that change no duty']);
});

test('the same commit twice gives empty lists, the same bytes every run, and ignores the working tree', (t) => {
  const repo = newRepo(t);
  const from = commit(repo, { [catalog('one.json')]: family('one', rule('A-001')) });
  const to = commit(repo, { [catalog('one.json')]: family('one', rule('A-001'), rule('A-002')) });
  const first = compare(t, repo, from, to);
  writeFileSync(path.join(repo, catalog('one.json')), '{ broken');
  writeFileSync(path.join(repo, catalog('untracked.json')), '{ broken');
  const second = compare(t, repo, from.slice(0, 12), 'main');
  assert.equal(second.text, first.text);
  assert.equal(second.report, first.report);
  assert.ok(first.text.endsWith('}\n'));
  const same = compare(t, repo, to, to);
  assert.deepEqual([same.data.changes, same.data.no_duty], [[], []]);
  assert.match(same.report, /^No catalog rule changed its duty between these commits\.$/m);
  // An empty result must still say what was not compared.
  assert.match(same.report, COVERAGE);
});

test('bad commits, a missing catalog, swapped order, a duplicate ID and a broken file exit 2 and write nothing', (t) => {
  const repo = newRepo(t);
  const empty = commit(repo, { 'README.md': 'x' });
  const from = commit(repo, { [catalog('one.json')]: family('one', rule('A-001')) });
  const to = commit(repo, { [catalog('one.json')]: family('one', rule('A-001'), rule('A-002')) });
  const twice = commit(repo, { [catalog('two.json')]: family('two', rule('A-001')) });
  const broken = commit(repo, { [catalog('two.json')]: '{' });
  const shape = commit(repo, { [catalog('two.json')]: { family: 'two' } });
  const at = (a, b) => ['--repo', repo, '--from', a, '--to', b];
  refuses(t, at('1'.repeat(40), to), new RegExp(`no such commit ${'1'.repeat(40)} .*git fetch`));
  refuses(t, at(from, 'nope'), /no such commit nope/);
  refuses(t, at(empty, to), new RegExp(`commit ${empty.slice(0, 12)} has no family file in kanon/catalog`));
  refuses(t, at(to, from), /from and to are swapped/);
  refuses(t, at(from, twice), new RegExp(`commit ${twice.slice(0, 12)}: A-001 is in kanon/catalog/one\\.json and kanon/catalog/two\\.json`));
  refuses(t, at(from, broken), /kanon\/catalog\/two\.json: cannot read as JSON/);
  refuses(t, at(from, shape), /kanon\/catalog\/two\.json: not a family file/);
  refuses(t, at('--all', to), /--from/);
  refuses(t, ['--repo', scratch(t), '--from', from, '--to', to], /not a git repository/);
});

test('bad arguments and outputs exit 2', (t) => {
  const repo = newRepo(t);
  const sha = commit(repo, { [catalog('one.json')]: family('one', rule('A-001')) });
  const base = ['--repo', repo, '--from', sha, '--to', sha];
  const dir = scratch(t);
  const out = path.join(dir, 'out');
  const old = path.join(dir, 'old.json');
  writeFileSync(old, 'old');
  for (const args of [
    base,
    ['--repo', repo, '--to', sha, '--out-json', out],
    [...base, '--out-json', out, '--out-json', out],
    [...base, '--out-json', out, '--nope', 'x'],
    [...base, '--out-json'],
    [...base, '--out-json', out, '--out-report', path.join(dir, '.', 'out')],
    // The second output cannot be written, so the first keeps its old content.
    [...base, '--out-json', old, '--out-report', path.join(dir, 'missing', 'report.md')],
    [...base, '--out-json', old, '--out-report', dir],
  ]) {
    assert.equal(cli(args).code, 2, args.join(' '));
    assert.deepEqual(readdirSync(dir), ['old.json']);
    assert.equal(readFileSync(old, 'utf8'), 'old');
  }
});

test('a shallow clone without the old commit exits 2, says so and writes nothing', (t) => {
  const repo = newRepo(t);
  const from = commit(repo, { [catalog('one.json')]: family('one', rule('A-001')) });
  const to = commit(repo, { [catalog('one.json')]: family('one') });
  const clone = path.join(scratch(t), 'clone');
  // git ignores --depth for a plain path.
  git(repo, 'clone', '-q', '--depth', '1', pathToFileURL(repo).href, clone);
  refuses(t, ['--repo', clone, '--from', from, '--to', to], /shallow clone.*older than the clone.*fetch --unshallow/);
  assert.equal(existsSync(path.join(clone, '.git', 'shallow')), true);
});

test('readRuleChanges names the file and the problem', (t) => {
  const file = path.join(scratch(t), 'changes.json');
  const good = { format: 'kanon-rule-changes/1', from: 'a'.repeat(40), to: 'b'.repeat(40), changes: [], no_duty: [] };
  const entry = { id: 'A-001', change: 'new', violations: 'start', families: ['one'], fields: [], other_fields: [], from: null, to: { keyword: 'MUST' } };
  const read = (value) => {
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return () => readRuleChanges(file);
  };
  assert.deepEqual(read({ ...good, changes: [entry] })().changes, [entry]);
  for (const [value, problem] of [
    ['{', /cannot read as JSON/],
    ['null', /not a rule changes file/],
    [{ ...good, format: 'x' }, /format/],
    [{ ...good, from: 'abc' }, /from must be/],
    [{ ...good, changes: {} }, /changes must be a list/],
    [{ ...good, changes: [null] }, /has no id/],
    [{ ...good, changes: [{ ...entry, change: 'x' }] }, /unknown change/],
    [{ ...good, changes: [{ ...entry, fields: 'rule' }] }, /fields must be/],
    [{ ...good, changes: [{ ...entry, to: null }] }, /both null/],
    [{ ...good, changes: [entry, entry] }, /listed twice/],
    [{ ...good, no_duty: [{ id: 'A-002', change: 'added', families: ['one'], fields: [] }] }, /bad status/],
  ]) {
    assert.throws(read(value), (error) => error.message.startsWith(`${file}: `) && problem.test(error.message), String(problem));
  }
});

test('every property of an entry in schema.json is in one of the field lists', () => {
  const schema = JSON.parse(readFileSync(path.join(here, '..', '..', 'catalog', 'schema.json'), 'utf8'));
  const listed = [...IDENTITY_FIELDS, ...DUTY_FIELDS, ...NO_DUTY_FIELDS];
  assert.deepEqual(Object.keys(schema.$defs.entry.properties).sort(), [...listed].sort());
});
