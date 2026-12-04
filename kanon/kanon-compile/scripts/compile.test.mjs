import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectProblems } from '../../scripts/catalog.mjs';
import {
  EXPRESSIONS,
  becauseText,
  buildExample,
  buildLayers,
  checkAll,
  checkSpec,
  checkToolSpec,
  classRegex,
  compileDeptrac,
  compilePhpstan,
  compileProject,
  declaredClasses,
  execute,
  expandDisallowed,
  expandEntry,
  expandRule,
  idTag,
  judge,
  judgeProbes,
  loadCatalog,
  loadSpec,
  mergeLayers,
  nameProbes,
  parseDeptrac,
  parsePhpstan,
  parseRun,
  prove,
  proveEntry,
  proveToolEntry,
  reconcile,
  renderDeptrac,
  renderFragment,
  renderNameProbe,
  renderNeon,
  renderProofConfig,
  renderRule,
  setCheckStatus,
  writeStatuses,
} from './compile.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const script = path.join(here, 'compile.mjs');

function entry(id, tool = 'PHPArkitect', extra = {}) {
  return { id, rule: `Rule ${id}.`, scope: 'laravel', status: 'active', checks: [{ tool, coverage: 'c', status: 'draft' }], ...extra };
}

// A temp root holding a one-section catalog file and the specs, in the layout compile.mjs reads. `more` holds the PHPStan
// and Deptrac specs; a check of those tools without a key gets a draft one.
function makeRoot(t, entries, spec, more = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-compile-test-'));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  mkdirSync(path.join(root, 'kanon', 'kanon-compile'), { recursive: true });
  writeFileSync(
    path.join(root, 'kanon', 'catalog', 'mini.json'),
    JSON.stringify({ family: 'mini', sections: [{ entries }] }, null, 2) + '\n',
  );
  writeFileSync(path.join(root, 'kanon', 'kanon-compile', 'phparkitect.json'), JSON.stringify(spec, null, 2) + '\n');
  for (const [key, tool] of [['phpstan', 'PHPStan'], ['deptrac', 'Deptrac']]) {
    const drafts = Object.fromEntries(entries.filter((e) => e.checks?.some((c) => c.tool === tool)).map((e) => [e.id, { draft: 'x' }]));
    writeFileSync(path.join(root, 'kanon', 'kanon-compile', `${key}.json`), JSON.stringify(more[key] ?? { entries: drafts }, null, 2) + '\n');
  }
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const cli = (...args) => {
  const run = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return { code: run.status, out: run.stdout, err: run.stderr };
};

const output = (violating, { census = 1, probe = 0 } = {}) => {
  const details = {};
  const add = (name, error) => (details[name] = [...(details[name] ?? []), { error }]);
  for (let i = 0; i < violating; i++) add(`Rule${i}`, 'should not depend because X-001: r');
  for (let i = 0; i < probe; i++) add(`Probe${i}`, 'should have a name that matches __kanon_never__ because kanon-probe');
  for (let i = 0; i < census; i++) add(`Census${i}`, 'should have a name that matches __kanon_never__ because kanon-census');
  return JSON.stringify({ totalViolations: violating + probe + census, details });
};

// A proof run that reports one violation per listed spec rule, tagged the way renderProofConfig tags them.
const taggedOutput = (specRules, { census = 1, probe = 0 } = {}) => {
  const details = { Census: [{ error: 'should have a name that matches __kanon_never__ because kanon-census' }] };
  specRules.forEach((n) => (details[`Rule${n}`] = [{ error: `should not depend because X-001: r [rule ${n}]` }]));
  for (let i = 0; i < probe; i++) details[`Probe${i}`] = [{ error: 'should have a name that matches __kanon_never__ because kanon-probe' }];
  return JSON.stringify({ totalViolations: specRules.length + census + probe, details });
};

// A cross-check run: one violation per example under src/<ID> that holds `Conflict`, tagged with its ID.
// An example holding `Broken` does not parse.
const crossRun = (config) => {
  const src = path.join(path.dirname(config), 'src');
  const details = {};
  let broken = false;
  for (const id of readdirSync(src)) {
    const text = readFileSync(path.join(src, id, 'Example.php'), 'utf8');
    if (text.includes('Broken')) broken = true;
    if (text.includes('Conflict')) details[`Class${id}`] = [{ error: `should not depend because X-001: r [cross ${id}]` }];
  }
  return {
    stdout: JSON.stringify({ totalViolations: Object.keys(details).length, details: broken && Object.keys(details).length === 0 ? [] : details }),
    stderr: broken ? '❌ found parsing errors in these files:\nSyntax error on line 2 in file: Example.php\n' : '',
  };
};

// A PHPArkitect stand-in: the answer depends on whether the example file holds `BadOne`.
const fakeRun = (config) => {
  const own = path.join(path.dirname(config), 'src', 'Example.php');
  if (!existsSync(own)) return crossRun(config);
  const example = readFileSync(own, 'utf8');
  return example.includes('BadOne')
    ? { stdout: taggedOutput([1]), stderr: '' }
    : { stdout: output(0, { probe: 1 }), stderr: '' };
};

test('spec to PHP: that, should, per and a parameter compile to the expected text', () => {
  const rule = {
    per: 'modules',
    that: [{ ResideInOneOfTheseNamespaces: ['{item}'] }],
    should: [{ NotDependsOnTheseNamespaces: [['{others}'], ['{allowed}']] }],
  };
  const { rules } = expandRule(rule, { modules: ['Billing', 'Orders'], allowed: ['Orders\\Ok'] });
  assert.equal(rules.length, 2);
  const because = becauseText('X-001', "A module **MUST NOT** import another module's `classes`.");
  assert.equal(
    renderRule(rules[0], because),
    [
      'Rule::allClasses()',
      "    ->that(new ResideInOneOfTheseNamespaces('Billing'))",
      "    ->should(new NotDependsOnTheseNamespaces(['Orders'], ['Orders\\\\Ok']))",
      "    ->because('X-001: A module MUST NOT import another module\\'s classes.')",
    ].join('\n'),
  );
  assert.match(renderRule(rules[1], because), /ResideInOneOfTheseNamespaces\('Orders'\)/);
  assert.match(renderRule(rules[1], because), /NotDependsOnTheseNamespaces\(\['Billing'\]/);
});

test('spec to PHP: a second expression becomes andThat or andShould, and a list parameter splices in place', () => {
  const rule = {
    that: [{ HaveNameMatching: ['*Controller'] }, { NotResideInTheseNamespaces: ['Framework', '{skip}'] }],
    should: [{ IsFinal: [] }, { IsReadonly: [] }],
  };
  const { rules } = expandRule(rule, { skip: ['Legacy', 'Vendor'] });
  assert.equal(
    renderRule(rules[0], 'b'),
    [
      'Rule::allClasses()',
      "    ->that(new HaveNameMatching('*Controller'))",
      "    ->andThat(new NotResideInTheseNamespaces('Framework', 'Legacy', 'Vendor'))",
      '    ->should(new IsFinal())',
      '    ->andShould(new IsReadonly())',
      "    ->because('b')",
    ].join('\n'),
  );
});

test('prelude: use lines for mapped names only, none for names the fragment imports or declares', () => {
  const imports = {
    ContainerInterface: 'Psr\\Container\\ContainerInterface',
    ORM: 'Doctrine\\ORM\\Mapping',
    Unused: 'Vendor\\Unused',
  };
  const text = buildExample('final class A {\n  function f(ContainerInterface $c) {}\n}\n#[ORM\\Entity]\nclass B {}', imports);
  assert.equal(
    text,
    [
      '<?php',
      'use Psr\\Container\\ContainerInterface;',
      'use Doctrine\\ORM\\Mapping as ORM;',
      '',
      'final class A {',
      '  function f(ContainerInterface $c) {}',
      '}',
      '#[ORM\\Entity]',
      'class B {}',
    ].join('\n'),
  );
  assert.ok(!text.includes('Unused'));

  const imported = buildExample('use Other\\ContainerInterface;\nclass A { function f(ContainerInterface $c) {} }', imports);
  assert.ok(!imported.includes('Psr\\Container'));
  const aliased = buildExample('use Other\\Mapping as ORM;\n#[ORM\\Entity]\nclass A {}', imports);
  assert.ok(!aliased.includes('Doctrine'));
  const declared = buildExample('interface ContainerInterface {}\nclass A { function f(ContainerInterface $c) {} }', imports);
  assert.ok(!declared.includes('Psr\\Container'));
});

test('prelude: the namespace line moves first, and a fragment with no namespace gets none', () => {
  const imports = { Uuid: 'Symfony\\Component\\Uid\\Uuid' };
  const withNamespace = buildExample('// Billing/A.php\nnamespace Billing\\Issue;\n\nclass A { function f(Uuid $id) {} }', imports);
  const lines = withNamespace.split('\n');
  assert.deepEqual(lines.slice(0, 3), ['<?php', 'namespace Billing\\Issue;', 'use Symfony\\Component\\Uid\\Uuid;']);
  assert.equal(lines.filter((l) => l.startsWith('namespace ')).length, 1);
  assert.ok(lines.includes('// Billing/A.php'));

  const bare = buildExample('class A { function f(Uuid $id) {} }', imports);
  assert.ok(!bare.includes('namespace'));
  assert.equal(bare.split('\n')[0], '<?php');
});

test('prelude: an entry override wins over the shared map', () => {
  const seen = [];
  const examples = { bad: 'class BadOne extends Request {}', good: 'class GoodOne {}' };
  const item = { id: 'X-001', entry: entry('X-001', 'PHPArkitect', { examples }) };
  const entrySpec = {
    rules: [{ that: [{ HaveNameMatching: ['*'] }], should: [{ IsFinal: [] }] }],
    imports: { Request: 'Psr\\Http\\Message\\RequestInterface' },
  };
  proveEntry(item, { imports: { Request: 'Symfony\\Component\\HttpFoundation\\Request' } }, entrySpec, (config) => {
    seen.push(readFileSync(path.join(path.dirname(config), 'src', 'Example.php'), 'utf8'));
    return fakeRun(config);
  });
  assert.match(seen[0], /use Psr\\Http\\Message\\RequestInterface as Request;/);
  assert.ok(!seen[0].includes('HttpFoundation'));
});

const MINI_SPEC = {
  params: { modules: 'Module namespaces.' },
  entries: {
    'X-001': { rules: [{ that: [{ HaveNameMatching: ['*'] }], should: [{ IsFinal: [] }] }] },
    'X-002': { draft: 'Needs a custom expression.' },
  },
};
const MINI_ENTRIES = [entry('X-001'), entry('X-002'), entry('X-003', 'PHPStan')];

test('spec check: a valid spec passes', (t) => {
  const catalog = loadCatalog(makeRoot(t, MINI_ENTRIES, MINI_SPEC));
  assert.deepEqual(checkSpec(MINI_SPEC, catalog), []);
});

test('spec check: each problem names the ID and exits 1 from the CLI', (t) => {
  const root = makeRoot(t, MINI_ENTRIES, MINI_SPEC);
  const catalog = loadCatalog(root);
  const base = MINI_SPEC.entries;
  const withEntries = (more) => ({ ...MINI_SPEC, entries: { ...base, ...more } });
  const rule = (extra) => ({ rules: [{ that: [{ HaveNameMatching: ['*'] }], should: [{ IsFinal: [] }], ...extra }] });
  const cases = [
    ['unknown expression class', 'X-001', withEntries({ 'X-001': rule({ should: [{ MadeUpExpression: [] }] }) }), /unknown expression class "MadeUpExpression"/],
    ['unknown catalog ID', 'Z-999', withEntries({ 'Z-999': { draft: 'x' } }), /not an ID in the catalog/],
    ['non-PHPArkitect catalog ID', 'X-003', withEntries({ 'X-003': { draft: 'x' } }), /no PHPArkitect check/],
    ['check without a key', 'X-002', { ...MINI_SPEC, entries: { 'X-001': base['X-001'] } }, /no key/],
    ['key with neither rules nor draft', 'X-002', withEntries({ 'X-002': {} }), /needs "rules" or a "draft" reason/],
    ['per names an undeclared parameter', 'X-001', withEntries({ 'X-001': rule({ per: 'apps' }) }), /undeclared parameter "apps"/],
    ['{param} names an undeclared parameter', 'X-001', withEntries({ 'X-001': rule({ that: [{ ResideInOneOfTheseNamespaces: ['{apps}'] }] }) }), /undeclared parameter "apps"/],
  ];
  for (const [name, id, spec, pattern] of cases) {
    const problems = checkSpec(spec, catalog);
    assert.ok(problems.some((p) => p.startsWith(`${id}:`) && pattern.test(p)), `${name}: ${problems.join(' | ')}`);
    const bad = makeRoot(t, MINI_ENTRIES, spec);
    const run = cli('check', '--root', bad);
    assert.equal(run.code, 1, name);
    assert.match(run.out, new RegExp(`^${id}: `, 'm'), name);
  }
  assert.equal(cli('check', '--root', root).code, 0);
});

test('status reconciliation: a stale or inconsistent status fails, a consistent one passes', () => {
  const spec = { draft: 'why' };
  const proven = { proven: true };
  const unproven = { proven: false, reason: 'The bad example does not parse as PHP.' };
  const row = (status, result, entrySpec = spec) => reconcile([{ id: 'X-001', status, spec: entrySpec, result }]);

  assert.deepEqual(row('verified', proven, {}), []);
  assert.deepEqual(row('draft', unproven), []);
  assert.deepEqual(row('draft', undefined), []);

  const stopped = row('verified', unproven, {});
  assert.equal(stopped.length, 1);
  assert.match(stopped[0], /^X-001: catalog status is "verified" but the proof says "draft" \(The bad example does not parse/);
  assert.match(row('draft', proven, {})[0], /says "verified"/);
  assert.match(row('draft', unproven, {})[0], /draft check has no "draft" reason/);
  assert.match(row('verified', proven)[0], /verified check has a "draft" reason/);
  assert.match(row('verified', undefined, {})[0], /says "draft"/);
});

test('parse error is not a violation: exit 1 with no violations and a parsing error on stderr', () => {
  const run = parseRun({
    stdout: JSON.stringify({ totalViolations: 0, details: [] }),
    stderr: 'PHPArkitect 1.3.1.0\n❌ found parsing errors in these files:\nSyntax error on line 4 in file: Example.php\n',
  });
  assert.equal(run.parsed, false);
  assert.equal(run.violations, 0);
  const verdict = judge({ bad: run, good: { parsed: true, violations: 0, probe: 1, census: 1 } });
  assert.equal(verdict.proven, false);
  assert.match(verdict.reason, /bad example does not parse/);

  const clean = parseRun({ stdout: output(2, { probe: 1, census: 3 }), stderr: '' });
  assert.deepEqual(clean, { parsed: true, violations: 2, probe: 1, census: 3, byRule: {}, byOther: {} });
  const crash = parseRun({ stdout: 'PHPArkitect 1.3.1.0\n', stderr: '❌ Call to undefined method Foo::bar()\n' });
  assert.equal(crash.crashed, 'Call to undefined method Foo::bar()');
});

test('vacuous good: a good example the probe reaches no class in is not proven', () => {
  const bad = { parsed: true, violations: 1, probe: 0, census: 1 };
  assert.deepEqual(judge({ bad, good: { parsed: true, violations: 0, probe: 1, census: 1 } }), { proven: true });
  const vacuous = judge({ bad, good: { parsed: true, violations: 0, probe: 0, census: 1 } });
  assert.equal(vacuous.proven, false);
  assert.match(vacuous.reason, /holds no class the rules select/);
  assert.match(judge({ bad: { ...bad, violations: 0 }, good: { parsed: true, violations: 0, probe: 1, census: 1 } }).reason, /report no violation/);
  assert.match(judge({ bad: { ...bad, census: 0, violations: 0 }, good: { parsed: true, violations: 0, probe: 1, census: 1 } }).reason, /holds no class/);
  assert.match(judge({ bad, good: { parsed: true, violations: 2, probe: 1, census: 1 } }).reason, /good example trips/);
  assert.deepEqual(judge({}), { proven: false, reason: 'No examples yet.' });
});

test('missing params: phparkitect skips a rule whose param is absent and prints its ID and param', (t) => {
  const spec = {
    params: { modules: 'Modules.' },
    entries: {
      'X-001': {
        rules: [
          { per: 'modules', that: [{ ResideInOneOfTheseNamespaces: ['{item}'] }], should: [{ IsFinal: [] }] },
          { that: [{ HaveNameMatching: ['*Controller'] }], should: [{ IsFinal: [] }] },
        ],
        proof_params: { modules: ['A'] },
      },
    },
  };
  const entries = [entry('X-001', 'PHPArkitect', { checks: [{ tool: 'PHPArkitect', coverage: 'c', status: 'verified' }] })];
  const root = makeRoot(t, entries, spec);
  const out = path.join(root, 'rules.php');
  const params = path.join(root, 'params.json');

  writeFileSync(params, JSON.stringify({ other: [] }));
  const skipped = cli('phparkitect', '--stack', 'laravel', '--params', params, '--out', out, '--root', root);
  assert.equal(skipped.code, 0);
  assert.match(skipped.out, /X-001: skipped, no value for parameter "modules"/);
  const partial = readFileSync(out, 'utf8');
  assert.match(partial, /HaveNameMatching\('\*Controller'\)/);
  assert.ok(!partial.includes('ResideInOneOfTheseNamespaces'));

  writeFileSync(params, JSON.stringify({ modules: ['Billing', 'Orders'] }));
  const full = cli('phparkitect', '--stack', 'laravel', '--params', params, '--out', out, '--root', root);
  assert.doesNotMatch(full.out, /skipped/);
  assert.match(readFileSync(out, 'utf8'), /ResideInOneOfTheseNamespaces\('Orders'\)/);
});

test('phparkitect writes rules only for active entries whose check is verified', (t) => {
  const rules = [{ that: [{ HaveNameMatching: ['*'] }], should: [{ IsFinal: [] }] }];
  const verified = [{ tool: 'PHPArkitect', coverage: 'c', status: 'verified' }];
  const entries = [
    entry('X-001', 'PHPArkitect', { checks: verified }),
    entry('X-002', 'PHPArkitect', { checks: verified, status: 'candidate' }),
    entry('X-003'),
  ];
  const spec = { entries: { 'X-001': { rules }, 'X-002': { rules }, 'X-003': { rules, draft: 'x' } } };
  const { php, checks } = compileProject(makeRoot(t, entries, spec), {}, 'laravel');
  assert.equal(checks, 1);
  assert.match(php, /\/\/ X-001/);
  assert.ok(!php.includes('X-002') && !php.includes('X-003'));
});

test('no Pest: no generated file holds pest, arch( or expect(, in any case', () => {
  const catalog = loadCatalog(repoRoot);
  const spec = loadSpec(repoRoot);
  const forbidden = /pest|arch\(|expect\(/i;
  const groups = [];
  for (const { id, entry: item } of catalog.phparkitect.values()) {
    const entrySpec = spec.entries[id];
    if (!entrySpec.rules) continue;
    const { rules } = expandEntry(entrySpec, entrySpec.proof_params ?? {});
    const because = becauseText(id, item.rule);
    assert.doesNotMatch(renderProofConfig({ rules, because }), forbidden, id);
    groups.push({ id, because, rules });
  }
  assert.ok(groups.length > 10);
  assert.doesNotMatch(renderFragment(groups), forbidden);

  const pestRule = 'Tests **MUST** use PHPUnit with `#[Test]`; a test **MUST** boot the kernel; Pest **MUST NOT** be used. Pest-style `it(...)` closures are violations.';
  assert.equal(becauseText('SYM-108', pestRule), 'SYM-108: Tests MUST use PHPUnit with #[Test]; a test MUST boot the kernel.');
});

test('the real spec passes check against the real catalog', () => {
  assert.deepEqual(checkSpec(loadSpec(repoRoot), loadCatalog(repoRoot)), []);
  assert.ok(EXPRESSIONS.has('NotDependsOnTheseNamespaces'));
});

test('--write: only checks[].status lines change in the catalog files, and the catalog still validates', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-compile-write-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(path.join(repoRoot, 'kanon', 'catalog'), path.join(root, 'kanon', 'catalog'), { recursive: true });
  const catalog = loadCatalog(root);
  const changes = new Map([['SYM-003', 'verified'], ['SYM-122', 'verified'], ['PHP-012', 'verified'], ['ARCH-001', 'verified']]);
  const before = new Map();
  for (const file of new Set([...changes.keys()].map((id) => catalog.phparkitect.get(id).file))) {
    before.set(file, readFileSync(path.join(root, file), 'utf8'));
  }
  writeStatuses(root, catalog, changes);

  let changed = 0;
  for (const [file, text] of before) {
    const after = readFileSync(path.join(root, file), 'utf8').split('\n');
    const old = text.split('\n');
    assert.equal(after.length, old.length, file);
    for (const [i, line] of after.entries()) {
      if (line === old[i]) continue;
      changed += 1;
      assert.match(line, /^\s*"status": "verified"$/, `${file}:${i + 1}`);
      assert.match(old[i], /^\s*"status": "draft"$/, `${file}:${i + 1}`);
    }
  }
  assert.equal(changed, [...changes.keys()].filter((id) => catalog.phparkitect.get(id).check.status === 'draft').length);
  const reloaded = loadCatalog(root);
  for (const id of changes.keys()) {
    assert.equal(reloaded.phparkitect.get(id).check.status, 'verified');
    assert.equal(reloaded.phparkitect.get(id).entry.checks.length, catalog.phparkitect.get(id).entry.checks.length);
  }
  assert.deepEqual(collectProblems(root, { skipReferences: true }).problems, []);
});

test('--write: prove sets statuses to the proof, prints the reasons, and a plain prove then agrees', (t) => {
  const rules = [{ that: [{ HaveNameMatching: ['*'] }], should: [{ IsFinal: [] }] }];
  const entries = [
    entry('X-001', 'PHPArkitect', { examples: { bad: 'class BadOne {}', good: 'final class GoodOne {}' } }),
    entry('X-002', 'PHPArkitect', { examples: { bad: 'class BadOne {}', good: 'final class GoodOne {}' } }),
    entry('X-003'),
  ];
  const spec = {
    entries: {
      'X-001': { rules },
      'X-002': { rules, draft: 'Written before the examples were fixed.' },
      'X-003': { draft: 'Needs a custom expression.' },
    },
  };
  const root = makeRoot(t, entries, spec);

  const stale = prove(root, {}, fakeRun);
  assert.equal(stale.code, 1);
  assert.match(stale.lines.join('\n'), /X-001: catalog status is "draft" but the proof says "verified"/);

  const written = prove(root, { write: true }, fakeRun);
  assert.equal(written.code, 0);
  assert.match(written.lines.join('\n'), /X-001: status set to verified/);
  assert.match(written.lines.join('\n'), /X-003: draft reason: Needs a custom expression\./);

  const after = prove(root, {}, fakeRun);
  assert.deepEqual(after.lines, ['X-002: verified check has a "draft" reason in kanon/kanon-compile/phparkitect.json']);
  assert.equal(after.code, 1);
  const catalog = loadCatalog(root);
  assert.equal(catalog.phparkitect.get('X-001').check.status, 'verified');
  assert.equal(catalog.phparkitect.get('X-003').check.status, 'draft');
});

const ANY_FINAL = { that: [{ HaveNameMatching: ['*'] }], should: [{ IsFinal: [] }] };
const verified = [{ tool: 'PHPArkitect', coverage: 'c', status: 'verified' }];

test('stack filter: laravel and symfony take their scopes, and a missing or unknown stack is a usage error', (t) => {
  const scopes = { 'X-001': 'laravel', 'X-002': 'symfony', 'X-003': 'php-core', 'X-004': 'language-agnostic', 'X-005': 'filament' };
  const entries = Object.entries(scopes).map(([id, scope]) => entry(id, 'PHPArkitect', { scope, checks: verified }));
  const spec = { entries: Object.fromEntries(Object.keys(scopes).map((id) => [id, { rules: [{ ...ANY_FINAL, that: [{ HaveNameMatching: [`*${id}`] }] }] }])) };
  const root = makeRoot(t, entries, spec);
  const params = path.join(root, 'params.json');
  const out = path.join(root, 'rules.php');
  writeFileSync(params, '{}');
  const ids = (stack) => {
    const run = cli('phparkitect', '--stack', stack, '--params', params, '--out', out, '--root', root);
    assert.equal(run.code, 0);
    return [...readFileSync(out, 'utf8').matchAll(/\/\/ (X-\d+)/g)].map((m) => m[1]);
  };
  assert.deepEqual(ids('laravel'), ['X-001', 'X-003', 'X-004', 'X-005']);
  assert.deepEqual(ids('symfony'), ['X-002', 'X-003', 'X-004']);

  for (const args of [[], ['--stack', 'rails'], ['--stack', 'toString']]) {
    const run = cli('phparkitect', ...args, '--params', params, '--out', out, '--root', root);
    assert.equal(run.code, 2);
    assert.match(run.err, /--stack laravel\|symfony/);
  }
});

test('per spec rule: a two-rule entry where only one rule trips is not proven, and the reason names the rule', (t) => {
  const examples = { bad: 'class BadOne {}', good: 'final class GoodOne {}' };
  const item = { id: 'X-001', entry: entry('X-001', 'PHPArkitect', { examples }) };
  const entrySpec = { rules: [ANY_FINAL, { that: [{ HaveNameMatching: ['*Two'] }], should: [{ IsFinal: [] }] }] };
  const seen = [];
  const run = (tripped) => (config) => {
    const example = readFileSync(path.join(path.dirname(config), 'src', 'Example.php'), 'utf8');
    seen.push(readFileSync(config, 'utf8'));
    return example.includes('BadOne') ? { stdout: taggedOutput(tripped), stderr: '' } : { stdout: output(0, { probe: 1 }), stderr: '' };
  };

  const half = proveEntry(item, {}, entrySpec, run([1]));
  assert.equal(half.proven, false);
  assert.match(half.reason, /^Rule 2 of 2 reports no violation on the bad example\.$/);
  assert.match(seen[0], /because\('X-001: Rule X-001\. \[rule 1\]'\)/);
  assert.match(seen[0], /because\('X-001: Rule X-001\. \[rule 2\]'\)/);
  assert.match(proveEntry(item, {}, { rules: [ANY_FINAL, ANY_FINAL, ANY_FINAL] }, run([1])).reason, /^Rules 2 and 3 of 3 report no violation/);

  assert.deepEqual(proveEntry(item, {}, entrySpec, run([1, 2])), { proven: true });
  assert.doesNotMatch(compileProject(makeRoot(t, [{ ...item.entry, checks: verified }], { entries: { 'X-001': entrySpec } }), {}, 'laravel').php, /\[rule/);
});

test('cross-check: a rule that trips on another entry\'s good example is not proven, and a broken example is skipped', () => {
  const own = { bad: 'class BadOne {}', good: 'final class GoodOne {}' };
  const item = { id: 'X-001', entry: entry('X-001', 'PHPArkitect', { examples: own }) };
  const entrySpec = { rules: [ANY_FINAL] };
  const others = (...goods) => goods.map((good, i) => ({ id: `Y-00${i + 1}`, good, imports: {} }));

  const clean = proveEntry(item, {}, entrySpec, fakeRun, others('final class Fine {}', 'class Broken {'));
  assert.deepEqual(clean, { proven: true });

  const conflict = proveEntry(item, {}, entrySpec, fakeRun, others('final class Fine {}', 'class Conflict {}'));
  assert.equal(conflict.proven, false);
  assert.deepEqual(conflict.conflicts, ['Y-002']);
  assert.equal(conflict.reason, 'The rules trip on the good example of Y-002.');

  const own2 = proveEntry(item, {}, entrySpec, fakeRun, []);
  assert.deepEqual(own2, { proven: true });
});

test('cross-check: it runs against entries of the same stack only, php-core entries belong to both', (t) => {
  const good = (word) => ({ bad: 'class BadOne {}', good: `namespace App;\n\nfinal class ${word} {}` });
  const entries = [
    entry('L-001', 'PHPArkitect', { scope: 'laravel', examples: good('GoodL') }),
    entry('S-001', 'PHPArkitect', { scope: 'symfony', examples: good('Conflict') }),
    entry('P-001', 'PHPArkitect', { scope: 'php-core', examples: good('GoodP') }),
  ];
  const spec = { entries: { 'L-001': { rules: [ANY_FINAL] }, 'S-001': { rules: [ANY_FINAL] }, 'P-001': { rules: [ANY_FINAL] } } };
  const root = makeRoot(t, entries, spec);
  const lines = prove(root, { write: true }, fakeRun).lines.join('\n');
  assert.match(lines, /L-001: status set to verified/);
  assert.match(lines, /P-001: draft reason: The rules trip on the good example of S-001\./);
  assert.match(lines, /S-001: status set to verified/);
  assert.doesNotMatch(lines, /L-001: draft/);
});

test('--write refuses on a PHPArkitect crash, exits 1 and writes nothing', (t) => {
  const entries = [
    entry('X-001', 'PHPArkitect', { examples: { bad: 'class BadOne {}', good: 'final class GoodOne {}' } }),
    entry('X-002', 'PHPArkitect', { examples: { bad: 'class BadOne {}', good: 'final class GoodOne {}' } }),
  ];
  const root = makeRoot(t, entries, { entries: { 'X-001': { rules: [ANY_FINAL] }, 'X-002': { rules: [ANY_FINAL] } } });
  const file = path.join(root, 'kanon', 'catalog', 'mini.json');
  const before = readFileSync(file, 'utf8');
  const crashing = (config) => {
    const example = readFileSync(path.join(path.dirname(config), 'src', 'Example.php'), 'utf8');
    return example.includes('GoodOne') ? { stdout: 'PHPArkitect 1.3.1.0\n', stderr: '❌ Call to undefined method Foo::bar()\n' } : fakeRun(config);
  };
  const run = prove(root, { write: true }, crashing);
  assert.equal(run.code, 1);
  assert.deepEqual(run.lines, ['PHPArkitect could not run the rules: Call to undefined method Foo::bar() (2 checks affected)', 'PHPArkitect crashed: nothing written.']);
  assert.equal(readFileSync(file, 'utf8'), before);

  const differing = (config) => {
    const example = readFileSync(path.join(path.dirname(config), 'src', 'Example.php'), 'utf8');
    if (!example.includes('GoodOne')) return fakeRun(config);
    return { stdout: 'PHPArkitect 1.3.1.0\n', stderr: `❌ Failure ${readFileSync(config, 'utf8').includes('X-001') ? 'one' : 'two'}\n` };
  };
  const mixed = prove(root, { write: true }, differing);
  assert.deepEqual(mixed.lines.slice(0, 2), [
    'X-001: PHPArkitect could not run the rules: Failure one',
    'X-002: PHPArkitect could not run the rules: Failure two',
  ]);

  const single = makeRoot(t, entries.slice(0, 1), { entries: { 'X-001': { rules: [ANY_FINAL] } } });
  assert.match(prove(single, { write: true }, crashing).lines[0], /^X-001: PHPArkitect could not run the rules: Call to undefined/);
});

test('a missing php or vendor/bin/phparkitect is named in the crash message', () => {
  const noPhp = parseRun({ stdout: '', stderr: 'env: php: No such file or directory\n' });
  assert.match(parseRun({ stdout: '', stderr: 'sh: php: command not found' }).crashed, /^php is missing/);
  assert.match(noPhp.crashed, /^php is missing or not on PATH/);
  const noVendor = parseRun({ stdout: '', stderr: 'spawnSync /repo/kanon/kanon-compile/vendor/bin/phparkitect ENOENT' });
  assert.match(noVendor.crashed, /vendor\/bin\/phparkitect is missing: run "composer install/);
  assert.equal(parseRun({ stdout: '', stderr: '' }).crashed, 'PHPArkitect printed no report');
  assert.match(judge({ bad: noPhp, good: noPhp }).reason, /php is missing/);
});

test('prelude: a leading <?php of the fragment is dropped, and its declare line stays', () => {
  const text = buildExample('<?php\ndeclare(strict_types=1);\n\nnamespace A\\B;\n\nclass C {}', {});
  assert.equal(text.match(/<\?php/g).length, 1);
  assert.ok(text.startsWith('<?php\ndeclare(strict_types=1);\nnamespace A\\B;'));
  assert.equal(text.match(/declare\(strict_types=1\);/g).length, 1);
  assert.ok(buildExample('namespace A;\nclass C {}', {}).startsWith('<?php\nnamespace A;'));
  assert.equal(buildExample('  <?php\nclass C {}', {}).match(/<\?php/g).length, 1);
});

test('spec check: two PHPArkitect checks on one entry, and a token inside a longer string, are refused', (t) => {
  const doubled = entry('X-001', 'PHPArkitect', {
    checks: [{ tool: 'PHPArkitect', coverage: 'a', status: 'draft' }, { tool: 'PHPArkitect', coverage: 'b', status: 'draft' }],
  });
  const spec = { params: { modules: 'Modules.' }, entries: { 'X-001': { rules: [ANY_FINAL] } } };
  const twice = makeRoot(t, [doubled], spec);
  assert.ok(checkSpec(spec, loadCatalog(twice)).some((p) => /^X-001: .*two PHPArkitect checks/.test(p)));
  assert.equal(cli('check', '--root', twice).code, 1);
  assert.match(cli('check', '--root', twice).out, /^X-001: /m);

  const embedded = {
    params: { modules: 'Modules.' },
    entries: {
      'X-001': {
        rules: [{ that: [{ ResideInOneOfTheseNamespaces: ['App\\{modules}\\Models'] }], should: [{ IsFinal: [] }] }],
        proof_params: { modules: ['Billing'] },
      },
    },
  };
  const single = makeRoot(t, [entry('X-001')], embedded);
  const problems = checkSpec(embedded, loadCatalog(single));
  assert.ok(problems.some((p) => /^X-001: rule 1: \{modules\} sits inside a longer string/.test(p)), problems.join(' | '));
  assert.equal(cli('check', '--root', single).code, 1);

  const perItem = {
    ...embedded,
    entries: { 'X-001': { rules: [{ per: 'modules', that: [{ ResideInOneOfTheseNamespaces: ['{item}\\Models'] }], should: [{ IsFinal: [] }] }], proof_params: { modules: ['Billing'] } } },
  };
  assert.deepEqual(checkSpec(perItem, loadCatalog(single)), []);
});

test('phparkitect output drops a rule identical to one already emitted, and the comment names both IDs', (t) => {
  const entries = [
    entry('X-001', 'PHPArkitect', { checks: verified }),
    entry('X-002', 'PHPArkitect', { checks: verified }),
    entry('X-003', 'PHPArkitect', { checks: verified }),
  ];
  const other = { that: [{ HaveNameMatching: ['*Other'] }], should: [{ IsFinal: [] }] };
  const spec = { entries: { 'X-001': { rules: [ANY_FINAL] }, 'X-002': { rules: [ANY_FINAL] }, 'X-003': { rules: [ANY_FINAL, other] } } };
  const { php, rules, checks } = compileProject(makeRoot(t, entries, spec), {}, 'laravel');
  assert.equal((php.match(/Rule::allClasses\(\)/g) ?? []).length, 2);
  assert.equal(rules, 2);
  assert.equal(checks, 3);
  assert.match(php, /\/\/ X-001, X-002, X-003\n/);
  assert.match(php, /HaveNameMatching\('\*Other'\)/);
  assert.ok(php.includes("because('X-001: Rule X-001. X-002: Rule X-002. X-003: Rule X-003.')"));
});

test('phparkitect output keeps the because text of every entry that compiled to a merged rule', (t) => {
  const entries = [
    entry('X-001', 'PHPArkitect', { checks: verified }),
    entry('X-002', 'PHPArkitect', { checks: verified }),
    entry('X-003', 'PHPArkitect', { checks: verified }),
  ];
  const other = { that: [{ HaveNameMatching: ['*Other'] }], should: [{ IsFinal: [] }] };
  const spec = { entries: { 'X-001': { rules: [ANY_FINAL, other] }, 'X-002': { rules: [ANY_FINAL] }, 'X-003': { rules: [other] } } };
  const { php, rules } = compileProject(makeRoot(t, entries, spec), {}, 'laravel');
  assert.equal(rules, 2);
  assert.ok(php.includes("because('X-001: Rule X-001. X-002: Rule X-002.')"));
  assert.ok(php.includes("because('X-001: Rule X-001. X-003: Rule X-003.')"));
  assert.match(php, /\/\/ X-001, X-002, X-003\n/);

  const lone = compileProject(makeRoot(t, entries.slice(0, 1), { entries: { 'X-001': { rules: [ANY_FINAL] } } }), {}, 'laravel').php;
  assert.ok(lone.includes("because('X-001: Rule X-001.')"));
});

test('per rule: it proves when only some expanded items trip on the bad example, and not when none do', () => {
  const perRule = { per: 'modules', that: [{ ResideInOneOfTheseNamespaces: ['{item}'] }], should: [{ IsFinal: [] }] };
  const entrySpec = { rules: [perRule], proof_params: { modules: ['Billing', 'Orders'] } };
  const good = 'namespace Billing;\nfinal class GoodOne {}';
  const item = (bad) => ({ id: 'X-001', entry: entry('X-001', 'PHPArkitect', { examples: { bad, good } }) });
  const run = (config) => {
    const text = readFileSync(path.join(path.dirname(config), 'src', 'Example.php'), 'utf8');
    if (!text.includes('BadOne')) return { stdout: output(0, { probe: 1 }), stderr: '' };
    const hits = [...readFileSync(config, 'utf8').matchAll(/ResideInOneOfTheseNamespaces\('(\w+)'\)[\s\S]*?\[rule (\d+)\]/g)]
      .filter((m) => text.includes(`namespace ${m[1]};`));
    const details = { Census: [{ error: 'should have a name that matches __kanon_never__ because kanon-census' }] };
    hits.forEach((m, i) => (details[`Hit${i}`] = [{ error: `should be final because X-001: r [rule ${m[2]}]` }]));
    return { stdout: JSON.stringify({ totalViolations: hits.length + 1, details }), stderr: '' };
  };

  assert.deepEqual(proveEntry(item('namespace Billing;\nclass BadOne {}'), {}, entrySpec, run), { proven: true });
  const none = proveEntry(item('namespace Elsewhere;\nclass BadOne {}'), {}, entrySpec, run);
  assert.equal(none.proven, false);
  assert.match(none.reason, /report no violation/);
});

test('cross-check: another entry\'s good example with no namespace is skipped', (t) => {
  const mk = (id, good) => entry(id, 'PHPArkitect', { examples: { bad: 'class BadOne {}', good } });
  const entries = [
    mk('L-001', 'final class GoodL {}'),
    mk('L-002', 'class Conflict {}'),
    mk('L-003', 'namespace App\\Slice;\n\nfinal class GoodThree {}'),
  ];
  const spec = { entries: Object.fromEntries(entries.map((e) => [e.id, { rules: [ANY_FINAL] }])) };
  const root = makeRoot(t, entries, spec);
  const lines = prove(root, { write: true }, fakeRun).lines.join('\n');
  assert.doesNotMatch(lines, /draft reason/);

  const withNamespace = [...entries.slice(0, 1), mk('L-002', 'namespace App\\Slice;\n\nclass Conflict {}'), entries[2]];
  const root2 = makeRoot(t, withNamespace, spec);
  const lines2 = prove(root2, { write: true }, fakeRun).lines.join('\n');
  assert.match(lines2, /L-001: draft reason: The rules trip on the good example of L-002\./);
});

// ---- PHPStan and Deptrac -----------------------------------------------------------------

const verifiedCheck = (tool) => [{ tool, coverage: 'c', status: 'verified' }];

test('neon: function, method, superglobal and class items render with the tag and the message, % and quotes escaped', () => {
  const disallowed = {
    disallowedFunctionCalls: [{ function: ['env()', 'getenv()'], allowIn: ['config/*.php'] }],
    disallowedMethodCalls: [{ method: 'App\\Mailer::send()', disallowInInstanceOf: ['{handler_class_names}'] }],
    disallowedSuperglobals: [{ superglobal: ['$_GET'] }],
    disallowedClasses: [{ class: ['Exception'] }],
  };
  const { items } = expandDisallowed(disallowed, { handler_class_names: ['*Handler', '*Controller'] });
  const text = becauseText('SYM-004', "Never use 100% of 'x'.");
  const neon = renderNeon({ items: items.map((i) => ({ ...i, id: 'SYM-004', text })), level: 6, comment: 'level 6: MD-033 reports missingType.iterableValue' });
  // Numbered in emission order, which is not the order the spec lists the sections in.
  const tag = (n) => ["            message: 'SYM-004: Never use 100%% of ''x''.'", `            errorIdentifier: 'kanon.SYM004.${n}'`];
  assert.equal(neon, [
    '# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.',
    'parameters:',
    '    # level 6: MD-033 reports missingType.iterableValue',
    '    level: 6',
    '    disallowedFunctionCalls:',
    '        -',
    '            function:',
    "                - 'env()'",
    "                - 'getenv()'",
    '            allowIn:',
    "                - 'config/*.php'",
    ...tag(1),
    '    disallowedMethodCalls:',
    '        -',
    "            method: 'App\\Mailer::send()'",
    '            disallowInInstanceOf:',
    "                - '*Handler'",
    "                - '*Controller'",
    ...tag(2),
    '    disallowedClasses:',
    '        -',
    '            class:',
    "                - 'Exception'",
    ...tag(3),
    '    disallowedSuperglobals:',
    '        -',
    '            superglobal:',
    "                - '$_GET'",
    ...tag(4),
    '',
  ].join('\n'));
});

test('neon: an item whose parameter has no value is skipped and names it, and an emptied disallow list skips the item', () => {
  const spec = { disallowedMethodCalls: [{ method: 'A::b()', disallowInInstanceOf: ['{handlers}'] }, { method: 'C::d()' }] };
  const absent = expandDisallowed(spec, {});
  assert.deepEqual(absent.missing, ['handlers']);
  assert.deepEqual(absent.items.map((i) => i.item.method), ['C::d()']);
  assert.deepEqual(absent.items.map((i) => i.n), [2]);
  assert.equal(absent.total, 2);
  const emptied = expandDisallowed(spec, { handlers: [] });
  assert.deepEqual(emptied.empty, ['disallowInInstanceOf']);
  assert.deepEqual(emptied.items.map((i) => i.item.method), ['C::d()']);
  assert.equal(idTag('SYM-004', 3), 'kanon.SYM004.3');
  assert.match(idTag('PHP-041', 12), /^[a-zA-Z0-9](?:[a-zA-Z0-9.]*[a-zA-Z0-9])?$/);
});

test('neon: two items that need the same absent parameter are both skipped, none becomes an unrestricted ban', () => {
  const spec = {
    disallowedFunctionCalls: [{ function: 'a()', disallowInInstanceOf: ['{handlers}'] }, { function: 'b()', disallowInInstanceOf: ['{handlers}'] }, { function: 'c()' }],
  };
  const result = expandDisallowed(spec, {});
  assert.deepEqual(result.missing, ['handlers']);
  assert.deepEqual(result.items.map((i) => i.item.function), ['c()']);
});

const PER_MODULES = { per: 'modules', shared: ['Framework'], allow: '{cross}' };

test('yaml: a per layer gets its shared layers, one allowed layer per module and an other layer, and forbids only the other modules', () => {
  const built = buildLayers(PER_MODULES, { modules: ['Billing', 'Orders'], cross: ['Orders\\PlaceOrder\\OrderPlaced'] });
  const yaml = renderDeptrac({ ...mergeLayers([built]), paths: ['./src'] });
  assert.equal(yaml, `# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.
deptrac:
  analyser:
    types:
      - 'class'
      - 'function'
      - 'use'
  paths:
    - './src'
  layers:
    -
      name: 'Billing'
      collectors:
        -
          type: 'bool'
          must:
            -
              type: 'classLike'
              value: '^Billing(\\\\|$)'
          must_not:
            -
              type: 'classLike'
              value: '^Orders\\\\PlaceOrder\\\\OrderPlaced(\\\\|$)'
    -
      name: 'Orders'
      collectors:
        -
          type: 'bool'
          must:
            -
              type: 'classLike'
              value: '^Orders(\\\\|$)'
          must_not:
            -
              type: 'classLike'
              value: '^Orders\\\\PlaceOrder\\\\OrderPlaced(\\\\|$)'
    -
      name: 'Framework'
      collectors:
        -
          type: 'classLike'
          value: '^Framework(\\\\|$)'
    -
      name: 'Billing (allowed)'
      collectors:
        -
          type: 'bool'
          must:
            -
              type: 'classLike'
              value: '^Billing(\\\\|$)'
            -
              type: 'classLike'
              value: '^Orders\\\\PlaceOrder\\\\OrderPlaced(\\\\|$)'
    -
      name: 'Orders (allowed)'
      collectors:
        -
          type: 'bool'
          must:
            -
              type: 'classLike'
              value: '^Orders(\\\\|$)'
            -
              type: 'classLike'
              value: '^Orders\\\\PlaceOrder\\\\OrderPlaced(\\\\|$)'
    -
      name: 'Other than modules'
      collectors:
        -
          type: 'bool'
          must:
            -
              type: 'classLike'
              value: '^.*$'
          must_not:
            -
              type: 'classLike'
              value: '^Billing(\\\\|$)'
            -
              type: 'classLike'
              value: '^Orders(\\\\|$)'
            -
              type: 'classLike'
              value: '^Framework(\\\\|$)'
            -
              type: 'classLike'
              value: '^Orders\\\\PlaceOrder\\\\OrderPlaced(\\\\|$)'
  ruleset:
    Billing:
      - 'Framework'
      - 'Billing (allowed)'
      - 'Orders (allowed)'
      - 'Other than modules'
    Orders:
      - 'Framework'
      - 'Billing (allowed)'
      - 'Orders (allowed)'
      - 'Other than modules'
    Framework:
      - 'Billing'
      - 'Orders'
      - 'Billing (allowed)'
      - 'Orders (allowed)'
      - 'Other than modules'
    'Billing (allowed)':
      - 'Billing'
      - 'Framework'
      - 'Orders (allowed)'
      - 'Other than modules'
    'Orders (allowed)':
      - 'Orders'
      - 'Framework'
      - 'Billing (allowed)'
      - 'Other than modules'
    'Other than modules':
      - 'Billing'
      - 'Orders'
      - 'Framework'
      - 'Billing (allowed)'
      - 'Orders (allowed)'
`);
  assert.equal(classRegex('Billing'), '^Billing(\\\\|$)');
  assert.equal(classRegex('*\\Reservation'), '^.*\\\\Reservation$');
});

test('yaml: an allow-listed class keeps its own module\'s constraints and stays reachable from the other modules', () => {
  const built = buildLayers(PER_MODULES, { modules: ['Billing', 'Orders'], cross: ['Orders\\PlaceOrder\\OrderPlaced'] });
  const { layers, edges } = mergeLayers([built]);
  const rules = (name) => new Set(layers.map((l) => l.name).filter((o) => o !== name && !edges.some(([f, t]) => f === name && t === o)));
  // Orders\PlaceOrder\OrderPlaced sits in "Orders (allowed)", which may not depend on Billing, as Orders may not.
  assert.ok(!rules('Orders (allowed)').has('Billing'));
  assert.ok(!rules('Orders').has('Billing'));
  assert.ok(!rules('Billing (allowed)').has('Orders'));
  // Every other module may depend on it, and it may depend on its own module.
  assert.ok(rules('Billing').has('Orders (allowed)'));
  assert.ok(rules('Orders (allowed)').has('Orders'));
  assert.ok(rules('Orders (allowed)').has('Framework'));
  assert.equal(layers.some((l) => l.name === 'Allowed'), false);
  const layer = layers.find((l) => l.name === 'Orders (allowed)');
  assert.equal(layer.collectors.length, 1);
  assert.deepEqual(layer.collectors[0].must.map((c) => c.value), ['^Orders(\\\\|$)', '^Orders\\\\PlaceOrder\\\\OrderPlaced(\\\\|$)']);
  // With nothing allow-listed there is no allowed layer.
  const none = mergeLayers([buildLayers(PER_MODULES, { modules: ['Billing', 'Orders'], cross: [] })]);
  assert.equal(none.layers.some((l) => l.name.endsWith('(allowed)')), false);
});

test('yaml: ISO-001 and INT-001 merged, Billing may depend on the Stripe SDK but not on Orders', () => {
  const iso = buildLayers({ per: 'modules' }, { modules: ['Billing', 'Orders'] });
  const sdk = buildLayers({ from: '{handlers}', to: '{sdks}' }, { handlers: ['Billing\\*Handler'], sdks: ['Stripe'] });
  const merged = mergeLayers([iso, sdk]);
  const names = merged.layers.map((l) => l.name);
  assert.ok(names.includes('Billing') && names.includes('Orders') && names.includes('handlers') && names.includes('sdks'));
  assert.ok(merged.edges.some(([from, to]) => from === 'Billing' && to === 'Orders'));
  assert.ok(merged.edges.some(([from, to]) => from === 'handlers' && to === 'sdks'));
  const yaml = renderDeptrac({ ...merged, paths: ['./src'] });
  const ruleset = yaml.slice(yaml.indexOf('  ruleset:'));
  const section = (name) => ruleset.split('\n').slice(ruleset.split('\n').indexOf(`    ${name}:`) + 1).filter((l, i, all) => all.slice(0, i).every((p) => p.startsWith('      '))).filter((l) => l.startsWith('      '));
  assert.ok(!section('Billing').includes("      - 'Orders'"));
  assert.ok(section('Billing').includes("      - 'sdks'"));
  assert.ok(!section('handlers').includes("      - 'sdks'"));
});

test('yaml: layers with the same collectors are one layer', () => {
  const one = buildLayers({ per: 'modules', shared: ['Framework'] }, { modules: ['Billing'] });
  const two = buildLayers({ per: 'modules', shared: ['Framework'] }, { modules: ['Billing'] });
  assert.deepEqual(mergeLayers([one, two]).layers, mergeLayers([one]).layers);
});

test('deptrac: a layers spec whose parameter has no value reports it', () => {
  assert.deepEqual(buildLayers({ per: 'modules' }, {}).missing, ['modules']);
  assert.deepEqual(buildLayers({ from: '{a}', to: '{b}' }, { a: ['A'] }).missing, ['b']);
});

const PS_BASE = { params: { handler_class_names: 'Handler names.' }, entries: {} };

test('spec check: phpstan and deptrac problems each name the ID, and the CLI exits 1', (t) => {
  const entries = [entry('P-001', 'PHPStan'), entry('P-002', 'PHPStan'), entry('D-001', 'Deptrac'), entry('X-001')];
  const root = makeRoot(t, entries, PS_BASE);
  const catalog = loadCatalog(root);
  const ok = { draft: 'x' };
  const disallowed = (section, item) => ({ disallowed: { [section]: [item] } });
  const phpstan = [
    ['unknown section', 'P-001', { 'P-001': disallowed('disallowedThings', { function: 'a()' }), 'P-002': ok }, /unknown disallowed-calls section/],
    ['reserved key', 'P-001', { 'P-001': disallowed('disallowedFunctionCalls', { function: 'a()', message: 'm' }), 'P-002': ok }, /"message" is set by kanon-compile/],
    ['undeclared parameter', 'P-001', { 'P-001': disallowed('disallowedFunctionCalls', { function: 'a()', allowIn: ['{apps}'] }), 'P-002': ok }, /undeclared parameter "apps"/],
    ['token inside a longer string', 'P-001', { 'P-001': disallowed('disallowedFunctionCalls', { function: 'a()', allowIn: ['x{handler_class_names}'] }), 'P-002': ok }, /whole/],
    ['neither spec nor draft', 'P-001', { 'P-001': {}, 'P-002': ok }, /needs "disallowed"/],
    ['level without identifiers', 'P-001', { 'P-001': { level: 6 }, 'P-002': ok }, /"identifiers"/],
    ['probe that is not an argument list', 'P-001', { 'P-001': disallowed('disallowedFunctionCalls', { function: ['a()', 'b()'], probe: 403 }), 'P-002': ok }, /"probe" must be a PHP argument list/],
    ['check without a key', 'P-002', { 'P-001': ok }, /no key/],
    ['ID without a PHPStan check', 'X-001', { 'P-001': ok, 'P-002': ok, 'X-001': ok }, /no PHPStan check/],
  ];
  for (const [name, id, specEntries, pattern] of phpstan) {
    const problems = checkToolSpec('phpstan', { entries: specEntries }, catalog, PS_BASE);
    assert.ok(problems.some((p) => p.startsWith(`${id}:`) && pattern.test(p)), `${name}: ${problems.join(' | ')}`);
    const bad = makeRoot(t, entries, PS_BASE, { phpstan: { entries: specEntries } });
    const run = cli('check', '--root', bad);
    assert.equal(run.code, 1, name);
    assert.match(run.out, new RegExp(`^${id}: `, 'm'), name);
  }
  const layers = (value) => ({ 'D-001': { layers: value } });
  const deptrac = [
    ['per with from and to', { per: 'modules', from: 'A', to: 'B' }, /use one/],
    ['from without to', { from: 'A' }, /needs "per"/],
    ['undeclared per parameter', { per: 'apps' }, /undeclared parameter "apps"/],
    ['shared with from and to', { from: 'A', to: 'B', shared: ['F'] }, /goes with "per"/],
    ['unknown key', { per: 'modules', mode: 'x' }, /unknown "layers" key "mode"/],
  ];
  for (const [name, value, pattern] of deptrac) {
    const spec = { entries: layers(value) };
    const problems = checkToolSpec('deptrac', spec, catalog, { params: { modules: 'Modules.' } });
    assert.ok(problems.some((p) => p.startsWith('D-001:') && pattern.test(p)), `${name}: ${problems.join(' | ')}`);
  }
  const bad = makeRoot(t, entries, { params: { modules: 'Modules.' }, entries: { 'X-001': { draft: 'x' } } }, { deptrac: { entries: layers({ from: 'A' }) } });
  const run = cli('check', '--root', bad);
  assert.equal(run.code, 1);
  assert.match(run.out, /^D-001: /m);
  assert.deepEqual(checkAll(makeRoot(t, entries, { entries: { 'X-001': { draft: 'x' } } })), []);
});

const psReport = (messages, file = '/tmp/x/src/Example.php') => ({
  stdout: JSON.stringify({ totals: {}, files: { [file]: { errors: messages.length, messages: messages.map((identifier) => ({ message: 'm', identifier })) } }, errors: [] }),
  stderr: '',
});

test('phpstan parse: only kanon and listed identifiers count, noise is ignored, phpstan.parse is a parse error', () => {
  const counted = new Map([['kanon.X001.1', 1], ['kanon.X001.2', 2], ['missingType.iterableValue', 3]]);
  const mixed = parsePhpstan(psReport(['kanon.X001.1', 'missingType.iterableValue', 'class.notFound', 'method.notFound']), counted);
  assert.deepEqual({ parsed: mixed.parsed, violations: mixed.violations }, { parsed: true, violations: 2 });
  assert.deepEqual(mixed.byFile, { '/tmp/x/src/Example.php': 2 });
  assert.equal(parsePhpstan(psReport(['class.notFound']), counted).violations, 0);
  assert.equal(parsePhpstan(psReport(['phpstan.parse']), counted).parsed, false);
  assert.equal(parsePhpstan(psReport(['kanon.Y002.1']), counted).violations, 0);
});

test('phpstan parse: violations are counted per spec item, so a silent item shows', () => {
  const counted = new Map([['kanon.X001.1', 1], ['kanon.X001.2', 2], ['kanon.X001.3', 3], ['missingType.iterableValue', 4]]);
  const run = parsePhpstan(psReport(['kanon.X001.1', 'kanon.X001.1', 'kanon.X001.3', 'class.notFound']), counted);
  assert.deepEqual(run.byRule, { 1: 2, 3: 1 });
  assert.deepEqual(parsePhpstan(psReport(['missingType.iterableValue']), counted).byRule, { 4: 1 });
  assert.deepEqual(parsePhpstan(psReport(['class.notFound']), counted).byRule, {});
});

test('phpstan parse: a general error or no JSON is a crash, not a verdict', () => {
  const general = { stdout: JSON.stringify({ totals: {}, files: [], errors: ['Invalid configuration:\nUnexpected item'] }), stderr: '' };
  assert.equal(parsePhpstan(general, new Map()).crashed, 'Invalid configuration:');
  assert.match(parsePhpstan({ stdout: '', stderr: 'spawn /x/vendor/bin/phpstan ENOENT' }, new Map()).crashed, /composer install/);
  assert.match(parsePhpstan({ stdout: '', stderr: 'php: command not found' }, new Map()).crashed, /php/);
});

const dtReport = ({ violations = 0, allowed = 0, errors = 0, files = {} } = {}, prefix = '') => ({
  stdout: `${prefix}${JSON.stringify({ Report: { Violations: violations, Allowed: allowed, Errors: errors }, files })}`,
  stderr: '',
});

test('deptrac parse: violations, allowed and per-file counts, a syntax error before the JSON, and errors as a crash', () => {
  const run = dtReport({ violations: 2, allowed: 3, files: { '/t/src/A/Example.php': { violations: 2, messages: [] } } });
  assert.deepEqual(parseDeptrac(run), { parsed: true, violations: 2, allowed: 3, byFile: { '/t/src/A/Example.php': 2 }, byRule: { 1: 2 } });
  assert.equal(parseDeptrac(dtReport({ files: [] }, 'Syntax Error on File /t/src/Example.php\n')).parsed, false);
  assert.match(parseDeptrac(dtReport({ errors: 1 })).crashed, /1 error/);
  assert.ok(parseDeptrac({ stdout: 'oops', stderr: '' }).crashed);
});

const walkFiles = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((f) => (f.isDirectory() ? walkFiles(path.join(dir, f.name)) : [path.join(dir, f.name)]));

// PHPStan stand-in: `Bad` in a file trips item 1, `Item2` and `Item3` trip those items, `Iter` the core identifier, `Noise` is a missing class, `Broken` does not parse.
// A file that holds `Calm` reports nothing, as a class outside every banned context would.
const fakePhpstan = (config) => {
  const files = {};
  for (const file of walkFiles(path.join(path.dirname(config), 'src'))) {
    const text = readFileSync(file, 'utf8');
    const messages = [];
    if (text.includes('Calm')) continue;
    if (text.includes('Bad')) messages.push({ message: 'm', identifier: 'kanon.X001.1' });
    for (const n of [2, 3]) if (text.includes(`Item${n}`)) messages.push({ message: 'm', identifier: `kanon.X001.${n}` });
    if (text.includes('Iter')) messages.push({ message: 'i', identifier: 'missingType.iterableValue' });
    if (text.includes('Noise')) messages.push({ message: 'n', identifier: 'class.notFound' });
    if (text.includes('Broken')) messages.push({ message: 'p', identifier: 'phpstan.parse' });
    if (messages.length > 0) files[file] = { errors: messages.length, messages };
  }
  return { stdout: JSON.stringify({ totals: {}, files, errors: [] }), stderr: '' };
};

// Deptrac stand-in: `Bad` in a file is a violation, `Uses` an allowed dependency.
const fakeDeptrac = (config) => {
  const files = {};
  let violations = 0;
  let allowed = 0;
  for (const file of walkFiles(path.join(path.dirname(config), 'src'))) {
    const text = readFileSync(file, 'utf8');
    if (text.includes('Bad')) {
      violations += 1;
      files[file] = { violations: 1 };
    }
    if (text.includes('Uses')) allowed += 1;
  }
  return dtReport({ violations, allowed, files });
};

const toolItem = (examples) => ({ id: 'X-001', entry: { rule: 'Rule X-001.', scope: 'laravel', examples } });
const PS_SPEC = { disallowed: { disallowedFunctionCalls: [{ function: 'env()' }] } };
const DT_SPEC = { layers: { from: '{a}', to: '{b}' }, proof_params: { a: ['A'], b: ['B'] } };
const NO_IMPORTS = { imports: {} };

test('phpstan proof: bad trips, good is clean and holds a class, noise in the good example is ignored', () => {
  const prove1 = (examples, others) => proveToolEntry('phpstan', toolItem(examples), NO_IMPORTS, PS_SPEC, fakePhpstan, others);
  assert.deepEqual(prove1({ bad: 'class BadOne {}', good: 'class GoodOne { /* Noise */ }' }), { proven: true });
  assert.match(prove1({ bad: 'class One {}', good: 'class Two {}' }).reason, /report no violation/);
  assert.match(prove1({ bad: 'class BadOne {}', good: 'class BadTwo {}' }).reason, /trips the rules/);
  assert.match(prove1({ bad: 'class BadOne {}', good: 'function f() {}' }).reason, /holds no class/);
  assert.match(prove1({ bad: 'class BadOne {} // Broken', good: 'class Two {}' }).reason, /does not parse/);
  assert.equal(prove1({}).reason, 'No examples yet.');
});

test('phpstan proof: every item must trip on the bad example, and the reason names the silent ones like PHPArkitect does', () => {
  const three = { disallowed: { disallowedFunctionCalls: [{ function: 'a()' }, { function: 'b()' }, { function: 'c()' }] } };
  const prove3 = (bad, spec = three) => proveToolEntry('phpstan', toolItem({ bad, good: 'class GoodOne {}' }), NO_IMPORTS, spec, fakePhpstan);
  assert.equal(prove3('class BadOne { /* Item2 Item3 */ }').proven, true);
  assert.equal(prove3('class BadOne {}').reason, 'Rules 2 and 3 of 3 report no violation on the bad example.');
  assert.equal(prove3('class Item2One {}').reason, 'Rules 1 and 3 of 3 report no violation on the bad example.');
  assert.equal(prove3('class BadOne { /* Item3 */ }').reason, 'Rule 2 of 3 reports no violation on the bad example.');
  // The listed core identifiers are one more item, however many there are.
  const core = { disallowed: { disallowedFunctionCalls: [{ function: 'a()' }] }, level: 6, identifiers: ['missingType.iterableValue', 'missingType.generics'] };
  assert.equal(prove3('class BadOne {}', core).reason, 'Rule 2 of 2 reports no violation on the bad example.');
  assert.equal(prove3('class BadOne { /* Iter */ }', core).proven, true);
  const identifiersOnly = { level: 6, identifiers: ['missingType.iterableValue'] };
  assert.equal(prove3('class Iter {}', identifiersOnly).proven, true);
  assert.match(prove3('class One {}', identifiersOnly).reason, /report no violation/);
});

test('phpstan proof: a violation on another entry\'s good example is a conflict named by its folder', () => {
  const run = (others) => proveToolEntry('phpstan', toolItem({ bad: 'class BadOne {}', good: 'class GoodOne {}' }), NO_IMPORTS, PS_SPEC, fakePhpstan, others);
  const clean = { id: 'Y-001', good: 'class Fine {}', imports: {} };
  const clash = { id: 'Y-002', good: 'class BadElsewhere {}', imports: {} };
  assert.deepEqual(run([clean]), { proven: true });
  const result = run([clean, clash]);
  assert.equal(result.proven, false);
  assert.deepEqual(result.conflicts, ['Y-002']);
  assert.match(result.reason, /good example of Y-002/);
});

test('phpstan proof: a cross-check file that does not parse is no verdict, and a class-less fragment is left out', () => {
  // Real PHPStan reports only the unparseable file and analyses none of the others, so a parse error must not read as "no conflict".
  const onlyBroken = (config) => {
    const parsed = fakePhpstan(config);
    const report = JSON.parse(parsed.stdout);
    const broken = Object.entries(report.files).filter(([, v]) => v.messages.some((m) => m.identifier === 'phpstan.parse'));
    return broken.length > 0 ? { stdout: JSON.stringify({ ...report, files: Object.fromEntries(broken) }), stderr: '' } : parsed;
  };
  const run = (others) => proveToolEntry('phpstan', toolItem({ bad: 'class BadOne {}', good: 'class GoodOne {}' }), NO_IMPORTS, PS_SPEC, onlyBroken, others);
  const clash = { id: 'Y-002', good: 'class BadElsewhere {}', imports: {} };
  const fragment = { id: 'Y-004', good: 'private int $Broken;', imports: {} };
  const unparseable = { id: 'Y-005', good: 'class Broken {', imports: {} };
  assert.deepEqual(run([fragment, clash]).conflicts, ['Y-002']);
  const result = run([unparseable, clash]);
  assert.equal(result.crashed, true);
  assert.equal(result.proven, false);
  assert.match(result.reason, /could not parse a good example of the other checks/);
});

// The classes the tests' proof stubs declare: a plain class context the probe extends.
const STUBBED = declaredClasses(['namespace A {', '    abstract class Model', '    {', '    }', '}', 'namespace PHPUnit\\Framework {', '    abstract class TestCase', '    {', '    }', '}'].join('\n'));
const probesFor = (disallowed, values = {}) => nameProbes(expandDisallowed(disallowed, values).items, STUBBED);

test('name probes: one PHP file per name of a multi-name item, the use written per section', () => {
  const texts = (section, item) => probesFor({ [section]: [item] }).map(renderNameProbe);
  const method = (statement, param = '') => ['namespace KanonProbe;', '', 'class KanonProbe1', '{', `    public function probe(${param}): void`, '    {', `        ${statement}`, '    }', '}'].join('\n');
  assert.deepEqual(texts('disallowedFunctionCalls', { function: ['a()', 'b()'] }).map((t) => t.split('\n')[6]), ['        \\a();', '        \\b();']);
  assert.equal(texts('disallowedMethodCalls', { method: ['A\\Repo::find()', 'A\\Repo::findAll()'] })[0], method('$target->find();', '\\A\\Repo $target'));
  assert.equal(texts('disallowedMethodCalls', { method: ['A\\Response::__construct()', 'A\\Json::__construct()'] })[0], method('new \\A\\Response();'));
  assert.equal(texts('disallowedStaticCalls', { method: ['A\\Model::find()', 'A\\Model::create()'] })[0], method('\\A\\Model::find();'));
  assert.equal(texts('disallowedClasses', { class: ['Exception', 'Error'] })[0], method('new \\Exception();'));
  assert.equal(texts('disallowedSuperglobals', { superglobal: ['$_ENV', '$_SERVER'] })[1].split('\n')[6], '        $probe = $_SERVER;');
  assert.equal(texts('disallowedAttributes', { attribute: ['A\\OneToMany', 'A\\ManyToOne'] })[0], [
    'namespace KanonProbe;', '', 'class KanonProbe1', '{', '    #[\\A\\OneToMany()]', '    public mixed $probe;', '}',
  ].join('\n'));
  // The runner writes it through buildExample, which only adds the <?php line.
  assert.match(buildExample(texts('disallowedClasses', { class: ['X', 'Y'] })[0], {}), /^<\?php\nnamespace KanonProbe;\n+class KanonProbe1\n/);
  // A single-name item needs no probe: the bad example proves it.
  assert.deepEqual(probesFor({ disallowedFunctionCalls: [{ function: 'a()' }, { function: ['b()'] }] }), []);
});

test('name probes: the class matches the item\'s disallowInInstanceOf, parameters resolved, and a wildcard name becomes a name it matches', () => {
  const names = (patterns, values) => probesFor({ disallowedClasses: [{ class: ['X', 'Y'], disallowInInstanceOf: patterns }] }, values).map((p) => p.class);
  assert.deepEqual(names(['*Handler', '*Controller']).slice(0, 2), [{ name: 'KanonProbe\\KanonProbe1Handler' }, { name: 'KanonProbe\\KanonProbe2Handler' }]);
  assert.deepEqual(names(['{domain}'], { domain: ['Billing\\*', '*\\Reservation'] })[0], { name: 'Billing\\KanonProbe1' });
  assert.deepEqual(names(['*\\Subscription'])[0], { name: 'KanonProbe1\\Subscription' });
  assert.deepEqual(names(['PHPUnit\\Framework\\TestCase'])[0], { name: 'KanonProbe\\KanonProbe1', parent: 'PHPUnit\\Framework\\TestCase' });
  assert.deepEqual(probesFor({ disallowedClasses: [{ class: ['X', 'Y'], allowInInstanceOf: ['Framework\\*'] }] })[0].class, { name: 'KanonProbe\\KanonProbe1' });
  const namespaced = renderNameProbe(probesFor({ disallowedClasses: [{ class: ['X', 'Y'], disallowInInstanceOf: ['Billing\\*', '*Model'] }] })[0]);
  assert.match(namespaced, /^namespace Billing;\n\nclass KanonProbe1\n/m);
  assert.match(renderNameProbe(probesFor({ disallowedClasses: [{ class: ['X', 'Y'], disallowInInstanceOf: ['A\\Model'] }] })[0]), /^class KanonProbe1 extends \\A\\Model$/m);
  const wildcard = probesFor({ disallowedClasses: [{ class: ['Exception', 'Symfony\\Exception\\*'] }] })[1];
  assert.equal(wildcard.name, 'Symfony\\Exception\\*');
  assert.equal(wildcard.use.statement, 'new \\Symfony\\Exception\\KanonProbe();');
});

test('name probes: each later disallowInInstanceOf context gets one probe with the item\'s first name, for one name or several', () => {
  const item = { method: ['A\\Em::flush()', 'A\\Em::commit()'], disallowInInstanceOf: ['*Handler', '{entities}', '{domain}'] };
  const probes = probesFor({ disallowedMethodCalls: [item] }, { entities: ['Billing\\Invoice'], domain: ['Billing\\*'] });
  assert.deepEqual(probes.map(({ name, context, class: where }) => ({ name, context, where })), [
    { name: 'A\\Em::flush()', context: undefined, where: { name: 'KanonProbe\\KanonProbe1Handler' } },
    { name: 'A\\Em::commit()', context: undefined, where: { name: 'KanonProbe\\KanonProbe2Handler' } },
    { name: 'A\\Em::flush()', context: 'Billing\\Invoice', where: { name: 'Billing\\Invoice' } },
    { name: 'A\\Em::flush()', context: 'Billing\\*', where: { name: 'Billing\\KanonProbe4' } },
  ]);
  assert.equal(renderNameProbe(probes[2]), [
    'namespace Billing;', '', 'class Invoice', '{', '    public function probe(\\A\\Em $target): void', '    {', '        $target->flush();', '    }', '}',
  ].join('\n'));
  assert.match(renderNameProbe(probes[3]), /^namespace Billing;\n\nclass KanonProbe4\n/);
  // A single-name item gets only its later-context probes.
  const single = probesFor({ disallowedClasses: [{ class: 'A\\Exception\\*', disallowInInstanceOf: ['*Handler', 'A\\Model'] }] });
  assert.deepEqual(single.map(({ name, context, class: where }) => ({ name, context, where })), [
    { name: 'A\\Exception\\*', context: 'A\\Model', where: { name: 'KanonProbe\\KanonProbe1', parent: 'A\\Model' } },
  ]);
  assert.equal(single[0].use.statement, 'new \\A\\Exception\\KanonProbe();');
  assert.equal(judgeProbes(probesFor({ disallowedFunctionCalls: [{ function: 'a()', disallowInInstanceOf: ['*Handler', 'B\\*'], disallowInMethods: ['A::b()'] }] }), {}), 'No name probe for item 1 context B\\* ("disallowInMethods").');
});

test('name probes: a plain class context is extended when a stub declares it, else the probe takes its exact name, once per run', () => {
  assert.deepEqual([...declaredClasses(['namespace A\\B {', '    final class C', '    interface D', '}', 'namespace {', '    enum E', '}'].join('\n'))], ['a\\b\\c', 'a\\b\\d', 'e']);
  const where = (contexts) => probesFor({ disallowedClasses: [{ class: 'X', disallowInInstanceOf: ['*Handler', ...contexts] }] }).map((p) => p.class ?? p.unsupported);
  assert.deepEqual(where(['A\\Model', 'a\\model']), [{ name: 'KanonProbe\\KanonProbe1', parent: 'A\\Model' }, { name: 'KanonProbe\\KanonProbe2', parent: 'a\\model' }]);
  // The second probe of one unstubbed class extends the first, which declares it in the same run.
  assert.deepEqual(where(['Billing\\Invoice', 'Billing\\Invoice']), [{ name: 'Billing\\Invoice' }, { name: 'KanonProbe\\KanonProbe2', parent: 'Billing\\Invoice' }]);
  assert.deepEqual(probesFor({ disallowedClasses: [{ class: ['X', 'Y'], disallowInInstanceOf: ['Billing\\Invoice'] }] }).map((p) => p.class), [
    { name: 'Billing\\Invoice' }, { name: 'KanonProbe\\KanonProbe2', parent: 'Billing\\Invoice' },
  ]);
  assert.deepEqual(where(['Invoice']), ['a class context in no namespace']);
});

test('name probes: the item\'s probe is the argument list of every use and stays out of the neon, and an unknown context or section has no probe', () => {
  const disallowed = {
    disallowedMethodCalls: [{ method: ['A\\Response::__construct()', 'A\\Json::__construct()'], disallowInInstanceOf: ['*Controller'], probe: 'status: 403' }],
    disallowedAttributes: [{ attribute: ['A\\OneToMany', 'A\\ManyToOne'], probe: "fetch: 'EAGER'" }],
  };
  const probes = probesFor(disallowed);
  assert.deepEqual(probes.map((p) => p.use.statement ?? p.use.attribute), [
    'new \\A\\Response(status: 403);', 'new \\A\\Json(status: 403);', "\\A\\OneToMany(fetch: 'EAGER')", "\\A\\ManyToOne(fetch: 'EAGER')",
  ]);
  const { items } = expandDisallowed(disallowed, {});
  assert.doesNotMatch(renderNeon({ items: items.map((i) => ({ ...i, id: 'X-001', text: 't' })) }), /probe|EAGER'\)|403\)/);
  assert.deepEqual(probesFor({ disallowedFunctionCalls: [{ function: ['a()', 'b()'], disallowInMethods: ['A::b()'] }] })[0], { n: 1, name: 'a()', unsupported: '"disallowInMethods"' });
  assert.deepEqual(probesFor({ disallowedNamespaces: [{ namespace: ['A\\*', 'B\\*'] }] })[1], { n: 1, name: 'B\\*', unsupported: 'disallowedNamespaces' });
  assert.equal(judgeProbes(probesFor({ disallowedNamespaces: [{ namespace: ['A\\*', 'B\\*'] }] }), {}), 'No name probe for item 1 A\\* (disallowedNamespaces), item 1 B\\* (disallowedNamespaces).');
});

test('name probes: a name whose probe does not trip its own item makes the check draft, and the mismatch names the ID, item and name', () => {
  // fakePhpstan trips item 1 on `Bad`, item 2 on `Item2`. The probe of quiet() trips nothing, the probe of Item2Call() only item 2.
  const spec = { disallowed: { disallowedFunctionCalls: [{ function: ['Bad1()', 'quiet()', 'Item2Call()'] }, { function: 'Item2()' }] } };
  const proveIt = (s, run = fakePhpstan) => proveToolEntry('phpstan', toolItem({ bad: 'class BadOne { /* Item2 */ }', good: 'class GoodOne {}' }), NO_IMPORTS, s, run);
  const result = proveIt(spec);
  assert.deepEqual(result, { proven: false, reason: 'The name probes of item 1 quiet(), item 1 Item2Call() report no violation.' });
  const [line] = reconcile([{ id: 'X-001', status: 'verified', spec, result, tool: 'phpstan' }]);
  assert.equal(line, 'X-001: [PHPStan] catalog status is "verified" but the proof says "draft" (The name probes of item 1 quiet(), item 1 Item2Call() report no violation.)');
  assert.deepEqual(proveIt({ disallowed: { disallowedFunctionCalls: [{ function: ['Bad1()', 'Bad2()'] }, { function: 'Item2()' }] } }), { proven: true });
  // A probe that does not parse silences the whole run, so it is a crash, not a silent name.
  const broken = proveIt({ disallowed: { disallowedFunctionCalls: [{ function: ['Bad1()', 'Broken()'] }, { function: 'Item2()' }] } });
  assert.equal(broken.crashed, true);
  assert.match(broken.reason, /could not parse a name probe of X-001/);
});

test('name probes: a later context whose probe does not trip makes the check draft, and the mismatch names the item and context', () => {
  // fakePhpstan reports nothing for a file that holds `Calm`, so the probe in the Calm\* context is silent.
  const spec = { disallowed: { disallowedFunctionCalls: [{ function: ['Bad1()', 'Bad2()'], disallowInInstanceOf: ['*Handler', 'Calm\\*', '*Controller'] }] } };
  const proveIt = (s) => proveToolEntry('phpstan', toolItem({ bad: 'class BadOne {}', good: 'class GoodOne {}' }), NO_IMPORTS, s, fakePhpstan);
  const result = proveIt(spec);
  assert.deepEqual(result, { proven: false, reason: 'The name probes of item 1 context Calm\\* report no violation.' });
  const [line] = reconcile([{ id: 'X-001', status: 'verified', spec, result, tool: 'phpstan' }]);
  assert.equal(line, 'X-001: [PHPStan] catalog status is "verified" but the proof says "draft" (The name probes of item 1 context Calm\\* report no violation.)');
  assert.deepEqual(proveIt({ disallowed: { disallowedFunctionCalls: [{ function: 'Bad1()', disallowInInstanceOf: ['*Handler', '*Controller'] }] } }), { proven: true });
});

test('deptrac proof: a good example with no allowed dependency is not proven, one with an allowed dependency is', () => {
  const prove1 = (examples, others) => proveToolEntry('deptrac', toolItem(examples), NO_IMPORTS, DT_SPEC, fakeDeptrac, others);
  assert.deepEqual(prove1({ bad: 'class BadOne {}', good: 'class UsesOne {}' }), { proven: true });
  assert.match(prove1({ bad: 'class BadOne {}', good: 'class Alone {}' }).reason, /no allowed dependency/);
  assert.match(prove1({ bad: 'class One {}', good: 'class UsesOne {}' }).reason, /report no violation/);
  const clash = { id: 'Y-003', good: 'class BadElsewhere {}', imports: {} };
  assert.deepEqual(prove1({ bad: 'class BadOne {}', good: 'class UsesOne {}' }, [clash]).conflicts, ['Y-003']);
});

test('proof crash: a PHPStan or Deptrac that cannot run is a crash, not a draft', () => {
  const broken = () => ({ stdout: '', stderr: 'spawn /x/vendor/bin/phpstan ENOENT' });
  const result = proveToolEntry('phpstan', toolItem({ bad: 'class BadOne {}', good: 'class GoodOne {}' }), NO_IMPORTS, PS_SPEC, broken);
  assert.equal(result.crashed, true);
  assert.match(result.reason, /PHPStan could not run the rules/);
  const rows = [{ id: 'X-001', status: 'draft', spec: { draft: 'x' }, result: { proven: false, reason: 'r' }, tool: 'phpstan', file: 'kanon/kanon-compile/phpstan.json' }];
  assert.deepEqual(reconcile(rows), []);
  const stale = reconcile([{ ...rows[0], status: 'verified' }]);
  assert.match(stale[0], /^X-001: \[PHPStan\] catalog status is "verified" but the proof says "draft" \(r\)$/);
});

test('status per tool: setCheckStatus and writeStatuses change the named tool\'s status line only', (t) => {
  const both = entry('X-001', 'PHPArkitect', {
    checks: [
      { tool: 'PHPArkitect', coverage: 'c', status: 'draft' },
      { tool: 'PHPStan', coverage: 'c', status: 'draft' },
      { tool: 'Deptrac', coverage: 'c', status: 'draft' },
    ],
  });
  const other = entry('X-002', 'PHPStan');
  const spec = { entries: { 'X-001': { draft: 'x' } } };
  const root = makeRoot(t, [both, other], spec);
  const file = path.join(root, 'kanon', 'catalog', 'mini.json');
  const original = readFileSync(file, 'utf8');
  const lines = (text) => text.split('\n');
  const changedLines = (after) => lines(after).flatMap((l, i) => (l === lines(original)[i] ? [] : [i]));

  const stan = setCheckStatus(original, 'X-001', 'verified', 'PHPStan');
  assert.equal(changedLines(stan).length, 1);
  assert.match(lines(stan)[changedLines(stan)[0]], /^\s*"status": "verified",?$/);
  const statuses = (text) => JSON.parse(text).sections[0].entries[0].checks.map((c) => `${c.tool}:${c.status}`);
  assert.deepEqual(statuses(stan), ['PHPArkitect:draft', 'PHPStan:verified', 'Deptrac:draft']);
  assert.deepEqual(statuses(setCheckStatus(original, 'X-001', 'verified', 'Deptrac')), ['PHPArkitect:draft', 'PHPStan:draft', 'Deptrac:verified']);
  assert.deepEqual(statuses(setCheckStatus(original, 'X-001', 'verified')), ['PHPArkitect:verified', 'PHPStan:draft', 'Deptrac:draft']);
  assert.throws(() => setCheckStatus(original, 'X-002', 'verified', 'Deptrac'), /no Deptrac check/);

  writeStatuses(root, loadCatalog(root), [['X-001', 'verified', 'phpstan'], ['X-002', 'verified', 'phpstan']]);
  const after = JSON.parse(readFileSync(file, 'utf8')).sections[0].entries;
  assert.deepEqual(after[0].checks.map((c) => c.status), ['draft', 'verified', 'draft']);
  assert.equal(after[1].checks[0].status, 'verified');
});

test('status per tool: a PHPStan status written into the real catalog changes one line and the catalog still validates', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-compile-write-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(path.join(repoRoot, 'kanon', 'catalog'), path.join(root, 'kanon', 'catalog'), { recursive: true });
  const catalog = loadCatalog(root);
  const [id, item] = [...catalog.phpstan].find(([, v]) => v.check.status === 'draft');
  const before = readFileSync(path.join(root, item.file), 'utf8').split('\n');
  writeStatuses(root, catalog, [[id, 'verified', 'phpstan']]);
  const after = readFileSync(path.join(root, item.file), 'utf8').split('\n');
  const changed = after.flatMap((line, i) => (line === before[i] ? [] : [line]));
  assert.equal(after.length, before.length);
  assert.equal(changed.length, 1);
  assert.match(changed[0], /^\s*"status": "verified"$/);
  assert.equal(loadCatalog(root).phpstan.get(id).check.status, 'verified');
  assert.deepEqual(collectProblems(root, { skipReferences: true }).problems, []);
});

test('missing params: phpstan and deptrac skip a check whose param is absent and print its ID and param', (t) => {
  const entries = [
    entry('P-001', 'PHPStan', { checks: verifiedCheck('PHPStan') }),
    entry('D-001', 'Deptrac', { checks: verifiedCheck('Deptrac') }),
  ];
  const shared = { params: { handler_class_names: 'Handlers.', modules: 'Modules.' }, entries: {} };
  const phpstan = { entries: { 'P-001': { disallowed: { disallowedFunctionCalls: [{ function: 'env()', disallowInInstanceOf: ['{handler_class_names}'] }] }, proof_params: { handler_class_names: ['*Handler'] } } } };
  const deptrac = { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['A', 'B'] } } } };
  const root = makeRoot(t, entries, shared, { phpstan, deptrac });
  const params = path.join(root, 'params.json');
  writeFileSync(params, JSON.stringify({ other: [] }));
  const neon = path.join(root, 'out.neon');
  const yaml = path.join(root, 'out.yaml');

  const skippedStan = cli('phpstan', '--stack', 'laravel', '--params', params, '--out', neon, '--root', root);
  assert.equal(skippedStan.code, 0);
  assert.match(skippedStan.out, /P-001: skipped, no value for parameter "handler_class_names"/);
  assert.doesNotMatch(readFileSync(neon, 'utf8'), /env\(\)/);
  const skippedDeptrac = cli('deptrac', '--stack', 'laravel', '--params', params, '--out', yaml, '--root', root);
  assert.equal(skippedDeptrac.code, 1);
  assert.match(skippedDeptrac.out, /D-001: skipped, no value for parameter "modules"/);

  writeFileSync(params, JSON.stringify({ handler_class_names: ['*Handler'], modules: ['Billing', 'Orders'] }));
  const fullStan = cli('phpstan', '--stack', 'laravel', '--params', params, '--out', neon, '--root', root);
  assert.doesNotMatch(fullStan.out, /skipped/);
  assert.match(readFileSync(neon, 'utf8'), /'\*Handler'/);
  assert.match(readFileSync(neon, 'utf8'), /errorIdentifier: 'kanon\.P001\.1'/);
  cli('deptrac', '--stack', 'laravel', '--params', params, '--out', yaml, '--root', root);
  assert.match(readFileSync(yaml, 'utf8'), /name: 'Billing'/);
  assert.equal(cli('phpstan', '--stack', 'laravel', '--root', root).code, 2);
});

test('phpstan and deptrac write only active entries whose check is verified', (t) => {
  const spec = { disallowed: { disallowedFunctionCalls: [{ function: 'env()' }] } };
  const entries = [
    entry('P-001', 'PHPStan', { checks: verifiedCheck('PHPStan') }),
    entry('P-002', 'PHPStan', { checks: verifiedCheck('PHPStan'), status: 'candidate' }),
    entry('P-003', 'PHPStan'),
    entry('P-004', 'PHPStan', { checks: verifiedCheck('PHPStan'), scope: 'symfony' }),
  ];
  const root = makeRoot(t, entries, { entries: {} }, { phpstan: { entries: { 'P-001': spec, 'P-002': spec, 'P-003': { ...spec, draft: 'x' }, 'P-004': spec } } });
  const { text, checks } = compilePhpstan(root, {}, 'laravel');
  assert.equal(checks, 1);
  assert.match(text, /kanon\.P001/);
  assert.ok(!text.includes('P002') && !text.includes('P003') && !text.includes('P004'));
  assert.match(compilePhpstan(root, {}, 'symfony').text, /kanon\.P004/);
  assert.equal(compileDeptrac(root, {}, 'laravel').checks, 0);
});

test('deptrac with every check skipped writes no file, says so and exits 1', (t) => {
  const entries = [entry('D-001', 'Deptrac', { checks: verifiedCheck('Deptrac') })];
  const shared = { params: { modules: 'M.' }, entries: {} };
  const deptrac = { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['A'] } } } };
  const root = makeRoot(t, entries, shared, { deptrac });
  const params = path.join(root, 'params.json');
  const yaml = path.join(root, 'out.yaml');
  writeFileSync(params, '{}');
  const run = cli('deptrac', '--stack', 'laravel', '--params', params, '--out', yaml, '--root', root);
  assert.equal(run.code, 1);
  assert.match(run.out, /D-001: skipped, no value for parameter "modules"/);
  assert.match(run.out, /no Deptrac check compiled: nothing written/);
  assert.equal(existsSync(yaml), false);
  const none = makeRoot(t, [entry('X-001')], { entries: { 'X-001': { draft: 'x' } } });
  assert.equal(cli('deptrac', '--stack', 'symfony', '--params', params, '--out', yaml, '--root', none).code, 1);
  assert.equal(existsSync(yaml), false);
});

