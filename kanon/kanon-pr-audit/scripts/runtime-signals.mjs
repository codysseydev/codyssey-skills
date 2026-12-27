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
import { pathToFileURL } from 'node:url';
import { git, quote } from './app-router.mjs';
import { proseText } from './findings.mjs';

const READ_LIMIT = 512 * 1024;
// Files whose text is read. A path matches when its base name does.
const CANDIDATES = [/^composer\.(json|lock)$/, /^Dockerfile/, /\.dockerfile$/, /^(docker-)?compose[^/]*\.ya?ml$/, /^Caddyfile/, /^\.env\.(example|dist)$/, /^(index|worker|frankenphp-worker)\.php$/, /^\.rr\.ya?ml$/];

function gitOut(repo, args) {
  const r = git(repo, args);
  return r.status === 0 ? r.stdout.toString('utf8') : null;
}

// The package names a composer.json requires, or a composer.lock installs. Raw text is not read: a lock file holds the
// require-dev block of every package, so Octane's own dev packages would look like the project's.
function composerNames(files) {
  const names = new Set();
  for (const [name, text] of files) {
    if (!/^composer\.(json|lock)$/.test(path.posix.basename(name))) continue;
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

// { files: Map path -> text, names: Set of every path } at a commit or in the working tree. A working-tree read
// skips symbolic links and large files.
function readRepo({ repo, head, worktree }) {
  const names = new Set();
  const files = new Map();
  if (worktree) {
    const walk = (dir, rel) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (['.git', 'vendor', 'node_modules', 'storage', 'var'].includes(entry.name)) continue;
        const abs = path.join(dir, entry.name);
        const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) walk(abs, relPath);
        else if (entry.isFile()) {
          names.add(relPath);
          if (CANDIDATES.some((re) => re.test(entry.name)) && lstatSync(abs).size <= READ_LIMIT) files.set(relPath, readFileSync(abs, 'utf8'));
        }
      }
    };
    walk(repo, '');
    return { files, names };
  }
  const listing = gitOut(repo, ['ls-tree', '-r', '-z', '--name-only', head]);
  if (listing === null) throw new Error(`--head ${head} is not a commit in ${repo}`);
  for (const name of listing.split('\0').filter(Boolean)) {
    names.add(name);
    if (CANDIDATES.some((re) => re.test(path.posix.basename(name)))) {
      const text = gitOut(repo, ['cat-file', 'blob', `${head}:${name}`]);
      if (text !== null && text.length <= READ_LIMIT) files.set(name, text);
    }
  }
  return { files, names };
}

const has = (files, nameRe, textRe) => [...files].find(([name, text]) => nameRe.test(path.posix.basename(name)) && textRe.test(text))?.[0];

export function proposal({ framework, files, names }) {
  const hit = {};
  const add = (key, evidence) => {
    if (evidence !== undefined && hit[key] === undefined) hit[key] = evidence;
  };
  const docker = /^(Dockerfile.*|.*\.dockerfile|(docker-)?compose.*\.ya?ml)$/;
  const packages = composerNames(files);
  const composerFile = [...files.keys()].find((n) => /^composer\.(json|lock)$/.test(path.posix.basename(n)));
  add('frankenphp', has(files, docker, /dunglas\/frankenphp|php\/frankenphp/));
  add('frankenphp', has(files, /^Caddyfile/, /^\s*(php_server|php)\b|^\s*frankenphp\s*\{/m));
  add('frankenphp', has(files, docker, /FRANKENPHP_CONFIG|CADDY_GLOBAL_OPTIONS|octane:frankenphp/));
  add('worker', has(files, /^Caddyfile/, /^\s*worker\b/m));
  add('worker', has(files, docker, /FRANKENPHP_CONFIG\s*[=:]\s*["']?\s*worker|FRANKENPHP_WORKER/));
  add('worker', has(files, /\.php$/, /frankenphp_handle_request\s*\(/));
  add('octane', packages.has('laravel/octane') ? composerFile : names.has('config/octane.php') ? 'config/octane.php' : undefined);
  add('octane-frankenphp', [...names].find((n) => n.endsWith('public/frankenphp-worker.php')) ?? has(files, docker, /octane:frankenphp|--server=frankenphp/) ?? has(files, /^\.env/, /^OCTANE_SERVER=frankenphp/m));
  add('octane-swoole', has(files, docker, /pecl install (open)?swoole|--server=(open)?swoole/) ?? has(files, /^\.env/, /^OCTANE_SERVER=(open)?swoole/m));
  add('octane-roadrunner', has(files, docker, /--server=roadrunner/) ?? has(files, /^\.env/, /^OCTANE_SERVER=roadrunner/m) ?? (packages.has('spiral/roadrunner-http') && packages.has('spiral/roadrunner-cli') ? composerFile : undefined));
  add('legacy-symfony-runtime', packages.has('runtime/frankenphp-symfony') ? composerFile : undefined);

  const found = (list) => list.filter((k) => hit[k] !== undefined);
  const cite = (list) => found(list).map((k) => `${k}: ${hit[k]}`).join('; ');
  const how = 'To audit the runtime rules add "runtime: <value>" (and "mode: canon-first" when the file has no mode) to .ai/kanon.yml; this run audits no runtime family.';
  const head = 'Runtime not declared in .ai/kanon.yml.';

  if (framework === 'laravel' && hit.octane !== undefined) {
    const servers = found(['octane-frankenphp', 'octane-swoole', 'octane-roadrunner']);
    if (servers.length === 1) return `${head} Octane found (${hit.octane}), signals point to ${servers[0]} (${hit[servers[0]]}). ${how}`;
    const named = servers.length > 1 ? `signals for ${servers.join(', ')} conflict` : 'no file names the server, and the config default is roadrunner';
    return `${head} Octane found (${hit.octane}), but ${named}; the repo cannot tell the runtime. Choose among octane-swoole, octane-roadrunner and octane-frankenphp. ${how}`;
  }
  if (hit.frankenphp !== undefined || hit.worker !== undefined) {
    const worker = hit.worker !== undefined;
    const sym = framework === 'symfony';
    const value = sym ? (worker ? 'symfony-frankenphp-worker' : 'symfony-frankenphp-classic') : worker ? null : 'laravel-frankenphp-classic';
    const legacy = hit['legacy-symfony-runtime'] === undefined ? '' : ` ${hit['legacy-symfony-runtime']} lists runtime/frankenphp-symfony, the old worker setup that Symfony 8 cannot install.`;
    if (value === null) return `${head} FrankenPHP in worker mode without Octane (${cite(['frankenphp', 'worker'])}): no runtime value covers a Laravel app on a hand-written worker.`;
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
