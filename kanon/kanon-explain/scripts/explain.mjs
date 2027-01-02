#!/usr/bin/env node
// Kanon explain: attaches each rule's catalog why, examples and Codyssey sources to the rules of a findings file.
//
//   node explain.mjs --findings <findings.json> --catalog <kanon/catalog dir> --out-json <explanations.json> --out-report <explanations.md>
//
// Plain node, no packages, no network. Exit 0 ok, 1 unexpected error or own output failing its schema, 2 bad input.
// Needs kanon-pr-audit installed next to this skill: it validates the findings file with that skill's schema.
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { locationSpan, nameSpan, proseText, unusualName, validate, validateFindingsFile } from '../../kanon-pr-audit/scripts/findings.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_PATH = path.join(HERE, '..', 'references', 'explanations.schema.json');
const FLAGS = ['findings', 'catalog', 'out-json', 'out-report'];
const SEVERITY_RANK = { high: 0, med: 1, low: 2 };
export const NO_SOURCE = 'No Codyssey source yet.';

// Plain code-unit order, so the output does not depend on the locale.
const byteOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Reads the family files that have a row in families.json and indexes the entries by ID. Throws on bad input. A file
// without a row is left alone: an install can leave the file of a family that was split or renamed.
export function loadCatalog(dir) {
  let present;
  try {
    present = readdirSync(dir);
  } catch (error) {
    throw new Error(`cannot read the catalog folder ${dir}: ${error.message}`);
  }
  const rowsFile = path.join(dir, 'families.json');
  let rows;
  try {
    rows = JSON.parse(readFileSync(rowsFile, 'utf8'));
  } catch (error) {
    throw new Error(`${rowsFile}: not readable as JSON: ${error.message}`);
  }
  if (!Array.isArray(rows)) throw new Error(`${rowsFile}: expected a list of families`);
  const listed = new Set(rows.map((row) => `${row?.family}.json`));
  const names = present.filter((n) => listed.has(n)).sort(byteOrder);
  const index = new Map();
  for (const name of names) {
    const file = path.join(dir, name);
    let data;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`${file}: not readable as JSON: ${error.message}`);
    }
    for (const section of Array.isArray(data?.sections) ? data.sections : []) {
      for (const entry of Array.isArray(section?.entries) ? section.entries : []) {
        if (typeof entry?.id !== 'string') continue;
        if (index.has(entry.id)) {
          const first = index.get(entry.id).file;
          throw new Error(
            first === name
              ? `rule ${entry.id} appears twice in ${name}`
              : `rule ${entry.id} appears in two catalog files: ${first} and ${name}`,
          );
        }
        index.set(entry.id, { file: name, entry });
      }
    }
  }
  return index;
}

// The family of a file in the folder that holds the rule but has no row in families.json, or undefined. Such a file is
// not read (see loadCatalog), so without its name the reader looks for a rule that is there.
function unlistedFamily(dir, id) {
  return readdirSync(dir).filter((name) => name.endsWith('.json')).sort(byteOrder).find((name) => {
    try {
      const { sections } = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
      return sections.some(({ entries }) => entries.some((entry) => entry.id === id));
    } catch {
      return false;
    }
  })?.slice(0, -'.json'.length);
}

const highest = (locations) => Math.min(...locations.map((l) => SEVERITY_RANK[l.severity]));
const severityName = (rank) => Object.keys(SEVERITY_RANK).find((k) => SEVERITY_RANK[k] === rank);

