#!/usr/bin/env node
// Kanon codebase audit planner: picks the churn hotspots at HEAD, routes files to families, writes coverage.json and coverage.md.
//
//   node hotspots.mjs plan --repo <dir> --framework laravel|symfony|php|nextjs --detect <detect.json> --routes <family-routes.json>
//     [--kanon-yml <file>] [--since <YYYY-MM-DD>] [--top-percent <n>] --out <coverage.json>
//   node hotspots.mjs report --coverage <coverage.json> --out <coverage.md>
//   node hotspots.mjs contract --framework laravel|symfony|php|nextjs --out <contract.txt>
//   node hotspots.mjs context --coverage <coverage.json> [--family <family>] --out <context.txt>
//
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { constants } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SKIP_SEGMENTS = ['vendor', 'node_modules', 'storage', 'public', 'var'];
export const SCOPE_PREFIXES = ['config/', 'database/migrations/', 'bootstrap/', 'routes/', '.github/workflows/'];
export const SCOPE_FILES = ['composer.json'];
// A Next.js app: ignored folders, the extensions and roots of its source, the root config files, and the lockfile that is never read.
export const NEXTJS_SKIP_SEGMENTS = ['node_modules', '.next', '.open-next', '.wrangler'];
export const NEXTJS_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.css'];
export const NEXTJS_ROOTS = ['src/', 'app/'];
export const NEXTJS_ROOT_CONFIG = [/^[^/]+\.config\.[^/]+$/, /^tsconfig[^/]*\.json$/, /^package\.json$/, /^wrangler\.jsonc$/];
export const NEXTJS_EXCLUDED_FILES = ['pnpm-lock.yaml'];
// With a `runtime` key in .ai/kanon.yml the server and container files are in scope too, and so are the worker entry
// scripts under public/, which SKIP_SEGMENTS would otherwise skip. Without the key none of this applies.
export const RUNTIME_FILES = [/^Caddyfile[^/]*$/, /^\.rr\.ya?ml$/, /^Dockerfile[^/]*$/, /^[^/]+\.dockerfile$/, /^(?:docker-)?compose[^/]*\.ya?ml$/, /^\.env\.(?:example|dist)$/];
export const RUNTIME_WORKER_ENTRIES = ['public/frankenphp-worker.php', 'public/index.php'];
export const DEFAULT_TOP_PERCENT = 20;
export const MIN_HOTSPOTS = 10;
export const WINDOW_MONTHS = 12;

class InputError extends Error {}

let FRAMEWORK_FAMILIES = null;
let RUNTIMES = null;
let DATABASES = null;
let parseKanonYml = null;
let APP_ROUTER = null;
// The marker of kanon-pr-audit and the places where it does not count, one definition for both audits.
let isGenerated = null;
let alwaysAudited = null;
let skipReason = null;
// database-plan.mjs of kanon-pr-audit: which files the database auditor of either audit reads, and its context block.
let DATABASE_PLAN = null;

// ---- scope -----------------------------------------------------------------------------
// For nextjs, pathMatchers are the anchored globs of every Next.js rule file's `paths:` (see nextjsPathMatchers).
// Under src/ and app/ a file needs one of the source extensions; a file elsewhere is in scope when it is a root
// config file or a rule file's `paths:` names it.
export function inScope(file, framework = 'php', pathMatchers = [], runtime = null) {
  if (framework === 'nextjs') {
    const segments = file.split('/');
    if (segments.some((segment) => NEXTJS_SKIP_SEGMENTS.includes(segment))) return false;
    if (NEXTJS_EXCLUDED_FILES.includes(segments.at(-1))) return false;
    if (NEXTJS_ROOTS.some((root) => file.startsWith(root))) return NEXTJS_EXTENSIONS.some((ext) => file.endsWith(ext));
    return NEXTJS_ROOT_CONFIG.some((re) => re.test(file)) || pathMatchers.some((re) => re.test(file));
  }
  if (runtime !== null) {
    if (RUNTIME_WORKER_ENTRIES.includes(file)) return true;
    if (!file.split('/').some((segment) => SKIP_SEGMENTS.includes(segment)) && RUNTIME_FILES.some((re) => re.test(path.posix.basename(file)))) return true;
  }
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
  const trimmed = signal.trim();
  if (trimmed.endsWith('()') || trimmed.endsWith('(...)')) return { needle: trimmed.slice(0, trimmed.indexOf('(') + 1) };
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
  return new RegExp(`^${source}$`, 's');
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
// The audited repo is untrusted, so git() is the only place git runs and it is locked down:
// no GIT_* variable of the caller reaches git, replace refs and lazy fetches from a promisor
// remote are off, and the repo's fsmonitor, hooks, split index and signature checks never run.
const GIT_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.splitIndex=false', '-c', 'log.showSignature=false'];

function git(repo, args, input, badInput = false) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' });
  const result = spawnSync('git', ['--no-optional-locks', ...GIT_CONFIG, '-C', repo, ...args], { input, maxBuffer: 1 << 30, env });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const Failure = badInput ? InputError : Error;
    throw new Failure(`git ${args[0]} failed in ${repo}: ${result.stderr.toString().trim().split('\n')[0]}`);
  }
  return result.stdout;
}

const gitText = (repo, args, badInput = false, input = undefined) => git(repo, args, input, badInput).toString('utf8').trim();

function checkRepo(repo) {
  const top = gitText(repo, ['rev-parse', '--show-toplevel'], true);
  if (realpathSync(top) !== realpathSync(repo)) throw new InputError(`--repo ${repo} is not the top level of its git repository (${top}); pass the top level`);
  gitText(repo, ['rev-parse', '--verify', 'HEAD'], true);
}

