// The Deptrac target of kanon-compile: a check's `layers` spec becomes a Deptrac layer and ruleset config.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  COMPILE_DIR, TOOL_TIMEOUT_MS, buildExample, checkToolEntries, crashText, inStack, isPlainObject, isStringList, phpParses, substitute,
  tokenProblems, tokensIn, toolOutput,
} from './shared.mjs';

export const deptracBin = () => path.join(COMPILE_DIR, 'vendor', 'bin', 'deptrac');

const escapeRegex = (text) => text.replace(/[\\^$.|?+()[\]{}]/g, '\\$&');

// A class name pattern as a Deptrac classLike regex. `*` matches any characters. A pattern without `*` names a
// namespace or a class, so it also matches everything below it. Deptrac matches without a leading backslash.
export function classRegex(pattern) {
  const bare = pattern.replace(/^\\/, '');
  const body = bare.split('*').map(escapeRegex).join('.*');
  return bare.includes('*') ? `^${body}$` : `^${body}(\\\\.*)?$`;
}

const exactRegex = (name) => `^${escapeRegex(name.replace(/^\\/, ''))}$`;

// ---- spec check --------------------------------------------------------------------------

const LAYER_KEYS = ['per', 'shared', 'allow', 'tests_allow', 'tests_beside_code', 'from', 'to'];

function checkLayers(id, layers, declared, used) {
  const problems = [];
  if (!isPlainObject(layers)) return [`${id}: "layers" must be an object`];
  for (const key of Object.keys(layers)) {
    if (!LAYER_KEYS.includes(key)) problems.push(`${id}: layers has unknown key "${key}"`);
  }
  const perForm = layers.per !== undefined;
  if (perForm === (layers.from !== undefined)) problems.push(`${id}: layers needs "per" or "from" with "to", not both`);
  const listOf = (key) => {
    const value = layers[key];
    if (typeof value === 'string' && /^\{[a-z_]+\}$/.test(value)) return tokenProblems(`${id}: layers.${key}`, [value], declared, used);
    if (!Array.isArray(value)) return [`${id}: layers.${key} must be a list or one {param} token`];
    if (value.some((x) => typeof x !== 'string')) return [`${id}: layers.${key} must hold strings`];
    return tokenProblems(`${id}: layers.${key}`, value, declared, used);
  };
  if (perForm) {
    if (declared[layers.per] === undefined) problems.push(`${id}: layers.per names undeclared parameter "${layers.per}"`);
    else used.add(layers.per);
    if (layers.shared !== undefined && !isStringList(layers.shared)) problems.push(`${id}: layers.shared must be a list of strings`);
    for (const key of ['allow', 'tests_allow']) if (layers[key] !== undefined) problems.push(...listOf(key));
    if (layers.tests_beside_code !== undefined) {
      if (layers.tests_beside_code !== true) problems.push(`${id}: layers.tests_beside_code must be true`);
      if (layers.tests_allow === undefined) problems.push(`${id}: layers.tests_beside_code needs "tests_allow"`);
    }
    for (const key of ['from', 'to']) if (layers[key] !== undefined) problems.push(`${id}: layers.${key} belongs to a "from"/"to" spec`);
  } else {
    for (const key of ['from', 'to']) {
      if (layers[key] === undefined) problems.push(`${id}: layers needs "${key}"`);
      else problems.push(...listOf(key));
    }
    for (const key of ['shared', 'allow', 'tests_allow', 'tests_beside_code']) if (layers[key] !== undefined) problems.push(`${id}: layers.${key} belongs to a "per" spec`);
  }
  return problems;
}

export function checkDeptracSpec(deptracSpec, shared, catalog, specFile) {
  const declared = shared.params ?? {};
  return checkToolEntries({
    tool: 'Deptrac',
    specFile,
    entries: deptracSpec.entries ?? {},
    tools: catalog.byTool.Deptrac,
    ids: catalog.ids,
    duplicates: catalog.dupesByTool.Deptrac,
    declared,
    validate: (id, value) => {
      const used = new Set();
      const problems = value.layers === undefined ? [] : checkLayers(id, value.layers, declared, used);
      return { problems, used, hasSpec: value.layers !== undefined };
    },
  });
}

// ---- layers ------------------------------------------------------------------------------

const listValue = (value, values) => (typeof value === 'string' ? substitute([value], { values }) : substitute(value, { values }));

