#!/usr/bin/env node
// Where a Next.js app keeps its App Router folder, and the family globs that follow it.
//
// Next.js reads `app/` at the repo root, or `src/app/`, and ignores `src/app/` when a root `app/` exists
// (https://nextjs.org/docs/app/api-reference/file-conventions/src-folder). The `paths:` globs of the rule files
// are anchored at the repo root, so `app/**` misses `src/app/...`. routeGlobs adds the `src/` form.
//
//   node app-router.mjs --repo <root> (--head <sha> | --worktree) <rule-file.md>...
//
// Prints the App Router line, then one line per rule file: its `paths:` globs, translated, as git pathspecs ready
// to paste after `--`. The folder comes from the whole tree at <sha> (or the working tree), never from the changed files.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { constants } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function appRouterFolder(files) {
  const root = files.some((file) => file.startsWith('app/'));
  const src = files.some((file) => file.startsWith('src/app/'));
  if (root) return { folder: 'app', ignored: src ? 'src/app' : null };
  return { folder: src ? 'src/app' : null, ignored: null };
}

export function routeGlobs(globs, folder) {
  if (folder !== 'src/app') return globs;
  return [...new Set(globs.flatMap((glob) => (glob.startsWith('app/') ? [glob, `src/${glob}`] : [glob])))];
}

export function describeAppRouter({ folder, ignored }) {
  if (folder === null) return 'App Router folder: none (no `app/` or `src/app/`)';
  if (ignored !== null) return `App Router folder: \`${folder}/\` (\`${ignored}/\` exists too and Next.js ignores it)`;
  return folder === 'app' ? 'App Router folder: `app/`' : 'App Router folder: `src/app/` (no `app/` at the repo root)';
}

const CORE_PARTS = ['types-and-tests.md', 'ui-a11y-seo.md', 'design-principles.md'];

export class InputError extends Error {}

// The repo is untrusted: no GIT_* variable of the caller reaches git, and the repo's pager, fsmonitor, hooks and split index never run.
// The commands that node-packages.mjs writes into a prompt use these settings too. `lazyFetch` lets git fetch an object that a
// partial clone does not have. git then contacts the remote with the transport settings of the repo's own configuration,
// which can name programs: safe only in a fresh clone, as step 1 of the skill asks for. A committed file sets them only where the
// user's own configuration includes that file.
export const GIT_ENV = { GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' };
export const GIT_OPTIONS = ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.splitIndex=false'];
export function git(repo, args, { lazyFetch = false, maxBuffer = 1 << 30 } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, GIT_ENV);
  if (lazyFetch) delete env.GIT_NO_LAZY_FETCH;
  const result = spawnSync('git', [...GIT_OPTIONS, '-C', repo, ...args], { maxBuffer, env });
  if (result.error) throw result.error;
  return result;
}

// The most bytes of one file that Node can hold as text.
export const TEXT_LIMIT = constants.MAX_STRING_LENGTH;

// The text of a blob, named as git names it (`<commit>:<path>`). Returns { text }, { tooLarge: true } when it has more
// than `limit` bytes, or {} when git cannot give it. git is stopped at the limit, so a huge file is never held whole.
export function blobText(repo, name, { limit = TEXT_LIMIT, lazyFetch = false } = {}) {
  try {
    const found = git(repo, ['cat-file', 'blob', name], { lazyFetch, maxBuffer: limit });
    return found.status === 0 ? { text: found.stdout.toString('utf8') } : {};
  } catch (error) {
    if (error.code === 'ENOBUFS') return { tooLarge: true };
    throw error;
  }
}

export const names = (buffer) => buffer.toString('utf8').split('\0').filter((name) => name !== '');

