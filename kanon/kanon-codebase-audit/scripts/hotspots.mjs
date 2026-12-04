#!/usr/bin/env node
// Kanon codebase audit planner: picks the churn hotspots at HEAD, routes files to families, writes coverage.json and coverage.md.
//
//   node hotspots.mjs plan --repo <dir> --framework laravel|symfony --detect <detect.json> --routes <family-routes.json>
//     [--since <YYYY-MM-DD>] [--top-percent <n>] --out <coverage.json>
//   node hotspots.mjs report --coverage <coverage.json> --out <coverage.md>
//
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FRAMEWORK_FAMILIES } from '../../kanon-pr-audit/scripts/findings.mjs';

export const SKIP_SEGMENTS = ['vendor', 'node_modules', 'storage', 'public', 'var'];
export const SCOPE_PREFIXES = ['config/', 'database/migrations/', 'bootstrap/', 'routes/'];
export const SCOPE_FILES = ['composer.json'];
export const DEFAULT_TOP_PERCENT = 20;
export const MIN_HOTSPOTS = 10;
export const WINDOW_MONTHS = 12;

class InputError extends Error {}

// ---- scope -----------------------------------------------------------------------------
export function inScope(file) {
  if (file.split('/').some((segment) => SKIP_SEGMENTS.includes(segment))) return false;
  return file.endsWith('.php') || SCOPE_FILES.includes(file) || SCOPE_PREFIXES.some((p) => file.startsWith(p));
}

// ---- signals and globs -----------------------------------------------------------------
const PLACEHOLDER = /\[\.\.\.\]|[{}]|\w\*|\*\w/;
const PLAIN_WORD = /^[a-z]+[,.;:]?$/;

