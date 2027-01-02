#!/usr/bin/env node
// How many times the PR audit runs its auditors: twice when the change touches sign-in, access or money, once otherwise.
//
//   node runs.mjs --repo <root> --base <sha> (--head <sha> | --worktree) [--runs 1|2]
//
// The list is references/two-run-triggers.json: three keys about the path, and API calls in a changed line.
//   path_words: words for each subject. A path word is a whole word of a file name or folder name, so `auth` matches
//     `OAuth2Callback` and `(auth)` and not `author`.
//   harmless_phrases: words that together mean something else, as in `privacy-policy`. They count for nothing. The other
//     words of the path still count.
//   path_endings: files that a framework makes a route gate by their name, for each subject.
// Every changed file counts by its path, a deleted file and the old name of a renamed file too. Its content counts for the
// lines that the change added or removed. Style files, documentation, images, fonts, lockfiles and what no audit reads
// never count. A file too large to read counts by its path only, and the reason says so.
//
// --runs 1|2 sets the number in both directions. It prints `Runs: <n>`, `Why: <text>` and the ready arguments for
// findings.mjs. The reason names files and pattern names, never a matched line: a line can hold a secret.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { InputError, TEXT_LIMIT, blobText, git, quote, topLevel } from './app-router.mjs';
import { DIFF_OPTIONS, NEVER_AUDITED, changesOf, commitOf, isBinary, readerOf, sortNames, startOf, textAt } from './changes.mjs';
import { nameSpan, proseText } from './findings.mjs';
import { addedLines } from './shown-lines.mjs';

export const TRIGGERS = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'references', 'two-run-triggers.json'), 'utf8'));

// ---- the list ------------------------------------------------------------------------------

// The words of a name: a run of capitals that ends before a capitalised word (`SSO` of `SSOLogin`), a word with or without
// its capital, a number. Everything else, brackets and `@` included, separates.
const WORD = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g;
const wordsOf = (segment) => (segment.match(WORD) ?? []).map((word) => word.toLowerCase());

// The entries as word lists: `sign-in` is the two words `sign` and `in`.
const split = (entries) => entries.map((entry) => entry.split('-'));
const ENTRIES = TRIGGERS.subjects.map((subject) => ({ subject, entries: split(TRIGGERS.path_words[subject]), endings: TRIGGERS.path_endings[subject] ?? [] }));
const PHRASES = split(TRIGGERS.harmless_phrases);

const standsAt = (words, entry, at) => entry.every((word, j) => words[at + j] === word);
const standsIn = (words, entry) => words.some((_, i) => standsAt(words, entry, i));

// A masked word stays as null, so that the words around a phrase do not become neighbours.
function maskedWordsOf(segment) {
  const words = wordsOf(segment);
  const masked = [...words];
  for (const phrase of PHRASES) words.forEach((_, i) => standsAt(words, phrase, i) && masked.fill(null, i, i + phrase.length));
  return masked;
}

// The subjects whose words or file endings stand in the path. An entry of two words needs them next to each other in one name.
export function pathSubjects(file) {
  const segments = file.split('/').map(maskedWordsOf);
  const endsAs = (ending) => file === ending || file.endsWith(`/${ending}`);
  return ENTRIES.filter(({ entries, endings }) => endings.some(endsAs) || segments.some((words) => entries.some((entry) => standsIn(words, entry)))).map(({ subject }) => subject);
}

const NEVER_EXTENSIONS = new Set(TRIGGERS.never_count.extensions);
const NEVER_NAMES = new Set(TRIGGERS.never_count.names);

export function countsFile(file) {
  const name = path.posix.basename(file);
  return !NEVER_AUDITED.test(file) && !NEVER_NAMES.has(name) && !NEVER_EXTENSIONS.has(path.posix.extname(name).slice(1).toLowerCase());
}

const PATTERNS = TRIGGERS.subjects.flatMap((subject) => TRIGGERS.content_patterns[subject].map(({ name, pattern }) => ({ subject, name, regex: new RegExp(pattern) })));

// The API calls in a text: { subject, name } once for each pattern that matches.
export const contentHits = (text) => PATTERNS.filter(({ regex }) => regex.test(text)).map(({ subject, name }) => ({ subject, name }));

// ---- the change ----------------------------------------------------------------------------

// A file of the commit `commit`, or of the working tree when it is null; '' when there is none, null when it is too large.
function sideText(repo, commit, file, limit) {
  if (commit === null) {
    const found = lstatSync(path.join(repo, file), { throwIfNoEntry: false });
    if (found?.isFile() && found.size > limit) return null;
    return readerOf(repo, null, limit)(file);
  }
  const { text, tooLarge } = blobText(repo, `${commit}:${file}`, { limit });
  if (tooLarge) return null;
  return text ?? textAt(repo, commit, file, limit);
}

