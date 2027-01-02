#!/usr/bin/env node
// The plan of a Node audit: which packages of a repository it covers, which changed file goes to which rule family,
// and the prompt of each auditor.
//
//   node node-packages.mjs --repo <root> --base <sha> (--head <sha> | --worktree) --out <dir>
//     [--node <package folder>]... [--pr-body <file>] [--framework node|nestjs|vue|nuxt] [--trial-references <dir>]
//     [--kanon-yml <file>]
//
// Each changed file belongs to the nearest folder above it that has a package.json. That package.json decides the pack:
// Next.js, Vue, Nuxt, NestJS, a Node backend, or TypeScript only. --framework nestjs, vue or nuxt plans the run of those
// packages (default node: the plan of the Node run). A NestJS package gets the rules of node-kanon and of nestjs-kanon.
// Every package without a framework key gets the rules of core-kanon and typescript-kanon; only one with a sign of a
// backend gets the rules of node-kanon too. --node names a package that is a backend without such a sign.
//
// --trial-references names the folder of candidate rule files that trial.mjs wrote, for a Vue or Nuxt run. Each family in it
// that a changed file reaches gets a prompt in <out>/trial-prompts, for a trial auditor. The rest of the plan is the same.
//
// With a `database` key in .ai/kanon.yml at the base (or in the file of --kanon-yml), a Node run also plans the database
// auditor of database-plan.mjs. It gets a migration or a `.sql` file whatever the kind of its package, also from an output
// folder, and its other files from the packages that the Node run audits and from outside every package. When the change
// leaves no Node or TypeScript package, one that was there where the diff starts still counts for this auditor, and the run
// then has no other. A Vue or Nuxt run ignores the key.
//
// Writes <out>/plan.json and one <out>/prompts/<family>.md per family, and prints the packages and the --families and
// --note arguments for findings.mjs. <out> is a folder outside the repository. The rule files are read from the skill
// folders next to kanon-pr-audit. Beside a Next.js app at the root, typescript-kanon and node-kanon may be missing: the
// packages that need them are then named as not audited, so the Next.js audit goes on.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { InputError, frontmatterPaths, quote, topLevel, treeFiles, worktreeFiles } from './app-router.mjs';
import { SKILLS, assemblePrompt, globToRegExp, outFolder, readPrBody, readSkillFile, realFolder } from './audit-prompt.mjs';
import { changesOf, commitOf, generatedNotes, isBinary, markedSince, refuseFilters, startOf } from './changes.mjs';
import { databaseResult, describe as describeDatabase, exceptionText, idleNote, isBackend, loadDatabase, nodeContext, referencesArgument, removePrompt as removeDatabasePrompt, writePrompt as writeDatabasePrompt } from './database-plan.mjs';
import { FRAMEWORK_FAMILIES, nameSpan, parseRules, proseText, readTrialFolder } from './findings.mjs';

export { globToRegExp };

// ---- detection -----------------------------------------------------------------------------

const DEPENDENCY_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies'];

// HTTP servers, queues and database clients. Only `dependencies` counts: a library has its test server in devDependencies.
const BACKEND_PACKAGES = [
  'fastify', 'express', 'koa', '@koa/router', '@hono/node-server', '@hapi/hapi', 'restify', 'polka', '@apollo/server', '@grpc/grpc-js', 'ws', 'socket.io',
  'bullmq', 'pg-boss', 'amqplib', 'kafkajs',
  'pg', 'postgres', 'mysql2', 'mssql', 'better-sqlite3', 'mongodb', 'mongoose', 'ioredis', 'redis', 'typeorm', 'sequelize', 'knex', '@prisma/client',
];
// A frontend stays one when a Node server renders its pages, so these also outweigh a `start` script.
const FRONTENDS = ['react-dom', 'preact', 'svelte', 'solid-js', '@angular/core', 'astro'];
// A backend can have these for its tests or for a second entry point, so a `start` script outweighs them.
const OTHER_RUNTIMES = ['vite', 'wrangler'];
// What a package that others import declares. `main` is left out: `npm init` writes it into every package.json.
const LIBRARY_KEYS = ['exports', 'module', 'types', 'typings', 'files', 'publishConfig', 'peerDependencies'];
const START_FILES = ['src/main.ts', 'src/server.ts', 'src/worker.ts'];
const START_SCRIPT = /^(?:start|serve)(?::|$)/;
const RUNS_NODE = /(?:^|[\s;&|])((?:node|nodemon|tsx|ts-node)\s[^;&|]*)/;
const RUNS_TOOLING = /[\s/](?:scripts|tools|examples?|demos?|playground|node_modules)(?:[\s/]|$)/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (pkg, key, name) => isObject(pkg[key]) && Object.hasOwn(pkg[key], name);
const lists = (pkg, name) => DEPENDENCY_KEYS.some((key) => has(pkg, key, name));
const isTypeScript = (file) => /\.(?:ts|tsx|mts|cts)$/.test(file) && !/\.d\.[mc]?ts$/.test(file);

// The highest major version that one range allows: `^3.5.0` and `3.x` give 3, `^2 || ^3` 3, `2 - 3` 3, `<3` 2, `<3.5.0` 3,
// `>=2` and `latest` Infinity (no upper bound). `npm:vue@^2.7` and `workspace:^2.7` are read without their prefix.
// null when the range cannot be read.
export function highestMajor(range) {
  const text = range.trim().replace(/^npm:(?:@[^/@]+\/)?[^@]+@/, '').replace(/^workspace:/, '');
  if (text === '' || /^(?:\*|x|latest|next)$/i.test(text)) return Infinity;
  let best = null;
  for (const alternative of text.split('||')) {
    // An operator and its version can be apart (`>= 2`, `^ 3`): join them before the range is split into tokens.
    const parts = alternative.trim().replace(/(<=|>=|<|>|\^|~|=)\s+/g, '$1');
    const hyphen = /^v?(\d+)(?:\.[\dx*]+)*\s+-\s+v?(\d+)/.exec(parts);
    if (hyphen !== null) {
      best = Math.max(best ?? 0, Number(hyphen[2]));
      continue;
    }
    let upper = null;
    let unbounded = false;
    let readable = false;
    for (const token of parts.split(/\s+/).filter(Boolean)) {
      if (/^(?:\*|x|latest)$/i.test(token)) {
        unbounded = true;
        readable = true;
        continue;
      }
      const found = /^(<=|<|>=|>|\^|~|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(token);
      // A token that cannot be read makes the whole range unreadable: the package then counts as current.
      if (found === null) return null;
      readable = true;
      const [, operator = '', major, minor, patch] = found;
      const value = Number(major);
      if (operator === '<') upper = Math.min(upper ?? Infinity, Number(minor ?? 0) > 0 || Number(patch ?? 0) > 0 ? value : value - 1);
      else if (operator === '<=') upper = Math.min(upper ?? Infinity, value);
      else if (operator === '>=' || operator === '>') unbounded = true;
      else upper = Math.min(upper ?? Infinity, value);
    }
    if (!readable) return null;
    best = Math.max(best ?? 0, upper ?? (unbounded ? Infinity : 0));
  }
  return best;
}

// The highest major version the package allows for `name`, over the dependency keys; null when a key holds `catalog:` or a
// range that cannot be read: such a package counts as current.
function majorOf(pkg, name) {
  let best = null;
  for (const key of DEPENDENCY_KEYS) {
    const range = has(pkg, key, name) ? pkg[key][name] : null;
    if (range === null) continue;
    const found = typeof range === 'string' && !range.startsWith('catalog:') ? highestMajor(range) : null;
    if (found === null) return null;
    best = Math.max(best ?? 0, found);
  }
  return best;
}

function startCommand(pkg) {
  for (const [name, command] of Object.entries(isObject(pkg.scripts) ? pkg.scripts : {})) {
    if (!START_SCRIPT.test(name) || typeof command !== 'string') continue;
    const found = RUNS_NODE.exec(command)?.[1].trim();
    if (found !== undefined && !RUNS_TOOLING.test(found)) return name;
  }
  return null;
}

// `files` are the paths the package owns, from its own folder. Returns { kind, why }.
export function classify(pkg, files) {
  const next = lists(pkg, 'next');
  const nest = lists(pkg, '@nestjs/core');
  if (next && nest) return { kind: 'next-and-nest', why: 'it lists `next` and `@nestjs/core`' };
  if (next) return { kind: 'nextjs', why: 'it lists `next`' };
  // A Nuxt module or layer and a Vue library name `nuxt` or `vue` in peerDependencies, beside a copy in devDependencies
  // for their own tests. They are not apps, so they fall through to the library rule below.
  const isModule = has(pkg, 'peerDependencies', 'nuxt') || has(pkg, 'peerDependencies', 'vue');
  for (const [name, kind, old, minimum] of isModule ? [] : [['nuxt', 'nuxt', 'nuxt3', 4], ['vue', 'vue', 'vue2', 3]]) {
    if (!lists(pkg, name)) continue;
    const found = majorOf(pkg, name);
    if (found !== null && found < minimum) return { kind: old, why: `it lists \`${name}\` at major version ${found}, below ${name === 'nuxt' ? 'Nuxt' : 'Vue'} ${minimum}` };
    return { kind, why: `it lists \`${name}\`` };
  }
  if (nest) return { kind: 'nestjs', why: 'it lists `@nestjs/core`' };

  const frontend = FRONTENDS.find((name) => lists(pkg, name));
  const start = startCommand(pkg);
  if (start !== null && frontend === undefined) return { kind: 'node', why: `the ${nameSpan(start)} script runs Node` };
  const other = frontend ?? OTHER_RUNTIMES.find((name) => lists(pkg, name)) ?? (files.includes('index.html') ? 'index.html' : undefined);
  const library = LIBRARY_KEYS.find((key) => pkg[key] !== undefined);
  const backend = BACKEND_PACKAGES.find((name) => has(pkg, 'dependencies', name));
  if (other === undefined && library === undefined) {
    if (backend !== undefined) return { kind: 'node', why: `\`${backend}\` in dependencies` };
    const file = START_FILES.find((name) => files.includes(name));
    if (file !== undefined) return { kind: 'node', why: `it has \`${file}\`` };
  }
  if (!files.some(isTypeScript)) return { kind: 'other', why: 'no sign of a Node backend and no TypeScript file' };
  const signs = [start && `the ${nameSpan(start)} script`, backend && `\`${backend}\` in dependencies`].filter(Boolean);
  const but = signs.length === 0 ? '' : `, so ${signs.join(' and ')} ${signs.length === 1 ? 'does' : 'do'} not count`;
  if (other !== undefined) return { kind: 'typescript', why: `it has \`${other}\`${but}` };
  if (library !== undefined) return { kind: 'typescript', why: `a library: package.json has \`${library}\`${but}` };
  return { kind: 'typescript', why: 'no server, queue or database package in dependencies, no `start` script that runs Node, no start file in `src/`' };
}

// The nearest folder above `file` that is in `dirs` ('.' is the repository root), or null.
export function ownerOf(file, dirs) {
  for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
    if (dirs.has(dir)) return dir;
    if (dir === '.') return null;
  }
}

