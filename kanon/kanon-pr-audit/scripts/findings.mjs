#!/usr/bin/env node
// Kanon PR audit synthesis: turns the auditors' JSON lines into findings.json and the markdown report.
//
//   node findings.mjs --framework laravel|symfony --references <dir> [--references <dir>...]
//     [--kanon-yml <file>] --base <sha> --head <sha> --input <auditor.jsonl>
//     --out-json <file> --out-report <file>
//
// Plain node, no packages. Exit 0 on success, 1 when the output fails the schema, 2 on bad input.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_PATH = path.join(HERE, '..', 'references', 'findings.schema.json');

const BOLD_KEYWORD = /\*\*(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY)\*\*/;
const RULE_LINE = /^(?:- |\d+\. )`([A-Z]+-[0-9]{3})`/;

export const FRAMEWORK_FAMILIES = {
  laravel: [
    'architecture', 'authorization', 'filament', 'http-api', 'integrations', 'isolation',
    'models-domain', 'orchestration-di', 'performance', 'persistence', 'php-core', 'reliability', 'testing',
  ],
  symfony: ['symfony', 'php-core', 'reliability'],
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
export function validateFindingsFile(file) {
  let value;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return [`${file}: not readable as JSON: ${error.message}`];
  }
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  return validate(schema, value).map((e) => `${file}: ${pathText(e.path)}: ${e.message}`);
}

// ---- rules from the generated references --------------------------------------------------

// Returns Map id -> { family, keyword | null }. Family is the reference file name without .md.
export function parseRules(dirs) {
  const rules = new Map();
  for (const dir of dirs) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
      const family = name.slice(0, -3);
      for (const line of readFileSync(path.join(dir, name), 'utf8').split('\n')) {
        const m = RULE_LINE.exec(line);
        if (m === null || rules.has(m[1])) continue;
        rules.set(m[1], { family, keyword: BOLD_KEYWORD.exec(line)?.[1] ?? null });
      }
    }
  }
  return rules;
}

// ---- .ai/kanon.yml subset ------------------------------------------------------------------

