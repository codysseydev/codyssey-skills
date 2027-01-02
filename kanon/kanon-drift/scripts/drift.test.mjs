// node --test kanon/kanon-drift/scripts/drift.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const script = path.join(here, 'drift.mjs');
const FIXTURES = 'kanon/scripts/fixtures/drift';
const PREVIOUS = `${FIXTURES}/previous.json`;
const CURRENT = `${FIXTURES}/current.json`;
const read = (p) => JSON.parse(readFileSync(path.join(repoRoot, p), 'utf8'));

// Runs the script with the repo root as the working directory, so the paths in the report are the ones given here.
const drift = (args) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: repoRoot, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const labels = ['--previous-label', '2026-10', '--current-label', '2026-11'];
const scratch = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-drift-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const writeJson = (dir, name, value) => {
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  return file;
};
const rows = (report, heading) => {
  const section = report.split(`### ${heading}`)[1].split('###')[0];
  return section.split('\n').filter((l) => l.startsWith('| ')).slice(2).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
};

test('AC1: the fixture pair gives exactly expected.md, and both tables add up to the same totals', (t) => {
  const out = path.join(scratch(t), 'report.md');
  const r = drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const report = readFileSync(out, 'utf8');
  assert.equal(report, readFileSync(path.join(repoRoot, FIXTURES, 'expected.md'), 'utf8'));

  const byRule = rows(report, 'By rule').map((c) => c.slice(3).map(Number));
  const byModule = rows(report, 'By module').map((c) => c.slice(1).map(Number));
  const total = (table) => table.reduce((acc, row) => row.map((n, i) => (acc[i] ?? 0) + n), []);
  assert.deepEqual(total(byRule), total(byModule));
});

test('AC1: the report is byte-stable and does not touch the inputs', (t) => {
  const dir = scratch(t);
  const before = [PREVIOUS, CURRENT].map((p) => readFileSync(path.join(repoRoot, p), 'utf8'));
  const a = path.join(dir, 'a.md');
  const b = path.join(dir, 'b.md');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', a]).code, 0);
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', b]).code, 0);
  assert.equal(readFileSync(a, 'utf8'), readFileSync(b, 'utf8'));
  assert.deepEqual([PREVIOUS, CURRENT].map((p) => readFileSync(path.join(repoRoot, p), 'utf8')), before);
});

test('labels default to the base name of each file', (t) => {
  const out = path.join(scratch(t), 'report.md');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, '--out', out]).code, 0);
  assert.match(readFileSync(out, 'utf8'), /^## Kanon drift - previous\.json to current\.json$/m);
});

test('a rule that moved line stays still open, and a suggestion or dropped entry is not counted', (t) => {
  const out = path.join(scratch(t), 'report.md');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', out]).code, 0);
  const report = readFileSync(out, 'utf8');
  const rule = Object.fromEntries(rows(report, 'By rule').map((c) => [c[0], c]));
  assert.deepEqual(rule['PERS-004'].slice(3), ['2', '2', '0', '0', '2']);
  assert.equal(rule['PERS-003'], undefined);
  assert.match(report, /^Suggestions, not counted: 0 in 2026-10, 1 in 2026-11\.$/m);
});

test('AC2: a file that fails the schema exits 2, names that file and writes no report', (t) => {
  const dir = scratch(t);
  const bad = writeJson(dir, 'bad.json', { run: {}, findings: [] });
  for (const [previous, current] of [[bad, CURRENT], [PREVIOUS, bad]]) {
    const out = path.join(dir, 'report.md');
    const r = drift(['--previous', previous, '--current', current, '--out', out]);
    assert.equal(r.code, 2);
    assert.ok(r.stderr.includes(`${bad}:`), r.stderr);
    assert.equal(existsSync(out), false);
  }
  const notJson = path.join(dir, 'broken.json');
  writeFileSync(notJson, '{');
  const r = drift(['--previous', notJson, '--current', CURRENT, '--out', path.join(dir, 'report.md')]);
  assert.equal(r.code, 2);
  assert.ok(r.stderr.includes(notJson));
});

