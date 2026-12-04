#!/usr/bin/env node
// kanon-compile: turns the Kanon catalog's PHPArkitect, PHPStan and Deptrac checks into project config and proves them.
//
//   node kanon/kanon-compile/scripts/compile.mjs check [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs prove [--write] [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel|symfony --params <json> --out <php> [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs phpstan --stack laravel|symfony --params <json> --out <neon> [--root <dir>]
//   node kanon/kanon-compile/scripts/compile.mjs deptrac --stack laravel|symfony --params <json> --out <yaml> [--root <dir>]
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
const PHPSTAN_SPEC_FILE = 'kanon/kanon-compile/phpstan.json';
const DEPTRAC_SPEC_FILE = 'kanon/kanon-compile/deptrac.json';
// One entry per tool a catalog check can name. phparkitect.json also holds the `params` and `imports` all three share.
export const TOOLS = {
  phparkitect: { name: 'PHPArkitect', file: SPEC_FILE },
  phpstan: { name: 'PHPStan', file: PHPSTAN_SPEC_FILE },
  deptrac: { name: 'Deptrac', file: DEPTRAC_SPEC_FILE },
};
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

// Every catalog entry with a check, per tool: `{ id, file, entry, check }` under `phparkitect`, `phpstan` and `deptrac`,
// plus the IDs of all entries, the entries themselves and, per tool, the IDs that carry more than one check of it.
// `duplicates` is the PHPArkitect set.
export function loadCatalog(root) {
  const dir = path.join(root, CATALOG_DIR);
  const names = readdirSync(dir).filter((f) => f.endsWith('.json') && !NOT_FAMILY_FILES.has(f)).sort();
  const byTool = Object.fromEntries(Object.keys(TOOLS).map((key) => [key, new Map()]));
  const duplicatesOf = Object.fromEntries(Object.keys(TOOLS).map((key) => [key, new Set()]));
  const ids = new Set();
  const all = [];
  for (const name of names) {
    const file = `${CATALOG_DIR}/${name}`;
    for (const section of readJson(path.join(root, file)).sections ?? []) {
      for (const entry of section.entries ?? []) {
        ids.add(entry.id);
        all.push({ id: entry.id, entry });
        for (const [key, { name: tool }] of Object.entries(TOOLS)) {
          const checks = (entry.checks ?? []).filter((c) => c.tool === tool);
          if (checks.length > 1) duplicatesOf[key].add(entry.id);
          if (checks.length > 0) byTool[key].set(entry.id, { id: entry.id, file, entry, check: checks[0] });
        }
      }
    }
  }
  return { ...byTool, ids, all, duplicates: duplicatesOf.phparkitect, duplicatesOf };
}

export const loadSpec = (root) => readJson(path.join(root, SPEC_FILE));

// The spec of PHPStan or Deptrac. A missing file is an empty spec, so `check` then names every check that lacks a key.
export function loadToolSpec(root, key) {
  const file = path.join(root, TOOLS[key].file);
  return existsSync(file) ? readJson(file) : { entries: {} };
}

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

// The problems every tool's spec file can have: IDs the catalog lacks, checks without a key, two checks of one tool on an
// entry. `checkEntry(id, value, declared)` adds the problems inside one entry's spec.
function checkToolEntries(key, spec, catalog, checkEntry) {
  const { name: tool, file } = TOOLS[key];
  const problems = [];
  const declared = spec.params ?? {};
  const entries = spec.entries ?? {};
  for (const [id, value] of Object.entries(entries)) {
    if (!catalog.ids.has(id)) problems.push(`${id}: not an ID in the catalog`);
    else if (!catalog[key].has(id)) problems.push(`${id}: the catalog entry has no ${tool} check`);
    else problems.push(...checkEntry(id, value, declared));
  }
  for (const id of catalog.duplicatesOf?.[key] ?? (key === 'phparkitect' ? catalog.duplicates ?? [] : [])) {
    problems.push(`${id}: the catalog entry has two ${tool} checks, and kanon-compile reads one`);
  }
  for (const id of catalog[key].keys()) {
    if (!(id in entries)) problems.push(`${id}: has a ${tool} check but no key in ${file}`);
  }
  return problems;
}

