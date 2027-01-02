#!/usr/bin/env node
// Kanon catalog: validates kanon/catalog/<family>.json and writes each family's reference .md from it.
// A row of families.json with a `view` (a catalog scope) instead of a `prefix` has no catalog file: its reference is
// written from the active entries of that scope in the other families, which stop rendering them.
// A row with `shared: true` (and no reference) is a shared family: its active entries are written into the reference
// of every row that lists it in `include`, each entry once in the catalog and once in each of those references.
//
//   node kanon/scripts/catalog.mjs generate [--root <dir>]
//   node kanon/scripts/catalog.mjs check [--root <dir>] [--base <ref>]
//
// Plain node, no packages. `check` prints one line per problem and exits 1 if there is any.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CATALOG_DIR = 'kanon/catalog';
const DETECT_FILE = 'kanon/kanon-codebase-audit/references/detect.json';
const NOT_FAMILY_FILES = new Set(['schema.json', 'families.json']);
// Prefixes that several rows of families.json may share, with the start of the names of those families. The symfony-*
// families were one family before a split, and a split keeps the IDs. The database families (sql-*, mysql-*,
// postgresql-*) share one prefix per engine and one for both engines. The runtime-* families share RUN, so a rule keeps
// its ID when it moves to one with more carriers. Every other prefix belongs to one row. An ID is unique across the
// whole catalog either way.
const SPLIT_PREFIXES = new Map([
  ['SYM', 'symfony-'],
  ['SQL', 'sql-'],
  ['MYSQL', 'mysql-'],
  ['PGSQL', 'postgresql-'],
  ['RUN', 'runtime-'],
]);
const BOLD_KEYWORD = /\*\*(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY)\*\*/;

// ---- schema validator: only the keywords schema.json uses --------------------------------

const SCHEMA_KEYWORDS = new Set([
  'type',
  'required',
  'properties',
  'additionalProperties',
  'enum',
  'pattern',
  'items',
  'minItems',
  'oneOf',
  '$ref',
  '$defs',
]);

// Walk the whole schema so a keyword the validator would skip is found even in a branch no data reaches.
// Keys under `properties` and `$defs` are names, not keywords.
function assertSupported(schema, where = '#') {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    throw new Error(`schema ${where}: expected an object`);
  }
  for (const key of Object.keys(schema)) {
    if (!SCHEMA_KEYWORDS.has(key)) {
      throw new Error(`schema ${where}: keyword "${key}" is not implemented by the validator`);
    }
  }
  for (const group of ['properties', '$defs']) {
    for (const [name, sub] of Object.entries(schema[group] ?? {})) {
      assertSupported(sub, `${where}/${group}/${name}`);
    }
  }
  if (schema.items !== undefined) assertSupported(schema.items, `${where}/items`);
  for (const [i, sub] of (schema.oneOf ?? []).entries()) assertSupported(sub, `${where}/oneOf/${i}`);
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') {
    throw new Error(`schema ${where}: additionalProperties must be a boolean`);
  }
}

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`schema: $ref "${ref}" must start with "#/"`);
  let node = root;
  for (const part of ref.slice(2).split('/')) {
    node = node?.[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  }
  if (node === undefined) throw new Error(`schema: $ref "${ref}" does not resolve`);
  return node;
}