test('AC2: a failed run leaves an existing --out file exactly as it was', (t) => {
  const dir = scratch(t);
  const bad = writeJson(dir, 'bad.json', { nope: true });
  const symfony = read(CURRENT);
  symfony.run.framework = 'symfony';
  const mismatch = writeJson(dir, 'symfony.json', symfony);
  const out = path.join(dir, 'report.md');
  for (const [previous, current] of [[bad, CURRENT], [path.join(dir, 'missing.json'), CURRENT], [PREVIOUS, mismatch]]) {
    writeFileSync(out, 'old report');
    assert.equal(drift(['--previous', previous, '--current', current, '--out', out]).code, 2);
    assert.equal(readFileSync(out, 'utf8'), 'old report');
  }
});

test('a successful run replaces --out and leaves no temp file in its folder', (t) => {
  const dir = scratch(t);
  const out = path.join(dir, 'report.md');
  writeFileSync(out, 'old report');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', out]).code, 0);
  assert.equal(readFileSync(out, 'utf8'), readFileSync(path.join(repoRoot, FIXTURES, 'expected.md'), 'utf8'));
  assert.deepEqual(readdirSync(dir), ['report.md']);
});

test('--out that is a hard link to an input exits 2 and leaves the input as it was', (t) => {
  const dir = scratch(t);
  const input = writeJson(dir, 'findings.json', read(PREVIOUS));
  const link = path.join(dir, 'link.md');
  linkSync(input, link);
  const before = readFileSync(input, 'utf8');
  const r = drift(['--previous', input, '--current', CURRENT, '--out', link]);
  assert.equal(r.code, 2, r.stderr);
  assert.equal(readFileSync(input, 'utf8'), before);
});

test('--out that is a case variant of an input exits 2 and leaves the input as it was', (t) => {
  const dir = scratch(t);
  const input = writeJson(dir, 'findings.json', read(PREVIOUS));
  if (!existsSync(path.join(dir, 'FINDINGS.JSON'))) return t.skip('the filesystem is case-sensitive');
  const before = readFileSync(input, 'utf8');
  const r = drift(['--previous', input, '--current', CURRENT, '--out', path.join(dir, 'FINDINGS.JSON')]);
  assert.equal(r.code, 2, r.stderr);
  assert.equal(readFileSync(input, 'utf8'), before);
});

