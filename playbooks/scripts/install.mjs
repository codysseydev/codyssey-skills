// Install script for the factory's installed copies: sync `playbooks/`, the factory skills,
// `standards-discovery`, the Kanon skills and the scheduled task prompts from a commit of this repo into
// ~/.agents/playbooks/, ~/.claude/skills/<name>/ and ~/.claude/scheduled-tasks/<name>/.
//
// Usage:
//   node install.mjs --source <codyssey-skills checkout> [--ref <ref>] [--kanon-only]
//   node install.mjs --source <codyssey-skills checkout> [--ref <ref>] --project <dir> [--stack laravel|symfony|nextjs|vue|go]
//   node install.mjs --source <codyssey-skills checkout> [--ref <ref>] --project <dir> --standards-discovery
//
// Without --ref it runs `git fetch -q origin` in the checkout and installs origin/main. With
// --ref it does not fetch. Files come from the commit (`git ls-tree`, `git cat-file`), never from
// the working tree, so a stale or dirty checkout does not matter. A file is written only when its
// bytes or its executable bit differ, so a second run with nothing new moves no mtime. The install
// deletes nothing except the named list of moved files (MOVED_FILES), and only a regular file that
// sits in real folders inside the skills dir, plus a full install's own ~/.agents/playbooks/.install-refused. The installed sha goes to ~/.agents/playbooks/.installed-sha, written last (a full install then deletes .install-refused).
// The Kanon audit skills also get their own `<skills>/kanon-pr-audit/.installed-sha` and
// `<skills>/kanon-codebase-audit/.installed-sha` (the sha the Kanon skills are at), written before install.mjs.
//
// A task prompt is written only when its task folder exists. Claude Desktop creates that folder
// when the task is created, so the install updates a task and never creates one. A missing task
// folder is listed under `skipped`.
//
// The session profile is the exception: `factory/session/` is written into
// $FACTORY_HOME/session/.claude/ and the install creates that folder. The owner points the three
// pick-up tasks at $FACTORY_HOME/session once, in the Desktop UI.
//
// The `factory-shell` agent is also written to the user-scope folder ~/.claude/agents/, from the same
// repo file. Hand-started `/factory-run` sessions run outside ~/.factory/session, so they only know the
// type from there. Only that one file goes there, and no other file in that folder is touched.
//
// The install refuses while a running claim lock exists in $FACTORY_HOME/locks (the `running` state
// of classifyLock in pick-up.mjs): a run's claim and release must not see two versions of the
// scripts. A lock that is paused or resumable (its run stopped at the Claude usage limit) or stale
// does not block it, because that run no longer uses the scripts. Transcripts are read from
// FACTORY_CLAUDE_PROJECTS (default ~/.claude/projects).
//
// A refusal writes nothing else, but it records itself in ~/.agents/playbooks/.install-refused, one JSON
// object: `wanted` (the sha the install would have installed, found without fetching, or null when the
// ref does not resolve), `source` (the absolute --source path), `ref`, `fetched` (true when this run fetched before resolving the ref) and
// `locks`. The Kanon audit skills read it to warn that they run on an older copy. The next full install
// deletes it. It is not written through a symlinked ~/.agents/playbooks (exit 1).
//
// With --kanon-only the install skips both lock checks and installs only the Kanon skills and the
// standards-discovery snapshot of the Kanon (every `kanon/` entry of the map), then removes the moved
// files and writes the two audit skills' .installed-sha. It writes nothing in ~/.agents/playbooks (so
// no .installed-sha and no .install-refused), the scheduled tasks, the session profile or ~/.claude/agents.
// Kanon files do not touch the scripts a claim uses, so a running lock does not matter.
//
// With --project the install writes one stack's set to <dir>/.claude/skills/, or with --standards-discovery
// that skill and its snapshot instead. It reads playbooks/scripts/stack-sets.json from the commit it
// installs, so the list and the files always match; the global install reads only the snapshot paths, from
// the stack-sets.json beside this file. The stack comes from <dir>/composer.json, <dir>/package.json
// or <dir>/go.mod unless --stack names it. Test files and fixtures are left out. It ignores claim locks,
// deletes nothing, records no sha and writes nothing outside <dir>.
//
// Targets: FACTORY_AGENTS_DIR (default ~/.agents), FACTORY_SKILLS_DIR (default ~/.claude/skills),
// FACTORY_TASKS_DIR (default ~/.claude/scheduled-tasks), FACTORY_CLAUDE_AGENTS_DIR (default
// ~/.claude/agents), FACTORY_HOME (default ~/.factory; the session profile goes to its session/.claude/).
// One JSON object on stdout, errors on stderr.
// Exit 0 installed (also when nothing changed), 1 unexpected error, 2 bad usage, 3 refused (the refusal file is written).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError, classifyLock, inspectLock, locksDir } from './pick-up.mjs';

