// The Oxlint target of kanon-compile: a check's `rules` spec becomes an `.oxlintrc.json` fragment, and `prove` runs
// a pinned Oxlint on the entry's examples.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NODE_STACKS, STACKS, TOOL_TIMEOUT_MS, becauseText, checkSuperseded, checkToolEntries, inStack, isPlainObject, isStringList, isSuperseded, stacksOf, stacksOfItem } from './shared.mjs';
import { bareName, globProblems, inScope, planOverrides, specName, takesMessage, withMessages } from './option-sets.mjs';
import { OXLINT_CONFIG as CONFIG, exampleFiles, projectStackOf, withProject } from './example-project.mjs';

// Oxlint 1.94 is the release the Next.js catalog entries name in their `coverage` lines ("a rule Oxlint 1.94 lists
// under that name").
export const OXLINT_VERSION = '1.94.0';

const SEVERITIES = new Set(['error', 'warn']);
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
// A name and a version become one argument of `npm install`, so a flag, a URL or a path must not pass as a name.
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
// The package that makes a rule type-aware: Oxlint hands such a rule to it.
const TSGOLINT = 'oxlint-tsgolint';
// What a run dir's tsconfig.json says: `strict` gives no-unnecessary-condition its strictNullChecks.
const TSCONFIG = `${JSON.stringify({
  compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', noEmit: true, skipLibCheck: true },
  include: ['*.ts', '*.tsx'],
}, null, 2)}\n`;
const EXAMPLE = 'Example.tsx';

// ---- spec check --------------------------------------------------------------------------

const severityOf = (value) => (Array.isArray(value) ? value[0] : value);
const validRule = (value) => SEVERITIES.has(severityOf(value)) && (!Array.isArray(value) || value.length > 1);

// The npm package a JS plugin specifier loads from: a scoped specifier is its first two path segments, any other its
// first one (`vite-plus/oxlint-plugin` is in `vite-plus`).
export const packageOfSpecifier = (specifier) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

// Node resolves an import as a URL, in which `%2e%2e` and a backslash leave the package too, so only plain segments pass.
const isSpecifier = (specifier) => {
  const name = packageOfSpecifier(specifier);
  const rest = specifier.slice(name.length);
  return PACKAGE_NAME.test(name) && /^(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._-]+)*$/.test(rest);
};

// The spec file's `packages`: the exact version of every extra npm package a check needs next to Oxlint (a JS plugin,
// or oxlint-tsgolint for type-aware rules).
export function checkPackages(packages, specFile) {
  if (packages === undefined) return [];
  if (!isPlainObject(packages)) return [`${specFile}: "packages" must be an object of package name to exact version`];
  return Object.entries(packages).flatMap(([name, version]) => [
    ...(PACKAGE_NAME.test(name) ? [] : [`${specFile}: package ${JSON.stringify(name)} is not an npm package name such as zod or @nestjs/common`]),
    ...(typeof version === 'string' && EXACT_VERSION.test(version) ? [] : [`${specFile}: package ${name} must have an exact version such as 1.2.3, not ${JSON.stringify(version)}`]),
  ]);
}

// The text a rule's comment and messages carry: its ID, the title and the rule, without Markdown. The Node stacks keep
// a clause that holds `expect(`.
export const textOf = (id, entry) => (entry
  ? becauseText(id, [entry.title, entry.rule].filter(Boolean).join(' '), { keepExpect: NODE_STACKS.some((stack) => inStack(stack, entry)) })
  : `${id}: `);

// The message a rule item carries when the spec gives none: the ID and the title, without Markdown. The full rule text stands once
// per entry, as a comment. An entry without a title gets the first sentence of its text.
export const messageOf = (id, entry) => {
  if (!entry) return `${id}: `;
  const keepExpect = NODE_STACKS.some((stack) => inStack(stack, entry));
  if (entry.title) return becauseText(id, entry.title, { keepExpect });
  const full = textOf(id, entry);
  return /^.*?[.;](?= |$)/.exec(full)?.[0] ?? full;
};

// What one entry gives the rules of a fragment: `items` are `{ id, spec, text }`. Per rule name (`eslint/x` and `x` are
// one rule, written bare) the contributions in entry order, each with its setting carrying the rule ID in its messages.
function contributionsByRule(items) {
  const byRule = new Map();
  for (const { id, spec, text, message = text } of items) {
    for (const [name, setting] of Object.entries(spec.rules)) {
      const bare = bareName(name);
      const list = byRule.get(bare) ?? [];
      list.push({ id, text, setting: withMessages(name, setting, id, message), files: spec.files, exempt: spec.exempt });
      byRule.set(bare, list);
    }
  }
  return byRule;
}

