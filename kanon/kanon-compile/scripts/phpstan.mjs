// The PHPStan target of kanon-compile: a check's spec becomes spaze/phpstan-disallowed-calls items, a core level, or
// services of the rule classes in rules/phpstan-rules.php.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  COMPILE_DIR, TOOL_TIMEOUT_MS, becauseText, buildExample, checkToolEntries, crashText, hasClass, inStack, isPlainObject, isStringList,
  phpParses, tokenProblems, tokensIn, toolOutput,
} from './shared.mjs';

export const phpstanBin = () => path.join(COMPILE_DIR, 'vendor', 'bin', 'phpstan');
const EXTENSION = () => path.join(COMPILE_DIR, 'vendor', 'spaze', 'phpstan-disallowed-calls', 'extension.neon');
const STUBS_DIR = path.join(COMPILE_DIR, 'stubs');
const TARGET_PHP_ID = 80500;
// The hand-written rule classes. A compiled neon with one of them includes a copy of this file, a proof the file itself.
export const RULES_FILE = path.join(COMPILE_DIR, 'rules', 'phpstan-rules.php');

// The disallowed-calls sections of spaze/phpstan-disallowed-calls 4.15, and the keys that name the banned thing.
export const SECTIONS = {
  disallowedFunctionCalls: ['function', 'method'],
  disallowedMethodCalls: ['method', 'function'],
  disallowedStaticCalls: ['method', 'function'],
  disallowedNamespaces: ['namespace', 'class'],
  disallowedClasses: ['class', 'namespace'],
  disallowedConstants: ['constant'],
  disallowedSuperglobals: ['superglobal'],
  disallowedAttributes: ['attribute'],
  disallowedControlStructures: ['controlStructure', 'structure', 'keyword'],
  disallowedEnums: ['enum'],
  disallowedKeywords: ['controlStructure', 'structure', 'keyword'],
  disallowedProperties: ['property'],
};

// The keys the extension accepts in an item of each section. They are stated here and not read from the installed
// extension.neon because `check` runs without PHP or vendor/; a test holds them equal to its parametersSchema.
const SHARED_KEYS = [
  'message', 'errorIdentifier', 'errorTip', 'allowIn', 'allowExceptIn', 'disallowIn', 'allowInInstanceOf', 'allowExceptInInstanceOf', 'disallowInInstanceOf',
  'allowInClassWithAttributes', 'allowExceptInClassWithAttributes', 'disallowInClassWithAttributes',
  'allowInFunctionsWithAttributes', 'allowInMethodsWithAttributes', 'allowExceptInFunctionsWithAttributes', 'allowExceptInMethodsWithAttributes',
  'disallowInFunctionsWithAttributes', 'disallowInMethodsWithAttributes',
  'allowInClassWithMethodAttributes', 'allowExceptInClassWithMethodAttributes', 'disallowInClassWithMethodAttributes',
];
const IN_FUNCTION_KEYS = ['allowInFunctions', 'allowInMethods', 'allowExceptInFunctions', 'allowExceptInMethods', 'disallowInFunctions', 'disallowInMethods'];
const TYPE_KEYS = [
  'exclude', 'excludeWithAttribute', 'allowInUse', 'allowInParamTypes', 'allowExceptInParamTypes', 'disallowInParamTypes',
  'allowInReturnType', 'allowExceptInReturnType', 'disallowInReturnType',
];
const PARAM_KEYS = [
  'allowParamsInAllowed', 'allowParamsInAllowedAnyValue', 'allowParamFlagsInAllowed', 'allowParamsAnywhere', 'allowParamsAnywhereAnyValue', 'allowParamFlagsAnywhere',
  'allowExceptParamsInAllowed', 'allowExceptParamFlagsInAllowed', 'disallowParamFlagsInAllowed', 'disallowParamsInAllowed',
  'allowExceptParamsAnywhere', 'disallowParamsAnywhere', 'allowExceptParams', 'disallowParams', 'allowExceptParamsAnyValue', 'disallowParamsAnyValue',
  'allowExceptParamFlags', 'disallowParamFlags', 'allowExceptCaseInsensitiveParams', 'disallowCaseInsensitiveParams',
];
const OTHER_KEYS = {
  disallowedNamespaces: TYPE_KEYS,
  disallowedClasses: TYPE_KEYS,
  disallowedMethodCalls: ['exclude', 'definedIn', ...IN_FUNCTION_KEYS, ...PARAM_KEYS],
  disallowedStaticCalls: ['exclude', 'definedIn', ...IN_FUNCTION_KEYS, ...PARAM_KEYS],
  disallowedFunctionCalls: ['exclude', 'definedIn', ...IN_FUNCTION_KEYS, ...PARAM_KEYS],
  disallowedConstants: ['class', ...IN_FUNCTION_KEYS],
  disallowedEnums: ['case', ...IN_FUNCTION_KEYS],
  disallowedAttributes: ['exclude', ...IN_FUNCTION_KEYS, ...PARAM_KEYS],
  disallowedSuperglobals: IN_FUNCTION_KEYS,
  disallowedControlStructures: IN_FUNCTION_KEYS,
  disallowedKeywords: IN_FUNCTION_KEYS,
  disallowedProperties: IN_FUNCTION_KEYS,
};
export const STAN_KEYS = Object.fromEntries(Object.entries(SECTIONS).map(([section, names]) => [section, new Set([...names, ...SHARED_KEYS, ...OTHER_KEYS[section]])]));