export const FACTORY_SKILLS = ['bootstrap', 'brief-to-backlog', 'brief-writer', 'event-model', 'factory-onboard', 'factory-run'];
export const KANON_SKILLS = ['core-kanon', 'go-kanon', 'kanon-codebase-audit', 'kanon-drift', 'kanon-explain', 'kanon-pr-audit', 'laravel-kanon', 'laravel-kanon-audit', 'laravel-octane-swoole-kanon', 'mysql-kanon', 'nestjs-kanon', 'nextjs-kanon', 'nextjs-kanon-audit', 'node-kanon', 'node-kanon-audit', 'nuxt-kanon', 'php-kanon', 'postgresql-kanon', 'standards-discovery', 'symfony-kanon', 'typescript-kanon', 'vue-kanon', 'vue-kanon-audit'];
// Files that moved to another skill folder or were split into several files, relative to the skills dir. The install
// deletes these and nothing else. An installed copy of this script from before an entry was added leaves that file; the
// next install deletes it. The Kanon scripts do not read a family file that has no row in families.json.
export const MOVED_FILES = [
  'laravel-kanon/references/php-core.md',
  'laravel-kanon/references/reliability.md',
  'standards-discovery/kanon/laravel-kanon/references/php-core.md',
  'standards-discovery/kanon/laravel-kanon/references/reliability.md',
  'symfony-kanon/references/symfony.md',
  'standards-discovery/kanon/symfony-kanon/references/symfony.md',
  'standards-discovery/kanon/catalog/symfony.json',
];
export const FACTORY_TASKS = ['factory-pickup', 'factory-pickup-frontend', 'factory-pickup-tools', 'factory-pickup-projects', 'factory-sweep'];
export const KANON_AUDIT_SKILLS = ['kanon-pr-audit', 'kanon-codebase-audit'];
export const DEFAULT_REF = 'origin/main';
const INSTALLER_SRC = 'playbooks/scripts/install.mjs';

// The stack sets and the standards-discovery snapshot paths, for this installer and the stack templates.
const SETS_SRC = 'playbooks/scripts/stack-sets.json';
// The copy beside this script, which the global install reads. --project reads the commit's (stackSetsAt).
const stackSets = () => JSON.parse(readFileSync(new URL('./stack-sets.json', import.meta.url), 'utf8'));

// The kanon/ folders of a stack, in order and once each: those of the stack it `extends`, then its own.
export function setFolders(stacks, name) {
  if (!Object.hasOwn(stacks, name)) throw new UsageError(`unknown stack: ${name} (known: ${Object.keys(stacks).join(', ')})`);
  const { extends: base, skills = [], siblings = [] } = stacks[name];
  return [...new Set([...(base ? setFolders(stacks, base) : []), ...skills, ...siblings])];
}

// A snapshot of the Kanon the standards-discovery skill reads, so the paths in families.json resolve from its folder.
const snapshotMap = (skillsDir, paths) =>
  paths.map((path) => ({ prefix: `kanon/${path}/`, dir: join(skillsDir, 'standards-discovery', 'kanon', path) }));

// The global install list: a path prefix in the commit -> its folder on disk, or one
// exact file (`file`) -> its folder, written under its base name.
// One repo file can match several entries (a Kanon skill's references/ file is in its skill folder and
// in the standards-discovery snapshot), and it installs to every matching folder.
// With kanonOnly, only the entries under `kanon/`.
export function installMap({ agentsDir, skillsDir, tasksDir, stateDir, claudeAgentsDir }, { kanonOnly = false } = {}) {
  const map = [
    { prefix: 'playbooks/', dir: join(agentsDir, 'playbooks') },
    ...FACTORY_SKILLS.map((name) => ({ prefix: `factory/${name}/`, dir: join(skillsDir, name) })),
    ...KANON_SKILLS.map((name) => ({ prefix: `kanon/${name}/`, dir: join(skillsDir, name) })),
    ...snapshotMap(skillsDir, stackSets().standardsDiscovery.snapshot),
    ...FACTORY_TASKS.map((name) => ({ prefix: `scheduled-tasks/${name}/`, dir: join(tasksDir, name), existingOnly: true })),
    { prefix: 'factory/session/', dir: join(stateDir, 'session', '.claude') },
    { file: 'factory/session/agents/factory-shell.md', dir: claudeAgentsDir },
  ];
  return kanonOnly ? map.filter((t) => t.prefix?.startsWith('kanon/')) : map;
}

