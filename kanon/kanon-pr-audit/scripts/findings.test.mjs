// node --test kanon/kanon-pr-audit/scripts/findings.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate as catalogValidate } from '../../scripts/catalog.mjs';
import {
  FRAMEWORK_FAMILIES,
  SCHEMA_PATH,
  buildFindings,
  loadedFamilies,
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
const phpRefs = path.join(repoRoot, 'kanon', 'php-kanon', 'references');
const plainPhp = path.join(here, 'fixtures', 'plain-php');
const fixture = (name) => readFileSync(path.join(fixtures, name), 'utf8');
const schema = () => JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));

const cli = (argv, options) => main(['--families', 'orchestration-di', ...argv], options);
const rules = parseRules([phpRefs, laravelRefs, symfonyRefs]);
const lines = readAuditorLines(fixture('auditor-output.jsonl'), 'auditor-output.jsonl');
const run = (yml, framework = 'laravel', input = lines) => {
  const overlay = yml === null ? null : parseKanonYml(yml);
  return {
    overlay,
    result: buildFindings({ framework, rules, overlay, lines: input, base: 'abc123', head: 'def456', modeSource: 'test', families: ['orchestration-di'] }),
  };
};

test('AC1: ORCH-008 with a change entry is a finding in canon-first, a suggestion in project-first', () => {
  const canon = run(fixture('canon-first.kanon.yml')).result;
  assert.equal(canon.run.mode, 'canon-first');
  assert.equal(canon.findings.length, 1);
  assert.equal(canon.findings[0].kind, 'finding');
  assert.equal(canon.findings[0].overlay, 'change');
  assert.equal(canon.findings[0].severity, severityOf(rules.get('ORCH-008').keyword, undefined));
  assert.equal(canon.findings[0].keyword, rules.get('ORCH-008').keyword);
  assert.equal(canon.findings[0].family, 'orchestration-di');
  assert.equal(canon.findings[0].module, 'Billing');

  const project = run(fixture('project-first.kanon.yml')).result;
  assert.equal(project.run.mode, 'project-first');
  assert.equal(project.findings[0].kind, 'suggestion');
  assert.equal(project.findings[0].overlay, 'change');
  const report = renderReport(project, parseKanonYml(fixture('project-first.kanon.yml')));
  assert.match(report, /### Suggestions \(project rule wins\)/);
  assert.match(report, /\*\*Verdict:\*\* no findings, 1 suggestion/);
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
  const code = cli([
    '--framework', 'laravel', '--references', phpRefs, '--references', laravelRefs, '--base', 'abc123', '--head', 'def456',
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
  assert.match(report, /\*\*Verdict:\*\* 1 finding \(\d high \/ \d med \/ \d low\)/);
});

test('a kanon.yml with no mode key is canon-first and the source says so', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const yml = path.join(dir, 'kanon.yml');
  writeFileSync(yml, "overlay:\n  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - CLAUDE.md:1\n");
  const out = path.join(dir, 'findings.json');
  const code = cli([
    '--framework', 'laravel', '--references', phpRefs, '--references', laravelRefs, '--kanon-yml', yml, '--base', 'b', '--head', 'h',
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
    const code = cli([
      '--framework', 'laravel', '--references', phpRefs, '--references', laravelRefs, '--base', 'b', '--head', 'h',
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
  const all = parseRules([phpRefs, laravelRefs, symfonyRefs]);
  const phpFamilies = new Set(Object.values(FRAMEWORK_FAMILIES).flat());
  let checked = 0;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'schema.json' && n !== 'families.json')) {
    const catalog = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    // The references read here are the PHP ones; a Next.js family is read by the Next.js audit (#187).
    if (!phpFamilies.has(catalog.family)) continue;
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
  // Next.js families are not PHP; the Next.js audit gets its own framework entry in #187.
  const families = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/families.json'), 'utf8'))
    .filter((f) => !f.reference.startsWith('kanon/nextjs-kanon/'))
    .map((f) => f.family);
  assert.equal(FRAMEWORK_FAMILIES.laravel.length, 13);
  assert.deepEqual(FRAMEWORK_FAMILIES.php, ['php-core', 'reliability']);
  assert.deepEqual([...new Set([...FRAMEWORK_FAMILIES.laravel, ...FRAMEWORK_FAMILIES.symfony, ...FRAMEWORK_FAMILIES.php])].sort(), [...families].sort());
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
  assert.throws(() => parseKanonYml('mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: off\n'), /line 4: quote this value: off/);
  assert.throws(() => parseKanonYml('mode: project-first\n\toverlay:\n'), /line 2: tab in the indent/);
  assert.throws(() => parseKanonYml('mode: project-first\nmode: canon-first\n'), /line 2: mode given twice/);
  assert.throws(() => parseKanonYml('mode: sideways\n'), /line 1: mode must be/);
  assert.throws(() => parseKanonYml('mode: project-first\nflow: [a, b]\n'), /line 2: unknown top-level key/);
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
  assert.match(report, /\*\*Verdict:\*\* 2 findings \(\d high \/ \d med \/ \d low\)/);
});

test('a --kanon-yml path that does not exist is an error naming the path, exit 2', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const missing = path.join(dir, 'typo.yml');
  const messages = [];
  const quiet = console.error;
  console.error = (m) => messages.push(m);
  try {
    const code = cli([
      '--framework', 'laravel', '--references', phpRefs, '--references', laravelRefs, '--kanon-yml', missing, '--base', 'b', '--head', 'h',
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
  const code = cli([
    '--framework', 'laravel', '--references', phpRefs, '--references', laravelRefs, '--kanon-yml', yml, '--base', 'b', '--head', 'h',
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

// ---- review round -------------------------------------------------------------------------

const quietly = (fn) => {
  const messages = [];
  const original = console.error;
  console.error = (m) => messages.push(String(m));
  try {
    return { value: fn(), messages };
  } finally {
    console.error = original;
  }
};
const scratch = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const base = (dir, extra = []) => [
  '--framework', 'laravel', '--references', phpRefs, '--references', laravelRefs, '--base', 'b', '--head', 'h',
  '--input', path.join(fixtures, 'auditor-output.jsonl'),
  '--out-json', path.join(dir, 'findings.json'), '--out-report', path.join(dir, 'report.md'),
  ...extra,
];

const withoutRefs = (args, dirs) => args.filter((a, i) => !dirs.includes(a) && !(a === '--references' && dirs.includes(args[i + 1])));

test('D1: --families is required, validated against the framework, and stored with the header line', (t) => {
  const dir = scratch(t);
  const noFamilies = quietly(() => main(base(dir)));
  assert.equal(noFamilies.value, 2);
  assert.ok(noFamilies.messages.some((m) => m.includes('--families')));
  const bad = quietly(() => main(base(dir, ['--families', 'orchestration-di,symfony'])));
  assert.equal(bad.value, 2);
  assert.ok(bad.messages.some((m) => m.includes('"symfony"')));
  assert.equal(main(base(dir, ['--families', 'orchestration-di,php-core'])), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.deepEqual(result.run.families_audited, ['orchestration-di', 'php-core']);
  assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /^Families audited: orchestration-di, php-core\.$/m);
});

test('D3: an empty input and --families none give an empty findings file and an out-of-scope report', (t) => {
  const dir = scratch(t);
  const input = path.join(dir, 'auditor.jsonl');
  writeFileSync(input, '');
  const args = base(dir, ['--families', 'none']);
  args[args.indexOf('--input') + 1] = input;
  assert.equal(main(args), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.run.families_audited, []);
  assert.deepEqual(validateFindingsFile(path.join(dir, 'findings.json')), []);
  const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(report, /Families audited: none\./);
  assert.match(report, /Nothing was in scope/);
  assert.match(report, /\*\*Verdict:\*\* nothing in scope/);
});

test('D2: project-first with no findings says "no findings", canon-first says "canon-compliant"', () => {
  const projectEmpty = run('mode: project-first\n', 'laravel', []);
  assert.match(renderReport({ ...projectEmpty.result, run: { ...projectEmpty.result.run, families_audited: ['testing'] } }), /\*\*Verdict:\*\* no findings$/m);
  const canonEmpty = run(null, 'laravel', []);
  assert.match(renderReport({ ...canonEmpty.result, run: { ...canonEmpty.result.run, families_audited: ['testing'] } }), /\*\*Verdict:\*\* canon-compliant$/m);
});

test('M1: references that lack a family of the framework are an error naming the families', (t) => {
  const dir = scratch(t);
  const symfony = quietly(() => main(['--families', 'symfony', '--framework', 'symfony', ...base(dir).slice(2)]));
  assert.equal(symfony.value, 2);
  assert.ok(symfony.messages.some((m) => m.includes('symfony') && m.includes('hold no rules')));
  const laravelOnly = quietly(() => cli(withoutRefs(base(dir), [phpRefs])));
  assert.equal(laravelOnly.value, 2);
  assert.ok(laravelOnly.messages.some((m) => m.includes('hold no rules for php-core, reliability') && m.includes('php-kanon')));
  const phpNoRefs = withoutRefs(base(dir), [phpRefs, laravelRefs]);
  phpNoRefs[phpNoRefs.indexOf('--framework') + 1] = 'php';
  assert.equal(quietly(() => cli(phpNoRefs)).value, 2);
  const partial = path.join(dir, 'refs');
  mkdirSync(partial);
  writeFileSync(path.join(partial, 'testing.md'), '- `TEST-001` A **MUST** here.\n');
  const args = base(dir);
  const laravel = quietly(() => cli([...withoutRefs(args, [phpRefs, laravelRefs]), '--references', partial]));
  assert.equal(laravel.value, 2);
  assert.ok(laravel.messages.some((m) => m.includes('architecture') && m.includes('orchestration-di')));
  assert.ok(loadedFamilies(rules).has('symfony'));
});

test('M1: a verdict with drops says so', () => {
  const { result } = run(null, 'laravel', [{ id: 'ZZZ-999', file: 'app/A/B.php', line: 1, why: 'w', fix: 'f' }]);
  result.run.families_audited = ['testing'];
  assert.match(renderReport(result), /\*\*Verdict:\*\* canon-compliant, 1 dropped \(see Dropped\)$/m);
});

test('M2: CRLF line ends are accepted, a lone carriage return is refused', () => {
  const crlf = fixture('project-first.kanon.yml').replaceAll('\n', '\r\n');
  const parsed = parseKanonYml(crlf);
  assert.equal(parsed.mode, 'project-first');
  assert.equal(parsed.overlay[0].id, 'ORCH-008');
  assert.throws(() => parseKanonYml('mode: project-first\rmode2: x\n'), /line 1: a carriage return without a line feed/);
  assert.throws(() => parseKanonYml('mode: project-first\r\r\n'), /line 1: a carriage return/);
});

test('M3: repeated overlay IDs and repeated keys are errors', () => {
  const entry = "  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - CLAUDE.md:1\n";
  assert.throws(() => parseKanonYml(`mode: project-first\noverlay:\n${entry}${entry}`), /line 7: ORCH-008 is named twice \(first at line 3\)/);
  assert.throws(() => parseKanonYml("mode: project-first\noverlay:\n  - id: A-001\n    id: A-002\n    effect: adopt\n"), /line 4: id given twice in one entry/);
  assert.throws(() => parseKanonYml('overlay:\noverlay:\n'), /line 2: overlay given twice/);
});

const PARITY_GOOD = [
  readFileSync(path.join(repoRoot, 'kanon/standards-discovery/references/overlay.md'), 'utf8').match(/```yaml\n([\s\S]*?)```/)[1],
  fixture('project-first.kanon.yml'),
  fixture('canon-first.kanon.yml'),
  fixture('project-first.kanon.yml').replaceAll('\n', '\r\n'),
  '',
  '# only a comment\n',
  'mode: canon-first\n',
  'mode:   project-first   \n',
  "mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - 'a\tb.php:1'\n",
  'mode: project-first\n# c\n\noverlay:\n  # c\n  - id: ORCH-008\n    effect: adopt\n    evidence:\n      - "src/a b.php:3-4"\n',
  "mode: project-first\noverlay:\n  - id: 'ORCH-008'\n    effect: \"change\"\n    rule: '.ai/rules/project/it''s.md'\n    evidence:\n      - a.php:1\n      - b.php:2\n",
];
const PARITY_BAD = [
  'mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: off\n',
  'mode: project-first\n\toverlay:\n',
  'mode: project-first\rx\n',
  'mode:\u00a0project-first\n',
  'mode: project-first\u0085\n',
  'mode: project-first\u2028\n',
  'mode: project-first\u2029\n',
  'mode: project-first\u0090\n',
  'mode: project-first\ufffe\n',
  'mode: project-first\uffff\n',
  'mode: project-first\u0000\n',
  'mode: project-first\ufeff\n',
  'mode: project-first\nmode: canon-first\n',
  "mode: project-first\noverlay:\n  - id: A-001\n    id: A-002\n    effect: 'off'\n",
  "mode: project-first\noverlay:\n  - id: A-001\n    effect: 'off'\n    evidence:\n      - a b:1\n",
  'mode: project first\n',
  "mode: 'project-first' # c\n",
  'mode: "project\\nfirst"\n',
  "mode: 'project-first\n",
  "mode: 'a'b'\n",
  'mode: .5\n',
  'mode: -x\n',
  'mode: x:\n',
  'mode: project-first\n  stray: 1\n',
  "mode: project-first\noverlay:\n  - id: A-001\n    effect: 'off'\n   evidence:\n",
];

test('M3: the JS and Python parsers agree on a shared set of samples', (t) => {
  const probe = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('python3 is not installed');
  const script = path.join(repoRoot, 'kanon/standards-discovery/scripts/check-overlay.py');
  const code = [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("check_overlay", sys.argv[1])',
    'module = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'out = []',
    'for text in json.load(sys.stdin):',
    '    try:',
    '        out.append({"ok": True, "value": module.parse_kanon_yml(text)})',
    '    except ValueError as error:',
    '        out.append({"ok": False, "error": str(error)})',
    'print(json.dumps(out))',
  ].join('\n');
  const samples = [...PARITY_GOOD, ...PARITY_BAD];
  const py = spawnSync('python3', ['-B', '-I', '-c', code, script], { input: JSON.stringify(samples), encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  const expected = JSON.parse(py.stdout);
  for (const [i, sample] of samples.entries()) {
    let js;
    try {
      js = { ok: true, value: parseKanonYml(sample) };
    } catch (error) {
      js = { ok: false, error: error.message };
    }
    const label = `sample ${i}: ${JSON.stringify(sample)}`;
    assert.equal(js.ok, expected[i].ok, `${label}: JS ${js.ok ? 'accepts' : `refuses (${js.error})`}, Python ${expected[i].ok ? 'accepts' : `refuses (${expected[i].error})`}`);
    assert.equal(js.ok, i < PARITY_GOOD.length, `${label}: sample is in the wrong list`);
    if (js.ok) {
      assert.equal(js.value.mode, expected[i].value.mode ?? null, label);
      assert.deepEqual(js.value.overlay, expected[i].value.overlay ?? [], label);
    }
  }
});

test('L1: stale outputs are removed, and an output that cannot be written is exit 2 naming the path', (t) => {
  const dir = scratch(t);
  writeFileSync(path.join(dir, 'report.md'), 'stale');
  writeFileSync(path.join(dir, 'findings.json'), 'stale');
  const bad = quietly(() => cli(base(dir, ['--kanon-yml', path.join(dir, 'missing.yml')])));
  assert.equal(bad.value, 2);
  assert.equal(existsSync(path.join(dir, 'report.md')), false);
  assert.equal(existsSync(path.join(dir, 'findings.json')), false);
  const args = base(dir);
  const target = path.join(dir, 'no-such-dir', 'findings.json');
  args[args.indexOf('--out-json') + 1] = target;
  const unwritable = quietly(() => cli(args));
  assert.equal(unwritable.value, 2);
  assert.ok(unwritable.messages.some((m) => m.includes(target)));
});

test('L5: project-first through main() writes a suggestion, with the mode source from the file', (t) => {
  const dir = scratch(t);
  const args = base(dir, ['--kanon-yml', path.join(fixtures, 'project-first.kanon.yml')]);
  assert.equal(cli(args), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.equal(result.run.mode, 'project-first');
  assert.equal(result.run.mode_source, '.ai/kanon.yml at b');
  assert.equal(result.findings[0].kind, 'suggestion');
  assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /\*\*Verdict:\*\* no findings, 1 suggestion$/m);
});

test('L5: an output that fails the schema is exit 1 naming the output', (t) => {
  const dir = scratch(t);
  const strict = path.join(dir, 'strict.schema.json');
  writeFileSync(strict, JSON.stringify({ type: 'object', required: ['nope'] }));
  const result = quietly(() => cli(base(dir), { schemaPath: strict }));
  assert.equal(result.value, 1);
  assert.ok(result.messages.some((m) => m.startsWith(path.join(dir, 'findings.json'))));
  assert.equal(existsSync(path.join(dir, 'report.md')), false);
});

test('an exact id+file+line duplicate goes to dropped with a reason', () => {
  const dup = { id: 'ORCH-008', file: 'app/A/One.php', line: 3, why: 'w', fix: 'f' };
  const { result } = run(null, 'laravel', [dup, { ...dup, why: 'other wording' }]);
  assert.equal(result.findings.length, 1);
  assert.deepEqual(result.dropped, [{ id: 'ORCH-008', file: 'app/A/One.php', line: 3, reason: 'duplicate of ORCH-008 at app/A/One.php:3' }]);
});

test('notes are stored in run.notes and printed in the header', (t) => {
  const dir = scratch(t);
  assert.equal(cli(base(dir, ['--note', 'uncommitted changes excluded', '--note', 'second'])), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.deepEqual(result.run.notes, ['uncommitted changes excluded', 'second']);
  const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(report, /^Note: uncommitted changes excluded$/m);
  assert.match(report, /^Note: second$/m);
});

test('L3: repeats merge only when id, why and fix all match', () => {
  const a = { id: 'ORCH-008', file: 'app/A/One.php', line: 3, why: 'same', fix: 'fix one' };
  const { result, overlay } = run(null, 'laravel', [a, { ...a, file: 'app/A/Two.php' }, { ...a, file: 'app/A/Three.php', fix: 'fix two' }]);
  const report = renderReport({ ...result, run: { ...result.run, families_audited: ['orchestration-di'] } }, overlay);
  assert.equal(report.split('\n').filter((l) => l.includes('ORCH-008 (')).length, 2);
});

// ---- fix round 3 --------------------------------------------------------------------------

test('M2: a failed argument parse still removes last run\'s outputs, and a schema failure removes findings.json', (t) => {
  const dir = scratch(t);
  writeFileSync(path.join(dir, 'report.md'), 'stale');
  writeFileSync(path.join(dir, 'findings.json'), 'stale');
  const parse = quietly(() => main(base(dir, ['--families', 'orchestration-di', '--bogus', 'x'])));
  assert.equal(parse.value, 2);
  assert.equal(existsSync(path.join(dir, 'report.md')), false);
  assert.equal(existsSync(path.join(dir, 'findings.json')), false);

  writeFileSync(path.join(dir, 'report.md'), 'stale');
  const strict = path.join(dir, 'strict.schema.json');
  writeFileSync(strict, JSON.stringify({ type: 'object', required: ['nope'] }));
  const schema = quietly(() => cli(base(dir), { schemaPath: strict }));
  assert.equal(schema.value, 1);
  assert.equal(existsSync(path.join(dir, 'findings.json')), false);
  assert.equal(existsSync(path.join(dir, 'report.md')), false);
});

test('L1: an output path equal to --input or --kanon-yml is refused before anything is deleted', (t) => {
  const dir = scratch(t);
  const input = path.join(dir, 'auditor.jsonl');
  writeFileSync(input, fixture('auditor-output.jsonl'));
  const args = base(dir);
  args[args.indexOf('--input') + 1] = input;
  args[args.indexOf('--out-report') + 1] = input;
  const clash = quietly(() => cli(args));
  assert.equal(clash.value, 2);
  assert.equal(readFileSync(input, 'utf8'), fixture('auditor-output.jsonl'));

  const yml = path.join(dir, 'kanon.yml');
  writeFileSync(yml, 'mode: project-first\n');
  const second = base(dir, ['--kanon-yml', yml]);
  second[second.indexOf('--out-json') + 1] = path.join(dir, '.', 'kanon.yml');
  assert.equal(quietly(() => cli(second)).value, 2);
  assert.equal(readFileSync(yml, 'utf8'), 'mode: project-first\n');

  const same = base(dir);
  same[same.indexOf('--out-report') + 1] = path.join(dir, 'findings.json');
  assert.equal(quietly(() => cli(same)).value, 2);
});

test('L2 and L3: flag values and repeated flags are checked, an inherited framework name is refused', (t) => {
  const dir = scratch(t);
  const dashed = quietly(() => cli(base(dir, ['--note', '--families'])));
  assert.equal(dashed.value, 2);
  assert.ok(dashed.messages.some((m) => m.includes('--note has no value')));
  const twice = quietly(() => cli(base(dir, ['--base', 'again'])));
  assert.equal(twice.value, 2);
  assert.ok(twice.messages.some((m) => m.includes('--base given twice')));
  const args = base(dir);
  args[args.indexOf('--framework') + 1] = 'constructor';
  const inherited = quietly(() => cli(args));
  assert.equal(inherited.value, 2);
  assert.ok(inherited.messages.some((m) => m.includes('--framework must be laravel, symfony or php')));
  assert.equal(cli(base(dir, ['--note', 'a', '--note', 'b', '--references', symfonyRefs])), 0);
});

test('php: only the php-kanon references audit php-core and reliability, and a laravel family line is dropped', (t) => {
  const dir = scratch(t);
  const input = path.join(dir, 'auditor.jsonl');
  writeFileSync(input, [
    { id: 'PHP-002', file: 'src/Clock.php', line: 15, why: 'static getInstance singleton', fix: 'register in the container' },
    { id: 'ORCH-008', file: 'src/Clock.php', line: 1, why: 'w', fix: 'f' },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n');
  const out = { json: path.join(dir, 'findings.json'), md: path.join(dir, 'report.md') };
  assert.equal(main([
    '--framework', 'php', '--references', phpRefs, '--families', 'php-core,reliability', '--base', 'b', '--head', 'h',
    '--input', input, '--out-json', out.json, '--out-report', out.md,
  ]), 0);
  const result = JSON.parse(readFileSync(out.json, 'utf8'));
  assert.equal(result.run.framework, 'php');
  assert.deepEqual(result.run.families_audited, ['php-core', 'reliability']);
  assert.deepEqual(result.findings.map((f) => f.id), ['PHP-002']);
  assert.equal(result.dropped.length, 1);
  assert.match(result.dropped[0].reason, /ID is in no reference/);
  assert.deepEqual(validateFindingsFile(out.json), []);
  assert.match(readFileSync(out.md, 'utf8'), /Framework: php\./);
  assert.ok(existsSync(path.join(plainPhp, 'src', 'Clock.php')));
  const composer = JSON.parse(readFileSync(path.join(plainPhp, 'composer.json'), 'utf8'));
  assert.deepEqual(Object.keys(composer.require).filter((k) => k === 'laravel/framework' || k === 'symfony/framework-bundle'), []);
});

test('--families none with a non-empty input is an error', (t) => {
  const dir = scratch(t);
  const result = quietly(() => main(base(dir, ['--families', 'none'])));
  assert.equal(result.value, 2);
  assert.ok(result.messages.some((m) => m.includes('--families is none')));
  assert.equal(existsSync(path.join(dir, 'findings.json')), false);
});

test('an overlay entry that names no rule adds a note and the run goes on', (t) => {
  const dir = scratch(t);
  const yml = path.join(dir, 'kanon.yml');
  writeFileSync(yml, "mode: project-first\noverlay:\n  - id: ORCH-08\n    effect: adopt\n    evidence:\n      - CLAUDE.md:1\n");
  assert.equal(cli(base(dir, ['--kanon-yml', yml, '--note', 'first'])), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.deepEqual(result.run.notes, ['first', 'overlay entry ORCH-08 names no rule in the references']);
  assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /^Note: overlay entry ORCH-08 names no rule in the references$/m);
});

test('L4: the report collapses whitespace, the JSON keeps the original text', () => {
  const messy = { id: 'ORCH-008', file: 'app/A/B.php', line: 2, why: 'first\nsecond   third', fix: 'do\n\nthis', justification: 'a\nb' };
  const { result } = run(null, 'laravel', [messy]);
  assert.equal(result.findings[0].why, 'first\nsecond   third');
  const report = renderReport(result);
  assert.match(report, /first second third Fix: do this/);
  assert.equal(report.split('\n').filter((l) => l.startsWith('- `')).length, 1);
});

test('L5: repeats with different justifications are not merged', () => {
  const should = [...rules].find(([, r]) => r.keyword === 'SHOULD' && r.family === 'architecture')[0];
  const a = { id: should, file: 'app/A/One.php', line: 3, why: 'same', fix: 'same fix', justification: 'one' };
  const { result } = run(null, 'laravel', [a, { ...a, file: 'app/A/Two.php', justification: 'two' }]);
  const report = renderReport({ ...result, run: { ...result.run, families_audited: ['architecture'] } });
  assert.equal(report.split('\n').filter((l) => l.includes(`${should} (`)).length, 2);
});

test('L6: line must be 1 or more, and a leading ./ is removed from file for the stored path and the duplicate key', () => {
  assert.throws(() => readAuditorLines('{"id":"ORCH-008","file":"a","line":0,"why":"w","fix":"f"}\n', 'x.jsonl'), /x\.jsonl line 1: "line" must be an integer of 1 or more/);
  assert.throws(() => readAuditorLines('{"id":"ORCH-008","file":"a","line":-2,"why":"w","fix":"f"}\n', 'x.jsonl'), /"line"/);
  const parsed = readAuditorLines('{"id":"ORCH-008","file":"./app/A/B.php","line":3,"why":"w","fix":"f"}\n', 'x.jsonl');
  assert.equal(parsed[0].file, 'app/A/B.php');
  const input = [
    { id: 'ORCH-008', file: './app/A/B.php', line: 3, why: 'w', fix: 'f' },
    { id: 'ORCH-008', file: 'app/A/B.php', line: 3, why: 'w', fix: 'f' },
  ];
  const { result } = run(null, 'laravel', input);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].file, 'app/A/B.php');
  assert.equal(result.findings[0].module, 'A');
  assert.equal(result.dropped.length, 1);
});

test('D5: an unexpected error exits 1 with a one-line message', (t) => {
  const dir = scratch(t);
  const result = quietly(() => cli(base(dir), { schemaPath: path.join(dir, 'missing.schema.json') }));
  assert.equal(result.value, 1);
  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0], /^findings\.mjs: unexpected error: /);
  assert.ok(!result.messages[0].includes('\n'));
});
