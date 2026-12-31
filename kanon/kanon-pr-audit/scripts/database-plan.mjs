#!/usr/bin/env node
// Decides whether a pull request audit starts the database auditor, and writes its prompt.
//
//   node database-plan.mjs --framework laravel|symfony|php|node --repo <root> --base <sha> (--head <sha> | --worktree)
//     --out <dir> [--kanon-yml <file>] [--pr-body <file>] [--trial-references <dir>]
//
// The `database` and `small_tables` keys come from .ai/kanon.yml at the base, so a change cannot switch its own audit on
// or off. --kanon-yml names a file outside the repository that replaces it. One auditor takes every family of the engine
// that holds an active rule, when the change touches a file of DATABASE_ROUTES or of the `paths:` of those rule files.
//
// Writes at most one file, <out>/prompts/database.md, and prints what to add to the findings.mjs call. <out> is a folder
// outside the repository. node-packages.mjs does all this itself for a Node run, with the functions below.
//
// --trial-references names the folder that trial.mjs wrote. Then only the trial of its database families is planned, for one
// auditor that takes them together as the active one would: <out>/trial-prompts/database.md, and the --trial arguments.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { InputError, frontmatterPaths, quote, topLevel, treeFiles, worktreeFiles } from './app-router.mjs';
import { SKILLS, assemblePrompt, globToRegExp, outFolder, readPrBody, readSkillFile, realFolder } from './audit-prompt.mjs';
import { changesOf, commitOf, isBinary, markedSince, refuseFilters, startOf, textAt } from './changes.mjs';
import { DATABASES, DATABASE_FRAMEWORKS, loadedFamilies, nameSpan, parseKanonYml, parseRules, proseText, readTrialFolder } from './findings.mjs';

// ---- routes --------------------------------------------------------------------------------

const MIGRATIONS_AND_SQL = ['**/migrations/**', '**/Migrations/**', '**/*.sql'];
const SERVER_AND_ENV = ['**/.env', '**/.env.example', '**/.env.dist', '**/*.cnf', '**/postgresql*.conf'];

// The files that hold migrations, SQL, repositories, queries or database settings, for both engines. For Node a glob starts
// at the package folder. No `{a,b}` in the PHP rows: the glob reader of kanon-codebase-audit does not know it.
export const DATABASE_ROUTES = {
  laravel: [...MIGRATIONS_AND_SQL, '**/Models/**', '**/*Repository.php', '**/Repositories/**', '**/*Query.php', '**/*QueryHandler.php', '**/Queries/**', 'config/database.php', ...SERVER_AND_ENV],
  symfony: [...MIGRATIONS_AND_SQL, 'src/**/Entity/**', '**/*Repository.php', '**/*Query.php', '**/*QueryHandler.php', 'config/packages/doctrine*', 'config/packages/*/doctrine*', ...SERVER_AND_ENV],
  php: [...MIGRATIONS_AND_SQL, '**/*Repository.php', '**/Repositories/**', '**/*Query.php', '**/*QueryHandler.php', '**/Queries/**', 'config/database.php', 'config/packages/doctrine*', 'config/packages/*/doctrine*', ...SERVER_AND_ENV],
  node: [
    ...MIGRATIONS_AND_SQL, '**/persistence/**', '**/*.repository.*', '**/repositories/**', '**/*.query.*', '**/queries/**', '**/*.entity.*',
    'src/config/**', 'config/**', '**/*.prisma', '**/prisma.config.*', '**/drizzle.config.*', '**/ormconfig.*', '**/*data-source.*', '**/knexfile.*', ...SERVER_AND_ENV,
  ],
};

// ---- the key and the skill -----------------------------------------------------------------

function readKeys(repo, base, kanonYml) {
  if (kanonYml !== undefined && !existsSync(kanonYml)) throw new InputError(`--kanon-yml file does not exist: ${kanonYml}`);
  try {
    return parseKanonYml(kanonYml === undefined ? textAt(repo, base, '.ai/kanon.yml') : readFileSync(kanonYml, 'utf8'));
  } catch (error) {
    throw new InputError(error.message);
  }
}