function walk(root, schema, value, at, errors) {
  if (schema.$ref !== undefined) walk(root, resolveRef(root, schema.$ref), value, at, errors);

  if (schema.type !== undefined) {
    const actual = typeOf(value);
    const ok = actual === schema.type || (schema.type === 'number' && actual === 'integer');
    if (!ok) {
      errors.push({ path: at, message: `expected ${schema.type}, got ${actual}` });
      return;
    }
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    const list = schema.enum.map((v) => JSON.stringify(v)).join(', ');
    errors.push({ path: at, message: `must be one of ${list} (got ${JSON.stringify(value)})` });
  }
  if (schema.pattern !== undefined && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) {
    errors.push({ path: at, message: `${JSON.stringify(value)} does not match pattern ${schema.pattern}` });
  }

  if (typeOf(value) === 'object') {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push({ path: at, message: `missing required property "${key}"` });
    }
    const known = schema.properties ?? {};
    for (const [key, sub] of Object.entries(known)) {
      if (Object.hasOwn(value, key)) walk(root, sub, value[key], [...at, key], errors);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(known, key)) errors.push({ path: at, message: `unknown property "${key}"` });
      }
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push({ path: at, message: `must have at least ${schema.minItems} item(s)` });
    }
    if (schema.items !== undefined) {
      for (const [i, item] of value.entries()) walk(root, schema.items, item, [...at, i], errors);
    }
  }

  if (schema.oneOf !== undefined) {
    const branches = schema.oneOf.map((sub) => {
      const found = [];
      walk(root, sub, value, at, found);
      return found;
    });
    const matching = branches.filter((found) => found.length === 0).length;
    if (matching > 1) errors.push({ path: at, message: 'matches more than one oneOf alternative' });
    if (matching === 0) {
      // Report the alternative that fits best, so a missing property is named instead of "no match".
      const closest = branches.reduce((a, b) => (b.length < a.length ? b : a));
      errors.push(...closest);
    }
  }
}

// Returns [{ path: [...], message }]. Throws when the schema uses a keyword this validator lacks.
export function validate(schema, value) {
  assertSupported(schema);
  const errors = [];
  walk(schema, schema, value, [], errors);
  return errors;
}

// ---- generator ---------------------------------------------------------------------------

const isRule = (e) => typeof e === 'object' && e !== null && 'id' in e;

// Line 1 of every generated reference. It is followed by a blank line, then the title.
export const headerLine = (family, shared = []) =>
  `<!-- Generated from ${[family, ...shared].map((f) => `${CATALOG_DIR}/${f}.json`).join(' and ')} in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->`;

// Line 1 of a scope view's reference: it has no catalog file of its own.
export const viewHeaderLine = (scope) =>
  `<!-- Generated from the active "${scope}" entries of ${CATALOG_DIR} in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->`;

// Title and intro of a scope view's reference. The row in families.json carries no text.
const VIEW_TEXT = {
  'language-agnostic': {
    title: 'Core Kanon: language-agnostic rules',
    intro: [
      'The rules that hold in any language. Each is an entry of the catalog family named in its heading and keeps that ID, keyword and wording; some are worded in the terms of the language they came from. A project reads this file through its own language skill, or directly through `core-kanon`.',
    ],
  },
};

// The scope -> view family map of the view rows: an active entry of a viewed scope belongs to the view's family.
const viewFamilies = (views) => new Map(views.map((row) => [row.view, row.family]));

// The text of DETECT_FILE: one object per active rule, sorted by ID, with `detect` copied verbatim.
// An entry of a viewed scope is listed under the view's family, as the audit reports it.
// An entry of a shared family is listed once for each family that includes it, because each of them audits it.
export function renderDetect(catalogs, views = []) {
  const rules = [];
  const viewed = viewFamilies(views);
  for (const { catalog } of catalogs) {
    for (const { entry } of eachRule(catalog)) {
      if (entry.status !== 'active') continue;
      const { id, keyword, detect } = entry;
      const home = viewed.get(entry.scope) ?? entry.family;
      const includers = catalogs.filter((c) => c.row?.include?.includes(entry.family)).map((c) => c.row.family).sort();
      for (const family of viewed.has(entry.scope) || includers.length === 0 ? [home] : includers) {
        const item = { id, family, keyword };
        if (detect?.paths) item.paths = detect.paths;
        if (detect?.signals) item.signals = detect.signals;
        rules.push(item);
      }
    }
  }
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  rules.sort((a, b) => byText(a.id, b.id) || byText(a.family, b.family));
  const generated = `From ${CATALOG_DIR} by kanon/scripts/catalog.mjs generate. Do not edit.`;
  return JSON.stringify({ generated, rules }, null, 2) + '\n';
}