const YAML_WORDS = new Set(['off', 'on', 'yes', 'no', 'true', 'false', 'y', 'n', 'null', '~']);
const UNSAFE_CHARS = /[\u0085\u2028\u2029\r\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

function scalar(raw, n) {
  const fail = (why) => {
    throw new Error(`.ai/kanon.yml line ${n}: ${why}`);
  };
  const text = raw.trim();
  if (text === '') fail('missing value');
  if (text.startsWith("'")) {
    const m = /^'((?:[^']|'')*)'(?:\s+#.*)?$/.exec(text);
    if (m === null) fail('bad single-quoted value');
    return m[1].replaceAll("''", "'");
  }
  if (text.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\["\\])*)"(?:\s+#.*)?$/.exec(text);
    if (m === null) fail('bad double-quoted value (only \\" and \\\\ escapes are allowed)');
    return m[1].replace(/\\(["\\])/g, '$1');
  }
  if (/\s|: /.test(text) || text.includes(' #')) fail('a value with a space, ": " or " #" must be quoted');
  if (/^[[\]{}&*!|>%@`]/.test(text)) fail('unsupported YAML syntax');
  if (YAML_WORDS.has(text.toLowerCase())) fail(`quote ${JSON.stringify(text)}: some YAML readers read it as a boolean or null`);
  return text;
}

// Returns { mode: string | null, overlay: [{ id, effect, rule?, evidence }] }. Throws on anything outside the subset.
export function parseKanonYml(text) {
  const out = { mode: null, overlay: [] };
  let section = null;
  let item = null;
  let listKey = null;
  let seenOverlay = false;
  for (const [i, line] of text.replace(/\n$/, '').split('\n').entries()) {
    const n = i + 1;
    const fail = (why) => {
      throw new Error(`.ai/kanon.yml line ${n}: ${why}`);
    };
    if (line.includes('\t')) fail('tabs are not allowed, use spaces');
    if (UNSAFE_CHARS.test(line)) fail('a character outside the printable set (or a carriage return) is not allowed');
    if (line.trim() === '' || /^\s*#/.test(line)) continue;
    let m;
    if ((m = /^mode:(?:\s+(.*))?$/.exec(line))) {
      if (out.mode !== null) fail('mode appears twice');
      const value = scalar(m[1] ?? '', n);
      if (value !== 'canon-first' && value !== 'project-first') fail(`mode must be canon-first or project-first (got ${JSON.stringify(value)})`);
      out.mode = value;
      section = 'mode';
    } else if (/^overlay:\s*(#.*)?$/.test(line)) {
      if (seenOverlay) fail('overlay appears twice');
      seenOverlay = true;
      section = 'overlay';
    } else if (section === 'overlay' && (m = /^ {2}- ([a-z]+):(?:\s+(.*))?$/.exec(line))) {
      item = {};
      out.overlay.push(item);
      listKey = null;
      setKey(item, m[1], m[2], n);
      if (m[2] === undefined || m[2] === '') listKey = m[1];
    } else if (section === 'overlay' && item !== null && (m = /^ {4}([a-z]+):(?:\s+(.*))?$/.exec(line))) {
      listKey = null;
      setKey(item, m[1], m[2], n);
      if (m[2] === undefined || m[2] === '') listKey = m[1];
    } else if (section === 'overlay' && listKey === 'evidence' && (m = /^ {6}- (.*)$/.exec(line))) {
      item.evidence.push(scalar(m[1], n));
    } else {
      fail('not in the supported .ai/kanon.yml subset');
    }
  }
  for (const [i, entry] of out.overlay.entries()) {
    for (const key of ['id', 'effect']) {
      if (typeof entry[key] !== 'string') throw new Error(`.ai/kanon.yml overlay item ${i + 1}: missing ${key}`);
    }
  }
  return out;

  function setKey(target, key, raw, n) {
    if (!['id', 'effect', 'rule', 'evidence'].includes(key)) {
      throw new Error(`.ai/kanon.yml line ${n}: unknown key "${key}"`);
    }
    if (key === 'evidence' && (raw === undefined || raw === '')) {
      target.evidence = [];
      return;
    }
    const value = scalar(raw ?? '', n);
    if (key === 'effect' && !['adopt', 'change', 'off'].includes(value)) {
      throw new Error(`.ai/kanon.yml line ${n}: effect must be adopt, change or off (got ${JSON.stringify(value)})`);
    }
    target[key] = value;
  }
}

// ---- classification ------------------------------------------------------------------------

export function moduleOf(file) {
  const f = file.replace(/^\.\//, '');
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

// Reads the auditors' JSON lines. A malformed line throws an error naming the input file and line number.
export function readAuditorLines(text, file) {
  const out = [];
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
    for (const key of ['id', 'file', 'why', 'fix']) {
      if (typeof value[key] !== 'string' || value[key] === '') throw new Error(`${where}: "${key}" must be a non-empty string`);
    }
    if (!Number.isInteger(value.line)) throw new Error(`${where}: "line" must be an integer`);
    if ('justification' in value && typeof value.justification !== 'string') throw new Error(`${where}: "justification" must be a string`);
    out.push(value);
  }
  return out;
}

// Builds the findings file value. `overlay` is the parsed .ai/kanon.yml or null when there is none.
export function buildFindings({ framework, rules, overlay, lines, base, head, modeSource }) {
  const mode = overlay?.mode ?? 'canon-first';
  const effects = new Map((overlay?.overlay ?? []).map((e) => [e.id, e]));
  const families = new Set(FRAMEWORK_FAMILIES[framework]);
  const findings = [];
  const dropped = [];
  const seen = new Set();
  for (const line of lines) {
    const key = `${line.id}\u0000${line.file}\u0000${line.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const drop = (reason) => dropped.push({ id: line.id, file: line.file, line: line.line, reason });
    const rule = rules.get(line.id);
    if (rule === undefined) {
      drop('ID is in no reference');
    } else if (!families.has(rule.family)) {
      drop(`family ${rule.family} is not part of a ${framework} audit`);
    } else if (rule.keyword === null) {
      drop(`rule has no MUST, SHOULD or MAY keyword in ${rule.family}`);
    } else {
      const entry = effects.get(line.id);
      const effect = entry?.effect ?? null;
      const finding = {
        id: line.id,
        family: rule.family,
        file: line.file,
        line: line.line,
        module: moduleOf(line.file),
        keyword: rule.keyword,
        severity: severityOf(rule.keyword, line.justification),
        kind: mode === 'project-first' && (effect === 'change' || effect === 'off') ? 'suggestion' : 'finding',
        overlay: effect,
        why: line.why,
        fix: line.fix,
      };
      if (line.justification) finding.justification = line.justification;
      findings.push(finding);
    }
  }
  return {
    run: { mode, mode_source: modeSource, framework, base, head },
    findings,
    dropped,
  };
}

// ---- report --------------------------------------------------------------------------------

function groups(items) {
  const byKey = new Map();
  for (const f of items) {
    const key = `${f.id}\u0000${f.why}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(f);
  }
  return [...byKey.values()];
}

export function renderReport(result, overlay = null) {
  const { run } = result;
  const entries = new Map((overlay?.overlay ?? []).map((e) => [e.id, e]));
  const real = result.findings.filter((f) => f.kind === 'finding');
  const suggestions = result.findings.filter((f) => f.kind === 'suggestion');
  const out = [`## Kanon audit - ${run.base}...${run.head}`, ''];
  const intro = `Mode: ${run.mode} (${run.mode_source}). Framework: ${run.framework}.`;
  out.push(
    run.mode === 'canon-first'
      ? `${intro} Canon-only review: the project's own conventions were not used as an excuse.`
      : `${intro} Overlay change and off rules are reported as suggestions, not findings.`,
    ''
  );
  const locations = (g) => g.map((f) => `\`${f.file}:${f.line}\``).join(', ');
  const body = (g) => {
    const f = g[0];
    let text = `- ${locations(g)} - ${f.id} (${f.family}, ${f.keyword}) - ${f.why} Fix: ${f.fix}`;
    if (f.justification) text += ` Justification: "${f.justification}"`;
    const entry = entries.get(f.id);
    if (f.overlay !== null && f.kind === 'finding') {
      text += ` Overlay entry: ${f.overlay}${entry?.rule ? ` (${entry.rule})` : ''}, still a finding in ${run.mode}.`;
    }
    return text;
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
      out.push(`- ${locations(g)} - ${f.id} (${f.family}, ${f.keyword}) - ${f.why} Project overlay: ${f.overlay}${entry?.rule ? ` (${entry.rule})` : ''}. Kanon fix: ${f.fix}`);
    }
    out.push('');
  }
  if (result.dropped.length > 0) {
    out.push('### Dropped', '', ...result.dropped.map((d) => `- ${d.id} \`${d.file}:${d.line}\` - ${d.reason}`), '');
  }
  const total = real.length;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const verdict =
    total === 0
      ? 'canon-compliant'
      : `${plural(total, 'finding')} (${counts.high} high / ${counts.med} med / ${counts.low} low)`;
  out.push(`**Verdict:** ${verdict}${suggestions.length > 0 ? `, ${plural(suggestions.length, 'suggestion')}` : ''}`, '');
  return out.join('\n');
}

// ---- CLI -----------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { references: [] };
  const flags = new Set(['framework', 'references', 'kanon-yml', 'base', 'head', 'input', 'out-json', 'out-report']);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!argv[i]?.startsWith('--') || !flags.has(key) || argv[i + 1] === undefined) {
      throw new Error(`bad argument ${JSON.stringify(argv[i])}; see the usage at the top of findings.mjs`);
    }
    if (key === 'references') args.references.push(argv[i + 1]);
    else args[key] = argv[i + 1];
  }
  for (const key of ['framework', 'base', 'head', 'input', 'out-json', 'out-report']) {
    if (args[key] === undefined) throw new Error(`missing --${key}`);
  }
  if (args.references.length === 0) throw new Error('missing --references');
  if (!(args.framework in FRAMEWORK_FAMILIES)) throw new Error('--framework must be laravel or symfony');
  return args;
}

export function main(argv) {
  let args;
  let result;
  let overlay = null;
  try {
    args = parseArgs(argv);
    let modeSource = `default: no .ai/kanon.yml at ${args.base}`;
    if (args['kanon-yml'] !== undefined) {
      if (!existsSync(args['kanon-yml'])) throw new Error(`--kanon-yml file does not exist: ${args['kanon-yml']}`);
      const text = readFileSync(args['kanon-yml'], 'utf8');
      overlay = parseKanonYml(text);
      modeSource =
        text.trim() === ''
          ? `.ai/kanon.yml at ${args.base} is empty, canon-first by default`
          : overlay.mode === null
            ? `.ai/kanon.yml at ${args.base} has no mode key, canon-first by default`
            : `.ai/kanon.yml at ${args.base}`;
    }
    const lines = readAuditorLines(readFileSync(args.input, 'utf8'), args.input);
    result = buildFindings({
      framework: args.framework,
      rules: parseRules(args.references),
      overlay,
      lines,
      base: args.base,
      head: args.head,
      modeSource,
    });
  } catch (error) {
    console.error(`findings.mjs: ${error.message}`);
    return 2;
  }
  writeFileSync(args['out-json'], JSON.stringify(result, null, 2) + '\n');
  const errors = validateFindingsFile(args['out-json']);
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    return 1;
  }
  writeFileSync(args['out-report'], renderReport(result, overlay));
  return 0;
}

const isMain = import.meta.main ?? (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
