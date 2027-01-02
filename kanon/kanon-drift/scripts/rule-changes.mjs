#!/usr/bin/env node
// Kanon rule changes: compares kanon/catalog/ at two commits and writes which rules changed.
//
//   node rule-changes.mjs --repo <codyssey-skills checkout> --from <sha> --to <sha>
//     [--out-json <file>] [--out-report <file>]
//
// At least one output. JSON is for drift.mjs and the audits, the Markdown report is for agents.
// It reads commits only, never the working tree, and never fetches.
// Plain node, no packages, no network. Exit 0 ok, 1 unexpected error, 2 bad input.
// It must not import kanon/scripts: the installer copies skill folders only.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const FORMAT = 'kanon-rule-changes/1';
const CATALOG_DIR = 'kanon/catalog';
const NOT_FAMILY_FILES = new Set(['schema.json', 'families.json']);
const FLAGS = ['repo', 'from', 'to', 'out-json', 'out-report'];

// Every property of `entry` in schema.json is in one of these three lists, and a test checks that.
// A field in none of them counts as duty, so a new field is never dropped without a word.
export const IDENTITY_FIELDS = ['id', 'status'];
// What the rule asks for. `scope` is here because it says which projects the rule applies to.
export const DUTY_FIELDS = ['keyword', 'title', 'rule', 'items', 'table', 'condition', 'applies_to', 'allowed_in', 'scope'];
export const NO_DUTY_FIELDS = ['family', 'from', 'tags', 'why', 'detect', 'checks', 'examples', 'sources', 'provenance', 'lane_note', 'duplicate_of'];

const STATUSES = ['active', 'candidate', 'deprecated'];
// MAY is in neither pair, so a move to or from MAY needs a reader.
const POLARITY = new Map([['MUST', 'do'], ['SHOULD', 'do'], ['MUST NOT', 'do not'], ['SHOULD NOT', 'do not']]);
const CHANGES = ['new', 'switched-on', 'switched-off', 'removed', 'edited'];
const VIOLATIONS = ['start', 'stop', 'severity', 'review'];
const NO_DUTY_CHANGES = ['added', 'removed', 'edited'];

class InputError extends Error {}

// Plain code-unit order, so the output does not depend on the locale.
const byteOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Compares file identity, so a case variant of a path on a case-insensitive disk, a link and a hard link all match.
export function sameFile(a, b) {
  if (path.resolve(a) === path.resolve(b)) return true;
  try {
    const x = statSync(a);
    const y = statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

// Takes [file, text] pairs. Every temp file is written before the first rename, so a failed write changes no output.
// `wx` also stops two spellings of one new file from sharing a temp file.
export function writeOutputs(outputs) {
  const temps = [];
  let current;
  try {
    for (const [file, text] of outputs) {
      current = file;
      if (statSync(file, { throwIfNoEntry: false })?.isDirectory()) throw new Error('it is a folder');
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, text, { flag: 'wx' });
      temps.push([temp, file]);
    }
    for (const [temp, file] of temps) {
      current = file;
      renameSync(temp, file);
    }
  } catch (error) {
    for (const [temp] of temps) rmSync(temp, { force: true });
    throw new Error(`cannot write ${current}: ${error.message}`);
  }
}

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], {
  maxBuffer: 1 << 28,
  stdio: ['ignore', 'pipe', 'pipe'],
  // A partial clone would otherwise fetch a missing object.
  env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
}).toString('utf8');