// The rule classes of RULES_FILE and the arguments a spec gives each, as `[type, required]`. `list` is a list with one
// element, a class name pattern or a {param}: an item names one thing, so the bad example shows that it is found. They are
// stated here because `check` runs without PHP; a test holds them equal to the constructors.
const text = ['string', true];
export const RULE_ARGUMENTS = {
  ForbiddenPropertyRule: { class: text, property: text, promotedOnly: ['boolean', false] },
  ForbiddenTraitRule: {},
  EnumRule: { demand: text },
  OwnMethodRule: { class: text, method: text },
  ForbiddenStaticMethodRule: { method: text },
  ConstructorOnlyRule: { classes: ['list', true], unlessAttribute: ['string', false], unlessRequiredBy: ['string', false] },
  ParameterTypeRule: { classes: ['list', true], method: text, type: text, unlessAttribute: ['string', false], butNotAttribute: ['string', false] },
  ArrayReturnRule: { classes: ['list', true] },
  HandlerMethodsRule: { attribute: text, exceptBus: text, unlessRequiredBy: ['string', false] },
  HandlerReturnRule: { attribute: text, bus: text, returns: text, unlessImplements: ['string', false] },
  RouteNameRule: { attribute: text, demand: text },
  EmptyMethodRule: { class: text, method: text, commentCounts: ['boolean', false] },
  RelationReturnTypeRule: { class: text, relation: text },
  ValidatedIntoWriteRule: { method: text },
  MiddlewareLiteralRule: { prefix: text },
  DefaultPropertyRule: { class: text, property: text, method: text, vendorNamespace: text },
  ObserverSaveRule: { classes: ['list', true], model: text },
  ModelEventSaveRule: { class: text },
  FlushInCallbackRule: { demand: text },
};
// The section name expandStanEntry gives an item of an entry's `rules`.
const RULES = 'rules';

// Per-item error tag: `kanon.<ID without the hyphen>.<n>`. PHPStan identifiers refuse a hyphen.
export const stanTag = (id, n) => `kanon.${id.replace(/-/g, '')}.${n}`;

const nameKeyOf = (section, item) => SECTIONS[section].find((key) => item[key] !== undefined);

// ---- spec check --------------------------------------------------------------------------

function checkItem(id, label, section, item, declared, used) {
  if (!isPlainObject(item)) return [`${id}: ${label} must be an object`];
  const problems = [];
  const key = nameKeyOf(section, item);
  const keys = SECTIONS[section].filter((k) => item[k] !== undefined);
  if (keys.length > 1) problems.push(`${id}: ${label} must set only one of ${keys.map((k) => `"${k}"`).join(', ')}, the extension reads one`);
  if (!key) problems.push(`${id}: ${label} needs one of ${SECTIONS[section].map((k) => `"${k}"`).join(', ')}`);
  else if (typeof item[key] !== 'string' && !isStringList(item[key])) problems.push(`${id}: ${label} "${key}" must be a string or a list of strings`);
  // A key that narrows where the ban applies must be one prove writes a probe for, or it is compiled and never tried.
  for (const k of Object.keys(item)) {
    if (k !== 'probe' && !STAN_KEYS[section].has(k)) problems.push(`${id}: ${label} "${k}" is not a key the extension knows in this section`);
    else if (k === 'definedIn') problems.push(`${id}: ${label} "${k}" is not supported, prove has no probe for it: name what it bans in "${key ?? SECTIONS[section][0]}"`);
    else if (/^(disallowIn|allowExceptIn)/.test(k) && !CONTEXT_KEYS.includes(k)) problems.push(`${id}: ${label} "${k}" is not supported, prove has no probe for it: use "${CONTEXT_KEYS[0]}"`);
  }
  for (const forbidden of ['message', 'errorIdentifier']) {
    if (item[forbidden] !== undefined) problems.push(`${id}: ${label} must not set "${forbidden}", the emitter does`);
  }
  if (item.probe !== undefined && !isStringList(item.probe)) problems.push(`${id}: ${label} "probe" must be a list of PHP argument texts`);
  else if (item.probe !== undefined) {
    // A probe is written as it is, so a {param} token would reach PHP. The arguments must also parse as a call.
    for (const token of tokensIn(item.probe)) problems.push(`${id}: ${label} "probe" must not hold {${token}}, a probe is written as it is`);
    if (!phpParses(`<?php\nkanon_probe(${item.probe.join(', ')});\n`)) problems.push(`${id}: ${label} "probe" is not valid PHP argument text: ${item.probe.join(', ')}`);
  }
  const { probe, ...emitted } = item;
  problems.push(...tokenProblems(`${id}: ${label}`, emitted, declared, used));
  return problems;
}

