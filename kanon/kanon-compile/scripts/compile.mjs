#!/usr/bin/env node
// kanon-compile: turns each Kanon catalog entry's PHPArkitect, PHPStan, Deptrac, Oxlint, tsc and Vitest check into project config and proves it.
//
//   node kanon/kanon-compile/scripts/compile.mjs check [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs prove [--write] [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel|symfony|php --params <json> --out <php> [--only <ID,ID>] [--check] [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs phpstan --stack laravel|symfony|php --params <json> --out <neon> [--only <ID,ID>] [--check] [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs deptrac --stack laravel|symfony|php --params <json> --out <yaml> [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs oxlint --stack nextjs|node|nestjs --out <json> [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs tsc --stack node|nestjs --out <json> [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs vitest --stack node|nestjs --out <ts> [--allowlists <json>] [--root <dir>]
//
// Plain node, no packages. `check` and `prove` print one line per problem and exit 1 if there is any.
// `--only` on phparkitect and phpstan writes just the named rules, and writes nothing unless every named rule is in the
// file. `--check` compiles in memory and compares with the `--out` file instead of writing it.
// `prove` needs PHP 8.5+ and `composer install --working-dir=kanon/kanon-compile`, and the network: it installs a
// pinned oxlint, and the extra packages the entries being proved need, into a scratch folder with `npm install --prefix`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  NODE_STACKS, NOT_GENERATED, PER_TOKENS, STACKS, TOOL_STACKS, TOOL_TIMEOUT_MS, becauseText, buildExample, embeddedTokens, inStack, lintAll, readJson, stacksOf,
  substitute, timedOutText, tokensIn, toolOutput,
} from './shared.mjs';

import { checkTscSpec, compileTsc, proveTscEntry, runTsc } from './tsconfig.mjs';
import { checkAllowlists, checkVitestSpec, compileVitest, proveGuardRow, runVitest } from './guard-rows.mjs';
import { NODE_PINS, checkExampleFiles, effectiveStacks, exampleFiles, installNode, openNode, pinnedVersions, projectStackOf } from './example-project.mjs';
import { checkDeptracSpec, compileDeptrac, proveDeptracEntry, runDeptrac, deptracBin } from './deptrac.mjs';
import { checkOxlintSpec, compileOxlint, installOxlint, openOxlint, OXLINT_VERSION, oxlintExtras, oxlintItems, packageOfSpecifier, proveNodeOxlint, proveOxlintEntry, runOxlint } from './oxlint.mjs';
import { checkStanSpec, compileStan, phpstanBin, proveStanEntry, runPhpstan } from './phpstan.mjs';
import { inScratchRun, scratchRun } from './scratch-run.mjs';

export { OXLINT_VERSION, STACKS, becauseText, buildExample };

const COMPILE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG_DIR = 'kanon/catalog';
const SPEC_FILE = 'kanon/kanon-compile/phparkitect.json';
const NOT_FAMILY_FILES = new Set(['schema.json', 'families.json']);
const TARGET_PHP = '8.5';
const NEVER = '__kanon_never__';
const PROBE_TAG = 'kanon-probe';
const CENSUS_TAG = 'kanon-census';
const RULE_TAG = / \[rule (\d+)\]$/;
const CROSS_TAG = / \[cross ([A-Za-z0-9-]+)\]$/;

// The class expressions of PHPArkitect 1.3 in Arkitect\Expression\ForClasses.
export const EXPRESSIONS = new Set([
  'ContainDocBlockLike', 'DependsOnlyOnTheseNamespaces', 'Extend', 'HaveAttribute', 'HaveNameMatching',
  'HaveTrait', 'Implement', 'IsA', 'IsAbstract', 'IsEnum', 'IsFinal', 'IsInterface', 'IsNotA',
  'IsNotAbstract', 'IsNotEnum', 'IsNotFinal', 'IsNotInterface', 'IsNotReadonly', 'IsNotTrait', 'IsReadonly',
  'IsTrait', 'MatchOneOfTheseNames', 'NotContainDocBlockLike', 'NotDependsOnTheseNamespaces', 'NotExtend',
  'NotHaveAttribute', 'NotHaveDependencyOutsideNamespace', 'NotHaveNameMatching', 'NotHaveTrait',
  'NotImplement', 'NotResideInOneOfTheseNamespacesExactly', 'NotResideInTheseNamespaces',
  'ResideInOneOfTheseNamespaces', 'ResideInOneOfTheseNamespacesExactly',
]);

// ---- catalog and spec loading ------------------------------------------------------------

// The tools kanon-compile reads checks of, and the spec file each has.
export const TOOLS = ['PHPArkitect', 'PHPStan', 'Deptrac', 'Oxlint', 'tsc', 'Vitest'];
export const SPEC_FILES = {
  PHPArkitect: SPEC_FILE,
  PHPStan: 'kanon/kanon-compile/phpstan.json',
  Deptrac: 'kanon/kanon-compile/deptrac.json',
  Oxlint: 'kanon/kanon-compile/oxlint.json',
  tsc: 'kanon/kanon-compile/tsc.json',
  Vitest: 'kanon/kanon-compile/vitest.json',
};

// Every catalog entry with a check of one of the tools: `{ id, file, entry, check }` per tool in `byTool`, plus the IDs
// of all entries, the entries themselves and, per tool, the IDs that carry more than one check of it. `phparkitect`
// and `duplicates` are the PHPArkitect views.
export function loadCatalog(root) {
  const dir = path.join(root, CATALOG_DIR);
  const names = readdirSync(dir).filter((f) => f.endsWith('.json') && !NOT_FAMILY_FILES.has(f)).sort();
  const byTool = Object.fromEntries(TOOLS.map((tool) => [tool, new Map()]));
  const dupesByTool = Object.fromEntries(TOOLS.map((tool) => [tool, new Set()]));
  const ids = new Set();
  const all = [];
  for (const name of names) {
    const file = `${CATALOG_DIR}/${name}`;
    for (const section of readJson(path.join(root, file)).sections ?? []) {
      for (const entry of section.entries ?? []) {
        ids.add(entry.id);
        all.push({ id: entry.id, entry });
        for (const tool of TOOLS) {
          const checks = (entry.checks ?? []).filter((c) => c.tool === tool);
          if (checks.length > 1) dupesByTool[tool].add(entry.id);
          if (checks.length > 0) byTool[tool].set(entry.id, { id: entry.id, file, entry, check: checks[0] });
        }
      }
    }
  }
  return { byTool, dupesByTool, phparkitect: byTool.PHPArkitect, duplicates: dupesByTool.PHPArkitect, ids, all };
}

export const loadSpec = (root) => readJson(path.join(root, SPEC_FILE));

// The PHPStan and Deptrac spec files, or an empty one when the file is absent: `check` then names each check without a key.
const loadOptional = (root, tool) => {
  const file = path.join(root, SPEC_FILES[tool]);
  return existsSync(file) ? readJson(file) : { entries: {} };
};

// phparkitect.json holds the `imports` and `params` the three tools share.
export const loadSpecs = (root) => ({
  shared: loadSpec(root),
  phpstan: loadOptional(root, 'PHPStan'),
  deptrac: loadOptional(root, 'Deptrac'),
  oxlint: loadOptional(root, 'Oxlint'),
  tsc: loadOptional(root, 'tsc'),
  vitest: loadOptional(root, 'Vitest'),
  root,
});

