#!/usr/bin/env node
// Kanon PR audit synthesis: turns the auditors' JSON lines into findings.json and the markdown report.
//
//   node findings.mjs --framework laravel|symfony|php|nextjs|node|nestjs|vue|nuxt --references <dir> [--references <dir>...]
//     --families a,b,c|none [--note <text>]... [--kanon-yml <file> [--kanon-yml-from <text>]]
//     [--trial <family>,<family> --trial-references <dir> --trial-input <auditor.jsonl>]
//     [--shown-lines <file>] --base <sha> --head <sha> --repo <dir> [--worktree] --input <auditor.jsonl> --out-json <file> --out-report <file>
//     [--runs 1|2 --runs-why <text> [--cost <tokens|unknown>,<seconds|unknown>]]
//
// --repo is the repository the findings cite (default: the current directory). Each cited file is read at <head>
// (`git cat-file blob <head>:<file>`); a finding whose cited line is blank or past the end of the file goes to `dropped`.
// --worktree (no value) reads <repo>/<file> from disk instead, for an audit that includes uncommitted changes:
// the line numbers then refer to the working tree. Without it, --repo must be a git repository holding --head.
//
// --kanon-yml-from names the overlay's source in run.mode_source in place of ".ai/kanon.yml at <base>"; pass the
// absolute path of an overlay kept outside the repo. It needs --kanon-yml.
//
// --shown-lines is the file shown-lines.mjs wrote: how many added lines no tool ever showed to each auditor. The report
// lists the numbers. Without it the report says that nobody checked. An audit of one commit (--base equal to --head
// without --worktree, as the codebase audit runs it) has no added lines and no such section.
//
// Two runs: runs.mjs prints --runs and --runs-why. --runs 2 takes two --input files, in run order, and merges their findings;
// --shown-lines (a file, or `none` for a run without numbers) and --cost are then given once for each --input, or not at all.
// --runs 1 takes one. Without --runs, one --input, and output as before. A finding of run 2 is the one of run 1 when rule ID and
// file are equal and the lines are at most MERGE_WINDOW apart. A trial is never merged.
//
// --trial names the families whose candidate rules trial auditors tried, --trial-references the folder trial.mjs wrote and
// --trial-input the lines of those auditors. What they report goes to `trial` in the findings file and to a section of its
// own in the report. Wrong trial arguments stop the script before it touches an old output; an answer that cannot be used
// only costs the trial. The verdict, the severity totals, `findings` and `dropped` are the same as without the three.
//
// Plain node, no packages. Exit 0 on success, 1 when the output fails the schema, 2 on bad input.
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TEXT_LIMIT, blobText, git } from './app-router.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_PATH = path.join(HERE, '..', 'references', 'findings.schema.json');

const BOLD_KEYWORDS = /\*\*(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY)\*\*/g;
const RULE_LINE = /^(?:- |\d+\. )`([A-Z]+-[0-9]{3})`/;
// The sub-bullet catalog.mjs writes under a rule that has `duplicate_of`: this rule repeats the one it names.
const DUPLICATE_LINE = /^\s+- Duplicate of: `([A-Z]+-[0-9]{3})`\r?$/;

const NODE_FAMILIES = [
  'core', 'ts-types', 'ts-tests', 'ts-design', 'ts-tooling',
  'node-architecture', 'node-isolation', 'node-http', 'node-persistence', 'node-reliability', 'node-security', 'node-testing', 'node-tooling',
];

// 'core' is the language-agnostic layer (kanon/core-kanon/references/core.md): the active catalog entries of scope
// language-agnostic, rendered as a view by kanon/scripts/catalog.mjs. Every framework requires it.
export const FRAMEWORK_FAMILIES = {
  laravel: [
    'core', 'architecture', 'authorization', 'filament', 'http-api', 'integrations', 'isolation',
    'models-domain', 'orchestration-di', 'performance', 'persistence', 'php-core', 'reliability', 'testing',
  ],
  symfony: [
    'core',
    'symfony-di', 'symfony-messenger', 'symfony-controllers', 'symfony-http-api', 'symfony-authorization', 'symfony-domain',
    'symfony-persistence', 'symfony-integrations', 'symfony-console', 'symfony-performance', 'symfony-isolation', 'symfony-testing',
    'php-core', 'reliability',
  ],
  php: ['core', 'php-core', 'reliability'],
  nextjs: [
    'core', 'structure', 'data-and-rendering', 'types-and-tests', 'ui-a11y-seo', 'design-principles', 'access-and-security', 'tooling',
    'axios', 'cmdk', 'heroicons', 'mutation-testing', 'plausible', 'radix', 'sentry', 'syntax-highlighting', 'turnstile',
    'untrusted-content', 'cloudflare',
  ],
  // typescript-kanon, node-kanon and nestjs-kanon are prose, not catalog entries. A NestJS package is a Node package too.
  node: NODE_FAMILIES,
  nestjs: [...NODE_FAMILIES, 'nestjs-modules', 'nestjs-handlers', 'nestjs-http', 'nestjs-persistence', 'nestjs-testing', 'nestjs-tooling'],
  // vue and nuxt list a family once it holds an active rule. None of the vue-* and nuxt-* families does yet (their entries
  // are candidates), so both audit the shared layers only; node-packages.mjs reports the files of the families without
  // rules as not covered. A rule stage that activates its first rule adds its family to both lists (nuxt: to nuxt only).
  vue: ['core', 'ts-types', 'ts-tests', 'ts-design', 'ts-tooling'],
  nuxt: ['core', 'ts-types', 'ts-tests', 'ts-design', 'ts-tooling'],
};

// The runtime axis. A runtime is declared by the `runtime` key of .ai/kanon.yml and never guessed: a repo with no key
// audits no runtime family. Each runtime belongs to one framework and has one family of the `php-runtime` scope, named
// like the runtime. The families are not in FRAMEWORK_FAMILIES: they join a run only through the key. The reference
// file of each family is written by its own skill (kanon/<skill>/references/<family>.md); the skill is named in `skill`.
export const RUNTIMES = {
  'octane-swoole': { framework: 'laravel', families: ['octane-swoole'], skill: 'laravel-octane-swoole-kanon' },
  'octane-roadrunner': { framework: 'laravel', families: ['octane-roadrunner'], skill: 'laravel-octane-roadrunner-kanon' },
  'octane-frankenphp': { framework: 'laravel', families: ['octane-frankenphp'], skill: 'laravel-octane-frankenphp-kanon' },
  'symfony-frankenphp-worker': { framework: 'symfony', families: ['symfony-frankenphp-worker'], skill: 'symfony-frankenphp-kanon' },
  'laravel-frankenphp-classic': { framework: 'laravel', families: ['laravel-frankenphp-classic'], skill: 'laravel-frankenphp-classic-kanon' },
  'symfony-frankenphp-classic': { framework: 'symfony', families: ['symfony-frankenphp-classic'], skill: 'symfony-frankenphp-classic-kanon' },
};
const RUNTIME_FAMILY_NAMES = new Set(Object.values(RUNTIMES).flatMap((r) => r.families));

// The database axis, declared by the `database` key in the same way. Its table is its own because a runtime belongs to
// one framework and a database goes with any backend framework. Shared rules (`SQL-...`) are written into the reference
// file of each engine, so one ID stands in the files of both. `shared` names their catalog families, for a trial only: a
// shared family has no reference file of its own, so it is never one of `families`.
export const DATABASES = {
  mysql: { families: ['mysql-migrations'], shared: ['sql-migrations'], skill: 'mysql-kanon' },
  postgresql: { families: ['postgresql-migrations'], shared: ['sql-migrations'], skill: 'postgresql-kanon' },
};
export const DATABASE_FRAMEWORKS = ['laravel', 'symfony', 'php', 'node', 'nestjs'];
const DATABASE_FAMILY_NAMES = new Set(Object.values(DATABASES).flatMap((d) => d.families));
// The names of `small_tables` go into an auditor's prompt, so nothing but a table name, with or without its schema, passes.
const TABLE_NAME = /^[A-Za-z0-9_$]+(\.[A-Za-z0-9_$]+)?$/;

// The database a run checks: the key, on a framework of DATABASE_FRAMEWORKS only.
const databaseOf = (overlay, framework) => (DATABASE_FRAMEWORKS.includes(framework) ? (overlay?.database ?? null) : null);

// What each framework's --references folders are, for the message that names a missing family.
const REFERENCE_HINT = {
  laravel: 'core-kanon and php-kanon always, plus laravel-kanon for Laravel',
  symfony: 'core-kanon and php-kanon always, plus symfony-kanon for Symfony',
  php: 'core-kanon and php-kanon',
  nextjs: 'core-kanon, plus nextjs-kanon/references, nextjs-kanon/references/add-ons and nextjs-kanon/references/overlays',
  node: 'core-kanon, typescript-kanon and node-kanon',
  nestjs: 'core-kanon, typescript-kanon, node-kanon and nestjs-kanon',
  vue: 'core-kanon, typescript-kanon and vue-kanon',
  nuxt: 'core-kanon, typescript-kanon, vue-kanon and nuxt-kanon',
};

// ---- schema validator: a copy of the subset in kanon/scripts/catalog.mjs ------------------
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

const pathText = (p) => p.map((k) => (typeof k === 'number' ? `[${k}]` : `.${k}`)).join('').replace(/^\./, '') || '(root)';

// Returns error strings that name the file. An empty list means the file is valid.
export function validateFindingsFile(file, schemaPath = SCHEMA_PATH) {
  let value;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return [`${file}: not readable as JSON: ${error.message}`];
  }
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
  return validate(schema, value).map((e) => `${file}: ${pathText(e.path)}: ${e.message}`);
}