// Returns { text, ids } where ids[i] is the entry that line i belongs to (null before the first entry).
// A family file with `paths` starts with the YAML frontmatter the Next.js audit routes by; it is line 1 of the file.
function frontmatter(catalog) {
  if (!Array.isArray(catalog.paths) || catalog.paths.length === 0) return [];
  const quoted = catalog.paths.map((p) => `  - '${p.replaceAll("'", "''")}'`);
  return [['---', 'paths:', ...quoted, '---'].map((line) => ({ line, id: null }))];
}

// The sub-bullets a `render_notes` family writes under a rule line, after the nested `items`.
function noteLines(entry) {
  const notes = [];
  if (entry.condition !== undefined) notes.push(`Condition: ${entry.condition}`);
  if (entry.why !== undefined) notes.push(`Why: ${entry.why}`);
  for (const check of entry.checks ?? []) notes.push(`Check: ${check.coverage}`);
  for (const source of entry.sources ?? []) notes.push(`Source: ${source}`);
  if (entry.from !== undefined) notes.push(`From: ${entry.from}`);
  if (entry.tags?.length > 0) notes.push(`Tags: ${entry.tags.join(', ')}`);
  return notes;
}

// The lines of one list item: the rule line (or note), its table and its sub-bullets. `marker` is "-" or "N.".
// A rule with `duplicate_of` ends its sub-bullets with "Duplicate of: `<ID>`", for every family: findings.mjs reads it
// there (parseRules), so the line must keep this exact form.
function itemLines(entry, catalog, marker) {
  const lines = [];
  const id = isRule(entry) ? entry.id : null;
  const text = isRule(entry) ? `\`${entry.id}\` ${entry.title ? `**${entry.title}** ` : ''}${entry.rule}` : entry.note;
  lines.push({ line: `${marker} ${text}`, id });
  const indent = ' '.repeat(marker.length === 1 ? 2 : marker.length + 1);
  const subs = isRule(entry)
    ? [...(entry.items ?? []), ...(catalog.render_notes ? noteLines(entry) : []), ...(entry.duplicate_of === undefined ? [] : [`Duplicate of: \`${entry.duplicate_of}\``])]
    : [];
  // A table sits between the rule line and the sub-bullets, blank-line separated, with the list's indent.
  if (isRule(entry) && entry.table?.length > 0) {
    lines.push({ line: '', id });
    for (const row of entry.table) lines.push({ line: `${indent}${row}`, id });
    if (subs.length > 0) lines.push({ line: '', id });
  }
  for (const sub of subs) lines.push({ line: `${indent}- ${sub}`, id });
  return lines;
}

// Joins blocks with one blank line between them. A blank line belongs to the entry before it.
function joinBlocks(blocks) {
  const lines = [];
  let last = null;
  for (const [i, block] of blocks.entries()) {
    if (i > 0) lines.push({ line: '', id: last });
    for (const entry of block) {
      lines.push(entry);
      if (entry.id !== null) last = entry.id;
    }
  }
  return { text: lines.map((l) => l.line).join('\n') + '\n', ids: lines.map((l) => l.id) };
}

// `viewed` is the set of scopes a view row of families.json renders instead: an active entry of such a scope
// is left out here, and appears in the view's reference.
// `shared` is the catalogs of the shared families this family includes: each is written after the family's own
// sections under `## <its title>`, its own section headings one level down.
export function render(catalog, viewed = new Set(), shared = []) {
  const blocks = [
    ...frontmatter(catalog),
    [{ line: headerLine(catalog.family, shared.map((c) => c.family)), id: null }],
    [{ line: `# ${catalog.title}`, id: null }],
  ];
  const paragraph = (text) => blocks.push([{ line: text, id: null }]);
  const sections = (source, mark) => {
    for (const section of source.sections) {
      if (section.heading !== undefined) blocks.push([{ line: `${mark} ${section.heading}`, id: null }]);
      section.intro.forEach(paragraph);
      const list = [];
      let n = 0;
      for (const entry of section.entries) {
        if (isRule(entry) && (entry.status !== 'active' || viewed.has(entry.scope))) continue;
        n += 1;
        list.push(...itemLines(entry, source, section.list === 'numbered' ? `${n}.` : '-'));
      }
      if (list.length > 0) blocks.push(list);
    }
  };
  catalog.intro.forEach(paragraph);
  sections(catalog, '##');
  for (const other of shared) {
    blocks.push([{ line: `## ${other.title}`, id: null }]);
    other.intro.forEach(paragraph);
    sections(other, '###');
  }
  return joinBlocks(blocks);
}