function listTree(repo) {
  const files = [];
  for (const entry of git(repo, ['ls-tree', '-r', '-z', 'HEAD']).toString('utf8').split('\0')) {
    if (entry === '') continue;
    const tab = entry.indexOf('\t');
    const [mode, , sha] = entry.slice(0, tab).split(' ');
    const file = entry.slice(tab + 1);
    if (mode === '100644' || mode === '100755') files.push({ path: file, sha });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// The contents of `files` ({ path, sha }) as Map sha -> Buffer. git() holds what one command prints, so the files are
// read in parts of about `part` bytes. `limit` is the most bytes that Node can hold as one text.
export function readBlobs(repo, files, { part = 1 << 28, limit = constants.MAX_STRING_LENGTH } = {}) {
  const pathOf = new Map(files.map((f) => [f.sha, f.path]));
  const shas = [...pathOf.keys()];
  const blobs = new Map();
  if (shas.length === 0) return blobs;
  const parts = [];
  let room = 0;
  for (const line of gitText(repo, ['cat-file', '--batch-check'], false, shas.join('\n') + '\n').split('\n')) {
    const [sha, type, size] = line.split(' ');
    if (type !== 'blob') throw new Error(`git cat-file returned ${type} for ${sha}`);
    if (Number(size) > limit) throw new InputError(`cannot read ${nameSpan(pathOf.get(sha))} at HEAD: it holds ${size} bytes, more than the ${limit} that one file can have here`);
    if (parts.length === 0 || Number(size) > room) {
      parts.push([]);
      room = part;
    }
    parts.at(-1).push(sha);
    room -= Number(size);
  }
  for (const some of parts) {
    const out = git(repo, ['cat-file', '--batch'], some.join('\n') + '\n');
    let pos = 0;
    for (const sha of some) {
      const eol = out.indexOf(0x0a, pos);
      const start = eol + 1;
      const end = start + Number(out.toString('utf8', pos, eol).split(' ')[2]);
      blobs.set(sha, out.subarray(start, end));
      pos = end + 1;
    }
  }
  return blobs;
}

// True when the working-tree file at file is not a regular file holding the bytes of blob.
// A symlink at file or above it counts as different, so nothing is read through one.
function differsFromHead(repo, file, blob) {
  let here = repo;
  try {
    for (const part of file.split('/')) {
      here = path.join(here, part);
      if (lstatSync(here).isSymbolicLink()) return true;
    }
    if (!lstatSync(here).isFile()) return true;
    return !readFileSync(here).equals(blob);
  } catch {
    return true;
  }
}

export function monthsBefore(isoDate, months) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

// Counts the in-window commits that touched each file at HEAD and keeps the newest committer time (seconds) of those commits.
// A file name can hold any byte but NUL, so a fixed header marker could be forged by a name. The header carries a random
// nonce that the repo cannot know. Under -z --name-only a record is `\x01<nonce><ct>\x01`, NUL, a newline, then the names
// each ended by NUL, so the first name of a record has one leading newline and only that one is stripped. An empty committer time counts as 0.
function churn(repo, since, present) {
  const counts = new Map();
  const newest = new Map();
  const nonce = randomBytes(16).toString('hex');
  const header = new RegExp(`^\\x01${nonce}(\\d*)\\x01$`);
  const log = git(repo, ['log', '--no-show-signature', `--since=${since}T00:00:00Z`, '--no-merges', '--no-renames', '--name-only', '-z', `--format=%x01${nonce}%ct%x01`, 'HEAD']);
  let time = 0;
  let firstName = false;
  for (const token of log.toString('utf8').split('\0')) {
    const match = header.exec(token);
    if (match !== null) {
      time = Number(match[1]);
      firstName = true;
      continue;
    }
    const file = firstName ? token.replace(/^\n/, '') : token;
    firstName = false;
    if (!present.has(file)) continue;
    counts.set(file, (counts.get(file) ?? 0) + 1);
    newest.set(file, Math.max(newest.get(file) ?? 0, time));
  }
  return { counts, newest };
}

// git compares every new file with every deleted one to see which were moved and edited. Above this many squared it does not.
const RENAME_LIMIT = 1000;
// A placeholder or a test in a migrations folder, such as migrations/.gitignore or tests/Migrations/FooTest.php.
const NO_MIGRATION = /(?:^|\/)(?:\.[^/]*$|tests?\/)/i;

// Which of the migrations and .sql files among `files` (sorted) were added together, for the database auditor: a table that
// one of them creates was not in production when the others ran. `readsAnywhere(file)` tells these files by their name, and
// NO_MIGRATION takes some of them out again. One list per commit that added two or more of them, when one of these is in
// `assigned`.
// A file is listed only when every commit that added it proves something. These prove nothing, so what they add is not new:
// - a merge: it can join files that were released months apart. git log shows no changes for it.
// - an import, the first commit on its line of history that adds such a file: inherited code often arrives in one.
// - a commit that deletes or moves such a file, because what it adds can be the old migration in another form. Here every
//   file of `readsAnywhere` counts, and every path that contains "migrat", such as app/DoctrineMigrations/V1.php.
// And a moved file is older than the commit that moved it.
// Returns null when git cannot read the history: a clone without the old contents cannot tell a file that was moved and
// edited from a new one.
// The names are read as in churn(): the nonce keeps a file name from passing as a header.
function addedTogether(repo, files, readsAnywhere, assigned) {
  const isMigration = (file) => readsAnywhere(file) && !NO_MIGRATION.test(file);
  const canBeOldMigration = (file) => readsAnywhere(file) || /migrat/i.test(file);
  const nonce = randomBytes(16).toString('hex');
  let log;
  let graph;
  try {
    log = git(repo, ['-c', 'log.showRoot=true', 'log', '--no-show-signature', '-M', `-l${RENAME_LIMIT}`, '--diff-filter=ADR', '--name-status', '--no-color', '-z', `--format=%x01${nonce}%H%x01`, 'HEAD']);
    graph = gitText(repo, ['rev-list', '--topo-order', '--reverse', '--parents', 'HEAD']);
  } catch {
    return null;
  }
  const header = new RegExp(`^\\x01${nonce}([0-9a-f]+)\\x01$`);
  const commits = new Map();
  let commit;
  const tokens = log.toString('utf8').split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const sha = header.exec(tokens[i])?.[1];
    const status = tokens[i].trim();
    if (sha !== undefined) commits.set(sha, (commit = { added: [], moved: [], gone: [] }));
    else if (status === 'A') commit.added.push(tokens[(i += 1)]);
    else if (status === 'D') commit.gone.push(tokens[(i += 1)]);
    else if (status.startsWith('R')) {
      commit.gone.push(tokens[(i += 1)]);
      commit.moved.push(tokens[(i += 1)]);
    } else if (status !== '') throw new Error(`git log printed an unknown status ${JSON.stringify(status)}`);
  }
  // Parents come before their children. `known` holds the commits that added such a file or have an ancestor that did.
  const known = new Set();
  for (const line of graph.split('\n')) {
    const [sha, ...parents] = line.split(' ');
    const isLater = parents.some((parent) => known.has(parent));
    if (isLater || commits.get(sha)?.added.some(isMigration)) known.add(sha);
    if (!isLater && commits.has(sha)) commits.get(sha).isImport = true;
  }
  const entries = new Map(files.filter(isMigration).map((file) => [file, []]));
  for (const [sha, { added, moved, gone, isImport }] of commits) {
    const notCompared = added.length * (gone.length - moved.length) > RENAME_LIMIT ** 2;
    const provesNothing = isImport || notCompared || gone.some(canBeOldMigration);
    for (const file of added) entries.get(file)?.push(provesNothing ? null : sha);
    for (const file of moved) entries.get(file)?.push(null);
  }
  const together = new Map();
  for (const [file, by] of entries) {
    if (by.length === 0 || by.includes(null)) continue;
    together.set(by.join(), [...(together.get(by.join()) ?? []), file]);
  }
  return [...together.values()].filter((group) => group.length > 1 && group.some((file) => assigned.has(file)));
}

// ---- args ------------------------------------------------------------------------------
const FLAGS = {
  plan: ['repo', 'framework', 'detect', 'routes', 'kanon-yml', 'since', 'top-percent', 'out'],
  report: ['coverage', 'out'],
  contract: ['framework', 'out'],
  context: ['coverage', 'family', 'out'],
};
const REQUIRED = {
  plan: ['repo', 'framework', 'detect', 'routes', 'out'],
  report: ['coverage', 'out'],
  contract: ['framework', 'out'],
  context: ['coverage', 'out'],
};

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.hasOwn(FLAGS, command ?? '')) throw new InputError('first argument must be plan, report, contract or context; see the usage at the top of hotspots.mjs');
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
  if (args.framework !== undefined) {
    if (args.framework === 'node') throw new InputError('--framework node is not supported: the codebase audit has no routes for Node yet. kanon-pr-audit audits a branch or PR of a Node project');
    if (args.framework === 'nestjs') throw new InputError('--framework nestjs is not supported: the codebase audit has no routes for NestJS yet. kanon-pr-audit audits a branch or PR of a NestJS project');
    if (args.framework === 'vue' || args.framework === 'nuxt') throw new InputError(`--framework ${args.framework} is not supported: the codebase audit has no routes for Vue or Nuxt yet. kanon-pr-audit audits a branch or PR of a Vue or Nuxt project`);
    if (!Object.hasOwn(FRAMEWORK_FAMILIES, args.framework)) throw new InputError('--framework must be laravel, symfony, php or nextjs');
  }
  if (command === 'plan') {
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
function compileRules(detect, inFramework) {
  if (!Array.isArray(detect?.rules)) throw new InputError('the detect file has no "rules" array');
  const unmatchable = { signals: [], paths: [] };
  const rules = [];
  const noDetect = new Map();
  const dead = [];
  const fallbackRule = (rule) => {
    if (!noDetect.has(rule.family)) noDetect.set(rule.family, []);
    noDetect.get(rule.family).push(rule.id);
  };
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
    if (rule.paths === undefined && rule.signals === undefined) fallbackRule(rule);
    else if (compiled.globs.length + compiled.needles.length === 0) {
      dead.push(rule.id);
      fallbackRule(rule);
    }
    rules.push(compiled);
  }
  const order = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || ((a.signal ?? a.path) < (b.signal ?? b.path) ? -1 : (a.signal ?? a.path) > (b.signal ?? b.path) ? 1 : 0);
  unmatchable.signals.sort(order);
  unmatchable.paths.sort(order);
  return { rules, unmatchable, noDetect, dead: dead.sort() };
}