function checkRule(id, label, item, declared, used) {
  if (!isPlainObject(item)) return [`${id}: ${label} must be an object`];
  const { rule, ...given } = item;
  if (!Object.hasOwn(RULE_ARGUMENTS, rule)) return [`${id}: ${label} names the unknown rule class "${rule}"`];
  const known = RULE_ARGUMENTS[rule];
  const fits = {
    string: (value) => typeof value === 'string' && value !== '',
    boolean: (value) => typeof value === 'boolean',
    list: (value) => isStringList(value) && value.length === 1,
  };
  const problems = [];
  for (const [name, value] of Object.entries(given)) {
    if (!Object.hasOwn(known, name)) problems.push(`${id}: ${label} "${name}" is not an argument of ${rule}`);
    else if (!fits[known[name][0]](value)) problems.push(`${id}: ${label} "${name}" must be ${{ string: 'a string', boolean: 'true or false', list: 'a list of one string' }[known[name][0]]}`);
  }
  for (const [name, [, required]] of Object.entries(known)) {
    if (required && given[name] === undefined) problems.push(`${id}: ${label} needs "${name}"`);
  }
  // A {param} is a list, so it can only stand in a list argument.
  for (const [name, value] of Object.entries(given)) {
    if (typeof value === 'string' && tokensIn(value).length > 0) problems.push(`${id}: ${label} "${name}" must not hold a {param}, only a list argument takes one`);
  }
  problems.push(...tokenProblems(`${id}: ${label}`, Object.fromEntries(Object.entries(given).filter(([, value]) => Array.isArray(value))), declared, used));
  return problems;
}

export function checkStanSpec(stanSpec, shared, catalog, specFile) {
  const declared = shared.params ?? {};
  return checkToolEntries({
    tool: 'PHPStan',
    specFile,
    entries: stanSpec.entries ?? {},
    tools: catalog.byTool.PHPStan,
    ids: catalog.ids,
    duplicates: catalog.dupesByTool.PHPStan,
    declared,
    validate: (id, value) => {
      const problems = [];
      const used = new Set();
      const hasBan = value.disallowed !== undefined;
      const hasCore = value.level !== undefined || value.identifiers !== undefined;
      const hasRules = value.rules !== undefined;
      if (hasBan && hasCore) problems.push(`${id}: "disallowed" and "level" with "identifiers" are two kinds of check, use one`);
      if (hasRules && (hasBan || hasCore)) problems.push(`${id}: "rules" is a kind of check of its own, use it without "disallowed", "level" and "identifiers"`);
      if (hasRules) {
        if (!Array.isArray(value.rules) || value.rules.length === 0) problems.push(`${id}: "rules" must be a non-empty list`);
        else value.rules.forEach((item, i) => problems.push(...checkRule(id, `rules item ${i + 1}`, item, declared, used)));
      }
      if (hasBan) {
        if (!isPlainObject(value.disallowed) || Object.keys(value.disallowed).length === 0) {
          problems.push(`${id}: "disallowed" must be an object of sections`);
        } else {
          for (const [section, list] of Object.entries(value.disallowed)) {
            if (!(section in SECTIONS)) problems.push(`${id}: unknown disallowed-calls section "${section}"`);
            else if (!Array.isArray(list) || list.length === 0) problems.push(`${id}: ${section} must be a non-empty list`);
            else list.forEach((item, i) => problems.push(...checkItem(id, `${section} item ${i + 1}`, section, item, declared, used)));
          }
        }
      }
      if (hasCore) {
        if (!Number.isInteger(value.level) || value.level < 0 || value.level > 10) problems.push(`${id}: "level" must be an integer from 0 to 10`);
        if (!isStringList(value.identifiers)) problems.push(`${id}: "identifiers" must be a non-empty list of PHPStan identifiers`);
      }
      return { problems, used, hasSpec: hasBan || hasCore || hasRules };
    },
  });
}

// ---- items -------------------------------------------------------------------------------

const substituteItem = (value, values) => {
  if (Array.isArray(value)) return value.flatMap((el) => {
    const whole = typeof el === 'string' ? /^\{([a-z_]+)\}$/.exec(el) : null;
    if (whole && values[whole[1]] !== undefined) return values[whole[1]];
    return [substituteItem(el, values)];
  });
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substituteItem(v, values)]));
  return value;
};

// The items of an entry's `disallowed` or `rules` spec, numbered across its sections in the order written, with the
// parameters filled in. An item whose parameter has no value is skipped, and the name is in `missing`.
export function expandStanEntry(entrySpec, values) {
  const items = [];
  const missing = new Set();
  let n = 0;
  for (const [section, list] of Object.entries(entrySpec.rules ? { [RULES]: entrySpec.rules } : entrySpec.disallowed ?? {})) {
    for (const item of list) {
      n += 1;
      const absent = tokensIn(item).filter((name) => values[name] === undefined);
      for (const name of absent) missing.add(name);
      if (absent.length === 0) items.push({ n, section, item: substituteItem(item, values) });
    }
  }
  return { items, missing: [...missing], total: n };
}

// What PHPStan sees: the item without the probe arguments, plus its tag and message.
export const emittedItem = ({ item }, tag, message) => {
  const { probe, ...rest } = item;
  return { ...rest, message, errorIdentifier: tag };
};

// ---- neon --------------------------------------------------------------------------------

const scalar = (v) => (typeof v === 'string' ? `'${v.replace(/'/g, "''").replace(/%/g, '%%')}'` : String(v));
const isScalar = (v) => !Array.isArray(v) && !isPlainObject(v);

