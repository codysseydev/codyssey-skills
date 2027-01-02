#!/usr/bin/env node
// Proposes a value for the `runtime` key of .ai/kanon.yml from the files of a repo. It only proposes: the audits
// never switch a runtime family on from these signals, only from the key (see RUNTIMES in findings.mjs).
//
//   node runtime-signals.mjs --framework laravel|symfony --repo <dir> (--head <sha> | --worktree)
//
// Prints one ready argument, `--note '<text>'`, for findings.mjs (the text can hold a file name of the audited repo, so
// control characters are escaped and the text is shell-quoted), or nothing when no signal was found. Exit 0, 2 on bad input.
// The signals and what each one proves are in references/runtime-signals.md.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { blobText, git, quote, topLevel } from './app-router.mjs';
import { loadedFamilies, nameSpan, parseRules, proseText, RUNTIMES } from './findings.mjs';

export const READ_LIMIT = 512 * 1024; // bytes
// A line longer than this is not looked at: the files belong to the audited project, and every expression below is
// linear on a line, so a hostile file costs time in proportion to its size only.
export const LINE_LIMIT = 2000;
const SKIPPED = ['.git', 'vendor', 'node_modules', 'storage', 'var'];
// Files whose text is read. composer.json, composer.lock and config/octane.php only at the root; the rest by base name.
const ROOT_FILES = /^(composer\.(json|lock)|config\/octane\.php)$/;
const CANDIDATES = [/^Dockerfile/, /\.dockerfile$/, /^(docker-)?compose[^/]*\.ya?ml$/, /^Caddyfile/, /^\.env\.(example|dist)$/, /^(index|worker|frankenphp-worker)\.php$/, /^\.rr\.ya?ml$/];
const isCandidate = (name) => ROOT_FILES.test(name) || CANDIDATES.some((re) => re.test(path.posix.basename(name)));
const skipped = (name) => name.split('/').some((part) => SKIPPED.includes(part));

function gitOut(repo, args) {
  const r = git(repo, args);
  return r.status === 0 ? r.stdout.toString('utf8') : null;
}

// The package names the root composer.json requires, or the root composer.lock installs. Raw text is not read: a lock
// file holds the require-dev block of every package, so Octane's own dev packages would look like the project's.
function composerNames(files) {
  const names = new Set();
  for (const [name, text] of files) {
    if (name !== 'composer.json' && name !== 'composer.lock') continue;
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    for (const key of ['require', 'require-dev']) for (const pkg of Object.keys(data?.[key] ?? {})) names.add(pkg);
    for (const key of ['packages', 'packages-dev']) for (const item of Array.isArray(data?.[key]) ? data[key] : []) if (typeof item?.name === 'string') names.add(item.name);
  }
  return names;
}

// { files: Map path -> text, names: Set of every path } at a commit or in the working tree. Both skip the same folders
// and large files, so the two modes agree. `wanted` picks the paths whose text is read (database-signals.mjs passes its own).
export function readRepo({ repo, head, worktree }, wanted = isCandidate) {
  topLevel(repo); // --repo on a subfolder would list only that folder (or read its files as the root), so both modes refuse it
  const names = new Set();
  const files = new Map();
  if (worktree) {
    const walk = (dir, rel) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIPPED.includes(entry.name)) continue;
        const abs = path.join(dir, entry.name);
        const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) walk(abs, relPath);
        else if (entry.isFile()) {
          names.add(relPath);
          if (wanted(relPath) && lstatSync(abs).size <= READ_LIMIT) files.set(relPath, readFileSync(abs, 'utf8'));
        }
      }
    };
    walk(repo, '');
    return { files, names };
  }
  const listing = gitOut(repo, ['ls-tree', '-r', '-z', '--name-only', head]);
  if (listing === null) throw new Error(`--head ${head} is not a commit in ${repo}`);
  for (const name of listing.split('\0').filter(Boolean)) {
    if (skipped(name)) continue;
    names.add(name);
    if (wanted(name)) {
      const { text } = blobText(repo, `${head}:${name}`, { limit: READ_LIMIT });
      if (text !== undefined) files.set(name, text);
    }
  }
  return { files, names };
}

