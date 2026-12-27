#!/usr/bin/env node
// Kanon drift: compares two findings files per rule and per module and writes a markdown report.
//
//   node drift.mjs --previous <findings.json> --current <findings.json>
//     [--previous-label <text>] [--current-label <text>] --out <report.md>
//
// Plain node, no packages, no network. Exit 0 ok, 1 unexpected error, 2 bad input.
// Needs kanon-pr-audit installed next to this skill: it validates both files with that skill's schema.
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateFindingsFile } from '../../kanon-pr-audit/scripts/findings.mjs';

const NO_MODULE = '(no module)';
const FLAGS = ['previous', 'current', 'previous-label', 'current-label', 'out'];

// Plain code-unit order, so the output does not depend on the locale.
const byteOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Sorts by New descending, then by name ascending. The null module sorts last among equal counts.
export function compareRows(a, b) {
  if (a.new !== b.new) return b.new - a.new;
  if (a.none !== b.none) return a.none ? 1 : -1;
  return byteOrder(a.name, b.name);
}

const sumCells = (cells) => ({
  previous: cells.reduce((n, c) => n + c.previous, 0),
  current: cells.reduce((n, c) => n + c.current, 0),
  new: cells.reduce((n, c) => n + c.new, 0),
  fixed: cells.reduce((n, c) => n + c.fixed, 0),
  stillOpen: cells.reduce((n, c) => n + c.stillOpen, 0),
});

// Takes two parsed findings files. Returns { rules, modules, totals }, rows sorted for the report.
export function compareFindings(previous, current) {
  const cells = new Map();
  const cell = (id, module) => {
    const key = JSON.stringify([id, module]);
    if (!cells.has(key)) cells.set(key, { id, module, previous: 0, current: 0 });
    return cells.get(key);
  };
  for (const f of previous.findings) if (f.kind === 'finding') cell(f.id, f.module).previous += 1;
  for (const f of current.findings) if (f.kind === 'finding') cell(f.id, f.module).current += 1;
  const all = [...cells.values()].map((c) => {
    const stillOpen = Math.min(c.previous, c.current);
    return { ...c, stillOpen, new: c.current - stillOpen, fixed: c.previous - stillOpen };
  });

  const described = new Map();
  for (const f of [...previous.findings, ...current.findings]) described.set(f.id, { family: f.family, keyword: f.keyword });

  const group = (keyOf) => {
    const groups = new Map();
    for (const c of all) {
      const key = JSON.stringify(keyOf(c));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    }
    return [...groups.values()].map((members) => {
      const key = keyOf(members[0]);
      return { name: key ?? NO_MODULE, none: key === null, ...sumCells(members) };
    });
  };
  const rules = group((c) => c.id).map((r) => ({ ...r, ...described.get(r.name) })).sort(compareRows);
  const modules = group((c) => c.module).sort(compareRows);
  return { rules, modules, totals: sumCells(all) };
}

const cellText = (value) => String(value).replaceAll('|', '\\|');
const table = (header, rows) => {
  if (rows.length === 0) return ['None.'];
  const line = (cells) => `| ${cells.map(cellText).join(' | ')} |`;
  return [line(header), `| ${header.map(() => '---').join(' | ')} |`, ...rows.map(line)];
};

