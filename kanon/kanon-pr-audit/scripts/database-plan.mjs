#!/usr/bin/env node
// Decides whether a pull request audit starts the database auditor, and writes its prompt.
//
//   node database-plan.mjs --framework laravel|symfony|php|node|nestjs --repo <root> --base <sha> (--head <sha> | --worktree)
//     --out <dir> [--kanon-yml <file>] [--pr-body <file>] [--trial-references <dir>]
//
// The `database` and `small_tables` keys come from .ai/kanon.yml at the base, so a change cannot switch its own audit on
// or off. --kanon-yml names a file outside the repository that replaces it. One auditor takes every family of the engine
// that holds an active rule, when the change touches a file of DATABASE_ROUTES or of the `paths:` of those rule files.
//
// Writes <out>/prompts/database.md, and <out>/context/<family>.md for an auditor whose rules report a fault that a rule of
// the engine reports too (EXCEPTIONS), each only when it is needed. Prints what to add to the findings.mjs call. <out> is a
// folder outside the repository. node-packages.mjs does all this itself for a Node or NestJS run, with the functions below.
//
// --trial-references names the folder that trial.mjs wrote. Then only the trial of its database families is planned, for one
// auditor that takes them together as the active one would: <out>/trial-prompts/database.md, and the --trial arguments.
// Plain node, no packages. Exit 0 on success, 1 on an unexpected error, 2 on bad input.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { InputError, frontmatterPaths, quote, topLevel, treeFiles, worktreeFiles } from './app-router.mjs';
import { SKILLS, assemblePrompt, commandBlock, fileList, globToRegExp, outFolder, readPrBody, readSkillFile, realFolder } from './audit-prompt.mjs';
import { changesOf, commitOf, isBinary, markedSince, refuseFilters, startOf, textAt } from './changes.mjs';
import { DATABASES, DATABASE_FRAMEWORKS, loadedFamilies, nameSpan, parseKanonYml, parseRules, proseText, readTrialFolder, suggestedRules } from './findings.mjs';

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
// One package.json of a Nest CLI workspace holds several apps and libraries.
DATABASE_ROUTES.nestjs = [...DATABASE_ROUTES.node, 'apps/*/src/config/**', 'libs/*/src/config/**', '**/typeorm.config.*'];
// The runs that node-packages.mjs plans with a database auditor. Every other framework of this script is PHP.
export const isBackend = (framework) => framework === 'node' || framework === 'nestjs';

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
// change can add a package.json beside its migration. `suggested` holds the ids of the rules that the project turned into
// suggestions.
export function loadDatabase({ framework, repo, base, kanonYml }) {
  const keys = readKeys(repo, base, kanonYml);
  const { database: engine, small_tables: smallTables } = keys;
  if (engine === null) return null;
  const { skill, references, rules } = activeRules(engine);
  const found = { engine, smallTables, suggested: suggestedRules(keys), skill, references, families: [], rules: new Map(), reads: () => false, readsAnywhere: () => false };
  if (rules === null) return { ...found, state: 'not installed' };
  if (rules.size === 0) return { ...found, state: 'no active rule' };
  return withRules(found, framework, rules, references);
}