export function checkSpec(spec, catalog) {
  return checkToolEntries('phparkitect', spec, catalog, checkEntrySpec);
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

// ---- PHPStan and Deptrac spec check ------------------------------------------------------

// The sections of spaze/phpstan-disallowed-calls 4.15, in the order they are emitted.
export const DISALLOWED_SECTIONS = [
  'disallowedFunctionCalls', 'disallowedMethodCalls', 'disallowedStaticCalls', 'disallowedClasses', 'disallowedNamespaces',
  'disallowedSuperglobals', 'disallowedConstants', 'disallowedEnums', 'disallowedAttributes', 'disallowedControlStructures',
  'disallowedKeywords', 'disallowedProperties',
];
const RESERVED_ITEM_KEYS = new Set(['message', 'errorIdentifier']);
const DEPTRAC_LAYER_KEYS = new Set(['per', 'shared', 'allow', 'from', 'to']);

const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Tokens inside a PHPStan or Deptrac spec value. Only a whole list element may be `{param}`: a token inside a longer string,
// or as the value of a field, is a problem. `found` collects the parameter names.
function treeTokens(value, label, problems, found) {
  if (Array.isArray(value)) {
    for (const element of value) {
      const whole = typeof element === 'string' ? /^\{([a-z_]+)\}$/.exec(element) : null;
      if (whole) found.add(whole[1]);
      else if (typeof element === 'string' && /\{[a-z_]+\}/.test(element)) {
        problems.push(`${label}: a {param} sits inside a longer string; write it as a whole list element`);
      } else treeTokens(element, label, problems, found);
    }
  } else if (plainObject(value)) {
    for (const field of Object.values(value)) {
      if (typeof field === 'string' && /\{[a-z_]+\}/.test(field)) {
        problems.push(`${label}: a {param} must be a whole list element, not the value of a field`);
      } else treeTokens(field, label, problems, found);
    }
  }
}

// Declared parameters, and the proof's values for those the entry uses.
function checkParams(id, used, value, declared) {
  const problems = [];
  const given = value.proof_params ?? {};
  for (const name of used) {
    if (declared[name] === undefined) problems.push(`${id}: {${name}} names undeclared parameter "${name}"`);
    else if (given[name] === undefined) problems.push(`${id}: proof_params has no value for parameter "${name}"`);
  }
  for (const name of Object.keys(given)) {
    if (declared[name] === undefined) problems.push(`${id}: proof_params names undeclared parameter "${name}"`);
  }
  return problems;
}

function checkPhpstanEntry(id, value, declared) {
  const problems = [];
  const hasDisallowed = value.disallowed !== undefined;
  const hasCore = value.level !== undefined || value.identifiers !== undefined;
  if (!hasDisallowed && !hasCore && !value.draft) {
    problems.push(`${id}: needs "disallowed", "level" with "identifiers", or a "draft" reason`);
  }
  const used = new Set();
  if (hasDisallowed) {
    if (!plainObject(value.disallowed) || Object.keys(value.disallowed).length === 0) {
      problems.push(`${id}: "disallowed" must be an object of disallowed-calls sections`);
    } else {
      for (const [section, items] of Object.entries(value.disallowed)) {
        const label = `${id}: ${section}`;
        if (!DISALLOWED_SECTIONS.includes(section)) problems.push(`${label}: unknown disallowed-calls section`);
        else if (!Array.isArray(items) || items.length === 0) problems.push(`${label}: must be a non-empty list of items`);
        else {
          for (const item of items) {
            if (!plainObject(item) || Object.keys(item).length === 0) problems.push(`${label}: each item must be a non-empty object`);
            else for (const key of Object.keys(item).filter((k) => RESERVED_ITEM_KEYS.has(k))) {
              problems.push(`${label}: "${key}" is set by kanon-compile`);
            }
            if (plainObject(item) && item.probe !== undefined && (typeof item.probe !== 'string' || item.probe.trim() === '')) {
              problems.push(`${label}: "probe" must be a PHP argument list, such as "status: 403"`);
            }
            treeTokens(item, label, problems, used);
          }
        }
      }
    }
  }
  if (hasCore) {
    if (!Number.isInteger(value.level) || value.level < 0 || value.level > 10) problems.push(`${id}: "level" must be an integer from 0 to 10`);
    if (!Array.isArray(value.identifiers) || value.identifiers.length === 0 || value.identifiers.some((i) => typeof i !== 'string' || i === '')) {
      problems.push(`${id}: "identifiers" must be a non-empty list of PHPStan error identifiers`);
    }
  }
  return [...problems, ...checkParams(id, used, value, declared)];
}

function checkDeptracEntry(id, value, declared) {
  const problems = [];
  const layers = value.layers;
  if (layers === undefined) {
    if (!value.draft) problems.push(`${id}: needs "layers" or a "draft" reason`);
    return problems;
  }
  if (!plainObject(layers)) return [...problems, `${id}: "layers" must be an object`];
  for (const key of Object.keys(layers).filter((k) => !DEPTRAC_LAYER_KEYS.has(k))) problems.push(`${id}: unknown "layers" key "${key}"`);
  const used = new Set();
  const asList = (name) => {
    const list = layers[name];
    if (typeof list === 'string') return [list];
    if (Array.isArray(list) && list.length > 0 && list.every((x) => typeof x === 'string')) return list;
    problems.push(`${id}: layers.${name} must be a string or a non-empty list of strings`);
    return [];
  };
  const tokens = (list, label) => treeTokens(list, `${id}: layers.${label}`, problems, used);
  if (layers.per !== undefined) {
    if (layers.from !== undefined || layers.to !== undefined) problems.push(`${id}: layers has "per" and "from"/"to"; use one`);
    if (typeof layers.per !== 'string') problems.push(`${id}: layers.per must name a parameter`);
    else used.add(layers.per);
    for (const key of ['shared', 'allow'].filter((k) => layers[k] !== undefined)) tokens(asList(key), key);
  } else if (layers.from !== undefined && layers.to !== undefined) {
    tokens(asList('from'), 'from');
    tokens(asList('to'), 'to');
    for (const key of ['shared', 'allow'].filter((k) => layers[k] !== undefined)) problems.push(`${id}: layers.${key} goes with "per"`);
  } else problems.push(`${id}: layers needs "per", or "from" and "to"`);
  return [...problems, ...checkParams(id, used, value, declared)];
}

// Problems in phpstan.json or deptrac.json, as one line each. `shared` is phparkitect.json, which holds the params.
export function checkToolSpec(key, spec, catalog, shared) {
  const entry = { phpstan: checkPhpstanEntry, deptrac: checkDeptracEntry }[key];
  return checkToolEntries(key, { ...spec, params: shared.params }, catalog, entry);
}

// Every spec file's problems against the catalog.
export function checkAll(root, catalog = loadCatalog(root)) {
  const shared = loadSpec(root);
  return [
    ...checkSpec(shared, catalog),
    ...checkToolSpec('phpstan', loadToolSpec(root, 'phpstan'), catalog, shared),
    ...checkToolSpec('deptrac', loadToolSpec(root, 'deptrac'), catalog, shared),
  ];
}

// ---- neon and YAML -----------------------------------------------------------------------

const yamlScalar = (v) => (typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v));
const yamlKey = (k) => (/^[A-Za-z_][\w.\\-]*$/.test(k) ? k : yamlScalar(k));

// A nested value as neon or YAML lines: strings single-quoted, a list item that is an object as a bare dash and an indented block.
export function renderTree(value, indent = 0, step = 4) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    return value.flatMap((item) => (item !== null && typeof item === 'object' ? [`${pad}-`, ...renderTree(item, indent + step, step)] : [`${pad}- ${yamlScalar(item)}`]));
  }
  return Object.entries(value).flatMap(([key, v]) => {
    if (Array.isArray(v) && v.length === 0) return [`${pad}${yamlKey(key)}: []`];
    if (v !== null && typeof v === 'object') return [`${pad}${yamlKey(key)}:`, ...renderTree(v, indent + step, step)];
    return [`${pad}${yamlKey(key)}: ${yamlScalar(v)}`];
  });
}

const GENERATED = '# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.';

// ---- PHPStan config ----------------------------------------------------------------------

// The tag a disallowed-calls item of a check carries: `kanon.<ID without the hyphen>.<n>`, n the item's 1-based number
// across the entry's sections. PHPStan identifiers allow letters, digits and dots, so no hyphen.
export const idTag = (id, n) => `kanon.${id.replace(/-/g, '')}.${n}`;

// Nette expands %name% in a string, so a % in a message is written %%.
const neonMessage = (text) => text.replace(/%/g, '%%');

// Replaces whole-element {param} tokens in a spec value with the parameter's list. `missing` collects absent parameters.
export function substituteTree(value, values, missing) {
  if (Array.isArray(value)) {
    return value.flatMap((element) => {
      const whole = typeof element === 'string' ? /^\{([a-z_]+)\}$/.exec(element) : null;
      if (!whole) return [substituteTree(element, values, missing)];
      if (values[whole[1]] === undefined) {
        missing.add(whole[1]);
        return [];
      }
      return values[whole[1]];
    });
  }
  if (plainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substituteTree(v, values, missing)]));
  return value;
}