function resolveCommit(repo, ref) {
  try {
    return git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  } catch {
    if (git(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
      throw new InputError(`commit ${ref} is not in this shallow clone: it may be older than the clone, on a branch the clone does not have, or not exist. Run \`git -C ${repo} fetch --unshallow\` and try again`);
    }
    throw new InputError(`no such commit ${ref} in ${repo}; run \`git fetch\` if it is new`);
  }
}

function isAncestor(repo, a, b) {
  try {
    git(repo, ['merge-base', '--is-ancestor', a, b]);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw new InputError(`git merge-base failed in ${repo}: ${String(error.stderr ?? error.message).trim().split('\n')[0]}`);
  }
}

// Returns { rules: Map id -> { entry, file }, families: the rows of families.json } for one commit.
function readCatalog(repo, sha, blobs) {
  const at = `commit ${sha.slice(0, 12)}`;
  const listing = git(repo, ['ls-tree', '-z', '--full-tree', sha, '--', `${CATALOG_DIR}/`])
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [, type, oid] = line.slice(0, tab).split(' ');
      return { type, oid, file: line.slice(tab + 1) };
    })
    .filter((item) => item.type === 'blob' && item.file.endsWith('.json'));

  // Most files are the same at both commits, so each blob is read once.
  const json = ({ oid, file }) => {
    if (!blobs.has(oid)) {
      try {
        blobs.set(oid, JSON.parse(git(repo, ['cat-file', 'blob', oid])));
      } catch (error) {
        throw new InputError(`${at}: ${file}: cannot read as JSON: ${String(error.message).split('\n')[0]}`);
      }
    }
    return blobs.get(oid);
  };

  const familyFiles = listing.filter((item) => !NOT_FAMILY_FILES.has(path.posix.basename(item.file)));
  if (familyFiles.length === 0) throw new InputError(`${at} has no family file in ${CATALOG_DIR}`);
  const rules = new Map();
  for (const item of familyFiles) {
    const data = json(item);
    const sections = data?.sections;
    if (!Array.isArray(sections) || !sections.every((s) => Array.isArray(s?.entries))) {
      throw new InputError(`${at}: ${item.file}: not a family file (no sections with entries)`);
    }
    for (const entry of sections.flatMap((s) => s.entries)) {
      if (entry?.id === undefined) continue;
      const other = rules.get(entry.id);
      if (other !== undefined) throw new InputError(`${at}: ${entry.id} is in ${other.file} and ${item.file}`);
      if (!STATUSES.includes(entry.status)) {
        throw new InputError(`${at}: ${item.file}: ${entry.id} has the status ${JSON.stringify(entry.status)}`);
      }
      rules.set(entry.id, { entry, file: item.file });
    }
  }

  const table = listing.find((item) => item.file === `${CATALOG_DIR}/families.json`);
  const families = table === undefined ? [] : json(table);
  if (!Array.isArray(families)) throw new InputError(`${at}: ${CATALOG_DIR}/families.json: not a list`);
  return { rules, families };
}

// The names an audit reports the rule under, as renderDetect in kanon/scripts/catalog.mjs works them out.
function familiesOf(entry, rows) {
  const view = rows.find((row) => row.view === entry.scope);
  if (view !== undefined) return [view.family];
  const includers = rows.filter((row) => row.include?.includes(entry.family)).map((row) => row.family).sort(byteOrder);
  return includers.length > 0 ? includers : [entry.family];
}

// Table order first, then unknown fields by name, so the output is byte-stable.
function orderedFields(...entries) {
  const present = new Set(entries.flatMap((entry) => Object.keys(entry)));
  const known = [...IDENTITY_FIELDS, ...DUTY_FIELDS, ...NO_DUTY_FIELDS];
  return [...known.filter((f) => present.has(f)), ...[...present].filter((f) => !known.includes(f)).sort(byteOrder)];
}
const isDuty = (field) => !IDENTITY_FIELDS.includes(field) && !NO_DUTY_FIELDS.includes(field);

const side = (entry) => {
  if (entry === undefined) return null;
  const out = { status: entry.status, family: entry.family };
  for (const field of orderedFields(entry)) if (isDuty(field)) out[field] = entry[field];
  return out;
};

// The rule text carries its own bold keyword, so a move from MUST to SHOULD changes `rule` too. Anything else in the
// text, or only one of two bold keywords moving, leaves a difference and needs a reader.
function severityOnly(a, b, fields) {
  if (!fields.includes('keyword') || !fields.every((f) => f === 'keyword' || f === 'rule')) return false;
  if (!POLARITY.has(a.keyword) || POLARITY.get(a.keyword) !== POLARITY.get(b.keyword)) return false;
  const unmarked = ({ rule: text, keyword }) => text?.replaceAll(`**${keyword}**`, '\0');
  return unmarked(a) === unmarked(b);
}