test('a tool that runs past the timeout is a crash that names it', () => {
  const slow = execute(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], undefined, 200);
  assert.match(parsePhpstan(slow, new Map()).crashed, /^PHPStan timed out after \d+ s$/);
  assert.match(parseDeptrac(slow).crashed, /^Deptrac timed out after \d+ s$/);
  assert.match(parseRun(slow).crashed, /^PHPArkitect timed out after \d+ s$/);
});

test('an inherited object property is not a command: constructor prints the usage and exits 2', () => {
  for (const command of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const run = cli(command);
    assert.equal(run.code, 2, command);
    assert.match(run.err, /usage: compile\.mjs check/);
  }
});

test('no Pest: no generated neon or YAML holds pest, arch( or expect(, in any case', () => {
  const forbidden = /pest|arch\(|expect\(/i;
  const catalog = loadCatalog(repoRoot);
  for (const [key, key2] of [['phpstan', 'disallowed'], ['deptrac', 'layers']]) {
    const spec = JSON.parse(readFileSync(path.join(repoRoot, 'kanon', 'kanon-compile', `${key}.json`), 'utf8'));
    let count = 0;
    for (const { id, entry: item } of catalog[key].values()) {
      const entrySpec = spec.entries[id];
      if (!entrySpec[key2]) continue;
      count += 1;
      const text = key === 'phpstan'
        ? renderNeon({ items: expandDisallowed(entrySpec.disallowed, entrySpec.proof_params ?? {}).items.map((i) => ({ ...i, id, text: becauseText(id, item.rule) })), level: entrySpec.level })
        : renderDeptrac({ ...mergeLayers([buildLayers(entrySpec.layers, entrySpec.proof_params ?? {})]), paths: ['./src'] });
      assert.doesNotMatch(text, forbidden, id);
    }
    assert.ok(count > 3, key);
  }
});

test('the real phpstan.json and deptrac.json pass check against the real catalog, and every check has a key', () => {
  assert.deepEqual(checkAll(repoRoot), []);
  const catalog = loadCatalog(repoRoot);
  assert.equal(catalog.phpstan.size, 76);
  assert.equal(catalog.deptrac.size, 8);
  assert.match(cli('check').out, /phpstan\.json ok/);
  assert.match(cli('check').out, /deptrac\.json ok/);
});

test('deptrac output: the proof-only other layers stay out of a project config', (t) => {
  const entries = [
    entry('D-001', 'Deptrac', { checks: verifiedCheck('Deptrac') }),
    entry('D-002', 'Deptrac', { checks: verifiedCheck('Deptrac') }),
  ];
  const deptrac = {
    entries: {
      'D-001': { layers: { per: 'modules', shared: ['Framework'] } },
      'D-002': { layers: { from: '{handlers}', to: '{sdks}' } },
    },
  };
  const shared = { params: { modules: 'M.', handlers: 'H.', sdks: 'S.' }, entries: {} };
  const root = makeRoot(t, entries, shared, { deptrac });
  const { text } = compileDeptrac(root, { modules: ['Billing', 'Orders'], handlers: ['*Handler'], sdks: ['Stripe'] }, 'laravel');
  assert.doesNotMatch(text, /Other than/);
  for (const name of ['Billing', 'Orders', 'Framework', 'handlers', 'sdks']) assert.match(text, new RegExp(`name: '${name}'`));
  assert.match(text, /- '\.\/app'/);
});