// The layers and rules a `layers` spec gives for these parameter values, or `{ missing }` when a parameter has none.
// Layer: `{ name, include: [regex], exclude: [regex] }`. Rules: layer name to the layer names it may depend on.
// With an entry `id`, every layer name starts with it and an underscore (Deptrac mishandles a hyphen followed by a space in a layer name), so layers of two entries never share a name.
export function expandLayers(layers, values, id) {
  const model = expandUnnamed(layers, values);
  if (model.missing || id === undefined) return model;
  const named = (name) => `${id}_${name}`;
  return {
    layers: model.layers.map((layer) => ({ ...layer, name: named(layer.name) })),
    rules: Object.fromEntries(Object.entries(model.rules).map(([name, allowed]) => [named(name), allowed.map(named)])),
  };
}

function expandUnnamed(layers, values) {
  const names = [layers.per, ...tokensIn([layers.allow, layers.tests_allow, layers.from, layers.to])].filter((name) => name !== undefined);
  const missing = [...new Set(names)].filter((name) => values[name] === undefined);
  if (missing.length > 0) return { missing };
  if (layers.per === undefined) {
    const from = listValue(layers.from, values);
    const to = listValue(layers.to, values);
    return {
      layers: [
        { name: 'From', include: from.map(classRegex), exclude: [] },
        { name: 'To', include: to.map(classRegex), exclude: [] },
      ],
      rules: { From: [], To: ['From'] },
    };
  }
  if (layers.tests_beside_code) return expandTestsBesideCode(layers, values);
  if (layers.tests_allow !== undefined) return expandWithTests(layers, values);
  const modules = values[layers.per];
  const sharedNames = layers.shared ?? [];
  const allowed = layers.allow === undefined ? [] : listValue(layers.allow, values);
  const owned = (module) => allowed.filter((name) => new RegExp(classRegex(module)).test(name.replace(/^\\/, '')));
  const built = [];
  const allowedLayers = [];
  for (const module of modules) {
    const own = owned(module);
    built.push({ name: module, include: [classRegex(module)], exclude: own.map(exactRegex) });
    if (own.length > 0) {
      built.push({ name: `${module} (allowed)`, include: own.map(exactRegex), exclude: [] });
      allowedLayers.push(`${module} (allowed)`);
    }
  }
  const sharedLayers = sharedNames.map((name) => ({ name, include: [classRegex(name)], exclude: [] }));
  const rules = {};
  for (const layer of built) {
    const base = layer.name.endsWith(' (allowed)') ? [layer.name.replace(' (allowed)', '')] : [];
    rules[layer.name] = [...base, ...sharedNames, ...allowedLayers.filter((name) => name !== layer.name)];
  }
  const everyone = [...built.map((l) => l.name), ...sharedNames];
  for (const name of sharedNames) rules[name] = everyone.filter((other) => other !== name);
  return { layers: [...built, ...sharedLayers], rules };
}

// Classes under a `Tests` namespace segment anywhere below the module, and the ones among them named `*Factory`.
const testsRegex = (module) => `^${escapeRegex(module.replace(/^\\/, ''))}\\\\(.+\\\\)?Tests\\\\.*$`;
const factoriesRegex = (module) => `^${escapeRegex(module.replace(/^\\/, ''))}\\\\(.+\\\\)?Tests\\\\(.+\\\\)?[^\\\\]*Factory$`;