const shaFile = (d) => join(d.agentsDir, 'playbooks', '.installed-sha');
const refusedFile = (d) => join(d.agentsDir, 'playbooks', '.install-refused');

// ---------- boundary (git + filesystem + clock) ----------

function defaultGit(args) {
  return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
}

export function makeDeps(env = process.env) {
  return {
    stateDir: env.FACTORY_HOME || join(homedir(), '.factory'),
    agentsDir: env.FACTORY_AGENTS_DIR || join(homedir(), '.agents'),
    skillsDir: env.FACTORY_SKILLS_DIR || join(homedir(), '.claude', 'skills'),
    tasksDir: env.FACTORY_TASKS_DIR || join(homedir(), '.claude', 'scheduled-tasks'),
    claudeAgentsDir: env.FACTORY_CLAUDE_AGENTS_DIR || join(homedir(), '.claude', 'agents'),
    git: defaultGit,
    now: () => Date.now(),
    claudeProjects: env.FACTORY_CLAUDE_PROJECTS || join(homedir(), '.claude', 'projects'),
  };
}

// ---------- logic ----------

// Lock folders of runs that are still working, as paths. Entries that are not folders are ignored.
export function liveLocks(d) {
  if (!existsSync(locksDir(d))) return [];
  return readdirSync(locksDir(d))
    .filter((name) => {
      const lock = inspectLock(join(locksDir(d), name));
      return lock.kind !== 'gone' && classifyLock(d, lock, d.now()).state === 'running';
    })
    .sort()
    .map((name) => join(locksDir(d), name));
}

// The real path of a path that may not exist yet: the nearest existing ancestor, resolved, plus the rest.
function realPathOfNearest(path, realpath = realpathSync) {
  const rest = [];
  let cur = path;
  while (!lstatSync(cur, { throwIfNoEntry: false })) {
    const parent = dirname(cur);
    if (parent === cur) return path;
    rest.unshift(basename(cur));
    cur = parent;
  }
  return join(realpath(cur), ...rest);
}

const isInside = (root, path) => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

// True for a path, relative to its map folder, that the `exclude` rule of stack-sets.json leaves out.
const isExcluded = (path, { dirs, suffixes }) =>
  path.split('/').slice(0, -1).some((segment) => dirs.includes(segment)) || suffixes.some((suffix) => path.endsWith(suffix));

