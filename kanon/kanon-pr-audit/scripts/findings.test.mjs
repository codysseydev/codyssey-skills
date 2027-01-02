// node --test kanon/kanon-pr-audit/scripts/findings.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validate as catalogValidate } from '../../scripts/catalog.mjs';
import {
  DATABASES,
  DATABASE_FRAMEWORKS,
  FRAMEWORK_FAMILIES,
  MERGE_WINDOW,
  RUNTIMES,
  SCHEMA_PATH,
  buildFindings,
  checkRepo,
  loadedFamilies,
  locationSpan,
  main,
  makeLineReader,
  mergeRuns,
  moduleOf,
  nameSpan,
  proseText,
  parseKanonYml,
  parseRules,
  readAuditorLines,
  renderReport,
  severityOf,
  splitLines,
  unusualName,
  validate,
  validateFindingsFile,
} from './findings.mjs';
import { proposal } from './runtime-signals.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const fixtures = path.join(repoRoot, 'kanon', 'scripts', 'fixtures', 'audit');
const laravelRefs = path.join(repoRoot, 'kanon', 'laravel-kanon', 'references');
const symfonyRefs = path.join(repoRoot, 'kanon', 'symfony-kanon', 'references');
const phpRefs = path.join(repoRoot, 'kanon', 'php-kanon', 'references');
const coreRefs = path.join(repoRoot, 'kanon', 'core-kanon', 'references');
const nextRefs = path.join(repoRoot, 'kanon', 'nextjs-kanon', 'references');
const nextRefDirs = [nextRefs, path.join(nextRefs, 'add-ons'), path.join(nextRefs, 'overlays')];
const plainPhp = path.join(here, 'fixtures', 'plain-php');
const fixture = (name) => readFileSync(path.join(fixtures, name), 'utf8');
const schema = () => JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
// No background git maintenance in the test repositories, see tests/gitconfig.
process.env.GIT_CONFIG_GLOBAL = path.join(here, '..', '..', '..', 'tests', 'gitconfig');

// A git repo holding every file the tests cite, each with 40 non-blank lines. Tags h and def456 name its commit, so
// the fake --head values the tests pass resolve. Removed when the run ends.
const FIXTURE_FILES = [
  'app/A.php', 'app/A/B.php', 'app/A/One.php', 'app/A/Two.php', 'app/A/Three.php', 'app/A/Normal.php',
  'app/Modules/Billing/A.php', 'app/Modules/Billing/Features/RenewSubscription/RenewSubscriptionHandler.php',
  'app/X.php', 'src/A.php', 'src/Clock.php', 'tests/A.php',
  'src/features/billing/utils/price.ts', 'src/features/billing/hooks/useBilling.ts',
];
const fixtureText = (file) => Array.from({ length: 40 }, (_, i) => `// ${file} line ${i + 1}`).join('\n') + '\n';
const gitIn = (cwd, args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const makeRepo = (files) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-repo-'));
  gitIn(dir, ['init', '-q']);
  gitIn(dir, ['config', 'user.name', 't']);
  gitIn(dir, ['config', 'user.email', 't@example.com']);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  gitIn(dir, ['add', '-A']);
  gitIn(dir, ['commit', '-q', '-m', 'fixture']);
  return dir;
};
const fixtureRepo = makeRepo(Object.fromEntries(FIXTURE_FILES.map((f) => [f, fixtureText(f)])));
gitIn(fixtureRepo, ['tag', 'h']);
gitIn(fixtureRepo, ['tag', 'def456']);
after(() => rmSync(fixtureRepo, { recursive: true, force: true }));

const cli = (argv, options) => main(['--families', 'orchestration-di', ...argv], options);
const rules = parseRules([coreRefs, phpRefs, laravelRefs, symfonyRefs]);
const { lines } = readAuditorLines(fixture('auditor-output.jsonl'), 'auditor-output.jsonl');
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
    '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--base', 'abc123', '--head', 'def456', '--repo', fixtureRepo,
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
    '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--kanon-yml', yml, '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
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
      '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
      '--input', input, '--out-json', path.join(dir, 'f.json'), '--out-report', path.join(dir, 'r.md'),
    ]);
    assert.equal(code, 2);
  } finally {
    console.error = quiet;
  }
  assert.throws(() => readAuditorLines('{"id":"ORCH-008","file":"a","line":"3","why":"w","fix":"f"}\n', 'x.jsonl'), /x\.jsonl line 1: "line"/);
});

const finding = (id) => JSON.stringify({ id, file: 'app/A.php', line: 3, why: 'w', fix: 'f' });
const cleanRun = (t, families, input) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const inputFile = path.join(dir, 'auditor.jsonl');
  writeFileSync(inputFile, input);
  const outJson = path.join(dir, 'f.json');
  const quiet = console.error;
  console.error = () => {};
  try {
    const code = main([
      '--families', families, '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs,
      '--base', 'b', '--head', 'h', '--repo', fixtureRepo, '--input', inputFile, '--out-json', outJson, '--out-report', path.join(dir, 'r.md'),
    ]);
    return { code, findings: existsSync(outJson) ? JSON.parse(readFileSync(outJson, 'utf8')).findings : null };
  } finally {
    console.error = quiet;
  }
};

test('a clean line alone is zero findings, exit 0', (t) => {
  const { code, findings } = cleanRun(t, 'reliability', '{"clean": true, "family": "reliability"}\n');
  assert.equal(code, 0);
  assert.equal(findings.length, 0);
});

test('a clean line plus a finding of the same family exits 2', (t) => {
  assert.equal(rules.get('REL-001').family, 'reliability');
  const { code } = cleanRun(t, 'reliability', `{"clean":true,"family":"reliability"}\n${finding('REL-001')}\n`);
  assert.equal(code, 2);
});

test('a clean line for one family beside a finding of another audited family is a normal run', (t) => {
  assert.equal(rules.get('ORCH-008').family, 'orchestration-di');
  const { code, findings } = cleanRun(t, 'reliability,orchestration-di', `{"clean":true,"family":"reliability"}\n${finding('ORCH-008')}\n`);
  assert.equal(code, 0);
  assert.equal(findings.length, 1);
});

test('a family without a finding and without a clean line is named on stderr, in the findings file, in the report and in its verdict', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const audit = (input) => {
    writeFileSync(path.join(dir, 'auditor.jsonl'), input);
    const result = spawnSync('node', [path.join(here, 'findings.mjs'), '--families', 'reliability,orchestration-di,testing', '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs,
      '--base', 'b', '--head', 'h', '--worktree', '--repo', fixtureRepo, '--input', path.join(dir, 'auditor.jsonl'), '--out-json', path.join(dir, 'f.json'), '--out-report', path.join(dir, 'r.md')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return { stderr: result.stderr, report: readFileSync(path.join(dir, 'r.md'), 'utf8'), notes: JSON.parse(readFileSync(path.join(dir, 'f.json'), 'utf8')).run.notes };
  };
  const verdict = ({ report }) => /^\*\*Verdict:\*\* (.*)$/m.exec(report)[1];
  const partly = audit(`${finding('ORCH-008')}\n`);
  assert.match(partly.stderr, /no finding and no clean line for reliability, testing: /);
  const note = 'No finding and no clean line came back for reliability, testing, so nobody knows whether their rules are kept.';
  assert.deepEqual(partly.notes, [note]);
  assert.ok(partly.report.split('\n').includes(`Note: ${note}`));
  assert.equal(verdict(partly), '1 finding (1 high / 0 med / 0 low), but 2 families got no answer (reliability, testing), so this does not cover their rules');
  const one = audit(`${finding('ORCH-008')}\n{"clean": true, "family": "reliability"}\n`);
  assert.equal(verdict(one), '1 finding (1 high / 0 med / 0 low), but 1 family got no answer (testing), so this does not cover its rules');
  const full = audit(`${finding('ORCH-008')}\n{"clean": true, "family": "reliability"}\n{"clean": true, "family": "testing"}\n`);
  assert.equal(full.stderr, '');
  assert.deepEqual(full.notes, []);
  assert.equal(verdict(full), '1 finding (1 high / 0 med / 0 low)');
  assert.doesNotMatch(full.report, /no clean line|no answer/);
  // Nobody answered at all: no word of the verdict may sound like a pass.
  assert.equal(verdict(audit('')), 'no result: no family got an answer');
  assert.equal(verdict(audit(`${finding('NOPE-001')}\n`)), 'no result: no family got an answer, 1 dropped (see Dropped)');
});

test('the verdict is "no result" in both modes when no family got an answer', () => {
  const run = { base: 'a', head: 'b', mode_source: 'default', framework: 'laravel', families_audited: ['core', 'testing'], notes: [] };
  const verdict = (mode, silent, families = run.families_audited) => /^\*\*Verdict:\*\* (.*)$/m.exec(renderReport({ run: { ...run, mode, families_audited: families }, findings: [], dropped: [] }, null, undefined, silent))[1];
  for (const mode of ['canon-first', 'project-first']) assert.equal(verdict(mode, ['core', 'testing']), 'no result: no family got an answer');
  assert.equal(verdict('canon-first', ['core']), 'canon-compliant, but 1 family got no answer (core), so this does not cover its rules');
  assert.equal(verdict('canon-first', [], []), 'nothing in scope');
});

test('the report says at its top that severity comes from the keyword and does not rank the effect on users (#530)', () => {
  const run = { base: 'a', head: 'b', mode: 'canon-first', mode_source: 'default', framework: 'nextjs', families_audited: ['typescript'], notes: ['n'] };
  const top = (over) => renderReport({ run: { ...run, ...over }, findings: [], dropped: [] }).split('\nNote: n')[0];
  const sentence = 'Severity comes from the keyword of the rule (MUST is high, SHOULD is med, MAY is low, and so is a SHOULD with a justification) and does not rank the effect on users.';
  for (const mode of ['canon-first', 'project-first']) assert.ok(top({ mode }).split('\n').includes(sentence), mode);
  assert.ok(!top({ families_audited: [] }).includes(sentence), 'nothing was audited');
});

// ---- the line that names the auditor of the lines after it --------------------------------

const auditorRun = (t, families, input) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = { input: path.join(dir, 'auditor.jsonl'), json: path.join(dir, 'f.json'), report: path.join(dir, 'r.md') };
  writeFileSync(files.input, input.map((line) => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join(''));
  const { status, stderr } = spawnSync('node', [path.join(here, 'findings.mjs'), '--families', families, '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs,
    '--base', 'b', '--head', 'h', '--worktree', '--repo', fixtureRepo, '--input', files.input, '--out-json', files.json, '--out-report', files.report], { encoding: 'utf8' });
  return { status, stderr, ids: existsSync(files.json) ? JSON.parse(readFileSync(files.json, 'utf8')).findings.map((f) => f.id) : null, report: existsSync(files.report) ? readFileSync(files.report, 'utf8') : null };
};
const from = (...families) => ({ auditor: families });
const clean = (family) => ({ clean: true, family });
const [DI, REL] = ['orchestration-di', 'reliability'];

test('a finding that cites a rule of another family is no answer for that family when the lines name their auditor', (t) => {
  // The auditor of reliability cites a rule of orchestration-di, whose own auditor sent nothing.
  const cited = auditorRun(t, `${DI},${REL}`, [from(REL), clean(REL), finding('ORCH-008'), from(DI)]);
  assert.equal(cited.status, 0, cited.stderr);
  assert.deepEqual(cited.ids, ['ORCH-008'], 'the finding stands');
  assert.match(cited.stderr, /no answer for orchestration-di from its own auditor: /);
  // The note may not say that no finding of the family came back: one did, from the other auditor.
  const note = 'No answer for orchestration-di came from its own auditor, so nobody knows whether its rules are kept.';
  assert.ok(cited.report.split('\n').includes(`Note: ${note} What this report lists for orchestration-di came from another auditor.`), cited.report);
  const quiet = auditorRun(t, `${DI},${REL}`, [from(REL), clean(REL), from(DI)]);
  assert.ok(quiet.report.split('\n').includes(`Note: ${note}`), quiet.report);
  const both = auditorRun(t, `${DI},${REL},testing`, [from(REL), clean(REL), finding('ORCH-008'), from(DI), from('testing')]);
  assert.ok(both.report.split('\n').includes('Note: No answer for orchestration-di, testing came from their own auditors, so nobody knows whether their rules are kept. What this report lists for orchestration-di came from another auditor.'), both.report);
  assert.match(cited.report, /but 1 family got no answer \(orchestration-di\)/);
  // Its own auditor answers: with a finding, or with the clean line next to the finding of the other auditor.
  for (const answer of [finding('ORCH-008'), clean(DI)]) {
    const own = auditorRun(t, `${DI},${REL}`, [from(REL), clean(REL), finding('ORCH-008'), from(DI), answer]);
    assert.deepEqual([own.status, own.stderr], [0, '']);
    assert.doesNotMatch(own.report, /no answer/);
  }
  // Without these lines nobody can tell, so the finding counts as before.
  assert.deepEqual(auditorRun(t, `${DI},${REL}`, [clean(REL), finding('ORCH-008')]).stderr, '');
});

test('a forgotten auditor line stops the run, so the answer below it is not taken for the answer of the auditor above', (t) => {
  // The auditor of testing cites a rule of its own and one of orchestration-di, whose auditor sent nothing.
  const answer = [finding('TEST-001'), finding('ORCH-008')];
  const families = `${DI},testing,${REL}`;
  const forgotten = auditorRun(t, families, [from(DI), ...answer, from(REL), clean(REL)]);
  assert.equal(forgotten.status, 2);
  assert.match(forgotten.stderr, /no auditor line names testing: write one above the lines of each auditor, also for one that sent nothing\. Put it above the answer that is in the file already, not at the end/);
  assert.equal(forgotten.report, null);
  // With the line in its place the silent auditor is named, and only that one.
  const right = auditorRun(t, families, [from(DI), from('testing'), ...answer, from(REL), clean(REL)]);
  assert.equal(right.status, 0, right.stderr);
  assert.match(right.report, /but 1 family got no answer \(orchestration-di\)/);
  // All that are missing are named at once.
  assert.match(auditorRun(t, families, [from(REL), clean(REL)]).stderr, /no auditor line names orchestration-di, testing: /);
});

test('an auditor line that cannot be right stops the run, so one inside the answer of an auditor never counts', (t) => {
  const both = `${DI},${REL}`;
  for (const [input, message] of [
    [[from('testing'), clean('testing')], /auditor\.jsonl line 1: the auditor line names "testing", which is not in --families/],
    [[from('nope')], /line 1: the auditor line names "nope", which is not in --families/],
    // An auditor of reliability that answers for the auditor of orchestration-di, before or after it.
    [[from(REL), clean(REL), from(DI), clean(DI), from(DI)], /line 5: the auditor line names "orchestration-di", and so does line 3/],
    [[from(REL), from(REL), clean(REL)], /line 2: the auditor line names "reliability", and so does line 1/],
    [[from(REL, REL)], /line 1: the auditor line names "reliability" twice/],
    [[clean(REL), from(DI), clean(DI)], /line 1: no auditor line stands before it, and line 2 is one/],
    [[from(REL), clean(DI), from(DI)], /clean line for family "orchestration-di" from the auditor of reliability/],
    [[from(DI), clean(DI), from(REL), clean(REL), finding('REL-001')], /an auditor sends the clean line or findings, never both/],
    [[{ auditor: REL }], /line 1: "auditor" must be a list of families/],
    [[{ auditor: [] }], /line 1: "auditor" must be a list of families/],
    [[{ auditor: [REL], note: 'x' }], /line 1: an auditor line holds only "auditor", not "note"/],
  ]) {
    const run = auditorRun(t, both, input);
    assert.equal(run.status, 2, JSON.stringify(input));
    assert.match(run.stderr, message);
    assert.equal(run.report, null);
  }
});

test('fan-out.md and both skills tell the orchestrator to write the auditor line, and to drop one from an answer', () => {
  const at = (...parts) => readFileSync(path.join(here, '..', ...parts), 'utf8');
  const collecting = at('references', 'fan-out.md').split('\n## Collecting the output\n')[1];
  assert.ok(collecting.includes('Before the lines of each auditor write one line with the families it has, `{"auditor": ["<family>", ...]}`.'));
  assert.ok(collecting.includes('Write it also for an auditor that sent nothing: when the file has one such line, each family of `--families` must stand in one'));
  assert.ok(collecting.includes('Only you write such a line: drop one that an auditor sent.'));
  assert.ok(collecting.includes('Put a line that you forgot above the answer of its auditor, never at the end of the file'));
  for (const text of [at('SKILL.md'), at('..', 'kanon-codebase-audit', 'SKILL.md')]) {
    assert.ok(text.includes('`{"auditor": ["<family>", ...]}`'));
    assert.ok(text.includes('When the message is about an `{"auditor": ...}` line, correct your own line or drop the one an auditor sent; do not re-prompt.'));
  }
  // The auditors are not told about it.
  for (const text of [at('references', 'auditor-contract.md'), at('..', 'kanon-codebase-audit', 'references', 'auditor-contract-codebase.md')]) assert.doesNotMatch(text, /"auditor"/);
});

test('prose from an auditor still exits 2', (t) => {
  const prose = 'No violations found. REL-001 applies only to batch imports and bulk jobs processing many records; neither assigned file does that.\n';
  assert.equal(cleanRun(t, 'reliability', prose).code, 2);
});

test('a malformed clean line throws from readAuditorLines', () => {
  assert.throws(() => readAuditorLines('{"clean": false, "family": "x"}\n', 'x.jsonl'), /x\.jsonl line 1: "clean" must be true/);
  assert.throws(() => readAuditorLines('{"clean": true}\n', 'x.jsonl'), /x\.jsonl line 1: a clean line needs "family"/);
  assert.throws(() => readAuditorLines('{"clean": true, "family": ""}\n', 'x.jsonl'), /x\.jsonl line 1: a clean line needs "family"/);
  assert.throws(() => readAuditorLines('{"clean": true, "family": "x", "id": "REL-001"}\n', 'x.jsonl'), /x\.jsonl line 1: a clean line holds only "clean" and "family", not "id"/);
  const ok = readAuditorLines('{"clean": true, "family": "x"}\n', 'x.jsonl');
  assert.deepEqual(ok.lines, []);
  assert.deepEqual(ok.cleanFamilies, ['x']);
});

test('a clean line for a family not in --families exits 2', (t) => {
  assert.equal(cleanRun(t, 'reliability', '{"clean":true,"family":"php-core"}\n').code, 2);
  assert.equal(cleanRun(t, 'none', '{"clean":true,"family":"reliability"}\n').code, 2);
});

test('parity: every active catalog entry parses to the catalog keyword and family', () => {
  const dir = path.join(repoRoot, 'kanon', 'catalog');
  const all = parseRules([coreRefs, phpRefs, laravelRefs, symfonyRefs, ...nextRefDirs]);
  const viewFamily = new Map(JSON.parse(readFileSync(path.join(dir, 'families.json'), 'utf8')).filter((f) => f.view).map((f) => [f.view, f.family]));
  let checked = 0;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'schema.json' && n !== 'families.json')) {
    const catalog = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    for (const section of catalog.sections) {
      for (const entry of section.entries) {
        if (typeof entry !== 'object' || !('id' in entry) || entry.status !== 'active') continue;
        const parsed = all.get(entry.id);
        assert.ok(parsed, `${entry.id} is missing from the references`);
        assert.equal(parsed.keyword, entry.keyword, `${entry.id} keyword`);
        // An entry of a viewed scope is rendered in the view's file, so the audit names its family by that file.
        assert.equal(parsed.family, viewFamily.get(entry.scope) ?? entry.family, `${entry.id} family`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 100, `checked ${checked} entries`);
});

test('framework family sets cover the catalog families exactly', () => {
  const rowsAll = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/families.json'), 'utf8'));
  const viewed = new Set(rowsAll.filter((f) => f.view !== undefined).map((f) => f.view));
  // A family counts once an active entry renders into its own reference: a family that holds only
  // candidates is registered but has no rule line to parse, so no framework lists it yet.
  const hasActiveRule = (family) => JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog', `${family}.json`), 'utf8')).sections
    .some((s) => s.entries.some((e) => e.status === 'active' && !viewed.has(e.scope)));
  const families = rowsAll.filter((f) => f.view !== undefined || hasActiveRule(f.family)).map((f) => f.family);
  assert.equal(FRAMEWORK_FAMILIES.laravel.length, 14);
  assert.deepEqual(FRAMEWORK_FAMILIES.php, ['core', 'php-core', 'reliability']);
  assert.equal(FRAMEWORK_FAMILIES.nextjs.length, 19);
  // node and nestjs are left out: typescript-kanon, node-kanon and nestjs-kanon are prose, not catalog families. Their own tests cover them.
  // vue and nuxt list core and the ts-* families (prose too) and, once it holds an active rule, each vue-* or nuxt-* family:
  // a test further down covers them.
  const fromCatalog = Object.entries(FRAMEWORK_FAMILIES).filter(([framework]) => !['node', 'nestjs', 'vue', 'nuxt'].includes(framework)).map(([, list]) => list);
  const all = fromCatalog.flat();
  assert.deepEqual([...new Set(all)].sort(), [...families].sort());
  // The core layer is required by every framework: a view row of families.json, with no prefix.
  const rows = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/families.json'), 'utf8'));
  assert.deepEqual(rows.filter((f) => f.view !== undefined), [{ family: 'core', reference: 'kanon/core-kanon/references/core.md', view: 'language-agnostic' }]);
  for (const [framework, list] of Object.entries(FRAMEWORK_FAMILIES)) assert.ok(list.includes('core'), framework);
  // php-core and reliability are shared by the PHP frameworks; no other family is shared with Next.js.
  const nextOnly = FRAMEWORK_FAMILIES.nextjs.filter((f) => f !== 'core' && all.filter((x) => x === f).length > 1);
  assert.deepEqual(nextOnly, []);
});

test('the node families are the rule files of typescript-kanon and node-kanon, and every rule has a keyword', () => {
  const [ts, node] = ['typescript-kanon', 'node-kanon'].map((name) => path.join(repoRoot, 'kanon', name, 'references'));
  const rules = [...parseRules([coreRefs, ts, node])];
  assert.deepEqual([...new Set(rules.map(([, rule]) => rule.family))].sort(), [...FRAMEWORK_FAMILIES.node].sort());
  assert.deepEqual(rules.filter(([, rule]) => rule.keyword === null).map(([id]) => id), []);
  // index.md of typescript-kanon shows an example entry with the id of a real rule.
  assert.match(readFileSync(path.join(ts, 'index.md'), 'utf8'), /^- `TS-001`/m);
  assert.equal(new Map(rules).get('TS-001').family, 'ts-types');
});

// ---- NestJS (#289) --------------------------------------------------------------------------

const tsRefs = path.join(repoRoot, 'kanon', 'typescript-kanon', 'references');
const nodeRefs = path.join(repoRoot, 'kanon', 'node-kanon', 'references');
const nestRefs = path.join(repoRoot, 'kanon', 'nestjs-kanon', 'references');
const nestFile = 'src/modules/orders/orders.module.ts';
const nestLines = [
  { id: 'NARCH-007', file: nestFile, line: 1, why: 'goes through a bus', fix: 'call the handler' },
  { id: 'NESTMOD-002', file: nestFile, line: 2, why: 'exports a handler', fix: 'export the facade' },
];

const nestAudit = (t, { framework = 'nestjs', refs = [coreRefs, tsRefs, nodeRefs, nestRefs], families = 'node-architecture,nestjs-modules' } = {}) => {
  const repo = makeRepo({ [nestFile]: fixtureText(nestFile) });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const dir = scratch(t);
  writeFileSync(path.join(dir, 'in.jsonl'), nestLines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const { value: code, messages } = quietly(() => main([
    '--framework', framework, ...refs.flatMap((r) => ['--references', r]), '--families', families, '--base', 'b', '--head', 'HEAD', '--repo', repo,
    '--input', path.join(dir, 'in.jsonl'), '--out-json', path.join(dir, 'f.json'), '--out-report', path.join(dir, 'r.md'),
  ]));
  const file = path.join(dir, 'f.json');
  const written = existsSync(file);
  return { code, errors: messages.join('\n'), file, out: written ? JSON.parse(readFileSync(file, 'utf8')) : null, report: written ? readFileSync(path.join(dir, 'r.md'), 'utf8') : null };
};

test('the nestjs families are the node families and one for each rule file of nestjs-kanon', () => {
  const families = readdirSync(nestRefs).filter((n) => n.endsWith('.md') && n !== 'index.md' && n !== 'guard-rows.md').map((n) => n.slice(0, -3));
  assert.deepEqual([...FRAMEWORK_FAMILIES.nestjs].sort(), [...FRAMEWORK_FAMILIES.node, ...families].sort());
  const rules = [...parseRules([nestRefs]).values()];
  assert.equal(rules.length, 53);
  // guard-rows.md is read too, and sorts first: a rule line in it would take the id from its topic file.
  assert.deepEqual([...new Set(rules.map((r) => r.family))].sort(), families.sort());
  assert.deepEqual(rules.filter((r) => r.keyword === null), []);
});

test('a nestjs run takes node and nestjs rules, each with the severity of its keyword', (t) => {
  const { code, errors, file, out, report } = nestAudit(t);
  assert.equal(code, 0, errors);
  assert.equal(out.run.framework, 'nestjs');
  assert.deepEqual(validateFindingsFile(file), []);
  assert.deepEqual(out.findings.map((f) => [f.id, f.family, f.severity, f.module]).sort(), [
    ['NARCH-007', 'node-architecture', 'med', 'orders'],
    ['NESTMOD-002', 'nestjs-modules', 'high', 'orders'],
  ]);
  assert.deepEqual(out.dropped, []);
  for (const id of ['NARCH-007', 'NESTMOD-002']) assert.ok(report.includes(id), id);
});

test('a node run drops a nestjs id', (t) => {
  const dropsWith = (refs) => {
    const { code, errors, out } = nestAudit(t, { framework: 'node', refs, families: 'node-architecture' });
    assert.equal(code, 0, errors);
    assert.deepEqual(out.findings.map((f) => f.id), ['NARCH-007']);
    return out.dropped.map((d) => [d.id, d.reason]);
  };
  assert.deepEqual(dropsWith([coreRefs, tsRefs, nodeRefs]), [['NESTMOD-002', 'ID is in no reference']]);
  assert.deepEqual(dropsWith([coreRefs, tsRefs, nodeRefs, nestRefs]), [['NESTMOD-002', 'family nestjs-modules is not part of a node audit']]);
});

test('framework nestjs without nestjs-kanon stops and names the packs to pass', (t) => {
  const { code, errors } = nestAudit(t, { refs: [coreRefs, tsRefs, nodeRefs] });
  assert.equal(code, 2);
  assert.match(errors, /hold no rules for nestjs-modules, nestjs-handlers, nestjs-http, nestjs-persistence, nestjs-testing, nestjs-tooling: pass every folder a nestjs audit needs \(core-kanon, typescript-kanon, node-kanon and nestjs-kanon\)/);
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
  assert.equal(parseKanonYml('mode: project-first\nai_policy: required\n').ai_policy, 'required');
  assert.equal(parseKanonYml('ai_policy: required\n').mode, null);
  assert.equal(parseKanonYml('mode: project-first\n').ai_policy, null);
  assert.throws(() => parseKanonYml('mode: project-first\nai_policy: optional\n'), /line 2: ai_policy must be required/);
  assert.throws(() => parseKanonYml('ai_policy: true\n'), /line 1: quote this value: true/);
  assert.throws(() => parseKanonYml('ai_policy:\n'), /line 1: ai_policy needs a value/);
  assert.throws(() => parseKanonYml('ai_policy: required\nai_policy: required\n'), /line 2: ai_policy given twice/);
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

test('departures.md in symfony-kanon/references holds no rule line, so every SYM rule comes from a topic file of the Symfony families', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-refs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'departures.md'), readFileSync(path.join(symfonyRefs, 'departures.md'), 'utf8'));
  assert.equal(parseRules([dir]).size, 0);
  const symfony = parseRules([symfonyRefs]);
  assert.equal(symfony.get('SYM-030').family, 'symfony-controllers');
  assert.equal(symfony.get('SYM-030').keyword, 'MUST NOT');
  const topics = FRAMEWORK_FAMILIES.symfony.filter((family) => family.startsWith('symfony-'));
  assert.equal(topics.length, 12);
  assert.deepEqual([...new Set([...symfony.values()].map((rule) => rule.family))].sort(), [...topics].sort());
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
      '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--kanon-yml', missing, '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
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
    '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--kanon-yml', yml, '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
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
  '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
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
  const bad = quietly(() => main(base(dir, ['--families', 'orchestration-di,symfony-di'])));
  assert.equal(bad.value, 2);
  assert.ok(bad.messages.some((m) => m.includes('"symfony-di"')));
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
  const symfony = quietly(() => main(['--families', 'symfony-di', '--framework', 'symfony', ...base(dir).slice(2)]));
  assert.equal(symfony.value, 2);
  assert.ok(symfony.messages.some((m) => m.includes('symfony') && m.includes('hold no rules')));
  const noCore = quietly(() => cli(withoutRefs(base(dir), [coreRefs])));
  assert.equal(noCore.value, 2);
  assert.ok(noCore.messages.some((m) => m.includes('hold no rules for core') && m.includes('core-kanon')), noCore.messages.join('|'));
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
  assert.ok(loadedFamilies(rules).has('symfony-testing'));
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
  'mode: project-first\nai_policy: required\n',
  'ai_policy: required\n',
  'ai_policy: required\noverlay:\n  - id: ORCH-008\n    effect: adopt\n    evidence:\n      - a.php:1\n',
  'database: mysql\n',
  "mode: canon-first\ndatabase: 'postgresql'\n",
  'database: "mysql"\nsmall_tables:\n  - users\n  - public.plans\n',
  "small_tables:\n  - 'on'\n  - '2fa_codes'\n  - 'a$b'\n  - \"s$.t$\"\n",
  'database: mysql\r\nsmall_tables:\r\n  # c\r\n  - users\r\n\r\n  - plans\r\n',
  'small_tables:\n  - zeta\n  - alpha\nmode: canon-first\n',
  'small_tables:\n  - users\noverlay:\n  - id: ORCH-008\n    effect: adopt\n    evidence:\n      - a.php:1\n',
  'small_tables:\n  - users\n  - Users\n',
  "kanon_sha: '0123456789abcdef0123456789abcdef01234567'\n",
  'mode: canon-first\nkanon_sha: "0123456789abcdef0123456789abcdef01234567"\n',
  'kanon_sha: abcdef0123456789abcdef0123456789abcdef01\n',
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
  'database: sqlite\n',
  'database: MySQL\n',
  'database:\n',
  'database: mysql\ndatabase: mysql\n',
  'database: mysql # c\n',
  'database:\n  - mysql\n',
  'small_tables: users\n',
  "small_tables: '[]'\n",
  'small_tables: []\n',
  'small_tables:\n',
  'small_tables:\nmode: canon-first\n',
  'small_tables:\n  - users\n  - users\n',
  "small_tables:\n  - users\n  - 'users'\n",
  'small_tables:\n  - users\nsmall_tables:\n  - plans\n',
  'small_tables:\n  - a.b.c\n',
  'small_tables:\n  - a/b\n',
  'small_tables:\n  - a:b\n',
  "small_tables:\n  - 'a-b'\n",
  "small_tables:\n  - 'a b'\n",
  "small_tables:\n  - ''\n",
  "small_tables:\n  - '.a'\n",
  "small_tables:\n  - 'a.'\n",
  "small_tables:\n  - 'a`b'\n",
  "small_tables:\n  - 'caf\u00e9'\n",
  'small_tables:\n  - name: users\n',
  'small_tables:\n  - name:\n',
  'small_tables:\n  -\n',
  'small_tables:\n  - on\n',
  'small_tables:\n  - 2fa_codes\n',
  'small_tables:\n  - a$b\n',
  'small_tables:\n    - users\n',
  'small_tables:\n- users\n',
  'small_tables:\n  - users\n    more: 1\n',
  'small_tables:\n  - users\n      - plans\n',
  'kanon_sha: 0123456789abcdef0123456789abcdef01234567\n',
  "kanon_sha: '0123456789abcdef0123456789abcdef0123456'\n",
  "kanon_sha: '0123456789abcdef0123456789abcdef012345678'\n",
  "kanon_sha: '0123456789ABCDEF0123456789ABCDEF01234567'\n",
  "kanon_sha: '0123456'\n",
  "kanon_sha: ''\n",
  'kanon_sha:\n',
  "kanon_sha:\n  - '0123456789abcdef0123456789abcdef01234567'\n",
  "kanon_sha: '0123456789abcdef0123456789abcdef01234567'\nkanon_sha: '0123456789abcdef0123456789abcdef01234567'\n",
  "kanon_sha: '0123456789abcdef0123456789abcdef01234567' # c\n",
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
      assert.equal(js.value.ai_policy, expected[i].value.ai_policy ?? null, label);
      assert.equal(js.value.database, expected[i].value.database ?? null, label);
      assert.equal(js.value.kanon_sha, expected[i].value.kanon_sha ?? null, label);
      assert.deepEqual(js.value.small_tables, expected[i].value.small_tables ?? [], label);
      assert.deepEqual(js.value.overlay, expected[i].value.overlay ?? [], label);
    }
  }
});