// `side` is { label, path, file } for each run. Returns the report text.
export function renderDriftReport(previous, current) {
  const { rules, modules, totals } = compareFindings(previous.file, current.file);
  const a = previous.label;
  const b = current.label;
  const familiesOf = (side) => side.file.run.families_audited;
  const describe = (name, side) => {
    const { run } = side.file;
    const families = run.families_audited.length === 0 ? 'none' : run.families_audited.join(', ');
    return `${name}: ${side.label} (\`${side.path}\`), head ${run.head}, mode ${run.mode}, framework ${run.framework}, families: ${families}.`;
  };
  const suggestionCount = (side) => side.file.findings.filter((f) => f.kind === 'suggestion').length;
  const out = [`## Kanon drift - ${a} to ${b}`, ''];
  out.push(describe('Previous', previous), describe('Current', current));
  out.push(`Suggestions, not counted: ${suggestionCount(previous)} in ${a}, ${suggestionCount(current)} in ${b}.`);

  const warnings = [];
  if (previous.file.run.mode !== current.file.run.mode) {
    warnings.push(`mode differs: ${previous.file.run.mode} in ${a}, ${current.file.run.mode} in ${b}.`);
  }
  const onlyIn = new Map();
  for (const [side, other] of [[previous, current], [current, previous]]) {
    for (const family of familiesOf(side)) if (!familiesOf(other).includes(family)) onlyIn.set(family, side.label);
  }
  for (const family of [...onlyIn.keys()].sort(byteOrder)) warnings.push(`family ${family} was audited in ${onlyIn.get(family)} only.`);
  if (previous.file.run.mode !== current.file.run.mode || suggestionCount(previous) + suggestionCount(current) > 0) {
    warnings.push('a finding that turned into a suggestion counts as fixed.');
  }
  for (const w of warnings) out.push(`Warning: ${w}`);

  out.push('', `**Totals:** ${totals.new} new, ${totals.fixed} fixed, ${totals.stillOpen} still open (${a}: ${totals.previous}, ${b}: ${totals.current}).`);
  out.push('', '### By rule', '');
  out.push(...table(
    ['Rule', 'Family', 'Keyword', a, b, 'New', 'Fixed', 'Still open'],
    rules.map((r) => [
      r.name,
      onlyIn.has(r.family) ? `${r.family} (audited in ${onlyIn.get(r.family)} only)` : r.family,
      r.keyword, r.previous, r.current, r.new, r.fixed, r.stillOpen,
    ]),
  ));
  out.push('', '### By module', '');
  out.push(...table(['Module', a, b, 'New', 'Fixed', 'Still open'], modules.map((m) => [m.name, m.previous, m.current, m.new, m.fixed, m.stillOpen])));
  return out.join('\n') + '\n';
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!argv[i]?.startsWith('--') || !FLAGS.includes(key) || argv[i + 1] === undefined) {
      throw new Error(`bad argument ${JSON.stringify(argv[i])}; see the usage at the top of drift.mjs`);
    }
    if (argv[i + 1].startsWith('--')) throw new Error(`--${key} has no value (got ${JSON.stringify(argv[i + 1])})`);
    if (Object.hasOwn(args, key)) throw new Error(`--${key} given twice`);
    args[key] = argv[i + 1];
  }
  for (const key of ['previous', 'current', 'out']) {
    if (args[key] === undefined) throw new Error(`missing --${key}`);
  }
  for (const key of ['previous-label', 'current-label']) {
    if (args[key] !== undefined && (args[key].trim() === '' || /[\r\n]/.test(args[key]))) {
      throw new Error(`--${key} must be a non-empty single line`);
    }
  }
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
    console.error(`drift.mjs: ${error.message}`);
    return 2;
  }
  const out = path.resolve(args.out);
  if ([args.previous, args.current].some((p) => sameFile(p, out))) {
    console.error(`drift.mjs: --out is the same file as an input (${out}); nothing was changed`);
    return 2;
  }
  const errors = [args.previous, args.current].flatMap((file) => validateFindingsFile(file));
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    return 2;
  }
  const side = (file, label) => ({ path: file, label: label ?? path.basename(file), file: JSON.parse(readFileSync(file, 'utf8')) });
  const previous = side(args.previous, args['previous-label']);
  const current = side(args.current, args['current-label']);
  if (previous.label === current.label) {
    console.error(`drift.mjs: both runs have the label ${JSON.stringify(previous.label)}; pass --previous-label and --current-label`);
    return 2;
  }
  if (previous.file.run.framework !== current.file.run.framework) {
    console.error(`drift.mjs: the runs are for different frameworks: ${args.previous} is ${previous.file.run.framework}, ${args.current} is ${current.file.run.framework}`);
    return 2;
  }
  const temp = `${out}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, renderDriftReport(previous, current));
    renameSync(temp, out);
  } catch (error) {
    rmSync(temp, { force: true });
    console.error(`drift.mjs: cannot write ${out}: ${error.message}`);
    return 2;
  }
  return 0;
}

// Exit 0 ok, 1 unexpected error, 2 bad input.
export function main(argv) {
  try {
    return run(argv);
  } catch (error) {
    console.error(`drift.mjs: unexpected error: ${String(error?.message ?? error).split('\n')[0]}`);
    return 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