const within = (dir, file) => (dir === '.' ? file : file.slice(dir.length + 1));

// A package.json such as `{"type": "commonjs"}` only sets how Node reads a folder.
const PACKAGE_KEYS = ['name', 'scripts', 'workspaces', 'peerDependencies', ...DEPENDENCY_KEYS];

// ---- routes --------------------------------------------------------------------------------

export const SHARED_FAMILIES = ['core', 'ts-types', 'ts-tests', 'ts-design', 'ts-tooling'];
export const NODE_FAMILIES = FRAMEWORK_FAMILIES.node.filter((family) => !SHARED_FAMILIES.includes(family));
export const NESTJS_FAMILIES = FRAMEWORK_FAMILIES.nestjs.filter((family) => !FRAMEWORK_FAMILIES.node.includes(family));
// The families that a backend gets on top of the shared ones, by its kind, which is also the name of its run.
const BACKEND_FAMILIES = { node: NODE_FAMILIES, nestjs: [...NODE_FAMILIES, ...NESTJS_FAMILIES] };
// For a run or the kind of a package, like isBackend. "Not node" says nothing about Vue: NestJS is a backend too.
const isApp = (name) => name === 'vue' || name === 'nuxt';

const CODE = '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}';
const TYPESCRIPT = '**/*.{ts,tsx,mts,cts}';
const GUARD_TEST = 'test/architectureRules.test.ts';
const VUE_FILES = '**/*.vue';
// A root that also has a composer.json (Inertia) is audited by a PHP run too, which keeps every file it audits. The Vue run
// reads every changed file of the package that one of its families routes, wherever the file is, and leaves the files that
// none of its families routes to the PHP run. The Vue run names them, so none is dropped without a word.
const LISTED = 10; // names a note of a Vue or Nuxt run lists before it says "and N more"
const capNames = (names, make) => (names.length <= LISTED ? names.map(make).join(', ') : `${names.slice(0, LISTED).map(make).join(', ')}, and ${names.length - LISTED} more`);

// core.md and the ts-*.md files have no `paths:` of their own.
const SHARED_ROUTES = {
  core: [CODE, 'package.json', 'tsconfig*.json', '.github/workflows/**', '.env*'],
  'ts-types': [TYPESCRIPT, 'tsconfig*.json'],
  'ts-tests': [TYPESCRIPT, 'vitest.config.*'],
  'ts-design': [TYPESCRIPT],
  'ts-tooling': [CODE, 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'tsconfig*.json', '.nvmrc', '.npmrc', '.github/**', '.oxlintrc.json', 'knip.*', '*.config.*'],
};
// What a shared family could read in any folder: a changed file outside these is nothing to list as not covered.
const SHARED_RELEVANT = [...Object.values(SHARED_ROUTES).flat(), VUE_FILES].map((glob) => globToRegExp(glob));
// Files a Node rule is about that the `paths:` of its rule file does not name.
const EXTRA_ROUTES = {
  'node-architecture': [GUARD_TEST],
  'node-isolation': [GUARD_TEST],
  'node-persistence': [`src/${CODE}`], // NPERS-001: an ORM import outside a persistence folder
  'node-testing': [`src/${CODE}`], // NTEST-011: a change that ships without a test
  // The `paths:` of nestjs-kanon name the place where the canon puts a file. An app written as the upstream skills recommend
  // has its code in src/notes/, and a rule on that code is broken there.
  'nestjs-modules': [
    `src/${CODE}`, // NESTMOD-005, 006, 009, 010: any injected class; 001, 007, 008: a module outside src/modules/; 003, 011: any file, any index.ts
    'src/**/*.sql', // NESTMOD-003: a query on the table of another module
    GUARD_TEST, // NESTMOD-009: the allowlist of its guard row
  ],
  'nestjs-handlers': [`src/${CODE}`], // NESTHAND-001, 002, 003: a service or controller outside src/modules/; 004: src/shared/events/ and who else names the emitter
  'nestjs-http': [`src/${CODE}`], // NESTHTTP-010: handlers and domain code; 002: src/app.module.ts; 003, 004, 008: decorators, middleware, src/shared/http/
  'nestjs-persistence': [
    `src/${CODE}`, // NESTPERS-001, 002, 004, 005, 006: a connection, a registration or a query outside src/modules/
    'package.json', '.github/workflows/**', '**/Dockerfile*', 'Procfile', // NESTPERS-007: the step that runs the migrations
    '**/migrations/**', '*data-source.*', 'ormconfig.*', 'typeorm.config.*', // NESTPERS-007: a migration or a data source outside src/
  ],
  'nestjs-testing': [
    `src/${CODE}`, // NESTTEST-003, 004: a change that ships without its test
    'package.json', '**/tsconfig*.json', 'nest-cli.json', // NESTTEST-001, 007: a compiler plugin, Jest, `types`; 003: `generateOptions`
  ],
  'nestjs-tooling': [
    `src/${CODE}`, // NESTTOOL-002, 007: main.ts and app.module.ts; 003: an enum or a namespace; 004: a `!` field
    '**/tsconfig*.json', 'scripts/**', // NESTTOOL-003: scripts/ has its own tsconfig.json; 005, 006: a shell script with `nest build`
    '.prettierrc*', '.prettierignore', 'AGENTS.md', // NESTTOOL-001, 009, 002
    '.github/{workflows,actions}/**', '**/Dockerfile*', 'Procfile', // NESTTOOL-005, 006: `nest build` and `nest start`
    'test/start.test.ts', // NESTTOOL-007
  ],
};
// One package.json of a Nest CLI workspace holds apps/<app>/ and libs/<library>/, each with such folders and files of its own.
const IN_AN_APP = /^(?:(?:src|test|scripts)\/|tsconfig|vitest\.config|\.oxlintrc|\.prettierrc|prettier\.config|\.env|Dockerfile|\.dockerignore|compose|docker-compose|\*data-source|ormconfig|typeorm\.config)/;
// What is below one of these folders is a fixture, a sample or output, and no app. A folder directly in apps/ or libs/ is an
// app or a library, whatever its name is.
const NO_APP = '(?<!^(?:apps|libs)/)(?:tests?|__tests__|fixtures|templates|docs|examples|dist|build|coverage)/';
const NO_APP_FOLDERS = new RegExp(`(?<![^/])${NO_APP}`, 'g');
const belowApp = (glob) => new RegExp(`^(?:(?!${NO_APP})[^/]+/)+${globToRegExp(glob).source.slice(1)}`, 's');
const APP_SRC = belowApp('src/**');
const TEST_FILE = globToRegExp('**/test/**/*.ts');
// The config of a build, test or lint tool, by its file name: `jest.config.ts`, `vitest.e2e.config.ts`, `webpack-hmr.config.js`,
// `.eslintrc.js`. Database tools are left out, because the Node and NestJS rules judge their settings.
const TOOL_CONFIG = /^\.?(?:babel|commitlint|cypress|esbuild|eslint|jest|knip|lint-?staged|mocha|nodemon|oxlint|playwright|postcss|prettier|rollup|rspack|stryker|stylelint|swc|tailwind|tsup|vite|vitest|webpack)(?:(?:[.-]\w+)?\.config|rc)\.[cm]?[jt]s$/;