// The problems that two or more entries of one stack give each other, or a single entry's globs give a rule: a setting
// that cannot merge, and a rule whose regions run past the cap. The same rule in two stacks is judged per stack.
function clashProblems(spec, catalog) {
  const problems = new Set();
  for (const stack of Object.keys(STACKS)) {
    const items = Object.entries(spec.entries ?? {})
      .filter(([id, value]) => isUsable(value) && catalog.byTool.Oxlint.has(id) && stacksOfItem(catalog.byTool.Oxlint.get(id)).includes(stack) && !isSuperseded(value, stack))
      .map(([id, value]) => ({ id, spec: value, text: textOf(id, catalog.byTool.Oxlint.get(id)?.entry) }));
    for (const [name, contributions] of contributionsByRule(items)) {
      for (const problem of planOverrides(name, contributions).problems) problems.add(problem);
    }
  }
  return [...problems];
}

// An entry whose spec the clash check can read.
const isUsable = (value) => isPlainObject(value?.rules) && Object.keys(value.rules).length > 0 && Object.values(value.rules).every(validRule)
  && [value.files, value.exempt].every((globs) => globs === undefined || (isStringList(globs) && globProblems('', '', globs).length === 0));

// An entry's spec: `rules` (Oxlint rule name -> "error", "warn" or [severity, ...options]), optional `plugins`
// (Oxlint plugin names the rules need), `jsPlugins` (JS plugin specifiers, each from a package in the top-level
// `packages`), `typeAware: true` (the rules need type information, so `packages` holds oxlint-tsgolint), `files`
// (globs where the rules are on, default everywhere), `exempt` (globs where they are off), `needs` (npm packages the
// examples import, each pinned in `packages`) and `superseded_in`, or a `draft` reason.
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
            if (specName(name) !== name) own.push(`${id}: rule ${name} is another name of ${specName(name)} in Oxlint; write ${specName(name)}`);
          }
          const names = Object.keys(value.rules).map(bareName);
          for (const name of new Set(names.filter((n, i) => names.indexOf(n) !== i))) {
            own.push(`${id}: rules names ${name} twice (eslint/${name} and ${name} are one rule)`);
          }
        }
        if (value.plugins !== undefined && !isStringList(value.plugins)) own.push(`${id}: "plugins" must be a non-empty list of plugin names`);
        for (const field of ['files', 'exempt']) {
          if (value[field] === undefined) continue;
          if (!isStringList(value[field])) own.push(`${id}: "${field}" must be a non-empty list of globs`);
          else own.push(...globProblems(id, field, value[field]));
          const item = catalog.byTool.Oxlint.get(id);
          if (field === 'files' && item?.entry && stacksOf(item.entry).includes('nextjs')) {
            own.push(`${id}: "files" is not read for a Next.js entry (its proof runs without it, so the emitted config would never be tested); drop it, or put the entry in a stack whose proof reads it`);
          }
        }
        if (value.jsPlugins !== undefined) {
          if (!isStringList(value.jsPlugins)) own.push(`${id}: "jsPlugins" must be a non-empty list of package specifiers`);
          else {
            for (const specifier of value.jsPlugins) {
              const name = packageOfSpecifier(specifier);
              if (!Object.hasOwn(packages, name)) own.push(`${id}: jsPlugins ${specifier} needs the package ${name} in "packages" of ${specFile}`);
              else if (!isSpecifier(specifier)) own.push(`${id}: jsPlugins ${specifier} must be a package name and then segments of letters, digits, ".", "_" and "-", none of them . or .., or it can leave the package`);
            }
          }
        }
        if (value.typeAware !== undefined && value.typeAware !== true) own.push(`${id}: "typeAware" must be true when present`);
        if (value.typeAware === true && !Object.hasOwn(packages, TSGOLINT)) own.push(`${id}: "typeAware" needs the package ${TSGOLINT} in "packages" of ${specFile}`);
      }
      own.push(...checkNeeds(id, value, packages, specFile), ...checkSuperseded(id, value, catalog.byTool.Oxlint.get(id)));
      if (value.note !== undefined && !hasSpec) own.push(`${id}: "note" belongs on an entry with "rules"; a "draft" reason already says what is missing`);
      if (value.note !== undefined && (typeof value.note !== 'string' || value.note.trim() === '')) own.push(`${id}: "note" must be a non-empty string`);
      return { problems: own, used: new Set(), hasSpec };
    },
  }));
  problems.push(...clashProblems(spec, catalog));
  return problems;
}

