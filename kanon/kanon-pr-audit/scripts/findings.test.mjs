// node --test kanon/kanon-pr-audit/scripts/findings.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate as catalogValidate } from '../../scripts/catalog.mjs';
import {
  FRAMEWORK_FAMILIES,
  SCHEMA_PATH,
  buildFindings,
  main,
  moduleOf,
  parseKanonYml,
  parseRules,
  readAuditorLines,
  renderReport,
  severityOf,
  validate,
  validateFindingsFile,
} from './findings.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const fixtures = path.join(repoRoot, 'kanon', 'scripts', 'fixtures', 'audit');
const laravelRefs = path.join(repoRoot, 'kanon', 'laravel-kanon', 'references');
const symfonyRefs = path.join(repoRoot, 'kanon', 'symfony-kanon', 'references');
const fixture = (name) => readFileSync(path.join(fixtures, name), 'utf8');
const schema = () => JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));

const rules = parseRules([laravelRefs, symfonyRefs]);
const lines = readAuditorLines(fixture('auditor-output.jsonl'), 'auditor-output.jsonl');
const run = (yml, framework = 'laravel', input = lines) => {
  const overlay = yml === null ? null : parseKanonYml(yml);
  return {
    overlay,
    result: buildFindings({ framework, rules, overlay, lines: input, base: 'abc123', head: 'def456', modeSource: 'test' }),
  };
};

test('AC1: ORCH-008 with a change entry is a finding in canon-first, a suggestion in project-first', () => {
  const canon = run(fixture('canon-first.kanon.yml')).result;
  assert.equal(canon.run.mode, 'canon-first');
  assert.equal(canon.findings.length, 1);
  assert.equal(canon.findings[0].kind, 'finding');
  assert.equal(canon.findings[0].overlay, 'change');
  assert.equal(canon.findings[0].severity, 'high');
  assert.equal(canon.findings[0].module, 'Billing');

  const project = run(fixture('project-first.kanon.yml')).result;
  assert.equal(project.run.mode, 'project-first');
  assert.equal(project.findings[0].kind, 'suggestion');
  assert.equal(project.findings[0].overlay, 'change');
  const report = renderReport(project, parseKanonYml(fixture('project-first.kanon.yml')));
  assert.match(report, /### Suggestions \(project rule wins\)/);
  assert.match(report, /\*\*Verdict:\*\* canon-compliant, 1 suggestion/);
  assert.doesNotMatch(report, /### High/);
});

test('AC1: an off entry is a suggestion in project-first, an adopt entry stays a finding', () => {
  const off = "mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - CLAUDE.md:1\n";
  assert.equal(run(off).result.findings[0].kind, 'suggestion');
  const adopt = "mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: adopt\n    evidence:\n      - CLAUDE.md:1\n";
  const f = run(adopt).result.findings[0];
  assert.equal(f.kind, 'finding');
  assert.equal(f.overlay, 'adopt');
});

test('AC2: no kanon.yml is canon-first and the header says canon-first and default', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = { json: path.join(dir, 'findings.json'), md: path.join(dir, 'report.md') };
  const code = main([
    '--framework', 'laravel', '--references', laravelRefs, '--base', 'abc123', '--head', 'def456',
    '--input', path.join(fixtures, 'auditor-output.jsonl'), '--out-json', out.json, '--out-report', out.md,
  ]);
  assert.equal(code, 0);
  const result = JSON.parse(readFileSync(out.json, 'utf8'));
  assert.equal(result.run.mode, 'canon-first');
  assert.equal(result.run.mode_source, 'default: no .ai/kanon.yml at abc123');
  assert.equal(result.findings[0].kind, 'finding');
  assert.equal(result.findings[0].overlay, null);
  const report = readFileSync(out.md, 'utf8');
  assert.match(report, /^## Kanon audit - abc123\.\.\.def456$/m);
  assert.match(report, /Mode: canon-first \(default: no \.ai\/kanon\.yml at abc123\)\./);
  assert.match(report, /\*\*Verdict:\*\* 1 finding \(1 high \/ 0 med \/ 0 low\)/);
});

test('a kanon.yml with no mode key is canon-first and the source says so', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const yml = path.join(dir, 'kanon.yml');
  writeFileSync(yml, "overlay:\n  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - CLAUDE.md:1\n");
  const out = path.join(dir, 'findings.json');
  const code = main([
    '--framework', 'laravel', '--references', laravelRefs, '--kanon-yml', yml, '--base', 'b', '--head', 'h',
    '--input', path.join(fixtures, 'auditor-output.jsonl'), '--out-json', out, '--out-report', path.join(dir, 'r.md'),
  ]);
  assert.equal(code, 0);
  const result = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(result.run.mode, 'canon-first');
  assert.match(result.run.mode_source, /no mode key/);
  assert.equal(result.findings[0].kind, 'finding');
});

test('AC3: the output validates against the schema, with both validators', () => {
  for (const name of ['canon-first.kanon.yml', 'project-first.kanon.yml']) {
    const { result } = run(fixture(name));
    assert.deepEqual(validate(schema(), result), []);
    assert.deepEqual(catalogValidate(schema(), result), []);
  }
  const withDrops = run(null, 'laravel', [
    ...lines,
    { id: 'ZZZ-999', file: 'app/X.php', line: 1, why: 'w', fix: 'f' },
  ]).result;
  assert.deepEqual(validate(schema(), withDrops), []);
  assert.deepEqual(catalogValidate(schema(), withDrops), []);
});

test('AC3: the schema stays inside the validator subset and rejects bad data', () => {
  assert.deepEqual(catalogValidate(schema(), { run: {}, findings: [], dropped: [] }).length > 0, true);
  const { result } = run(null);
  const bad = structuredClone(result);
  bad.findings[0].severity = 'critical';
  bad.findings[0].extra = true;
  delete bad.findings[0].fix;
  const a = validate(schema(), bad).map((e) => e.message).sort();
  const b = catalogValidate(schema(), bad).map((e) => e.message).sort();
  assert.deepEqual(a, b);
  assert.ok(a.some((m) => m.includes('severity') || m.includes('"critical"')));
  assert.ok(a.some((m) => m.includes('unknown property "extra"')));
  assert.ok(a.some((m) => m.includes('missing required property "fix"')));
});

test('AC3: a malformed findings file fails with a message naming the file', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const broken = path.join(dir, 'broken.json');
  writeFileSync(broken, '{ not json');
  const errors = validateFindingsFile(broken);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].startsWith(broken));

  const wrong = path.join(dir, 'wrong.json');
  writeFileSync(wrong, JSON.stringify({ run: { mode: 'sideways' }, findings: [] }));
  const wrongErrors = validateFindingsFile(wrong);
  assert.ok(wrongErrors.length > 0);
  assert.ok(wrongErrors.every((e) => e.startsWith(wrong)));

  const good = path.join(dir, 'good.json');
  writeFileSync(good, JSON.stringify(run(null).result));
  assert.deepEqual(validateFindingsFile(good), []);
});

