// node --test kanon/kanon-pr-audit/scripts/trial.test.mjs
// The trial of candidate rules through the three scripts: trial.mjs, node-packages.mjs and findings.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseRules, validateFindingsFile } from './findings.mjs';
import { planAudit } from './node-packages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const kanon = path.join(here, '..', '..');
// No background git maintenance in the test repositories, see tests/gitconfig.
const gitconfig = path.join(here, '..', '..', '..', 'tests', 'gitconfig');
const env = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_SYSTEM: '/dev/null' };
const scratch = mkdtempSync(path.join(tmpdir(), 'kanon-trial-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const fresh = (name) => path.join(scratch, `${name}-${counter++}`);

const node = (script, args) => spawnSync('node', [path.join(here, script), ...args], { encoding: 'utf8', env });
const ok = (result) => {
  assert.equal(result.status, 0, result.stderr);
  return result;
};
const git = (dir, args) => ok(spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8', env })).stdout.trim();
const write = (dir, files) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`);
  }
};
const commit = (dir, files) => {
  write(dir, files);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'c']);
  return git(dir, ['rev-parse', 'HEAD']);
};

// A catalog of three families, so the tests do not follow the real one: the vue families have candidates only, `mixed` has
// an active, a candidate and a deprecated rule, and `settled` has no candidate.
const rule = (id, family, status, keyword = 'MUST') => ({ id, family, scope: 'x', keyword, title: `Title ${id}.`, rule: `Text of ${id}. **${keyword}**.`, why: 'a reason', status });
const family = (name, paths, entries) => ({ family: name, title: name, intro: [`About ${name}.`], paths, render_notes: true, sections: [{ heading: 'Rules', intro: [], list: 'bullet', entries: [...entries, { note: `A note of ${name}.` }] }] });
const catalog = path.join(scratch, 'catalog');
write(catalog, {
  'families.json': [{ family: 'vue-access' }, { family: 'vue-ui' }, { family: 'vue-tooling' }, { family: 'mixed' }, { family: 'settled' }, { family: 'core', view: 'x' }],
  'vue-access.json': family('vue-access', ['**/*.vue', 'vercel.json'], [rule('VACCESS-901', 'vue-access', 'candidate'), rule('VACCESS-902', 'vue-access', 'candidate', 'SHOULD')]),
  'vue-ui.json': family('vue-ui', ['**/*.css'], [rule('VUI-901', 'vue-ui', 'candidate')]),
  'vue-tooling.json': family('vue-tooling', ['package.json'], [rule('VTOOL-901', 'vue-tooling', 'candidate')]),
  'mixed.json': family('mixed', undefined, [rule('MIX-001', 'mixed', 'active'), rule('MIX-002', 'mixed', 'candidate'), rule('MIX-003', 'mixed', 'deprecated')]),
  'settled.json': family('settled', undefined, [rule('SET-001', 'settled', 'active')]),
});
const fixtureCatalog = (name, files) => {
  const dir = fresh(name);
  cpSync(catalog, dir, { recursive: true });
  write(dir, files);
  return dir;
};
const trialOf = (families, out = fresh('refs'), from = catalog) => {
  const result = node('trial.mjs', ['--families', families, '--catalog', from, '--out', out]);
  return { out, ...result };
};

// ---- trial.mjs -----------------------------------------------------------------------------

test('trial.mjs writes the candidate rules of the named families, and no active or deprecated one', () => {
  const { out, status, stdout } = trialOf('vue-access,mixed');
  assert.equal(status, 0);
  assert.deepEqual(readdirSync(out).sort(), ['mixed.md', 'vue-access.md']);
  assert.deepEqual([...parseRules([out])].map(([id, r]) => [id, r.family, r.keyword]), [
    ['MIX-002', 'mixed', 'MUST'], ['VACCESS-901', 'vue-access', 'MUST'], ['VACCESS-902', 'vue-access', 'SHOULD'],
  ]);
  const text = readFileSync(path.join(out, 'vue-access.md'), 'utf8');
  assert.match(text, /^---\npaths:\n  - '\*\*\/\*\.vue'\n/);
  assert.match(text, /written by trial\.mjs for a trial\. None of them is active\./);
  assert.doesNotMatch(text, /Generated from/);
  assert.match(text, /- A note of vue-access\./);
  assert.match(stdout, /^vue-access: 2 candidate rule\(s\)/);
});

test('trial.mjs: an unknown family, one without a candidate and a missing catalog are clear errors, and write nothing', () => {
  const list = 'families with candidate rules: vue-access, vue-ui, vue-tooling, mixed';
  for (const [families, message] of [
    ['nope', `"nope" is not a family of the rule catalog; ${list}`],
    ['families', `"families" is not a family of the rule catalog; ${list}`],
    ['core', `"core" is not a family of the rule catalog; ${list}`],
    ['vue-access,settled', `the family "settled" has no candidate rule; ${list}`],
  ]) {
    const { out, status, stderr } = trialOf(families);
    assert.equal(status, 2);
    assert.equal(stderr, `trial.mjs: ${message}\n`);
    assert.ok(!existsSync(out));
  }
  // An installed copy of the skill: no catalog and no renderer beside it.
  const installed = fresh('installed');
  cpSync(path.join(kanon, 'kanon-pr-audit'), path.join(installed, 'kanon-pr-audit'), { recursive: true });
  const result = spawnSync('node', [path.join(installed, 'kanon-pr-audit', 'scripts', 'trial.mjs'), '--families', 'vue-ui', '--out', fresh('refs')], { encoding: 'utf8', env });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /there is no rule catalog at .*; run trial\.mjs from a checkout of codysseydev\/codyssey-skills/);
});

test('trial.mjs: a second trial into the same folder leaves no family of the first, and a file of somebody else stops it', () => {
  const { out } = trialOf('vue-access');
  assert.equal(trialOf('vue-ui', out).status, 0);
  assert.deepEqual(readdirSync(out), ['vue-ui.md']);
  writeFileSync(path.join(out, 'mixed.md'), '# mine\n');
  const { status, stderr } = trialOf('vue-access', out);
  assert.equal(status, 2);
  assert.match(stderr, /holds mixed\.md, which trial\.mjs did not write/);
  assert.deepEqual(readdirSync(out).sort(), ['mixed.md', 'vue-ui.md']);
});

test('trial.mjs: an --out that is a file, empty or not writable is a named bad argument', () => {
  const file = fresh('file');
  writeFileSync(file, 'kept\n');
  for (const [out, message] of [[file, /^trial\.mjs: cannot write to --out .*file-\d+: /], [path.join(file, 'below'), /^trial\.mjs: cannot write to --out /], ['', /^trial\.mjs: --out has no value\n$/]]) {
    const { status, stderr } = trialOf('vue-ui', out);
    assert.equal(status, 2, stderr);
    assert.match(stderr, message);
  }
  assert.equal(readFileSync(file, 'utf8'), 'kept\n');
});

// ---- the plan ------------------------------------------------------------------------------
// The routes are the `paths:` of the installed vue-kanon files: vue-access reads .vue and .ts files, vue-tooling package.json.

const APP = { name: 'web', scripts: { dev: 'vite' }, dependencies: { vue: '^3.5.0' }, devDependencies: { vite: '7' } };
const repoWith = (before, changed) => {
  const dir = fresh('repo');
  mkdirSync(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  const base = commit(dir, { 'package.json': APP, 'src/main.ts': 'export const a = 1;\n', ...before });
  return { dir, base, head: commit(dir, changed) };
};
const planOf = (repo, extra = [], out = fresh('plan')) => {
  const result = node('node-packages.mjs', ['--repo', repo.dir, '--base', repo.base, '--head', repo.head, '--framework', 'vue', '--out', out, ...extra]);
  const file = path.join(out, 'plan.json');
  return { out, ...result, plan: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null };
};
const tree = (dir) => Object.fromEntries(readdirSync(dir).sort().map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]));
const app = repoWith({ 'src/App.vue': '<template><p>a</p></template>\n' }, { 'src/App.vue': '<template><p>b</p></template>\n', 'src/main.ts': 'export const a = 2;\n' });

test('the plan with a trial: a prompt with the candidate rules for each family a change reaches, the active prompts unchanged', () => {
  const plain = planOf(app);
  const refs = trialOf('vue-access,vue-tooling').out;
  const tried = planOf(app, ['--trial-references', refs]);
  assert.equal(tried.status, 0, tried.stderr);
  assert.deepEqual(tried.plan.trial, { 'vue-access': ['src/App.vue', 'src/main.ts'] });
  assert.deepEqual(tried.plan.families, plain.plan.families);
  assert.deepEqual(tree(path.join(tried.out, 'prompts')), tree(path.join(plain.out, 'prompts')));
  assert.deepEqual(readdirSync(path.join(tried.out, 'trial-prompts')), ['vue-access.md']);
  const prompt = readFileSync(path.join(tried.out, 'trial-prompts', 'vue-access.md'), 'utf8');
  assert.match(prompt, /`VACCESS-901` \*\*Title VACCESS-901\.\*\*/);
  assert.match(prompt, /You are auditing code changes against ONE family/);
  assert.match(prompt, /- `src\/App\.vue`/);
  assert.match(tried.stdout, /\n--trial vue-access --trial-references '?[^\n]*refs-\d+'?\n$/);
});

test('the plan with a trial still says that the Vue rules are not covered, and claims nothing that the trial makes false', () => {
  const start = /^Not covered: the Vue rules of (\d+) of (\d+) families, which hold no active rule yet\./;
  const noteOf = (plan) => plan.notes.find((note) => start.test(note));
  const before = noteOf(planOf(app).plan);
  const { plan } = planOf(app, ['--trial-references', trialOf('vue-access,vue-tooling').out]);
  const during = noteOf(plan);
  assert.equal(start.exec(during)[0], start.exec(before)[0]);
  assert.match(before, /1 changed \.vue file was read by core only: `src\/App\.vue`\.$/);
  assert.match(during, / Of the active rules, only those of core cover the script and the template of 1 changed \.vue file: `src\/App\.vue`\.$/);
  assert.ok(plan.notes.includes('Trial of candidate rules, planned for: vue-access (2 changed files); no file routed for: vue-tooling. The verdict does not count it'));
});

test('a file that only a family on trial reads is routed to it, with no active family in the run', () => {
  const repo = repoWith({ 'vercel.json': '{}\n' }, { 'vercel.json': '{"a":1}\n' });
  const { plan, stdout } = planOf(repo, ['--trial-references', trialOf('vue-access').out]);
  assert.deepEqual(plan.families, {});
  assert.deepEqual(plan.trial, { 'vue-access': ['vercel.json'] });
  assert.match(stdout, /\n--families none /);
  assert.match(stdout, /\n--trial vue-access /);
});

test('a family that holds active rules too is tried on the files its active rules are routed to', () => {
  const texts = { 'package.json': JSON.stringify(APP), 'src/a.css': 'a{}' };
  // No Vue family holds active rules yet, so a family that the run lists stands in for one.
  const pack = [{ family: 'ts-types', skill: 'vue-kanon', globs: ['**/*.css'], hasRules: true }];
  const plan = planAudit({ files: Object.keys(texts), changed: ['src/a.css'], read: (f) => texts[f] ?? '', readBase: (f) => texts[f] ?? '', scope: 's', framework: 'vue', pack, trial: ['ts-types'] });
  assert.deepEqual(plan.families, { 'ts-types': ['src/a.css'] });
  assert.deepEqual(plan.trial, { 'ts-types': ['src/a.css'] });
});

test('a later plan without a trial leaves no trial prompt, and a plan with nothing to try says so', () => {
  const refs = trialOf('vue-access').out;
  const { out } = planOf(app, ['--trial-references', refs]);
  assert.ok(existsSync(path.join(out, 'trial-prompts')));
  planOf(app, [], out);
  assert.ok(!existsSync(path.join(out, 'trial-prompts')));
  const idle = planOf(app, ['--trial-references', trialOf('vue-tooling').out]);
  assert.deepEqual(idle.plan.trial, {});
  assert.match(idle.stdout, /\nTrial: none, no file is routed to a family on trial\n$/);
  assert.ok(!existsSync(path.join(idle.out, 'trial-prompts')));
  const old = repoWith({ 'package.json': { ...APP, dependencies: { vue: '^2.7.0' } } }, { 'src/main.ts': 'export const a = 3;\n' });
  assert.match(planOf(old, ['--trial-references', refs]).stdout, /\nTrial: none, this plan has no run\n$/);
});

test('a binary file that only a family on trial reads is not shown to its auditor', () => {
  const png = '\u0089PNG\r\n\u0000\u0000\u0001';
  const repo = repoWith({ 'public/hero.png': png }, { 'public/hero.png': `${png}\u0000x` });
  const { plan, out } = planOf(repo, ['--trial-references', trialOf('vue-ui').out]);
  assert.deepEqual(plan.trial, { 'vue-ui': ['public/hero.png'] });
  assert.deepEqual(plan.binary, ['public/hero.png']);
  assert.ok(plan.notes.includes('Binary files, not shown to the auditors: `public/hero.png`'));
  const prompt = readFileSync(path.join(out, 'trial-prompts', 'vue-ui.md'), 'utf8');
  assert.match(prompt, /- `public\/hero\.png` \(binary, not shown\)/);
  assert.doesNotMatch(prompt, /(?:diff|show) .*hero\.png/);
  assert.deepEqual(planOf(repo).plan.binary, []);
});

test('the plan refuses a trial folder it cannot use', () => {
  const refuses = (extra, message) => {
    const result = planOf(app, extra);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
  };
  refuses(['--trial-references', trialOf('mixed').out], /holds mixed\.md, and "mixed" is not a family of a Vue run \(one of vue-access, /);
  refuses(['--trial-references', path.join(scratch, 'missing')], /cannot read --trial-references/);
  // A reference file is no trial rule file, although it has the name of a family of the run.
  const normal = fresh('normal');
  mkdirSync(normal);
  cpSync(path.join(kanon, 'vue-kanon', 'references', 'vue-ui.md'), path.join(normal, 'vue-ui.md'));
  refuses(['--trial-references', normal], /holds vue-ui\.md, which trial\.mjs did not write/);
  const empty = fresh('empty');
  mkdirSync(empty);
  refuses(['--trial-references', empty], /holds no rule file: write it with trial\.mjs/);
  const out = fresh('plan');
  const inside = trialOf('vue-ui', path.join(out, 'trial-prompts')).out;
  const result = planOf(app, ['--trial-references', inside], out);
  assert.equal(result.status, 2);
  assert.ok(existsSync(path.join(inside, 'vue-ui.md')));
  const asNode = node('node-packages.mjs', ['--repo', app.dir, '--base', app.base, '--head', app.head, '--out', fresh('plan'), '--trial-references', inside]);
  assert.equal(asNode.status, 2);
  assert.match(asNode.stderr, /--trial-references needs --framework vue or nuxt.*the database families, whose trial database-plan\.mjs --framework node plans/);
});

test('without --trial-references the plan is the one of before, byte for byte', () => {
  const texts = { 'package.json': JSON.stringify(APP), 'src/App.vue': '<template></template>\n', 'src/main.ts': 'export const a = 1;\n' };
  const read = (f) => texts[f] ?? '';
  const pack = [{ family: 'vue-access', skill: 'vue-kanon', globs: ['**/*.vue', 'vercel.json'], hasRules: false }, { family: 'vue-ui', skill: 'vue-kanon', globs: ['**/*.css'], hasRules: false }];
  const plan = planAudit({ files: Object.keys(texts), changed: ['src/App.vue', 'src/main.ts'], read, readBase: read, scope: 'committed changes', framework: 'vue', pack });
  assert.equal(JSON.stringify(plan, null, 2), JSON.stringify({
    run: true, php_root: false, reporter: true, not_covered: { 'vue-access': ['src/App.vue'] }, not_read: {}, outside_code: [], next: false,
    packages: [{ dir: '.', kind: 'vue', why: 'it lists `vue`', src: true }],
    families: { core: ['src/App.vue', 'src/main.ts'], 'ts-types': ['src/main.ts'], 'ts-tests': ['src/main.ts'], 'ts-design': ['src/main.ts'], 'ts-tooling': ['src/main.ts'] },
    not_audited: [], unreviewed: [], outside: [], generated: [], newly_marked: [], links: [], binary: [],
    notes: [
      'Packages: `.` (Vue app: it lists `vue`)', 'Not audited: none', 'Scope: committed changes', 'Unreviewed (no rule file covers them): none',
      'Not covered: the Vue rules of 2 of 2 families, which hold no active rule yet. The script and the template of 1 changed .vue file was read by core only: `src/App.vue`.',
    ],
  }, null, 2));
  const { out, stdout, plan: written } = planOf(app);
  assert.ok(!('trial' in written));
  assert.doesNotMatch(stdout.replaceAll(out, ''), /trial/i);
  assert.deepEqual(readdirSync(out).sort(), ['plan.json', 'prompts']);
});

// ---- findings.json and the report ----------------------------------------------------------

const line = (id, file, extra = {}) => JSON.stringify({ id, file, line: 1, why: `why ${id}`, fix: `fix ${id}`, ...extra });
const REFS = ['core-kanon', 'typescript-kanon', 'vue-kanon'].flatMap((skill) => ['--references', path.join(kanon, skill, 'references')]);
const FAMILIES = 'core,ts-types,ts-tests,ts-design,ts-tooling';
const CLEAN = FAMILIES.split(',').map((name) => `{"clean":true,"family":"${name}"}`);
const NOTE = 'Not covered: the Vue rules of 9 of 9 families, which hold no active rule yet.';
const audit = (lines, trial = null, { families = FAMILIES, extra = [] } = {}) => {
  const dir = fresh('audit');
  mkdirSync(dir);
  const file = (name) => path.join(dir, name);
  writeFileSync(file('in.jsonl'), lines.map((l) => `${l}\n`).join(''));
  if (trial !== null) writeFileSync(file('trial.jsonl'), trial.lines.map((l) => `${l}\n`).join(''));
  const result = node('findings.mjs', ['--framework', 'vue', ...REFS, '--families', families, '--note', NOTE, '--base', app.base, '--head', app.head, '--repo', app.dir,
    '--input', file('in.jsonl'), '--out-json', file('out.json'), '--out-report', file('out.md'),
    ...(trial === null ? [] : ['--trial', trial.families, '--trial-references', trial.refs, '--trial-input', file('trial.jsonl')]), ...extra]);
  return { ...result, file, json: existsSync(file('out.json')) ? readFileSync(file('out.json'), 'utf8') : null, report: existsSync(file('out.md')) ? readFileSync(file('out.md'), 'utf8') : null };
};
const verdictOf = (report) => report.trimEnd().split('\n').at(-1);
const VUE_REFS = trialOf('vue-access,vue-ui').out;

test('without the trial arguments the findings file and the report are the ones of before, byte for byte', () => {
  const { json, report, stderr, status } = audit([...CLEAN.slice(1), line('CORE-999', 'src/main.ts')], null, { families: 'ts-types,ts-tests,ts-design,ts-tooling' });
  assert.equal(status, 0);
  assert.equal(stderr, '');
  assert.equal(json, `${JSON.stringify({
    run: { mode: 'canon-first', mode_source: `default: no .ai/kanon.yml at ${app.base}`, framework: 'vue', families_audited: ['ts-types', 'ts-tests', 'ts-design', 'ts-tooling'], base: app.base, head: app.head, notes: [NOTE] },
    findings: [],
    dropped: [{ id: 'CORE-999', file: 'src/main.ts', line: 1, reason: 'ID is in no reference' }],
  }, null, 2)}\n`);
  assert.equal(report, [
    `## Kanon audit - ${app.base}...${app.head}`, '',
    `Mode: canon-first (default: no .ai/kanon.yml at ${app.base}). Framework: vue. Canon-only review: the project's own conventions were not used as an excuse.`,
    'Families audited: ts-types, ts-tests, ts-design, ts-tooling.',
    'Severity comes from the keyword of the rule (MUST is high, SHOULD is med, MAY is low, and so is a SHOULD with a justification) and does not rank the effect on users.',
    `Note: ${NOTE}`, '',
    '### Dropped', '', '- CORE-999 `src/main.ts:1` - ID is in no reference', '',
    '### Added lines never shown to an auditor', '',
    'What the auditors were shown was not counted: no transcripts were available, or the count failed. A file without a finding may not have been read.', '',
    '**Verdict:** canon-compliant, 1 dropped (see Dropped) for the rules that were checked; see the Not covered notes for what was not', '',
  ].join('\n'));
});