// The reference of a view row: the active entries of its scope, grouped under their family's title in the order of
// families.json, each rendered as its own family renders it.
export function renderView(row, catalogs) {
  const text = VIEW_TEXT[row.view] ?? { title: `Kanon: ${row.view} rules`, intro: [] };
  const blocks = [
    [{ line: viewHeaderLine(row.view), id: null }],
    [{ line: `# ${text.title}`, id: null }],
    ...text.intro.map((line) => [{ line, id: null }]),
  ];
  for (const { catalog } of catalogs) {
    const list = [];
    for (const { entry } of eachRule(catalog)) {
      if (entry.status === 'active' && entry.scope === row.view) list.push(...itemLines(entry, catalog, '-'));
    }
    if (list.length === 0) continue;
    blocks.push([{ line: `## ${catalog.title}`, id: null }]);
    blocks.push(list);
  }
  return joinBlocks(blocks);
}

// ---- check -------------------------------------------------------------------------------

function* eachRule(catalog) {
  if (!Array.isArray(catalog?.sections)) return;
  for (const [s, section] of catalog.sections.entries()) {
    if (!Array.isArray(section?.entries)) continue;
    for (const [e, entry] of section.entries.entries()) {
      if (isRule(entry) && typeof entry.id === 'string') {
        yield { where: `sections[${s}].entries[${e}]`, entry };
      }
    }
  }
}

const pathText = (p) => p.map((k) => (typeof k === 'number' ? `[${k}]` : `.${k}`)).join('').replace(/^\./, '');

// Names an error's place: the entry it is in (index and ID) when it is in one, else the JSON path.
function locate(catalog, errorPath) {
  const [a, s, b, e, ...rest] = errorPath;
  if (a === 'sections' && b === 'entries' && typeof e === 'number') {
    const entry = catalog.sections?.[s]?.entries?.[e];
    const id = isRule(entry) && typeof entry.id === 'string' ? ` (${entry.id})` : '';
    return { where: `sections[${s}].entries[${e}]${id}`, rest };
  }
  return { where: pathText(errorPath), rest: [] };
}

// Keys that repeat a key already seen in the same object, found in the raw text of valid JSON.
// A JSON.parse reviver cannot see them: the parser has already dropped all but the last copy.
export function duplicateKeys(text) {
  const stack = []; // one Set of keys per open object, null per open array
  const found = [];
  let line = 1;
  let afterOpenOrComma = false; // true where an object key may start
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    else if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const keys = stack[stack.length - 1];
      if (keys && afterOpenOrComma) {
        const key = JSON.parse(text.slice(i, j + 1));
        if (keys.has(key)) found.push({ key, line });
        keys.add(key);
      }
      i = j;
      afterOpenOrComma = false;
    } else if (c === '{' || c === '[') {
      stack.push(c === '{' ? new Set() : null);
      afterOpenOrComma = c === '{';
    } else if (c === '}' || c === ']') {
      stack.pop();
      afterOpenOrComma = false;
    } else if (c === ',') afterOpenOrComma = stack[stack.length - 1] instanceof Set;
  }
  return found;
}

function readJson(file, problems, label) {
  try {
    const text = readFileSync(file, 'utf8');
    const value = JSON.parse(text);
    for (const { key, line } of duplicateKeys(text)) {
      problems.push(
        `${label}: line ${line}: duplicate key "${key}" in one object; JSON.parse keeps only the last, and a tool that rewrites the file drops the other`
      );
    }
    return value;
  } catch (error) {
    problems.push(`${label}: cannot read as JSON: ${error.message}`);
    return undefined;
  }
}