test('AC3: a rule in only one month is all new or all fixed', (t) => {
  const dir = scratch(t);
  const previous = read(PREVIOUS);
  const current = read(CURRENT);
  previous.findings = previous.findings.filter((f) => f.id === 'PERS-001');
  current.findings = current.findings.filter((f) => f.id === 'TEST-003');
  const out = path.join(dir, 'report.md');
  const r = drift(['--previous', writeJson(dir, 'p.json', previous), '--current', writeJson(dir, 'c.json', current), ...labels, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const report = readFileSync(out, 'utf8');
  const rule = Object.fromEntries(rows(report, 'By rule').map((c) => [c[0], c]));
  assert.deepEqual(rule['PERS-001'].slice(3), ['1', '0', '0', '1', '0']);
  assert.deepEqual(rule['TEST-003'].slice(3), ['0', '2', '2', '0', '0']);
  assert.match(report, /^\*\*Totals:\*\* 2 new, 1 fixed, 0 still open \(2026-10: 1, 2026-11: 2\)\.$/m);
});

test('a rule that goes up in one module and down in another shows new and fixed in both tables', (t) => {
  const out = path.join(scratch(t), 'report.md');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', out]).code, 0);
  const report = readFileSync(out, 'utf8');
  const rule = Object.fromEntries(rows(report, 'By rule').map((c) => [c[0], c]));
  assert.deepEqual(rule['AUTH-003'].slice(3), ['2', '3', '2', '1', '1']);
  const module = Object.fromEntries(rows(report, 'By module').map((c) => [c[0], c]));
  assert.deepEqual(module.Orders.slice(1), ['2', '3', '2', '1', '1']);
  assert.deepEqual(module['(no module)'].slice(1), ['2', '2', '2', '2', '0']);
});

test('a framework mismatch exits 2 and names both frameworks', (t) => {
  const dir = scratch(t);
  const symfony = read(CURRENT);
  symfony.run.framework = 'symfony';
  const out = path.join(dir, 'report.md');
  const r = drift(['--previous', PREVIOUS, '--current', writeJson(dir, 'c.json', symfony), '--out', out]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /laravel/);
  assert.match(r.stderr, /symfony/);
  assert.equal(existsSync(out), false);
});

test('php: two php runs compare cleanly, php against laravel exits 2 and names both frameworks', (t) => {
  const dir = scratch(t);
  const php = (file) => {
    const run = read(file);
    run.run.framework = 'php';
    return run;
  };
  const out = path.join(dir, 'report.md');
  const ok = drift(['--previous', writeJson(dir, 'p.json', php(PREVIOUS)), '--current', writeJson(dir, 'c.json', php(CURRENT)), '--out', out]);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(existsSync(out), true);
  const bad = path.join(dir, 'bad.md');
  const r = drift(['--previous', PREVIOUS, '--current', writeJson(dir, 'php.json', php(CURRENT)), '--out', bad]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /laravel/);
  assert.match(r.stderr, /php/);
  assert.equal(existsSync(bad), false);
});

test('nextjs: two nextjs runs compare cleanly, nextjs against laravel or php exits 2 and names both frameworks', (t) => {
  const dir = scratch(t);
  const nextjs = (file) => {
    const run = read(file);
    run.run.framework = 'nextjs';
    return run;
  };
  const out = path.join(dir, 'report.md');
  const ok = drift(['--previous', writeJson(dir, 'p.json', nextjs(PREVIOUS)), '--current', writeJson(dir, 'c.json', nextjs(CURRENT)), ...labels, '--out', out]);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(readFileSync(out, 'utf8'), /framework nextjs/);
  const current = writeJson(dir, 'next-current.json', nextjs(CURRENT));
  for (const other of ['laravel', 'php']) {
    const previous = read(PREVIOUS);
    previous.run.framework = other;
    const bad = path.join(dir, `${other}.md`);
    const r = drift(['--previous', writeJson(dir, `${other}.json`, previous), '--current', current, '--out', bad]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, new RegExp(other));
    assert.match(r.stderr, /nextjs/);
    assert.equal(existsSync(bad), false);
  }
});

test('a mode or family difference warns and still counts; equal runs print no warning', (t) => {
  const dir = scratch(t);
  const same = read(PREVIOUS);
  const out = path.join(dir, 'report.md');
  assert.equal(drift(['--previous', PREVIOUS, '--current', writeJson(dir, 'same.json', same), ...labels, '--out', out]).code, 0);
  const quiet = readFileSync(out, 'utf8');
  assert.doesNotMatch(quiet, /^Warning:/m);
  assert.match(quiet, /^\*\*Totals:\*\* 0 new, 0 fixed, 11 still open /m);

  const family = read(PREVIOUS);
  family.run.families_audited = ['authorization'];
  assert.equal(drift(['--previous', PREVIOUS, '--current', writeJson(dir, 'family.json', family), ...labels, '--out', out]).code, 0);
  const report = readFileSync(out, 'utf8');
  assert.match(report, /^Warning: family architecture was audited in 2026-10 only\.$/m);
  assert.match(report, /^Warning: family persistence was audited in 2026-10 only\.$/m);
  assert.doesNotMatch(report, /^Warning: mode differs/m);
  assert.match(report, /architecture \(audited in 2026-10 only\)/);
  assert.match(report, /^\*\*Totals:\*\* 0 new, 0 fixed, 11 still open /m);
});

test('an empty table prints None. instead of the table', (t) => {
  const dir = scratch(t);
  const empty = read(PREVIOUS);
  empty.findings = [];
  const file = writeJson(dir, 'empty.json', empty);
  const out = path.join(dir, 'report.md');
  assert.equal(drift(['--previous', file, '--current', file, ...labels, '--out', out]).code, 0);
  const report = readFileSync(out, 'utf8');
  assert.match(report, /### By rule\n\nNone\.\n/);
  assert.match(report, /### By module\n\nNone\.\n/);
  assert.match(report, /^\*\*Totals:\*\* 0 new, 0 fixed, 0 still open \(2026-10: 0, 2026-11: 0\)\.$/m);
});

test('AC5: bad arguments, a missing file and --out equal to an input exit 2 and write nothing', (t) => {
  const dir = scratch(t);
  const out = path.join(dir, 'report.md');
  const cases = [
    [],
    ['--previous', PREVIOUS, '--out', out],
    ['--previous', PREVIOUS, '--current', CURRENT],
    ['--previous', PREVIOUS, '--current', CURRENT, '--out', out, '--bogus', 'x'],
    ['--previous', PREVIOUS, '--previous', PREVIOUS, '--current', CURRENT, '--out', out],
    ['--previous', PREVIOUS, '--current', '--out', out],
    ['--previous', path.join(dir, 'missing.json'), '--current', CURRENT, '--out', out],
  ];
  for (const args of cases) {
    const r = drift(args);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.equal(existsSync(out), false);
  }
});

test('AC5: --out equal to an input path exits 2 and leaves the input as it was', (t) => {
  const dir = scratch(t);
  const file = writeJson(dir, 'findings.json', read(PREVIOUS));
  const before = readFileSync(file, 'utf8');
  for (const args of [
    ['--previous', file, '--current', CURRENT, '--out', file],
    ['--previous', PREVIOUS, '--current', file, '--out', file],
    ['--previous', file, '--current', CURRENT, '--out', path.join(dir, '.', 'findings.json')],
  ]) {
    const r = drift(args);
    assert.equal(r.code, 2, r.stderr);
    assert.equal(readFileSync(file, 'utf8'), before);
  }
});

test('family and keyword come from the current month when both months have the rule', (t) => {
  const dir = scratch(t);
  const previous = read(PREVIOUS);
  const current = read(PREVIOUS);
  previous.findings = previous.findings.filter((f) => f.id === 'PERS-004');
  current.findings = previous.findings.map((f) => ({ ...f, family: 'persistence-renamed', keyword: 'SHOULD' }));
  const out = path.join(dir, 'report.md');
  const r = drift(['--previous', writeJson(dir, 'p.json', previous), '--current', writeJson(dir, 'c.json', current), ...labels, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const row = rows(readFileSync(out, 'utf8'), 'By rule').find((c) => c[0] === 'PERS-004');
  assert.equal(row[1], 'persistence-renamed');
  assert.equal(row[2], 'SHOULD');
});

test('an empty label or one with a line break exits 2, names the flag and writes nothing', (t) => {
  const out = path.join(scratch(t), 'report.md');
  for (const flag of ['--previous-label', '--current-label']) {
    for (const label of ['', 'a\nb', 'a\rb']) {
      const args = ['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--out', out];
      args[args.indexOf(flag) + 1] = label;
      const r = drift(args);
      assert.equal(r.code, 2, `${flag} ${JSON.stringify(label)}`);
      assert.ok(r.stderr.includes(flag), r.stderr);
      assert.equal(existsSync(out), false);
    }
  }
});

test('a pipe in a label, rule family or module is escaped in every table cell', (t) => {
  const dir = scratch(t);
  const previous = read(PREVIOUS);
  const current = read(PREVIOUS);
  previous.findings = previous.findings.filter((f) => f.id === 'PERS-004');
  current.findings = previous.findings.map((f) => ({ ...f, family: 'per|sist', module: 'Bil|ling' }));
  const out = path.join(dir, 'report.md');
  const r = drift(['--previous', writeJson(dir, 'p.json', previous), '--current', writeJson(dir, 'c.json', current), '--previous-label', 'a|b', '--current-label', 'c|d', '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const report = readFileSync(out, 'utf8');
  assert.match(report, /^\| Rule \| Family \| Keyword \| a\\\|b \| c\\\|d \| New \| Fixed \| Still open \|$/m);
  assert.match(report, /^\| PERS-004 \| per\\\|sist \| MUST \| 2 \| 2 \| 2 \| 2 \| 0 \|$/m);
  assert.match(report, /^\| Module \| a\\\|b \| c\\\|d \| New \| Fixed \| Still open \|$/m);
  assert.match(report, /^\| Bil\\\|ling \| 0 \| 2 \| 2 \| 0 \| 0 \|$/m);
});

test('equal labels exit 2 and ask for --previous-label and --current-label', (t) => {
  const dir = scratch(t);
  const other = path.join(dir, 'sub');
  mkdirSync(other);
  const same = writeJson(other, 'previous.json', read(PREVIOUS));
  const out = path.join(dir, 'report.md');
  for (const args of [
    ['--previous', PREVIOUS, '--current', same, '--out', out],
    ['--previous', PREVIOUS, '--current', CURRENT, '--previous-label', 'x', '--current-label', 'x', '--out', out],
  ]) {
    const r = drift(args);
    assert.equal(r.code, 2, r.stderr);
    assert.ok(r.stderr.includes('--previous-label') && r.stderr.includes('--current-label'), r.stderr);
    assert.equal(existsSync(out), false);
  }
});

test('a module named "(no module)" stays a separate row from the null module', (t) => {
  const dir = scratch(t);
  const previous = read(PREVIOUS);
  const current = read(PREVIOUS);
  previous.findings = [];
  const base = read(PREVIOUS).findings.find((f) => f.id === 'AUTH-002');
  current.findings = [
    { ...base, file: 'bootstrap/app.php', module: null },
    { ...base, module: '(no module)' },
    { ...base, line: 99, module: '(no module)' },
  ];
  const out = path.join(dir, 'report.md');
  const r = drift(['--previous', writeJson(dir, 'p.json', previous), '--current', writeJson(dir, 'c.json', current), ...labels, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const modules = rows(readFileSync(out, 'utf8'), 'By module');
  assert.deepEqual(modules.map((c) => c.slice(1)), [['0', '2', '2', '0', '0'], ['0', '1', '1', '0', '0']]);
  assert.deepEqual(modules.map((c) => c[0]), ['(no module)', '(no module)']);
});

// PERS-001 and AUTH-003 changed; the rest of the entries change no duty. GONE-001 has no finding in either run.
const ruleChanges = () => {
  const changed = (id, more) => ({
    id, change: 'edited', violations: 'review', families: ['x'], fields: [], other_fields: [], from: { keyword: 'MUST' }, to: { keyword: 'MUST' }, ...more,
  });
  const noDuty = (id, field) => ({ id, change: 'edited', families: ['x'], status: { from: 'active', to: 'active' }, fields: [field] });
  return {
    format: 'kanon-rule-changes/1',
    from: 'a'.repeat(40),
    to: 'b'.repeat(40),
    changes: [
      changed('AUTH-003', { fields: ['keyword', 'rule'], to: { keyword: 'SHOULD' } }),
      changed('GONE-001', { change: 'new', violations: 'start', from: null }),
      changed('PERS-001', { change: 'switched-on', violations: 'start' }),
    ],
    no_duty: [noDuty('ARCH-004', 'why'), noDuty('AUTH-002', 'duplicate_of'), noDuty('PERS-004', 'detect'), noDuty('TEST-003', 'checks')],
  };
};

test('--rule-changes takes the changed rules out of the counts and lists them apart', (t) => {
  const dir = scratch(t);
  const file = writeJson(dir, 'changes.json', ruleChanges());
  const out = path.join(dir, 'report.md');
  const r = drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--rule-changes', file, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const report = readFileSync(out, 'utf8');
  assert.ok(report.includes(`\nRule changes: Kanon aaaaaaaaaaaa to bbbbbbbbbbbb (\`${file}\`).\n`), report);
  assert.match(report, /^\*\*Totals:\*\* 2 new, 4 fixed, 4 still open \(2026-10: 8, 2026-11: 6\)\.$/m);
  assert.match(report, /^\*\*Changed rules, not counted as drift:\*\* 3 in 2026-10, 3 in 2026-11, under 2 rules\.$/m);
  assert.deepEqual(rows(report, 'Rules that changed'), [
    ['AUTH-003', 'authorization', 'MUST -> SHOULD', 'edited: keyword, rule', '2', '3'],
    ['PERS-001', 'persistence', 'MUST', 'switched-on', '1', '0'],
  ]);
  assert.deepEqual(rows(report, 'By rule').map((c) => c[0]), ['TEST-003', 'ARCH-004', 'AUTH-002', 'PERS-004']);
  const total = (table) => table.reduce((acc, row) => row.map((n, i) => (acc[i] ?? 0) + Number(n)), []);
  assert.deepEqual(total(rows(report, 'By rule').map((c) => c.slice(3))), total(rows(report, 'By module').map((c) => c.slice(1))));
  assert.match(report, /^A real new violation of one of these rules is in this table too, so read its findings\.$/m);
  // Only a rule whose count moved and whose detect, checks or duplicate_of changed gets a warning.
  assert.deepEqual(report.match(/^Warning: what the audit .*$/gm), [
    'Warning: what the audit looks for under AUTH-002 changed (duplicate_of), so its count may have moved without a change in the code.',
    'Warning: what the audit looks for under TEST-003 changed (checks), so its count may have moved without a change in the code.',
  ]);
});

test('--rule-changes with no changed rule in either run prints None.', (t) => {
  const dir = scratch(t);
  const file = writeJson(dir, 'changes.json', { ...ruleChanges(), changes: [], no_duty: [] });
  const out = path.join(dir, 'report.md');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, ...labels, '--rule-changes', file, '--out', out]).code, 0);
  const report = readFileSync(out, 'utf8');
  assert.match(report, /^\*\*Changed rules, not counted as drift:\*\* 0 in 2026-10, 0 in 2026-11, under 0 rules\.$/m);
  assert.match(report, /### Rules that changed\n\nNone\.\n$/);
});

test('a bad --rule-changes file, or --out on it, exits 2 and writes nothing', (t) => {
  const dir = scratch(t);
  const out = path.join(dir, 'report.md');
  writeFileSync(out, 'old report');
  const bad = writeJson(dir, 'bad.json', { ...ruleChanges(), format: 'x' });
  for (const file of [bad, path.join(dir, 'missing.json')]) {
    const r = drift(['--previous', PREVIOUS, '--current', CURRENT, '--rule-changes', file, '--out', out]);
    assert.equal(r.code, 2, r.stderr);
    assert.ok(r.stderr.includes(file), r.stderr);
    assert.equal(readFileSync(out, 'utf8'), 'old report');
  }
  const good = writeJson(dir, 'changes.json', ruleChanges());
  const before = readFileSync(good, 'utf8');
  assert.equal(drift(['--previous', PREVIOUS, '--current', CURRENT, '--rule-changes', good, '--out', good]).code, 2);
  assert.equal(readFileSync(good, 'utf8'), before);
});