// What the keys ask for, or null without a `database` key. `state` is 'not installed', 'no active rule' or 'ready';
// `families` are those that hold rules, and `reads(file)` says whether a file is routed to them. `readsAnywhere(file)`
// says whether a file is a migration or an SQL file. A Node run routes those whatever package or output folder they are in: a
// change can add a package.json beside its migration.
export function loadDatabase({ framework, repo, base, kanonYml }) {
  const { database: engine, small_tables: smallTables } = readKeys(repo, base, kanonYml);
  if (engine === null) return null;
  const { families: all, skill } = DATABASES[engine];
  const references = path.join(SKILLS, skill, 'references');
  const fileOf = (family) => path.join(references, `${family}.md`);
  const found = { engine, smallTables, skill, references, families: [], rules: new Map(), reads: () => false, readsAnywhere: () => false };
  if (!all.every((family) => existsSync(fileOf(family)))) return { ...found, state: 'not installed' };
  const active = loadedFamilies(parseRules([references]));
  const families = all.filter((family) => active.has(family));
  if (families.length === 0) return { ...found, state: 'no active rule' };
  return withRules(found, framework, new Map(families.map((family) => [family, readSkillFile(fileOf(family), skill)])), references);
}

// The database `found` with rule files, given as Map family -> text and read from `folder`: ready for an auditor.
function withRules(found, framework, rules, folder) {
  const readerOf = (matchers) => (file) => matchers.some((matcher) => matcher.test(file));
  // Without regard to case: a migration tool runs `1.SQL` and, on some file systems, reads `MIGRATIONS/`.
  const routes = (globs) => globs.map(globToRegExp).map((matcher) => new RegExp(matcher.source, `${matcher.flags}i`));
  const rulePaths = [...rules].flatMap(([family, text]) => frontmatterPaths(text, path.join(folder, `${family}.md`))).map(globToRegExp);
  return { ...found, state: 'ready', families: [...rules.keys()], rules, reads: readerOf([...routes(DATABASE_ROUTES[framework]), ...rulePaths]), readsAnywhere: readerOf(routes(MIGRATIONS_AND_SQL)) };
}

// The database of a trial: `database`, what loadDatabase returned, with the rule files that trial.mjs wrote to `dir` in place
// of the active ones. The shared rules have a file of their own there, because no engine file holds a candidate.
export function loadTrial(database, { framework, dir, source }) {
  let texts;
  try {
    texts = readTrialFolder(dir);
  } catch (error) {
    throw new InputError(error.message);
  }
  if (database === null) {
    const keys = Object.keys(DATABASES).map((engine) => `\`database: ${engine}\``).join(' or ');
    throw new InputError(`--trial-references: ${source} names no database engine. A trial of database rules needs ${keys} in .ai/kanon.yml at the base, or in a file passed with --kanon-yml`);
  }
  const { engine, skill, state } = database;
  const familiesOf = (name) => [...DATABASES[name].shared, ...DATABASES[name].families];
  const own = familiesOf(engine);
  for (const other of Object.keys(DATABASES)) {
    const foreign = familiesOf(other).find((family) => !own.includes(family) && texts.has(family));
    if (foreign !== undefined) throw new InputError(`--trial-references ${dir} holds ${foreign}.md, a family of ${ENGINE_NAMES[other]}, and the database of the project is ${ENGINE_NAMES[engine]}`);
  }
  const rules = new Map(own.filter((family) => texts.has(family)).map((family) => [family, texts.get(family)]));
  if (rules.size === 0) throw new InputError(`--trial-references ${dir} holds no family of the database ${ENGINE_NAMES[engine]} (${own.join(', ')})`);
  if (state === 'not installed') throw new InputError(`${skill} is not installed next to kanon-pr-audit, and the prompt of a database trial needs its table of overlaps`);
  return withRules(database, framework, rules, dir);
}

// The result for the changed files that were routed; plan.json of a Node run holds it as it is. `isRun` is false when a
// Node plan has no package for this auditor, so that there is no report a finding could go to.
export function databaseResult({ engine, smallTables, state, families, references }, files, isRun = true) {
  const outcome = state !== 'ready' ? state : !isRun ? 'no run' : files.length === 0 ? 'no file routed' : 'planned';
  return { engine, small_tables: smallTables, state: outcome, families, files, references: state === 'not installed' ? null : references };
}

export const idleNote = (families) => `Applicable, not audited (no files routed): ${families.join(', ')}`;

// ---- the prompt ----------------------------------------------------------------------------