// A row of families.json is a catalog row { family, prefix, reference } or a view row { family, reference, view }.
// `view` names a scope of schema.json: the row's reference is rendered from the active entries of that scope in the
// other families. A view row has no prefix and no catalog file of its own.
function loadFamilies(root, problems, scopes) {
  const label = `${CATALOG_DIR}/families.json`;
  const rows = readJson(path.join(root, label), problems, label);
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) {
    problems.push(`${label}: expected an array of rows`);
    return [];
  }
  const good = [];
  const seen = { family: new Map(), prefix: new Map(), reference: new Map(), view: new Map() };
  for (const [i, row] of rows.entries()) {
    const at = `${label}: row ${i}`;
    const isObject = typeof row === 'object' && row !== null && !Array.isArray(row);
    if (isObject && Object.hasOwn(row, 'view') && Object.hasOwn(row, 'prefix')) {
      problems.push(`${at}: a row has either a prefix or a view, never both`);
      continue;
    }
    const isView = isObject && Object.hasOwn(row, 'view');
    const isShared = isObject && !isView && Object.hasOwn(row, 'shared');
    const shape = isView
      ? ['family', 'reference', 'view']
      : isShared
        ? ['family', 'prefix', 'shared']
        : ['family', 'prefix', 'reference', ...(isObject && Object.hasOwn(row, 'include') ? ['include'] : [])];
    const stringKeys = shape.filter((k) => k !== 'shared' && k !== 'include');
    const bad =
      !isObject ||
      Object.keys(row).sort().join() !== [...shape].sort().join() ||
      stringKeys.some((k) => typeof row[k] !== 'string') ||
      (isShared && row.shared !== true) ||
      (shape.includes('include') && (!Array.isArray(row.include) || row.include.length === 0 || row.include.some((f) => typeof f !== 'string'))) ||
      (!isView && !/^[A-Z]+$/.test(row.prefix));
    if (bad) {
      problems.push(
        isView
          ? `${at}: expected { family, reference, view } and nothing else for a view row`
          : isShared
            ? `${at}: expected { family, prefix (A-Z), shared: true } and nothing else for a shared row`
            : `${at}: expected { family, prefix (A-Z), reference } and nothing else, or with include (a list of shared families)`
      );
      continue;
    }
    if (isView && !scopes.includes(row.view)) {
      problems.push(`${at}: view "${row.view}" is not a scope of ${CATALOG_DIR}/schema.json (one of ${scopes.join(', ')})`);
      continue;
    }
    let unique = true;
    for (const key of stringKeys) {
      const splitFamily = key === 'prefix' ? SPLIT_PREFIXES.get(row[key]) : undefined;
      const shared = splitFamily !== undefined && [row, rows[seen[key].get(row[key])]].every((r) => r?.family.startsWith(splitFamily));
      if (seen[key].has(row[key]) && !shared) {
        problems.push(`${at}: duplicate ${key} "${row[key]}" (first in row ${seen[key].get(row[key])})`);
        unique = false;
      } else seen[key].set(row[key], i);
    }
    if (unique) good.push(row);
  }
  // An include names a shared family, once.
  const sharedNames = new Set(good.filter((row) => row.shared).map((row) => row.family));
  return good.filter((row) => {
    const wrong = (row.include ?? []).filter((f, i, all) => !sharedNames.has(f) || all.indexOf(f) !== i);
    if (wrong.length > 0) problems.push(`${label}: row "${row.family}": include ${wrong.map((f) => JSON.stringify(f)).join(', ')} is not a shared family (a row with shared: true), or is listed twice`);
    return wrong.length === 0;
  });
}