// Returns { explanations, severities } where explanations is the JSON object and severities maps rule ID to its
// highest severity. Throws when an ID is missing from the catalog; `dir` is its folder, for the message.
export function buildExplanations(findingsFile, catalog, dir) {
  const groups = new Map();
  for (const f of findingsFile.findings) {
    if (!groups.has(f.id)) groups.set(f.id, []);
    groups.get(f.id).push(f);
  }
  for (const id of [...groups.keys()].sort(byteOrder)) {
    if (!catalog.has(id)) {
      const unlisted = dir === undefined ? undefined : unlistedFamily(dir, id);
      let why = 'the catalog copy may be stale, refresh it and run again';
      if (unlisted !== undefined) why = `${unlisted}.json holds it, but families.json has no row for "${unlisted}". Refresh the catalog copy, or add the row where the catalog is edited`;
      else if (findingsFile.run.framework === 'node') why = 'the rules of typescript-kanon and node-kanon are not catalog entries yet, so they cannot be explained';
      else if (findingsFile.run.framework === 'nestjs') why = 'the rules of typescript-kanon, node-kanon and nestjs-kanon are not catalog entries yet, so they cannot be explained';
      else if (findingsFile.run.framework === 'vue' || findingsFile.run.framework === 'nuxt') why = 'the rules of typescript-kanon are not catalog entries yet, so they cannot be explained';
      throw new Error(`rule ${id} is not in the catalog: ${why}`);
    }
  }
  const severities = new Map();
  const rules = [...groups.entries()].map(([id, members]) => {
    const { entry } = catalog.get(id);
    severities.set(id, severityName(highest(members)));
    const findings = members
      .map((f) => ({ file: f.file, line: f.line, kind: f.kind, why: f.why }))
      .sort((a, b) => byteOrder(a.file, b.file) || a.line - b.line || byteOrder(a.kind, b.kind) || byteOrder(a.why, b.why));
    return {
      id,
      family: members[0].family,
      keyword: entry.keyword,
      rule: entry.rule,
      items: entry.items ?? null,
      table: entry.table ?? null,
      why: entry.why ?? null,
      examples: entry.examples ?? null,
      sources: entry.sources ?? [],
      findings,
      rank: highest(members),
    };
  });
  rules.sort((a, b) => a.rank - b.rank || byteOrder(a.id, b.id));
  const { framework, base, head } = findingsFile.run;
  return { explanations: { run: { framework, base, head }, rules: rules.map(({ rank, ...rule }) => rule) }, severities };
}

const oneLine = (text) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

// A fence longer than any backtick run in the text, so an example that contains a fence cannot close it early.
function fenced(text) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [fence, text.replace(/\n+$/, ''), fence];
}

// A catalog source is a bare address, a title and then the address, or that plus text after it. The address is the first
// token that starts with http:// or https://, without the commas at its end.
const markdownText = (text) => proseText(text).replace(/[\\[\]]/g, '\\$&');
const linkTarget = (url) => {
  const target = proseText(url).replace(/[<>]/g, (c) => (c === '<' ? '%3C' : '%3E'));
  return /[()[\]\\]/.test(target) ? `<${target}>` : target;
};
export function sourceLine(source) {
  if (!/\s/.test(source.trim())) return `- [${proseText(source)}](${proseText(source)})`;
  const found = /https?:\/\/\S*[^\s,]/.exec(source);
  if (found === null) return `- ${proseText(source.trim())}`;
  const [url] = found;
  const title = source.slice(0, found.index).trim();
  const after = source.slice(found.index + url.length).trimEnd();
  return `- [${markdownText(title === '' ? url : title)}](${linkTarget(url)})${proseText(after.replace(/^\s+/, ' '))}`;
}