test('without the trial arguments a candidate rule is no finding: its ID is in no reference', () => {
  const { json } = audit([...CLEAN, line('VACCESS-901', 'src/App.vue')]);
  const found = JSON.parse(json);
  assert.deepEqual(found.findings, []);
  assert.equal(found.dropped[0].reason, 'ID is in no reference');
  assert.ok(!('trial' in found));
});

test('trial findings stand apart: marked, in their own section, and nothing else in the file or the verdict changes', () => {
  const active = [...parseRules([path.join(kanon, 'typescript-kanon', 'references')])].find(([, r]) => r.family === 'ts-types' && r.keyword === 'MUST')[0];
  for (const lines of [CLEAN, [...CLEAN.filter((l) => !l.includes('ts-types')), line(active, 'src/main.ts')]]) {
    const plain = audit(lines);
    const tried = audit(lines, { families: 'vue-access', refs: VUE_REFS, lines: [line('VACCESS-901', 'src/App.vue'), line('VACCESS-902', 'src/App.vue', { justification: 'said so' }), line('VACCESS-901', 'src/main.ts', { line: 99 }), line(active, 'src/main.ts')] });
    assert.equal(tried.status, 0, tried.stderr);
    const { trial, ...rest } = JSON.parse(tried.json);
    assert.deepEqual(rest, JSON.parse(plain.json));
    assert.deepEqual(trial, {
      families: ['vue-access'],
      no_answer: [],
      findings: [
        { id: 'VACCESS-901', family: 'vue-access', file: 'src/App.vue', line: 1, module: null, keyword: 'MUST', kind: 'trial', why: 'why VACCESS-901', fix: 'fix VACCESS-901' },
        { id: 'VACCESS-902', family: 'vue-access', file: 'src/App.vue', line: 1, module: null, keyword: 'SHOULD', kind: 'trial', why: 'why VACCESS-902', fix: 'fix VACCESS-902', justification: 'said so' },
      ],
      dropped: [
        { id: 'VACCESS-901', file: 'src/main.ts', line: 99, reason: 'cited line 99 is past the end of the file (1 lines)' },
        { id: active, file: 'src/main.ts', line: 1, reason: 'ID is in no trial rule file' },
      ],
    });
    assert.deepEqual(validateFindingsFile(tried.file('out.json')), []);
    assert.equal(verdictOf(tried.report), verdictOf(plain.report));
    const [head, section] = tried.report.split('### Trial of candidate rules (does not count)');
    assert.doesNotMatch(head, /VACCESS/);
    assert.match(section, /These rules are candidates/);
    assert.match(section, /Families on trial: vue-access\. 2 trial findings\./);
    assert.match(section, /- `src\/App\.vue:1` - VACCESS-901 \(vue-access, MUST, candidate\) - why VACCESS-901 Fix: fix VACCESS-901/);
    // Everything outside the section is the report without a trial.
    const verdict = `**Verdict:**${section.split('**Verdict:**')[1]}`;
    assert.equal(head + verdict, plain.report);
  }
});