test('a malformed auditor line is an error naming the input file and line, exit 2', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'auditor.jsonl');
  writeFileSync(input, `${fixture('auditor-output.jsonl')}{"id":"ORCH-008",\n`);
  assert.throws(() => readAuditorLines(readFileSync(input, 'utf8'), input), (e) => e.message.startsWith(`${input} line 2:`));
  const quiet = console.error;
  console.error = () => {};
  try {
    const code = main([
      '--framework', 'laravel', '--references', laravelRefs, '--base', 'b', '--head', 'h',
      '--input', input, '--out-json', path.join(dir, 'f.json'), '--out-report', path.join(dir, 'r.md'),
    ]);
    assert.equal(code, 2);
  } finally {
    console.error = quiet;
  }
  assert.throws(() => readAuditorLines('{"id":"ORCH-008","file":"a","line":"3","why":"w","fix":"f"}\n', 'x.jsonl'), /x\.jsonl line 1: "line"/);
});

test('parity: every active catalog entry parses to the catalog keyword and family', () => {
  const dir = path.join(repoRoot, 'kanon', 'catalog');
  const all = parseRules([laravelRefs, symfonyRefs]);
  let checked = 0;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'schema.json' && n !== 'families.json')) {
    const catalog = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    for (const section of catalog.sections) {
      for (const entry of section.entries) {
        if (typeof entry !== 'object' || !('id' in entry) || entry.status !== 'active') continue;
        const parsed = all.get(entry.id);
        assert.ok(parsed, `${entry.id} is missing from the references`);
        assert.equal(parsed.keyword, entry.keyword, `${entry.id} keyword`);
        assert.equal(parsed.family, entry.family, `${entry.id} family`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 100, `checked ${checked} entries`);
});

test('framework family sets cover the catalog families exactly', () => {
  const families = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/families.json'), 'utf8')).map((f) => f.family);
  assert.equal(FRAMEWORK_FAMILIES.laravel.length, 13);
  assert.deepEqual([...new Set([...FRAMEWORK_FAMILIES.laravel, ...FRAMEWORK_FAMILIES.symfony])].sort(), [...families].sort());
});

test('kanon.yml subset: the overlay.md example parses', () => {
  const md = readFileSync(path.join(repoRoot, 'kanon/standards-discovery/references/overlay.md'), 'utf8');
  const yml = /```yaml\n([\s\S]*?)```/.exec(md)[1];
  const parsed = parseKanonYml(yml);
  assert.equal(parsed.mode, 'project-first');
  assert.deepEqual(parsed.overlay.map((e) => [e.id, e.effect]), [['ORCH-011', 'adopt'], ['ORCH-008', 'off'], ['TEST-003', 'change']]);
  assert.equal(parsed.overlay[2].rule, '.ai/rules/project/testing.md');
  assert.deepEqual(parsed.overlay[0].evidence, ['.php-cs-fixer.dist.php:9']);
});

test('kanon.yml subset: quoting, comments and refusals name the line', () => {
  const quoted = parseKanonYml("# c\nmode: project-first\noverlay:\n  - id: \"ORCH-008\"\n    effect: 'change'\n    rule: '.ai/rules/project/a b.md'\n    evidence:\n      - 'it''s.md:1'\n");
  assert.equal(quoted.overlay[0].rule, '.ai/rules/project/a b.md');
  assert.equal(quoted.overlay[0].evidence[0], "it's.md:1");
  assert.throws(() => parseKanonYml('mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: off\n'), /line 4: quote "off"/);
  assert.throws(() => parseKanonYml('mode: project-first\n\toverlay:\n'), /line 2: tabs/);
  assert.throws(() => parseKanonYml('mode: project-first\nmode: canon-first\n'), /line 2: mode appears twice/);
  assert.throws(() => parseKanonYml('mode: sideways\n'), /line 1: mode must be/);
  assert.throws(() => parseKanonYml('mode: project-first\nflow: [a, b]\n'), /line 2: not in the supported/);
  assert.throws(() => parseKanonYml('mode: project-first\noverlay:\n  - id: ORCH-008\n    nope: x\n'), /line 4: unknown key "nope"/);
});

test('drops: unknown ID, and a Laravel-only family in a Symfony run', () => {
  const input = [
    { id: 'ZZZ-999', file: 'src/A.php', line: 1, why: 'w', fix: 'f' },
    { id: 'ORCH-008', file: 'src/A.php', line: 2, why: 'w', fix: 'f' },
    { id: 'SYM-001', file: 'src/A.php', line: 3, why: 'w', fix: 'f' },
    { id: 'PHP-001', file: 'src/A.php', line: 4, why: 'w', fix: 'f' },
  ];
  const { result } = run(null, 'symfony', input);
  assert.deepEqual(result.findings.map((f) => f.id), ['SYM-001', 'PHP-001']);
  assert.equal(result.dropped.length, 2);
  assert.match(result.dropped[0].reason, /no reference/);
  assert.match(result.dropped[1].reason, /orchestration-di is not part of a symfony audit/);
  assert.deepEqual(validate(schema(), result), []);
  const laravel = run(null, 'laravel', input).result;
  assert.deepEqual(laravel.dropped.map((d) => d.id), ['ZZZ-999', 'SYM-001']);
});

test('a rule line with no keyword is not usable and its finding is dropped', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-refs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'testing.md'), '# T\n\n- `TEST-001` A plain statement with no keyword.\n1. `TEST-002` Must **MUST** be here.\n  - `TEST-003` nested items are not rules\n');
  const parsed = parseRules([dir]);
  assert.equal(parsed.get('TEST-001').keyword, null);
  assert.equal(parsed.get('TEST-002').keyword, 'MUST');
  assert.equal(parsed.has('TEST-003'), false);
  const result = buildFindings({
    framework: 'laravel', rules: parsed, overlay: null, base: 'b', head: 'h', modeSource: 's',
    lines: [{ id: 'TEST-001', file: 'tests/A.php', line: 1, why: 'w', fix: 'f' }],
  });
  assert.equal(result.findings.length, 0);
  assert.match(result.dropped[0].reason, /no MUST, SHOULD or MAY keyword/);
});