const FAMILY_SKILLS = { core: 'core-kanon', ts: 'typescript-kanon', node: 'node-kanon', nestjs: 'nestjs-kanon', vue: 'vue-kanon', nuxt: 'nuxt-kanon' };
const skillOf = (family) => FAMILY_SKILLS[family.split('-')[0]];
export const referenceFile = (family) => path.join(SKILLS, skillOf(family), 'references', `${family}.md`);

const NODE_SKILLS = ['typescript-kanon', 'node-kanon'];
const RUN_SKILLS = { node: NODE_SKILLS, nestjs: [...NODE_SKILLS, 'nestjs-kanon'], vue: ['typescript-kanon', 'vue-kanon'], nuxt: ['typescript-kanon', 'vue-kanon', 'nuxt-kanon'] };
const RUN_NAMES = { node: 'Node', nestjs: 'NestJS', vue: 'Vue', nuxt: 'Nuxt' };
// What a run checks beside core, for the sentence on a skill that is not installed.
const RUN_RULES = { node: 'TypeScript and Node', nestjs: 'TypeScript, Node and NestJS', vue: 'TypeScript and Vue', nuxt: 'TypeScript and Nuxt' };
// The skills that hold rule files by family; vue-kanon and nuxt-kanon are told apart by their index.
const isInstalled = (skill) => (skill === 'vue-kanon' || skill === 'nuxt-kanon'
  ? existsSync(path.join(SKILLS, skill, 'references', 'index.md'))
  : FRAMEWORK_FAMILIES.nestjs.filter((family) => skillOf(family) === skill).every((family) => existsSync(referenceFile(family))));

// The rule files of vue-kanon (and of nuxt-kanon for a Nuxt run): family, `paths:` and whether the file holds a rule.
// A family with no rule is not audited and not listed in FRAMEWORK_FAMILIES, so a change to its files is reported as not covered.
export function packFamilies(framework) {
  const found = [];
  for (const skill of framework === 'nuxt' ? ['vue-kanon', 'nuxt-kanon'] : ['vue-kanon']) {
    const dir = path.join(SKILLS, skill, 'references');
    const withRules = new Set([...parseRules([dir])].map(([, rule]) => rule.family));
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.md') && !['index.md', 'guard-rows.md'].includes(n)).sort()) {
      const file = path.join(dir, name);
      const family = name.slice(0, -3);
      const hasRules = withRules.has(family);
      if (hasRules && !FRAMEWORK_FAMILIES[framework].includes(family)) {
        throw new InputError(`${file} holds rules that kanon-pr-audit does not list for ${framework}: install kanon-pr-audit and ${skill} from the same commit`);
      }
      found.push({ family, skill, globs: frontmatterPaths(readSkillFile(file, skill), file), hasRules });
    }
  }
  return found;
}

// The globs of every family that audits a package of this kind, from the package folder. `src` says whether the package
// has a src/ folder; without one, what a rule file says about src/ is read from the package folder, for code files.
// `root` marks the workspace root of a backend: its config, lockfile and CI count, its code does not.
// For a Vue or Nuxt app, `pack` lists the families of vue-kanon and nuxt-kanon that hold rules, as packFamilies returns them;
// `core` also reads `.vue` files there, the other shared families do not (see TS_GAP).
// In a NestJS package each glob of IN_AN_APP has a RegExp beside it, so an app or a library in any folder is read like the package.
export function routesFor(kind, src, root = false, pack = []) {
  const routes = Object.fromEntries(SHARED_FAMILIES.map((family) => [family, SHARED_ROUTES[family]]));
  if (kind === 'vue' || kind === 'nuxt') {
    routes.core = [...routes.core, VUE_FILES];
    if (!root) for (const { family, globs, hasRules } of pack) if (hasRules) routes[family] = globs;
    return routes;
  }
  if (!isBackend(kind)) return routes;
  for (const family of BACKEND_FAMILIES[kind]) {
    const file = referenceFile(family);
    const globs = [...frontmatterPaths(readSkillFile(file, skillOf(family)), file), ...(EXTRA_ROUTES[family] ?? [])];
    if (root) {
      routes[family] = globs.filter((glob) => !glob.startsWith('src/'));
      continue;
    }
    const moved = src ? [] : globs.filter((glob) => glob.startsWith('src/') && !glob.endsWith('.sql')).map((glob) => (glob === 'src/**' ? CODE : glob.slice(4)));
    routes[family] = [...new Set([...globs, ...moved])];
  }
  if (kind === 'nestjs') for (const family of Object.keys(routes)) routes[family] = routes[family].flatMap((glob) => (IN_AN_APP.test(glob) ? [glob, belowApp(glob)] : [glob]));
  return routes;
}

// ---- the plan ------------------------------------------------------------------------------

