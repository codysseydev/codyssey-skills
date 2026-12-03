import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  writeStatuses,
} from './compile.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const script = path.join(here, 'compile.mjs');

function entry(id, tool = 'PHPArkitect', extra = {}) {
  return { id, rule: `Rule ${id}.`, status: 'active', checks: [{ tool, coverage: 'c', status: 'draft' }], ...extra };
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

// A PHPArkitect stand-in: the answer depends on whether the example file holds `BadOne`.
const fakeRun = (config) => {
  const example = readFileSync(path.join(path.dirname(config), 'src', 'Example.php'), 'utf8');
  return example.includes('BadOne')
    ? { stdout: output(1), stderr: '' }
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
  assert.deepEqual(clean, { parsed: true, violations: 2, probe: 1, census: 3 });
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
  const skipped = cli('phparkitect', '--params', params, '--out', out, '--root', root);
  assert.equal(skipped.code, 0);
  assert.match(skipped.out, /X-001: skipped, no value for parameter "modules"/);
  const partial = readFileSync(out, 'utf8');
  assert.match(partial, /HaveNameMatching\('\*Controller'\)/);
  assert.ok(!partial.includes('ResideInOneOfTheseNamespaces'));

  writeFileSync(params, JSON.stringify({ modules: ['Billing', 'Orders'] }));
  const full = cli('phparkitect', '--params', params, '--out', out, '--root', root);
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
  const { php, checks } = compileProject(makeRoot(t, entries, spec), {});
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