const ENGINE_NAMES = { mysql: 'MySQL', postgresql: 'PostgreSQL' };
const OWN_PACKS = {
  laravel: 'This is a Laravel project: of the existing rules, those marked Laravel or "all PHP" count.',
  symfony: 'This is a Symfony project: of the existing rules, those marked Symfony or "all PHP" count.',
  php: 'This is a PHP project without Laravel or Symfony: of the existing rules, only those marked "all PHP" count.',
  node: 'This is a Node.js project: of the existing rules, those marked Node.js count. This audit checks no NestJS rule.',
};
// PHP auditors are routed by folder, by the .php ending and, in the codebase audit, by words in the text. A dump or a server
// config can match none of these, and then a fault left out for their sake would be lost.
const PHP_GAP = 'Some `.sql`, `.cnf` and `.conf` files reach no auditor of those rules, so leave nothing out in a file of these kinds.';
const OVERLAP_HEADING = '## Overlap with existing rules';

function overlapSection(skill) {
  const file = path.join(SKILLS, skill, 'SKILL.md');
  const section = readSkillFile(file, skill).split(`\n${OVERLAP_HEADING}\n`)[1]?.split('\n## ')[0].trim();
  if (!section?.includes('\n|')) throw new InputError(`${file} has no table under "${OVERLAP_HEADING}": install ${skill} and kanon-pr-audit from the same commit`);
  return `${OVERLAP_HEADING}\n\n${section}`;
}

// Which tables are new, for an audit that has no change to compare with. `addedTogether` holds lists of files that reached
// the main line in one commit, or is null when the history could not be read.
function newTables(engine, addedTogether) {
  return [
    'This audit reads whole files and has no change to compare with.',
    'A table is new, that is not live, for a migration only when the same file creates it or when a companion of that file creates it.',
    'A companion is another migration or `.sql` file that reached the main line in the same commit.',
    'Every other table counts as one that exists in production, and the `why` of a finding on it says that it assumes the table was in production when the migration ran.',
    `A new table is free from the rules about how a change copies or blocks a table. A foreign key from it to a live table still waits for a lock on that table, so the rule about lock limits applies${engine === 'mysql' ? ', and so does the rule about one schema change per migration' : ''}.`,
    ...(addedTogether === null
      ? ['git could not read the history of this clone, so no companion is known.']
      : addedTogether.length === 0
        ? ['No assigned file has a known companion.']
        : [
          '',
          'The files of one line reached the main line in one commit, so they are companions of each other:',
          ...addedTogether.map((files) => `- ${files.map(nameSpan).join(', ')}`),
          'An assigned file that no line names has no known companion.',
          'You may read a companion that is not assigned to you, at HEAD, for one purpose: to see which tables it creates. This is one more exception to "Read only your assigned files". Report nothing in such a file.',
        ]),
  ];
}

// The context block of the database auditor, for both audits. `wholeRepo` is for kanon-codebase-audit, with what newTables
// needs.
export function contextText({ engine, smallTables, skill, families }, framework, { noNodeRules = new Map(), wholeRepo = false, addedTogether = [] } = {}) {
  const yours = families.length > 1 ? 'Your rule files are' : 'Your rule file is';
  const others = Object.keys(DATABASES).filter((name) => name !== engine).map((name) => ENGINE_NAMES[name]).join(' or ');
  return [
    `Database context (${ENGINE_NAMES[engine]}). This block is context only. ${yours} the only rule source.`,
    '',
    `The project's database is ${ENGINE_NAMES[engine]}. Rules and facts about ${others} do not apply: base no finding on them.`,
    '',
    ...(smallTables.length > 0
      ? [`The project lists these tables as small: ${smallTables.map(nameSpan).join(', ')}.`, 'Every other table that exists in production counts as large, whatever its name suggests.']
      : ['The project lists no small table, so every table that exists in production counts as large, whatever its name suggests.']),
    ...(wholeRepo ? newTables(engine, addedTogether) : ['A table that the same change creates does not exist in production yet, so it is not large.']),
    '',
    `An id of another rule file is a pointer. Report nothing under an id that is not in your rule file${families.length > 1 ? 's' : ''}.`,
    'Follow every carve-out: a "What is NOT a violation" section, and an exception written inside an entry.',
    'A `Check:` line tells you what to look for. You do not run it.',
    '',
    `The section below is from the \`SKILL.md\` of \`${skill}\`. A rule of the framework's packs on the same subject keeps its own id`,
    'and its own auditor: leave out what the third column covers, also when a rule of yours says the same.',
    OWN_PACKS[framework],
    ...(framework === 'node' ? [] : [PHP_GAP]),
    ...[...noNodeRules].map(([prefixes, files]) => `No auditor checks the ${prefixes} rules on these files, so leave nothing out there for an id that starts so: ${files.map(nameSpan).join(', ')}.`),
    '',
    overlapSection(skill),
  ].join('\n');
}