test('module derivation', () => {
  assert.equal(moduleOf('app/Modules/Billing/Features/X.php'), 'Billing');
  assert.equal(moduleOf('src/Modules/Shipping/Y.php'), 'Shipping');
  assert.equal(moduleOf('app/Http/Controllers/Z.php'), 'Http');
  assert.equal(moduleOf('src/Controller/Z.php'), 'Controller');
  assert.equal(moduleOf('app/Z.php'), null);
  assert.equal(moduleOf('tests/Feature/ZTest.php'), null);
  assert.equal(moduleOf('config/app.php'), null);
  assert.equal(moduleOf('routes/web.php'), null);
  assert.equal(moduleOf('database/migrations/1.php'), null);
});

test('severity mapping, with and without a justification', () => {
  assert.equal(severityOf('MUST', undefined), 'high');
  assert.equal(severityOf('MUST NOT', 'because'), 'high');
  assert.equal(severityOf('SHOULD', undefined), 'med');
  assert.equal(severityOf('SHOULD NOT', undefined), 'med');
  assert.equal(severityOf('SHOULD', 'because'), 'low');
  assert.equal(severityOf('MAY', undefined), 'low');
  const should = [...rules].find(([, r]) => r.keyword === 'SHOULD' && r.family === 'architecture')[0];
  const { result } = run(null, 'laravel', [
    { id: should, file: 'app/A/B.php', line: 1, why: 'w', fix: 'f', justification: 'we agreed in the PR' },
  ]);
  assert.equal(result.findings[0].severity, 'low');
  assert.equal(result.findings[0].justification, 'we agreed in the PR');
  assert.deepEqual(validate(schema(), result), []);
});