function neonLines(value, pad) {
  if (Array.isArray(value)) {
    return value.flatMap((el) => (isScalar(el) ? [`${pad}- ${scalar(el)}`] : [`${pad}-`, ...neonLines(el, `${pad}    `)]));
  }
  return Object.entries(value).flatMap(([k, v]) => {
    if (isScalar(v)) return [`${pad}${k}: ${scalar(v)}`];
    if (Array.isArray(v) && v.length === 0) return [`${pad}${k}: []`];
    return [`${pad}${k}:`, ...neonLines(v, `${pad}    `)];
  });
}

// sections: `[{ section, ids, item }]` in order, item already carrying message and errorIdentifier.
function renderParameters(sections, { level, extra = {} }) {
  const lines = ['parameters:'];
  if (level !== undefined) lines.push(`    level: ${level}`);
  lines.push(...neonLines(extra, '    '));
  const bySection = new Map();
  for (const entry of sections.filter(({ section }) => section !== RULES)) bySection.set(entry.section, [...(bySection.get(entry.section) ?? []), entry]);
  for (const [section, entries] of bySection) {
    lines.push(`    ${section}:`);
    for (const { ids, item } of entries) {
      lines.push(`        # ${ids.join(', ')}`, '        -', ...neonLines(item, '            '));
    }
  }
  return lines;
}

// The rule classes as PHPStan services, or nothing. neon reads `services` next to `parameters`.
function renderServices(sections) {
  const rules = sections.filter(({ section }) => section === RULES);
  if (rules.length === 0) return [];
  return ['services:', ...rules.flatMap(({ ids, item: { rule, message, errorIdentifier, ...args } }) => [
    `    # ${ids.join(', ')}`,
    '    -',
    ...neonLines({ class: `Kanon\\PHPStan\\${rule}`, arguments: { identifier: errorIdentifier, message, ...args }, tags: ['phpstan.rules.rule'] }, '        '),
  ])];
}

// The core checks that need a level, as one sentence.
export const levelNote = (cores) => {
  const level = Math.max(...cores.map((c) => c.level));
  return `${cores.map((c) => c.id).join(', ')} need PHPStan level ${level} or higher.`;
};

// The project config: every compiled item under its comment. It sets no level, which belongs to the project's own
// phpstan.neon: an include after it would otherwise change the level the project chose.
export function renderNeon({ groups, level, rulesFile }) {
  const services = renderServices(groups.sections);
  return [
    '# Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.',
    '# Include it from phpstan.neon, after vendor/spaze/phpstan-disallowed-calls/extension.neon.',
    ...(level === undefined ? [] : [`# ${levelNote(groups.cores)} Set the level in your phpstan.neon.`]),
    ...(groups.cores ?? []).map((c) => `# ${c.id}: level ${c.level}, identifiers ${c.identifiers.join(', ')}`),
    ...(services.length > 0 ? ['# The included file holds the rule classes of the services below. It is generated with this one.', 'includes:', `    - ${scalar(rulesFile)}`] : []),
    ...renderParameters(groups.sections, {}),
    ...services,
    '',
  ].join('\n');
}

// The config of one proof run: the extension, the stubs, the entry's items with their tags.
export function renderStanProofConfig({ sections, level, tmpDir, stubs }) {
  return [
    'includes:',
    `    - ${scalar(EXTENSION())}`,
    ...(sections.some(({ section }) => section === RULES) ? [`    - ${scalar(RULES_FILE)}`] : []),
    ...renderParameters(sections, {
      level: level ?? 0,
      extra: { phpVersion: TARGET_PHP_ID, tmpDir, ...(stubs.length > 0 ? { scanFiles: stubs } : {}) },
    }),
    ...renderServices(sections),
    '',
  ].join('\n');
}

// ---- running and judging -----------------------------------------------------------------

const stubFiles = () => readdirSync(STUBS_DIR).filter((f) => f.endsWith('.php')).sort().map((f) => path.join(STUBS_DIR, f));
const safeStubFiles = () => {
  try {
    return stubFiles();
  } catch {
    return [];
  }
};

export function runPhpstan(config, files, spawn = spawnSync) {
  const run = spawn(
    phpstanBin(),
    ['analyse', `--configuration=${config}`, '--error-format=json', '--no-progress', '--no-interaction', '--memory-limit=1G', ...files],
    { encoding: 'utf8', cwd: path.dirname(config), timeout: TOOL_TIMEOUT_MS },
  );
  return toolOutput(run);
}

// A PHPStan JSON report: the identifiers of each file's errors. Only identifiers matter, the rest is framework noise.
export function parseStan({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { crashed: crashText('PHPStan', 'phpstan', { stdout, stderr }) };
  }
  const general = Array.isArray(report.errors) ? report.errors : [];
  if (general.length > 0) return { crashed: String(general[0]).trim() };
  const files = {};
  for (const [file, { messages = [] }] of Object.entries(report.files ?? {})) {
    files[file] = messages.map((m) => m.identifier).filter((id) => typeof id === 'string');
  }
  return { files };
}

// One file of a parsed report: did it parse, and which identifiers did it raise.
export function resultFor(parsed, file) {
  if (parsed.crashed) return { crashed: parsed.crashed };
  const identifiers = parsed.files[file] ?? [];
  if (identifiers.includes('phpstan.internal')) return { crashed: `PHPStan hit an internal error on ${path.basename(file)}` };
  return { parsed: !identifiers.includes('phpstan.parse'), identifiers };
}