const TRIAL_PROMPTS = 'trial-prompts';
const promptFile = (out, folder = 'prompts') => path.join(out, folder, 'database.md');

// Runs as soon as the folder is known to be allowed, so that a prompt of an earlier plan never outlives it.
export const removePrompt = (out, folder) => rmSync(promptFile(out, folder), { force: true });

// `noNodeRules` is what filesWithoutNodeRules returned for a Node run. `change` is what assemblePrompt
// needs besides: repo, base, head, untracked, binary and prBody.
export function writePrompt(out, { database, framework, noNodeRules, folder, ...change }) {
  const file = promptFile(out, folder);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, assemblePrompt({ rules: database.rules, context: contextText(database, framework, { noNodeRules }), ...change }));
}

// ---- what is printed -----------------------------------------------------------------------

export function describe({ engine, state, files }, out) {
  const { skill } = DATABASES[engine];
  const why = {
    'not installed': `none, ${skill} is not installed next to kanon-pr-audit`,
    'no active rule': `none, ${skill} holds no active rule yet`,
    'no run': 'none, this plan has no run',
    'no file routed': 'none, of the changed files that this run audits none is routed as a migration, SQL, repository, query or database setting',
    planned: `${files.length} file(s), ${promptFile(out)}`,
  }[state];
  return `Database auditor (${engine}): ${why}`;
}

function describeTrial({ state, families, files }, out, dir) {
  if (state !== 'planned') return [`Trial: none, ${state === 'no run' ? 'this plan has no run' : 'no file is routed to a family on trial'}`];
  return [`Trial, ${families.join(',')}: ${files.length} file(s), ${promptFile(out, TRIAL_PROMPTS)}`];
}

export const referencesArgument = ({ references }) => (references === null ? [] : [`--references ${quote(references)}`]);

// ---- CLI -----------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { worktree: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--worktree') args.worktree = true;
    else if (['--framework', '--repo', '--base', '--head', '--out', '--kanon-yml', '--pr-body', '--trial-references'].includes(arg)) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new InputError(`${arg} has no value`);
      if (args[arg.slice(2)] !== undefined) throw new InputError(`${arg} given twice`);
      args[arg.slice(2)] = argv[(i += 1)];
    } else throw new InputError(`bad argument ${arg}`);
  }
  for (const key of ['framework', 'repo', 'base', 'out']) if (args[key] === undefined) throw new InputError(`missing --${key}`);
  if (!DATABASE_FRAMEWORKS.includes(args.framework)) throw new InputError(`--framework must be one of ${DATABASE_FRAMEWORKS.join(', ')}`);
  if ((args.head === undefined) !== args.worktree) throw new InputError('give exactly one of --head <sha> and --worktree');
  return args;
}

// What no PHP audit reads, as in changes.mjs.
const NEVER_AUDITED = /^(?:vendor|\.claude\/worktrees)\/|(?:^|\/)node_modules\//;

// Which files go to the auditor. changes.mjs names the generated files of a PHP change in the report, so no note repeats it.
async function resultFor({ database, framework, repo, base, head, change }) {
  const { listed, changed, read, readBase, isLink } = change;
  if (framework !== 'node') {
    const files = changed.filter((file) => !NEVER_AUDITED.test(file) && database.reads(file) && markedSince(file, read, readBase) !== 'before').sort();
    return { result: databaseResult(database, files) };
  }
  // The packages of a Node repository decide which files count. Loaded here, because node-packages.mjs imports this file.
  const { planAudit } = await import('./node-packages.mjs');
  const files = (head === null ? worktreeFiles(repo) : treeFiles(repo, head)).filter((file) => !isLink(file));
  const plan = planAudit({ files, changed, read, readBase, listBase: () => treeFiles(repo, startOf(repo, base, head)), links: listed.filter(isLink), scope: '', database });
  return { result: plan.database, noNodeRules: filesWithoutNodeRules(plan) };
}

// The auditors that check the Node.js rules of the overlap table. A file of a package that is no Node backend, or outside
// every package, goes to none of them, so a fault left out for their sake would be lost.
const NODE_RULES = {
  NPERS: 'node-persistence', NREL: 'node-reliability', NSEC: 'node-security', NISO: 'node-isolation', NTEST: 'node-testing', NHTTP: 'node-http', NARCH: 'node-architecture',
};