// The disallowed-calls items of one check as `{ section, item, n, probe }`, n counting the spec's items in emission order (a
// skipped item keeps its number) and `total` their count. `probe` is the item's argument list for its name probes, kept out of
// the emitted item. An item whose parameter has no value is skipped and `missing` names the
// parameter. A `disallow*` list that ends up empty would ban everywhere, so it skips the item too.
export function expandDisallowed(disallowed, values) {
  const items = [];
  const missing = new Set();
  const empty = new Set();
  let total = 0;
  for (const section of DISALLOWED_SECTIONS) {
    for (const { probe, ...spec } of disallowed?.[section] ?? []) {
      const n = (total += 1);
      const absent = new Set();
      const item = substituteTree(spec, values, absent);
      for (const name of absent) missing.add(name);
      if (absent.size > 0) continue;
      const bare = Object.entries(item).find(([k, v]) => k.startsWith('disallow') && Array.isArray(v) && v.length === 0);
      if (bare) {
        empty.add(bare[0]);
        continue;
      }
      items.push({ section, item, n, ...(probe !== undefined && { probe }) });
    }
  }
  return { items, missing: [...missing], empty: [...empty], total };
}

// ---- name probes -------------------------------------------------------------------------

// How a name probe uses one banned name, per disallowed-calls section: the item field that lists the names, and the use. A
// section not listed here has no probe.
const PROBE_USES = {
  disallowedFunctionCalls: { field: 'function', use: (name, args) => ({ statement: `\\${name}(${args});` }) },
  disallowedMethodCalls: {
    field: 'method',
    use: (name, args) => {
      const [type, method] = name.split('::');
      return method === '__construct' ? { statement: `new \\${type}(${args});` } : { param: type, statement: `$target->${method}(${args});` };
    },
  },
  disallowedStaticCalls: { field: 'method', use: (name, args) => ({ statement: `\\${name}(${args});` }) },
  disallowedClasses: { field: 'class', use: (name, args) => ({ statement: `new \\${name}(${args});` }) },
  disallowedAttributes: { field: 'attribute', use: (name, args) => ({ attribute: `\\${name}(${args})` }) },
  disallowedSuperglobals: { field: 'superglobal', use: (name) => ({ statement: `$probe = ${name};` }) },
};

// The names an item bans. For a section without a probe, the first list that is not an allow or disallow option.
const namesOf = (section, item) => [
  (PROBE_USES[section] ? item[PROBE_USES[section].field] : Object.entries(item).find(([k, v]) => !/^(allow|disallow)/.test(k) && Array.isArray(v))?.[1]) ?? [],
].flat();

