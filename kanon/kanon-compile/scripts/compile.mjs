#!/usr/bin/env node
// kanon-compile: turns each Kanon catalog entry's PHPArkitect check into PHPArkitect rules and proves them.
//
//   node kanon/kanon-compile/scripts/compile.mjs check [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs prove [--write] [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel|symfony --params <json> --out <php> [--root <dir>]
//
// Plain node, no packages. `check` and `prove` print one line per problem and exit 1 if there is any.
// `prove` needs PHP 8.5+ and `composer install --working-dir=kanon/kanon-compile`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPILE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG_DIR = 'kanon/catalog';
const SPEC_FILE = 'kanon/kanon-compile/phparkitect.json';
const NOT_FAMILY_FILES = new Set(['schema.json', 'families.json']);
const TARGET_PHP = '8.5';
const NEVER = '__kanon_never__';
const PROBE_TAG = 'kanon-probe';
const CENSUS_TAG = 'kanon-census';
const NOT_GENERATED = /pest|arch\(|expect\(/i;
const RULE_TAG = / \[rule (\d+)\]$/;
const CROSS_TAG = / \[cross ([A-Za-z0-9-]+)\]$/;

// The catalog scopes each stack takes. php-core and language-agnostic entries belong to both.
export const STACKS = {
  laravel: ['laravel', 'filament', 'php-core', 'language-agnostic'],
  symfony: ['symfony', 'php-core', 'language-agnostic'],
};
const stacksOf = (scope) => Object.keys(STACKS).filter((stack) => STACKS[stack].includes(scope));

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

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

// Every catalog entry with a PHPArkitect check: `{ id, file, entry, check }`, plus the IDs of all entries,
// the entries themselves and the IDs that carry more than one PHPArkitect check.
export function loadCatalog(root) {
  const dir = path.join(root, CATALOG_DIR);
  const names = readdirSync(dir).filter((f) => f.endsWith('.json') && !NOT_FAMILY_FILES.has(f)).sort();
  const phparkitect = new Map();
  const ids = new Set();
  const all = [];
  const duplicates = new Set();
  for (const name of names) {
    const file = `${CATALOG_DIR}/${name}`;
    for (const section of readJson(path.join(root, file)).sections ?? []) {
      for (const entry of section.entries ?? []) {
        ids.add(entry.id);
        all.push({ id: entry.id, entry });
        const checks = (entry.checks ?? []).filter((c) => c.tool === 'PHPArkitect');
        if (checks.length > 1) duplicates.add(entry.id);
        if (checks.length > 0) phparkitect.set(entry.id, { id: entry.id, file, entry, check: checks[0] });
      }
    }
  }
  return { phparkitect, ids, all, duplicates };
}

export const loadSpec = (root) => readJson(path.join(root, SPEC_FILE));

// ---- spec check --------------------------------------------------------------------------

const TOKEN = /\{([a-z_]+)\}/g;
const PER_TOKENS = new Set(['item', 'others']);

function tokensIn(value) {
  if (typeof value === 'string') return [...value.matchAll(TOKEN)].map((m) => m[1]);
  if (Array.isArray(value)) return value.flatMap(tokensIn);
  if (value && typeof value === 'object') return Object.values(value).flatMap(tokensIn);
  return [];
}

// Tokens written inside a longer string. Only a whole element is substituted, except {item}.
function embeddedTokens(value) {
  if (typeof value === 'string') {
    return /^\{[a-z_]+\}$/.test(value) ? [] : [...value.matchAll(TOKEN)].map((m) => m[1]).filter((t) => t !== 'item');
  }
  if (Array.isArray(value)) return value.flatMap(embeddedTokens);
  return [];
}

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

// Replaces {item}, {others} and {param} in an argument list. A list parameter written as a whole
// element of an array is spliced into it.
function substitute(value, ctx) {
  if (Array.isArray(value)) {
    return value.flatMap((element) => {
      const whole = typeof element === 'string' ? /^\{([a-z_]+)\}$/.exec(element) : null;
      if (whole && whole[1] === 'others') return ctx.others;
      if (whole && whole[1] !== 'item' && ctx.values[whole[1]] !== undefined) return ctx.values[whole[1]];
      return [substitute(element, ctx)];
    });
  }
  if (typeof value === 'string') return value.replace(/\{item\}/g, ctx.item);
  return value;
}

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

// Markdown stripped, and any clause that talks about Pest dropped: no generated file may mention it.
export function becauseText(id, rule) {
  const plain = rule
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const kept = plain.split(/(?<=[.;]) /).filter((clause) => !NOT_GENERATED.test(clause));
  return `${id}: ${kept.join(' ').replace(/;$/, '.')}`;
}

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

// Short names a fragment binds itself: `use` imports (or their aliases) and the types it declares.
function boundNames(code) {
  const names = new Set();
  for (const m of code.matchAll(/^use\s+(?:function\s+|const\s+)?([^;]+);/gm)) {
    const group = /^(.*?)\\\{(.*)\}$/s.exec(m[1]);
    for (const part of (group ? group[2] : m[1]).split(',')) {
      const alias = /\bas\s+(\w+)\s*$/i.exec(part);
      names.add(alias ? alias[1] : part.trim().split('\\').pop());
    }
  }
  for (const m of code.matchAll(/\b(?:class|interface|enum|trait)\s+(\w+)/g)) names.add(m[1]);
  return names;
}

// The fragment as a PHP file: `<?php` (a leading one of its own is dropped), its `declare(strict_types=1);` line when it has
// one (PHP wants it first), its first `namespace` line, `use` lines for the mapped short names it uses but neither
// imports nor declares, then the rest. Without them a short name resolves into the fragment's own namespace.
export function buildExample(fragment, imports) {
  let body = fragment.replace(/\r\n/g, '\n').replace(/^\s*<\?php[ \t]*\n?/, '');
  const declare = /^\s*declare\(\s*strict_types\s*=\s*1\s*\);[ \t]*\n?/.exec(body);
  if (declare) body = body.slice(declare[0].length);
  const namespace = /^namespace\s+[^;{\n]+;[ \t]*\n?/m.exec(body);
  if (namespace) body = body.replace(namespace[0], '');
  const bound = boundNames(body);
  const prelude = Object.entries(imports)
    .filter(([name]) => !bound.has(name) && new RegExp(`(?<![\\w\\\\$])${name}(?!\\w)`).test(body))
    .map(([name, fqcn]) => (fqcn.split('\\').pop() === name ? `use ${fqcn};` : `use ${fqcn} as ${name};`));
  return ['<?php', declare ? 'declare(strict_types=1);' : undefined, namespace ? namespace[0].trimEnd() : undefined, ...prelude, '', body]
    .filter((line) => line !== undefined).join('\n');
}

// ---- PHPArkitect output ------------------------------------------------------------------

// A parse error exits 1 like a violation and still prints `totalViolations: 0` on stdout; only stderr says
// "found parsing errors". So the exit code is never read.
const MISSING_PHP = /env: php: No such file or directory|php: command not found|php: not found/i;

function crashLine({ stdout, stderr }) {
  const text = `${stderr}\n${stdout}`;
  if (MISSING_PHP.test(text)) return 'php is missing or not on PATH (PHPArkitect needs PHP 8.5 or newer)';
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
export function reconcile(rows) {
  const problems = [];
  for (const { id, status, spec, result } of rows) {
    const expected = result?.proven ? 'verified' : 'draft';
    if (status !== expected) {
      const why = result && !result.proven ? ` (${result.reason})` : '';
      problems.push(`${id}: catalog status is "${status}" but the proof says "${expected}"${why}`);
    } else if (status === 'draft' && !spec.draft) {
      problems.push(`${id}: draft check has no "draft" reason in ${SPEC_FILE}`);
    }
    if (status === 'verified' && spec.draft) problems.push(`${id}: verified check has a "draft" reason in ${SPEC_FILE}`);
  }
  return problems;
}

// ---- writing statuses --------------------------------------------------------------------

// Sets the PHPArkitect check's `status` of one entry in the catalog file's text and touches nothing else.
export function setCheckStatus(text, id, status) {
  const start = new RegExp(`"id":\\s*"${id}"`).exec(text);
  if (!start) throw new Error(`${id}: not found in the catalog file`);
  const from = start.index + start[0].length;
  const next = /"id":\s*"/g;
  next.lastIndex = from;
  const to = next.exec(text)?.index ?? text.length;
  const check = /("tool":\s*"PHPArkitect"(?:(?!"tool")[\s\S])*?"status":\s*")[a-z]+(")/.exec(text.slice(from, to));
  if (!check) throw new Error(`${id}: no PHPArkitect check status found`);
  const at = from + check.index;
  return text.slice(0, at) + check[1] + status + check[2] + text.slice(at + check[0].length);
}

export function writeStatuses(root, catalog, changes) {
  const byFile = new Map();
  for (const [id, status] of changes) {
    const { file } = catalog.phparkitect.get(id);
    byFile.set(file, [...(byFile.get(file) ?? []), [id, status]]);
  }
  for (const [file, list] of byFile) {
    const target = path.join(root, file);
    writeFileSync(target, list.reduce((text, [id, status]) => setCheckStatus(text, id, status), readFileSync(target, 'utf8')));
  }
}

// ---- proving -----------------------------------------------------------------------------

const phparkitectBin = () => path.join(COMPILE_DIR, 'vendor', 'bin', 'phparkitect');

export function runPhparkitect(config) {
  const run = spawnSync(
    phparkitectBin(),
    ['check', `--config=${config}`, '-f', 'json', `--target-php-version=${TARGET_PHP}`],
    { encoding: 'utf8' },
  );
  return { stdout: run.stdout ?? '', stderr: `${run.stderr ?? ''}${run.error ? run.error.message : ''}` };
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

// The good examples of every other entry that shares a stack with this one. An example that declares no
// namespace is skipped: the proof run would put it in the global namespace, outside every module.
function othersOf({ id, entry }, catalog, spec) {
  const stacks = stacksOf(entry.scope);
  return catalog.all
    .filter((o) => o.id !== id && typeof o.entry.examples?.good === 'string' && /^namespace\s/m.test(o.entry.examples.good))
    .filter((o) => stacksOf(o.entry.scope).some((stack) => stacks.includes(stack)))
    .map((o) => ({ id: o.id, good: o.entry.examples.good, imports: { ...spec.imports, ...spec.entries[o.id]?.imports } }));
}

export function prove(root, { write }, run = runPhparkitect) {
  const catalog = loadCatalog(root);
  const spec = loadSpec(root);
  const problems = checkSpec(spec, catalog);
  if (problems.length > 0) return { lines: problems, code: 1 };
  if (run === runPhparkitect && !existsSync(phparkitectBin())) {
    return {
      lines: ['vendor/bin/phparkitect is missing: run "composer install --working-dir=kanon/kanon-compile" (needs PHP 8.5+ and Composer)'],
      code: 1,
    };
  }
  const rows = [...catalog.phparkitect.values()].map((item) => {
    const entrySpec = spec.entries[item.id];
    const result = entrySpec.rules?.length ? proveEntry(item, spec, entrySpec, run, othersOf(item, catalog, spec)) : undefined;
    return { id: item.id, status: item.check.status, spec: entrySpec, result };
  });
  const crashed = rows.filter((r) => r.result?.crashed);
  if (crashed.length > 0) {
    const reasons = new Set(crashed.map((r) => r.result.reason));
    const crashes = reasons.size === 1 && crashed.length > 1
      ? [`${crashed[0].result.reason} (${crashed.length} checks affected)`]
      : crashed.map((r) => `${r.id}: ${r.result.reason}`);
    return { lines: [...crashes, write ? 'PHPArkitect crashed: nothing written.' : 'PHPArkitect crashed: no result to judge.'], code: 1 };
  }
  const mismatches = reconcile(rows);
  if (!write) {
    const proven = rows.filter((r) => r.status === 'verified').length;
    return {
      lines: mismatches.length > 0 ? mismatches : [`prove ok: ${proven} verified, ${rows.length - proven} draft of ${rows.length} PHPArkitect checks`],
      code: mismatches.length > 0 ? 1 : 0,
    };
  }
  const changes = rows
    .map((r) => [r.id, r.result?.proven ? 'verified' : 'draft'])
    .filter(([id, status]) => status !== catalog.phparkitect.get(id).check.status);
  writeStatuses(root, catalog, changes);
  const lines = changes.map(([id, status]) => `${id}: status set to ${status}`);
  for (const r of rows) {
    if (!r.result?.proven) lines.push(`${r.id}: draft reason: ${r.result?.reason ?? r.spec.draft}`);
  }
  return { lines, code: 0 };
}

// ---- phparkitect command -----------------------------------------------------------------

// Rules of the active entries in the stack whose PHPArkitect check is verified. A rule identical to one already
// emitted is dropped, and its ID joins the comment of the group that holds it.
export function compileProject(root, params, stack) {
  const catalog = loadCatalog(root);
  const spec = loadSpec(root);
  const groups = [];
  const emitted = new Map();
  const compiled = new Set();
  const skipped = [];
  for (const id of [...catalog.phparkitect.keys()].sort()) {
    const { entry, check } = catalog.phparkitect.get(id);
    const entrySpec = spec.entries[id];
    if (!STACKS[stack].includes(entry.scope)) continue;
    if (entry.status !== 'active' || check.status !== 'verified' || !entrySpec?.rules) continue;
    for (const rule of entrySpec.rules) {
      const { rules = [], missing = [] } = expandRule(rule, params);
      for (const name of missing) skipped.push(`${id}: skipped, no value for parameter "${name}"`);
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
  return { php: renderFragment(groups), skipped, rules: groups.reduce((n, g) => n + g.rules.length, 0), checks: compiled.size };
}

function phparkitectCommand(root, options) {
  const params = readJson(path.resolve(options.params));
  const problems = Object.entries(params)
    .filter(([, v]) => !Array.isArray(v) || v.some((x) => typeof x !== 'string'))
    .map(([name]) => `params: "${name}" must be a list of strings`);
  if (problems.length > 0) return { lines: problems, code: 1 };
  const { php, skipped, rules, checks } = compileProject(root, params, options.stack);
  writeFileSync(path.resolve(options.out), php);
  return { lines: [...skipped, `wrote ${options.out}: ${rules} rule(s) from ${checks} check(s)`], code: 0 };
}

// ---- cli ---------------------------------------------------------------------------------

const USAGE = [
  'usage: compile.mjs check [--root <dir>]',
  '       compile.mjs prove [--write] [--root <dir>]',
  '       compile.mjs phparkitect --stack laravel|symfony --params <json> --out <php> [--root <dir>]',
].join('\n');

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = { check: [], prove: ['--write'], phparkitect: [] }[command];
  const valued = { check: ['--root'], prove: ['--root'], phparkitect: ['--root', '--params', '--out', '--stack'] }[command];
  if (!flags) return {};
  const options = { root: path.resolve(COMPILE_DIR, '..', '..') };
  for (let i = 0; i < rest.length; i += 1) {
    if (flags.includes(rest[i])) options[rest[i].slice(2)] = true;
    else if (valued.includes(rest[i]) && rest[i + 1] !== undefined) options[rest[i].slice(2)] = rest[(i += 1)];
    else return {};
  }
  if (command === 'phparkitect' && (!options.params || !options.out || !Object.hasOwn(STACKS, options.stack))) return {};
  options.root = path.resolve(options.root);
  return { command, options };
}

function main(argv) {
  const { command, options } = parseArgs(argv);
  if (!command) {
    console.error(USAGE);
    return 2;
  }
  try {
    const result = {
      check: () => {
        const problems = checkSpec(loadSpec(options.root), loadCatalog(options.root));
        return { lines: problems.length > 0 ? problems : [`${SPEC_FILE} ok`], code: problems.length > 0 ? 1 : 0 };
      },
      prove: () => prove(options.root, options),
      phparkitect: () => phparkitectCommand(options.root, options),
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
  process.exitCode = main(process.argv.slice(2));
}
