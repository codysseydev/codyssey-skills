#!/usr/bin/env node
// Proposes a value for the `database` key of .ai/kanon.yml from the files of a repo. It only proposes: the audits
// never switch a database family on from these signals, only from the key (see DATABASES in findings.mjs).
//
//   node database-signals.mjs --framework laravel|symfony|php|node|nestjs --repo <dir> (--head <sha> | --worktree)
//
// Prints one ready argument, `--note '<text>'`, for findings.mjs, or nothing. Exit 0, 2 on bad input. A value read from
// an env file is never printed, since a DATABASE_URL can hold a password: the text names files and engines only.
// The signals and what each one proves are in references/database-signals.md.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { git, quote } from './app-router.mjs';
import { DATABASE_FRAMEWORKS, DATABASES, nameSpan, proseText } from './findings.mjs';
import { codeLines, readRepo } from './runtime-signals.mjs';

const COMPOSE = /^(docker-)?compose[^/]*\.ya?ml$/;
// CI files sit at a fixed path from the root; the other files count in any folder that is read.
const CI = /^(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|\.circleci\/config\.yml|bitbucket-pipelines\.yml)$/;
const EXAMPLE_ENV = /^\.env\.(example|dist)$/;
// Symfony commits these two; in other apps they hold one machine's settings.
const SYMFONY_ENV = /^\.env(\.test)?$/;
const DOCTRINE = /(^|\/)config\/packages\/doctrine\.yaml$/;
const LARAVEL_CONFIG = 'config/database.php';

function wantedFor(framework) {
  return (name) => {
    const base = path.posix.basename(name);
    if (CI.test(name) || COMPOSE.test(base) || EXAMPLE_ENV.test(base) || DOCTRINE.test(name) || base === 'package.json') return true;
    if (framework === 'symfony' && SYMFONY_ENV.test(base)) return true;
    return framework === 'laravel' && name === LARAVEL_CONFIG;
  };
}