// Takes two catalogs of readCatalog. Returns { changes, no_duty }, both sorted by ID.
function compareCatalogs(before, after) {
  const changes = [];
  const noDuty = [];
  for (const id of [...new Set([...before.rules.keys(), ...after.rules.keys()])].sort(byteOrder)) {
    const a = before.rules.get(id)?.entry;
    const b = after.rules.get(id)?.entry;
    const fields = a && b ? orderedFields(a, b).filter((f) => !isDeepStrictEqual(a[f], b[f])) : [];
    if (a && b && fields.length === 0) continue;
    const families = b ? familiesOf(b, after.families) : familiesOf(a, before.families);
    const wasActive = a?.status === 'active';
    const isActive = b?.status === 'active';
    const duty = fields.filter(isDuty);

    let change;
    let violations;
    if (!wasActive && isActive) [change, violations] = [a ? 'switched-on' : 'new', 'start'];
    else if (wasActive && !isActive) [change, violations] = [b ? 'switched-off' : 'removed', 'stop'];
    else if (wasActive && isActive && duty.length > 0) [change, violations] = ['edited', severityOnly(a, b, duty) ? 'severity' : 'review'];

    if (change === undefined) {
      noDuty.push({
        id,
        change: a === undefined ? 'added' : b === undefined ? 'removed' : 'edited',
        families,
        status: { from: a?.status ?? null, to: b?.status ?? null },
        fields,
      });
    } else {
      changes.push({
        id,
        change,
        violations,
        families,
        fields: change === 'edited' ? duty : [],
        other_fields: fields.filter((f) => NO_DUTY_FIELDS.includes(f)),
        from: side(a),
        to: side(b),
      });
    }
  }
  return { changes, no_duty: noDuty };
}

// Blocks of lines, each line behind `> `, so backticks, pipes and bold in rule text cannot break the report.
function quote(entry, fields) {
  const show = (field) => entry[field] !== undefined && (fields === null || fields.includes(field));
  const blocks = [];
  if (entry.title !== undefined) blocks.push([`Title: ${entry.title}`]);
  if (entry.rule !== undefined) blocks.push([entry.rule]);
  if (entry.items !== undefined) blocks.push([entry.items].flat().map((item) => `- ${item}`));
  if (entry.table !== undefined) blocks.push([entry.table].flat());
  if (entry.condition !== undefined) blocks.push([`Condition: ${entry.condition}`]);
  const labels = { applies_to: 'Applies to', allowed_in: 'Allowed in', scope: 'Scope' };
  const shown = ['keyword', 'title', 'rule', 'items', 'table', 'condition'];
  for (const field of Object.keys(entry).filter((f) => isDuty(f) && !shown.includes(f) && show(f))) {
    const value = entry[field];
    const text = Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : JSON.stringify(value);
    blocks.push([`${labels[field] ?? field}: ${text}`]);
  }
  return blocks
    .map((lines) => lines.flatMap((line) => String(line).split(/\r\n|\r|\n/)).map((line) => `> ${line}`).join('\n'))
    .join('\n>\n');
}

const MEANING = {
  start: "The old commit had no active catalog entry for this rule, so a violation is usually upgrade work and not a mistake in the code. A rule moved from a skill's Markdown into the catalog also shows as `new`.",
  stop: 'No longer a violation. Do not change code for it.',
  severity: 'The same code is a violation. Only the keyword moved.',
  review: 'Compare both texts. The script cannot tell a wording fix from a new duty.',
};

function ruleSection(c) {
  const out = [`### ${c.id}: ${c.change}`, ''];
  const [before, after] = [c.from?.keyword, c.to?.keyword];
  const keyword = before && after && before !== after ? `${before} -> ${after}` : (after ?? before);
  out.push(`Keyword: ${keyword}.`);
  if (c.fields.length > 0) out.push(`Changed: ${c.fields.join(', ')}.`);
  out.push(MEANING[c.violations]);
  // A side that is not audited is not quoted: only the new text of a rule that starts, only the old of one that stops.
  if (c.violations !== 'start') out.push('', 'Old:', '', quote(c.from, c.violations === 'stop' ? null : c.fields));
  if (c.violations !== 'stop') out.push('', 'New:', '', quote(c.to, c.violations === 'start' ? null : c.fields));
  return out.join('\n');
}