// Returns { needle } for a signal that can match, or { why } for one that never does.
export function classifySignal(signal) {
  if (PLACEHOLDER.test(signal)) return { why: 'placeholder or glob character' };
  if ((signal.match(/\(/g) ?? []).length >= 2) return { why: 'pseudo call chain' };
  if (signal.split(/\s+/).filter((word) => PLAIN_WORD.test(word)).length >= 4) return { why: 'prose' };
  if (signal.includes('()') || signal.includes('(...)')) return { needle: signal.slice(0, signal.indexOf('(') + 1) };
  return { needle: signal };
}

export function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; ) {
    if (glob.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 3;
    } else if (glob.startsWith('**', i)) {
      source += '.*';
      i += 2;
    } else if (glob[i] === '*') {
      source += '[^/]*';
      i += 1;
    } else {
      source += glob[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  return new RegExp(`^${source}$`);
}

export function matchesGlob(regexp, file) {
  if (regexp.test(file)) return true;
  for (let i = file.indexOf('/'); i !== -1; i = file.indexOf('/', i + 1)) {
    if (regexp.test(file.slice(i + 1))) return true;
  }
  return false;
}

function countOccurrences(text, needle) {
  let count = 0;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) count += 1;
  return count;
}

// ---- git -------------------------------------------------------------------------------
function git(repo, args, input) {
  const result = spawnSync('git', ['-C', repo, ...args], { input, maxBuffer: 1 << 30 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new InputError(`git ${args[0]} failed in ${repo}: ${result.stderr.toString().trim().split('\n')[0]}`);
  return result.stdout;
}

const gitText = (repo, args) => git(repo, args).toString('utf8').trim();

function listTree(repo) {
  const files = [];
  for (const entry of git(repo, ['ls-tree', '-r', '-z', 'HEAD']).toString('utf8').split('\0')) {
    if (entry === '') continue;
    const tab = entry.indexOf('\t');
    const [mode, , sha] = entry.slice(0, tab).split(' ');
    const file = entry.slice(tab + 1);
    if ((mode === '100644' || mode === '100755') && inScope(file)) files.push({ path: file, sha });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function readBlobs(repo, shas) {
  const out = git(repo, ['cat-file', '--batch'], shas.join('\n') + '\n');
  const texts = new Map();
  let pos = 0;
  for (const sha of shas) {
    const eol = out.indexOf(0x0a, pos);
    const [, type, size] = out.toString('utf8', pos, eol).split(' ');
    if (type !== 'blob') throw new Error(`git cat-file returned ${type} for ${sha}`);
    const start = eol + 1;
    texts.set(sha, out.toString('utf8', start, start + Number(size)));
    pos = start + Number(size) + 1;
  }
  return texts;
}

export function monthsBefore(isoDate, months) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

function churn(repo, since, present) {
  const counts = new Map();
  const log = git(repo, ['log', `--since=${since}T00:00:00Z`, '--no-merges', '--no-renames', '--name-only', '-z', '--format=', 'HEAD']);
  for (const file of log.toString('utf8').split('\0')) {
    if (present.has(file)) counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return counts;
}

// ---- args ------------------------------------------------------------------------------
const FLAGS = {
  plan: ['repo', 'framework', 'detect', 'routes', 'since', 'top-percent', 'out'],
  report: ['coverage', 'out'],
};
const REQUIRED = {
  plan: ['repo', 'framework', 'detect', 'routes', 'out'],
  report: ['coverage', 'out'],
};

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.hasOwn(FLAGS, command ?? '')) throw new InputError('first argument must be plan or report; see the usage at the top of hotspots.mjs');
  const args = { command };
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i].replace(/^--/, '');
    if (!rest[i].startsWith('--') || !FLAGS[command].includes(key)) throw new InputError(`bad argument ${JSON.stringify(rest[i])} for ${command}`);
    if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) throw new InputError(`--${key} has no value`);
    if (Object.hasOwn(args, key)) throw new InputError(`--${key} given twice`);
    args[key] = rest[i + 1];
  }
  for (const key of REQUIRED[command]) {
    if (args[key] === undefined) throw new InputError(`missing --${key}`);
  }
  if (command === 'plan') {
    if (!Object.hasOwn(FRAMEWORK_FAMILIES, args.framework)) throw new InputError('--framework must be laravel or symfony');
    if (args.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(args.since)) throw new InputError('--since must be a date like 2025-06-30');
    if (args['top-percent'] !== undefined) {
      const n = Number(args['top-percent']);
      if (!(n > 0 && n <= 100)) throw new InputError('--top-percent must be a number above 0 and up to 100');
      args.topPercent = n;
    } else {
      args.topPercent = DEFAULT_TOP_PERCENT;
    }
  }
  return args;
}

function readJson(file, what) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new InputError(`cannot read ${what} ${file}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new InputError(`${what} ${file} is not valid JSON: ${error.message}`);
  }
}

// ---- plan ------------------------------------------------------------------------------
function compileRules(detect, framework) {
  const inFramework = new Set(FRAMEWORK_FAMILIES[framework]);
  if (!Array.isArray(detect?.rules)) throw new InputError('the detect file has no "rules" array');
  const unmatchable = { signals: [], paths: [] };
  const rules = [];
  const withoutDetect = new Set();
  for (const rule of detect.rules) {
    if (!inFramework.has(rule.family)) continue;
    const compiled = { id: rule.id, family: rule.family, globs: [], needles: [] };
    for (const glob of rule.paths ?? []) {
      if (/[{}]/.test(glob)) unmatchable.paths.push({ id: rule.id, path: glob });
      else compiled.globs.push(globToRegExp(glob));
    }
    for (const signal of rule.signals ?? []) {
      const verdict = classifySignal(signal);
      if (verdict.why) unmatchable.signals.push({ id: rule.id, signal, why: verdict.why });
      else compiled.needles.push(verdict.needle);
    }
    if (rule.paths === undefined && rule.signals === undefined) withoutDetect.add(rule.family);
    rules.push(compiled);
  }
  const order = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || ((a.signal ?? a.path) < (b.signal ?? b.path) ? -1 : (a.signal ?? a.path) > (b.signal ?? b.path) ? 1 : 0);
  unmatchable.signals.sort(order);
  unmatchable.paths.sort(order);
  return { rules, unmatchable, withoutDetect };
}

function compileFallbacks(routes, framework, withoutDetect) {
  const table = routes?.[framework];
  if (typeof table !== 'object' || table === null) throw new InputError(`the routes file has no "${framework}" table`);
  const fallbacks = new Map();
  for (const family of FRAMEWORK_FAMILIES[framework]) {
    if (withoutDetect.has(family) && Array.isArray(table[family])) fallbacks.set(family, table[family].map(globToRegExp));
  }
  return fallbacks;
}

function routeFile(file, text, rules, fallbacks) {
  const reasons = new Map();
  const hits = {};
  const add = (family, reason) => {
    if (!reasons.has(family)) reasons.set(family, []);
    if (!reasons.get(family).includes(reason)) reasons.get(family).push(reason);
  };
  for (const rule of rules) {
    let count = rule.globs.some((re) => matchesGlob(re, file)) ? 1 : 0;
    if (count > 0) add(rule.family, `detect paths ${rule.id}`);
    let signalCount = 0;
    for (const needle of rule.needles) signalCount += countOccurrences(text, needle);
    if (signalCount > 0) add(rule.family, `detect signal ${rule.id}`);
    count += signalCount;
    if (count > 0) hits[rule.id] = count;
  }
  for (const [family, globs] of fallbacks) {
    if (globs.some((re) => matchesGlob(re, file))) add(family, 'family fallback');
  }
  const families = [...reasons.keys()].sort().map((family) => ({ family, reasons: reasons.get(family).sort() }));
  return { families, hits: Object.fromEntries(Object.keys(hits).sort().map((id) => [id, hits[id]])) };
}

function decide(isHotspot, families, hits) {
  if (isHotspot && families.length > 0) return { decision: 'deep' };
  if (!isHotspot && Object.keys(hits).length > 0) return { decision: 'pre-filtered' };
  if (isHotspot) return { decision: 'none', reason: 'hotspot with no route: no rule detect and no family fallback matched' };
  if (families.length > 0) return { decision: 'none', reason: 'not a hotspot and only a family fallback matched' };
  return { decision: 'none', reason: 'not a hotspot and no rule detect matched' };
}

export function plan(args) {
  const repo = path.resolve(args.repo);
  const detect = readJson(args.detect, 'detect file');
  const routes = readJson(args.routes, 'routes file');
  const { rules, unmatchable, withoutDetect } = compileRules(detect, args.framework);
  const fallbacks = compileFallbacks(routes, args.framework, withoutDetect);

  const head = gitText(repo, ['rev-parse', 'HEAD']);
  const headDate = gitText(repo, ['log', '-1', '--format=%cs', 'HEAD']);
  const since = args.since ?? monthsBefore(headDate, WINDOW_MONTHS);
  const roots = gitText(repo, ['log', '--max-parents=0', '--format=%ct', 'HEAD']).split('\n').map(Number);
  const fullHistory = Math.min(...roots) >= Date.parse(`${since}T00:00:00Z`) / 1000;
  const shallow = gitText(repo, ['rev-parse', '--is-shallow-repository']) === 'true';
  const dirty = gitText(repo, ['status', '--porcelain']) !== '';

  const tree = listTree(repo);
  const counts = churn(repo, since, new Set(tree.map((f) => f.path)));
  const cut = Math.min(tree.length, Math.max(MIN_HOTSPOTS, Math.ceil((args.topPercent / 100) * tree.length)));
  const ranked = tree
    .map((f) => f.path)
    .filter((f) => (counts.get(f) ?? 0) >= 1)
    .sort((a, b) => counts.get(b) - counts.get(a) || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, cut);
  const hotspots = new Set(ranked);

  const texts = readBlobs(repo, [...new Set(tree.map((f) => f.sha))]);
  const files = [];
  const deep = {};
  for (const { path: file, sha } of tree) {
    const { families, hits } = routeFile(file, texts.get(sha), rules, fallbacks);
    const isHotspot = hotspots.has(file);
    const verdict = decide(isHotspot, families, hits);
    files.push({ path: file, commits: counts.get(file) ?? 0, hotspot: isHotspot, ...verdict, families, hits });
    if (verdict.decision === 'deep') {
      for (const { family } of families) (deep[family] ??= []).push(file);
    }
  }
  return {
    head,
    framework: args.framework,
    window: { since, full_history: fullHistory },
    top_percent: args.topPercent,
    hotspot_count: hotspots.size,
    in_scope_count: tree.length,
    shallow,
    dirty,
    unmatchable,
    families: Object.fromEntries(Object.keys(deep).sort().map((family) => [family, deep[family]])),
    files: files.map(({ path: p, commits, hotspot, decision, families, hits, reason }) => ({
      path: p,
      commits,
      hotspot,
      decision,
      families,
      hits,
      ...(reason === undefined ? {} : { reason }),
    })),
  };
}

// ---- report ----------------------------------------------------------------------------
const FALLBACK_LABEL = 'routed by family fallback, not rule detect';

export function renderCoverage(coverage) {
  const out = ['## Coverage', ''];
  const { window: win, files } = coverage;
  out.push(`Churn window: commits since ${win.since}. Cut: top ${coverage.top_percent}% of ${coverage.in_scope_count} in-scope files at ${coverage.head.slice(0, 12)}, at least ${MIN_HOTSPOTS} files, ${coverage.hotspot_count} hotspots.`);
  if (win.full_history) out.push('', 'The repository is younger than the window: the window is the full history.');
  if (coverage.shallow) out.push('', 'Shallow clone: the history is cut, so churn counts are incomplete.');
  if (coverage.dirty) out.push('', 'The working tree is dirty. Only content at HEAD was read; uncommitted changes were excluded.');

  const deep = files.filter((f) => f.decision === 'deep');
  out.push('', `### Deep read (${deep.length})`, '');
  if (deep.length === 0) out.push('None.');
  for (const f of deep) {
    const parts = f.families.map(({ family, reasons }) => `${family}: ${reasons.length === 1 && reasons[0] === 'family fallback' ? FALLBACK_LABEL : reasons.join(', ')}`);
    out.push(`- \`${f.path}\` (${f.commits} commits): ${parts.join('; ')}`);
  }

  const pre = files.filter((f) => f.decision === 'pre-filtered');
  out.push('', `### Files pre-filtered, not verified (${pre.length})`, '');
  if (pre.length === 0) out.push('None.');
  else out.push('No auditor read these files. The rule IDs below matched a rule detect pattern; a match is a lead, not a finding.', '');
  for (const f of pre) out.push(`- \`${f.path}\` (${f.commits} commits): ${Object.entries(f.hits).map(([id, n]) => `${id} x${n}`).join(', ')}`);

  const unread = files.filter((f) => f.decision === 'none');
  const hotUnread = unread.filter((f) => f.hotspot);
  out.push('', `### No read (${unread.length})`, '');
  if (hotUnread.length > 0) out.push('Hotspots with no read:', '');
  for (const f of hotUnread) out.push(`- \`${f.path}\` (${f.commits} commits): ${f.reason}`);
  const rest = unread.length - hotUnread.length;
  out.push('', `${rest} other in-scope file(s) were not hotspots and matched no rule detect pattern.`);

  const { signals, paths } = coverage.unmatchable;
  out.push('', `### Unmatchable detect data (${signals.length} signals, ${paths.length} paths)`, '');
  out.push('These never match, so a file is never routed or pre-filtered by them.', '');
  for (const s of signals) out.push(`- ${s.id} signal \`${s.signal.replaceAll('`', "'")}\`: ${s.why}`);
  for (const p of paths) out.push(`- ${p.id} path \`${p.path}\`: placeholder in a glob`);
  return out.join('\n') + '\n';
}

// ---- main ------------------------------------------------------------------------------
export function main(argv) {
  try {
    const args = parseArgs(argv);
    if (args.command === 'plan') {
      const coverage = plan(args);
      writeOut(args.out, JSON.stringify(coverage, null, 2) + '\n');
    } else {
      const coverage = readJson(args.coverage, 'coverage file');
      if (!Array.isArray(coverage?.files) || coverage.window === undefined || coverage.unmatchable === undefined) {
        throw new InputError(`${args.coverage} is not a coverage.json written by plan`);
      }
      writeOut(args.out, renderCoverage(coverage));
    }
    return 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`hotspots.mjs: ${error.message}`);
      return 2;
    }
    console.error(`hotspots.mjs: unexpected error: ${String(error?.message ?? error).split('\n')[0]}`);
    return 1;
  }
}

function writeOut(file, text) {
  try {
    writeFileSync(file, text);
  } catch (error) {
    throw new InputError(`cannot write ${file}: ${error.message}`);
  }
}

const isMain = import.meta.main ?? (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