// A layer name may not hold a hyphen (Deptrac drops the rule edge of a layer named `<module> (test-allowed)`), hence `(test allowed)`.
// The `per` form with `tests_allow`: a module's test classes leave its layer and form `<module> tests` and
// `<module> factories` (the `*Factory` classes under Tests). Other modules' tests may depend on a factory and on the
// `tests_allow` classes (`<module> (test allowed)`), and on nothing else of another module. Production layers may
// not depend on a test layer, or on another module's `(test allowed)` layer.
function expandWithTests(layers, values) {
  const modules = values[layers.per];
  const sharedNames = layers.shared ?? [];
  const allowed = layers.allow === undefined ? [] : listValue(layers.allow, values);
  const testAllowed = listValue(layers.tests_allow, values);
  const ownedBy = (module, names) => names.filter((name) => new RegExp(classRegex(module)).test(name.replace(/^\\/, '')));
  const built = [];
  const kind = {};
  const add = (layer, k, module) => {
    built.push(layer);
    kind[layer.name] = { k, module };
  };
  const allowedLayers = [];
  const testAllowedLayers = [];
  const factoriesLayers = [];
  for (const module of modules) {
    const own = ownedBy(module, allowed);
    const ownTest = ownedBy(module, testAllowed);
    add({ name: module, include: [classRegex(module)], exclude: [...own.map(exactRegex), ...ownTest.map(exactRegex), testsRegex(module)] }, 'base', module);
    if (own.length > 0) {
      add({ name: `${module} (allowed)`, include: own.map(exactRegex), exclude: [] }, 'allowed', module);
      allowedLayers.push(`${module} (allowed)`);
    }
    if (ownTest.length > 0) {
      add({ name: `${module} (test allowed)`, include: ownTest.map(exactRegex), exclude: [] }, 'testAllowed', module);
      testAllowedLayers.push(`${module} (test allowed)`);
    }
    add({ name: `${module} tests`, include: [testsRegex(module)], exclude: [factoriesRegex(module)] }, 'tests', module);
    add({ name: `${module} factories`, include: [factoriesRegex(module)], exclude: [] }, 'factories', module);
    factoriesLayers.push(`${module} factories`);
  }
  const sharedLayers = sharedNames.map((name) => ({ name, include: [classRegex(name)], exclude: [] }));
  const rules = {};
  for (const layer of built) {
    const { k, module } = kind[layer.name];
    const ownTestAllowed = testAllowedLayers.filter((name) => name === `${module} (test allowed)`);
    if (k === 'base') rules[layer.name] = [...sharedNames, ...allowedLayers, ...ownTestAllowed];
    else if (k === 'allowed') rules[layer.name] = [module, ...sharedNames, ...allowedLayers.filter((name) => name !== layer.name), ...ownTestAllowed];
    else if (k === 'testAllowed') rules[layer.name] = [module, ...sharedNames, ...allowedLayers];
    else rules[layer.name] = [module, ...sharedNames, ...allowedLayers, ...ownTestAllowed, ...testAllowedLayers.filter((n) => !ownTestAllowed.includes(n)), ...factoriesLayers];
  }
  const everyone = [...built.map((l) => l.name), ...sharedNames];
  for (const name of sharedNames) rules[name] = everyone.filter((other) => other !== name);
  return { layers: [...built, ...sharedLayers], rules };
}

const bareName = (name) => name.replace(/^\\/, '');

// Classes below the module named `*Test`. Deptrac adds the i flag, which would make `Contest` a test, so the group turns
// it off for the suffix. Node 22.18 cannot read that group: never give this pattern to RegExp.
const testSuffixRegex = (module) => `^${escapeRegex(bareName(module))}\\\\.*(?-i:Test)$`;
// The module's classes under the root `Tests` namespace. `Tests\Feature` is left out: its tests may run two modules (ISO-018).
const rootTestsRegex = (module) => `^Tests\\\\(Unit\\\\)?${escapeRegex(bareName(module).replace(/^App\\/, ''))}\\\\.*$`;

// The layers of one module for `tests_beside_code`. A class is in one of them: allowed, test allowed, tests or base, the
// first that fits. The two lists may also name a class of the module's root tests, such as a factory kept there.
function layersBesideCode(module, allowed, testAllowed) {
  const ownRegex = new RegExp(`${classRegex(module)}|${rootTestsRegex(module)}`);
  const own = (names) => names.filter((name) => ownRegex.test(name)).map(exactRegex);
  const listed = [...own(allowed), ...own(testAllowed)];
  const tests = [testSuffixRegex(module), testsRegex(module), rootTestsRegex(module)];
  return {
    base: { name: module, include: [classRegex(module)], exclude: [...listed, ...tests] },
    allowed: { name: `${module} (allowed)`, include: own(allowed), exclude: [] },
    testAllowed: { name: `${module} (test allowed)`, include: own(testAllowed), exclude: [] },
    tests: { name: `${module} tests`, include: tests, exclude: listed },
  };
}