test('the report merges repeats of one ID with the same why into one line', () => {
  const input = [
    { id: 'ORCH-008', file: 'app/A/One.php', line: 3, why: 'Uses the Log facade.', fix: 'Inject it.' },
    { id: 'ORCH-008', file: 'app/A/Two.php', line: 9, why: 'Uses the Log facade.', fix: 'Inject it.' },
  ];
  const { result, overlay } = run(null, 'laravel', input);
  assert.equal(result.findings.length, 2);
  const report = renderReport(result, overlay);
  assert.equal(report.split('\n').filter((l) => l.includes('ORCH-008')).length, 1);
  assert.match(report, /`app\/A\/One\.php:3`, `app\/A\/Two\.php:9`/);
  assert.match(report, /\*\*Verdict:\*\* 2 findings \(2 high \/ 0 med \/ 0 low\)/);
});

test('a --kanon-yml path that does not exist is an error naming the path, exit 2', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const missing = path.join(dir, 'typo.yml');
  const messages = [];
  const quiet = console.error;
  console.error = (m) => messages.push(m);
  try {
    const code = main([
      '--framework', 'laravel', '--references', laravelRefs, '--kanon-yml', missing, '--base', 'b', '--head', 'h',
      '--input', path.join(fixtures, 'auditor-output.jsonl'), '--out-json', path.join(dir, 'f.json'), '--out-report', path.join(dir, 'r.md'),
    ]);
    assert.equal(code, 2);
  } finally {
    console.error = quiet;
  }
  assert.ok(messages.some((m) => m.includes(missing)));
});

test('an empty kanon.yml is canon-first and the source says it is empty', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const yml = path.join(dir, 'kanon.yml');
  writeFileSync(yml, '');
  const out = path.join(dir, 'findings.json');
  const code = main([
    '--framework', 'laravel', '--references', laravelRefs, '--kanon-yml', yml, '--base', 'b', '--head', 'h',
    '--input', path.join(fixtures, 'auditor-output.jsonl'), '--out-json', out, '--out-report', path.join(dir, 'r.md'),
  ]);
  assert.equal(code, 0);
  const result = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(result.run.mode, 'canon-first');
  assert.match(result.run.mode_source, /is empty/);
  assert.doesNotMatch(readFileSync(path.join(dir, 'r.md'), 'utf8'), /\(.*\(/);
});

test('the same id, file and line from two auditors keeps one record', () => {
  const dup = { id: 'ORCH-008', file: 'app/A/One.php', line: 3, why: 'w', fix: 'f' };
  const { result } = run(null, 'laravel', [dup, { ...dup, why: 'other wording' }, { ...dup, line: 4 }]);
  assert.deepEqual(result.findings.map((f) => f.line), [3, 4]);
  assert.equal(result.findings[0].why, 'w');
});