test('a trial auditor that sent nothing is named in the section, not in the verdict', () => {
  const plain = audit(CLEAN);
  const tried = audit(CLEAN, { families: 'vue-access,vue-ui', refs: VUE_REFS, lines: ['{"auditor":["vue-access"]}', '{"clean":true,"family":"vue-access"}', '{"auditor":["vue-ui"]}'] });
  assert.equal(tried.status, 0);
  assert.match(tried.stderr, /no answer for the trial of vue-ui/);
  assert.deepEqual(JSON.parse(tried.json).trial.no_answer, ['vue-ui']);
  assert.match(tried.report, /No answer came for vue-ui, so nobody knows what its candidate rules would report\./);
  assert.equal(verdictOf(tried.report), verdictOf(plain.report));
});

test('a run whose only auditor is a trial auditor has the verdict of a run with nothing in scope', () => {
  const tried = audit([], { families: 'vue-access', refs: VUE_REFS, lines: [line('VACCESS-901', 'src/App.vue')] }, { families: 'none' });
  assert.equal(tried.status, 0, tried.stderr);
  assert.match(verdictOf(tried.report), /^\*\*Verdict:\*\* nothing in scope/);
  assert.match(tried.report, /No active rule was checked; for the trial, see its section below\./);
  assert.doesNotMatch(tried.report, /no audit ran/);
  // Nobody answered: the report must not say that the trial ran.
  const silent = audit([], { families: 'vue-access', refs: VUE_REFS, lines: [] }, { families: 'none' });
  assert.equal(silent.status, 0, silent.stderr);
  assert.match(silent.report, /No answer came for vue-access/);
  assert.doesNotMatch(silent.report, /trial below ran/);
});