// The rule files of an engine that hold an active rule, as Map family -> text. `rules` is null when the skill is not installed.
export function activeRules(engine) {
  const { families, skill } = DATABASES[engine];
  const references = path.join(SKILLS, skill, 'references');
  const fileOf = (family) => path.join(references, `${family}.md`);
  if (!families.every((family) => existsSync(fileOf(family)))) return { skill, references, rules: null };
  const active = loadedFamilies(parseRules([references]));
  return { skill, references, rules: new Map(families.filter((family) => active.has(family)).map((family) => [family, readSkillFile(fileOf(family), skill)])) };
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

// The result for the changed files that were routed; plan.json of a Node or NestJS run holds it as it is. `isRun` is false when
// the plan has no package for this auditor, so that there is no report a finding could go to. `elsewhere` is true when the
// other one of these two runs has the auditor.
export function databaseResult({ engine, smallTables, state, families, references }, files, isRun = true, elsewhere = false) {
  const outcome = state !== 'ready' ? state : elsewhere ? 'another run' : !isRun ? 'no run' : files.length === 0 ? 'no file routed' : 'planned';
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
  nestjs: 'This is a NestJS project: of the existing rules, those marked Node.js and those marked NestJS count.',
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

// The other direction: rules of the framework's packs that would report a fault which SQL-005 or SQL-001 reports too. The
// auditor of `family` then gets the `text` as a context block, in these conditions only: the project names its engine, the
// skill of the engine holds `rule` as an active one, the project did not turn it into a suggestion, and the database auditor
// runs. A rule on trial changes nothing.
// `onlyShared` limits the exception to the files that the database auditor gets.
const EXCEPTIONS = [
  { existing: 'PERS-012', family: 'persistence', frameworks: ['laravel'], rule: 'SQL-005', onlyShared: true, text: requiredColumn },
  { existing: 'NPERS-012', family: 'node-persistence', frameworks: ['node', 'nestjs'], rule: 'SQL-005', onlyShared: true, text: requiredColumn },
  { existing: 'NREL-009', family: 'node-reliability', frameworks: ['node', 'nestjs'], rule: 'SQL-001', onlyShared: false, text: migrationRetry },
];

// The line of an entry in the rule files of an auditor, without its list marker, or null. Another entry can name the id.
function ruleLine(rules, id) {
  const entry = new RegExp(`^(?:- |\\d+\\. )(\`${id}\`.*)`, 'm');
  return [...rules.values()].map((text) => entry.exec(text)?.[1]).find((line) => line !== undefined) ?? null;
}

// The columns that SQL-005 covers on each engine. What else copies a table there stays with the existing rule.
const COVERED_COLUMNS = {
  mysql: 'a new required column with a default in parentheses.',
  postgresql: 'a new required column with a volatile default, a new identity, `serial` or `bigserial` column, and a new required stored generated column.',
};

function requiredColumn({ existing, rule, engine, name, quoted, files, smallTables }) {
  return [
    `Another auditor, the database auditor, checks this project against the rules for ${name}. Its rule ${rule} covers a part of ${existing}:`,
    COVERED_COLUMNS[engine],
    `This is the text of ${rule}. What it says about another engine does not count here:`,
    '',
    `> ${quoted}`,
    '',
    `In the files below, report no such column under ${existing}. Every other required column that is added in one step is still judged under ${existing},`,
    `in these files too, also when it copies the table in a way that ${rule} does not name for ${name}. In every other file nothing changes. Report nothing under ${rule}.`,
    '',
    'Files that the database auditor reads:',
    ...files.map((file) => `- ${nameSpan(file)}`),
    ...(smallTables.length === 0 ? [] : ['', `The project lists these tables as small: ${smallTables.map(nameSpan).join(', ')}. On these tables such a column is no finding at all, neither under ${existing} nor under ${rule}.`]),
  ];
}

function migrationRetry({ existing, rule, name }) {
  return [
    `Another auditor, the database auditor, checks this project against the rules for ${name}. Its rule ${rule} covers a part of ${existing}:`,
    'how a release tries a migration again after the limit on the wait for a lock stopped it. A step that runs the migration again whatever the failure was includes this case.',
    `How often it tries again and how long it pauses between the attempts are judged under ${rule} alone, whatever file does it. Report neither under ${existing}.`,
    `Every other retry is still judged under ${existing}. Report nothing under ${rule}.`,
  ];
}

// The block for the auditor of `family`, or null when nothing changes for it. `databaseFiles` are the files of the database
// auditor, empty when it does not run. `files` are those of the auditor of `family`, or null when the caller does not know
// them: then every file of the database auditor is named.
export function exceptionText({ engine, smallTables, rules, suggested = new Set() }, { framework, family, databaseFiles, files = null }) {
  const row = EXCEPTIONS.find((exception) => exception.frameworks.includes(framework) && exception.family === family);
  if (row === undefined || databaseFiles.length === 0 || suggested.has(row.rule)) return null;
  const quoted = ruleLine(rules, row.rule);
  const shared = files === null ? databaseFiles : databaseFiles.filter((file) => files.includes(file));
  if (quoted === null || (row.onlyShared && shared.length === 0)) return null;
  const name = ENGINE_NAMES[engine];
  return [
    `Database context (${name}). This block is context only. Your rule file is the only rule source.`,
    '',
    ...row.text({ ...row, engine, name, quoted, files: shared, smallTables }),
  ].join('\n');
}

// SQL-001 also judges how a release tries a migration again. In a Node run that step can sit in a file that only the
// auditor of node-reliability gets, but not in a lock file. Null when the database auditor does not hold SQL-001. In a trial
// the auditor of node-reliability still reports the step under its own rule, so the text for it does not speak of that rule.
function releaseFiles({ rules }, { database, families }) {
  if (ruleLine(rules, 'SQL-001') === null) return null;
  return (families['node-reliability'] ?? []).filter((file) => !database.files.includes(file) && path.posix.basename(file) !== 'pnpm-lock.yaml');
}

// What contextText needs of the plan of a Node run.
export const nodeContext = (database, plan, framework) => ({ noNodeRules: filesWithoutNodeRules(plan, framework), releaseFiles: releaseFiles(database, plan) });

// The part on the release step for a database auditor of a Node run that holds SQL-001. `files` went to node-reliability
// only, and `change` is what the commands for them need.
function releaseStep(files, change) {
  return [
    '',
    'Judge the release step that runs a failed migration again under SQL-001 whatever tables this change touches, also when it only creates new ones:',
    `the same step runs every later migration. Judge its attempts and its pause. This holds for the files on your list${files.length === 0 ? '' : ' and for those named below'}.`,
    ...(files.length === 0 ? [] : [
      '',
      'These changed files went to the auditor of `node-reliability` and not to you:',
      '',
      fileList(files, change),
      '',
      ...commandBlock(files, change),
      'Look in them for that release step only, and report a fault there with the file and line of the step, although the file is not on your list. Report nothing else in these files.',
    ]),
  ];
}

// What creates a table, for both audits.
const CREATES_A_TABLE = [
  'A migration creates a table only when it does so as it runs forward. A `down()` that creates a dropped table again does not count.',
  "A schema dump makes no table new. Report nothing in a dump, under any rule and whatever this block says about `.sql` files. A dump is a file that lists the whole schema of the database and not one change, such as Laravel's `database/schema/mysql-schema.sql` or a `structure.sql`.",
];

// Which tables are new, for an audit that has no change to compare with. `addedTogether` holds lists of files that one
// commit added, or is null when the history is incomplete or could not be read.
function newTables(engine, addedTogether) {
  return [
    'This audit reads whole files and has no change to compare with.',
    'A table is new, that is not live, for a migration only when the same file creates it or when a companion of that file creates it.',
    'A companion is another migration or `.sql` file that the same commit added.',
    ...CREATES_A_TABLE,
    'Every other table counts as one that exists in production, and the `why` of a finding on it says that it assumes the table was in production when the migration ran.',
    `A new table is free from the rules about how a change copies or blocks a table. A foreign key from it to a live table still waits for a lock on that table, so the rule about lock limits applies${engine === 'mysql' ? ', and so does the rule about one schema change per migration' : ''}.`,
    ...(addedTogether === null
      ? ['The git history of this clone is incomplete or could not be read, so no companion is known.']
      : addedTogether.length === 0
        ? ['No assigned file has a known companion.']
        : [
          '',
          'The files of one line were added by the same commit, so they are companions of each other:',
          ...addedTogether.map((files) => `- ${files.map(nameSpan).join(', ')}`),
          'An assigned file that no line names has no known companion.',
          'You may read a companion that is not assigned to you, at HEAD, for one purpose: to see which tables it creates. This is one more exception to "Read only your assigned files". Report nothing in such a file.',
        ]),
  ];
}

// The context block of the database auditor, for both audits. `releaseFiles` is a list only for an auditor of a Node run
// that holds SQL-001, with the `change` that its commands need. `wholeRepo` is for kanon-codebase-audit, with what
// newTables needs.
export function contextText({ engine, smallTables, skill, families }, framework, { noNodeRules = new Map(), releaseFiles: elsewhere = null, change, wholeRepo = false, addedTogether = [] } = {}) {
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
    ...(wholeRepo ? newTables(engine, addedTogether) : ['A table that the same change creates does not exist in production yet, so it is not large.', ...CREATES_A_TABLE]),
    '',
    `An id of another rule file is a pointer. Report nothing under an id that is not in your rule file${families.length > 1 ? 's' : ''}.`,
    'Follow every carve-out: a "What is NOT a violation" section, and an exception written inside an entry.',
    'A `Check:` line tells you what to look for. You do not run it.',
    '',
    `The section below is from the \`SKILL.md\` of \`${skill}\`. A rule of the framework's packs on the same subject keeps its own id`,
    'and its own auditor: leave out what the third column covers, also when a rule of yours says the same.',
    `When you read the section, count every rule in your rule file${families.length > 1 ? 's' : ''} as active, also one that the project changed or switched off. The report deals with those.`,
    OWN_PACKS[framework],
    ...(isBackend(framework) ? [] : [PHP_GAP]),
    ...[...noNodeRules].map(([prefixes, files]) => `No auditor checks the ${prefixes} rules on these files, so leave nothing out there for an id that starts so: ${files.map(nameSpan).join(', ')}.`),
    ...(elsewhere === null ? [] : releaseStep(elsewhere, change)),
    '',
    overlapSection(skill),
  ].join('\n');
}

const TRIAL_PROMPTS = 'trial-prompts';
// The one auditor of a PHP run whose prompt a person builds from parts, so its block gets a file.
const CONTEXT_FAMILY = 'persistence';
const contextFile = (out) => path.join(out, 'context', `${CONTEXT_FAMILY}.md`);
const promptFile = (out, folder = 'prompts') => path.join(out, folder, 'database.md');

// Runs as soon as the folder is known to be allowed, so that a prompt of an earlier plan never outlives it.
export const removePrompt = (out, folder) => rmSync(promptFile(out, folder), { force: true });

// `node` is what nodeContext returned for a Node run. `change` is what assemblePrompt needs besides: files, repo, base, head,
// untracked, binary and prBody.
export function writePrompt(out, { database, framework, node = {}, folder, ...change }) {
  const file = promptFile(out, folder);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, assemblePrompt({ rules: database.rules, context: contextText(database, framework, { ...node, change }), ...change }));
}