// The `tests_allow` form with `tests_beside_code`, for tests that sit next to the code they test. A `tests_allow` class
// brings its `<Class>Factory` with it. Only a module's tests may depend on another module's test allowed layer, and no
// layer of a module may depend on another module's tests.
function expandTestsBesideCode(layers, values) {
  const allowed = layers.allow === undefined ? [] : listValue(layers.allow, values).map(bareName);
  const seeds = listValue(layers.tests_allow, values).map(bareName).flatMap((name) => [name, `${name}Factory`]);
  const testAllowed = [...new Set(seeds)].filter((name) => !allowed.includes(name));
  const modules = values[layers.per].map((module) => layersBesideCode(module, allowed, testAllowed));
  const shared = (layers.shared ?? []).map((name) => ({ name, include: [classRegex(name)], exclude: [] }));
  const all = [...modules.flatMap(Object.values), ...shared].filter((layer) => layer.include.length > 0);
  const rules = {};
  const allow = (layer, others) => {
    if (all.includes(layer)) rules[layer.name] = all.filter((other) => other !== layer && others.includes(other)).map((other) => other.name);
  };
  for (const own of modules) {
    const open = [...Object.values(own), ...shared, ...modules.map((module) => module.allowed)];
    for (const layer of [own.base, own.allowed, own.testAllowed]) allow(layer, open);
    allow(own.tests, [...open, ...modules.map((module) => module.testAllowed)]);
  }
  for (const layer of shared) allow(layer, all);
  return { layers: all, rules };
}

// ---- yaml --------------------------------------------------------------------------------

const quote = (text) => `'${text.replace(/'/g, "''")}'`;

function renderCollector(layer) {
  const lines = ['    - name: ' + quote(layer.name), '      collectors:'];
  const one = (regex, pad) => [`${pad}- type: classLike`, `${pad}  value: ${quote(regex)}`];
  if (layer.exclude.length === 0) return [...lines, ...layer.include.flatMap((r) => one(r, '        '))];
  lines.push('        - type: bool', '          must:', ...one(layer.include.join('|'), '            '));
  lines.push('          must_not:', ...layer.exclude.flatMap((r) => one(r, '            ')));
  return lines;
}

// groups: `{ ids, layers, rules }` per entry. Layer names must be unique across groups (expandLayers with an entry id
// does that), so each entry keeps exactly the layers and ruleset its proof ran. A class can sit in the layers of two
// entries, and Deptrac judges every pair of layers, so each layer may also depend on the layers of the other entries.
// That keeps a pair the proof never ran from reporting, and leaves every pair inside one entry as the proof had it.
export function renderDeptrac(groups, { paths } = {}) {
  const layers = new Map();
  const rules = new Map();
  for (const { ids, layers: list, rules: table } of groups) {
    for (const layer of list) {
      if (layers.has(layer.name)) throw new Error(`Deptrac layer "${layer.name}" is defined twice (${ids.join(', ')})`);
      layers.set(layer.name, { layer, ids });
    }
    const foreign = groups.filter((g) => g.layers !== list).flatMap((g) => g.layers.map((l) => l.name));
    for (const [name, allowed] of Object.entries(table)) rules.set(name, [...allowed, ...(groups.length > 1 ? [name] : []), ...foreign]);
  }
  const lines = [
    '# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.',
    'deptrac:',
  ];
  if (paths) lines.push('  paths:', ...paths.map((p) => `    - ${quote(p)}`));
  lines.push('  analyser:', '    types: [class, function, use]', '  layers:');
  for (const { layer, ids } of layers.values()) {
    lines.push(`    # ${ids.join(', ')}`);
    lines.push(...renderCollector(layer));
  }
  lines.push('  ruleset:');
  for (const [name, allowed] of rules) {
    lines.push(allowed.length === 0 ? `    ${quote(name)}: []` : `    ${quote(name)}:`);
    for (const other of allowed) lines.push(`      - ${quote(other)}`);
  }
  return `${lines.join('\n')}\n`;
}

// ---- running and judging -----------------------------------------------------------------

export function runDeptrac(config, spawn = spawnSync) {
  const run = spawn(
    deptracBin(),
    ['analyse', `--config-file=${config}`, '--formatter=json', '--no-progress', '--no-cache'],
    { encoding: 'utf8', cwd: path.dirname(config), timeout: TOOL_TIMEOUT_MS },
  );
  return toolOutput(run);
}

// A Deptrac JSON report: totals, and the violations per file.
export function parseDeptrac({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { crashed: crashText('Deptrac', 'deptrac', { stdout, stderr }) };
  }
  const totals = report.Report ?? {};
  const files = {};
  for (const [file, { violations }] of Object.entries(report.files ?? {})) files[file] = violations ?? 0;
  return {
    parsed: (totals.Errors ?? 0) === 0,
    violations: totals.Violations ?? 0,
    allowed: totals.Allowed ?? 0,
    uncovered: totals.Uncovered ?? 0,
    files,
  };
}