// ---- rules from the generated references --------------------------------------------------

// Returns Map id -> { family, keyword | null, keywords, duplicate_of? }. Family is the reference file name without .md.
// `duplicate_of` is the ID of the "Duplicate of: `<ID>`" sub-bullet under the rule line: a twin of that rule. A sub-bullet
// belongs to the last rule line read, also one skipped because an earlier file holds its ID, and to no rule after any
// other line that starts at the margin.
// `keywords` holds every bold keyword of the rule line in order; `keyword` is the first, or null when there is none.
// index.md is skipped: it describes a pack, and its example of an entry (`TS-001` in typescript-kanon) is not a rule.
// The first file that holds an ID wins. `skip` names families whose files are not read, so that a shared rule is not
// filed under an engine the run does not check.
export function parseRules(dirs, skip = new Set()) {
  const rules = new Map();
  for (const dir of dirs) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'index.md').sort()) {
      const family = name.slice(0, -3);
      if (skip.has(family)) continue;
      let current = null;
      for (const line of readFileSync(path.join(dir, name), 'utf8').split('\n')) {
        const m = RULE_LINE.exec(line);
        if (m === null) {
          const twin = current === null ? null : DUPLICATE_LINE.exec(line);
          if (twin !== null) current.duplicate_of = twin[1];
          else if (/^\S/.test(line)) current = null;
          continue;
        }
        if (rules.has(m[1])) {
          current = null;
          continue;
        }
        const keywords = [...line.matchAll(BOLD_KEYWORDS)].map((k) => k[1]);
        current = { family, keyword: keywords[0] ?? null, keywords };
        rules.set(m[1], current);
      }
    }
  }
  return rules;
}

// ---- .ai/kanon.yml subset ------------------------------------------------------------------
// Mirrors parse_kanon_yml in kanon/standards-discovery/scripts/check-overlay.py, plus the checks its
// schema makes (mode and effect values, known keys, no repeated ID).

const YAML_WORDS = new Set(['off', 'on', 'yes', 'no', 'true', 'false', 'y', 'n', 'null', '~']);
const ODD_BREAKS = new Map([
  ['\u0085', 'U+0085'],
  [' ', 'U+2028'],
  [' ', 'U+2029'],
  ['\r', 'a carriage return without a line feed'],
]);
const PLAIN = /^[A-Za-z_./][A-Za-z0-9_./+:-]*$/;
// YAML's c-printable set without the line breaks: tab, printable ASCII, and the printable Unicode ranges.
const NOT_PRINTABLE = /[^\t\x20-\x7e\x85\xa0-퟿-�\u{10000}-\u{10ffff}]/u;
// What Python's str.strip removes among the characters that pass NOT_PRINTABLE (JS trim also removes U+FEFF).
const SPACE = '[\\t\\x20\\xa0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000]';
const pyStrip = (s) => s.replace(new RegExp(`^${SPACE}+|${SPACE}+$`, 'gu'), '');
const pyLstrip = (s) => s.replace(new RegExp(`^${SPACE}+`, 'u'), '');
const pyRstrip = (s) => s.replace(new RegExp(`${SPACE}+$`, 'u'), '');

function scalar(raw, n) {
  const fail = (why) => {
    throw new Error(`.ai/kanon.yml line ${n}: ${why}`);
  };
  const text = pyStrip(raw);
  if (text.startsWith('"')) {
    for (const m of text.slice(1, -1).matchAll(/\\(.)/gu)) {
      if (m[1] !== '"' && m[1] !== '\\') fail('a double-quoted string may only escape \\" and \\\; use a single-quoted string');
    }
    let value;
    try {
      value = JSON.parse(text);
    } catch (error) {
      fail(`bad double-quoted string: ${error.message}`);
    }
    if (typeof value !== 'string') fail('not a string');
    return value;
  }
  if (text.startsWith("'")) {
    if (text.length < 2 || !text.endsWith("'")) fail('unclosed single-quoted string');
    const inner = text.slice(1, -1);
    if (inner.replaceAll("''", '').includes("'")) fail('a quote inside a single-quoted string must be doubled');
    return inner.replaceAll("''", "'");
  }
  if (YAML_WORDS.has(text.toLowerCase()) || !PLAIN.test(text) || text.endsWith(':') || /^\.[0-9]/.test(text)) {
    fail(`quote this value: ${text}`);
  }
  return text;
}

// Returns { mode: string | null, ai_policy: 'required' | null, runtime: string | null, database: string | null, small_tables: string[], kanon_sha: string | null, overlay: [{ id, effect, rule?, evidence? }] }. Throws on anything outside the subset.
// ai_policy marks a client repo for the AI policy check (check-policy.py); the audit ignores it.
// kanon_sha is the codyssey-skills commit the project was written against; the audit ignores it too.
export function parseKanonYml(text) {
  const out = { mode: null, ai_policy: null, runtime: null, database: null, small_tables: [], kanon_sha: null, overlay: [] };
  const seenTop = new Set();
  const ids = new Map();
  const starts = [];
  let top = null;
  let item = null;
  let listKey = null;
  for (const [i, rawLine] of text.split('\n').entries()) {
    const n = i + 1;
    const fail = (why) => {
      throw new Error(`.ai/kanon.yml line ${n}: ${why}`);
    };
    let line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    for (const [ch, name] of ODD_BREAKS) {
      if (line.includes(ch)) fail(`${name} is a line break to some YAML readers and not to others`);
    }
    const odd = NOT_PRINTABLE.exec(line);
    if (odd) fail(`U+${odd[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} is not a printable YAML character`);
    line = pyRstrip(line);
    if (pyStrip(line) === '' || pyLstrip(line).startsWith('#')) continue;
    if (line.slice(0, line.length - pyLstrip(line).length).includes('\t')) fail('tab in the indent, use spaces');

    const setKey = (target, key, value) => {
      if (key in target) fail(`${key} given twice in one entry`);
      if (!['id', 'effect', 'rule', 'evidence'].includes(key)) fail(`unknown key "${key}"`);
      if (value === '') {
        target[key] = [];
        listKey = key;
        if (key !== 'evidence') fail(`${key} needs a value`);
        return;
      }
      listKey = null;
      const v = scalar(value, n);
      if (key === 'effect' && !['adopt', 'change', 'off'].includes(v)) fail(`effect must be adopt, change or off (got ${JSON.stringify(v)})`);
      if (key === 'evidence') fail('evidence is a list');
      target[key] = v;
    };

    let m;
    if ((m = /^([a-z_]+):(?: (.*))?$/u.exec(line))) {
      const key = m[1];
      const value = pyStrip(m[2] ?? '');
      if (seenTop.has(key)) fail(`${key} given twice`);
      seenTop.add(key);
      item = null;
      listKey = null;
      if (key === 'mode') {
        if (value === '') fail('mode needs a value');
        const v = scalar(value, n);
        if (v !== 'canon-first' && v !== 'project-first') fail(`mode must be canon-first or project-first (got ${JSON.stringify(v)})`);
        out.mode = v;
        top = null;
      } else if (key === 'ai_policy') {
        if (value === '') fail('ai_policy needs a value');
        const v = scalar(value, n);
        if (v !== 'required') fail(`ai_policy must be required (got ${JSON.stringify(v)})`);
        out.ai_policy = v;
        top = null;
      } else if (key === 'runtime') {
        if (value === '') fail('runtime needs a value');
        const v = scalar(value, n);
        if (!Object.hasOwn(RUNTIMES, v)) fail(`runtime must be one of ${Object.keys(RUNTIMES).join(', ')} (got ${JSON.stringify(v)})`);
        out.runtime = v;
        top = null;
      } else if (key === 'database') {
        if (value === '') fail('database needs a value');
        const v = scalar(value, n);
        if (!Object.hasOwn(DATABASES, v)) fail(`database must be one of ${Object.keys(DATABASES).join(', ')} (got ${JSON.stringify(v)})`);
        out.database = v;
        top = null;
      } else if (key === 'kanon_sha') {
        if (value === '') fail('kanon_sha needs a value');
        const v = scalar(value, n);
        if (!/^[0-9a-f]{40}$/.test(v)) fail(`kanon_sha must be a full commit sha, 40 lowercase hex characters (got ${JSON.stringify(v)})`);
        out.kanon_sha = v;
        top = null;
      } else if (key === 'small_tables') {
        if (value !== '') fail('small_tables is a list');
        top = 'small_tables';
      } else if (key === 'overlay') {
        if (value !== '') fail('overlay is a list');
        top = 'overlay';
      } else {
        fail(`unknown top-level key "${key}"`);
      }
    } else if (top === 'small_tables' && (m = /^ {2}- (.*)$/u.exec(line))) {
      if (/^[a-z_]+:(?: .*)?$/u.test(m[1])) fail('a small_tables item is a table name, not key: value');
      const name = scalar(m[1], n);
      if (!TABLE_NAME.test(name)) fail(`not a table name: ${JSON.stringify(name)}`);
      if (out.small_tables.includes(name)) fail(`small_tables names ${name} twice`);
      out.small_tables.push(name);
    } else if (top === 'overlay' && (m = /^ {2}- ([a-z_]+):(?: (.*))?$/u.exec(line))) {
      item = {};
      out.overlay.push(item);
      starts.push(n);
      setKey(item, m[1], pyStrip(m[2] ?? ''));
    } else if (item !== null && (m = /^ {4}([a-z_]+):(?: (.*))?$/u.exec(line))) {
      setKey(item, m[1], pyStrip(m[2] ?? ''));
    } else if (item !== null && listKey === 'evidence' && (m = /^ {6}- (.*)$/u.exec(line))) {
      item.evidence.push(scalar(m[1], n));
    } else {
      fail(`not in the .ai/kanon.yml form: ${pyStrip(line)}`);
    }
  }
  for (const [i, entry] of out.overlay.entries()) {
    const at = starts[i];
    for (const key of ['id', 'effect']) {
      if (typeof entry[key] !== 'string') throw new Error(`.ai/kanon.yml line ${at}: overlay item is missing ${key}`);
    }
    if (ids.has(entry.id)) throw new Error(`.ai/kanon.yml line ${at}: ${entry.id} is named twice (first at line ${ids.get(entry.id)})`);
    ids.set(entry.id, at);
  }
  if (seenTop.has('overlay') && out.overlay.length === 0) throw new Error('.ai/kanon.yml: overlay has no items');
  if (seenTop.has('small_tables') && out.small_tables.length === 0) throw new Error('.ai/kanon.yml: small_tables has no items');
  return out;
}

