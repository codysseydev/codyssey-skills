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
  checkSpec,
  compileProject,
  expandEntry,
  expandRule,
  judge,
  loadCatalog,
  loadSpec,
  parseRun,
  prove,
  proveEntry,
  reconcile,
  renderFragment,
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

// A temp root holding a one-section catalog file and the spec, in the layout compile.mjs reads.
function makeRoot(t, entries, spec) {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-compile-test-'));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  mkdirSync(path.join(root, 'kanon', 'kanon-compile'), { recursive: true });
  writeFileSync(
    path.join(root, 'kanon', 'catalog', 'mini.json'),
    JSON.stringify({ family: 'mini', sections: [{ entries }] }, null, 2) + '\n',
  );
  writeFileSync(path.join(root, 'kanon', 'kanon-compile', 'phparkitect.json'), JSON.stringify(spec, null, 2) + '\n');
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

test('status per tool: setCheckStatus and writeStatuses change only the named tool\'s check', (t) => {
  const checks = [
    { tool: 'PHPArkitect', coverage: 'a', status: 'draft' },
    { tool: 'PHPStan', coverage: 'b', status: 'draft' },
    { tool: 'Deptrac', coverage: 'c', status: 'draft' },
  ];
  const root = makeRoot(t, [entry('X-001', 'PHPArkitect', { checks }), entry('X-002', 'PHPStan')], {});
  const file = path.join(root, 'kanon', 'catalog', 'mini.json');
  const text = readFileSync(file, 'utf8');
  const stan = setCheckStatus(text, 'X-001', 'verified', 'PHPStan');
  const changed = stan.split('\n').filter((line, i) => line !== text.split('\n')[i]);
  assert.equal(changed.length, 1);
  assert.deepEqual(JSON.parse(stan).sections[0].entries[0].checks.map((c) => c.status), ['draft', 'verified', 'draft']);
  assert.throws(() => setCheckStatus(text, 'X-002', 'verified', 'Deptrac'), /no Deptrac check status/);

  const catalog = loadCatalog(root);
  assert.deepEqual([...catalog.byTool.PHPStan.keys()], ['X-001', 'X-002']);
  assert.deepEqual([...catalog.byTool.Deptrac.keys()], ['X-001']);
  writeStatuses(root, catalog, [['X-001', 'verified', 'Deptrac'], ['X-002', 'verified', 'PHPStan']]);
  const reloaded = loadCatalog(root);
  assert.equal(reloaded.byTool.PHPArkitect.get('X-001').check.status, 'draft');
  assert.equal(reloaded.byTool.PHPStan.get('X-001').check.status, 'draft');
  assert.equal(reloaded.byTool.Deptrac.get('X-001').check.status, 'verified');
  assert.equal(reloaded.byTool.PHPStan.get('X-002').check.status, 'verified');
});