function routesTable(routes, framework) {
  const table = routes?.[framework];
  if (typeof table !== 'object' || table === null) throw new InputError(`the routes file has no "${framework}" table`);
  return table;
}

const vendorNames = (list) => Array.isArray(list) && list.length > 0 && list.every((name) => typeof name === 'string' && /^[A-Za-z_]\w*$/.test(name));

// Finds the top-level namespace of a vendor in PHP code: `\Stripe\` where no longer name ends in it, whatever character
// stands before it, and `Stripe\` as any name of a `use` list. Elsewhere a name without a leading backslash is relative to the
// namespace of the file, and `App\Stripe\Fees` is a class of the project. The pattern reads text, not syntax: a trait `use` in a
// class and the word "use" in a comment match like an import, and `new Stripe\Client()` in a file without a namespace is not
// found. Neither are the keywords in upper case, or the names after a comment inside a `use` list.
// The limit of 500 names before the vendor keeps a huge list in an audited file from overflowing the stack.
// `gap` is the whitespace of PHP, not `\s`: `\s` also matches U+00A0, U+2028 and U+FEFF, which PHP reads as part of a name. A
// character that is both can be split between name and gap in many ways, and a file full of them would hang the audit.
function vendorPattern(vendors) {
  const vendor = `(?:${vendors.join('|')})\\\\`;
  const char = '\\w\\\\\\u0080-\\uffff';
  const gap = '[ \\t\\r\\n]';
  return new RegExp(`(?<![${char}])\\\\${vendor}|\\buse${gap}+(?:(?:function|const)${gap}+)?(?:[${char}]+(?:${gap}+as${gap}+[${char}]+)?${gap}*,${gap}*){0,500}${vendor}`);
}

// An entry of the routes file is a list of globs, used only when a rule of the family has no detect data, or an object.
// The object `{ "paths": [...], "namespace_not_in": ["App", ...], "requires_package": "vendor/name" }` is such a list with
// two more conditions, and needs one of them. A `.php` file also goes to the family when the first segment of its
// `namespace` is not in `namespace_not_in`. With `requires_package` the family is dropped before routing when a
// composer.json or composer.lock of the repository exists and none of them lists the package (`packageGates`).
// The object `{ "always": true, "paths": [...], "signals": [...], "vendors": [...] }` routes next to the detect data of the
// rules: a file goes to the family when a glob matches its path, its text holds a signal or its code names a class or
// function of a vendor (`vendorPattern`). The three lists are optional, but one must be there.
const isRouteObject = (entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry) && !('always' in entry);

// The entry of a family as { paths, namespace_not_in, requires_package }, or null when it has none or is an always entry.
// An object without `always` is read as this form, so a mistyped key gets the message that names the keys of it.
function routeEntry(table, family) {
  const entry = table[family];
  if (Array.isArray(entry)) return { paths: entry };
  if (!isRouteObject(entry)) return null;
  const { paths, namespace_not_in: notIn, requires_package: pkg, ...rest } = entry;
  const texts = (list) => Array.isArray(list) && list.length > 0 && list.every((item) => typeof item === 'string' && item !== '');
  if ((notIn === undefined && pkg === undefined) || !texts(paths) || (notIn !== undefined && !(texts(notIn) && notIn.every((name) => /^[A-Za-z_]\w*$/.test(name)))) || (pkg !== undefined && !(typeof pkg === 'string' && /^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/.test(pkg))) || Object.keys(rest).length > 0) {
    throw new InputError(`the routes file entry of "${family}" must be a list of globs or { "paths": [...], "namespace_not_in": ["<root namespace>", ...], "requires_package": "<vendor/name>" } with one of the last two, or { "always": true, ... }`);
  }
  return { paths, namespace_not_in: notIn, requires_package: pkg };
}

