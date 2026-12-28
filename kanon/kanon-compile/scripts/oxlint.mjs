// The Oxlint target of kanon-compile: a check's `rules` spec becomes an `.oxlintrc.json` fragment, and `prove` runs
// a pinned Oxlint on the entry's examples.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TOOL_TIMEOUT_MS, becauseText, checkToolEntries, inStack, isPlainObject, isStringList } from './shared.mjs';

// Oxlint 1.94 is the release the Next.js catalog entries name in their `coverage` lines ("a rule Oxlint 1.94 lists
// under that name").
export const OXLINT_VERSION = '1.94.0';

const SEVERITIES = new Set(['error', 'warn']);
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
// The package that makes a rule type-aware: Oxlint hands such a rule to it.
const TSGOLINT = 'oxlint-tsgolint';
// What a run dir's tsconfig.json says: `strict` gives no-unnecessary-condition its strictNullChecks.
const TSCONFIG = `${JSON.stringify({
  compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', noEmit: true, skipLibCheck: true },
  include: ['*.ts', '*.tsx'],
}, null, 2)}\n`;
const EXAMPLE = 'Example.tsx';
const CONFIG = 'kanon.oxlintrc.json';

// ---- spec check --------------------------------------------------------------------------

const severityOf = (value) => (Array.isArray(value) ? value[0] : value);
const validRule = (value) => SEVERITIES.has(severityOf(value)) && (!Array.isArray(value) || value.length > 1);

// The npm package a JS plugin specifier loads from: a scoped specifier is its first two path segments, any other its
// first one (`vite-plus/oxlint-plugin` is in `vite-plus`).
export const packageOfSpecifier = (specifier) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

// The spec file's `packages`: the exact version of every extra npm package a check needs next to Oxlint (a JS plugin,
// or oxlint-tsgolint for type-aware rules).
function checkPackages(packages, specFile) {
  if (packages === undefined) return [];
  if (!isPlainObject(packages)) return [`${specFile}: "packages" must be an object of package name to exact version`];
  return Object.entries(packages)
    .filter(([, version]) => typeof version !== 'string' || !EXACT_VERSION.test(version))
    .map(([name, version]) => `${specFile}: package ${name} must have an exact version such as 1.2.3, not ${JSON.stringify(version)}`);
}

// An entry's spec: `rules` (Oxlint rule name -> "error", "warn" or [severity, ...options]), optional `plugins`
// (Oxlint plugin names the rules need), `jsPlugins` (JS plugin specifiers, each from a package in the top-level
// `packages`), `typeAware: true` (the rules need type information, so `packages` holds oxlint-tsgolint) and `exempt`
// (globs where the rules are off), or a `draft` reason.
export function checkOxlintSpec(spec, catalog, specFile) {
  const packages = isPlainObject(spec.packages) ? spec.packages : {};
  const problems = checkPackages(spec.packages, specFile);
  problems.push(...checkToolEntries({
    tool: 'Oxlint',
    specFile,
    entries: spec.entries ?? {},
    tools: catalog.byTool.Oxlint,
    ids: catalog.ids,
    duplicates: catalog.dupesByTool.Oxlint,
    declared: {},
    validate: (id, value) => {
      const own = [];
      const hasSpec = value.rules !== undefined;
      if (hasSpec && value.draft) own.push(`${id}: "rules" and "draft" are two answers, use one`);
      if (hasSpec) {
        if (!isPlainObject(value.rules) || Object.keys(value.rules).length === 0) {
          own.push(`${id}: "rules" must be an object of Oxlint rule names`);
        } else {
          for (const [name, setting] of Object.entries(value.rules)) {
            if (!validRule(setting)) own.push(`${id}: rule ${name} must be "error", "warn" or [severity, ...options]`);
          }
        }
        if (value.plugins !== undefined && !isStringList(value.plugins)) own.push(`${id}: "plugins" must be a non-empty list of plugin names`);
        if (value.exempt !== undefined && !isStringList(value.exempt)) own.push(`${id}: "exempt" must be a non-empty list of globs`);
        if (value.jsPlugins !== undefined) {
          if (!isStringList(value.jsPlugins)) own.push(`${id}: "jsPlugins" must be a non-empty list of package specifiers`);
          else {
            for (const specifier of value.jsPlugins) {
              const name = packageOfSpecifier(specifier);
              if (!Object.hasOwn(packages, name)) own.push(`${id}: jsPlugins ${specifier} needs the package ${name} in "packages" of ${specFile}`);
            }
          }
        }
        if (value.typeAware !== undefined && value.typeAware !== true) own.push(`${id}: "typeAware" must be true when present`);
        if (value.typeAware === true && !Object.hasOwn(packages, TSGOLINT)) own.push(`${id}: "typeAware" needs the package ${TSGOLINT} in "packages" of ${specFile}`);
      }
      if (value.note !== undefined && !hasSpec) own.push(`${id}: "note" belongs on an entry with "rules"; a "draft" reason already says what is missing`);
      if (value.note !== undefined && (typeof value.note !== 'string' || value.note.trim() === '')) own.push(`${id}: "note" must be a non-empty string`);
      return { problems: own, used: new Set(), hasSpec };
    },
  }));
  // One rule name set twice would make the fragment ambiguous: two entries may share it only with one setting.
  const first = new Map();
  for (const [id, value] of Object.entries(spec.entries ?? {})) {
    if (!isPlainObject(value?.rules)) continue;
    for (const [name, setting] of Object.entries(value.rules)) {
      const key = JSON.stringify([setting, value.exempt ?? []]);
      const seen = first.get(name);
      if (!seen) first.set(name, { id, key });
      else if (seen.key !== key) problems.push(`${id}: rule ${name} is set differently from ${seen.id}, and a fragment holds one setting per rule`);
    }
  }
  return problems;
}