// A package pinned at two versions across the spec files of the Node tools.
function checkPinConflicts(specs) {
  const files = Object.fromEntries(NODE_SPECS.map(([file, key]) => [file, specs[key]]));
  return pinnedVersions(files, { oxlint: OXLINT_VERSION }).problems;
}

export function checkAll(specs, catalog) {
  return [
    ...checkSpec(specs.shared, catalog),
    ...checkStanSpec(specs.phpstan, specs.shared, catalog, SPEC_FILES.PHPStan),
    ...checkDeptracSpec(specs.deptrac, specs.shared, catalog, SPEC_FILES.Deptrac),
    ...checkOxlintSpec(specs.oxlint ?? { entries: {} }, catalog, SPEC_FILES.Oxlint),
    ...checkTscSpec(specs.tsc ?? { entries: {} }, catalog, SPEC_FILES.tsc),
    ...checkVitestSpec(specs.vitest ?? { entries: {} }, catalog, SPEC_FILES.Vitest, specs.root),
    ...checkExampleFiles(catalog),
    ...checkPinConflicts(specs),
  ];
}

// ---- spec check --------------------------------------------------------------------------

const expressionsOf = (list) => (Array.isArray(list) ? list : []).map((item) => {
  const keys = item && typeof item === 'object' && !Array.isArray(item) ? Object.keys(item) : [];
  return keys.length === 1 ? { name: keys[0], args: item[keys[0]] } : undefined;
});

export function checkSpec(spec, catalog) {
  const problems = [];
  const declared = spec.params ?? {};
  const entries = spec.entries ?? {};
  for (const [id, value] of Object.entries(entries)) {
    if (!catalog.ids.has(id)) problems.push(`${id}: not an ID in the catalog`);
    else if (!catalog.phparkitect.has(id)) problems.push(`${id}: the catalog entry has no PHPArkitect check`);
    else problems.push(...checkEntrySpec(id, value, declared));
  }
  for (const id of catalog.duplicates ?? []) {
    problems.push(`${id}: the catalog entry has two PHPArkitect checks, and kanon-compile reads one`);
  }
  for (const id of catalog.phparkitect.keys()) {
    if (!(id in entries)) problems.push(`${id}: has a PHPArkitect check but no key in ${SPEC_FILE}`);
  }
  return problems;
}

function checkEntrySpec(id, value, declared) {
  const problems = [];
  const hasRules = Array.isArray(value.rules) && value.rules.length > 0;
  if (!hasRules && !value.draft) problems.push(`${id}: needs "rules" or a "draft" reason`);
  const used = new Set();
  for (const [n, rule] of (value.rules ?? []).entries()) {
    const label = `${id}: rule ${n + 1}`;
    if (rule.per !== undefined) {
      if (declared[rule.per] === undefined) problems.push(`${label}: "per" names undeclared parameter "${rule.per}"`);
      else used.add(rule.per);
    }
    for (const field of ['that', 'should', 'probe_that']) {
      if (field === 'probe_that' && rule.probe_that === undefined) continue;
      const list = rule[field];
      if (!Array.isArray(list) || list.length === 0) {
        problems.push(`${label}: "${field}" must be a non-empty list`);
        continue;
      }
      for (const expression of expressionsOf(list)) {
        if (!expression) problems.push(`${label}: each "${field}" item must be an object with one expression class`);
        else if (!EXPRESSIONS.has(expression.name)) {
          problems.push(`${label}: unknown expression class "${expression.name}" in "${field}"`);
        } else if (!Array.isArray(expression.args)) {
          problems.push(`${label}: ${expression.name} arguments must be a list`);
        } else {
          for (const token of embeddedTokens(expression.args)) {
            problems.push(`${label}: {${token}} sits inside a longer string in ${expression.name}; write it as a whole list element`);
          }
          for (const token of tokensIn(expression.args)) {
            if (PER_TOKENS.has(token)) {
              if (rule.per === undefined) problems.push(`${label}: {${token}} needs "per"`);
            } else if (declared[token] === undefined) {
              problems.push(`${label}: {${token}} names undeclared parameter "${token}"`);
            } else used.add(token);
          }
        }
      }
    }
  }
  const given = value.proof_params ?? {};
  for (const name of used) {
    if (given[name] === undefined) problems.push(`${id}: proof_params has no value for parameter "${name}"`);
  }
  for (const name of Object.keys(given)) {
    if (declared[name] === undefined) problems.push(`${id}: proof_params names undeclared parameter "${name}"`);
  }
  return problems;
}

// ---- rules to PHP ------------------------------------------------------------------------

const concrete = (list, ctx) => list.map((item) => {
  const [name] = Object.keys(item);
  return { name, args: substitute(item[name], ctx) };
});

// One spec rule becomes one concrete rule, or one per item of its `per` list. A parameter without a value
// skips the rule: `{ missing }` names it.
export function expandRule(rule, values) {
  const needed = new Set([...(rule.per ? [rule.per] : []), ...[rule.that, rule.should, rule.probe_that ?? []].flatMap(tokensIn)]);
  const missing = [...needed].filter((name) => !PER_TOKENS.has(name) && values[name] === undefined);
  if (missing.length > 0) return { missing };
  const items = rule.per ? values[rule.per] : [undefined];
  const rules = items.map((item) => {
    const ctx = { values, item, others: rule.per ? items.filter((other) => other !== item) : [] };
    return {
      that: concrete(rule.that, ctx),
      should: concrete(rule.should, ctx),
      probe_that: rule.probe_that ? concrete(rule.probe_that, ctx) : undefined,
    };
  });
  return { rules };
}

export function expandEntry(entrySpec, values) {
  const rules = [];
  const missing = new Set();
  for (const [n, rule] of (entrySpec.rules ?? []).entries()) {
    const expanded = expandRule(rule, values);
    for (const name of expanded.missing ?? []) missing.add(name);
    rules.push(...(expanded.rules ?? []).map((r) => ({ ...r, spec: n + 1 })));
  }
  return { rules, missing: [...missing] };
}

export function phpValue(value) {
  if (Array.isArray(value)) return `[${value.map(phpValue).join(', ')}]`;
  if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return String(value);
}

const phpNew = ({ name, args }) => `new ${name}(${args.map(phpValue).join(', ')})`;

export function renderRule(rule, because, { never = false, probe = false } = {}) {
  const selector = probe ? (rule.probe_that ?? rule.that) : rule.that;
  const should = never ? [{ name: 'HaveNameMatching', args: [NEVER] }] : rule.should;
  const lines = ['Rule::allClasses()'];
  selector.forEach((e, i) => lines.push(`    ->${i === 0 ? 'that' : 'andThat'}(${phpNew(e)})`));
  should.forEach((e, i) => lines.push(`    ->${i === 0 ? 'should' : 'andShould'}(${phpNew(e)})`));
  lines.push(`    ->because(${phpValue(because)})`);
  return lines.join('\n');
}

const indent = (text, by) => text.split('\n').map((line) => ' '.repeat(by) + line).join('\n');

const useLines = (names) => [...new Set(names)].sort()
  .map((n) => `use Arkitect\\Expression\\ForClasses\\${n};`).concat('use Arkitect\\Rules\\Rule;');

const expressionNames = (rules, extra = []) => [
  ...extra,
  ...rules.flatMap((r) => [...r.that, ...r.should, ...(r.probe_that ?? [])].map((e) => e.name)),
];