// ---- classification ------------------------------------------------------------------------

export function moduleOf(file, framework = 'laravel') {
  const f = file.replace(/^\.\//, '');
  if (framework === 'nextjs') return /^src\/features\/([^/]+)\//.exec(f)?.[1] ?? null;
  if (framework === 'node' || framework === 'nestjs') {
    const inModule = /^(?:(.+?)\/)?src\/modules\/([^/]+)\//.exec(f);
    return inModule === null ? null : [inModule[1], inModule[2]].filter(Boolean).join('/');
  }
  const modules = /^(?:app|src)\/Modules\/([^/]+)\//.exec(f);
  if (modules) return modules[1];
  const top = /^(?:app|src)\/([^/]+)\//.exec(f);
  return top ? top[1] : null;
}

export function severityOf(keyword, justification) {
  if (keyword === 'MUST' || keyword === 'MUST NOT') return 'high';
  if (keyword === 'SHOULD' || keyword === 'SHOULD NOT') return justification ? 'low' : 'med';
  return 'low';
}

const normalizeFile = (file) => file.replace(/^(?:\.\/)+/, '');

// Reads the auditors' JSON lines. A malformed line throws an error naming the input file and line number. A clean line {"clean":true,"family":...} is no finding. Returns { lines, cleanFamilies, auditors }: the finding lines and the families that sent a clean line.
// A line {"auditor":["<family>",...]}, which the orchestrator writes, names the families of the auditor that sent the
// lines after it. `auditors` holds one { families, at, lines, cleanFamilies } per such line, and is empty without one.
export function readAuditorLines(text, file) {
  const lines = [];
  const cleanFamilies = [];
  const auditors = [];
  let first = null; // the first line that an auditor sent
  for (const [i, raw] of text.split('\n').entries()) {
    if (raw.trim() === '') continue;
    const where = `${file} line ${i + 1}`;
    let value;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      throw new Error(`${where}: not valid JSON: ${error.message}`);
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${where}: expected a JSON object`);
    if ('auditor' in value && !('id' in value) && !('clean' in value)) {
      if (!Array.isArray(value.auditor) || value.auditor.length === 0 || value.auditor.some((family) => typeof family !== 'string' || family === '')) throw new Error(`${where}: "auditor" must be a list of families`);
      const extra = Object.keys(value).filter((k) => k !== 'auditor');
      if (extra.length > 0) throw new Error(`${where}: an auditor line holds only "auditor", not ${extra.map((k) => `"${k}"`).join(', ')}`);
      if (auditors.length === 0 && first !== null) throw new Error(`${file} line ${first}: no auditor line stands before it, and line ${i + 1} is one: write one before the lines of each auditor, or none`);
      auditors.push({ families: value.auditor, at: i + 1, lines: [], cleanFamilies: [] });
      continue;
    }
    first ??= i + 1;
    if ('clean' in value) {
      if (value.clean !== true) throw new Error(`${where}: "clean" must be true`);
      if (typeof value.family !== 'string' || value.family === '') throw new Error(`${where}: a clean line needs "family" as a non-empty string`);
      const extra = Object.keys(value).filter((k) => k !== 'clean' && k !== 'family');
      if (extra.length > 0) throw new Error(`${where}: a clean line holds only "clean" and "family", not ${extra.map((k) => `"${k}"`).join(', ')}`);
      cleanFamilies.push(value.family);
      auditors.at(-1)?.cleanFamilies.push(value.family);
      continue;
    }
    for (const key of ['id', 'file', 'why', 'fix']) {
      if (typeof value[key] !== 'string' || value[key] === '') throw new Error(`${where}: "${key}" must be a non-empty string`);
    }
    if (!Number.isInteger(value.line) || value.line < 1) throw new Error(`${where}: "line" must be an integer of 1 or more`);
    value.file = normalizeFile(value.file);
    if (value.file === '') throw new Error(`${where}: "file" must be a path`);
    if ('justification' in value && typeof value.justification !== 'string') throw new Error(`${where}: "justification" must be a string`);
    if ('keyword' in value && typeof value.keyword !== 'string') throw new Error(`${where}: "keyword" must be a string`);
    lines.push(value);
    auditors.at(-1)?.lines.push(value);
  }
  return { lines, cleanFamilies, auditors };
}

// Throws unless each audited family stands in exactly one auditor line; a file without any is fine. An auditor that sends
// such a line ends here, because the orchestrator wrote one for that family. So does a line that the orchestrator forgot:
// the answer below it would count as the answer of the auditor above.
function checkAuditors(auditors, audited, file, option) {
  const seen = new Map();
  for (const { families, at } of auditors) {
    for (const family of families) {
      const where = `${file} line ${at}: the auditor line names "${family}"`;
      if (!audited.includes(family)) throw new Error(`${where}, which is not in ${option} (${audited.join(', ') || 'none'})`);
      if (seen.get(family) === at) throw new Error(`${where} twice`);
      if (seen.has(family)) throw new Error(`${where}, and so does line ${seen.get(family)}: a family has one auditor, and only the orchestrator writes these lines`);
      seen.set(family, at);
    }
  }
  const missing = audited.filter((family) => !seen.has(family));
  if (auditors.length > 0 && missing.length > 0) {
    throw new Error(`${file}: no auditor line names ${missing.join(', ')}: write one above the lines of each auditor, also for one that sent nothing. Put it above the answer that is in the file already, not at the end`);
  }
}

// Reads the auditors' lines in `text`, the content of `file`, and checks them against `audited`, the families that `option` names. `silent` holds
// those that nobody answered for. An auditor answers for each of its families, and one that takes several can forget one.
// Without auditor lines nobody knows who sent a finding, and it counts for its family.
function readAnswers(text, file, audited, rules, option) {
  const { lines, cleanFamilies, auditors } = readAuditorLines(text, file);
  checkAuditors(auditors, audited, file, option);
  if (audited.length === 0 && lines.length > 0) {
    throw new Error(`${file} has ${lines.length} finding line(s) while ${option} is none: no family was audited`);
  }
  for (const family of cleanFamilies) {
    if (!audited.includes(family)) {
      throw new Error(`${file} has a clean line for family "${family}", which is not in ${option} (${audited.join(', ') || 'none'}): no such family was audited`);
    }
  }
  const answered = new Set();
  for (const sent of auditors.length > 0 ? auditors : [{ families: audited, lines, cleanFamilies }]) {
    const foreign = sent.cleanFamilies.find((family) => !sent.families.includes(family));
    if (foreign !== undefined) throw new Error(`${file} has a clean line for family "${foreign}" from the auditor of ${sent.families.join(', ')}`);
    for (const line of sent.lines) {
      const family = rules.get(line.id)?.family;
      if (family !== undefined && sent.cleanFamilies.includes(family)) {
        throw new Error(`${file} has a clean line for family "${family}" and also a finding for ${line.id} (${line.file}:${line.line}) in it: an auditor sends the clean line or findings, never both`);
      }
      if (sent.families.includes(family)) answered.add(family);
    }
    for (const family of sent.cleanFamilies) answered.add(family);
  }
  return { lines, auditors, silent: audited.filter((family) => !answered.has(family)) };
}

// Families present in the loaded references.
export const loadedFamilies = (rules) => new Set([...rules.values()].map((r) => r.family));

// What git prints, or null when it fails.
function gitText(repo, args) {
  try {
    const result = git(repo, args, { lazyFetch: true });
    return result.status === 0 ? result.stdout.toString('utf8') : null;
  } catch {
    return null; // git is not installed, or an auditor cited a path with a NUL byte
  }
}

// Splits file text into lines: "\n" ends a line, a trailing "\r" is dropped, a final newline adds no line.
export function splitLines(text) {
  if (text === '') return [];
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  return lines.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
}

// Throws when --repo is not usable. With `worktree` only the directory has to exist; otherwise it has to be a git
// repository in which `head` resolves to a commit.
export function checkRepo({ repo, head, worktree }) {
  if (!existsSync(repo) || !statSync(repo).isDirectory()) throw new Error(`--repo ${repo} is not a directory`);
  if (worktree) return;
  if (gitText(repo, ['rev-parse', '--git-dir']) === null) throw new Error(`--repo ${repo} is not a git repository`);
  if (gitText(repo, ['rev-parse', '--verify', '--quiet', `${head}^{commit}`]) === null) throw new Error(`--head ${head} is not a commit in ${repo}`);
}

const escapes = (rel) => rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);

// Returns file => { lines } or { reason }, reading each file once. Call checkRepo first.
export function makeLineReader({ repo, head, worktree, limit = TEXT_LIMIT }) {
  const tooLarge = { reason: `cited file is larger than ${limit} bytes, too large to check the line` };
  const cache = new Map();
  const root = path.resolve(repo);
  const read = (file) => {
    const abs = path.resolve(root, file);
    const rel = path.relative(root, abs);
    if (rel === '' || escapes(rel)) return { reason: 'cited file is outside --repo' };
    if (worktree) {
      try {
        const real = realpathSync(abs);
        const realRel = path.relative(realpathSync(root), real);
        if (escapes(realRel)) return { reason: 'cited file is outside --repo' };
        if (statSync(real).size > limit) return tooLarge;
        return { lines: splitLines(readFileSync(real, 'utf8')) };
      } catch {
        return { reason: 'cited file is not in the working tree' };
      }
    }
    let found = {};
    try {
      found = blobText(root, `${head}:${rel.split(path.sep).join('/')}`, { limit, lazyFetch: true });
    } catch {
      // an auditor cited a path with a NUL byte
    }
    if (found.tooLarge) return tooLarge;
    return found.text === undefined ? { reason: `cited file is not at ${head}` } : { lines: splitLines(found.text) };
  };
  return (file) => {
    if (!cache.has(file)) cache.set(file, read(file));
    return cache.get(file);
  };
}

// Why a cited line is not a finding, or null. `readFileLines(file)` gives { lines } or { reason }.
function lineProblem(readFileLines, file, line) {
  const read = readFileLines(file);
  if (read.reason !== undefined) return read.reason;
  if (line > read.lines.length) return `cited line ${line} is past the end of the file (${read.lines.length} lines)`;
  if (/^\s*$/.test(read.lines[line - 1])) return `cited line ${line} is blank`;
  return null;
}

// The ids of the rules whose findings become suggestions: those that a project in project-first mode changed or switched off.
export const suggestedRules = (overlay) => new Set(overlay?.mode !== 'project-first' ? [] : overlay.overlay.filter(({ effect }) => effect === 'change' || effect === 'off').map(({ id }) => id));

const RANK = { low: 0, med: 1, high: 2 };

// Builds the findings file value. `overlay` is the parsed .ai/kanon.yml or null when there is none.
// `readFileLines`, when given, is checked last: a finding on a blank line or past the end of its file is dropped.
export function buildFindings({ framework, rules, overlay, lines, base, head, modeSource, families = [], notes = [], readFileLines, runtimeSource, databaseSource, trialFamilies = null }) {
  const mode = overlay?.mode ?? 'canon-first';
  const effects = new Map((overlay?.overlay ?? []).map((e) => [e.id, e]));
  const suggested = suggestedRules(overlay);
  const runtime = overlay?.runtime ?? null;
  const database = databaseOf(overlay, framework);
  const smallTables = overlay?.small_tables ?? [];
  const inScope = new Set(trialFamilies ?? [...FRAMEWORK_FAMILIES[framework], ...(runtime === null ? [] : RUNTIMES[runtime].families), ...(database === null ? [] : DATABASES[database].families)]);
  const findings = [];
  const dropped = [];
  const seen = new Set();
  for (const raw of lines) {
    const line = { ...raw, file: normalizeFile(raw.file) };
    const drop = (reason) => dropped.push({ id: line.id, file: line.file, line: line.line, reason });
    const key = `${line.id}\u0000${line.file}\u0000${line.line}`;
    if (seen.has(key)) {
      drop(`duplicate of ${line.id} at ${line.file}:${line.line}`);
      continue;
    }
    const rule = rules.get(line.id);
    if (rule === undefined) {
      drop(trialFamilies === null ? 'ID is in no reference' : 'ID is in no trial rule file');
    } else if (!inScope.has(rule.family)) {
      drop(trialFamilies === null ? `family ${rule.family} is not part of a ${framework} audit` : `family ${rule.family} is not in --trial`);
    } else if (rule.keyword === null) {
      drop(`rule has no MUST, SHOULD or MAY keyword in ${rule.family}`);
    } else if (line.keyword !== undefined && !rule.keywords.includes(line.keyword)) {
      drop(`keyword ${JSON.stringify(line.keyword)} is not a bold keyword of ${line.id} (${rule.keywords.join(', ')})`);
    } else {
      const problem = readFileLines === undefined ? null : lineProblem(readFileLines, line.file, line.line);
      if (problem !== null) {
        drop(problem);
        continue;
      }
      seen.add(key);
      const keyword = line.keyword ?? rule.keyword;
      const entry = effects.get(line.id);
      const effect = entry?.effect ?? null;
      const finding = {
        id: line.id,
        family: rule.family,
        file: line.file,
        line: line.line,
        module: moduleOf(line.file, framework),
        keyword,
        severity: severityOf(keyword, line.justification),
        kind: suggested.has(line.id) ? 'suggestion' : 'finding',
        overlay: effect,
        why: line.why,
        fix: line.fix,
      };
      if (line.justification) finding.justification = line.justification;
      findings.push(finding);
    }
  }
  // A twin goes after all lines are judged, so the input order does not matter. It is dropped only when its target, on the
  // same file and line, is in `findings`, is still a finding (not a suggestion after project-first) and has at least the
  // twin's severity. In every other case both stay: a drop must not lower the kind or the severity of the place. The
  // trial path has no overlay, so its targets are findings, and its kind and severity are rewritten afterwards.
  // No target has a duplicate_of of its own (catalog.mjs check), so no two entries drop each other. The reason names the
  // twin, the target and the place, then the twin's `why` on one line: the twin may say more than its target does.
  const byPlace = new Map(findings.map((f) => [`${f.id}\u0000${f.file}\u0000${f.line}`, f]));
  const kept = findings.filter((f) => {
    const target = rules.get(f.id)?.duplicate_of;
    const found = target === undefined ? undefined : byPlace.get(`${target}\u0000${f.file}\u0000${f.line}`);
    if (found === undefined || found.kind !== 'finding' || RANK[found.severity] < RANK[f.severity]) return true;
    dropped.push({ id: f.id, file: f.file, line: f.line, reason: `${f.id} is a duplicate of ${target}, reported at ${f.file}:${f.line}. Twin why: ${flat(f.why)}` });
    return false;
  });
  return {
    run: {
      mode,
      mode_source: modeSource,
      framework,
      ...(runtime === null ? {} : { runtime, runtime_source: runtimeSource ?? modeSource }),
      ...(database === null ? {} : { database, database_source: databaseSource ?? modeSource, ...(smallTables.length === 0 ? {} : { small_tables: smallTables }) }),
      families_audited: families,
      base,
      head,
      notes,
    },
    findings: kept,
    dropped,
  };
}

// The `trial` value of a findings file: what the trial auditors reported on candidate rules, checked like any other finding.
// No finding has a severity, and the kind is "trial", so none can be taken for one that counts. An answer that cannot be
// used is named in `unreadable`, and no answer is listed then: the audit itself does not depend on the trial auditors.
export function buildTrial({ framework, rules, families, text, file, base, head, readFileLines }) {
  let answers;
  try {
    answers = readAnswers(text, file, families, rules, '--trial');
  } catch (error) {
    return { families, no_answer: [], unreadable: flat(error.message), findings: [], dropped: [] };
  }
  const { lines, silent } = answers;
  const { findings, dropped } = buildFindings({ framework, rules, overlay: null, lines, base, head, modeSource: '', readFileLines, trialFamilies: families });
  return {
    families,
    no_answer: silent,
    findings: findings.map(({ severity, overlay, ...finding }) => ({ ...finding, kind: 'trial' })),
    dropped,
  };
}

// ---- two runs ------------------------------------------------------------------------------

// Two findings of one rule in one file that stand at most this many lines apart are one fault, seen by both runs.
export const MERGE_WINDOW = 3;

// Joins the results that buildFindings gave for run 1 and run 2, into { findings, dropped } with the runs that reported each.
// A match is one to one and never inside a run: same rule and file, the exact line first, then the nearest within the
// window, with the lower line of run 1 and then of run 2 first among equals, so the input order changes nothing. A match keeps the line
// of run 1, and the keyword, severity, why, fix and justification of the run that rated it higher (equal: run 1). Then a twin and
// its target that no run shares are one more pair for the twin rule of buildFindings, at most the window apart.
export function mergeRuns([first, second], rules) {
  const merged = first.findings.map((f) => ({ ...f, runs: [1] }));
  const places = new Map();
  const place = (f) => {
    const key = `${f.id}\u0000${f.file}`;
    if (!places.has(key)) places.set(key, { a: [], b: [] });
    return places.get(key);
  };
  for (const [i, f] of merged.entries()) place(f).a.push(i);
  for (const [j, f] of second.findings.entries()) place(f).b.push(j);
  const partner = new Map(); // index in second.findings -> index in merged
  for (const { a, b } of places.values()) {
    const pairs = a.flatMap((i) => b.map((j) => ({ i, j, distance: Math.abs(merged[i].line - second.findings[j].line) }))).filter(({ distance }) => distance <= MERGE_WINDOW);
    pairs.sort((x, y) => x.distance - y.distance || merged[x.i].line - merged[y.i].line || second.findings[x.j].line - second.findings[y.j].line);
    const used = new Set();
    for (const { i, j } of pairs) {
      if (used.has(`a${i}`) || used.has(`b${j}`)) continue;
      used.add(`a${i}`).add(`b${j}`);
      partner.set(j, i);
    }
  }
  for (const [j, i] of partner) {
    const other = second.findings[j];
    const rest = { ...merged[i] };
    delete rest.justification;
    merged[i] = RANK[other.severity] > RANK[merged[i].severity]
      ? { ...rest, keyword: other.keyword, severity: other.severity, why: other.why, fix: other.fix, ...(other.justification === undefined ? {} : { justification: other.justification }), runs: [1, 2] }
      : { ...merged[i], runs: [1, 2] };
  }
  const all = [...merged, ...second.findings.filter((_, j) => !partner.has(j)).map((f) => ({ ...f, runs: [2] }))];

  const dropped = [];
  const left = second.dropped.map((d) => ({ d, used: false }));
  for (const d of first.dropped) {
    const same = left.find((o) => !o.used && ['id', 'file', 'line', 'reason'].every((key) => o.d[key] === d[key]));
    if (same !== undefined) same.used = true;
    dropped.push({ ...d, runs: same === undefined ? [1] : [1, 2] });
  }
  for (const o of left) if (!o.used) dropped.push({ ...o.d, runs: [2] });

  const findings = all.filter((f) => {
    const target = rules.get(f.id)?.duplicate_of;
    if (target === undefined) return true;
    const found = all
      .filter((g) => g.id === target && g.file === f.file && g.kind === 'finding' && RANK[g.severity] >= RANK[f.severity] && Math.abs(g.line - f.line) <= MERGE_WINDOW && g.runs.every((run) => !f.runs.includes(run)))
      .sort((x, y) => Math.abs(x.line - f.line) - Math.abs(y.line - f.line) || x.line - y.line)[0];
    if (found === undefined) return true;
    dropped.push({ id: f.id, file: f.file, line: f.line, reason: `${f.id} is a duplicate of ${target}, reported at ${f.file}:${found.line}. Twin why: ${flat(f.why)}`, runs: f.runs });
    return false;
  });
  return { findings, dropped };
}

// ---- report --------------------------------------------------------------------------------

function groups(items) {
  const byKey = new Map();
  for (const f of items) {
    const key = `${f.id}\u0000${f.why}\u0000${f.fix}\u0000${f.justification ?? ''}\u0000${f.runs?.join(',') ?? ''}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(f);
  }
  return [...byKey.values()];
}

const flat = (text) => text.replace(/\s+/g, ' ').trim();

// Copies of the helpers in kanon/kanon-codebase-audit/scripts/hotspots.mjs (that file imports this one).
// A repo-derived name that could break out of a code span or a line is shown JSON-escaped.
const UNUSUAL = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069`]/;
export function unusualName(name) {
  return UNUSUAL.test(name);
}

export function nameSpan(name) {
  if (!unusualName(name)) return `\`${name}\``;
  const escaped = JSON.stringify(name).replace(/[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069`]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `\`${escaped}\``;
}

// Auditor and overlay prose is not wrapped in a code span: each control or bidi character becomes its \uXXXX text.
const PROSE_CONTROL = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
export function proseText(text) {
  return String(text).replace(PROSE_CONTROL, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

// `file:line` in one code span; an unusual file name is JSON-escaped with the line inside the same span.
export function locationSpan(file, line) {
  const span = nameSpan(file);
  return unusualName(file) ? `${span.slice(0, -1)}:${line}\`` : `\`${file}:${line}\``;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// GitHub refuses a comment over 65,536 characters.
const MAX_NAMES = 20;
const firstNames = (names) => `${names.slice(0, MAX_NAMES).join(', ')}${names.length > MAX_NAMES ? ` and ${plural(names.length - MAX_NAMES, 'more file')}` : ''}`;

// One auditor of a --shown-lines file, as a line of text. The files with the most lines come first.
export function shownLinesText({ family, transcript, added, unseen, files, not_counted: notCounted = [] }) {
  const rest = notCounted.length === 0 ? '' : `; not counted: ${firstNames(notCounted.map(nameSpan))}`;
  const none = transcript ? '' : 'not counted, no transcript, ';
  if (added === 0) return `${family}: ${none}no countable added lines${rest}`;
  const lines = plural(added, 'added line');
  if (unseen === null) return `${family}: ${none || 'not counted, the comparison would take too long, '}${lines} assigned${rest}`;
  const most = [...files].sort((a, b) => b.unseen - a.unseen).map((entry) => `${nameSpan(entry.file)} ${entry.unseen}`);
  return `${family}: ${unseen} of ${lines} never shown${most.length === 0 ? '' : `: ${firstNames(most)}`}${rest}`;
}

// The messages leave out what the file holds: it is made from transcripts.
function readShownLines(file) {
  let families;
  try {
    ({ families } = JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    throw new Error(`cannot read --shown-lines ${file} as JSON`);
  }
  const count = (value) => Number.isInteger(value) && value >= 0;
  const valid = Array.isArray(families) && families.every((entry) =>
    typeof entry?.family === 'string' && typeof entry.transcript === 'boolean' && count(entry.added)
    && (entry.unseen === null || (entry.transcript && entry.unseen <= entry.added))
    && Array.isArray(entry.files) && entry.files.every((name) => typeof name?.file === 'string' && count(name.unseen) && name.unseen > 0)
    && entry.files.reduce((sum, name) => sum + name.unseen, 0) === (entry.unseen ?? 0)
    && (entry.not_counted === undefined || (Array.isArray(entry.not_counted) && entry.not_counted.every((name) => typeof name === 'string'))));
  if (!valid) throw new Error(`--shown-lines ${file} is not a file that shown-lines.mjs wrote`);
  return families;
}

const NOT_COUNTED = 'What the auditors were shown was not counted: no transcripts were available, or the count failed. A file without a finding may not have been read.';
const SHOWN_MEANS = 'A line counts as shown when its text stands anywhere in what its tools returned, so the real number can be higher. Lines shorter than 10 characters, lines that only moved inside their file, `pnpm-lock.yaml` and binary images are not counted. A file named with a number was probably not read in full by that auditor.';

const shownEntries = (families, shown) => families.map((family) => {
  const entry = shown.find((one) => one.family === family);
  return `- ${entry === undefined ? `${family}: no numbers` : shownLinesText(entry)}`;
});

function shownLinesSection(families, shown) {
  const out = ['### Added lines never shown to an auditor', ''];
  if (shown === null) return [...out, NOT_COUNTED, ''];
  return [...out, SHOWN_MEANS, '', ...shownEntries(families, shown), ''];
}

// The same section for two runs: the lines of each run under its own label. `shown` holds one value for each run.
function twoRunShownSection(families, shown) {
  const out = ['### Added lines never shown to an auditor', ''];
  if (shown.some((one) => one !== undefined && one !== null)) out.push(SHOWN_MEANS, '');
  for (const [i, one] of shown.entries()) {
    if (one === undefined || one === null) out.push(`Run ${i + 1}: ${NOT_COUNTED}`, '');
    else out.push(`Run ${i + 1}:`, ...shownEntries(families, one), '');
  }
  return out;
}

const isBlind = (shown, family) => {
  const entry = shown?.find((one) => one.family === family);
  return entry?.added > 0 && entry.unseen === entry.added;
};

// What the verdict line says about auditors that were shown none of their lines, '' when there are none. `shownRuns` holds
// the value of each run, and an auditor counts only when that holds in every run.
function unseenText(families, shownRuns) {
  const blind = families.filter((family) => shownRuns.every((shown) => isBlind(shown, family)));
  if (blind.length === 0) return '';
  const [were, their] = blind.length === 1 ? ['was', 'its'] : ['were', 'their'];
  const names = blind.length > 5 ? '' : ` (${blind.join(', ')})`;
  return `, but ${plural(blind.length, 'auditor')} ${were} shown none of ${their} counted added lines${names}, so this does not fully cover ${their} rules`;
}

// What the verdict line says about families whose auditor sent neither a finding nor a clean line, '' when there are none.
// A note that starts with "Not covered" names rules that were not checked or changed files that no rule reads (node-packages.mjs writes them for Vue and Nuxt).
const NOT_COVERED = /^Not covered\b/;
function notCoveredText(run) {
  return run.notes.some((note) => NOT_COVERED.test(note)) ? ' for the rules that were checked; see the Not covered notes for what was not' : '';
}

function silentText(silent) {
  if (silent.length === 0) return '';
  return `, but ${silent.length} ${silent.length === 1 ? 'family' : 'families'} got no answer (${silent.join(', ')}), so this does not cover ${silent.length === 1 ? 'its' : 'their'} rules`;
}

// Opens the verdict when a run of two missed a family that the other run answered for. A family that both missed is for silentText.
function incompleteText(silent, audited) {
  const gaps = silent.flatMap((families, i) => {
    const only = families.filter((family) => !silent[1 - i].includes(family));
    if (only.length === 0) return [];
    const run = `run ${i + 1} gave no answer`;
    if (families.length === audited.length) return [run];
    return [`${run} for ${only.length > 5 ? `${only.length} families` : only.join(', ')}`];
  });
  return gaps.length === 0 ? '' : `audit incomplete, ${gaps.join(' and ')}: `;
}

function trialSection(trial) {
  const out = ['### Trial of candidate rules (does not count)', ''];
  out.push('These rules are candidates: nobody has made them active, and this run tries them on real code. Nothing in this section counts in the verdict or the severity totals, and nothing here is a reason to hold back a merge.', '');
  if (trial.unreadable !== undefined) {
    return [...out, `Families on trial: ${trial.families.join(', ')}.`, `The answers of the trial could not be used, so none of them is listed: ${proseText(trial.unreadable)}`, ''];
  }
  out.push(`Families on trial: ${trial.families.join(', ')}. ${plural(trial.findings.length, 'trial finding')}.`);
  if (trial.no_answer.length > 0) out.push(`No answer came for ${trial.no_answer.join(', ')}, so nobody knows what ${trial.no_answer.length === 1 ? 'its' : 'their'} candidate rules would report.`);
  out.push('');
  for (const g of groups(trial.findings)) {
    const f = g[0];
    const justified = f.justification ? ` Justification: "${proseText(flat(f.justification))}"` : '';
    out.push(`- ${g.map((one) => locationSpan(one.file, one.line)).join(', ')} - ${f.id} (${f.family}, ${f.keyword}, candidate) - ${proseText(flat(f.why))} Fix: ${proseText(flat(f.fix))}${justified}`);
  }
  if (trial.findings.length > 0) out.push('');
  if (trial.dropped.length > 0) out.push('Dropped from the trial:', '', ...trial.dropped.map((d) => `- ${proseText(d.id)} ${locationSpan(d.file, d.line)} - ${proseText(d.reason)}`), '');
  return out;
}

const count = (n) => n.toLocaleString('en-US');
const tokensText = (n) => (n === null ? 'tokens unknown' : `${count(n)} tokens`);
const timeText = (s) => (s === null ? 'time unknown' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

function costText(cost) {
  const total = (key) => (cost.some((entry) => entry[key] === null) ? null : cost.reduce((sum, entry) => sum + entry[key], 0));
  const parts = cost.map((entry, i) => `run ${i + 1}: ${tokensText(entry.tokens)}, ${timeText(entry.seconds)}`);
  if (cost.length > 1) parts.push(`total: ${tokensText(total('tokens'))}, ${timeText(total('seconds'))} (the run times added up, not elapsed time: the runs can overlap in time)`);
  return `Cost: ${parts.join('; ')}.`;
}

// The lines under the header of a report that names its runs: how many, why, who reported what, what they cost.
function runsLines(run, real) {
  const out = [`Runs: ${run.runs}. Why: ${proseText(run.runs_why)}`];
  if (run.runs === 2) {
    const by = (marks) => real.filter((f) => f.runs.join() === marks).length;
    out.push(`Reported by both runs: ${by('1,2')}. By run 1 only: ${by('1')}. By run 2 only: ${by('2')}.`);
  }
  if (run.cost !== undefined) out.push(costText(run.cost));
  return out;
}

// `shown` holds the families of a --shown-lines file, or null without one; undefined leaves the section out. `silent`
// holds the audited families that nobody answered for. In a report of two runs both are lists with one value for each run.
export function renderReport(result, overlay = null, shown = undefined, silent = []) {
  const { run } = result;
  const two = run.runs === 2;
  const shownRuns = two ? shown : [shown];
  const silentEvery = two ? silent[0].filter((family) => silent[1].includes(family)) : silent;
  const entries = new Map((overlay?.overlay ?? []).map((e) => [e.id, e]));
  const real = result.findings.filter((f) => f.kind === 'finding');
  const suggestions = result.findings.filter((f) => f.kind === 'suggestion');
  const out = [`## Kanon audit - ${proseText(run.base)}...${proseText(run.head)}`, ''];
  const runtimeText = run.runtime === undefined ? '' : ` Runtime: ${run.runtime} (${proseText(run.runtime_source)}).`;
  const smallText = run.small_tables === undefined ? '' : ` Small tables: ${run.small_tables.map(nameSpan).join(', ')}.`;
  const databaseText = run.database === undefined ? '' : ` Database: ${run.database} (${proseText(run.database_source)}).${smallText}`;
  const intro = `Mode: ${run.mode} (${proseText(run.mode_source)}). Framework: ${run.framework}.${runtimeText}${databaseText}`;
  out.push(
    run.mode === 'canon-first'
      ? `${intro} Canon-only review: the project's own conventions were not used as an excuse.`
      : `${intro} Overlay change and off rules are reported as suggestions, not findings.`
  );
  const nothing = run.families_audited.length === 0;
  out.push(`Families audited: ${nothing ? 'none' : run.families_audited.join(', ')}.`);
  if (nothing) out.push(result.trial === undefined ? 'Nothing was in scope for the Kanon: no audit ran.' : 'No active rule was checked; for the trial, see its section below.');
  else out.push('Severity comes from the keyword of the rule (MUST is high, SHOULD is med, MAY is low, and so is a SHOULD with a justification) and does not rank the effect on users.');
  for (const note of run.notes) out.push(`Note: ${proseText(note)}`);
  if (run.runs !== undefined) out.push(...runsLines(run, real));
  out.push('');
  const locations = (g) => g.map((f) => locationSpan(f.file, f.line)).join(', ');
  const onlyRun = (f) => (f.runs?.length === 1 ? ` Reported by run ${f.runs[0]} only.` : '');
  const body = (g) => {
    const f = g[0];
    let text = `- ${locations(g)} - ${f.id} (${f.family}, ${f.keyword}) - ${proseText(flat(f.why))} Fix: ${proseText(flat(f.fix))}`;
    if (f.justification) text += ` Justification: "${proseText(flat(f.justification))}"`;
    const entry = entries.get(f.id);
    if (f.overlay !== null && f.kind === 'finding') {
      text += ` Overlay entry: ${f.overlay}${entry?.rule ? ` (${proseText(flat(entry.rule))})` : ''}, still a finding in ${run.mode}.`;
    }
    return text + onlyRun(f);
  };
  const counts = {};
  for (const [severity, title] of [['high', 'High (MUST violations)'], ['med', 'Med (SHOULD deviations)'], ['low', 'Low (advisory or justified deviations)']]) {
    const items = real.filter((f) => f.severity === severity);
    counts[severity] = items.length;
    if (items.length === 0) continue;
    out.push(`### ${title}`, '', ...groups(items).map(body), '');
  }
  if (suggestions.length > 0) {
    out.push('### Suggestions (project rule wins)', '');
    for (const g of groups(suggestions)) {
      const f = g[0];
      const entry = entries.get(f.id);
      out.push(`- ${locations(g)} - ${f.id} (${f.family}, ${f.keyword}) - ${proseText(flat(f.why))} Project overlay: ${f.overlay}${entry?.rule ? ` (${proseText(flat(entry.rule))})` : ''}. Kanon fix: ${proseText(flat(f.fix))}${onlyRun(f)}`);
    }
    out.push('');
  }
  if (result.dropped.length > 0) {
    out.push('### Dropped', '', ...result.dropped.map((d) => `- ${proseText(d.id)} ${locationSpan(d.file, d.line)} - ${proseText(d.reason)}`), '');
  }
  const odd = [...new Set([...result.findings, ...result.dropped].map((x) => x.file))].filter(unusualName);
  if (odd.length > 0) {
    out.push(`### Unusual file names (${odd.length})`, '', 'These names hold control characters or a backtick, so they are shown JSON-escaped.', '');
    for (const name of odd) out.push(`- ${nameSpan(name)}`);
    out.push('');
  }
  if (!nothing && shownRuns.some((one) => one !== undefined)) out.push(...(two ? twoRunShownSection(run.families_audited, shown) : shownLinesSection(run.families_audited, shown)));
  if (result.trial !== undefined) out.push(...trialSection(result.trial));
  const total = real.length;
  const noResult = total === 0 && !nothing && silentEvery.length === run.families_audited.length;
  const incomplete = two ? incompleteText(silent, run.families_audited) : '';
  let verdict;
  if (total > 0) verdict = `${plural(total, 'finding')} (${counts.high} high / ${counts.med} med / ${counts.low} low)`;
  else if (nothing) verdict = 'nothing in scope';
  else if (noResult) verdict = 'no result: no family got an answer';
  else verdict = run.mode === 'canon-first' && incomplete === '' ? 'canon-compliant' : 'no findings';
  if (suggestions.length > 0) verdict += `, ${plural(suggestions.length, 'suggestion')}`;
  if (result.dropped.length > 0) verdict += `, ${result.dropped.length} dropped (see Dropped)`;
  out.push(`**Verdict:** ${incomplete}${verdict}${noResult ? '' : silentText(silentEvery)}${notCoveredText(run)}${unseenText(run.families_audited, shownRuns)}`, '');
  return out.join('\n');
}

// ---- CLI -----------------------------------------------------------------------------------

const TRIAL_FLAGS = ['trial', 'trial-references', 'trial-input']; // all three or none
class TrialArgumentError extends Error {} // stops the script before it removes an old output; any other bad argument stops it after
const badValue = (key, message) => (TRIAL_FLAGS.includes(key) ? new TrialArgumentError(message) : new Error(message));

// Given once for each run: the keys of the lists that hold them.
const RUN_LISTS = { input: 'inputs', 'shown-lines': 'shownLines', cost: 'costs' };

function parseArgs(argv) {
  const args = { references: [], notes: [], worktree: false, inputs: [], shownLines: [], costs: [] };
  const flags = new Set(['framework', 'references', 'kanon-yml', 'kanon-yml-from', 'base', 'head', 'repo', 'out-json', 'out-report', 'families', 'note', 'runs', 'runs-why', ...Object.keys(RUN_LISTS), ...TRIAL_FLAGS]);
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]?.replace(/^--/, '');
    if (argv[i] === '--worktree') {
      if (args.worktree) throw new Error('--worktree given twice');
      args.worktree = true;
      continue;
    }
    if (!argv[i]?.startsWith('--') || !flags.has(key) || argv[i + 1] === undefined) {
      throw badValue(key, `bad argument ${JSON.stringify(argv[i])}; see the usage at the top of findings.mjs`);
    }
    if (argv[i + 1].startsWith('--')) throw badValue(key, `--${key} has no value (got ${JSON.stringify(argv[i + 1])})`);
    if (key !== 'references' && key !== 'note' && !Object.hasOwn(RUN_LISTS, key)) {
      if (seen.has(key)) throw badValue(key, `--${key} given twice`);
      seen.add(key);
    }
    if (key === 'references') args.references.push(argv[i + 1]);
    else if (key === 'note') args.notes.push(argv[i + 1]);
    else if (Object.hasOwn(RUN_LISTS, key)) args[RUN_LISTS[key]].push(argv[i + 1]);
    else args[key] = argv[i + 1];
    i += 1;
  }
  for (const key of ['framework', 'base', 'head', 'input', 'out-json', 'out-report', 'families']) {
    if (key === 'input' ? args.inputs.length === 0 : args[key] === undefined) throw new Error(`missing --${key}`);
  }
  if (args['kanon-yml-from'] !== undefined && args['kanon-yml'] === undefined) throw new Error('--kanon-yml-from needs --kanon-yml');
  args.repo = args.repo ?? '.';
  if (args.references.length === 0) throw new Error('missing --references');
  if (!Object.hasOwn(FRAMEWORK_FAMILIES, args.framework)) throw new Error('--framework must be laravel, symfony, php, nextjs, node, nestjs, vue or nuxt');
  const known = FRAMEWORK_FAMILIES[args.framework];
  args.familyList = [];
  if (args.families !== 'none') {
    for (const name of args.families.split(',').map((s) => s.trim())) {
      // A runtime or database family passes here; run() checks it against the keys of .ai/kanon.yml.
      if (!known.includes(name) && !RUNTIME_FAMILY_NAMES.has(name) && !DATABASE_FAMILY_NAMES.has(name)) throw new Error(`--families: "${name}" is not a ${args.framework} family (one of ${known.join(', ')}, or none)`);
      if (!args.familyList.includes(name)) args.familyList.push(name);
    }
  }
  const lacking = TRIAL_FLAGS.filter((key) => args[key] === undefined);
  if (lacking.length > 0 && lacking.length < TRIAL_FLAGS.length) throw new TrialArgumentError(`a trial needs --trial, --trial-references and --trial-input together: missing --${lacking.join(' and --')}`);
  if (lacking.length === 0) args.trialList = [...new Set(args.trial.split(',').map((s) => s.trim()))];
  checkRuns(args);
  return args;
}

// --runs and --runs-why go together, and each run has its own --input and, when given, its own --shown-lines and --cost.
function checkRuns(args) {
  if ((args.runs === undefined) !== (args['runs-why'] === undefined)) throw new Error('--runs and --runs-why go together');
  if (args.runs === undefined) {
    for (const [flag, list] of Object.entries(RUN_LISTS)) {
      if (args[list].length > 1) throw new Error(`--${flag} given twice: two audit runs need --runs 2 and --runs-why`);
    }
    return;
  }
  if (!['1', '2'].includes(args.runs)) throw new Error('--runs must be 1 or 2');
  if (args['runs-why'] === '') throw new Error('--runs-why must not be empty');
  const runs = Number(args.runs);
  if (args.inputs.length !== runs) throw new Error(`--runs ${runs} needs ${plural(runs, '--input file')}, got ${args.inputs.length}`);
  for (const flag of ['shown-lines', 'cost']) {
    const given = args[RUN_LISTS[flag]].length;
    if (given !== 0 && given !== runs) throw new Error(`--${flag}: give it once for each --input (${runs}) or not at all, got ${given}`);
  }
  args.costList = args.costs.map((value) => {
    const [, tokens, seconds] = /^(\d{1,15}|unknown),(\d{1,15}|unknown)$/.exec(value) ?? [];
    if (tokens === undefined) throw new Error(`--cost ${value} is not <tokens|unknown>,<seconds|unknown>`);
    return { tokens: tokens === 'unknown' ? null : Number(tokens), seconds: seconds === 'unknown' ? null : Number(seconds) };
  });
}

// What stands in every rule file that trial.mjs writes, and in no reference file: a reference file holds active rules.
export const trialMarker = (family) => `<!-- The candidate rules of kanon/catalog/${family}.json, written by trial.mjs for a trial. None of them is active. -->`;

// The files of a folder that trial.mjs wrote, as family => text. Throws for a folder that holds anything else.
export function readTrialFolder(dir) {
  let names;
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.md')).sort();
  } catch (error) {
    throw new Error(`cannot read --trial-references ${dir}: ${error.message}`);
  }
  if (names.length === 0) throw new Error(`--trial-references ${dir} holds no rule file: write it with trial.mjs`);
  return new Map(names.map((name) => {
    const text = readFileSync(path.join(dir, name), 'utf8');
    if (!text.split('\n').includes(trialMarker(name.slice(0, -3)))) throw new Error(`--trial-references ${dir} holds ${name}, which trial.mjs did not write: name the folder that it wrote`);
    return [name.slice(0, -3), text];
  }));
}

// What the report and stderr say about the families in `silent`, which nobody answered for. `own`: the lines name their auditors.
function silentWording(silent, own, lines, rules) {
  const [their, auditor] = silent.length === 1 ? ['its', 'auditor'] : ['their', 'auditors'];
  const unknown = `so nobody knows whether ${their} rules are kept.`;
  const cited = silent.filter((family) => lines.some((line) => rules.get(line.id)?.family === family)); // only with auditor lines
  return {
    stderr: own ? `no answer for ${silent.join(', ')} from ${their} own ${auditor}` : `no finding and no clean line for ${silent.join(', ')}`,
    note: own
      ? `No answer for ${silent.join(', ')} came from ${their} own ${auditor}, ${unknown}${cited.length > 0 ? ` What this report lists for ${cited.join(', ')} came from another auditor.` : ''}`
      : `No finding and no clean line came back for ${silent.join(', ')}, ${unknown}`,
  };
}

// What the three trial arguments name: the candidate rules and the text of the trial auditors' answers.
function trialArguments(args) {
  const active = parseRules(args.references); // a folder that cannot be read is an ordinary error
  try {
    return readTrialArguments(args, active);
  } catch (error) {
    throw new TrialArgumentError(error.message);
  }
}

function readTrialArguments(args, active) {
  const dir = args['trial-references'];
  const have = [...readTrialFolder(dir).keys()];
  for (const family of args.trialList) {
    if (!have.includes(family)) throw new Error(`--trial: ${dir} holds no rules for "${family}" (it holds ${have.join(', ')}): write the folder with trial.mjs`);
  }
  const rules = parseRules([dir]);
  const both = [...rules.keys()].find((id) => active.has(id));
  if (both !== undefined) throw new Error(`--trial-references holds ${both}, which is an active rule in --references: write the folder again with trial.mjs, from the same commit as the skills`);
  try {
    return { rules, text: readFileSync(args['trial-input'], 'utf8') };
  } catch (error) {
    throw new Error(`cannot read --trial-input ${args['trial-input']}: ${error.message}`);
  }
}

// A first, lenient pass over argv: the paths named by --out-json, --out-report, --input, --kanon-yml, --shown-lines and --trial-input.
// `inputs` and `shown` hold the paths of every run. `none` names no file when there are two runs.
function pathsIn(argv) {
  const paths = { inputs: [], shown: [] };
  const runs = argv.filter((arg) => arg === '--input').length;
  for (const [i, arg] of argv.entries()) {
    const key = arg.replace(/^--/, '');
    if (!(arg.startsWith('--') && ['out-json', 'out-report', 'input', 'kanon-yml', 'shown-lines', 'trial-input'].includes(key) && typeof argv[i + 1] === 'string' && !argv[i + 1].startsWith('--'))) continue;
    if (key === 'input') paths.inputs.push(path.resolve(argv[i + 1]));
    else if (key === 'shown-lines') {
      if (runs < 2 || argv[i + 1] !== 'none') paths.shown.push(path.resolve(argv[i + 1]));
    } else paths[key] = path.resolve(argv[i + 1]);
  }
  return paths;
}

// `options.schemaPath` is for tests. Exit 0 ok, 1 output failed the schema or an unexpected error, 2 bad input.
export function main(argv, options = {}) {
  try {
    return run(argv, options);
  } catch (error) {
    console.error(`findings.mjs: unexpected error: ${String(error?.message ?? error).split('\n')[0]}`);
    return 1;
  }
}

function run(argv, options) {
  const named = pathsIn(argv);
  const outs = ['out-json', 'out-report'].filter((k) => named[k] !== undefined);
  const clash = outs.find((k) => [...named.inputs, ...named.shown, named['kanon-yml'], named['trial-input'], ...outs.filter((o) => o !== k).map((o) => named[o])].some((other) => other === named[k]));
  if (clash !== undefined) {
    console.error(`findings.mjs: --${clash} resolves to the same path as another file argument (${named[clash]}); nothing was changed`);
    return 2;
  }
  const twice = named.inputs.find((file, i) => named.inputs.indexOf(file) !== i);
  if (twice !== undefined) {
    console.error(`findings.mjs: --input names the same file twice (${twice}): each run has an auditor file of its own; nothing was changed`);
    return 2;
  }
  const trialInput = named.inputs.find((file) => file === named['trial-input']);
  if (trialInput !== undefined) {
    console.error(`findings.mjs: --trial-input resolves to the same path as --input (${trialInput}): keep the lines of the trial auditors in a file of their own; nothing was changed`);
    return 2;
  }
  let trial = null;
  if (argv.some((arg) => TRIAL_FLAGS.includes(arg.replace(/^--/, '')) && arg.startsWith('--'))) {
    try {
      trial = trialArguments(parseArgs(argv));
    } catch (error) {
      // An ordinary error comes up again below, after the old outputs are gone: a stale report must not pass for a new one.
      if (error instanceof TrialArgumentError) {
        console.error(`findings.mjs: ${error.message}; nothing was changed`);
        return 2;
      }
    }
  }
  for (const key of outs) {
    try {
      rmSync(named[key], { force: true });
    } catch (error) {
      console.error(`findings.mjs: cannot remove the old output ${named[key]}: ${error.message}`);
      return 2;
    }
  }
  let args;
  let result;
  let silent = []; // with two runs, the list of each run
  let noAnswer; // what stderr says about them
  let overlay = null;
  let shown;
  try {
    args = parseArgs(argv);
    const twoRuns = args.inputs.length === 2;
    // Without a file a run has no numbers: none at all in a commit audit, and not counted in any other.
    const shownOf = (file) => {
      if (file !== undefined && !(twoRuns && file === 'none')) return readShownLines(file);
      return args.worktree || args.base !== args.head ? null : undefined;
    };
    shown = twoRuns ? [shownOf(args.shownLines[0]), shownOf(args.shownLines[1])] : shownOf(args.shownLines[0]);
    // The overlay is read before the rules: its `database` key says which engine's files to read. What is wrong with it
    // is reported after what is wrong with the references.
    let text;
    let overlayError = null;
    if (args['kanon-yml'] !== undefined) {
      try {
        if (!existsSync(args['kanon-yml'])) throw new Error(`--kanon-yml file does not exist: ${args['kanon-yml']}`);
        text = readFileSync(args['kanon-yml'], 'utf8');
        overlay = parseKanonYml(text);
      } catch (error) {
        overlayError = error;
      }
    }
    const database = databaseOf(overlay, args.framework);
    const engine = database === null ? [] : DATABASES[database].families;
    const rules = parseRules(args.references, new Set([...DATABASE_FAMILY_NAMES].filter((f) => !engine.includes(f))));
    const have = loadedFamilies(rules);
    const missing = FRAMEWORK_FAMILIES[args.framework].filter((f) => !have.has(f));
    if (missing.length > 0) {
      throw new Error(`the --references folders hold no rules for ${missing.join(', ')}: pass every folder a ${args.framework} audit needs (${REFERENCE_HINT[args.framework]})`);
    }
    let modeSource = `default: no .ai/kanon.yml at ${args.base}`;
    let runtimeSource;
    let databaseSource;
    const notes = [...args.notes];
    if (overlayError !== null) throw overlayError;
    if (overlay !== null) {
      const from = args['kanon-yml-from'] ?? `.ai/kanon.yml at ${args.base}`;
      modeSource =
        text.trim() === ''
          ? `${from} is empty, canon-first by default`
          : overlay.mode === null
            ? `${from} has no mode key, canon-first by default`
            : from;
      if (overlay.runtime !== null) {
        const wanted = RUNTIMES[overlay.runtime];
        if (wanted.framework !== args.framework) {
          throw new Error(`${from} sets runtime ${overlay.runtime}, a ${wanted.framework} runtime, but this is a ${args.framework} audit: fix the key or the audit`);
        }
        // As for a database below: the file says whether the skill is installed, and its rules whether one is active.
        const lacking = wanted.families.filter((f) => !args.references.some((dir) => existsSync(path.join(dir, `${f}.md`))));
        const empty = wanted.families.filter((f) => !lacking.includes(f) && !have.has(f));
        const asked = (families) => families.some((f) => args.familyList.includes(f));
        if (asked(lacking)) {
          throw new Error(`${from} sets runtime ${overlay.runtime}, but the --references folders hold no rules for ${lacking.join(', ')}: pass the references folder of ${wanted.skill}`);
        }
        if (asked(empty)) {
          throw new Error(`${from} sets runtime ${overlay.runtime}, but ${empty.join(', ')} holds no active rule yet: leave it out of --families`);
        }
        if (lacking.length > 0) notes.push(`runtime ${overlay.runtime} is set in ${from}, but the rules of ${wanted.skill} are not installed: no runtime family was audited`);
        if (empty.length > 0) notes.push(`runtime ${overlay.runtime} is set in ${from}, but ${wanted.skill} holds no active rule yet: no runtime rule was checked`);
        runtimeSource = from;
      }
      if (database !== null) {
        const wanted = DATABASES[database];
        // Whether a skill is installed is a question about its file, not about rules: an engine can hold none yet.
        const lacking = wanted.families.filter((f) => !args.references.some((dir) => existsSync(path.join(dir, `${f}.md`))));
        const asked = wanted.families.filter((f) => args.familyList.includes(f));
        if (asked.some((f) => lacking.includes(f))) {
          throw new Error(`${from} sets database ${database}, but the --references folders hold no rules for ${lacking.join(', ')}: pass the references folder of ${wanted.skill}`);
        }
        const empty = asked.filter((f) => !have.has(f));
        if (empty.length > 0) {
          throw new Error(`${from} sets database ${database}, but ${empty.join(', ')} holds no active rule yet: leave it out of --families`);
        }
        if (lacking.length > 0) notes.push(`database ${database} is set in ${from}, but the rules of ${wanted.skill} are not installed: no database rule was checked`);
        if (lacking.length < wanted.families.length && !wanted.families.some((f) => have.has(f))) {
          notes.push(`database ${database} is set in ${from}, but ${wanted.skill} holds no active rule yet: no database rule was checked`);
        }
        databaseSource = from;
      }
      for (const entry of overlay.overlay) {
        if (!rules.has(entry.id)) notes.push(`overlay entry ${entry.id} names no rule in the references`);
      }
    }
    for (const name of args.familyList.filter((f) => RUNTIME_FAMILY_NAMES.has(f))) {
      if (overlay?.runtime == null || !RUNTIMES[overlay.runtime].families.includes(name)) {
        throw new Error(`--families: "${name}" is a runtime family: it is audited only when .ai/kanon.yml sets its runtime (${overlay?.runtime ?? 'no runtime key was read'})`);
      }
    }
    for (const name of args.familyList.filter((f) => DATABASE_FAMILY_NAMES.has(f))) {
      if (!DATABASE_FRAMEWORKS.includes(args.framework)) {
        throw new Error(`--families: "${name}" is a database family, and a ${args.framework} audit reads no database rule`);
      }
      if (database === null || !DATABASES[database].families.includes(name)) {
        throw new Error(`--families: "${name}" is a database family: it is audited only when .ai/kanon.yml sets its database (${database ?? 'no database key was read'})`);
      }
    }
    // One answer for each run: the auditor lines of two files would clash if they were joined.
    const answers = args.inputs.map((input) => readAnswers(readFileSync(input, 'utf8'), input, args.familyList, rules, '--families'));
    // The report and stderr name a family without an answer. A family that one run answered for is covered by that run.
    const wording = (families, answered) => silentWording(families, answered.some(({ auditors }) => auditors.length > 0), answered.flatMap(({ lines }) => lines), rules);
    if (!twoRuns) {
      silent = answers[0].silent;
      if (silent.length > 0) {
        const said = wording(silent, answers);
        noAnswer = said.stderr;
        notes.push(said.note);
      }
    } else {
      silent = answers.map((answer) => answer.silent);
      const both = silent[0].filter((family) => silent[1].includes(family));
      if (both.length > 0) notes.push(silentWording(both, answers.every(({ auditors }) => auditors.length > 0), answers.flatMap(({ lines }) => lines), rules).note);
      for (const [i, families] of silent.entries()) {
        const only = families.filter((family) => !silent[1 - i].includes(family));
        const cited = only.filter((family) => answers[i].lines.some((line) => rules.get(line.id)?.family === family)); // sent by another auditor of that run
        if (only.length > 0) notes.push(`No answer for ${only.join(', ')} came in run ${i + 1}, so what this report has for ${only.join(', ')} comes from run ${2 - i}.${cited.length > 0 ? ` What run ${i + 1} lists for ${cited.join(', ')} came from another auditor.` : ''}`);
      }
      const named = answers.flatMap((answer, i) => (answer.silent.length === 0 ? [] : [`run ${i + 1}: ${wording(answer.silent, [answer]).stderr}`]));
      if (named.length > 0) noAnswer = named.join('; ');
    }
    checkRepo({ repo: args.repo, head: args.head, worktree: args.worktree });
    const readFileLines = makeLineReader({ repo: args.repo, head: args.head, worktree: args.worktree });
    const built = answers.map(({ lines }) => buildFindings({
      readFileLines,
      framework: args.framework,
      rules,
      overlay,
      lines,
      base: args.base,
      head: args.head,
      modeSource,
      families: args.familyList,
      notes,
      runtimeSource,
      databaseSource,
    }));
    result = twoRuns ? { ...built[0], ...mergeRuns(built, rules) } : built[0];
    if (args.runs !== undefined) result.run = { ...result.run, runs: Number(args.runs), runs_why: args['runs-why'], ...(args.costList.length === 0 ? {} : { cost: args.costList }) };
    // The report can be posted, so it names the file of the trial answers and not its folder.
    if (trial !== null) result.trial = buildTrial({ ...trial, framework: args.framework, families: args.trialList, file: path.basename(args['trial-input']), base: args.base, head: args.head, readFileLines });
  } catch (error) {
    console.error(`findings.mjs: ${error.message}`);
    return 2;
  }
  try {
    writeFileSync(args['out-json'], JSON.stringify(result, null, 2) + '\n');
  } catch (error) {
    console.error(`findings.mjs: cannot write ${args['out-json']}: ${error.message}`);
    return 2;
  }
  const errors = validateFindingsFile(args['out-json'], options.schemaPath);
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    rmSync(args['out-json'], { force: true });
    return 1;
  }
  try {
    writeFileSync(args['out-report'], renderReport(result, overlay, shown, silent));
  } catch (error) {
    console.error(`findings.mjs: cannot write ${args['out-report']}: ${error.message}`);
    return 2;
  }
  if (noAnswer !== undefined) console.error(`findings.mjs: ${noAnswer}: ask the auditor of each for its lines and run this again; the report says that they got no answer`);
  if (result.trial?.unreadable !== undefined) console.error(`findings.mjs: the trial answers could not be used: ${result.trial.unreadable}: ask that trial auditor again and run this again; the audit itself is written`);
  if (result.trial?.no_answer.length > 0) console.error(`findings.mjs: no answer for the trial of ${result.trial.no_answer.join(', ')}: ask the trial auditor of each for its lines and run this again`);
  return 0;
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