test('a run whose active auditors were not spawned gives no result, and the trial still stands in the report', () => {
  const tried = audit([], { families: 'vue-access', refs: VUE_REFS, lines: [line('VACCESS-901', 'src/App.vue')] });
  assert.equal(tried.status, 0, tried.stderr);
  assert.match(verdictOf(tried.report), /^\*\*Verdict:\*\* no result: no family got an answer/);
  assert.match(tried.report, /1 trial finding\./);
});

test('a trial answer that cannot be used costs the trial, not the audit', () => {
  const plain = audit(CLEAN);
  for (const [lines, message] of [
    [['{bad'], /trial\.jsonl line 1: not valid JSON/],
    [['{"clean":true,"family":"vue-ui"}', line('VUI-901', 'src/App.vue')], /trial\.jsonl has a clean line for family "vue-ui" and also a finding for VUI-901/],
    [['{"auditor":["vue-ui"]}', '{"auditor":["vue-access"]}', '{"auditor":["vue-ui"]}'], /trial\.jsonl line 3: the auditor line names "vue-ui", and so does line 1/],
    [['{"clean":true,"family":"vue-tooling"}'], /trial\.jsonl has a clean line for family "vue-tooling", which is not in --trial/],
  ]) {
    const tried = audit(CLEAN, { families: 'vue-access,vue-ui', refs: VUE_REFS, lines });
    assert.equal(tried.status, 0, tried.stderr);
    assert.match(tried.stderr, message);
    const { trial, ...rest } = JSON.parse(tried.json);
    assert.deepEqual(rest, JSON.parse(plain.json));
    assert.match(trial.unreadable, message);
    assert.deepEqual([trial.families, trial.no_answer, trial.findings, trial.dropped], [['vue-access', 'vue-ui'], [], [], []]);
    assert.deepEqual(validateFindingsFile(tried.file('out.json')), []);
    const [head, section] = tried.report.split('### Trial of candidate rules (does not count)');
    assert.match(section, /The answers of the trial could not be used, so none of them is listed/);
    assert.match(section, message);
    assert.ok(!tried.report.includes(scratch), 'the report names no path of this machine');
    assert.equal(`${head}**Verdict:**${section.split('**Verdict:**')[1]}`, plain.report);
  }
});