function gitOut(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// IDs in the catalog files of a git ref as of `git merge-base <ref> HEAD`, so IDs main gained since do not
// count against a branch that is behind. With no merge-base (unrelated histories) the ref tip is read.
// Returns { ids: Map(id -> "file entry-path"), label } where label names the commit the IDs came from,
// e.g. "base origin/main (merge-base 6485e3a)"; problems go to `problems`.
function baseIds(root, ref, problems) {
  try {
    if (ref.startsWith('-')) throw new Error('ref starts with "-"');
    gitOut(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    problems.push(`base ref "${ref}" does not exist (or ${root} is not a git repository)`);
    return undefined;
  }
  let at;
  let source = 'merge-base';
  try {
    at = gitOut(root, ['merge-base', ref, 'HEAD']).trim();
  } catch {
    // no common ancestor: keep the ref tip
    at = gitOut(root, ['rev-parse', `${ref}^{commit}`]).trim();
    source = 'tip';
  }
  const label = `base ${ref} (${source} ${at.slice(0, 7)})`;
  const ids = new Map();
  const listing = gitOut(root, ['ls-tree', '-r', '--name-only', at, '--', CATALOG_DIR]);
  const files = listing
    .split('\n')
    .filter((f) => new RegExp(`^${CATALOG_DIR}/[^/]+\\.json$`).test(f))
    .filter((f) => !NOT_FAMILY_FILES.has(path.basename(f)));
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(gitOut(root, ['show', `${at}:${file}`]));
    } catch (error) {
      problems.push(`${label}: ${file}: cannot read as JSON: ${error.message}`);
      continue;
    }
    for (const { where, entry } of eachRule(data)) ids.set(entry.id, `${file} ${where}`);
  }
  return { ids, label };
}

function firstDifference(actual, expected) {
  const a = actual.split('\n');
  const b = expected.text.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return { line: i + 1, id: expected.ids[Math.min(i, expected.ids.length - 1)] };
  }
  return undefined;
}