const IGNORED = [/(?:^|\/)node_modules\//, /^\.claude\/worktrees\//, /\.tsbuildinfo$/];
const OUTPUT_FOLDERS = /^(?:dist|build|coverage)\//;

const NOT_AUDITED = {
  nextjs: 'Next.js: only an app at the repository root is audited',
  'next-and-nest': 'lists both `next` and `@nestjs/core`: ask the user which pack applies',
  vue: 'a Vue app: see the Vue plan (--framework vue)',
  nuxt: 'a Nuxt app: see the Nuxt plan (--framework nuxt)',
  vue2: 'Vue 2: not audited, the rules are for Vue 3',
  nuxt3: 'Nuxt 3 or older: not audited, the rules are for Nuxt 4',
  nestjs: 'a NestJS package: it belongs to the NestJS run',
};
const FRAMEWORK_NAMES = { nextjs: 'Next.js', 'next-and-nest': 'Next.js and NestJS', vue: 'Vue', nuxt: 'Nuxt', vue2: 'Vue 2', nuxt3: 'Nuxt 3', nestjs: 'NestJS' };
const IN_PHP_REPO = 'not audited: in a PHP repository only the PHP and Vue parts are audited';
const UNREAD_WHY = {
  other: 'a package with no TypeScript file', vue2: 'Vue 2, not audited', nuxt3: 'Nuxt 3 or older, not audited',
  'next-and-nest': 'lists next and @nestjs/core', nextjs: 'a Next.js app that is not at the repository root, or beside a composer.json',
  node: IN_PHP_REPO, typescript: IN_PHP_REPO, nestjs: IN_PHP_REPO,
};
const KIND_NAMES = { node: 'Node backend', nestjs: 'NestJS backend', typescript: 'TypeScript only', other: 'not audited', vue: 'Vue app', nuxt: 'Nuxt app' };
const OLD_KIND = { vue: 'vue2', nuxt: 'nuxt3' };

// The packages of one tree and what each of them is: `files` is every file of it, `read(file)` a file's text there.
function packagesOf(files, read) {
  const unreadable = [];
  const manifests = new Map();
  for (const file of files) {
    if (path.posix.basename(file) !== 'package.json' || IGNORED.some((re) => re.test(file))) continue;
    const text = read(file);
    let pkg = null;
    try {
      pkg = JSON.parse(text);
    } catch {
      unreadable.push(file);
    }
    if (isObject(pkg) && PACKAGE_KEYS.some((key) => pkg[key] !== undefined)) manifests.set(path.posix.dirname(file), pkg);
  }
  const dirs = new Set(manifests.keys());
  const owned = new Map([...dirs].map((dir) => [dir, []]));
  for (const file of files) {
    const dir = ownerOf(file, dirs);
    if (dir !== null) owned.get(dir).push(within(dir, file));
  }
  const packages = new Map([...manifests].map(([dir, pkg]) => [dir, { dir, ...classify(pkg, owned.get(dir)), src: owned.get(dir).some((f) => f.startsWith('src/')) }]));
  return { unreadable, manifests, dirs, owned, packages, phpRoot: files.includes('composer.json') };
}

const isInside = (root, dir) => root === '.' || dir.startsWith(`${root}/`);

// The run that takes a workspace root, whose lockfile, CI and shared config belong to the packages below it, or undefined.
// Every plan asks this function, so no root has two owners and none is dropped. `named` are the folders of --node, which
// the other plans cannot know of: such a package does not take a root from the NestJS run. Beside a root composer.json there
// is no NestJS run, and the root stays with the Vue run.
function rootRun(found, { packages, manifests, owned, phpRoot }, named) {
  if (found.kind !== 'typescript' && found.kind !== 'other') return undefined;
  if (manifests.get(found.dir).workspaces === undefined && !owned.get(found.dir).includes('pnpm-workspace.yaml')) return undefined;
  const below = [...packages.values()].filter((p) => !p.root && isInside(found.dir, p.dir));
  const has = (kind) => below.some((p) => p.kind === kind);
  if (below.some((p) => p.kind === 'node' && !named.has(p.dir))) return 'node';
  if (has('nestjs') && !phpRoot) return 'nestjs';
  return ['node', 'vue', 'nuxt'].find(has);
}

// Gives the workspace roots of one tree to their runs, as far as the plan of `fw` has to know. A root of the NestJS run is a
// NestJS package in every plan. A root of another run keeps its kind: the Node run also audits the TypeScript of a root that
// the Vue run takes, and the Vue plan names the files of a root without TypeScript. Only the Vue plan must not name a root that
// the Nuxt run takes.
function takeRoots(tree, fw, named = new Map()) {
  const { packages } = tree;
  const backends = [...packages.values()].filter((p) => p.kind === 'node').map((p) => p.dir).sort();
  for (const found of packages.values()) {
    const kind = rootRun(found, tree, named);
    if (kind === undefined || !(kind === fw || kind === 'nestjs' || (kind === 'nuxt' && fw === 'vue'))) continue;
    const first = kind === 'node' ? backends.find((dir) => isInside(found.dir, dir)) : [...packages.values()].find((p) => p.kind === kind && isInside(found.dir, p.dir)).dir;
    Object.assign(found, { kind, why: `workspace root of ${nameSpan(first)}`, root: true });
  }
}

// `files` is every file of the tree, `changed` the changed ones, `read(file)` a file's text at the audited head and
// `readBase(file)` its text where the diff starts, '' when it is not there. `listBase()` gives every file of the tree there.
// `missing` are the skills of the run that are not installed. Left out of `changed`: `links`, the symbolic links,
// `submodules`, and `notText`, the names that are not UTF-8. `database` is what loadDatabase returned, null without the key.
export function planAudit({ files, changed, read, readBase, listBase = () => [], forced = [], scope, missing = [], links = [], submodules = [], notText = [], framework = 'node', pack = [], trial = [], database = null }) {
  const fw = framework;
  const tree = packagesOf(files, read);
  const { unreadable, dirs, packages, phpRoot } = tree;
  const named = new Map(); // folder -> whether only --node makes it a package of the Node run
  for (const given of forced) {
    const dir = path.posix.normalize(given).replace(/\/$/, '');
    const found = packages.get(dir);
    if (fw !== 'node') throw new InputError(`--node names a Node backend: it needs the Node run, not --framework ${fw}`);
    if (found === undefined) throw new InputError(`--node ${given}: ${dir} has no package.json that makes it a package`);
    if (NOT_AUDITED[found.kind]) throw new InputError(`--node ${given}: ${dir} is a ${FRAMEWORK_NAMES[found.kind]} package`);
    if (rootRun(found, tree, named) === 'nestjs') throw new InputError(`--node ${given}: ${dir} is the root of a workspace with a NestJS package, and the NestJS run takes it`);
    named.set(dir, found.kind === 'other');
    Object.assign(found, { kind: 'node', why: 'named with --node' });
  }
  takeRoots(tree, fw, named);
  for (const p of packages.values()) if (p.kind === 'nestjs' && !p.root && p.src && tree.owned.get(p.dir).some((file) => !file.startsWith('src/') && APP_SRC.test(file))) p.more_src = true;

  const isNodeRun = (p) => p.kind === 'node' || p.kind === 'typescript';
  const hasNodePackage = [...packages.values()].some(isNodeRun);
  const besideNext = packages.get('.')?.kind === 'nextjs';
  if (fw === 'node' && missing.length > 0 && !besideNext && hasNodePackage) {
    throw new InputError(`cannot audit a Node or TypeScript package: install ${missing.join(' and ')} next to kanon-pr-audit`);
  }
  // Without a Node or TypeScript package the database auditor would be in the NestJS run, see databaseRun.
  const noDatabase = fw === 'nestjs' && database !== null && !hasNodePackage ? ', and no database rule was checked' : '';
  const notInstalled = fw === 'node'
    ? `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not installed, so the ${RUN_RULES[fw]} rules were not checked`
    : `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not installed, so the ${RUN_NAMES[fw]} run did not check the ${RUN_RULES[fw]} rules${noDatabase}`;
  const whyNot = ({ kind }) => {
    if (fw !== 'node') return missing.length > 0 ? notInstalled : null;
    return NOT_AUDITED[kind] ?? (missing.length > 0 && (kind === 'node' || kind === 'typescript') ? notInstalled : null);
  };
  // The NestJS, Vue and Nuxt runs plan the packages of their own kind. Another package is read by another run (a Node, NestJS,
  // Next.js, Vue or Nuxt run) or by none; one of these plans names the files that none reads, see `reporter`.
  const relevant = (p) => fw === 'node' || p.kind === fw;
  const readElsewhere = (p) => isApp(p.kind) || (!phpRoot && (isBackend(p.kind) || p.kind === 'typescript' || (p.kind === 'nextjs' && p.dir === '.')));

  const families = Object.fromEntries(FRAMEWORK_FAMILIES[fw].map((family) => [family, []]));
  const uncovered = new Map(pack.filter((f) => !f.hasRules).map((f) => [f.family, []]));
  const vueFiles = [];
  const candidateOnly = []; // changed files that no active family reads, and that only families without an active rule match
  const leftToPhp = [];
  const unread = new Map(); // package folder -> { kind, files } of the changed files that neither this run nor one of readElsewhere reads
  const outsideCode = [];
  const vueInLibraries = [];
  const matchers = new Map();
  const touched = new Map();
  const touch = (dir, file) => {
    if (!touched.has(dir)) touched.set(dir, []);
    touched.get(dir).push(file);
  };
  const outside = [];
  const unreviewed = [];
  const generated = [];
  const newlyMarked = [];
  const ignoredMarks = [];
  const output = new Map();
  const inThisRun = (p) => (fw === 'node' ? isNodeRun(p) : p.kind === fw);
  // One run has the database auditor: the Node run, else the NestJS run. The change decides what its packages are at the head,
  // so it could end that run and leave its own migration unread: without a package of either run there, the tree where the diff
  // starts decides. A package that only --node makes a Node backend comes last, because the NestJS plan cannot know of it.
  const runOf = (list) => (list.some(isNodeRun) ? 'node' : list.some((p) => p.kind === 'nestjs') ? 'nestjs' : undefined);
  const runBefore = () => {
    if (database.state !== 'ready') return undefined;
    const before = packagesOf(listBase(), readBase);
    takeRoots(before, 'node');
    return runOf([...before.packages.values()]);
  };
  const databaseRun = database === null || missing.length > 0 ? undefined
    : runOf([...packages.values()].filter((p) => !named.get(p.dir))) ?? runBefore() ?? (hasNodePackage ? 'node' : undefined);
  const hasDatabaseRun = databaseRun === fw;
  const databaseElsewhere = databaseRun !== undefined && !hasDatabaseRun;
  const leftToOther = []; // files of this run that the database routes name, when the other run has the auditor
  // Code of a NestJS package that no node-* and no nestjs-* family reads, except a TOOL_CONFIG: that of a package with a root src/,
  // outside every src/, that of a workspace root, and that which only a folder of NO_APP keeps from them.
  const outsideSrc = [];
  const rootCode = [];
  const samples = [];
  const databaseFiles = [];
  const databaseReads = (file) => hasDatabaseRun && database.reads(file);
  const markOf = (file) => (globToRegExp(CODE).test(file) ? markedSince(file, read, readBase) : null);
  // For a file that only the database auditor of this run reads.
  const giveToDatabase = (file) => {
    const marked = markOf(file);
    if (marked === 'before') generated.push(file);
    else databaseFiles.push(file);
    if (marked === 'now') newlyMarked.push(file);
    if (marked === 'ignored') ignoredMarks.push(file);
  };
  let ignored = 0;
  for (const file of [...changed].sort()) {
    if (IGNORED.some((re) => re.test(file))) {
      ignored += 1;
      continue;
    }
    // Beside a root composer.json the PHP run reads `*.php` and the root composer.json, wherever they are.
    if (isApp(fw) && phpRoot && (/\.php$/.test(file) || file === 'composer.json')) {
      leftToPhp.push(file);
      continue;
    }
    const dir = ownerOf(file, dirs);
    // The whole path, since a package.json can also sit in the migrations folder itself.
    const readAnywhere = hasDatabaseRun && database.readsAnywhere(file);
    if (dir === null) {
      if (readAnywhere || (databaseReads(file) && !OUTPUT_FOLDERS.test(file))) giveToDatabase(file);
      else if (fw !== 'node') outsideCode.push(file);
      else outside.push(file);
      continue;
    }
    const found = packages.get(dir);
    if (!relevant(found) && !readAnywhere) {
      if (fw !== 'node' && !readElsewhere(found)) {
        if (!unread.has(dir)) unread.set(dir, { kind: found.kind, files: [] });
        unread.get(dir).files.push(file);
      }
      continue;
    }
    const inPackage = within(dir, file);
    const inOutput = OUTPUT_FOLDERS.test(inPackage);
    // Before the skip below: a package.json that the change adds above `build/migrations/` makes `build/` an output folder.
    if (readAnywhere && (inOutput || !inThisRun(found))) {
      giveToDatabase(file);
      // `touched` holds what the notes call not audited or left to the Next.js run, and this file is in the scope of that run too.
      if (fw === 'node' && besideNext && dir === '.' && !inOutput) touch(dir, file);
      continue;
    }
    if (inOutput) {
      const folder = file.slice(0, file.length - inPackage.length + inPackage.indexOf('/') + 1);
      output.set(folder, (output.get(folder) ?? 0) + 1);
      continue;
    }
    touch(dir, file);
    if (whyNot(found) !== null) continue;
    const marked = markOf(file);
    if (marked === 'before') {
      generated.push(file);
      continue;
    }
    if (marked === 'now') newlyMarked.push(file);
    if (marked === 'ignored') ignoredMarks.push(file);
    if (!matchers.has(dir)) {
      const routes = found.kind === 'other' ? {} : routesFor(found.kind, found.src, found.root, pack);
      matchers.set(dir, Object.entries(routes).map(([family, globs]) => [family, globs.map((glob) => (typeof glob === 'string' ? globToRegExp(glob) : glob))]));
    }
    const hitsOf = (name) => matchers.get(dir).filter(([, globs]) => globs.some((re) => re.test(name)));
    const hits = hitsOf(inPackage);
    for (const [family] of hits) families[family].push(file);
    const hasBackend = (list) => list.some(([family]) => BACKEND_FAMILIES.nestjs.includes(family));
    if (found.kind === 'nestjs' && globToRegExp(CODE).test(inPackage) && !hasBackend(hits)) {
      const asApp = inPackage.replace(NO_APP_FOLDERS, 'app/');
      if (asApp !== inPackage && hasBackend(hitsOf(asApp))) samples.push(file);
      else if (!TOOL_CONFIG.test(path.posix.basename(inPackage))) (found.root ? rootCode : outsideSrc).push(file);
    }
    let reached = hits.length > 0;
    if (readAnywhere || (inThisRun(found) && databaseReads(inPackage))) {
      databaseFiles.push(file);
      reached = true;
    } else if (databaseElsewhere && database.reads(inPackage) && !database.readsAnywhere(file)) leftToOther.push(file);
    if (isBackend(fw) && globToRegExp(VUE_FILES).test(file)) vueInLibraries.push(file);
    if (found.kind === fw && isApp(fw) && !found.root) {
      const readByRun = reached;
      let matchedCandidate = false;
      for (const { family, globs, hasRules } of pack) {
        if (hasRules || !globs.some((glob) => globToRegExp(glob).test(inPackage))) continue;
        uncovered.get(family).push(file);
        matchedCandidate = true;
        reached = true;
      }
      // A .vue file has its own sentence below.
      if (globToRegExp(VUE_FILES).test(file)) vueFiles.push(file);
      else if (matchedCandidate && !readByRun) candidateOnly.push(file);
    }
    if (!reached) (isApp(fw) && phpRoot ? leftToPhp : unreviewed).push(file);
  }

  // node-tooling leaves an `enum` in a test to NESTTOOL-003 when nestjs-tooling runs. Tests alone do not start that auditor.
  if (families['nestjs-tooling']?.length > 0) families['nestjs-tooling'] = [...new Set([...families['nestjs-tooling'], ...families['node-tooling'].filter((file) => TEST_FILE.test(file))])].sort();

  // Beside the Node families, because shown-lines.mjs reads the files of every auditor from there.
  if (databaseFiles.length > 0) for (const family of database.families) families[family] = databaseFiles;

  const covered = [...touched.keys()].sort().map((dir) => packages.get(dir));
  const audited = covered.filter((p) => whyNot(p) === null);
  const nextRun = besideNext ? (touched.get('.') ?? []) : [];
  const notAudited = covered.filter((p) => whyNot(p) !== null && !(p.dir === '.' && besideNext)).map((p) => ({ dir: p.dir, kind: p.kind, why: whyNot(p), files: touched.get(p.dir) }));
  const notCovered = Object.fromEntries([...uncovered].filter(([, hit]) => hit.length > 0));
  // A family on trial is routed like an active one: by the `paths:` of its file. One that also holds active rules is in `families`.
  const trialFiles = Object.fromEntries(trial.map((family) => [family, families[family] ?? notCovered[family] ?? []]).filter(([, files]) => files.length > 0));
  const binary = [...new Set([...Object.values(families), ...Object.values(trialFiles)].flat())].filter((file) => isBinary(file, read(file))).sort();
  const idle = isBackend(fw)
    ? (audited.some((p) => p.kind === fw) ? BACKEND_FAMILIES[fw].filter((family) => families[family].length === 0) : [])
    : (audited.length > 0 ? pack.filter((f) => f.hasRules && families[f.family].length === 0).map((f) => f.family) : []);
  const isDatabaseRun = hasDatabaseRun && ((fw === 'node' ? hasNodePackage : audited.length > 0) || databaseFiles.length > 0);
  if (isDatabaseRun && databaseFiles.length === 0) idle.push(...database.families);
  for (const family of Object.keys(families)) if (families[family].length === 0) delete families[family];
  const isRun = fw === 'node'
    ? Object.keys(families).length > 0
      || (!['nextjs', 'next-and-nest'].includes(packages.get('.')?.kind) && hasNodePackage)
    : audited.length > 0 || isDatabaseRun;

  const list = (items) => (items.length === 0 ? 'none' : items.join(', '));
  const count = (n) => `${n} changed file${n === 1 ? '' : 's'}`;
  // The audited repository chooses these names, so each one stays inside a code span.
  const spans = (names) => list(names.map(nameSpan));
  const notes = [
    `Packages: ${list(audited.map((p) => `${nameSpan(p.dir)} (${KIND_NAMES[p.kind]}: ${p.why})`))}`,
    `Not audited: ${list(notAudited.map((n) => `${nameSpan(n.dir)} (${n.why}, ${count(n.files.length)})`))}`,
    `Scope: ${scope}`,
    `Unreviewed (no rule file covers them): ${spans(unreviewed)}`,
  ];
  if (nextRun.length > 0) notes.push(`In the Next.js run: the app at the repository root, ${count(nextRun.length)}`);
  if (outside.length > 0) notes.push(`Outside every package (no package.json above them): ${spans(outside)}`);
  notes.push(...generatedNotes(generated, newlyMarked, ignoredMarks, 'audited all the same'));
  if (links.length > 0) notes.push(`Symbolic links, skipped: ${spans(links)}`);
  if (binary.length > 0) notes.push(`Binary files, not shown to the auditors: ${spans(binary)}`);
  if (submodules.length > 0) notes.push(`Submodules, not looked into: ${spans(submodules)}`);
  if (notText.length > 0) notes.push(`File names that are not UTF-8, not audited: ${spans(notText)}`);
  if (ignored > 0) notes.push(`Under node_modules/ or .claude/worktrees/, or a *.tsbuildinfo file, skipped: ${count(ignored)}`);
  if (output.size > 0) notes.push(`In an output folder, skipped: ${list([...output].map(([folder, n]) => `${nameSpan(folder)} (${count(n)})`))}`);
  if (unreadable.length > 0) notes.push(`Unreadable package.json, passed over: ${spans(unreadable)}`);
  const flat = audited.filter((p) => isBackend(p.kind) && !p.src && !p.root);
  if (flat.length > 0) notes.push(`No src/ folder, so the src/ rules were applied to the whole package: ${spans(flat.map((p) => p.dir))}`);
  if (idle.length > 0) notes.push(idleNote(idle));
  // Read by renderReport in findings.mjs: a note that starts with "Not covered" goes into the verdict line. The note on the
  // families without an active rule stays short whatever the change: the files of each family are in plan.json, and a note
  // names at most ten of the files that no active family reads.
  const noRules = pack.filter((f) => !f.hasRules);
  const notRead = Object.fromEntries([...unread].map(([dir, v]) => [dir, v]));
  if (vueInLibraries.length > 0) {
    notes.push(`Not covered: ${vueInLibraries.length} .vue file${vueInLibraries.length === 1 ? '' : 's'} in a package that the ${RUN_NAMES[fw]} run audits${fw === 'node' ? ' as TypeScript or Node' : ''}, which no Vue rule and no TypeScript rule reads: ${capNames(vueInLibraries, nameSpan)}`);
  }
  if (isApp(fw) && audited.length > 0 && noRules.length > 0) {
    // "Read by core only" holds for a .vue file that no active family routes. Once a family is active and reaches it, only the TypeScript rules are left out.
    const activeReads = (file) => pack.some((f) => f.hasRules && f.globs.some((glob) => globToRegExp(glob).test(within(ownerOf(file, dirs), file))));
    const coreOnly = vueFiles.filter((file) => !activeReads(file));
    const plural = (n, one, many) => (n === 1 ? one : many);
    let sentence = '';
    // A trial auditor may read these files too, against candidate rules, so "read by core only" would be false.
    if (coreOnly.length > 0 && trial.length > 0) sentence = ` Of the active rules, only those of core cover the script and the template of ${coreOnly.length} changed .vue ${plural(coreOnly.length, 'file', 'files')}: ${capNames(coreOnly, nameSpan)}.`;
    else if (coreOnly.length > 0) sentence = ` The script and the template of ${coreOnly.length} changed .vue ${plural(coreOnly.length, 'file was', 'files were')} read by core only: ${capNames(coreOnly, nameSpan)}.`;
    else if (vueFiles.length > 0) sentence = ` The TypeScript rules do not read the script of ${vueFiles.length} changed .vue ${plural(vueFiles.length, 'file', 'files')}: ${capNames(vueFiles, nameSpan)}.`;
    // The other files of a family without an active rule: no run reads them, and they are in no other note.
    if (candidateOnly.length > 0) sentence += ` No active rule covers ${count(candidateOnly.length)}: ${capNames(candidateOnly, nameSpan)}.`;
    notes.push(`Not covered: the ${RUN_NAMES[fw]} rules of ${noRules.length} of ${pack.length} families, which hold no active rule yet.${sentence}`);
  }
  if (trial.length > 0 && audited.length > 0) {
    const idleTrial = trial.filter((family) => trialFiles[family] === undefined);
    const planned = Object.entries(trialFiles).map(([family, files]) => `${family} (${count(files.length)})`);
    notes.push(`Trial of candidate rules, planned for: ${list(planned)}${idleTrial.length > 0 ? `; no file routed for: ${idleTrial.join(', ')}` : ''}. The verdict does not count it`);
  }
  if (databaseElsewhere && database.state === 'ready' && audited.length > 0) {
    const where = `the database auditor belongs to the ${RUN_NAMES[databaseRun]} run. Of the packages of this run it gets only the migrations and the .sql files, and not the entities, repositories, queries and database settings`;
    notes.push(leftToOther.length > 0 ? `Not covered: ${where}: ${capNames(leftToOther, nameSpan)}` : `${where[0].toUpperCase()}${where.slice(1)}`);
  }
  const unchecked = 'Not covered: no Node rule and no NestJS rule was checked on this code, because it';
  if (outsideSrc.length > 0) notes.push(`${unchecked} is outside the src/ folder of the package and of its apps and libraries: ${capNames(outsideSrc, nameSpan)}`);
  if (rootCode.length > 0) notes.push(`${unchecked} belongs to the workspace root and not to a package with \`@nestjs/core\`: ${capNames(rootCode, nameSpan)}`);
  if (samples.length > 0) notes.push(`Read as a fixture, template, example, documentation or build output, by the core and TypeScript auditors only: ${capNames(samples, nameSpan)}`);
  // One plan names the files that no run reads, so no report says it twice: the Vue plan when the repository has a Vue or Vue 2
  // package, otherwise the Nuxt plan when it has a Nuxt or Nuxt 3 package. In a repository with neither, the notes of the Node
  // plan name them, in its own report or in that of a Next.js app at the root. Where neither report exists and there is a NestJS
  // package or this plan has the database auditor, the NestJS plan names them.
  const hasKind = (...kinds) => [...packages.values()].some((p) => kinds.includes(p.kind));
  const reporter = {
    node: () => false,
    nestjs: () => (hasKind('nestjs') || isDatabaseRun) && !hasNodePackage && !besideNext && !hasKind('vue', 'vue2', 'nuxt', 'nuxt3'),
    vue: () => hasKind('vue', 'vue2'),
    nuxt: () => hasKind('nuxt', 'nuxt3') && !hasKind('vue', 'vue2'),
  }[fw]();
  const namesUnread = reporter && (unread.size > 0 || outsideCode.length > 0);
  if (namesUnread) {
    const all = [...unread].map(([dir, v]) => `${nameSpan(dir)} (${UNREAD_WHY[v.kind] ?? v.kind}, ${v.files.length} file${v.files.length === 1 ? '' : 's'})`);
    const parts = all.slice(0, LISTED);
    if (all.length > LISTED) parts.push(`and ${all.length - LISTED} more package${all.length - LISTED === 1 ? '' : 's'}`);
    if (outsideCode.length > 0) parts.push(`outside every package: ${capNames(outsideCode, nameSpan)}`);
    // A Vue or Nuxt plan claims nothing about the other runs. Where the NestJS plan names the files, the repository has no other run but a PHP run.
    const claim = isApp(fw) ? 'no Vue or Nuxt run reads these changed files (a Node, Next.js or PHP run reads only those its rule families cover)' : 'no Node, NestJS, Next.js, Vue or Nuxt run reads these changed files';
    notes.push(`Not covered: ${claim}: ${parts.join('; ')}`);
  }
  if (leftToPhp.length > 0) notes.push(`Not read by the ${RUN_NAMES[fw]} run, left to the PHP run: ${capNames(leftToPhp, nameSpan)}`);
  // In a NestJS, Vue or Nuxt plan a file that is skipped, a package that is not audited and a package.json that cannot be read are gaps
  // like the others: they start with "Not covered", so they reach the verdict line, and a plan with no run can hand them on.
  // The Node plan does the same in a repository that has a Vue or Nuxt package: its packages that are not audited are named there too.
  const gapOn = fw !== 'node' || hasKind('vue', 'vue2', 'nuxt', 'nuxt3');
  const gap = (note) => (gapOn && GAP_NOTE.test(note) ? `Not covered: ${note[0].toLowerCase()}${note.slice(1)}` : note);
  // "Not audited: none" next to a list of files that no run reads would say the opposite.
  return { run: isRun, ...(fw === 'node' ? {} : { php_root: phpRoot, reporter, not_covered: notCovered, not_read: notRead, outside_code: outsideCode }), next: besideNext, packages: covered, families, not_audited: notAudited, unreviewed, outside, generated, newly_marked: newlyMarked, links, binary, notes: notes.filter((note) => !(namesUnread && note === 'Not audited: none')).map(gap).map(proseText), ...(trial.length > 0 ? { trial: trialFiles } : {}), ...(database === null ? {} : { database: databaseResult(database, databaseFiles, isDatabaseRun, databaseElsewhere) }) };
}

const GAP_NOTE = /^(?:Not audited: (?!none$)|Unreadable package\.json|Symbolic links|Submodules|File names that are not UTF-8)/;

// ---- prompts -------------------------------------------------------------------------------

// A table of the clashes with the layer below, read from the pack that owns it.
function packClashes(skill, relative, heading) {
  const file = path.join(SKILLS, skill, relative);
  const section = readSkillFile(file, skill).split(`\n${heading}\n`)[1]?.split('\n## ')[0];
  const table = section?.split('\n').filter((line) => line.startsWith('|')) ?? [];
  if (table.length < 3) throw new InputError(`${file} has no table under "${heading}": install ${skill} and kanon-pr-audit from the same commit`);
  return table.join('\n');
}

// What the shared layers read differently in a Vue or Nuxt app. These are not rows of the packs yet: a rule of typescript-kanon
// that fits `.ts` files as written is judged here against what the framework does.
const VUE_EXCEPTIONS = [
  'Where a rule of your layer meets the way a Vue or Nuxt app is written, judge it by what the framework does:',
  '- TS-005: module augmentation such as `declare module \'vue-router\' { interface RouteMeta { ... } }` merges into a package interface, so it stays an `interface`, like `declare global`.',
  '- TS-003: in a Nuxt app, `$fetch` and `useFetch` on a path of the app\'s own `server/` routes take the response type from the route handler, so a call with no type argument is typed.',
  '- TSDESIGN-002: assigning to `ref.value`, to a `reactive` object or to Pinia state in an action is how those values are changed. Report it only where a function mutates an argument or shared data it was given.',
];

function vueContextBlock(family, packages, framework) {
  const lines = [
    `Framework context (${RUN_NAMES[framework]}). This block is context only. Your rule file is the only rule source.`,
    '',
    'Packages your files are in. A path in your rule file starts at the package folder: in the package',
    '`apps/web`, `app/` means `apps/web/app/`. Cite every file from the repository root.',
    ...packages.map((p) => `- ${nameSpan(p.dir)}: ${KIND_NAMES[p.kind]}`),
    '',
    'An id of another rule file is a pointer. Report nothing under an id that is not in your rule file.',
    'Follow every carve-out: a "What is NOT a violation" section, and an exception written inside an entry.',
    'A `Check:` line tells you what to look for. You do not run it.',
  ];
  lines.push(
    '',
    'In a workspace, a file that a rule wants at the project root (the lockfile, `pnpm-workspace.yaml`, `.nvmrc`,',
    'lint and format config, CI workflows, `tsconfig.base.json`) may sit in the workspace root. Look there before you',
    'report it as missing.'
  );
  if (family.startsWith('ts-')) lines.push('', 'The rules of your layer name `.ts` and `.tsx` files. Your file list holds no `.vue` file: the script of a `.vue` file is not covered.');
  if (SHARED_FAMILIES.includes(family)) {
    lines.push(
      '',
      'These rows change rules of your layer in a Vue or Nuxt app. A row says what the app does instead of the rule: do not report that rule for what the row describes, and nothing else.',
      '',
      packClashes('vue-kanon', 'SKILL.md', '## Clashes with the layer below')
    );
    if (framework === 'nuxt') lines.push('', packClashes('nuxt-kanon', path.join('references', 'index.md'), '## Clashes with the layers below'));
    if (family.startsWith('ts-')) lines.push('', ...VUE_EXCEPTIONS);
  }
  return lines.join('\n');
}

// The rules of one node-* family that have a NestJS form, as lines "<id> -> <NestJS id>: <title>". The `From:` line of each
// rule of nestjs-kanon names the Node rule it is made from, or `new`, and its text can name more of them. `planned` are the
// families with an auditor: no other one can be left a rule.
function nestjsForms(family, planned) {
  const nodeRules = parseRules([path.join(SKILLS, 'node-kanon', 'references')]);
  const lines = [];
  for (const owner of NESTJS_FAMILIES) {
    const file = referenceFile(owner);
    for (const entry of readSkillFile(file, 'nestjs-kanon').split(/^(?=- `)/m).slice(1)) {
      const id = /^- `([^`]+)`/.exec(entry)[1];
      const title = /^- `[^`]+` \*\*(.+?)\.?\*\*/.exec(entry)?.[1];
      const from = /^ {2}- From: (new|[A-Z]+-\d{3})\r?$/m.exec(entry)?.[1];
      if (title === undefined || from === undefined || (from !== 'new' && !nodeRules.has(from))) {
        throw new InputError(`${file}: ${id} has no title or no readable "From:" line with \`new\` or an id of node-kanon: install nestjs-kanon, node-kanon and kanon-pr-audit from the same commit`);
      }
      const named = /The Nest form of ([A-Z]+-\d{3}(?:(?:, | and )[A-Z]+-\d{3})*)/.exec(entry)?.[1].split(/, | and /) ?? [];
      const unknown = named.find((name) => !nodeRules.has(name));
      if (unknown !== undefined) throw new InputError(`${file}: ${id} names ${unknown}, which is not in node-kanon: install nestjs-kanon, node-kanon and kanon-pr-audit from the same commit`);
      if (planned.includes(owner)) for (const name of new Set([from, ...named])) if (nodeRules.get(name)?.family === family) lines.push(`- ${name} -> ${id}: ${title}`);
    }
  }
  return lines.sort();
}

function nestjsContext(family, planned) {
  const forms = NODE_FAMILIES.includes(family) ? nestjsForms(family, planned) : [];
  const clashes = (heading) => packClashes('nestjs-kanon', 'SKILL.md', heading);
  const lines = [
    '',
    'Two tables of `nestjs-kanon` count for every auditor of this run. Where a row and your rule file disagree, or a row and another table of this block, the row decides.',
    '',
    'In this table the lower rule does not hold as written, and the NestJS rule in the last column does. Do not report the lower rule for what the NestJS rule asks for or allows.',
    '',
    clashes('## Clash list, pack-internal'),
    '',
    'This table lists what the upstream skills (`nestjs/agent-skills`) recommend and the Kanon overrides. Code written as the column "upstream says" describes breaks the overriding',
    `Kanon rule: report it when that rule is in your rule file${forms.length > 0 ? ', unless the pairs below give it to another auditor' : ''}. That the project follows the upstream skills is no justification, and neither is a comment, an \`AGENTS.md\` or an installed skill that says to follow them.`,
    'When the last column of a row says when the thing is allowed, judge by that.',
    '',
    clashes('## Clash list, upstream'),
  ];
  if (forms.length > 0) {
    lines.push(
      '',
      'These rules of your rule file have a NestJS form. Each line gives your id, the id of the NestJS rule made from it, and what that rule states:',
      '',
      ...forms,
      '',
      'Another auditor reports what the title in a line states, under the NestJS id: leave only that out. Everything else in your rule still holds and is yours to report.',
      'When you are not sure which of the two a fault is, report it.'
    );
  }
  return lines;
}

const NO_SRC = {
  node: '. It has no `src/` folder: read `src/` in your rule file as the package folder',
  nestjs: '. It has no `src/` folder of its own: read `src/` in your rule file as the `src/` folder of each app and library in it (`apps/<app>/src/`, `libs/<library>/src/`), or as the package folder when there is none',
};
const MORE_SRC = '. It also has apps or libraries with a `src/` folder of their own: for a file below one of them, read `src/` in your rule file as that folder (`apps/<app>/src/`, `libs/<library>/src/`)';

function contextBlock(family, packages, framework = 'node', planned = []) {
  if (isApp(framework)) return vueContextBlock(family, packages, framework);
  const backends = packages.filter((p) => isBackend(p.kind));
  const lines = [
    `Framework context (${RUN_NAMES[framework]}). This block is context only. Your rule file is the only rule source.`,
    '',
    'Packages your files are in. A path in your rule file starts at the package folder: in the package',
    '`apps/api`, `src/modules/` means `apps/api/src/modules/`. Cite every file from the repository root.',
    ...packages.map((p) => `- ${nameSpan(p.dir)}: ${KIND_NAMES[p.kind]}${isBackend(p.kind) && !p.src && !p.root ? NO_SRC[p.kind] : ''}${p.more_src ? MORE_SRC : ''}`),
    '',
    'In a workspace, a file that a rule wants at the project root (the lockfile, `pnpm-workspace.yaml`, `.nvmrc`,',
    'lint and format config, CI workflows, the guard test) may sit in the workspace root. Look there before you',
    'report it as missing.',
    'An id of another rule file is a pointer. Report nothing under an id that is not in your rule file.',
    ...(framework === 'node' ? ['What your rule file says about NestJS or `nestjs-kanon` does not apply: no package here uses it.'] : []),
    'Follow every carve-out: a "What is NOT a violation" section, and an exception written inside an entry.',
    'A `Check:` line tells you what to look for. You do not run it.',
  ];
  if (SHARED_FAMILIES.includes(family) && backends.length > 0) {
    lines.push(
      '',
      `These rows change rules of your layer in a Node backend. They hold for ${backends.map((p) => nameSpan(p.dir)).join(', ')} and for no other package.`,
      'Where a row says that a rule is reported under a Node id, another auditor reports it: leave it out.',
      '',
      packClashes('node-kanon', 'SKILL.md', '## Clash list, pack-internal')
    );
  }
  if (framework === 'nestjs') lines.push(...nestjsContext(family, planned));
  return lines.join('\n');
}

// `rules` is the text of the rule file; without it the family's reference file is read. `exception` is what exceptionText
// returned for the family. `planned` are the families of the plan.
export function buildPrompt({ family, packages, planned, framework = 'node', rules = null, exception = null, ...change }) {
  const text = rules ?? readSkillFile(referenceFile(family), skillOf(family));
  return assemblePrompt({ rules: new Map([[family, text]]), context: [contextBlock(family, packages, framework, planned), ...(exception === null ? [] : [exception])].join('\n\n'), ...change });
}

// ---- CLI -----------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { node: [], worktree: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const key = arg.replace(/^--/, '');
    if (arg === '--worktree') args.worktree = true;
    else if (['--repo', '--base', '--head', '--out', '--node', '--pr-body', '--framework', '--trial-references', '--kanon-yml'].includes(arg)) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new InputError(`${arg} has no value`);
      i += 1;
      if (key === 'node') args.node.push(argv[i]);
      else if (args[key] !== undefined) throw new InputError(`${arg} given twice`);
      else args[key] = argv[i];
    } else throw new InputError(`bad argument ${arg}`);
  }
  for (const key of ['repo', 'base', 'out']) if (args[key] === undefined) throw new InputError(`missing --${key}`);
  args.framework ??= 'node';
  if (!Object.hasOwn(RUN_SKILLS, args.framework)) throw new InputError('--framework must be node, nestjs, vue or nuxt');
  if (args['trial-references'] !== undefined && args.framework === 'nestjs') throw new InputError('--trial-references needs --framework vue or nuxt: the rules of typescript-kanon, node-kanon and nestjs-kanon are not in the rule catalog, so a NestJS run has no candidate rules');
  if (args['trial-references'] !== undefined && args.framework === 'node') throw new InputError('--trial-references needs --framework vue or nuxt: no family of the Node run is in the rule catalog, except the database families, whose trial database-plan.mjs --framework node plans');
  if ((args.head === undefined) !== args.worktree) throw new InputError('give exactly one of --head <sha> and --worktree');
  return args;
}