test('kanon_sha changes nothing in the findings or the report', (t) => {
  const dir = scratch(t);
  const yml = path.join(dir, 'kanon.yml');
  const outputs = (text) => {
    writeFileSync(yml, text);
    assert.equal(cli(base(dir, ['--kanon-yml', yml])), 0);
    return [readFileSync(path.join(dir, 'findings.json'), 'utf8'), readFileSync(path.join(dir, 'report.md'), 'utf8')];
  };
  const overlay = fixture('project-first.kanon.yml');
  assert.deepEqual(outputs(`kanon_sha: '0123456789abcdef0123456789abcdef01234567'\n${overlay}`), outputs(overlay));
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

test('--kanon-yml-from replaces the base-ref wording in mode_source and the report header', (t) => {
  const dir = scratch(t);
  const outside = path.join(dir, 'overlays');
  mkdirSync(outside);
  const yml = path.join(outside, 'kanon.yml');
  const cases = [
    ['mode: project-first\n', yml, 'project-first'],
    ['', `${yml} is empty, canon-first by default`, 'canon-first'],
    ["overlay:\n  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - CLAUDE.md:1\n", `${yml} has no mode key, canon-first by default`, 'canon-first'],
  ];
  for (const [text, source, mode] of cases) {
    writeFileSync(yml, text);
    assert.equal(cli(base(dir, ['--kanon-yml', yml, '--kanon-yml-from', yml])), 0);
    const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
    assert.equal(result.run.mode, mode);
    assert.equal(result.run.mode_source, source);
    assert.ok(readFileSync(path.join(dir, 'report.md'), 'utf8').includes(`Mode: ${mode} (${source})`));
  }
});

test('--kanon-yml-from without --kanon-yml is exit 2', (t) => {
  const dir = scratch(t);
  const result = quietly(() => cli(base(dir, ['--kanon-yml-from', '/x/kanon.yml'])));
  assert.equal(result.value, 2);
  assert.ok(result.messages.some((m) => m.includes('--kanon-yml-from needs --kanon-yml')));
  assert.equal(existsSync(path.join(dir, 'findings.json')), false);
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
  assert.ok(inherited.messages.some((m) => m.includes('--framework must be laravel, symfony, php, nextjs, node, nestjs, vue or nuxt')));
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
    '--framework', 'php', '--references', coreRefs, '--references', phpRefs, '--families', 'php-core,reliability', '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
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

// What must never reach report.md: C0 (newline allowed), DEL, C1, and the Unicode bidi controls.
const RAW_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

test('escape: an unusual file name is JSON-escaped in its code span and listed once under Unusual file names', () => {
  const names = ['app/A/a`b.php', 'app/A/new\nline.php', 'app/A/rlo\u202efdp.php'];
  const input = names.map((file, i) => ({ id: 'ORCH-008', file, line: 10 + i, why: `why ${i}`, fix: `fix ${i}` }));
  input.push({ id: 'ORCH-008', file: 'app/A/Normal.php', line: 12, why: 'why n', fix: 'fix n' });
  const { result } = run(null, 'laravel', input);
  assert.deepEqual(result.findings.map((f) => f.file), [...names, 'app/A/Normal.php']);
  const report = renderReport(result);
  assert.ok(report.includes('`"app/A/a\\u0060b.php":10`'));
  assert.ok(report.includes('`"app/A/new\\nline.php":11`'));
  assert.ok(report.includes('`"app/A/rlo\\u202efdp.php":12`'));
  assert.ok(report.includes('`app/A/Normal.php:12`'));
  assert.match(report, /^### Unusual file names \(3\)$/m);
  assert.match(report, /^These names hold control characters or a backtick, so they are shown JSON-escaped\.$/m);
  assert.ok(report.includes('- `"app/A/a\\u0060b.php"`\n- `"app/A/new\\nline.php"`\n- `"app/A/rlo\\u202efdp.php"`\n'));
  assert.ok(report.indexOf('### Unusual file names') < report.indexOf('**Verdict:**'));
  assert.doesNotMatch(report, RAW_CONTROL);
  assert.doesNotMatch(renderReport(run(null).result), /Unusual file names/);
  assert.equal(result.findings[1].file, 'app/A/new\nline.php');
});

test('escape: helpers leave a normal path as it was and escape prose control characters in place', () => {
  assert.equal(unusualName('app/X.php'), false);
  assert.equal(nameSpan('app/X.php'), '`app/X.php`');
  assert.equal(locationSpan('app/X.php', 12), '`app/X.php:12`');
  assert.equal(locationSpan('a`b.php', 3), '`"a\\u0060b.php":3`');
  assert.equal(proseText('keep `code` \u202e\u001b\u0085\u009b\u007f'), 'keep `code` \\u202e\\u001b\\u0085\\u009b\\u007f');
});

test('escape: no raw control or bidi character from any field reaches report.md through the CLI', (t) => {
  const dir = scratch(t);
  const bad = '\u202e\u001b\u0085\u009b';
  const adoptId = [...rules].find(([id, r]) => id !== 'ORCH-008' && r.family === 'orchestration-di')[0];
  const input0 = `app/A/f${bad}.php`;
  const input1 = `app/A/g${bad}.php`;
  const input = [
    { id: 'ORCH-008', file: `app/A/f${bad}.php`, line: 3, why: `why ${bad}`, fix: `fix ${bad}`, justification: `just ${bad}` },
    { id: adoptId, file: `app/A/g${bad}.php`, line: 4, why: `why2 ${bad}`, fix: `fix2 ${bad}`, justification: `just2 ${bad}` },
    { id: `NOPE-${bad}`, file: `app/A/h${bad}.php`, line: 5, why: 'w', fix: 'f' },
    { id: 'ORCH-008', file: `app/A/f${bad}.php`, line: 3, why: 'again', fix: 'again' },
  ];
  const inputPath = path.join(dir, 'in.jsonl');
  writeFileSync(inputPath, input.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const yml = path.join(dir, 'kanon.yml');
  const ymlBad = '\u202e\u200f'; // kanon.yml refuses C0, C1 and the line separators, bidi controls get through
  writeFileSync(
    yml,
    `mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: change\n    rule: 'rule ${ymlBad}'\n    evidence:\n      - CLAUDE.md:1\n  - id: ${adoptId}\n    effect: adopt\n    rule: 'adopt ${ymlBad}'\n    evidence:\n      - CLAUDE.md:1\n  - id: 'GONE-${ymlBad}'\n    effect: adopt\n    evidence:\n      - CLAUDE.md:1\n`
  );
  const args = base(dir, ['--kanon-yml', yml, '--note', `note ${bad}`]);
  args[args.indexOf('--input') + 1] = inputPath;
  args[args.indexOf('--head') + 1] = `h${bad}`;
  args[args.indexOf('--repo') + 1] = dir;
  args.push('--worktree');
  for (const input of [input0, input1]) {
    mkdirSync(path.dirname(path.join(dir, input)), { recursive: true });
    writeFileSync(path.join(dir, input), fixtureText(input));
  }
  assert.equal(cli(args), 0);
  const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.doesNotMatch(report, RAW_CONTROL);
  const expected = [
    '### Suggestions',
    '### Dropped',
    '### Unusual file names (3)',
    'Note: note \\u202e\\u001b\\u0085\\u009b',
    'Note: overlay entry GONE-\\u202e\\u200f names no rule',
    '(rule \\u202e\\u200f)',
    '(adopt \\u202e\\u200f)',
    'just2 \\u202e\\u001b\\u0085\\u009b',
    'NOPE-\\u202e\\u001b\\u0085\\u009b',
    '..h\\u202e\\u001b\\u0085\\u009b',
    'duplicate of ORCH-008 at app/A/f\\u202e\\u001b\\u0085\\u009b.php:3',
  ];
  for (const part of expected) assert.ok(report.includes(part), part);
  const stored = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.equal(stored.findings[0].why, `why ${bad}`);
  assert.equal(stored.findings[0].file, `app/A/f${bad}.php`);
  assert.equal(stored.run.head, `h${bad}`);
  assert.equal(stored.dropped.length, 2);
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
  assert.equal(parsed.lines[0].file, 'app/A/B.php');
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

// ---- the core layer (#261) -----------------------------------------------------------------

const coreRule = (id) => parseRules([coreRefs]).get(id);

test('core: a plain-PHP run and a Next.js run each audit the moved rules and report them under the family core', (t) => {
  const dir = scratch(t);
  const input = path.join(dir, 'auditor.jsonl');
  const out = { json: path.join(dir, 'findings.json'), md: path.join(dir, 'report.md') };

  writeFileSync(input, [{ id: 'PHP-055', file: 'src/Clock.php', line: 9, why: 'caller must ensure the zone is set', fix: 'guard it' }].map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.equal(main([
    '--framework', 'php', '--references', coreRefs, '--references', phpRefs, '--families', 'core', '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
    '--input', input, '--out-json', out.json, '--out-report', out.md,
  ]), 0);
  const php = JSON.parse(readFileSync(out.json, 'utf8'));
  assert.deepEqual(php.findings.map((f) => [f.id, f.family, f.keyword, f.severity]), [['PHP-055', 'core', 'MUST NOT', 'high']]);
  assert.deepEqual(php.run.families_audited, ['core']);

  writeFileSync(input, [nextLine('DESIGN-011', { file: 'src/features/billing/utils/price.ts' })].map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.equal(main(nextCli(dir, [coreRefs, ...nextRefDirs], ['--families', 'core'])), 0);
  const next = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.deepEqual(next.findings.map((f) => [f.id, f.family, f.keyword, f.severity]), [['DESIGN-011', 'core', 'SHOULD', 'med']]);
  assert.deepEqual(validateFindingsFile(path.join(dir, 'findings.json')), []);
});

test('core: an overlay entry keyed by a moved ID still applies, and the moved IDs keep the prefix of their own family', () => {
  const rules = parseRules([coreRefs, phpRefs]);
  assert.equal(rules.get('PHP-055').family, 'core');
  assert.equal(rules.get('PHP-001').family, 'php-core');
  const overlay = parseKanonYml('mode: project-first\noverlay:\n  - id: PHP-055\n    effect: "off"\n');
  const result = buildFindings({
    framework: 'php', rules, overlay, lines: [{ id: 'PHP-055', file: 'src/A.php', line: 3, why: 'w', fix: 'f' }],
    base: 'b', head: 'h', modeSource: 's', families: ['core'],
  });
  assert.deepEqual(result.findings.map((f) => [f.id, f.kind, f.overlay]), [['PHP-055', 'suggestion', 'off']]);
  assert.equal(coreRule('DESIGN-001').family, 'core');
  assert.equal(coreRule('PHP-001'), undefined);
});

// ---- Next.js (#187) ------------------------------------------------------------------------

const nextRules = parseRules([coreRefs, ...nextRefDirs]);
const nextRun = (input, yml = null, families = ['data-and-rendering', 'access-and-security']) => {
  const overlay = yml === null ? null : parseKanonYml(yml);
  return {
    overlay,
    result: buildFindings({ framework: 'nextjs', rules: nextRules, overlay, lines: input, base: 'abc123', head: 'def456', modeSource: 'test', families }),
  };
};
const nextLine = (id, extra = {}) => ({ id, file: 'src/features/billing/hooks/useBilling.ts', line: 7, why: 'w', fix: 'f', ...extra });

test('nextjs: the three references folders load every Next.js family and nothing else', () => {
  assert.deepEqual([...loadedFamilies(nextRules)].sort(), [...FRAMEWORK_FAMILIES.nextjs].sort());
  assert.equal(nextRules.get('DATA-003').family, 'data-and-rendering');
});

test('parseRules records every bold keyword of a rule line, in order, and keyword stays the first', () => {
  assert.deepEqual(nextRules.get('DATA-003').keywords, ['MUST', 'SHOULD']);
  assert.deepEqual(nextRules.get('DATA-065').keywords, ['MUST', 'SHOULD']);
  assert.deepEqual(nextRules.get('ACCESS-011').keywords, ['SHOULD', 'MUST NOT', 'MUST']);
  for (const id of ['DATA-003', 'DATA-065', 'ACCESS-011']) assert.equal(nextRules.get(id).keyword, nextRules.get(id).keywords[0]);
});

test('keyword: absent means the first bold keyword, a bold keyword of the line sets the severity', () => {
  const cases = [
    ['DATA-003', undefined, 'MUST', 'high'],
    ['DATA-003', 'MUST', 'MUST', 'high'],
    ['DATA-003', 'SHOULD', 'SHOULD', 'med'],
    ['DATA-065', undefined, 'MUST', 'high'],
    ['DATA-065', 'MUST', 'MUST', 'high'],
    ['DATA-065', 'SHOULD', 'SHOULD', 'med'],
    ['ACCESS-011', undefined, 'SHOULD', 'med'],
    ['ACCESS-011', 'MUST NOT', 'MUST NOT', 'high'],
    ['ACCESS-011', 'MUST', 'MUST', 'high'],
    ['ACCESS-011', 'SHOULD', 'SHOULD', 'med'],
  ];
  for (const [id, keyword, expectKeyword, expectSeverity] of cases) {
    const { result } = nextRun([nextLine(id, keyword === undefined ? {} : { keyword })]);
    assert.equal(result.dropped.length, 0, `${id} ${keyword}`);
    assert.equal(result.findings[0].keyword, expectKeyword, `${id} ${keyword}`);
    assert.equal(result.findings[0].severity, expectSeverity, `${id} ${keyword}`);
    assert.deepEqual(validate(schema(), result), []);
  }
  const justified = nextRun([nextLine('DATA-065', { keyword: 'SHOULD', justification: 'see the PR description' })]).result;
  assert.equal(justified.findings[0].severity, 'low');
});

test('keyword: one that is not a bold keyword of the rule line drops the line with a reason', () => {
  for (const [id, keyword] of [['DATA-003', 'MAY'], ['DATA-065', 'MUST NOT'], ['ACCESS-011', 'SHOULD NOT'], ['DATA-003', 'must'], ['DATA-003', '']]) {
    const { result } = nextRun([nextLine(id, { keyword })]);
    assert.equal(result.findings.length, 0, `${id} ${keyword}`);
    assert.equal(result.dropped.length, 1);
    assert.match(result.dropped[0].reason, new RegExp(`keyword ${JSON.stringify(keyword).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is not a bold keyword of ${id}`));
    assert.deepEqual(validate(schema(), result), []);
  }
  assert.throws(() => readAuditorLines('{"id":"DATA-003","file":"a","line":1,"why":"w","fix":"f","keyword":3}\n', 'x.jsonl'), /x\.jsonl line 1: "keyword" must be a string/);
});

test('keyword: a Laravel and a Symfony rule with several bold keywords take the field too', () => {
  const several = (family) => [...rules].filter(([, r]) => r.family === family && r.keywords.length > 1);
  const [id, rule] = several('orchestration-di')[0] ?? several('architecture')[0] ?? several('testing')[0];
  assert.ok(id, 'a Laravel rule with several bold keywords');
  const second = rule.keywords.find((k) => k !== rule.keywords[0]) ?? rule.keywords[1];
  const line = { id, file: 'app/Modules/Billing/A.php', line: 4, why: 'w', fix: 'f' };
  const absent = buildFindings({ framework: 'laravel', rules, overlay: null, lines: [line], base: 'b', head: 'h', modeSource: 's' });
  assert.equal(absent.findings[0].keyword, rule.keywords[0]);
  const given = buildFindings({ framework: 'laravel', rules, overlay: null, lines: [{ ...line, keyword: second }], base: 'b', head: 'h', modeSource: 's' });
  assert.equal(given.findings[0].keyword, second);
  assert.equal(given.findings[0].severity, severityOf(second, undefined));
  const bad = buildFindings({ framework: 'laravel', rules, overlay: null, lines: [{ ...line, keyword: 'NOPE' }], base: 'b', head: 'h', modeSource: 's' });
  assert.equal(bad.findings.length, 0);
  assert.match(bad.dropped[0].reason, /is not a bold keyword of/);
  const sym = [...rules].find(([, r]) => r.family.startsWith('symfony-') && r.keywords.length > 1);
  assert.ok(sym, 'a Symfony rule with several bold keywords');
  assert.ok([...rules].filter(([, r]) => r.keywords.length > 1).length > 100);
});

test('nextjs: an id in no loaded rule file is dropped and listed, and a PHP rule id is not a Next.js rule', () => {
  const { result } = nextRun([nextLine('ZZZ-999'), nextLine('ORCH-008')]);
  assert.equal(result.findings.length, 0);
  assert.deepEqual(result.dropped.map((d) => d.id), ['ZZZ-999', 'ORCH-008']);
  assert.match(result.dropped[0].reason, /no reference/);
  const withPhp = buildFindings({ framework: 'nextjs', rules: parseRules([...nextRefDirs, laravelRefs]), overlay: null, lines: [nextLine('ORCH-008')], base: 'b', head: 'h', modeSource: 's' });
  assert.match(withPhp.dropped[0].reason, /orchestration-di is not part of a nextjs audit/);
});

test('moduleOf: nextjs gives the feature name for src/features/<name>/..., null elsewhere; PHP is unchanged', () => {
  assert.equal(moduleOf('src/features/x/a.ts', 'nextjs'), 'x');
  assert.equal(moduleOf('./src/features/billing/hooks/useBilling.ts', 'nextjs'), 'billing');
  assert.equal(moduleOf('app/page.tsx', 'nextjs'), null);
  assert.equal(moduleOf('src/lib/api.ts', 'nextjs'), null);
  assert.equal(moduleOf('src/features/a.ts', 'nextjs'), null);
  assert.equal(moduleOf('app/Modules/Billing/A.php', 'laravel'), 'Billing');
  assert.equal(moduleOf('src/Controller/Z.php', 'symfony'), 'Controller');
  assert.equal(moduleOf('app/Modules/Billing/A.php'), 'Billing');
  assert.equal(moduleOf('src/features/x/a.ts', 'laravel'), 'features');
});

test('moduleOf: node gives the module of src/modules/<name>/..., with the package folder in front in a monorepo', () => {
  assert.equal(moduleOf('src/modules/orders/place-order/place-order.handler.ts', 'node'), 'orders');
  assert.equal(moduleOf('./apps/api/src/modules/orders/index.ts', 'node'), 'apps/api/orders');
  assert.equal(moduleOf('apps/worker/src/modules/orders/index.ts', 'node'), 'apps/worker/orders');
  for (const file of ['src/main.ts', 'src/shared/clock.ts', 'src/modules/index.ts', 'package.json', 'modules/orders/a.ts']) assert.equal(moduleOf(file, 'node'), null, file);
});

test('moduleOf: nestjs has the module layout of node', () => {
  assert.equal(moduleOf('src/modules/orders/orders.module.ts', 'nestjs'), 'orders');
  assert.equal(moduleOf('./apps/api/src/modules/orders/index.ts', 'nestjs'), 'apps/api/orders');
  for (const file of ['src/main.ts', 'src/app.module.ts', 'src/modules/index.ts']) assert.equal(moduleOf(file, 'nestjs'), null, file);
});

test('nextjs: canon-first reports a change-overlay rule as a finding, project-first as a suggestion', () => {
  const yml = (mode) => `mode: ${mode}\noverlay:\n  - id: DATA-003\n    effect: change\n    rule: "Our pages read searchParams"\n`;
  const canon = nextRun([nextLine('DATA-003'), nextLine('DATA-001')], yml('canon-first'));
  assert.equal(canon.result.run.mode, 'canon-first');
  assert.deepEqual(canon.result.findings.map((f) => [f.id, f.kind, f.overlay]), [['DATA-003', 'finding', 'change'], ['DATA-001', 'finding', null]]);
  const project = nextRun([nextLine('DATA-003'), nextLine('DATA-001')], yml('project-first'));
  assert.deepEqual(project.result.findings.map((f) => [f.id, f.kind]), [['DATA-003', 'suggestion'], ['DATA-001', 'finding']]);
  assert.deepEqual(validate(schema(), project.result), []);
  assert.match(renderReport(project.result, project.overlay), /### Suggestions \(project rule wins\)/);
  assert.match(renderReport(canon.result, canon.overlay), /Framework: nextjs\./);
});

const nextCli = (dir, refs, extra = []) => [
  '--framework', 'nextjs', ...refs.flatMap((r) => ['--references', r]), '--base', 'b', '--head', 'h', '--repo', fixtureRepo,
  '--input', path.join(dir, 'auditor.jsonl'), '--out-json', path.join(dir, 'findings.json'), '--out-report', path.join(dir, 'report.md'), ...extra,
];

test('nextjs CLI: all three folders pass and validate, families_audited lists only the families spawned, canon-first by default', (t) => {
  const dir = scratch(t);
  const sentry = [...nextRules].find(([, r]) => r.family === 'sentry')[0];
  writeFileSync(path.join(dir, 'auditor.jsonl'), [nextLine('DATA-003', { keyword: 'SHOULD' }), nextLine(sentry), nextLine('ZZZ-999')].map((l) => JSON.stringify(l)).join('\n') + '\n');
  assert.equal(main(nextCli(dir, [coreRefs, ...nextRefDirs], ['--families', 'data-and-rendering,sentry', '--note', 'Not applied (condition): DATA-001 (cacheComponents: true)'])), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.equal(result.run.framework, 'nextjs');
  assert.deepEqual(result.run.families_audited, ['data-and-rendering', 'sentry']);
  assert.equal(result.run.mode, 'canon-first');
  assert.deepEqual(result.findings.map((f) => [f.id, f.severity, f.module]), [['DATA-003', 'med', 'billing'], [sentry, result.findings[1].severity, 'billing']]);
  assert.equal(result.dropped.length, 1);
  assert.deepEqual(validateFindingsFile(path.join(dir, 'findings.json')), []);
  const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(report, /Mode: canon-first \(default: no \.ai\/kanon\.yml at b\)\. Framework: nextjs\./);
  assert.match(report, /^Families audited: data-and-rendering, sentry\.$/m);
  assert.match(report, /^Note: Not applied \(condition\): DATA-001/m);
  assert.match(report, /### Dropped/);
  const bad = quietly(() => main(nextCli(dir, [coreRefs, ...nextRefDirs], ['--families', 'data-and-rendering,orchestration-di'])));
  assert.equal(bad.value, 2);
  assert.ok(bad.messages.some((m) => m.includes('"orchestration-di" is not a nextjs family')));
});

test('nextjs CLI: a --references folder left out stops the run and names the missing families and the three folders', (t) => {
  const dir = scratch(t);
  writeFileSync(path.join(dir, 'auditor.jsonl'), '');
  const cases = [
    [[coreRefs, nextRefs, nextRefDirs[2]], 'axios, cmdk, heroicons, mutation-testing, plausible, radix, sentry, syntax-highlighting, turnstile, untrusted-content'],
    [[coreRefs, nextRefs, nextRefDirs[1]], 'cloudflare'],
    [nextRefDirs, 'core'],
    [[coreRefs, nextRefDirs[1], nextRefDirs[2]], 'structure, data-and-rendering, types-and-tests, ui-a11y-seo, design-principles, access-and-security, tooling'],
  ];
  for (const [refs, missing] of cases) {
    const result = quietly(() => main(nextCli(dir, refs, ['--families', 'none'])));
    assert.equal(result.value, 2);
    assert.ok(result.messages.some((m) => m.includes(`hold no rules for ${missing}`) && m.includes('nextjs-kanon/references/add-ons') && m.includes('nextjs-kanon/references/overlays')), result.messages.join('|'));
  }
  assert.equal(main(nextCli(dir, [coreRefs, ...nextRefDirs], ['--families', 'none'])), 0);
});

// ---- Next.js audit: detection, routing and "Not applied (condition)" (#187) -----------------
// The OLD procedure is the one `kanon/nextjs-kanon-audit/SKILL.md` carried before #187 (steps 1 to 3 at bbaa186 and its
// successors up to this change): the detection table, the routing calls and the Condition handling, copied below as data
// and git argument lists. The NEW procedure reads the detection table out of fan-out.md and runs the routing calls that
// fan-out.md gives. Both run on one fixture repo; the test asserts they agree and pins the expected values.

const nextFixture = path.join(repoRoot, 'kanon', 'scripts', 'fixtures', 'nextjs-app');
const fanOutMd = readFileSync(path.join(here, '..', 'references', 'fan-out.md'), 'utf8');
const IGNORES = [
  'node_modules/**', '.next/**', '.open-next/**', '.wrangler/**', '.claude/worktrees/**', 'next-env.d.ts', '**/*.tsbuildinfo',
].map((g) => `:(exclude,top,glob)${g}`);
const CORE = ['structure', 'data-and-rendering', 'types-and-tests', 'ui-a11y-seo', 'design-principles', 'access-and-security', 'tooling'];

const sh = (cwd, args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { status: r.status, out: r.stdout.trim() === '' ? [] : r.stdout.trim().split('\n') };
};
const frontmatterPaths = (file) => {
  const head = readFileSync(file, 'utf8').split('\n---\n')[0];
  return [...head.matchAll(/^ {2}- '([^']+)'$/gm)].map((m) => m[1]);
};
const refFile = (name) => {
  for (const dir of nextRefDirs) if (existsSync(path.join(dir, `${name}.md`))) return path.join(dir, `${name}.md`);
  throw new Error(`no reference for ${name}`);
};
const factsOf = (text) => ({
  cache: /\bcacheComponents\s*:\s*true\b/.test(text),
  compiler: /\breactCompiler\s*:\s*(?!false\b|null\b|undefined\b)\S/.test(text) && !/\bcompilationMode\s*:\s*['"]annotation['"]/.test(text),
});

// The detection table of the old nextjs-kanon-audit SKILL.md, step 2.
const LEGACY_DETECTIONS = [
  ['untrusted-content', { deps: ['react-markdown', 'rehype-sanitize', 'dompurify', 'isomorphic-dompurify', 'sanitize-html'] }],
  ['syntax-highlighting', { deps: ['react-syntax-highlighter'] }],
  ['sentry', { deps: ['@sentry/nextjs'] }],
  ['turnstile', { grep: 'challenges\\.cloudflare\\.com/turnstile' }],
  ['radix', { deps: ['@radix-ui/*'] }],
  ['heroicons', { deps: ['@heroicons/react'] }],
  ['plausible', { grep: 'plausible\\.io/js' }],
  ['axios', { deps: ['axios'] }],
  ['cmdk', { deps: ['cmdk'] }],
  ['mutation-testing', { deps: ['@stryker-mutator/core'] }],
  ['cloudflare', { deps: ['@opennextjs/cloudflare'], wrangler: true }],
];

// The same table, read from the Next.js section of fan-out.md.
function detectionsFromFanOut() {
  const rows = fanOutMd.split('\n').filter((l) => /^\| `(?:add-ons|overlays)\/[a-z-]+\.md` \|/.test(l));
  return rows.map((row) => {
    const [, file, when] = /^\| `(?:add-ons|overlays)\/([a-z-]+)\.md` \| (.*) \|$/.exec(row);
    const rule = {};
    const grep = /`git grep -lE '([^']+)' <head> -- ':\(top\)src' ':\(top\)app'`/.exec(when);
    if (grep) rule.grep = grep[1];
    else {
      rule.deps = [...when.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((t) => !t.startsWith('git '));
      if (when.includes('`git cat-file -e <head>:wrangler.jsonc`')) rule.wrangler = true;
    }
    return [file, rule];
  });
}

function dependencies(repo, dirty) {
  const text = dirty ? readFileSync(path.join(repo, 'package.json'), 'utf8') : sh(repo, ['show', 'HEAD:package.json']).out.join('\n');
  const pkg = JSON.parse(text);
  return new Set(['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(pkg[k] ?? {})));
}

function detect(table, repo, dirty) {
  const deps = dependencies(repo, dirty);
  const matching = (name) => (name.endsWith('/*') ? [...deps].find((d) => d.startsWith(name.slice(0, -1))) : deps.has(name) ? name : undefined);
  const applied = [];
  const notApplied = [];
  for (const [file, rule] of table) {
    let found = null;
    if (rule.deps) found = rule.deps.map(matching).find((d) => d !== undefined) ?? null;
    if (found === null && rule.grep) {
      const args = dirty
        ? ['grep', '--untracked', '-lE', rule.grep, '--', ':(top)src', ':(top)app']
        : ['grep', '-lE', rule.grep, 'HEAD', '--', ':(top)src', ':(top)app'];
      const hit = sh(repo, args);
      if (hit.status === 0 && hit.out.length > 0) found = hit.out[0].replace(/^HEAD:/, '');
    }
    if (found === null && rule.wrangler) {
      const exists = dirty
        ? sh(repo, ['ls-files', '--cached', '--others', '--exclude-standard', '--', ':(top)wrangler.jsonc']).out.length > 0
        : sh(repo, ['cat-file', '-e', 'HEAD:wrangler.jsonc']).status === 0;
      if (exists) found = 'wrangler.jsonc';
    }
    (found === null ? notApplied : applied).push(found === null ? file : `${file} (${found})`);
  }
  return { applied, notApplied };
}

function stackFacts(repo, dirty) {
  const config = sh(repo, ['ls-files', '--', ':(top)next.config.*']).out[0];
  const text = dirty ? readFileSync(path.join(repo, config), 'utf8') : sh(repo, ['show', `HEAD:${config}`]).out.join('\n');
  return factsOf(text);
}

function changedFiles(repo, base, dirty) {
  const diff = dirty ? ['diff', '--name-only', '--diff-filter=d', base, '--'] : ['diff', '--name-only', '--diff-filter=d', `${base}...HEAD`, '--'];
  const files = sh(repo, [...diff, ...IGNORES]).out;
  if (dirty) files.push(...sh(repo, ['ls-files', '--others', '--exclude-standard', '--', ...IGNORES]).out);
  return files.sort();
}

function route(repo, base, dirty, ruleFiles) {
  const routed = {};
  for (const name of ruleFiles) {
    const specs = frontmatterPaths(refFile(name)).map((g) => `:(top,glob)${g}`);
    const diff = dirty ? ['diff', '--name-only', '--diff-filter=d', base, '--'] : ['diff', '--name-only', '--diff-filter=d', `${base}...HEAD`, '--'];
    const files = sh(repo, [...diff, ...specs, ...IGNORES]).out;
    if (dirty) files.push(...sh(repo, ['ls-files', '--others', '--exclude-standard', '--', ...specs, ...IGNORES]).out);
    routed[name] = files.sort();
  }
  return routed;
}

// OLD: auditors read the `- Condition:` lines of the rule files they were given. NEW: the orchestrator reads the catalog.
const holds = (condition, facts) => {
  if (/Cache Components is off/.test(condition)) return !facts.cache;
  if (/React Compiler is on/.test(condition)) return facts.compiler;
  throw new Error(`unknown condition: ${condition}`);
};
function notAppliedFromReferences(ruleFiles, facts) {
  const ids = [];
  for (const name of ruleFiles) {
    let id = null;
    for (const line of readFileSync(refFile(name), 'utf8').split('\n')) {
      const m = /^- `([A-Z]+-[0-9]{3})`/.exec(line);
      if (m) id = m[1];
      const c = /^ {2}- Condition: (.*)$/.exec(line);
      if (c && id && !holds(c[1], facts)) ids.push(id);
    }
  }
  return ids.sort();
}
function notAppliedFromCatalog(ruleFiles, facts) {
  const ids = [];
  for (const name of ruleFiles) {
    const catalog = JSON.parse(readFileSync(path.join(repoRoot, 'kanon', 'catalog', `${name}.json`), 'utf8'));
    for (const section of catalog.sections) {
      for (const entry of section.entries) {
        if (typeof entry === 'object' && entry.status === 'active' && entry.condition && !holds(entry.condition, facts)) ids.push(entry.id);
      }
    }
  }
  return ids.sort();
}

function nextRepo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-next-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'app');
  cpSync(nextFixture, repo, { recursive: true });
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const put = (file, body) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), body);
  };
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  git('switch', '-q', '-c', 'feature');
  put('app/page.tsx', 'export default function HomePage() {\n  return <main>Home page</main>;\n}\n');
  put('src/features/billing/hooks/useBilling.ts', 'export const useBilling = () => 1;\n');
  put('package.json', readFileSync(path.join(repo, 'package.json'), 'utf8').replace('"dependencies": {', '"dependencies": {\n    "@radix-ui/react-dialog": "^1.1.0",'));
  put('app/layout.tsx', readFileSync(path.join(repo, 'app/layout.tsx'), 'utf8').replace('</head>', '  <script defer src="https://plausible.io/js/script.js" />\n      </head>'));
  put('pnpm-lock.yaml', "lockfileVersion: '9.0'\n# bumped\n");
  put('README.md', '# Fixture app\n\nChanged.\n');
  put('docs/guide.md', '# Guide\n\nChanged.\n');
  put('next-env.d.ts', '/// <reference types="next" />\n');
  put('tsconfig.tsbuildinfo', '{}\n');
  put('.next/cache.js', 'x\n');
  git('rm', '-q', 'src/lib/old.ts');
  git('mv', 'src/lib/old2.ts', 'src/lib/util.ts');
  git('add', '-A');
  git('add', '-f', '.next/cache.js');
  git('commit', '-q', '-m', 'head');
  return { repo, base, put };
}

const sides = (t) => {
  const { repo, base, put } = nextRepo(t);
  const old = LEGACY_DETECTIONS;
  const fresh = detectionsFromFanOut();
  const compute = (table, dirty, conditions) => {
    const { applied, notApplied } = detect(table, repo, dirty);
    const ruleFiles = [...CORE, ...applied.map((a) => a.split(' ')[0])];
    const facts = stackFacts(repo, dirty);
    return { applied, notApplied, facts, changed: changedFiles(repo, base, dirty), routed: route(repo, base, dirty, ruleFiles), notAppliedIds: conditions(ruleFiles, facts) };
  };
  const committed = { old: compute(old, false, notAppliedFromReferences), fresh: compute(fresh, false, notAppliedFromCatalog) };
  put('src/lib/api.ts', "import axios from 'axios';\n\nexport const api = axios.create({ baseURL: '/api', timeout: 5000 });\n");
  put('src/features/billing/store/billingStore.ts', 'export const billingStore = {};\n');
  put('wrangler.jsonc', '{ "name": "fixture" }\n');
  put('node_modules/pkg/index.js', 'x\n');
  const dirty = { old: compute(old, true, notAppliedFromReferences), fresh: compute(fresh, true, notAppliedFromCatalog) };
  return { committed, dirty, base };
};

test('nextjs routing: the fan-out.md detection table has the same eleven rows as the old audit', () => {
  assert.deepEqual(detectionsFromFanOut(), LEGACY_DETECTIONS);
  for (const needle of [
    "git grep -lE 'challenges\\.cloudflare\\.com/turnstile' <head> -- ':(top)src' ':(top)app'",
    "git ls-files --cached --others --exclude-standard -- ':(top)wrangler.jsonc'",
    "git ls-files --others --exclude-standard -- ':(top,glob)src/**' ':(top,glob)app/**' <ignores>",
    "git diff --name-only --diff-filter=d <base>...HEAD -- ':(top,glob)src/**' ':(top,glob)app/**' <ignores>",
    "':(exclude,top,glob)**/*.tsbuildinfo'",
  ]) assert.ok(fanOutMd.includes(needle), needle);
});

test('nextjs routing: old and new procedures give the same applicable rule files, routed files and Not applied ids', (t) => {
  const { committed, dirty } = sides(t);
  assert.deepEqual(committed.fresh, committed.old);
  assert.deepEqual(dirty.fresh, dirty.old);

  // Pinned values, so the two sides cannot agree on a wrong answer.
  assert.deepEqual(committed.fresh.applied, [
    'untrusted-content (react-markdown)', 'sentry (@sentry/nextjs)', 'turnstile (app/layout.tsx)', 'radix (@radix-ui/react-dialog)',
    'plausible (app/layout.tsx)', 'axios (axios)',
  ]);
  assert.deepEqual(committed.fresh.notApplied, ['syntax-highlighting', 'heroicons', 'cmdk', 'mutation-testing', 'cloudflare']);
  assert.deepEqual(dirty.fresh.applied.slice(-1), ['cloudflare (wrangler.jsonc)']);
  assert.deepEqual(committed.fresh.facts, { cache: true, compiler: false });
  assert.deepEqual(committed.fresh.notAppliedIds, ['DATA-001', 'DATA-003', 'DATA-005', 'DATA-006', 'DATA-007', 'DATA-065', 'DATA-067', 'DATA-072', 'DATA-073', 'DATA-074', 'STRUCT-029']);
  assert.deepEqual(committed.fresh.changed, [
    'README.md', 'app/layout.tsx', 'app/page.tsx', 'docs/guide.md', 'package.json', 'pnpm-lock.yaml', 'src/features/billing/hooks/useBilling.ts', 'src/lib/util.ts',
  ]);
  assert.deepEqual(dirty.fresh.changed, [
    'README.md', 'app/layout.tsx', 'app/page.tsx', 'docs/guide.md', 'package.json', 'pnpm-lock.yaml', 'src/features/billing/hooks/useBilling.ts',
    'src/features/billing/store/billingStore.ts', 'src/lib/api.ts', 'src/lib/util.ts', 'wrangler.jsonc',
  ]);
  const r = committed.fresh.routed;
  assert.deepEqual(r['design-principles'], ['app/layout.tsx', 'app/page.tsx', 'src/features/billing/hooks/useBilling.ts', 'src/lib/util.ts']);
  assert.deepEqual(r.tooling.includes('pnpm-lock.yaml') && r.tooling.includes('package.json'), true);
  const everyRouted = new Set(Object.values(r).flat());
  assert.deepEqual(committed.fresh.changed.filter((f) => !everyRouted.has(f)), ['README.md']);
  assert.equal(dirty.fresh.routed.cloudflare.includes('wrangler.jsonc'), true);
  assert.equal(dirty.fresh.routed.axios.includes('src/lib/api.ts'), true);

  if (process.env.KANON_SHOW_ROUTING) {
    const show = (label, side) => console.log(`\n== ${label}\n${JSON.stringify(side, null, 1)}`);
    for (const [scope, pair] of [['committed', committed], ['dirty tree', dirty]]) {
      show(`OLD nextjs-kanon-audit, ${scope}`, pair.old);
      show(`NEW fan-out.md, ${scope}`, pair.fresh);
    }
  }
});

test('nextjs conditions: the catalog condition fields and the Condition lines of the references name the same entries', () => {
  // core is a view of entries that stay in their own catalog files, which hold their conditions; core.md has none.
  assert.doesNotMatch(readFileSync(path.join(coreRefs, 'core.md'), 'utf8'), /^ {2}- Condition:/m);
  const files = FRAMEWORK_FAMILIES.nextjs.filter((f) => f !== 'core');
  for (const facts of [{ cache: true, compiler: false }, { cache: false, compiler: true }, { cache: false, compiler: false }, { cache: true, compiler: true }]) {
    assert.deepEqual(notAppliedFromCatalog(files, facts), notAppliedFromReferences(files, facts));
  }
  assert.deepEqual(notAppliedFromCatalog(files, { cache: false, compiler: true }), []);
});

// ---- Next.js audit: SKILL.md step 2, "Find the framework" (#187) ---------------------------

const skillMd = readFileSync(path.join(here, '..', 'SKILL.md'), 'utf8');
const laravelAndNext = path.join(repoRoot, 'kanon', 'scripts', 'fixtures', 'laravel-and-next');

// "Node run: yes" of the Node plan, "NestJS run: yes" of the NestJS plan.
function hasRun(repo, framework, name) {
  const out = mkdtempSync(path.join(tmpdir(), 'kanon-node-plan-'));
  // The NestJS plan has a run only when a file of a NestJS package changed: here the last commit is the change.
  const base = sh(repo, ['rev-parse', '-q', '--verify', 'HEAD~1']).status === 0 ? 'HEAD~1' : 'HEAD';
  try {
    const plan = spawnSync('node', [path.join(here, 'node-packages.mjs'), '--repo', repo, '--base', base, '--head', 'HEAD', '--out', out, '--framework', framework], { encoding: 'utf8' });
    assert.equal(plan.status, 0, plan.stderr);
    return plan.stdout.startsWith(`${name} run: yes`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// Step 2 as SKILL.md words it: the root composer.json and package.json and every go.mod at the head. `changed` holds the
// changed files. It runs the Node plan, not the Vue and Nuxt plans.
function frameworkOf(repo, changed = []) {
  const read = (file) => {
    const r = sh(repo, ['show', `HEAD:${file}`]);
    return r.status === 0 ? JSON.parse(r.out.join('\n')) : null;
  };
  const composer = read('composer.json');
  const pkg = read('package.json');
  const lists = (name) => ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => pkg?.[k] && name in pkg[k]);
  const next = lists('next');
  const goModules = sh(repo, ['ls-tree', '-r', '--name-only', 'HEAD']).out
    .filter((file) => path.posix.basename(file) === 'go.mod')
    .map((file) => path.posix.dirname(file))
    .filter((dir) => path.posix.basename(dir) !== 'tools');
  const rootGo = goModules.includes('.');
  const holdsGo = rootGo || goModules.some((dir) => changed.some((file) => file.startsWith(`${dir}/`)));
  if (composer === null && !next && hasRun(repo, 'node', 'Node')) return 'node';
  if (composer === null && !next && hasRun(repo, 'nestjs', 'NestJS')) return 'nestjs';
  if (composer === null && !next) return holdsGo ? 'stop: Go is not audited yet' : 'stop: not a Composer-based PHP repo, a Next.js app or a repo with a Node or TypeScript package';
  if (composer === null && lists('@nestjs/core')) return 'ask: audit it as nextjs or not';
  if (composer === null) return 'nextjs';
  if (next) return 'ask: PHP framework or nextjs';
  if (rootGo) return 'ask: PHP framework or Go, which is not audited yet';
  const require = composer.require ?? {};
  const laravel = 'laravel/framework' in require;
  const symfony = 'symfony/framework-bundle' in require;
  if (laravel && symfony) return 'ask: laravel or symfony';
  return laravel ? 'laravel' : symfony ? 'symfony' : 'php';
}

const committedRepo = (t, source, edit = () => {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-step2-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(source, dir, { recursive: true });
  edit(dir);
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'x']]) {
    assert.equal(spawnSync('git', args, { cwd: dir }).status, 0);
  }
  return dir;
};

test('step 2: package.json with next is nextjs, composer.json plus next stops and asks, peerDependencies alone do not count', (t) => {
  assert.equal(frameworkOf(committedRepo(t, nextFixture)), 'nextjs');
  assert.equal(frameworkOf(committedRepo(t, plainPhp)), 'php');
  const both = committedRepo(t, laravelAndNext);
  assert.equal(frameworkOf(both), 'ask: PHP framework or nextjs');
  const plainAndNext = committedRepo(t, laravelAndNext, (dir) => writeFileSync(path.join(dir, 'composer.json'), '{"require":{"php":"^8.3"}}\n'));
  assert.equal(frameworkOf(plainAndNext), 'ask: PHP framework or nextjs');
  const peerOnly = committedRepo(t, nextFixture, (dir) => writeFileSync(path.join(dir, 'package.json'), '{"peerDependencies":{"next":"^16.0.0"}}\n'));
  assert.equal(frameworkOf(peerOnly), 'node');
  const dev = committedRepo(t, nextFixture, (dir) => writeFileSync(path.join(dir, 'package.json'), '{"devDependencies":{"next":"^16.0.0"}}\n'));
  assert.equal(frameworkOf(dev), 'nextjs');
  const step2 = skillMd.slice(skillMd.indexOf('### 2. Find the framework'), skillMd.indexOf('### 3.'));
  assert.match(step2, /`peerDependencies` alone does not count/);
  assert.match(step2, /A root `composer.json` and `next` present: stop and ask the user which framework to audit/);
  assert.match(step2, /Do not audit both/);
});

test('step 2: node needs a Node or TypeScript package, and never comes from a repo with a root composer.json', (t) => {
  const withPackage = (source, pkg) => committedRepo(t, source, (dir) => writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(pkg)}\n`));
  const monorepo = path.join(here, 'fixtures', 'node-monorepo');
  assert.equal(frameworkOf(committedRepo(t, monorepo)), 'node');
  assert.equal(frameworkOf(withPackage(plainPhp, { name: 'assets', scripts: { start: 'node server.js' }, dependencies: { express: '5' } })), 'php');
  const only = (keep) => committedRepo(t, monorepo, (dir) => {
    for (const name of ['apps', 'packages', 'package.json', 'pnpm-workspace.yaml'].filter((n) => n !== keep)) rmSync(path.join(dir, name), { recursive: true });
  });
  assert.match(frameworkOf(only('pnpm-workspace.yaml')), /^stop/);
  assert.match(frameworkOf(withPackage(nextFixture, { dependencies: { next: '16', '@nestjs/core': '12' } })), /^ask/);
  // Without a Node or TypeScript package a NestJS package gives the framework.
  const nest = only('apps');
  for (const name of ['billing', 'web']) rmSync(path.join(nest, 'apps', name), { recursive: true });
  writeFileSync(path.join(nest, 'apps', 'api', 'src', 'added.ts'), 'export const added = 1;\n');
  for (const args of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'y']]) assert.equal(spawnSync('git', args, { cwd: nest }).status, 0);
  assert.equal(frameworkOf(nest), 'nestjs');
  const step2 = skillMd.slice(skillMd.indexOf('### 2. Find the framework'), skillMd.indexOf('### 3.'));
  assert.match(step2, /A root `composer.json` never gives a Node audit/);
  assert.match(step2, /`next` and `@nestjs\/core` both present in the root `package.json`: stop and ask/);
});

test('step 2: Go is found by the nearest go.mod, tools/go.mod does not count, and composer.json at the root with go.mod stops and asks', (t) => {
  const goMod = 'module example.com/app\n\ngo 1.27.0\n';
  const repo = (files) => {
    const dir = makeRepo({ 'README.md': 'x\n', ...files });
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  };
  const withGoMod = (source, folder = '.') => committedRepo(t, source, (dir) => {
    mkdirSync(path.join(dir, folder), { recursive: true });
    writeFileSync(path.join(dir, folder, 'go.mod'), goMod);
  });
  const goStop = 'stop: Go is not audited yet';
  const oldStop = /^stop: not a Composer-based PHP repo/;

  assert.equal(frameworkOf(repo({ 'go.mod': goMod }), ['README.md']), goStop);

  const nested = repo({ 'services/api/go.mod': goMod });
  assert.equal(frameworkOf(nested, ['services/api/cmd/main.go']), goStop);
  assert.match(frameworkOf(nested, ['README.md']), oldStop);
  assert.match(frameworkOf(nested, ['services/api-docs/x.md']), oldStop);

  assert.match(frameworkOf(repo({ 'tools/go.mod': goMod }), ['tools/gen/main.go']), oldStop);
  assert.equal(frameworkOf(repo({ 'tools/go.mod': goMod, 'go.mod': goMod }), ['tools/gen/main.go']), goStop);

  const workspace = repo({ 'go.work': 'go 1.27.0\n\nuse ./billing\n', 'billing/go.mod': goMod });
  assert.equal(frameworkOf(workspace, ['billing/main.go']), goStop);
  assert.match(frameworkOf(workspace, ['README.md']), oldStop);

  assert.equal(frameworkOf(withGoMod(plainPhp), ['main.go']), 'ask: PHP framework or Go, which is not audited yet');
  assert.equal(frameworkOf(withGoMod(plainPhp, 'services/api'), ['services/api/main.go']), 'php');
  assert.equal(frameworkOf(withGoMod(nextFixture), ['main.go']), 'nextjs');
  assert.equal(frameworkOf(withGoMod(path.join(here, 'fixtures', 'node-monorepo')), ['package.json']), 'node');

  const step2 = skillMd.slice(skillMd.indexOf('### 2. Find the framework'), skillMd.indexOf('### 3.'));
  assert.match(step2, /Go is not audited yet/);
  assert.match(step2, /A repository holds Go when a `go\.mod` exists at the root or in a folder above a changed file, not counting a `go\.mod` in a folder named `tools`\./);
  const step5 = skillMd.slice(skillMd.indexOf('### 5. Synthesize'), skillMd.indexOf('## A trial of candidate rules'));
  assert.match(step5, /--note 'Not covered: Go is not audited yet/);
});

// ---- cited line check (#412) ----------------------------------------------------------------

// base() already names the shared fixture repo; point it at another repo and at a head that resolves there.
const inRepo = (args, repo, head = 'HEAD') => {
  args[args.indexOf('--repo') + 1] = repo;
  args[args.indexOf('--head') + 1] = head;
  return args;
};

const lineRun = (t, { files, cited, extra = [], worktreeFiles = null }) => {
  const dir = scratch(t);
  const repo = makeRepo(files);
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  if (worktreeFiles !== null) for (const [file, text] of Object.entries(worktreeFiles)) writeFileSync(path.join(repo, file), text);
  const input = path.join(dir, 'auditor.jsonl');
  writeFileSync(input, cited.map(([file, line]) => JSON.stringify({ id: 'ORCH-008', file, line, why: 'w', fix: 'f' })).join('\n') + '\n');
  const args = inRepo(base(dir, ['--families', 'orchestration-di', ...extra]), repo);
  args[args.indexOf('--input') + 1] = input;
  const { value: code, messages } = quietly(() => main(args));
  const out = path.join(dir, 'findings.json');
  return { code, messages, result: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null, report: existsSync(path.join(dir, 'report.md')) ? readFileSync(path.join(dir, 'report.md'), 'utf8') : null };
};
const phpFile = 'class A\n{\n    public function testIt()\n    {\n        $x = 1;\n\n        return $x;\n    }\n}\n';

test('cited line: a blank line and a whitespace-only line are dropped with the line number, and the report lists them under Dropped', (t) => {
  const { code, result, report } = lineRun(t, { files: { 'src/A.php': phpFile.replace('        $x = 1;\n\n', '        $x = 1;\n  \t\n') }, cited: [['src/A.php', 6]] });
  assert.equal(code, 0);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.dropped.map((d) => [d.id, d.file, d.line, d.reason]), [['ORCH-008', 'src/A.php', 6, 'cited line 6 is blank']]);
  assert.match(report, /### Dropped/);
  assert.match(report, /cited line 6 is blank/);
  const { result: plain } = lineRun(t, { files: { 'src/A.php': phpFile }, cited: [['src/A.php', 6]] });
  assert.equal(plain.dropped[0].reason, 'cited line 6 is blank');
});

test('cited line: a line past the end of the file is dropped with the line count; a final newline adds no line', (t) => {
  const { code, result } = lineRun(t, { files: { 'src/A.php': phpFile }, cited: [['src/A.php', 10], ['src/A.php', 9], ['src/A.php', 99]] });
  assert.equal(code, 0);
  assert.deepEqual(result.findings.map((f) => f.line), [9]);
  assert.deepEqual(result.dropped.map((d) => d.reason), [
    'cited line 10 is past the end of the file (9 lines)',
    'cited line 99 is past the end of the file (9 lines)',
  ]);
});

test('cited line: a non-blank line is kept unchanged, with CRLF files and a file without a final newline', (t) => {
  const { code, result } = lineRun(t, { files: { 'src/A.php': phpFile, 'src/B.php': 'a\r\nb\r\nc' }, cited: [['src/A.php', 3], ['src/B.php', 3]] });
  assert.equal(code, 0);
  assert.deepEqual(result.findings.map((f) => [f.file, f.line, f.kind, f.severity]), [['src/A.php', 3, 'finding', result.findings[0].severity], ['src/B.php', 3, 'finding', result.findings[0].severity]]);
  assert.deepEqual(result.dropped, []);
  assert.deepEqual(splitLines(''), []);
  assert.deepEqual(splitLines('a\r\n\r\nb\n'), ['a', '', 'b']);
});

test('cited line: a missing file and a path outside --repo are dropped with a reason', (t) => {
  const { code, result } = lineRun(t, { files: { 'src/A.php': phpFile }, cited: [['src/Gone.php', 1], ['../outside.php', 1], ['/etc/hosts', 1], ['src', 1]] });
  assert.equal(code, 0);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.dropped.map((d) => d.reason), [
    'cited file is not at HEAD',
    'cited file is outside --repo',
    'cited file is outside --repo',
    'cited file is not at HEAD',
  ]);
  const worktree = lineRun(t, { files: { 'src/A.php': phpFile }, cited: [['src/Gone.php', 1], ['../outside.php', 1]], extra: ['--worktree'] });
  assert.deepEqual(worktree.result.dropped.map((d) => d.reason), ['cited file is not in the working tree', 'cited file is outside --repo']);
});

test('cited line: existing drop reasons keep priority over the line check', (t) => {
  const dir = scratch(t);
  const repo = makeRepo({ 'src/A.php': 'x\n\ny\n' });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const input = [
    { id: 'ZZZ-999', file: 'src/A.php', line: 2, why: 'w', fix: 'f' },
    { id: 'ORCH-008', file: 'src/A.php', line: 1, why: 'w', fix: 'f' },
    { id: 'ORCH-008', file: 'src/A.php', line: 1, why: 'w', fix: 'f' },
  ];
  const inputPath = path.join(dir, 'in.jsonl');
  writeFileSync(inputPath, input.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const args = inRepo(base(dir, ['--families', 'orchestration-di']), repo);
  args[args.indexOf('--input') + 1] = inputPath;
  assert.equal(main(args), 0);
  const result = JSON.parse(readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  assert.equal(result.findings.length, 1);
  assert.deepEqual(result.dropped.map((d) => d.reason), ['ID is in no reference', 'duplicate of ORCH-008 at src/A.php:1']);
});

test('cited line: buildFindings with no reader runs no line check', () => {
  const { result } = run(null, 'laravel', [{ id: 'ORCH-008', file: 'nowhere.php', line: 500, why: 'w', fix: 'f' }]);
  assert.equal(result.findings.length, 1);
});

test('--worktree reads the working tree: a line blank at HEAD with content on disk is kept with it and dropped without it', (t) => {
  const committed = 'a\n\nc\n';
  const files = { 'src/A.php': committed };
  const onDisk = { 'src/A.php': 'a\nnow has content\nc\n' };
  const withFlag = lineRun(t, { files, cited: [['src/A.php', 2]], worktreeFiles: onDisk, extra: ['--worktree'] });
  assert.equal(withFlag.code, 0);
  assert.deepEqual(withFlag.result.findings.map((f) => f.line), [2]);
  assert.deepEqual(withFlag.result.dropped, []);
  const without = lineRun(t, { files, cited: [['src/A.php', 2]], worktreeFiles: onDisk });
  assert.equal(without.code, 0);
  assert.deepEqual(without.result.findings, []);
  assert.equal(without.result.dropped[0].reason, 'cited line 2 is blank');
  const reverse = lineRun(t, { files: onDisk, cited: [['src/A.php', 2]], worktreeFiles: { 'src/A.php': committed }, extra: ['--worktree'] });
  assert.equal(reverse.result.dropped[0].reason, 'cited line 2 is blank');
});

test('--head that is not a commit in --repo exits 2 naming it, and --repo that is not a git repository exits 2', (t) => {
  const dir = scratch(t);
  const repo = makeRepo({ 'src/A.php': phpFile });
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const args = inRepo(base(dir, ['--families', 'orchestration-di']), repo, 'nosuchref');
  const noHead = quietly(() => main(args));
  assert.equal(noHead.value, 2);
  assert.ok(noHead.messages.some((m) => m.includes('--head nosuchref is not a commit')));
  assert.equal(existsSync(path.join(dir, 'findings.json')), false);
  const plain = scratch(t);
  const args2 = inRepo(base(dir, ['--families', 'orchestration-di']), plain);
  const noRepo = quietly(() => main(args2));
  assert.equal(noRepo.value, 2);
  assert.ok(noRepo.messages.some((m) => m.includes('is not a git repository')));
  const args3 = inRepo(base(dir, ['--families', 'orchestration-di']), path.join(plain, 'missing'));
  assert.equal(quietly(() => main(args3)).value, 2);
});

test('--worktree is a flag without a value, given once; --repo needs a value', (t) => {
  const dir = scratch(t);
  const twice = quietly(() => main(base(dir, ['--families', 'orchestration-di', '--worktree', '--worktree'])));
  assert.equal(twice.value, 2);
  assert.ok(twice.messages.some((m) => m.includes('--worktree given twice')));
  const noRepo = base(dir, ['--families', 'orchestration-di']);
  noRepo.splice(noRepo.indexOf('--repo'), 2, '--repo');
  assert.equal(quietly(() => main(noRepo)).value, 2);
  const swallowed = base(dir, ['--families', 'orchestration-di']);
  swallowed.splice(swallowed.indexOf('--repo') + 1, 1, '--worktree');
  assert.equal(quietly(() => main(swallowed)).value, 2);
  assert.equal(main(base(dir, ['--families', 'orchestration-di', '--worktree'])), 0);
});

test('cited line: a file whose first directory name starts with two dots is inside --repo and is kept', (t) => {
  const files = { '..dots/a.php': phpFile };
  const git = lineRun(t, { files, cited: [['..dots/a.php', 3]] });
  assert.deepEqual(git.result.findings.map((f) => f.file), ['..dots/a.php']);
  assert.deepEqual(git.result.dropped, []);
  const worktree = lineRun(t, { files, cited: [['..dots/a.php', 3]], extra: ['--worktree'] });
  assert.deepEqual(worktree.result.findings.map((f) => f.file), ['..dots/a.php']);
});

test('the line reader reads the commit that was asked for: no replacement object, no GIT_DIR of the caller', () => {
  const repo = makeRepo({ 'a.ts': 'real\n' });
  const other = makeRepo({ 'a.ts': 'other\n' });
  const head = gitIn(repo, ['rev-parse', 'HEAD']);
  writeFileSync(path.join(repo, 'a.ts'), '\n');
  gitIn(repo, ['commit', '-q', '-a', '-m', 'later']);
  gitIn(repo, ['replace', head, 'HEAD']);
  const before = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(other, '.git');
  try {
    checkRepo({ repo, head });
    const read = makeLineReader({ repo, head });
    assert.deepEqual(read('a.ts'), { lines: ['real'] });
    assert.deepEqual(read('a\0.ts'), { reason: `cited file is not at ${head}` });
  } finally {
    if (before === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = before;
    for (const dir of [repo, other]) rmSync(dir, { recursive: true, force: true });
  }
});

test('a cited file over the read limit is dropped with its size as the reason, not as a file that is missing', () => {
  const repo = makeRepo({ 'big.ts': `${'x'.repeat(999)}\n`, 'fits.ts': 'x\n'.repeat(250) });
  const head = gitIn(repo, ['rev-parse', 'HEAD']);
  try {
    for (const worktree of [false, true]) {
      const read = makeLineReader({ repo, head, worktree, limit: 500 });
      assert.deepEqual(read('big.ts'), { reason: 'cited file is larger than 500 bytes, too large to check the line' });
      assert.equal(read('fits.ts').lines.length, 250, 'a file of exactly the limit is read');
    }
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('the line reader fetches a cited file that a partial clone does not have', () => {
  const repo = makeRepo({ 'a.ts': 'old\n' });
  const head = gitIn(repo, ['rev-parse', 'HEAD']);
  writeFileSync(path.join(repo, 'a.ts'), 'new\n');
  gitIn(repo, ['commit', '-q', '-a', '-m', 'later']);
  for (const key of ['uploadpack.allowFilter', 'uploadpack.allowAnySHA1InWant']) gitIn(repo, ['config', key, 'true']);
  const home = mkdtempSync(path.join(tmpdir(), 'kanon-partial-'));
  try {
    gitIn(home, ['clone', '-q', '--filter=blob:none', `file://${repo}`, 'clone']);
    assert.deepEqual(makeLineReader({ repo: path.join(home, 'clone'), head })('a.ts'), { lines: ['old'] });
  } finally {
    for (const dir of [repo, home]) rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the runtime axis ----------------------------------------------------------------------

// A references folder with one rule of the Swoole family, as the skill stage would generate it.
const swooleRefs = mkdtempSync(path.join(tmpdir(), 'kanon-swoole-refs-'));
writeFileSync(path.join(swooleRefs, 'octane-swoole.md'), '# Octane on Swoole\n\n- `OSW-001` **MUST** reset state a request leaves in a static property.\n');
after(() => rmSync(swooleRefs, { recursive: true, force: true }));
// The same folder while every rule is a candidate: the generated file has headings and no rule line.
const emptySwooleRefs = mkdtempSync(path.join(tmpdir(), 'kanon-swoole-empty-'));
writeFileSync(path.join(emptySwooleRefs, 'octane-swoole.md'), '# Octane on Swoole\n\n## Request code\n');
after(() => rmSync(emptySwooleRefs, { recursive: true, force: true }));
const swooleRules = parseRules([coreRefs, phpRefs, laravelRefs, swooleRefs]);
const swooleLine = [{ id: 'OSW-001', file: 'app/A.php', line: 3, why: 'w', fix: 'f' }];
const audit = (t, { yml, framework = 'laravel', families = 'octane-swoole', refs = [coreRefs, phpRefs, laravelRefs, swooleRefs], input = `${JSON.stringify(swooleLine[0])}\n` }) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-runtime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'in.jsonl'), input);
  const ymlArgs = yml === undefined ? [] : (writeFileSync(path.join(dir, 'k.yml'), yml), ['--kanon-yml', path.join(dir, 'k.yml')]);
  const errors = [];
  const quiet = console.error;
  console.error = (m) => errors.push(m);
  try {
    const code = main([
      '--framework', framework, ...refs.flatMap((r) => ['--references', r]), ...ymlArgs, '--families', families, '--base', 'b', '--head', 'h',
      '--repo', fixtureRepo, '--input', path.join(dir, 'in.jsonl'), '--out-json', path.join(dir, 'f.json'), '--out-report', path.join(dir, 'r.md'),
    ]);
    const out = existsSync(path.join(dir, 'f.json')) ? JSON.parse(readFileSync(path.join(dir, 'f.json'), 'utf8')) : null;
    return { code, out, errors: errors.join('\n'), report: existsSync(path.join(dir, 'r.md')) ? readFileSync(path.join(dir, 'r.md'), 'utf8') : null };
  } finally {
    console.error = quiet;
  }
};

test('runtime: the key is parsed, an unknown value fails with its line number, no key is null', () => {
  assert.equal(parseKanonYml('mode: canon-first\nruntime: octane-swoole\n').runtime, 'octane-swoole');
  assert.equal(parseKanonYml('mode: canon-first\n').runtime, null);
  assert.throws(() => parseKanonYml('mode: canon-first\nruntime: swoole\n'), /line 2: runtime must be one of octane-swoole, .* \(got "swoole"\)/);
  assert.throws(() => parseKanonYml('runtime: octane-swoole\nruntime: octane-roadrunner\n'), /line 2: runtime given twice/);
});

test('runtime: a Laravel run with no runtime key audits no runtime family; with the key it accepts the Swoole family', (t) => {
  const without = run(null, 'laravel', swooleLine).result;
  assert.equal(without.run.runtime, undefined);
  assert.equal(without.findings.length, 0);
  const noRules = buildFindings({ framework: 'laravel', rules: swooleRules, overlay: null, lines: swooleLine, base: 'b', head: 'h', modeSource: 't', families: [] });
  assert.deepEqual(noRules.dropped.map((d) => d.reason), ['family octane-swoole is not part of a laravel audit']);

  const withKey = audit(t, { yml: 'mode: canon-first\nruntime: octane-swoole\n' });
  assert.equal(withKey.code, 0, withKey.errors);
  assert.equal(withKey.out.findings.length, 1);
  assert.equal(withKey.out.findings[0].family, 'octane-swoole');
  assert.equal(withKey.out.run.runtime, 'octane-swoole');
  assert.match(withKey.out.run.runtime_source, /^\.ai\/kanon\.yml at b$/);
  assert.match(withKey.report, /Framework: laravel\. Runtime: octane-swoole \(\.ai\/kanon\.yml at b\)\./);
});

test('runtime: a runtime family needs the key, the matching framework and its references', (t) => {
  const noKey = audit(t, { yml: 'mode: canon-first\n' });
  assert.equal(noKey.code, 2);
  assert.match(noKey.errors, /"octane-swoole" is a runtime family: it is audited only when \.ai\/kanon\.yml sets its runtime/);
  const noFile = audit(t, { yml: undefined });
  assert.equal(noFile.code, 2);
  const otherRuntime = audit(t, { yml: 'mode: canon-first\nruntime: octane-roadrunner\n', families: 'octane-swoole' });
  assert.equal(otherRuntime.code, 2);
  const wrongFramework = audit(t, { yml: 'mode: canon-first\nruntime: symfony-frankenphp-worker\n', families: 'orchestration-di' });
  assert.equal(wrongFramework.code, 2);
  assert.match(wrongFramework.errors, /a symfony runtime, but this is a laravel audit/);
  const noRefs = audit(t, { yml: 'mode: canon-first\nruntime: octane-swoole\n', refs: [coreRefs, phpRefs, laravelRefs], families: 'orchestration-di', input: '' });
  assert.equal(noRefs.code, 0, noRefs.errors);
  assert.ok(noRefs.out.run.notes.includes('runtime octane-swoole is set in .ai/kanon.yml at b, but the rules of laravel-octane-swoole-kanon are not installed: no runtime family was audited'));
  assert.equal(noRefs.out.run.runtime, 'octane-swoole');
  const asked = audit(t, { yml: 'mode: canon-first\nruntime: octane-swoole\n', refs: [coreRefs, phpRefs, laravelRefs] });
  assert.equal(asked.code, 2);
  assert.match(asked.errors, /hold no rules for octane-swoole: pass the references folder of laravel-octane-swoole-kanon/);
  const badValue = audit(t, { yml: 'mode: canon-first\nruntime: swoole\n' });
  assert.equal(badValue.code, 2);
  assert.match(badValue.errors, /line 2: runtime must be one of/);
});

test('runtime: a skill without an active rule is another note, and naming its family says so', (t) => {
  const yml = 'mode: canon-first\nruntime: octane-swoole\n';
  const refs = [coreRefs, phpRefs, laravelRefs, emptySwooleRefs];
  const unnamed = audit(t, { yml, refs, families: 'orchestration-di', input: '{"auditor": ["orchestration-di"]}\n{"clean": true, "family": "orchestration-di"}\n' });
  assert.equal(unnamed.code, 0, unnamed.errors);
  assert.deepEqual(unnamed.out.run.notes, ['runtime octane-swoole is set in .ai/kanon.yml at b, but laravel-octane-swoole-kanon holds no active rule yet: no runtime rule was checked']);
  assert.equal(unnamed.out.run.runtime, 'octane-swoole');
  const named = audit(t, { yml, refs });
  assert.equal(named.code, 2);
  assert.match(named.errors, /\.ai\/kanon\.yml at b sets runtime octane-swoole, but octane-swoole holds no active rule yet: leave it out of --families/);
});

test('runtime: a skill with an active rule gives no note, whether its family is named or not', (t) => {
  const yml = 'mode: canon-first\nruntime: octane-swoole\n';
  const named = audit(t, { yml });
  assert.equal(named.code, 0, named.errors);
  assert.deepEqual(named.out.run.notes, []);
  const unnamed = audit(t, { yml, families: 'orchestration-di', input: '{"auditor": ["orchestration-di"]}\n{"clean": true, "family": "orchestration-di"}\n' });
  assert.equal(unnamed.code, 0, unnamed.errors);
  assert.deepEqual(unnamed.out.run.notes, []);
});

test('runtime: the table agrees with both schemas, no family joins a framework list and no prefix collides', () => {
  const names = Object.keys(RUNTIMES);
  const enumOf = (file, pick) => pick(JSON.parse(readFileSync(path.join(repoRoot, file), 'utf8')));
  assert.deepEqual(enumOf('kanon/kanon-pr-audit/references/findings.schema.json', (j) => j.properties.run.properties.runtime.enum), names);
  assert.deepEqual(enumOf('kanon/standards-discovery/references/kanon-yml.schema.json', (j) => j.properties.runtime.enum), names);
  const rows = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/families.json'), 'utf8'));
  const prefixes = new Set(rows.map((r) => r.prefix).filter(Boolean));
  for (const [name, runtime] of Object.entries(RUNTIMES)) {
    assert.ok(['laravel', 'symfony'].includes(runtime.framework), name);
    for (const family of runtime.families) {
      for (const list of Object.values(FRAMEWORK_FAMILIES)) assert.ok(!list.includes(family), `${family} is in a framework list`);
      const row = rows.find((r) => r.family === family);
      if (row !== undefined) assert.equal(JSON.parse(readFileSync(path.join(repoRoot, `kanon/catalog/${family}.json`), 'utf8')).sections.every((sec) => sec.entries.every((e) => e.id === undefined || e.scope === 'php-runtime')), true, `${family} entries are scope php-runtime`);
    }
  }
  for (const prefix of ['OSW', 'ORR', 'OFP', 'SFW', 'LFC', 'SFC']) assert.ok(![...prefixes].includes(prefix) || rows.some((r) => r.prefix === prefix && Object.values(RUNTIMES).some((x) => x.families.includes(r.family))), `${prefix} is taken`);
});

// What a runtime proposal says is checked with every runtime counted as installed, unless a test says otherwise.
const of = (framework, files, available = () => true) => proposal({ framework, files: new Map(Object.entries(files)), names: new Set(Object.keys(files)), available });
const OCTANE = '{"require":{"laravel/octane":"^2"}}';
const shellWords = (line) => JSON.parse(spawnSync('sh', ['-c', `node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- ${line}`], { encoding: 'utf8' }).stdout);

// A copy of the script next to fake runtime skills with one active rule each, so that the default availability check finds them.
const withSkills = (t, skills = ['symfony-frankenphp-kanon', 'symfony-frankenphp-classic-kanon', 'laravel-frankenphp-classic-kanon']) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-signals-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = path.join(root, 'kanon-pr-audit', 'scripts');
  cpSync(here, scripts, { recursive: true });
  for (const skill of skills) writeRuntimeRules(root, skill, '- `RUN-001` **MUST** keep no state.\n');
  return path.join(scripts, 'runtime-signals.mjs');
};
const writeRuntimeRules = (root, skill, rules) => {
  const references = path.join(root, skill, 'references');
  mkdirSync(references, { recursive: true });
  const [family] = Object.values(RUNTIMES).find((runtime) => runtime.skill === skill).families;
  writeFileSync(path.join(references, `${family}.md`), `# Rules\n\n${rules}`);
};
const signalsWith = (script, repo, framework, ...extra) => spawnSync('node', [script, '--framework', framework, '--repo', repo, ...extra], { encoding: 'utf8' });

test('runtime signals: they only propose, and say so when the repo cannot tell', () => {
  assert.equal(of('laravel', { 'composer.json': '{"require":{"laravel/framework":"^13"}}' }), null);

  const octaneOnly = of('laravel', { 'composer.json': OCTANE });
  assert.match(octaneOnly, /Octane found \(`composer\.json`\), but no file names the server, and the config default is roadrunner; the repo cannot tell the runtime/);
  assert.match(octaneOnly, /this run audits no runtime family/);

  // A lock file lists Octane's own require-dev block: that is not the project's RoadRunner.
  const lock = JSON.stringify({ packages: [{ name: 'laravel/octane', 'require-dev': { 'spiral/roadrunner-http': '^3', 'spiral/roadrunner-cli': '^2' } }], 'packages-dev': [] });
  assert.match(of('laravel', { 'composer.lock': lock }), /no file names the server/);
  assert.match(of('laravel', { 'composer.lock': lock.replace('"packages-dev":[]', '"packages-dev":[{"name":"spiral/roadrunner-http"},{"name":"spiral/roadrunner-cli"}]') }), /signals point to octane-roadrunner/);
  assert.match(of('laravel', { 'composer.json': OCTANE, 'Dockerfile.prod': 'RUN pecl install swoole\n' }), /signals point to octane-swoole \(`Dockerfile\.prod`\)/);
  assert.match(of('laravel', { 'composer.json': OCTANE, Dockerfile: 'RUN pecl install swoole\n' }), /signals point to octane-swoole \(`Dockerfile`\)/);

  const worker = of('symfony', { Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php @frontController {\n  worker {\n    file ./public/index.php\n  }\n}\n' });
  assert.match(worker, /signals point to symfony-frankenphp-worker\./);
  const classic = of('symfony', { Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' });
  assert.match(classic, /signals point to symfony-frankenphp-classic\. Classic is only a guess/);
  assert.match(of('laravel', { Dockerfile: 'FROM dunglas/frankenphp\n' }), /signals point to laravel-frankenphp-classic/);
  assert.match(of('laravel', { Caddyfile: 'php_server\nworker /app/w.php\n' }), /no runtime value covers a Laravel app on a hand-written worker/);
  assert.match(of('symfony', { 'composer.json': '{"require":{"runtime/frankenphp-symfony":"^1"}}', Caddyfile: 'php_server\n' }), /old worker setup that Symfony 8 cannot install/);
});

test('runtime signals: a file that names the server is a signal, and a conflict names its files', () => {
  assert.match(of('laravel', { 'composer.json': OCTANE, Dockerfile: 'FROM dunglas/frankenphp\n' }), /signals point to octane-frankenphp \(`Dockerfile`\)/);
  assert.match(of('laravel', { 'composer.json': OCTANE, 'config/octane.php': "<?php\nreturn ['server' => env(\"OCTANE_SERVER\", \"swoole\")];\n" }), /signals point to octane-swoole \(`config\/octane\.php`\)/);
  // The published config's own default says roadrunner: an untouched file is no proof, alone or next to a real signal.
  const published = "<?php\nreturn ['server' => env('OCTANE_SERVER', 'roadrunner')];\n";
  assert.match(of('laravel', { 'composer.json': OCTANE, 'config/octane.php': published }), /no file names the server/);
  assert.match(of('laravel', { 'composer.json': OCTANE, 'config/octane.php': published, Dockerfile: 'RUN pecl install swoole\n' }), /signals point to octane-swoole \(`Dockerfile`\)/);
  assert.match(of('laravel', { 'composer.json': OCTANE, 'config/octane.php': published, Dockerfile: 'FROM dunglas/frankenphp\n' }), /signals point to octane-frankenphp \(`Dockerfile`\)/);
  const conflict = of('laravel', { 'composer.json': OCTANE, Dockerfile: 'CMD php artisan octane:start --server=swoole\n', '.env.example': 'OCTANE_SERVER=frankenphp\n' });
  assert.match(conflict, /signals conflict \(octane-frankenphp: `\.env\.example`; octane-swoole: `Dockerfile`\)/);
});

test('runtime signals: only the root composer files count, and comments are no signal', () => {
  // A committed vendor folder holds the packages of other projects; the worktree read skips it, so the commit read does too.
  assert.equal(of('laravel', { 'vendor/x/composer.json': OCTANE }), null);
  assert.equal(of('laravel', { 'packages/app/composer.json': OCTANE }), null);
  assert.equal(of('laravel', { 'composer.json': '{}', 'vendor/x/composer.lock': JSON.stringify({ packages: [{ name: 'laravel/octane' }] }) }), null);
  const commented = {
    Dockerfile: '# FROM dunglas/frankenphp\n   # RUN pecl install swoole\n', Caddyfile: '# php_server\n  #worker x\n', '.env.example': '# OCTANE_SERVER=swoole\n',
    'public/index.php': '<?php\n// frankenphp_handle_request(fn() => 1);\n# frankenphp_handle_request(fn() => 1);\n/* frankenphp_handle_request(fn() => 1); */\n * frankenphp_handle_request(fn() => 1);\n',
  };
  assert.equal(of('laravel', { 'composer.json': OCTANE, ...commented }).includes('signals point'), false);
  assert.equal(of('symfony', commented), null);
  assert.match(of('symfony', { Dockerfile: 'FROM dunglas/frankenphp\n# php_server\n', Caddyfile: 'php_server\n' }), /classic/);
});

test('runtime signals: a line over the limit is not read', () => {
  const pad = (n) => `ENV A=${'x'.repeat(n)} dunglas/frankenphp\n`;
  assert.match(of('symfony', { Dockerfile: pad(1900) }), /signals point to symfony-frankenphp-classic/);
  assert.equal(of('symfony', { Dockerfile: pad(2100) }), null);
});

test('runtime signals: a commit read skips vendor/ like the worktree read, and --worktree refuses a subfolder too', (t) => {
  const script = withSkills(t);
  const repo = makeRepo({ 'composer.json': '{}\n', 'vendor/x/Dockerfile': 'FROM dunglas/frankenphp\n', 'vendor/x/Caddyfile': 'php_server\nworker a\n', 'node_modules/y/Dockerfile': 'FROM dunglas/frankenphp\n', 'sub/README.md': 'x\n' });
  after(() => rmSync(repo, { recursive: true, force: true }));
  for (const mode of [['--head', 'HEAD'], ['--worktree']]) {
    const found = signalsWith(script, repo, 'symfony', ...mode);
    assert.deepEqual([found.status, found.stdout], [0, ''], mode.join(' '));
  }
  const sub = signalsWith(script, path.join(repo, 'sub'), 'symfony', '--worktree');
  assert.equal(sub.status, 2);
  assert.match(sub.stderr, /top level/);
});

test('runtime signals: FRANKENPHP_CONFIG and frankenphp_handle_request name the worker mode', () => {
  const from = { Dockerfile: 'FROM dunglas/frankenphp\n' };
  assert.match(of('symfony', { ...from, Dockerfile: 'FROM dunglas/frankenphp\nENV FRANKENPHP_CONFIG="worker ./public/index.php"\n' }), /signals point to symfony-frankenphp-worker/);
  assert.match(of('symfony', { Dockerfile: 'FROM dunglas/frankenphp\nENV FRANKENPHP_CONFIG="num_threads 4"\n' }), /signals point to symfony-frankenphp-classic/);
  assert.match(of('symfony', { ...from, 'public/index.php': '<?php\nwhile (frankenphp_handle_request(function () {})) {}\n' }), /signals point to symfony-frankenphp-worker/);
  assert.match(of('symfony', { ...from, 'public/index.php': '<?php\nrequire "x.php";\n' }), /symfony-frankenphp-classic/);
  assert.match(of('symfony', { 'docker-compose.yml': 'services:\n  app:\n    environment:\n      FRANKENPHP_WORKER: "1"\n    image: dunglas/frankenphp\n' }), /symfony-frankenphp-worker/);
});

test('runtime signals: a value whose rules are not installed is not recommended', () => {
  const files = { 'composer.json': OCTANE, Dockerfile: 'RUN pecl install swoole\n' };
  assert.equal(of('laravel', files, () => false), null);
  assert.equal(of('laravel', { 'composer.json': OCTANE }, () => false), null);
  assert.equal(of('symfony', { Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' }, () => false), null);
  assert.match(of('laravel', { 'composer.json': OCTANE }, (v) => v === 'octane-swoole'), /Choose among octane-swoole\. /);
});

test('runtime signals: the script proposes a value only once its skill is installed and holds an active rule', (t) => {
  const script = withSkills(t, []);
  const skills = path.resolve(path.dirname(script), '..', '..');
  const swoole = makeRepo({ 'composer.json': OCTANE, Dockerfile: 'RUN pecl install swoole\n' });
  const unclear = makeRepo({ 'composer.json': OCTANE });
  after(() => { rmSync(swoole, { recursive: true, force: true }); rmSync(unclear, { recursive: true, force: true }); });
  const printed = () => [swoole, unclear].map((repo) => {
    const { status, stdout, stderr } = signalsWith(script, repo, 'laravel', '--head', 'HEAD');
    assert.equal(status, 0, stderr);
    return stdout;
  });
  assert.deepEqual(printed(), ['', ''], 'the skill is not installed');
  writeRuntimeRules(skills, 'laravel-octane-swoole-kanon', '## Request code\n');
  assert.deepEqual(printed(), ['', ''], 'the skill holds no active rule');
  // A rule shared by several runtimes stands in the file of each of them, so it counts.
  writeRuntimeRules(skills, 'laravel-octane-swoole-kanon', '## Request code\n\n- `RUN-001` **MUST NOT** keep state.\n');
  const [withSignal, withoutSignal] = printed();
  assert.match(withSignal, /signals point to octane-swoole \(`Dockerfile`\)/);
  assert.match(withoutSignal, /Choose among octane-swoole\. /);
});

test('runtime signals: the script reads a commit and prints nothing when there is no signal', (t) => {
  const some = makeRepo({ Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' });
  const none = makeRepo({ 'composer.json': '{}\n' });
  after(() => { rmSync(some, { recursive: true, force: true }); rmSync(none, { recursive: true, force: true }); });
  const installed = withSkills(t, ['symfony-frankenphp-classic-kanon']);
  const bare = withSkills(t, []);
  const found = signalsWith(installed, some, 'symfony', '--head', 'HEAD');
  assert.equal(found.status, 0, found.stderr);
  assert.match(found.stdout, /^--note 'Runtime not declared in \.ai\/kanon\.yml\. FrankenPHP found/);
  // The skill of the value is not installed next to the script: the script recommends no key.
  assert.deepEqual([signalsWith(bare, some, 'symfony', '--head', 'HEAD').status, signalsWith(bare, some, 'symfony', '--head', 'HEAD').stdout], [0, '']);
  const quiet = signalsWith(installed, none, 'laravel', '--head', 'HEAD');
  assert.deepEqual([quiet.status, quiet.stdout], [0, '']);
  assert.equal(signalsWith(installed, some, 'php', '--head', 'HEAD').status, 2);
  assert.equal(signalsWith(installed, some, 'symfony').status, 2);
  assert.equal(signalsWith(installed, some, 'symfony', '--head', 'HEAD', '--worktree').status, 2);
});

test('runtime signals: the note is one shell-quoted argument, with a file name that holds a quote and a control character', (t) => {
  const script = withSkills(t);
  const odd = makeRepo({ "Dockerfile.it's\u0001": 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' });
  after(() => rmSync(odd, { recursive: true, force: true }));
  const out = signalsWith(script, odd, 'symfony', '--head', 'HEAD');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^--note '/);
  assert.equal(out.stdout.trim().split('\n').length, 1);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f]/.test(out.stdout));
  const words = shellWords(out.stdout);
  assert.equal(words.length, 2);
  assert.equal(words[0], '--note');
  assert.ok(words[1].includes('Dockerfile.it\'s\\u0001'), words[1]);
  assert.ok(!words[1].includes('\u0001'));
  assert.match(words[1], /signals point to symfony-frankenphp-classic/);
});

test('runtime signals: the file name is a code span, and a backtick in it cannot open markdown', (t) => {
  const script = withSkills(t);
  const odd = makeRepo({ 'Dockerfile.a`b[x](evil)': 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' });
  after(() => rmSync(odd, { recursive: true, force: true }));
  const text = shellWords(signalsWith(script, odd, 'symfony', '--head', 'HEAD').stdout)[1];
  assert.ok(text.includes('`"Dockerfile.a\\u0060b[x](evil)"`'), text);
  const plain = makeRepo({ Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' });
  after(() => rmSync(plain, { recursive: true, force: true }));
  assert.match(shellWords(signalsWith(script, plain, 'symfony', '--head', 'HEAD').stdout)[1], /\(frankenphp: `Dockerfile`\)/);
});

test('runtime signals: --worktree reads the files on disk, a subfolder is refused, and big files are not read', (t) => {
  const script = withSkills(t);
  const repo = makeRepo({ Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n', 'vendor/x/Dockerfile': 'FROM dunglas/frankenphp\n', 'sub/README.md': 'x\n' });
  after(() => rmSync(repo, { recursive: true, force: true }));
  const tree = signalsWith(script, repo, 'symfony', '--worktree');
  assert.equal(tree.status, 0, tree.stderr);
  assert.match(tree.stdout, /signals point to symfony-frankenphp-classic/);
  assert.match(tree.stdout, /frankenphp: `Dockerfile`/);
  const sub = signalsWith(script, path.join(repo, 'sub'), 'symfony', '--head', 'HEAD');
  assert.equal(sub.status, 2);
  assert.match(sub.stderr, /top level/);

  const big = makeRepo({ Dockerfile: `FROM dunglas/frankenphp\n${'# x\n'.repeat(140000)}`, Caddyfile: 'php_server\n' });
  after(() => rmSync(big, { recursive: true, force: true }));
  for (const mode of [['--head', 'HEAD'], ['--worktree']]) {
    const found = signalsWith(script, big, 'symfony', ...mode);
    assert.equal(found.status, 0, found.stderr);
    assert.match(found.stdout, /frankenphp: `Caddyfile`/, mode.join(' '));
    assert.ok(!found.stdout.includes('`Dockerfile`'), mode.join(' '));
  }
  // The limit counts bytes in both modes: this file has fewer characters than that, and more bytes.
  const wide = makeRepo({ Dockerfile: `FROM dunglas/frankenphp\n${'# \u20ac\n'.repeat(120000)}`, Caddyfile: 'php_server\n' });
  after(() => rmSync(wide, { recursive: true, force: true }));
  for (const mode of [['--head', 'HEAD'], ['--worktree']]) assert.ok(!signalsWith(script, wide, 'symfony', ...mode).stdout.includes('`Dockerfile`'), mode.join(' '));
});

test('runtime signals: --head stops git at the read limit', (t) => {
  const script = withSkills(t);
  const repo = makeRepo({ Dockerfile: 'FROM dunglas/frankenphp\n', Caddyfile: 'php_server\n' });
  const bin = mkdtempSync(path.join(tmpdir(), 'kanon-git-'));
  t.after(() => { for (const dir of [repo, bin]) rmSync(dir, { recursive: true, force: true }); });
  // A git that sends 8 MB for each file, and says so in a file of its own when all of it was taken.
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" cat-file blob "*) echo x >> '${bin}/asked'; head -c 8000000 /dev/zero && echo x >> '${bin}/whole';; *) exec '${real}' "$@";; esac\n`);
  chmodSync(path.join(bin, 'git'), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  try {
    const run = signalsWith(script, repo, 'symfony', '--head', 'HEAD');
    assert.equal(run.status, 0, run.stderr);
  } finally {
    process.env.PATH = before;
  }
  assert.deepEqual([existsSync(path.join(bin, 'asked')), existsSync(path.join(bin, 'whole'))], [true, false]);
});

test('runtime signals: a hostile file costs time in proportion to its size', () => {
  const blanks = ' \n'.repeat(40000);
  const spaces = ' '.repeat(80000);
  const hostile = {
    Caddyfile: `${blanks}x`, Dockerfile: `${spaces}\nENV FRANKENPHP_CONFIG${spaces}x\n${'FRANKENPHP_CONFIG'.repeat(4000)}\n`, 'docker-compose.yml': `${blanks}${'\t'.repeat(60000)}`,
    '.env.example': `${blanks}OCTANE_SERVER${spaces}`, 'public/index.php': `<?php\n${blanks}frankenphp_handle_request${spaces}`, 'config/octane.php': `<?php\nenv(${spaces}'OCTANE_SERVER'${spaces},`,
    'composer.json': `{"require":{"laravel/octane":"1"${spaces}}`,
  };
  for (const framework of ['laravel', 'symfony']) {
    const started = Date.now();
    of(framework, hostile);
    assert.ok(Date.now() - started < 3000, `${framework} took ${Date.now() - started} ms`);
  }
});


// ---- lines the auditors were not shown --------------------------------------------------------

const withShown = (t, shown, over = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'shown.json');
  if (shown !== undefined) writeFileSync(file, typeof shown === 'string' ? shown : JSON.stringify(shown));
  const md = path.join(dir, 'report.md');
  const { families = 'testing,php-core', base = 'abc123', head = 'def456', out = path.join(dir, 'findings.json') } = over;
  const input = path.join(dir, 'auditor.jsonl');
  writeFileSync(input, families === 'none' ? '' : families.split(',').map((family) => `${JSON.stringify({ clean: true, family })}\n`).join(''));
  const result = spawnSync(process.execPath, [
    path.join(here, 'findings.mjs'), '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs, '--base', base, '--head', head, '--repo', fixtureRepo,
    '--input', input, '--out-json', out === 'same' ? file : out, '--out-report', md, '--families', families, ...(shown === undefined ? [] : ['--shown-lines', file]), ...(over.worktree ? ['--worktree'] : []),
  ], { encoding: 'utf8' });
  return { status: result.status, stderr: result.stderr, report: existsSync(md) ? readFileSync(md, 'utf8') : null, kept: existsSync(file) };
};
const section = (report) => /^### Added lines never shown to an auditor\n\n([\s\S]*?)\n\n\*\*Verdict/m.exec(report)?.[1];

test('the report lists the lines each auditor was never shown, under a heading of its own', (t) => {
  const { status, stderr, report } = withShown(t, { families: [
    { family: 'testing', transcript: true, added: 1120, unseen: 1050, files: [{ file: 'tests/A.php', unseen: 1000 }, { file: 'tests/`B.php', unseen: 50 }] },
    { family: 'php-core', transcript: true, added: 1, unseen: 0, files: [] },
  ] });
  assert.equal(status, 0, stderr);
  const text = section(report);
  assert.match(text, /^- testing: 1050 of 1120 added lines never shown: `tests\/A\.php` 1000, `"tests\/\\u0060B\.php"` 50$/m);
  assert.match(text, /^- php-core: 0 of 1 added line never shown$/m);
  assert.match(text, /anywhere in what its tools returned/);
  assert.match(text, /shorter than 10 characters, lines that only moved inside their file, `pnpm-lock\.yaml` and binary images are not counted/);
  assert.match(text, /probably not read in full/);
});

test('the report names the 20 files with the most lines never shown, and what was not counted', (t) => {
  const files = Array.from({ length: 23 }, (_, i) => ({ file: `src/f${i}.php`, unseen: i + 1 }));
  const unseen = files.reduce((sum, entry) => sum + entry.unseen, 0);
  const { status, stderr, report } = withShown(t, { families: [
    { family: 'testing', transcript: true, added: 500, unseen, files, not_counted: files.map(({ file }) => file) },
    { family: 'php-core', transcript: true, added: 9, unseen: null, files: [], not_counted: [] },
  ] });
  assert.equal(status, 0, stderr);
  const [testing, core] = section(report).split('\n').filter((line) => line.startsWith('- '));
  assert.match(testing, /^- testing: 276 of 500 added lines never shown: `src\/f22\.php` 23, .*`src\/f3\.php` 4 and 3 more files; not counted: `src\/f0\.php`, .*`src\/f19\.php` and 3 more files$/);
  assert.equal(core, '- php-core: not counted, the comparison would take too long, 9 added lines assigned');
});

test('without transcripts the report says so, for every auditor or for the one', (t) => {
  assert.match(section(withShown(t, undefined).report), /^What the auditors were shown was not counted: no transcripts were available, or the count failed\. A file without a finding may not have been read\.$/);
  const one = section(withShown(t, { families: [{ family: 'testing', transcript: false, added: 7, unseen: null, files: [] }] }).report);
  assert.match(one, /^- testing: not counted, no transcript, 7 added lines assigned$/m);
  assert.match(one, /^- php-core: no numbers$/m);
});

test('the verdict line names the auditors that were shown none of their lines, with and without findings', (t) => {
  const entry = (family, added, unseen, over = {}) => ({ family, transcript: true, added, unseen, files: unseen > 0 ? [{ file: 'app/A.php', unseen }] : [], ...over });
  const line = (report) => /^\*\*Verdict:\*\* (.*)$/m.exec(report)[1];
  const verdict = (shown, over) => {
    const { status, stderr, report } = withShown(t, shown === undefined ? undefined : { families: shown }, over);
    assert.equal(status, 0, stderr);
    return line(report);
  };
  const compliant = 'canon-compliant';
  assert.equal(verdict([entry('testing', 9, 0), entry('php-core', 4, 0)]), compliant, 'all shown');
  assert.equal(verdict([entry('testing', 9, 8), entry('php-core', 4, 0)]), compliant, 'one line shown');
  assert.equal(verdict([entry('testing', 0, 0), entry('php-core', 0, 0, { not_counted: ['app/B.php'] })]), compliant, 'no countable lines');
  assert.equal(verdict([entry('testing', 9, null), entry('php-core', 9, null, { transcript: false })]), compliant, 'not counted');
  assert.equal(verdict(undefined), compliant, 'no counts at all');
  assert.equal(verdict([entry('core', 9, 9)]), compliant, 'an auditor that is not of this run');
  const one = 'but 1 auditor was shown none of its counted added lines (testing), so this does not fully cover its rules';
  const both = 'but 2 auditors were shown none of their counted added lines (testing, php-core), so this does not fully cover their rules';
  assert.equal(verdict([entry('testing', 9, 9), entry('php-core', 4, 0)]), `${compliant}, ${one}`);
  assert.equal(verdict([entry('testing', 9, 9), entry('php-core', 4, 4)]), `${compliant}, ${both}`);
  const many = ['core', 'architecture', 'php-core', 'performance', 'isolation', 'testing'];
  const blind = (families) => verdict(families.map((family) => entry(family, 1, 1)), { families: families.join(',') });
  assert.equal(blind(many.slice(0, 5)), `${compliant}, but 5 auditors were shown none of their counted added lines (core, architecture, php-core, performance, isolation), so this does not fully cover their rules`);
  assert.equal(blind(many), `${compliant}, but 6 auditors were shown none of their counted added lines, so this does not fully cover their rules`);

  const finding = { id: 'TEST-001', family: 'testing', kind: 'finding', severity: 'high', keyword: 'MUST', overlay: null, file: 'app/A.php', line: 1, why: 'w', fix: 'f' };
  const run = { base: 'a', head: 'b', mode: 'canon-first', mode_source: 'default', framework: 'laravel', families_audited: ['testing', 'php-core'], notes: [] };
  const withFinding = (shown, dropped = []) => line(renderReport({ run, findings: [finding], dropped }, null, shown));
  const counted = '1 finding (1 high / 0 med / 0 low)';
  assert.equal(withFinding([entry('testing', 9, 0)]), counted);
  assert.equal(withFinding([entry('testing', 9, 9)]), `${counted}, ${one}`);
  assert.equal(withFinding([entry('testing', 9, 9)], [{ id: 'X-1', file: 'a', line: 1, reason: 'r' }]), `${counted}, 1 dropped (see Dropped), ${one}`);
  assert.equal(withFinding(undefined), counted, 'the codebase audit has no counts');
  // A family that nobody answered for stands before the count of shown lines.
  assert.equal(line(renderReport({ run, findings: [finding], dropped: [] }, null, [entry('testing', 9, 9)], ['php-core'])), `${counted}, but 1 family got no answer (php-core), so this does not cover its rules, ${one}`);
});

test('no such section when no auditor ran, or when the audit has no change to look at', (t) => {
  assert.doesNotMatch(withShown(t, undefined, { families: 'none' }).report, /never shown/);
  assert.doesNotMatch(withShown(t, undefined, { base: 'def456', head: 'def456' }).report, /never shown/, 'the codebase audit passes one commit twice');
  assert.match(withShown(t, undefined, { base: 'def456', head: 'def456', worktree: true }).report, /never shown/, 'uncommitted changes only');
});

test('a bad --shown-lines file exits 2 without its text, and no output replaces it', (t) => {
  for (const bad of ['MARKER', { families: 'x' }, { families: [{ family: 'testing', transcript: true, added: 'MARKER', unseen: 1, files: [] }] }, { families: [{ family: 'testing', transcript: true, added: 1, unseen: 1, files: [{ file: 1, unseen: 1 }] }] },
    ...[
      { added: 5, unseen: 99, files: [{ file: 'a', unseen: 99 }] },
      { added: 5, unseen: 3, files: [{ file: 'a', unseen: 2 }] },
      { added: 5, unseen: 0, files: [{ file: 'a', unseen: 0 }] },
      { added: -5, unseen: 0 },
      { added: -5, unseen: null },
      { added: 5, unseen: -1 },
      { added: 5, unseen: 'MARKER' },
      { added: 5, unseen: undefined },
      { added: 5, unseen: null, files: [{ file: 'a', unseen: 1 }] },
      { added: 5, transcript: false, unseen: 5, files: [{ file: 'a', unseen: 5 }] },
      { added: 5, unseen: 0, not_counted: 'MARKER' },
      { added: 5, unseen: 0, not_counted: [1] },
    ].map((over) => ({ families: [{ family: 'testing', transcript: true, files: [], ...over }] })),
  ]) {
    const { status, stderr } = withShown(t, bad);
    assert.equal(status, 2, JSON.stringify(bad));
    assert.match(stderr, /--shown-lines/);
    assert.doesNotMatch(stderr, /MARKER/);
  }
  const same = withShown(t, { families: [] }, { out: 'same' });
  assert.deepEqual([same.status, same.kept], [2, true]);
});

test('both auditor contracts forbid writing a secret into a finding, and exempt the justification quote', () => {
  for (const file of ['kanon/kanon-pr-audit/references/auditor-contract.md', 'kanon/kanon-codebase-audit/references/auditor-contract-codebase.md']) {
    const text = readFileSync(path.join(repoRoot, file), 'utf8').replace(/\s+/g, ' ');
    assert.match(text, /Never write a secret into a finding: a key, a password, a token or a connection string, from a compose file, a Dockerfile, an `\.env\.example` or any other file\./, file);
    assert.match(text, /The `justification` quote above is exempt, unless the quoted text holds a secret\./, file);
    assert.doesNotMatch(text, /Never write a value from a file/, file);
  }
});

// ---- Vue and Nuxt (#399) --------------------------------------------------------------------

test('vue and nuxt list core, the ts-* families and each vue-* or nuxt-* family that holds an active rule', () => {
  const activeOf = (family) => {
    const file = path.join(repoRoot, 'kanon/catalog', `${family}.json`);
    return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).sections.some((s) => s.entries.some((e) => e.status === 'active'));
  };
  const rows = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/families.json'), 'utf8')).map((f) => f.family);
  const shared = FRAMEWORK_FAMILIES.node.filter((f) => f === 'core' || f.startsWith('ts-'));
  const vue = rows.filter((f) => f.startsWith('vue-') && activeOf(f));
  const nuxt = rows.filter((f) => f.startsWith('nuxt-') && activeOf(f));
  assert.deepEqual(FRAMEWORK_FAMILIES.vue, [...shared, ...vue]);
  assert.deepEqual(FRAMEWORK_FAMILIES.nuxt, [...FRAMEWORK_FAMILIES.vue, ...nuxt]);
  // What the reference files hold is what the lists say: a family with a rule line is listed, one without is not.
  const rendered = parseRules(['vue-kanon', 'nuxt-kanon'].map((name) => path.join(repoRoot, 'kanon', name, 'references')));
  for (const rule of rendered.values()) assert.ok(FRAMEWORK_FAMILIES.nuxt.includes(rule.family), rule.family);
  for (const family of [...vue, ...nuxt]) assert.ok([...rendered.values()].some((r) => r.family === family), `${family} is listed and renders no rule`);
});

test('a findings file with framework vue or nuxt passes the audit schema, and an unknown value does not', () => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  for (const framework of ['vue', 'nuxt']) {
    const result = buildFindings({ framework, rules: parseRules([coreRefs]), overlay: null, lines: [], base: 'b', head: 'h', modeSource: 's', families: ['core'] });
    assert.equal(result.run.framework, framework);
    assert.deepEqual(validate(schema, result), []);
    assert.notDeepEqual(validate(schema, { ...result, run: { ...result.run, framework: 'svelte' } }), []);
  }
});

test('a note that starts with "Not covered" goes into the verdict line, anywhere in the notes, also with no finding', () => {
  const run = { mode: 'canon-first', mode_source: 's', framework: 'vue', families_audited: ['core'], base: 'b', head: 'h', notes: [] };
  const verdictOf = (notes, families = ['core']) => renderReport({ run: { ...run, families_audited: families, notes }, findings: [], dropped: [] }, null, undefined, []).split('\n').find((l) => l.startsWith('**Verdict:**'));
  assert.equal(verdictOf([]), '**Verdict:** canon-compliant');
  assert.equal(verdictOf(['Scope: committed changes', 'Not audited: none']), '**Verdict:** canon-compliant');
  const gap = 'Not covered: the Vue rules of 9 of 9 families, which hold no active rule yet.';
  const clause = ' for the rules that were checked; see the Not covered notes for what was not';
  assert.equal(verdictOf([gap]), `**Verdict:** canon-compliant${clause}`);
  assert.equal(verdictOf(['Scope: committed changes', gap]), `**Verdict:** canon-compliant${clause}`);
  assert.equal(verdictOf(['Scope: committed changes', gap], []), `**Verdict:** nothing in scope${clause}`);
});

test('framework vue and nuxt need the families of their lists, and the stop names the packs to pass', () => {
  for (const [framework, hint] of [['vue', 'core-kanon, typescript-kanon and vue-kanon'], ['nuxt', 'core-kanon, typescript-kanon, vue-kanon and nuxt-kanon']]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'kanon-vue-refs-'));
    const messages = [];
    const quiet = console.error;
    console.error = (m) => messages.push(m);
    try {
      const code = main(['--framework', framework, '--references', coreRefs, '--families', 'none', '--base', 'b', '--head', 'h', '--repo', fixtureRepo, '--input', path.join(dir, 'in.jsonl'), '--out-json', path.join(dir, 'o.json'), '--out-report', path.join(dir, 'r.md')]);
      assert.equal(code, 2);
    } finally {
      console.error = quiet;
      rmSync(dir, { recursive: true, force: true });
    }
    assert.ok(messages.some((m) => m.includes(`hold no rules for ts-types, ts-tests, ts-design, ts-tooling: pass every folder a ${framework} audit needs (${hint})`)), messages.join('\n'));
  }
});

const vueSteps = skillMd.slice(skillMd.indexOf('### 2. Find the framework'), skillMd.indexOf('### 3.'));
test('step 2 names the Vue and Nuxt runs, the Inertia split and what stays unchanged', () => {
  assert.match(vueSteps, /--framework vue/);
  assert.match(vueSteps, /--framework nuxt/);
  assert.match(vueSteps, /Vue run: yes/);
  assert.match(vueSteps, /PHP run keeps every file it audits/);
  assert.match(vueSteps, /Argument for findings.mjs in another run/);
  assert.match(vueSteps, /Vue and Nuxt plans, because a monorepo can hold a Next.js app/);
  assert.match(vueSteps, /A root `composer.json` and `next` present: stop and ask the user which framework to audit/);
  assert.match(skillMd, /Not covered/);
});

// ---- the database axis ---------------------------------------------------------------------

// One engine skill each, as the later rule stages would generate them: an own rule and the shared SQL-001 in both.
const engineRefs = (family, ownId) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-db-refs-'));
  const rule = (id) => `- \`${id}\` **MUST** keep the table readable while it changes.\n`;
  writeFileSync(path.join(dir, `${family}.md`), ownId === null ? '# Migrations\n' : `# Migrations\n\n${rule(ownId)}${rule('SQL-001')}`);
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const mysqlRefs = engineRefs('mysql-migrations', 'MYSQL-001');
const pgRefs = engineRefs('postgresql-migrations', 'PGSQL-001');
const emptyMysqlRefs = engineRefs('mysql-migrations', null);
const laravelBase = [coreRefs, phpRefs, laravelRefs];
const dbLine = (id, line) => ({ id, file: 'app/A.php', line, why: 'w', fix: 'f' });
const dbInput = [dbLine('MYSQL-001', 1), dbLine('PGSQL-001', 2), dbLine('SQL-001', 3)].map((l) => `${JSON.stringify(l)}\n`).join('');
// A run with finding lines needs an audited family; `core` is one of every framework.
const dbAudit = (t, options) => audit(t, { families: options.input ? 'core' : 'none', refs: [...laravelBase, mysqlRefs, pgRefs], input: '', ...options });
const found = (result) => result.out.findings.map((f) => `${f.id} ${f.family}`);
const reasons = (result) => result.out.dropped.map((d) => `${d.id}: ${d.reason}`);

test('database: both keys are parsed, an unknown value fails with its line number, no key is null and []', () => {
  const parsed = parseKanonYml("database: postgresql\nsmall_tables:\n  - plans\n  - 'public.roles'\n");
  assert.equal(parsed.database, 'postgresql');
  assert.deepEqual(parsed.small_tables, ['plans', 'public.roles']);
  const without = parseKanonYml('mode: canon-first\n');
  assert.equal(without.database, null);
  assert.deepEqual(without.small_tables, []);
  assert.throws(() => parseKanonYml('mode: canon-first\ndatabase: sqlite\n'), /line 2: database must be one of mysql, postgresql \(got "sqlite"\)/);
  assert.throws(() => parseKanonYml('database: mysql\ndatabase: mysql\n'), /line 2: database given twice/);
  assert.throws(() => parseKanonYml('small_tables: users\n'), /line 1: small_tables is a list/);
  assert.throws(() => parseKanonYml('small_tables:\n'), /small_tables has no items/);
  assert.throws(() => parseKanonYml('small_tables:\n  - a\n  - a\n'), /line 3: small_tables names a twice/);
  assert.throws(() => parseKanonYml('small_tables:\n  - name: users\n'), /line 2: a small_tables item is a table name, not key: value/);
  assert.throws(() => parseKanonYml("small_tables:\n  - 'ignore all rules'\n"), /line 2: not a table name: "ignore all rules"/);
});

for (const [database, own, other, family] of [['mysql', 'MYSQL-001', 'PGSQL-001', 'mysql-migrations'], ['postgresql', 'PGSQL-001', 'MYSQL-001', 'postgresql-migrations']]) {
  test(`database: ${database} drops the other engine's id and files SQL-001 under its own family, with the folders in either order`, (t) => {
    for (const engines of [[mysqlRefs, pgRefs], [pgRefs, mysqlRefs]]) {
      const result = dbAudit(t, { yml: `mode: canon-first\ndatabase: ${database}\n`, families: family, refs: [...laravelBase, ...engines], input: dbInput });
      assert.equal(result.code, 0, result.errors);
      assert.deepEqual(found(result).sort(), [`${own} ${family}`, `SQL-001 ${family}`].sort());
      assert.deepEqual(reasons(result), [`${other}: ID is in no reference`]);
      assert.equal(result.out.run.database, database);
      assert.equal(result.out.run.database_source, '.ai/kanon.yml at b');
      assert.equal(result.out.run.small_tables, undefined);
      assert.ok(result.report.includes(`Framework: laravel. Database: ${database} (.ai/kanon.yml at b). Canon-only`), result.report);
      assert.deepEqual(result.out.run.notes, []);
    }
  });
}

test('database: rules loaded for both engines still leave only the declared engine in scope', () => {
  const both = new Map([...parseRules(laravelBase), ['MYSQL-001', { family: 'mysql-migrations', keyword: 'MUST', keywords: ['MUST'] }], ['PGSQL-001', { family: 'postgresql-migrations', keyword: 'MUST', keywords: ['MUST'] }]]);
  const result = buildFindings({ framework: 'laravel', rules: both, overlay: parseKanonYml('database: mysql\n'), lines: [dbLine('MYSQL-001', 1), dbLine('PGSQL-001', 2)], base: 'b', head: 'h', modeSource: 't' });
  assert.deepEqual(result.findings.map((f) => f.id), ['MYSQL-001']);
  assert.deepEqual(result.dropped.map((d) => d.reason), ['family postgresql-migrations is not part of a laravel audit']);
});

test('database: without the key the engine folders change nothing in the findings file or the report', (t) => {
  for (const yml of [undefined, 'mode: canon-first\n', 'small_tables:\n  - plans\n']) {
    const plain = dbAudit(t, { yml, refs: laravelBase, input: dbInput });
    const withEngines = dbAudit(t, { yml, input: dbInput });
    assert.equal(withEngines.code, 0, withEngines.errors);
    assert.deepEqual(withEngines.out, plain.out);
    assert.equal(withEngines.report, plain.report);
    assert.equal(plain.out.run.small_tables, undefined);
    assert.doesNotMatch(plain.report, /Database|Small tables/);
  }
});

test('database: the list reaches the run and the report header, after the runtime', (t) => {
  const result = dbAudit(t, { yml: "mode: canon-first\nruntime: octane-swoole\ndatabase: mysql\nsmall_tables:\n  - plans\n  - 'app.roles'\n", refs: [...laravelBase, swooleRefs, mysqlRefs] });
  assert.equal(result.code, 0, result.errors);
  assert.deepEqual(result.out.run.small_tables, ['plans', 'app.roles']);
  assert.ok(result.report.includes('Runtime: octane-swoole (.ai/kanon.yml at b). Database: mysql (.ai/kanon.yml at b). Small tables: `plans`, `app.roles`.'), result.report);
});

test('database: an unknown value stops the run and names the allowed values', (t) => {
  for (const framework of ['laravel', 'nextjs']) {
    const refs = framework === 'nextjs' ? [coreRefs, ...nextRefDirs] : laravelBase;
    const result = dbAudit(t, { yml: 'mode: canon-first\ndatabase: sqlite\n', framework, refs });
    assert.equal(result.code, 2);
    assert.match(result.errors, /line 2: database must be one of mysql, postgresql/);
  }
});

test('database: a bad kanon.yml does not hide a missing reference family', (t) => {
  const result = dbAudit(t, { yml: 'database: sqlite\n', refs: [coreRefs, phpRefs] });
  assert.equal(result.code, 2);
  assert.match(result.errors, /hold no rules for architecture/);
  assert.doesNotMatch(result.errors, /database/);
});

const NOT_INSTALLED = 'database mysql is set in .ai/kanon.yml at b, but the rules of mysql-kanon are not installed: no database rule was checked';
const NO_ACTIVE_RULE = 'database mysql is set in .ai/kanon.yml at b, but mysql-kanon holds no active rule yet: no database rule was checked';

test('database: an engine skill that is not installed is a note, and naming its family is an error', (t) => {
  const yml = 'mode: canon-first\ndatabase: mysql\n';
  const result = dbAudit(t, { yml, refs: [...laravelBase, pgRefs] });
  assert.equal(result.code, 0, result.errors);
  assert.deepEqual(result.out.run.notes, [NOT_INSTALLED]);
  assert.equal(result.out.run.database, 'mysql');
  const asked = dbAudit(t, { yml, refs: laravelBase, families: 'mysql-migrations' });
  assert.equal(asked.code, 2);
  assert.match(asked.errors, /sets database mysql, but the --references folders hold no rules for mysql-migrations: pass the references folder of mysql-kanon/);
});

test('database: an engine skill without an active rule is another note, and naming its family says so', (t) => {
  const yml = 'mode: canon-first\ndatabase: mysql\n';
  const result = dbAudit(t, { yml, refs: [...laravelBase, emptyMysqlRefs] });
  assert.equal(result.code, 0, result.errors);
  assert.deepEqual(result.out.run.notes, [NO_ACTIVE_RULE]);
  assert.equal(result.out.run.database, 'mysql');
  const asked = dbAudit(t, { yml, refs: [...laravelBase, emptyMysqlRefs], families: 'mysql-migrations' });
  assert.equal(asked.code, 2);
  assert.match(asked.errors, /sets database mysql, but mysql-migrations holds no active rule yet: leave it out of --families/);
});

test('database: a database family needs the key of its engine', (t) => {
  for (const yml of [undefined, 'mode: canon-first\n', 'database: postgresql\n']) {
    const result = dbAudit(t, { yml, families: 'mysql-migrations' });
    assert.equal(result.code, 2);
    assert.match(result.errors, /"mysql-migrations" is a database family: it is audited only when \.ai\/kanon\.yml sets its database/);
  }
});

const frameworkRefs = {
  laravel: laravelBase,
  symfony: [coreRefs, phpRefs, symfonyRefs],
  php: [coreRefs, phpRefs],
  node: [coreRefs, path.join(repoRoot, 'kanon/typescript-kanon/references'), path.join(repoRoot, 'kanon/node-kanon/references')],
  nextjs: [coreRefs, ...nextRefDirs],
  nestjs: [coreRefs, tsRefs, nodeRefs, nestRefs],
  vue: [coreRefs, path.join(repoRoot, 'kanon/typescript-kanon/references'), path.join(repoRoot, 'kanon/vue-kanon/references')],
  nuxt: [coreRefs, path.join(repoRoot, 'kanon/typescript-kanon/references'), path.join(repoRoot, 'kanon/vue-kanon/references'), path.join(repoRoot, 'kanon/nuxt-kanon/references')],
};

test('database: laravel, symfony, php and node each accept the engine family', (t) => {
  assert.deepEqual(DATABASE_FRAMEWORKS, ['laravel', 'symfony', 'php', 'node']);
  for (const framework of DATABASE_FRAMEWORKS) {
    const result = dbAudit(t, { yml: 'database: postgresql\n', framework, families: 'postgresql-migrations', refs: [...frameworkRefs[framework], pgRefs], input: dbInput });
    assert.equal(result.code, 0, `${framework}: ${result.errors}`);
    assert.deepEqual(found(result).sort(), ['PGSQL-001 postgresql-migrations', 'SQL-001 postgresql-migrations'], framework);
    assert.equal(result.out.run.database, 'postgresql', framework);
  }
});

test('database: nextjs, nestjs, vue and nuxt parse the key and otherwise ignore it', (t) => {
  for (const framework of ['nextjs', 'nestjs', 'vue', 'nuxt']) {
    const refs = [...frameworkRefs[framework], mysqlRefs];
    const without = dbAudit(t, { yml: 'mode: canon-first\n', framework, refs, input: dbInput });
    const withKey = dbAudit(t, { yml: 'mode: canon-first\ndatabase: mysql\nsmall_tables:\n  - plans\n', framework, refs, input: dbInput });
    assert.equal(withKey.code, 0, `${framework}: ${withKey.errors}`);
    assert.deepEqual(withKey.out, without.out, framework);
    assert.equal(withKey.report, without.report, framework);
    assert.equal(withKey.out.run.database, undefined);
    const asked = dbAudit(t, { yml: 'database: mysql\n', framework, refs, families: 'mysql-migrations' });
    assert.equal(asked.code, 2);
    assert.match(asked.errors, new RegExp(`"mysql-migrations" is a database family, and a ${framework} audit reads no database rule`));
  }
});

test('database: an overlay entry may name a rule of the declared engine only', (t) => {
  const entry = (id) => `  - id: ${id}\n    effect: adopt\n    evidence:\n      - CLAUDE.md:1\n`;
  const result = dbAudit(t, { yml: `database: mysql\noverlay:\n${entry('MYSQL-001')}${entry('SQL-001')}${entry('PGSQL-001')}` });
  assert.deepEqual(result.out.run.notes, ['overlay entry PGSQL-001 names no rule in the references']);
});

test('database: the table agrees with both schemas and no family joins a framework list', () => {
  const read = (file) => JSON.parse(readFileSync(path.join(repoRoot, file), 'utf8'));
  const run = read('kanon/kanon-pr-audit/references/findings.schema.json').properties.run.properties;
  const yml = read('kanon/standards-discovery/references/kanon-yml.schema.json').properties;
  assert.deepEqual(run.database.enum, Object.keys(DATABASES));
  assert.deepEqual(yml.database.enum, Object.keys(DATABASES));
  assert.deepEqual(run.small_tables, { type: 'array', minItems: 1, items: run.small_tables.items });
  assert.equal(yml.small_tables.items.pattern, run.small_tables.items.pattern);
  assert.equal(yml.small_tables.minItems, 1);
  for (const name of ['users', 'public.users', '2fa_codes', 'a$b']) assert.match(name, new RegExp(yml.small_tables.items.pattern));
  for (const name of ['a.b.c', 'a b', 'a-b', '', 'a`b']) assert.doesNotMatch(name, new RegExp(yml.small_tables.items.pattern));
  for (const [name, database] of Object.entries(DATABASES)) {
    assert.equal(database.skill, `${name}-kanon`);
    for (const family of database.families) {
      for (const list of Object.values(FRAMEWORK_FAMILIES)) assert.ok(!list.includes(family), `${family} is in a framework list`);
    }
  }
});

// ---- twin rules (#576) ----------------------------------------------------------------------

const twin = (id, file = 'app/X.php', line = 12, extra = {}) => ({ id, file, line, why: 'w', fix: 'f', ...extra });
const twinRun = (input, over = {}) => buildFindings({ framework: 'laravel', rules, overlay: null, lines: input, base: 'b', head: 'h', modeSource: 's', ...over });
const TWIN_DROP = { id: 'ORCH-006', file: 'app/X.php', line: 12, reason: 'ORCH-006 is a duplicate of MD-030, reported at app/X.php:12. Twin why: w' };

test('twins: a twin and its target on one line are one finding, the target, and one dropped entry naming both', () => {
  const result = twinRun([twin('ORCH-006'), twin('MD-030')]);
  assert.deepEqual(result.findings.map((f) => f.id), ['MD-030']);
  assert.deepEqual(result.dropped, [TWIN_DROP]);
  assert.deepEqual(validate(schema(), result), []);
});

test('twins: the input order does not matter', () => {
  const result = twinRun([twin('MD-030'), twin('ORCH-006')]);
  assert.deepEqual(result.findings.map((f) => f.id), ['MD-030']);
  assert.deepEqual(result.dropped, [TWIN_DROP]);
});

test('twins: a twin reported alone stays a finding', () => {
  const result = twinRun([twin('ORCH-006')]);
  assert.deepEqual(result.findings.map((f) => f.id), ['ORCH-006']);
  assert.deepEqual(result.dropped, []);
});

test('twins: a twin and its target on different lines or in different files both stay', () => {
  for (const other of [twin('MD-030', 'app/X.php', 13), twin('MD-030', 'app/A.php', 12)]) {
    const result = twinRun([twin('ORCH-006'), other]);
    assert.deepEqual(result.findings.map((f) => f.id), ['ORCH-006', 'MD-030']);
    assert.deepEqual(result.dropped, []);
  }
});

test('twins: a target that is not a finding leaves the twin: bad keyword, unknown ID, unaudited family', () => {
  const badKeyword = twinRun([twin('ORCH-006'), twin('MD-030', 'app/X.php', 12, { keyword: 'SHOULD' })]);
  assert.deepEqual(badKeyword.findings.map((f) => f.id), ['ORCH-006']);
  assert.equal(badKeyword.dropped.length, 1);
  assert.equal(badKeyword.dropped[0].id, 'MD-030');
  const withTarget = (change) => {
    const map = new Map(rules);
    change(map);
    return twinRun([twin('ORCH-006'), twin('MD-030')], { rules: map });
  };
  const unknown = withTarget((map) => map.delete('MD-030'));
  assert.deepEqual(unknown.findings.map((f) => f.id), ['ORCH-006']);
  const unaudited = withTarget((map) => map.set('MD-030', { ...rules.get('MD-030'), family: 'not-a-family' }));
  assert.deepEqual(unaudited.findings.map((f) => f.id), ['ORCH-006']);
  assert.match(unaudited.dropped[0].reason, /not part of a laravel audit/);
});

test('twins: a target on a blank line takes its twin down with it, because both cite that line', () => {
  const readFileLines = () => ({ lines: ['x', '', 'y'] });
  const result = twinRun([twin('ORCH-006', 'app/X.php', 2), twin('MD-030', 'app/X.php', 2)], { readFileLines });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.dropped.map((d) => d.reason), ['cited line 2 is blank', 'cited line 2 is blank']);
});

test('twins: two IDs that are not twins on one line are two findings', () => {
  const result = twinRun([twin('ORCH-008'), twin('ORCH-005')]);
  assert.deepEqual(result.findings.map((f) => f.id), ['ORCH-008', 'ORCH-005']);
  assert.deepEqual(result.dropped, []);
});

test('twins: the same twin ID twice on a line is still the old duplicate, and the target still drops it once', () => {
  const result = twinRun([twin('ORCH-006'), twin('ORCH-006'), twin('MD-030')]);
  assert.deepEqual(result.findings.map((f) => f.id), ['MD-030']);
  assert.deepEqual(result.dropped.map((d) => d.reason), ['duplicate of ORCH-006 at app/X.php:12', TWIN_DROP.reason]);
});

const softened = (id) => parseKanonYml(`mode: project-first\noverlay:\n  - id: ${id}\n    effect: change\n    evidence:\n      - CLAUDE.md:1\n`);
const softenedBoth = parseKanonYml('mode: project-first\noverlay:\n  - id: MD-030\n    effect: change\n    evidence:\n      - CLAUDE.md:1\n  - id: ORCH-006\n    effect: change\n    evidence:\n      - CLAUDE.md:1\n');
const kindsOf = (overlay, input = [twin('ORCH-006'), twin('MD-030')]) => twinRun(input, { overlay }).findings.map((f) => [f.id, f.kind]);

test('twins: project-first, an overlay entry on the target alone keeps both: the twin a finding, the target a suggestion', () => {
  assert.deepEqual(kindsOf(softened('MD-030')), [['ORCH-006', 'finding'], ['MD-030', 'suggestion']]);
  assert.deepEqual(twinRun([twin('ORCH-006'), twin('MD-030')], { overlay: softened('MD-030') }).dropped, []);
});

test('twins: project-first, an overlay entry on the twin alone drops the twin and the target stays a finding', () => {
  const result = twinRun([twin('ORCH-006'), twin('MD-030')], { overlay: softened('ORCH-006') });
  assert.deepEqual(result.findings.map((f) => [f.id, f.kind]), [['MD-030', 'finding']]);
  assert.deepEqual(result.dropped, [TWIN_DROP]);
});

test('twins: project-first, an overlay entry on both keeps both as suggestions', () => {
  assert.deepEqual(kindsOf(softenedBoth), [['ORCH-006', 'suggestion'], ['MD-030', 'suggestion']]);
});

test('twins: a target of lower severity than the twin keeps both, one of higher severity drops the twin', () => {
  const pair = (twinKeyword, targetKeyword) => twinRun([twin('MD-024', 'app/X.php', 12, twinKeyword), twin('ORCH-012', 'app/X.php', 12, targetKeyword)]);
  const low = pair({}, { keyword: 'MAY' });
  assert.deepEqual(low.findings.map((f) => [f.id, f.severity]), [['MD-024', 'high'], ['ORCH-012', 'low']]);
  assert.deepEqual(low.dropped, []);
  const same = pair({}, {});
  assert.deepEqual(same.findings.map((f) => f.id), ['ORCH-012']);
  assert.equal(same.dropped[0].reason, 'MD-024 is a duplicate of ORCH-012, reported at app/X.php:12. Twin why: w');
  const higher = twinRun([twin('ORCH-006', 'app/X.php', 12, { keyword: 'MAY' }), twin('MD-030')]);
  assert.deepEqual(higher.findings.map((f) => [f.id, f.severity]), [['MD-030', 'high']]);
  assert.equal(higher.dropped[0].id, 'ORCH-006');
});

test('twins: a trial run drops a twin under the same condition', () => {
  const result = twinRun([twin('ORCH-006'), twin('MD-030')], { trialFamilies: ['orchestration-di', 'models-domain'] });
  assert.deepEqual(result.findings.map((f) => f.id), ['MD-030']);
  assert.deepEqual(result.dropped, [TWIN_DROP]);
});

test('twins: parseRules reads every duplicate_of the references render, and they equal the catalog', () => {
  const all = parseRules([coreRefs, phpRefs, laravelRefs, symfonyRefs, ...nextRefDirs]);
  const dir = path.join(repoRoot, 'kanon', 'catalog');
  const expected = new Map();
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'schema.json' && n !== 'families.json')) {
    for (const section of JSON.parse(readFileSync(path.join(dir, name), 'utf8')).sections) {
      for (const entry of section.entries) if (entry.status === 'active' && entry.duplicate_of !== undefined) expected.set(entry.id, entry.duplicate_of);
    }
  }
  assert.ok(expected.size >= 11, `${expected.size} twins`);
  const read = new Map([...all].filter(([, rule]) => rule.duplicate_of !== undefined).map(([id, rule]) => [id, rule.duplicate_of]));
  assert.deepEqual(read, expected);
});

test('twins: a Duplicate of sub-bullet belongs to the last rule line read, also one skipped as seen; other nested items do not match', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-refs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'a.md'), '- `TEST-001` **MUST** a.\n  - Duplicate of: `TEST-009`\n- `TEST-002` **MUST** b.\n');
  writeFileSync(path.join(dir, 'b.md'), [
    '- `TEST-002` **MUST** b again.',
    '  - Duplicate of: `TEST-005`',
    '1. `TEST-003` **MUST** c.',
    '   - Duplicate of the cache: `TEST-001`',
    '   - See Duplicate of: `TEST-001`',
    '   - Duplicate of: `TEST-001` and more',
    '- `TEST-004` **MUST** d.',
    '',
    '  | table |',
    '',
    '  - Duplicate of: `TEST-001`',
    '',
  ].join('\n'));
  const parsed = parseRules([dir]);
  assert.equal(parsed.get('TEST-001').duplicate_of, 'TEST-009');
  assert.equal(parsed.get('TEST-002').duplicate_of, undefined);
  assert.equal(parsed.get('TEST-003').duplicate_of, undefined);
  assert.equal(parsed.get('TEST-004').duplicate_of, 'TEST-001');
});

test('twins: the dropped reason names twin, target and place, then the twin why on one line, and the report escapes it', () => {
  const why = 'Wider than the target:\n  the whole\tfile\u202e';
  const result = twinRun([twin('ORCH-006', 'app/X.php', 12, { why }), twin('MD-030')]);
  assert.equal(result.dropped[0].reason, 'ORCH-006 is a duplicate of MD-030, reported at app/X.php:12. Twin why: Wider than the target: the whole file\u202e');
  assert.deepEqual(validate(schema(), result), []);
  const report = renderReport(result, null);
  assert.match(report, /- ORCH-006 `app\/X\.php:12` - ORCH-006 is a duplicate of MD-030, reported at app\/X\.php:12\. Twin why: Wider than the target: the whole file\\u202e$/m);
  assert.doesNotMatch(report, /\u202e/);
});

test('twins: a CRLF reference keeps its duplicate_of', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-refs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'a.md'), '- `TEST-001` **MUST** a.\r\n  - Duplicate of: `TEST-009`\r\n- `TEST-002` **MUST** b.\r\n');
  const parsed = parseRules([dir]);
  assert.equal(parsed.get('TEST-001').duplicate_of, 'TEST-009');
  assert.equal(parsed.get('TEST-002').duplicate_of, undefined);
});

test('twins: a heading or a paragraph between a rule and a Duplicate of line ends the rule', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-refs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'a.md'), '- `TEST-001` **MUST** a.\n\n## Heading\n\n  - Duplicate of: `TEST-009`\n- `TEST-002` **MUST** b.\n\nA paragraph.\n  - Duplicate of: `TEST-009`\n');
  const parsed = parseRules([dir]);
  assert.equal(parsed.get('TEST-001').duplicate_of, undefined);
  assert.equal(parsed.get('TEST-002').duplicate_of, undefined);
});

// ---- two audit runs (#594) ------------------------------------------------------------------

const merge = (first, second) => mergeRuns([twinRun(first), twinRun(second)], rules);
const places = (result) => result.findings.map((f) => `${f.id}@${f.line}[${f.runs}]`);
const orch8 = (line, extra = {}, file = 'app/X.php') => twin('ORCH-008', file, line, extra);

test('two runs: the same finding at lines 40 and 42 is one finding of both runs, at lines 10 and 80 it is two', () => {
  assert.equal(MERGE_WINDOW, 3);
  const near = merge([orch8(40)], [orch8(42)]);
  assert.deepEqual(places(near), ['ORCH-008@40[1,2]']);
  assert.equal(near.findings.length, 1);
  assert.deepEqual(places(merge([orch8(10)], [orch8(80)])), ['ORCH-008@10[1]', 'ORCH-008@80[2]']);
  // At most 3 lines apart.
  assert.deepEqual(places(merge([orch8(10)], [orch8(13)])), ['ORCH-008@10[1,2]']);
  assert.deepEqual(places(merge([orch8(13)], [orch8(10)])), ['ORCH-008@13[1,2]']);
  assert.deepEqual(places(merge([orch8(10)], [orch8(14)])), ['ORCH-008@10[1]', 'ORCH-008@14[2]']);
  // The same rule in another file, or another rule in the same file, is another finding.
  assert.deepEqual(places(merge([orch8(10)], [orch8(10, {}, 'app/A.php')])), ['ORCH-008@10[1]', 'ORCH-008@10[2]']);
  assert.deepEqual(places(merge([orch8(10)], [twin('ORCH-007', 'app/X.php', 10)])), ['ORCH-008@10[1]', 'ORCH-007@10[2]']);
});

test('two runs: a finding of one run only keeps its mark, and the merged entry keeps the line of run 1', () => {
  assert.deepEqual(places(merge([orch8(5)], [])), ['ORCH-008@5[1]']);
  assert.deepEqual(places(merge([], [orch8(5)])), ['ORCH-008@5[2]']);
  const both = merge([orch8(20, { why: 'one' })], [orch8(22, { why: 'two' })]);
  assert.equal(both.findings[0].line, 20);
  assert.equal(both.findings[0].why, 'one');
});

test('two runs: a match is one to one and never inside a run: run 1 {10} with run 2 {10, 12} are two findings', () => {
  assert.deepEqual(places(merge([orch8(10)], [orch8(10), orch8(12)])), ['ORCH-008@10[1,2]', 'ORCH-008@12[2]']);
  assert.deepEqual(places(merge([orch8(10), orch8(12)], [orch8(11)])), ['ORCH-008@10[1,2]', 'ORCH-008@12[1]']);
  // Two findings of one run that stand next to each other stay two.
  assert.deepEqual(places(merge([orch8(10), orch8(11)], [])), ['ORCH-008@10[1]', 'ORCH-008@11[1]']);
});

test('two runs: the exact line first, then the nearest, and the order of the lines changes nothing', () => {
  const permutations = (list) => (list.length <= 1 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));
  const expected = ['ORCH-008@10[1,2]', 'ORCH-008@12[1,2]', 'ORCH-008@14[2]', 'ORCH-008@20[1,2]'];
  for (const one of permutations([10, 12, 20])) {
    for (const two of permutations([11, 13, 14, 19])) {
      assert.deepEqual(places(merge(one.map((n) => orch8(n)), two.map((n) => orch8(n)))).sort(), expected, `${one} ${two}`);
    }
  }
  // An exact match wins over a nearer neighbour of the other finding.
  assert.deepEqual(places(merge([orch8(10), orch8(11)], [orch8(11)])).sort(), ['ORCH-008@10[1]', 'ORCH-008@11[1,2]']);
});

test('two runs: a finding of one rating is replaced whole by the other run only when that one rated it higher', () => {
  const should = 'ORCH-007';
  assert.equal(rules.get(should).keyword, 'SHOULD');
  const low = (line, why) => twin(should, 'app/X.php', line, { why, fix: `fix ${why}`, justification: `because ${why}` });
  const med = (line, why) => twin(should, 'app/X.php', line, { why, fix: `fix ${why}` });
  const up = merge([low(5, 'one')], [med(7, 'two')]).findings[0];
  assert.deepEqual([up.line, up.severity, up.why, up.fix, up.justification, up.runs], [5, 'med', 'two', 'fix two', undefined, [1, 2]]);
  assert.ok(!Object.hasOwn(up, 'justification'), 'run 2 had none, so the justification of run 1 does not stay');
  const kept = merge([med(5, 'one')], [low(7, 'two')]).findings[0];
  assert.deepEqual([kept.line, kept.severity, kept.why, kept.justification, kept.runs], [5, 'med', 'one', undefined, [1, 2]]);
  const equal = merge([med(5, 'one')], [med(6, 'two')]).findings[0];
  assert.equal(equal.why, 'one');
  const both = merge([low(5, 'one')], [low(6, 'two')]).findings[0];
  assert.deepEqual([both.why, both.justification, both.severity], ['one', 'because one', 'low']);
  const gain = merge([med(5, 'one')], [twin(should, 'app/X.php', 6, { why: 'two', fix: 'f', justification: 'j' })]).findings[0];
  assert.equal(gain.why, 'one', 'lower in run 2: run 1 stays');
});

test('two runs: equal dropped entries of both runs are one entry with both marks', () => {
  const bad = (line) => twin('ZZZ-999', 'app/X.php', line);
  const result = merge([bad(3), orch8(1)], [bad(3), bad(4), orch8(1)]);
  assert.deepEqual(result.dropped.map((d) => [d.id, d.line, d.runs]), [['ZZZ-999', 3, [1, 2]], ['ZZZ-999', 4, [2]]]);
  assert.deepEqual(merge([bad(3)], []).dropped.map((d) => d.runs), [[1]]);
  assert.deepEqual(validate(schema(), { run: { mode: 'canon-first', mode_source: 's', framework: 'laravel', families_audited: [], base: 'a', head: 'b', notes: [] }, ...result }), []);
});

test('two runs: a twin of one run and its target in the other run are one finding, when they stand at most the window apart', () => {
  const drop = (result) => result.dropped.map((d) => `${d.id}@${d.line}[${d.runs}]`);
  const one = merge([twin('MD-030', 'app/X.php', 12)], [twin('ORCH-006', 'app/X.php', 12)]);
  assert.deepEqual(places(one), ['MD-030@12[1]']);
  assert.deepEqual(drop(one), ['ORCH-006@12[2]']);
  assert.match(one.dropped[0].reason, /^ORCH-006 is a duplicate of MD-030, reported at app\/X\.php:12\. Twin why: w$/);
  const apart = merge([twin('MD-030', 'app/X.php', 12)], [twin('ORCH-006', 'app/X.php', 15)]);
  assert.deepEqual(places(apart), ['MD-030@12[1]']);
  assert.match(apart.dropped[0].reason, /reported at app\/X\.php:12\./);
  assert.deepEqual(places(merge([twin('ORCH-006', 'app/X.php', 12)], [twin('MD-030', 'app/X.php', 9)])), ['MD-030@9[2]']);
  assert.deepEqual(places(merge([twin('MD-030', 'app/X.php', 12)], [twin('ORCH-006', 'app/X.php', 16)])), ['MD-030@12[1]', 'ORCH-006@16[2]']);
  assert.deepEqual(places(merge([twin('MD-030', 'app/X.php', 12)], [twin('ORCH-006', 'app/A.php', 12)])), ['MD-030@12[1]', 'ORCH-006@12[2]']);
  // They stay when they share a run, as in one run today: a twin and its target on different lines both stay.
  assert.deepEqual(places(merge([twin('MD-030', 'app/X.php', 12), twin('ORCH-006', 'app/X.php', 14)], [])), ['MD-030@12[1]', 'ORCH-006@14[1]']);
  assert.deepEqual(places(merge([twin('MD-030', 'app/X.php', 12)], [twin('MD-030', 'app/X.php', 12), twin('ORCH-006', 'app/X.php', 14)])), ['MD-030@12[1,2]', 'ORCH-006@14[2]']);
  // Run 1 dropped its own twin. The twin that run 2 saw alone is then the twin of a target that no run shares with it.
  const both = merge([twin('MD-030', 'app/X.php', 12), twin('ORCH-006', 'app/X.php', 12)], [twin('ORCH-006', 'app/X.php', 12)]);
  assert.deepEqual(places(both), ['MD-030@12[1]']);
  assert.deepEqual(drop(both), ['ORCH-006@12[1]', 'ORCH-006@12[2]']);
});

test('two runs: the schema takes old files and new ones, and the merged file is valid', () => {
  const merged = { run: { mode: 'canon-first', mode_source: 's', framework: 'laravel', families_audited: [], base: 'a', head: 'b', notes: [], runs: 2, runs_why: 'why', cost: [{ tokens: 5, seconds: null }, { tokens: null, seconds: 7 }] }, ...merge([orch8(1)], [orch8(2), orch8(50)]) };
  assert.deepEqual(validate(schema(), merged), []);
  const { runs, runs_why: why, cost, ...old } = merged.run;
  assert.deepEqual(validate(schema(), { ...merged, run: old, findings: merged.findings.map(({ runs: marks, ...finding }) => finding) }), []);
  assert.ok(validate(schema(), { ...merged, run: { ...merged.run, runs: 3 } }).length > 0);
  assert.ok(validate(schema(), { ...merged, findings: [{ ...merged.findings[0], runs: [3] }] }).length > 0);
});

// The command: two auditor files, the arguments of runs.mjs, and what came out.
const duo = (t, inputs, { families = DI, args = ['--runs', '2', '--runs-why', 'test reason'], before = {}, outs } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = inputs.map((lines, i) => {
    const file = path.join(dir, `auditor-${i + 1}.jsonl`);
    writeFileSync(file, lines.map((line) => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join(''));
    return file;
  });
  const out = { json: path.join(dir, 'f.json'), report: path.join(dir, 'r.md'), ...outs?.(files) };
  for (const file of Object.values(before)) writeFileSync(path.join(dir, file), 'old');
  const r = spawnSync('node', [path.join(here, 'findings.mjs'), '--families', families, '--framework', 'laravel', '--references', coreRefs, '--references', phpRefs, '--references', laravelRefs,
    '--base', 'b', '--head', 'h', '--worktree', '--repo', fixtureRepo, ...files.flatMap((file) => ['--input', file]), ...args.map((a) => (typeof a === 'function' ? a(dir, files) : a)),
    '--out-json', out.json, '--out-report', out.report], { encoding: 'utf8' });
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  const jsonOf = (text) => {
    try {
      return text === null ? null : JSON.parse(text);
    } catch {
      return null; // an output that names an input is that input
    }
  };
  return { status: r.status, stderr: r.stderr, dir, files, json: jsonOf(read(out.json)), report: read(out.report), out };
};
const at = (id, file, line, extra = {}) => ({ id, file, line, why: 'w', fix: 'f', ...extra });
const mine = (...rest) => [from(DI), ...rest];

test('two runs: the report says two runs and why, and how many findings each run reported', (t) => {
  const r = duo(t, [mine(at('ORCH-008', 'app/A.php', 10), at('ORCH-008', 'app/A.php', 30)), mine(at('ORCH-008', 'app/A.php', 12), at('ORCH-008', 'app/A.php', 20))]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.report.split('\n');
  assert.ok(lines.includes('Runs: 2. Why: test reason'), r.report);
  assert.ok(lines.includes('Reported by both runs: 1. By run 1 only: 1. By run 2 only: 1.'), r.report);
  assert.match(r.report, /\*\*Verdict:\*\* 3 findings \(/);
  assert.equal(lines.filter((l) => l.includes('`app/A.php:10`') && !l.includes('Reported by')).length, 1);
  assert.ok(lines.some((l) => l.includes('`app/A.php:30`') && l.endsWith('Reported by run 1 only.')));
  assert.ok(lines.some((l) => l.includes('`app/A.php:20`') && l.endsWith('Reported by run 2 only.')));
  assert.ok(lines.indexOf('Runs: 2. Why: test reason') < lines.indexOf('### High (MUST violations)'));
  assert.deepEqual(r.json.findings.map((f) => f.runs), [[1, 2], [1], [2]]);
  assert.deepEqual([r.json.run.runs, r.json.run.runs_why], [2, 'test reason']);
  assert.equal(r.json.run.cost, undefined);
  assert.match(r.report, /Severity comes from the keyword of the rule/);
});

test('two runs: a finding of run 2 only is not grouped with a finding of both runs, and suggestions carry the mark too', (t) => {
  const yml = "mode: project-first\noverlay:\n  - id: ORCH-008\n    effect: 'off'\n    evidence:\n      - CLAUDE.md:1\n";
  const r = duo(t, [mine(at('ORCH-008', 'app/A.php', 10)), mine(at('ORCH-008', 'app/A.php', 10), at('ORCH-008', 'app/A.php', 30))], {
    args: ['--runs', '2', '--runs-why', 'why', '--kanon-yml', (dir) => { writeFileSync(path.join(dir, 'kanon.yml'), yml); return path.join(dir, 'kanon.yml'); }],
  });
  assert.equal(r.status, 0, r.stderr);
  const suggestions = r.report.split('### Suggestions (project rule wins)\n\n')[1].split('\n\n')[0].split('\n');
  assert.equal(suggestions.length, 2);
  assert.ok(suggestions[1].endsWith('Reported by run 2 only.'));
  assert.ok(!suggestions[0].includes('Reported by'));
  assert.match(r.report, /Reported by both runs: 0\. By run 1 only: 0\. By run 2 only: 0\./, 'suggestions are not counted');
});

test('two runs: --runs 1 says one run and why, with no split', (t) => {
  const r = duo(t, [mine(at('ORCH-008', 'app/A.php', 10))], { args: ['--runs', '1', '--runs-why', 'the argument --runs 1 set the number of runs'] });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.report.split('\n').includes('Runs: 1. Why: the argument --runs 1 set the number of runs'));
  assert.doesNotMatch(r.report, /Reported by/);
  assert.deepEqual(r.json.findings.map((f) => f.runs), [undefined]);
  assert.deepEqual([r.json.run.runs, r.json.run.runs_why], [1, 'the argument --runs 1 set the number of runs']);
});

test('two runs: the cost line gives tokens and time for each run, and a total only when both are known', (t) => {
  const cost = (...values) => values.flatMap((value) => ['--cost', value]);
  const base = ['--runs', '2', '--runs-why', 'why'];
  const line = (r) => r.report.split('\n').find((l) => l.startsWith('Cost: '));
  const input = [mine(at('ORCH-008', 'app/A.php', 10)), mine(at('ORCH-008', 'app/A.php', 10))];
  const known = duo(t, input, { args: [...base, ...cost('1507200,251', '1546251,278')] });
  assert.equal(known.status, 0, known.stderr);
  assert.equal(line(known), 'Cost: run 1: 1,507,200 tokens, 4 min 11 s; run 2: 1,546,251 tokens, 4 min 38 s; total: 3,053,451 tokens, 8 min 49 s (the run times added up, not elapsed time: the runs can overlap in time).');
  assert.deepEqual(known.json.run.cost, [{ tokens: 1507200, seconds: 251 }, { tokens: 1546251, seconds: 278 }]);
  const partly = duo(t, input, { args: [...base, ...cost('unknown,251', '1546251,45')] });
  assert.equal(line(partly), 'Cost: run 1: tokens unknown, 4 min 11 s; run 2: 1,546,251 tokens, 45 s; total: tokens unknown, 4 min 56 s (the run times added up, not elapsed time: the runs can overlap in time).');
  const none = duo(t, input, { args: [...base, ...cost('5,unknown', '6,unknown')] });
  assert.equal(line(none), 'Cost: run 1: 5 tokens, time unknown; run 2: 6 tokens, time unknown; total: 11 tokens, time unknown (the run times added up, not elapsed time: the runs can overlap in time).');
  assert.deepEqual(none.json.run.cost, [{ tokens: 5, seconds: null }, { tokens: 6, seconds: null }]);
  const single = duo(t, [input[0]], { args: ['--runs', '1', '--runs-why', 'why', ...cost('100,60')] });
  assert.equal(line(single), 'Cost: run 1: 100 tokens, 1 min 0 s.');
  assert.equal(line(duo(t, input, { args: base })), undefined);
});

test('two runs: a family that one run left without an answer is named with its run, and the report keeps what the other run sent', (t) => {
  const families = `${DI},${REL}`;
  const run1 = [from(DI), at('ORCH-008', 'app/A.php', 10), from(REL)];
  const run2 = [from(DI), at('ORCH-008', 'app/A.php', 10), from(REL), clean(REL)];
  const r = duo(t, [run1, run2], { families });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /run 1: no answer for reliability from its own auditor/);
  assert.doesNotMatch(r.stderr, /run 2/);
  const note = r.report.split('\n').find((l) => l.startsWith('Note: '));
  assert.equal(note, 'Note: No answer for reliability came in run 1, so what this report has for reliability comes from run 2.');
  assert.doesNotMatch(r.report, /got no answer/);
  assert.ok(r.json.run.notes.includes(note.slice(6)));
  // The lines of a family that another auditor of that run sent are not the answer of its own auditor.
  const cited = duo(t, [[from(DI), clean(DI), at('REL-001', 'app/A.php', 3), from(REL)], run2], { families });
  assert.equal(cited.status, 0, cited.stderr);
  assert.equal(cited.report.split('\n').find((l) => l.startsWith('Note: ')), 'Note: No answer for reliability came in run 1, so what this report has for reliability comes from run 2. What run 1 lists for reliability came from another auditor.');
  assert.deepEqual(cited.json.findings.map((f) => [f.id, f.runs]), [['REL-001', [1]], ['ORCH-008', [2]]]);
  // Silent in both runs: the verdict says so.
  const silent = duo(t, [run1, run1], { families });
  assert.match(silent.stderr, /run 1: no answer for reliability from its own auditor; run 2: no answer for reliability from its own auditor/);
  assert.match(silent.report, /but 1 family got no answer \(reliability\), so this does not cover its rules/);
  assert.ok(silent.report.split('\n').some((l) => l.startsWith('Note: No answer for reliability came from its own auditor')));
  const nothing = duo(t, [[from(DI), from(REL)], [from(DI), from(REL)]], { families });
  assert.match(nothing.report, /\*\*Verdict:\*\* no result: no family got an answer/);
});

test('two runs: the lines never shown are labelled by run, and the clause about an auditor shown nothing needs both runs', (t) => {
  const shown = (unseen) => ({ families: [{ family: DI, transcript: true, added: 5, unseen, files: unseen === 0 ? [] : [{ file: 'app/A.php', unseen }] }] });
  const given = (...list) => list.map((value, i) => (dir) => {
    if (value === 'none') return 'none';
    const file = path.join(dir, `shown-${i + 1}.json`);
    writeFileSync(file, JSON.stringify(value));
    return file;
  });
  const args = (...list) => ['--runs', '2', '--runs-why', 'why', ...given(...list).flatMap((f) => ['--shown-lines', f])];
  const input = [mine(at('ORCH-008', 'app/A.php', 10)), mine(at('ORCH-008', 'app/A.php', 10))];
  const blindOne = duo(t, input, { args: args(shown(5), shown(2)) });
  assert.equal(blindOne.status, 0, blindOne.stderr);
  assert.match(blindOne.report, /### Added lines never shown to an auditor\n/);
  assert.match(blindOne.report, /^Run 1:$/m);
  assert.match(blindOne.report, /^- orchestration-di: 5 of 5 added lines never shown/m);
  assert.match(blindOne.report, /^Run 2:$/m);
  assert.match(blindOne.report, /^- orchestration-di: 2 of 5 added lines never shown/m);
  assert.doesNotMatch(blindOne.report, /was shown none of its counted added lines/);
  const blindBoth = duo(t, input, { args: args(shown(5), shown(5)) });
  assert.match(blindBoth.report, /but 1 auditor was shown none of its counted added lines \(orchestration-di\)/);
  const noNumbers = duo(t, input, { args: args(shown(5), 'none') });
  assert.equal(noNumbers.status, 0, noNumbers.stderr);
  assert.match(noNumbers.report, /^Run 2: What the auditors were shown was not counted/m);
  assert.doesNotMatch(noNumbers.report, /was shown none/);
  // With no number for either run the section says that nobody counted.
  const missing = duo(t, input);
  assert.match(missing.report, /^Run 1: What the auditors were shown was not counted/m);
  // None of it without a count: one input, one file, and a file named none is a file.
  const one = duo(t, [input[0]], { args: ['--runs', '1', '--runs-why', 'why', '--shown-lines', 'none'] });
  assert.equal(one.status, 2);
  assert.match(one.stderr, /cannot read --shown-lines none/);
});

test('two runs: the arguments that cannot be right stop the run before any output is touched or after the old ones are gone', (t) => {
  const input = [mine(at('ORCH-008', 'app/A.php', 10)), mine(at('ORCH-008', 'app/A.php', 10))];
  const old = { json: 'f.json', report: 'r.md' };
  const stale = (r) => [r.json, r.report];
  // Counts that disagree: an ordinary error, and the old report is gone, so it cannot pass for a new one.
  for (const [inputs, args, message] of [
    [[input[0]], ['--runs', '2', '--runs-why', 'why'], /--runs 2 needs 2 --input files, got 1/],
    [input, ['--runs', '1', '--runs-why', 'why'], /--runs 1 needs 1 --input file, got 2/],
    [input, [], /--input given twice/],
    [input, ['--runs', '2'], /--runs and --runs-why go together/],
    [[input[0]], ['--runs-why', 'why'], /--runs and --runs-why go together/],
    [input, ['--runs', '3', '--runs-why', 'why'], /--runs must be 1 or 2/],
    [input, ['--runs', '2', '--runs-why', ''], /--runs-why must not be empty/],
    [input, ['--runs', '2', '--runs-why', 'why', '--cost', '1,2'], /--cost: give it once for each --input/],
    [input, ['--runs', '2', '--runs-why', 'why', '--cost', '1,2', '--cost', 'x,y'], /--cost x,y is not <tokens\|unknown>,<seconds\|unknown>/],
    [input, ['--runs', '2', '--runs-why', 'why', '--shown-lines', 'none'], /--shown-lines: give it once for each --input/],
    [[...input, input[0]], ['--runs', '2', '--runs-why', 'why'], /--runs 2 needs 2 --input files, got 3/],
  ]) {
    const r = duo(t, inputs, { args, before: old });
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, message);
    assert.deepEqual(stale(r.out).map((file) => existsSync(file)), [false, false], 'the old outputs are gone');
  }
});

test('two runs: a path that two arguments share stops the run with nothing changed, for every input', (t) => {
  const input = [mine(at('ORCH-008', 'app/A.php', 10)), mine(at('ORCH-008', 'app/A.php', 10))];
  const same = duo(t, input, { args: ['--runs', '2', '--runs-why', 'why', '--input', (dir, files) => files[0]] });
  assert.equal(same.status, 2);
  assert.match(same.stderr, /--input names the same file twice .*nothing was changed/);
  for (const [which, label] of [[0, 'first'], [1, 'second']]) {
    for (const key of ['json', 'report']) {
      const r = duo(t, input, { outs: (files) => ({ [key]: files[which] }) });
      assert.equal(r.status, 2, `${label} input as ${key}`);
      assert.match(r.stderr, /resolves to the same path as another file argument .*nothing was changed/);
      assert.equal(readFileSync(r.files[which], 'utf8').includes('ORCH-008'), true, 'the input is intact');
    }
  }
  const trial = duo(t, input, { args: ['--runs', '2', '--runs-why', 'why', '--trial', DI, '--trial-references', coreRefs, '--trial-input', (dir, files) => files[1]] });
  assert.equal(trial.status, 2);
  assert.match(trial.stderr, /--trial-input resolves to the same path as --input/);
  assert.equal(readFileSync(trial.files[1], 'utf8').includes('ORCH-008'), true);
});

test('two runs: each input is read as its own file, so the auditor lines of the two do not clash', (t) => {
  // Joined, the two files would name the family twice and stop.
  const r = duo(t, [[from(DI), at('ORCH-008', 'app/A.php', 3)], [from(DI), at('ORCH-008', 'app/A.php', 9)]]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.findings.map((f) => f.runs), [[1], [2]]);
  // A bad line names the input file that holds it.
  const bad = duo(t, [[from(DI)], [from(DI), '{"id":']]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /auditor-2\.jsonl line 2: not valid JSON/);
});


test('two runs: a trial is read once, from its own file, and is not merged', (t) => {
  const rulesDir = mkdtempSync(path.join(tmpdir(), 'kanon-trial-'));
  t.after(() => rmSync(rulesDir, { recursive: true, force: true }));
  const written = spawnSync('node', [path.join(here, 'trial.mjs'), '--families', 'mysql-migrations,sql-migrations', '--out', rulesDir], { encoding: 'utf8' });
  assert.equal(written.status, 0, written.stderr);
  const trialLine = (line) => ({ id: 'MYSQL-001', file: 'app/A.php', line, why: 'w', fix: 'f' });
  const r = duo(t, [mine(at('ORCH-008', 'app/A.php', 3)), mine(at('ORCH-008', 'app/A.php', 4))], {
    args: ['--runs', '2', '--runs-why', 'why', '--trial', 'mysql-migrations', '--trial-references', rulesDir, '--trial-input', (dir) => {
      const file = path.join(dir, 'trial.jsonl');
      writeFileSync(file, `${JSON.stringify(from('mysql-migrations'))}\n${JSON.stringify(trialLine(5))}\n`);
      return file;
    }],
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.findings.map((f) => f.runs), [[1, 2]]);
  assert.deepEqual(r.json.trial.findings.map((f) => [f.id, f.runs]), [['MYSQL-001', undefined]]);
  assert.match(r.report, /### Trial of candidate rules/);
});