// Everything `check` looks at. With `skipReferences` it leaves out the reference comparison (used by generate).
export function collectProblems(root, { base, skipReferences = false } = {}) {
  const problems = [];
  const schemaLabel = `${CATALOG_DIR}/schema.json`;
  const schema = readJson(path.join(root, schemaLabel), problems, schemaLabel);
  let usable = false;
  if (schema !== undefined) {
    try {
      assertSupported(schema);
      usable = true;
    } catch (error) {
      problems.push(`${schemaLabel}: ${error.message}`);
    }
  }
  const scopes = (usable && schema.$defs?.entry?.properties?.scope?.enum) || [];
  const rows = loadFamilies(root, problems, scopes);
  const views = rows.filter((row) => row.view !== undefined);
  const viewByFamily = new Map(views.map((row) => [row.family, row]));
  const viewed = new Set(views.map((row) => row.view));
  const byFamily = new Map(rows.filter((row) => row.view === undefined).map((row) => [row.family, row]));

  const dir = path.join(root, CATALOG_DIR);
  const names = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith('.json') && !NOT_FAMILY_FILES.has(f)).sort()
    : [];
  // Without this a deleted file is seen only through its reference or detect.json, and `generate` would write both without it.
  for (const family of byFamily.keys()) {
    if (!names.includes(`${family}.json`)) problems.push(`${CATALOG_DIR}/${family}.json: missing; "${family}" has a row in ${CATALOG_DIR}/families.json`);
  }
  const seenIds = new Map();
  const catalogs = [];

  for (const name of names) {
    const file = `${CATALOG_DIR}/${name}`;
    const catalog = readJson(path.join(root, file), problems, file);
    if (catalog === undefined) continue;

    const schemaErrors = usable ? validate(schema, catalog) : [];
    for (const error of schemaErrors) {
      const { where, rest } = locate(catalog, error.path);
      const prop = rest.length > 0 ? `${pathText(rest)}: ` : '';
      problems.push(`${file}: ${where}: ${prop}${error.message}`);
    }

    for (const { where, entry } of eachRule(catalog)) {
      const first = seenIds.get(entry.id);
      if (first) {
        problems.push(`${file}: ${where} (${entry.id}): duplicate ID, already used by ${first}`);
      } else seenIds.set(entry.id, `${file} ${where}`);
    }

    const stem = name.slice(0, -'.json'.length);
    const row = byFamily.get(stem);
    if (viewByFamily.has(stem)) {
      problems.push(`${file}: family "${stem}" is a scope view in ${CATALOG_DIR}/families.json and has no catalog file`);
    } else if (!row) problems.push(`${file}: family "${stem}" is not a row in ${CATALOG_DIR}/families.json`);
    if (catalog.family !== stem) {
      problems.push(`${file}: family is ${JSON.stringify(catalog.family)}, expected "${stem}" to match the file name`);
    }
    if (!usable || schemaErrors.length > 0) continue;

    for (const { where, entry } of eachRule(catalog)) {
      const label = `${file}: ${where} (${entry.id})`;
      if (row && !entry.id.startsWith(`${row.prefix}-`)) {
        problems.push(`${label}: ID must start with "${row.prefix}-" for family ${row.family}`);
      }
      if (entry.family !== stem) problems.push(`${label}: family is "${entry.family}", expected "${stem}"`);
      const found = BOLD_KEYWORD.exec(entry.rule)?.[1];
      // A deprecated entry is never rendered, so its note needs no bold keyword.
      if (entry.status !== 'deprecated' && found !== entry.keyword) {
        const first = found ? `first bold keyword in rule is "${found}"` : 'rule has no bold keyword';
        problems.push(`${label}: keyword is "${entry.keyword}" but the ${first}`);
      }
    }
    catalogs.push({ file, catalog, row });
  }

  // Every duplicate_of names another entry that exists, in any family and with any status, and that has none of its own.
  const duplicateOf = new Map();
  for (const { catalog } of catalogs) {
    for (const { entry } of eachRule(catalog)) if (entry.duplicate_of !== undefined) duplicateOf.set(entry.id, entry.duplicate_of);
  }
  for (const { file, catalog } of catalogs) {
    for (const { where, entry } of eachRule(catalog)) {
      const target = entry.duplicate_of;
      if (target === undefined) continue;
      const label = `${file}: ${where} (${entry.id})`;
      if (target === entry.id) problems.push(`${label}: duplicate_of ${target} is the entry's own ID`);
      else if (!seenIds.has(target)) problems.push(`${label}: duplicate_of ${target} is not an ID in the catalog`);
      else if (duplicateOf.has(target)) {
        problems.push(`${label}: duplicate_of ${target} names an entry that has its own duplicate_of (${duplicateOf.get(target)}); point at the final target, so no chain or cycle can drop both sides`);
      }
    }
  }

  const catalogProblems = problems.length;
  if (!skipReferences) {
    for (const { catalog, row } of catalogs) {
      if (!row || row.shared) continue;
      const expected = render(catalog, viewed, sharedOf(row, catalogs));
      const refPath = path.join(root, row.reference);
      if (!existsSync(refPath)) {
        problems.push(`${row.reference}: missing; run "node kanon/scripts/catalog.mjs generate"`);
        continue;
      }
      const diff = firstDifference(readFileSync(refPath, 'utf8'), expected);
      if (diff) {
        const near = diff.id ? ` (${diff.id})` : '';
        problems.push(
          `${row.reference}: line ${diff.line}${near} differs from ${CATALOG_DIR}/${row.family}.json; the file is generated, edit the catalog and run "node kanon/scripts/catalog.mjs generate"`
        );
      }
    }
    const inFamilyOrder = byFamilyOrder(rows, catalogs);
    for (const row of views) {
      const expected = renderView(row, inFamilyOrder);
      const refPath = path.join(root, row.reference);
      if (!existsSync(refPath)) {
        problems.push(`${row.reference}: missing; run "node kanon/scripts/catalog.mjs generate"`);
        continue;
      }
      const diff = firstDifference(readFileSync(refPath, 'utf8'), expected);
      if (diff) {
        const near = diff.id ? ` (${diff.id})` : '';
        problems.push(
          `${row.reference}: line ${diff.line}${near} differs from the "${row.view}" entries of ${CATALOG_DIR}; the file is generated, edit the catalog and run "node kanon/scripts/catalog.mjs generate"`
        );
      }
    }
    if (catalogProblems === 0) {
      const detectPath = path.join(root, DETECT_FILE);
      if (!existsSync(detectPath)) {
        problems.push(`${DETECT_FILE}: missing; run "node kanon/scripts/catalog.mjs generate"`);
      } else if (readFileSync(detectPath, 'utf8') !== renderDetect(catalogs, views)) {
        problems.push(
          `${DETECT_FILE}: differs from ${CATALOG_DIR}; the file is generated, edit the catalog and run "node kanon/scripts/catalog.mjs generate"`
        );
      }
    }
  }

  if (base !== undefined) {
    const before = baseIds(root, base, problems);
    for (const [id, where] of before?.ids ?? []) {
      if (!seenIds.has(id)) {
        problems.push(
          `${before.label}: ${id} (${where}) is missing from the catalog; retire a rule with status "deprecated", do not delete it`
        );
      }
    }
  }
  return { problems, catalogs, rows, views, ruleCount: seenIds.size };
}