const groupByFamilies = (entries) => {
  const groups = new Map();
  for (const entry of entries) {
    const name = entry.families.join(', ');
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  }
  return [...groups].sort(([a], [b]) => byteOrder(a, b));
};

function noDutyLine([name, entries]) {
  const parts = [];
  const active = entries.filter((e) => e.status.from === 'active');
  if (active.length > 0) parts.push(`Active rules: ${active.map((e) => `${e.id} (${e.fields.join(', ')})`).join(', ')}.`);
  const rest = entries.filter((e) => e.status.from !== 'active');
  for (const status of ['candidate', 'deprecated']) {
    const counts = [];
    for (const change of NO_DUTY_CHANGES) {
      const ids = rest.filter((e) => (e.status.to ?? e.status.from) === status && e.change === change).map((e) => e.id);
      if (ids.length > 0) counts.push(`${ids.length} ${change} (${ids.join(', ')})`);
    }
    if (counts.length > 0) parts.push(`${status === 'candidate' ? 'Candidates' : 'Deprecated'}: ${counts.join(', ')}.`);
  }
  return `- ${name}: ${parts.join(' ')}`;
}

// Takes the JSON data. Returns the report for agents. No path and no date, so the same commits give the same bytes.
function renderReport({ from, to, changes, no_duty: noDuty }) {
  const counts = CHANGES.map((kind) => `${changes.filter((c) => c.change === kind).length} ${kind}`).join(', ');
  const out = [
    `# Kanon rule changes: ${from.slice(0, 12)} to ${to.slice(0, 12)}`,
    '',
    `From \`${from}\` to \`${to}\`. ${changes.length} duty changes (${counts}), ${noDuty.length} changes that change no duty.`,
    '',
    '## How to use this',
    '',
    '- Read only the families your project is audited with.',
    "- Only rules with an entry in `kanon/catalog` are compared. A rule kept only in a skill's Markdown (today `typescript-kanon`, `node-kanon` and `nestjs-kanon`) is not covered, so read that skill's own history for it.",
    "- `new` and `switched-on`: the old commit had no active catalog entry for the rule, so a violation is usually upgrade work and not a mistake in the code. A rule moved from a skill's Markdown into the catalog also shows as `new`, although it existed before.",
    '- `switched-off` and `removed`: no longer a violation. Do not change code for it.',
    '- `edited` where only the keyword moved between MUST and SHOULD, also in the rule text: the same code is a violation.',
    '- Every other `edited`: compare both texts. The script cannot tell a wording fix from a new duty.',
    "- A rule that `.ai/kanon.yml` lists as `change` or `off` keeps the project's own version.",
    '- Notes and introductions of a family file have no ID and are not compared.',
  ];
  if (changes.length === 0) out.push('', 'No catalog rule changed its duty between these commits.');
  for (const [name, entries] of groupByFamilies(changes)) {
    out.push('', `## ${name}`);
    for (const c of entries) out.push('', ruleSection(c));
  }
  out.push('', '## Changes that change no duty', '');
  if (noDuty.length === 0) out.push('None.');
  else out.push('Only `active` rules are audited, so candidate and deprecated rules are not.', '', ...groupByFamilies(noDuty).map(noDutyLine));
  return out.join('\n') + '\n';
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isSha = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);