// ---- what is printed -----------------------------------------------------------------------

export function describe({ engine, state, files }, out) {
  const { skill } = DATABASES[engine];
  const why = {
    'not installed': `none, ${skill} is not installed next to kanon-pr-audit`,
    'no active rule': `none, ${skill} holds no active rule yet`,
    'no run': 'none, this plan has no run',
    'another run': 'none, the other one of the Node and the NestJS run has it',
    'no file routed': 'none, of the changed files that this run audits none is routed as a migration, SQL, repository, query or database setting',
    planned: `${files.length} file(s), ${promptFile(out)}`,
  }[state];
  return `Database auditor (${engine}): ${why}`;
}

function describeTrial({ state, families, files }, out, dir) {
  if (state !== 'planned') return [`Trial: none, ${state === 'no run' ? 'this plan has no run' : state === 'another run' ? 'the other one of the Node and the NestJS run has the database auditor' : 'no file is routed to a family on trial'}`];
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
  if (!isBackend(framework)) {
    const files = changed.filter((file) => !NEVER_AUDITED.test(file) && database.reads(file) && markedSince(file, read, readBase) !== 'before').sort();
    return { result: databaseResult(database, files) };
  }
  // The packages of a Node repository decide which files count. Loaded here, because node-packages.mjs imports this file.
  const { planAudit } = await import('./node-packages.mjs');
  const files = (head === null ? worktreeFiles(repo) : treeFiles(repo, head)).filter((file) => !isLink(file));
  const plan = planAudit({ files, changed, read, readBase, listBase: () => treeFiles(repo, startOf(repo, base, head)), links: listed.filter(isLink), scope: '', database, framework });
  return { result: plan.database, node: nodeContext(database, plan, framework) };
}