// The loaded catalogs in the order of the rows of families.json.
// The catalogs of the shared families a row includes, in the order of its `include`.
function sharedOf(row, catalogs) {
  return (row.include ?? []).map((name) => catalogs.find((c) => c.row?.family === name)?.catalog).filter((c) => c !== undefined);
}

function byFamilyOrder(rows, catalogs) {
  return rows.flatMap((row) => catalogs.filter((c) => c.row === row));
}

// ---- commands ----------------------------------------------------------------------------

function generate(root) {
  const { problems, catalogs, rows, views } = collectProblems(root, { skipReferences: true });
  if (problems.length > 0) return { problems, written: [] };
  const viewed = new Set(views.map((row) => row.view));
  const written = [];
  for (const { catalog, row } of catalogs) {
    if (!row || row.shared) continue;
    mkdirSync(path.dirname(path.join(root, row.reference)), { recursive: true });
    writeFileSync(path.join(root, row.reference), render(catalog, viewed, sharedOf(row, catalogs)).text);
    written.push(row.reference);
  }
  const inFamilyOrder = byFamilyOrder(rows, catalogs);
  for (const row of views) {
    mkdirSync(path.dirname(path.join(root, row.reference)), { recursive: true });
    writeFileSync(path.join(root, row.reference), renderView(row, inFamilyOrder).text);
    written.push(row.reference);
  }
  mkdirSync(path.dirname(path.join(root, DETECT_FILE)), { recursive: true });
  writeFileSync(path.join(root, DETECT_FILE), renderDetect(catalogs, views));
  written.push(DETECT_FILE);
  return { problems: [], written };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..') };
  const allowed = command === 'check' ? ['--root', '--base'] : ['--root'];
  for (let i = 0; i < rest.length; i += 2) {
    if (!allowed.includes(rest[i]) || rest[i + 1] === undefined) return { command: undefined };
    options[rest[i].slice(2)] = rest[i + 1];
  }
  options.root = path.resolve(options.root);
  return { command, options };
}

function main(argv) {
  const { command, options } = parseArgs(argv);
  if (command !== 'generate' && command !== 'check') {
    console.error('usage: catalog.mjs generate [--root <dir>] | check [--root <dir>] [--base <ref>]');
    return 2;
  }
  try {
    if (command === 'generate') {
      const { problems, written } = generate(options.root);
      for (const line of problems) console.log(line);
      for (const file of written) console.log(`wrote ${file}`);
      return problems.length > 0 ? 1 : 0;
    }
    const { problems, catalogs, ruleCount } = collectProblems(options.root, { base: options.base });
    for (const line of problems) console.log(line);
    if (problems.length === 0) console.log(`catalog ok: ${catalogs.length} family file(s), ${ruleCount} entries`);
    return problems.length > 0 ? 1 : 0;
  } catch (error) {
    console.log(error.message);
    return 1;
  }
}

// Without import.meta.main (Node before 22.18 and 24.2) the check would exit 0 having checked nothing.
if (import.meta.main === undefined) {
  console.error('catalog.mjs needs a Node where import.meta.main exists (Node >= 22.18 or >= 24.2).');
  process.exitCode = 2;
} else if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