// `needs`: the npm packages an entry's examples import, each pinned in the spec file's `packages`.
export function checkNeeds(id, value, packages, specFile) {
  if (value.needs === undefined) return [];
  if (!isStringList(value.needs)) return [`${id}: "needs" must be a non-empty list of package names`];
  return value.needs.filter((name) => !Object.hasOwn(packages, name)).map((name) => `${id}: needs ${name}, which is not pinned in "packages" of ${specFile}`);
}

// ---- rendering ---------------------------------------------------------------------------

const GENERATED_HEADER = '// @generated by kanon/kanon-compile from the Kanon catalog. Do not edit: run the same command again.';

// rows: `{ name, setting, texts }` become the `rules` with one comment line per text. blocks: `{ files, rules, texts }`
// become the `overrides`; a block that turns rules off has no comment, any other has its texts above it.
function writeConfig({ plugins, jsPlugins, typeAware, rows, blocks }, { proof = false, header = false } = {}) {
  const lines = header ? [GENERATED_HEADER, '{'] : ['{'];
  if (proof) lines.push('  "categories": { "correctness": "off" },');
  lines.push(`  "plugins": ${JSON.stringify(plugins)},`);
  if (jsPlugins.length > 0) lines.push(`  "jsPlugins": ${JSON.stringify(jsPlugins)},`);
  if (typeAware) lines.push('  "options": { "typeAware": true },');
  lines.push(rows.length === 0 ? `  "rules": {}${blocks.length > 0 ? ',' : ''}` : '  "rules": {');
  rows.forEach(({ name, setting, texts }, i) => {
    for (const text of texts) lines.push(`    // ${text}`);
    lines.push(`    ${JSON.stringify(name)}: ${JSON.stringify(setting)}${i < rows.length - 1 ? ',' : ''}`);
  });
  if (rows.length > 0) lines.push(blocks.length > 0 ? '  },' : '  }');
  if (blocks.length > 0) {
    lines.push('  "overrides": [');
    blocks.forEach((block, i) => {
      for (const text of block.texts ?? []) lines.push(`    // ${text}`);
      lines.push(`    { "files": ${JSON.stringify(block.files)}, "rules": ${JSON.stringify(block.rules)} }${i < blocks.length - 1 ? ',' : ''}`);
    });
    lines.push('  ]');
  }
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

// groups: `{ ids, texts, plugins, jsPlugins, typeAware, rules: [[name, setting]], exempt }`, one per catalog entry (a
// rule two entries share is in the first group, and its comment lists every ID). The fragment is JSON with `//`
// comments, which Oxlint reads in a config file: each rule has a comment naming its rule ID. `jsPlugins` are bare
// package specifiers, which Oxlint resolves from the config file's folder; `options.typeAware` turns on type-aware
// rules, which Oxlint skips without it. This is the fragment the Next.js proof runs; `fragmentOf` writes the output.
export function renderOxlint(groups, { proof = false } = {}) {
  const rows = groups.flatMap((g) => g.rules.map(([name, setting]) => ({ name, setting, texts: [...g.texts, ...(g.shared?.[name] ?? [])] })));
  return writeConfig({
    plugins: [...new Set(groups.flatMap((g) => g.plugins))].sort(),
    jsPlugins: [...new Set(groups.flatMap((g) => g.jsPlugins ?? []))].sort(),
    typeAware: groups.some((g) => g.typeAware),
    rows,
    blocks: overridesOf(groups).map((o) => ({ files: o.files, rules: Object.fromEntries(o.names.map((n) => [n, 'off'])) })),
  }, { proof });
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

// The fragment of `items` (`{ id, spec, text }`, in ID order): each rule as a base setting and the overrides the
// planner works out, so a file that several entries constrain gets one setting that holds them all. Overrides of
// several rules with the same files share one block, and a rule's overrides keep their order.
// Returns `{ json, rules, checks, problems }`; `problems` (a setting that cannot merge, too many regions) mean `json` is not written.
export function fragmentOf(items, { proof = false, header = false } = {}) {
  const byRule = contributionsByRule(items);
  const textOfId = new Map(items.map((i) => [i.id, i.text]));
  const problems = [];
  const rows = [];
  const blocks = [];
  const lastBlock = new Map();
  const plans = [...byRule].map(([name, contributions]) => ({ name, plan: planOverrides(name, contributions) }));
  // A rule that carries messages gets the full text of an entry once in the file: at the base rule when the entry has a base
  // setting, else above the first override block that carries it. The other rules keep a comment wherever they are.
  const commented = new Set();
  for (const { name, plan } of plans) {
    problems.push(...plan.problems);
    if (plan.base === undefined) continue;
    const ids = takesMessage(name) ? plan.baseIds.filter((id) => !commented.has(id)) : plan.baseIds;
    if (takesMessage(name)) for (const id of ids) commented.add(id);
    rows.push({ name, setting: plan.base, texts: ids.map((id) => textOfId.get(id)) });
  }
  for (const { name, plan } of plans) {
    for (const override of plan.overrides) {
      const files = JSON.stringify(override.files);
      const at = blocks.findIndex((b, i) => JSON.stringify(b.files) === files && i > (lastBlock.get(name) ?? -1));
      const block = at === -1 ? blocks[blocks.push({ files: override.files, rules: {}, ids: [], messageIds: [] }) - 1] : blocks[at];
      block.rules[name] = override.setting;
      lastBlock.set(name, blocks.indexOf(block));
      if (override.setting === 'off') continue;
      block.ids.push(...(takesMessage(name) ? [] : override.ids));
      block.messageIds.push(...(takesMessage(name) ? override.ids : []));
    }
  }
  for (const block of blocks) {
    const fresh = [...new Set(block.messageIds)].filter((id) => !commented.has(id));
    for (const id of fresh) commented.add(id);
    block.texts = [...new Set([...block.ids, ...fresh])].map((id) => textOfId.get(id));
  }
  const has = (field) => items.flatMap((i) => i.spec[field] ?? []);
  const json = writeConfig({
    plugins: [...new Set(has('plugins'))].sort(),
    jsPlugins: [...new Set(has('jsPlugins'))].sort(),
    typeAware: items.some((i) => i.spec.typeAware === true),
    rows,
    blocks,
  }, { proof, header });
  return { json, rules: byRule.size, checks: items.length, problems };
}

// The entries of a stack that have an Oxlint spec with rules, in ID order. Only `active` entries count; `drafts` also
// takes the ones whose check is not verified yet (the whole-fragment proof runs those too). An entry
// that its spec says another pack replaces in this stack is left out.
export function oxlintItems(catalog, oxlintSpec, stack, { drafts = false } = {}) {
  const items = [];
  for (const id of [...catalog.byTool.Oxlint.keys()].sort()) {
    const { entry, check } = catalog.byTool.Oxlint.get(id);
    const spec = oxlintSpec.entries[id];
    if (!inStack(stack, entry) || isSuperseded(spec, stack)) continue;
    if (entry.status !== 'active' || !spec?.rules || (!drafts && check.status !== 'verified')) continue;
    items.push({ id, spec, text: textOf(id, entry), message: messageOf(id, entry) });
  }
  return items;
}

// The rules of the active entries in the stack whose Oxlint check is verified, as one fragment. A rule two entries
// share is written once, with the text of each. The Node stacks get a `@generated` header line.
export function compileOxlint(catalog, oxlintSpec, stack) {
  return fragmentOf(oxlintItems(catalog, oxlintSpec, stack), { header: stack !== 'nextjs' });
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
export function judgeOxlint({ name, bad, good, language = 'TSX' }) {
  const crash = bad?.crashed ?? good?.crashed;
  if (crash) return { proven: false, crashed: true, reason: `Oxlint could not run the rule ${name}: ${crash}` };
  const fail = (reason) => ({ proven: false, reason });
  if (bad.unparsed) return fail(`The bad example does not parse as ${language}.`);
  if (good.unparsed) return fail(`The good example does not parse as ${language}.`);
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

// ---- prove, Node and NestJS ---------------------------------------------------------------

// An Oxlint JSON report as `{ crashed }` when it printed none or could not read the example's tsconfig, else
// `{ diagnostics, linted }`: per diagnostic its file, rule (the part of `plugin(rule)` in parentheses; null for a syntax
// error) and text (the message and the help, where a rule's own message stands), and how many files it linted.
export function parseDiagnostics({ stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    const line = `${stderr}\n${stdout}`.split('\n').map((l) => l.trim()).find((l) => l !== '');
    return { crashed: line ?? 'oxlint printed no report' };
  }
  if (!Array.isArray(report.diagnostics)) return { crashed: 'oxlint printed no diagnostics list' };
  const diagnostics = report.diagnostics.map((d) => ({
    file: d.filename ?? '',
    rule: d.code ? (/\(([^)]*)\)$/.exec(d.code)?.[1] ?? d.code) : null,
    text: `${d.message ?? ''} ${d.help ?? ''}`.trim(),
  }));
  const config = diagnostics.find((d) => d.rule === 'tsconfig-error');
  return config ? { crashed: `the example's tsconfig.json is refused: ${config.text}` } : { diagnostics, linted: report.number_of_files };
}

const shortName = (name) => bareName(name).split('/').at(-1);
const lintableFiles = (files) => files.filter((f) => /\.[cm]?[jt]sx?$/.test(f.path)).map((f) => f.path);

// One Oxlint run over a project of its own: the example's files (the ones Oxlint reads) linted with `config`, which sits
// in the project folder so its globs resolve from there. A type-aware rule follows the nearest `tsconfig.json` or `jsconfig.json`,
// and one with `noLib` silences it, so those of the example are left out and the pack's `tsconfig.json` holds.
function lintProject(ctx, { stack, files, config }) {
  const lint = lintableFiles(files);
  if (lint.length === 0) return { diagnostics: [] };
  return withProject(ctx.dir, { stack, files: files.filter((f) => !/(?:^|\/)[jt]sconfig\.json$/i.test(f.path)) }, (cwd) => {
    writeFileSync(path.join(cwd, CONFIG), config);
    return parseDiagnostics(ctx.run({ config: CONFIG, files: lint, cwd }));
  });
}

// The file that `import` of a specifier loads from the folder of the process, or nothing. Node resolves for another folder than the
// module's own only behind a flag, so this runs as a process in that folder.
const IMPORTED_FILE = `import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const file = fileURLToPath(import.meta.resolve(process.argv[1]));
if (statSync(file).isFile()) process.stdout.write(file);
`;
const pluginFiles = new Map();

// The file of a JS plugin in the install folder. Oxlint resolves it as `import` does, and also finds a path without its extension,
// as `require` does. Throws what `require` says when neither finds it, and when the file is not one of the package.
function pluginFile(specifier, dir) {
  const key = JSON.stringify([dir, specifier]);
  if (!pluginFiles.has(key)) {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', IMPORTED_FILE, '--', specifier], { encoding: 'utf8', cwd: dir, timeout: TOOL_TIMEOUT_MS });
    const file = run.status === 0 && run.stdout !== '' ? run.stdout : createRequire(path.join(dir, 'package.json')).resolve(specifier);
    const name = packageOfSpecifier(specifier);
    if (!realpathSync(file).startsWith(`${realpathSync(path.join(dir, 'node_modules', name))}${path.sep}`)) throw new Error(`it leads to a file outside the package ${name}`);
    pluginFiles.set(key, file);
  }
  return pluginFiles.get(key);
}

// The spec with each JS plugin as the file that the install folder gives for it, or `{ missing }`. Oxlint looks a package name up from
// the folder of the config, which is the example's: a `package.json` there with that name would put its own code in the place of the plugin.
function installedPlugins(id, spec, dir) {
  if (spec.jsPlugins === undefined) return { spec };
  const files = [];
  for (const specifier of spec.jsPlugins) {
    try {
      files.push(pluginFile(specifier, dir));
    } catch (error) {
      return { missing: `the JS plugin ${specifier} of ${id} is not in the install: ${error.message.split('\n')[0]}` };
    }
  }
  return { spec: { ...spec, jsPlugins: files } };
}

const rulesOf = (entrySpec, names) => ({ ...entrySpec, rules: Object.fromEntries(Object.entries(entrySpec.rules).filter(([name]) => names.includes(name))) });

// The proof of an Oxlint check in the node and nestjs stacks. ctx: `{ run, dir, stacks, itemsOf }`: `run` runs Oxlint
// (`{ config, files, cwd }`), `dir` is the install folder the project folders go under, `stacks` the stacks the entry is in
// effect in and `itemsOf(stack)` the entries of a stack's whole fragment. others: `{ id, stack, files }` of the other entries in
// a shared stack. Each rule runs alone, with the entry's `files` and `exempt`, on its bad and good project. Then all its
// rules run over the good project of each other entry, and last the whole fragment of each stack runs over the bad project.
export function proveNodeOxlint({ id, entry }, givenSpec, ctx, others = []) {
  const { bad, good } = entry.examples ?? {};
  if (!bad && !good) return { proven: false, reason: 'No examples yet.' };
  if (!bad || !good) return { proven: false, reason: `The entry has no ${bad ? 'good' : 'bad'} example.` };
  const own = projectStackOf(ctx.stacks);
  const badFiles = exampleFiles(entry, 'bad', own);
  const goodFiles = exampleFiles(entry, 'good', own);
  const text = textOf(id, entry);
  const message = messageOf(id, entry);
  const crashed = (why) => ({ proven: false, crashed: true, reason: `Oxlint could not run the rules: ${why}` });
  const unproven = (reason) => ({ proven: false, reason });
  const { spec: entrySpec, missing } = installedPlugins(id, givenSpec, ctx.dir);
  if (missing) return crashed(missing);
  for (const name of Object.keys(entrySpec.rules)) {
    const config = fragmentOf([{ id, spec: rulesOf(entrySpec, [name]), text, message }], { proof: true }).json;
    const runs = [badFiles, goodFiles].map((files) => lintProject(ctx, { stack: own, files, config }));
    const [badRun, goodRun] = runs;
    const countsOf = (run) => (run.crashed ? run : {
      hits: run.diagnostics.filter((d) => d.rule === shortName(name)).length,
      unparsed: run.diagnostics.some((d) => d.rule === null),
    });
    const result = judgeOxlint({ name, bad: countsOf(badRun), good: countsOf(goodRun), language: 'TypeScript' });
    if (!result.proven) return result;
    const main = goodFiles[0].path;
    if (!lintableFiles(goodFiles).includes(main)) return unproven(`The main file of the good example, ${main}, is not a file that Oxlint lints, so passing proves nothing.`);
    if (!inScope(main, entrySpec)) return unproven(`The main file of the good example, ${main}, is outside the files of ${name} or inside its exempt globs, so passing proves nothing.`);
    if (goodRun.linted < lintableFiles(goodFiles).length) return unproven('Oxlint skipped a file of the good example, as it does for a name such as x.min.js, so passing proves nothing.');
  }
  const all = fragmentOf([{ id, spec: entrySpec, text, message }], { proof: true }).json;
  const conflicts = [];
  for (const other of others) {
    const run = lintProject(ctx, { stack: other.stack, files: other.files, config: all });
    if (run.crashed) return crashed(`over the good example of ${other.id}: ${run.crashed}`);
    if (run.diagnostics.some((d) => d.rule !== null)) conflicts.push(other.id);
  }
  if (conflicts.length > 0) return { proven: false, conflicts: conflicts.sort(), reason: `The rules trip on the good example of ${conflicts.sort().join(', ')}.` };
  for (const stack of ctx.stacks) {
    const items = ctx.itemsOf(stack).map((item) => ({ ...item, ...installedPlugins(item.id, item.spec, ctx.dir) }));
    const broken = items.find((item) => item.missing);
    if (broken) return crashed(`on the whole ${stack} fragment: ${broken.missing}`);
    if (!items.some((item) => item.id === id)) items.push({ id, spec: entrySpec, text, message });
    const { json, problems } = fragmentOf(items.sort((a, b) => (a.id < b.id ? -1 : 1)), { proof: true });
    if (problems.length > 0) return unproven(`The whole ${stack} fragment cannot be written: ${problems.join('; ')}`);
    const run = lintProject(ctx, { stack: projectStackOf([stack]), files: badFiles, config: json });
    if (run.crashed) return crashed(`on the whole ${stack} fragment: ${run.crashed}`);
    for (const name of Object.keys(entrySpec.rules)) {
      const hits = run.diagnostics.filter((d) => d.rule === shortName(name));
      if (hits.length === 0) return unproven(`In the ${stack} stack the whole fragment reports nothing for ${name} on the bad example: another entry's option set replaced its options.`);
      if (takesMessage(name) && !hits.some((d) => d.text.includes(`${id}:`))) {
        return unproven(`In the ${stack} stack the whole fragment reports ${name} on the bad example, but no diagnostic names ${id}.`);
      }
    }
  }
  return { proven: true };
}