// The files that the change deletes. With --no-renames a renamed file is a deleted one and a new one, so the old name is here.
function deletedOf(repo, base, head) {
  const found = git(repo, ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=D', ...DIFF_OPTIONS, head === null ? base : `${base}...${head}`, '--']);
  if (found.status !== 0) throw new Error(`git diff failed in ${repo}: ${found.stderr.toString('utf8').split('\n')[0]}`);
  return sortNames(found.stdout).files;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function touches(repo, base, head, limit) {
  const from = startOf(repo, base, head);
  const { listed, changed } = changesOf(repo, base, head);
  const deleted = deletedOf(repo, base, head);
  const hits = []; // { file, subject, via }
  const tooLarge = [];
  for (const file of [...new Set([...listed, ...deleted])].filter(countsFile).sort()) {
    for (const subject of pathSubjects(file)) hits.push({ file, subject, via: 'path' });
  }
  const viaContent = (file, text) => {
    for (const { subject, name } of contentHits(text)) hits.push({ file, subject, via: `API pattern ${name}` });
  };
  for (const file of changed.filter(countsFile).sort()) {
    const before = sideText(repo, from, file, limit);
    const now = sideText(repo, head, file, limit);
    if (before === null || now === null) tooLarge.push(file);
    else if (!isBinary(file, now)) viaContent(file, [...addedLines(before, now), ...addedLines(now, before)].join('\n'));
  }
  for (const file of deleted.filter(countsFile).sort()) {
    const before = sideText(repo, from, file, limit);
    if (before === null) tooLarge.push(file);
    else if (!isBinary(file, before)) viaContent(file, before);
  }
  return { hits, tooLarge };
}

// ---- the reason ----------------------------------------------------------------------------

const SHOWN_FILES = 3;
const enumerate = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

function reasonOf({ hits, tooLarge }) {
  const order = (subject) => TRIGGERS.subjects.indexOf(subject);
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...hits].sort((a, b) => order(a.subject) - order(b.subject) || compare(a.file, b.file) || (b.via === 'path') - (a.via === 'path') || compare(a.via, b.via));
  const first = new Map();
  for (const hit of sorted) if (!first.has(hit.file)) first.set(hit.file, hit);
  const files = [...first.values()];
  let text = 'no changed path or line touches sign-in, access or money';
  if (files.length > 0) {
    const more = files.length > SHOWN_FILES ? ` and ${plural(files.length - SHOWN_FILES, 'more file')}` : '';
    const shown = files.slice(0, SHOWN_FILES).map(({ file, via }) => `${nameSpan(file)} (${via})`);
    text = `the change touches ${enumerate([...new Set(sorted.map(({ subject }) => subject))])}: ${shown.join(', ')}${more}`;
  }
  if (tooLarge.length > 0) {
    const names = tooLarge.slice(0, SHOWN_FILES).map(nameSpan).join(', ');
    text += `; too large to read, so only ${tooLarge.length === 1 ? 'its path was' : 'their paths were'} checked, not the content: ${names}${tooLarge.length > SHOWN_FILES ? ` and ${plural(tooLarge.length - SHOWN_FILES, 'more file')}` : ''}`;
  }
  return { runs: hits.length > 0 ? 2 : 1, text };
}

// ---- CLI -----------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { worktree: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--worktree') args.worktree = true;
    else if (['--repo', '--base', '--head', '--runs'].includes(arg)) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new InputError(`${arg} has no value`);
      if (args[arg.slice(2)] !== undefined) throw new InputError(`${arg} given twice`);
      args[arg.slice(2)] = argv[(i += 1)];
    } else throw new InputError(`bad argument ${arg}`);
  }
  for (const key of ['repo', 'base']) if (args[key] === undefined) throw new InputError(`missing --${key}`);
  if ((args.head === undefined) !== args.worktree) throw new InputError('give exactly one of --head <sha> and --worktree');
  if (args.runs !== undefined && !['1', '2'].includes(args.runs)) throw new InputError('--runs must be 1 or 2');
  return args;
}

function run(argv, limit) {
  const args = parseArgs(argv);
  const repo = topLevel(args.repo);
  const base = commitOf(repo, 'base', args.base);
  const found = reasonOf(touches(repo, base, args.worktree ? null : commitOf(repo, 'head', args.head), limit));
  const runs = args.runs === undefined ? found.runs : Number(args.runs);
  const why = proseText(args.runs === undefined ? found.text : `the argument --runs ${runs} set the number of runs; the list would have asked for ${found.runs}: ${found.text}`);
  console.log([`Runs: ${runs}`, `Why: ${why}`, `Arguments for findings.mjs: --runs ${runs} --runs-why ${quote(why)}`].join('\n'));
  return 0;
}

export function main(argv, limit = TEXT_LIMIT) {
  try {
    return run(argv, limit);
  } catch (error) {
    const known = error instanceof InputError;
    console.error(`runs.mjs: ${known ? '' : 'unexpected error: '}${String(error?.message ?? error).split('\n')[0]}`);
    return known ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