// A PHP file returning the Rule objects of the given checks, grouped and commented by catalog ID. `becauses` maps a rule to
// the texts of every entry that compiled to it; without one, the group's `because` applies.
export function renderFragment(groups) {
  const all = groups.flatMap((g) => g.rules);
  const body = groups.map(({ id, ids, because, becauses, rules }) => {
    const rendered = rules.map((r) => `${indent(renderRule(r, (becauses?.get(r) ?? [because]).join(' ')), 4)},`).join('\n');
    return `    // ${(ids ?? [id]).join(', ')}\n${rendered}`;
  }).join('\n\n');
  return [
    '<?php',
    '',
    'declare(strict_types=1);',
    '',
    '// Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.',
    '',
    ...useLines(expressionNames(all)),
    '',
    'return [',
    body,
    '];',
    '',
  ].join('\n');
}

// A PHPArkitect config that runs one check's rules, a probe per rule and a census of every class, on `src/`.
export function renderProofConfig({ rules, because }) {
  const probes = rules.map((r) => renderRule(r, PROBE_TAG, { never: true, probe: true }));
  const census = renderRule(
    { that: [{ name: 'HaveNameMatching', args: ['*'] }], should: [] },
    CENSUS_TAG,
    { never: true },
  );
  const tagged = (r) => (r.spec ? `${because} [rule ${r.spec}]` : because);
  const all = [...rules.map((r) => renderRule(r, tagged(r))), ...probes, census].map((r) => indent(r, 8));
  return [
    '<?php',
    '',
    'declare(strict_types=1);',
    '',
    'use Arkitect\\ClassSet;',
    'use Arkitect\\CLI\\Config;',
    ...useLines(expressionNames(rules, ['HaveNameMatching'])),
    '',
    'return static function (Config $config): void {',
    '    $config->add(',
    "        ClassSet::fromDir(__DIR__.'/src'),",
    `${all.join(',\n')},`,
    '    );',
    '};',
    '',
  ].join('\n');
}

// A PHPArkitect config that runs one check's rules on the good example of each other entry. Each example sits
// in its own class set under src/<ID>, and its rules carry the ID, so a violation names the entry it came from.
export function renderCrossConfig({ rules, because, ids }) {
  const sets = ids.map((id) => [
    `        ClassSet::fromDir(__DIR__.'/src/${id}'),`,
    ...rules.map((r) => `${indent(renderRule(r, `${because} [cross ${id}]`), 8)},`),
  ].join('\n'));
  const calls = sets.map((set) => `    $config->add(\n${set}\n    );`);
  return [
    '<?php',
    '',
    'declare(strict_types=1);',
    '',
    'use Arkitect\\ClassSet;',
    'use Arkitect\\CLI\\Config;',
    ...useLines(expressionNames(rules)),
    '',
    'return static function (Config $config): void {',
    ...calls,
    '};',
    '',
  ].join('\n');
}

// ---- examples to PHP ---------------------------------------------------------------------

// ---- PHPArkitect output ------------------------------------------------------------------

// A parse error exits 1 like a violation and still prints `totalViolations: 0` on stdout; only stderr says
// "found parsing errors". So the exit code is never read.
const MISSING_PHP = /env: php: No such file or directory|php: command not found|php: not found/i;

function crashLine({ stdout, stderr }) {
  const text = `${stderr}\n${stdout}`;
  if (MISSING_PHP.test(text)) return 'php is missing or not on PATH (PHPArkitect needs PHP 8.5 or newer)';
  if (text.includes('ETIMEDOUT')) return timedOutText('PHPArkitect');
  if (/ENOENT/.test(text)) {
    return 'vendor/bin/phparkitect is missing: run "composer install --working-dir=kanon/kanon-compile"';
  }
  const line = text.split('\n').find((l) => l.includes('❌') || /error/i.test(l));
  return line?.replace('❌', '').trim() ?? 'PHPArkitect printed no report';
}

// byRule counts violations per spec rule (the proof config tags each), byOther per entry whose good example
// tripped the rules in the cross-check.
export function parseRun({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { crashed: crashLine({ stdout, stderr }) };
  }
  const counts = { violations: 0, probe: 0, census: 0, byRule: {}, byOther: {} };
  const bump = (table, key) => { table[key] = (table[key] ?? 0) + 1; };
  const details = Array.isArray(report.details) ? {} : (report.details ?? {});
  for (const messages of Object.values(details)) {
    for (const { error } of messages) {
      if (error.endsWith(` because ${PROBE_TAG}`)) counts.probe += 1;
      else if (error.endsWith(` because ${CENSUS_TAG}`)) counts.census += 1;
      else {
        counts.violations += 1;
        const rule = RULE_TAG.exec(error);
        if (rule) bump(counts.byRule, rule[1]);
        const other = CROSS_TAG.exec(error);
        if (other) bump(counts.byOther, other[1]);
      }
    }
  }
  return { parsed: !/found parsing errors/.test(stderr), ...counts };
}

const ruleList = (numbers, total) => {
  const names = numbers.length === 1 ? `Rule ${numbers[0]}` : `Rules ${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`;
  return `${names} of ${total} ${numbers.length === 1 ? 'reports' : 'report'} no violation on the bad example.`;
};

// bad and good are parseRun results (or undefined when the example is missing). specRules is the number of rules
// in the entry's spec: each must trip on the bad example.
export function judge({ bad, good, specRules }) {
  if (!bad && !good) return { proven: false, reason: 'No examples yet.' };
  if (!bad || !good) return { proven: false, reason: `The entry has no ${bad ? 'good' : 'bad'} example.` };
  const crash = bad.crashed ?? good.crashed;
  if (crash) return { proven: false, crashed: true, reason: `PHPArkitect could not run the rules: ${crash}` };
  const fail = (reason) => ({ proven: false, reason });
  if (!bad.parsed) return fail('The bad example does not parse as PHP.');
  if (!good.parsed) return fail('The good example does not parse as PHP.');
  if (bad.census === 0) return fail('The bad example holds no class, so the rules have nothing to trip on.');
  if (bad.violations === 0) return fail(`The bad example holds ${bad.census} class(es) and the rules report no violation.`);
  const silent = Array.from({ length: specRules ?? 0 }, (_, i) => i + 1).filter((n) => !(bad.byRule?.[n] > 0));
  if (silent.length > 0) return fail(ruleList(silent, specRules));
  if (good.violations > 0) return fail(`The good example trips the rules (${good.violations} violation(s)).`);
  if (good.probe === 0) return fail('The good example holds no class the rules select, so passing proves nothing.');
  return { proven: true };
}

// rows: `{ id, status, spec, result }` where result is `judge`'s answer, or undefined for an entry without rules.
export function reconcile(rows, specFile = SPEC_FILE) {
  const problems = [];
  for (const { id, status, spec, result } of rows) {
    const expected = result?.proven ? 'verified' : 'draft';
    if (status !== expected) {
      const why = result && !result.proven ? ` (${result.reason})` : '';
      problems.push(`${id}: catalog status is "${status}" but the proof says "${expected}"${why}`);
    } else if (status === 'draft' && !spec.draft) {
      problems.push(`${id}: draft check has no "draft" reason in ${specFile}`);
    }
    if (status === 'verified' && spec.draft) problems.push(`${id}: verified check has a "draft" reason in ${specFile}`);
  }
  return problems;
}