// The auditors that check the Node.js rules of the overlap table. A file of a package that is no Node backend, or outside
// every package, goes to none of them, so a fault left out for their sake would be lost.
const NODE_RULES = {
  NPERS: 'node-persistence', NREL: 'node-reliability', NSEC: 'node-security', NISO: 'node-isolation', NTEST: 'node-testing', NHTTP: 'node-http', NARCH: 'node-architecture',
};
const NESTJS_RULES = { ...NODE_RULES, NESTPERS: 'nestjs-persistence' };

// Map of rule prefixes ('NPERS, NREL') -> the routed files that the auditors of those rules do not get.
export function filesWithoutNodeRules({ database, families }, framework = 'node') {
  const rules = framework === 'nestjs' ? NESTJS_RULES : NODE_RULES;
  const found = new Map();
  for (const file of database.files) {
    const prefixes = Object.keys(rules).filter((prefix) => !families[rules[prefix]]?.includes(file)).join(', ');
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
  if (trialRefs === undefined) rmSync(contextFile(out), { force: true });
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
      const binary = new Set([...result.files, ...(routed.node?.releaseFiles ?? [])].filter((file) => isBinary(file, change.read(file))));
      writePrompt(out, { database, framework, node: routed.node, files: result.files, repo, base, head, untracked: change.untracked, binary, prBody, folder });
    }
  }
  if (trialRefs !== undefined) {
    console.log([
      ...describeTrial(result, out), `The keys are from ${source}`, ...unread.map(proseText),
      ...(result.state === 'planned' ? ['Trial arguments for findings.mjs, beside --trial-input <file>:', `--trial ${result.families.join(',')} --trial-references ${quote(realFolder(trialRefs))}`] : []),
    ].join('\n'));
    return 0;
  }
  const block = isBackend(framework) ? null : exceptionText(database, { framework, family: CONTEXT_FAMILY, databaseFiles: result.state === 'planned' ? result.files : [] });
  if (block !== null) {
    mkdirSync(path.dirname(contextFile(out)), { recursive: true });
    writeFileSync(contextFile(out), `${block}\n`);
  }
  const notes = [...(result.state === 'no file routed' ? [idleNote(result.families)] : []), ...unread];
  const lines = [describe(result, out), `The keys are from ${source}`];
  if (block !== null) lines.push(`Context block for the auditor of ${CONTEXT_FAMILY}, to put before its rule file: ${contextFile(out)}`);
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
