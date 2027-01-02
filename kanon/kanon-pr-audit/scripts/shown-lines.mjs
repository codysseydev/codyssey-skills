#!/usr/bin/env node
// Counts the added lines of a change that no tool ever showed to the auditor they were assigned to.
//
//   node shown-lines.mjs --repo <root> --base <sha> (--head <sha> | --worktree) --plan <plan.json>
//     [--transcript <family>=<file>]... --out <shown.json>
//
// The plan is a JSON object whose "families" maps each family to its changed files; plan.json of node-packages.mjs is one.
// A transcript is the JSONL file of one auditor's session: one object per line, tool results inside `message.content`.
// A line counts as shown when its text stands anywhere in a tool result, so a count can be too low. It can be too high when
// a tool showed a line in another form. A file that is not in the change's versions or cannot be read is not counted.
// It starts no program that the repository configures, in no mode.
//
// A transcript holds whatever the auditor read. This script prints and writes counts and file names, never a line of a
// transcript or of the change, also in its error messages.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { InputError, git, topLevel } from './app-router.mjs';
import { commitOf, isBinary, linkCheck, readerOf, startOf, textAt } from './changes.mjs';
import { nameSpan, shownLinesText } from './findings.mjs';

// Shorter lines, such as `});` or `return;`, repeat across files, so they say nothing about what was read.
const MIN_LENGTH = 10;
const MAX_LENGTH = 200;
// The steps of all comparisons together, about 20 seconds.
const LIMIT = 200_000_000;

// The text of every tool result in a transcript, or null when no line of it is a record of a session.
export function shownText(jsonl) {
  const parts = [];
  let records = 0;
  for (const line of jsonl.split('\n')) {
    let message;
    try {
      message = JSON.parse(line)?.message;
    } catch {
      continue; // cut off, or no JSON: its lines count as not shown
    }
    if (typeof message !== 'object' || message === null) continue;
    records += 1;
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block?.type !== 'tool_result') continue;
      const texts = Array.isArray(block.content) ? block.content.map((part) => part?.text) : [block.content];
      parts.push(...texts.filter((text) => typeof text === 'string'));
    }
  }
  return records === 0 ? null : parts.join('\n');
}

// The `lines` that stand nowhere in `text`, or null when `budget` runs out. It walks the text once: thousands of lines
// against megabytes of text are too many for a search per line. The audited change chooses its lines, and many lengths
// behind one start make every step slow, so a line is compared by its first characters and the steps are limited.
export function neverShown(lines, text, budget) {
  const missing = new Set(lines.map((line) => line.slice(0, MAX_LENGTH)));
  const lengths = new Map(); // the first characters of a line -> the lengths of the lines that start so
  for (const line of missing) {
    const start = line.slice(0, MIN_LENGTH);
    if (!lengths.has(start)) lengths.set(start, new Set());
    lengths.get(start).add(line.length);
  }
  for (let i = 0; i + MIN_LENGTH <= text.length && missing.size > 0; i += 1) {
    const found = lengths.get(text.slice(i, i + MIN_LENGTH)) ?? [];
    budget.left -= 1 + (found.size ?? 0);
    if (budget.left < 0) return null;
    for (const length of found) missing.delete(text.slice(i, i + length));
  }
  return new Set(lines.filter((line) => missing.has(line.slice(0, MAX_LENGTH))));
}

// The lines of `text` that `before` does not have, or has fewer times. It compares the two texts itself: git would run a
// filter that the repository configures to compare a file of the working tree. A line that only moved is not counted, nor is
// one whose line ending changed.
export function addedLines(before, text) {
  const left = new Map();
  for (const line of before.split(/\r?\n/)) left.set(line, (left.get(line) ?? 0) + 1);
  return text.split(/\r?\n/).filter((line) => {
    const count = left.get(line) ?? 0;
    if (count > 0) left.set(line, count - 1);
    return count === 0;
  });
}

function parseArgs(argv) {
  const args = { worktree: false, transcripts: new Map() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--worktree') args.worktree = true;
    else if (['--repo', '--base', '--head', '--plan', '--transcript', '--out'].includes(arg)) {
      const value = argv[(i += 1)];
      if (value === undefined || value.startsWith('--')) throw new InputError(`${arg} has no value`);
      if (arg === '--transcript') {
        const [, family, file] = /^([\w-]+)=(.+)$/s.exec(value) ?? [];
        if (family === undefined) throw new InputError('--transcript must be <family>=<file>');
        if (args.transcripts.has(family)) throw new InputError(`--transcript ${family} given twice`);
        args.transcripts.set(family, file);
      } else if (args[arg.slice(2)] !== undefined) throw new InputError(`${arg} given twice`);
      else args[arg.slice(2)] = value;
    } else throw new InputError(`bad argument ${arg}`);
  }
  for (const key of ['repo', 'base', 'plan', 'out']) if (args[key] === undefined) throw new InputError(`missing --${key}`);
  if ((args.head === undefined) !== args.worktree) throw new InputError('give exactly one of --head <sha> and --worktree');
  return args;
}