// The first segment of the `namespace` declaration of a PHP file, or null. PHP allows only comments and `declare(...);`
// statements before it, so the scan reads the start of the file forward and stops at the first other thing: a heredoc, a
// comment further down or the word `namespace` in a string never counts. Every step moves on from the current position,
// so the time is linear in the size of the file, whatever it holds. The text is not cut: a long licence header is read through.
const OPEN_TAG = /<\?php(?![\w\u0080-\uffff])/iy;
const SPACE = /[ \t\r\n]+/y;
const LINE_COMMENT = /(?:\/\/|#(?!\[))[^\n]*/y;
const DECLARE = /declare[ \t\r\n]*\(/iy;
const SEMICOLON = /[ \t\r\n]*;/y;
const NAMESPACE_KEYWORD = /namespace[ \t\r\n]+/iy;
const ROOT_NAME = /([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)(?=[\\;{ \t\r\n]|$)/y;
const stepAt = (re, text, at) => {
  re.lastIndex = at;
  return re.exec(text);
};
export function rootNamespace(text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (text.startsWith('#!', i)) {
    const eol = text.indexOf('\n', i);
    if (eol === -1) return null;
    i = eol + 1;
  }
  if (stepAt(OPEN_TAG, text, i) === null) return null;
  i += 5;
  while (i < text.length) {
    let match = stepAt(SPACE, text, i) ?? stepAt(LINE_COMMENT, text, i);
    if (match !== null) {
      i += match[0].length;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return null;
      i = end + 2;
    } else if ((match = stepAt(DECLARE, text, i)) !== null) {
      const close = text.indexOf(')', i + match[0].length);
      if (close === -1) return null;
      const semicolon = stepAt(SEMICOLON, text, close + 1);
      if (semicolon === null) return null;
      i = close + 1 + semicolon[0].length;
    } else if ((match = stepAt(NAMESPACE_KEYWORD, text, i)) !== null) {
      return stepAt(ROOT_NAME, text, i + match[0].length)?.[1] ?? null;
    } else {
      return null;
    }
  }
  return null;
}

function compileAlways(table, families) {
  const always = new Map();
  for (const [family, entry] of Object.entries(table)) {
    if (!families.has(family) || Array.isArray(entry) || isRouteObject(entry)) continue;
    const { always: flag, paths = [], signals = [], vendors, ...rest } = entry ?? {};
    const texts = (list) => Array.isArray(list) && list.every((item) => typeof item === 'string' && item !== '');
    if (flag !== true || Object.keys(rest).length > 0 || !texts(paths) || !texts(signals) || (vendors !== undefined && !vendorNames(vendors)) || (vendors === undefined && paths.length + signals.length === 0)) {
      throw new InputError(`the routes file entry of "${family}" must be a list of globs or { "always": true, "paths": [...], "signals": [...], "vendors": [...] }, with plain namespace names in "vendors"`);
    }
    always.set(family, { globs: paths.map(globToRegExp), needles: signals, vendor: vendors === undefined ? null : vendorPattern(vendors) });
  }
  return always;
}

// The package names that a composer.json (`require`, `require-dev`) or a composer.lock (`packages`, `packages-dev`) lists, or
// null when the text is not JSON or has another shape. Composer writes an empty list as [] or null, which count as empty.
function composerNames(file, text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isObject(data)) return null;
  const lock = path.posix.basename(file) === 'composer.lock';
  const names = new Set();
  for (const key of lock ? ['packages', 'packages-dev'] : ['require', 'require-dev']) {
    const section = data[key];
    if (section === undefined || section === null || (Array.isArray(section) && section.length === 0 && !lock)) continue;
    if (lock) {
      if (!Array.isArray(section) || !section.every((item) => isObject(item) && typeof item.name === 'string')) return null;
      for (const item of section) names.add(item.name);
    } else {
      if (!isObject(section)) return null;
      for (const name of Object.keys(section)) names.add(name);
    }
  }
  return names;
}

// The families of `families` that have a `requires_package` and whose package no composer.json or composer.lock of the tree
// lists, as { family, package, checked }. A tree with no such file, or with a file that cannot be read as one, skips nothing.
function packageGates(repo, all, table, families) {
  const gated = [...families].map((family) => [family, routeEntry(table, family)?.requires_package]).filter(([, pkg]) => pkg !== undefined);
  if (gated.length === 0) return [];
  const files = all.filter((f) => ['composer.json', 'composer.lock'].includes(path.posix.basename(f.path)) && !f.path.split('/').some((segment) => SKIP_SEGMENTS.includes(segment)));
  if (files.length === 0) return [];
  const blobs = readBlobs(repo, files);
  const listed = files.map((f) => composerNames(f.path, blobs.get(f.sha).toString('utf8')));
  if (listed.some((names) => names === null)) return [];
  return gated.filter(([, pkg]) => !listed.some((names) => names.has(pkg))).map(([family, pkg]) => ({ family, package: pkg, checked: files.map((f) => f.path) }));
}

// appFolder is set only on Next.js, where the globs also follow `src/app/` when the app keeps its App Router folder there.
function compileFallbacks(routes, framework, noDetect, families, appFolder = null) {
  const table = routesTable(routes, framework);
  const fallbacks = new Map();
  for (const family of FRAMEWORK_FAMILIES[framework]) {
    const entry = families.has(family) ? routeEntry(table, family) : null;
    if (entry !== null && noDetect.has(family)) {
      fallbacks.set(family, { globs: APP_ROUTER.routeGlobs(entry.paths, appFolder).map(globToRegExp), notIn: entry.namespace_not_in === undefined ? null : new Set(entry.namespace_not_in.map((name) => name.toLowerCase())) });
    }
  }
  // Runtime families have their own table, `runtime`, keyed by family: they belong to no framework list.
  for (const [family, globs] of Object.entries(routes?.runtime ?? {})) {
    if (families.has(family) && noDetect.has(family) && Array.isArray(globs)) fallbacks.set(family, { globs: globs.map(globToRegExp), notIn: null });
  }
  return fallbacks;
}

// `groups` of the routes file maps a framework to the families that share an auditor:
// `{ "one_auditor_up_to_files": 5, "auditors": [["family", ...], ...] }`. A framework without an entry has one auditor per
// family, and its plan and report say nothing about auditors. Returns null for such a framework.
function auditorGroups(routes, framework) {
  const entry = routes?.groups?.[framework];
  if (entry === undefined) return null;
  const { one_auditor_up_to_files: limit, auditors, ...rest } = entry ?? {};
  const isGroup = (group) => Array.isArray(group) && group.length > 0 && group.every((family) => typeof family === 'string');
  if (!Number.isInteger(limit) || limit < 0 || !Array.isArray(auditors) || !auditors.every(isGroup) || Object.keys(rest).length > 0) {
    throw new InputError(`the "groups" entry of ${framework} in the routes file must be { "one_auditor_up_to_files": <n>, "auditors": [["<family>", ...], ...] }`);
  }
  const seen = new Set();
  for (const family of auditors.flat()) {
    if (!FRAMEWORK_FAMILIES[framework].includes(family)) throw new InputError(`the "groups" entry of ${framework} in the routes file names "${family}", which is not a family of ${framework}`);
    if (seen.has(family)) throw new InputError(`the "groups" entry of ${framework} in the routes file names "${family}" twice`);
    seen.add(family);
  }
  return { limit, auditors };
}

// Who reads what: each auditor takes the routed families of its group and every file that one of them got. When the files
// of all groups together are few, one auditor takes all groups. A family in no group has its own auditor, except that one
// auditor takes all families of the database.
function assignAuditors({ limit, auditors }, families, known, databaseFamilies) {
  const grouped = auditors.flat();
  const filesOf = (group) => [...new Set(group.flatMap((family) => families[family]))].sort();
  const routed = (group) => group.filter((family) => families[family] !== undefined);
  const files = filesOf(routed(grouped)).length;
  const shared = files <= limit ? [grouped] : auditors;
  const alone = Object.keys(families).filter((family) => !grouped.includes(family) && !databaseFamilies.includes(family)).map((family) => [family]);
  return {
    grouping: { files, one_auditor_up_to_files: limit, not_audited: known.filter((family) => families[family] === undefined) },
    auditors: [...alone, ...[...shared, databaseFamilies].map(routed).filter((group) => group.length > 0)].map((group) => ({ families: group, files: filesOf(group) })),
  };
}

// ---- Next.js: detection, stack facts, scope globs ---------------------------------------
// The core rule files always apply; an add-on or the overlay only when its detection matches the repo at HEAD.
// This table is the one in kanon-pr-audit/references/fan-out.md ("Rule files"); a test keeps the two equal.
export const NEXTJS_CORE_FAMILIES = ['structure', 'data-and-rendering', 'types-and-tests', 'ui-a11y-seo', 'design-principles', 'access-and-security', 'tooling'];
export const NEXTJS_DETECTIONS = [
  { family: 'untrusted-content', kind: 'add-on', deps: ['react-markdown', 'rehype-sanitize', 'dompurify', 'isomorphic-dompurify', 'sanitize-html'] },
  { family: 'syntax-highlighting', kind: 'add-on', deps: ['react-syntax-highlighter'] },
  { family: 'sentry', kind: 'add-on', deps: ['@sentry/nextjs'] },
  { family: 'turnstile', kind: 'add-on', grep: 'challenges\\.cloudflare\\.com/turnstile' },
  { family: 'radix', kind: 'add-on', deps: ['@radix-ui/*'] },
  { family: 'heroicons', kind: 'add-on', deps: ['@heroicons/react'] },
  { family: 'plausible', kind: 'add-on', grep: 'plausible\\.io/js' },
  { family: 'axios', kind: 'add-on', deps: ['axios'] },
  { family: 'cmdk', kind: 'add-on', deps: ['cmdk'] },
  { family: 'mutation-testing', kind: 'add-on', deps: ['@stryker-mutator/core'] },
  { family: 'cloudflare', kind: 'overlay', deps: ['@opennextjs/cloudflare'], file: 'wrangler.jsonc' },
];
const NEXTJS_DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const NEXTJS_CONFIG = /^next\.config\.[^/]+$/;
const underSource = (file) => NEXTJS_ROOTS.some((root) => file.startsWith(root)) && !file.split('/').some((segment) => NEXTJS_SKIP_SEGMENTS.includes(segment));

// The anchored matchers of every Next.js rule file's `paths:`, as the PR audit's git pathspecs read them.
function nextjsPathMatchers(routes) {
  const table = routesTable(routes, 'nextjs');
  return Object.values(table).flatMap((globs) => (Array.isArray(globs) ? globs.map(globToRegExp) : []));
}

// The blobs the Next.js detection reads: package.json, next.config.* and the files under src/ and app/.
function nextjsInputs(all) {
  return all.filter((f) => f.path === 'package.json' || NEXTJS_CONFIG.test(f.path) || underSource(f.path));
}

export function detectNextjs(all, blobs) {
  const text = (file) => blobs.get(file.sha).toString('utf8');
  const manifest = all.find((f) => f.path === 'package.json');
  if (manifest === undefined) throw new InputError('not a Next.js app: the repo has no package.json at its top level at HEAD. A Next.js audit needs a root package.json with `next` as a dependency; nothing was audited.');
  let pkg;
  try {
    pkg = JSON.parse(text(manifest));
  } catch (error) {
    throw new InputError(`the root package.json is not valid JSON: ${error.message}`);
  }
  const deps = new Set(NEXTJS_DEP_SECTIONS.flatMap((section) => Object.keys(pkg?.[section] ?? {})));
  if (!deps.has('next')) throw new InputError('not a Next.js app: the root package.json has no `next` in dependencies, devDependencies or optionalDependencies (peerDependencies alone does not count). A Next.js audit needs it; nothing was audited.');

  const sources = all.filter((f) => underSource(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const detections = NEXTJS_DETECTIONS.map(({ family, kind, deps: names = [], grep, file }) => {
    let found = names.map((name) => (name.endsWith('/*') ? [...deps].find((d) => d.startsWith(name.slice(0, -1))) : deps.has(name) ? name : undefined)).find((d) => d !== undefined) ?? null;
    if (found === null && grep !== undefined) {
      const re = new RegExp(grep);
      found = sources.find((f) => re.test(text(f)))?.path ?? null;
    }
    if (found === null && file !== undefined && all.some((f) => f.path === file)) found = file;
    if (found !== null) return { family, kind, applied: true, found };
    const wants = [...names.map((n) => `dependency ${n}`), ...(grep === undefined ? [] : [`script ${grep.replaceAll('\\', '')} in src/ or app/`]), ...(file === undefined ? [] : [file])];
    return { family, kind, applied: false, missing: wants.join(' or ') };
  });

  const config = all.filter((f) => NEXTJS_CONFIG.test(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1))[0];
  const source = config === undefined ? '' : text(config).replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1|\/\*[\s\S]*?\*\/|\/\/.*$/gm, (m, quote) => (quote === undefined ? '' : m));
  const stack = {
    config: config?.path ?? null,
    cache_components: /\bcacheComponents\s*:\s*true\b/.test(source),
    react_compiler: /\breactCompiler\s*:\s*(?!false\b|null\b|undefined\b)\S/.test(source) && !/\bcompilationMode\s*:\s*['"]annotation['"]/.test(source),
  };
  // `core` is the language-agnostic layer (core-kanon): it applies to every repo, with the seven core files.
  const families = new Set(['core', ...NEXTJS_CORE_FAMILIES, ...detections.filter((d) => d.applied).map((d) => d.family)]);
  return { stack, detections, families };
}

function routeFile(file, text, rules, fallbacks, anchored = false, always = new Map()) {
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
  let root;
  const rootOf = () => (root === undefined ? (root = file.endsWith('.php') ? rootNamespace(text) : null) : root);
  for (const [family, { globs, notIn }] of fallbacks) {
    if (globs.some((re) => (anchored ? re.test(file) : matchesGlob(re, file)))) add(family, FALLBACK);
    else if (notIn !== null && rootOf() !== null && !notIn.has(rootOf().toLowerCase())) add(family, FALLBACK_NAMESPACE);
  }
  for (const [family, { globs, needles, vendor }] of always) {
    if (globs.some((re) => matchesGlob(re, file))) add(family, ALWAYS_PATH);
    else if (needles.some((needle) => text.includes(needle)) || vendor?.test(text)) add(family, ALWAYS_SIGNAL);
  }
  const families = [...reasons.keys()].sort().map((family) => ({ family, reasons: reasons.get(family).sort() }));
  return { families, hits: Object.fromEntries(Object.keys(hits).sort().map((id) => [id, hits[id]])) };
}

const FALLBACK = 'family fallback';
// A file that matches no glob of the fallback and reaches the family only by the first segment of its namespace.
const FALLBACK_NAMESPACE = 'family fallback by namespace';
const ALWAYS_PATH = 'family path';
const ALWAYS_SIGNAL = 'family signal';
const byFamilyRoute = (families) => families.some(({ reasons }) => reasons.includes(ALWAYS_PATH) || reasons.includes(ALWAYS_SIGNAL));

function decide(isHotspot, families, hits) {
  if (isHotspot && families.length > 0) return { decision: 'deep' };
  if (!isHotspot && Object.keys(hits).length > 0) return { decision: 'pre-filtered' };
  if (isHotspot) return { decision: 'none', reason: 'hotspot with no route: no rule detect and no family fallback matched' };
  if (byFamilyRoute(families)) return { decision: 'none', reason: 'not a hotspot and only a family route matched' };
  if (families.length > 0) return { decision: 'none', reason: 'not a hotspot and only a family fallback matched' };
  return { decision: 'none', reason: 'not a hotspot and no rule detect matched' };
}

// The module of a file, or null when it is in none. On Next.js a module is a folder under src/features
// (src/features/<x>); route folders under app/ and the other src/ folders (app, components, lib) are not modules,
// so their files win a place only by rank. Elsewhere a module is a folder directly under a source root: app/<X> or
// src/<X>. Skeleton folders (config, database, routes), root files and files directly in app/ or src/ are in no module.
export function moduleOf(file, framework = 'php') {
  const parts = file.split('/');
  if (framework === 'nextjs') return parts[0] === 'src' && parts[1] === 'features' && parts.length > 3 ? `src/features/${parts[2]}` : null;
  if ((parts[0] === 'app' || parts[0] === 'src') && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  return null;
}

// `ranked` is every file with a commit, best first. The cut keeps the top `cut`, except inside the lowest commit
// count when those files do not all fit: there each module without a hotspot at a higher count first gets its best
// file of that count, and the places left go in rank order. A file in no module only wins a place by rank.
export function pickHotspots(ranked, counts, cut, framework) {
  if (ranked.length <= cut) return ranked;
  const minCount = counts.get(ranked.at(-1));
  const above = ranked.filter((f) => counts.get(f) > minCount);
  if (above.length >= cut) return ranked.slice(0, cut);
  const tier = ranked.slice(above.length);
  const places = cut - above.length;
  const covered = new Set(above.map((f) => moduleOf(f, framework)));
  const firsts = [];
  for (const f of tier) {
    const module = moduleOf(f, framework);
    if (module === null || covered.has(module)) continue;
    covered.add(module);
    firsts.push(f);
  }
  const chosen = new Set(firsts.slice(0, places));
  for (const f of tier) {
    if (chosen.size >= places) break;
    chosen.add(f);
  }
  return [...above, ...tier.filter((f) => chosen.has(f))];
}

// The runtime of the `runtime` key in the file of --kanon-yml, or null. The family set of an audit without the key is unchanged.
function runtimeOf(args) {
  if (args['kanon-yml'] === undefined) return null;
  let overlay;
  try {
    overlay = parseKanonYml(readFileSync(args['kanon-yml'], 'utf8'));
  } catch (error) {
    throw new InputError(`--kanon-yml ${args['kanon-yml']}: ${error.message}`);
  }
  if (overlay.runtime === null) return null;
  if (RUNTIMES[overlay.runtime].framework !== args.framework) {
    throw new InputError(`--kanon-yml sets runtime ${overlay.runtime}, a ${RUNTIMES[overlay.runtime].framework} runtime, but --framework is ${args.framework}`);
  }
  return overlay.runtime;
}

// What the `database` key in the file of --kanon-yml asks for, or null without it. A Next.js audit checks the value, in
// runtimeOf, and reads nothing else of it. `families` is empty unless the engine's skill is installed and holds an active rule.
function databaseOf(args) {
  if (args['kanon-yml'] === undefined || !Object.hasOwn(DATABASE_PLAN.DATABASE_ROUTES, args.framework)) return null;
  return DATABASE_PLAN.loadDatabase({ framework: args.framework, kanonYml: args['kanon-yml'] });
}

export function plan(args) {
  const repo = path.resolve(args.repo);
  const detect = readJson(args.detect, 'detect file');
  const routes = readJson(args.routes, 'routes file');
  const nextjs = args.framework === 'nextjs';
  let appRouter = null;
  const groups = auditorGroups(routes, args.framework);
  const runtime = runtimeOf(args);
  const runtimeFamilies = runtime === null ? [] : RUNTIMES[runtime].families;
  const database = databaseOf(args);
  const databaseFamilies = database?.families ?? [];
  // Without regard to case, as loadDatabase matches them for the PR audit.
  const databaseGlobs = databaseFamilies.length === 0 ? [] : DATABASE_PLAN.DATABASE_ROUTES[args.framework].map((glob) => new RegExp(globToRegExp(glob).source, 'si'));
  const compile = (families) => {
    const compiled = compileRules(detect, families);
    const always = nextjs ? new Map() : compileAlways(routesTable(routes, args.framework), families);
    return { ...compiled, always, fallbacks: compileFallbacks(routes, args.framework, compiled.noDetect, families, appRouter?.folder) };
  };
  const familySet = new Set([...FRAMEWORK_FAMILIES[args.framework], ...runtimeFamilies, ...databaseFamilies]);
  let compiled = nextjs ? null : compile(familySet);
  // The key adds the files that a path routes to a family of the engine, wherever they are. A signal in the text of a file
  // that is out of scope adds nothing: every text about SQL would count.
  const databasePaths = [...databaseGlobs, ...(compiled?.rules ?? []).filter((rule) => databaseFamilies.includes(rule.family)).flatMap((rule) => rule.globs)];
  const routedByDatabase = (f) => !f.path.split('/').some((segment) => SKIP_SEGMENTS.includes(segment)) && databasePaths.some((re) => matchesGlob(re, f.path));

  checkRepo(repo);
  const head = gitText(repo, ['rev-parse', 'HEAD']);
  const headDate = gitText(repo, ['log', '--no-show-signature', '-1', '--format=%cs', 'HEAD']);
  const since = args.since ?? monthsBefore(headDate, WINDOW_MONTHS);
  const roots = gitText(repo, ['log', '--no-show-signature', '--max-parents=0', '--format=%ct', 'HEAD']).split('\n').map(Number);
  const shallow = gitText(repo, ['rev-parse', '--is-shallow-repository']) === 'true';
  const fullHistory = !shallow && Math.min(...roots) >= Date.parse(`${since}T00:00:00Z`) / 1000;

  const all = listTree(repo);
  if (nextjs) appRouter = APP_ROUTER.appRouterFolder(all.map((f) => f.path));
  const matchers = nextjs ? nextjsPathMatchers(routes) : [];
  const candidates = all.filter((f) => inScope(f.path, args.framework, matchers, runtime) || routedByDatabase(f));
  const blobs = readBlobs(repo, [...candidates, ...(nextjs ? nextjsInputs(all) : [])]);
  const detected = nextjs ? detectNextjs(all, blobs) : null;
  if (nextjs) compiled = compile(detected.families);
  // A family with a `requires_package` that the composer files do not list is dropped, so its signals and fallback stop too.
  // The composer files are read apart from the candidates: they do not change the scope or the cut.
  const skippedFamilies = nextjs ? [] : packageGates(repo, all, routesTable(routes, args.framework), familySet);
  if (skippedFamilies.length > 0) compiled = compile(new Set([...familySet].filter((family) => !skippedFamilies.some((skipped) => skipped.family === family))));
  const { rules, unmatchable, noDetect, dead, fallbacks, always } = compiled;
  // The key adds server and container files to the scope. Such a file is ranked only when a family of the declared
  // runtime routes it: a file no family reads would take a place from a PHP file that one does.
  const routedByRuntime = (f) => routeFile(f.path, blobs.get(f.sha).toString('utf8'), rules, fallbacks, nextjs).families.some(({ family }) => runtimeFamilies.includes(family));
  const scoped = runtime === null ? candidates : candidates.filter((f) => inScope(f.path, args.framework, matchers, null) || routedByDatabase(f) || routedByRuntime(f));
  // Findings in a generated file cannot be fixed by hand. There is no earlier version to check the marker against, as the
  // PR audit does, so the report names every file that was skipped for it, and in some places the marker does not count.
  const textOf = (f) => blobs.get(f.sha).toString('utf8');
  const marked = scoped.filter((f) => isGenerated(textOf(f)));
  const generated = marked.filter((f) => !alwaysAudited(f.path, textOf(f)));
  const tree = scoped.filter((f) => !generated.includes(f));
  const { counts, newest } = churn(repo, since, new Set(scoped.map((f) => f.path)));
  const cut = Math.min(tree.length, Math.max(MIN_HOTSPOTS, Math.ceil((args.topPercent / 100) * tree.length)));
  const ranked = tree
    .map((f) => f.path)
    .filter((f) => (counts.get(f) ?? 0) >= 1)
    .sort((a, b) => counts.get(b) - counts.get(a) || newest.get(b) - newest.get(a) || (a < b ? -1 : a > b ? 1 : 0));
  const hotspots = new Set(pickHotspots(ranked, counts, cut, args.framework));

  const dirty = scoped.some((f) => differsFromHead(repo, f.path, blobs.get(f.sha)));
  const files = [];
  const deep = {};
  const routesOf = new Map([...always, ...databaseFamilies.map((family) => [family, { globs: databaseGlobs, needles: [], vendor: null }])]);
  for (const { path: file, sha } of tree) {
    const { families, hits } = routeFile(file, blobs.get(sha).toString('utf8'), rules, fallbacks, nextjs, routesOf);
    const isHotspot = hotspots.has(file);
    const verdict = decide(isHotspot, families, hits);
    files.push({ path: file, commits: counts.get(file) ?? 0, hotspot: isHotspot, ...verdict, families, hits });
    if (verdict.decision === 'deep') {
      for (const { family } of families) (deep[family] ??= []).push(file);
    }
  }
  const families = Object.fromEntries(Object.keys(deep).sort().map((family) => [family, deep[family]]));
  const databaseAudited = databaseFamilies.some((family) => deep[family] !== undefined);
  const databaseFiles = [...new Set(databaseFamilies.flatMap((family) => deep[family] ?? []))];
  // The last commit of a shallow clone looks like the one that added every file, and nothing says what came before it.
  const together = databaseAudited && !shallow ? addedTogether(repo, all.map((f) => f.path), database.readsAnywhere, new Set(databaseFiles)) : null;
  // Auditors that need a context block because of the database rules, each with the files that the database auditor reads too.
  const exceptions = Object.keys(databaseAudited ? families : {}).flatMap((family) => {
    const shared = databaseFiles.filter((file) => families[family].includes(file)).sort();
    return DATABASE_PLAN.exceptionText(database, { framework: args.framework, family, databaseFiles: shared }) === null ? [] : [[family, shared]];
  });
  // A framework without groups gets a list of auditors only when the database families are to share one.
  const sharing = groups ?? (databaseAudited ? { limit: 0, auditors: [] } : null);
  return {
    head,
    framework: args.framework,
    ...(runtime === null ? {} : { runtime, runtime_audited: runtimeFamilies.some((family) => deep[family] !== undefined) }),
    ...(database === null ? {} : { database: database.engine, small_tables: database.smallTables, database_audited: databaseAudited, ...(databaseAudited ? { added_together: together } : {}), ...(exceptions.length === 0 ? {} : { database_exceptions: Object.fromEntries(exceptions) }) }),
    window: { since, full_history: fullHistory },
    top_percent: args.topPercent,
    hotspot_count: hotspots.size,
    deep_count: files.filter((f) => f.decision === 'deep').length,
    in_scope_count: tree.length,
    generated: generated.map((f) => ({ path: f.path, commits: counts.get(f.path) ?? 0, ...(skipReason(f.path) === null ? {} : { reason: skipReason(f.path) }) })),
    marked_not_skipped: marked.filter((f) => !generated.includes(f)).map((f) => f.path),
    shallow,
    dirty,
    ...(nextjs ? { nextjs: { stack: detected.stack, detections: detected.detections, app_router: appRouter } } : {}),
    unmatchable,
    dead_detect: dead,
    ...(skippedFamilies.length === 0 ? {} : { skipped_families: skippedFamilies }),
    ...(always.size === 0 ? {} : { always_families: [...always.keys()].sort() }),
    fallback_families: Object.fromEntries([...fallbacks.keys()].sort().map((family) => [family, noDetect.get(family).sort()])),
    families,
    ...(sharing === null ? {} : assignAuditors(sharing, families, [...FRAMEWORK_FAMILIES[args.framework], ...runtimeFamilies, ...databaseFamilies], databaseFamilies)),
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
const FALLBACK_NAMESPACE_LABEL = 'routed by family fallback by namespace, not rule detect';
const READ_LABEL = { deep: 'deep read', 'pre-filtered': 'pre-filtered, not verified', none: 'no read' };
const UNUSUAL = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069`]/;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A repo-derived name that could break out of a code span or a line is shown JSON-escaped.
export function unusualName(name) {
  return UNUSUAL.test(name);
}

export function nameSpan(name) {
  if (!unusualName(name)) return `\`${name}\``;
  const escaped = JSON.stringify(name).replace(/[\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069`]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `\`${escaped}\``;
}

// The Next.js header facts, worded as the `--note` lines the orchestrator passes to findings.mjs.
function renderNextjs({ stack, detections, app_router: appRouter }) {
  const applied = detections.filter((d) => d.applied);
  const addOns = applied.filter((d) => d.kind === 'add-on').map((d) => `${d.family} (${nameSpan(d.found)})`);
  const overlay = applied.find((d) => d.kind === 'overlay');
  const missing = detections.filter((d) => !d.applied).map((d) => `${d.family} (${d.missing})`);
  const on = (value) => (value ? 'on' : 'off');
  return [
    `- Stack: Cache Components ${on(stack.cache_components)}, React Compiler ${on(stack.react_compiler)}${stack.config === null ? ' (no next.config.* at the top level)' : ` (from ${nameSpan(stack.config)})`}`,
    `- Add-ons: ${addOns.length === 0 ? 'none' : addOns.join(', ')}. Overlay: ${overlay === undefined ? 'none' : `Cloudflare (${nameSpan(overlay.found)})`}`,
    `- Checked, not applied: ${missing.length === 0 ? 'none' : missing.join(', ')}`,
    ...(appRouter === undefined ? [] : [`- ${APP_ROUTER.describeAppRouter(appRouter)}`]),
  ];
}

export function renderCoverage(coverage) {
  const out = ['## Coverage', ''];
  const { window: win, files } = coverage;
  out.push(`Churn window: commits since ${win.since}. Cut: top ${coverage.top_percent}% of ${coverage.in_scope_count} in-scope files at ${coverage.head.slice(0, 12)}, at least ${MIN_HOTSPOTS} files, ${coverage.hotspot_count} hotspots.`);
  out.push('', 'Hotspots are ranked by commits in the window, then by the newest commit in the window, then by path.');
  out.push('', 'When the cut falls inside the lowest commit count and those files do not all fit, each module (a folder directly under `app/` or `src/`; on Next.js only a folder under `src/features/`) with no hotspot at a higher count first gets its best tied file; files outside a module and the places left go by the same order.');
  out.push('', 'History before a rename is not followed: a renamed file counts its commits from the rename.');
  if (win.full_history) out.push('', 'The repository is younger than the window: the window is the full history.');
  if (coverage.shallow) out.push('', 'Shallow clone: the history is cut, so churn counts are incomplete.');
  if (coverage.dirty) out.push('', 'An in-scope file differs from HEAD (edited, missing, replaced by a symlink, or not a regular file). Only content at HEAD was read; the working-tree versions were excluded.');

  if (coverage.runtime !== undefined) {
    out.push('', `Runtime: ${coverage.runtime}, from the file given with --kanon-yml. Server and container files that a family of this runtime routes (Caddyfile, .rr.yaml, Dockerfile, compose files, .env.example, .env.dist) and the worker entry scripts under public/ are ranked with the rest.`);
    if (coverage.runtime_audited === false) out.push('', `No file was routed to a family of ${coverage.runtime}, so its rules were not audited. Either no file of the project matches them or the family has no rules yet.`);
  }

  if (coverage.database !== undefined) {
    const small = coverage.small_tables.length === 0 ? 'none listed' : coverage.small_tables.map(nameSpan).join(', ');
    out.push('', `Database: ${coverage.database}, from the file given with --kanon-yml. Small tables: ${small}.`);
    if (coverage.database_audited) out.push('', `Files that a path routes to a family of ${coverage.database} (migrations, .sql files, repositories, queries, database settings) are ranked with the rest, also outside the folders that are always in scope. "${ALWAYS_PATH}" next to such a family below means that the file is of one of these kinds.`);
    else out.push('', `No file was routed to a family of ${coverage.database}, so its rules were not audited. Either no hotspot matches them, or the skill of ${coverage.database} is not installed or holds no active rule.`);
  }

  const skippedFamilies = coverage.skipped_families ?? []; // a coverage.json of an older version has none
  if (skippedFamilies.length > 0) {
    out.push('', `Skipped by package: ${skippedFamilies.map(({ family, package: pkg, checked }) => `${family} (${nameSpan(pkg)} is not listed in ${checked.map(nameSpan).join(', ')})`).join('; ')}. No file was routed to ${skippedFamilies.length === 1 ? 'it' : 'them'}.`);
  }

  if (coverage.nextjs !== undefined) out.push('', '### Next.js', '', ...renderNextjs(coverage.nextjs));

  const { generated } = coverage; // a coverage.json of an older version has none
  if (generated !== undefined) {
    out.push('', `### Generated, skipped (${generated.length})`, '');
    if (generated.length === 0) out.push('None.');
    else out.push('The comments at the top of these files say that a tool writes them, so no auditor read them and they are not in the counts above. Nothing else confirms it: a hand-written file with such a comment is skipped too, so check the names.', '');
    for (const f of generated) out.push(`- ${nameSpan(f.path)} (${plural(f.commits, 'commit')})${f.reason === undefined ? '' : `: ${f.reason}`}`);
  }

  const kept = coverage.marked_not_skipped ?? [];
  if (kept.length > 0) {
    const read = new Map(files.map((f) => [f.path, READ_LABEL[f.decision]]));
    out.push('', `Marked as generated, in a place where the comment does not count, so planned like any other file: ${kept.map((file) => `${nameSpan(file)} (${read.get(file)})`).join(', ')}.`);
  }

  const fallbackFamilies = Object.entries(coverage.fallback_families ?? {});
  const dead = coverage.dead_detect ?? [];
  if (fallbackFamilies.length > 0 || dead.length > 0) out.push('', '### Family fallback', '');
  for (const [family, ids] of fallbackFamilies) {
    if (coverage.framework === 'nextjs') {
      out.push(`- ${family} routes files matching its fallback patterns by fallback because ${plural(ids.length, 'rule')} have no detect.`);
      continue;
    }
    out.push(
      family === 'php-core'
        ? `- php-core routes every PHP hotspot by fallback because ${ids.join(', ')} have no detect.`
        : `- ${family} routes files matching its fallback patterns by fallback because ${ids.join(', ')} have no detect.`
    );
  }
  if (dead.length > 0) out.push(`- Detect unmatchable, family routed by fallback: ${dead.join(', ')}.`);

  const always = coverage.always_families ?? [];
  if (always.length > 0) out.push('', '### Family routes', '', `A file also goes to these families when its path or its text matches their entry in family-routes.json, shown below as "${ALWAYS_PATH}" or "${ALWAYS_SIGNAL}", even when no rule detect matches: ${always.join(', ')}.`);

  if (coverage.auditors !== undefined) {
    const { files: count, one_auditor_up_to_files: limit, not_audited: notAudited } = coverage.grouping;
    out.push('', `### Auditors (${coverage.auditors.length})`, '');
    if (count > 0) out.push(`${plural(count, 'file')} ${count === 1 ? 'was' : 'were'} routed to the families that share auditors, ${count > limit ? `more than ${limit}, so each group has its own auditor` : `not more than ${limit}, so one auditor takes them all`}. An auditor reads each of its files against the rules of all its families, so a file can be checked by more families than its line under "Deep read" names.`, '');
    for (const auditor of coverage.auditors) out.push(`- ${auditor.families.join(', ')}: ${plural(auditor.files.length, 'file')}`);
    if (coverage.auditors.length === 0) out.push('None.');
    if (notAudited.length > 0) out.push('', `Not audited, no deep-read file was routed to them: ${notAudited.join(', ')}.`);
  }

  const deep = files.filter((f) => f.decision === 'deep');
  out.push('', `### Deep read (${deep.length})`, '');
  if (deep.length === 0) out.push('None.');
  for (const f of deep) {
    const parts = f.families.map(({ family, reasons }) => `${family}: ${reasons.length === 1 && reasons[0] === FALLBACK ? FALLBACK_LABEL : reasons.length === 1 && reasons[0] === FALLBACK_NAMESPACE ? FALLBACK_NAMESPACE_LABEL : reasons.join(', ')}`);
    out.push(`- ${nameSpan(f.path)} (${plural(f.commits, 'commit')}): ${parts.join('; ')}`);
  }

  const pre = files.filter((f) => f.decision === 'pre-filtered');
  out.push('', `### Files pre-filtered, not verified (${pre.length})`, '');
  if (pre.length === 0) out.push('None.');
  else out.push('No auditor read these files. The rule IDs below matched a rule detect pattern; a match is a lead, not a finding.', '');
  for (const f of pre) out.push(`- ${nameSpan(f.path)} (${plural(f.commits, 'commit')}): ${Object.entries(f.hits).map(([id, n]) => `${id} x${n}`).join(', ')}`);

  const unread = files.filter((f) => f.decision === 'none');
  const hotUnread = unread.filter((f) => f.hotspot);
  out.push('', `### No read (${unread.length})`, '');
  if (hotUnread.length > 0) out.push('Hotspots with no read:', '');
  for (const f of hotUnread) out.push(`- ${nameSpan(f.path)} (${plural(f.commits, 'commit')}): ${f.reason}`);
  const cold = unread.filter((f) => !f.hotspot);
  const onlyFallback = cold.filter((f) => f.families.length > 0).length;
  out.push('', `Not hotspots: ${plural(onlyFallback, 'file')} matched only a family fallback${always.length > 0 || coverage.database !== undefined ? ' or a family route' : ''}, ${plural(cold.length - onlyFallback, 'file')} matched nothing.`, '');
  for (const f of cold) out.push(`- ${nameSpan(f.path)} (${plural(f.commits, 'commit')}): ${f.reason}`);

  const odd = [...files, ...(generated ?? [])].filter((f) => unusualName(f.path));
  if (odd.length > 0) {
    out.push('', `### Unusual file names (${odd.length})`, '', 'These names hold control characters or a backtick, so they are shown JSON-escaped.', '');
    for (const f of odd) out.push(`- ${nameSpan(f.path)}`);
  }

  const { signals, paths } = coverage.unmatchable;
  out.push('', `### Unmatchable detect data (${signals.length} signals, ${paths.length} paths)`, '');
  out.push('These never match, so a file is never routed or pre-filtered by them.', '');
  for (const s of signals) out.push(`- ${s.id} signal \`${s.signal.replaceAll('`', "'")}\`: ${s.why}`);
  for (const p of paths) out.push(`- ${p.id} path \`${p.path}\`: placeholder in a glob`);
  return out.join('\n') + '\n';
}

// ---- contract --------------------------------------------------------------------------
// The text every auditor gets. The contract file is written for PHP; a Next.js app has its scripts in another manifest.
export function contractFor(framework) {
  const file = new URL('../references/auditor-contract-codebase.md', import.meta.url);
  const text = readFileSync(file, 'utf8').split('\n```\n')[1];
  if (text === undefined) throw new Error('references/auditor-contract-codebase.md has no fenced contract');
  return framework === 'nextjs' ? text.replaceAll('composer.json', 'package.json').replaceAll('composer script', 'package.json script') : text;
}

// ---- context ---------------------------------------------------------------------------
// The context block of the database auditor, from the plan, so that the prompt names the engine, the small tables and the
// families that the plan did.
function databaseContext({ framework, database, small_tables: smallTables, database_audited: audited, added_together: together, families: routed }, file) {
  if (audited !== true) throw new InputError(`${file} plans no database auditor, so there is no context to write`);
  const { families, skill } = DATABASES[database];
  return DATABASE_PLAN.contextText({ engine: database, smallTables, skill, families: families.filter((family) => routed[family] !== undefined) }, framework, { wholeRepo: true, addedTogether: together });
}

// The context block of another auditor, which leaves a fault to the database auditor, for the files that the plan found.
function exceptionContext({ framework, database, small_tables: smallTables, database_exceptions: exceptions }, family, file) {
  const databaseFiles = exceptions !== undefined && Object.hasOwn(exceptions, family) ? exceptions[family] : [];
  const text = databaseFiles.length === 0 ? null : DATABASE_PLAN.exceptionText({ engine: database, smallTables, rules: DATABASE_PLAN.activeRules(database).rules ?? new Map() }, { framework, family, databaseFiles });
  if (text === null) throw new InputError(`${file} holds no context block for the family ${JSON.stringify(family)}: "database_exceptions" names the families that have one`);
  return text;
}

// ---- main ------------------------------------------------------------------------------
export async function main(argv) {
  try {
    const findingsUrl = new URL('../../kanon-pr-audit/scripts/findings.mjs', import.meta.url);
    if (!existsSync(findingsUrl)) {
      console.error('hotspots.mjs: the kanon-pr-audit skill is missing: install it next to kanon-codebase-audit (needs ../../kanon-pr-audit/scripts/findings.mjs)');
      return 1;
    }
    const urls = ['app-router.mjs', 'changes.mjs'].map((name) => new URL(`../../kanon-pr-audit/scripts/${name}`, import.meta.url));
    const absent = urls.find((url) => !existsSync(url));
    if (absent !== undefined) {
      console.error(`hotspots.mjs: the kanon-pr-audit skill is too old: it has no scripts/${path.posix.basename(absent.pathname)}. Install the current kanon-pr-audit next to kanon-codebase-audit`);
      return 1;
    }
    APP_ROUTER = await import(urls[0].href);
    ({ isGenerated, alwaysAudited, skipReason } = await import(urls[1].href));
    if (alwaysAudited === undefined) {
      console.error('hotspots.mjs: the kanon-pr-audit skill is too old: its scripts/changes.mjs has no alwaysAudited. Install the current kanon-pr-audit next to kanon-codebase-audit');
      return 1;
    }
    const databaseUrl = new URL('../../kanon-pr-audit/scripts/database-plan.mjs', import.meta.url);
    if (!existsSync(databaseUrl)) {
      console.error('hotspots.mjs: the kanon-pr-audit skill is too old: it has no scripts/database-plan.mjs. Install the current kanon-pr-audit next to kanon-codebase-audit');
      return 1;
    }
    DATABASE_PLAN = await import(databaseUrl.href);
    ({ FRAMEWORK_FAMILIES, RUNTIMES, DATABASES, parseKanonYml } = await import(findingsUrl.href));
    const args = parseArgs(argv);
    if (args.command === 'plan') {
      const coverage = plan(args);
      writeOut(args.out, JSON.stringify(coverage, null, 2) + '\n');
    } else if (args.command === 'contract') {
      writeOut(args.out, `${contractFor(args.framework)}\n`);
    } else {
      const coverage = readJson(args.coverage, 'coverage file');
      if (!Array.isArray(coverage?.files) || coverage.window === undefined || coverage.unmatchable === undefined) {
        throw new InputError(`${args.coverage} is not a coverage.json written by plan`);
      }
      writeOut(args.out, args.command === 'report' ? renderCoverage(coverage) : `${args.family === undefined ? databaseContext(coverage, args.coverage) : exceptionContext(coverage, args.family, args.coverage)}\n`);
    }
    return 0;
  } catch (error) {
    // The scripts of kanon-pr-audit have an InputError of their own.
    if (error instanceof InputError || (APP_ROUTER !== null && error instanceof APP_ROUTER.InputError)) {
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

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = await main(process.argv.slice(2));