// {entries: [{src, dest, mode, blob}], skipped: [dir]}: every file of the commit that the map
// installs, and each `existingOnly` folder that is missing, whose files are left out. A map entry may
// carry `exclude` and `required` (it must get a file). With `within`, every map folder must resolve inside it.
export function planInstall(d, { source, sha, kanonOnly = false, map = installMap(d, { kanonOnly }), within }) {
  for (const { dir } of map) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${dir} is a symlink; refusing to write through it`);
  }
  const skipped = map
    .filter((t) => t.existingOnly && !lstatSync(t.dir, { throwIfNoEntry: false })?.isDirectory())
    .map((t) => t.dir);
  const realRoots = new Map(map.map(({ dir }) => [dir, realPathOfNearest(dir)]));
  if (within !== undefined) {
    for (const [dir, real] of realRoots) {
      if (!isInside(within, real)) throw new Error(`${dir} resolves outside ${within} through a symlink; refusing to write through it`);
    }
  }
  const checkedDirs = new Set();
  const filled = new Set();
  const listing = d.git(['-C', source, 'ls-tree', '-r', '-z', sha]).toString('utf8');
  const entries = [];
  for (const rec of listing.split('\0')) {
    if (!rec) continue;
    const m = /^(\d+) (\w+) (\w+)\t(.*)$/s.exec(rec);
    if (!m) throw new Error(`cannot parse ls-tree entry: ${rec}`);
    const [, mode, type, blob, src] = m;
    const targets = map.filter((t) => (t.file ? src === t.file : src.startsWith(t.prefix)) && !skipped.includes(t.dir)
      && !(t.exclude && isExcluded(src.slice(t.prefix.length), t.exclude)));
    if (!targets.length) continue;
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) {
      throw new Error(`${src} is a ${type} with mode ${mode}; only regular files install`);
    }
    for (const target of targets) {
      const dest = join(target.dir, target.file ? basename(src) : src.slice(target.prefix.length));
      const destDir = dirname(dest);
      if (!checkedDirs.has(destDir)) {
        if (!isInside(realRoots.get(target.dir), realPathOfNearest(destDir))) {
          throw new Error(`${destDir} resolves outside ${target.dir} through a symlink; refusing to write through it`);
        }
        checkedDirs.add(destDir);
      }
      entries.push({ src, dest, mode, blob });
      filled.add(target);
    }
  }
  const empty = map.find((t) => t.required && !filled.has(t));
  if (empty) throw new Error(`${empty.prefix} has no files at ${sha}`);
  if (!entries.length) throw new Error(`${sha} has no files to install`);
  return { entries, skipped };
}

// Writes bytes through a temp file in the same folder and a rename. False when nothing differs.
function syncFile(dest, bytes, executable) {
  const st = lstatSync(dest, { throwIfNoEntry: false });
  if (st?.isFile() && ((st.mode & 0o111) !== 0) === executable && readFileSync(dest).equals(bytes)) return false;
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = join(dirname(dest), `.${basename(dest)}.${randomUUID()}.tmp`);
  const perm = executable ? 0o755 : 0o644;
  try {
    writeFileSync(tmp, bytes, { mode: perm });
    chmodSync(tmp, perm); // writeFileSync's mode is cut by the umask
    renameSync(tmp, dest);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  return true;
}

// Deletes the moved files that are still installed and returns their paths. A file is left alone
// unless every folder above it is a real folder (no symlink) and the file itself is a regular file.
function removeMoved({ skillsDir }) {
  const root = realPathOfNearest(skillsDir);
  const removed = [];
  for (const rel of MOVED_FILES) {
    const path = join(skillsDir, rel);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    if (realPathOfNearest(dirname(path)) !== join(root, dirname(rel))) continue;
    rmSync(path);
    removed.push(path);
  }
  return removed;
}

// Records a refusal in <agentsDir>/playbooks/.install-refused and returns its path.
function writeRefusal(d, { wanted, source, ref, fetched, locks }) {
  const dir = join(d.agentsDir, 'playbooks');
  if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${dir} is a symlink; refusing to write through it`);
  const bytes = Buffer.from(`${JSON.stringify({ wanted, source, ref, fetched, locks })}\n`);
  syncFile(refusedFile(d), bytes, false);
  return refusedFile(d);
}

// Deletes .install-refused when it is a regular file and returns its path, or [].
function removeRefusal(d) {
  const path = refusedFile(d);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return [];
  rmSync(path);
  return [path];
}

const resolveSha = (d, source, target) => d.git(['-C', source, 'rev-parse', '--verify', `${target}^{commit}`]).toString('utf8').trim();

// The ref to install: the given one, or origin/main after a fetch.
function fetchTarget(d, { source, ref }) {
  if (ref !== undefined) return { target: ref, fetched: false };
  d.git(['-C', source, 'fetch', '-q', 'origin']);
  return { target: DEFAULT_REF, fetched: true };
}

// Every blob is read before the first write, so a git failure leaves the install untouched.
const readBlobs = (d, source, entries) => entries.map((e) => ({ e, bytes: d.git(['-C', source, 'cat-file', 'blob', e.blob]) }));

// Returns the paths that changed.
function writeItems(items) {
  const changed = [];
  for (const { e, bytes } of items) {
    if (syncFile(e.dest, bytes, e.mode === '100755')) changed.push(e.dest);
  }
  return changed;
}