// Map of rule prefixes ('NPERS, NREL') -> the routed files that the auditors of those rules do not get.
export function filesWithoutNodeRules({ database, families }) {
  const found = new Map();
  for (const file of database.files) {
    const prefixes = Object.keys(NODE_RULES).filter((prefix) => !families[NODE_RULES[prefix]]?.includes(file)).join(', ');
    if (prefixes !== '') found.set(prefixes, [...(found.get(prefixes) ?? []), file]);
  }
  return found;
}

async function run(argv) {
  const args = parseArgs(argv);
  const { framework } = args;
  const repo = topLevel(args.repo);
  const out = outFolder(args.out, repo);
  const trialRefs = args['trial-references'];
  const folder = trialRefs === undefined ? 'prompts' : TRIAL_PROMPTS;
  removePrompt(out, folder);
  const trialPrompts = path.join(out, TRIAL_PROMPTS);
  if (trialRefs !== undefined && !path.relative(trialPrompts, realFolder(trialRefs)).startsWith('..')) throw new InputError(`--trial-references must not be ${trialPrompts}: this script writes the prompt there`);
  const base = commitOf(repo, 'base', args.base);
  const head = args.worktree ? null : commitOf(repo, 'head', args.head);
  const prBody = readPrBody(args['pr-body']);
  const source = args['kanon-yml'] === undefined ? `.ai/kanon.yml at ${base}` : nameSpan(args['kanon-yml']);
  const active = loadDatabase({ framework, repo, base, kanonYml: args['kanon-yml'] });
  const database = trialRefs === undefined ? active : loadTrial(active, { framework, dir: trialRefs, source });
  if (database === null) {
    console.log(`Database auditor: none, no database key in ${source}`);
    return 0;
  }
  let result = databaseResult(database, []);
  const unread = [];
  if (database.state === 'ready') {
    if (head === null) refuseFilters(repo);
    const change = changesOf(repo, base, head);
    const routed = await resultFor({ database, framework, repo, base, head, change });
    result = routed.result;
    const links = change.listed.filter((file) => change.isLink(file) && database.reads(file)).sort();
    if (links.length > 0) unread.push(`Symbolic links, not read by the database auditor: ${links.map(nameSpan).join(', ')}`);
    const notText = change.notText.filter(database.reads).sort();
    if (notText.length > 0) unread.push(`File names that are not UTF-8, not read by the database auditor: ${notText.map(nameSpan).join(', ')}`);
    if (result.state === 'planned') {
      const binary = new Set(result.files.filter((file) => isBinary(file, change.read(file))));
      writePrompt(out, { database, framework, noNodeRules: routed.noNodeRules, files: result.files, repo, base, head, untracked: change.untracked, binary, prBody, folder });
    }
  }
  if (trialRefs !== undefined) {
    console.log([
      ...describeTrial(result, out), `The keys are from ${source}`, ...unread.map(proseText),
      ...(result.state === 'planned' ? ['Trial arguments for findings.mjs, beside --trial-input <file>:', `--trial ${result.families.join(',')} --trial-references ${quote(realFolder(trialRefs))}`] : []),
    ].join('\n'));
    return 0;
  }
  const notes = [...(result.state === 'no file routed' ? [idleNote(result.families)] : []), ...unread];
  const lines = [describe(result, out), `The keys are from ${source}`];
  if (result.state === 'planned') {
    // The names are the ones of plan.json for shown-lines.mjs, which only the Node plan writes itself.
    lines.push(`Entries for "families" of plan.json: ${proseText(JSON.stringify(Object.fromEntries(result.families.map((family) => [family, result.files]))))}`);
    lines.push(`Families to join to the --families list of findings.mjs: ${result.families.join(',')}`);
  }
  const extra = [...referencesArgument(result), ...notes.map((note) => `--note ${quote(proseText(note))}`)];
  if (extra.length > 0) lines.push('Arguments to add for findings.mjs:', extra.join(' '));
  console.log(lines.join('\n'));
  return 0;
}

async function main(argv) {
  try {
    return await run(argv);
  } catch (error) {
    const known = error instanceof InputError;
    console.error(`database-plan.mjs: ${known ? '' : 'unexpected error: '}${String(error?.message ?? error).split('\n')[0]}`);
    return known ? 2 : 1;
  }
}

const isMain = import.meta.main ?? (existsSync(process.argv[1] ?? '') && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
// Not awaited: node-packages.mjs, loaded during the run, imports this file and would wait for it for ever.
if (isMain) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