// Reads a JSON file of this script and checks what its readers use. Throws an Error that names the file and the problem.
export function readRuleChanges(file) {
  const fail = (problem) => {
    throw new Error(`${file}: ${problem}`);
  };
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`cannot read as JSON: ${String(error.message).split('\n')[0]}`);
  }
  if (!isObject(data)) fail('not a rule changes file');
  if (data.format !== FORMAT) fail(`format must be "${FORMAT}", got ${JSON.stringify(data.format)}`);
  for (const key of ['from', 'to']) if (!isSha(data[key])) fail(`${key} must be a 40-character commit sha`);
  const seen = new Set();
  const check = (list, kinds, rest) => {
    if (!Array.isArray(data[list])) fail(`${list} must be a list`);
    for (const [i, entry] of data[list].entries()) {
      const where = `${list}[${i}]`;
      if (!isObject(entry) || typeof entry.id !== 'string') fail(`${where} has no id`);
      if (seen.has(entry.id)) fail(`${entry.id} is listed twice`);
      seen.add(entry.id);
      if (!kinds.includes(entry.change)) fail(`${where}: unknown change ${JSON.stringify(entry.change)}`);
      if (!isStrings(entry.families) || entry.families.length === 0) fail(`${where}: families must be a list of names`);
      if (!isStrings(entry.fields)) fail(`${where}: fields must be a list of names`);
      rest(entry, where);
    }
  };
  check('changes', CHANGES, (entry, where) => {
    if (!VIOLATIONS.includes(entry.violations)) fail(`${where}: unknown violations ${JSON.stringify(entry.violations)}`);
    if (!isStrings(entry.other_fields)) fail(`${where}: other_fields must be a list of names`);
    for (const key of ['from', 'to']) {
      if (entry[key] !== null && !(isObject(entry[key]) && typeof entry[key].keyword === 'string')) fail(`${where}: ${key} must be null or a rule with a keyword`);
    }
    if (entry.from === null && entry.to === null) fail(`${where}: from and to are both null`);
  });
  check('no_duty', NO_DUTY_CHANGES, (entry, where) => {
    const ok = (v) => v === null || STATUSES.includes(v);
    if (!isObject(entry.status) || !ok(entry.status.from) || !ok(entry.status.to)) fail(`${where}: bad status`);
  });
  return data;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    const value = argv[i + 1];
    if (!argv[i]?.startsWith('--') || !FLAGS.includes(key) || value === undefined) {
      throw new InputError(`bad argument ${JSON.stringify(argv[i])}; see the usage at the top of rule-changes.mjs`);
    }
    if (value === '' || value.startsWith('--')) throw new InputError(`--${key} has no value (got ${JSON.stringify(value)})`);
    if (Object.hasOwn(args, key)) throw new InputError(`--${key} given twice`);
    args[key] = value;
  }
  for (const key of ['repo', 'from', 'to']) {
    if (args[key] === undefined) throw new InputError(`missing --${key}`);
  }
  for (const key of ['from', 'to']) {
    if (args[key].startsWith('-')) throw new InputError(`--${key} must not start with "-"`);
  }
  if (args['out-json'] === undefined && args['out-report'] === undefined) throw new InputError('missing --out-json or --out-report');
  return args;
}

function run(argv) {
  const args = parseArgs(argv);
  const { repo } = args;
  const json = args['out-json'];
  const report = args['out-report'];
  if (json !== undefined && report !== undefined && sameFile(json, report)) {
    throw new InputError('--out-json and --out-report are the same file; nothing was written');
  }
  try {
    git(repo, ['rev-parse', '--git-dir']);
  } catch {
    throw new InputError(`--repo ${repo} is not a git repository`);
  }
  const from = resolveCommit(repo, args.from);
  const to = resolveCommit(repo, args.to);
  if (from !== to && isAncestor(repo, to, from)) {
    throw new InputError(`--to ${to.slice(0, 12)} is older than --from ${from.slice(0, 12)}: from and to are swapped`);
  }
  const blobs = new Map();
  const data = { format: FORMAT, from, to, ...compareCatalogs(readCatalog(repo, from, blobs), readCatalog(repo, to, blobs)) };
  const outputs = [];
  if (json !== undefined) outputs.push([path.resolve(json), JSON.stringify(data, null, 2) + '\n']);
  if (report !== undefined) outputs.push([path.resolve(report), renderReport(data)]);
  try {
    writeOutputs(outputs);
  } catch (error) {
    throw new InputError(error.message);
  }
  return 0;
}

// Exit 0 ok, 1 unexpected error, 2 bad input.
export function main(argv) {
  try {
    return run(argv);
  } catch (error) {
    const message = String(error?.message ?? error).replace(/\s*[\r\n]+\s*/g, ' ');
    console.error(`rule-changes.mjs: ${error instanceof InputError ? '' : 'unexpected error: '}${message}`);
    return error instanceof InputError ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