// -> {status: 'refused', locks, refusalFile}
//  | {status: 'installed', sha, changed: [dest paths], skipped: [dirs], removed: [paths], kanonOnly?: true}
// `removed` lists the moved files and, on a full install, a deleted .install-refused.
export function install(d, { source, ref, kanonOnly = false }) {
  // `wanted` is a function so the sha is only looked up when a refusal needs it.
  const refusal = (wanted, fetched) => {
    if (kanonOnly) return undefined;
    const locks = liveLocks(d);
    if (!locks.length) return undefined;
    return { status: 'refused', locks, refusalFile: writeRefusal(d, { wanted: wanted(), source, ref: ref ?? DEFAULT_REF, fetched, locks }) };
  };
  // The first check runs before any fetch, so `wanted` is what the checkout already has for the ref, or null.
  const first = refusal(() => {
    try {
      return resolveSha(d, source, ref ?? DEFAULT_REF);
    } catch {
      return null;
    }
  }, false);
  if (first) return first;
  const { target, fetched } = fetchTarget(d, { source, ref });
  const sha = resolveSha(d, source, target);
  const second = refusal(() => sha, fetched);
  if (second) return second;
  const { entries, skipped } = planInstall(d, { source, sha, kanonOnly });
  // install.mjs is written after every other file: the new one imports exports that only the new
  // pick-up.mjs has, so a failure between the two writes must not leave a new installer on old scripts.
  const items = readBlobs(d, source, entries)
    .concat(KANON_AUDIT_SKILLS.map((name) => ({ e: { src: '', dest: join(d.skillsDir, name, '.installed-sha'), mode: '100644' }, bytes: Buffer.from(`${sha}\n`) })))
    .sort((a, b) => (a.e.src === INSTALLER_SRC) - (b.e.src === INSTALLER_SRC));
  const changed = writeItems(items);
  const removed = removeMoved(d);
  if (kanonOnly) return { status: 'installed', sha, changed, skipped, removed, kanonOnly: true };
  if (syncFile(shaFile(d), Buffer.from(`${sha}\n`), false)) changed.push(shaFile(d));
  removed.push(...removeRefusal(d));
  return { status: 'installed', sha, changed, skipped, removed };
}

// ---------- project install ----------

function stackSetsAt(d, source, sha) {
  try {
    return JSON.parse(d.git(['-C', source, 'cat-file', 'blob', `${sha}:${SETS_SRC}`]).toString('utf8'));
  } catch (e) {
    throw new Error(`cannot read ${SETS_SRC} at ${sha}: ${e?.stderr?.toString().trim() || e.message}`);
  }
}

function readManifest(path) {
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new UsageError(`${path} is not valid JSON: ${e.message}`);
  }
}