export function treeFiles(repo, head) {
  if (!/^[0-9A-Za-z][^\s]*$/.test(head)) throw new InputError(`--head ${JSON.stringify(head)} is not a commit`);
  const commit = git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${head}^{commit}`]);
  if (commit.status !== 0) throw new InputError(`--head ${head} is not a commit in ${repo}`);
  const sha = commit.stdout.toString('utf8').trim();
  const listed = git(repo, ['ls-tree', '-r', '-z', '--name-only', sha]);
  if (listed.status !== 0) throw new Error(`git ls-tree failed in ${repo}`);
  return names(listed.stdout);
}

export function worktreeFiles(repo) {
  const present = git(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const deleted = git(repo, ['ls-files', '-z', '--deleted']);
  if (present.status !== 0 || deleted.status !== 0) throw new Error(`git ls-files failed in ${repo}`);
  const gone = new Set(names(deleted.stdout));
  return names(present.stdout).filter((file) => !gone.has(file));
}

// The globs of the `paths:` list in the front matter. An item not written as `  - '<glob>'` stops the run.
export function frontmatterPaths(text, file = 'rule file') {
  const all = text.split('\n');
  if (all[0] !== '---') return [];
  const end = all.indexOf('---', 1);
  const globs = [];
  let inPaths = false;
  for (let i = 1; i < (end === -1 ? all.length : end); i += 1) {
    if (all[i] === 'paths:') inPaths = true;
    else if (inPaths && /^\s/.test(all[i])) {
      const item = /^ {2}- '([^']+)'$/.exec(all[i]);
      if (item === null) throw new InputError(`${file}: line ${i + 1} is not a \`  - '<glob>'\` item of paths:`);
      globs.push(item[1]);
    } else inPaths = false;
  }
  return globs;
}

export const quote = (spec) => `'${spec.replaceAll("'", "'\\''")}'`;
// The absolute path of --repo, which must be the top level of a git repository.
export function topLevel(given) {
  const repo = path.resolve(given);
  if (!existsSync(repo) || !statSync(repo).isDirectory()) throw new InputError(`--repo ${given} is not a directory`);
  const top = git(repo, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0) throw new InputError(`--repo ${given} is not a git repository`);
  if (realpathSync(top.stdout.toString('utf8').trim()) !== realpathSync(repo)) throw new InputError(`--repo ${given} is not the top level of its git repository; pass the top level`);
  return repo;
}

const pathspecs = (globs) => globs.map((glob) => quote(`:(top,glob)${glob}`)).join(' ');

function parseArgs(argv) {
  const args = { files: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--worktree') args.worktree = true;
    else if (arg === '--repo' || arg === '--head') {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new InputError(`${arg} has no value`);
      args[arg.slice(2)] = argv[(i += 1)];
    } else if (arg.startsWith('--')) throw new InputError(`bad argument ${arg}`);
    else args.files.push(arg);
  }
  if (args.repo === undefined) throw new InputError('missing --repo');
  if ((args.head === undefined) === (args.worktree === undefined)) throw new InputError('give exactly one of --head <sha> and --worktree');
  if (args.files.length === 0) throw new InputError('give at least one rule file');
  return args;
}

export function main(argv) {
  try {
    const args = parseArgs(argv);
    const repo = topLevel(args.repo);
    const rules = args.files.map((file) => {
      let text;
      try {
        text = readFileSync(file, 'utf8');
      } catch (error) {
        throw new InputError(`cannot read ${file}: ${error.message}`);
      }
      const globs = frontmatterPaths(text, file);
      if (globs.length === 0) throw new InputError(`${file} has no paths: in its front matter`);
      return { name: path.basename(file), globs };
    });
    const found = appRouterFolder(args.worktree ? worktreeFiles(repo) : treeFiles(repo, args.head));
    const out = [describeAppRouter(found)];
    for (const { name, globs } of rules) out.push(`${name}: ${pathspecs(routeGlobs(globs, found.folder))}`);
    const parts = CORE_PARTS.map((name) => rules.find((rule) => rule.name === name));
    if (parts.every((part) => part !== undefined)) {
      out.push(`core.md: ${pathspecs(routeGlobs([...new Set(parts.flatMap((part) => part.globs))], found.folder))}`);
    }
    console.log(out.join('\n'));
    return 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`app-router.mjs: ${error.message}`);
      return 2;
    }
    console.error(`app-router.mjs: unexpected error: ${String(error?.message ?? error).split('\n')[0]}`);
    return 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
