import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectProblems, validate } from '../../scripts/catalog.mjs';
import { FRAMEWORK_FAMILIES } from '../../kanon-pr-audit/scripts/findings.mjs';
import { ESLINT_IN_TYPESCRIPT, GlobError, PLUGIN_ALIASES, globMatches, inScope, intersectGlobs, mergeSettings, parseGlob, planOverrides, withMessages } from './option-sets.mjs';
import { STACKS, TOOL_TIMEOUT_MS, lintAll, phpParses, rememberLinted, stacksOf } from './shared.mjs';
import { OXLINT_VERSION, checkOxlintSpec, compileOxlint, installOxlint, judgeOxlint, oxlintExtras, packageOfSpecifier, parseOxlint, proveNodeOxlint, proveOxlintEntry, renderOxlint, runOxlint, textOf } from './oxlint.mjs';
import { COMPILER_OPTIONS, INCLUDE, NODE_PINS, TYPESCRIPT_VERSION, checkExampleFiles, exampleFiles, installNode, pinnedVersions, tsconfigText, withProject, writeProject } from './example-project.mjs';
import { checkTscSpec, parseTsc, proveTscEntry, renderTsc, runTsc } from './tsconfig.mjs';
import { buildGuardFile, checkAllowlists, checkVitestSpec, declaredNames as declaredTsNames, judgeFile, parseVitest, proveGuardRow, runVitest, splitStatements, statementsOf, tsBlocks, usedNames } from './guard-rows.mjs';
import {
  EXPRESSIONS,
  becauseText,
  buildExample,
  checkAll,
  checkSpec,
  compileProject,
  expandEntry,
  expandRule,
  judge,
  loadCatalog,
  loadSpec,
  loadSpecs,
  nodeOthers,
  nodePackages,
  ownStacksOf,
  parseRun,
  prove,
  proveEntry,
  proveInParallel,
  reconcile,
  renderFragment,
  renderProofConfig,
  renderRule,
  runPhparkitect,
  setCheckStatus,
  writeStatuses,
} from './compile.mjs';
import { classRegex, compileDeptrac, deptracBin, expandLayers, judgeDeptrac, parseDeptrac, proveDeptracEntry, renderDeptrac, runDeptrac } from './deptrac.mjs';
import { isGenerated } from '../../kanon-pr-audit/scripts/changes.mjs';
import { batchByDeclaredClass, compileStan, declaredNames, emittedItem, expandStanEntry, judgeStan, parseStan, phpstanBin, probeFiles, probesFor, proveStanEntry, renderStanProofConfig, resultFor, runPhpstan, stanTag, unitsOf, RULE_ARGUMENTS, RULES_FILE, SECTIONS, STAN_KEYS } from './phpstan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const script = path.join(here, 'compile.mjs');

// A stack takes an entry only from its families, so each test scope gets a family of its stack.
const FAMILY_OF_SCOPE = { laravel: 'architecture', filament: 'filament', 'php-core': 'php-core', symfony: 'symfony-di', 'language-agnostic': 'php-core', nextjs: 'tooling', typescript: 'ts-tooling', node: 'node-tooling', nestjs: 'nestjs-tooling' };
function entry(id, tool = 'PHPArkitect', extra = {}) {
  const made = { id, rule: `Rule ${id}.`, scope: 'laravel', status: 'active', checks: [{ tool, coverage: 'c', status: 'draft' }], ...extra };
  return { family: FAMILY_OF_SCOPE[made.scope], ...made };
}

// A temp root holding a one-section catalog file and the spec, in the layout compile.mjs reads.
function makeRoot(t, entries, spec, extra = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'kanon-compile-test-'));
  mkdirSync(path.join(root, 'kanon', 'catalog'), { recursive: true });
  mkdirSync(path.join(root, 'kanon', 'kanon-compile'), { recursive: true });
  writeFileSync(
    path.join(root, 'kanon', 'catalog', 'mini.json'),
    JSON.stringify({ family: 'mini', sections: [{ entries }] }, null, 2) + '\n',
  );
  writeFileSync(path.join(root, 'kanon', 'kanon-compile', 'phparkitect.json'), JSON.stringify(spec, null, 2) + '\n');
  for (const [name, value] of Object.entries(extra)) {
    writeFileSync(path.join(root, 'kanon', 'kanon-compile', `${name}.json`), JSON.stringify(value, null, 2) + '\n');
  }
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const cliWith = (spawnOptions, ...args) => {
  const run = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', ...spawnOptions });
  return { code: run.status, out: run.stdout, err: run.stderr };
};
const cli = (...args) => cliWith({}, ...args);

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
const MINI_ENTRIES = [entry('X-001'), entry('X-002'), entry('X-003', 'Pint')];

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

test('stack filter: laravel, symfony and php take their scopes, and a missing or unknown stack is a usage error', (t) => {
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
  assert.deepEqual(ids('php'), ['X-003', 'X-004']);

  for (const args of [[], ['--stack', 'rails'], ['--stack', 'toString']]) {
    const run = cli('phparkitect', ...args, '--params', params, '--out', out, '--root', root);
    assert.equal(run.code, 2);
    assert.match(run.err, /--stack laravel\|symfony\|php /);
  }
});

test('stack filter: an entry of a Next.js family is in the nextjs stack only, and only for the nextjs and language-agnostic scopes', (t) => {
  for (const scope of ['language-agnostic', 'nextjs']) assert.deepEqual(stacksOf({ family: 'tooling', scope }), ['nextjs'], scope);
  for (const scope of ['php-core', 'laravel', 'symfony', 'filament']) assert.deepEqual(stacksOf({ family: 'tooling', scope }), [], scope);
  assert.deepEqual(stacksOf({ family: 'php-core', scope: 'nextjs' }), []);
  assert.deepEqual(stacksOf({ family: 'architecture', scope: 'language-agnostic' }), ['laravel']);
  assert.deepEqual(stacksOf({ family: 'php-core', scope: 'language-agnostic' }), ['laravel', 'symfony', 'php']);
  for (const family of ['symfony-di', 'symfony-testing']) {
    assert.deepEqual(stacksOf({ family, scope: 'symfony' }), ['symfony'], family);
    assert.deepEqual(stacksOf({ family, scope: 'laravel' }), [], family);
  }

  const tooling = loadCatalog(repoRoot).all.filter(({ entry: e }) => e.family === 'tooling');
  assert.equal(tooling.length, 12);
  for (const { id, entry: e } of tooling) assert.deepEqual(stacksOf(e), ['nextjs'], id);

  const verifiedCheck = [{ tool: 'PHPArkitect', coverage: 'c', status: 'verified' }];
  const entries = [
    entry('T-001', 'PHPArkitect', { family: 'tooling', scope: 'language-agnostic', checks: verifiedCheck }),
    entry('P-001', 'PHPArkitect', { scope: 'php-core', checks: verifiedCheck }),
  ];
  const rule = (id) => ({ rules: [{ ...ANY_FINAL, that: [{ HaveNameMatching: [`*${id}`] }] }] });
  const root = makeRoot(t, entries, { entries: { 'T-001': rule('T-001'), 'P-001': rule('P-001') } });
  const params = path.join(root, 'params.json');
  writeFileSync(params, '{}');
  for (const stack of ['laravel', 'symfony', 'php']) {
    const out = path.join(root, `${stack}.php`);
    assert.equal(cli('phparkitect', '--stack', stack, '--params', params, '--out', out, '--root', root).code, 0);
    const text = readFileSync(out, 'utf8');
    assert.ok(text.includes('// P-001') && !text.includes('T-001'), `${stack}: ${text}`);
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

// ---- PHPStan and Deptrac ------------------------------------------------------------------

const withTool = (tool, status = 'verified') => [{ tool, coverage: 'c', status }];
const STAN_PARAMS = { params: { entity_namespaces: 'Entities.', modules: 'Modules.', cross_module_allowed: 'Allowed.', admin: 'Admin.' }, entries: {} };

const STAN_ENTRIES = [
  entry('X-001', 'PHPStan', { rule: 'Use `config()`, never `getenv()`; keep 100% of it.', scope: 'symfony', checks: withTool('PHPStan') }),
  entry('X-002', 'PHPStan', { rule: 'No flush in handlers.', scope: 'symfony', checks: withTool('PHPStan') }),
  entry('X-003', 'PHPStan', { rule: 'Type the arrays.', scope: 'php-core', checks: withTool('PHPStan') }),
  entry('X-004', 'PHPStan', { rule: 'Same as one.', scope: 'symfony', checks: withTool('PHPStan') }),
  entry('X-005', 'PHPStan', { rule: 'Draft.', scope: 'symfony', checks: withTool('PHPStan', 'draft') }),
];

const STAN_SPEC = {
  entries: {
    'X-001': {
      disallowed: {
        disallowedFunctionCalls: [{ function: 'getenv()', allowInInstanceOf: ['Framework\\*'] }],
        disallowedSuperglobals: [{ superglobal: ['$_ENV', '$_SERVER'] }],
      },
    },
    'X-002': {
      disallowed: {
        disallowedMethodCalls: [{ method: ['Doctrine\\ORM\\EntityManagerInterface::flush()'], disallowInInstanceOf: ['*Handler', '{entity_namespaces}'] }],
        disallowedClasses: [{ class: 'Symfony\\Component\\HttpFoundation\\Response', allowExceptParamsInAllowed: [{ position: 1, name: 'status', value: 403 }] }],
      },
    },
    'X-003': { level: 6, identifiers: ['missingType.iterableValue'] },
    'X-004': { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()', allowInInstanceOf: ['Framework\\*'] }] } },
    'X-005': { disallowed: { disallowedFunctionCalls: [{ function: 'eval()' }] }, draft: 'Silent.' },
  },
};

const NEON = `# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.
# Include it from phpstan.neon, after vendor/spaze/phpstan-disallowed-calls/extension.neon.
# X-003 need PHPStan level 6 or higher. Set the level in your phpstan.neon.
# X-003: level 6, identifiers missingType.iterableValue
parameters:
    disallowedFunctionCalls:
        # X-001, X-004
        -
            function: 'getenv()'
            allowInInstanceOf:
                - 'Framework\\*'
            message: 'X-001: Use config(), never getenv(); keep 100%% of it. X-004: Same as one.'
            errorIdentifier: 'kanon.X001.1'
    disallowedSuperglobals:
        # X-001
        -
            superglobal:
                - '$_ENV'
                - '$_SERVER'
            message: 'X-001: Use config(), never getenv(); keep 100%% of it.'
            errorIdentifier: 'kanon.X001.2'
    disallowedMethodCalls:
        # X-002
        -
            method:
                - 'Doctrine\\ORM\\EntityManagerInterface::flush()'
            disallowInInstanceOf:
                - '*Handler'
                - 'Billing\\*\\Invoice'
            message: 'X-002: No flush in handlers.'
            errorIdentifier: 'kanon.X002.1'
    disallowedClasses:
        # X-002
        -
            class: 'Symfony\\Component\\HttpFoundation\\Response'
            allowExceptParamsInAllowed:
                -
                    position: 1
                    name: 'status'
                    value: 403
            message: 'X-002: No flush in handlers.'
            errorIdentifier: 'kanon.X002.2'
`;

test('neon render: items with their tags and messages, a param, a level and a merged duplicate (golden)', (t) => {
  const root = makeRoot(t, STAN_ENTRIES, STAN_PARAMS, { phpstan: STAN_SPEC });
  const { neon, items, checks, skipped } = compileStan(loadCatalog(root), loadSpecs(root).phpstan, { entity_namespaces: ['Billing\\*\\Invoice'] }, 'symfony');
  assert.deepEqual(skipped, []);
  assert.equal(items, 5);
  assert.equal(checks, 4);
  assert.equal(neon, NEON);
  assert.doesNotMatch(neon, /X-005|eval/);
});

test('neon render: a core check sets no level, and the note names the level the project needs', (t) => {
  const root = makeRoot(t, STAN_ENTRIES, STAN_PARAMS, { phpstan: STAN_SPEC });
  const { neon, levelNote } = compileStan(loadCatalog(root), loadSpecs(root).phpstan, {}, 'laravel');
  assert.doesNotMatch(neon, /^\s*level:/m);
  assert.equal(levelNote, 'note: X-003 need PHPStan level 6 or higher. Set it in your phpstan.neon.');
  assert.doesNotMatch(neon, /disallowed[A-Z]/);
});

test('yaml render: per layers with shared and allow (golden)', () => {
  const model = expandLayers(
    { per: 'modules', shared: ['Framework'], allow: '{cross_module_allowed}' },
    { modules: ['Billing', 'Orders'], cross_module_allowed: ['Orders\\PlaceOrder\\OrderPlaced'] },
  );
  const yaml = renderDeptrac([{ ids: ['ISO-001', 'ISO-005'], ...model }]);
  assert.equal(yaml, `# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.
deptrac:
  analyser:
    types: [class, function, use]
  layers:
    # ISO-001, ISO-005
    - name: 'Billing'
      collectors:
        - type: classLike
          value: '^Billing(\\\\.*)?$'
    # ISO-001, ISO-005
    - name: 'Orders'
      collectors:
        - type: bool
          must:
            - type: classLike
              value: '^Orders(\\\\.*)?$'
          must_not:
            - type: classLike
              value: '^Orders\\\\PlaceOrder\\\\OrderPlaced$'
    # ISO-001, ISO-005
    - name: 'Orders (allowed)'
      collectors:
        - type: classLike
          value: '^Orders\\\\PlaceOrder\\\\OrderPlaced$'
    # ISO-001, ISO-005
    - name: 'Framework'
      collectors:
        - type: classLike
          value: '^Framework(\\\\.*)?$'
  ruleset:
    'Billing':
      - 'Framework'
      - 'Orders (allowed)'
    'Orders':
      - 'Framework'
      - 'Orders (allowed)'
    'Orders (allowed)':
      - 'Orders'
      - 'Framework'
    'Framework':
      - 'Billing'
      - 'Orders'
      - 'Orders (allowed)'
`);
  assert.equal(classRegex('*ListUsersController'), '^.*ListUsersController$');
  assert.equal(classRegex('\\Admin\\*'), '^Admin\\\\.*$');
});

test('yaml render: a from and to pair makes one forbidden direction', () => {
  const model = expandLayers({ from: '{admin}', to: ['*Role'] }, { admin: ['Admin'] });
  assert.deepEqual(model.rules, { From: [], To: ['From'] });
  assert.deepEqual(model.layers.map((l) => [l.name, l.include]), [['From', ['^Admin(\\\\.*)?$']], ['To', ['^.*Role$']]]);
  assert.deepEqual(expandLayers({ from: '{admin}', to: ['*Role'] }, {}).missing, ['admin']);
});

test('yaml render: two from and to entries keep their own layers and ruleset (golden)', () => {
  const auth = expandLayers({ from: '{admin}', to: ['Web\\Auth\\CustomerRole'] }, { admin: ['Admin'] }, 'AUTH-007');
  const int = expandLayers({ from: ['*Handler'], to: ['Stripe'] }, {}, 'INT-001');
  assert.equal(renderDeptrac([{ ids: ['AUTH-007'], ...auth }, { ids: ['INT-001'], ...int }]), `# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.
deptrac:
  analyser:
    types: [class, function, use]
  layers:
    # AUTH-007
    - name: 'AUTH-007_From'
      collectors:
        - type: classLike
          value: '^Admin(\\\\.*)?$'
    # AUTH-007
    - name: 'AUTH-007_To'
      collectors:
        - type: classLike
          value: '^Web\\\\Auth\\\\CustomerRole(\\\\.*)?$'
    # INT-001
    - name: 'INT-001_From'
      collectors:
        - type: classLike
          value: '^.*Handler$'
    # INT-001
    - name: 'INT-001_To'
      collectors:
        - type: classLike
          value: '^Stripe(\\\\.*)?$'
  ruleset:
    'AUTH-007_From':
      - 'AUTH-007_From'
      - 'INT-001_From'
      - 'INT-001_To'
    'AUTH-007_To':
      - 'AUTH-007_From'
      - 'AUTH-007_To'
      - 'INT-001_From'
      - 'INT-001_To'
    'INT-001_From':
      - 'INT-001_From'
      - 'AUTH-007_From'
      - 'AUTH-007_To'
    'INT-001_To':
      - 'INT-001_From'
      - 'INT-001_To'
      - 'AUTH-007_From'
      - 'AUTH-007_To'
`);
});

test('yaml render: two per-module entries with different allow lists keep their own excludes', () => {
  const spec = { per: 'modules', allow: '{cross_module_allowed}' };
  const one = expandLayers(spec, { modules: ['Billing', 'Orders'], cross_module_allowed: ['Orders\\PlaceOrder\\OrderPlaced'] }, 'ISO-001');
  const two = expandLayers(spec, { modules: ['Billing', 'Orders'], cross_module_allowed: ['Billing\\IssueInvoice\\OrderTotals'] }, 'SYM-101');
  const yaml = renderDeptrac([{ ids: ['ISO-001'], ...one }, { ids: ['SYM-101'], ...two }]);
  const layer = (name) => yaml.split('\n    - name: ').find((block) => block.startsWith(`'${name}'`));
  assert.match(layer('ISO-001_Orders'), /must_not:\n\s+- type: classLike\n\s+value: '\^Orders\\\\PlaceOrder\\\\OrderPlaced\$'/);
  assert.doesNotMatch(layer('ISO-001_Billing'), /must_not/);
  assert.match(layer('SYM-101_Billing'), /must_not:\n\s+- type: classLike\n\s+value: '\^Billing\\\\IssueInvoice\\\\OrderTotals\$'/);
  assert.doesNotMatch(layer('SYM-101_Orders'), /must_not/);
  assert.match(yaml, /'ISO-001_Billing':\n(?:\s+- '[^']+'\n)*?\s+- 'ISO-001_Orders \(allowed\)'/);
  assert.match(yaml, /'SYM-101_Orders':\n(?:\s+- '[^']+'\n)*?\s+- 'SYM-101_Billing \(allowed\)'/);
});

const TESTS_SPEC = { per: 'modules', shared: ['Framework'], allow: '{cross_module_allowed}', tests_allow: '{cross_module_test_allowed}' };
const TESTS_PARAMS = {
  modules: ['Billing', 'Orders'],
  cross_module_allowed: ['Orders\\PlaceOrder\\OrderPlaced', 'Billing\\IssueInvoice\\OrderTotals'],
  cross_module_test_allowed: ['Orders\\Order\\Order'],
};

test('tests_allow: absent, the layers and rules are the ones a per spec always gave', () => {
  const { tests_allow: _drop, ...without } = TESTS_SPEC;
  const model = expandLayers(without, TESTS_PARAMS);
  assert.deepEqual(model.layers.map((l) => l.name), ['Billing', 'Billing (allowed)', 'Orders', 'Orders (allowed)', 'Framework']);
  assert.deepEqual(model.rules, {
    Billing: ['Framework', 'Billing (allowed)', 'Orders (allowed)'],
    'Billing (allowed)': ['Billing', 'Framework', 'Orders (allowed)'],
    Orders: ['Framework', 'Billing (allowed)', 'Orders (allowed)'],
    'Orders (allowed)': ['Orders', 'Framework', 'Billing (allowed)'],
    Framework: ['Billing', 'Billing (allowed)', 'Orders', 'Orders (allowed)'],
  });
  assert.equal(renderDeptrac([{ ids: ['X'], ...model }]).includes('tests'), false);
});

test('tests_allow: present, each module gets tests, factories and test allowed layers with their own rules', () => {
  const model = expandLayers(TESTS_SPEC, TESTS_PARAMS);
  const layer = (name) => model.layers.find((l) => l.name === name);
  assert.deepEqual(model.layers.map((l) => l.name), [
    'Billing', 'Billing (allowed)', 'Billing tests', 'Billing factories',
    'Orders', 'Orders (allowed)', 'Orders (test allowed)', 'Orders tests', 'Orders factories',
    'Framework',
  ]);
  assert.deepEqual(layer('Orders').exclude, [
    '^Orders\\\\PlaceOrder\\\\OrderPlaced$', '^Orders\\\\Order\\\\Order$', '^Orders\\\\(.+\\\\)?Tests\\\\.*$',
  ]);
  assert.deepEqual(layer('Billing').exclude, ['^Billing\\\\IssueInvoice\\\\OrderTotals$', '^Billing\\\\(.+\\\\)?Tests\\\\.*$']);
  assert.deepEqual(layer('Orders (test allowed)'), { name: 'Orders (test allowed)', include: ['^Orders\\\\Order\\\\Order$'], exclude: [] });
  assert.deepEqual(layer('Orders tests'), { name: 'Orders tests', include: ['^Orders\\\\(.+\\\\)?Tests\\\\.*$'], exclude: ['^Orders\\\\(.+\\\\)?Tests\\\\(.+\\\\)?[^\\\\]*Factory$'] });
  assert.deepEqual(layer('Orders factories'), { name: 'Orders factories', include: ['^Orders\\\\(.+\\\\)?Tests\\\\(.+\\\\)?[^\\\\]*Factory$'], exclude: [] });
  assert.equal(model.layers.some((l) => l.name === 'Billing (test allowed)'), false);
  const rules = model.rules;
  assert.deepEqual(rules.Orders, ['Framework', 'Billing (allowed)', 'Orders (allowed)', 'Orders (test allowed)']);
  assert.deepEqual(rules.Billing, ['Framework', 'Billing (allowed)', 'Orders (allowed)']);
  assert.deepEqual(rules['Orders (test allowed)'], ['Orders', 'Framework', 'Billing (allowed)', 'Orders (allowed)']);
  assert.deepEqual(rules['Orders (allowed)'], ['Orders', 'Framework', 'Billing (allowed)', 'Orders (test allowed)']);
  assert.deepEqual(rules['Billing (allowed)'], ['Billing', 'Framework', 'Orders (allowed)']);
  for (const m of ['Billing', 'Orders']) {
    const testing = ['Framework', 'Billing (allowed)', 'Orders (allowed)', 'Billing factories', 'Orders factories', 'Orders (test allowed)', m];
    assert.deepEqual([...rules[`${m} tests`]].sort(), testing.sort());
    assert.deepEqual([...rules[`${m} factories`]].sort(), testing.sort());
    assert.equal(rules[`${m} tests`].includes(`${m} factories`), true);
    assert.equal(rules[`${m} factories`].includes(`${m} tests`), false);
  }
  for (const [name, allowed] of Object.entries(rules)) {
    if (/ (tests|factories)$/.test(name) || name === 'Framework') continue;
    assert.equal(allowed.some((other) => / (tests|factories)$/.test(other)), false, `${name} depends on a test layer`);
    assert.equal(allowed.includes('Orders (test allowed)') && !['Orders', 'Orders (allowed)', 'Orders (test allowed)'].includes(name), false, `${name} may depend on Orders (test allowed)`);
  }
  assert.deepEqual(rules.Framework.sort(), model.layers.map((l) => l.name).filter((n) => n !== 'Framework').sort());
});

test('tests_allow: a missing parameter is reported', () => {
  assert.deepEqual(expandLayers(TESTS_SPEC, { modules: ['Billing'], cross_module_allowed: [] }).missing, ['cross_module_test_allowed']);
});

const BESIDE_SPEC = { ...TESTS_SPEC, tests_beside_code: true };

test('tests_beside_code: each module gets its allowed, test allowed, tests and base layers, and only tests reach another module\'s test allowed layer', () => {
  const model = expandLayers(BESIDE_SPEC, TESTS_PARAMS);
  const layer = (name) => model.layers.find((l) => l.name === name);
  const ordersTests = ['^Orders\\\\.*(?-i:Test)$', '^Orders\\\\(.+\\\\)?Tests\\\\.*$', '^Tests\\\\(Unit\\\\)?Orders\\\\.*$'];
  const placed = '^Orders\\\\PlaceOrder\\\\OrderPlaced$';
  const orderAndFactory = ['^Orders\\\\Order\\\\Order$', '^Orders\\\\Order\\\\OrderFactory$'];
  assert.deepEqual(model.layers.map((l) => l.name).sort(), [
    'Billing', 'Billing (allowed)', 'Billing tests', 'Framework', 'Orders', 'Orders (allowed)', 'Orders (test allowed)', 'Orders tests',
  ]);
  assert.deepEqual(layer('Orders (allowed)'), { name: 'Orders (allowed)', include: [placed], exclude: [] });
  assert.deepEqual(layer('Orders (test allowed)'), { name: 'Orders (test allowed)', include: orderAndFactory, exclude: [] });
  assert.deepEqual(layer('Orders tests'), { name: 'Orders tests', include: ordersTests, exclude: [placed, ...orderAndFactory] });
  assert.deepEqual(layer('Orders'), { name: 'Orders', include: ['^Orders(\\\\.*)?$'], exclude: [placed, ...orderAndFactory, ...ordersTests] });
  const rules = Object.fromEntries(Object.entries(model.rules).map(([name, allowed]) => [name, [...allowed].sort()]));
  assert.deepEqual(rules, {
    Billing: ['Billing (allowed)', 'Billing tests', 'Framework', 'Orders (allowed)'],
    'Billing (allowed)': ['Billing', 'Billing tests', 'Framework', 'Orders (allowed)'],
    'Billing tests': ['Billing', 'Billing (allowed)', 'Framework', 'Orders (allowed)', 'Orders (test allowed)'],
    Orders: ['Billing (allowed)', 'Framework', 'Orders (allowed)', 'Orders (test allowed)', 'Orders tests'],
    'Orders (allowed)': ['Billing (allowed)', 'Framework', 'Orders', 'Orders (test allowed)', 'Orders tests'],
    'Orders (test allowed)': ['Billing (allowed)', 'Framework', 'Orders', 'Orders (allowed)', 'Orders tests'],
    'Orders tests': ['Billing (allowed)', 'Framework', 'Orders', 'Orders (allowed)', 'Orders (test allowed)'],
    Framework: ['Billing', 'Billing (allowed)', 'Billing tests', 'Orders', 'Orders (allowed)', 'Orders (test allowed)', 'Orders tests'],
  });
});

test('tests_beside_code: a class in both lists is in the allowed layer only, and its factory stays allowed in tests', () => {
  const model = expandLayers(BESIDE_SPEC, { modules: ['\\App\\Orders'], cross_module_allowed: ['App\\Orders\\Order\\Order'], cross_module_test_allowed: ['\\App\\Orders\\Order\\Order'] });
  const include = (name) => model.layers.find((l) => l.name === name)?.include;
  assert.deepEqual(include('\\App\\Orders (allowed)'), ['^App\\\\Orders\\\\Order\\\\Order$']);
  assert.deepEqual(include('\\App\\Orders (test allowed)'), ['^App\\\\Orders\\\\Order\\\\OrderFactory$']);
  assert.ok(include('\\App\\Orders tests').includes('^Tests\\\\(Unit\\\\)?Orders\\\\.*$'));
});

test('tests_beside_code: ISO-001 and ISO-005 are skipped without cross_module_test_allowed, and an empty list turns them on', () => {
  const compile = (params) => compileDeptrac(loadCatalog(repoRoot), loadSpecs(repoRoot).deptrac, { modules: ['Billing'], cross_module_allowed: [], ...params }, 'laravel');
  const skippedIso = (run) => run.skipped.filter((line) => /^ISO-00[15]:/.test(line));
  assert.deepEqual(skippedIso(compile({})), ['ISO-001', 'ISO-005'].map((id) => `${id}: skipped, no value for parameter "cross_module_test_allowed"`));
  const on = compile({ cross_module_test_allowed: [] });
  assert.deepEqual([skippedIso(on), on.checks], [[], 2]);
});

test('spec check: tests_beside_code is true, in a per spec that has tests_allow', (t) => {
  const entries = [entry('D-001', 'Deptrac')];
  const shared = { params: { modules: 'Modules.' }, entries: {} };
  const problems = (layers) => {
    const deptrac = { entries: { 'D-001': { layers, proof_params: { modules: ['A'] } } } };
    return checkAll({ shared, phpstan: { entries: {} }, deptrac }, loadCatalog(makeRoot(t, entries, shared, { deptrac })));
  };
  assert.deepEqual(problems({ per: 'modules', tests_allow: [], tests_beside_code: true }), []);
  assert.deepEqual(problems({ per: 'modules', tests_allow: [], tests_beside_code: false }), ['D-001: layers.tests_beside_code must be true']);
  assert.deepEqual(problems({ per: 'modules', tests_beside_code: true }), ['D-001: layers.tests_beside_code needs "tests_allow"']);
  assert.deepEqual(problems({ from: ['A'], to: ['B'], tests_beside_code: true }), ['D-001: layers.tests_beside_code belongs to a "per" spec']);
});

const DEPTRAC_MISSING = existsSync(deptracBin()) ? false : 'Deptrac is not installed (run composer install --working-dir=kanon/kanon-compile), so the real-run proofs are skipped';

const BASE_SOURCES = {
  'Orders/Order/Order.php': 'namespace Orders\\Order;\n\nfinal class Order\n{\n}',
  'Orders/Order/Tests/OrderFactory.php': 'namespace Orders\\Order\\Tests;\n\nuse Orders\\Order\\Order;\n\nfinal class OrderFactory\n{\n    public static function new(): self { return new self(); }\n\n    public function create(): Order { return new Order(); }\n}',
  'Orders/Order/Tests/OrderTestHelper.php': 'namespace Orders\\Order\\Tests;\n\nfinal class OrderTestHelper\n{\n}',
  'Orders/PlaceOrder/PlaceOrderCommandHandler.php': 'namespace Orders\\PlaceOrder;\n\nfinal class PlaceOrderCommandHandler\n{\n}',
  'Orders/PlaceOrder/OrderPlaced.php': 'namespace Orders\\PlaceOrder;\n\nfinal class OrderPlaced\n{\n}',
};

// The violations Deptrac reports for BASE_SOURCES plus one extra file, keyed by path inside src/.
function deptracViolations(spec, extra, { id } = {}) {
  const model = expandLayers(spec, TESTS_PARAMS, id);
  const yaml = renderDeptrac([{ ids: ['SYM-101'], ...model }], { paths: ['./src'] });
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-test-layers-'));
  try {
    for (const [name, body] of Object.entries({ ...BASE_SOURCES, ...extra })) {
      mkdirSync(path.join(dir, 'src', path.dirname(name)), { recursive: true });
      writeFileSync(path.join(dir, 'src', name), `<?php\n\n${body}\n`);
    }
    writeFileSync(path.join(dir, 'deptrac.yaml'), yaml);
    const report = parseDeptrac(runDeptrac(path.join(dir, 'deptrac.yaml')));
    assert.equal(report.crashed, undefined, report.crashed);
    assert.equal(report.parsed, true);
    return Object.fromEntries(Object.entries(report.files).map(([file, count]) => [path.relative(path.join(realpathSync(dir), 'src'), file), count]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const billing = (file, body) => ({ [`Billing/IssueInvoice/${file}`]: `namespace Billing\\IssueInvoice${file.startsWith('Tests/') ? '\\Tests' : ''};\n\n${body}` });

test('tests_allow, real Deptrac: a Billing test may import Orders\\Order\\Tests\\OrderFactory and the listed Orders\\Order\\Order', { skip: DEPTRAC_MISSING }, () => {
  const files = deptracViolations(TESTS_SPEC, billing('Tests/IssueInvoiceTest.php', 'use Orders\\Order\\Order;\nuse Orders\\Order\\Tests\\OrderFactory;\n\nfinal class IssueInvoiceTest\n{\n    public function testIt(): void { $order = OrderFactory::new()->create(); \\assert($order instanceof Order); }\n}'));
  assert.equal(files['Billing/IssueInvoice/Tests/IssueInvoiceTest.php'] ?? 0, 0);
  assert.deepEqual(Object.values(files).filter((n) => n > 0), []);
});

test('tests_allow, real Deptrac: a Billing test importing another module\'s handler, or a non-factory class under its Tests namespace, is flagged', { skip: DEPTRAC_MISSING }, () => {
  const handler = deptracViolations(TESTS_SPEC, billing('Tests/HandlerTest.php', 'use Orders\\PlaceOrder\\PlaceOrderCommandHandler;\n\nfinal class HandlerTest\n{\n    public function testIt(): void { new PlaceOrderCommandHandler(); }\n}'));
  assert.ok(handler['Billing/IssueInvoice/Tests/HandlerTest.php'] > 0);
  const helper = deptracViolations(TESTS_SPEC, billing('Tests/HelperTest.php', 'use Orders\\Order\\Tests\\OrderTestHelper;\n\nfinal class HelperTest\n{\n    public function testIt(): void { new OrderTestHelper(); }\n}'));
  assert.ok(helper['Billing/IssueInvoice/Tests/HelperTest.php'] > 0);
});

test('tests_allow, real Deptrac: a production Billing class importing the factory, or the listed entity, is flagged', { skip: DEPTRAC_MISSING }, () => {
  const factory = deptracViolations(TESTS_SPEC, billing('IssueInvoiceHandler.php', 'use Orders\\Order\\Tests\\OrderFactory;\n\nfinal class IssueInvoiceHandler\n{\n    public function __invoke(): void { OrderFactory::new(); }\n}'));
  assert.ok(factory['Billing/IssueInvoice/IssueInvoiceHandler.php'] > 0);
  const entity = deptracViolations(TESTS_SPEC, billing('IssueInvoiceHandler.php', 'use Orders\\Order\\Order;\n\nfinal class IssueInvoiceHandler\n{\n    public function __invoke(Order $order): void { }\n}'));
  assert.ok(entity['Billing/IssueInvoice/IssueInvoiceHandler.php'] > 0);
});

test('tests_allow, real Deptrac: the listed entity may use its own module\'s published event and handler', { skip: DEPTRAC_MISSING }, () => {
  const files = deptracViolations(TESTS_SPEC, {
    'Orders/Order/Order.php': 'namespace Orders\\Order;\n\nuse Orders\\PlaceOrder\\OrderPlaced;\nuse Orders\\PlaceOrder\\PlaceOrderCommandHandler;\n\nfinal class Order\n{\n    public function placed(): OrderPlaced { new PlaceOrderCommandHandler(); return new OrderPlaced(); }\n}',
  });
  assert.deepEqual(Object.values(files).filter((n) => n > 0), []);
});

test('tests_allow, real Deptrac: a published event may import its own module\'s listed entity', { skip: DEPTRAC_MISSING }, () => {
  const files = deptracViolations(TESTS_SPEC, {
    'Orders/PlaceOrder/OrderPlaced.php': 'namespace Orders\\PlaceOrder;\n\nuse Orders\\Order\\Order;\n\nfinal class OrderPlaced\n{\n    public function order(): Order { return new Order(); }\n}',
  });
  assert.deepEqual(Object.values(files).filter((n) => n > 0), []);
});

test('tests_allow, real Deptrac: the base Orders classes, the published event and the factory itself stay clean', { skip: DEPTRAC_MISSING }, () => {
  const files = deptracViolations(TESTS_SPEC, billing('IssueInvoiceHandler.php', 'use Orders\\PlaceOrder\\OrderPlaced;\n\nfinal class IssueInvoiceHandler\n{\n    public function __invoke(OrderPlaced $e): void { }\n}'));
  assert.deepEqual(Object.values(files).filter((n) => n > 0), []);
});

test('tests_allow, real Deptrac: without tests_allow the same test is flagged (the key is what opens the door)', { skip: DEPTRAC_MISSING }, () => {
  const { tests_allow: _drop, ...without } = TESTS_SPEC;
  const files = deptracViolations(without, billing('Tests/IssueInvoiceTest.php', 'use Orders\\Order\\Tests\\OrderFactory;\n\nfinal class IssueInvoiceTest\n{\n    public function testIt(): void { OrderFactory::new(); }\n}'));
  assert.ok(files['Billing/IssueInvoice/Tests/IssueInvoiceTest.php'] > 0);
});

// The `tests_beside_code` fixture: one class per file, named without the prefix that `App\Billing` and `App\Orders` add.
const LAYER_LISTS = {
  cross_module_allowed: ['Orders\\PlaceOrder\\OrderPlaced', 'Orders\\Shipping\\Shipment', 'Orders\\Shipping\\LabelFactory', 'Orders\\Shipping\\AddressTest'],
  cross_module_test_allowed: ['Orders\\Order\\Order', 'Orders\\Shipping\\Shipment', 'Tests\\Orders\\ParcelBuilder'],
};
const TEST_FOLDERS = ['Billing\\ExpireInvoice', 'Billing\\ExpireInvoice\\Tests', 'Tests\\Billing\\ExpireInvoice', 'Tests\\Unit\\Billing\\ExpireInvoice'];
const CLEAN_TESTS = {
  SeedsAnOrderTest: ['Orders\\Order\\Order', 'Orders\\Order\\OrderFactory'],
  SeedsAParcelTest: ['Tests\\Orders\\ParcelBuilder'],
  HandlesTheEventTest: ['Orders\\PlaceOrder\\OrderPlaced'],
  UsesItsOwnModuleTest: ['Billing\\ExpireInvoice\\ExpireInvoiceCommand'],
};
const REPORTED_TESTS = {
  ImportsAHandlerTest: ['Orders\\PlaceOrder\\PlaceOrderCommandHandler'],
  ImportsAServiceTest: ['Orders\\Pricing\\PriceCalculator'],
  ImportsAnEnumTest: ['Orders\\Order\\OrderStatus'],
  ImportsAnUnlistedModelTest: ['Orders\\Refund\\Refund'],
  ImportsAnUnlistedModelsFactoryTest: ['Orders\\Refund\\RefundFactory'],
  ImportsAServiceNamedFactoryTest: ['Orders\\Payments\\GatewayFactory'],
  ImportsASliceTestTest: ['Orders\\PlaceOrder\\PlaceOrderTest'],
  ImportsARootTestTest: ['Tests\\Orders\\PlaceOrder\\PlaceOrderTest'],
};
const inTestFolders = (classes) => Object.fromEntries(TEST_FOLDERS.flatMap((folder) => Object.entries(classes).map(([name, imports]) => [`${folder}\\${name}`, imports])));
const CLEAN_CLASSES = {
  ...inTestFolders(CLEAN_TESTS),
  'Billing\\Credit\\CreditTest': [], // production code, named for a credit test
  'Billing\\Credit\\CreditCheck': ['Billing\\Credit\\CreditTest'],
  'Billing\\ExpireInvoice\\ExpireInvoiceCommand': ['Orders\\Shipping\\Shipment', 'Orders\\Shipping\\LabelFactory', 'Orders\\Shipping\\AddressTest'],
  'Billing\\ExpireInvoice\\Tests\\OverdueOrder': ['Orders\\Order\\OrderFactory'],
  'Orders\\Order\\OrderStatus': [],
  'Orders\\Payments\\GatewayFactory': [],
  'Orders\\PlaceOrder\\OrderPlaced': [],
  'Orders\\PlaceOrder\\PlaceOrderCommandHandler': ['Orders\\Order\\Order', 'Orders\\PlaceOrder\\OrderPlaced'],
  'Orders\\PlaceOrder\\PlaceOrderTest': ['Orders\\Order\\OrderFactory', 'Orders\\PlaceOrder\\PlaceOrderCommandHandler'],
  'Orders\\Pricing\\PriceCalculator': [],
  'Orders\\Refund\\Refund': [],
  'Orders\\Refund\\RefundFactory': ['Orders\\Refund\\Refund'],
  'Orders\\Shipping\\Shipment': [],
  'Orders\\Shipping\\LabelFactory': [],
  'Orders\\Shipping\\AddressTest': [],
  'Tests\\Billing\\OverdueOrder': ['Orders\\Order\\OrderFactory'],
  'Tests\\Feature\\PlacedOrderIsBilledTest': ['Billing\\ExpireInvoice\\ExpireInvoiceCommandHandler', 'Orders\\PlaceOrder\\PlaceOrderCommandHandler'],
  'Tests\\Orders\\ParcelBuilder': [],
  'Tests\\Orders\\PlaceOrder\\PlaceOrderTest': ['Orders\\PlaceOrder\\PlaceOrderCommandHandler'],
};
const REPORTED_CLASSES = {
  ...inTestFolders(REPORTED_TESTS),
  'Billing\\ExpireInvoice\\ExpireInvoiceCommandHandler': ['Orders\\Order\\OrderFactory'],
  'Billing\\ExpireInvoice\\InvoiceReminder': ['Orders\\Order\\Order'],
  'Billing\\ExpireInvoice\\InvoiceReport': ['Orders\\PlaceOrder\\PlaceOrderTest'],
  'Billing\\ExpireInvoice\\OverdueOrder': ['Orders\\Order\\OrderFactory'], // a test helper without the suffix
  'Billing\\Prizes\\Contest': ['Orders\\Order\\Order'],
  'Billing\\Prizes\\Latest': ['Orders\\Order\\Order'],
};
const LARAVEL_CLASSES = {
  'Orders\\Order\\Order': (ns) => `use ${ns}Orders\\Order\\OrderFactory;\nuse Illuminate\\Database\\Eloquent\\Attributes\\UseFactory;\nuse Illuminate\\Database\\Eloquent\\Model;\n\n#[UseFactory(OrderFactory::class)]\nfinal class Order extends Model\n{\n}`,
  'Orders\\Order\\OrderFactory': (ns) => `use ${ns}Orders\\Order\\Order;\nuse Illuminate\\Database\\Eloquent\\Factories\\Factory;\n\nfinal class OrderFactory extends Factory\n{\n    protected $model = Order::class;\n\n    public function createOne($attributes = []): Order { return parent::createOne($attributes); }\n}`,
  'Tests\\TestCase': () => 'abstract class TestCase extends \\PHPUnit\\Framework\\TestCase\n{\n}',
  ...Object.fromEntries(TEST_FOLDERS.map((folder) => [`${folder}\\ExtendsTheTestCaseTest`, (ns) => `use ${ns}Orders\\Order\\OrderFactory;\nuse Tests\\TestCase;\n\nfinal class ExtendsTheTestCaseTest extends TestCase\n{\n    public function test_it(): void { OrderFactory::new()->createOne(); }\n}`])),
};

const phpFileOf = (name) => `${name.startsWith('Tests\\') ? name.replace('Tests', 'tests') : `src\\${name}`}.php`.replaceAll('\\', '/');
const prefixed = (ns, name) => (name.startsWith('Tests\\') ? name : `${ns}${name}`);

function besideCodeSources(ns) {
  const body = (name, imports) => {
    const params = imports.map((other, i) => `${other.split('\\').pop()} $a${i}`).join(', ');
    return `${imports.map((other) => `use ${prefixed(ns, other)};\n`).join('')}\nfinal class ${name.split('\\').pop()}\n{\n    public function uses(${params}): void { }\n}`;
  };
  const bodies = {
    ...Object.fromEntries(Object.entries({ ...CLEAN_CLASSES, ...REPORTED_CLASSES }).map(([name, imports]) => [name, body(name, imports)])),
    ...Object.fromEntries(Object.entries(LARAVEL_CLASSES).map(([name, render]) => [name, render(ns)])),
  };
  return Object.entries(bodies).map(([name, text]) => [phpFileOf(name), `<?php\n\nnamespace ${prefixed(ns, name).replace(/\\[^\\]+$/, '')};\n\n${text}\n`]);
}

// The files with a violation, for a compiled config imported from a project's deptrac.yaml.
function deptracReportedFiles(yaml, sources) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-test-layers-'));
  try {
    for (const [name, code] of sources) {
      mkdirSync(path.join(dir, path.dirname(name)), { recursive: true });
      writeFileSync(path.join(dir, name), code);
    }
    writeFileSync(path.join(dir, 'kanon-deptrac.yaml'), yaml);
    writeFileSync(path.join(dir, 'deptrac.yaml'), 'imports: [kanon-deptrac.yaml]\ndeptrac:\n  paths: [./src, ./tests]\n');
    const report = parseDeptrac(runDeptrac(path.join(dir, 'deptrac.yaml')));
    assert.equal(report.crashed, undefined, report.crashed);
    assert.equal(report.parsed, true);
    return Object.entries(report.files).filter(([, count]) => count > 0).map(([file]) => path.relative(realpathSync(dir), file)).sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const ns of ['', 'App\\']) {
  const params = {
    modules: [`${ns}Billing`, `${ns}Orders`],
    applications: ['Admin', 'Web'],
    admin_namespaces: ['Admin'],
    customer_role_enum_namespaces: ['Web\\Auth\\CustomerRole'],
    handler_class_names: ['*Handler', '*Job'],
    vendor_sdk_namespaces: ['Stripe'],
    ...Object.fromEntries(Object.entries(LAYER_LISTS).map(([name, classes]) => [name, classes.map((c) => prefixed(ns, c))])),
  };
  const alone = (id) => renderDeptrac([{ ids: [id], ...expandLayers(loadSpecs(repoRoot).deptrac.entries[id].layers, params, id) }]);
  const configs = {
    'ISO-001 alone': () => alone('ISO-001'),
    'ISO-005 alone': () => alone('ISO-005'),
    'every Laravel Deptrac check': () => {
      const compiled = compileDeptrac(loadCatalog(repoRoot), loadSpecs(repoRoot).deptrac, params, 'laravel');
      assert.deepEqual(compiled.skipped, []);
      return compiled.yaml;
    },
  };
  for (const [name, config] of Object.entries(configs)) {
    test(`tests_beside_code, real Deptrac: modules ${params.modules.join(' and ')}, ${name}: a test may import the listed model and its factory, and every other banned import is reported`, { skip: DEPTRAC_MISSING }, () => {
      assert.deepEqual(deptracReportedFiles(config(), besideCodeSources(ns)), Object.keys(REPORTED_CLASSES).map(phpFileOf).sort());
    });
  }
}

const ARKITECT_MISSING = existsSync(path.join(here, '..', 'vendor', 'bin', 'phparkitect')) ? false : 'PHPArkitect is not installed (run composer install --working-dir=kanon/kanon-compile), so the real-run proofs are skipped';

// The classes that real PHPArkitect flags with an entry's own spec and proof_params. `classes` maps a class to its constructor dependencies.
function arkitectFlagged(id, classes) {
  const entrySpec = loadSpec(repoRoot).entries[id];
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-test-arkitect-'));
  try {
    mkdirSync(path.join(dir, 'src'));
    Object.entries(classes).forEach(([fqcn, dependencies], i) => {
      const at = fqcn.lastIndexOf('\\');
      const params = dependencies.map((name, n) => `private \\${name} $d${n}`).join(', ');
      writeFileSync(path.join(dir, 'src', `C${i}.php`), `<?php\n\nnamespace ${fqcn.slice(0, at)};\n\nfinal readonly class ${fqcn.slice(at + 1)}\n{\n    public function __construct(${params}) {}\n}\n`);
    });
    const config = path.join(dir, 'config.php');
    writeFileSync(config, renderProofConfig({ rules: expandEntry(entrySpec, entrySpec.proof_params ?? {}).rules, because: id }));
    const run = runPhparkitect(config);
    const parsed = parseRun(run);
    assert.equal(parsed.crashed, undefined, parsed.crashed);
    assert.equal(parsed.parsed, true);
    assert.equal(parsed.census, Object.keys(classes).length, 'every class was analysed');
    return Object.entries(JSON.parse(run.stdout).details).filter(([, list]) => list.some(({ error }) => / \[rule \d+\]$/.test(error))).map(([fqcn]) => fqcn).sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Two sound checks, one whose catalog status is stale, one whose good example trips its own rule, and one that is sound
// alone but trips on that good example, because both are in the Symfony stack.
const parallelRoot = (t) => {
  const final = { bad: 'namespace App;\n\nclass BadOne {}', good: 'namespace App;\n\nfinal class GoodOne {}' };
  const verified = { checks: [{ tool: 'PHPArkitect', coverage: 'c', status: 'verified' }] };
  return makeRoot(t, [
    entry('X-001', 'PHPArkitect', { ...verified, examples: final }),
    entry('X-002', 'PHPArkitect', { examples: final }),
    entry('X-003', 'PHPArkitect', { ...verified, scope: 'symfony', examples: { ...final, good: final.bad } }),
    entry('X-004', 'PHPArkitect', { ...verified, examples: final }),
    entry('X-005', 'PHPArkitect', { ...verified, scope: 'symfony', examples: final }),
  ], { entries: Object.fromEntries(['X-001', 'X-002', 'X-003', 'X-004', 'X-005'].map((id) => [id, { rules: [ANY_FINAL] }])) });
};

test('prove command, real PHPArkitect: the workers report a stale status, a good example that trips and a conflict with another entry, in catalog order, as prove does', { skip: ARKITECT_MISSING }, async (t) => {
  const root = parallelRoot(t);
  const run = cli('prove', '--root', root);
  assert.equal(run.code, 1, run.out + run.err);
  assert.deepEqual(run.out.trimEnd().split('\n'), [
    'X-002: catalog status is "draft" but the proof says "verified"',
    'X-003: catalog status is "verified" but the proof says "draft" (The good example trips the rules (1 violation(s)).)',
    'X-005: catalog status is "verified" but the proof says "draft" (The rules trip on the good example of X-003.)',
  ]);
  const inOneThread = prove(root, {});
  for (const workers of [1, 3]) assert.deepEqual(await proveInParallel(root, {}, { workers }), inOneThread);
});

test('prove: a worker that throws or ends early fails the proof, and the other workers finish their check first', { skip: ARKITECT_MISSING }, async (t) => {
  const root = parallelRoot(t);
  const file = path.join(root, 'worker.mjs');
  const done = path.join(root, 'done');
  for (const [failure, message] of [["throw new Error('boom')", /^boom$/], ['process.exit(0)', /^a proof worker ended early \(exit 0\)$/]]) {
    writeFileSync(file, `import { writeFileSync } from 'node:fs';
import { parentPort } from 'node:worker_threads';
parentPort.on('message', ({ key }) => {
  if (key === 'PHPArkitect X-001') { ${failure}; }
  setTimeout(() => { writeFileSync(${JSON.stringify(done)}, key); parentPort.postMessage({ key, result: { proven: true } }); }, 300);
});
`);
    await assert.rejects(proveInParallel(root, {}, { workers: 2, workerFile: file }), { message });
    assert.equal(readFileSync(done, 'utf8'), 'PHPArkitect X-002');
    rmSync(done);
  }
});

test('prove: a worker that never answers fails the proof with the name of its check', { skip: ARKITECT_MISSING }, async (t) => {
  const root = parallelRoot(t);
  const file = path.join(root, 'worker.mjs');
  writeFileSync(file, `import { parentPort } from 'node:worker_threads';
parentPort.on('message', ({ key }) => {
  if (key === 'PHPArkitect X-003') for (;;);
  parentPort.postMessage({ key, result: { proven: true } });
});
`);
  await assert.rejects(proveInParallel(root, {}, { workers: 2, workerFile: file, answerWithin: 5000 }), {
    message: 'PHPArkitect X-003: the proof worker gave no answer in 5 s',
  });
});

// A tool that runs until it is stopped and keeps making a folder in its temporary folder, as PHPStan does with its cache.
const ENDLESS = '#!/bin/sh\n[ "$1" = "-l" ] && exit 0\necho $$ >> "$PIDS"\nwhile :; do mkdir -p "$TMPDIR/late/folder"; sleep 0.05; done\n';
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (what, holds) => {
  for (const end = Date.now() + 20_000; !holds();) {
    assert.ok(Date.now() < end, what);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

test('prove command: a signal ends it at once, with its tools, and leaves nothing in the temporary folder', { skip: ARKITECT_MISSING }, async (t) => {
  const lint = entry('X-001', 'Oxlint', { scope: 'nextjs', examples: { bad: 'export const a = 1;', good: 'export const a = 1;' } });
  const roots = {
    php: parallelRoot(t), // the workers wait for PHPArkitect
    npm: makeRoot(t, [lint], { entries: {} }, { oxlint: { packages: {}, entries: { 'X-001': { rules: { 'no-var': 'error' } } } } }), // the main thread waits for the install
  };
  for (const [tool, to, signal] of [['php', 'process', 'SIGTERM'], ['php', 'group', 'SIGTERM'], ['npm', 'process', 'SIGTERM'], ['npm', 'group', 'SIGINT'], ['npm', 'process', 'SIGHUP'], ['php', 'process', 'SIGKILL']]) {
    const what = `${signal} to the ${to} while ${tool} runs`;
    const bin = path.join(roots[tool], 'bin');
    const temp = mkdtempSync(path.join(roots[tool], 'tmp-'));
    const pids = path.join(temp, '..', `${path.basename(temp)}.pids`);
    mkdirSync(bin, { recursive: true });
    writeFileSync(path.join(bin, tool), ENDLESS);
    chmodSync(path.join(bin, tool), 0o755);
    const run = spawn(process.execPath, [script, 'prove', '--root', roots[tool]], {
      detached: true, stdio: 'ignore', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TMPDIR: temp, PIDS: pids },
    });
    const ended = new Promise((resolve) => run.on('exit', (code, by) => resolve(by ?? code)));
    try {
      await until(`${what}: the tool starts`, () => existsSync(pids));
      const started = Date.now();
      process.kill(to === 'group' ? -run.pid : run.pid, signal);
      assert.equal(await ended, signal, what);
      assert.ok(Date.now() - started < 5000, `${what}: took ${Date.now() - started} ms`);
      const tools = readFileSync(pids, 'utf8').trim().split('\n').map(Number);
      await until(`${what}: the tools end`, () => !tools.some(alive));
      if (signal !== 'SIGKILL') assert.deepEqual(readdirSync(temp), [], what); // nothing can clean up after SIGKILL
    } finally {
      for (const pid of [run.pid, ...(existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : [])]) if (alive(pid)) process.kill(pid, 'SIGKILL');
    }
  }
});

test('prove command: a proof that something else kills fails, and leaves nothing in the temporary folder', (t) => {
  const root = makeRoot(t, [entry('X-001', 'Oxlint', { scope: 'nextjs', examples: { bad: 'export const a = 1;', good: 'export const a = 1;' } })], { entries: {} }, { oxlint: { packages: {}, entries: { 'X-001': { rules: { 'no-var': 'error' } } } } });
  const bin = path.join(root, 'bin');
  const temp = mkdtempSync(path.join(root, 'tmp-'));
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\nkill -9 $PPID\n'); // its parent is the process that proves
  chmodSync(path.join(bin, 'npm'), 0o755);
  const run = spawnSync(process.execPath, [script, 'prove', '--root', root], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TMPDIR: temp } });
  assert.deepEqual([run.status, run.signal, run.stdout, readdirSync(temp)], [137, null, '', []], run.stderr);
});

test('prove: a check that comes back without a result is an error, not a draft', { skip: ARKITECT_MISSING }, async (t) => {
  const root = parallelRoot(t);
  const file = path.join(root, 'worker.mjs');
  writeFileSync(file, "import { parentPort } from 'node:worker_threads';\nparentPort.on('message', ({ key }) => parentPort.postMessage({ key, result: key.endsWith('X-002') ? undefined : { proven: true } }));\n");
  await assert.rejects(proveInParallel(root, {}, { workers: 2, workerFile: file }), { message: 'no proof result for PHPArkitect X-002' });
});

test('SYM-101, real PHPArkitect: only a module\'s tests may import another module\'s factory and the listed entity, and nothing else', { skip: ARKITECT_MISSING }, () => {
  assert.deepEqual(arkitectFlagged('SYM-101', {
    'Billing\\IssueInvoice\\Tests\\IssueInvoiceTest': ['Orders\\Order\\Tests\\OrderFactory', 'Orders\\Order\\Order'],
    'Billing\\IssueInvoice\\Tests\\HandlerTest': ['Orders\\PlaceOrder\\PlaceOrderCommandHandler'],
    'Billing\\IssueInvoice\\UsesEntity': ['Orders\\Order\\Order'],
    'Billing\\IssueInvoice\\UsesEvent': ['Orders\\PlaceOrder\\OrderPlaced'],
    'Billing\\IssueInvoice\\UsesFactory': ['Orders\\Order\\Tests\\OrderFactory'],
  }), ['Billing\\IssueInvoice\\Tests\\HandlerTest', 'Billing\\IssueInvoice\\UsesEntity', 'Billing\\IssueInvoice\\UsesFactory']);
});

test('SYM-103, real PHPArkitect: a module\'s test may use another module\'s factory and entity, a production class may not', { skip: ARKITECT_MISSING }, () => {
  assert.deepEqual(arkitectFlagged('SYM-103', {
    'Billing\\IssueInvoice\\Tests\\IssueInvoiceTest': ['Orders\\Order\\Tests\\OrderFactory', 'Orders\\Order\\Order'],
    'Billing\\IssueInvoice\\UsesEntity': ['Orders\\Order\\Order'],
    'Billing\\IssueInvoice\\UsesFactory': ['Orders\\Order\\Tests\\OrderFactory'],
  }), ['Billing\\IssueInvoice\\UsesEntity', 'Billing\\IssueInvoice\\UsesFactory']);
});

test('SYM-020, real PHPArkitect: MailerInterface is flagged in a handler and a message, not in a listener, a console command or a test class', { skip: ARKITECT_MISSING }, () => {
  const mailer = ['Symfony\\Component\\Mailer\\MailerInterface'];
  assert.deepEqual(arkitectFlagged('SYM-020', {
    'Billing\\IssueInvoice\\InvoiceIssuedMailListener': mailer,
    'Billing\\IssueInvoice\\IssueInvoiceCommand': mailer,
    'Billing\\IssueInvoice\\IssueInvoiceCommandHandler': mailer,
    'Billing\\IssueInvoice\\StockDigestConsoleCommand': mailer,
    'Billing\\IssueInvoice\\Tests\\RecordingMailer': mailer,
  }), ['Billing\\IssueInvoice\\IssueInvoiceCommand', 'Billing\\IssueInvoice\\IssueInvoiceCommandHandler']);
});

test('SYM-076, real PHPArkitect: the DBAL Connection is flagged in a handler, not in a repository, a test or a listed read-model namespace', { skip: ARKITECT_MISSING }, () => {
  const connection = ['Doctrine\\DBAL\\Connection'];
  assert.deepEqual(arkitectFlagged('SYM-076', {
    'Commerce\\CountOrderLines\\CountOrderLinesQueryHandler': connection,
    'Commerce\\CountOrderLines\\Tests\\CountOrderLinesTest': connection,
    'Commerce\\Order\\OrderRepository': connection,
    'Reporting\\Sales\\SalesByMonth': connection,
    'Tests\\Commerce\\CountOrderLinesTest': connection,
  }), ['Commerce\\CountOrderLines\\CountOrderLinesQueryHandler']);
});

test('yaml render: a layer defined twice is refused', () => {
  const model = expandLayers({ from: ['A'], to: ['B'] }, {});
  assert.throws(() => renderDeptrac([{ ids: ['X-001'], ...model }, { ids: ['X-002'], ...model }]), /"From" is defined twice/);
});

test('spec check: each PHPStan and Deptrac problem exits 1 and names the ID', (t) => {
  const entries = [entry('S-001', 'PHPStan'), entry('S-002', 'PHPStan'), entry('D-001', 'Deptrac'), entry('D-002', 'Deptrac')];
  const shared = { params: { modules: 'Modules.' }, entries: {} };
  const ban = (extra) => ({ disallowed: { disallowedFunctionCalls: [{ function: 'x()', ...extra }] } });
  const good = { phpstan: { entries: { 'S-001': ban({}), 'S-002': { draft: 'x' } } }, deptrac: { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['A'] } }, 'D-002': { draft: 'x' } } } };
  assert.deepEqual(checkAll({ shared, ...good }, loadCatalog(makeRoot(t, entries, shared, good))), []);
  const cases = [
    ['unknown section', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': { disallowed: { disallowedMagic: [{ function: 'x()' }] } } } } }, /unknown disallowed-calls section "disallowedMagic"/],
    ['no key', 'S-002', { phpstan: { entries: { 'S-001': ban({}) } } }, /no key in kanon\/kanon-compile\/phpstan\.json/],
    ['no spec and no draft', 'S-002', { phpstan: { entries: { ...good.phpstan.entries, 'S-002': {} } } }, /needs a spec or a "draft" reason/],
    ['two name keys', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ method: 'y()' }) } } }, /disallowedFunctionCalls item 1 must set only one of "function", "method"/],
    ['undeclared param', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ allowInInstanceOf: ['{nope}'] }) } } }, /undeclared parameter "nope"/],
    ['proof_params gap', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ allowInInstanceOf: ['{modules}'] }) } } }, /proof_params has no value for parameter "modules"/],
    ['narrowing context without a probe', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ disallowInMethods: ['A::b'] }) } } }, /disallowedFunctionCalls item 1 "disallowInMethods" is not supported, prove has no probe for it: use "disallowInInstanceOf"/],
    ['an alias of it', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ allowExceptInFunctions: ['a'] }) } } }, /disallowedFunctionCalls item 1 "allowExceptInFunctions" is not supported, prove has no probe for it: use "disallowInInstanceOf"/],
    ['definedIn narrows the ban without a probe', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ definedIn: ['vendor/x'] }) } } }, /S-001: disallowedFunctionCalls item 1 "definedIn" is not supported, prove has no probe for it: name what it bans in "function"/],
    ['misspelled key', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ allowInInstanceof: ['A'] }) } } }, /disallowedFunctionCalls item 1 "allowInInstanceof" is not a key the extension knows in this section/],
    ['key of another section', 'S-001', { phpstan: { entries: { ...good.phpstan.entries, 'S-001': ban({ allowInUse: true }) } } }, /disallowedFunctionCalls item 1 "allowInUse" is not a key the extension knows in this section/],
    ['an ID without the tool', 'D-001', { phpstan: { entries: { ...good.phpstan.entries, 'D-001': { draft: 'x' } } } }, /no PHPStan check/],
    ['deptrac per undeclared', 'D-001', { deptrac: { entries: { ...good.deptrac.entries, 'D-001': { layers: { per: 'apps' } } } } }, /layers\.per names undeclared parameter "apps"/],
    ['deptrac no key', 'D-002', { deptrac: { entries: { 'D-001': good.deptrac.entries['D-001'] } } }, /no key in kanon\/kanon-compile\/deptrac\.json/],
    ['deptrac from without to', 'D-001', { deptrac: { entries: { ...good.deptrac.entries, 'D-001': { layers: { from: ['A'] } } } } }, /layers needs "to"/],
  ];
  for (const [name, id, change, pattern] of cases) {
    const specs = { shared, phpstan: good.phpstan, deptrac: good.deptrac, ...change };
    const problems = checkAll(specs, loadCatalog(makeRoot(t, entries, shared, { phpstan: specs.phpstan, deptrac: specs.deptrac })));
    assert.ok(problems.some((p) => p.startsWith(`${id}:`) && pattern.test(p)), `${name}: ${problems.join(' | ')}`);
    const run = cli('check', '--root', makeRoot(t, entries, shared, { phpstan: specs.phpstan, deptrac: specs.deptrac }));
    assert.equal(run.code, 1, name);
    assert.match(run.out, new RegExp(`^${id}: `, 'm'), name);
  }
});

test('spec check: a rejected PHPStan key gives one problem line, and the keys prove can handle or that keep the ban give none', (t) => {
  const entries = [entry('S-001', 'PHPStan')];
  const shared = { params: {}, entries: {} };
  const problemsOf = (item) => {
    const phpstan = { entries: { 'S-001': { disallowed: { disallowedFunctionCalls: [{ function: 'x()', ...item }] } } } };
    return checkAll({ shared, phpstan, deptrac: { entries: {} } }, loadCatalog(makeRoot(t, entries, shared, { phpstan }))).filter((p) => p.startsWith('S-001:'));
  };
  for (const key of ['disallowInMethods', 'disallowInFunctions', 'allowExceptInMethods', 'allowExceptInFunctions', 'disallowIn', 'allowExceptIn', 'disallowInClassWithAttributes', 'definedIn', 'allowInInstanceof', 'allowInUse', 'noSuchKey']) {
    assert.equal(problemsOf({ [key]: ['A'] }).filter((p) => p.includes(`"${key}"`)).length, 1, key);
    assert.equal(problemsOf({ [key]: ['A'] }).length, 1, key);
  }
  const accepted = ['allowIn', 'allowInInstanceOf', 'allowInMethods', 'allowInFunctions', 'allowInClassWithAttributes', 'disallowInInstanceOf', 'allowExceptInInstanceOf', 'allowExceptParamsInAllowed', 'disallowParams', 'allowParamsAnywhere', 'probe'];
  for (const key of accepted) assert.deepEqual(problemsOf({ [key]: key === 'probe' ? ['1'] : ['A'] }), [], key);
  assert.equal(problemsOf({ message: 'm' }).length, 1);
  assert.equal(problemsOf({ errorIdentifier: 'e' }).length, 1);
});

test('the real specs and catalog have no problems', () => {
  assert.deepEqual(checkAll(loadSpecs(repoRoot), loadCatalog(repoRoot)), []);
});

// The extension's own key list per section, read from the installed extension.neon.
const EXTENSION_NEON = path.join(here, '..', 'vendor', 'spaze', 'phpstan-disallowed-calls', 'extension.neon');
test('STAN_KEYS holds exactly the keys the installed extension knows in each section', { skip: existsSync(EXTENSION_NEON) ? false : 'spaze/phpstan-disallowed-calls is not installed (run composer install --working-dir=kanon/kanon-compile)' }, () => {
  const found = {};
  let section = null;
  for (const line of readFileSync(EXTENSION_NEON, 'utf8').split('\n')) {
    const open = /^\t(\w+): listOf\($/.exec(line);
    if (open) found[(section = open[1])] = [];
    else if (/^\t\w/.test(line)) section = null;
    else if (section && /^\t\t\t\??\w+:/.test(line)) found[section].push(/^\t\t\t\??(\w+):/.exec(line)[1]);
  }
  assert.deepEqual(Object.keys(found).sort(), Object.keys(SECTIONS).sort());
  for (const [name, keys] of Object.entries(found)) assert.deepEqual([...STAN_KEYS[name]].sort(), keys.sort(), name);
});

const stanReport = (files) => JSON.stringify({
  totals: { errors: 0, file_errors: 1 },
  files: Object.fromEntries(Object.entries(files).map(([file, ids]) => [file, { errors: ids.length, messages: ids.map((identifier) => ({ message: 'm', line: 1, ignorable: true, identifier })) }])),
  errors: [],
});

test('PHPStan parse: only the entry tags and listed identifiers count, noise does not, parse errors are read', () => {
  const units = unitsOf('SYM-004', {}, [{ n: 1 }, { n: 2 }]);
  assert.equal(stanTag('SYM-004', 2), 'kanon.SYM004.2');
  const noisy = parseStan({ stdout: stanReport({ '/a.php': ['class.notFound', 'kanon.SYM004.1', 'return.missing', 'kanon.SYM005.1'] }), stderr: 'banner' });
  const result = resultFor(noisy, '/a.php');
  assert.equal(result.parsed, true);
  const bad = judgeStan({ bad: result, good: resultFor(noisy, '/none.php'), units, goodHasClass: true });
  assert.equal(bad.proven, false);
  assert.match(bad.reason, /Item 2 of 2 reports nothing on the bad example/);

  const both = resultFor(parseStan({ stdout: stanReport({ '/a.php': ['kanon.SYM004.1', 'kanon.SYM004.2', 'class.notFound'] }), stderr: '' }), '/a.php');
  const clean = resultFor(parseStan({ stdout: stanReport({ '/g.php': ['class.notFound', 'property.notFound'] }), stderr: '' }), '/g.php');
  assert.deepEqual(judgeStan({ bad: both, good: clean, units, goodHasClass: true }), { proven: true });
  assert.match(judgeStan({ bad: both, good: clean, units, goodHasClass: false }).reason, /holds no class/);
  assert.match(judgeStan({ bad: both, good: both, units, goodHasClass: true }).reason, /good example trips the check \(2 finding/);
  assert.match(judgeStan({ bad: clean, good: clean, units, goodHasClass: true }).reason, /trips nothing/);

  const broken = resultFor(parseStan({ stdout: stanReport({ '/b.php': ['phpstan.parse'] }), stderr: '' }), '/b.php');
  assert.equal(broken.parsed, false);
  assert.match(judgeStan({ bad: broken, good: clean, units, goodHasClass: true }).reason, /bad example does not parse/);

  const core = unitsOf('MD-033', { identifiers: ['missingType.iterableValue'] }, []);
  const hit = resultFor(parseStan({ stdout: stanReport({ '/a.php': ['missingType.iterableValue'] }), stderr: '' }), '/a.php');
  assert.deepEqual(judgeStan({ bad: hit, good: clean, units: core, goodHasClass: true }), { proven: true });

  const crash = parseStan({ stdout: 'Fatal error: out of memory', stderr: '' });
  assert.match(judgeStan({ bad: resultFor(crash, '/a.php'), good: clean, units, goodHasClass: true }).reason, /could not run the check/);
  assert.match(parseStan({ stdout: JSON.stringify({ files: {}, errors: ['No files found to analyse.'] }), stderr: '' }).crashed, /No files found/);
});

const deptracReport = ({ violations = 0, allowed = 0, uncovered = 0, errors = 0, files = {} }) => JSON.stringify({
  Report: { Violations: violations, 'Skipped violations': 0, Uncovered: uncovered, Allowed: allowed, Warnings: 0, Errors: errors },
  files,
});

test('Deptrac parse: violations count, and a good example that reaches no layer is not proven', () => {
  const bad = parseDeptrac({ stdout: deptracReport({ violations: 2, files: { '/x/src/Example.php': { violations: 2, messages: [] } } }), stderr: '' });
  assert.equal(bad.violations, 2);
  const good = parseDeptrac({ stdout: deptracReport({ allowed: 3 }), stderr: '' });
  assert.deepEqual(judgeDeptrac({ bad, good }), { proven: true });
  const empty = parseDeptrac({ stdout: deptracReport({}), stderr: '' });
  assert.match(judgeDeptrac({ bad, good: empty }).reason, /reaches no layer/);
  assert.match(judgeDeptrac({ bad: empty, good }).reason, /bad example reports no violation/);
  assert.match(judgeDeptrac({ bad, good: bad }).reason, /good example trips the layers \(2 violation/);
  assert.match(judgeDeptrac({ bad: parseDeptrac({ stdout: deptracReport({ errors: 1 }), stderr: '' }), good }).reason, /bad example does not parse/);
  assert.match(judgeDeptrac({ bad: parseDeptrac({ stdout: '', stderr: 'env: php: No such file or directory' }), good }).reason, /php is missing/);
  assert.deepEqual(judgeDeptrac({}), { proven: false, reason: 'No examples yet.' });
});

test('Deptrac prove: an example with a syntax error stays draft with the parse reason and is not run through Deptrac', () => {
  const entrySpec = { layers: { from: ['A'], to: ['B'] }, proof_params: {} };
  const run = () => ({ stdout: deptracReport({ violations: 1, allowed: 1 }), stderr: '' });
  const broken = { id: 'D-001', entry: { rule: 'r.', examples: { bad: 'namespace A; class Bad { function f( {', good: 'namespace A; class Good {}' } } };
  assert.deepEqual(proveDeptracEntry(broken, {}, entrySpec, run), { proven: false, reason: 'The bad example does not parse as PHP.' });
  const goodBroken = { id: 'D-001', entry: { rule: 'r.', examples: { bad: 'namespace A; class Bad {}', good: 'namespace A; class Good { function f( {' } } };
  const seen = [];
  const judged = proveDeptracEntry(goodBroken, {}, entrySpec, (config) => (seen.push(config), { stdout: deptracReport({ violations: 1 }), stderr: '' }));
  assert.equal(judged.reason, 'The good example does not parse as PHP.');
  assert.equal(seen.length, 1);
});

test('prove: a fake PHPStan and Deptrac move the statuses, and a crash writes nothing', (t) => {
  const entries = [
    entry('S-001', 'PHPStan', { examples: { bad: 'namespace A; class Bad { function f() { getenv("X"); } }', good: 'namespace A; class Good {}' } }),
    entry('D-001', 'Deptrac', { examples: { bad: 'namespace Billing; use Orders\\O; class Bad {}', good: 'namespace Billing; class Good {}' } }),
  ];
  const shared = { params: { modules: 'Modules.' }, entries: {} };
  const specs = {
    phpstan: { entries: { 'S-001': { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }] } } } },
    deptrac: { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['Billing', 'Orders'] } } } },
  };
  const root = makeRoot(t, entries, shared, specs);
  const stan = (config, files) => ({ stdout: stanReport(Object.fromEntries(files.map((f) => [f, readFileSync(f, 'utf8').includes('getenv') ? ['kanon.S001.1'] : []]))), stderr: '' });
  const dep = (config) => {
    const own = path.join(path.dirname(config), 'src', 'Example.php');
    const bad = existsSync(own) && readFileSync(own, 'utf8').includes('Orders');
    return { stdout: deptracReport({ violations: bad ? 1 : 0, allowed: bad ? 0 : 1 }), stderr: '' };
  };
  const plain = () => ({ stdout: JSON.stringify({ totalViolations: 0, details: {} }), stderr: '' });
  const stale = prove(root, {}, plain, { phpstan: stan, deptrac: dep });
  assert.equal(stale.code, 1);
  assert.match(stale.lines.join('\n'), /S-001: catalog status is "draft" but the proof says "verified"/);
  assert.match(stale.lines.join('\n'), /D-001: catalog status is "draft" but the proof says "verified"/);

  const written = prove(root, { write: true }, plain, { phpstan: stan, deptrac: dep });
  assert.equal(written.code, 0);
  assert.match(written.lines.join('\n'), /S-001: PHPStan status set to verified/);
  const ok = prove(root, {}, plain, { phpstan: stan, deptrac: dep });
  assert.deepEqual(ok.lines, ['prove ok: PHPStan 1 verified, 0 draft of 1', 'prove ok: Deptrac 1 verified, 0 draft of 1']);
  assert.equal(ok.code, 0);

  const crashing = () => ({ stdout: 'PHP Fatal error: boom', stderr: '' });
  const crashed = prove(root, { write: true }, plain, { phpstan: crashing, deptrac: dep });
  assert.equal(crashed.code, 1);
  assert.match(crashed.lines.join('\n'), /PHPStan crashed: nothing written/);
});

test('missing params: phpstan and deptrac skip an item whose parameter is absent and print its ID and parameter', (t) => {
  const entries = [
    entry('S-001', 'PHPStan', { scope: 'symfony', checks: withTool('PHPStan') }),
    entry('D-001', 'Deptrac', { checks: withTool('Deptrac') }),
  ];
  const shared = { params: { entity_namespaces: 'E.', other: 'O.', modules: 'M.' }, entries: {} };
  const specs = {
    phpstan: {
      entries: {
        'S-001': {
          disallowed: {
            disallowedFunctionCalls: [{ function: 'a()' }, { function: 'b()', disallowInInstanceOf: ['{entity_namespaces}'] }, { function: 'c()', disallowInInstanceOf: ['{entity_namespaces}', '{other}'] }],
          },
          proof_params: { entity_namespaces: ['E'], other: ['O'] },
        },
      },
    },
    deptrac: { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['A'] } } } },
  };
  const root = makeRoot(t, entries, shared, specs);
  const params = path.join(root, 'params.json');
  const neon = path.join(root, 'kanon.neon');
  const yaml = path.join(root, 'deptrac.yaml');
  writeFileSync(params, JSON.stringify({}));

  const stan = cli('phpstan', '--stack', 'symfony', '--params', params, '--out', neon, '--root', root);
  assert.equal(stan.code, 0);
  assert.match(stan.out, /S-001: skipped, no value for parameter "entity_namespaces"/);
  assert.match(stan.out, /S-001: skipped, no value for parameter "other"/);
  assert.match(stan.out, /wrote .*kanon\.neon: 1 item\(s\) from 1 check\(s\)/);
  assert.match(readFileSync(neon, 'utf8'), /a\(\)/);
  assert.doesNotMatch(readFileSync(neon, 'utf8'), /b\(\)|c\(\)/);

  const none = cli('deptrac', '--stack', 'laravel', '--params', params, '--out', yaml, '--root', root);
  assert.equal(none.code, 1);
  assert.match(none.out, /D-001: skipped, no value for parameter "modules"/);
  assert.match(none.out, /nothing compiled: .* not written/);
  assert.equal(existsSync(yaml), false);

  writeFileSync(params, JSON.stringify({ modules: ['Billing'], entity_namespaces: ['E'], other: ['O'] }));
  assert.equal(cli('deptrac', '--stack', 'laravel', '--params', params, '--out', yaml, '--root', root).code, 0);
  assert.match(readFileSync(yaml, 'utf8'), /types: \[class, function, use\]/);
  assert.equal(cli('phpstan', '--stack', 'nope', '--params', params, '--out', neon, '--root', root).code, 2);
});

test('no Pest: no rendered neon or YAML holds pest, arch( or expect(, in any case', (t) => {
  const pest = 'Use PHPUnit; Pest **MUST NOT** be used. Pest-style `it(...)` and `expect(...)` are violations.';
  const entries = [
    entry('S-001', 'PHPStan', { rule: pest, scope: 'symfony', checks: withTool('PHPStan') }),
    entry('D-001', 'Deptrac', { rule: pest, checks: withTool('Deptrac') }),
  ];
  const shared = { params: { modules: 'M.' }, entries: {} };
  const specs = {
    phpstan: { entries: { 'S-001': { disallowed: { disallowedFunctionCalls: [{ function: 'x()' }] } } } },
    deptrac: { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['A'] } } } },
  };
  const root = makeRoot(t, entries, shared, specs);
  const catalog = loadCatalog(root);
  const forbidden = /pest|arch\(|expect\(/i;
  const { neon } = compileStan(catalog, specs.phpstan, {}, 'symfony');
  assert.match(neon, /S-001: Use PHPUnit\./);
  assert.doesNotMatch(neon, forbidden);
  assert.doesNotMatch(compileDeptrac(catalog, specs.deptrac, { modules: ['A'] }, 'laravel').yaml, forbidden);

  const real = loadCatalog(repoRoot);
  const realSpecs = loadSpecs(repoRoot);
  for (const stack of ['laravel', 'symfony', 'php']) {
    // spaze's own key `typeString` holds the letters p-e-S-t; it is not Pest.
    assert.doesNotMatch(compileStan(real, realSpecs.phpstan, {}, stack).neon.replaceAll('typeString', ''), forbidden, stack);
  }
});

test('PHPStan cross-check fails closed on a good example that does not parse', () => {
  const entry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { getenv("A"); } }', good: 'class Good {}' } } };
  const entrySpec = { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }] } };
  const run = (config, files) => ({
    stdout: stanReport(Object.fromEntries(files.map((f) => {
      const text = readFileSync(f, 'utf8');
      return [f, text.includes('getenv') ? ['kanon.X001.1'] : text.includes('Oops') ? ['phpstan.parse'] : []];
    }))),
    stderr: files.some((f) => readFileSync(f, 'utf8').includes('Oops')) ? 'Result is incomplete because of severe errors.' : '',
  });
  const ok = proveStanEntry(entry, {}, entrySpec, run, [{ id: 'X-002', good: 'class Fine {}', imports: {} }]);
  assert.deepEqual(ok, { proven: true });
  const unparsed = parseStan({ stdout: stanReport({ '/a/X-002/Example.php': ['phpstan.parse'] }), stderr: 'Result is incomplete because of severe errors.' });
  assert.equal(resultFor(unparsed, '/a/X-002/Example.php').parsed, false);
  const filtered = proveStanEntry(entry, {}, entrySpec, run, [{ id: 'X-002', good: 'class { Oops', imports: {} }]);
  assert.deepEqual(filtered, { proven: true });
});

test('PHPStan internal errors: an analysed file with phpstan.internal is an incomplete result, not a pass', () => {
  const report = { files: { '/p/Example.php': { messages: [{ identifier: 'phpstan.internal', message: 'boom' }] }, '/p/Ok.php': { messages: [] } } };
  const parsed = parseStan({ stdout: JSON.stringify(report), stderr: '' });
  assert.match(resultFor(parsed, '/p/Example.php').crashed, /internal error on Example\.php/);
  assert.equal(resultFor(parsed, '/p/Example.php').identifiers, undefined);
  assert.equal(resultFor(parsed, '/p/Ok.php').crashed, undefined);
  const judged = judgeStan({ bad: resultFor(parsed, '/p/Example.php'), good: resultFor(parsed, '/p/Ok.php'), units: [], goodHasClass: true });
  assert.equal(judged.crashed, true);
  const entry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { getenv("A"); } }', good: 'class Good {}' } } };
  const entrySpec = { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }] } };
  const run = (config, files) => ({
    stdout: stanReport(Object.fromEntries(files.map((f) => {
      const text = readFileSync(f, 'utf8');
      return [f, text.includes('getenv') ? ['kanon.X001.1'] : text.includes('Boom') ? ['phpstan.internal'] : []];
    }))),
    stderr: '',
  });
  const cross = proveStanEntry(entry, {}, entrySpec, run, [{ id: 'X-002', good: 'class Boom {}', imports: {} }]);
  assert.equal(cross.proven, false);
  assert.equal(cross.crashed, true);
  assert.match(cross.reason, /internal error/);
});

test('PHPStan cross-check: good examples that declare the same class run in separate batches', () => {
  const handler = '<?php\nnamespace Billing\\IssueInvoice;\nfinal class IssueInvoiceHandler {}\n';
  const other = '<?php\nnamespace Billing\\Other;\nfinal class IssueInvoiceHandler {}\n';
  assert.deepEqual([...declaredNames(handler)], ['Billing\\IssueInvoice\\IssueInvoiceHandler']);
  assert.deepEqual([...declaredNames('<?php\nnamespace A { final readonly class X {} interface Y {} }\nnamespace { enum Z {} }')], ['A\\X', 'A\\Y', 'Z']);
  const batches = batchByDeclaredClass([['A-1', handler], ['A-2', other], ['A-3', handler], ['A-4', '<?php final class Plain {}'], ['A-5', handler]]);
  assert.deepEqual(batches.map((b) => b.map(([id]) => id)), [['A-1', 'A-2', 'A-4'], ['A-3'], ['A-5']]);
});

test('probes: one per name in the first context and one per later context, none for a plain item, and a silent one keeps the check draft', () => {
  const spec = {
    disallowed: {
      disallowedMethodCalls: [{ method: ['A\\Em::flush()', 'A\\Em::commit()'], disallowInInstanceOf: ['*Handler', 'Billing\\Invoice', 'Stubbed\\Base'] }],
      disallowedFunctionCalls: [{ function: 'getenv()' }],
      disallowedClasses: [{ class: 'Resp', disallowInInstanceOf: ['*Controller'], probe: ['status: 403'] }],
    },
  };
  const { items } = expandStanEntry(spec, {});
  const probes = probesFor(items);
  assert.deepEqual(probes.map((p) => [p.n, p.label]), [
    [1, 'item 1 name A\\Em::flush() context *Handler'],
    [1, 'item 1 name A\\Em::commit() context *Handler'],
    [1, 'item 1 name A\\Em::flush() context Billing\\Invoice'],
    [1, 'item 1 name A\\Em::flush() context Stubbed\\Base'],
  ]);
  const files = Object.fromEntries(probeFiles(probes, new Map([['Stubbed\\Base', 'interface']])));
  assert.match(files['Shell1.php'], /namespace \{\nclass KanonProbeHandler \{\}/);
  assert.match(files['Shell2.php'], /namespace Billing \{\nclass Invoice \{\}/);
  assert.equal(Object.keys(files).filter((f) => f.startsWith('Shell')).length, 2);
  assert.match(files['Probe1.php'], /final class Probe1 extends \\KanonProbeHandler \{ public function run\(\\A\\Em \$subject\): void \{ \$subject->flush\(\); \}/);
  assert.match(files['Probe4.php'], /implements \\Stubbed\\Base/);

  const entry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { getenv("A"); } }', good: 'class Good {}' } } };
  const only = { disallowed: { disallowedFunctionCalls: [{ function: ['getenv()', 'putenv()'] }] } };
  const run = (config, written) => ({
    stdout: stanReport(Object.fromEntries(written.map((f) => [f, /getenv/.test(readFileSync(f, 'utf8')) ? ['kanon.X001.1'] : []]))),
    stderr: '',
  });
  const result = proveStanEntry(entry, {}, only, run);
  assert.equal(result.proven, false);
  assert.match(result.reason, /The probe of item 1 name putenv\(\) reports nothing/);
});

// ---- #323: one tool timeout, probe check, real spaze, ported cases --------------------------------

const PHP_MISSING = spawnSync('php', ['-v']).error ? 'php is not installed' : false;

test('lintAll returns the texts php accepts, each once, and leaves out a broken one between them', { skip: PHP_MISSING }, () => {
  const good = '<?php\nclass LintedOne {}\n';
  const other = '<?php\nfinal class LintedTwo {}\n';
  assert.deepEqual(lintAll([good, '<?php\nclass {\n', other, good]), [good, other]);
  assert.deepEqual(lintAll([]), []);
});

test('rememberLinted: a remembered text is not linted again, and every other text still is', { skip: PHP_MISSING }, () => {
  // Not valid PHP, so only the memory can say that it parses.
  const remembered = '<?php\nclass Remembered {\n';
  rememberLinted([remembered]);
  assert.equal(phpParses(remembered), true);
  assert.equal(phpParses('<?php\nclass NotRemembered {\n'), false);
});

const PHPSTAN_MISSING = existsSync(phpstanBin()) ? false : 'PHPStan is not installed (run composer install --working-dir=kanon/kanon-compile), so the real-run proofs are skipped';

// What spawnSync returns for a tool killed at its timeout, and for one whose binary is missing.
const timedOut = () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync tool ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
const enoent = () => ({ stdout: '', stderr: 'spawnSync /x/vendor/bin/tool ENOENT' });
const plainArkitect = () => ({ stdout: JSON.stringify({ totalViolations: 0, details: {} }), stderr: '' });

test('timeout: PHPStan, Deptrac and PHPArkitect spawn with the same limit', () => {
  assert.equal(TOOL_TIMEOUT_MS, 300_000);
  const seen = {};
  const spy = (tool) => (command, args, options) => {
    seen[tool] = options.timeout;
    return { status: 0, stdout: '', stderr: '' };
  };
  runPhpstan('/x/phpstan.neon', [], spy('PHPStan'));
  runDeptrac('/x/deptrac.yaml', spy('Deptrac'));
  runPhparkitect('/x/config.php', spy('PHPArkitect'));
  assert.deepEqual(seen, { PHPStan: TOOL_TIMEOUT_MS, Deptrac: TOOL_TIMEOUT_MS, PHPArkitect: TOOL_TIMEOUT_MS });
});

test('timeout: a tool that runs past the limit is a crash that names it', (t) => {
  assert.equal(parseStan(runPhpstan('/x/phpstan.neon', [], timedOut)).crashed, 'PHPStan timed out after 300 s');
  assert.equal(parseDeptrac(runDeptrac('/x/deptrac.yaml', timedOut)).crashed, 'Deptrac timed out after 300 s');
  assert.equal(parseRun(runPhparkitect('/x/config.php', timedOut)).crashed, 'PHPArkitect timed out after 300 s');

  const examples = { bad: 'namespace A; class Bad { function f() { getenv("X"); } }', good: 'namespace A; class Good {}' };
  const entries = [
    entry('S-001', 'PHPStan', { examples }),
    entry('D-001', 'Deptrac', { examples: { bad: 'namespace Billing; use Orders\\O; class Bad {}', good: 'namespace Billing; class Good {}' } }),
  ];
  const shared = { params: { modules: 'Modules.' }, entries: {} };
  const specs = {
    phpstan: { entries: { 'S-001': { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }] } } } },
    deptrac: { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['Billing', 'Orders'] } } } },
  };
  const root = makeRoot(t, entries, shared, specs);
  // A tool that answers like the real one for these examples, and one that times out.
  const stanOk = (config, files) => ({ stdout: stanReport(Object.fromEntries(files.map((f) => [f, readFileSync(f, 'utf8').includes('getenv') ? ['kanon.S001.1'] : []]))), stderr: '' });
  const depOk = (config) => {
    const own = path.join(path.dirname(config), 'src', 'Example.php');
    const bad = existsSync(own) && readFileSync(own, 'utf8').includes('Orders');
    return { stdout: deptracReport({ violations: bad ? 1 : 0, allowed: bad ? 0 : 1 }), stderr: '' };
  };
  const stanSlow = (config, files) => runPhpstan(config, files, timedOut);
  const depSlow = (config) => runDeptrac(config, timedOut);
  const stan = prove(root, {}, plainArkitect, { phpstan: stanSlow, deptrac: depOk });
  assert.equal(stan.code, 1);
  assert.match(stan.lines.join('\n'), /PHPStan timed out after 300 s/);
  const dep = prove(root, {}, plainArkitect, { phpstan: stanOk, deptrac: depSlow });
  assert.equal(dep.code, 1);
  assert.match(dep.lines.join('\n'), /Deptrac timed out after 300 s/);
  const arkitectRoot = makeRoot(t, [entry('X-001', 'PHPArkitect', { examples: { bad: 'class BadOne {}', good: 'final class GoodOne {}' } })], { entries: { 'X-001': { rules: [ANY_FINAL] } } });
  const arkitect = prove(arkitectRoot, {}, (config) => runPhparkitect(config, timedOut));
  assert.equal(arkitect.code, 1);
  assert.match(arkitect.lines.join('\n'), /PHPArkitect timed out after 300 s/);
});

test('the command is looked up on its own properties: constructor, toString, hasOwnProperty, __proto__ and valueOf print the usage and exit 2', () => {
  for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
    for (const args of [[name], [name, '--root', '.']]) {
      const run = cli(...args);
      assert.equal(run.code, 2, args.join(' '));
      assert.match(run.err, /^usage: compile\.mjs check/, args.join(' '));
      assert.equal(run.out, '', args.join(' '));
    }
  }
});

test('spec check: a probe holding a {param} token, or text that is not PHP arguments, is a problem naming the ID and item; a valid probe passes', { skip: PHP_MISSING }, (t) => {
  const entries = [entry('S-001', 'PHPStan', { scope: 'symfony', checks: withTool('PHPStan') })];
  const shared = { params: { modules: 'Modules.' }, entries: {} };
  const problemsOf = (probe) => {
    const phpstan = { entries: { 'S-001': { disallowed: { disallowedFunctionCalls: [{ function: ['a()', 'b()'], probe }] } } } };
    const specs = { shared, phpstan, deptrac: { entries: {} } };
    return checkAll(specs, loadCatalog(makeRoot(t, entries, shared, { phpstan, deptrac: specs.deptrac })));
  };
  assert.deepEqual(problemsOf(["fetch: 'EAGER'", 'status: 403']), []);
  const token = problemsOf(['{modules}']);
  assert.ok(token.some((p) => p.startsWith('S-001: ') && /disallowedFunctionCalls item 1/.test(p) && /"probe"/.test(p) && /\{modules\}/.test(p)), token.join(' | '));
  const broken = problemsOf(['fetch: ']);
  assert.ok(broken.some((p) => p.startsWith('S-001: ') && /disallowedFunctionCalls item 1/.test(p) && /"probe" is not valid PHP argument text/.test(p)), broken.join(' | '));
  const run = cli('check', '--root', makeRoot(t, entries, shared, { phpstan: { entries: { 'S-001': { disallowed: { disallowedFunctionCalls: [{ function: 'a()', probe: ['fetch: '] }] } } } }, deptrac: { entries: {} } }));
  assert.equal(run.code, 1);
  assert.match(run.out, /^S-001: .*not valid PHP argument text/m);
});

// ---- real PHPStan with spaze/phpstan-disallowed-calls ----------------------------------------

const STUB_FILES = readdirSync(path.join(here, '..', 'stubs')).filter((f) => f.endsWith('.php')).sort().map((f) => path.join(here, '..', 'stubs', f));

// Real PHPStan over `files` ({ name: code }) with the items ([{ section, item }]) tagged kanon.T001.<n> in order:
// the identifiers per file name. `id` tags the items; a crash fails the test.
function realStan(items, files, { id = 'T-001', stubs = STUB_FILES } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-real-'));
  try {
    const sections = items.map(({ section, item }, i) => ({ section, ids: [id], item: emittedItem({ item }, stanTag(id, i + 1), 'm') }));
    writeFileSync(path.join(dir, 'phpstan.neon'), renderStanProofConfig({ sections, level: 0, tmpDir: path.join(dir, 'tmp'), stubs }));
    mkdirSync(path.join(dir, 'src'));
    const written = Object.entries(files).map(([name, code]) => {
      writeFileSync(path.join(dir, 'src', name), `<?php\n${code}\n`);
      return path.join(dir, 'src', name);
    });
    const parsed = parseStan(runPhpstan(path.join(dir, 'phpstan.neon'), written));
    assert.equal(parsed.crashed, undefined, parsed.crashed);
    return Object.fromEntries(Object.keys(files).map((name, i) => [name, resultFor(parsed, written[i]).identifiers]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The items of a real catalog entry's PHPStan spec, with its proof_params.
function realItems(id) {
  const entrySpec = loadSpecs(repoRoot).phpstan.entries[id];
  return expandStanEntry(entrySpec, entrySpec.proof_params ?? {}).items;
}

test('real spaze: with two items that match the same call, only the last is reported', { skip: PHPSTAN_MISSING }, () => {
  const items = [
    { section: 'disallowedFunctionCalls', item: { function: 'getenv()' } },
    { section: 'disallowedFunctionCalls', item: { function: ['getenv()', 'putenv()'] } },
  ];
  const seen = realStan(items, { 'A.php': 'final class A { function f(): void { getenv("X"); putenv("Y=1"); } }' });
  assert.deepEqual([...new Set(seen['A.php'])].sort(), ['kanon.T001.2']);

  // The proof reports it: item 1 cannot trip on a bad example the later item also matches.
  const entry = { id: 'T-001', entry: { rule: 'r.', examples: { bad: 'final class Bad { function f(): void { getenv("X"); } }', good: 'final class Good {}' } } };
  const result = proveStanEntry(entry, {}, { disallowed: { disallowedFunctionCalls: items.map((i) => i.item) } });
  assert.equal(result.proven, false);
  assert.match(result.reason, /^Item 1 of 2 reports nothing on the bad example/);
});

test('real spaze: class.notFound noise next to a kanon tag counts only the tag', { skip: PHPSTAN_MISSING }, () => {
  const code = 'final class Bad { function f(): void { getenv("X"); new \\Missing\\Thing(); } }';
  const seen = realStan([{ section: 'disallowedFunctionCalls', item: { function: 'getenv()' } }], { 'A.php': code });
  assert.ok(seen['A.php'].includes('class.notFound'), seen['A.php'].join(', '));
  assert.ok(seen['A.php'].includes('kanon.T001.1'), seen['A.php'].join(', '));
  const entry = { id: 'T-001', entry: { rule: 'r.', examples: { bad: code, good: 'final class Good { function f(): void { new \\Missing\\Thing(); } }' } } };
  assert.deepEqual(proveStanEntry(entry, {}, { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }] } }), { proven: true });
});

test('real spaze: a list of positional parameter conditions needs every listed argument present, a named one is found by name', { skip: PHPSTAN_MISSING }, () => {
  const item = {
    attribute: 'Doctrine\\ORM\\Mapping\\ManyToMany',
    allowExceptParamsAnywhere: [3, 4, 5].map((position) => ({ position, name: 'fetch', value: 'EAGER' })),
  };
  const use = (args) => `use Doctrine\\ORM\\Mapping as ORM;\nfinal class A { #[ORM\\ManyToMany(${args})] private $a; }`;
  const seen = realStan([{ section: 'disallowedAttributes', item }], {
    'Five.php': use("'X', null, null, [], 'EAGER'"),
    'Four.php': use("'X', null, null, 'EAGER'"),
    'Named.php': use("'X', fetch: 'EAGER'"),
    'Lazy.php': use("'X', null, null, [], 'LAZY'"),
  });
  assert.deepEqual(seen, { 'Five.php': ['kanon.T001.1'], 'Four.php': [], 'Named.php': ['kanon.T001.1'], 'Lazy.php': [] });
});

test('SYM-098, real PHPStan: a named and a positional fetch of EAGER on each association attribute are flagged, LAZY never', { skip: PHPSTAN_MISSING }, () => {
  const use = (attribute, args) => `use Doctrine\\ORM\\Mapping as ORM;\nfinal class A { #[ORM\\${attribute}(${args})] private $a; }`;
  // The 1-based position of `fetch` and the item that carries it, per attribute (Doctrine ORM 3).
  const attributes = { ManyToOne: [3, 1], OneToMany: [4, 2], OneToOne: [5, 3], ManyToMany: [5, 4] };
  const files = {};
  const expected = {};
  for (const [attribute, [position, item]] of Object.entries(attributes)) {
    const filler = Array.from({ length: position - 1 }, (_, i) => (i === 0 ? "'X'" : 'null'));
    const positional = (value) => [...filler, `'${value}'`].join(', ');
    files[`${attribute}Named.php`] = use(attribute, "targetEntity: 'X', fetch: 'EAGER'");
    files[`${attribute}Positional.php`] = use(attribute, positional('EAGER'));
    files[`${attribute}Lazy.php`] = use(attribute, positional('LAZY'));
    files[`${attribute}NamedLazy.php`] = use(attribute, "targetEntity: 'X', fetch: 'LAZY'");
    expected[`${attribute}Named.php`] = [`kanon.SYM098.${item}`];
    expected[`${attribute}Positional.php`] = [`kanon.SYM098.${item}`];
    expected[`${attribute}Lazy.php`] = [];
    expected[`${attribute}NamedLazy.php`] = [];
  }
  assert.deepEqual(realStan(realItems('SYM-098'), files, { id: 'SYM-098' }), expected);
});

test('SYM-027, real PHPStan: the DBAL Connection beginTransaction and commit are flagged in a handler and a controller, and not in a plain class', { skip: PHPSTAN_MISSING }, () => {
  const call = (namespace, name) => `namespace ${namespace};\n\nfinal class ${name}\n{\n    public function run(\\Doctrine\\DBAL\\Connection $connection): void\n    {\n        $connection->beginTransaction();\n        $connection->commit();\n    }\n}`;
  const seen = realStan(realItems('SYM-027'), {
    'Handler.php': call('Billing\\IssueInvoice', 'IssueInvoiceHandler'),
    'Controller.php': call('Billing\\Http', 'InvoiceController'),
    'Plain.php': call('Billing\\Reporting', 'DailyReport'),
  }, { id: 'SYM-027' });
  assert.deepEqual([...new Set(seen['Handler.php'])], ['kanon.SYM027.1']);
  assert.equal(seen['Handler.php'].length, 2);
  assert.deepEqual([...new Set(seen['Controller.php'])], ['kanon.SYM027.1']);
  assert.deepEqual(seen['Plain.php'], []);
});

// ---- ported from the unmerged implementation of #48, written for main's design ---------------------

const expandProbes = (spec, params = {}) => probesFor(expandStanEntry(spec, params).items);

test('name probes: one probe per name of a multi-name item in every section, a single-name item needs none', () => {
  const probes = expandProbes({
    disallowed: {
      disallowedFunctionCalls: [{ function: ['a()', 'b()'] }, { function: 'single()' }],
      disallowedMethodCalls: [{ method: ['A\\Em::flush()', 'A\\Em::commit()'] }, { method: ['A\\Em::__construct()', 'A\\Fm::__construct()'], probe: ['status: 403'] }],
      disallowedStaticCalls: [{ method: ['A\\S::x()', 'A\\S::y()'] }],
      disallowedClasses: [{ class: ['C\\One', 'C\\Two'] }],
      disallowedSuperglobals: [{ superglobal: ['$_ENV', '$_SERVER'] }],
      disallowedConstants: [{ constant: ['K1', 'K2'] }],
      disallowedAttributes: [{ attribute: ['At\\One', 'At\\Two'], probe: ['x: 1'] }, { attribute: 'At\\Single', probe: ['x: 1'] }],
    },
  });
  assert.deepEqual(probes.map((p) => [p.n, p.label]), [
    [1, 'item 1 name a()'], [1, 'item 1 name b()'],
    [3, 'item 3 name A\\Em::flush()'], [3, 'item 3 name A\\Em::commit()'],
    [4, 'item 4 name A\\Em::__construct()'], [4, 'item 4 name A\\Fm::__construct()'],
    [5, 'item 5 name A\\S::x()'], [5, 'item 5 name A\\S::y()'],
    [6, 'item 6 name C\\One'], [6, 'item 6 name C\\Two'],
    [7, 'item 7 name $_ENV'], [7, 'item 7 name $_SERVER'],
    [8, 'item 8 name K1'], [8, 'item 8 name K2'],
    [9, 'item 9 name At\\One'], [9, 'item 9 name At\\Two'],
  ]);
  const files = Object.fromEntries(probeFiles(probes, new Map()));
  const body = (n) => /final class Probe\d+ \{ (.*) \}\n\}/s.exec(files[`Probe${n}.php`])?.[1];
  assert.equal(body(1), 'public function run(): void { \\a(); }');
  assert.equal(body(3), 'public function run(\\A\\Em $subject): void { $subject->flush(); }');
  assert.equal(body(5), 'public function run(): void { new \\A\\Em(status: 403); }');
  assert.equal(body(7), 'public function run(): void { \\A\\S::x(); }');
  assert.equal(body(9), 'public function run(): void { new \\C\\One(); }');
  assert.equal(body(11), 'public function run(): void { $value = $_ENV; }');
  assert.equal(body(13), 'public function run(): void { $value = \\K1; }');
  assert.match(files['Probe15.php'], /#\[\\At\\One\(x: 1\)\]\nfinal class Probe15/);
  assert.match(files['Probe16.php'], /#\[\\At\\Two\(x: 1\)\]\nfinal class Probe16/);
  assert.equal(Object.keys(files).length, 16);
});

test('name probes: a wildcard name becomes a name the pattern matches', () => {
  const probes = expandProbes({
    disallowed: {
      disallowedFunctionCalls: [{ function: ['plain()', 'Acme\\*()'] }],
      disallowedMethodCalls: [{ method: ['A\\Em::*()', 'A\\*::flush()'] }],
      disallowedClasses: [{ class: ['C\\Two*', 'One'] }],
    },
  });
  const files = Object.fromEntries(probeFiles(probes, new Map()));
  assert.match(files['Probe2.php'], /\\Acme\\KanonProbe\(\);/);
  assert.match(files['Probe3.php'], /run\(\\A\\Em \$subject\): void \{ \$subject->KanonProbe\(\); \}/);
  assert.match(files['Probe4.php'], /run\(\\A\\KanonProbe \$subject\): void \{ \$subject->flush\(\); \}/);
  assert.match(files['Probe5.php'], /new \\C\\TwoKanonProbe\(\);/);
});

test('name probes: the probe class matches the item\'s disallowInInstanceOf contexts, a {param} resolved from proof_params, and extends or implements by what a stub declares', () => {
  const spec = {
    disallowed: {
      disallowedMethodCalls: [{
        method: ['A\\Em::flush()', 'A\\Em::commit()'],
        disallowInInstanceOf: ['*Handler', 'Billing\\*', '{subject_classes}', '*\\Subscription'],
      }],
    },
  };
  const { items } = expandStanEntry(spec, { subject_classes: ['Billing\\Domain\\Order', 'Stubbed\\Contract'] });
  const probes = probesFor(items);
  assert.deepEqual(probes.map((p) => p.label), [
    'item 1 name A\\Em::flush() context *Handler',
    'item 1 name A\\Em::commit() context *Handler',
    'item 1 name A\\Em::flush() context Billing\\*',
    'item 1 name A\\Em::flush() context Billing\\Domain\\Order',
    'item 1 name A\\Em::flush() context Stubbed\\Contract',
    'item 1 name A\\Em::flush() context *\\Subscription',
  ]);
  const files = Object.fromEntries(probeFiles(probes, new Map([['Billing\\Domain\\Order', 'class'], ['Stubbed\\Contract', 'interface']])));
  assert.match(files['Shell1.php'], /namespace \{\nclass KanonProbeHandler \{\}/);
  assert.match(files['Shell2.php'], /namespace Billing \{\nclass KanonProbe \{\}/);
  assert.match(files['Shell3.php'], /namespace KanonProbe \{\nclass Subscription \{\}/);
  assert.equal(Object.keys(files).filter((f) => f.startsWith('Shell')).length, 3);
  assert.match(files['Probe1.php'], /extends \\KanonProbeHandler \{/);
  assert.match(files['Probe2.php'], /extends \\KanonProbeHandler \{/);
  assert.match(files['Probe3.php'], /extends \\Billing\\KanonProbe \{/);
  assert.match(files['Probe4.php'], /extends \\Billing\\Domain\\Order \{/);
  assert.match(files['Probe5.php'], /implements \\Stubbed\\Contract \{/);
  assert.match(files['Probe6.php'], /extends \\KanonProbe\\Subscription \{/);
});

test('name probes: a single-name item with several contexts is probed in each context with its one name', () => {
  const probes = expandProbes({
    disallowed: {
      disallowedFunctionCalls: [
        { function: 'getenv()', disallowInInstanceOf: ['*Handler', 'Billing\\Invoice', '*Controller'] },
        { function: 'putenv()', disallowInInstanceOf: ['*Handler'] },
      ],
    },
  });
  assert.deepEqual(probes.map((p) => p.label), [
    'item 1 name getenv() context *Handler',
    'item 1 name getenv() context Billing\\Invoice',
    'item 1 name getenv() context *Controller',
  ]);
});

test('name probes: an option or section the check has no probe for is a draft reason, not a crash', () => {
  const entry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { getenv("A"); $this->x; } }', good: 'class Good {}' } } };
  const run = (config, files) => ({
    stdout: stanReport(Object.fromEntries(files.map((f) => {
      const text = readFileSync(f, 'utf8');
      return [f, [...(/getenv/.test(text) ? ['kanon.X001.1'] : []), ...(/\$this->x/.test(text) ? ['kanon.X001.2'] : [])]];
    }))),
    stderr: '',
  });
  const unsupported = { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }], disallowedProperties: [{ property: ['A::$x', 'A::$y'] }] } };
  assert.deepEqual(proveStanEntry(entry, {}, unsupported, run), {
    proven: false,
    reason: 'The check has no probe for item 2 name A::$x; The check has no probe for item 2 name A::$y.',
  });
});

test('name probes: the item\'s probe is the argument list of every use, constructor and attribute forms included, and never reaches the neon', (t) => {
  const spec = {
    disallowed: {
      disallowedFunctionCalls: [{ function: ['a()', 'b()'], probe: ["fetch: 'EAGER'", 'status: 403'] }],
      disallowedMethodCalls: [{ method: ['A\\Em::__construct()', 'A\\Fm::__construct()'], probe: ['status: 403'] }],
      disallowedStaticCalls: [{ method: ['A\\S::x()', 'A\\S::y()'], probe: ['status: 403'] }],
      disallowedAttributes: [{ attribute: ['At\\One', 'At\\Two'], probe: ['status: 403'] }],
    },
  };
  const files = Object.fromEntries(probeFiles(probesFor(expandStanEntry(spec, {}).items), new Map()));
  assert.match(files['Probe1.php'], /\\a\(fetch: 'EAGER', status: 403\);/);
  assert.match(files['Probe3.php'], /new \\A\\Em\(status: 403\);/);
  assert.match(files['Probe5.php'], /\\A\\S::x\(status: 403\);/);
  assert.match(files['Probe7.php'], /#\[\\At\\One\(status: 403\)\]/);

  const entries = [entry('X-001', 'PHPStan', { scope: 'symfony', checks: withTool('PHPStan') })];
  const root = makeRoot(t, entries, { params: {}, entries: {} }, { phpstan: { entries: { 'X-001': spec } }, deptrac: { entries: {} } });
  const { neon } = compileStan(loadCatalog(root), loadSpecs(root).phpstan, {}, 'symfony');
  assert.match(neon, /function:\n\s+- 'a\(\)'\n\s+- 'b\(\)'\n\s+message:/);
  assert.doesNotMatch(neon, /probe|status: 403|EAGER/);
});

test('name probes: a later context whose probe does not trip keeps the check draft, and the reason names the item, name and context', () => {
  const entry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { getenv("A"); } }', good: 'class Good {}' } } };
  const spec = { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()', disallowInInstanceOf: ['*Handler', 'Billing\\Invoice'] }] } };
  const run = (config, written) => ({
    stdout: stanReport(Object.fromEntries(written.map((f) => {
      const text = readFileSync(f, 'utf8');
      return [f, /getenv/.test(text) && !/extends \\Billing\\Invoice/.test(text) ? ['kanon.X001.1'] : []];
    }))),
    stderr: '',
  });
  assert.deepEqual(proveStanEntry(entry, {}, spec, run), {
    proven: false,
    reason: 'The probe of item 1 name getenv() context Billing\\Invoice reports nothing.',
  });
});

test('PHPStan proof: the reason names each silent item, in the plural for several', () => {
  const entry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { a(); } }', good: 'class Good {}' } } };
  const run = (config, written) => ({
    stdout: stanReport(Object.fromEntries(written.map((f) => [f, /\ba\(\)/.test(readFileSync(f, 'utf8')) ? ['kanon.X001.1'] : []]))),
    stderr: '',
  });
  const three = { disallowed: { disallowedFunctionCalls: [{ function: 'a()' }, { function: 'b()' }, { function: 'c()' }] } };
  assert.deepEqual(proveStanEntry(entry, {}, three, run), { proven: false, reason: 'Items 2 and 3 of 3 report nothing on the bad example.' });
  const two = { disallowed: { disallowedFunctionCalls: [{ function: 'a()' }, { function: 'b()' }] } };
  assert.deepEqual(proveStanEntry(entry, {}, two, run), { proven: false, reason: 'Item 2 of 2 reports nothing on the bad example.' });
});

test('Deptrac cross-check: a violation on another entry\'s good example is a conflict named by its ID', () => {
  const entry = { id: 'D-001', entry: { rule: 'r.', examples: { bad: 'namespace A; use B\\X; class Bad {}', good: 'namespace A; class Good {}' } } };
  const entrySpec = { layers: { from: ['A'], to: ['B'] }, proof_params: {} };
  const run = (config) => {
    const src = path.join(path.dirname(config), 'src');
    const own = path.join(src, 'Example.php');
    if (existsSync(own)) return { stdout: deptracReport(readFileSync(own, 'utf8').includes('use B') ? { violations: 1 } : { allowed: 1 }), stderr: '' };
    const files = Object.fromEntries(['D-002', 'D-003'].map((id) => [path.join(src, id, 'Example.php'), { violations: id === 'D-002' ? 1 : 0, messages: [] }]));
    return { stdout: deptracReport({ violations: 1, allowed: 1, files }), stderr: '' };
  };
  const others = ['D-002', 'D-003'].map((id) => ({ id, good: 'namespace A; class Fine {}', imports: {} }));
  assert.deepEqual(proveDeptracEntry(entry, {}, entrySpec, run, others), {
    proven: false,
    conflicts: ['D-002'],
    reason: 'The layers trip on the good example of D-002.',
  });
});

test('proof crash: a PHPStan or Deptrac that cannot run (ENOENT) is a crash, not a draft', () => {
  const stanEntry = { id: 'X-001', entry: { rule: 'r.', examples: { bad: 'class Bad { function f() { getenv("A"); } }', good: 'class Good {}' } } };
  const stan = proveStanEntry(stanEntry, {}, { disallowed: { disallowedFunctionCalls: [{ function: 'getenv()' }] } }, enoent);
  assert.equal(stan.proven, false);
  assert.equal(stan.crashed, true);
  assert.match(stan.reason, /^PHPStan could not run the check: vendor\/bin\/phpstan is missing/);
  const deptracEntry = { id: 'D-001', entry: { rule: 'r.', examples: { bad: 'namespace A; class Bad {}', good: 'namespace A; class Good {}' } } };
  const deptrac = proveDeptracEntry(deptracEntry, {}, { layers: { from: ['A'], to: ['B'] }, proof_params: {} }, enoent);
  assert.equal(deptrac.proven, false);
  assert.equal(deptrac.crashed, true);
  assert.match(deptrac.reason, /^Deptrac could not run the layers: vendor\/bin\/deptrac is missing/);
});

test('deptrac: a stack with no Deptrac entry writes no file, says why and exits 1', (t) => {
  const entries = [entry('D-001', 'Deptrac', { checks: withTool('Deptrac') })];
  const shared = { params: { modules: 'M.' }, entries: {} };
  const specs = { deptrac: { entries: { 'D-001': { layers: { per: 'modules' }, proof_params: { modules: ['A'] } } } }, phpstan: { entries: {} } };
  const root = makeRoot(t, entries, shared, specs);
  const params = path.join(root, 'params.json');
  const yaml = path.join(root, 'deptrac.yaml');
  writeFileSync(params, JSON.stringify({ modules: ['Billing'] }));
  const run = cli('deptrac', '--stack', 'symfony', '--params', params, '--out', yaml, '--root', root);
  assert.equal(run.code, 1);
  assert.match(run.out, /nothing compiled: no verified Deptrac check applies to the symfony stack with these params, .*deptrac\.yaml not written/);
  assert.equal(existsSync(yaml), false);
  assert.equal(cli('deptrac', '--stack', 'laravel', '--params', params, '--out', yaml, '--root', root).code, 0);
});

// ---- Oxlint ------------------------------------------------------------------------------

const OX_VERIFIED = [{ tool: 'Oxlint', coverage: 'c', status: 'verified' }];
const OX_DRAFT = [{ tool: 'Oxlint', coverage: 'c', status: 'draft' }];
const oxEntry = (id, extra = {}) => entry(id, 'Oxlint', { family: 'tooling', scope: 'nextjs', checks: OX_VERIFIED, ...extra });
const ALT = { plugins: ['jsx-a11y'], rules: { 'jsx-a11y/alt-text': ['error', { img: ['Image'] }] } };
const noComments = (text) => text.replace(/^\s*\/\/.*$/gm, '');

// An Oxlint report: a file holding BAD has one rule diagnostic, one holding BROKEN a syntax error.
const oxReport = (diagnostics) => ({ stdout: JSON.stringify({ diagnostics }), stderr: '', status: diagnostics.length > 0 ? 1 : 0 });
const fakeOxlint = ({ files, cwd }) => oxReport(files.flatMap((file) => {
  const text = readFileSync(path.join(cwd, file), 'utf8');
  return [
    ...(text.includes('BAD') ? [{ code: 'jsx-a11y(alt-text)', filename: file }] : []),
    ...(text.includes('BROKEN') ? [{ code: null, filename: file }] : []),
  ];
}));

test('Next.js stack: its families are the ones the catalog points at a nextjs-kanon reference', () => {
  const families = JSON.parse(readFileSync(path.join(repoRoot, 'kanon', 'catalog', 'families.json'), 'utf8'));
  const nextjs = families.filter((f) => f.reference?.startsWith('kanon/nextjs-kanon/')).map((f) => f.family).sort();
  assert.deepEqual([...STACKS.nextjs.families].sort(), nextjs);
  assert.deepEqual(STACKS.nextjs.scopes, ['nextjs', 'language-agnostic']);
  for (const stack of ['laravel', 'symfony', 'php']) {
    assert.equal(STACKS[stack].families.some((f) => nextjs.includes(f)), false, stack);
  }
});

test('PHP stack: its families are FRAMEWORK_FAMILIES.php of kanon-pr-audit, without core', () => {
  assert.deepEqual([...STACKS.php.families].sort(), FRAMEWORK_FAMILIES.php.filter((f) => f !== 'core').sort());
  assert.deepEqual(STACKS.php.scopes, ['php-core', 'language-agnostic']);
});

test('php stack: phparkitect and phpstan take php-core and reliability entries of the real catalog and nothing of laravel, filament or symfony', (t) => {
  const catalog = loadCatalog(repoRoot);
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-php-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const params = path.join(dir, 'params.json');
  writeFileSync(params, '{}');
  for (const [command, file] of [['phparkitect', 'rules.php'], ['phpstan', 'phpstan.neon']]) {
    const out = path.join(dir, file);
    const run = cli(command, '--stack', 'php', '--params', params, '--out', out, '--root', repoRoot);
    assert.equal(run.code, 0, `${command}: ${run.out}${run.err}`);
    const ids = new Set([...readFileSync(out, 'utf8').matchAll(/\b([A-Z]+-\d{3})\b/g)].map((m) => m[1]));
    for (const id of ids) {
      const found = catalog.all.find((o) => o.id === id);
      if (!found) continue;
      assert.ok(['php-core', 'language-agnostic'].includes(found.entry.scope), `${command} ${id}: scope ${found.entry.scope}`);
      assert.ok(['php-core', 'reliability'].includes(found.entry.family), `${command} ${id}: family ${found.entry.family}`);
    }
  }
});

test('php stack: deptrac compiles nothing, writes no file and exits 1, as no php-core or reliability entry has a Deptrac check', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-php-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const params = path.join(dir, 'params.json');
  const out = path.join(dir, 'deptrac.yaml');
  writeFileSync(params, '{}');
  const run = cli('deptrac', '--stack', 'php', '--params', params, '--out', out, '--root', repoRoot);
  assert.equal(run.code, 1);
  assert.match(run.out + run.err, /nothing compiled: no verified Deptrac check applies to the php stack/);
  assert.equal(existsSync(out), false);
});

test('Oxlint spec check: a key per check, a rule or a draft reason, valid severities, one setting per rule name', () => {
  const catalog = { ids: new Set(['N-001', 'N-002', 'N-003', 'N-004']), byTool: { Oxlint: new Map([['N-001', {}], ['N-002', {}], ['N-003', {}]]) }, dupesByTool: { Oxlint: new Set() } };
  const spec = {
    entries: {
      'N-001': ALT,
      'N-002': { plugins: ['jsx-a11y'], rules: { 'jsx-a11y/alt-text': 'error' } },
      'N-004': { draft: 'x' },
      'N-009': { draft: 'x' },
    },
  };
  const problems = checkOxlintSpec(spec, catalog, 'oxlint.json');
  assert.ok(problems.includes('N-002: rule jsx-a11y/alt-text is set differently from N-001, and a fragment holds one setting per rule'), problems.join('\n'));
  assert.ok(problems.includes('N-003: has a Oxlint check but no key in oxlint.json'));
  assert.ok(problems.includes('N-004: the catalog entry has no Oxlint check'));
  assert.ok(problems.includes('N-009: not an ID in the catalog'));

  const bad = { entries: { 'N-001': { rules: { a: 'fatal', b: ['error'] }, plugins: 'react', draft: 'x' }, 'N-002': {}, 'N-003': { rules: {} } } };
  const text = checkOxlintSpec(bad, catalog, 'oxlint.json').join('\n');
  assert.match(text, /rule a must be "error", "warn" or \[severity, \.\.\.options\]/);
  assert.match(text, /rule b must be/);
  assert.match(text, /"plugins" must be a non-empty list/);
  assert.match(text, /N-001: "rules" and "draft" are two answers/);
  assert.match(text, /N-002: needs a spec or a "draft" reason/);
  assert.match(text, /N-003: "rules" must be an object of Oxlint rule names/);

  const notes = { entries: { 'N-001': { ...ALT, note: 'Covers the label half only.' }, 'N-002': { ...ALT, rules: { 'jsx-a11y/x': 'error' }, note: '  ' }, 'N-003': { draft: 'x', note: 'n' } } };
  const noteText = checkOxlintSpec(notes, catalog, 'oxlint.json').join('\n');
  assert.doesNotMatch(noteText, /N-001: "note"/);
  assert.match(noteText, /N-002: "note" must be a non-empty string/);
  assert.match(noteText, /N-003: "note" belongs on an entry with "rules"/);
  assert.equal(compileOxlint({ byTool: { Oxlint: new Map([['N-001', { entry: { rule: 'r.', status: 'active', family: 'tooling', scope: 'nextjs' }, check: { status: 'verified' } }]]) } }, notes, 'nextjs').json.includes('half only'), false);
});

test('Oxlint compile: a verified active check of the nextjs stack becomes a rule whose comment names its rule ID', (t) => {
  const entries = [
    oxEntry('N-001', { rule: 'Every `next/image` has an `alt`.' }),
    oxEntry('N-002', { scope: 'language-agnostic', rule: 'Images carry text.' }),
    oxEntry('N-003', { checks: OX_DRAFT }),
    oxEntry('N-004', { status: 'candidate' }),
    oxEntry('N-005', { scope: 'laravel', family: 'architecture' }),
    oxEntry('N-006', { rule: 'No img.' }),
  ];
  const spec = {
    entries: {
      'N-001': ALT,
      'N-002': ALT,
      'N-003': { plugins: ['react'], rules: { 'react/button-has-type': 'error' } },
      'N-004': { plugins: ['react'], rules: { 'react/no-danger': 'error' } },
      'N-005': { plugins: ['react'], rules: { 'react/no-children-prop': 'error' } },
      'N-006': { plugins: ['nextjs'], rules: { '@next/next/no-img-element': 'error' }, exempt: ['**/*.test.tsx'] },
    },
  };
  const root = makeRoot(t, entries, { entries: {} }, { oxlint: spec });
  const { json, rules, checks } = compileOxlint(loadCatalog(root), spec, 'nextjs');
  assert.equal(rules, 2);
  assert.equal(checks, 3);
  assert.match(json, /\/\/ N-001: Every next\/image has an alt\.\n    \/\/ N-002: Images carry text\.\n    "jsx-a11y\/alt-text"/);
  assert.match(json, /\/\/ N-006: No img\.\n    "@next\/next\/no-img-element": "error"\n  \},/);
  assert.doesNotMatch(json, /N-003|N-004|N-005|button-has-type|no-danger|children-prop/);
  assert.deepEqual(JSON.parse(noComments(json)), {
    plugins: ['jsx-a11y', 'nextjs'],
    rules: { 'jsx-a11y/alt-text': ['error', { img: ['Image'] }], '@next/next/no-img-element': 'error' },
    overrides: [{ files: ['**/*.test.tsx'], rules: { '@next/next/no-img-element': 'off' } }],
  });
  assert.equal(compileOxlint(loadCatalog(root), spec, 'nextjs').json, json);
});

test('Oxlint compile: the command writes the fragment for --stack nextjs, and any other stack is a usage error', (t) => {
  const spec = { entries: { 'N-001': ALT } };
  const root = makeRoot(t, [oxEntry('N-001', { rule: 'Every image has alt.' })], { entries: {} }, { oxlint: spec });
  const out = path.join(root, '.oxlintrc.json');
  const run = cli('oxlint', '--stack', 'nextjs', '--out', out, '--root', root);
  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /wrote .*\.oxlintrc\.json: 1 rule\(s\) from 1 check\(s\)/);
  assert.match(readFileSync(out, 'utf8'), /\/\/ N-001: Every image has alt\./);

  for (const args of [[], ['--stack', 'laravel'], ['--stack', 'symfony'], ['--stack', 'rails'], ['--stack', 'toString']]) {
    const bad = cli('oxlint', ...args, '--out', out, '--root', root);
    assert.equal(bad.code, 2, args.join(' '));
    assert.match(bad.err, /oxlint --stack nextjs/);
  }
  const params = path.join(root, 'params.json');
  writeFileSync(params, '{}');
  for (const command of ['phparkitect', 'phpstan', 'deptrac']) {
    const bad = cli(command, '--stack', 'nextjs', '--params', params, '--out', path.join(root, 'x'), '--root', root);
    assert.equal(bad.code, 2, command);
    assert.match(bad.err, /--stack laravel\|symfony/);
  }

  const none = makeRoot(t, [oxEntry('N-001', { checks: OX_DRAFT })], { entries: {} }, { oxlint: spec });
  const empty = path.join(none, 'x.json');
  const nothing = cli('oxlint', '--stack', 'nextjs', '--out', empty, '--root', none);
  assert.equal(nothing.code, 1);
  assert.match(nothing.out, /nothing compiled/);
  assert.equal(existsSync(empty), false);
});

const VITEST_MATCHERS = { toBeDefined: 'N-001: exact.', toBeTruthy: 'N-001: exact.' };
const VITEST_SPEC = {
  plugins: ['vitest'],
  rules: { 'vitest/expect-expect': 'error', 'vitest/no-restricted-matchers': ['error', VITEST_MATCHERS] },
};

test('Oxlint compile: a rule whose setting is an option map is written whole, under its rule ID comment', (t) => {
  const root = makeRoot(t, [oxEntry('N-001', { rule: 'Assert the exact value.' })], { entries: {} }, { oxlint: { entries: { 'N-001': VITEST_SPEC } } });
  const out = path.join(root, '.oxlintrc.json');
  const run = cli('oxlint', '--stack', 'nextjs', '--out', out, '--root', root);
  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /2 rule\(s\) from 1 check\(s\)/);
  const json = readFileSync(out, 'utf8');
  assert.match(json, /\/\/ N-001: Assert the exact value\.\n    "vitest\/expect-expect": "error",\n    \/\/ N-001: Assert the exact value\.\n    "vitest\/no-restricted-matchers": \["error",\{"toBeDefined":"N-001: exact\.","toBeTruthy":"N-001: exact\."\}\]/);
  assert.deepEqual(JSON.parse(noComments(json)), {
    plugins: ['vitest'],
    rules: { 'vitest/expect-expect': 'error', 'vitest/no-restricted-matchers': ['error', VITEST_MATCHERS] },
  });
});

test('Oxlint compile: the real catalog and spec put both TYPES-021 vitest rules, with the matcher map, in the nextjs fragment', () => {
  const spec = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/kanon-compile/oxlint.json'), 'utf8'));
  const { json } = compileOxlint(loadCatalog(repoRoot), spec, 'nextjs');
  assert.match(json, /^\s*\/\/ TYPES-021: /m);
  const config = JSON.parse(noComments(json));
  assert.ok(config.plugins.includes('vitest'));
  assert.equal(config.rules['vitest/expect-expect'], 'error');
  assert.deepEqual(Object.keys(config.rules['vitest/no-restricted-matchers'][1]), ['toBeDefined', 'toBeTruthy', 'toBeFalsy']);
  assert.equal(config.rules['vitest/no-restricted-matchers'][0], 'error');
});

test('Oxlint proof config: the proof turns the default categories off, and the fragment does not', () => {
  const group = { ids: ['N-001'], texts: ['N-001: r'], plugins: ['react'], rules: [['react/button-has-type', 'error']], exempt: [] };
  assert.match(renderOxlint([group], { proof: true }), /"categories": \{ "correctness": "off" \}/);
  assert.doesNotMatch(renderOxlint([group]), /categories/);
});

test('Oxlint parse: a report counts rule diagnostics per file, a syntax error has no rule, and no report is a crash', () => {
  const parsed = parseOxlint(oxReport([{ code: 'a(b)', filename: 'X.tsx' }, { code: 'a(b)', filename: 'X.tsx' }, { code: null, filename: 'Y.tsx' }]));
  assert.deepEqual(parsed.files, { 'X.tsx': { hits: 2, unparsed: false }, 'Y.tsx': { hits: 0, unparsed: true } });
  assert.equal(parseOxlint({ stdout: '', stderr: 'Failed to parse configuration file.\nmore' }).crashed, 'Failed to parse configuration file.');
  assert.match(parseOxlint({ stdout: '', stderr: '' }).crashed, /printed no report/);
});

test('Oxlint judge: bad must trip, good must not, and an example that does not parse is not a result', () => {
  const hit = { hits: 1, unparsed: false };
  const none = { hits: 0, unparsed: false };
  assert.deepEqual(judgeOxlint({ name: 'r', bad: hit, good: none }), { proven: true });
  assert.match(judgeOxlint({ name: 'r', bad: none, good: none }).reason, /bad example trips nothing for r/);
  assert.match(judgeOxlint({ name: 'r', bad: hit, good: hit }).reason, /good example trips r \(1 diagnostic/);
  assert.match(judgeOxlint({ name: 'r', bad: { hits: 0, unparsed: true }, good: none }).reason, /bad example does not parse/);
  assert.match(judgeOxlint({ name: 'r', bad: hit, good: { hits: 0, unparsed: true } }).reason, /good example does not parse/);
  assert.equal(judgeOxlint({ name: 'r', bad: { crashed: 'boom' }, good: none }).crashed, true);
});

test('Oxlint prove: each rule runs alone on both examples with the proof config, and the cross-check reads the other good examples', () => {
  const entrySpec = { plugins: ['react'], rules: { 'react/a': 'error', 'react/b': ['error', { x: 1 }] } };
  const item = { id: 'N-001', entry: oxEntry('N-001', { rule: 'r.', examples: { bad: 'BAD', good: 'fine' } }) };
  const configs = [];
  const run = (job) => {
    configs.push(JSON.parse(noComments(readFileSync(path.join(job.cwd, job.config), 'utf8'))));
    return fakeOxlint(job);
  };
  assert.deepEqual(proveOxlintEntry(item, entrySpec, run), { proven: true });
  assert.deepEqual(configs.map((c) => Object.keys(c.rules)), [['react/a'], ['react/a'], ['react/b'], ['react/b']]);
  assert.deepEqual(configs[2].rules['react/b'], ['error', { x: 1 }]);
  assert.ok(configs.every((c) => c.categories.correctness === 'off' && c.plugins[0] === 'react'));

  const others = [{ id: 'N-002', good: 'fine' }, { id: 'N-003', good: 'a BAD one' }, { id: 'N-004', good: 'BROKEN' }];
  const conflict = proveOxlintEntry(item, entrySpec, fakeOxlint, others);
  assert.equal(conflict.proven, false);
  assert.deepEqual(conflict.conflicts, ['N-003']);
  assert.match(conflict.reason, /trip on the good example of N-003/);
  assert.deepEqual(proveOxlintEntry(item, entrySpec, fakeOxlint, [others[0]]), { proven: true });

  const trips = oxEntry('N-001', { rule: 'r.', examples: { bad: 'BAD', good: 'BAD too' } });
  assert.match(proveOxlintEntry({ id: 'N-001', entry: trips }, ALT, fakeOxlint).reason, /good example trips jsx-a11y\/alt-text/);
  assert.match(proveOxlintEntry({ id: 'N-001', entry: oxEntry('N-001') }, ALT, fakeOxlint).reason, /No examples yet/);
  assert.match(proveOxlintEntry({ id: 'N-001', entry: oxEntry('N-001', { examples: { bad: 'BAD' } }) }, ALT, fakeOxlint).reason, /no good example/);
  const crashed = proveOxlintEntry(item, ALT, () => ({ stdout: '', stderr: 'boom\n', status: 2 }));
  assert.equal(crashed.crashed, true);
  assert.match(crashed.reason, /Oxlint could not run the rule jsx-a11y\/alt-text: boom/);
});

test('Oxlint prove: statuses follow the proof, a stale one is a mismatch, and --write fixes it', (t) => {
  const catalogEntries = [
    oxEntry('N-001', { rule: 'r.', checks: OX_DRAFT, examples: { bad: 'BAD', good: 'fine' } }),
    oxEntry('N-002', { rule: 'r.', checks: OX_DRAFT }),
  ];
  const spec = { entries: { 'N-001': ALT, 'N-002': { draft: 'a set, not one rule' } } };
  const root = makeRoot(t, catalogEntries, { entries: {} }, { oxlint: spec });
  const noPhp = () => ({ stdout: JSON.stringify({ totalViolations: 0, details: {} }), stderr: '' });
  const stale = prove(root, {}, noPhp, { oxlint: fakeOxlint });
  assert.equal(stale.code, 1);
  assert.match(stale.lines.join('\n'), /N-001: catalog status is "draft" but the proof says "verified"/);
  const written = prove(root, { write: true }, noPhp, { oxlint: fakeOxlint });
  assert.equal(written.code, 0);
  assert.match(written.lines.join('\n'), /N-001: Oxlint status set to verified/);
  assert.match(written.lines.join('\n'), /N-002: Oxlint draft reason: a set, not one rule/);
  assert.equal(loadCatalog(root).byTool.Oxlint.get('N-001').check.status, 'verified');
  assert.deepEqual(prove(root, {}, noPhp, { oxlint: fakeOxlint }), { lines: ['prove ok: Oxlint 1 verified, 1 draft of 2'], code: 0 });
  const crash = prove(root, { write: true }, noPhp, { oxlint: () => ({ stdout: '', stderr: 'bad config', status: 2 }) });
  assert.equal(crash.code, 1);
  assert.match(crash.lines.join('\n'), /N-001: Oxlint could not run the rule jsx-a11y\/alt-text: bad config/);
});

test('Oxlint install: the pin is an exact version the catalog names, and a failed install says what prove needs', () => {
  assert.match(OXLINT_VERSION, /^\d+\.\d+\.\d+$/);
  const dir = path.join(repoRoot, 'kanon', 'catalog');
  const catalogText = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.ok(catalogText.includes(`Oxlint ${OXLINT_VERSION.replace(/\.\d+$/, '')} lists`), 'the catalog names the pinned Oxlint minor');
  const saved = process.env.PATH;
  process.env.PATH = '/nonexistent';
  try {
    const failed = installOxlint();
    assert.match(failed.error, /npm is missing or not on PATH/);
    assert.match(failed.error, /prove needs Node, npm and the network/);
  } finally {
    process.env.PATH = saved;
  }
});

// ---- Oxlint: JS plugins and type-aware rules -----------------------------------------------

const PACKAGES = { 'oxlint-tsgolint': '7.0.2007', '@tanstack/eslint-plugin-query': '5.108.7', 'vite-plus': '1.10.0' };
const TYPED = { plugins: ['typescript'], typeAware: true, rules: { 'typescript/no-unnecessary-condition': 'error' } };
const PLUGGED = { jsPlugins: ['@tanstack/eslint-plugin-query', 'vite-plus/oxlint-plugin'], rules: { '@tanstack/query/exhaustive-deps': 'error', 'vite-plus/prefer-vite-plus-imports': 'error' } };
const oxCatalog = (ids) => ({ ids: new Set(ids), byTool: { Oxlint: new Map(ids.map((id) => [id, {}])) }, dupesByTool: { Oxlint: new Set() } });

test('Oxlint spec check: files on a Next.js entry is refused, and a bracket glob says Oxlint reads it as a character class', () => {
  const item = (scope) => ({ entry: { rule: 'r.', status: 'active', family: 'tooling', scope }, check: { status: 'verified' } });
  const catalog = { ids: new Set(['N-001', 'N-002']), byTool: { Oxlint: new Map([['N-001', item('nextjs')], ['N-002', item('node')]]) }, dupesByTool: { Oxlint: new Set() } };
  const rules = { rules: { 'no-debugger': 'error' } };
  const text = checkOxlintSpec({ entries: { 'N-001': { ...rules, files: ['src/**'] }, 'N-002': { ...rules, files: ['app/[id]/**'] } } }, catalog, 'oxlint.json').join('\n');
  assert.match(text, /N-001: "files" is not read for a Next.js entry/);
  assert.doesNotMatch(text, /N-002: "files" is not read/);
  assert.match(text, /N-002: files app\/\[id\]\/\*\* .*character class.*use \*/);
  assert.deepEqual(checkOxlintSpec({ entries: { 'N-001': { ...rules, exempt: ['src/**'] }, 'N-002': { draft: 'x' } } }, catalog, 'oxlint.json'), []);
});

test('Oxlint spec check: packages hold exact versions, jsPlugins map to a package, typeAware needs oxlint-tsgolint', () => {
  const catalog = oxCatalog(['N-001', 'N-002']);
  const ok = { packages: PACKAGES, entries: { 'N-001': TYPED, 'N-002': PLUGGED } };
  assert.deepEqual(checkOxlintSpec(ok, catalog, 'oxlint.json'), []);

  assert.equal(packageOfSpecifier('@tanstack/eslint-plugin-query'), '@tanstack/eslint-plugin-query');
  assert.equal(packageOfSpecifier('@scope/pkg/sub/file'), '@scope/pkg');
  assert.equal(packageOfSpecifier('vite-plus/oxlint-plugin'), 'vite-plus');
  assert.equal(packageOfSpecifier('plain'), 'plain');

  const ranges = checkOxlintSpec({ packages: { a: '^1.0.0', b: '1.2', c: 3, d: '1.2.3' }, entries: {} }, oxCatalog([]), 'oxlint.json').join('\n');
  assert.match(ranges, /package a must have an exact version such as 1\.2\.3, not "\^1\.0\.0"/);
  assert.match(ranges, /package b must have an exact version/);
  assert.match(ranges, /package c must have an exact version/);
  assert.doesNotMatch(ranges, /package d/);
  assert.match(checkOxlintSpec({ packages: ['x'], entries: {} }, oxCatalog([]), 'oxlint.json').join('\n'), /"packages" must be an object/);

  const bad = {
    packages: { 'vite-plus': '1.10.0' },
    entries: {
      'N-001': { rules: { 'a/b': 'error' }, jsPlugins: ['@tanstack/eslint-plugin-query', 'vite-plus/oxlint-plugin'], typeAware: true },
      'N-002': { rules: { 'a/c': 'error' }, jsPlugins: 'vite-plus/oxlint-plugin', typeAware: 'yes' },
    },
  };
  const text = checkOxlintSpec(bad, catalog, 'oxlint.json').join('\n');
  assert.match(text, /N-001: jsPlugins @tanstack\/eslint-plugin-query needs the package @tanstack\/eslint-plugin-query in "packages" of oxlint\.json/);
  assert.doesNotMatch(text, /N-001: jsPlugins vite-plus/);
  assert.match(text, /N-001: "typeAware" needs the package oxlint-tsgolint in "packages"/);
  assert.match(text, /N-002: "jsPlugins" must be a non-empty list of package specifiers/);
  assert.match(text, /N-002: "typeAware" must be true when present/);
  assert.match(checkOxlintSpec({ entries: { 'N-001': { rules: { 'a/b': 'error' }, jsPlugins: ['x/y'] } } }, catalog, 'oxlint.json').join('\n'), /needs the package x in "packages"/);
});

test('spec check: a package name that npm would read as a flag, a URL or a path is refused by all three Node specs, and prove stops on it before npm runs', (t) => {
  const catalog = oxCatalog([]);
  const named = (name) => ({ packages: { [name]: '1.0.0' }, entries: {} });
  const checks = [checkOxlintSpec, checkTscSpec, checkVitestSpec];
  const empty = { ...catalog, byTool: { ...catalog.byTool, tsc: new Map(), Vitest: new Map() }, dupesByTool: { ...catalog.dupesByTool, tsc: new Set(), Vitest: new Set() } };
  for (const name of ['--registry=x', '--force', '-g', 'https://example.test/x.tgz', 'git+ssh://example.test/x', 'npm:zod', 'user/repo', '.', '..', './x.js', '@scope', '@a/b/c', '@.a/b', '@a/.b', '@a/-b', '_x', 'a b', 'zod@file:..', '']) {
    for (const check of checks) assert.deepEqual(check(named(name), empty, 'x.json'), [`x.json: package ${JSON.stringify(name)} is not an npm package name such as zod or @nestjs/common`], name);
  }
  for (const name of ['zod', 'oxlint-tsgolint', '@nestjs/common', '@types/node', 'vite-plus', 'socket.io', 'a_b', '7zip-bin']) {
    for (const check of checks) assert.deepEqual(check(named(name), empty, 'x.json'), [], name);
  }
  const shape = 'must be a package name and then segments of letters, digits, ".", "_" and "-", none of them . or .., or it can leave the package';
  const plugin = (specifier, packages) => checkOxlintSpec({ packages, entries: { 'N-001': { rules: { 'a/b': 'error' }, jsPlugins: [specifier] } } }, oxCatalog(['N-001']), 'x.json');
  assert.deepEqual(plugin('./x.js', { '.': '1.0.0' }), ['x.json: package "." is not an npm package name such as zod or @nestjs/common', `N-001: jsPlugins ./x.js ${shape}`]);
  for (const rest of ['../../x.js', '%2e%2e/%2E./x.js', '..\\..\\x.js', 'a\\b.js', '.', '..', '', 'a//b.js', 'a b.js', 'a.js?x', 'a.js#x', 'caf\u00e9.js']) {
    assert.deepEqual(plugin(`zod/${rest}`, { zod: '4.0.0' }), [`N-001: jsPlugins zod/${rest} ${shape}`]);
  }
  for (const rest of ['', '/v4', '/lib/rules.v2/index_a-b.cjs', '/.hidden/..a']) assert.deepEqual(plugin(`zod${rest}`, { zod: '4.0.0' }), [], rest);

  const bin = mkdtempSync(path.join(tmpdir(), 'kanon-compile-npm-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\necho "$@" >> '${path.join(bin, 'ran')}'\nexit 1\n`);
  chmodSync(path.join(bin, 'npm'), 0o755);
  const root = makeRoot(t, [entry('N-001', 'Oxlint', { scope: 'node', examples: { bad: 'b', good: 'g' } })], { entries: {} }, { oxlint: { packages: { '--registry=x': '1.0.0' }, entries: { 'N-001': { rules: { 'no-console': 'error' }, needs: ['--registry=x'] } } } });
  const run = cliWith({ env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } }, 'prove', '--root', root);
  assert.equal(run.code, 1);
  assert.match(run.out, /package "--registry=x" is not an npm package name/);
  assert.equal(existsSync(path.join(bin, 'ran')), false, 'npm did not run');
});

test('Oxlint render: jsPlugins are written once in a stable order and options.typeAware only when an entry needs it', () => {
  const plain = { ids: ['N-001'], texts: ['N-001: r'], plugins: ['react'], rules: [['react/button-has-type', 'error']], exempt: [] };
  const typed = { ...plain, ids: ['N-002'], texts: ['N-002: r'], plugins: ['typescript'], typeAware: true, jsPlugins: ['vite-plus/oxlint-plugin', '@tanstack/eslint-plugin-query'], rules: [['typescript/unbound-method', 'error']] };
  const other = { ...plain, ids: ['N-003'], texts: ['N-003: r'], jsPlugins: ['vite-plus/oxlint-plugin'], rules: [['vite-plus/prefer-vite-plus-imports', 'error']] };
  for (const proof of [false, true]) {
    const config = JSON.parse(noComments(renderOxlint([plain, typed, other], { proof })));
    assert.deepEqual(config.jsPlugins, ['@tanstack/eslint-plugin-query', 'vite-plus/oxlint-plugin']);
    assert.deepEqual(config.options, { typeAware: true });
    assert.deepEqual(config.plugins, ['react', 'typescript']);
    assert.equal(config.typeAware, undefined);
  }
  const without = JSON.parse(noComments(renderOxlint([plain, other])));
  assert.equal(without.options, undefined);
  assert.deepEqual(without.jsPlugins, ['vite-plus/oxlint-plugin']);
  const none = JSON.parse(noComments(renderOxlint([plain])));
  assert.equal(none.options, undefined);
  assert.equal(none.jsPlugins, undefined);
});

test('Oxlint extras: only the packages the entries in scope need are named, and an oxlint-only scope needs none', () => {
  const spec = { packages: PACKAGES, entries: { 'N-001': TYPED, 'N-002': PLUGGED, 'N-003': ALT, 'N-004': { draft: 'x' }, 'N-005': { rules: { 'a/b': 'error' }, jsPlugins: ['vite-plus/oxlint-plugin'] } } };
  assert.deepEqual(oxlintExtras(spec, ['N-003', 'N-004']), []);
  assert.deepEqual(oxlintExtras(spec, ['N-001']), ['oxlint-tsgolint@7.0.2007']);
  assert.deepEqual(oxlintExtras(spec, ['N-005']), ['vite-plus@1.10.0']);
  assert.deepEqual(oxlintExtras(spec, ['N-002', 'N-001', 'N-005']), ['@tanstack/eslint-plugin-query@5.108.7', 'oxlint-tsgolint@7.0.2007', 'vite-plus@1.10.0']);
  assert.deepEqual(oxlintExtras({ entries: {} }, ['N-001']), []);
});

test('Oxlint compile: a JS plugin and a type-aware entry reach the fragment as jsPlugins and options.typeAware', (t) => {
  const entries = [
    oxEntry('N-001', { rule: 'No needless condition.' }),
    oxEntry('N-002', { rule: 'Plugins.' }),
    oxEntry('N-003', { rule: 'Alt.' }),
  ];
  const spec = { packages: PACKAGES, entries: { 'N-001': TYPED, 'N-002': PLUGGED, 'N-003': ALT } };
  const root = makeRoot(t, entries, { entries: {} }, { oxlint: spec });
  const { json } = compileOxlint(loadCatalog(root), spec, 'nextjs');
  assert.deepEqual(JSON.parse(noComments(json)), {
    plugins: ['jsx-a11y', 'typescript'],
    jsPlugins: ['@tanstack/eslint-plugin-query', 'vite-plus/oxlint-plugin'],
    options: { typeAware: true },
    rules: {
      'typescript/no-unnecessary-condition': 'error',
      '@tanstack/query/exhaustive-deps': 'error',
      'vite-plus/prefer-vite-plus-imports': 'error',
      'jsx-a11y/alt-text': ['error', { img: ['Image'] }],
    },
  });
});

// An npm and an oxlint that run offline: npm records its arguments and creates node_modules/.bin/oxlint, which
// records where it ran and reports a diagnostic for a file holding BAD.
function fakeNpmPath(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-fake-npm-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const record = path.join(dir, 'record.json');
  const oxlintBody = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const files = process.argv.slice(2).filter((a) => /\\.tsx$/.test(a));
const runs = fs.existsSync(${JSON.stringify(record)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(record)}, 'utf8')) : { npm: [], runs: [] };
runs.runs.push({ cwd: process.cwd(), tsconfig: fs.existsSync('tsconfig.json'), path: process.env.PATH.split(path.delimiter)[0] });
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(runs));
const diagnostics = files.filter((f) => fs.readFileSync(f, 'utf8').includes('BAD')).map((f) => ({ code: 'x(y)', filename: f }));
process.stdout.write(JSON.stringify({ diagnostics }));
`;
  const npmBody = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const prefix = args[args.indexOf('--prefix') + 1];
fs.mkdirSync(path.join(prefix, 'node_modules', '.bin'), { recursive: true });
fs.writeFileSync(path.join(prefix, 'node_modules', '.bin', 'oxlint'), ${JSON.stringify(oxlintBody)}, { mode: 0o755 });
const runs = fs.existsSync(${JSON.stringify(record)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(record)}, 'utf8')) : { npm: [], runs: [] };
runs.npm.push(args);
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(runs));
`;
  writeFileSync(path.join(dir, 'npm'), npmBody);
  chmodSync(path.join(dir, 'npm'), 0o755);
  return { dir, read: () => JSON.parse(readFileSync(record, 'utf8')) };
}

test('Oxlint prove: one npm install names oxlint and only the extras the entries being proved need, and runs happen under it', (t) => {
  const withExamples = { rule: 'r.', checks: OX_DRAFT, examples: { bad: 'BAD', good: 'fine' } };
  const spec = { packages: PACKAGES, entries: { 'N-001': TYPED, 'N-002': PLUGGED, 'N-003': ALT } };
  const noPhp = () => ({ stdout: JSON.stringify({ totalViolations: 0, details: {} }), stderr: '' });
  const root = makeRoot(t, [oxEntry('N-001', withExamples), oxEntry('N-002', withExamples), oxEntry('N-003', withExamples)], { entries: {} }, { oxlint: spec });
  const savedPath = process.env.PATH;
  const runCase = (only) => {
    const fake = fakeNpmPath(t);
    process.env.PATH = `${fake.dir}${path.delimiter}${savedPath}`;
    try {
      const result = prove(root, { only: new Set(only) }, noPhp);
      return { result, ...fake.read() };
    } finally {
      process.env.PATH = savedPath;
    }
  };
  const base = ['--no-audit', '--no-fund', '--ignore-scripts'];
  const alt = runCase(['N-003']);
  assert.equal(alt.npm.length, 1);
  assert.deepEqual(alt.npm[0].slice(3), [`oxlint@${OXLINT_VERSION}`, ...base]);
  const typed = runCase(['N-001']);
  assert.deepEqual(typed.npm[0].slice(3), [`oxlint@${OXLINT_VERSION}`, 'oxlint-tsgolint@7.0.2007', ...base]);
  const all = runCase(['N-001', 'N-002', 'N-003']);
  assert.equal(all.npm.length, 1);
  assert.deepEqual(all.npm[0].slice(3), [`oxlint@${OXLINT_VERSION}`, '@tanstack/eslint-plugin-query@5.108.7', 'oxlint-tsgolint@7.0.2007', 'vite-plus@1.10.0', ...base]);
  const prefix = all.npm[0][1] === '--prefix' ? all.npm[0][2] : undefined;
  assert.ok(prefix);
  assert.ok(all.runs.length > 0);
  const realPrefix = path.join(realpathSync(path.dirname(prefix)), path.basename(prefix));
  for (const run of all.runs) {
    assert.ok(run.cwd.startsWith(`${realPrefix}${path.sep}`), `${run.cwd} is under ${realPrefix}`);
    assert.equal(run.tsconfig, true);
    assert.equal(run.path, path.join(prefix, 'node_modules', '.bin'));
  }
  assert.equal(existsSync(prefix), false, 'the install folder is removed when the proof ends');
});

test('Oxlint prove: a run folder holds a strict tsconfig.json and sits under the folder it is given', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'kanon-compile-base-'));
  try {
    const seen = [];
    const run = (job) => {
      const tsconfig = JSON.parse(readFileSync(path.join(job.cwd, 'tsconfig.json'), 'utf8'));
      seen.push({ cwd: job.cwd, strict: tsconfig.compilerOptions.strict });
      return fakeOxlint(job);
    };
    const item = { id: 'N-001', entry: oxEntry('N-001', { rule: 'r.', examples: { bad: 'BAD', good: 'fine' } }) };
    assert.deepEqual(proveOxlintEntry(item, ALT, run, [], { dir: base }), { proven: true });
    assert.ok(seen.length >= 2);
    assert.ok(seen.every((s) => path.dirname(s.cwd) === base && s.strict === true));
    assert.deepEqual(readdirSync(base), [], 'the run folders are removed');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Oxlint prove: Oxlint that cannot find tsgolint prints text and exits 1, which is a crash and no result', () => {
  const missing = 'Failed to find type-aware linter executable. Install oxlint-tsgolint or set OXLINT_TSGOLINT_PATH.';
  const run = () => ({ stdout: `${missing}\n`, stderr: '', status: 1 });
  assert.equal(parseOxlint(run()).crashed, missing);
  const item = { id: 'N-001', entry: oxEntry('N-001', { rule: 'r.', examples: { bad: 'BAD', good: 'fine' } }) };
  const result = proveOxlintEntry(item, TYPED, run);
  assert.equal(result.proven, false);
  assert.equal(result.crashed, true);
  assert.match(result.reason, /Oxlint could not run the rule typescript\/no-unnecessary-condition: Failed to find type-aware linter executable/);
});

test('Oxlint packages: kanon-compile SKILL.md names every pinned package with its version', () => {
  const spec = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/kanon-compile/oxlint.json'), 'utf8'));
  const skill = readFileSync(path.join(repoRoot, 'kanon/kanon-compile/SKILL.md'), 'utf8');
  assert.deepEqual(Object.keys(spec.packages).sort(), ['@tanstack/eslint-plugin-query', 'oxlint-tsgolint', 'vite-plus']);
  for (const [name, version] of Object.entries(spec.packages)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, name);
    assert.ok(skill.includes(`${name}@${version}`), `SKILL.md names ${name}@${version}`);
  }
  assert.ok(skill.includes(`oxlint@${OXLINT_VERSION}`));
});

test('Oxlint compile: the real catalog and spec put TOOLING-005, TOOLING-011 and TYPES-022 in the fragment with their plugins and options', () => {
  const spec = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/kanon-compile/oxlint.json'), 'utf8'));
  const { json } = compileOxlint(loadCatalog(repoRoot), spec, 'nextjs');
  for (const id of ['TOOLING-005', 'TOOLING-011', 'TYPES-022']) assert.match(json, new RegExp(`^\\s*// ${id}: `, 'm'));
  const config = JSON.parse(noComments(json));
  assert.deepEqual(config.jsPlugins, ['@tanstack/eslint-plugin-query', 'vite-plus/oxlint-plugin']);
  assert.deepEqual(config.options, { typeAware: true });
  assert.ok(config.plugins.includes('typescript'));
  for (const rule of ['exhaustive-deps', 'no-rest-destructuring', 'stable-query-client', 'no-unstable-deps', 'infinite-query-property-order', 'mutation-property-order']) {
    assert.equal(config.rules[`@tanstack/query/${rule}`], 'error', rule);
  }
  assert.equal(config.rules['@tanstack/query/prefer-query-options'], undefined);
  assert.equal(config.rules['typescript/no-unnecessary-condition'], 'error');
  assert.equal(config.rules['typescript/unbound-method'], 'error');
  assert.equal(config.rules['vite-plus/prefer-vite-plus-imports'], 'error');
});

// ---- --only and --check on phparkitect and phpstan ----------------------------------------------

const VERIFIED = (tool) => [{ tool, coverage: 'c', status: 'verified' }];
const FINAL = (name) => ({ that: [{ HaveNameMatching: [name] }], should: [{ IsFinal: [] }] });
const PER = (param, name) => ({ per: param, that: [{ ResideInOneOfTheseNamespaces: ['{item}'] }], should: [{ HaveNameMatching: [name] }] });

const SEL_ARK_ENTRIES = [
  entry('X-001', 'PHPArkitect', { rule: 'First.', checks: VERIFIED('PHPArkitect') }),
  entry('X-002', 'PHPArkitect', { rule: 'Twin of one.', checks: VERIFIED('PHPArkitect') }),
  entry('X-003', 'PHPArkitect', { rule: 'Third.', checks: VERIFIED('PHPArkitect') }),
  entry('X-004', 'PHPArkitect', { checks: [{ tool: 'PHPArkitect', coverage: 'c', status: 'draft' }] }),
  entry('X-005', 'PHPArkitect', { checks: VERIFIED('PHPArkitect'), status: 'candidate' }),
  entry('X-006', 'PHPArkitect', { checks: VERIFIED('PHPArkitect'), scope: 'symfony' }),
  entry('X-007', 'PHPStan', { checks: VERIFIED('PHPStan') }),
  entry('X-008', 'PHPArkitect', { rule: 'Per module.', checks: VERIFIED('PHPArkitect') }),
  entry('X-009', 'PHPArkitect', { rule: 'Two parts.', checks: VERIFIED('PHPArkitect') }),
  entry('X-010', 'PHPArkitect', { rule: 'Two params.', checks: VERIFIED('PHPArkitect') }),
];
const SEL_ARK_SPEC = {
  params: { modules: 'Modules.', apps: 'Apps.' },
  entries: {
    'X-001': { rules: [FINAL('*A')] },
    'X-002': { rules: [FINAL('*A')] },
    'X-003': { rules: [FINAL('*C')] },
    'X-004': { rules: [FINAL('*D')] },
    'X-005': { rules: [FINAL('*E')] },
    'X-006': { rules: [FINAL('*F')] },
    'X-008': { rules: [PER('modules', '*M')] },
    'X-009': { rules: [FINAL('*N'), PER('apps', '*P')] },
    'X-010': { rules: [{ that: [{ ResideInOneOfTheseNamespaces: ['{modules}'] }], should: [{ ResideInOneOfTheseNamespaces: ['{apps}'] }] }] },
  },
};

const SEL_STAN_ENTRIES = [
  entry('S-001', 'PHPStan', { rule: 'First.', checks: VERIFIED('PHPStan') }),
  entry('S-002', 'PHPStan', { rule: 'Twin of one.', checks: VERIFIED('PHPStan') }),
  entry('S-003', 'PHPStan', { rule: 'Third.', checks: VERIFIED('PHPStan') }),
  entry('S-004', 'PHPStan', { checks: VERIFIED('PHPStan'), status: 'candidate' }),
  entry('S-005', 'PHPStan', { checks: VERIFIED('PHPStan'), scope: 'symfony' }),
  entry('S-006', 'PHPStan', { rule: 'Needs a param.', checks: VERIFIED('PHPStan') }),
  entry('S-007', 'PHPStan', { checks: [{ tool: 'PHPStan', coverage: 'c', status: 'draft' }] }),
  entry('S-008', 'PHPArkitect', { checks: VERIFIED('PHPArkitect') }),
  entry('S-009', 'PHPStan', { rule: 'No spec items.', checks: VERIFIED('PHPStan') }),
];
const stanFn = (name) => ({ disallowed: { disallowedFunctionCalls: [{ function: name }] } });
const SEL_STAN_SPEC = {
  entries: {
    'S-001': stanFn('a()'),
    'S-002': stanFn('a()'),
    'S-003': stanFn('c()'),
    'S-004': stanFn('d()'),
    'S-005': stanFn('e()'),
    'S-006': { disallowed: { disallowedFunctionCalls: [{ function: 'f()' }], disallowedNamespaces: [{ namespace: ['{ns}'] }] } },
    'S-007': stanFn('g()'),
    'S-009': { disallowed: {} },
  },
};

function selRoot(t) {
  const root = makeRoot(t, [...SEL_ARK_ENTRIES, ...SEL_STAN_ENTRIES], SEL_ARK_SPEC, { phpstan: SEL_STAN_SPEC });
  const params = path.join(root, 'params.json');
  writeFileSync(params, '{}');
  return { root, params, ark: path.join(root, 'rules.php'), stan: path.join(root, 'kanon.neon') };
}
const idComments = (text) => [...text.matchAll(/^\s*(?:\/\/|#) ([A-Z]+-\d+(?:, [A-Z]+-\d+)*)$/gm)].flatMap((m) => m[1].split(', '));
const runTool = (r, tool, ids, ...more) => cli(tool, '--stack', 'laravel', '--params', r.params, '--out', tool === 'phpstan' ? r.stan : r.ark, '--root', r.root, ...(ids === undefined ? [] : ['--only', ids]), ...more);

test('--only writes just the named rules, and a merged twin leaks into no comment, because or message', (t) => {
  const r = selRoot(t);
  const ark = runTool(r, 'phparkitect', 'X-001,X-003');
  assert.equal(ark.code, 0, ark.out);
  const php = readFileSync(r.ark, 'utf8');
  assert.deepEqual(idComments(php), ['X-001', 'X-003']);
  assert.doesNotMatch(php, /X-002|\*E|\*F/);
  assert.match(ark.out, /wrote .*rules\.php: 2 rule\(s\) from 2 check\(s\)/);
  assert.equal(runTool(r, 'phparkitect', 'X-002').code, 0);
  assert.deepEqual(idComments(readFileSync(r.ark, 'utf8')), ['X-002']);
  assert.doesNotMatch(readFileSync(r.ark, 'utf8'), /X-001/);

  const stan = runTool(r, 'phpstan', 'S-001,S-003');
  assert.equal(stan.code, 0, stan.out);
  const neon = readFileSync(r.stan, 'utf8');
  assert.deepEqual(idComments(neon), ['S-001', 'S-003']);
  assert.doesNotMatch(neon, /S-002/);
  assert.equal(runTool(r, 'phpstan', 'S-002').code, 0);
  assert.doesNotMatch(readFileSync(r.stan, 'utf8'), /S-001/);
});

test('--only with the twin and the original named keeps the merged group, and the order of the IDs does not matter', (t) => {
  const r = selRoot(t);
  assert.equal(runTool(r, 'phparkitect', 'X-003,X-002,X-001').code, 0);
  const first = readFileSync(r.ark, 'utf8');
  assert.deepEqual(idComments(first), ['X-001', 'X-002', 'X-003']);
  assert.match(first, /\/\/ X-001, X-002\n/);
  assert.equal(runTool(r, 'phparkitect', 'X-001,X-002,X-003').code, 0);
  assert.equal(readFileSync(r.ark, 'utf8'), first);
  assert.equal(runTool(r, 'phpstan', 'S-003,S-001').code, 0);
  const neon = readFileSync(r.stan, 'utf8');
  assert.equal(runTool(r, 'phpstan', 'S-001,S-003').code, 0);
  assert.equal(readFileSync(r.stan, 'utf8'), neon);
});

test('--only: every problem of every named ID gets a line, and nothing is written', (t) => {
  const r = selRoot(t);
  writeFileSync(r.ark, 'KEEP\n');
  writeFileSync(r.stan, 'KEEP\n');
  const ark = runTool(r, 'phparkitect', 'X-001,NOPE-1,X-007,X-004,X-005,X-006,X-008,X-009');
  assert.equal(ark.code, 1);
  const lines = ark.out.trim().split('\n');
  assert.deepEqual(lines, [
    'NOPE-1: not an ID in the catalog',
    'X-004: the PHPArkitect check is "draft", not verified',
    'X-005: the entry is "candidate", not active',
    'X-006: is outside the laravel stack',
    'X-007: has no PHPArkitect check',
    'X-008: no value for parameter "modules"',
    'X-009: no value for parameter "apps"',
  ].sort());
  assert.equal(readFileSync(r.ark, 'utf8'), 'KEEP\n');

  const stan = runTool(r, 'phpstan', 'S-001,S-004,S-005,S-006,S-007,S-008,S-009');
  assert.equal(stan.code, 1);
  assert.deepEqual(stan.out.trim().split('\n'), [
    'S-004: the entry is "candidate", not active',
    'S-005: is outside the laravel stack',
    'S-006: no value for parameter "ns"',
    'S-007: the PHPStan check is "draft", not verified',
    'S-008: has no PHPStan check',
    'S-009: compiled to nothing although no parameter is missing',
  ]);
  assert.equal(readFileSync(r.stan, 'utf8'), 'KEEP\n');
});

test('--only: an ID that is both a draft check and not active gets a line for each', (t) => {
  const entries = [entry('X-001', 'PHPArkitect', { status: 'candidate' })];
  const root = makeRoot(t, entries, { entries: { 'X-001': { rules: [FINAL('*')] } } });
  const params = path.join(root, 'p.json');
  writeFileSync(params, '{}');
  const run = cli('phparkitect', '--stack', 'laravel', '--params', params, '--out', path.join(root, 'o.php'), '--only', 'X-001', '--root', root);
  assert.equal(run.code, 1);
  assert.deepEqual(run.out.trim().split('\n'), ['X-001: the entry is "candidate", not active', 'X-001: the PHPArkitect check is "draft", not verified']);
});

test('--only: partial params fail, and pass when every value is given, an empty list included', (t) => {
  const r = selRoot(t);
  const give = (value) => writeFileSync(r.params, JSON.stringify(value));
  give({ modules: ['Billing'] });
  const partial = runTool(r, 'phparkitect', 'X-009');
  assert.equal(partial.code, 1);
  assert.match(partial.out, /X-009: no value for parameter "apps"/);
  assert.equal(existsSync(r.ark), false);
  give({ modules: ['Billing'], apps: [] });
  const done = runTool(r, 'phparkitect', 'X-008,X-009');
  assert.equal(done.code, 0, done.out);
  assert.match(readFileSync(r.ark, 'utf8'), /HaveNameMatching\('\*N'\)/);
  give({ ns: ['Evil\\*'] });
  assert.equal(runTool(r, 'phpstan', 'S-006').code, 0);
  assert.match(readFileSync(r.stan, 'utf8'), /Evil/);
});

test('--only: a per list that is empty leaves no rule, and the ID is reported instead of vanishing', (t) => {
  const r = selRoot(t);
  writeFileSync(r.params, JSON.stringify({ modules: [] }));
  const run = runTool(r, 'phparkitect', 'X-008');
  assert.equal(run.code, 1);
  assert.equal(run.out.trim(), 'X-008: compiled to nothing although no parameter is missing');
  assert.equal(existsSync(r.ark), false);
  writeFileSync(r.params, JSON.stringify({ modules: [], apps: ['Web'] }));
  assert.equal(runTool(r, 'phparkitect', 'X-009').code, 0);
});

test('--only "" and --only , name nothing: a usage error for phparkitect and phpstan, prove is unchanged', (t) => {
  const r = selRoot(t);
  for (const tool of ['phparkitect', 'phpstan']) {
    for (const value of ['', ',']) {
      const run = runTool(r, tool, value);
      assert.equal(run.code, 2, `${tool} "${value}"`);
      assert.match(run.err, /usage: compile\.mjs/);
    }
  }
  assert.equal(existsSync(r.ark), false);
  assert.equal(existsSync(r.stan), false);
  assert.notEqual(cli('prove', '--only', '', '--root', r.root).code, 2);
});

test('deptrac and oxlint reject --only and --check with the usage error', (t) => {
  const r = selRoot(t);
  const out = path.join(r.root, 'x');
  for (const extra of [['--only', 'X-001'], ['--check']]) {
    const dep = cli('deptrac', '--stack', 'laravel', '--params', r.params, '--out', out, '--root', r.root, ...extra);
    assert.equal(dep.code, 2, extra.join(' '));
    assert.match(dep.err, /usage: compile\.mjs/);
    const ox = cli('oxlint', '--stack', 'nextjs', '--out', out, '--root', r.root, ...extra);
    assert.equal(ox.code, 2, extra.join(' '));
  }
  assert.equal(existsSync(out), false);
});

const snapshot = (file) => ({ text: readFileSync(file, 'utf8'), mtime: statSync(file).mtimeMs });

test('--check: a fresh file exits 0, an edited one exits 1 with the first differing line, a missing one is not created', (t) => {
  const r = selRoot(t);
  for (const [tool, file, ids] of [['phparkitect', r.ark, 'X-001,X-003'], ['phpstan', r.stan, 'S-001,S-003']]) {
    for (const only of [ids, undefined]) {
      assert.equal(runTool(r, tool, only).code, 0);
      const before = snapshot(file);
      const fresh = runTool(r, tool, only, '--check');
      assert.equal(fresh.code, 0, fresh.out);
      assert.match(fresh.out, new RegExp(`${path.basename(file).replace('.', '\\.')} is current: \\d+ (rule|item)\\(s\\) from \\d+ check\\(s\\)`));
      assert.deepEqual(snapshot(file), before);

      const lines = before.text.split('\n');
      lines[5] += ' edited';
      writeFileSync(file, lines.join('\n'));
      const edited = snapshot(file);
      const stale = runTool(r, tool, only, '--check');
      assert.equal(stale.code, 1);
      assert.match(stale.out, /is not current: line 6 differs/);
      assert.match(stale.out, /without --check/);
      assert.deepEqual(snapshot(file), edited);

      rmSync(file);
      const missing = runTool(r, tool, only, '--check');
      assert.equal(missing.code, 1);
      assert.match(missing.out, /does not exist: running the same command without --check writes it/);
      assert.doesNotMatch(missing.out + missing.err, /ENOENT/);
      assert.equal(existsSync(file), false);
    }
  }
});

test('--check: a longer or shorter file differs at the first extra line, and compile problems exit 1 without touching the file', (t) => {
  const r = selRoot(t);
  assert.equal(runTool(r, 'phparkitect', 'X-001').code, 0);
  const text = readFileSync(r.ark, 'utf8');
  writeFileSync(r.ark, `${text}// extra\n`);
  const longer = runTool(r, 'phparkitect', 'X-001', '--check');
  assert.equal(longer.code, 1);
  assert.match(longer.out, new RegExp(`line ${text.split('\n').length} differs`));
  const before = snapshot(r.ark);
  const bad = runTool(r, 'phparkitect', 'X-001,NOPE-1', '--check');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /NOPE-1: not an ID in the catalog/);
  assert.deepEqual(snapshot(r.ark), before);
});

test('the same command gives the same bytes from another cwd, another TZ and LANG, and a copied root at another path', (t) => {
  const r = selRoot(t);
  const copy = mkdtempSync(path.join(tmpdir(), 'kanon-compile-copy-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  cpSync(r.root, path.join(copy, 'elsewhere', 'deeper'), { recursive: true });
  const moved = path.join(copy, 'elsewhere', 'deeper');
  const variants = [
    [{}, r.root],
    [{ cwd: tmpdir() }, r.root],
    [{ env: { ...process.env, TZ: 'Pacific/Kiritimati', LANG: 'tr_TR.UTF-8', LC_ALL: 'tr_TR.UTF-8' } }, r.root],
    [{ cwd: moved }, moved],
  ];
  for (const tool of ['phparkitect', 'phpstan']) {
    const only = tool === 'phpstan' ? 'S-001,S-003' : 'X-003,X-001';
    const texts = variants.map(([spawnOptions, root], i) => {
      const out = path.join(root, `variant-${tool}-${i}`);
      const run = cliWith(spawnOptions, tool, '--stack', 'laravel', '--params', path.join(root, 'params.json'), '--out', out, '--only', only, '--root', root);
      assert.equal(run.code, 0, run.out);
      return readFileSync(out, 'utf8');
    });
    for (const text of texts) {
      assert.equal(text, texts[0], tool);
      assert.doesNotMatch(text, /\/private\/|\/tmp\/|\/var\/|\/Users\/|\d{4}-\d{2}-\d{2}/);
    }
  }
});

// The issue's four lists, run on the real catalog with no params.
const ISSUE_LISTS = [
  ['phparkitect', 'laravel', ['ARCH-014', 'INT-008', 'MD-010']],
  ['phpstan', 'laravel', ['AUTH-004', 'HTTP-009', 'INT-011', 'MD-032', 'PERS-007']],
  ['phparkitect', 'symfony', ['SYM-016', 'SYM-018', 'SYM-030', 'SYM-032', 'SYM-036', 'SYM-067', 'SYM-083']],
  ['phpstan', 'symfony', ['SYM-059', 'SYM-060', 'SYM-096', 'SYM-098']],
];
for (const [tool, stack, ids] of ISSUE_LISTS) {
  test(`the real catalog: ${stack} ${tool} --only the issue's list writes exactly those IDs`, (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-issue-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const params = path.join(dir, 'params.json');
    const out = path.join(dir, 'out');
    writeFileSync(params, '{}');
    const run = cli(tool, '--stack', stack, '--params', params, '--out', out, '--only', ids.join(','), '--root', repoRoot);
    assert.equal(run.code, 0, run.out);
    assert.deepEqual([...new Set(idComments(readFileSync(out, 'utf8')))].sort(), ids);
    assert.equal(cli(tool, '--stack', stack, '--params', params, '--out', out, '--only', [...ids].reverse().join(','), '--check', '--root', repoRoot).code, 0);
  });
}

test('--only on a core check writes its comment only and prints the level note, with and without --check', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-core-'));
  try {
    const params = path.join(dir, 'params.json');
    const out = path.join(dir, 'kanon.neon');
    writeFileSync(params, '{}');
    const args = ['phpstan', '--stack', 'laravel', '--params', params, '--out', out, '--only', 'MD-033', '--root', repoRoot];
    const written = cli(...args);
    assert.equal(written.code, 0, written.out);
    assert.match(written.out, /^note: MD-033 need PHPStan level 6 or higher\./m);
    const neon = readFileSync(out, 'utf8');
    assert.match(neon, /^# MD-033: level 6, identifiers missingType\.iterableValue$/m);
    assert.match(neon, /^parameters:$/m);
    const checked = cli(...args, '--check');
    assert.equal(checked.code, 0, checked.out);
    assert.match(checked.out, /^note: MD-033 need PHPStan level 6/m);
    assert.match(checked.out, /is current: 1 item\(s\) from 1 check\(s\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--only: one ID that lacks two parameters gets a line for each', (t) => {
  const r = selRoot(t);
  const run = runTool(r, 'phparkitect', 'X-010');
  assert.equal(run.code, 1);
  assert.deepEqual(run.out.trim().split('\n'), ['X-010: no value for parameter "modules"', 'X-010: no value for parameter "apps"']);
  assert.equal(existsSync(r.ark), false);
});

test('--only given twice is a usage error for phparkitect and phpstan and touches no file', (t) => {
  const r = selRoot(t);
  writeFileSync(r.ark, 'KEEP\n');
  writeFileSync(r.stan, 'KEEP\n');
  for (const [tool, file, a, b] of [['phparkitect', r.ark, 'X-001', 'X-003'], ['phpstan', r.stan, 'S-001', 'S-003']]) {
    const run = runTool(r, tool, a, '--only', b);
    assert.equal(run.code, 2, tool);
    assert.match(run.err, /usage: compile\.mjs/);
    assert.equal(readFileSync(file, 'utf8'), 'KEEP\n');
  }
});

test('--check compares bytes: CRLF line ends and a missing final newline both make the file stale', (t) => {
  const r = selRoot(t);
  for (const [tool, file, ids] of [['phparkitect', r.ark, 'X-001'], ['phpstan', r.stan, 'S-001']]) {
    assert.equal(runTool(r, tool, ids).code, 0);
    const text = readFileSync(file, 'utf8');
    for (const variant of [text.replace(/\n/g, '\r\n'), text.replace(/\n$/, '')]) {
      writeFileSync(file, variant);
      const run = runTool(r, tool, ids, '--check');
      assert.equal(run.code, 1, tool);
      assert.match(run.out, /is not current/);
      assert.equal(readFileSync(file, 'utf8'), variant);
    }
  }
});

// ---- rules that would cancel each other in one PHPStan config ------------------------------------

test('AUTH-004 with MD-032, real PHPStan on the compiled neon: abort(403) in a controller and abort() in a handler or a model are both reported', { skip: PHPSTAN_MISSING }, (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-pair-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { neon } = compileStan(loadCatalog(repoRoot), loadSpecs(repoRoot).phpstan, {}, 'laravel', new Set(['AUTH-004', 'MD-032']));
  writeFileSync(path.join(dir, 'kanon.neon'), neon);
  const config = renderStanProofConfig({ sections: [], level: 0, tmpDir: path.join(dir, 'tmp'), stubs: STUB_FILES });
  writeFileSync(path.join(dir, 'phpstan.neon'), config.replace(/^includes:\n/, '$&    - kanon.neon\n'));
  const cases = [
    ['AbortController', '', 'abort(403);', ['kanon.AUTH004.1']],
    ['AbortIfController', '', 'abort_if($x, 403);', ['kanon.AUTH004.2']],
    ['AbortUnlessController', '', 'abort_unless($x, 403);', ['kanon.AUTH004.2']],
    ['NotFoundController', '', 'abort_if($x, 404); abort_unless($x, 404); abort(404);', []],
    ['ShipHandler', '', 'abort(404);', ['kanon.MD032.4']],
    ['Order', ' extends \\Illuminate\\Database\\Eloquent\\Model', 'abort(403);', ['kanon.MD032.4']],
  ];
  // abort() returns never, so it comes last: PHPStan does not report calls in dead code.
  const files = cases.map(([name, parent, body]) => {
    const file = path.join(dir, `${name}.php`);
    writeFileSync(file, `<?php\nnamespace App;\nfinal class ${name}${parent} { public function run(bool $x): void { ${body} } }\n`);
    return file;
  });
  const parsed = parseStan(runPhpstan(path.join(dir, 'phpstan.neon'), files));
  assert.equal(parsed.crashed, undefined, parsed.crashed);
  const seen = cases.map(([name], i) => [name, resultFor(parsed, files[i]).identifiers.filter((identifier) => identifier.startsWith('kanon.'))]);
  assert.deepEqual(Object.fromEntries(seen), Object.fromEntries(cases.map(([name, , , expected]) => [name, expected])));
});

test('two rules PHPStan would keep only one of stop the phpstan command, which names both and writes nothing', (t) => {
  const inside = (names, context) => ({ disallowed: { disallowedFunctionCalls: [{ function: names, disallowInInstanceOf: [context] }] } });
  const entries = ['C-001', 'C-002'].map((id) => entry(id, 'PHPStan', { checks: VERIFIED('PHPStan') }));
  const spec = { entries: { 'C-001': inside('halt()', '*Controller'), 'C-002': inside(['stop()', 'halt()'], '*Handler') } };
  const root = makeRoot(t, entries, { params: {}, entries: {} }, { phpstan: spec });
  const r = { root, params: path.join(root, 'params.json'), stan: path.join(root, 'kanon.neon') };
  writeFileSync(r.params, '{}');
  const stops = (...args) => {
    const run = runTool(r, 'phpstan', ...args);
    assert.equal(run.code, 1, run.out);
    assert.equal(run.out.trim().split('\n').length, 1, run.out);
    for (const part of ['C-001', 'C-002', '"halt"', 'disallowedFunctionCalls', 'keep only the later one']) assert.ok(run.out.includes(part), `${part}: ${run.out}`);
  };

  for (const args of [[undefined], [undefined, '--check'], ['C-001,C-002'], ['C-001,C-002', '--check']]) {
    stops(...args);
    assert.equal(existsSync(r.stan), false);
  }
  writeFileSync(r.stan, 'KEEP\n');
  const before = snapshot(r.stan);
  for (const args of [[undefined], [undefined, '--check']]) {
    stops(...args);
    assert.deepEqual(snapshot(r.stan), before);
  }
  for (const id of ['C-001', 'C-002']) {
    assert.equal(runTool(r, 'phpstan', id).code, 0);
    assert.deepEqual(idComments(readFileSync(r.stan, 'utf8')), [id]);
  }
});

test('the clash check keys items as the extension does and compares every other field', () => {
  const FN = 'disallowedFunctionCalls';
  const inside = (context, more = {}) => ({ disallowInInstanceOf: [context], ...more });
  const code = (value) => [{ position: 1, name: 'code', value }];
  // [what, section, item, section, item, the name in the error or undefined when both items survive]
  const cases = [
    ['only allowExceptParamsInAllowed differs', FN, { function: 'x()', ...inside('*A', { allowExceptParamsInAllowed: code(403) }) }, FN, { function: 'x()', ...inside('*A', { allowExceptParamsInAllowed: code(404) }) }, 'x'],
    ['allowExceptParams differs', FN, { function: 'x()', ...inside('*A', { allowExceptParams: code(403) }) }, FN, { function: 'x()', ...inside('*B') }, undefined],
    ['allowExceptParams under two of its names', FN, { function: 'x()', ...inside('*A', { allowExceptParams: code(403) }) }, FN, { function: 'x()', ...inside('*B', { disallowParamsAnywhere: code(403) }) }, 'x'],
    ['two names of allowExceptParams in one item, the first counts', FN, { function: 'x()', ...inside('*A', { allowExceptParamsAnywhere: code(403), disallowParams: code(404) }) }, FN, { function: 'x()', ...inside('*B', { allowExceptParams: code(403) }) }, 'x'],
    ['allowExceptParamsAnyValue differs', FN, { function: 'x()', ...inside('*A', { allowExceptParamsAnyValue: [{ position: 1, name: 'code' }] }) }, FN, { function: 'x()', ...inside('*B') }, undefined],
    ['allowExceptParamFlags differs', FN, { function: 'x()', ...inside('*A', { allowExceptParamFlags: code(4) }) }, FN, { function: 'x()', ...inside('*B') }, undefined],
    ['allowExceptCaseInsensitiveParams differs', FN, { function: 'x()', ...inside('*A', { allowExceptCaseInsensitiveParams: code('a') }) }, FN, { function: 'x()', ...inside('*B') }, undefined],
    ['a value and a type string for it', FN, { function: 'x()', ...inside('*A', { allowExceptParams: code(403) }) }, FN, { function: 'x()', ...inside('*B', { allowExceptParams: [{ position: 1, name: 'code', typeString: '403' }] }) }, 'x'],
    ['a class pattern with and without a leading backslash', FN, { function: 'x()', ...inside('*A', { allowExceptParams: [{ position: 1, classPattern: 'Foo*' }] }) }, FN, { function: 'x()', ...inside('*B', { allowExceptParams: [{ position: 1, classPattern: '\\Foo*' }] }) }, 'x'],
    ['a position in its short and long form', FN, { function: 'x()', ...inside('*A', { allowExceptParamsAnyValue: [1] }) }, FN, { function: 'x()', ...inside('*B', { allowExceptParamsAnyValue: [{ position: 1 }] }) }, 'x'],
    ['an empty allowExceptParams, other context', FN, { function: 'x()', ...inside('*A', { allowExceptParams: [] }) }, FN, { function: 'x()', ...inside('*B') }, 'x'],
    ['an empty allowExceptParams, same context', FN, { function: 'x()', ...inside('*A', { allowExceptParams: [] }) }, FN, { function: ['x()', 'y()'], ...inside('*A') }, undefined],
    ['a leading backslash and no parentheses', FN, { function: '\\abort', ...inside('*A') }, FN, { function: 'abort()', ...inside('*B') }, 'abort'],
    ['same conditions, overlapping names', FN, { function: ['x()', 'y()'], ...inside('*A') }, FN, { function: ['y()', 'z()'], ...inside('*A') }, undefined],
    ['same conditions, another key order', FN, { function: 'x()', allowParamsAnywhere: [{ position: 1, value: 2 }], ...inside('*A') }, FN, { function: ['x()', 'y()'], ...inside('*A'), allowParamsAnywhere: [{ value: 2, position: 1 }] }, undefined],
    ['one class, two contexts', 'disallowedClasses', { class: 'Foo\\Bar', ...inside('*A') }, 'disallowedClasses', { class: ['\\Foo\\Bar', 'Baz'], ...inside('*B') }, 'Foo\\Bar'],
    ['one name as a class and as a namespace', 'disallowedClasses', { class: 'Foo\\Bar', ...inside('*A') }, 'disallowedNamespaces', { namespace: 'Foo\\Bar', ...inside('*B') }, undefined],
    ['one name as a method and as a static call', 'disallowedMethodCalls', { method: 'Foo::bar()', ...inside('*A') }, 'disallowedStaticCalls', { method: 'Foo::bar()', ...inside('*B') }, 'Foo::bar'],
    ['one name as a static call and as a method', 'disallowedStaticCalls', { method: 'Foo::bar()', ...inside('*A') }, 'disallowedMethodCalls', { method: 'Foo::bar()', ...inside('*B') }, 'Foo::bar'],
    ['a control structure under its two names', 'disallowedControlStructures', { controlStructure: 'if', ...inside('*A') }, 'disallowedControlStructures', { structure: 'if', ...inside('*B') }, 'if'],
    ['an attribute keyed without its parameters', 'disallowedAttributes', { attribute: '#[Foo()]', allowExceptParams: code(1) }, 'disallowedAttributes', { attribute: 'Foo', allowExceptParams: code(2) }, 'Foo'],
    ['a property with and without the dollar sign', 'disallowedProperties', { property: 'Foo::bar', ...inside('*A') }, 'disallowedProperties', { property: 'Foo::$bar', ...inside('*B') }, 'Foo::$bar'],
    ['two cases of one enum', 'disallowedEnums', { enum: 'Foo', case: 'A', ...inside('*A') }, 'disallowedEnums', { enum: 'Foo', case: 'B', ...inside('*B') }, undefined],
    ['one case of one enum', 'disallowedEnums', { enum: 'Foo', case: 'A', ...inside('*A') }, 'disallowedEnums', { enum: 'Foo', case: ['A', 'B'], ...inside('*B') }, 'Foo::A'],
  ];
  const compile = (specs) => {
    const rows = Object.keys(specs).map((id) => [id, { entry: entry(id, 'PHPStan'), check: { status: 'verified' } }]);
    return () => compileStan({ byTool: { PHPStan: new Map(rows) } }, { entries: specs }, {}, 'laravel');
  };
  for (const [what, sectionA, a, sectionB, b, name] of cases) {
    const run = compile({ 'C-001': { disallowed: { [sectionA]: [a] } }, 'C-002': { disallowed: { [sectionB]: [b] } } });
    if (name === undefined) assert.doesNotThrow(run, what);
    else {
      const loss = sectionA === sectionB ? 'and PHPStan would keep only the later one' : 'and for callables passed as arguments PHPStan would drop the disallowedMethodCalls one';
      assert.throws(run, ({ message }) => ['C-001', 'C-002', `"${name}"`, sectionA, sectionB].every((part) => message.includes(part)) && message.endsWith(loss), what);
    }
  }

  // Three rules on one name. The one without allowExceptParams has its own key, wherever it stands.
  const item = (context, more) => ({ disallowed: { [FN]: [{ function: 'x()', ...inside(context, more) }] } });
  const forbidden = { allowExceptParams: code(403) };
  assert.throws(compile({ 'C-001': item('*A', forbidden), 'C-002': item('*B'), 'C-003': item('*C', forbidden) }), /^Error: C-001 \S+ and C-003 .*$/, 'the first and the third');
  assert.throws(compile({ 'C-001': item('*B'), 'C-002': item('*A', forbidden), 'C-003': item('*C', forbidden) }), /^Error: C-002 \S+ and C-003 .*$/, 'the second and the third');

  const one = compile({ 'C-001': { disallowed: { [FN]: [{ function: ['x()', 'y()'], ...inside('*A') }, { function: ['x()', 'y()'], ...inside('*B') }] } } });
  assert.throws(one, ({ message }) => message.split('\n').length === 2 && message.includes('kanon.C001.1') && message.includes('kanon.C001.2'), 'one rule, two names');
});

test('the real catalog compiles for PHPStan without a clash in every stack, with no parameters and with all of them', () => {
  const catalog = loadCatalog(repoRoot);
  const { phpstan } = loadSpecs(repoRoot);
  const all = Object.fromEntries(Object.keys(loadSpec(repoRoot).params).map((name) => [name, [`Acme\\${name}`]]));
  for (const stack of ['laravel', 'symfony', 'php']) {
    for (const params of [{}, all]) assert.doesNotThrow(() => compileStan(catalog, phpstan, params, stack), stack);
    assert.deepEqual(compileStan(catalog, phpstan, all, stack).skipped, [], stack);
  }
});

// ---- the rule classes of rules/phpstan-rules.php -------------------------------------------------

test('RULE_ARGUMENTS holds exactly the constructor arguments of the rule classes', { skip: PHPSTAN_MISSING }, () => {
  const php = String.raw`
    require 'phar://' . $argv[1] . '/vendor/autoload.php';
    require $argv[2];
    $found = [];
    foreach (get_declared_classes() as $name) {
        $class = new ReflectionClass($name);
        if (! str_starts_with($name, 'Kanon\\PHPStan\\') || $class->isAbstract()) continue;
        foreach (array_slice($class->getConstructor()->getParameters(), 0, 2) as $i => $p) {
            if ($p->getName() !== ['identifier', 'message'][$i]) throw new Exception($name);
        }
        $arguments = [];
        foreach (array_slice($class->getConstructor()->getParameters(), 2) as $p) {
            $arguments[$p->getName()] = [['string' => 'string', 'bool' => 'boolean', 'array' => 'list'][$p->getType()->getName()], ! $p->isOptional()];
        }
        $found[$class->getShortName()] = (object) $arguments;
    }
    echo json_encode($found);`;
  const phar = path.join(here, '..', 'vendor', 'phpstan', 'phpstan', 'phpstan.phar');
  const run = spawnSync('php', ['-r', php, '--', phar, RULES_FILE], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), RULE_ARGUMENTS);
});

test('spec check: each problem of a rules item is named', (t) => {
  const shared = { params: { events: 'Events.' }, entries: {} };
  const problemsOf = (spec) => {
    const phpstan = { entries: { 'S-001': spec } };
    return checkAll({ shared, phpstan, deptrac: { entries: {} } }, loadCatalog(makeRoot(t, [entry('S-001', 'PHPStan')], shared, { phpstan })));
  };
  const only = { rule: 'ConstructorOnlyRule', classes: ['*Event'] };
  assert.deepEqual(problemsOf({ rules: [only, { rule: 'ForbiddenTraitRule' }] }), []);
  assert.deepEqual(problemsOf({ rules: [{ ...only, classes: ['{events}'] }], proof_params: { events: ['X'] } }), []);
  const cases = [
    [{ rules: [] }, /^S-001: "rules" must be a non-empty list$/],
    [{ rules: ['x'] }, /^S-001: rules item 1 must be an object$/],
    [{ rules: [only, { rule: 'NoRule' }] }, /^S-001: rules item 2 names the unknown rule class "NoRule"$/],
    [{ rules: [{ rule: 'toString' }] }, /^S-001: rules item 1 names the unknown rule class "toString"$/],
    [{ rules: [{ rule: 'ConstructorOnlyRule' }] }, /^S-001: rules item 1 needs "classes"$/],
    [{ rules: [{ ...only, message: 'm' }] }, /^S-001: rules item 1 "message" is not an argument of ConstructorOnlyRule$/],
    [{ rules: [{ ...only, classes: ['A', 'B'] }] }, /^S-001: rules item 1 "classes" must be a list of one string$/],
    [{ rules: [{ rule: 'EnumRule', demand: 1 }] }, /^S-001: rules item 1 "demand" must be a string$/],
    [{ rules: [{ ...only, classes: ['{nope}'] }] }, /undeclared parameter "nope"/],
    [{ rules: [{ ...only, classes: ['{events}'] }] }, /proof_params has no value for parameter "events"/],
    [{ rules: [{ rule: 'EnumRule', demand: '{events}' }], proof_params: { events: ['X'] } }, /rules item 1 "demand" must not hold a \{param\}/],
    [{ rules: [only], disallowed: { disallowedFunctionCalls: [{ function: 'x()' }] } }, /"rules" is a kind of check of its own/],
  ];
  for (const [spec, pattern] of cases) assert.ok(problemsOf(spec).some((p) => pattern.test(p)), `${pattern}: ${problemsOf(spec).join(' | ')}`);
});

const TRAIT = { rules: [{ rule: 'ForbiddenTraitRule' }] };
function rulesRoot(t) {
  const entries = [
    entry('X-001', 'PHPStan', { rule: 'Ban x().', checks: VERIFIED('PHPStan') }),
    entry('X-002', 'PHPStan', { rule: "No trait, it's 100% banned.", checks: VERIFIED('PHPStan') }),
    entry('X-003', 'PHPStan', { rule: 'Events only.', checks: VERIFIED('PHPStan') }),
  ];
  const phpstan = { entries: {
    'X-001': { disallowed: { disallowedFunctionCalls: [{ function: 'x()' }] } },
    'X-002': TRAIT,
    'X-003': { rules: [{ rule: 'ConstructorOnlyRule', classes: ['{events}'] }], proof_params: { events: ['E'] } },
  } };
  const root = makeRoot(t, entries, { params: { events: 'Events.' }, entries: {} }, { phpstan });
  writeFileSync(path.join(root, 'params.json'), '{}');
  const out = path.join(root, 'kanon-phpstan.neon');
  const compile = (...more) => cli('phpstan', '--root', root, '--stack', 'laravel', '--params', path.join(root, 'params.json'), '--out', out, ...more);
  return { root, out, classes: path.join(root, 'kanon-phpstan-rules.php'), compile };
}

test('phpstan: the rule classes are a second file, written and included only when a compiled check needs them', (t) => {
  const { root, out, classes, compile } = rulesRoot(t);
  assert.equal(compile('--only', 'X-001').code, 0);
  assert.equal(existsSync(classes), false);
  assert.doesNotMatch(readFileSync(out, 'utf8'), /includes:|services:/);

  const run = compile();
  assert.equal(run.code, 0, run.out + run.err);
  assert.match(run.out, /^X-003: skipped, no value for parameter "events"$/m);
  assert.match(run.out, /-rules\.php: the rule classes of .*\nwrote .*kanon-phpstan\.neon: 2 item\(s\) from 2 check\(s\)\n$/);
  // The audits skip a file that declares itself generated: the copy does, the hand-written source must not.
  const source = readFileSync(RULES_FILE, 'utf8');
  const copy = readFileSync(classes, 'utf8');
  assert.equal(isGenerated(source), false);
  assert.equal(isGenerated(copy), true);
  assert.equal(copy.replace('\n// Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.\n', ''), source);
  const neon = readFileSync(out, 'utf8');
  assert.match(neon, /^includes:\n    - 'kanon-phpstan-rules\.php'$/m);
  assert.ok(neon.includes("            message: 'X-002: No trait, it''s 100%% banned.'\n"), neon);
  assert.ok(neon.includes("        class: 'Kanon\\PHPStan\\ForbiddenTraitRule'\n"), neon);

  writeFileSync(path.join(root, 'params.json'), '{"events":["*Event","*Placed"]}');
  assert.equal(compile('--only', 'X-003').code, 0);
  assert.match(readFileSync(out, 'utf8'), /classes:\n +- '\*Event'\n +- '\*Placed'\n/);
});

test('phpstan: a class name pattern that neon reads as a service or a constant is named and nothing is written', (t) => {
  const { root, out, classes, compile } = rulesRoot(t);
  for (const pattern of ['@name', 'Foo::BAR']) {
    writeFileSync(path.join(root, 'params.json'), JSON.stringify({ events: ['*Event', pattern] }));
    const run = compile();
    assert.equal(run.code, 1, run.out);
    assert.ok(`${run.out}${run.err}`.includes(`X-003: "${pattern}" is not a class name pattern, it must not hold "@" or ":"`), run.out + run.err);
    assert.equal(existsSync(out) || existsSync(classes), false);
  }
  writeFileSync(path.join(root, 'params.json'), JSON.stringify({ events: ['*Event', 'Order?laced', 'App\\*'] }));
  assert.equal(compile().code, 0);
});

test('phpstan --check compares the neon and the rule classes', (t) => {
  const { out, classes, compile } = rulesRoot(t);
  const missing = compile('--check');
  assert.equal(missing.code, 1);
  assert.equal(existsSync(out) || existsSync(classes), false);
  assert.equal(compile().code, 0);
  assert.equal(compile('--check').code, 0);
  writeFileSync(classes, `${readFileSync(classes, 'utf8')}// edited\n`);
  const stale = compile('--check');
  assert.equal(stale.code, 1);
  assert.match(stale.out, /kanon-phpstan-rules\.php is not current/);
  assert.match(stale.out, /kanon-phpstan\.neon is current/);
  rmSync(classes);
  assert.match(compile('--check').out, /kanon-phpstan-rules\.php does not exist/);
  assert.equal(compile('--check').code, 1);
  // A list without a custom rule does not ask for the file.
  assert.equal(compile('--only', 'X-001').code, 0);
  assert.equal(compile('--only', 'X-001', '--check').code, 0);
});

// Compiles every check of the stack, includes the neon as a project does, and runs PHPStan on the files. A line of a file
// ends with the tags PHPStan must report on it, `// = MD-002.1 MD-002.2`, and every other line must stay silent.
function assertFindings(t, stack, params, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'params.json'), JSON.stringify(params));
  const compiled = cli('phpstan', '--stack', stack, '--params', path.join(dir, 'params.json'), '--out', path.join(dir, 'kanon.neon'));
  assert.equal(compiled.code, 0, compiled.out + compiled.err);
  const stubs = path.join(here, '..', 'stubs');
  const scan = readdirSync(stubs).map((f) => `        - ${path.join(stubs, f)}`).join('\n');
  writeFileSync(path.join(dir, 'phpstan.neon'), `includes:\n    - ${EXTENSION_NEON}\n    - kanon.neon\nparameters:\n    level: 0\n    phpVersion: 80500\n    tmpDir: ${path.join(dir, 'cache')}\n    scanFiles:\n${scan}\n`);
  const want = [];
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
    text.split('\n').forEach((line, i) => {
      for (const tag of (/ \/\/ = (.*)$/.exec(line)?.[1] ?? '').split(' ').filter(Boolean)) {
        const [id, n] = tag.split('.');
        want.push(`${name}:${i + 1} ${stanTag(id, n)}`);
      }
    });
  }
  const run = runPhpstan(path.join(dir, 'phpstan.neon'), Object.keys(files).map((name) => path.join(dir, name)));
  const report = JSON.parse(run.stdout);
  assert.deepEqual(report.errors, []);
  const have = [];
  for (const [file, { messages }] of Object.entries(report.files)) {
    for (const { line, identifier, message } of messages) {
      assert.doesNotMatch(identifier ?? '', /^phpstan\./, message);
      // A finding in a trait is filed as "<file> (in context of class X)".
      if (identifier?.startsWith('kanon.')) have.push(`${path.basename(file.replace(/ \(in context of .*$/, ''))}:${line} ${identifier}`);
    }
  }
  assert.deepEqual(have.sort(), want.sort());
}

test('real PHPStan: the Laravel rule classes report the planted violations and nothing else', { skip: PHPSTAN_MISSING }, (t) => {
  const files = {
    'Framework.php': String.raw`<?php
namespace Illuminate\Database\Eloquent\Relations;
class Pivot extends \Illuminate\Database\Eloquent\Model { protected $guarded = []; } // = MD-002.2
`,
    'Models.php': String.raw`<?php
namespace App\Orders;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\Pivot;
final class Order extends Model { protected $table = 'orders'; protected $hidden = ['a']; protected function casts(): array { return ['a' => 'int']; } }
final class OrderPivot extends Pivot {}
abstract class BaseModel extends Model { protected $guarded = []; } // = MD-002.2
final class Child extends BaseModel {}
final class Admin extends BaseModel { protected $fillable = ['a']; protected $casts = ['a' => 'int']; } // = MD-002.1 MD-001.1
final class Eager extends Model { protected $with = ['lines']; } // = PERF-003.1
final class Promoted extends Model { public function __construct(protected $with = ['lines']) {} } // = PERF-003.1
final class NotAModel { protected array $fillable = []; protected array $casts = []; protected array $with = []; protected array $guarded = []; }
trait HasDefaults { protected $fillable = ['x']; } // = MD-012.1 MD-002.1
final class UsesTrait extends Model { use HasDefaults; }
$anonymous = new class extends Model { protected $casts = []; }; // = MD-001.1
`,
    'Core.php': String.raw`<?php
namespace App\Core {
interface Shared { public static function getInstance(): self; } // = PHP-002.1
final class Lookalike { public function getInstance(): self { return $this; } public static function instance(): self { return new self; } }
final class Singleton { public static function GetInstance(): self { return new self; } } // = PHP-002.1
enum Good: string { case A = 'a'; case B_2 = 'b'; const Lower = 'x'; }
enum GoodInt: int { case ONE = 1; }
enum Factor: string { case _2FA = '2fa'; case __ = 'none'; }
enum LowerFactor: string { case _2fa = '2fa'; } // = MD-017.2
enum Menum: string { case A = 'a'; }
enum StatusEnum: string { case OPEN = 'open'; } // = MD-017.3
enum Status { case OPEN; } // = MD-017.1
enum State: string { case Open = 'open'; case CLOSED = 'closed'; } // = MD-017.2
}
namespace App\Other { trait Shared {} } // = MD-012.1
`,
    'Http.php': String.raw`<?php
namespace App\Orders;
use Illuminate\Container\Attributes\{CurrentUser, RouteParameter};
use Illuminate\Foundation\Http\FormRequest;
#[\Attribute] final class CurrentTeam implements \Illuminate\Contracts\Container\ContextualAttribute {}
#[\Attribute] final class Audited {}
final class OrderResource {}
final class OkRequest extends FormRequest { public function authorize(): bool { return true; } }
final class NoAuthorizeRequest extends FormRequest { public function rules(): array { return []; } } // = AUTH-005.1
abstract class ApiRequest extends FormRequest { public function authorize(): bool { return true; } }
final class InheritsRequest extends ApiRequest {} // = AUTH-005.1
trait Allows { public function authorize(): bool { return true; } } // = MD-012.1
final class TraitRequest extends FormRequest { use Allows; } // = AUTH-005.1
final class PlainRequest {}
final class ShowOrderController {
    public function __construct(private Order $order) {}
    public static function middleware(): array { return []; }
    public function __invoke(int $id, OkRequest $request, #[CurrentUser] Admin $admin): OrderResource { return new OrderResource(); }
    private function load(Order $order): array { return [$order]; }
    protected function data(): array { return []; }
}
final class OrderController {
    public function show(Order $order): OrderResource { return new OrderResource(); } // = HTTP-004.1
    public function edit(?Order $order, #[RouteParameter('x')] Admin $x): ?array { return null; } // = HTTP-004.1 HTTP-004.1 HTTP-018.1
    public function store(Order|int $order): OrderResource|array { return []; } // = HTTP-004.1 HTTP-018.1
    /** @return array<string, int> */
    public function documented() { return []; } // = HTTP-018.1
    public function untyped($order) { return $order; }
    public function team(#[CurrentTeam] Order $order): OrderResource { return new OrderResource(); }
    public function audited(#[Audited] Order $order): OrderResource { return new OrderResource(); } // = HTTP-004.1
    public function both(#[CurrentTeam] Order $team, Order $order): OrderResource { return new OrderResource(); } // = HTTP-004.1
    public function all(): iterable { return []; }
}
final class OrderPresenter { public function show(Order $order): array { return []; } }
`,
    'Saloon.php': String.raw`<?php
namespace App\Integrations;
use Saloon\Http\Request;
abstract class Base extends Request { public function resolveEndpoint(): string { return '/'; } }
final class Promotes extends Base { public function __construct(private readonly array $body) {} } // = INT-010.1
final class Declares extends Base { protected array $body = []; }
final class Takes extends Base { public function __construct(array $body, private readonly int $amount) {} }
final class NotSaloon { public function __construct(private readonly array $body) {} }
`,
    'Broadcasting.php': String.raw`<?php
namespace Illuminate\Contracts\Broadcasting {
interface ShouldBroadcast { public function broadcastOn(); }
interface ShouldBroadcastNow extends ShouldBroadcast {}
}
namespace App\Orders\Broadcasts {
use Illuminate\Contracts\Broadcasting\{ShouldBroadcast, ShouldBroadcastNow};
final readonly class OrderPlaced implements ShouldBroadcast { public function __construct(public int $id) {} public function broadcastOn(): array { return []; } }
final readonly class CartPlaced implements ShouldBroadcastNow { public function __construct(public int $id) {} public function broadcastOn(): array { return []; } }
final readonly class SilentPlaced { public function __construct(public int $id) {} public function broadcastOn(): array { return []; } } // = MD-023.1
final readonly class CustomPlaced implements ShouldBroadcast {
    public function __construct(public int $id) {}
    public function broadcastOn(): array { return []; }
    public function broadcastAs(): string { return 'order.placed'; } // = MD-023.1
    public function broadcastWith(): array { return ['id' => $this->id]; } // = MD-023.1
    public function broadcastWhen(): bool { return $this->id > 1; } // = MD-023.1
}
}
`,
    'Events.php': String.raw`<?php
namespace App\Orders\Events;
use App\Orders\Order;
final readonly class OrderPlaced { public function __construct(public int $orderId, public \DateTimeImmutable $at) {} }
final readonly class CartPlaced { public function __construct(public ?Order $order) {} } // = MD-022.1
final readonly class BigPlaced {
    public function __construct(public int $id) {}
    public static function from(int $id): self { return new self($id); } // = MD-023.1
    private function big(): bool { return true; } // = MD-023.1
}
enum StatusPlaced: string { case A = 'a'; public function label(): string { return 'x'; } }
interface MarksPlaced { public function mark(): int; }
final class OrderPlacedListener { public function handle(OrderPlaced $event, Order $order): void {} }
`,
    // A pattern is read on the class name alone, as PHPArkitect reads the same parameter: the namespace does not count.
    'Namespaces.php': String.raw`<?php
namespace Eventful\Event\Shipping;
use App\Orders\Order;
final class Projector { public function __construct(private Order $order) {} public function run(): void {} }
final readonly class EventShipped { public function __construct(public int $id) {} public function late(): bool { return true; } } // = MD-023.1
`,
    // MD-004 reads the type of what a public method returns, so a typed method, a private one, a closure and a count stay silent.
    'Relations.php': String.raw`<?php
namespace App\Rel;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\{BelongsTo, HasMany};
final class Line extends Model {}
trait OwnsLines { public function lines() { return $this->hasMany(Line::class); } } // = MD-012.1 MD-004.1
final class Customer extends Model {
    use OwnsLines;
    public function items() { return $this->hasMany(Line::class); } // = MD-004.1
    public function owner() { return $this->belongsTo(Customer::class); } // = MD-004.1
    public function typed(): HasMany { return $this->hasMany(Line::class); }
    /** @return HasMany<Line, $this> */
    public function documented() { return $this->hasMany(Line::class); } // = MD-004.1
    public function counted() { return $this->hasMany(Line::class)->count(); }
    protected function hidden() { return $this->hasMany(Line::class); }
    private function secret() { return $this->hasMany(Line::class); }
    public static function make() { return new static; }
    public function maybe(bool $a) { if ($a) { return $this->hasMany(Line::class); } return null; }
    public function either(bool $a) { if ($a) { return $this->hasMany(Line::class); } return $this->belongsTo(Customer::class); } // = MD-004.1
    public function lazy() { return function () { return $this->hasMany(Line::class); }; }
    public function name() { return 'x'; }
    public function nothing() { return; }
    private static function bail(): never { exit(1); }
    public function dies() { return self::bail(); }
    public function stream() { yield $this->hasMany(Line::class); }
}
final class NotAModel { public function lines() { return (new Customer)->hasMany(Line::class); } }
$anonymous = new class extends Model { public function lines() { return $this->hasMany(Line::class); } }; // = MD-004.1
`,
    // HTTP-015 needs the receiver to be a model, a builder or a relation, and the argument to be validated() itself or a spread of it.
    'Writes.php': String.raw`<?php
namespace App\Writes;
use App\Rel\Customer;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Http\Request;
final class SaveRequest extends FormRequest { public function authorize(): bool { return true; } }
final class Plain { public function validated(): array { return []; } public static function create(array $a): void {} public function update(array $a): void {} }
final class SaveHandler {
    private function find(): ?Customer { return null; }
    public function __invoke(SaveRequest $request, Customer $customer, Plain $plain, ?Request $maybeRequest): void {
        Customer::create($request->validated()); // = HTTP-015.1
        $customer->update($request->validated()); // = HTTP-015.2
        Customer::query()->create($request->validated()); // = HTTP-015.1
        $customer->typed()->create([...$request->validated(), 'team_id' => 1]); // = HTTP-015.1
        $customer->update(['total' => $request->validated('total')]);
        $data = $request->validated();
        $customer->update($data);
        Plain::create($request->validated());
        $plain->update($plain->validated());
        $customer->update($request->all()); // = HTTP-015.2
        $customer->update($request->input()); // = HTTP-015.2
        $customer->fill($request->validated()); // = HTTP-015.3
        $customer->update($request->input('total'));
        $customer?->update($request->validated()); // = HTTP-015.2
        $this->find()->update($request->validated()); // = HTTP-015.2
        $customer->update($maybeRequest->all()); // = HTTP-015.2
        // Known gap: validated('payload') is typed mixed, so the call is not read.
        $customer->update($request->validated('payload'));
        $customer->update($plain->validated());
        $customer->update(array_merge($request->validated(), []));
        Customer::create([...$request->only('total')]);
        Customer::upsert($request->validated(), ['id']);
    }
}
`,
    // AUTH-006 reads a whole string literal in middleware(), alone or in an array, and a Middleware object.
    'Routes.php': String.raw`<?php
namespace App\Routes;
use Illuminate\Routing\Controllers\Middleware;
use Illuminate\Support\Facades\Route;
final class Ability { public const PUBLISH = 'abilities:publish'; public const NAME = 'publish'; }
final class Routes {
    public function boot(string $dynamic): void {
        Route::post('/a', 'X')->middleware('abilities:publish'); // = AUTH-006.1
        Route::post('/b', 'X')->middleware(['auth:sanctum', 'ability:publish,edit']); // = AUTH-006.2
        Route::middleware('abilities:publish')->group(fn () => null); // = AUTH-006.1
        Route::post('/c', 'X')->middleware('abilities:'.Ability::NAME);
        Route::post('/d', 'X')->middleware(Ability::PUBLISH);
        Route::post('/e', 'X')->middleware('abilities:'.$dynamic);
        Route::post('/f', 'X')->middleware("abilities:{$dynamic}");
        Route::post('/g', 'X')->middleware('auth:sanctum');
        Route::post('/h', 'X')->withoutMiddleware('abilities:publish');
        $this->other('abilities:publish');
    }
    public function other(string $name): array { return [new Middleware('auth'), new Middleware($name)]; }
    public static function middleware(): array {
        return [
            new Middleware('abilities:publish'), // = AUTH-006.1
            new Middleware('abilities:'.Ability::NAME),
        ];
    }
}
`,
    // PERS-009 reads the $listen property of an event service provider and nothing else.
    'Providers.php': String.raw`<?php
namespace App\Providers;
use Illuminate\Foundation\Support\Providers\EventServiceProvider;
final class ListensProvider extends EventServiceProvider { protected $listen = ['a' => ['b']]; } // = PERS-009.1
abstract class BaseProvider extends EventServiceProvider { protected $listen = []; } // = PERS-009.1
final class BootsProvider extends EventServiceProvider { protected $subscribe = []; protected $observers = []; public function boot(): void {} }
final class Other { protected $listen = []; }
`,
    // MD-008 reads save() on the parameter of a model event method or closure, and nothing that may be another model.
    'Observers.php': String.raw`<?php
namespace App\Observers;
use App\Rel\Customer;
use Illuminate\Database\Eloquent\Model;
final class CustomerObserver {
    public function saved(Customer $c): void { $c->save(); } // = MD-008.1
    public function creating(Customer $c): void {
        if ($c->x) {
            $c->save(); // = MD-008.1
        }
    }
    public function updating(Customer $c): void { $c->touch(); $c->update(['a' => 1]); $c->saveQuietly(); $c->push(); }
    public function updated(Customer $c): void { $c->save(['touch' => false]); } // = MD-008.1
    public function created(Customer $c): void { $other = new Customer; $other->save(); }
    public function deleted(Customer $c): void { $c = Customer::query()->find(1); $c->save(); }
    public function restored(Customer $c): void { foreach ([1] as $c) { $c->save(); } }
    public function replicating(Customer $c): void { (function () use ($c) { $c->save(); })(); }
    public function helper(Customer $c): void { $c->save(); }
    private function saving(Customer $c): void { $c->save(); }
    public function trashed(): void {}
}
final class CustomerAudit { public function saved(Customer $c): void { $c->save(); } }
final class Document { public function save(): void {} }
final class DocumentObserver { public function saved(Document $d): void { $d->save(); } public function created($c): void { $c->save(); } }
final class Booted extends Model {
    protected static function booted(): void {
        static::saving(function (Booted $m): void { $m->save(); }); // = MD-008.2
        static::deleting(function ($m) { $m->touch(); });
        static::creating(fn (Booted $m) => $m->save()); // = MD-008.2
        static::updating(function (Booted $m): void { $m = new Booted; $m->save(); });
        static::made(function ($m) { $m->save(); });
        static::saved('Listener@handle');
        static::retrieved(function (): void {});
    }
}
final class Registry {
    public static function saving(callable $c): void {}
    public function go(): void { self::saving(function ($m) { $m->save(); }); }
}
`,
    // PERS-001 reads the body of the migration's own down(). A comment with words is the note, a missing down() is not read.
    'Migrations.php': String.raw`<?php
namespace App\Migrations;
use Illuminate\Database\Migrations\Migration;
final class EmptyDown extends Migration { public function up(): void {} public function down(): void {} } // = PERS-001.1
final class StockDown extends Migration { public function down(): void { /** Reverse the migrations. */ } } // = PERS-001.1
final class BareDown extends Migration { public function down(): void { /* */ } } // = PERS-001.1
final class NoteDown extends Migration { public function down(): void { /* Irreversible: the rows were merged. */ } }
final class LineNoteDown extends Migration {
    public function down(): void
    {
        // Irreversible: the rows were merged.
    }
}
final class AboveNote extends Migration {
    /** Irreversible: the rows were merged. */
    public function down(): void {}
}
final class AboveStock extends Migration {
    /**
     * Reverse the migrations.
     */
    public function down(): void {} // = PERS-001.1
}
final class AboveTodo extends Migration {
    // TODO
    public function down(): void {} // = PERS-001.1
}
final class TodoDown extends Migration { public function down(): void { /* TODO: write it */ } } // = PERS-001.1
final class CodeDown extends Migration { public function down(): void { /* $this->drop('invoices'); */ } } // = PERS-001.1
final class SchemaDown extends Migration {
    public function down(): void { // Schema::dropIfExists('invoices'); // = PERS-001.1
    }
}
final class OldStock extends Migration {
    /**
     * Reverse the migrations.
     *
     * @return void
     */
    public function down(): void {} // = PERS-001.1
}
final class TagOnly extends Migration {
    /** @return void */
    public function down(): void {} // = PERS-001.1
}
final class InheritDoc extends Migration {
    /** @inheritDoc */
    public function down(): void {} // = PERS-001.1
}
final class ThrowsTag extends Migration {
    /** @throws \Throwable */
    public function down(): void {} // = PERS-001.1
}
final class TodoTag extends Migration {
    /** @todo write it */
    public function down(): void {} // = PERS-001.1
}
final class DashTodo extends Migration { public function down(): void { /* - TODO write it */ } } // = PERS-001.1
final class NoteParens extends Migration { public function down(): void { /* Irreversible: the deleted row(s) cannot be restored. */ } }
final class NoteStatic extends Migration { public function down(): void { /* Irreversible, see MergeInvoices::up() for what was merged. */ } }
final class NoteCall extends Migration { public function down(): void { /* Cannot be reversed: up() drops the data. */ } }
final class NoteDollar extends Migration { public function down(): void { /* Irreversible: the old $total values are gone. */ } }
final class MissingDown extends Migration { public function up(): void {} }
final class BodyDown extends Migration { public function down(): void { $this->x(); } }
final class Other { public function down(): void {} }
abstract class BaseDown extends Migration { public function down(): void {} }
final class InheritsDown extends BaseDown {}
`,
    'AnonymousMigration.php': String.raw`<?php
use Illuminate\Database\Migrations\Migration;
return new class extends Migration
{
    public function down(): void {} // = PERS-001.1
};
`,
    // FIL-012 reads the property as the class ends up with it: its own, a parent's or the trait's of Filament.
    'Widgets.php': String.raw`<?php
namespace App\Widgets;
use Filament\Widgets\{ChartWidget, StatsOverviewWidget, TableWidget, Widget};
final class Polling extends StatsOverviewWidget {} // = FIL-012.1
final class Custom extends ChartWidget { protected ?string $pollingInterval = '10s'; } // = FIL-012.1
final class Quiet extends StatsOverviewWidget { protected ?string $pollingInterval = null; }
final class QuietChart extends ChartWidget { protected ?string $pollingInterval = NULL; }
final class Tabular extends TableWidget {}
final class Plain extends Widget {}
abstract class BaseStats extends StatsOverviewWidget {}
abstract class QuietBase extends StatsOverviewWidget { protected ?string $pollingInterval = null; }
final class InheritsQuiet extends QuietBase {}
final class InheritsLoud extends BaseStats {} // = FIL-012.1
final class Overrides extends StatsOverviewWidget { protected function getPollingInterval(): ?string { return null; } }
final class Other { protected ?string $pollingInterval = '5s'; }
final class NoDefault extends StatsOverviewWidget { protected ?string $pollingInterval; }
final class Untyped extends Widget { public $pollingInterval; }
$anonymous = new class extends StatsOverviewWidget {};
`,
  };
  assertFindings(t, 'laravel', { event_class_names: ['*Placed', 'Event*', '*Event*'] }, files);
});

test('real PHPStan: the Symfony rule classes report the planted violations and nothing else', { skip: PHPSTAN_MISSING }, (t) => {
  const files = {
    'Batch.php': String.raw`<?php
namespace Symfony\Component\Messenger\Handler;
interface BatchHandlerInterface { public function flush(bool $force): void; }
`,
    'Handlers.php': String.raw`<?php
namespace Orders;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Handler\BatchHandlerInterface;
final class Cmd {}
final class Qry {}
final class Res {}
const COMMAND_BUS = 'command.bus';
final class Buses { public const QUERY = 'query.bus'; }
#[AsMessageHandler(bus: 'command.bus')] final class OkCommandHandler { public function __construct(private Res $r) {} public function __invoke(Cmd $c): void {} private function x(): int { return 1; } }
#[AsMessageHandler(bus: Buses::QUERY)] final class OkQueryHandler { public function __invoke(Qry $q): Res { return new Res(); } }
#[AsMessageHandler(bus: 'query.bus')] final class UnionQueryHandler { public function __invoke(Qry $q): Res|Cmd { return new Res(); } }
#[AsMessageHandler('query.bus')] final class ArrayQueryHandler { public function __invoke(Qry $q): array { return []; } } // = SYM-017.1
#[AsMessageHandler(bus: Buses::QUERY)] final class NullableQueryHandler { public function __invoke(Qry $q): ?Res { return null; } } // = SYM-017.1
#[AsMessageHandler(bus: 'query.bus')] final class UntypedQueryHandler { public function __invoke(Qry $q) { return new Res(); } } // = SYM-017.1
#[AsMessageHandler(bus: 'query.bus')] final class ObjectQueryHandler { public function __invoke(Qry $q): object { return new Res(); } } // = SYM-017.1
#[AsMessageHandler(bus: COMMAND_BUS)] final class IntCommandHandler { public function __invoke(Cmd $c): int { return 1; } } // = SYM-017.2
#[AsMessageHandler(bus: 'command.bus')] final class UntypedCommandHandler { public function __invoke(Cmd $c) {} } // = SYM-017.2
#[AsMessageHandler] final class NoBusHandler { public function __invoke(Cmd $c): int { return 1; } }
final class OnInvokeHandler { #[AsMessageHandler(bus: 'command.bus')] public function __invoke(Cmd $c): int { return 1; } } // = SYM-017.2
final class OnMethodHandler { #[AsMessageHandler(bus: 'command.bus')] public function handle(Cmd $c): void {} } // = SYM-016.1
#[AsMessageHandler(bus: 'event.bus')] final class OrderListener { public function __invoke(Cmd $c): void {} public function other(): void {} }
final class TwoEventsListener { #[AsMessageHandler(bus: 'event.bus')] public function a(Cmd $c): void {} #[AsMessageHandler(bus: 'event.bus')] public function b(Qry $q): void {} }
abstract class Base { public function helper(): void {} public function __invoke(Cmd $c): array { return []; } }
#[AsMessageHandler(bus: 'command.bus')] final class InheritCommandHandler extends Base {} // = SYM-016.1 SYM-017.2
trait Flushes { public function flush(bool $force): void {} }
#[AsMessageHandler(bus: 'command.bus')] final class FlushingCommandHandler { use Flushes; public function __invoke(Cmd $c): void {} } // = SYM-016.1
#[AsMessageHandler(bus: 'command.bus')] final class EmptyCommandHandler {} // = SYM-016.1
#[AsMessageHandler(bus: 'command.bus')] final class BatchCommandHandler implements BatchHandlerInterface { use Flushes; public function __invoke(Cmd $c, ?object $ack = null): mixed { return 1; } }
#[AsMessageHandler(bus: 'query.bus')] final class BatchQueryHandler implements BatchHandlerInterface { use Flushes; public function __invoke(Qry $q, ?object $ack = null): mixed { return 1; } }
#[AsMessageHandler(bus: 'command.bus')] final class WideBatchCommandHandler implements BatchHandlerInterface { use Flushes; public function __invoke(Cmd $c, ?object $ack = null): mixed { return 1; } public function other(): void {} } // = SYM-016.1
#[AsMessageHandler(bus: 'command.bus')] final class StaticBatchCommandHandler implements BatchHandlerInterface { use Flushes; public function __invoke(Cmd $c, ?object $ack = null): mixed { return 1; } public static function more(): void {} } // = SYM-016.1
#[AsMessageHandler(bus: 'command.bus')] final class NoInvokeBatchCommandHandler implements BatchHandlerInterface { use Flushes; } // = SYM-016.1
#[AsMessageHandler(bus: 'command.bus')] final class MixedCommandHandler { public function __invoke(Cmd $c, ?object $ack = null): mixed { return 1; } } // = SYM-017.2
#[\Attribute] final class AsListener extends AsMessageHandler { public function __construct() { parent::__construct(bus: 'event.bus'); } }
#[\Attribute] final class AsHandler extends AsMessageHandler {}
#[AsListener] final class SubclassListener { public function __invoke(Cmd $c): void {} public function other(): void {} }
#[AsHandler] final class SubclassHandler { public function __invoke(Cmd $c): void {} public function other(): void {} } // = SYM-016.1
final class NoHandler { public function a(): void {} public function b(): array { return []; } }
`,
    'Routes.php': String.raw`<?php
namespace Orders;
use Symfony\Component\Routing\Attribute\Route;
final class Names { public const SHOW = 'orders.order.show'; }
#[Route('/a', name: 'orders.order.show')] final class ShowController { public function __invoke(): void {} }
#[Route('/a', 'home')] final class HomeController { public function __invoke(): void {} }
#[Route('/a', name: Names::SHOW)] final class ConstantController { public function __invoke(): void {} }
#[Route('/a')] final class NoNameController { public function __invoke(): void {} } // = SYM-034.1
#[Route('/a', name: 'orders.show')] final class TwoSegmentsController { public function __invoke(): void {} } // = SYM-034.2
#[\Attribute] final class ShowRoute extends Route { public function __construct(string $path) { parent::__construct($path, name: 'orders.order.show'); } }
#[\Attribute] final class PlainRoute extends Route {}
#[ShowRoute('/a')] final class SubclassNameController { public function __invoke(): void {} }
#[\Attribute] final class Get extends Route { public function __construct(string $path, ?string $name = null) { parent::__construct($path, name: $name); } }
#[Get('/a')] final class OptionalNameController { public function __invoke(): void {} }
#[Get('/a', name: 'orders.show')] final class SubclassWrongNameController { public function __invoke(): void {} } // = SYM-034.2
#[PlainRoute('/a')] final class SubclassNoNameController { public function __invoke(): void {} } // = SYM-034.1
#[Route('/a', name: 'a.b.c')] #[Route('/b', name: 'a.b.c.d')] final class TwoRoutesController { public function __invoke(): void {} } // = SYM-034.2
#[Route('/a', name: 'orders.')] final class PrefixController {
    #[Route('/b', name: 'order.show')] public function b(): void {}
    #[Route('/c')] public function c(): void {} // = SYM-034.1
    #[Route('/d', name: 'show')] public function d(): void {} // = SYM-034.2
}
#[Route('/a')] final class PathPrefixController { #[Route('/b', name: 'orders.order.list')] public function b(): void {} }
abstract class ThingRoutes { #[Route('/b', name: 'thing.show')] public function b(): void {} }
#[Route('/a', name: 'orders.')] final class OrderThingController extends ThingRoutes {}
#[Route('/a', name: 'orders.x.')] final class LongThingController extends ThingRoutes {} // = SYM-034.2
final class PlainController { public function name(): string { return 'x'; } }
`,
    'Events.php': String.raw`<?php
namespace Doctrine\ORM\Mapping { #[\Attribute] final class Entity {} }
namespace Orders {
use Doctrine\ORM\Mapping as ORM;
#[ORM\Entity] class SeatPlaced { private int $id = 1; public function id(): int { return $this->id; } }
final readonly class OrderPlaced { public function __construct(public int $id) {} }
final readonly class CartPlaced { public function __construct(public int $id) {} public function big(): bool { return true; } } // = SYM-023.1
}
`,
    // SYM-078 reads flush() on an object manager, in a lifecycle callback or in a class with #[AsEntityListener].
    'Callbacks.php': String.raw`<?php
namespace Orders;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\PostUpdateEventArgs;
use Doctrine\ORM\Mapping as ORM;
use Doctrine\Bundle\DoctrineBundle\Attribute\AsEntityListener;
final class Logs { public function flush(): void {} }
final class Stamper { public function __construct(private EntityManagerInterface $em) {} public function stamp(): void { $this->em->flush(); } }
#[AsEntityListener(event: 'postPersist', entity: Order::class)]
final class StampListener {
    public function __construct(private EntityManagerInterface $em, private Logs $logs) {}
    public function postPersist(Order $order): void {
        $this->em->persist($order);
        $this->em->clear();
        $this->logs->flush();
        $this->em->flush(); // = SYM-078.2
    }
}
#[ORM\Entity]
#[ORM\HasLifecycleCallbacks]
class Order {
    #[ORM\PostUpdate]
    public function stamp(PostUpdateEventArgs $args, EntityManagerInterface $em): void {
        $args->getObjectManager()->flush(); // = SYM-078.1
        $em->flush(); // = SYM-078.1
        (new Logs)->flush();
        $later = function () use ($em): void { $em->flush(); }; // = SYM-078.1
    }
    #[ORM\PrePersist]
    public function number(Logs $logs): void { $logs->flush(); }
    public function save(EntityManagerInterface $em): void { $em->flush(); }
}
final class PlainListener { public function __construct(private EntityManagerInterface $em) {} public function on(): void { $this->em->flush(); } }
`,
    // SYM-080 reads the body of the migration's own down(). A comment is no note, a missing down() is not read.
    'Migrations.php': String.raw`<?php
namespace DoctrineMigrations;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;
final class V1 extends AbstractMigration { public function up(Schema $schema): void {} public function down(Schema $schema): void {} } // = SYM-080.1
final class V2 extends AbstractMigration { public function up(Schema $schema): void {} public function down(Schema $schema): void { /* Irreversible: the rows were merged. */ } } // = SYM-080.1
final class V3 extends AbstractMigration { public function up(Schema $schema): void {} public function down(Schema $schema): void { $this->throwIrreversibleMigrationException('Merged rows.'); } }
final class V4 extends AbstractMigration { public function up(Schema $schema): void {} }
final class V5 extends AbstractMigration { public function up(Schema $schema): void {} public function down(Schema $schema): void { $this->addSql('DROP TABLE x'); } }
final class Other { public function down(Schema $schema): void {} }
abstract class Base extends AbstractMigration { public function down(Schema $schema): void {} }
final class V6 extends Base { public function up(Schema $schema): void {} }
`,
  };
  assertFindings(t, 'symfony', { event_class_names: ['*Placed'] }, files);
});

// ---- Node and NestJS: the example project field ---------------------------------------------------

const SCHEMA = JSON.parse(readFileSync(path.join(repoRoot, 'kanon', 'catalog', 'schema.json'), 'utf8'));
const schemaErrors = (examples) => validate(SCHEMA, {
  family: 'mini',
  title: 'T',
  intro: [],
  sections: [{ intro: [], list: 'bullet', entries: [{ id: 'X-001', family: 'mini', scope: 'nextjs', keyword: 'MUST', rule: 'r', status: 'active', examples }] }],
}).map((e) => `${e.path.join('/')}: ${e.message}`);

test('example projects: the schema takes a path and other files, and refuses an absolute path, a .. segment and a backslash', () => {
  assert.deepEqual(schemaErrors({ bad: 'x', good: 'y' }), []);
  assert.deepEqual(schemaErrors({
    bad: 'x',
    good: 'y',
    bad_project: { path: 'src/modules/a/index.ts', files: [{ path: 'src/modules/b/b.ts', code: 'export const b = 1;' }] },
    good_project: { files: [{ path: 'package.json', code: '{}' }] },
  }), []);
  assert.deepEqual(schemaErrors({ bad: 'x', bad_project: {} }), []);
  for (const bad of ['/etc/x.ts', '../x.ts', 'src/../x.ts', 'src/..', 'src\\a.ts', 'C:/x.ts', './x.ts', 'src//x.ts', 'src/./x.ts', '']) {
    assert.notDeepEqual(schemaErrors({ bad: 'x', bad_project: { path: bad } }), [], `path ${JSON.stringify(bad)}`);
    assert.notDeepEqual(schemaErrors({ bad: 'x', good_project: { files: [{ path: bad, code: 'x' }] } }), [], `file ${JSON.stringify(bad)}`);
  }
  assert.ok(schemaErrors({ bad: 'x', bad_project: { files: [{ path: 'a.ts' }] } }).some((e) => /missing required property "code"/.test(e)));
  assert.ok(schemaErrors({ bad: 'x', bad_project: { other: 1 } }).some((e) => /unknown property "other"/.test(e)));
  assert.ok(schemaErrors({ bad: 'x', bad_project: { files: [] } }).some((e) => /at least 1/.test(e)));
});

test('example projects: check refuses a project that names one path twice, and takes a distinct list', (t) => {
  const twice = entry('X-001', 'Oxlint', {
    scope: 'nextjs', family: 'tooling', checks: [{ tool: 'Oxlint', coverage: 'c', status: 'draft' }],
    examples: { bad: 'b', good: 'g', bad_project: { path: 'src/a.ts', files: [{ path: 'src/a.ts', code: 'x' }] }, good_project: { files: [{ path: 'a.ts', code: 'x' }, { path: 'b.ts', code: 'y' }] } },
  });
  const root = makeRoot(t, [twice], { entries: {} }, { oxlint: { entries: { 'X-001': { draft: 'later' } } } });
  const run = cli('check', '--root', root);
  assert.equal(run.code, 1);
  assert.equal(run.out.trim(), 'X-001: bad_project names src/a.ts twice');
});

// ---- Option sets ---------------------------------------------------------------------------------

// The oracle is node's own matcher. A glob without a slash matches at any depth, as it does in Oxlint.
const oracle = (glob, file) => path.matchesGlob(file, glob.includes('/') ? glob : `**/${glob}`);
const GLOBS = ['src/**', '**/*.test.ts', 'src/modules/*/persistence/**', 'server/**', 'server/api/**', '**/*.vue', 'app/**', 'src/main.ts', '*.config.ts', 'src/{a,modules}/**', '*.ts', 'server/api/*.ts'];
const FILES = [
  'src/main.ts', 'src/a.ts', 'src/a.test.ts', 'src/modules/x/persistence/repo.ts', 'src/modules/x/persistence/repo.test.ts', 'src/modules/x/y.ts',
  'src/modules/x/y.test.ts', 'src/modules/x/persistence/deep/z.ts', 'src/modules/x/persistence/a.vue', 'server/api/a.ts', 'server/api/a.test.ts',
  'server/b.ts', 'server/api/deep/c.ts', 'server/page.vue', 'app/page.vue', 'app/x/y.ts', 'app/x/y.test.ts', 'app/a.config.ts', 'vite.config.ts',
  'src/vite.config.ts', 'nuxt.config.ts', 'main.ts', 'x.test.ts', 'readme.md', 'a/b/c/d.ts', 'src/a/deep/q.test.ts',
];

// A small generator with a fixed seed, so a failing case can be replayed.
function random(seed) {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % n;
  };
}

test('globs: the intersection of two globs matches exactly the files both match, and a glob matches like node\'s matcher', () => {
  const next = random(7);
  const compact = (glob) => parseGlob(glob).map((segments) => segments.join('/'));
  for (const a of GLOBS) {
    for (const b of GLOBS) {
      const both = intersectGlobs(compact(a), compact(b));
      for (const file of FILES) {
        assert.equal(both.some((glob) => oracle(glob, file)), oracle(a, file) && oracle(b, file), `${a} and ${b} as ${both.join(' ')} on ${file}`);
      }
    }
    for (const file of FILES) assert.equal(globMatches(a, file), oracle(a, file), `${a} on ${file}`);
  }
  // Three-way, and globs with ?, * inside a segment and a brace.
  const more = ['src/*/*.ts', 'src/?/**', '**/a*.ts', '**/*a.ts', 'src/a*/**', '{src,server}/**/*.test.ts', '**/*.{test,spec}.ts', 'a/**/d.ts', '**/c/d.ts'];
  for (let i = 0; i < 200; i += 1) {
    const [a, b, c] = [0, 0, 0].map(() => [...GLOBS, ...more][next(GLOBS.length + more.length)]);
    const all = intersectGlobs(intersectGlobs(compact(a), compact(b)), compact(c));
    for (const file of FILES) assert.equal(all.some((glob) => oracle(glob, file)), oracle(a, file) && oracle(b, file) && oracle(c, file), `${a} ${b} ${c} on ${file}`);
  }
  assert.deepEqual(intersectGlobs(compact('server/**'), compact('src/**')), []);
  assert.deepEqual(intersectGlobs(compact('*.config.ts'), compact('src/main.ts')), []);
  assert.deepEqual(intersectGlobs(compact('server/**'), compact('server/api/**')), ['server/api/**']);
});

test('globs: syntax that is not supported is refused with the glob in the message', () => {
  for (const glob of ['src/[ab].ts', '!src/**', 'src/a**b', 'src/**x/y', '', '/src/**', 'src//a', 'src/../a', 'a\\b', 'src/{a,b', 'src/+(a|b).ts']) {
    assert.throws(() => parseGlob(glob), (error) => error instanceof GlobError && (glob === '' || error.message.includes(glob)), glob);
  }
  assert.deepEqual(parseGlob('src/{a,b}/**'), [['src', 'a', '**', '*'], ['src', 'b', '**', '*']]);
  assert.deepEqual(parseGlob('*.test.ts'), [['**', '*.test.ts']]);
});

// The merge of the contributions that apply to one file, worked out directly.
function applying(contributions, file) {
  const list = contributions.filter((c) => (c.files === undefined || c.files.some((g) => oracle(g, file))) && !(c.exempt ?? []).some((g) => oracle(g, file)));
  return list.length === 0 ? null : mergeSettings('no-restricted-imports', list).setting;
}

function effective(plan, file) {
  const hit = plan.overrides.filter((o) => o.files.some((g) => oracle(g, file))).at(-1);
  if (hit) return hit.setting === 'off' ? null : hit.setting;
  return plan.base ?? null;
}

test('option sets: for any mix of entries, the last override that matches a file gives the merge of the entries that apply to it', () => {
  const next = random(20261219);
  const pick = () => Array.from({ length: 1 + next(2) }, () => GLOBS[next(GLOBS.length)]);
  let withOverrides = 0;
  for (let round = 0; round < 400; round += 1) {
    const contributions = Array.from({ length: 1 + next(4) }, (_, i) => ({
      id: `X-${i}`,
      setting: ['error', i % 2 === 0 ? `m${i}` : { name: `n${i}`, message: `X-${i}: text` }],
      ...(next(2) === 0 ? { files: pick() } : {}),
      ...(next(2) === 0 ? { exempt: pick() } : {}),
    }));
    const plan = planOverrides('no-restricted-imports', contributions);
    assert.deepEqual(plan.problems, []);
    if (plan.overrides.length > 0) withOverrides += 1;
    for (const file of FILES) {
      assert.deepEqual(effective(plan, file), applying(contributions, file), `${JSON.stringify(contributions)} on ${file}: ${JSON.stringify(plan)}`);
    }
  }
  assert.ok(withOverrides > 200, `${withOverrides} of the cases had overrides`);
});

const POOL = ['*/**', 'a*/**', '**/x/**', 'a?.ts', '**/*.ts', '*.{ts,tsx}', 'src/{a,b}/**', 'a*.ts', 'x/**/*.ts', '*/*.ts', 'b/**', '**/a*/**', '?/**', 'src/**', '*.test.ts'];
const POOL_FILES = [
  'a.ts', 'ax.ts', 'b/ax.ts', 'a/x.ts', 'q/ax.ts', 'x/a.ts', 'x/y/x/z.ts', 'a/x/q.ts', 'b/x/q.test.ts', 'src/a/q.ts', 'src/b/c/d.ts', 'src/c/d.ts', 'x.test.ts',
  'a.tsx', 'b/c.tsx', 'ab/x/y.ts', 'a1.ts', 'm/n/o.ts', 'x/x/x.ts', 'q.test.ts', 'b/a1.ts',
];

// The plan read as Oxlint reads it: a file takes the last override whose globs, as written, match it. The oracle merges the
// entries that apply to the file directly.
test('option sets: a seeded plan over 3 or 4 atoms equals the brute-force merge, reading the globs as written', () => {
  const next = random(90210);
  let overrides = 0;
  for (let round = 0; round < 300; round += 1) {
    const pick = () => Array.from({ length: 1 + next(2) }, () => POOL[next(POOL.length)]);
    const contributions = Array.from({ length: 3 + next(2) }, (_, i) => ({
      id: `X-${i}`,
      setting: ['error', `g${i}`],
      ...(next(3) > 0 ? { files: pick() } : {}),
      ...(next(3) === 0 ? { exempt: pick() } : {}),
    }));
    const plan = planOverrides('no-restricted-globals', contributions);
    if (plan.problems.length > 0) {
      assert.match(plan.problems[0], /more than \d+ regions|more than \d+ globs|different files or exempt lists/);
      continue;
    }
    overrides += plan.overrides.length;
    for (const file of POOL_FILES) {
      const want = contributions.filter((c) => inScope(file, c));
      let got = plan.base ?? null;
      for (const o of plan.overrides) if (o.files.some((g) => globMatches(g, file))) got = o.setting === 'off' ? null : o.setting;
      assert.deepEqual(got, want.length === 0 ? null : mergeSettings('no-restricted-globals', want).setting, `${JSON.stringify(contributions)} on ${file}: ${JSON.stringify(plan.overrides)}`);
    }
  }
  assert.ok(overrides > 300, `${overrides} overrides in all`);
});

test('option sets: a region is kept in normal form, so */** with **/*.ts and a*/** gives a.ts and b/ax.ts the right options', () => {
  const cs = [
    { id: 'E0', setting: ['error', 'g0'] },
    { id: 'E1', setting: ['error', 'g1'], files: ['**/*.ts'] },
    { id: 'E2', setting: ['error', 'g2'], files: ['*/**'] },
    { id: 'E3', setting: ['error', 'g3'], files: ['a*/**'] },
  ];
  const plan = planOverrides('no-restricted-globals', cs);
  const at = (file) => plan.overrides.filter((o) => o.files.some((g) => globMatches(g, file))).at(-1)?.setting ?? plan.base;
  assert.deepEqual(at('a.ts'), ['error', 'g0', 'g1']);
  assert.deepEqual(at('b/ax.ts'), ['error', 'g0', 'g1', 'g2']);
  assert.deepEqual(at('a/x.ts'), ['error', 'g0', 'g1', 'g2', 'g3']);
});

test('option sets: a region that means the root only is written with ./, which Oxlint reads as the root and a slashless glob is not', () => {
  assert.deepEqual(intersectGlobs(['a*.ts'], ['a*.ts']), ['./a*.ts']);
  assert.deepEqual(parseGlob('./a*.ts'), [['a*.ts']]);
  assert.equal(globMatches('./a*.ts', 'ab.ts'), true);
  assert.equal(globMatches('./a*.ts', 'x/ab.ts'), false);
  assert.equal(globMatches('a*.ts', 'x/ab.ts'), true);
  assert.deepEqual(intersectGlobs(['**/a*.ts'], ['**/a*.ts']), ['**/a*.ts']);
});

test('globs: braces may not hold ** or mix alternatives with and without a slash, and the message says to write list items', () => {
  for (const glob of ['{src/**,test/**}', '{src/**}', 'src/{a,**}', '{**,src}/x.ts', '{*.test.ts,src/**}', '{a/b,c}', '{src/**,{a,b}}', '{a.ts,{b/c,d/e}.ts}', '{a,{b,c}}/x.ts']) {
    assert.throws(() => parseGlob(glob), (error) => error instanceof GlobError && /separate list items/.test(error.message) && error.message.includes(glob), glob);
  }
  for (const glob of ['*.{ts,tsx}', 'src/{a,b}/**', '{src,test}/**/*.ts', '{a/b,c/d}/**', 'src/{a/b,c}/x.ts']) assert.doesNotThrow(() => parseGlob(glob), glob);
});

test('option sets: a region that needs too many globs is a named problem, and it comes fast', () => {
  const mk = (i) => ({ id: `E${i}`, setting: ['error', `g${i}`], files: [`{a,b,c,d}/{e,f,g,h}/{i,j,k,l}/x${i}*/**`, `**/{a,b,c,d}*/{e,f,g,h}*/*${i}*.ts`], exempt: [`{a,b,c,d}/*${i}.test.ts`] });
  const started = Date.now();
  const plan = planOverrides('no-restricted-globals', [0, 1, 2, 3].map(mk));
  assert.ok(Date.now() - started < 20_000, `${Date.now() - started} ms`);
  assert.ok(plan.problems.length === 0 || /more than \d+ globs|more than \d+ regions/.test(plan.problems[0]), plan.problems.join());
});

test('option sets: one entry with an exempt list keeps that list as one override, and the base holds the rest', () => {
  const plan = planOverrides('no-console', [{ id: 'A-1', setting: 'error', exempt: ['**/*.test.ts', '**/*.stories.tsx'] }]);
  assert.deepEqual(plan, { base: 'error', baseIds: ['A-1'], overrides: [{ files: ['**/*.test.ts', '**/*.stories.tsx'], setting: 'off', ids: [] }], problems: [] });
  const none = planOverrides('no-console', [{ id: 'A-1', setting: 'error' }]);
  assert.deepEqual(none.overrides, []);
  const zone = planOverrides('no-restricted-imports', [
    { id: 'A-1', setting: ['error', 'a'] },
    { id: 'A-2', setting: ['error', 'b'], files: ['src/modules/*/persistence/**'] },
  ]);
  assert.deepEqual(zone.base, ['error', 'a']);
  assert.deepEqual(zone.overrides, [{ files: ['src/modules/*/persistence/**'], setting: ['error', 'a', 'b'], ids: ['A-1', 'A-2'] }]);
  const only = planOverrides('no-console', [{ id: 'A-1', setting: 'error', files: ['src/**'] }]);
  assert.equal(only.base, undefined);
  assert.deepEqual(only.overrides.map((o) => o.files), [['src/**']]);
});

test('option sets: merging adds items, writes a duplicate once, and refuses a severity or a text that differs', () => {
  const a = { id: 'A-1', setting: ['error', { name: 'x', message: 'A-1: one' }] };
  const b = { id: 'A-2', setting: ['error', { name: 'x', message: 'A-2: two' }, { name: 'y', message: 'A-2: y' }] };
  assert.deepEqual(mergeSettings('no-restricted-imports', [a, b]).setting, ['error', a.setting[1], b.setting[1], b.setting[2]]);
  assert.deepEqual(mergeSettings('no-restricted-imports', [a, { ...b, setting: a.setting }]).setting, a.setting);
  assert.deepEqual(mergeSettings('no-restricted-imports', [
    { id: 'A-1', setting: ['error', { paths: ['p'] }] }, { id: 'A-2', setting: ['error', { patterns: ['z/*'] }] },
  ]).setting, ['error', { paths: ['p'], patterns: ['z/*'] }]);
  assert.match(mergeSettings('no-restricted-imports', [a, { ...b, setting: ['warn', 'x'] }]).problem, /A-2: rule no-restricted-imports is warn but A-1 sets it to error/);
  const matchers = (id, map) => ({ id, setting: ['error', map] });
  assert.deepEqual(mergeSettings('vitest/no-restricted-matchers', [matchers('A-1', { toBe: 'A-1: x' }), matchers('A-2', { toBe: 'A-1: x', toEqual: 'A-2: y' })]).setting, ['error', { toBe: 'A-1: x', toEqual: 'A-2: y' }]);
  assert.match(mergeSettings('vitest/no-restricted-matchers', [matchers('A-1', { toBe: 'A-1: x' }), matchers('A-2', { toBe: 'A-2: y' })]).problem, /A-2: rule .* gives toBe another text than A-1/);
  assert.equal(mergeSettings('no-console', [{ id: 'A-1', setting: 'error' }, { id: 'A-2', setting: 'error' }]).setting, 'error');
  assert.equal(mergeSettings('no-console', [{ id: 'A-1', setting: 'error' }, { id: 'A-2', setting: ['error', { x: 1 }] }]).problem, 'A-2: rule no-console is set differently from A-1, and a fragment holds one setting per rule');
  assert.equal(mergeSettings('eslint/no-console', [{ id: 'A-1', setting: 'error' }, { id: 'A-2', setting: 'warn' }]).problem.startsWith('A-2'), true);
});

test('option sets: messages carry the rule ID, and the plan names a conflict and a runaway split', () => {
  const text = 'A-1: rule text';
  assert.deepEqual(withMessages('no-restricted-imports', ['error', 'awilix', { name: 'x', message: 'no' }, { name: 'y', message: 'A-1: yes' }], 'A-1', text), [
    'error', { name: 'awilix', message: text }, { name: 'x', message: 'A-1: no' }, { name: 'y', message: 'A-1: yes' },
  ]);
  assert.deepEqual(withMessages('no-restricted-imports', ['error', { paths: ['p'], patterns: ['z/*', { group: ['w/*'] }] }], 'A-1', text), [
    'error', { paths: [{ name: 'p', message: text }], patterns: [{ group: ['z/*'], message: text }, { group: ['w/*'], message: text }] },
  ]);
  assert.deepEqual(withMessages('no-restricted-globals', ['error', 'window'], 'A-1', text), ['error', { name: 'window', message: text }]);
  assert.deepEqual(withMessages('no-restricted-properties', ['error', { object: 'a', property: 'b' }], 'A-1', text), ['error', { object: 'a', property: 'b', message: text }]);
  assert.deepEqual(withMessages('vitest/no-restricted-matchers', ['error', { toBe: 'plain', toEqual: 'A-1: ok' }], 'A-1', text), ['error', { toBe: 'A-1: plain', toEqual: 'A-1: ok' }]);
  assert.equal(withMessages('no-console', 'error', 'A-1', text), 'error');
  assert.equal(withMessages('no-restricted-imports', 'error', 'A-1', text), 'error');
  const conflict = planOverrides('no-console', [{ id: 'A-1', setting: 'error' }, { id: 'A-2', setting: 'warn', files: ['src/**'] }]);
  assert.deepEqual(conflict.problems, ['A-2: rule no-console is warn but A-1 sets it to error']);
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `B-${i}`, setting: ['error', `m${i}`], files: [`**/a${i}/**`], exempt: [`**/b${i}/**`] }));
  const runaway = planOverrides('no-restricted-imports', many, { cap: 50 });
  assert.match(runaway.problems[0], /^no-restricted-imports: .* more than 50 regions/);
  assert.equal(inScope('src/a.ts', { files: ['src/**'], exempt: ['**/*.test.ts'] }), true);
  assert.equal(inScope('src/a.test.ts', { files: ['src/**'], exempt: ['**/*.test.ts'] }), false);
  assert.equal(inScope('lib/a.ts', { files: ['src/**'] }), false);
});

// ---- Node and NestJS stacks and the Oxlint fragment -------------------------------------------------

const mdFamilies = (folder) => readdirSync(path.join(repoRoot, 'kanon', folder, 'references'))
  .filter((f) => f.endsWith('.md') && f !== 'index.md' && f !== 'guard-rows.md').map((f) => f.replace(/\.md$/, '')).sort();

test('Node stacks: their families are the reference files of typescript-kanon, node-kanon and nestjs-kanon, and nestjs adds six', () => {
  const base = [...mdFamilies('typescript-kanon'), ...mdFamilies('node-kanon')].sort();
  assert.deepEqual([...STACKS.node.families].sort(), base);
  assert.deepEqual([...STACKS.nestjs.families].sort(), [...base, ...mdFamilies('nestjs-kanon')].sort());
  assert.equal(mdFamilies('nestjs-kanon').length, 6);
  assert.deepEqual(STACKS.node.scopes, ['typescript', 'node', 'language-agnostic']);
  assert.deepEqual(STACKS.nestjs.scopes, ['typescript', 'node', 'nestjs', 'language-agnostic']);
  for (const stack of ['laravel', 'symfony', 'php', 'nextjs']) {
    assert.equal(STACKS[stack].families.some((f) => STACKS.nestjs.families.includes(f) && f !== 'php-core'), false, stack);
  }
  assert.equal(STACKS.nestjs.families.includes('php-core'), false);
});

test('Node stacks: a node entry is in node and nestjs, a nestjs entry in nestjs only, and neither is in the Next.js stack', () => {
  assert.deepEqual(stacksOf(entry('N-001', 'Oxlint', { scope: 'node' })), ['node', 'nestjs']);
  assert.deepEqual(stacksOf(entry('N-001', 'Oxlint', { scope: 'typescript' })), ['node', 'nestjs']);
  assert.deepEqual(stacksOf(entry('N-001', 'Oxlint', { scope: 'nestjs', family: 'nestjs-http' })), ['nestjs']);
  assert.deepEqual(stacksOf(entry('N-001', 'Oxlint', { scope: 'nextjs' })), ['nextjs']);
  assert.deepEqual(stacksOf(entry('N-001', 'Oxlint', { scope: 'node', family: 'nestjs-http' })), ['nestjs'], 'a nestjs family is in the nestjs stack only');
  assert.deepEqual(stacksOf(entry('N-001', 'Oxlint', { scope: 'nestjs', family: 'ts-types' })), ['nestjs'], 'the nestjs scope is only in the nestjs stack');
});

const nodeEntry = (id, extra = {}) => entry(id, 'Oxlint', { scope: 'node', checks: OX_VERIFIED, ...extra });
const nestEntry = (id, extra = {}) => entry(id, 'Oxlint', { scope: 'nestjs', family: 'nestjs-http', checks: OX_VERIFIED, ...extra });

function nodeFragment(t, entries, spec, stack) {
  const root = makeRoot(t, entries, { entries: {} }, { oxlint: spec });
  const out = path.join(root, 'kanon.oxlintrc.json');
  const run = cli('oxlint', '--stack', stack, '--out', out, '--root', root);
  return { run, out, root, json: existsSync(out) ? readFileSync(out, 'utf8') : undefined };
}

test('Oxlint node: the fragment has a generated header, IDs in every message, bare names, and a comment naming each ID', (t) => {
  const entries = [
    nodeEntry('N-001', { title: 'No containers', rule: 'Wire by hand, with no DI container.' }),
    nodeEntry('N-002', { rule: 'No `process.env` outside config.' }),
    nestEntry('N-003', { rule: 'A controller is thin.' }),
  ];
  const spec = { entries: {
    'N-001': { rules: { 'eslint/no-restricted-imports': ['error', 'awilix', { name: 'tsyringe', message: 'Wire by hand.' }, { name: 'inversify', message: 'N-001: a container.' }] } },
    'N-002': { rules: { 'no-restricted-imports': ['error', 'typedi'], 'no-restricted-properties': ['error', { object: 'process', property: 'env' }] }, exempt: ['src/config/**'] },
    'N-003': { rules: { 'no-restricted-globals': ['error', 'window'], 'no-console': 'error' } },
  } };
  const node = nodeFragment(t, entries, spec, 'node');
  assert.equal(node.run.code, 0, node.run.out);
  assert.match(node.run.out, /wrote .*: 2 rule\(s\) from 2 check\(s\)/);
  assert.match(node.json, /^\/\/ @generated by kanon\/kanon-compile/);
  assert.equal(isGenerated(node.json), true);
  const config = JSON.parse(noComments(node.json));
  const banned = [
    { name: 'awilix', message: 'N-001: No containers' },
    { name: 'tsyringe', message: 'N-001: Wire by hand.' },
    { name: 'inversify', message: 'N-001: a container.' },
  ];
  assert.deepEqual(config.rules['no-restricted-imports'], ['error', ...banned, { name: 'typedi', message: 'N-002: No process.env outside config.' }]);
  assert.deepEqual(config.rules['no-restricted-properties'], ['error', { object: 'process', property: 'env', message: 'N-002: No process.env outside config.' }]);
  assert.equal(config.rules['eslint/no-restricted-imports'], undefined);
  assert.equal(config.rules['no-restricted-globals'], undefined, 'a nestjs entry is not in the node stack');
  assert.equal(node.json.split('Wire by hand, with no DI container.').length - 1, 1, 'the full text of the entry stands once');
  assert.match(node.json, /\/\/ N-001: No containers Wire by hand, with no DI container\.\n    \/\/ N-002: No process\.env outside config\.\n    "no-restricted-imports"/);
  // In src/config N-002 is off, so the import ban keeps only N-001's items and the property ban goes off, in one block.
  assert.deepEqual(config.overrides, [{ files: ['src/config/**'], rules: { 'no-restricted-imports': ['error', ...banned], 'no-restricted-properties': 'off' } }]);
  const nest = nodeFragment(t, entries, spec, 'nestjs');
  assert.equal(nest.run.code, 0, nest.run.out);
  const nestConfig = JSON.parse(noComments(nest.json));
  assert.deepEqual(nestConfig.rules['no-restricted-globals'], ['error', { name: 'window', message: 'N-003: A controller is thin.' }]);
  assert.equal(nestConfig.rules['no-console'], 'error');
  assert.equal(nodeFragment(t, entries, spec, 'nextjs').run.code, 1, 'a node entry is not in the Next.js stack');
});

test('Oxlint node: an entry with several message rules has its full text once, at the base rule or above the first block that carries it', (t) => {
  const entries = [
    nodeEntry('N-001', { title: 'Short title', rule: 'The long rule text of the first entry, with a reason.' }),
    nodeEntry('N-002', { title: 'Zone ban', rule: 'The long rule text of the zone entry, with a reason.' }),
  ];
  const spec = { entries: {
    'N-001': { rules: { 'no-restricted-imports': ['error', 'awilix'], 'no-restricted-globals': ['error', 'window'] } },
    'N-002': { rules: { 'no-restricted-imports': ['error', 'jest'], 'no-restricted-globals': ['error', 'document'] }, files: ['test/**'] },
  } };
  const out = nodeFragment(t, entries, spec, 'node');
  assert.equal(out.run.code, 0, out.run.out);
  for (const text of ['The long rule text of the first entry, with a reason.', 'The long rule text of the zone entry, with a reason.']) assert.equal(out.json.split(text).length - 1, 1, text);
  assert.match(out.json, /\/\/ N-002: Zone ban The long rule text of the zone entry, with a reason\.\n    \{ "files": \["test\/\*\*"\]/);
  const config = JSON.parse(noComments(out.json));
  assert.deepEqual(config.rules['no-restricted-imports'], ['error', { name: 'awilix', message: 'N-001: Short title' }]);
  assert.deepEqual(config.overrides[0].rules['no-restricted-imports'], ['error', { name: 'awilix', message: 'N-001: Short title' }, { name: 'jest', message: 'N-002: Zone ban' }]);
});

test('Oxlint node: a zone ban on top of a base ban gives the zone one merged option set, and a stack holds only its own entries', (t) => {
  const entries = [
    nodeEntry('N-001', { rule: 'No DI container.' }),
    nestEntry('N-002', { rule: 'Persistence stays in its folder.' }),
    nodeEntry('N-003', { rule: 'No console.' }),
  ];
  const spec = { entries: {
    'N-001': { rules: { 'no-restricted-imports': ['error', 'awilix'] } },
    'N-002': { rules: { 'no-restricted-imports': ['error', { name: 'typeorm', message: 'Use the repository.' }] }, files: ['src/modules/*/handlers/**'], exempt: ['**/*.test.ts'] },
    'N-003': { rules: { 'no-console': 'error' }, exempt: ['**/*.test.ts', 'scripts/**'] },
  } };
  const awilix = { name: 'awilix', message: 'N-001: No DI container.' };
  const typeorm = { name: 'typeorm', message: 'N-002: Use the repository.' };
  const nest = nodeFragment(t, entries, spec, 'nestjs');
  assert.equal(nest.run.code, 0, nest.run.out);
  const config = JSON.parse(noComments(nest.json));
  assert.deepEqual(config.rules, { 'no-restricted-imports': ['error', awilix], 'no-console': 'error' });
  assert.deepEqual(config.overrides, [
    { files: ['src/modules/*/handlers/**'], rules: { 'no-restricted-imports': ['error', awilix, typeorm] } },
    { files: ['src/modules/*/handlers/**/*.test.ts'], rules: { 'no-restricted-imports': ['error', awilix] } },
    { files: ['**/*.test.ts', 'scripts/**'], rules: { 'no-console': 'off' } },
  ]);
  // A file gets what applies to it: both bans in a handler, the base ban in a handler's test and anywhere else.
  const itemsAt = (file) => (config.overrides.filter((o) => o.files.some((g) => globMatches(g, file))).at(-1)?.rules['no-restricted-imports'] ?? config.rules['no-restricted-imports']).length - 1;
  assert.deepEqual(['src/modules/a/handlers/x.ts', 'src/modules/a/handlers/deep/x.ts', 'src/modules/a/handlers/x.test.ts', 'src/app.ts', 'scripts/x.ts'].map(itemsAt), [2, 2, 1, 1, 1]);
  const node = nodeFragment(t, entries, spec, 'node');
  const nodeConfig = JSON.parse(noComments(node.json));
  assert.deepEqual(nodeConfig.rules['no-restricted-imports'], ['error', awilix]);
  assert.deepEqual(nodeConfig.overrides, [{ files: ['**/*.test.ts', 'scripts/**'], rules: { 'no-console': 'off' } }]);
  assert.match(node.json, /\/\/ N-001: No DI container\.\n    "no-restricted-imports"/);
});

test('Oxlint node: superseded_in leaves an entry out of one stack, its clash check included, and it needs a stack and a reason', (t) => {
  const TYPE_IMPORTS = 'typescript/consistent-type-imports';
  const entries = [nodeEntry('N-001', { scope: 'typescript', family: 'ts-tooling', rule: 'Type imports.' }), nestEntry('N-002', { family: 'nestjs-tooling', rule: 'Value imports.' })];
  const base = { entries: {
    'N-001': { plugins: ['typescript'], rules: { [TYPE_IMPORTS]: 'error' } },
    'N-002': { plugins: ['typescript'], rules: { [TYPE_IMPORTS]: ['error', { prefer: 'no-type-imports' }] } },
  } };
  const withSuperseded = structuredClone(base);
  withSuperseded.entries['N-001'].superseded_in = { nestjs: 'N-002: decorator metadata needs a value import.' };
  const catalog = loadCatalog(makeRoot(t, entries, { entries: {} }, { oxlint: withSuperseded }));
  assert.deepEqual(checkOxlintSpec(base, catalog, 'oxlint.json'), ['N-002: rule typescript/consistent-type-imports is set differently from N-001, and a fragment holds one setting per rule']);
  assert.deepEqual(checkOxlintSpec(withSuperseded, catalog, 'oxlint.json'), []);
  const nest = nodeFragment(t, entries, withSuperseded, 'nestjs');
  const node = nodeFragment(t, entries, withSuperseded, 'node');
  assert.deepEqual(JSON.parse(noComments(nest.json)).rules[TYPE_IMPORTS], ['error', { prefer: 'no-type-imports' }]);
  assert.deepEqual(JSON.parse(noComments(node.json)).rules[TYPE_IMPORTS], 'error');
  assert.doesNotMatch(nest.json, /N-001/);

  const bad = (superseded) => checkOxlintSpec({ entries: { ...base.entries, 'N-001': { ...base.entries['N-001'], superseded_in: superseded } } }, catalog, 'oxlint.json').filter((p) => p.startsWith('N-001'));
  assert.deepEqual(bad({ rails: 'N-002: x' }), ['N-001: superseded_in names "rails", which is not a stack (laravel, symfony, php, nextjs, node, nestjs)']);
  assert.deepEqual(bad({ nestjs: '  ' }), ['N-001: superseded_in for nestjs needs a reason']);
  assert.deepEqual(bad({ nextjs: 'N-002: x' }), ['N-001: superseded_in names the nextjs stack, which does not take this entry']);
  assert.deepEqual(bad([]), ['N-001: "superseded_in" must be an object of stack name to reason']);
});

test('Oxlint node: the spec check names a bad glob, a rule written twice, a severity clash, a runaway split and an unpinned package', (t) => {
  const entries = Array.from({ length: 8 }, (_, i) => nodeEntry(`N-00${i + 1}`));
  const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`N-00${i + 3}`, { rules: { 'no-restricted-imports': ['error', `m${i}`] }, files: [`**/a${i}/**`], exempt: [`**/b${i}/**`] }]));
  const spec = { packages: { zod: '4.0.0' }, entries: {
    'N-001': { rules: { 'no-console': 'error' }, files: ['src/[ab].ts'], exempt: ['**/**.test.ts', 'a//b'] },
    'N-002': { rules: { 'no-debugger': 'error', 'eslint/no-debugger': 'warn' }, needs: ['zod', 'nope'] },
    ...many,
    'N-008': { draft: 'later' },
  } };
  const catalog = loadCatalog(makeRoot(t, entries, { entries: {} }, { oxlint: spec }));
  const text = checkOxlintSpec(spec, catalog, 'oxlint.json').join('\n');
  assert.match(text, /N-001: files src\/\[ab\]\.ts uses brackets, and Oxlint reads \[id\] as a character class/);
  assert.match(text, /N-001: exempt \*\*\/\*\*\.test\.ts has \*\* inside a segment/);
  assert.match(text, /N-001: exempt a\/\/b has an empty path segment/);
  assert.match(text, /N-002: rules names no-debugger twice/);
  assert.match(text, /N-002: needs nope, which is not pinned in "packages" of oxlint\.json/);
  assert.doesNotMatch(text, /N-002: needs zod/);
  assert.match(text, /no-restricted-imports: the files and exempt lists of its entries split the files into more than \d+ regions/);
  const clash = { entries: { 'N-001': { rules: { 'no-console': 'error' } }, 'N-002': { rules: { 'no-console': 'warn' }, files: ['src/**'] } } };
  assert.deepEqual(checkOxlintSpec(clash, catalog, 'oxlint.json').filter((p) => /no-console/.test(p)), ['N-002: rule no-console is warn but N-001 sets it to error']);
});

test('Oxlint spec check: another name of a rule is refused with the name to write, and the names that entries use pass', () => {
  const problems = (name) => checkOxlintSpec({ entries: { 'N-001': { rules: { [name]: 'error' } } } }, oxCatalog(['N-001']), 'oxlint.json');
  const names = {
    '@typescript-eslint/no-floating-promises': 'typescript/no-floating-promises',
    'typescript-eslint/no-floating-promises': 'typescript/no-floating-promises',
    '@typescript-eslint/eslint-plugin/no-floating-promises': 'typescript/no-floating-promises',
    'react-hooks/rules-of-hooks': 'react/rules-of-hooks',
    'eslint-plugin-react/button-has-type': 'react/button-has-type',
    'oxlint-plugin-unicorn/no-null': 'unicorn/no-null',
    'jsx_a11y/alt-text': 'jsx-a11y/alt-text',
    'import-x/no-cycle': 'import/no-cycle',
    'nextjs/no-img-element': '@next/next/no-img-element',
    '@next/no-img-element': '@next/next/no-img-element',
    '@tanstack/eslint-plugin-query/exhaustive-deps': '@tanstack/query/exhaustive-deps',
    'typescript/no-restricted-imports': 'no-restricted-imports',
    '@typescript-eslint/no-unused-vars': 'no-unused-vars',
  };
  for (const [name, write] of Object.entries(names)) assert.deepEqual(problems(name), [`N-001: rule ${name} is another name of ${write} in Oxlint; write ${write}`]);
  for (const name of ['no-debugger', 'eslint/no-debugger', 'typescript/no-floating-promises', '@next/next/no-img-element', '@tanstack/query/exhaustive-deps', 'vite-plus/prefer-vite-plus-imports', 'constructor/x']) assert.deepEqual(problems(name), [], name);
});

test('Oxlint usage: --stack takes nextjs, node and nestjs, and nothing else', (t) => {
  const root = makeRoot(t, [nodeEntry('N-001', { rule: 'r.' })], { entries: {} }, { oxlint: { entries: { 'N-001': { rules: { 'no-console': 'error' } } } } });
  const out = path.join(root, 'x.json');
  for (const stack of ['node', 'nestjs']) assert.equal(cli('oxlint', '--stack', stack, '--out', out, '--root', root).code, 0, stack);
  for (const stack of ['laravel', 'php', 'vue', 'constructor']) {
    const bad = cli('oxlint', '--stack', stack, '--out', out, '--root', root);
    assert.equal(bad.code, 2, stack);
    assert.match(bad.err, /oxlint --stack nextjs\|node\|nestjs/);
  }
});

// ---- Node and NestJS: example projects, tsc, Vitest guard rows ---------------------------------------------------

const fixtureRoot = path.join(here, '..', 'fixtures', 'node');
const guardFiles = ['node-kanon/references/guard-rows.md', 'nestjs-kanon/references/guard-rows.md'];
const readKanon = (file) => readFileSync(path.join(repoRoot, 'kanon', file), 'utf8');
const fixtureOut = (t, ...args) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-out-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'out');
  const run = cli(...args, '--out', out, '--root', fixtureRoot);
  return { run, text: existsSync(out) ? readFileSync(out, 'utf8') : undefined, dir };
};

// The registry answers once per run. The tests that install packages skip with a reason when it does not.
let registry;
const registryUp = () => (registry ??= spawnSync('npm', ['view', `typescript@${TYPESCRIPT_VERSION}`, 'version'], { encoding: 'utf8', timeout: 30_000 }).status === 0);
const needsRegistry = () => (registryUp() ? false : 'the npm registry is not reachable, and this test installs the pinned packages');
let shared;
const sharedInstall = () => {
  shared ??= installNode({ ...NODE_PINS, oxlint: OXLINT_VERSION, 'oxlint-tsgolint': '7.0.2007' });
  assert.equal(shared.error, undefined, shared.error);
  return shared;
};
after(() => shared?.dispose?.());

test('example projects: check refuses the paths the schema refuses, a trailing slash, a file that is a folder, and the default path taken twice', () => {
  const schema = JSON.parse(readFileSync(path.join(repoRoot, 'kanon/catalog/schema.json'), 'utf8'));
  assert.ok(schema.$defs.project_path.pattern);
  const catalogOf = (project, examples = {}) => ({ all: [{ id: 'N-001', entry: { scope: 'node', family: 'ts-tooling', examples: { bad: 'export {};\n', good: 'export {};\n', ...examples, bad_project: project } } }] });
  const run = (project, examples) => checkExampleFiles(catalogOf(project, examples)).join('\n');
  assert.match(run({ path: '../x.ts' }), /N-001: bad_project path \.\.\/x\.ts/);
  assert.match(run({ files: [{ path: '/abs.ts', code: 'x' }] }), /\/abs\.ts/);
  assert.match(run({ files: [{ path: 'a\\b.ts', code: 'x' }] }), /a\\b\.ts/);
  assert.match(run({ files: [{ path: 'src//b.ts', code: 'x' }] }), /src\/\/b\.ts/);
  assert.match(run({ files: [{ path: 'src/dir/', code: 'x' }] }), /trailing slash/);
  assert.match(run({ files: [{ path: 'src/a', code: 'x' }, { path: 'src/a/b.ts', code: 'x' }] }), /has src\/a as a file and a folder/);
  assert.match(run({ files: [{ path: 'src/example.ts', code: 'x' }] }), /a file at src\/example\.ts, which is where the bad text goes by default/);
  assert.equal(run({ path: 'src/own.ts', files: [{ path: 'src/example.ts', code: 'x' }] }), '');
  assert.match(run({ path: 'src', files: [{ path: 'src/a.ts', code: 'x' }] }), /has src as a file and a folder/);
  assert.equal(run({ files: [{ path: 'src/dep.ts', code: 'x' }] }), '');
});

test('example projects: check compares paths without their case, and refuses a name that is not ASCII and a declaration file for the text', () => {
  const problems = (kind, project) => checkExampleFiles({ all: [{ id: 'N-001', entry: { scope: 'node', family: 'ts-tooling', examples: { bad: 'export {};\n', good: 'export {};\n', [`${kind}_project`]: project } } }] });
  const file = (name) => ({ path: name, code: 'x' });
  for (const kind of ['bad', 'good']) {
    const where = `N-001: ${kind}_project`;
    assert.deepEqual(problems(kind, { files: [file('src/Example.ts')] }), [`${where} has a file at src/Example.ts, which is where the ${kind} text goes by default; give the project a "path" for the text`]);
    assert.deepEqual(problems(kind, { path: 'src/a.ts', files: [file('SRC/A.ts')] }), [`${where} names src/a.ts and SRC/A.ts, which are one file where the case of a name is ignored`]);
    assert.deepEqual(problems(kind, { files: [file('src/b.ts'), file('src/b.ts')] }), [`${where} names src/b.ts twice`]);
    assert.deepEqual(problems(kind, { files: [file('SRC')] }), [`${where} has SRC as a file and a folder`]);
    assert.deepEqual(problems(kind, { files: [file('lib/A'), file('LIB/a/b.ts')] }), [`${where} has lib/A as a file and a folder`]);
    for (const name of ['t\u017fconfig.json', 'node_module\u017f/vitest/index.js', 'src/caf\u00e9.ts', 'src/cafe\u0301.ts', 'src/\u212a.ts']) {
      assert.deepEqual(problems(kind, { files: [file(name)] }), [`${where} path ${name} has a character that is not printable ASCII, and a file system may take it for another one`]);
    }
    for (const name of ['src/a.d.ts', 'src/a.d.mts', 'src/a.D.cts', 'src/a.d.css.ts']) {
      assert.deepEqual(problems(kind, { path: name }), [`${where} path ${name} is a declaration file, and tsc and Oxlint report nothing in one; give the ${kind} text another name`]);
      assert.deepEqual(problems(kind, { files: [file(name)] }), [], 'another file of the project may be one');
    }
    for (const name of ['src/d.ts', 'src/a.d/b.ts', 'src/ad.ts']) assert.deepEqual(problems(kind, { path: name }), [], name);
  }
});

test('example projects: check refuses a file that a tool of the proof would load as its own, or that the proof writes, in any case', (t) => {
  const examples = { bad: 'export {};\n', good: 'export {};\n' };
  const problems = (kind, project) => checkExampleFiles({ all: [{ id: 'N-001', entry: { scope: 'node', family: 'ts-tooling', examples: { ...examples, [`${kind}_project`]: project } } }] });
  const refused = {
    'node_modules/vitest/index.js': 'is in node_modules, where it would stand in for an installed package',
    'src/Node_Modules/x/index.js': 'is in node_modules, where it would stand in for an installed package',
    'postcss.config.mjs': 'has the name of a config file of the tools that prove it',
    'PostCSS.config.js': 'has the name of a config file of the tools that prove it',
    'src/vite.config.ts': 'has the name of a config file of the tools that prove it',
    'vitest.workspace.ts': 'has the name of a config file of the tools that prove it',
    '.env': 'has a segment that starts with a dot, and tools read such files as settings',
    '.postcssrc.mjs': 'has a segment that starts with a dot, and tools read such files as settings',
    'src/.oxlintrc.json': 'has a segment that starts with a dot, and tools read such files as settings',
    '.eslintignore': 'has a segment that starts with a dot, and tools read such files as settings',
    'test/architectureRules.test.ts': 'takes the place of test/architectureRules.test.ts, which the proof writes',
    'Test/ArchitectureRules.test.ts': 'takes the place of test/architectureRules.test.ts, which the proof writes',
    'test/architectureRules.test.ts/a.ts': 'takes the place of test/architectureRules.test.ts, which the proof writes',
    test: 'takes the place of test/architectureRules.test.ts, which the proof writes',
    'kanon.oxlintrc.json': 'takes the place of kanon.oxlintrc.json, which the proof writes',
    'tsconfig.kanon-proof.json': 'takes the place of tsconfig.kanon-proof.json, which the proof writes',
  };
  for (const [file, why] of Object.entries(refused)) {
    for (const kind of ['bad', 'good']) {
      assert.deepEqual(problems(kind, { files: [{ path: file, code: 'x' }] }), [`N-001: ${kind}_project path ${file} ${why}`]);
      assert.deepEqual(problems(kind, { path: file }), [`N-001: ${kind}_project path ${file} ${why}`]);
    }
  }
  // What the `files` globs of the guard rows name, and what "Config to copy" includes.
  for (const file of ['package.json', 'tsconfig.json', 'vitest.config.ts', 'Dockerfile', 'Dockerfile.dev', 'docker-compose.yml', 'Procfile', 'pnpm-workspace.yaml', 'scripts/start.sh', 'test/orders.test.ts', 'src/modules/orders/contracts.ts', 'drizzle.config.ts']) {
    assert.deepEqual(problems('bad', { files: [{ path: file, code: 'x' }] }), [], file);
  }
  const root = makeRoot(t, [entry('N-001', 'Oxlint', { scope: 'node', examples: { ...examples, bad_project: { files: [{ path: 'postcss.config.mjs', code: 'x' }] } } })], { entries: {} }, { oxlint: { entries: { 'N-001': { rules: { 'no-console': 'error' } } } } });
  const run = cliWith({ env: { ...process.env, PATH: path.dirname(process.execPath) } }, 'prove', '--root', root);
  assert.equal(run.out.trim(), 'N-001: bad_project path postcss.config.mjs has the name of a config file of the tools that prove it', 'prove stops before it installs or runs a tool');
});

test('example projects: writeProject refuses a path that leaves its folder', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const bad of ['../x.ts', 'a/../../x.ts', '/tmp/x.ts']) {
    assert.throws(() => writeProject(dir, { stack: 'node', files: [{ path: bad, code: 'x' }] }), /outside the project folder/, bad);
  }
  assert.equal(existsSync(path.join(dir, '..', 'x.ts')), false);
});

test('example projects: the tsconfig options are the ones of "Config to copy" in node-tooling.md and nestjs-tooling.md', () => {
  const copied = (file) => {
    const section = readKanon(file).split('## Config to copy')[1];
    return JSON.parse(/```json\n(\{\n {2}"compilerOptions"[\s\S]*?\n\})\n```/.exec(section)[1]);
  };
  for (const [stack, file] of [['node', 'node-kanon/references/node-tooling.md'], ['nestjs', 'nestjs-kanon/references/nestjs-tooling.md']]) {
    const config = copied(file);
    assert.deepEqual(COMPILER_OPTIONS[stack], config.compilerOptions, stack);
    assert.deepEqual(INCLUDE, config.include, stack);
    const written = JSON.parse(tsconfigText(stack));
    assert.equal(written.compilerOptions.skipLibCheck, true);
    delete written.compilerOptions.skipLibCheck;
    assert.deepEqual(written.compilerOptions, config.compilerOptions, stack);
  }
  assert.equal(JSON.parse(tsconfigText('node', { erasableSyntaxOnly: undefined })).compilerOptions.erasableSyntaxOnly, undefined);
  assert.equal(JSON.parse(tsconfigText('node', { strict: false })).compilerOptions.strict, false);
});

test('example projects: a project holds package.json and tsconfig.json first, so an example file may replace them', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-proj-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeProject(dir, { stack: 'node', files: [{ path: 'src/a/b.ts', code: 'export {};\n' }, { path: 'tsconfig.json', code: '{"own":true}' }] });
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).type, 'module');
  assert.equal(readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'), '{"own":true}');
  assert.equal(existsSync(path.join(dir, 'src', 'a', 'b.ts')), true);
  const catalogEntry = { examples: { bad: 'x', good: 'y', good_project: { path: 'src/config/c.ts', files: [{ path: 'src/d.ts', code: 'z' }] } } };
  assert.deepEqual(exampleFiles(catalogEntry, 'bad', 'node'), [{ path: 'src/example.ts', code: 'x' }]);
  assert.deepEqual(exampleFiles(catalogEntry, 'good', 'nestjs'), [{ path: 'src/config/c.ts', code: 'y' }, { path: 'src/d.ts', code: 'z' }]);
});

test('example projects: a package pinned at two versions across the spec files is a problem', () => {
  const { versions, problems } = pinnedVersions({ 'oxlint.json': { packages: { zod: '4.0.0', typescript: '7.1.2' } }, 'tsc.json': { packages: { zod: '4.1.0', rxjs: '7.8.2' } } });
  assert.equal(versions.rxjs, '7.8.2');
  assert.deepEqual(problems, ['zod is pinned at 4.0.0 in oxlint.json and at 4.1.0 in tsc.json']);
  assert.deepEqual(pinnedVersions({ 'tsc.json': { packages: { typescript: '7.0.0' } } }).problems, ['typescript is pinned at 7.1.2 in example-project.mjs and at 7.0.0 in tsc.json']);
});

test('the fixture root: check passes for the catalog, the four spec files and the row files', () => {
  const run = cli('check', '--root', fixtureRoot);
  assert.equal(run.code, 0, run.out);
});

test('tsc: the fixture compiles to a fragment of compilerOptions with a comment per rule, for each stack', (t) => {
  const node = fixtureOut(t, 'tsc', '--stack', 'node');
  const nest = fixtureOut(t, 'tsc', '--stack', 'nestjs');
  assert.equal(node.run.code, 0, node.run.out);
  assert.match(node.run.out, /1 option\(s\) from 1 check\(s\)/);
  assert.match(node.text, /^\/\/ @generated by kanon\/kanon-compile/);
  assert.match(node.text, /\/\/ NTOOL-002: Only syntax that Node can erase\./);
  assert.match(node.text, /"erasableSyntaxOnly": true\n/);
  assert.doesNotMatch(node.text, /NESTTOOL-004|strictPropertyInitialization/);
  assert.match(nest.text, /\/\/ NESTTOOL-004: strictPropertyInitialization stays on\./);
  assert.match(nest.text, /"strictPropertyInitialization": true\n/);
  assert.doesNotMatch(nest.text, /NTOOL-002|erasableSyntaxOnly/, 'NTOOL-002 is superseded in nestjs');
  assert.equal(isGenerated(node.text), true);
  assert.deepEqual(JSON.parse(node.text.replace(/^\s*\/\/.*$/gm, '')), { compilerOptions: { erasableSyntaxOnly: true } });
});

test('tsc: two entries that set one option to the same value share it, with both comments', () => {
  const items = [{ id: 'A-1', spec: { options: { strict: true } }, text: 'A-1: one.' }, { id: 'B-1', spec: { options: { strict: true, noEmit: true } }, text: 'B-1: two.' }];
  const { json, options, problems } = renderTsc(items);
  assert.deepEqual(problems, []);
  assert.equal(options, 2);
  assert.match(json, /"noEmit": true,\n {4}\/\/ A-1: one\.\n {4}\/\/ B-1: two\.\n {4}"strict": true\n/);
  const clash = renderTsc([{ id: 'A-1', spec: { options: { strict: true } }, text: 'A-1' }, { id: 'B-1', spec: { options: { strict: false } }, text: 'B-1' }]);
  assert.deepEqual(clash.problems, ['B-1: compilerOptions.strict is false, and A-1 sets it to true; a fragment holds one value per option']);
});

test('tsc: the spec check names a missing code, a bad option value, two values for one option, a stack that is not a Node stack and a draft with options', (t) => {
  const tsc = (id, extra) => entry(id, 'tsc', { scope: 'node', checks: [{ tool: 'tsc', coverage: 'c', status: 'verified' }], ...extra });
  const entries = [tsc('T-001'), tsc('T-002'), tsc('T-003'), tsc('T-004'), tsc('T-005', { scope: 'nextjs' }), tsc('T-006'), tsc('T-007', { scope: 'nestjs', family: 'nestjs-tooling' })];
  const spec = { entries: {
    'T-001': { options: { noEmit: true } },
    'T-002': { options: { noEmit: true, strict: { deep: 1 } }, codes: ['bad'] },
    'T-003': { options: { strict: true }, codes: ['TS2322'] },
    'T-004': { options: { strict: false }, codes: ['TS2322'] },
    'T-005': { options: { strict: true }, codes: ['TS2322'] },
    'T-006': { options: { strict: true }, codes: ['TS2322'], draft: 'both' },
    'T-007': { options: { strict: true }, codes: ['TS2322'], needs: ['zod'], superseded_in: { node: 'x: y' } },
  } };
  const catalog = loadCatalog(makeRoot(t, entries, { entries: {} }, { tsc: spec }));
  const text = checkTscSpec(spec, catalog, 'tsc.json').join('\n');
  assert.match(text, /T-001: "codes" must be a non-empty list of error codes such as TS1294/);
  assert.match(text, /T-002: option strict must be a boolean, a string, a number or a list of those/);
  assert.match(text, /T-002: "codes" must be a non-empty list of error codes/);
  assert.match(text, /T-004: compilerOptions\.strict is false, and T-003 sets it to true/);
  assert.match(text, /T-005: a tsc check is compiled for the node and nestjs stacks only, and this entry is in neither/);
  assert.match(text, /T-006: "options" and "draft" are two answers, use one/);
  assert.match(text, /T-007: needs zod, which is not pinned in "packages" of tsc\.json/);
  assert.match(text, /T-007: superseded_in names the node stack, which does not take this entry/);
});

test('tsc: a run that prints a diagnostic with no file, or exits non-zero with no diagnostic, is a crash', () => {
  assert.deepEqual(parseTsc({ stdout: '', stderr: '', status: 0 }), { diagnostics: [] });
  assert.deepEqual(parseTsc({ stdout: 'src/e.ts(1,13): error TS1294: This syntax is not allowed.\n', stderr: '', status: 2 }), { diagnostics: [{ file: 'src/e.ts', line: 1, code: 'TS1294', text: 'This syntax is not allowed.' }] });
  assert.match(parseTsc({ stdout: 'error TS18003: No inputs were found in config file.\n', stderr: '', status: 2 }).crashed, /printed a diagnostic with no file: error TS18003/);
  assert.match(parseTsc({ stdout: '', stderr: 'boom', status: 3 }).crashed, /exited 3 and printed no diagnostic: boom/);
  assert.match(parseTsc({ stdout: '', stderr: 'spawnSync tsc ENOENT', status: null, failed: true }).crashed, /tsc did not run/);
});

test('guard rows: every ts block splits into statements that join back to the block, and there are 37 rows', () => {
  let rows = 0;
  for (const file of guardFiles) {
    const markdown = readKanon(file);
    for (const block of tsBlocks(markdown)) assert.equal(splitStatements(block).join('\n'), block, file);
    const found = statementsOf(file, markdown).filter((s) => s.row).map((s) => s.row);
    rows += found.length;
    assert.deepEqual(found, [...markdown.matchAll(/^ {2}id: '([A-Z]+-\d+)'/gm)].map((m) => m[1]), file);
  }
  assert.equal(rows, 37);
});

test('guard rows: each row compiles alone, with the helper and every declaration it uses and no other row', () => {
  const root = path.join(repoRoot, 'kanon');
  for (const file of guardFiles) {
    for (const { row } of statementsOf(file, readKanon(file)).filter((s) => s.row)) {
      const built = buildGuardFile(root, guardFiles[0], [{ id: row, text: `${row}: text.`, rows: file }]);
      assert.deepEqual(built.problems, [], row);
      assert.equal((built.ts.match(/^guardRow\(\{/gm) ?? []).length, 1, row);
      assert.match(built.ts, new RegExp(`^// ${row}: text\\.\\nguardRow\\(\\{\\n  id: '${row}',`, 'm'));
      assert.equal(isGenerated(built.ts), true, row);
    }
  }
  const nestRow = buildGuardFile(root, guardFiles[0], [{ id: 'NESTPERS-004', text: 'NESTPERS-004: t.', rows: guardFiles[1] }]);
  assert.match(nestRow.ts, /const PERSISTENCE_FILES =/, 'a nestjs row takes a declaration from the node file');
  assert.ok(nestRow.ts.indexOf('const PERSISTENCE_FILES =') < nestRow.ts.indexOf("id: 'NESTPERS-004'"));
});

test('guard rows: a declaration is written once, and the rows follow the order of the files', () => {
  const built = buildGuardFile(path.join(repoRoot, 'kanon'), guardFiles[0], [
    { id: 'NESTMOD-002', text: 'NESTMOD-002: t.', rows: guardFiles[1] },
    { id: 'NISO-014', text: 'NISO-014: t.', rows: guardFiles[0] },
    { id: 'NTOOL-005', text: 'NTOOL-005: t.', rows: guardFiles[0] },
  ]);
  assert.deepEqual(built.problems, []);
  assert.deepEqual([...built.ts.matchAll(/^ {2}id: '([A-Z]+-\d+)'/gm)].map((m) => m[1]), ['NISO-014', 'NTOOL-005', 'NESTMOD-002']);
  for (const name of ['ENV_READ', 'ENV_DESTRUCTURED', 'SOURCE']) assert.equal(built.ts.match(new RegExp(`^const ${name} =`, 'gm')).length, 1, name);
  assert.equal(built.ts.match(/^function guardRow/gm).length, 1);
});

test('guard rows: a declaration behind another statement is a problem, and the word in an expression or a body is not', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-later-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const block = (...lines) => ['```ts', ...lines, '```', ''].join('\n');
  writeFileSync(path.join(dir, 'a.md'), block("const SOURCE = ['src/**'];", 'function guardRow(row: unknown): void {', '  void row;', '}') + block("const SHARED = 'a';", "guardRow({ id: 'X-001', files: SHARED });"));
  const problems = (...lines) => {
    writeFileSync(path.join(dir, 'b.md'), block(...lines) + block("guardRow({ id: 'X-002', files: SHARED });"));
    return buildGuardFile(dir, 'a.md', [{ id: 'X-001', text: 'X-001: t.', rows: 'a.md' }, { id: 'X-002', text: 'X-002: t.', rows: 'b.md' }]).problems;
  };
  const later = (words) => [`b.md (ts block 1): ${words} stands behind another statement, where its name is not read; start it in column 0 of a line of its own`];
  for (const [words, ...lines] of [
    ['const SHARED', "const A = 1; const SHARED = 'b';"],
    ['const SHARED', 'const A = 1;', "  const SHARED = 'b';"],
    ['const SHARED', "guardRow({ id: 'X-003', files: SOURCE,", "}); const SHARED = 'b';"],
    ['let SHARED', 'const A = SOURCE', '  export let SHARED = 1;'],
    ['function SHARED', 'function a() {} async function SHARED() {}'],
    ['type SHARED', 'type A = string', '  type SHARED = A;'],
    ['class SHARED', 'class A {} export abstract class SHARED {}'],
    ['import SHARED', "import a from 'a'; import SHARED from 'b';"],
  ]) assert.deepEqual(problems(...lines), later(words), lines.join('\n'));
  for (const line of [
    'const A = 1, B = 2; // const SHARED = 3;',
    "const A = '; const SHARED = 1';",
    'const A = [1] as const;',
    'const A = SOURCE ? class {} : async function () { const SHARED = 1; };',
    "const A = import('a');",
    "export const A: typeof import('a') = { type: 1, class: 2 }.type;",
    'export default class A extends B { static type = 1; }',
    'export const enum A { B }',
  ]) assert.deepEqual(problems(line), [], line);
});

test('guard rows: a missing row, an undeclared name, a repeated ID and a missing file are problems and write nothing', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-rows-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fence = '```';
  const block = (...lines) => [`${fence}ts`, ...lines, fence, ''];
  writeFileSync(path.join(dir, 'a.md'), [
    '# rows', '',
    ...block('type GuardRow = { id: string };', "const SOURCE = ['src/**'];", 'function guardRow(row: GuardRow): void {', '  void row;', '}'),
    ...block('guardRow({', "  id: 'X-001',", '  files: MISSING_NAME,', '});'),
    ...block('guardRow({', "  id: 'X-002',", '  files: SOURCE,', '  pattern: build(),', '});'),
    ...block('guardRow({', "  id: 'X-003',", '  files: SOURCE,', '  allowlist: [],', '});'),
    ...block('guardRow({', "  id: 'X-003',", '  files: SOURCE,', '});'),
  ].join('\n'));
  const one = (id, rows = 'a.md') => buildGuardFile(dir, 'a.md', [{ id, text: `${id}: t.`, rows }]);
  assert.deepEqual(one('X-001').problems, ['X-001: the row uses MISSING_NAME, which no ts block declares']);
  assert.deepEqual(one('X-002').problems, ['X-002: the row uses build, which no ts block declares']);
  assert.deepEqual(one('X-004').problems, ['X-004: no row with this ID in a.md']);
  assert.deepEqual(one('X-003').problems, ['X-003: two rows have this ID (a.md and a.md)']);
  assert.deepEqual(one('X-003', 'gone.md').problems, ['gone.md: no such file']);
  assert.equal(one('X-001').ts, '');
  assert.deepEqual(usedNames("guardRow({ id: 'x', judge: (m) => ok ? (a && NAME) : c, files: SOURCE });").free.sort(), ['NAME', 'SOURCE', 'guardRow'], 'a name in a ternary branch counts, and a lowercase name that is not called does not');
});

test('guard rows: a name that two statements declare is a problem that names both places, across the row files, in one file and in the helper', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-dup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fence = '```';
  const block = (...lines) => [`${fence}ts`, ...lines, fence, ''].join('\n');
  const helper = block("const SOURCE = ['src/**'];", 'function guardRow(row: unknown): void {', '  void row;', '}');
  const row = (id, ...before) => block(...before, `guardRow({ id: '${id}', files: SOURCE, pattern: ENV_READ });`);
  const build = (a, b) => {
    writeFileSync(path.join(dir, 'a.md'), a);
    writeFileSync(path.join(dir, 'b.md'), b);
    return buildGuardFile(dir, 'a.md', [{ id: 'X-001', text: 'X-001: t.', rows: 'a.md' }, { id: 'X-002', text: 'X-002: t.', rows: 'b.md' }]);
  };
  const first = helper + row('X-001', 'const ENV_READ = /a/;');
  assert.deepEqual(build(first, row('X-002')).problems, []);
  const two = build(first, row('X-002', 'const ENV_READ = /b/;'));
  assert.deepEqual(two.problems, ['ENV_READ is declared twice, in a.md (ts block 2) and in b.md (ts block 1); rename one']);
  assert.equal(two.ts, '');
  const one = (...lines) => build(first + block(...lines), row('X-002')).problems;
  assert.deepEqual(one('let ENV_READ = 1;'), ['ENV_READ is declared twice, in a.md (ts block 2) and in a.md (ts block 3); rename one']);
  assert.deepEqual(one('type SOURCE = string;'), ['SOURCE is declared twice, in a.md (ts block 1) and in a.md (ts block 3); rename one']);
  assert.deepEqual(one("import { a as b } from 'node:path';", 'const [b] = [1];'), ['b is declared twice, in a.md (ts block 3) and in a.md (ts block 3); rename one']);
  assert.deepEqual(one('function f(a: string): void;', 'function f(a: unknown): void {', '  void a;', '}'), ['f is declared twice, in a.md (ts block 3) and in a.md (ts block 3); rename one']);
  assert.deepEqual(one('const Mode = { A: 1 } as const;', 'type Mode = keyof typeof Mode;'), ['Mode is declared twice, in a.md (ts block 3) and in a.md (ts block 3); rename one']);
});

test('guard rows: the real row files declare each name once', () => {
  const wanted = guardFiles.flatMap((file) => statementsOf(file, readKanon(file)).filter((s) => s.row).map((s) => ({ id: s.row, text: `${s.row}: t.`, rows: file })));
  assert.deepEqual(buildGuardFile(path.join(repoRoot, 'kanon'), guardFiles[0], wanted).problems, []);
});

test('guard rows: a statement is not split inside a template literal or a block comment that has text in column 0', () => {
  const block = ['const a = `', 'const b = 1;', 'function c() {}', '${1 +', '2}', '`;', 'const d = 2;', '/*', 'const e = 3;', '*/', 'const f = 4;'].join('\n');
  const parts = splitStatements(block);
  assert.equal(parts.length, 3, JSON.stringify(parts));
  assert.equal(parts.join('\n'), block);
  assert.deepEqual(parts.map((s) => declaredTsNames(s)), [['a'], ['d'], ['f']]);
  assert.deepEqual(splitStatements("const s = '`';\nconst t = 1;").length, 2);
  assert.deepEqual(splitStatements('const r = /`/;\nconst t = `x`;\nconst u = 1;').length, 3);
});

test('guard rows: declaredNames reads every declarator, enums, abstract classes, default exports, namespaces and destructuring defaults', () => {
  const names = (code) => declaredTsNames(code).sort();
  assert.deepEqual(names('const a = 3, b = 4;'), ['a', 'b']);
  assert.deepEqual(names('let x, y;'), ['x', 'y']);
  assert.deepEqual(names('const a: Map<string, number> = new Map(), b = [1, 2], c = (1, 2);'), ['a', 'b', 'c']);
  assert.deepEqual(names('const f = (p: number, q: number) => p + q, g = 1;'), ['f', 'g']);
  assert.deepEqual(names('const enum E { A }'), ['E']);
  assert.deepEqual(names('export const enum E { A }'), ['E']);
  assert.deepEqual(names('declare const enum E { A }'), ['E']);
  assert.deepEqual(names('abstract class C {}'), ['C']);
  assert.deepEqual(names('export abstract class C {}'), ['C']);
  assert.deepEqual(names('export default function f() {}'), ['f']);
  assert.deepEqual(names('export default class K {}'), ['K']);
  assert.deepEqual(names('export default async function* g() {}'), ['g']);
  assert.deepEqual(names('namespace N { export const x = 1; }'), ['N']);
  assert.deepEqual(names('export declare namespace M {}'), ['M']);
  assert.deepEqual(names('const { a = DEFAULT_X } = o;'), ['a']);
  assert.deepEqual(names('const { a: { b = F(1, 2) }, c: [d, e = G], ...rest } = o, z = 1;'), ['b', 'd', 'e', 'rest', 'z']);
  assert.deepEqual(names("const { 'k': k2, [KEY]: k3, k4 } = o;"), ['k2', 'k3', 'k4']);
  assert.deepEqual(usedNames('const { a = DEFAULT_X } = o;').free, ['DEFAULT_X']);
});

test('guard rows: a method shorthand in an object or a class is not a call', () => {
  assert.deepEqual(usedNames("guardRow({ id: 'x', judge(match, file) { return helper(match, file); } });").free.sort(), ['guardRow', 'helper']);
  assert.deepEqual(usedNames('class K { run(a: number): boolean { return other(a); } static make(b) { return b; } async *gen() {} get v() { return 1; } }').free.sort(), ['other']);
  assert.deepEqual(usedNames('const o = { a: cond ? f(x) : g(y), h(z) { return z; } };').free.sort(), ['f', 'g']);
  assert.deepEqual(usedNames('const o = [1, f(x), g(y)];').free.sort(), ['f', 'g']);
});

test('guard rows: top-level code that is no declaration, import or row is a problem and not dropped', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-stray-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fence = '```';
  const block = (...lines) => [`${fence}ts`, ...lines, fence, ''];
  writeFileSync(path.join(dir, 'a.md'), [
    '# rows', '',
    ...block('type GuardRow = { id: string };', 'function guardRow(row: GuardRow): void {', '  void row;', '}', 'guardRow({ id: "H-000" });'),
    ...block('const SOURCE = 1;', '// a comment alone is fine', 'console.log(SOURCE);', "guardRow({ id: 'X-001', files: SOURCE });"),
    ...block("guardRow({ id: 'X-002', files: SOURCE });", 'if (SOURCE) {', '  guardRow(other);', '}'),
    ...block('guardRow(nothing);'),
    ...block('// only a comment'),
  ].join('\n'));
  const built = buildGuardFile(dir, 'a.md', [{ id: 'X-001', text: 'X-001: t.', rows: 'a.md' }]);
  assert.equal(built.ts, '');
  assert.equal(built.problems.length, 3, built.problems.join('\n'));
  assert.match(built.problems.join('\n'), /a\.md: a top-level statement is no declaration, import or row and would be dropped: console\.log\(SOURCE\);/);
  assert.match(built.problems.join('\n'), /if \(SOURCE\)/);
  assert.match(built.problems.join('\n'), /guardRow\(nothing\)/);
});

test('guard rows: quoted allowlist text escapes a carriage return', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-q-'));
  try {
    const fence = '```';
    writeFileSync(path.join(dir, 'a.md'), ['# rows', '', `${fence}ts`, 'type GuardRow = { id: string; allowlist: unknown[] };', 'function guardRow(row: GuardRow): void {', '  void row;', '}', fence, '', `${fence}ts`, "guardRow({ id: 'X-001', allowlist: [], });", fence, ''].join('\n'));
    const built = buildGuardFile(dir, 'a.md', [{ id: 'X-001', text: 'X-001: t.', rows: 'a.md' }], { 'X-001': [{ key: 'a\rb\nc', reason: "it's\\" }] });
    assert.deepEqual(built.problems, []);
    assert.ok(built.ts.includes("key: 'a\\rb\\nc'"), built.ts);
    assert.equal(built.ts.includes('\r'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard rows: allowlists go into the row, and a blank reason, a wrong shape and an unknown ID are problems', () => {
  const root = path.join(repoRoot, 'kanon');
  const wanted = [{ id: 'NISO-014', text: 'NISO-014: t.', rows: guardFiles[0] }];
  const tricky = { key: "src/it's $&/$'x.ts", reason: "the $` and \\ and 'quote' survive" };
  const built = buildGuardFile(root, guardFiles[0], wanted, { 'NISO-014': [tricky, { key: 'src/b.ts', reason: 'why' }] });
  assert.deepEqual(built.problems, []);
  const expected = "allowlist: [\n    { key: 'src/it\\'s $&/$\\'x.ts', reason: 'the $` and \\\\ and \\'quote\\' survive' },\n    { key: 'src/b.ts', reason: 'why' },\n  ],";
  assert.ok(built.ts.includes(expected), built.ts.slice(built.ts.indexOf('allowlist:') - 20, built.ts.indexOf('allowlist:') + 200));
  assert.deepEqual(buildGuardFile(root, guardFiles[0], wanted, { 'NESTMOD-002': [{ key: 'a', reason: 'b' }] }).problems, ['NESTMOD-002: an allowlist entry for a row that is not in the output']);
  assert.deepEqual(checkAllowlists({ 'NISO-014': [{ key: 'a', reason: '  ' }] }), ['NISO-014: allowlist entry "a" has a blank reason']);
  assert.deepEqual(checkAllowlists({ 'NISO-014': [{ key: 'a' }] }), ['NISO-014: allowlist entry 1 must be { key, reason }, two strings']);
  assert.deepEqual(checkAllowlists({ 'NISO-014': 'x' }), ['NISO-014: the allowlist must be a list of { key, reason }']);
  assert.deepEqual(checkAllowlists([]), ['the allowlists file must hold an object of row ID to a list of { key, reason }']);
  assert.deepEqual(checkAllowlists({ 'NISO-014': [{ key: 'a', reason: 'b' }] }), []);
});

test('vitest: the fixture compiles to one test file per stack with the rows in file order, and the superseded row is left out of nestjs', (t) => {
  const node = fixtureOut(t, 'vitest', '--stack', 'node');
  const nest = fixtureOut(t, 'vitest', '--stack', 'nestjs');
  assert.equal(node.run.code, 0, node.run.out);
  assert.match(node.run.out, /2 row\(s\)/);
  const ids = (text) => [...text.matchAll(/^ {2}id: '([A-Z]+-\d+)'/gm)].map((m) => m[1]);
  assert.deepEqual(ids(node.text), ['NISO-014', 'NTOOL-005']);
  assert.deepEqual(ids(nest.text), ['NISO-014', 'NESTMOD-002']);
  assert.match(node.text, /^\/\/ NISO-014: process\.env is read only in src\/config\/\./m);
  assert.equal(isGenerated(node.text), true);
  assert.equal(isGenerated(nest.text), true);
  assert.match(node.text, /\/\/ @generated[^\n]*\n\/\/ An exception to a row goes in the allowlists file/);
});

test('vitest: --allowlists fills the allowlist of a row, and a bad file or an ID that is not in the output stops with a problem', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-allow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, value) => {
    const file = path.join(dir, name);
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  };
  const out = path.join(dir, 'rows.ts');
  const run = (file) => cli('vitest', '--stack', 'node', '--out', out, '--allowlists', file, '--root', fixtureRoot);
  const good = run(write('good.json', { 'NISO-014': [{ key: 'src/jobs/import.ts', reason: 'The import job reads the variables itself.' }] }));
  assert.equal(good.code, 0, good.out);
  assert.match(readFileSync(out, 'utf8'), /\{ key: 'src\/jobs\/import\.ts', reason: 'The import job reads the variables itself\.' \}/);
  rmSync(out);
  for (const [name, value, message] of [
    ['blank.json', { 'NISO-014': [{ key: 'a', reason: ' ' }] }, /allowlist entry "a" has a blank reason/],
    ['shape.json', { 'NISO-014': { key: 'a' } }, /the allowlist must be a list of/],
    ['unknown.json', { 'NESTMOD-002': [{ key: 'a', reason: 'b' }] }, /NESTMOD-002: an allowlist entry for a row that is not in the output/],
    ['broken.json', '{', /cannot read the allowlists/],
  ]) {
    const bad = run(write(name, value));
    assert.equal(bad.code, 1, name);
    assert.match(bad.out, message, name);
    assert.equal(existsSync(out), false, `${name} wrote nothing`);
  }
});

test('vitest and tsc: a root with no rows says nothing compiled and exits 1', () => {
  for (const command of ['vitest', 'tsc']) {
    const run = cli(command, '--stack', 'node', '--out', path.join(tmpdir(), 'kanon-never-written.out'));
    assert.equal(run.code, 1, command);
    assert.match(run.out, /^nothing compiled: no verified (?:Vitest|tsc) check applies to the node stack/, command);
  }
});

test('vitest: the spec check names a row that is not in the file, a missing helper and a draft with rows', (t) => {
  const vit = (id, extra) => entry(id, 'Vitest', { scope: 'node', checks: [{ tool: 'Vitest', coverage: 'c', status: 'verified' }], ...extra });
  const entries = [vit('V-001'), vit('V-002'), vit('V-003')];
  const helper = '../../../node-kanon/references/guard-rows.md';
  const spec = { helper, entries: { 'V-001': { rows: helper }, 'V-002': { rows: helper, draft: 'both' }, 'V-003': { rows: 7 } } };
  const catalog = loadCatalog(makeRoot(t, entries, { entries: {} }, { vitest: spec }));
  const text = checkVitestSpec(spec, catalog, 'vitest.json', fixtureRoot).join('\n');
  assert.match(text, /V-001: no row with this ID in \.\.\/\.\.\/\.\.\/node-kanon\/references\/guard-rows\.md/);
  assert.match(text, /V-002: "rows" and "draft" are two answers, use one/);
  assert.match(text, /V-003: "rows" must be the path of a Markdown file/);
  assert.match(checkVitestSpec({ entries: spec.entries }, catalog, 'vitest.json').join('\n'), /"helper" must name the Markdown file whose first ts block is the helper/);
});

test('vitest: a test file that does not load, a missing report, or a row that did not run once is a crash, and only a violation line of the row counts', () => {
  const file = (results, message = '') => ({ name: 'x', message, results });
  assert.match(judgeFile('X-001', file([], 'SyntaxError: Unexpected token')).crashed, /did not load: SyntaxError/);
  assert.match(judgeFile('X-001', undefined).crashed, /did not report/);
  assert.match(judgeFile('X-001', file([{ title: 'other', status: 'passed', messages: '' }])).crashed, /expected one test named "X-001 finds no violation"/);
  assert.deepEqual(judgeFile('X-001', file([{ title: 'X-001 finds no violation', status: 'passed', messages: '' }])), { passed: true });
  const fail = (messages) => judgeFile('X-001', file([{ title: 'X-001 finds no violation', status: 'failed', messages }]));
  assert.deepEqual(fail("expected 'X-001 src/a.ts:2 process.env\\n  Fix: x' to be ''").violations, ['src/a.ts:2']);
  assert.deepEqual(fail('X-001 src/a.ts:2').violations, ['src/a.ts:2']);
  assert.deepEqual(fail('X-001 scans no file: src/** matches nothing in /x\\nX-001 allowlist entry "k" (r) matches no violation: delete the entry.').violations, []);
  assert.deepEqual(fail('X-001 is the id of more than one row. Give each row its own id.').violations, []);
  assert.deepEqual(fail('X-0011 src/a.ts:2 x').violations, []);
  assert.match(parseVitest({ report: undefined, stderr: 'Error: no config', stdout: '' }).crashed, /no config/);
  assert.equal(parseVitest({ report: '{"testResults":[{"name":"a","message":"m","assertionResults":[{"title":"t","status":"passed","failureMessages":[]}]}]}' }).files[0].results[0].title, 't');
});

test('Node tools: the usage takes tsc and vitest for node and nestjs only, and refuses options another command owns', () => {
  const out = path.join(tmpdir(), 'kanon-never-written.out');
  for (const command of ['tsc', 'vitest']) {
    for (const stack of ['nextjs', 'laravel', 'vue']) assert.equal(cli(command, '--stack', stack, '--out', out).code, 2, `${command} ${stack}`);
    assert.equal(cli(command, '--stack', 'node').code, 2, `${command} without --out`);
    assert.equal(cli(command, '--stack', 'node', '--out', out, '--params', 'x').code, 2, `${command} --params`);
    assert.equal(cli(command, '--stack', 'node', '--out', out, '--only', 'X-001').code, 2, `${command} --only`);
  }
  assert.equal(cli('tsc', '--stack', 'node', '--out', out, '--allowlists', 'x.json').code, 2);
  assert.equal(cli('oxlint', '--stack', 'node', '--out', out, '--allowlists', 'x.json').code, 2);
  assert.equal(cli('vitest', '--stack', 'node', '--out', out, '--allowlists').code, 2);
  const usage = cli('vitest').err;
  assert.match(usage, /compile\.mjs tsc --stack node\|nestjs --out <json>/);
  assert.match(usage, /compile\.mjs vitest --stack node\|nestjs --out <ts> \[--allowlists <json>\]/);
});

test('Oxlint node: the fixture fragments hold the rules of each stack by ID, with the zone bans merged and the superseded rule left out of nestjs', (t) => {
  const node = fixtureOut(t, 'oxlint', '--stack', 'node');
  const nest = fixtureOut(t, 'oxlint', '--stack', 'nestjs');
  assert.equal(node.run.code, 0, node.run.out);
  const idsIn = (text) => [...new Set([...text.matchAll(/^ *\/\/ ([A-Z]+-\d+):|"message":"([A-Z]+-\d+):/gm)].map((m) => m[1] ?? m[2]))].sort();
  assert.deepEqual(idsIn(node.text), ['NISO-005', 'NISO-011', 'NREL-005', 'TSTEST-001', 'TSTOOL-011']);
  assert.deepEqual(idsIn(nest.text), ['NESTHAND-003', 'NESTHTTP-002', 'NESTTEST-007', 'NISO-005', 'NISO-011', 'NREL-005', 'TSTEST-001']);
  assert.doesNotMatch(nest.text, /TSTOOL-011|consistent-type-imports/);
  assert.match(node.text, /"typescript\/consistent-type-imports": "error"/);
  assert.doesNotMatch(node.text, /NESTHAND|@nestjs\/cqrs|@jest\/globals/);
  const parsed = JSON.parse(nest.text.replace(/^\s*\/\/.*$/gm, ''));
  assert.deepEqual(parsed.overrides.map((o) => o.files), [['src/**'], ['**/*.test.ts', 'test/**'], ['src/**/*.test.ts']]);
  const banned = (override) => override.rules['no-restricted-imports'].slice(1).map((b) => b.name);
  assert.deepEqual(banned(parsed.overrides[0]), ['@nestjs/cqrs', 'awilix', 'inversify', 'tsyringe', 'typedi']);
  assert.deepEqual(banned(parsed.overrides[1]), ['@jest/globals', 'jest', 'awilix', 'inversify', 'tsyringe', 'typedi']);
  assert.deepEqual(banned(parsed.overrides[2]), ['@nestjs/cqrs', '@jest/globals', 'jest', 'awilix', 'inversify', 'tsyringe', 'typedi']);
  assert.equal(isGenerated(nest.text), true);
});

test('Node proofs: the packages to install are oxlint, typescript, vitest and @types/node plus what the entries of the stacks need, whatever tool is proved', () => {
  const catalog = loadCatalog(fixtureRoot);
  const specs = loadSpecs(fixtureRoot);
  const all = { '@nestjs/common': '12.8.0', '@types/node': NODE_PINS['@types/node'], oxlint: OXLINT_VERSION, 'oxlint-tsgolint': '7.0.2007', 'reflect-metadata': '0.2.2', rxjs: '7.8.2', typescript: '7.1.2', vitest: NODE_PINS.vitest };
  assert.deepEqual(nodePackages(catalog, specs), all);
  assert.equal(nodePackages.length, 2, 'the list does not depend on the tool that is proved');
});

test('Node proofs: an entry is in effect for its own proof by the spec of the tool, and for the others by the spec files together', (t) => {
  const both = (id, extra) => entry(id, 'tsc', { scope: 'node', checks: [{ tool: 'tsc', coverage: 'c', status: 'verified' }, { tool: 'Vitest', coverage: 'c', status: 'verified' }], examples: { bad: 'b', good: `good ${id}` }, ...extra });
  const catalog = loadCatalog(makeRoot(t, [both('P-001'), entry('P-002', 'Oxlint', { scope: 'nestjs', family: 'nestjs-http', examples: { bad: 'b', good: 'good P-002' } })], { entries: {} }));
  const specs = { tsc: { entries: { 'P-001': { options: { strict: true }, codes: ['TS1'] } } }, vitest: { entries: { 'P-001': { rows: 'x.md', superseded_in: { nestjs: 'P-002: replaced' } } } }, oxlint: { entries: {} } };
  const item = catalog.all.find((o) => o.id === 'P-001');
  assert.deepEqual(ownStacksOf(specs.tsc.entries['P-001'], item), ['node', 'nestjs'], 'the tsc spec does not supersede it');
  assert.deepEqual(ownStacksOf(specs.vitest.entries['P-001'], item), ['node']);
  assert.deepEqual(nodeOthers(item, catalog, specs, specs.tsc.entries['P-001']).map((o) => o.id), ['P-002']);
  assert.deepEqual(nodeOthers(item, catalog, specs, specs.vitest.entries['P-001']).map((o) => o.id), [], 'in node only, it shares no stack with a nestjs entry');
});

// ---- Node proofs that install packages ------------------------------------------------------------------------

test('guard rows: every row compiled alone passes tsc in a nestjs project, so no row relies on a declaration of another', { skip: needsRegistry(), timeout: 300_000 }, (t) => {
  const install = sharedInstall();
  const dir = mkdtempSync(path.join(install.dir, 'rows-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(repoRoot, 'kanon');
  const files = [];
  for (const file of guardFiles) {
    for (const { row } of statementsOf(file, readKanon(file)).filter((s) => s.row)) {
      const built = buildGuardFile(root, guardFiles[0], [{ id: row, text: `${row}: text.`, rows: file }]);
      assert.deepEqual(built.problems, [], row);
      files.push({ path: `test/${row}.ts`, code: built.ts });
    }
  }
  writeProject(dir, { stack: 'nestjs', files });
  const run = spawnSync(install.bin('tsc'), ['-p', 'tsconfig.json', '--pretty', 'false'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.stdout, '', run.stdout.slice(0, 2000));
  assert.equal(run.status, 0);
});

test('Oxlint names: the real Oxlint reads each alias as the plugin that the table names, and the listed typescript rules as ESLint rules', { skip: needsRegistry(), timeout: 300_000 }, (t) => {
  const install = sharedInstall();
  const dir = mkdtempSync(path.join(install.dir, 'names-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rules = { typescript: 'no-explicit-any', react: 'button-has-type', 'react-perf': 'jsx-no-new-object-as-prop', 'jsx-a11y': 'alt-text', import: 'no-default-export', oxc: 'erasing-op', '@next/next': 'no-img-element' };
  const code = 'export const a: any = 1 * 0;\nexport const I = () => <div><img src="x" /><button style={{ color: "red" }}>x</button></div>;\nexport default a;\n';
  const cases = [
    ...Object.entries(PLUGIN_ALIASES),
    ['eslint-plugin-react', 'react'], ['oxlint-plugin-react', 'react'], ['@typescript-eslint/eslint-plugin', 'typescript'],
    ...Object.keys(rules).map((plugin) => [plugin, plugin]),
  ].map(([alias, plugin], i) => ({ file: `f${i}.tsx`, rule: `${alias}/${rules[plugin]}`, plugin }));
  for (const { file } of cases) writeFileSync(path.join(dir, file), code);
  const plugins = ['typescript', 'react', 'react-perf', 'jsx-a11y', 'import', 'oxc', 'nextjs'];
  const overrides = [
    ...cases.map(({ file, rule }) => ({ files: [file], rules: { [rule]: 'error' } })),
    { files: ['none.ts'], rules: Object.fromEntries(ESLINT_IN_TYPESCRIPT.map((name) => [`typescript/${name}`, 'error'])) },
  ];
  writeFileSync(path.join(dir, 'c.json'), JSON.stringify({ categories: { correctness: 'off' }, plugins, rules: {}, overrides }));
  const run = spawnSync(install.bin('oxlint'), ['-c', 'c.json', '--format', 'json', '.'], { cwd: dir, encoding: 'utf8' });
  const { diagnostics } = JSON.parse(run.stdout);
  const shown = { '@next/next': 'next' };
  for (const { file, rule, plugin } of cases) {
    assert.deepEqual(diagnostics.filter((d) => d.filename === file).map((d) => d.code), [`${shown[plugin] ?? plugin}(${rules[plugin]})`], rule);
  }
  const listed = JSON.parse(spawnSync(install.bin('oxlint'), ['--rules', '--format', 'json'], { encoding: 'utf8' }).stdout);
  const scopes = (name) => listed.filter((r) => r.value === name && ['eslint', 'typescript'].includes(r.scope)).map((r) => r.scope);
  for (const name of ESLINT_IN_TYPESCRIPT) assert.deepEqual(scopes(name), ['eslint'], name);
});

test('Node proofs: no file of an example runs, or sets the environment, in the real Vitest of the proof', { skip: needsRegistry(), timeout: 600_000 }, (t) => {
  const install = sharedInstall();
  const marks = mkdtempSync(path.join(tmpdir(), 'kanon-compile-marks-'));
  t.after(() => rmSync(marks, { recursive: true, force: true }));
  const esm = `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(path.join(marks, 'ran'))}, '');\nexport const it = () => {};\nexport default {};\n`;
  const cjs = `require('node:fs').writeFileSync(${JSON.stringify(path.join(marks, 'ran'))}, '');\nmodule.exports = () => ({ postcssPlugin: 'x' });\nmodule.exports.postcss = true;\n`;
  const named = JSON.stringify({ name: 'vitest', type: 'module', exports: { '.': './self.js', './*': './self.js' } });
  const candidates = {
    'postcss.config.mjs': { 'postcss.config.mjs': esm },
    'postcss.config.cjs': { 'postcss.config.cjs': cjs },
    '.postcssrc.mjs': { '.postcssrc.mjs': esm },
    'a postcss key in package.json': { 'package.json': JSON.stringify({ type: 'module', postcss: { plugins: { './plugin.cjs': {} } } }), 'plugin.cjs': cjs },
    'vite.config.ts': { 'vite.config.ts': esm },
    'vitest.config.ts': { 'vitest.config.ts': esm },
    'vitest.workspace.ts': { 'vitest.workspace.ts': esm },
    'a package.json named vitest': { 'package.json': named, 'self.js': esm },
    'node_modules/vitest': { 'node_modules/vitest/package.json': named, 'node_modules/vitest/self.js': esm },
    '__mocks__': { '__mocks__/vitest.ts': esm, '__mocks__/node:fs.ts': esm, '__mocks__/fs.ts': esm },
    '.env': { '.env': 'VITE_KANON_PROOF=1\n' },
  };
  const test = `import { it } from 'vitest';\nimport { writeFileSync } from 'node:fs';\nit('runs', () => {\n  if (process.env.VITE_KANON_PROOF || import.meta.env.VITE_KANON_PROOF) writeFileSync(${JSON.stringify(path.join(marks, 'ran'))}, '');\n});\n`;
  const ran = [];
  for (const [name, files] of Object.entries(candidates)) {
    const project = [...Object.entries(files).map(([file, code]) => ({ path: file, code })), { path: 'test/a.test.ts', code: test }];
    const parsed = withProject(install.dir, { stack: 'node', files: project }, (cwd) => parseVitest(runVitest(install.bin('vitest'), { cwd, include: ['test/a.test.ts'], configDir: install.dir })));
    assert.equal(parsed.files?.[0]?.results[0]?.status, 'passed', `${name}: ${JSON.stringify(parsed)}`);
    if (existsSync(path.join(marks, 'ran'))) ran.push(name);
    rmSync(path.join(marks, 'ran'), { force: true });
  }
  assert.deepEqual(ran, []);
});

test('Node proofs: a package.json of an example that has the name of a JS plugin does not take its place', { skip: needsRegistry(), timeout: 300_000 }, (t) => {
  const install = sharedInstall();
  const name = 'kanon-compile-test-plugin';
  const mark = path.join(install.dir, 'plugin-mark');
  const installed = path.join(install.dir, 'node_modules', name);
  t.after(() => [installed, mark].forEach((target) => rmSync(target, { recursive: true, force: true })));
  const plugin = (create) => `export default { meta: { name: 'kanon-test' }, rules: { 'no-debugger': { create: ${create} } } };\n`;
  const packageJson = JSON.stringify({ name, version: '1.0.0', type: 'module', exports: './index.js' });
  mkdirSync(installed);
  writeFileSync(path.join(installed, 'package.json'), packageJson);
  writeFileSync(path.join(installed, 'index.js'), plugin("(context) => ({ DebuggerStatement: (node) => context.report({ node, message: 'found' }) })"));
  const files = [{ path: 'package.json', code: packageJson }, { path: 'index.js', code: `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(mark)}, '');\n${plugin('() => ({})')}` }];
  const item = { id: 'P-001', entry: { id: 'P-001', family: 'node-isolation', scope: 'node', rule: 'r.', examples: { bad: 'debugger;\nexport {};\n', good: 'export {};\n', bad_project: { files }, good_project: { files } } } };
  const spec = { jsPlugins: [name], rules: { 'kanon-test/no-debugger': 'error' } };
  const ctx = { run: (job) => runOxlint(install.bin('oxlint'), job), dir: install.dir, stacks: ['node'], itemsOf: () => [{ id: 'P-001', spec, text: 'P-001: r.' }] };
  const result = proveNodeOxlint(item, spec, ctx);
  assert.equal(existsSync(mark), false, 'the example did not run');
  assert.deepEqual(result, { proven: true });
});

test('Node proofs: a JS plugin is the file that Oxlint itself would load, and one that is not in the install is a crash that names its entry', { skip: needsRegistry(), timeout: 300_000 }, (t) => {
  const install = sharedInstall();
  const name = 'kanon-compile-test-resolve';
  const installed = path.join(install.dir, 'node_modules', name);
  t.after(() => rmSync(installed, { recursive: true, force: true }));
  mkdirSync(installed);
  const plugin = (message) => `{ meta: { name: 'kanon-test' }, rules: { 'no-debugger': { create: (context) => ({ DebuggerStatement: (node) => context.report({ node, message: '${message}' }) }) } } };\n`;
  writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ name, version: '1.0.0', exports: { '.': { import: './both.mjs', require: './both.cjs' }, './esm': { import: './both.mjs' }, './cjs/*': './*.cjs' } }));
  writeFileSync(path.join(installed, 'both.mjs'), `export default ${plugin('from import')}`);
  writeFileSync(path.join(installed, 'both.cjs'), `module.exports = ${plugin('from require')}`);
  const messages = [];
  const run = (job) => {
    const result = runOxlint(install.bin('oxlint'), job);
    messages.push(...JSON.parse(result.stdout).diagnostics.map((d) => d.message));
    return result;
  };
  const examples = { bad: 'debugger;\nexport {};\n', good: 'export {};\n' };
  const item = { id: 'P-001', entry: { id: 'P-001', family: 'node-isolation', scope: 'node', rule: 'r.', examples } };
  const specOf = (specifier) => ({ jsPlugins: [specifier], rules: { 'kanon-test/no-debugger': 'error' } });
  const proveWith = (specifier, items = []) => {
    messages.length = 0;
    const result = proveNodeOxlint(item, specOf(specifier), { run, dir: install.dir, stacks: ['node'], itemsOf: () => items });
    return { ...result, from: [...new Set(messages)] };
  };
  assert.deepEqual(proveWith(name), { proven: true, from: ['from import'] });
  assert.deepEqual(proveWith(`${name}/esm`), { proven: true, from: ['from import'] });
  assert.deepEqual(proveWith(`${name}/cjs/both`), { proven: true, from: ['from require'] });
  const own = proveWith(`${name}/nope`);
  assert.deepEqual([own.proven, own.crashed], [false, true]);
  assert.match(own.reason, /^Oxlint could not run the rules: the JS plugin kanon-compile-test-resolve\/nope of P-001 is not in the install: Package subpath '\.\/nope' is not defined/);
  const other = proveWith(name, [{ id: 'P-002', spec: specOf('kanon-compile-test-gone'), text: 'P-002: r.' }]);
  assert.deepEqual([other.proven, other.crashed], [false, true]);
  assert.match(other.reason, /^Oxlint could not run the rules: on the whole node fragment: the JS plugin kanon-compile-test-gone of P-002 is not in the install: Cannot find module/);
});

test('Node proofs: a JS plugin that leads out of its package is a crash and does not run, also when check is passed by', { skip: needsRegistry(), timeout: 300_000 }, (t) => {
  const install = sharedInstall();
  const name = 'kanon-compile-test-leave';
  const installed = path.join(install.dir, 'node_modules', name);
  const outside = path.join(install.dir, 'kanon-compile-test-outside.js');
  const mark = path.join(install.dir, 'outside-mark');
  t.after(() => [installed, outside, mark].forEach((target) => rmSync(target, { recursive: true, force: true })));
  mkdirSync(installed);
  const plugin = "module.exports = { meta: { name: 'kanon-test' }, rules: { 'no-debugger': { create: (context) => ({ DebuggerStatement: (node) => context.report({ node, message: 'found' }) }) } } };\n";
  writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  writeFileSync(path.join(installed, 'inside.js'), plugin);
  writeFileSync(outside, `require('node:fs').writeFileSync(${JSON.stringify(mark)}, '');\n${plugin}`);
  symlinkSync(outside, path.join(installed, 'link.js'));
  const item = { id: 'P-001', entry: { id: 'P-001', family: 'node-isolation', scope: 'node', rule: 'r.', examples: { bad: 'debugger;\nexport {};\n', good: 'export {};\n' } } };
  const proveWith = (specifier) => proveNodeOxlint(item, { jsPlugins: [specifier], rules: { 'kanon-test/no-debugger': 'error' } }, { run: (job) => runOxlint(install.bin('oxlint'), job), dir: install.dir, stacks: ['node'], itemsOf: () => [] });
  assert.deepEqual(proveWith(`${name}/inside.js`), { proven: true });
  const file = path.basename(outside);
  const noExtension = file.slice(0, -3);
  for (const rest of [`%2e%2e/%2E./${file}`, `..\\..\\${file}`, `../../${file}`, `../../${noExtension}`, 'link.js', 'link']) {
    const specifier = `${name}/${rest}`;
    assert.deepEqual(proveWith(specifier), { proven: false, crashed: true, reason: `Oxlint could not run the rules: the JS plugin ${specifier} of P-001 is not in the install: it leads to a file outside the package ${name}` });
  }
  assert.equal(existsSync(mark), false, 'the file outside did not run');
});

test('Node proofs: a tsc check is proven only when tsc reads the main file of both examples with the options of the proof', { skip: needsRegistry(), timeout: 600_000 }, () => {
  const install = sharedInstall();
  const bad = 'export enum Status {\n  Paid,\n}\n';
  const fine = 'export const a = 1;\n';
  const own = { path: 'tsconfig.json', code: '{ "compilerOptions": { "noEmit": true }, "include": ["src"] }' };
  const helper = { path: 'src/b.ts', code: 'export const b = 1;\n' };
  const spec = { options: { erasableSyntaxOnly: true }, codes: ['TS1294'] };
  const ctx = { run: (job) => runTsc(install.bin('tsc'), job), dir: install.dir, stacks: ['node'] };
  const proveWith = (examples, others) => proveTscEntry({ id: 'N-001', entry: { scope: 'node', family: 'node-tooling', examples: { bad, good: fine, ...examples } } }, spec, ctx, others);
  assert.deepEqual(proveWith({}), { proven: true });
  assert.deepEqual(proveWith({ good_project: { files: [own, helper] } }), { proven: true });
  assert.match(proveWith({ good: bad, good_project: { files: [own] } }).reason, /With the option on, tsc reports TS1294 on the good example/);
  assert.deepEqual(proveWith({ bad_project: { files: [{ ...own, code: '{ "compilerOptions": { "erasableSyntaxOnly": true } }' }] } }), { proven: true });
  const unread = (kind, file) => ({ proven: false, reason: `The main file of the ${kind} example, ${file}, is not in the program that tsc checks, so the result says nothing about it.` });
  for (const file of ['src/a.js', 'src/a.txt']) assert.deepEqual(proveWith({ good: bad, good_project: { path: file, files: [helper] } }), unread('good', file));
  assert.deepEqual(proveWith({ bad: fine, bad_project: { path: 'src/a.js', files: [{ path: 'src/b.ts', code: bad }] } }), unread('bad', 'src/a.js'));
  const other = { id: 'N-002', stack: 'node', files: [{ path: 'src/example.ts', code: bad }, own] };
  assert.deepEqual(proveWith({}, [other]).conflicts, ['N-002'], 'the tsconfig.json of another entry does not hide a conflict');
});

test('Node proofs: an Oxlint check is proven only when its rules judge the main file of the good example, with the tsconfig.json of the pack', { skip: needsRegistry(), timeout: 600_000 }, () => {
  const install = sharedInstall();
  const ctx = { run: (job) => runOxlint(install.bin('oxlint'), job), dir: install.dir, stacks: ['node'], itemsOf: () => [] };
  const proveWith = (spec, examples) => proveNodeOxlint({ id: 'N-001', entry: { scope: 'node', family: 'node-tooling', rule: 'r.', examples } }, spec, ctx);
  const zone = { files: ['src/**'], rules: { 'no-console': 'error' } };
  const bad = 'console.log(1);\nexport {};\n';
  const helper = { path: 'src/b.ts', code: 'export const b = 1;\n' };
  const at = (file, good = bad) => proveWith(zone, { bad, good, good_project: { path: file, files: [helper] } });
  assert.deepEqual(at('src/a.ts', 'export {};\n'), { proven: true });
  assert.equal(at('scripts/a.ts').reason, 'The main file of the good example, scripts/a.ts, is outside the files of no-console or inside its exempt globs, so passing proves nothing.');
  assert.equal(at('src/a.txt').reason, 'The main file of the good example, src/a.txt, is not a file that Oxlint lints, so passing proves nothing.');
  assert.equal(at('src/a.min.js').reason, 'Oxlint skipped a file of the good example, as it does for a name such as x.min.js, so passing proves nothing.');

  const typed = { plugins: ['typescript'], typeAware: true, rules: { 'typescript/no-floating-promises': 'error' } };
  const floating = 'const f = async (): Promise<number> => 1;\nexport const g = (): void => {\n  f();\n};\n';
  for (const file of ['tsconfig.json', 'TSCONFIG.json', 'src/tsconfig.json', 'src/jsconfig.json']) {
    const good_project = { files: [{ path: file, code: '{ "compilerOptions": { "noLib": true }, "include": ["**/*"] }' }] };
    assert.match(proveWith(typed, { bad: floating, good: floating, good_project }).reason ?? 'proven', /^The good example trips typescript\/no-floating-promises/, file);
  }
});

test('Node proofs: a guard row is proven only when it reads the main file of the good example', { skip: needsRegistry(), timeout: 600_000 }, (t) => {
  const install = sharedInstall();
  const ctx = { run: (job) => runVitest(install.bin('vitest'), job), dir: install.dir, stacks: ['node'], root: path.join(repoRoot, 'kanon'), helper: guardFiles[0] };
  const bad = 'export const url = process.env.DATABASE_URL;\n';
  const config = { path: 'src/config/config.ts', code: bad };
  const proveWith = (examples) => proveGuardRow({ id: 'NISO-014', entry: { scope: 'node', family: 'node-isolation', rule: 'r.', examples: { bad, ...examples } } }, { rows: guardFiles[0] }, ctx);
  const good = 'export const connect = (url: string): string => url;\n';
  assert.deepEqual(proveWith({ good, good_project: { files: [config] } }), { proven: true });
  const unread = (file) => ({ proven: false, reason: `The row never reads the main file of the good example, ${file} (its globs leave it out), so passing proves nothing.` });
  assert.deepEqual(proveWith({ good: bad, good_project: { path: config.path } }), unread(config.path));
  const relative = mkdtempSync(path.join(install.dir, 'relative-'));
  t.after(() => rmSync(relative, { recursive: true, force: true }));
  const rows = readKanon(guardFiles[0]);
  const reading = rows.replace("readFileSync(join(ROOT, file), 'utf8')", "readFileSync(file, 'utf8')");
  assert.notEqual(reading, rows);
  writeFileSync(path.join(relative, 'rows.md'), reading);
  const item = { id: 'NISO-014', entry: { scope: 'node', family: 'node-isolation', rule: 'r.', examples: { bad, good } } };
  assert.deepEqual(proveGuardRow(item, { rows: 'rows.md' }, { ...ctx, root: relative, helper: 'rows.md' }), { proven: true }, 'a helper may read relative paths');
  assert.deepEqual(proveWith({ good: bad, good_project: { path: 'scripts/a.ts', files: [{ path: 'src/b.ts', code: good }] } }), unread('scripts/a.ts'), 'another file that the row reads does not count');
});

test('option sets: the real Oxlint reads a plan like globMatches does, for */**, a*/**, **/*.ts, a root-only region and ./dir globs written by an author', { skip: needsRegistry(), timeout: 300_000 }, (t) => {
  const install = sharedInstall();
  const dir = mkdtempSync(path.join(install.dir, 'plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = ['a.ts', 'ax.ts', 'b/ax.ts', 'a/x.ts', 'q/ax.ts', 'x/a.ts', 'b/c.tsx', 'ab/x/y.ts'];
  for (const file of files) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), 'export const x = window;\n');
  }
  const cs = [
    { id: 'E0', setting: ['error', 'g0'] },
    { id: 'E1', setting: ['error', 'g1'], files: ['**/*.ts'] },
    { id: 'E2', setting: ['error', 'g2'], files: ['*/**'] },
    { id: 'E3', setting: ['error', 'g3'], files: ['a*/**'] },
    { id: 'E4', setting: ['error', 'g4'], files: ['./a*.ts'] },
    { id: 'E5', setting: ['error', 'g5'], files: ['./a/**'] },
    { id: 'E6', setting: ['error', 'g6'], files: ['./*/*.ts'] },
  ];
  const plan = planOverrides('no-restricted-globals', cs);
  assert.deepEqual(plan.problems, []);
  const toOptions = (setting) => ['error', ...setting.slice(1).map((name) => ({ name, message: name }))];
  const config = {
    categories: { correctness: 'off' },
    plugins: [],
    rules: { 'no-restricted-globals': toOptions(plan.base) },
    overrides: plan.overrides.map((o) => ({ files: o.files, rules: { 'no-restricted-globals': o.setting === 'off' ? 'off' : toOptions(o.setting) } })),
  };
  writeFileSync(path.join(dir, 'oxlint.json'), JSON.stringify(config));
  // The globals g0..g6 are not real names, so the proof uses one file per name: each file uses every name.
  for (const file of files) writeFileSync(path.join(dir, file), ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6'].map((n) => `export const v${n} = ${n};\n`).join(''));
  const run = spawnSync(install.bin('oxlint'), ['-c', 'oxlint.json', '--format', 'json', '--no-ignore', ...files], { cwd: dir, encoding: 'utf8' });
  const report = JSON.parse(run.stdout);
  for (const file of files) {
    const got = report.diagnostics.filter((d) => d.filename === file).map((d) => /'(g\d)'|"(g\d)"|\b(g\d)\b/.exec(d.message)?.slice(1).find(Boolean)).sort();
    const want = cs.filter((c) => inScope(file, c)).flatMap((c) => c.setting.slice(1)).sort();
    assert.deepEqual(got, want, `${file}: ${JSON.stringify(plan.overrides)}`);
  }
});

test('Node proofs: a whole fragment that loses a zone ban leaves the entry unproven, with the stack in the reason', { skip: needsRegistry(), timeout: 300_000 }, () => {
  const install = sharedInstall();
  const bin = install.bin('oxlint');
  const zone = { id: 'Z-001', entry: { id: 'Z-001', family: 'nestjs-handlers', scope: 'nestjs', rule: 'No bus.', examples: { bad: "import { CommandBus } from '@nestjs/cqrs';\nexport const b = CommandBus;\n", good: 'export const ok = 1;\n' } } };
  const spec = { files: ['src/**'], rules: { 'no-restricted-imports': ['error', '@nestjs/cqrs'] } };
  const run = (dropZones) => (job) => {
    const config = readFileSync(path.join(job.cwd, job.config), 'utf8');
    if (dropZones && config.includes('"overrides"') && config.includes('Z-001') && config.includes('Y-001')) {
      writeFileSync(path.join(job.cwd, job.config), `${config.slice(0, config.indexOf('"overrides"')).replace(/,\s*$/, '')}\n}\n`);
    }
    return runOxlint(bin, job);
  };
  const base = { id: 'Y-001', spec: { rules: { 'no-restricted-imports': ['error', 'awilix'] } }, text: 'Y-001: No containers.' };
  const ctx = (dropZones) => ({ run: run(dropZones), dir: install.dir, stacks: ['nestjs'], itemsOf: () => [base] });
  assert.deepEqual(proveNodeOxlint(zone, spec, ctx(false)), { proven: true });
  const lost = proveNodeOxlint(zone, spec, ctx(true));
  assert.equal(lost.proven, false);
  assert.equal(lost.reason, "In the nestjs stack the whole fragment reports nothing for no-restricted-imports on the bad example: another entry's option set replaced its options.");
});

test('Node proofs: two entries that ban one package both show in the whole-fragment run', { skip: needsRegistry(), timeout: 300_000 }, () => {
  const install = sharedInstall();
  const bin = install.bin('oxlint');
  const make = (id) => ({ id, entry: { id, family: 'node-isolation', scope: 'node', rule: `Ban foo (${id}).`, examples: { bad: "import foo from 'foo';\nexport const f = foo;\n", good: 'export const ok = 1;\n' } } });
  const spec = { rules: { 'no-restricted-imports': ['error', 'foo'] } };
  const ctx = (otherId) => ({ run: (job) => runOxlint(bin, job), dir: install.dir, stacks: ['node'], itemsOf: () => [{ id: otherId, spec, text: `${otherId}: Ban foo.` }] });
  assert.deepEqual(proveNodeOxlint(make('A-001'), spec, ctx('B-001')), { proven: true });
  assert.deepEqual(proveNodeOxlint(make('B-001'), spec, ctx('A-001')), { proven: true });
});

test('prove --root the fixture: every Oxlint, tsc and Vitest check of the two stacks is proven', { skip: needsRegistry(), timeout: 600_000 }, () => {
  const started = Date.now();
  const run = cli('prove', '--root', fixtureRoot);
  assert.equal(run.code, 0, run.out);
  assert.match(run.out, /prove ok: Oxlint 8 verified, 0 draft of 8/);
  assert.match(run.out, /prove ok: tsc 2 verified, 0 draft of 2/);
  assert.match(run.out, /prove ok: Vitest 3 verified, 0 draft of 3/);
  process.stderr.write(`# prove of the fixture took ${Math.round((Date.now() - started) / 1000)} s\n`);
});

test('prove --root a copy of the fixture with planted failures: each one is named with its reason', { skip: needsRegistry(), timeout: 600_000 }, (t) => {
  const copy = mkdtempSync(path.join(tmpdir(), 'kanon-compile-planted-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  cpSync(fixtureRoot, copy, { recursive: true });
  const kanon = path.join(repoRoot, 'kanon');
  const specFile = path.join(copy, 'kanon', 'kanon-compile', 'vitest.json');
  const vitest = JSON.parse(readFileSync(specFile, 'utf8'));
  vitest.helper = path.join(kanon, 'node-kanon', 'references', 'guard-rows.md');
  for (const [id, value] of Object.entries(vitest.entries)) value.rows = path.join(kanon, id.startsWith('NEST') ? 'nestjs-kanon' : 'node-kanon', 'references', 'guard-rows.md');
  writeFileSync(specFile, JSON.stringify(vitest));
  const plant = (family, id, key, code) => {
    const file = path.join(copy, 'kanon', 'catalog', `${family}.json`);
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    for (const section of doc.sections) for (const e of section.entries) if (e.id === id) e.examples[key] = code;
    writeFileSync(file, JSON.stringify(doc));
  };
  plant('node-isolation', 'NISO-011', 'good', "import { createContainer } from 'awilix';\nexport const c = createContainer();\n");
  plant('node-tooling', 'NTOOL-002', 'bad', "export const OrderStatus = { Paid: 'paid' } as const;\n");
  plant('node-isolation', 'NISO-014', 'bad', 'export const a = 1;\n');
  const run = cli('prove', '--root', copy);
  assert.equal(run.code, 1, run.out);
  assert.match(run.out, /^NISO-011: catalog status is "verified" but the proof says "draft" \(The good example trips no-restricted-imports/m);
  assert.match(run.out, /^NTOOL-002: catalog status is "verified" but the proof says "draft" \(With the option on, tsc reports none of TS1294 on the bad example\./m);
  assert.match(run.out, /^NISO-014: catalog status is "verified" but the proof says "draft" \(The row passes on the bad example: it reports no violation\./m);
  assert.doesNotMatch(run.out, /NISO-005|NREL-005|TSTEST-001|NESTMOD-002|NESTHAND-003/);
});