// True when one alternative of a range, between `||`, has a highest major below 3.
function endsBelow3(alternative) {
  // An operator and its version can be apart (`>= 2`): join them before the range is split into tokens.
  const text = alternative.trim().replace(/(<=|>=|<|>|\^|~|=)\s+/g, '$1');
  const hyphen = /^v?\d+(?:\.[\dx*]+)*\s+-\s+v?(\d+)/.exec(text);
  if (hyphen) return Number(hyphen[1]) < 3;
  let below = false;
  for (const token of text.split(/\s+/).filter(Boolean)) {
    if (/^(?:\*|x|latest)$/i.test(token)) continue;
    const found = /^(<=|<|>=|>|\^|~|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(token);
    if (!found) return false;
    const [, operator, major, minor, patch] = found;
    if (operator === '>=' || operator === '>') continue;
    // `<3.0.0` stops at major 2, `<3.5.0` still allows 3.
    const highest = operator === '<' && !(Number(minor) > 0 || Number(patch) > 0) ? major - 1 : Number(major);
    if (highest < 3) below = true;
  }
  return below;
}

// True only when the whole range can be read and is below 3. A value such as `catalog:`, `latest` or a git URL is false.
// The range is read as highestMajor in kanon/kanon-pr-audit/scripts/node-packages.mjs reads it, `npm:<name>@` and
// `workspace:` prefixes included. It is not imported: the installed copy of this script has no kanon/ beside it.
// A parity test compares the two range by range.
export function isVue2(range) {
  if (typeof range !== 'string') return false;
  const bare = range.trim().replace(/^npm:(?:@[^/@]+\/)?[^@]+@/, '').replace(/^workspace:/, '');
  return bare.split('||').every(endsBelow3);
}

// The one stack the project's manifests show. The `next` rule is step 2 of kanon/kanon-pr-audit/SKILL.md, and the `vue`
// rule is the Detection table of kanon/vue-kanon/SKILL.md. A Nuxt app matches no stack. The `go` rule is a go.mod in the
// project folder. A go.mod in a folder below it, `tools/` included, is not looked at.
function detectStack(project, stacks) {
  const usage = (what) => new UsageError(`${what} in ${project}; pass --stack ${Object.keys(stacks).join('|')}`);
  const composerFile = join(project, 'composer.json');
  const composer = readManifest(composerFile)?.require ?? {};
  const pkg = readManifest(join(project, 'package.json'));
  const found = [];
  if (Object.hasOwn(composer, 'laravel/framework')) found.push('laravel');
  if (Object.hasOwn(composer, 'symfony/framework-bundle')) found.push('symfony');
  const php = found.length > 0;
  // The values package.json gives a name. peerDependencies never count.
  const listed = (name) => ['dependencies', 'devDependencies', 'optionalDependencies']
    .filter((key) => Object.hasOwn(pkg?.[key] ?? {}, name))
    .map((key) => pkg[key][name]);
  if (listed('next').length) found.push('nextjs');
  else if (!listed('nuxt').length && listed('vue').some((range) => !isVue2(range))) found.push('vue');
  if (existsSync(join(project, 'go.mod'))) {
    if (!php && existsSync(composerFile)) throw usage('found composer.json and go.mod');
    // A Nuxt or Vue 2 app matches no stack, so without this check the project would be read as Go alone.
    if (!found.length && (listed('nuxt').length || listed('vue').length)) throw usage('found a Nuxt or Vue 2 package.json and go.mod');
    found.push('go');
  }
  if (found.length === 1) return found[0];
  throw usage(found.length ? `found ${found.join(' and ')}` : 'no stack found');
}

// -> {status: 'installed', sha, project, stack | standardsDiscovery: true, changed: [dest paths], skipped: [], removed: []}
export function installProject(d, { source, ref, project, stack, standardsDiscovery }) {
  if (!statSync(project, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`--project is not a directory: ${project}`);
  const skillsDir = join(project, '.claude', 'skills');
  // realpathSync.native gives the letter case on disk, so another spelling of the global folder still matches.
  const onDisk = (path) => realPathOfNearest(path, realpathSync.native);
  if (onDisk(skillsDir) === onDisk(resolve(d.skillsDir))) {
    throw new UsageError(`${skillsDir} is the global skills folder; --project takes a project folder`);
  }
  const sha = resolveSha(d, source, fetchTarget(d, { source, ref }).target);
  const sets = stackSetsAt(d, source, sha);
  const chosen = standardsDiscovery ? { standardsDiscovery: true } : { stack: stack ?? detectStack(project, sets.stacks) };
  const folders = standardsDiscovery ? sets.standardsDiscovery.skills : setFolders(sets.stacks, chosen.stack);
  const map = [
    ...folders.map((name) => ({ prefix: `kanon/${name}/`, dir: join(skillsDir, name) })),
    ...(standardsDiscovery ? snapshotMap(skillsDir, sets.standardsDiscovery.snapshot) : []),
  ].map((t) => ({ ...t, exclude: sets.exclude, required: true }));
  const { entries } = planInstall(d, { source, sha, map, within: realpathSync(project) });
  const changed = writeItems(readBlobs(d, source, entries));
  return { status: 'installed', sha, project, ...chosen, changed, skipped: [], removed: [] };
}

// ---------- CLI ----------

export function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    const val = () => {
      if (i + 1 >= argv.length) throw new UsageError(`${f} needs a value`);
      return argv[++i];
    };
    if (f === '--kanon-only') o.kanonOnly = true;
    else if (f === '--source') o.source = resolve(val());
    else if (f === '--project') {
      const dir = val();
      if (!dir) throw new UsageError('--project needs a value');
      o.project = resolve(dir);
    } else if (f === '--stack') o.stack = val();
    else if (f === '--standards-discovery') o.standardsDiscovery = true;
    else if (f === '--ref') {
      o.ref = val();
      if (!o.ref || o.ref.startsWith('-')) throw new UsageError(`bad ref: ${o.ref}`);
    } else throw new UsageError(`unknown flag: ${f}`);
  }
  if (!o.source) throw new UsageError('--source is required');
  for (const [key, flag] of [['stack', '--stack'], ['standardsDiscovery', '--standards-discovery']]) {
    if (o[key] !== undefined && o.project === undefined) throw new UsageError(`${flag} needs --project`);
  }
  if (o.stack !== undefined && o.standardsDiscovery) throw new UsageError('--stack cannot be combined with --standards-discovery');
  if (o.project !== undefined && o.kanonOnly) throw new UsageError('--project cannot be combined with --kanon-only');
  return o;
}

export function main(argv, d = makeDeps()) {
  const o = parseArgs(argv);
  return o.project === undefined ? install(d, o) : installProject(d, o);
}

// argv[1] may be a symlink; import.meta.url is already the real path.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const result = main(process.argv.slice(2));
    console.log(JSON.stringify(result));
    if (result.status === 'refused') {
      console.error(`install refused: live claim locks: ${result.locks.join(', ')}; recorded in ${result.refusalFile}`);
      process.exitCode = 3;
    }
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`usage error: ${e.message}`);
      process.exit(2);
    }
    console.error(`install failed: ${e?.stderr?.toString().trim() || e?.message || e}`);
    process.exit(1);
  }
}