// The lines of a file that are not comments and not too long. PHP comments start with //, # or a block comment.
const COMMENT = { php: /^[ \t]*(\/\/|#|\*|\/\*)/, other: /^[ \t]*#/ };
export function codeLines(name, text) {
  const comment = name.endsWith('.php') ? COMMENT.php : COMMENT.other;
  return text.split('\n').filter((line) => line.length <= LINE_LIMIT && !comment.test(line));
}

// The first [name, match] whose base name matches nameRe and which has a code line matching lineRe.
function find(files, nameRe, lineRe) {
  for (const [name, text] of files) {
    if (!nameRe.test(path.posix.basename(name)) && !nameRe.test(name)) continue;
    for (const line of codeLines(name, text)) {
      const match = lineRe.exec(line);
      if (match !== null) return { name, match };
    }
  }
  return undefined;
}

// Whether the rules of a runtime value can be audited: its skill sits next to this one and holds an active rule.
function hasActiveRule(value) {
  const { families, skill } = RUNTIMES[value];
  const references = fileURLToPath(new URL(`../../${skill}/references`, import.meta.url));
  if (!existsSync(references)) return false;
  const have = loadedFamilies(parseRules([references]));
  return families.some((family) => have.has(family));
}

export function proposal({ framework, files, names, available = hasActiveRule }) {
  const hit = {};
  const add = (key, found) => {
    if (found !== undefined && hit[key] === undefined) hit[key] = typeof found === 'string' ? found : found.name;
  };
  const docker = /^(Dockerfile.*|.*\.dockerfile|(docker-)?compose.*\.ya?ml)$/;
  const env = /^\.env\./;
  const packages = composerNames(files);
  // The published config has `env('OCTANE_SERVER', 'roadrunner')`: that default is what an untouched file says, so it proves nothing.
  const octaneServer = find(files, /^config\/octane\.php$/, /env\([ \t]*['"]OCTANE_SERVER['"][ \t]*,[ \t]*['"](frankenphp|(?:open)?swoole)['"]/);
  add('frankenphp', find(files, docker, /dunglas\/frankenphp|php\/frankenphp/));
  add('frankenphp', find(files, /^Caddyfile/, /^[ \t]*(php_server\b|php\b|frankenphp[ \t]*\{)/));
  add('frankenphp', find(files, docker, /FRANKENPHP_CONFIG|CADDY_GLOBAL_OPTIONS|octane:frankenphp/));
  add('worker', find(files, /^Caddyfile/, /^[ \t]*worker\b/));
  add('worker', find(files, docker, /FRANKENPHP_CONFIG[ \t]*[=:][ \t"']*worker|FRANKENPHP_WORKER/));
  add('worker', find(files, /\.php$/, /frankenphp_handle_request[ \t]*\(/));
  add('octane', packages.has('laravel/octane') ? (files.has('composer.json') ? 'composer.json' : 'composer.lock') : names.has('config/octane.php') ? 'config/octane.php' : undefined);
  add('octane-frankenphp', [...names].find((n) => n === 'public/frankenphp-worker.php') ?? find(files, docker, /octane:frankenphp|--server=frankenphp|dunglas\/frankenphp|php\/frankenphp/) ?? find(files, env, /^OCTANE_SERVER=frankenphp/) ?? (octaneServer?.match[1] === 'frankenphp' ? octaneServer : undefined));
  add('octane-swoole', find(files, docker, /pecl install (open)?swoole|--server=(open)?swoole/) ?? find(files, env, /^OCTANE_SERVER=(open)?swoole/) ?? (/swoole/.test(octaneServer?.match[1] ?? '') ? octaneServer : undefined));
  add('octane-roadrunner', find(files, docker, /--server=roadrunner/) ?? find(files, env, /^OCTANE_SERVER=roadrunner/) ?? (packages.has('spiral/roadrunner-http') && packages.has('spiral/roadrunner-cli') ? (files.has('composer.json') ? 'composer.json' : 'composer.lock') : undefined));
  add('legacy-symfony-runtime', packages.has('runtime/frankenphp-symfony') ? (files.has('composer.json') ? 'composer.json' : 'composer.lock') : undefined);

  const span = (list) => list.filter((k) => hit[k] !== undefined);
  const cite = (list) => span(list).map((k) => `${k}: ${nameSpan(hit[k])}`).join('; ');
  const how = 'To audit the runtime rules add "runtime: <value>" (and "mode: canon-first" when the file has no mode) to .ai/kanon.yml; this run audits no runtime family.';
  const head = 'Runtime not declared in .ai/kanon.yml.';
  const some = (list) => list.filter((v) => available(v));

  if (framework === 'laravel' && hit.octane !== undefined) {
    const octane = nameSpan(hit.octane);
    const servers = span(['octane-frankenphp', 'octane-swoole', 'octane-roadrunner']);
    if (servers.length === 1) return available(servers[0]) ? `${head} Octane found (${octane}), signals point to ${servers[0]} (${nameSpan(hit[servers[0]])}). ${how}` : null;
    const options = some(['octane-swoole', 'octane-roadrunner', 'octane-frankenphp']);
    if (options.length === 0) return null;
    const named = servers.length > 1 ? `signals conflict (${cite(servers)})` : 'no file names the server, and the config default is roadrunner';
    return `${head} Octane found (${octane}), but ${named}; the repo cannot tell the runtime. Choose among ${options.join(', ')}. ${how}`;
  }
  if (hit.frankenphp !== undefined || hit.worker !== undefined) {
    const worker = hit.worker !== undefined;
    const sym = framework === 'symfony';
    const value = sym ? (worker ? 'symfony-frankenphp-worker' : 'symfony-frankenphp-classic') : worker ? null : 'laravel-frankenphp-classic';
    const legacy = hit['legacy-symfony-runtime'] === undefined ? '' : ` ${nameSpan(hit['legacy-symfony-runtime'])} lists runtime/frankenphp-symfony, the old worker setup that Symfony 8 cannot install.`;
    if (value === null) return `${head} FrankenPHP in worker mode without Octane (${cite(['frankenphp', 'worker'])}): no runtime value covers a Laravel app on a hand-written worker.`;
    if (!available(value)) return null;
    const certainty = worker ? '' : ' Classic is only a guess: the worker setting can live in the deploy platform, where this repo cannot see it.';
    return `${head} FrankenPHP found (${cite(['frankenphp', 'worker'])}), signals point to ${value}.${certainty}${legacy} ${how}`;
  }
  return null;
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--worktree') args.worktree = true;
    else if (['--framework', '--repo', '--head'].includes(argv[i]) && argv[i + 1] !== undefined) args[argv[i].slice(2)] = argv[++i];
    else {
      console.error(`runtime-signals.mjs: bad argument ${JSON.stringify(argv[i])}; see the usage at the top of the file`);
      return 2;
    }
  }
  if (!['laravel', 'symfony'].includes(args.framework) || args.repo === undefined || (args.head === undefined) === (args.worktree === undefined) || !existsSync(args.repo)) {
    console.error('runtime-signals.mjs: needs --framework laravel|symfony, an existing --repo and exactly one of --head <sha> or --worktree');
    return 2;
  }
  try {
    const line = proposal({ framework: args.framework, ...readRepo({ repo: args.repo, head: args.head, worktree: args.worktree }) });
    if (line !== null) console.log(`--note ${quote(proseText(line))}`);
    return 0;
  } catch (error) {
    console.error(`runtime-signals.mjs: ${error.message}`);
    return 2;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(process.argv[1]).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