// ---- writing statuses --------------------------------------------------------------------

// Sets the `status` of one entry's check of the given tool in the catalog file's text and touches nothing else.
export function setCheckStatus(text, id, status, tool = 'PHPArkitect') {
  const start = new RegExp(`"id":\\s*"${id}"`).exec(text);
  if (!start) throw new Error(`${id}: not found in the catalog file`);
  const from = start.index + start[0].length;
  const next = /"id":\s*"/g;
  next.lastIndex = from;
  const to = next.exec(text)?.index ?? text.length;
  const check = new RegExp(`("tool":\\s*"${tool}"(?:(?!"tool")[\\s\\S])*?"status":\\s*")[a-z]+(")`).exec(text.slice(from, to));
  if (!check) throw new Error(`${id}: no ${tool} check status found`);
  const at = from + check.index;
  return text.slice(0, at) + check[1] + status + check[2] + text.slice(at + check[0].length);
}

export function writeStatuses(root, catalog, changes) {
  const byFile = new Map();
  for (const [id, status, tool = 'PHPArkitect'] of changes) {
    const { file } = catalog.byTool[tool].get(id);
    byFile.set(file, [...(byFile.get(file) ?? []), [id, status, tool]]);
  }
  for (const [file, list] of byFile) {
    const target = path.join(root, file);
    writeFileSync(target, list.reduce((text, [id, status, tool]) => setCheckStatus(text, id, status, tool), readFileSync(target, 'utf8')));
  }
}

// ---- proving -----------------------------------------------------------------------------

const phparkitectBin = () => path.join(COMPILE_DIR, 'vendor', 'bin', 'phparkitect');

export function runPhparkitect(config, spawn = spawnSync) {
  const run = spawn(
    phparkitectBin(),
    ['check', `--config=${config}`, '-f', 'json', `--target-php-version=${TARGET_PHP}`],
    { encoding: 'utf8', timeout: TOOL_TIMEOUT_MS },
  );
  return toolOutput(run);
}