const tallyOf = (units, identifiers) => units.map((unit) => identifiers.filter(unit.match).length);

const unitList = (numbers) => (numbers.length === 1 ? `Item ${numbers[0]}` : `Items ${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`);

// bad and good: resultFor answers, or undefined for a missing example. units: what must trip, `{ label, match(identifier) }`.
export function judgeStan({ bad, good, units, goodHasClass }) {
  if (!bad && !good) return { proven: false, reason: 'No examples yet.' };
  if (!bad || !good) return { proven: false, reason: `The entry has no ${bad ? 'good' : 'bad'} example.` };
  const crash = bad.crashed ?? good.crashed;
  if (crash) return { proven: false, crashed: true, reason: `PHPStan could not run the check: ${crash}` };
  const fail = (reason) => ({ proven: false, reason });
  if (!bad.parsed) return fail('The bad example does not parse as PHP.');
  if (!good.parsed) return fail('The good example does not parse as PHP.');
  const tally = tallyOf(units, bad.identifiers);
  const silent = units.map((u, i) => [u, i]).filter(([, i]) => tally[i] === 0);
  if (silent.length === units.length) return fail('The bad example trips nothing.');
  if (silent.length > 0) {
    return fail(`${unitList(silent.map(([, i]) => i + 1))} of ${units.length} report${silent.length === 1 ? 's' : ''} nothing on the bad example${silent.some(([u]) => u.detail) ? ` (${silent.map(([u]) => u.detail).filter(Boolean).join('; ')})` : ''}.`);
  }
  const hits = tallyOf(units, good.identifiers).reduce((a, b) => a + b, 0);
  if (hits > 0) return fail(`The good example trips the check (${hits} finding(s)).`);
  if (!goodHasClass) return fail('The good example holds no class, so passing proves nothing.');
  return { proven: true };
}

// The units of an entry: one per disallowed-calls item, or one for a core check's identifiers.
export function unitsOf(id, entrySpec, items) {
  if (entrySpec.identifiers) return [{ label: 'identifiers', match: (identifier) => entrySpec.identifiers.includes(identifier) }];
  return items.map(({ n }) => ({ label: `item ${n}`, match: (identifier) => identifier === stanTag(id, n) }));
}

const proofSections = (id, entry, items) => items.map((it) => ({
  section: it.section,
  ids: [id],
  item: emittedItem(it, stanTag(id, it.n), becauseText(id, entry.rule)),
}));