// bad and good: parseDeptrac results, or undefined for a missing example. The good example must also reach a layer:
// an allowed or uncovered dependency of a layered class.
export function judgeDeptrac({ bad, good }) {
  if (!bad && !good) return { proven: false, reason: 'No examples yet.' };
  if (!bad || !good) return { proven: false, reason: `The entry has no ${bad ? 'good' : 'bad'} example.` };
  const crash = bad.crashed ?? good.crashed;
  if (crash) return { proven: false, crashed: true, reason: `Deptrac could not run the layers: ${crash}` };
  const fail = (reason) => ({ proven: false, reason });
  if (!bad.parsed) return fail('The bad example does not parse as PHP.');
  if (!good.parsed) return fail('The good example does not parse as PHP.');
  if (bad.violations === 0) return fail('The bad example reports no violation.');
  if (good.violations > 0) return fail(`The good example trips the layers (${good.violations} violation(s)).`);
  if (good.allowed + good.uncovered === 0) return fail('The good example reaches no layer, so passing proves nothing.');
  return { proven: true };
}

const analyseDir = (config, files, run) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-deptrac-'));
  try {
    for (const [name, code] of files) {
      mkdirSync(path.join(dir, 'src', path.dirname(name)), { recursive: true });
      writeFileSync(path.join(dir, 'src', name), code);
    }
    writeFileSync(path.join(dir, 'deptrac.yaml'), config);
    return parseDeptrac(run(path.join(dir, 'deptrac.yaml')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// others: `{ id, good, imports }` of the entries in the same stack. A check that proves on its own examples must
// leave their good examples alone.
export function proveDeptracEntry({ id, entry }, spec, entrySpec, run = runDeptrac, others = []) {
  const model = expandLayers(entrySpec.layers, entrySpec.proof_params ?? {}, id);
  const yaml = renderDeptrac([{ ids: [id], ...model }], { paths: ['./src'] });
  const imports = { ...spec.imports, ...entrySpec.imports };
  const { bad, good } = entry.examples ?? {};
  const once = (code) => {
    if (!code) return undefined;
    const source = buildExample(code, imports);
    // Deptrac prints a syntax error as text before its JSON and counts no error, so php -l decides.
    if (!phpParses(source)) return { parsed: false };
    return analyseDir(yaml, [['Example.php', source]], run);
  };
  const own = judgeDeptrac({ bad: once(bad), good: once(good) });
  if (!own.proven || others.length === 0) return own;
  const sources = others.map((o) => [o.id, buildExample(o.good, o.imports)]).filter(([, code]) => phpParses(code));
  if (sources.length === 0) return own;
  const cross = analyseDir(yaml, sources.map(([id, code]) => [`${id}/Example.php`, code]), run);
  if (cross.crashed) return { proven: false, crashed: true, reason: `Deptrac could not run the layers: ${cross.crashed}` };
  if (!cross.parsed) return { proven: false, crashed: true, reason: 'Deptrac reported analysis errors on the good examples, so the cross-check is incomplete' };
  const conflicts = Object.entries(cross.files)
    .filter(([, count]) => count > 0)
    .map(([file]) => /\/src\/([^/]+)\/Example\.php$/.exec(file)?.[1])
    .filter(Boolean)
    .sort();
  if (conflicts.length > 0) return { proven: false, conflicts, reason: `The layers trip on the good example of ${conflicts.join(', ')}.` };
  return own;
}

// ---- compile -----------------------------------------------------------------------------

// The layers of the active entries in the stack whose Deptrac check is verified.
export function compileDeptrac(catalog, deptracSpec, params, stack) {
  const groups = [];
  const skipped = [];
  const compiled = new Set();
  for (const id of [...catalog.byTool.Deptrac.keys()].sort()) {
    const { entry, check } = catalog.byTool.Deptrac.get(id);
    const entrySpec = deptracSpec.entries[id];
    if (!inStack(stack, entry)) continue;
    if (entry.status !== 'active' || check.status !== 'verified' || !entrySpec?.layers) continue;
    const expanded = expandLayers(entrySpec.layers, params, id);
    for (const name of expanded.missing ?? []) skipped.push(`${id}: skipped, no value for parameter "${name}"`);
    if (expanded.missing) continue;
    compiled.add(id);
    groups.push({ ids: [id], ...expanded });
  }
  const yaml = groups.length > 0 ? renderDeptrac(groups) : undefined;
  return { yaml, skipped, items: new Set(groups.flatMap((g) => g.layers.map((l) => l.name))).size, checks: compiled.size };
}