function readPlan(file) {
  let families;
  try {
    ({ families } = JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    throw new InputError(`cannot read --plan ${file} as JSON`);
  }
  const isPlan = families !== null && typeof families === 'object' && !Array.isArray(families)
    && Object.values(families).every((files) => Array.isArray(files) && files.every((name) => typeof name === 'string'));
  if (!isPlan) throw new InputError('the plan has no "families" that map each family to a list of files');
  const outside = Object.values(families).flat().find((name) => name === '' || name.includes('\0') || path.posix.isAbsolute(name) || name.split('/').includes('..'));
  if (outside !== undefined) throw new InputError(`the plan names ${nameSpan(outside)}, which is not a path from the repository root`);
  return families;
}

function readTranscript(family, file) {
  let text;
  try {
    text = shownText(readFileSync(file, 'utf8'));
  } catch {
    throw new InputError(`cannot read the transcript of ${family}: ${file}`);
  }
  if (text === null) throw new InputError(`the transcript of ${family} holds no readable record: ${file}`);
  return text;
}

// 'none', 'blob', 'submodule' or 'other', which includes a file that cannot be read.
function typeInWorktree(repo, file) {
  try {
    const stat = lstatSync(path.join(repo, file), { throwIfNoEntry: false });
    if (stat === undefined) return 'none';
    if (stat.isDirectory()) return git(repo, ['--literal-pathspecs', 'ls-files', '-s', '--', file]).stdout.toString('utf8').startsWith('160000 ') ? 'submodule' : 'other';
    if (stat.isFile()) accessSync(path.join(repo, file), constants.R_OK);
    return stat.isFile() ? 'blob' : 'other';
  } catch {
    return 'other';
  }
}

function run(argv, limit) {
  const args = parseArgs(argv);
  const repo = topLevel(args.repo);
  const base = commitOf(repo, 'base', args.base);
  const head = args.worktree ? null : commitOf(repo, 'head', args.head);
  const plan = readPlan(args.plan);
  for (const family of args.transcripts.keys()) if (!Object.hasOwn(plan, family)) throw new InputError(`--transcript names ${family}, which is not in the plan`);

  const read = readerOf(repo, head);
  const from = startOf(repo, base, head);
  const isLink = head === null ? linkCheck(repo) : () => false; // a commit holds the path a link points to
  const typeAt = (commit, file) => git(repo, ['--literal-pathspecs', 'ls-tree', '--full-tree', commit, '--', file]).stdout.toString('utf8').split(' ')[1];
  // The added lines of a file that are long enough, or null when they cannot be counted.
  const readLines = (file) => {
    if (file.endsWith('/')) return null; // a folder: git would answer with the files in it
    if (head === null) {
      const type = typeInWorktree(repo, file);
      if (type === 'none') return typeAt(from, file) === undefined ? null : []; // deleted by the change
      if (isLink(file) || type === 'submodule') return []; // the auditors are told not to read a link
      if (type !== 'blob') return null;
    } else {
      const type = typeAt(head, file);
      if (type === undefined) return typeAt(from, file) === undefined ? null : [];
      if (type !== 'blob') return type === 'commit' ? [] : null;
    }
    const text = read(file);
    // The auditors are told not to read a lockfile or a binary image.
    if (path.posix.basename(file) === 'pnpm-lock.yaml' || isBinary(file, text)) return [];
    return addedLines(textAt(repo, from, file), text).map((line) => line.trim()).filter((line) => line.length >= MIN_LENGTH);
  };
  const cache = new Map();
  const linesOf = (file) => {
    if (!cache.has(file)) cache.set(file, readLines(file));
    return cache.get(file);
  };

  const budget = { left: limit };
  const families = Object.entries(plan).map(([family, names]) => {
    const all = [...new Set(names)].sort().map((file) => ({ file, lines: linesOf(file) }));
    const files = all.filter(({ lines }) => lines !== null);
    const entry = {
      family, transcript: args.transcripts.has(family), added: files.reduce((sum, { lines }) => sum + lines.length, 0),
      unseen: null, files: [], not_counted: all.filter(({ lines }) => lines === null).map(({ file }) => file),
    };
    if (!entry.transcript) return entry;
    const missing = neverShown(files.flatMap(({ lines }) => lines), readTranscript(family, args.transcripts.get(family)), budget);
    if (missing === null) return entry;
    const unseen = files.map(({ file, lines }) => ({ file, unseen: lines.filter((line) => missing.has(line)).length })).filter((one) => one.unseen > 0);
    return { ...entry, unseen: unseen.reduce((sum, one) => sum + one.unseen, 0), files: unseen };
  });
  try {
    writeFileSync(args.out, `${JSON.stringify({ families }, null, 2)}\n`);
  } catch (error) {
    throw new InputError(`cannot write ${args.out}: ${error.message}`);
  }
  console.log(families.map(shownLinesText).join('\n'));
  return 0;
}

export function main(argv, limit = LIMIT) {
  try {
    return run(argv, limit);
  } catch (error) {
    const known = error instanceof InputError;
    console.error(`shown-lines.mjs: ${known ? '' : 'unexpected error: '}${String(error?.message ?? error).split('\n')[0]}`);
    return known ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