// ---- rendering ---------------------------------------------------------------------------

// groups: `{ ids, texts, plugins, jsPlugins, typeAware, rules: [[name, setting]], exempt }`, one per catalog entry (a
// rule two entries share is in the first group, and its comment lists every ID). The fragment is JSON with `//`
// comments, which Oxlint reads in a config file: each rule has a comment naming its rule ID. `jsPlugins` are bare
// package specifiers, which Oxlint resolves from the config file's folder; `options.typeAware` turns on type-aware
// rules, which Oxlint skips without it.
export function renderOxlint(groups, { proof = false } = {}) {
  const plugins = [...new Set(groups.flatMap((g) => g.plugins))].sort();
  const jsPlugins = [...new Set(groups.flatMap((g) => g.jsPlugins ?? []))].sort();
  const rows = groups.flatMap((g) => g.rules.map(([name, setting]) => ({ name, setting, texts: [...g.texts, ...(g.shared?.[name] ?? [])] })));
  const lines = ['{'];
  if (proof) lines.push('  "categories": { "correctness": "off" },');
  lines.push(`  "plugins": ${JSON.stringify(plugins)},`);
  if (jsPlugins.length > 0) lines.push(`  "jsPlugins": ${JSON.stringify(jsPlugins)},`);
  if (groups.some((g) => g.typeAware)) lines.push('  "options": { "typeAware": true },');
  const overrides = overridesOf(groups);
  lines.push('  "rules": {');
  rows.forEach(({ name, setting, texts }, i) => {
    for (const text of texts) lines.push(`    // ${text}`);
    lines.push(`    ${JSON.stringify(name)}: ${JSON.stringify(setting)}${i < rows.length - 1 ? ',' : ''}`);
  });
  lines.push(overrides.length > 0 ? '  },' : '  }');
  if (overrides.length > 0) {
    lines.push('  "overrides": [');
    overrides.forEach((o, i) => {
      lines.push(`    { "files": ${JSON.stringify(o.files)}, "rules": ${JSON.stringify(Object.fromEntries(o.names.map((n) => [n, 'off'])))} }${i < overrides.length - 1 ? ',' : ''}`);
    });
    lines.push('  ]');
  }
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

// One override per distinct glob list: the rules of the groups that carry it, off in those files.
function overridesOf(groups) {
  const byGlobs = new Map();
  for (const g of groups) {
    if (!g.exempt || g.exempt.length === 0) continue;
    const key = JSON.stringify(g.exempt);
    const row = byGlobs.get(key) ?? { files: g.exempt, names: [] };
    for (const [name] of g.rules) if (!row.names.includes(name)) row.names.push(name);
    byGlobs.set(key, row);
  }
  return [...byGlobs.values()];
}

const groupOf = (id, entry, entrySpec) => ({
  ids: [id],
  texts: [becauseText(id, [entry.title, entry.rule].filter(Boolean).join(' '))],
  plugins: entrySpec.plugins ?? [],
  jsPlugins: entrySpec.jsPlugins ?? [],
  typeAware: entrySpec.typeAware === true,
  rules: Object.entries(entrySpec.rules),
  exempt: entrySpec.exempt ?? [],
});

// ---- compile -----------------------------------------------------------------------------

// The rules of the active entries in the stack whose Oxlint check is verified, as one fragment. A rule two entries
// share is written once, with the text of each.
export function compileOxlint(catalog, oxlintSpec, stack) {
  const groups = [];
  const owner = new Map();
  const compiled = new Set();
  for (const id of [...catalog.byTool.Oxlint.keys()].sort()) {
    const { entry, check } = catalog.byTool.Oxlint.get(id);
    const entrySpec = oxlintSpec.entries[id];
    if (!inStack(stack, entry)) continue;
    if (entry.status !== 'active' || check.status !== 'verified' || !entrySpec?.rules) continue;
    const group = groupOf(id, entry, entrySpec);
    group.rules = group.rules.filter(([name]) => {
      const first = owner.get(name);
      if (!first) return true;
      first.shared ??= {};
      first.shared[name] ??= [];
      if (!first.shared[name].includes(group.texts[0])) first.shared[name].push(group.texts[0]);
      return false;
    });
    compiled.add(id);
    for (const [name] of group.rules) owner.set(name, group);
    if (group.rules.length > 0) groups.push(group);
  }
  const rules = groups.reduce((n, g) => n + g.rules.length, 0);
  return { json: renderOxlint(groups), rules, checks: compiled.size };
}

// ---- running Oxlint ----------------------------------------------------------------------

// The extra packages the entries with a spec need next to oxlint, as `name@version`: the package of each JS plugin,
// and oxlint-tsgolint for a type-aware entry. Oxlint-only entries need none.
export function oxlintExtras(oxlintSpec, ids) {
  const packages = oxlintSpec.packages ?? {};
  const names = new Set();
  for (const id of ids) {
    const entrySpec = oxlintSpec.entries?.[id];
    if (!entrySpec?.rules) continue;
    for (const specifier of entrySpec.jsPlugins ?? []) names.add(packageOfSpecifier(specifier));
    if (entrySpec.typeAware) names.add(TSGOLINT);
  }
  return [...names].sort().map((name) => `${name}@${packages[name]}`);
}

// Installs the pinned oxlint, and the extra packages (`name@version`) the entries being proved need, into a scratch
// folder with one `npm install --prefix`, as the PHP tools come from Composer. The runs happen in folders under it, so
// a bare plugin specifier and oxlint-tsgolint resolve from its node_modules. `error` is set when it could not install.
export function installOxlint(extras = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kanon-compile-oxlint-'));
  const run = spawnSync('npm', ['install', '--prefix', dir, `oxlint@${OXLINT_VERSION}`, ...extras, '--no-audit', '--no-fund', '--ignore-scripts'], { encoding: 'utf8' });
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  if (run.error || run.status !== 0) {
    const why = run.error?.code === 'ENOENT'
      ? 'npm is missing or not on PATH'
      : `${run.stderr}\n${run.stdout}`.split('\n').map((l) => l.trim()).find((l) => /error|ERR/i.test(l)) ?? `npm exited ${run.status}`;
    dispose();
    return { error: `${['oxlint', ...extras].join(', ')} could not be installed with "npm install --prefix" (prove needs Node, npm and the network): ${why}`, dispose: () => {} };
  }
  return { ...openOxlint(dir), dispose };
}

// The oxlint an installOxlint call put into `dir`.
export function openOxlint(dir) {
  const bin = path.join(dir, 'node_modules', '.bin', 'oxlint');
  return { run: (job) => runOxlint(bin, job), dir };
}

// job: `{ config, files, cwd }`, files relative to cwd. Returns what spawnSync does, as strings. The folder of `bin`
// is first on PATH, where Oxlint looks for tsgolint (`node` must be on PATH too).
export function runOxlint(bin, { config, files, cwd }) {
  const env = { ...process.env, PATH: `${path.dirname(bin)}${path.delimiter}${process.env.PATH ?? ''}` };
  const run = spawnSync(bin, ['-c', config, '--format', 'json', ...files], { encoding: 'utf8', cwd, env, timeout: TOOL_TIMEOUT_MS });
  return { stdout: run.stdout ?? '', stderr: `${run.stderr ?? ''}${run.error ? String(run.error) : ''}`, status: run.status };
}

// An Oxlint JSON report as `{ crashed }` when it printed none, else `{ files }`: per file, how many rule diagnostics
// it has, and whether it has a diagnostic without a rule (a syntax error).
export function parseOxlint({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    const line = `${stderr}\n${stdout}`.split('\n').map((l) => l.trim()).find((l) => l !== '');
    return { crashed: line ?? 'oxlint printed no report' };
  }
  if (!Array.isArray(report.diagnostics)) return { crashed: 'oxlint printed no diagnostics list' };
  const files = {};
  for (const d of report.diagnostics) {
    const file = d.filename ?? '';
    files[file] ??= { hits: 0, unparsed: false };
    if (d.code) files[file].hits += 1;
    else files[file].unparsed = true;
  }
  return { files };
}

const resultFor = (parsed, file) => (parsed.crashed ? parsed : parsed.files[file] ?? { hits: 0, unparsed: false });

// ---- prove -------------------------------------------------------------------------------

// A run folder under `base` (the install folder, when there is one) holding the config, a tsconfig.json for the
// type-aware rules and the example files.
const withDir = (base, config, files, work) => {
  const dir = mkdtempSync(path.join(base, 'run-'));
  try {
    writeFileSync(path.join(dir, CONFIG), config);
    writeFileSync(path.join(dir, 'tsconfig.json'), TSCONFIG);
    for (const [name, code] of files) writeFileSync(path.join(dir, name), code);
    return work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// bad and good: results of `resultFor`, or undefined for a missing example.
export function judgeOxlint({ name, bad, good }) {
  const crash = bad?.crashed ?? good?.crashed;
  if (crash) return { proven: false, crashed: true, reason: `Oxlint could not run the rule ${name}: ${crash}` };
  const fail = (reason) => ({ proven: false, reason });
  if (bad.unparsed) return fail('The bad example does not parse as TSX.');
  if (good.unparsed) return fail('The good example does not parse as TSX.');
  if (bad.hits === 0) return fail(`The bad example trips nothing for ${name}.`);
  if (good.hits > 0) return fail(`The good example trips ${name} (${good.hits} diagnostic(s)).`);
  return { proven: true };
}

// others: `{ id, good }` of the other entries in the stack. Each rule of the entry is run alone on the bad and the
// good example, then all its rules together over the good examples of the others: a check that proves on its own
// examples must leave theirs alone.
export function proveOxlintEntry({ id, entry }, entrySpec, run, others = [], { dir = tmpdir() } = {}) {
  const { bad, good } = entry.examples ?? {};
  if (!bad && !good) return { proven: false, reason: 'No examples yet.' };
  if (!bad || !good) return { proven: false, reason: `The entry has no ${bad ? 'good' : 'bad'} example.` };
  const group = groupOf(id, entry, entrySpec);
  const once = (config, files) => withDir(dir, config, files, (cwd) => parseOxlint(run({ config: CONFIG, files: files.map(([name]) => name), cwd })));
  for (const [name, setting] of group.rules) {
    const config = renderOxlint([{ ...group, rules: [[name, setting]], exempt: [] }], { proof: true });
    const parsed = once(config, [[EXAMPLE, bad]]);
    const parsedGood = once(config, [[EXAMPLE, good]]);
    const result = judgeOxlint({ name, bad: resultFor(parsed, EXAMPLE), good: resultFor(parsedGood, EXAMPLE) });
    if (!result.proven) return result;
  }
  if (others.length === 0) return { proven: true };
  const files = others.map((o) => [`${o.id}.tsx`, o.good]);
  const cross = once(renderOxlint([{ ...group, exempt: [] }], { proof: true }), files);
  if (cross.crashed) return { proven: false, crashed: true, reason: `Oxlint could not run the rules over the other good examples: ${cross.crashed}` };
  const conflicts = others.filter((o) => resultFor(cross, `${o.id}.tsx`).hits > 0).map((o) => o.id).sort();
  if (conflicts.length > 0) return { proven: false, conflicts, reason: `The rules trip on the good example of ${conflicts.join(', ')}.` };
  return { proven: true };
}