function stanDir(files, config, run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-phpstan-'));
  try {
    const written = files.map(([name, code]) => {
      const target = path.join(dir, 'src', name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, code);
      return target;
    });
    const configPath = path.join(dir, 'phpstan.neon');
    writeFileSync(configPath, config());
    const parsed = parseStan(run(configPath, written));
    return { parsed, written, dir };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- probes ------------------------------------------------------------------------------
//
// An item that bans several names, or several classes, must trip for each of them. The bad example shows one, so
// `prove` writes a probe class per name (in the item's first context) and per later context (with the first name), runs
// them all with the check's own config, and each must raise the item's tag.

const stubbedTypes = () => {
  const found = new Map();
  for (const file of safeStubFiles()) {
    let namespace = '';
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const ns = /^namespace\s+([\w\\]+)/.exec(line);
      if (ns) namespace = ns[1];
      else if (/^namespace\s*\{/.test(line)) namespace = '';
      const type = /^\s*(?:abstract\s+|final\s+|readonly\s+)*(class|interface|enum|trait)\s+(\w+)/.exec(line);
      if (type) found.set(namespace ? `${namespace}\\${type[2]}` : type[2], type[1]);
    }
  }
  return found;
};

const CONTEXT_KEYS = ['disallowInInstanceOf', 'allowExceptInInstanceOf'];
const asList = (value) => (Array.isArray(value) ? value : [value]);
const bare = (name) => name.replace(/^\\/, '');

// The statement a probe runs, for one banned name, or undefined when kanon-compile cannot write one for the section.
function probeStatement(section, name, args) {
  const wild = (text) => bare(text).replace(/\*/g, 'KanonProbe');
  if (section === 'disallowedFunctionCalls') return { body: `\\${wild(name.replace(/\(\)$/, ''))}(${args});` };
  if (section === 'disallowedMethodCalls' || section === 'disallowedStaticCalls') {
    const [cls, method] = name.replace(/\(\)$/, '').split('::');
    if (method === undefined) return section === 'disallowedMethodCalls' ? { body: `\\${wild(cls)}(${args});` } : undefined;
    if (section === 'disallowedStaticCalls') return { body: `\\${wild(cls)}::${wild(method)}(${args});` };
    if (method === '__construct') return { body: `new \\${wild(cls)}(${args});` };
    return { params: `\\${wild(cls)} $subject`, body: `$subject->${wild(method)}(${args});` };
  }
  if (section === 'disallowedClasses' || section === 'disallowedNamespaces') return { body: `new \\${wild(name)}();` };
  if (section === 'disallowedSuperglobals') return { body: `$value = ${name};` };
  if (section === 'disallowedConstants') return { body: `$value = \\${wild(name)};` };
  if (section === 'disallowedAttributes') return { attribute: `#[\\${wild(name)}(${args})]` };
  return undefined;
}

// Probes of the items that list several names or several contexts: `{ n, label, statement, context }`.
export function probesFor(items) {
  const probes = [];
  // An item of a rule class names one thing, which the bad example shows, so it needs no probe.
  for (const { n, section, item } of items.filter((it) => it.section !== RULES)) {
    const key = nameKeyOf(section, item);
    const names = asList(item[key]);
    const contexts = CONTEXT_KEYS.flatMap((k) => (item[k] === undefined ? [] : asList(item[k])));
    if (names.length < 2 && contexts.length < 2) continue;
    const args = (item.probe ?? []).join(', ');
    const plan = [
      ...names.map((name) => ({ name, context: contexts[0] })),
      ...contexts.slice(1).map((context) => ({ name: names[0], context })),
    ];
    for (const { name, context } of plan) {
      probes.push({
        n,
        name,
        context,
        label: `item ${n} name ${name}${context === undefined ? '' : ` context ${context}`}`,
        statement: probeStatement(section, name, args),
      });
    }
  }
  return probes;
}

// The PHP files of the probes: a shell class for each context no stub declares, and one probe class per probe.
export function probeFiles(probes, stubbed = stubbedTypes()) {
  const files = [];
  const shells = new Set();
  const split = (fqcn) => {
    const at = fqcn.lastIndexOf('\\');
    return { namespace: at < 0 ? '' : fqcn.slice(0, at), short: fqcn.slice(at + 1) };
  };
  const declare = (namespace, body) => `<?php\n\ndeclare(strict_types=1);\n\nnamespace${namespace ? ` ${namespace}` : ''} {\n${body}\n}\n`;
  probes.forEach((probe, i) => {
    let parent = '';
    if (probe.context !== undefined) {
      const real = bare(probe.context);
      const resolved = real.replace(/\*/g, 'KanonProbe');
      if (!stubbed.has(resolved) && !shells.has(resolved)) {
        shells.add(resolved);
        const { namespace, short } = split(resolved);
        files.push([`Shell${shells.size}.php`, declare(namespace, `class ${short} {}`)]);
      }
      parent = `${stubbed.get(resolved) === 'interface' ? ' implements' : ' extends'} \\${resolved}`;
    }
    const { statement } = probe;
    if (!statement) return;
    const cls = `Probe${i + 1}`;
    const method = statement.attribute
      ? ''
      : `public function run(${statement.params ?? ''}): void { ${statement.body} }`;
    files.push([`${cls}.php`, declare('KanonProbe', `${statement.attribute ?? ''}\nfinal class ${cls}${parent} { ${method} }`)]);
  });
  return files;
}

// The probes that report nothing for their item's tag, as reasons.
function silentProbes(id, items, config, run) {
  const probes = probesFor(items);
  const unsupported = probes.filter((p) => !p.statement).map((p) => `The check has no probe for ${p.label}`);
  if (unsupported.length > 0) return unsupported;
  if (probes.length === 0) return [];
  const files = probeFiles(probes);
  const { parsed, written } = stanDir(files, config, run);
  if (parsed.crashed) return [`PHPStan could not run the probes: ${parsed.crashed}`];
  const failures = [];
  const probeFile = (i) => written.find((f) => path.basename(f) === `Probe${i + 1}.php`);
  probes.forEach((p, i) => {
    const result = resultFor(parsed, probeFile(i));
    if (result.crashed) failures.push(`PHPStan could not run the probe of ${p.label}: ${result.crashed}`);
    else if (!result.parsed) failures.push(`The probe of ${p.label} does not parse`);
    else if (!result.identifiers.includes(stanTag(id, p.n))) failures.push(`The probe of ${p.label} reports nothing`);
  });
  return failures;
}

// The fully qualified names of the classes, interfaces, enums and traits a PHP source declares.
export function declaredNames(code) {
  const names = new Set();
  let namespace = '';
  for (const match of code.matchAll(/(?<![\w$:>\\])namespace\s*([\w\\]*)\s*[;{]|(?<![\w$:>\\])(?:(?:abstract|final|readonly)\s+)*(?:class|interface|enum|trait)\s+(?!extends\b|implements\b)(\w+)/g)) {
    if (match[2] === undefined) namespace = match[1];
    else names.add(namespace ? `${namespace}\\${match[2]}` : match[2]);
  }
  return names;
}

// Splits `[id, code]` sources into batches in which no two sources declare the same class name. PHPStan reports a
// second declaration of a class instead of analysing the file, so each batch is one PHPStan run.
export function batchByDeclaredClass(sources) {
  const batches = [];
  for (const source of sources) {
    const names = declaredNames(source[1]);
    const home = batches.find((batch) => [...names].every((name) => !batch.names.has(name)));
    if (home) {
      home.sources.push(source);
      for (const name of names) home.names.add(name);
    } else batches.push({ sources: [source], names });
  }
  return batches.map((batch) => batch.sources);
}

// others: `{ id, good, imports }` of the entries in the same stack. A check that proves on its own examples must
// leave their good examples alone.
export function proveStanEntry(item, spec, entrySpec, run = runPhpstan, others = []) {
  const cache = mkdtempSync(path.join(tmpdir(), 'kanon-compile-phpstan-'));
  try {
    return proveWithCache(item, spec, entrySpec, run, others, cache);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
}

function proveWithCache({ id, entry }, spec, entrySpec, run, others, cache) {
  const { items } = expandStanEntry(entrySpec, entrySpec.proof_params ?? {});
  const units = unitsOf(id, entrySpec, items);
  const sections = proofSections(id, entry, items);
  const stubs = safeStubFiles();
  const config = () => renderStanProofConfig({ sections, level: entrySpec.level, stubs, tmpDir: cache });
  const imports = { ...spec.imports, ...entrySpec.imports };
  const { bad, good } = entry.examples ?? {};
  const once = (code) => {
    if (!code) return undefined;
    const { parsed, written } = stanDir([['Example.php', buildExample(code, imports)]], config, run);
    return resultFor(parsed, written[0]);
  };
  const own = judgeStan({ bad: once(bad), good: once(good), units, goodHasClass: good ? hasClass(good) : false });
  if (!own.proven) return own;
  const silent = silentProbes(id, items, config, run);
  if (silent.length > 0) return { proven: false, reason: `${silent.join('; ')}.` };
  if (others.length === 0) return own;
  const sources = others.map((o) => [o.id, buildExample(o.good, o.imports)]).filter(([, code]) => phpParses(code));
  if (sources.length === 0) return own;
  const runs = batchByDeclaredClass(sources).map((batch) => stanDir(batch.map(([id, code]) => [`${id}/Example.php`, code]), config, run));
  const crashed = runs.find(({ parsed }) => parsed.crashed);
  if (crashed) return { proven: false, crashed: true, reason: `PHPStan could not run the check: ${crashed.parsed.crashed}` };
  const results = runs.flatMap(({ parsed, written }) => written.map((file) => [file, resultFor(parsed, file)]));
  const internal = results.find(([, result]) => result.crashed);
  if (internal) return { proven: false, crashed: true, reason: `PHPStan could not run the check: ${internal[1].crashed}` };
  const unparsed = results.filter(([, result]) => !result.parsed).map(([file]) => path.basename(path.dirname(file)));
  if (unparsed.length > 0) {
    return { proven: false, crashed: true, reason: `PHPStan could not parse the good example of ${unparsed.join(', ')}, so the cross-check is incomplete` };
  }
  const conflicts = results
    .filter(([, result]) => tallyOf(units, result.identifiers).some((n) => n > 0))
    .map(([file]) => path.basename(path.dirname(file)))
    .sort();
  if (conflicts.length > 0) return { proven: false, conflicts, reason: `The check trips on the good example of ${conflicts.join(', ')}.` };
  return own;
}

// ---- clashes -----------------------------------------------------------------------------
//
// The extension stores its items in an array by key, so of two items with one key only the later one runs. The key
// functions below follow its DisallowedCall::getKey(), Normalizer and factories (4.15.1).

const CALL_SECTIONS = ['disallowedFunctionCalls', 'disallowedMethodCalls', 'disallowedStaticCalls'];
const EXCEPT_PARAMS = [
  ['allowExceptParamsAnywhere', 'disallowParamsAnywhere', 'allowExceptParams', 'disallowParams'],
  ['allowExceptParamsAnyValue', 'disallowParamsAnyValue'],
  ['allowExceptParamFlags', 'disallowParamFlags'],
  ['allowExceptCaseInsensitiveParams', 'disallowCaseInsensitiveParams'],
];

// In each group the first name that is set counts, and a later group replaces an earlier one at the same index.
const exceptParams = (item) => Object.assign({}, ...EXCEPT_PARAMS.map((aliases) => {
  const params = aliases.map((alias) => item[alias]).find((value) => value != null) ?? {};
  return Object.fromEntries(Object.entries(params).map(([at, param]) => [at, [aliases[0], param]]));
}));

const stripCall = (name) => name.replace(/\(\)$/, '');
function normalName(section, name) {
  let text = name;
  if (CALL_SECTIONS.includes(section)) text = stripCall(name);
  if (section === 'disallowedAttributes') text = stripCall(name.replace(/^[#[]+/, '').replace(/\]+$/, ''));
  if (section === 'disallowedProperties') text = name.replace(/::(?!\$)/, '::$$');
  return text.replace(/^\\+/, '');
}

// The names an item bans, and its other fields. A constant or an enum case is named together with its class.
function splitNames(section, item) {
  if (section === 'disallowedConstants' || section === 'disallowedEnums') {
    const { constant, case: enumCase, class: cls, enum: enumClass, ...rest } = item;
    const owner = cls ?? enumClass;
    return { names: asList(constant ?? enumCase).map((name) => (owner ? `${owner}::${name}` : name)), rest };
  }
  const { [nameKeyOf(section, item)]: names, ...rest } = item;
  return { names: asList(names), rest };
}

const sortedJson = (value) => JSON.stringify(value, (_, v) => (isPlainObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

// Whether two parameter conditions may give the same key. The extension resolves a typeString, a classPattern and a short
// form such as `[1]`, so with one of those a different text is no proof of a different key, and the answer is yes.
const writtenOut = (except) => Object.values(except).every(([, param]) => isPlainObject(param) && param.typeString === undefined && param.classPattern === undefined);
const sameParams = (a, b) => sortedJson(a) === sortedJson(b)
  || (sortedJson(Object.keys(a).sort()) === sortedJson(Object.keys(b).sort()) && !(writtenOut(a) && writtenOut(b)));

// One line per pair of rows that share a key and are not the same check. Every other field counts, so a difference in one
// this file does not know stops the command as well.
function clashLines(rows) {
  const lines = [];
  const seen = new Map();
  for (const { section, ids, item } of rows.filter((row) => row.section !== RULES)) {
    const { message, errorIdentifier, ...fields } = item;
    const { names, rest } = splitNames(section, fields);
    const except = exceptParams(item);
    const row = { section, except, effect: sortedJson({ ...rest, allowExceptParams: except }), label: `${ids.join(', ')} (${errorIdentifier})` };
    // The extension's callable-parameter rule reads the method items and then the static items as one list.
    const list = section === 'disallowedStaticCalls' ? 'disallowedMethodCalls' : section;
    for (const name of names.map((n) => normalName(section, n))) {
      const key = JSON.stringify([list, name]);
      const earlier = seen.get(key) ?? [];
      for (const other of earlier) {
        if (other.effect === row.effect || (CALL_SECTIONS.includes(section) && !sameParams(other.except, except))) continue;
        const [where, loss] = other.section === section
          ? [section, 'PHPStan would keep only the later one']
          : [`${other.section} and ${section}`, 'for callables passed as arguments PHPStan would drop the disallowedMethodCalls one'];
        lines.push(`${other.label} and ${row.label} both ban "${name}" in ${where} under different conditions, and ${loss}`);
      }
      seen.set(key, [...earlier, row]);
    }
  }
  return lines;
}

// ---- compile -----------------------------------------------------------------------------

// The class name patterns of a rules item that PHPStan would not read as text: neon takes `@name` for a service and
// `A::B` for a constant, and a class name holds neither.
const patternLines = (id, { section, item }) => (section !== RULES ? [] : Object.values(item).filter(Array.isArray).flat()
  .filter((pattern) => /[@:]/.test(pattern))
  .map((pattern) => `${id}: "${pattern}" is not a class name pattern, it must not hold "@" or ":"`));

// The items of the active entries in the stack whose PHPStan check is verified. An item identical to one already
// emitted is dropped, and its ID joins the comment of the one that holds it. Items that would replace each other in
// PHPStan are an error.
// `rulesFile` is the name the neon includes the copy of RULES_FILE by; `rules` is its text, with the line that marks a
// generated file, or undefined when no compiled check uses it.
export function compileStan(catalog, stanSpec, params, stack, only, rulesFile = 'kanon-rules.php') {
  const sections = [];
  const emitted = new Map();
  const cores = [];
  const skipped = [];
  const compiled = new Set();
  const missing = new Map();
  const unreadable = [];
  let level;
  for (const id of [...catalog.byTool.PHPStan.keys()].sort()) {
    if (only && !only.has(id)) continue;
    const { entry, check } = catalog.byTool.PHPStan.get(id);
    const entrySpec = stanSpec.entries[id];
    if (!inStack(stack, entry)) continue;
    if (entry.status !== 'active' || check.status !== 'verified' || !entrySpec) continue;
    if (entrySpec.identifiers) {
      compiled.add(id);
      cores.push({ id, level: entrySpec.level, identifiers: entrySpec.identifiers });
      level = Math.max(level ?? 0, entrySpec.level);
      continue;
    }
    if (!entrySpec.disallowed && !entrySpec.rules) continue;
    const { items, missing: absent } = expandStanEntry(entrySpec, params);
    for (const name of absent) skipped.push(`${id}: skipped, no value for parameter "${name}"`);
    if (absent.length > 0) missing.set(id, absent);
    for (const it of items) {
      compiled.add(id);
      unreadable.push(...patternLines(id, it));
      const key = JSON.stringify([it.section, emittedItem(it, '', '')]);
      const first = emitted.get(key);
      const text = becauseText(id, entry.rule);
      if (first) {
        if (!first.ids.includes(id)) first.ids.push(id);
        first.texts.push(text);
        first.row.item.message = first.texts.join(' ');
        continue;
      }
      const row = { section: it.section, ids: [id], item: emittedItem(it, stanTag(id, it.n), text) };
      emitted.set(key, { ids: row.ids, texts: [text], row });
      sections.push(row);
    }
  }
  if (unreadable.length > 0) throw new Error(unreadable.join('\n'));
  const clashes = clashLines(sections);
  if (clashes.length > 0) throw new Error(clashes.join('\n'));
  return {
    neon: renderNeon({ groups: { sections, cores }, level, rulesFile }),
    rules: sections.some(({ section }) => section === RULES) ? readFileSync(RULES_FILE, 'utf8').replace('<?php\n', '<?php\n\n// Generated by kanon/kanon-compile from the Kanon catalog. Do not edit.\n') : undefined,
    levelNote: level === undefined ? undefined : `note: ${levelNote(cores)} Set it in your phpstan.neon.`,
    skipped,
    missing,
    compiled,
    items: sections.length + cores.length,
    checks: compiled.size,
  };
}