// The classes a PHP file declares, lowercased with their namespace, for the stubs' `namespace X { ... }` blocks.
export function declaredClasses(php) {
  const names = new Set();
  let namespace = '';
  for (const line of php.split('\n')) {
    const block = /^\s*namespace\s*([\w\\]*)\s*[{;]/.exec(line);
    if (block) namespace = block[1];
    const declared = /^\s*(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+(\w+)/.exec(line);
    if (declared) names.add((namespace ? `${namespace}\\${declared[1]}` : declared[1]).toLowerCase());
  }
  return names;
}

// The class a probe sits in, so the item's context bans the use: one that matches `pattern`, a `disallowInInstanceOf` value,
// each `*` replaced by `token`. A plain class context is extended when `known` holds it (a stub or an earlier probe of the run
// declares it); otherwise the probe takes that exact name and joins `known`, so two probes never declare one class. An item
// without a context bans everywhere but where it allows, and a plain class is outside every allowed place. A name without a
// namespace goes under `KanonProbe\`. Another `disallowIn*` option has no generic class.
function probeClass(item, pattern, token, known) {
  const other = Object.keys(item).find((k) => /^(disallowIn|allowExceptIn)/.test(k) && k !== 'disallowInInstanceOf');
  if (other) return { unsupported: `"${other}"` };
  const namespaced = (name) => (name.includes('\\') ? name : `KanonProbe\\${name}`);
  if (pattern === undefined) return { name: namespaced(token) };
  if (pattern.includes('*')) return { name: namespaced(pattern.replaceAll('*', token)) };
  if (known.has(pattern.toLowerCase())) return { name: namespaced(token), parent: pattern };
  if (!pattern.includes('\\')) return { unsupported: 'a class context in no namespace' };
  known.add(pattern.toLowerCase());
  return { name: pattern };
}

// The name probes of every item: `{ n, name, context?, class: { name, parent }, use }`, or `{ n, name, context?, unsupported }`
// when no generic probe exists. An item that bans several names gets one probe per name in its first `disallowInInstanceOf`
// context, and an item with several contexts one probe per later context, with its first name and that context. A single-name,
// single-context item needs no probe: the bad example proves it. A `*` in a name becomes `KanonProbe`, so a wildcard ban is
// probed on a name it matches. The item's `probe` is the argument list of every use. `stubbed` holds the classes the proof
// stubs declare, as `declaredClasses` gives them.
export function nameProbes(items, stubbed) {
  const probes = [];
  const known = new Set(stubbed);
  for (const { section, item, n, probe: args = '' } of items) {
    const names = namesOf(section, item);
    const [first, ...later] = item.disallowInInstanceOf ?? [];
    const uses = [
      ...(names.length > 1 ? names.map((listed) => ({ listed, pattern: first })) : []),
      ...later.map((context) => ({ listed: names[0], pattern: context, context })),
    ];
    for (const { listed, pattern, context } of uses) {
      const name = listed.replace(/\(\)$/, '').replaceAll('*', 'KanonProbe');
      const at = { n, name: listed, ...(context !== undefined && { context }) };
      const where = probeClass(item, pattern, `KanonProbe${probes.length + 1}`, known);
      if (!PROBE_USES[section]) probes.push({ ...at, unsupported: section });
      else if (where.unsupported) probes.push({ ...at, unsupported: where.unsupported });
      else probes.push({ ...at, class: where, use: PROBE_USES[section].use(name, args) });
    }
  }
  return probes;
}

// A probe as an example fragment for `buildExample`: its class, in the namespace of its name, with one method or one property
// that makes the use. Every name in it is fully qualified, so it needs no imports.
export function renderNameProbe({ class: { name, parent }, use }) {
  const cut = name.lastIndexOf('\\');
  const body = use.attribute
    ? [`    #[${use.attribute}]`, '    public mixed $probe;']
    : [`    public function probe(${use.param ? `\\${use.param} $target` : ''}): void`, '    {', `        ${use.statement}`, '    }'];
  return [
    `namespace ${name.slice(0, cut)};`,
    '',
    `class ${name.slice(cut + 1)}${parent ? ` extends \\${parent}` : ''}`,
    '{',
    ...body,
    '}',
  ].join('\n');
}

// How a reason names a probe: its item and name, or its item and context for a probe of a later context.
const probeLabel = (p) => (p.context === undefined ? `item ${p.n} ${p.name}` : `item ${p.n} context ${p.context}`);

// The verdict on the probes of one run: undefined when each probe trips its own item's tag, or the reason naming the silent
// probes. `report` is `parsePhpstan`'s answer for the files `src/<k>/Probe.php`, k counting the probes from 1.
export function judgeProbes(probes, report) {
  const unsupported = probes.filter((p) => p.unsupported);
  if (unsupported.length > 0) {
    return `No name probe for ${unsupported.map((p) => `${probeLabel(p)} (${p.unsupported})`).join(', ')}.`;
  }
  const hit = new Map(Object.entries(report.byFileRule ?? {}).map(([file, rules]) => [/[\\/]src[\\/](\d+)[\\/]Probe\.php$/.exec(file)?.[1], rules]));
  const silent = probes.filter((p, k) => !(hit.get(String(k + 1))?.[p.n] > 0));
  if (silent.length === 0) return undefined;
  return `The name probes of ${silent.map(probeLabel).join(', ')} report no violation.`;
}

// The neon of a set of items. Each item is `{ section, item, n, id, text }`; `message` and `errorIdentifier` are added here.
// `proof` adds what a proof run needs: the extension, the PHP version, the stubs and a temp dir.
export function renderNeon({ items, level, comment, proof }) {
  const parameters = {};
  if (proof) Object.assign(parameters, { level, phpVersion: 80500, scanFiles: proof.scanFiles, tmpDir: proof.tmpDir });
  else if (level !== undefined) parameters.level = level;
  for (const section of DISALLOWED_SECTIONS) {
    const mine = items.filter((i) => i.section === section);
    if (mine.length === 0) continue;
    parameters[section] = mine.map(({ item, n, id, text }) => ({ ...item, message: neonMessage(text), errorIdentifier: idTag(id, n) }));
  }
  const lines = [GENERATED];
  if (proof) lines.push('includes:', `    - ${proof.extension}`);
  lines.push('parameters:');
  if (comment) lines.push(`    # ${comment}`);
  lines.push(...renderTree(parameters, 4, 4), '');
  return lines.join('\n');
}

// ---- Deptrac config ----------------------------------------------------------------------

const escapeRegex = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

// A value with `*` is an fnmatch pattern over the whole class name. A plain value is a namespace, or one class: it matches
// the name and everything under it.
export const classRegex = (value) => (value.includes('*')
  ? `^${value.split('*').map(escapeRegex).join('.*')}$`
  : `^${escapeRegex(value)}(\\\\|$)`);

const classLike = (value) => ({ type: 'classLike', value: classRegex(value) });
const allowedName = (item) => `${item} (allowed)`;

// Expands a string or list that may hold whole-element {param} tokens. `missing` collects absent parameters.
function expandList(list, values, missing) {
  return substituteTree(typeof list === 'string' ? [list] : list, values, missing);
}

// The layers and forbidden dependencies of one check: `{ layers: [{ name, collectors }], edges: [[from, to]] }`, or `{ missing }`.
// The "Other than ..." layer is `proofOnly`: a proof run needs it so a good example has an allowed dependency, and a project config
// leaves it out, since two of them overlap each other and every module layer.
export function buildLayers(layersSpec, values) {
  const missing = new Set();
  const layers = [];
  const edges = [];
  if (layersSpec.per !== undefined) {
    if (values[layersSpec.per] === undefined) missing.add(layersSpec.per);
    const items = values[layersSpec.per] ?? [];
    const allow = layersSpec.allow === undefined ? [] : expandList(layersSpec.allow, values, missing);
    const shared = layersSpec.shared === undefined ? [] : expandList(layersSpec.shared, values, missing);
    if (missing.size > 0) return { missing: [...missing] };
    for (const item of items) {
      layers.push({
        name: item,
        collectors: [allow.length === 0
          ? classLike(item)
          : { type: 'bool', must: [classLike(item)], must_not: allow.map(classLike) }],
      });
    }
    for (const name of shared) layers.push({ name, collectors: [classLike(name)] });
    // An allow-listed class stays bound by its own module's rules: it sits in `<module> (allowed)`, which has its module's
    // ruleset, and every other module may depend on it.
    if (allow.length > 0) {
      for (const item of items) {
        layers.push({ name: allowedName(item), collectors: allow.map((a) => ({ type: 'bool', must: [classLike(item), classLike(a)] })) });
      }
    }
    layers.push({
      name: `Other than ${layersSpec.per}`,
      collectors: [{ type: 'bool', must: [classLike('*')], must_not: [...items, ...shared, ...allow].map(classLike) }],
      proofOnly: true,
    });
    for (const from of items) {
      for (const to of items) {
        if (from === to) continue;
        edges.push([from, to]);
        if (allow.length > 0) edges.push([allowedName(from), to]);
      }
    }
  } else {
    const side = (key) => {
      const list = expandList(layersSpec[key], values, missing);
      const whole = typeof layersSpec[key] === 'string' ? /^\{([a-z_]+)\}$/.exec(layersSpec[key]) : null;
      return { name: whole ? whole[1] : list.join(', '), collectors: list.map(classLike) };
    };
    const from = side('from');
    const to = side('to');
    if (missing.size > 0) return { missing: [...missing] };
    const other = {
      name: `Other than ${from.name} and ${to.name}`,
      collectors: [{ type: 'bool', must: [classLike('*')], must_not: [...from.collectors, ...to.collectors] }],
      proofOnly: true,
    };
    layers.push(from, to, other);
    edges.push([from.name, to.name]);
  }
  return { layers, edges };
}

// The layers of several checks merged: a layer with the collectors of an earlier one is the same layer, and a name that two
// different layers want gets a suffix. `parts` are `buildLayers` answers.
export function mergeLayers(parts) {
  const byCollectors = new Map();
  const names = new Set();
  const layers = [];
  const edges = new Map();
  for (const { layers: own, edges: ownEdges } of parts) {
    const rename = new Map();
    for (const layer of own) {
      const key = JSON.stringify(layer.collectors);
      if (!byCollectors.has(key)) {
        let name = layer.name;
        for (let n = 2; names.has(name); n += 1) name = `${layer.name} (${n})`;
        names.add(name);
        byCollectors.set(key, name);
        layers.push({ name, collectors: layer.collectors, ...(layer.proofOnly && { proofOnly: true }) });
      }
      rename.set(layer.name, byCollectors.get(key));
    }
    for (const [from, to] of ownEdges) edges.set(`${rename.get(from)}\u0000${rename.get(to)}`, [rename.get(from), rename.get(to)]);
  }
  return { layers, edges: [...edges.values()] };
}

// The YAML of merged layers. A Deptrac ruleset is an allow-list, so each layer may depend on every other layer except the
// ones a check forbids from it.
export function renderDeptrac({ layers, edges, paths }) {
  const forbidden = new Set(edges.map(([from, to]) => `${from}\u0000${to}`));
  const ruleset = Object.fromEntries(layers.map(({ name }) => [
    name,
    layers.map((l) => l.name).filter((other) => other !== name && !forbidden.has(`${name}\u0000${other}`)),
  ]));
  const tree = {
    deptrac: {
      analyser: { types: ['class', 'function', 'use'] },
      paths,
      layers: layers.map(({ name, collectors }) => ({ name, collectors })),
      ruleset,
    },
  };
  return [GENERATED, ...renderTree(tree, 0, 2), ''].join('\n');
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

function crashLine(key, { stdout, stderr }) {
  const { name } = TOOLS[key];
  const text = `${stderr}\n${stdout}`;
  if (/ETIMEDOUT/.test(text)) return `${name} timed out after ${TOOL_TIMEOUT_MS / 1000} s`;
  if (MISSING_PHP.test(text)) return `php is missing or not on PATH (${name} needs PHP 8.5 or newer)`;
  if (/ENOENT/.test(text)) {
    return `vendor/bin/${key} is missing: run "composer install --working-dir=kanon/kanon-compile"`;
  }
  const line = text.split('\n').find((l) => l.includes('❌') || /error/i.test(l));
  return line?.replace('❌', '').trim() ?? `${name} printed no report`;
}

// byRule counts violations per spec rule (the proof config tags each), byOther per entry whose good example
// tripped the rules in the cross-check.
export function parseRun({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { crashed: crashLine('phparkitect', { stdout, stderr }) };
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
// in the entry's spec: each must trip on the bad example. `tool` names the checker in a crash reason, and `vacuous` is
// the reason when the good example gives the rules nothing to judge.
export function judge({ bad, good, specRules, tool = 'PHPArkitect', vacuous = 'The good example holds no class the rules select, so passing proves nothing.' }) {
  if (!bad && !good) return { proven: false, reason: 'No examples yet.' };
  if (!bad || !good) return { proven: false, reason: `The entry has no ${bad ? 'good' : 'bad'} example.` };
  const crash = bad.crashed ?? good.crashed;
  if (crash) return { proven: false, crashed: true, reason: `${tool} could not run the rules: ${crash}` };
  const fail = (reason) => ({ proven: false, reason });
  if (!bad.parsed) return fail('The bad example does not parse as PHP.');
  if (!good.parsed) return fail('The good example does not parse as PHP.');
  if (bad.census === 0) return fail('The bad example holds no class, so the rules have nothing to trip on.');
  if (bad.violations === 0) return fail(`The bad example holds ${bad.census} class(es) and the rules report no violation.`);
  const silent = Array.from({ length: specRules ?? 0 }, (_, i) => i + 1).filter((n) => !(bad.byRule?.[n] > 0));
  if (silent.length > 0) return fail(ruleList(silent, specRules));
  if (good.violations > 0) return fail(`The good example trips the rules (${good.violations} violation(s)).`);
  if (good.probe === 0) return fail(vacuous);
  return { proven: true };
}

// rows: `{ id, status, spec, result, tool?, file? }` where result is `judge`'s answer, or undefined for an entry without a
// spec. A row of PHPStan or Deptrac names its tool after the ID, since an entry can carry several checks.
export function reconcile(rows) {
  const problems = [];
  for (const { id, status, spec, result, tool, file = SPEC_FILE } of rows) {
    const label = tool && tool !== 'phparkitect' ? `${id}: [${TOOLS[tool].name}]` : `${id}:`;
    const expected = result?.proven ? 'verified' : 'draft';
    if (status !== expected) {
      const why = result && !result.proven ? ` (${result.reason})` : '';
      problems.push(`${label} catalog status is "${status}" but the proof says "${expected}"${why}`);
    } else if (status === 'draft' && !spec.draft) {
      problems.push(`${label} draft check has no "draft" reason in ${file}`);
    }
    if (status === 'verified' && spec.draft) problems.push(`${label} verified check has a "draft" reason in ${file}`);
  }
  return problems;
}

// ---- writing statuses --------------------------------------------------------------------

// Sets the `status` of the entry's check for one tool in the catalog file's text and touches nothing else.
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

// changes: `[id, status]` for a PHPArkitect check, or `[id, status, tool key]` for another tool's.
export function writeStatuses(root, catalog, changes) {
  const byFile = new Map();
  for (const [id, status, key = 'phparkitect'] of changes) {
    const { file } = catalog[key].get(id);
    byFile.set(file, [...(byFile.get(file) ?? []), [id, status, TOOLS[key].name]]);
  }
  for (const [file, list] of byFile) {
    const target = path.join(root, file);
    writeFileSync(target, list.reduce((text, [id, status, tool]) => setCheckStatus(text, id, status, tool), readFileSync(target, 'utf8')));
  }
}

// ---- proving -----------------------------------------------------------------------------

const phparkitectBin = () => path.join(COMPILE_DIR, 'vendor', 'bin', 'phparkitect');

// A tool that runs past this is a crash that names it, not a hung proof.
export const TOOL_TIMEOUT_MS = 300_000;

export const execute = (command, args, cwd, timeout = TOOL_TIMEOUT_MS) => {
  const run = spawnSync(command, args, { encoding: 'utf8', cwd, maxBuffer: 1 << 28, timeout, killSignal: 'SIGKILL' });
  return { stdout: run.stdout ?? '', stderr: `${run.stderr ?? ''}${run.error ? run.error.message : ''}` };
};

export const runPhparkitect = (config) => execute(
  phparkitectBin(),
  ['check', `--config=${config}`, '-f', 'json', `--target-php-version=${TARGET_PHP}`],
);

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

// ---- proving PHPStan and Deptrac ---------------------------------------------------------

const STUB_DIR = path.join(COMPILE_DIR, 'stubs');
const STUB_FILES = ['symfony.php', 'doctrine.php', 'phpunit.php', 'laravel.php'].map((f) => path.join(STUB_DIR, f));
const DISALLOWED_EXTENSION = path.join(COMPILE_DIR, 'vendor', 'spaze', 'phpstan-disallowed-calls', 'extension.neon');
const binary = (name) => path.join(COMPILE_DIR, 'vendor', 'bin', name);
let stubbed;
const stubbedClasses = () => (stubbed ??= new Set(STUB_FILES.flatMap((file) => [...declaredClasses(readFileSync(file, 'utf8'))])));

// `config` is a neon file whose directory holds `src/`.
export const runPhpstan = (config) => execute(
  binary('phpstan'),
  ['analyse', '--error-format=json', '--no-progress', '--no-interaction', '--memory-limit=1G', '-c', config, path.join(path.dirname(config), 'src')],
  path.dirname(config),
);

export const runDeptrac = (config) => execute(
  binary('deptrac'),
  ['analyse', `--config-file=${config}`, '--formatter=json', '--no-progress', '--no-cache'],
  path.dirname(config),
);

// PHPStan's JSON report. Only errors whose identifier is in `counted` (a Map from identifier to the number of the spec item it
// belongs to) are violations: the framework classes a snippet uses are missing, which PHPStan reports as noise, and its exit
// code says nothing. `phpstan.parse` means the file does not parse. A general error (bad config, a crash) is not a verdict.
// `byFile` counts violations per file path, `byRule` per spec item and `byFileRule` per file and spec item.
export function parsePhpstan({ stdout, stderr }, counted) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { crashed: crashLine('phpstan', { stdout, stderr }) };
  }
  if (Array.isArray(report.errors) && report.errors.length > 0) return { crashed: String(report.errors[0]).split('\n')[0] };
  let parsed = true;
  let violations = 0;
  const byFile = {};
  const byRule = {};
  const byFileRule = {};
  for (const [file, { messages = [] }] of Object.entries(report.files ?? {})) {
    for (const { identifier } of messages) {
      if (identifier === 'phpstan.parse') parsed = false;
      else if (counted.has(identifier)) {
        const n = counted.get(identifier);
        violations += 1;
        byFile[file] = (byFile[file] ?? 0) + 1;
        byRule[n] = (byRule[n] ?? 0) + 1;
        byFileRule[file] = { ...byFileRule[file], [n]: (byFileRule[file]?.[n] ?? 0) + 1 };
      }
    }
  }
  return { parsed, violations, byFile, byRule, byFileRule };
}

// Deptrac's JSON report: violations, allowed dependencies, and violations per file path. A check counts as one rule. A syntax error is printed
// before the JSON as `Syntax Error on File ...`, and the run goes on without that file.
export function parseDeptrac({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout.slice(Math.max(0, stdout.indexOf('{'))));
  } catch {
    return { crashed: crashLine('deptrac', { stdout, stderr }) };
  }
  const summary = report.Report;
  if (!summary) return { crashed: 'Deptrac printed no report' };
  if (summary.Errors > 0) return { crashed: `Deptrac reported ${summary.Errors} error(s)` };
  const byFile = {};
  for (const [file, { violations = 0 }] of Object.entries(Array.isArray(report.files) ? {} : (report.files ?? {}))) byFile[file] = violations;
  return {
    parsed: !/Syntax Error on File/i.test(`${stdout}\n${stderr}`),
    violations: summary.Violations,
    allowed: summary.Allowed,
    byFile,
    byRule: { 1: summary.Violations },
  };
}

const classCount = (php) => (php.match(/^\s*(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+\w+/gm) ?? []).length;

// The disallowed-calls items of a check with the ID and rule text each item carries.
function itemsOf(id, entry, entrySpec, values) {
  const text = becauseText(id, entry.rule);
  const { items, missing, empty, total } = expandDisallowed(entrySpec.disallowed, values);
  return { items: items.map((i) => ({ ...i, id, text })), missing, empty, total };
}

// What a proof run of one check needs: its config text for a temp dir, how to read the tool's output, and the reason for a
// good example that reaches nothing.
const DRIVERS = {
  phpstan: {
    setup(id, entry, entrySpec) {
      const { items, total } = itemsOf(id, entry, entrySpec, entrySpec.proof_params ?? {});
      // The listed core identifiers count as one more item, after the disallowed-calls ones.
      const core = entrySpec.identifiers !== undefined;
      const counted = new Map([
        ...items.map(({ n }) => [idTag(id, n), n]),
        ...(entrySpec.identifiers ?? []).map((identifier) => [identifier, total + 1]),
      ]);
      return {
        specRules: total + (core ? 1 : 0),
        probes: nameProbes(items, stubbedClasses()),
        config: (dir) => renderNeon({
          items,
          level: entrySpec.level ?? 0,
          proof: { extension: DISALLOWED_EXTENSION, scanFiles: STUB_FILES, tmpDir: path.join(dir, 'tmp') },
        }),
        file: 'config.neon',
        parse: (output) => parsePhpstan(output, counted),
        reach: (parsed, census) => census,
        vacuous: 'The good example holds no class, so passing proves nothing.',
      };
    },
    run: (config) => runPhpstan(config),
  },
  deptrac: {
    setup(id, entry, entrySpec) {
      const built = buildLayers(entrySpec.layers, entrySpec.proof_params ?? {});
      const merged = mergeLayers([built]);
      return {
        specRules: 1,
        config: () => renderDeptrac({ ...merged, paths: ['./src'] }),
        file: 'deptrac.yaml',
        parse: (output) => parseDeptrac(output),
        reach: (parsed) => parsed.allowed,
        vacuous: 'The good example reports no allowed dependency between layers, so passing proves nothing.',
      };
    },
    run: (config) => runDeptrac(config),
  },
};

// One run of a check's config over `files` (`{ rel, text }`, written under src/). Returns the parsed report.
function runConfig(setup, files, run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-'));
  try {
    for (const { rel, text } of files) {
      mkdirSync(path.dirname(path.join(dir, 'src', rel)), { recursive: true });
      writeFileSync(path.join(dir, 'src', rel), text);
    }
    mkdirSync(path.join(dir, 'tmp'));
    writeFileSync(path.join(dir, setup.file), setup.config(dir));
    return setup.parse(run(path.join(dir, setup.file)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The same flow as `proveEntry`, for PHPStan and Deptrac: one run per example, then one run over the good examples of
// the other entries in the stack, whose violations are attributed by the src/<ID>/ folder they sit in.
export function proveToolEntry(key, { id, entry }, shared, entrySpec, run = DRIVERS[key].run, others = []) {
  const driver = DRIVERS[key];
  const setup = driver.setup(id, entry, entrySpec);
  const imports = { ...shared.imports, ...entrySpec.imports };
  const example = (fragment) => {
    const text = buildExample(fragment, imports);
    const parsed = runConfig(setup, [{ rel: 'Example.php', text }], run);
    if (parsed.crashed) return parsed;
    const census = classCount(text);
    return { ...parsed, census, probe: setup.reach(parsed, census) };
  };
  const { bad, good } = entry.examples ?? {};
  const own = judge({
    bad: bad ? example(bad) : undefined,
    good: good ? example(good) : undefined,
    specRules: setup.specRules,
    tool: TOOLS[key].name,
    vacuous: setup.vacuous,
  });
  if (!own.proven) return own;
  // One run over every name probe of the check, each in its own file under src/<k>/, before the cross-check.
  if (setup.probes?.length > 0) {
    const runnable = setup.probes.every((p) => !p.unsupported);
    const report = runnable ? runConfig(setup, setup.probes.map((p, k) => ({ rel: `${k + 1}/Probe.php`, text: buildExample(renderNameProbe(p), {}) })), run) : {};
    if (report.crashed) return { proven: false, crashed: true, reason: `${TOOLS[key].name} could not run the rules: ${report.crashed}` };
    if (report.parsed === false) return { proven: false, crashed: true, reason: `${TOOLS[key].name} could not parse a name probe of ${id}` };
    const silent = judgeProbes(setup.probes, report);
    if (silent) return { proven: false, reason: silent };
  }
  if (others.length === 0) return own;
  // A good example that holds no class is a fragment (a lone property or method): it is not analysable as a file and
  // PHPStan stops reporting on the rest of the run when one file does not parse. It is left out, as for PHPArkitect.
  const files = others.map((o) => ({ rel: `${o.id}/Example.php`, text: buildExample(o.good, o.imports) }))
    .filter(({ text }) => classCount(text) > 0);
  const cross = runConfig(setup, files, run);
  if (cross.crashed) return { proven: false, crashed: true, reason: `${TOOLS[key].name} could not run the rules: ${cross.crashed}` };
  // A file that does not parse was not analysed, and PHPStan then drops the others too: no verdict, never "no conflict".
  if (cross.parsed === false) {
    return { proven: false, crashed: true, reason: `${TOOLS[key].name} could not parse a good example of the other checks, so it analysed none of them` };
  }
  const conflicts = [...new Set(Object.entries(cross.byFile).filter(([, n]) => n > 0)
    .map(([file]) => /[\\/]src[\\/]([^\\/]+)[\\/]Example\.php$/.exec(file)?.[1]).filter(Boolean))].sort();
  if (conflicts.length > 0) return { proven: false, conflicts, reason: `The rules trip on the good example of ${conflicts.join(', ')}.` };
  return own;
}

// The good examples of every other entry that shares a stack with this one. An example that declares no
// namespace is skipped: the proof run would put it in the global namespace, outside every module. `specs` holds the three
// spec files: an example may use the imports any of them declares for its entry.
export function othersOf({ id, entry }, catalog, specs) {
  const stacks = stacksOf(entry.scope);
  const importsOf = (oid) => Object.assign({}, specs.phparkitect.imports, ...Object.values(specs).map((s) => s.entries?.[oid]?.imports));
  return catalog.all
    .filter((o) => o.id !== id && typeof o.entry.examples?.good === 'string' && /^namespace\s/m.test(o.entry.examples.good))
    .filter((o) => stacksOf(o.entry.scope).some((stack) => stacks.includes(stack)))
    .map((o) => ({ id: o.id, good: o.entry.examples.good, imports: importsOf(o.id) }));
}

// Whether an entry's spec holds something to run, per tool. An entry with only a `draft` reason runs nothing.
const hasProof = {
  phparkitect: (spec) => spec.rules?.length > 0,
  phpstan: (spec) => spec.disallowed !== undefined || spec.identifiers !== undefined,
  deptrac: (spec) => spec.layers !== undefined,
};

const missingBinary = (key) => `vendor/bin/${key} is missing: run "composer install --working-dir=kanon/kanon-compile" (needs PHP 8.5+ and Composer)`;

// `run` is the PHPArkitect runner; `runners` may replace the PHPStan and Deptrac ones (`{ phpstan, deptrac }`).
export function prove(root, { write }, run = runPhparkitect, runners = {}) {
  const catalog = loadCatalog(root);
  const specs = { phparkitect: loadSpec(root), phpstan: loadToolSpec(root, 'phpstan'), deptrac: loadToolSpec(root, 'deptrac') };
  const problems = checkAll(root, catalog);
  if (problems.length > 0) return { lines: problems, code: 1 };
  const runs = { phparkitect: run, phpstan: runners.phpstan, deptrac: runners.deptrac };
  const absent = Object.keys(TOOLS)
    .filter((key) => (key === 'phparkitect' || catalog[key].size > 0) && runs[key] === (key === 'phparkitect' ? runPhparkitect : undefined))
    .filter((key) => !existsSync(binary(key)));
  if (absent.length > 0) return { lines: absent.map(missingBinary), code: 1 };
  const rows = [];
  for (const key of Object.keys(TOOLS)) {
    for (const item of catalog[key].values()) {
      const entrySpec = specs[key].entries[item.id];
      let result;
      if (hasProof[key](entrySpec)) {
        result = key === 'phparkitect'
          ? proveEntry(item, specs.phparkitect, entrySpec, run, othersOf(item, catalog, specs))
          : proveToolEntry(key, item, specs.phparkitect, entrySpec, runs[key], othersOf(item, catalog, specs));
      }
      rows.push({ tool: key, id: item.id, status: item.check.status, spec: entrySpec, result, file: TOOLS[key].file });
    }
  }
  const crashLines = [];
  for (const key of Object.keys(TOOLS)) {
    const crashed = rows.filter((r) => r.tool === key && r.result?.crashed);
    if (crashed.length === 0) continue;
    const reasons = new Set(crashed.map((r) => r.result.reason));
    crashLines.push(...(reasons.size === 1 && crashed.length > 1
      ? [`${crashed[0].result.reason} (${crashed.length} checks affected)`]
      : crashed.map((r) => `${r.id}: ${r.result.reason}`)));
    crashLines.push(write ? `${TOOLS[key].name} crashed: nothing written.` : `${TOOLS[key].name} crashed: no result to judge.`);
  }
  if (crashLines.length > 0) return { lines: crashLines, code: 1 };
  const mismatches = reconcile(rows);
  if (!write) {
    if (mismatches.length > 0) return { lines: mismatches, code: 1 };
    const lines = [];
    for (const key of Object.keys(TOOLS)) {
      const mine = rows.filter((r) => r.tool === key);
      if (mine.length === 0) continue;
      const proven = mine.filter((r) => r.status === 'verified').length;
      lines.push(key === 'phparkitect'
        ? `prove ok: ${proven} verified, ${mine.length - proven} draft of ${mine.length} PHPArkitect checks`
        : `prove ok: ${TOOLS[key].name} ${proven} verified, ${mine.length - proven} draft of ${mine.length}`);
    }
    return { lines, code: 0 };
  }
  const label = (r) => (r.tool === 'phparkitect' ? r.id : `${r.id} (${TOOLS[r.tool].name})`);
  const changed = rows
    .map((r) => ({ r, status: r.result?.proven ? 'verified' : 'draft' }))
    .filter(({ r, status }) => status !== r.status);
  writeStatuses(root, catalog, changed.map(({ r, status }) => [r.id, status, r.tool]));
  const lines = changed.map(({ r, status }) => `${label(r)}: status set to ${status}`);
  for (const r of rows) {
    if (!r.result?.proven) lines.push(`${label(r)}: draft reason: ${r.result?.reason ?? r.spec.draft}`);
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

// ---- phpstan and deptrac commands --------------------------------------------------------

const DEPTRAC_PATHS = { laravel: ['./app'], symfony: ['./src'] };

// The active entries of the stack whose check of `key` is verified and has a spec to emit.
function emittable(key, catalog, spec, stack) {
  return [...catalog[key].keys()].sort()
    .map((id) => ({ ...catalog[key].get(id), spec: spec.entries[id] }))
    .filter(({ entry, check, spec: s }) => STACKS[stack].includes(entry.scope) && entry.status === 'active' && check.status === 'verified' && s && hasProof[key](s));
}

// The neon of the verified PHPStan checks. An item identical to one already emitted is dropped, and its rule text joins the
// message of the one that stays. The level is the highest any emitted check needs.
export function compilePhpstan(root, params, stack) {
  const catalog = loadCatalog(root);
  const spec = loadToolSpec(root, 'phpstan');
  const emitted = new Map();
  const skipped = [];
  const compiled = new Set();
  const core = [];
  for (const { id, entry, spec: entrySpec } of emittable('phpstan', catalog, spec, stack)) {
    const { items, missing, empty } = itemsOf(id, entry, entrySpec, params);
    for (const name of missing) skipped.push(`${id}: skipped, no value for parameter "${name}"`);
    for (const key of empty) skipped.push(`${id}: skipped, "${key}" has no values`);
    for (const item of items) {
      compiled.add(id);
      const key = JSON.stringify([item.section, item.item]);
      const first = emitted.get(key);
      if (first) first.text = `${first.text} ${item.text}`;
      else emitted.set(key, item);
    }
    if (entrySpec.level !== undefined) {
      compiled.add(id);
      core.push({ id, level: entrySpec.level, identifiers: entrySpec.identifiers });
    }
  }
  const level = core.length > 0 ? Math.max(...core.map((c) => c.level)) : undefined;
  const comment = core.length > 0
    ? `level ${level}: ${core.map((c) => `${c.id} reports ${c.identifiers.join(', ')}`).join('; ')}`
    : undefined;
  return {
    text: renderNeon({ items: [...emitted.values()], level, comment }),
    skipped,
    items: emitted.size + core.length,
    checks: compiled.size,
  };
}

// The Deptrac YAML of the verified Deptrac checks: their layers merged, and a ruleset that forbids only what a check forbids.
export function compileDeptrac(root, params, stack) {
  const catalog = loadCatalog(root);
  const spec = loadToolSpec(root, 'deptrac');
  const parts = [];
  const skipped = [];
  const compiled = new Set();
  for (const { id, spec: entrySpec } of emittable('deptrac', catalog, spec, stack)) {
    const built = buildLayers(entrySpec.layers, params);
    for (const name of built.missing ?? []) skipped.push(`${id}: skipped, no value for parameter "${name}"`);
    if (built.missing) continue;
    parts.push(built);
    compiled.add(id);
  }
  const merged = mergeLayers(parts);
  const layers = merged.layers.filter((l) => !l.proofOnly);
  return { text: renderDeptrac({ layers, edges: merged.edges, paths: DEPTRAC_PATHS[stack] }), skipped, items: layers.length, checks: compiled.size };
}

// phparkitect, phpstan and deptrac: read the params, compile, write the file.
function compileCommand(root, options) {
  const params = readJson(path.resolve(options.params));
  const problems = Object.entries(params)
    .filter(([, v]) => !Array.isArray(v) || v.some((x) => typeof x !== 'string'))
    .map(([name]) => `params: "${name}" must be a list of strings`);
  if (problems.length > 0) return { lines: problems, code: 1 };
  const { text, php, skipped, items, rules, checks } = { phparkitect: compileProject, phpstan: compilePhpstan, deptrac: compileDeptrac }[options.command](root, params, options.stack);
  // Deptrac rejects a config with no layers, so an empty one is not written.
  if (options.command === 'deptrac' && checks === 0) return { lines: [...skipped, 'no Deptrac check compiled: nothing written'], code: 1 };
  writeFileSync(path.resolve(options.out), text ?? php);
  const unit = options.command === 'phparkitect' ? 'rule(s)' : 'item(s)';
  return { lines: [...skipped, `wrote ${options.out}: ${items ?? rules} ${unit} from ${checks} check(s)`], code: 0 };
}

// ---- cli ---------------------------------------------------------------------------------

const USAGE = [
  'usage: compile.mjs check [--root <dir>]',
  '       compile.mjs prove [--write] [--root <dir>]',
  '       compile.mjs phparkitect --stack laravel|symfony --params <json> --out <php> [--root <dir>]',
  '       compile.mjs phpstan --stack laravel|symfony --params <json> --out <neon> [--root <dir>]',
  '       compile.mjs deptrac --stack laravel|symfony --params <json> --out <yaml> [--root <dir>]',
].join('\n');

const COMPILE_COMMANDS = ['phparkitect', 'phpstan', 'deptrac'];
const FLAGS = { check: [], prove: ['--write'] };

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const compiles = COMPILE_COMMANDS.includes(command);
  const flags = compiles ? [] : (Object.hasOwn(FLAGS, command) ? FLAGS[command] : undefined);
  const valued = compiles ? ['--root', '--params', '--out', '--stack'] : ['--root'];
  if (!flags) return {};
  const options = { root: path.resolve(COMPILE_DIR, '..', '..'), command };
  for (let i = 0; i < rest.length; i += 1) {
    if (flags.includes(rest[i])) options[rest[i].slice(2)] = true;
    else if (valued.includes(rest[i]) && rest[i + 1] !== undefined) options[rest[i].slice(2)] = rest[(i += 1)];
    else return {};
  }
  if (compiles && (!options.params || !options.out || !Object.hasOwn(STACKS, options.stack))) return {};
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
        const problems = checkAll(options.root);
        return { lines: problems.length > 0 ? problems : Object.values(TOOLS).map((tool) => `${tool.file} ok`), code: problems.length > 0 ? 1 : 0 };
      },
      prove: () => prove(options.root, options),
    }[command]?.() ?? compileCommand(options.root, options);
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
