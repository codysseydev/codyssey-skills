#!/usr/bin/env node
// Counts the added lines of a change that no tool ever showed to the auditor they were assigned to.
//
//   node shown-lines.mjs --repo <root> --base <sha> (--head <sha> | --worktree) --plan <plan.json>
//     [--transcript <family>=<file>]... --out <shown.json>
//
// The plan is a JSON object whose "families" maps each family to its changed files; plan.json of node-packages.mjs is one.
// A transcript is the JSONL file of one auditor's session: one object per line, tool results inside `message.content`.
// A line counts as shown when its text stands anywhere in a tool result, so the counts are the least that was missed.
//
// A transcript holds whatever the auditor read. This script prints and writes counts and file names, never a line of a
// transcript or of the change, also in its error messages.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { InputError, git, topLevel } from './app-router.mjs';
import { DIFF_OPTIONS, changesOf, commitOf, isBinary } from './changes.mjs';
import { nameSpan, shownLinesText } from './findings.mjs';

// Shorter lines, such as `});` or `return;`, repeat across files, so they say nothing about what was read.
const MIN_LENGTH = 10;

// The text of every tool result in a transcript.
export function shownText(jsonl) {
  const parts = [];
  for (const line of jsonl.split('\n')) {
    let content;
    try {
      content = JSON.parse(line)?.message?.content;
    } catch {
      continue; // cut off, or no JSON: its lines count as not shown
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== 'tool_result') continue;
      const texts = Array.isArray(block.content) ? block.content.map((part) => part?.text) : [block.content];
      parts.push(...texts.filter((text) => typeof text === 'string'));
    }
  }
  return parts.join('\n');
}

// The set of `lines` that stand nowhere in `text`. It walks the text once: thousands of lines against megabytes of text
// are too many for a search per line.
function neverShown(lines, text) {
  const missing = new Set(lines);
  const lengths = new Map(); // the first characters of a line -> the lengths of the lines that start so
  for (const line of missing) {
    const start = line.slice(0, MIN_LENGTH);
    if (!lengths.has(start)) lengths.set(start, new Set());
    lengths.get(start).add(line.length);
  }
  for (let i = 0; i + MIN_LENGTH <= text.length && missing.size > 0; i += 1) {
    for (const length of lengths.get(text.slice(i, i + MIN_LENGTH)) ?? []) missing.delete(text.slice(i, i + length));
  }
  return missing;
}

function addedLines(repo, range, file) {
  const diff = git(repo, ['--literal-pathspecs', 'diff', ...DIFF_OPTIONS, '--no-color', '-U0', '--text', range, '--', file]);
  if (diff.status !== 0) throw new Error(`git diff failed in ${repo}`);
  const added = [];
  let inHunk = false; // before the first hunk stands `+++ <file>`
  for (const line of diff.stdout.toString('utf8').split('\n')) {
    if (line.startsWith('@@')) inHunk = true;
    else if (line.startsWith('diff ')) inHunk = false;
    else if (inHunk && line.startsWith('+')) added.push(line.slice(1));
  }
  return added;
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
  return families;
}

function readTranscript(family, file) {
  let text;
  try {
    text = shownText(readFileSync(file, 'utf8'));
  } catch {
    throw new InputError(`cannot read the transcript of ${family}: ${file}`);
  }
  if (text === '') throw new InputError(`the transcript of ${family} holds no tool result: ${file}`);
  return text;
}

function run(argv) {
  const args = parseArgs(argv);
  const repo = topLevel(args.repo);
  const base = commitOf(repo, 'base', args.base);
  const head = args.worktree ? null : commitOf(repo, 'head', args.head);
  const plan = readPlan(args.plan);
  for (const family of args.transcripts.keys()) if (!Object.hasOwn(plan, family)) throw new InputError(`--transcript names ${family}, which is not in the plan`);

  const { listed, untracked, changed, read } = changesOf(repo, base, head);
  const range = head === null ? base : `${base}...${head}`;
  const cache = new Map();
  const linesOf = (file) => {
    if (cache.has(file)) return cache.get(file);
    if (!listed.includes(file)) throw new InputError(`the plan names ${nameSpan(file)}, which this change does not touch`);
    // The auditors are told not to read a lockfile or an image. A link or a submodule is no text to read.
    const skipped = !changed.includes(file) || path.posix.basename(file) === 'pnpm-lock.yaml' || isBinary(file, read(file));
    const added = skipped ? [] : untracked.has(file) ? read(file).split('\n') : addedLines(repo, range, file);
    cache.set(file, added.map((line) => line.trim()).filter((line) => line.length >= MIN_LENGTH));
    return cache.get(file);
  };

  const families = Object.entries(plan).map(([family, names]) => {
    const files = [...new Set(names)].sort().map((file) => ({ file, lines: linesOf(file) }));
    const added = files.reduce((sum, { lines }) => sum + lines.length, 0);
    if (!args.transcripts.has(family)) return { family, transcript: false, added, unseen: null, files: [] };
    const missing = neverShown(files.flatMap(({ lines }) => lines), readTranscript(family, args.transcripts.get(family)));
    const unseen = files.map(({ file, lines }) => ({ file, unseen: lines.filter((line) => missing.has(line)).length })).filter((entry) => entry.unseen > 0);
    return { family, transcript: true, added, unseen: unseen.reduce((sum, entry) => sum + entry.unseen, 0), files: unseen };
  });
  try {
    writeFileSync(args.out, `${JSON.stringify({ families }, null, 2)}\n`);
  } catch (error) {
    throw new InputError(`cannot write ${args.out}: ${error.message}`);
  }
  console.log(families.map(shownLinesText).join('\n'));
  return 0;
}

export function main(argv) {
  try {
    return run(argv);
  } catch (error) {
    const known = error instanceof InputError;
    console.error(`shown-lines.mjs: ${known ? '' : 'unexpected error: '}${String(error?.message ?? error).split('\n')[0]}`);
    return known ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