// The whole image name: after an optional registry, up to the tag or the digest. A registry is a first part with a dot
// or a port; `library/` and `docker/library/` are how the official images are spelled on their mirrors. MariaDB counts in
// any part of the name, also in the default of a variable: a miss would propose mysql for it.
function imageEngine(value) {
  let name = value.split('@')[0];
  // A tag starts at a `:` after the last slash. The `:` of `${VAR:-default}` starts none.
  const last = name.lastIndexOf('/') + 1;
  if (/mariadb/i.test(name.slice(0, last) + name.slice(last).replace(/:(?![-=?+]).*$/, ''))) return 'mariadb';
  const slash = name.indexOf('/');
  if (slash !== -1 && /[.:]|^localhost$/.test(name.slice(0, slash))) name = name.slice(slash + 1);
  name = name.replace(/^(docker\/)?library\//, '').split(/[:}]/)[0];
  if (name === 'mysql' || name === 'mysql/mysql-server') return 'mysql';
  return name === 'postgres' || name === 'postgis/postgis' || name === 'pgvector/pgvector' ? 'postgresql' : null;
}

// `${VAR}` is read whole: its closing brace does not end the value, as the one of a flow mapping does.
const IMAGE_KEY = /^[ \t]*(?:-[ \t]+)?image:[ \t]+["']?((?:\$\{[^}\s"'$]*\}|[^\s"',\]}])+)/;
const SERVICES = /^([ \t]*)services:[ \t]*(?:(\[[^\]]*\])[ \t]*)?(?:#.*)?$/;
// An item of a GitLab `services:` list, `- postgres:17` or `- name: postgres:17`, and `name:` as a later key of an item.
const SERVICE_ITEM = /^[ \t]*(?:-[ \t]+(?:\{[ \t]*)?(?:name:[ \t]+)?|name:[ \t]+)["']?((?:\$\{[^}\s"'$]*\}|[^\s"',\]}{])+)["']?[ \t]*(?:[,}#].*)?$/;

// The image values of a Compose or CI file. A bare list item is an image only under GitLab's `services:`: elsewhere it
// is a service name (depends_on, Bitbucket) or a step name.
function images(name, text) {
  const gitlab = name === '.gitlab-ci.yml';
  const found = [];
  let services = null; // the indent of the open `services:` key
  for (const raw of codeLines(name, text)) {
    const line = raw.trimEnd();
    if (line === '') continue;
    const image = IMAGE_KEY.exec(line);
    if (image !== null) found.push(image[1]);
    if (!gitlab) continue;
    const opened = SERVICES.exec(line);
    if (opened !== null) {
      services = opened[2] === undefined ? opened[1].length : null;
      for (const item of (opened[2] ?? '').slice(1, -1).split(',')) found.push(item.trim().replace(/^["']|["']$/g, ''));
      continue;
    }
    if (services === null) continue;
    const indent = line.length - line.trimStart().length;
    if (indent < services || (indent === services && line[indent] !== '-')) {
      services = null;
      continue;
    }
    const item = SERVICE_ITEM.exec(line);
    if (item !== null) found.push(item[1]);
  }
  return found;
}

const CONNECTION = /^[ \t]*(?:export[ \t]+)?DB_CONNECTION[ \t]*=[ \t]*["']?(mysql|pgsql|mariadb)(?![\w-])/;
const URL_LINE = /^[ \t]*(?:export[ \t]+)?DATABASE_URL[ \t]*=[ \t]*["']?([a-z0-9+-]+):(.*)$/;
const SCHEMES = {
  mysql: 'mysql', mysql2: 'mysql', 'pdo-mysql': 'mysql',
  postgres: 'postgresql', postgresql: 'postgresql', pgsql: 'postgresql', 'pdo-pgsql': 'postgresql',
  mariadb: 'mariadb', 'pdo-mariadb': 'mariadb',
};
const CONNECTIONS = { mysql: 'mysql', pgsql: 'postgresql', mariadb: 'mariadb' };

function envEngines(name, text) {
  const found = [];
  for (const line of codeLines(name, text)) {
    const connection = CONNECTION.exec(line);
    if (connection !== null) found.push(CONNECTIONS[connection[1]]);
    const url = URL_LINE.exec(line.trimEnd());
    if (url === null) continue;
    if (Object.hasOwn(SCHEMES, url[1])) found.push(SCHEMES[url[1]]);
    // Doctrine reaches MariaDB with a mysql:// URL; only the server version says which server it is.
    if (url[2].split(/[?&]/).some((part) => /^serverVersion=[^\s"'#]*mariadb/i.test(part))) found.push('mariadb');
  }
  return found;
}

// The npm driver `mariadb` speaks to both servers, so it names neither.
const MYSQL_OR_MARIADB = 'mysql or mariadb';
const DRIVERS = { pg: 'postgresql', postgres: 'postgresql', mysql2: 'mysql', mariadb: MYSQL_OR_MARIADB };

// `dependencies` only: a library has its test driver in devDependencies. A Next.js or Nuxt package is left out, since
// the key belongs to the backend and a frontend's own store is not that.
function driverEngines(text) {
  let dependencies;
  try {
    dependencies = JSON.parse(text)?.dependencies;
  } catch {
    return [];
  }
  if (typeof dependencies !== 'object' || dependencies === null || Object.hasOwn(dependencies, 'next') || Object.hasOwn(dependencies, 'nuxt')) return [];
  return Object.keys(DRIVERS).filter((driver) => Object.hasOwn(dependencies, driver)).map((driver) => DRIVERS[driver]);
}

const holdsImages = (name) => CI.test(name) || COMPOSE.test(path.posix.basename(name));

function strongEngines(name, text) {
  const base = path.posix.basename(name);
  if (holdsImages(name)) return images(name, text).map(imageEngine).filter(Boolean);
  if (base === 'package.json') return driverEngines(text);
  if (DOCTRINE.test(name)) return codeLines(name, text).some((line) => /^[ \t]*server_version:.*mariadb/i.test(line.split(' #')[0])) ? ['mariadb'] : [];
  return EXAMPLE_ENV.test(base) || SYMFONY_ENV.test(base) ? envEngines(name, text) : [];
}

// An example env file that sets DB_CONNECTION to anything, sqlite included, has named the connection the project uses.
function setsConnection(name, text) {
  return EXAMPLE_ENV.test(path.posix.basename(name)) && codeLines(name, text).some((line) => /^[ \t]*(?:export[ \t]+)?DB_CONNECTION[ \t]*=[ \t]*["']?[^\s"'#]/.test(line));
}

// Strings are matched with the comments, so that a `//` or `#` inside one starts no comment. What is not closed runs to the
// end of the file, which keeps the match linear on a hostile file.
const PHP_STRING_OR_COMMENT = /'(?:[^'\\]|\\[^])*'?|"(?:[^"\\]|\\[^])*"?|\/\*[^]*?(?:\*\/|$)|(?:\/\/|#(?!\[))[^\n]*/g;
const withoutPhpComments = (text) => text.replace(PHP_STRING_OR_COMMENT, (part) => (/^["']/.test(part) ? part : ' '));

// Laravel's own default is what an untouched file says, so it counts only when nothing else names an engine.
function defaultEngines(name, text) {
  if (name !== LARAVEL_CONFIG) return [];
  return codeLines(name, withoutPhpComments(text)).flatMap((line) => {
    const match = /env\([ \t]*['"]DB_CONNECTION['"][ \t]*,[ \t]*['"](mysql|pgsql)['"]/.exec(line);
    return match === null ? [] : [CONNECTIONS[match[1]]];
  });
}

// Whether the rules of an engine can be audited: its skill folder sits next to this one.
const installed = (engine) => existsSync(new URL(`../../${DATABASES[engine].skill}/references`, import.meta.url));

const SHOWN_FILES = 3;

export function proposal({ framework, files, available = installed }) {
  if (!Object.keys(DATABASES).some((engine) => available(engine))) return null;
  const wanted = wantedFor(framework);
  // Sorted, so that the commit read and the worktree read cite the same files in the same order.
  const paths = [...files.keys()].filter(wanted).sort();
  const collect = (read) => {
    const hit = new Map();
    for (const name of paths) {
      for (const engine of read(name, files.get(name))) {
        if (!hit.has(engine)) hit.set(engine, new Set());
        hit.get(engine).add(name);
      }
    }
    return hit;
  };
  let hit = collect(strongEngines);
  const weak = hit.size === 0 && !paths.some((name) => setsConnection(name, files.get(name)));
  if (weak) hit = collect(defaultEngines);
  if (hit.size === 0) return null;
  // An image names the server, which the driver for both leaves open.
  if (hit.has('mariadb') || [...(hit.get('mysql') ?? [])].some(holdsImages)) hit.delete(MYSQL_OR_MARIADB);

  const cite = (engine) => {
    const all = [...hit.get(engine)];
    const more = all.length > SHOWN_FILES ? ` and ${all.length - SHOWN_FILES} more` : '';
    return `${all.slice(0, SHOWN_FILES).map(nameSpan).join(', ')}${more}`;
  };
  const head = 'Database not declared in the .ai/kanon.yml that this audit reads.';
  const none = 'this run audits no database rule.';
  const only = weak ? ', the default in that file only' : '';
  const found = ['mysql', 'postgresql', 'mariadb', MYSQL_OR_MARIADB].filter((engine) => hit.has(engine));
  if (hit.has('postgresql') && found.length > 1) {
    return `${head} Signals point to more than one engine (${found.map((e) => `${e}: ${cite(e)}`).join('; ')}${only}); the repo cannot tell the engine, and ${none}`;
  }
  if (hit.has('mariadb')) return `${head} MariaDB found (${cite('mariadb')}); no engine value covers it, so mysql is not proposed, and ${none}`;
  if (hit.has(MYSQL_OR_MARIADB)) return `${head} A driver for both MySQL and MariaDB found (${cite(MYSQL_OR_MARIADB)}), and no image that the script recognises names the server, so mysql is not proposed, and ${none}`;
  const [engine] = found;
  if (!available(engine)) return null;
  const certainty = weak ? ' This is only the default of that file.' : '';
  return `${head} Signals point to ${engine} (${cite(engine)}).${certainty} To audit the database rules add "database: ${engine}" (and "mode: canon-first" when the file has no mode) to .ai/kanon.yml; ${none}`;
}

// The working tree can hold a .env that git ignores; only a committed one is a Symfony signal.
function dropUntrackedEnv(repo, files) {
  const listed = git(repo, ['ls-files', '-z']);
  const tracked = new Set(listed.status === 0 ? listed.stdout.toString('utf8').split('\0') : []);
  for (const name of files.keys()) if (SYMFONY_ENV.test(path.posix.basename(name)) && !tracked.has(name)) files.delete(name);
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--worktree') args.worktree = true;
    else if (['--framework', '--repo', '--head'].includes(argv[i]) && argv[i + 1] !== undefined) args[argv[i].slice(2)] = argv[++i];
    else {
      console.error(`database-signals.mjs: bad argument ${JSON.stringify(argv[i])}; see the usage at the top of the file`);
      return 2;
    }
  }
  if (!DATABASE_FRAMEWORKS.includes(args.framework) || args.repo === undefined || (args.head === undefined) === (args.worktree === undefined) || !existsSync(args.repo)) {
    console.error(`database-signals.mjs: needs --framework ${DATABASE_FRAMEWORKS.join('|')}, an existing --repo and exactly one of --head <sha> or --worktree`);
    return 2;
  }
  try {
    const { files } = readRepo({ repo: args.repo, head: args.head, worktree: args.worktree }, wantedFor(args.framework));
    if (args.worktree) dropUntrackedEnv(args.repo, files);
    const line = proposal({ framework: args.framework, files });
    if (line !== null) console.log(`--note ${quote(proseText(line))}`);
    return 0;
  } catch (error) {
    console.error(`database-signals.mjs: ${error.message}`);
    return 2;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