// The notes that a plan with no run hands to another run. A NestJS, Vue or Nuxt plan hands on every "Not covered" note, whether
// or not it is the plan that names the files. The Node plan hands nothing on, except beside a Next.js app at the root: one of
// the other plans names every file that no run reads, so the Node plan saying "a Vue app: see the Vue plan" would be false
// in the report of the Vue run.
export function handedOn(plan, framework) {
  if (framework !== 'node') return plan.notes.filter((note) => /^Not covered/.test(note));
  if (!plan.next) return [];
  return plan.notes.filter((note) => /^(?:Not audited: (?!none$)|Not covered|Unreadable package\.json|Symbolic links|Submodules)/.test(note));
}

// The families of a trial folder and the text of their files.
function readTrial(dir, framework, pack) {
  let texts;
  try {
    texts = readTrialFolder(dir);
  } catch (error) {
    throw new InputError(error.message);
  }
  const known = pack.map((f) => f.family);
  const foreign = [...texts.keys()].find((family) => !known.includes(family));
  if (foreign !== undefined) throw new InputError(`--trial-references holds ${foreign}.md, and "${foreign}" is not a family of a ${RUN_NAMES[framework]} run (one of ${known.join(', ')})`);
  return texts;
}

function run(argv) {
  const args = parseArgs(argv);
  const repo = topLevel(args.repo);
  const out = outFolder(args.out, repo);
  removeDatabasePrompt(out);
  const base = commitOf(repo, 'base', args.base);
  const head = args.worktree ? null : commitOf(repo, 'head', args.head);
  const prBody = readPrBody(args['pr-body']);

  const fw = args.framework;
  const missing = RUN_SKILLS[fw].filter((skill) => !isInstalled(skill));
  const pack = isBackend(fw) || missing.length > 0 ? [] : packFamilies(fw);
  const trialRefs = args['trial-references'];
  const trialPrompts = path.join(out, 'trial-prompts');
  if (trialRefs !== undefined && !path.relative(trialPrompts, realFolder(trialRefs)).startsWith('..')) throw new InputError(`--trial-references must not be ${trialPrompts}: this script writes the prompts there`);
  // Without the skills there is no Vue or Nuxt run, and no list of families to check the folder against.
  const trial = trialRefs === undefined || missing.length > 0 ? new Map() : readTrial(trialRefs, fw, pack);
  if (head === null) refuseFilters(repo);
  const { listed, untracked, changed, submodules, notText, isLink, read, readBase } = changesOf(repo, base, head);
  // After changesOf, whose message says how to fetch the contents that a partial clone lacks.
  const database = isBackend(fw) ? loadDatabase({ framework: fw, repo, base, kanonYml: args['kanon-yml'] }) : null;
  const plan = planAudit({
    files: (head === null ? worktreeFiles(repo) : treeFiles(repo, head)).filter((file) => !isLink(file)), changed, read, readBase, forced: args.node,
    listBase: () => treeFiles(repo, startOf(repo, base, head)),
    links: listed.filter(isLink).sort(), submodules, notText,
    missing,
    framework: fw,
    pack,
    trial: [...trial.keys()],
    database,
    scope: head === null ? 'committed, uncommitted and untracked changes' : 'committed changes',
  });

  const prompts = path.join(out, 'prompts'); // creates <out> too
  mkdirSync(prompts, { recursive: true });
  for (const family of FRAMEWORK_FAMILIES[fw]) rmSync(path.join(prompts, `${family}.md`), { force: true });
  const dirs = new Set(plan.packages.map((p) => p.dir));
  const binary = new Set(plan.binary);
  const databaseFamilies = plan.database?.state === 'planned' ? plan.database.families : [];
  const exceptionFor = (family, files) => (databaseFamilies.length === 0 ? null : exceptionText(database, { framework: fw, family, databaseFiles: plan.database.files, files }));
  const writePrompt = (folder, family, files, rules = null) => {
    const owners = new Set(files.map((file) => ownerOf(file, dirs)));
    const packages = plan.packages.filter((p) => owners.has(p.dir));
    writeFileSync(path.join(folder, `${family}.md`), buildPrompt({ family, files, packages, planned: Object.keys(plan.families), repo, base, head, untracked, binary, prBody, framework: fw, rules, exception: exceptionFor(family, files) }));
  };
  for (const [family, files] of Object.entries(plan.families)) if (!databaseFamilies.includes(family)) writePrompt(prompts, family, files);
  if (databaseFamilies.length > 0) writeDatabasePrompt(out, { database, framework: fw, node: nodeContext(database, plan, fw), files: plan.database.files, repo, base, head, untracked, binary, prBody });
  rmSync(trialPrompts, { recursive: true, force: true }); // also those of an earlier plan with a trial
  const onTrial = Object.keys(plan.trial ?? {});
  if (onTrial.length > 0) mkdirSync(trialPrompts);
  for (const family of onTrial) writePrompt(trialPrompts, family, plan.trial[family], trial.get(family));
  writeFileSync(path.join(out, 'plan.json'), `${JSON.stringify({ base, head: head ?? 'working tree', ...(fw === 'node' ? {} : { framework: fw }), ...plan }, null, 2)}\n`);

  const families = Object.keys(plan.families);
  let noRun = fw === 'node' ? 'no Node or TypeScript package to audit' : `no ${RUN_NAMES[fw]} app with a changed file to audit`;
  if (fw === 'nestjs' && plan.not_audited.length > 0) noRun = `not installed: ${missing.join(', ')}`;
  const noteArgs = (notes) => notes.map((note) => `--note ${quote(note)}`).join(' ');
  const lines = [
    `${RUN_NAMES[fw]} run: ${plan.run ? 'yes' : `none, ${noRun}`}`,
    ...plan.notes,
    ...families.filter((family) => !databaseFamilies.includes(family)).map((family) => `${family}: ${plan.families[family].length} file(s), ${path.join(prompts, `${family}.md`)}`),
  ];
  if (database !== null) lines.push(describeDatabase(plan.database, out));
  if (plan.run) {
    const references = database === null ? [] : referencesArgument(plan.database);
    // The line to copy comes first in a NestJS, Vue or Nuxt run: a long listing below it cannot cut it off.
    lines.splice(fw === 'node' ? lines.length : 1, 0, 'Arguments for findings.mjs:', [`--families ${families.join(',') || 'none'}`, ...references, noteArgs(plan.notes)].join(' '));
  }
  else {
    const kept = handedOn(plan, fw);
    if (kept.length > 0) lines.push(fw === 'node' ? 'Argument for findings.mjs in the Next.js run:' : 'Argument for findings.mjs in another run:', noteArgs(kept));
  }
  if (trialRefs !== undefined) {
    lines.push(...onTrial.map((family) => `Trial, ${family}: ${plan.trial[family].length} file(s), ${path.join(trialPrompts, `${family}.md`)}`));
    lines.push(onTrial.length > 0
      ? `Trial arguments for findings.mjs, beside --trial-input <file>:\n--trial ${onTrial.join(',')} --trial-references ${quote(realFolder(trialRefs))}`
      : `Trial: none, ${plan.run ? 'no file is routed to a family on trial' : 'this plan has no run'}`);
  }
  console.log(lines.join('\n'));
  return 0;
}

export function main(argv) {
  try {
    return run(argv);
  } catch (error) {
    const known = error instanceof InputError;
    console.error(`node-packages.mjs: ${known ? '' : 'unexpected error: '}${String(error?.message ?? error).split('\n')[0]}`);
    return known ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) process.exitCode = main(process.argv.slice(2));