function runExample(configText, fragment, imports, run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-'));
  try {
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'Example.php'), buildExample(fragment, imports));
    writeFileSync(path.join(dir, 'config.php'), configText);
    return parseRun(run(path.join(dir, 'config.php')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// One run of a check's rules over the good example of each of `others` (`{ id, good, imports }`). An example
// that does not parse or holds no class cannot trip a rule, so it drops out without being singled out.
function runCross(rules, because, others, run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-cross-'));
  try {
    for (const { id, good, imports } of others) {
      mkdirSync(path.join(dir, 'src', id), { recursive: true });
      writeFileSync(path.join(dir, 'src', id, 'Example.php'), buildExample(good, imports));
    }
    writeFileSync(path.join(dir, 'config.php'), renderCrossConfig({ rules, because, ids: others.map((o) => o.id) }));
    return parseRun(run(path.join(dir, 'config.php')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// others: the entries of the same stack, as `{ id, good, imports }`. A check that proves on its own examples
// must also leave their good examples alone.
export function proveEntry({ id, entry }, spec, entrySpec, run = runPhparkitect, others = []) {
  const { rules } = expandEntry(entrySpec, entrySpec.proof_params ?? {});
  const because = becauseText(id, entry.rule);
  const config = renderProofConfig({ rules, because });
  const imports = { ...spec.imports, ...entrySpec.imports };
  const { bad, good } = entry.examples ?? {};
  const own = judge({
    bad: bad ? runExample(config, bad, imports, run) : undefined,
    good: good ? runExample(config, good, imports, run) : undefined,
    specRules: entrySpec.rules.length,
  });
  if (!own.proven || others.length === 0) return own;
  const cross = runCross(rules, because, others, run);
  if (cross.crashed) return { proven: false, crashed: true, reason: `PHPArkitect could not run the rules: ${cross.crashed}` };
  const conflicts = Object.keys(cross.byOther).sort();
  if (conflicts.length > 0) {
    return { proven: false, conflicts, reason: `The rules trip on the good example of ${conflicts.join(', ')}.` };
  }
  return own;
}

const importsOf = (specs, id) => ({
  ...specs.shared.imports,
  ...specs.shared.entries[id]?.imports,
  ...specs.phpstan.entries[id]?.imports,
  ...specs.deptrac.entries[id]?.imports,
});

// The good examples of every other entry that shares a stack with this one. An example that declares no
// namespace is skipped: the proof run would put it in the global namespace, outside every module.
function othersOf({ id, entry }, catalog, specs) {
  const stacks = stacksOf(entry);
  return catalog.all
    .filter((o) => o.id !== id && typeof o.entry.examples?.good === 'string' && /^namespace\s/m.test(o.entry.examples.good))
    .filter((o) => stacksOf(o.entry).some((stack) => stacks.includes(stack)))
    .map((o) => ({ id: o.id, good: o.entry.examples.good, imports: importsOf(specs, o.id) }));
}

const MISSING_BIN = {
  PHPArkitect: () => 'vendor/bin/phparkitect is missing: run "composer install --working-dir=kanon/kanon-compile" (needs PHP 8.5+ and Composer)',
  PHPStan: () => 'vendor/bin/phpstan is missing: run "composer install --working-dir=kanon/kanon-compile" (needs PHP 8.5+ and Composer)',
  Deptrac: () => 'vendor/bin/deptrac is missing: run "composer install --working-dir=kanon/kanon-compile" (needs PHP 8.5+ and Composer)',
};

// The pinned oxlint and the extra packages the entries being proved need, installed on first use into a scratch
// folder that `dispose` removes.
function lazyOxlint() {
  let state;
  return {
    get: (extras) => (state ??= installOxlint(extras)),
    dir: () => state?.dir,
    dispose: () => state?.dispose?.(),
  };
}

// The same for the install that the node and nestjs proofs of all three tools share, with the packages it holds.
function lazyNode() {
  let state;
  return {
    get: (packages) => (state ??= installNode(packages)),
    dir: () => state?.dir,
    dispose: () => state?.dispose?.(),
  };
}

// The good examples of every other entry in the Next.js stack, whatever its tool.
const oxlintOthers = ({ id }, catalog) => catalog.all
  .filter((o) => o.id !== id && typeof o.entry.examples?.good === 'string' && stacksOf(o.entry).includes('nextjs'))
  .map((o) => ({ id: o.id, good: o.entry.examples.good }));

// ---- the node and nestjs proofs -----------------------------------------------------------

const NODE_SPECS = [['oxlint.json', 'oxlint'], ['tsc.json', 'tsc'], ['vitest.json', 'vitest']];
const isNodeItem = ({ entry }) => stacksOf(entry).some((stack) => NODE_STACKS.includes(stack));

// The stacks a spec of any of the three tools says another pack replaces the entry in.
const supersededStacks = (specs, id) => [...new Set(NODE_SPECS.flatMap(([, key]) => Object.keys(specs[key]?.entries?.[id]?.superseded_in ?? {})))];
const effectiveOf = (specs, { id, entry }) => effectiveStacks(id, entry, (i) => supersededStacks(specs, i));
// The stacks an entry is in effect in for its own proof by one tool: the tool's own spec says where another pack replaces it, because
// the compile step reads no other spec. The other entries of a cross-check use the union over the three spec files.
export const ownStacksOf = (entrySpec, { id, entry }) => effectiveStacks(id, entry, () => Object.keys(entrySpec?.superseded_in ?? {}));

// The good examples of the other entries that are in effect in a stack this one is in effect in, each as the files of its
// own project and the stack its tsconfig follows.
export function nodeOthers(item, catalog, specs, entrySpec) {
  const mine = ownStacksOf(entrySpec, item);
  return catalog.all
    .filter((o) => o.id !== item.id && typeof o.entry.examples?.good === 'string')
    .map((o) => ({ o, stacks: effectiveOf(specs, o) }))
    .filter(({ stacks }) => stacks.some((stack) => mine.includes(stack)))
    .map(({ o, stacks }) => {
      const stack = projectStackOf(stacks);
      return { id: o.id, stack, files: exampleFiles(o.entry, 'good', stack) };
    });
}

// What the node install holds: oxlint, typescript, vitest and `@types/node`, and every package a spec entry of the two stacks
// needs (`needs`, the JS plugins and oxlint-tsgolint of an Oxlint entry), so that the cross-check and the whole-fragment run
// can load what they run over, and an example may import vitest while only its Oxlint check is proved. The list does not
// depend on the tool or on `--only`.
export function nodePackages(catalog, specs) {
  const { versions } = pinnedVersions(Object.fromEntries(NODE_SPECS.map(([file, key]) => [file, specs[key]])), { oxlint: OXLINT_VERSION });
  const names = new Set(['@types/node', 'oxlint', 'typescript', 'vitest']);
  for (const [, key] of NODE_SPECS) {
    for (const [id, value] of Object.entries(specs[key]?.entries ?? {})) {
      const item = catalog.all.find((o) => o.id === id);
      if (!item || !isNodeItem(item)) continue;
      for (const name of value.needs ?? []) names.add(name);
      for (const specifier of value.jsPlugins ?? []) names.add(packageOfSpecifier(specifier));
      if (value.typeAware) names.add('oxlint-tsgolint');
    }
  }
  return Object.fromEntries([...names].sort().filter((name) => versions[name] !== undefined).map((name) => [name, versions[name]]));
}

// The entries of a tool that are in a node stack, have something to prove and are not held back by `only`.
const nodeTasks = (plan, catalog, only) => [...catalog.byTool[plan.tool].values()]
  .filter((item) => isNodeItem(item) && (!only || only.has(item.id)) && plan.provable(plan.spec.entries[item.id] ?? {}));

// One tool's proof: its spec, how to tell an entry has something to prove, and how to prove it.
function toolPlans(specs, run, runners, { oxlint, node, catalog, only }) {
  const shared = specs.shared;
  const oxlintIds = [...catalog.byTool.Oxlint.entries()].filter(([id, item]) => !isNodeItem(item) && (!only || only.has(id))).map(([id]) => id);
  const installed = () => oxlint.get(oxlintExtras(specs.oxlint, oxlintIds));
  const nodeTools = () => new Set(plansOf().filter((plan) => plan.node && nodeTasks(plan, catalog, only).length > 0).map((plan) => plan.tool));
  const nodeEnv = () => node.get(nodePackages(catalog, specs));
  const nodeMissing = () => (nodeTools().size > 0 && runners.node === undefined && nodeEnv().error !== undefined ? [nodeEnv().error] : []);
  const nodeContext = (item, entrySpec, binName, runTool) => {
    const env = runners.node ?? nodeEnv();
    return { run: (job) => runTool(env.bin(binName), job), dir: env.dir, stacks: ownStacksOf(entrySpec, item) };
  };
  const plansOf = () => plans;
  const plans = [
    {
      tool: 'PHPArkitect',
      spec: shared,
      provable: (entrySpec) => entrySpec.rules?.length > 0,
      prove: (item, entrySpec, others) => proveEntry(item, shared, entrySpec, run, others),
      missing: () => (run === runPhparkitect && catalog.byTool.PHPArkitect.size > 0 && !existsSync(phparkitectBin()) ? [MISSING_BIN.PHPArkitect()] : []),
      always: true,
    },
    {
      tool: 'PHPStan',
      spec: specs.phpstan,
      provable: (entrySpec) => Boolean(entrySpec.disallowed || entrySpec.identifiers || entrySpec.rules),
      prove: (item, entrySpec, others) => proveStanEntry(item, shared, entrySpec, runners.phpstan ?? runPhpstan, others),
      missing: () => (runners.phpstan === undefined && !existsSync(phpstanBin()) ? [MISSING_BIN.PHPStan()] : []),
    },
    {
      tool: 'Deptrac',
      spec: specs.deptrac,
      provable: (entrySpec) => Boolean(entrySpec.layers),
      prove: (item, entrySpec, others) => proveDeptracEntry(item, shared, entrySpec, runners.deptrac ?? runDeptrac, others),
      missing: () => (runners.deptrac === undefined && !existsSync(deptracBin()) ? [MISSING_BIN.Deptrac()] : []),
    },
    {
      tool: 'Oxlint',
      spec: specs.oxlint,
      node: true,
      provable: (entrySpec) => Boolean(entrySpec.rules),
      others: (item) => (isNodeItem(item) ? nodeOthers(item, catalog, specs, specs.oxlint.entries[item.id]) : oxlintOthers(item, catalog)),
      prove: (item, entrySpec, others) => {
        if (isNodeItem(item)) {
          const ctx = nodeContext(item, entrySpec, 'oxlint', runOxlint);
          return proveNodeOxlint(item, entrySpec, { ...ctx, itemsOf: (stack) => oxlintItems(catalog, specs.oxlint, stack, { drafts: true }) }, others);
        }
        return runners.oxlint
          ? proveOxlintEntry(item, entrySpec, runners.oxlint, others)
          : proveOxlintEntry(item, entrySpec, installed().run, others, { dir: installed().dir });
      },
      missing: () => [
        ...(runners.oxlint === undefined && oxlintIds.some((id) => specs.oxlint.entries[id]?.rules) && installed().error !== undefined ? [installed().error] : []),
        ...nodeMissing(),
      ],
    },
    {
      tool: 'tsc',
      spec: specs.tsc,
      node: true,
      provable: (entrySpec) => Boolean(entrySpec.options),
      others: (item) => nodeOthers(item, catalog, specs, specs.tsc.entries[item.id]),
      prove: (item, entrySpec, others) => proveTscEntry(item, entrySpec, nodeContext(item, entrySpec, 'tsc', runTsc), others),
      missing: nodeMissing,
    },
    {
      tool: 'Vitest',
      spec: specs.vitest,
      node: true,
      provable: (entrySpec) => typeof entrySpec.rows === 'string',
      others: (item) => nodeOthers(item, catalog, specs, specs.vitest.entries[item.id]),
      prove: (item, entrySpec, others) => proveGuardRow(item, entrySpec, { ...nodeContext(item, entrySpec, 'vitest', runVitest), root: specs.root, helper: specs.vitest.helper }, others),
      missing: nodeMissing,
    },
  ];
  return plans;
}

// `run` runs PHPArkitect; `runners` may replace the PHPStan, Deptrac and Oxlint runs. Without an Oxlint runner the
// pinned oxlint is installed into a scratch folder, which is removed when the proof ends.
export function prove(root, options, run = runPhparkitect, runners = {}) {
  const oxlint = lazyOxlint();
  const node = lazyNode();
  try {
    const job = prepareProof(root, options, run, runners, { oxlint, node });
    if (job.stop) return job.stop;
    const results = new Map(job.tasks.map((task) => [task.key, proveTask(job, task)]));
    return concludeProof(root, options, job, results);
  } finally {
    oxlint.dispose();
    node.dispose();
  }
}

// How many checks are proved at the same time. A check starts its tools one after another and mostly waits for them.
const PROOF_WORKERS = Math.max(1, Math.min(8, availableParallelism()));

// How long one check may take in a worker. Every tool run has its own shorter limit, which reports what went wrong; this
// one is for a worker that never answers.
const ANSWER_WITHIN_MS = 6 * TOOL_TIMEOUT_MS;

// The same proof as `prove` with the real tools, with the checks shared out over worker threads. Each check runs the
// same tools on the same files as in `prove`; only the order in time differs, and the lines come out in catalog order.
export async function proveInParallel(root, options, {
  workers = PROOF_WORKERS, workerFile = new URL('./prove-worker.mjs', import.meta.url), answerWithin = ANSWER_WITHIN_MS,
} = {}) {
  const oxlint = lazyOxlint();
  const node = lazyNode();
  try {
    const job = prepareProof(root, options, runPhparkitect, {}, { oxlint, node });
    if (job.stop) return job.stop;
    const results = await shareOut(root, job, { oxlintDir: oxlint.dir(), nodeDir: node.dir() }, { count: Math.min(workers, job.tasks.length), workerFile, answerWithin });
    return concludeProof(root, options, job, results);
  } finally {
    oxlint.dispose();
    node.dispose();
  }
}

// Hands the tasks to `count` workers, one at a time each. Rejects when a worker fails or does not answer in time, so a
// check without a result cannot be read as anything else.
async function shareOut(root, job, dirs, { count, workerFile, answerWithin }) {
  const results = new Map();
  if (count === 0) return results;
  // PHPStan checks take longest, so they go first and no worker is left alone with one at the end.
  const queue = [...job.tasks].sort((a, b) => (b.plan.tool === 'PHPStan') - (a.plan.tool === 'PHPStan'));
  const lint = lintAll(job.catalog.all
    .filter((o) => typeof o.entry.examples?.good === 'string')
    .map((o) => buildExample(o.entry.examples.good, importsOf(job.specs, o.id))));
  const workers = Array.from({ length: count }, () => new Worker(workerFile, { workerData: { root, ...dirs, lint } }));
  // After a failure no new check starts, and the running ones finish, so each removes its own scratch folder.
  const ends = await Promise.allSettled(workers.map((worker) => new Promise((resolve, reject) => {
    let timer;
    const fail = (error) => {
      clearTimeout(timer);
      queue.length = 0;
      reject(error);
    };
    const next = () => {
      const task = queue.shift();
      if (task === undefined) return resolve();
      timer = setTimeout(() => fail(new Error(`${task.key}: the proof worker gave no answer in ${answerWithin / 1000} s`)), answerWithin);
      worker.postMessage({ key: task.key, tool: task.plan.tool, id: task.item.id });
    };
    worker.on('message', ({ key, result }) => {
      clearTimeout(timer);
      results.set(key, result);
      next();
    });
    worker.on('error', fail);
    worker.on('exit', (code) => fail(new Error(`a proof worker ended early (exit ${code})`)));
    next();
  })));
  await Promise.all(workers.map((worker) => worker.terminate()));
  const failed = ends.find((end) => end.status === 'rejected');
  if (failed) throw failed.reason;
  return results;
}

// What a worker proves with: the catalog and specs of `root` and the installs the main thread made.
export function proofWorker(root, oxlintDir, nodeDir) {
  const job = loadProof(root, {}, runPhparkitect, {}, { oxlint: { get: () => openOxlint(oxlintDir) }, node: { get: () => openNode(nodeDir) } });
  return ({ tool, id }) => {
    const plan = job.plans.find((p) => p.tool === tool);
    return proveTask(job, { plan, item: job.catalog.byTool[tool].get(id) });
  };
}

function loadProof(root, { only }, run, runners, installs) {
  const catalog = loadCatalog(root);
  const specs = loadSpecs(root);
  const plans = toolPlans(specs, run, runners, { ...installs, catalog, only }).filter((plan) => plan.always || catalog.byTool[plan.tool].size > 0);
  return { catalog, specs, plans };
}

const itemsOf = (plan, catalog, only) => [...catalog.byTool[plan.tool].values()].filter((item) => !only || only.has(item.id));
const taskKey = (plan, item) => `${plan.tool} ${item.id}`;

// The checks to prove as `tasks`, or `stop` with the answer when there is nothing to run.
function prepareProof(root, options, run, runners, installs) {
  const { write, only } = options;
  const job = loadProof(root, options, run, runners, installs);
  const problems = checkAll(job.specs, job.catalog);
  if (problems.length > 0) return { stop: { lines: problems, code: 1 } };
  if (only && write) return { stop: { lines: ['--only cannot be combined with --write'], code: 2 } };
  const missing = [...new Set(job.plans.flatMap((plan) => plan.missing()))];
  if (missing.length > 0) return { stop: { lines: missing, code: 1 } };
  const tasks = job.plans.flatMap((plan) => itemsOf(plan, job.catalog, only)
    .filter((item) => plan.provable(plan.spec.entries[item.id]))
    .map((item) => ({ key: taskKey(plan, item), plan, item })));
  return { ...job, tasks };
}

function proveTask({ catalog, specs }, { plan, item }) {
  const others = (plan.others ?? ((i) => othersOf(i, catalog, specs)))(item);
  return plan.prove(item, plan.spec.entries[item.id], others);
}

function concludeProof(root, { write, only }, { catalog, plans, tasks }, results) {
  const unproved = tasks.filter(({ key }) => results.get(key) === undefined).map(({ key }) => key);
  if (unproved.length > 0) throw new Error(`no proof result for ${unproved.join(', ')}`);
  const rows = plans.map((plan) => ({
    plan,
    rows: itemsOf(plan, catalog, only).map((item) => ({
      id: item.id, status: item.check.status, spec: plan.spec.entries[item.id], result: results.get(taskKey(plan, item)),
    })),
  }));
  const crashed = rows.flatMap(({ plan, rows: list }) => list.filter((r) => r.result?.crashed).map((r) => ({ ...r, tool: plan.tool })));
  if (crashed.length > 0) {
    const reasons = new Set(crashed.map((r) => r.result.reason));
    const crashes = reasons.size === 1 && crashed.length > 1
      ? [`${crashed[0].result.reason} (${crashed.length} checks affected)`]
      : crashed.map((r) => `${r.id}: ${r.result.reason}`);
    const who = [...new Set(crashed.map((r) => r.tool))].join(' and ');
    return { lines: [...crashes, write ? `${who} crashed: nothing written.` : `${who} crashed: no result to judge.`], code: 1 };
  }
  const mismatches = rows.flatMap(({ plan, rows: list }) => reconcile(list, SPEC_FILES[plan.tool]));
  if (!write) {
    if (mismatches.length > 0) return { lines: mismatches, code: 1 };
    return {
      lines: rows.filter(({ rows: list }) => list.length > 0 || rows.length === 1).map(({ plan, rows: list }) => {
        const proven = list.filter((r) => r.status === 'verified').length;
        const counts = `${proven} verified, ${list.length - proven} draft of ${list.length}`;
        return plan.tool === 'PHPArkitect' ? `prove ok: ${counts} PHPArkitect checks` : `prove ok: ${plan.tool} ${counts}`;
      }),
      code: 0,
    };
  }
  const changes = rows.flatMap(({ plan, rows: list }) => list
    .map((r) => [r.id, r.result?.proven ? 'verified' : 'draft', plan.tool])
    .filter(([id, status, tool]) => status !== catalog.byTool[tool].get(id).check.status));
  writeStatuses(root, catalog, changes);
  const lines = changes.map(([id, status, tool]) => `${id}: ${tool === 'PHPArkitect' ? '' : `${tool} `}status set to ${status}`);
  for (const { plan, rows: list } of rows) {
    for (const r of list) {
      if (!r.result?.proven) lines.push(`${r.id}: ${plan.tool === 'PHPArkitect' ? '' : `${plan.tool} `}draft reason: ${r.result?.reason ?? r.spec.draft}`);
    }
  }
  return { lines, code: 0 };
}

// ---- phparkitect command -----------------------------------------------------------------

// Rules of the active entries in the stack whose PHPArkitect check is verified. A rule identical to one already
// emitted is dropped, and its ID joins the comment of the group that holds it.
export function compileProject(root, params, stack, only) {
  const catalog = loadCatalog(root);
  const spec = loadSpec(root);
  const groups = [];
  const emitted = new Map();
  const compiled = new Set();
  const skipped = [];
  const missing = new Map();
  for (const id of [...catalog.phparkitect.keys()].sort()) {
    if (only && !only.has(id)) continue;
    const { entry, check } = catalog.phparkitect.get(id);
    const entrySpec = spec.entries[id];
    if (!inStack(stack, entry)) continue;
    if (entry.status !== 'active' || check.status !== 'verified' || !entrySpec?.rules) continue;
    for (const rule of entrySpec.rules) {
      const { rules = [], missing: absent = [] } = expandRule(rule, params);
      for (const name of absent) {
        skipped.push(`${id}: skipped, no value for parameter "${name}"`);
        missing.set(id, [...new Set([...(missing.get(id) ?? []), name])]);
      }
      for (const r of rules) {
        compiled.add(id);
        const key = JSON.stringify([r.that, r.should]);
        const first = emitted.get(key);
        if (first) {
          if (!first.ids.includes(id)) first.ids.push(id);
          const texts = first.becauses.get(first.rule);
          const text = becauseText(id, entry.rule);
          if (!texts.includes(text)) texts.push(text);
          continue;
        }
        let group = groups.find((g) => g.id === id);
        if (!group) {
          group = { id, ids: [id], becauses: new Map(), rules: [] };
          groups.push(group);
        }
        group.rules.push(r);
        emitted.set(key, { ids: group.ids, becauses: group.becauses, rule: r });
        group.becauses.set(r, [becauseText(id, entry.rule)]);
      }
    }
  }
  return { php: renderFragment(groups), skipped, missing, compiled, rules: groups.reduce((n, g) => n + g.rules.length, 0), checks: compiled.size };
}

// One line per reason a named ID is not wholly in the file. `compiled` holds the IDs that gave at least one rule, and
// `missing` maps an ID to the parameters it lacks. Naming a rule means all of it is written, so any line stops the write.
export function namedProblems({ only, catalog, tool, stack, compiled, missing }) {
  return [...only].sort().flatMap((id) => {
    if (!catalog.ids.has(id)) return [`${id}: not an ID in the catalog`];
    const found = catalog.byTool[tool].get(id);
    if (!found) return [`${id}: has no ${tool} check`];
    const lines = [
      ...(found.entry.status === 'active' ? [] : [`${id}: the entry is "${found.entry.status}", not active`]),
      ...(found.check.status === 'verified' ? [] : [`${id}: the ${tool} check is "${found.check.status}", not verified`]),
      ...(inStack(stack, found.entry) ? [] : [`${id}: is outside the ${stack} stack`]),
    ];
    if (lines.length > 0) return lines;
    const absent = (missing.get(id) ?? []).map((name) => `${id}: no value for parameter "${name}"`);
    if (absent.length > 0) return absent;
    return compiled.has(id) ? [] : [`${id}: compiled to nothing although no parameter is missing`];
  });
}

// Writes the file, or with --check compares it with what would be written and changes nothing. `summary` is the count
// text that follows the file name.
function writeOrCompare(options, content, summary, skipped = []) {
  const file = path.resolve(options.out);
  if (!options.check) {
    writeFileSync(file, content);
    return { lines: [...skipped, `wrote ${options.out}: ${summary}`], code: 0 };
  }
  if (!existsSync(file)) return { lines: [...skipped, `${options.out} does not exist: running the same command without --check writes it`], code: 1 };
  const current = readFileSync(file);
  if (current.equals(Buffer.from(content))) return { lines: [...skipped, `${options.out} is current: ${summary}`], code: 0 };
  const have = current.toString('utf8').split('\n');
  const want = content.split('\n');
  const line = want.findIndex((text, i) => text !== have[i]);
  return { lines: [...skipped, `${options.out} is not current: line ${(line === -1 ? want.length : line) + 1} differs; running the same command without --check rewrites it`], code: 1 };
}

function phparkitectCommand(root, options) {
  const { params, problems } = paramsOf(options);
  if (problems.length > 0) return { lines: problems, code: 1 };
  const { php, skipped, rules, checks, compiled, missing } = compileProject(root, params, options.stack, options.only);
  if (options.only) {
    const named = namedProblems({ only: options.only, catalog: loadCatalog(root), tool: 'PHPArkitect', stack: options.stack, compiled, missing });
    if (named.length > 0) return { lines: named, code: 1 };
  }
  return writeOrCompare(options, php, `${rules} rule(s) from ${checks} check(s)`, skipped);
}

function paramsOf(options) {
  const params = readJson(path.resolve(options.params));
  const problems = Object.entries(params)
    .filter(([, v]) => !Array.isArray(v) || v.some((x) => typeof x !== 'string'))
    .map(([name]) => `params: "${name}" must be a list of strings`);
  return { params, problems };
}

function phpstanCommand(root, options) {
  const { params, problems } = paramsOf(options);
  if (problems.length > 0) return { lines: problems, code: 1 };
  const catalog = loadCatalog(root);
  const rulesOut = options.out.replace(/(\.neon)?$/, '-rules.php');
  const { neon, rules, skipped, items, checks, levelNote, compiled, missing } = compileStan(catalog, loadSpecs(root).phpstan, params, options.stack, options.only, path.basename(rulesOut));
  if (options.only) {
    const named = namedProblems({ only: options.only, catalog, tool: 'PHPStan', stack: options.stack, compiled, missing });
    if (named.length > 0) return { lines: named, code: 1 };
  }
  const classes = rules === undefined ? { lines: [], code: 0 } : writeOrCompare({ ...options, out: rulesOut }, rules, `the rule classes of ${options.out}`);
  const main = writeOrCompare(options, neon, `${items} item(s) from ${checks} check(s)`, [...skipped, ...(levelNote ? [levelNote] : []), ...classes.lines]);
  return { lines: main.lines, code: Math.max(main.code, classes.code) };
}

function deptracCommand(root, options) {
  const { params, problems } = paramsOf(options);
  if (problems.length > 0) return { lines: problems, code: 1 };
  const { yaml, skipped, items, checks } = compileDeptrac(loadCatalog(root), loadSpecs(root).deptrac, params, options.stack);
  if (!yaml) return { lines: [...skipped, `nothing compiled: no verified Deptrac check applies to the ${options.stack} stack with these params, ${options.out} not written`], code: 1 };
  writeFileSync(path.resolve(options.out), yaml);
  return { lines: [...skipped, `wrote ${options.out}: ${items} item(s) from ${checks} check(s)`], code: 0 };
}

function oxlintCommand(root, options) {
  const catalog = loadCatalog(root);
  const { json, rules, checks, problems } = compileOxlint(catalog, loadSpecs(root).oxlint, options.stack);
  if (problems.length > 0) return { lines: problems, code: 1 };
  if (rules === 0) return { lines: [`nothing compiled: no verified Oxlint check applies to the ${options.stack} stack, ${options.out} not written`], code: 1 };
  writeFileSync(path.resolve(options.out), json);
  return { lines: [`wrote ${options.out}: ${rules} rule(s) from ${checks} check(s)`], code: 0 };
}

function tscCommand(root, options) {
  const catalog = loadCatalog(root);
  const { json, options: count, checks, problems } = compileTsc(catalog, loadSpecs(root).tsc, options.stack);
  if (problems.length > 0) return { lines: problems, code: 1 };
  if (count === 0) return { lines: [`nothing compiled: no verified tsc check applies to the ${options.stack} stack, ${options.out} not written`], code: 1 };
  writeFileSync(path.resolve(options.out), json);
  return { lines: [`wrote ${options.out}: ${count} option(s) from ${checks} check(s)`], code: 0 };
}

function vitestCommand(root, options) {
  const catalog = loadCatalog(root);
  let allowlists;
  if (options.allowlists !== undefined) {
    try {
      allowlists = JSON.parse(readFileSync(path.resolve(options.allowlists), 'utf8'));
    } catch (error) {
      return { lines: [`${options.allowlists}: cannot read the allowlists: ${error.message}`], code: 1 };
    }
    const shape = checkAllowlists(allowlists);
    if (shape.length > 0) return { lines: shape.map((p) => `${options.allowlists}: ${p}`), code: 1 };
  }
  const { ts, rows, problems } = compileVitest(root, catalog, loadSpecs(root).vitest, options.stack, allowlists);
  if (problems.length > 0) return { lines: problems, code: 1 };
  if (rows === 0) return { lines: [`nothing compiled: no verified Vitest check applies to the ${options.stack} stack, ${options.out} not written`], code: 1 };
  writeFileSync(path.resolve(options.out), ts);
  return { lines: [`wrote ${options.out}: ${rows} row(s)`], code: 0 };
}

// ---- cli ---------------------------------------------------------------------------------

const USAGE = [
  'usage: compile.mjs check [--root <dir>]',
  '       compile.mjs prove [--write | --only <ID,ID>] [--root <dir>]',
  '       compile.mjs phparkitect --stack laravel|symfony|php --params <json> --out <php> [--only <ID,ID>] [--check] [--root <dir>]',
  '       compile.mjs phpstan --stack laravel|symfony|php --params <json> --out <neon> [--only <ID,ID>] [--check] [--root <dir>]',
  '       compile.mjs deptrac --stack laravel|symfony|php --params <json> --out <yaml> [--root <dir>]',
  '       compile.mjs oxlint --stack nextjs|node|nestjs --out <json> [--root <dir>]',
  '       compile.mjs tsc --stack node|nestjs --out <json> [--root <dir>]',
  '       compile.mjs vitest --stack node|nestjs --out <ts> [--allowlists <json>] [--root <dir>]',
].join('\n');

// The flags and valued options each command takes. A Map, so an inherited property such as `constructor` is not a command.
const PHP_OPTIONS = ['--root', '--params', '--out', '--stack'];
const PHP_TOOLS = ['phparkitect', 'phpstan', 'deptrac'];
const COMMAND_OPTIONS = new Map([
  ['check', { flags: [], valued: ['--root'] }],
  ['prove', { flags: ['--write'], valued: ['--root', '--only'] }],
  ['phparkitect', { flags: ['--check'], valued: [...PHP_OPTIONS, '--only'] }],
  ['phpstan', { flags: ['--check'], valued: [...PHP_OPTIONS, '--only'] }],
  ['deptrac', { flags: [], valued: PHP_OPTIONS }],
  ['oxlint', { flags: [], valued: PHP_OPTIONS }],
  ['tsc', { flags: [], valued: ['--root', '--out', '--stack'] }],
  ['vitest', { flags: [], valued: ['--root', '--out', '--stack', '--allowlists'] }],
]);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const compiling = ['phparkitect', 'phpstan', 'deptrac', 'oxlint', 'tsc', 'vitest'];
  if (!COMMAND_OPTIONS.has(command)) return {};
  const { flags, valued } = COMMAND_OPTIONS.get(command);
  const options = { root: path.resolve(COMPILE_DIR, '..', '..') };
  for (let i = 0; i < rest.length; i += 1) {
    if (flags.includes(rest[i])) options[rest[i].slice(2)] = true;
    // A second --only would silently replace the first, so for the compile commands it is a usage error.
    else if (rest[i] === '--only' && command !== 'prove' && options.only !== undefined) return {};
    else if (valued.includes(rest[i]) && rest[i + 1] !== undefined) options[rest[i].slice(2)] = rest[(i += 1)];
    else return {};
  }
  // Each compiling command takes the stacks of TOOL_STACKS. The PHP tools also need the params of the spec files.
  if (compiling.includes(command) && (!options.out || !TOOL_STACKS[command].includes(options.stack) || (PHP_TOOLS.includes(command) && !options.params))) return {};
  options.root = path.resolve(options.root);
  if (options.only !== undefined) options.only = new Set(options.only.split(',').filter(Boolean));
  if (options.only?.size === 0 && command !== 'prove') return {};
  return { command, options };
}

async function main(argv) {
  const { command, options } = parseArgs(argv);
  if (!command) {
    console.error(USAGE);
    return 2;
  }
  try {
    const result = await {
      check: () => {
        const problems = checkAll(loadSpecs(options.root), loadCatalog(options.root));
        return { lines: problems.length > 0 ? problems : [`${Object.values(SPEC_FILES).join(', ')} ok`], code: problems.length > 0 ? 1 : 0 };
      },
      prove: async () => (inScratchRun() ? proveInParallel(options.root, options) : { lines: [], code: await scratchRun([fileURLToPath(import.meta.url), ...argv]) }),
      phparkitect: () => phparkitectCommand(options.root, options),
      phpstan: () => phpstanCommand(options.root, options),
      deptrac: () => deptracCommand(options.root, options),
      oxlint: () => oxlintCommand(options.root, options),
      tsc: () => tscCommand(options.root, options),
      vitest: () => vitestCommand(options.root, options),
    }[command]();
    for (const line of result.lines) console.log(line);
    return result.code;
  } catch (error) {
    console.log(error.message);
    return 1;
  }
}

// Without import.meta.main (Node before 22.18 and 24.2) a gate would exit 0 having checked nothing.
if (import.meta.main === undefined) {
  console.error('compile.mjs needs a Node where import.meta.main exists (Node >= 22.18 or >= 24.2).');
  process.exitCode = 2;
} else if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