export function renderReport(explanations, severities) {
  const { framework, base, head } = explanations.run;
  const locations = explanations.rules.flatMap((r) => r.findings);
  const suggestions = locations.filter((l) => l.kind === 'suggestion').length;
  const out = [
    '# Kanon explanations',
    '',
    `Audit of ${proseText(base)}..${proseText(head)}, framework ${framework}. ${explanations.rules.length} rule(s), ${locations.length - suggestions} finding(s) and ${suggestions} suggestion(s).`,
  ];
  for (const r of explanations.rules) {
    out.push('', `## ${r.id} (family ${proseText(r.family)}, ${r.keyword}, highest severity ${severities.get(r.id)})`, '', r.rule);
    // Same order and form as the generated references (kanon/scripts/catalog.mjs): the table, then the items as bullets.
    if (r.table !== null) out.push('', ...r.table);
    if (r.items !== null) out.push('', ...r.items.map((item) => `- ${item}`));
    if (r.why !== null) out.push('', '**Why the rule exists**', '', r.why);
    for (const [label, key] of [['Bad', 'bad'], ['Good', 'good']]) {
      if (r.examples?.[key] !== undefined) out.push('', `**${label}**`, '', ...fenced(r.examples[key]));
    }
    out.push('', '**Codyssey sources**', '');
    out.push(...(r.sources.length === 0 ? [NO_SOURCE] : r.sources.map(sourceLine)));
    out.push('', '**Where it was found**', '');
    for (const l of r.findings) {
      out.push(`- ${locationSpan(l.file, l.line)} (${l.kind})`);
      if (r.why === null) out.push(`  Finding's own why: ${proseText(oneLine(l.why))}`);
    }
  }
  const odd = [...new Set(locations.map((l) => l.file))].filter(unusualName);
  if (odd.length > 0) {
    out.push('', `## Unusual file names (${odd.length})`, '', 'These names hold control characters or a backtick, so they are shown JSON-escaped.', '');
    for (const name of odd) out.push(`- ${nameSpan(name)}`);
  }
  return out.join('\n') + '\n';
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!argv[i]?.startsWith('--') || !FLAGS.includes(key) || argv[i + 1] === undefined) {
      throw new Error(`bad argument ${JSON.stringify(argv[i])}; see the usage at the top of explain.mjs`);
    }
    if (argv[i + 1].startsWith('--')) throw new Error(`--${key} has no value (got ${JSON.stringify(argv[i + 1])})`);
    if (Object.hasOwn(args, key)) throw new Error(`--${key} given twice`);
    args[key] = argv[i + 1];
  }
  for (const key of FLAGS) if (args[key] === undefined) throw new Error(`missing --${key}`);
  return args;
}

// Compares file identity, so a case variant of a path on a case-insensitive disk, a link and a hard link all match.
function sameFile(a, b) {
  if (path.resolve(a) === path.resolve(b)) return true;
  try {
    const x = statSync(a);
    const y = statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

function run(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`explain.mjs: ${error.message}`);
    return 2;
  }
  const outs = ['out-json', 'out-report'];
  const clash = outs.find((k) => sameFile(args[k], args.findings) || sameFile(args[k], args[outs.find((o) => o !== k)]));
  if (clash !== undefined) {
    console.error(`explain.mjs: --${clash} is the same file as another file argument (${args[clash]}); nothing was changed`);
    return 2;
  }
  for (const key of outs) {
    try {
      rmSync(args[key], { force: true });
    } catch (error) {
      console.error(`explain.mjs: cannot remove the old output ${args[key]}: ${error.message}`);
      return 2;
    }
  }
  const errors = validateFindingsFile(args.findings);
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    return 2;
  }
  let built;
  try {
    const findingsFile = JSON.parse(readFileSync(args.findings, 'utf8'));
    built = buildExplanations(findingsFile, loadCatalog(args.catalog), args.catalog);
  } catch (error) {
    console.error(`explain.mjs: ${error.message}`);
    return 2;
  }
  try {
    writeFileSync(args['out-json'], JSON.stringify(built.explanations, null, 2) + '\n');
  } catch (error) {
    console.error(`explain.mjs: cannot write ${args['out-json']}: ${error.message}`);
    return 2;
  }
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  const problems = validate(schema, JSON.parse(readFileSync(args['out-json'], 'utf8')));
  if (problems.length > 0) {
    for (const p of problems) console.error(`${args['out-json']}: ${p.path.join('.') || '(root)'}: ${p.message}`);
    rmSync(args['out-json'], { force: true });
    return 1;
  }
  try {
    writeFileSync(args['out-report'], renderReport(built.explanations, built.severities));
  } catch (error) {
    console.error(`explain.mjs: cannot write ${args['out-report']}: ${error.message}`);
    return 2;
  }
  return 0;
}

// Exit 0 ok, 1 unexpected error or own output failing the schema, 2 bad input.
export function main(argv) {
  try {
    return run(argv);
  } catch (error) {
    console.error(`explain.mjs: unexpected error: ${String(error?.message ?? error).split('\n')[0]}`);
    return 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