test('wrong trial arguments stop before an old output is removed', () => {
  const dir = fresh('old');
  mkdirSync(dir);
  const file = (name) => path.join(dir, name);
  const input = file('in.jsonl');
  writeFileSync(input, CLEAN.join('\n'));
  writeFileSync(file('trial.jsonl'), '');
  const nodeRefs = path.join(kanon, 'node-kanon', 'references');
  for (const [trial, message] of [
    [['--trial', 'vue-ui'], /a trial needs --trial, --trial-references and --trial-input together/],
    [['--trial', 'vue-ui', '--trial-references', VUE_REFS, '--trial-input', file('nope.jsonl')], /cannot read --trial-input/],
    [['--trial', 'vue-ui', '--trial-references', file('nope'), '--trial-input', file('trial.jsonl')], /cannot read --trial-references/],
    // Active rules must never be reported as candidates.
    [['--trial', 'node-http', '--trial-references', nodeRefs, '--trial-input', file('trial.jsonl')], /holds [a-z-]+\.md, which trial\.mjs did not write/],
    [['--trial', 'vue-ui', '--trial-references', VUE_REFS, '--trial-input', input], /--trial-input resolves to the same path as --input/],
  ]) {
    writeFileSync(file('out.json'), 'old\n');
    writeFileSync(file('out.md'), 'old\n');
    const result = node('findings.mjs', ['--framework', 'vue', ...REFS, '--families', FAMILIES, '--base', app.base, '--head', app.head, '--repo', app.dir, '--input', input, '--out-json', file('out.json'), '--out-report', file('out.md'), ...trial]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
    assert.equal(readFileSync(file('out.json'), 'utf8') + readFileSync(file('out.md'), 'utf8'), 'old\nold\n');
  }
});

test('a wrong ordinary argument removes the old outputs with trial arguments as without them', () => {
  const dir = fresh('stale');
  mkdirSync(dir);
  const file = (name) => path.join(dir, name);
  writeFileSync(file('in.jsonl'), CLEAN.join('\n'));
  writeFileSync(file('trial.jsonl'), '');
  const good = ['--framework', 'vue', ...REFS, '--families', FAMILIES, '--base', app.base, '--head', app.head, '--repo', app.dir, '--input', file('in.jsonl'), '--out-json', file('out.json'), '--out-report', file('out.md')];
  const without = (key) => good.filter((_, i) => good[i] !== key && good[i - 1] !== key);
  const trial = ['--trial', 'vue-ui', '--trial-references', VUE_REFS, '--trial-input', file('trial.jsonl')];
  for (const [args, message] of [
    [without('--base'), /missing --base/],
    [[...good, '--bogus', 'x'], /bad argument "--bogus"/],
    [[...without('--families'), '--families', 'nope'], /"nope" is not a vue family/],
    [[...good, '--references', file('nope')], /nope/],
  ]) {
    const results = [[], trial, ['--trial', 'vue-ui', '--trial-references', file('nope'), '--trial-input', file('trial.jsonl')]].map((extra) => {
      writeFileSync(file('out.json'), 'old\n');
      writeFileSync(file('out.md'), 'old\n');
      const { status, stderr } = node('findings.mjs', [...args, ...extra]);
      return { status, stderr, json: existsSync(file('out.json')), report: existsSync(file('out.md')) };
    });
    assert.match(results[0].stderr, message);
    assert.deepEqual(results[0], { status: 2, stderr: results[0].stderr, json: false, report: false });
    assert.deepEqual(results[1], results[0]);
    assert.deepEqual(results[2], results[0]);
  }
});

test('the docs name the files of every PHP family that can be on trial', () => {
  const rows = readFileSync(path.join(kanon, 'kanon-pr-audit', 'references', 'fan-out.md'), 'utf8').split('\n').filter((l) => l.startsWith('|')).join('\n');
  const skill = readFileSync(path.join(kanon, 'kanon-pr-audit', 'SKILL.md'), 'utf8');
  const php = JSON.parse(readFileSync(path.join(kanon, 'catalog', 'families.json'), 'utf8')).filter((row) => /^kanon\/(?:php|laravel|symfony)-kanon\//.test(row.reference ?? ''));
  for (const { family: name } of php) {
    const { sections } = JSON.parse(readFileSync(path.join(kanon, 'catalog', `${name}.json`), 'utf8'));
    if (!sections.some((section) => section.entries.some((entry) => entry.status === 'candidate'))) continue;
    const sentence = /`([a-z-]+)` and `([a-z-]+)` have no row there: their auditors get every changed PHP file/.exec(skill)?.slice(1) ?? [];
    assert.ok(rows.includes(`\`${name}.md\``) || sentence.includes(name), `${name} has no routing row and no sentence`);
  }
  // The advice to skip the overlay at the base belongs to --kanon-yml only.
  assert.match(skill, /When `--kanon-yml` is given, skip `git show`/);
});

test('findings.mjs refuses half a trial, a family without a file, an active rule and an output over the trial input', () => {
  const refuses = (result, message) => {
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
    assert.equal(result.json, null);
  };
  refuses(audit(CLEAN, null, { extra: ['--trial', 'vue-access'] }), /a trial needs --trial, --trial-references and --trial-input together: missing --trial-references and --trial-input/);
  refuses(audit(CLEAN, { families: 'vue-state', refs: VUE_REFS, lines: [] }), /--trial: .* holds no rules for "vue-state" \(it holds vue-access, vue-ui\)/);
  const active = [...parseRules([path.join(kanon, 'typescript-kanon', 'references')])].find(([, r]) => r.family === 'ts-types')[0];
  refuses(audit(CLEAN, { families: 'vue-ui', refs: trialOf('vue-ui', fresh('refs'), fixtureCatalog('activated', { 'vue-ui.json': family('vue-ui', ['**/*.css'], [rule(active, 'vue-ui', 'candidate')]) })).out, lines: [] }), /which is an active rule in --references/);
  const dir = fresh('clash');
  mkdirSync(dir);
  const same = path.join(dir, 'same.jsonl');
  writeFileSync(same, 'kept\n');
  const clash = node('findings.mjs', ['--out-json', same, '--trial-input', same]);
  assert.equal(clash.status, 2);
  assert.equal(readFileSync(same, 'utf8'), 'kept\n');
});
