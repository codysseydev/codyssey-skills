import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FACTORY_SKILLS, FACTORY_TASKS, KANON_SKILLS, MOVED_FILES, install, makeDeps, parseArgs } from './install.mjs';
import * as installer from './install.mjs';

// Everything the tests create lives under this one folder, which is deleted at the end. Leaked
// per-test folders had piled up in $TMPDIR and slowed mkdtemp and git there.
const TMP = mkdtempSync(join(tmpdir(), 'install-test-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

// The real ~/.claude/scheduled-tasks holds the live Desktop task prompts. Every run below gets its
// own FACTORY_TASKS_DIR; this default only catches a run that forgets it.
process.env.FACTORY_TASKS_DIR = join(TMP, 'tasks');
mkdirSync(process.env.FACTORY_TASKS_DIR);
// Same for the user-scope agents folder (~/.claude/agents).
process.env.FACTORY_CLAUDE_AGENTS_DIR = join(TMP, 'claude-agents');
mkdirSync(process.env.FACTORY_CLAUDE_AGENTS_DIR);

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'install.mjs');
const REPO = join(dirname(SCRIPT), '..', '..');
const H = 3600 * 1000;
const PROFILE_FILES = ['factory/session/settings.json', 'factory/session/agents/factory-shell.md'];
const repoProfile = (path) => readFileSync(join(REPO, path));

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function put(root, path, content, mode) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  if (mode) chmodSync(file, mode);
}

function commit(wc, files, message) {
  for (const [path, content, mode] of files) put(wc, path, content, mode);
  git(wc, 'add', '-A');
  git(wc, 'commit', '-q', '-m', message);
  return git(wc, 'rev-parse', 'HEAD');
}

const baseFiles = (v) => [
  ['playbooks/factory.md', `playbook ${v}\n`],
  ['playbooks/scripts/pick-up.mjs', `pick-up ${v}\n`],
  ['playbooks/scripts/install.mjs', `install ${v}\n`],
  ['playbooks/scripts/run.sh', `#!/bin/sh\necho ${v}\n`, 0o755],
  ...FACTORY_SKILLS.map((name) => [`factory/${name}/SKILL.md`, `${name} ${v}\n`]),
  ...KANON_SKILLS.map((name) => [`kanon/${name}/SKILL.md`, `${name} ${v}\n`]),
  ['kanon/standards-discovery/scripts/check-policy.py', `check-policy ${v}\n`],
  ['kanon/catalog/families.json', `families ${v}\n`],
  ['kanon/php-kanon/references/php-core.md', `php-core ${v}\n`],
  ['kanon/core-kanon/references/core.md', `core ${v}\n`],
  ['kanon/symfony-kanon/references/symfony-di.md', `symfony ${v}\n`],
  ...['core-kanon', 'kanon-codebase-audit', 'kanon-drift', 'kanon-pr-audit', 'laravel-kanon', 'laravel-kanon-audit', 'nextjs-kanon', 'nextjs-kanon-audit', 'php-kanon', 'symfony-kanon'].map((name) => [`kanon/${name}/SKILL.md`, `${name} ${v}\n`]),
  ['kanon/nextjs-kanon/references/nextjs.md', `nextjs ${v}\n`],
  ['kanon/nextjs-kanon/references/add-ons/axios.md', `axios ${v}\n`],
  ['kanon/nextjs-kanon/references/overlays/cloudflare.md', `cloudflare ${v}\n`],
  ['kanon/kanon-drift/scripts/drift.mjs', `drift ${v}\n`],
  ['kanon/kanon-explain/scripts/explain.mjs', `explain ${v}\n`],
  ['kanon/not-listed/SKILL.md', 'not listed\n'],
  ['factory/event-model/scripts/check.py', `check ${v}\n`],
  ['factory/not-listed/SKILL.md', 'not listed\n'],
  ...FACTORY_TASKS.map((name) => [`scheduled-tasks/${name}/SKILL.md`, `${name} prompt ${v}\n`]),
  ['scheduled-tasks/not-listed/SKILL.md', 'not listed\n'],
  ...PROFILE_FILES.map((path) => [path, repoProfile(path)]),
  ['README.md', `readme ${v}\n`],
];

// A bare repo, a seed clone to push from, and a clone as the install's --source. Targets and
// FACTORY_HOME are temp dirs, so nothing here touches the real home.
function fixture() {
  const root = mkdtempSync(join(TMP, 'f-'));
  const bare = join(root, 'origin.git');
  const seed = join(root, 'seed');
  const source = join(root, 'source');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  // A push otherwise starts a detached `git maintenance run --auto` in origin.git. Its repack deletes loose
  // objects while the next local clone hard-links them (#254, #322).
  git(bare, 'config', 'receive.autogc', 'false');
  // No background `git maintenance` in the clones: it could write into the fixture while `after` deletes it.
  git(root, 'clone', '-q', '-c', 'maintenance.auto=false', bare, seed);
  git(seed, 'checkout', '-q', '-b', 'main');
  const sha1 = commit(seed, baseFiles('v1'), 'v1');
  git(seed, 'push', '-q', 'origin', 'main');
  git(root, 'clone', '-q', '-c', 'maintenance.auto=false', bare, source);
  const agentsDir = join(root, 'agents');
  const skillsDir = join(root, 'skills');
  const tasksDir = join(root, 'tasks');
  const home = join(root, 'home');
  const claudeAgentsDir = join(root, 'claude-agents'); // not created, so an install has to create it
  const projects = join(root, 'projects');
  for (const dir of [agentsDir, skillsDir, home]) mkdirSync(dir);
  for (const name of FACTORY_TASKS) mkdirSync(join(tasksDir, name), { recursive: true });
  const runScript = (script, ...args) => {
    const r = spawnSync('node', [script, ...args], {
      encoding: 'utf8',
      env: { ...process.env, FACTORY_HOME: home, FACTORY_AGENTS_DIR: agentsDir, FACTORY_SKILLS_DIR: skillsDir, FACTORY_TASKS_DIR: tasksDir, FACTORY_CLAUDE_AGENTS_DIR: claudeAgentsDir, FACTORY_CLAUDE_PROJECTS: projects },
    });
    let out;
    try {
      out = JSON.parse(r.stdout);
    } catch {
      out = undefined;
    }
    return { code: r.status, out, stderr: r.stderr };
  };
  const run = (...args) => runScript(SCRIPT, ...args);
  const sessionDir = join(home, 'session', '.claude');
  return { root, bare, seed, source, projects, agentsDir, skillsDir, tasksDir, claudeAgentsDir, home, sessionDir, sha1, run, runScript };
}

const read = (...p) => readFileSync(join(...p), 'utf8');

// Every file under a dir, as sorted relative paths.
function listFiles(dir, prefix = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]))
    .sort();
}

function writeLock(home, name, claimedAt) {
  const dir = join(home, 'locks', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo: 'o/r', issue: 1, action: 'plan', run_id: 'r', claimed_at: new Date(claimedAt).toISOString() }));
  return dir;
}

function rawLock(home, name, content, mtimeMs) {
  const dir = join(home, 'locks', name);
  mkdirSync(dir, { recursive: true });
  if (content !== undefined) writeFileSync(join(dir, 'claim.json'), content);
  utimesSync(dir, new Date(mtimeMs), new Date(mtimeMs));
  return dir;
}

// `agents` is what the agents dir may hold: a refused install leaves only its refusal file.
const nothingWritten = (f, agents = []) => {
  assert.deepEqual(listFiles(f.agentsDir), agents);
  assert.deepEqual(listFiles(f.skillsDir), []);
  assert.deepEqual(listFiles(f.tasksDir), []);
  assert.deepEqual(listFiles(f.claudeAgentsDir), []);
  assert.deepEqual(readdirSync(f.tasksDir).sort(), [...FACTORY_TASKS].sort());
  assert.ok(!existsSync(join(f.home, 'session')));
};

test('installs playbooks, the factory skills, the Kanon skills and standards-discovery from the ref and records the sha', () => {
  const f = fixture();
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.equal(out.status, 'installed');
  assert.equal(out.sha, f.sha1);
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v1\n');
  assert.equal(read(f.agentsDir, 'playbooks/scripts/pick-up.mjs'), 'pick-up v1\n');
  for (const name of [...FACTORY_SKILLS, ...KANON_SKILLS]) assert.equal(read(f.skillsDir, name, 'SKILL.md'), `${name} v1\n`);
  assert.equal(read(f.skillsDir, 'standards-discovery/scripts/check-policy.py'), 'check-policy v1\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/kanon/catalog/families.json'), 'families v1\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/kanon/php-kanon/references/php-core.md'), 'php-core v1\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/kanon/symfony-kanon/references/symfony-di.md'), 'symfony v1\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/kanon/core-kanon/references/core.md'), 'core v1\n');
  assert.equal(read(f.skillsDir, 'event-model/scripts/check.py'), 'check v1\n');
  assert.equal(read(f.agentsDir, 'playbooks/.installed-sha'), `${f.sha1}\n`);
  assert.ok(statSync(join(f.agentsDir, 'playbooks/scripts/run.sh')).mode & 0o100, 'executable bit kept');
  assert.equal(statSync(join(f.agentsDir, 'playbooks/factory.md')).mode & 0o111, 0);
  assert.ok(out.changed.includes(join(f.agentsDir, 'playbooks/factory.md')));
  assert.ok(out.changed.includes(join(f.agentsDir, 'playbooks/.installed-sha')));
  assert.equal(
    out.changed.length,
    listFiles(f.agentsDir).length + listFiles(f.skillsDir).length + listFiles(f.tasksDir).length + listFiles(f.sessionDir).length
      + listFiles(f.claudeAgentsDir).length,
  );
});

test('a Kanon skill reference file installs to its skill folder and to the standards-discovery snapshot', () => {
  assert.deepEqual([...KANON_SKILLS].sort(), ['core-kanon', 'go-kanon', 'kanon-codebase-audit', 'kanon-drift', 'kanon-explain', 'kanon-pr-audit', 'laravel-kanon', 'laravel-kanon-audit', 'laravel-octane-swoole-kanon', 'mysql-kanon', 'nestjs-kanon', 'nextjs-kanon', 'nextjs-kanon-audit', 'node-kanon', 'node-kanon-audit', 'nuxt-kanon', 'php-kanon', 'postgresql-kanon', 'standards-discovery', 'symfony-kanon', 'typescript-kanon', 'vue-kanon', 'vue-kanon-audit']);
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  const readOrNull = (...p) => (existsSync(join(...p)) ? read(...p) : null);
  assert.deepEqual(
    [
      readOrNull(f.skillsDir, 'php-kanon/references/php-core.md'),
      readOrNull(f.skillsDir, 'standards-discovery/kanon/php-kanon/references/php-core.md'),
    ],
    ['php-core v1\n', 'php-core v1\n'],
  );
  assert.deepEqual(
    [
      readOrNull(f.skillsDir, 'symfony-kanon/references/symfony-di.md'),
      readOrNull(f.skillsDir, 'standards-discovery/kanon/symfony-kanon/references/symfony-di.md'),
    ],
    ['symfony v1\n', 'symfony v1\n'],
  );
  assert.deepEqual(
    [
      readOrNull(f.skillsDir, 'core-kanon/SKILL.md'),
      readOrNull(f.skillsDir, 'core-kanon/references/core.md'),
      readOrNull(f.skillsDir, 'standards-discovery/kanon/core-kanon/references/core.md'),
    ],
    ['core-kanon v1\n', 'core v1\n', 'core v1\n'],
  );
  assert.equal(readOrNull(f.skillsDir, 'php-kanon/SKILL.md'), 'php-kanon v1\n');
  assert.equal(readOrNull(f.skillsDir, 'laravel-kanon-audit/SKILL.md'), 'laravel-kanon-audit v1\n');
  assert.equal(readOrNull(f.skillsDir, 'nextjs-kanon/SKILL.md'), 'nextjs-kanon v1\n');
  assert.equal(readOrNull(f.skillsDir, 'nextjs-kanon/references/nextjs.md'), 'nextjs v1\n');
  assert.deepEqual(
    [
      readOrNull(f.skillsDir, 'standards-discovery/kanon/nextjs-kanon/references/nextjs.md'),
      readOrNull(f.skillsDir, 'nextjs-kanon/references/add-ons/axios.md'),
      readOrNull(f.skillsDir, 'standards-discovery/kanon/nextjs-kanon/references/add-ons/axios.md'),
      readOrNull(f.skillsDir, 'nextjs-kanon/references/overlays/cloudflare.md'),
      readOrNull(f.skillsDir, 'standards-discovery/kanon/nextjs-kanon/references/overlays/cloudflare.md'),
    ],
    ['nextjs v1\n', 'axios v1\n', 'axios v1\n', 'cloudflare v1\n', 'cloudflare v1\n'],
  );
  assert.equal(readOrNull(f.skillsDir, 'nextjs-kanon-audit/SKILL.md'), 'nextjs-kanon-audit v1\n');
  assert.equal(readOrNull(f.skillsDir, 'kanon-drift/SKILL.md'), 'kanon-drift v1\n');
  assert.equal(readOrNull(f.skillsDir, 'kanon-drift/scripts/drift.mjs'), 'drift v1\n');
  assert.equal(readOrNull(f.skillsDir, 'kanon-explain/SKILL.md'), 'kanon-explain v1\n');
  assert.equal(readOrNull(f.skillsDir, 'kanon-explain/scripts/explain.mjs'), 'explain v1\n');
});

test('a dirty working tree in the source is not installed', () => {
  const f = fixture();
  put(f.source, 'playbooks/factory.md', 'dirty edit\n');
  put(f.source, 'playbooks/untracked.md', 'untracked\n');
  put(f.source, 'factory/bootstrap/SKILL.md', 'dirty skill\n');
  const { code } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v1\n');
  assert.equal(read(f.skillsDir, 'bootstrap/SKILL.md'), 'bootstrap v1\n');
  assert.ok(!existsSync(join(f.agentsDir, 'playbooks/untracked.md')));
});

test('files from the commit, not the checked-out files, when HEAD is behind the ref', () => {
  const f = fixture();
  const sha2 = commit(f.seed, [['playbooks/factory.md', 'playbook v2\n']], 'v2');
  git(f.seed, 'push', '-q', 'origin', 'main');
  git(f.source, 'fetch', '-q', 'origin');
  const { code, out } = f.run('--source', f.source, '--ref', 'origin/main');
  assert.equal(code, 0);
  assert.equal(out.sha, sha2);
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v2\n');
  assert.equal(read(f.source, 'playbooks/factory.md'), 'playbook v1\n');
});

test('without --ref it fetches and installs origin/main', () => {
  const f = fixture();
  const sha2 = commit(f.seed, [['playbooks/factory.md', 'playbook v2\n'], ['factory/brief-writer/SKILL.md', 'new brief-writer\n']], 'v2');
  git(f.seed, 'push', '-q', 'origin', 'main');
  assert.notEqual(git(f.source, 'rev-parse', 'origin/main'), sha2, 'the clone has not seen v2 yet');
  const { code, out } = f.run('--source', f.source);
  assert.equal(code, 0);
  assert.equal(out.sha, sha2);
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v2\n');
  assert.equal(read(f.skillsDir, 'brief-writer/SKILL.md'), 'new brief-writer\n');
  assert.equal(read(f.agentsDir, 'playbooks/.installed-sha'), `${sha2}\n`);
});

test('a second run with nothing new changes no file and no mtime', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  const old = new Date('2020-01-01T00:00:00Z');
  const files = [
    ...listFiles(f.agentsDir).map((p) => join(f.agentsDir, p)),
    ...listFiles(f.skillsDir).map((p) => join(f.skillsDir, p)),
    ...listFiles(f.tasksDir).map((p) => join(f.tasksDir, p)),
    ...listFiles(f.sessionDir).map((p) => join(f.sessionDir, p)),
    ...listFiles(f.claudeAgentsDir).map((p) => join(f.claudeAgentsDir, p)),
  ];
  for (const file of files) utimesSync(file, old, old);
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.equal(out.status, 'installed');
  assert.deepEqual(out.changed, []);
  for (const file of files) assert.equal(statSync(file).mtimeMs, old.getTime(), file);
});

test('a changed file and a changed mode are rewritten, the rest is left alone', () => {
  const f = fixture();
  f.run('--source', f.source, '--ref', 'HEAD');
  const old = new Date('2020-01-01T00:00:00Z');
  const untouched = join(f.agentsDir, 'playbooks/scripts/pick-up.mjs');
  utimesSync(untouched, old, old);
  writeFileSync(join(f.agentsDir, 'playbooks/factory.md'), 'hand edit\n');
  chmodSync(join(f.agentsDir, 'playbooks/scripts/run.sh'), 0o644);
  const { out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.deepEqual(out.changed.sort(), [join(f.agentsDir, 'playbooks/factory.md'), join(f.agentsDir, 'playbooks/scripts/run.sh')]);
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v1\n');
  assert.ok(statSync(join(f.agentsDir, 'playbooks/scripts/run.sh')).mode & 0o100);
  assert.equal(statSync(untouched).mtimeMs, old.getTime());
});

test('a file the repo lacks survives, and no temp file is left behind', () => {
  const f = fixture();
  put(f.agentsDir, 'playbooks/extra.md', 'mine\n');
  put(f.agentsDir, 'other.txt', 'mine\n');
  put(f.skillsDir, 'bootstrap/local.txt', 'mine\n');
  put(f.skillsDir, 'unrelated/SKILL.md', 'mine\n');
  commit(f.seed, [['playbooks/gone.md', 'x\n']], 'add gone');
  git(f.seed, 'push', '-q', 'origin', 'main');
  assert.equal(f.run('--source', f.source).code, 0);
  git(f.seed, 'rm', '-q', 'playbooks/gone.md');
  git(f.seed, 'commit', '-q', '-m', 'remove gone');
  git(f.seed, 'push', '-q', 'origin', 'main');
  assert.equal(f.run('--source', f.source).code, 0);
  assert.equal(read(f.agentsDir, 'playbooks/extra.md'), 'mine\n');
  assert.equal(read(f.agentsDir, 'other.txt'), 'mine\n');
  assert.equal(read(f.skillsDir, 'bootstrap/local.txt'), 'mine\n');
  assert.equal(read(f.skillsDir, 'unrelated/SKILL.md'), 'mine\n');
  assert.equal(read(f.agentsDir, 'playbooks/gone.md'), 'x\n', 'a file removed from the repo stays installed');
  assert.deepEqual([...listFiles(f.agentsDir), ...listFiles(f.skillsDir)].filter((p) => p.endsWith('.tmp')), []);
});

const REFUSED = 'playbooks/.install-refused';
const refusedJson = (f) => JSON.parse(read(f.agentsDir, REFUSED));

test('a live lock refuses with exit 3, names the folder and writes only .install-refused', () => {
  const f = fixture();
  const dir = writeLock(f.home, 'o-r-1', Date.now() - 1 * H);
  const { code, out, stderr } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 3);
  assert.deepEqual(out, { status: 'refused', locks: [dir], refusalFile: join(f.agentsDir, REFUSED) });
  assert.ok(stderr.includes(dir), stderr);
  assert.ok(read(f.agentsDir, REFUSED).endsWith('}\n'));
  assert.deepEqual(refusedJson(f), { wanted: git(f.source, 'rev-parse', 'HEAD'), source: f.source, ref: 'HEAD', fetched: false, locks: [dir] });
  nothingWritten(f, [REFUSED]);
});

test('a refusal without --ref records origin/main as the checkout has it, without fetching', () => {
  const f = fixture();
  const dir = writeLock(f.home, 'o-r-1', Date.now());
  commit(f.seed, [['playbooks/factory.md', 'playbook v2\n']], 'v2');
  git(f.seed, 'push', '-q', 'origin', 'main');
  const { code } = f.run('--source', f.source);
  assert.equal(code, 3);
  assert.deepEqual(refusedJson(f), { wanted: f.sha1, source: f.source, ref: 'origin/main', fetched: false, locks: [dir] });
});

test('a refusal whose ref does not resolve still refuses and records wanted: null', () => {
  const f = fixture();
  const dir = writeLock(f.home, 'o-r-1', Date.now());
  const { code } = f.run('--source', f.source, '--ref', 'no-such-ref');
  assert.equal(code, 3);
  assert.deepEqual(refusedJson(f), { wanted: null, source: f.source, ref: 'no-such-ref', fetched: false, locks: [dir] });
});

test('a refusal creates a missing playbooks folder', () => {
  const f = fixture();
  assert.ok(!existsSync(join(f.agentsDir, 'playbooks')));
  writeLock(f.home, 'o-r-1', Date.now());
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 3);
  assert.ok(existsSync(join(f.agentsDir, REFUSED)));
});

test('the next successful install deletes .install-refused and lists it under removed', () => {
  const f = fixture();
  const lock = writeLock(f.home, 'o-r-1', Date.now());
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 3);
  rmSync(lock, { recursive: true });
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.ok(!existsSync(join(f.agentsDir, REFUSED)));
  assert.deepEqual(out.removed, [join(f.agentsDir, REFUSED)]);
  assert.equal(read(f.agentsDir, 'playbooks/.installed-sha'), `${f.sha1}\n`);
});

test('.install-refused is not written through a symlinked playbooks folder', () => {
  const f = fixture();
  const elsewhere = join(f.root, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(f.agentsDir, 'playbooks'));
  writeLock(f.home, 'o-r-1', Date.now());
  const { code, stderr } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 1);
  assert.match(stderr, /symlink/);
  assert.deepEqual(listFiles(elsewhere), []);
});

test('a full install writes the sha into the two Kanon audit skill folders', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  for (const name of ['kanon-pr-audit', 'kanon-codebase-audit']) assert.equal(read(f.skillsDir, name, '.installed-sha'), `${f.sha1}\n`);
});

test('--kanon-only installs the Kanon skills past a running lock and leaves everything else alone', () => {
  const f = fixture();
  const lock = writeLock(f.home, 'o-r-1', Date.now());
  put(f.agentsDir, 'playbooks/.installed-sha', 'old-sha\n');
  put(f.agentsDir, REFUSED, '{"wanted":"x"}\n');
  const sha2 = commit(f.seed, [['playbooks/factory.md', 'playbook v2\n'], ['kanon/php-kanon/SKILL.md', 'php-kanon v2\n'], ['kanon/catalog/families.json', 'families v2\n'], ['factory/bootstrap/SKILL.md', 'bootstrap v2\n']], 'v2');
  git(f.seed, 'push', '-q', 'origin', 'main');
  seedLaravelRefs(f);
  const { code, out } = f.run('--source', f.source, '--kanon-only');
  assert.equal(code, 0);
  assert.equal(out.status, 'installed');
  assert.equal(out.kanonOnly, true);
  assert.equal(out.sha, sha2);
  assert.deepEqual(out.skipped, []);
  assert.ok(existsSync(lock));
  assert.equal(read(f.skillsDir, 'php-kanon/SKILL.md'), 'php-kanon v2\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/kanon/catalog/families.json'), 'families v2\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/scripts/check-policy.py'), 'check-policy v1\n');
  for (const name of ['kanon-pr-audit', 'kanon-codebase-audit']) assert.equal(read(f.skillsDir, name, '.installed-sha'), `${sha2}\n`);
  assert.ok(!existsSync(join(f.skillsDir, 'laravel-kanon/references/php-core.md')), 'moved file still removed');
  assert.deepEqual(readdirSync(f.skillsDir).sort(), [...KANON_SKILLS].sort());
  assert.ok(out.changed.every((p) => p.startsWith(f.skillsDir)), 'only skills-dir files');
  assert.deepEqual(listFiles(f.agentsDir), ['playbooks/.install-refused', 'playbooks/.installed-sha']);
  assert.equal(read(f.agentsDir, 'playbooks/.installed-sha'), 'old-sha\n');
  assert.equal(read(f.agentsDir, REFUSED), '{"wanted":"x"}\n');
  assert.deepEqual(listFiles(f.tasksDir), []);
  assert.ok(!existsSync(join(f.home, 'session')));
  assert.ok(!existsSync(f.claudeAgentsDir));
});

test('--kanon-only with --ref does not fetch', () => {
  const f = fixture();
  commit(f.seed, [['kanon/php-kanon/SKILL.md', 'php-kanon v2\n']], 'v2');
  git(f.seed, 'push', '-q', 'origin', 'main');
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD', '--kanon-only');
  assert.equal(code, 0);
  assert.equal(out.sha, f.sha1);
  assert.equal(read(f.skillsDir, 'php-kanon/SKILL.md'), 'php-kanon v1\n');
});

test('parseArgs accepts --kanon-only and does not swallow the next flag', () => {
  assert.deepEqual(parseArgs(['--kanon-only', '--source', '/x', '--ref', 'HEAD']), { kanonOnly: true, source: resolve('/x'), ref: 'HEAD' });
  assert.deepEqual(parseArgs(['--source', '/x', '--kanon-only']), { source: resolve('/x'), kanonOnly: true });
  assert.throws(() => parseArgs(['--source', '/x', '--kanon-only', 'value']), /unknown flag: value/);
});

test('a live lock refuses before it fetches', () => {
  const f = fixture();
  writeLock(f.home, 'o-r-1', Date.now());
  commit(f.seed, [['playbooks/factory.md', 'playbook v2\n']], 'v2');
  git(f.seed, 'push', '-q', 'origin', 'main');
  const before = git(f.source, 'rev-parse', 'origin/main');
  assert.equal(f.run('--source', f.source).code, 3);
  assert.equal(git(f.source, 'rev-parse', 'origin/main'), before);
});

test('only stale locks, readable or not, do not block the install', () => {
  const f = fixture();
  writeLock(f.home, 'o-r-1', Date.now() - 5 * H);
  rawLock(f.home, 'o-r-2', undefined, Date.now() - 5 * H);
  rawLock(f.home, 'o-r-3', '{not json', Date.now() - 5 * H);
  writeFileSync(join(f.home, 'locks', '.DS_Store'), 'junk');
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.equal(out.status, 'installed');
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v1\n');
});

// A session transcript under <projects>/<cwd>/ that holds the run id and ends at the usage limit.
function limitTranscript(projects, runId, resetsAtMs) {
  const dir = join(projects, '-work-repo');
  mkdirSync(dir, { recursive: true });
  const limit = {
    type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached',
    apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: Math.floor(resetsAtMs / 1000), rateLimitType: 'five_hour' } },
    message: { content: [{ type: 'text', text: 'limit' }] },
  };
  writeFileSync(join(dir, 'session.jsonl'), `${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 2 * H).toISOString(), message: `RUN_ID ${runId}` })}\n${JSON.stringify(limit)}\n`);
}

test('a paused or resumable lock does not block the install, a running one does', () => {
  const f = fixture();
  const lock = writeLock(f.home, 'o-r-1', Date.now() - 1 * H); // run_id 'r'
  limitTranscript(f.projects, 'r', Date.now() + 2 * H);
  let r = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(r.code, 0, 'paused');
  limitTranscript(f.projects, 'r', Date.now() - 5 * 60 * 1000);
  r = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(r.code, 0, 'resumable');
  writeFileSync(join(f.projects, '-work-repo', 'session.jsonl'), '{"type":"user","message":"r"}\n');
  r = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(r.code, 3, 'no limit record: running');
  assert.deepEqual(r.out.locks, [lock]);
});

test('a young lock folder with no claim.json refuses', () => {
  const f = fixture();
  const dir = rawLock(f.home, 'o-r-4', undefined, Date.now() - 1 * H);
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 3);
  assert.deepEqual(out.locks, [dir]);
  nothingWritten(f, [REFUSED]);
});

test('one live lock among stale ones refuses and names only the live one', () => {
  const f = fixture();
  writeLock(f.home, 'o-r-1', Date.now() - 5 * H);
  const live = writeLock(f.home, 'o-r-2', Date.now());
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 3);
  assert.deepEqual(out.locks, [live]);
});

test('a folder under factory/, kanon/ or scheduled-tasks/ that is not in the list is not installed', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  assert.ok(!existsSync(join(f.skillsDir, 'not-listed')));
  assert.ok(!existsSync(join(f.agentsDir, 'README.md')));
  assert.deepEqual(readdirSync(f.skillsDir).sort(), [...FACTORY_SKILLS, ...KANON_SKILLS].sort());
  assert.deepEqual(readdirSync(f.tasksDir).sort(), [...FACTORY_TASKS].sort());
});

test('a bad ref exits 1 and writes nothing', () => {
  const f = fixture();
  const { code, stderr } = f.run('--source', f.source, '--ref', 'no-such-ref');
  assert.equal(code, 1);
  assert.match(stderr, /install failed/);
  nothingWritten(f);
});

test('a source that is not a checkout exits 1 and writes nothing', () => {
  const f = fixture();
  const { code } = f.run('--source', join(f.root, 'missing'), '--ref', 'HEAD');
  assert.equal(code, 1);
  nothingWritten(f);
});

test('a skill folder that is a symlink exits 1 and the link target is untouched', () => {
  const f = fixture();
  const elsewhere = join(f.root, 'elsewhere');
  put(elsewhere, 'SKILL.md', 'checkout copy\n');
  symlinkSync(elsewhere, join(f.skillsDir, 'bootstrap'));
  const { code, stderr } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 1);
  assert.match(stderr, /symlink/);
  assert.equal(read(elsewhere, 'SKILL.md'), 'checkout copy\n');
  assert.deepEqual(listFiles(f.agentsDir), []);
});

test('usage errors exit 2 and write nothing', () => {
  const f = fixture();
  for (const args of [[], ['--ref', 'HEAD'], ['--source'], ['--source', f.source, '--ref', '--upload-pack=x'], ['--source', f.source, '--nope']]) {
    const { code, stderr } = f.run(...args);
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /usage error/);
  }
  nothingWritten(f);
});

// install() with a git dep that wraps the real one, for failures the CLI cannot be made to hit.
function depsWith(f, wrap) {
  const real = makeDeps({ FACTORY_TASKS_DIR: f.tasksDir, FACTORY_CLAUDE_AGENTS_DIR: f.claudeAgentsDir }).git;
  return {
    stateDir: f.home,
    agentsDir: f.agentsDir,
    skillsDir: f.skillsDir,
    tasksDir: f.tasksDir,
    claudeAgentsDir: f.claudeAgentsDir,
    git: (args) => wrap(args, real),
    now: () => Date.now(),
  };
}

test('a git failure while reading a blob writes nothing', () => {
  const f = fixture();
  let reads = 0;
  const d = depsWith(f, (args, real) => {
    if (args[2] === 'cat-file' && ++reads === 5) throw new Error('git cat-file failed');
    return real(args);
  });
  assert.throws(() => install(d, { source: f.source, ref: 'HEAD' }), /git cat-file failed/);
  assert.equal(reads, 5);
  nothingWritten(f);
});

test('the installed install.mjs is written last, just before the sha file', () => {
  const f = fixture();
  const { out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.deepEqual(out.changed.slice(-2), [
    join(f.agentsDir, 'playbooks/scripts/install.mjs'),
    join(f.agentsDir, 'playbooks/.installed-sha'),
  ]);
});

test('running the script through a symlinked folder still installs', () => {
  const f = fixture();
  const link = join(f.root, 'linked-scripts');
  symlinkSync(dirname(SCRIPT), link);
  const { code, out } = f.runScript(join(link, 'install.mjs'), '--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.equal(out.status, 'installed');
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v1\n');
});

test('a folder below a target root that is a symlink out exits 1 and writes nothing', () => {
  const f = fixture();
  const outside = join(f.root, 'outside');
  mkdirSync(outside);
  mkdirSync(join(f.agentsDir, 'playbooks'));
  symlinkSync(outside, join(f.agentsDir, 'playbooks/scripts'));
  const { code, stderr } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 1);
  assert.match(stderr, /symlink/);
  assert.deepEqual(listFiles(outside), []);
  assert.deepEqual(listFiles(f.agentsDir), ['playbooks/scripts'], 'only the pre-made link');
  assert.deepEqual(listFiles(f.skillsDir), []);
});

test('a lock that appears during the fetch refuses and writes only .install-refused, with fetched: true', () => {
  const f = fixture();
  const d = depsWith(f, (args, real) => {
    const out = real(args);
    if (args[2] === 'fetch') writeLock(f.home, 'o-r-1', Date.now());
    return out;
  });
  const result = install(d, { source: f.source });
  assert.equal(result.status, 'refused');
  assert.deepEqual(result.locks, [join(f.home, 'locks', 'o-r-1')]);
  assert.deepEqual(refusedJson(f), { wanted: git(f.source, 'rev-parse', 'origin/main'), source: f.source, ref: 'origin/main', fetched: true, locks: result.locks });
  nothingWritten(f, [REFUSED]);
});

const prompt = (f, name) => join(f.tasksDir, name, 'SKILL.md');
const repoPrompt = (name) => readFileSync(join(REPO, 'scheduled-tasks', name, 'SKILL.md'));
const LANE_TASKS = FACTORY_TASKS.filter((name) => name !== 'factory-sweep');

test('installs each task prompt byte for byte into its existing task folder', () => {
  const f = fixture();
  commit(f.seed, FACTORY_TASKS.map((name) => [`scheduled-tasks/${name}/SKILL.md`, repoPrompt(name)]), 'real prompts');
  git(f.seed, 'push', '-q', 'origin', 'main');
  const { code, out } = f.run('--source', f.source);
  assert.equal(code, 0);
  assert.deepEqual(out.skipped, []);
  for (const name of FACTORY_TASKS) {
    assert.ok(readFileSync(prompt(f, name)).equals(repoPrompt(name)), name);
    assert.ok(out.changed.includes(prompt(f, name)), name);
  }
});

test('a rerun leaves the installed prompts and their mtimes alone', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  const old = new Date('2020-01-01T00:00:00Z');
  for (const name of FACTORY_TASKS) utimesSync(prompt(f, name), old, old);
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual(out.changed, []);
  for (const name of FACTORY_TASKS) assert.equal(statSync(prompt(f, name)).mtimeMs, old.getTime(), name);
});

test('a live lock refuses and leaves the installed prompts as they were', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  commit(f.seed, FACTORY_TASKS.map((name) => [`scheduled-tasks/${name}/SKILL.md`, `${name} prompt v2\n`]), 'v2 prompts');
  git(f.seed, 'push', '-q', 'origin', 'main');
  writeLock(f.home, 'o-r-1', Date.now());
  assert.equal(f.run('--source', f.source).code, 3);
  for (const name of FACTORY_TASKS) assert.equal(read(prompt(f, name)), `${name} prompt v1\n`);
});

test('a missing task folder is not created and is listed under skipped', () => {
  const f = fixture();
  const [missing, ...present] = FACTORY_TASKS;
  rmSync(join(f.tasksDir, missing), { recursive: true });
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual(out.skipped, [join(f.tasksDir, missing)]);
  assert.ok(!existsSync(join(f.tasksDir, missing)));
  for (const name of present) assert.equal(read(prompt(f, name)), `${name} prompt v1\n`);
  assert.equal(read(f.agentsDir, 'playbooks/factory.md'), 'playbook v1\n');
});

test('each repo prompt has the frontmatter Desktop reads and no home path', () => {
  for (const name of FACTORY_TASKS) {
    const text = repoPrompt(name).toString('utf8');
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(front, `${name}: no frontmatter`);
    assert.match(front[1], new RegExp(`^name: ${name}$`, 'm'), name);
    assert.match(front[1], /^description: \S/m, name);
    assert.ok(!text.includes('/Users/'), `${name}: has a /Users/ path`);
  }
});

test('each repo prompt runs the install before it claims', () => {
  for (const name of LANE_TASKS) {
    const text = repoPrompt(name).toString('utf8');
    const installAt = text.indexOf('scripts/install.mjs');
    const claimAt = text.indexOf('scripts/pick-up.mjs claim');
    assert.ok(installAt !== -1 && claimAt !== -1, name);
    assert.ok(installAt < claimAt, `${name}: install comes after claim`);
  }
});

test('each repo prompt runs the policy check before it reads the project file', () => {
  for (const name of LANE_TASKS) {
    const text = repoPrompt(name).toString('utf8');
    const checkAt = text.indexOf('check-policy');
    const readAt = text.indexOf('show origin/main:.factory/playbook.md');
    assert.ok(checkAt !== -1 && readAt !== -1, name);
    assert.ok(checkAt < readAt, `${name}: the project file is read before the policy check`);
  }
});

test('the projects lane is installed, reads its repos from the local config and names no repo', () => {
  assert.ok(FACTORY_TASKS.includes('factory-pickup-projects'));
  const text = repoPrompt('factory-pickup-projects').toString('utf8');
  assert.ok(text.includes('~/.factory/projects-lane.json'));
  assert.ok(text.includes('--repo <owner/name>'));
  assert.ok(!/--repo [^<\s]/.test(text), 'a fixed --repo flag');
});

test('the sweep task is listed, installs into an existing folder and is skipped when its folder is missing', () => {
  assert.ok(FACTORY_TASKS.includes('factory-sweep'));
  const f = fixture();
  commit(f.seed, [['scheduled-tasks/factory-sweep/SKILL.md', repoPrompt('factory-sweep')]], 'real sweep prompt');
  git(f.seed, 'push', '-q', 'origin', 'main');
  const first = f.run('--source', f.source);
  assert.equal(first.code, 0);
  assert.ok(readFileSync(prompt(f, 'factory-sweep')).equals(repoPrompt('factory-sweep')));
  rmSync(join(f.tasksDir, 'factory-sweep'), { recursive: true });
  const second = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(second.code, 0);
  assert.ok(second.out.skipped.includes(join(f.tasksDir, 'factory-sweep')));
  assert.ok(!existsSync(join(f.tasksDir, 'factory-sweep')));
});

test('the sweep prompt runs pick-up sweep, claims nothing and installs nothing', () => {
  const text = repoPrompt('factory-sweep').toString('utf8');
  assert.ok(text.includes('scripts/pick-up.mjs sweep'));
  assert.ok(!text.includes('pick-up.mjs claim'));
  assert.ok(!text.includes('install.mjs'));
  assert.ok(!text.includes('armed ]'), 'the sweep must not depend on the arm file');
});

test('each lane prompt names the other three lanes', () => {
  const lanes = {
    'factory-pickup': ['codyssey-frontend', 'codyssey-skills', 'projects lane'],
    'factory-pickup-frontend': ['codysseydev/codyssey,', 'codyssey-skills', 'projects lane'],
    'factory-pickup-tools': ['codysseydev/codyssey,', 'codysseydev/codyssey-frontend', 'projects lane'],
    'factory-pickup-projects': ['codysseydev/codyssey,', 'codysseydev/codyssey-frontend', 'tool repos'],
  };
  for (const [name, mentions] of Object.entries(lanes)) {
    const text = repoPrompt(name).toString('utf8');
    assert.match(text, /Three other lanes watch/, name);
    for (const m of mentions) assert.ok(text.includes(m), `${name}: missing ${m}`);
  }
});

test('scheduled-tasks/ in the repo holds exactly the listed task folders', () => {
  const folders = readdirSync(join(REPO, 'scheduled-tasks'), { withFileTypes: true }).filter((e) => e.isDirectory());
  assert.deepEqual(folders.map((e) => e.name).sort(), [...FACTORY_TASKS].sort());
});

test('installs the session profile into FACTORY_HOME/session/.claude, creating the folder', () => {
  const f = fixture();
  assert.ok(!existsSync(join(f.home, 'session')));
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual(listFiles(f.sessionDir), ['agents/factory-shell.md', 'settings.json']);
  for (const path of PROFILE_FILES) {
    const dest = join(f.sessionDir, path.slice('factory/session/'.length));
    assert.ok(readFileSync(dest).equals(repoProfile(path)), path);
    assert.ok(out.changed.includes(dest), path);
  }
  assert.deepEqual(out.skipped, []);
  const installed = JSON.parse(readFileSync(join(f.sessionDir, 'settings.json'), 'utf8'));
  assert.ok(installed.permissions.deny.includes('AskUserQuestion'));
});

test('a rerun leaves the installed profile and its mtime alone', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  const old = new Date('2020-01-01T00:00:00Z');
  const files = listFiles(f.sessionDir).map((p) => join(f.sessionDir, p));
  for (const file of files) utimesSync(file, old, old);
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual(out.changed, []);
  for (const file of files) assert.equal(statSync(file).mtimeMs, old.getTime(), file);
});

const SHELL_SRC = 'factory/session/agents/factory-shell.md';

test('installs factory-shell.md into the user-scope agents folder, creating the folder, and nothing else', () => {
  const f = fixture();
  assert.ok(!existsSync(f.claudeAgentsDir));
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  const dest = join(f.claudeAgentsDir, 'factory-shell.md');
  assert.deepEqual(listFiles(f.claudeAgentsDir), ['factory-shell.md']);
  assert.ok(readFileSync(dest).equals(repoProfile(SHELL_SRC)));
  assert.ok(out.changed.includes(dest));
});

test('a rerun leaves the user-scope factory-shell.md and its mtime alone', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  const dest = join(f.claudeAgentsDir, 'factory-shell.md');
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(dest, old, old);
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual(out.changed, []);
  assert.equal(statSync(dest).mtimeMs, old.getTime());
});

test('a changed factory-shell.md source updates the profile copy and the user-scope copy', () => {
  const f = fixture();
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  commit(f.seed, [[SHELL_SRC, 'new shell body\n']], 'v2 shell');
  git(f.seed, 'push', '-q', 'origin', 'main');
  const { code, out } = f.run('--source', f.source);
  assert.equal(code, 0);
  const profileCopy = join(f.sessionDir, 'agents/factory-shell.md');
  const userCopy = join(f.claudeAgentsDir, 'factory-shell.md');
  assert.equal(read(profileCopy), 'new shell body\n');
  assert.equal(read(userCopy), 'new shell body\n');
  assert.ok(out.changed.includes(profileCopy));
  assert.ok(out.changed.includes(userCopy));
});

test('other files in the user-scope agents folder are left alone', () => {
  const f = fixture();
  const other = join(f.claudeAgentsDir, 'other.md');
  put(f.claudeAgentsDir, 'other.md', 'mine\n');
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(other, old, old);
  const { code } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.equal(read(other), 'mine\n');
  assert.equal(statSync(other).mtimeMs, old.getTime());
  assert.deepEqual(listFiles(f.claudeAgentsDir), ['factory-shell.md', 'other.md']);
});

test('a user-scope agents folder that is a symlink exits 1 and the link target is untouched', () => {
  const f = fixture();
  const elsewhere = join(f.root, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, f.claudeAgentsDir);
  const { code, stderr } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 1);
  assert.match(stderr, /symlink/);
  assert.deepEqual(listFiles(elsewhere), []);
});

test('the repo profile keeps pstack, allows report-stage and sentry, denies AskUserQuestion, and sets only enabledPlugins, allowedMcpServers, permissions and autoMemoryEnabled', () => {
  const settings = JSON.parse(repoProfile('factory/session/settings.json'));
  const off = Object.entries(settings.enabledPlugins).filter(([, on]) => on !== false);
  assert.deepEqual(off, [], 'enabledPlugins only turns plugins off');
  assert.ok(!Object.keys(settings.enabledPlugins).some((name) => name.startsWith('pstack@')), 'pstack stays enabled');
  const servers = settings.allowedMcpServers.map((s) => s.serverName);
  assert.ok(servers.includes('report-stage'));
  assert.ok(servers.includes('sentry'));
  const allowed = new Set(['enabledPlugins', 'allowedMcpServers', 'permissions', 'autoMemoryEnabled']);
  for (const key of Object.keys(settings)) assert.ok(allowed.has(key), `unexpected key: ${key}`);
  assert.notEqual(settings.enabledPlugins['security-guidance@claude-plugins-official'], false, 'security-guidance stays enabled');
  assert.deepEqual(Object.keys(settings.permissions), ['deny'], 'no allow rules, hooks or env beside deny');
  assert.deepEqual(settings.permissions.deny, ['AskUserQuestion']);
});

test('the repo factory-shell agent loads only Bash and omits CLAUDE.md', () => {
  const text = repoProfile('factory/session/agents/factory-shell.md').toString('utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(front, 'no frontmatter');
  assert.match(front[1], /^name: factory-shell$/m);
  assert.match(front[1], /^tools: Bash$/m);
  assert.match(front[1], /^omitClaudeMd: true$/m);
  assert.doesNotMatch(front[1], /^(hooks|permissionMode|mcpServers):/m);
});

const MOVED = ['laravel-kanon/references/php-core.md', 'laravel-kanon/references/reliability.md'];
const SPLIT = ['standards-discovery/kanon/catalog/symfony.json', 'standards-discovery/kanon/symfony-kanon/references/symfony.md', 'symfony-kanon/references/symfony.md'];
const SNAPSHOT_MOVED = ['standards-discovery/kanon/laravel-kanon/references/php-core.md', 'standards-discovery/kanon/laravel-kanon/references/reliability.md'];
const seedLaravelRefs = (f) => {
  for (const name of ['php-core.md', 'reliability.md', 'testing.md']) put(f.skillsDir, `laravel-kanon/references/${name}`, `old ${name}\n`);
};

test('MOVED_FILES names exactly the two files that moved to php-kanon, their snapshot copies and the three copies of the split Symfony family', () => {
  assert.deepEqual([...MOVED_FILES].sort(), [...MOVED, ...SNAPSHOT_MOVED, ...SPLIT].sort());
});

test('the install deletes the installed copies of the Symfony family that was split, and keeps departures.md', () => {
  const f = fixture();
  for (const p of [...SPLIT, 'symfony-kanon/references/departures.md']) put(f.skillsDir, p, 'old\n');
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual([...out.removed].sort(), SPLIT.map((p) => join(f.skillsDir, p)));
  for (const p of SPLIT) assert.ok(!existsSync(join(f.skillsDir, p)), `${p} removed`);
  assert.equal(read(f.skillsDir, 'symfony-kanon/references/departures.md'), 'old\n');
  assert.equal(read(f.skillsDir, 'symfony-kanon/references/symfony-di.md'), 'symfony v1\n');
});

test('the install deletes the two moved files from laravel-kanon, keeps the rest, and a second run removes nothing', () => {
  const f = fixture();
  seedLaravelRefs(f);
  const first = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(first.code, 0);
  assert.deepEqual([...first.out.removed].sort(), MOVED.map((p) => join(f.skillsDir, p)));
  for (const p of MOVED) assert.ok(!existsSync(join(f.skillsDir, p)), `${p} removed`);
  assert.equal(read(f.skillsDir, 'laravel-kanon/references/testing.md'), 'old testing.md\n');
  assert.equal(read(f.skillsDir, 'php-kanon/references/php-core.md'), 'php-core v1\n');
  const second = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(second.code, 0);
  assert.deepEqual(second.out.removed, []);
  assert.deepEqual(second.out.changed, []);
});

test('the install deletes the two moved files from the standards-discovery snapshot and keeps the rest', () => {
  const f = fixture();
  const kept = 'standards-discovery/kanon/laravel-kanon/references/testing.md';
  for (const p of [...SNAPSHOT_MOVED, kept]) put(f.skillsDir, p, 'old\n');
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual([...out.removed].sort(), SNAPSHOT_MOVED.map((p) => join(f.skillsDir, p)));
  for (const p of SNAPSHOT_MOVED) assert.ok(!existsSync(join(f.skillsDir, p)), `${p} removed`);
  assert.equal(read(f.skillsDir, kept), 'old\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/kanon/php-kanon/references/php-core.md'), 'php-core v1\n');
});

test('a symlinked laravel-kanon folder is refused and the link target keeps its files', () => {
  const f = fixture();
  const elsewhere = join(f.root, 'elsewhere');
  put(elsewhere, 'references/php-core.md', 'precious\n');
  symlinkSync(elsewhere, join(f.skillsDir, 'laravel-kanon'));
  const { code, stderr } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 1);
  assert.match(stderr, /symlink/);
  assert.equal(read(elsewhere, 'references/php-core.md'), 'precious\n');
});

test('a symlinked laravel-kanon/references folder is not deleted through', () => {
  const f = fixture();
  const elsewhere = join(f.root, 'elsewhere');
  put(elsewhere, 'php-core.md', 'precious\n');
  put(elsewhere, 'reliability.md', 'precious\n');
  mkdirSync(join(f.skillsDir, 'laravel-kanon'));
  symlinkSync(elsewhere, join(f.skillsDir, 'laravel-kanon/references'));
  const { code, out } = f.run('--source', f.source, '--ref', 'HEAD');
  assert.equal(code, 0);
  assert.deepEqual(out.removed, []);
  assert.equal(read(elsewhere, 'php-core.md'), 'precious\n');
  assert.equal(read(elsewhere, 'reliability.md'), 'precious\n');
});

// ---------- --project ----------

const SETS_FILE = join(dirname(SCRIPT), 'stack-sets.json');
const LARAVEL_SET = ['core-kanon', 'kanon-pr-audit', 'laravel-kanon', 'php-kanon'];
const SYMFONY_SET = ['core-kanon', 'kanon-pr-audit', 'php-kanon', 'symfony-kanon'];
const NEXTJS_SET = ['core-kanon', 'kanon-pr-audit', 'nextjs-kanon', 'nextjs-kanon-audit'];
const VUE_SET = ['core-kanon', 'kanon-pr-audit', 'typescript-kanon', 'vue-kanon'];
const GO_SET = ['core-kanon', 'go-kanon', 'kanon-pr-audit'];
const GO_MOD = 'module example.com/app\n';
const LARAVEL_JSON = JSON.stringify({ require: { 'laravel/framework': '^12.0' } });
const NEXT_JSON = JSON.stringify({ dependencies: { next: '16.0.0' } });
const VUE_JSON = JSON.stringify({ dependencies: { vue: '^3.5.0' } });
const LEFT_OUT = [
  'kanon-pr-audit/scripts/findings.test.mjs',
  'kanon-pr-audit/scripts/fixtures/plain-php/composer.json',
  'kanon-pr-audit/scripts/fixtures/plain-php/src/Clock.php',
];

// The base fixture plus the files a project copy and the snapshot need, committed in the source checkout.
function projectFixture() {
  const f = fixture();
  commit(f.source, [
    ['kanon/laravel-kanon/references/laravel.md', 'laravel v1\n'],
    ['kanon/kanon-pr-audit/scripts/findings.mjs', 'findings v1\n'],
    ['kanon/php-kanon/references/tests', 'a file called tests\n'],
    ['kanon/standards-discovery/tests/test_x.py', 'test v1\n'],
    ['playbooks/scripts/stack-sets.json', readFileSync(SETS_FILE)],
    ...LEFT_OUT.map((path) => [`kanon/${path}`, 'left out\n']),
  ], 'project files');
  return f;
}

// A project dir with the given manifests. It sits under a tests/ folder, which must not count as one to leave out.
function projectDir(f, files = {}) {
  const dir = join(mkdtempSync(join(f.root, 'p-')), 'tests', 'app');
  mkdirSync(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) put(dir, path, content);
  return dir;
}

const runProject = (f, dir, ...args) => f.run('--source', f.source, '--ref', 'HEAD', '--project', dir, ...args);
const skillsOf = (dir) => join(dir, '.claude', 'skills');
const folders = (dir) => readdirSync(skillsOf(dir)).sort();

test('--project installs the set of the detected stack, and --stack overrides it', () => {
  const f = projectFixture();
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const { code, out, stderr } = runProject(f, dir);
  assert.equal(code, 0, stderr);
  assert.deepEqual(folders(dir), LARAVEL_SET);
  assert.equal(read(skillsOf(dir), 'laravel-kanon/SKILL.md'), 'laravel-kanon v1\n');
  assert.equal(read(skillsOf(dir), 'kanon-pr-audit/scripts/findings.mjs'), 'findings v1\n');
  assert.deepEqual(out, {
    status: 'installed', sha: git(f.source, 'rev-parse', 'HEAD'), project: dir, stack: 'laravel',
    changed: out.changed, skipped: [], removed: [],
  });
  assert.deepEqual([...out.changed].sort(), listFiles(skillsOf(dir)).map((p) => join(skillsOf(dir), p)));

  const other = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const symfony = runProject(f, other, '--stack', 'symfony');
  assert.equal(symfony.code, 0, symfony.stderr);
  assert.equal(symfony.out.stack, 'symfony');
  assert.deepEqual(folders(other), SYMFONY_SET);
});

test('--project detects symfony from composer.json and nextjs from any of the three dependency keys', () => {
  const f = projectFixture();
  const cases = [
    [{ 'composer.json': JSON.stringify({ require: { 'symfony/framework-bundle': '*' } }) }, SYMFONY_SET],
    [{ 'package.json': NEXT_JSON }, NEXTJS_SET],
    [{ 'package.json': JSON.stringify({ devDependencies: { next: '1' } }) }, NEXTJS_SET],
    [{ 'package.json': JSON.stringify({ optionalDependencies: { next: '1' } }), 'composer.json': '{}' }, NEXTJS_SET],
  ];
  for (const [files, set] of cases) {
    const dir = projectDir(f, files);
    const { code, stderr } = runProject(f, dir);
    assert.equal(code, 0, stderr);
    assert.deepEqual(folders(dir), set);
  }
});

test('--project detects go from a root go.mod', () => {
  const f = projectFixture();
  for (const files of [{ 'go.mod': GO_MOD }, { 'go.mod': GO_MOD, 'package.json': JSON.stringify({ devDependencies: { prettier: '^3' } }) }]) {
    const dir = projectDir(f, files);
    const { code, out, stderr } = runProject(f, dir);
    assert.equal(code, 0, stderr);
    assert.equal(out.stack, 'go');
    assert.deepEqual(folders(dir), GO_SET);
  }
  for (const path of ['tools/go.mod', 'services/api/go.mod']) {
    const dir = projectDir(f, { [path]: GO_MOD });
    const { code, stderr } = runProject(f, dir);
    assert.equal(code, 2, `${path}: ${stderr}`);
    assert.match(stderr, /no stack found/);
    assert.ok(!existsSync(join(dir, '.claude')), stderr);
  }
});

// Values of `vue` in package.json that count as Vue 3, and those that are Vue 2.
const VUE_RANGES = ['catalog:', 'catalog:vue3', 'latest', '*', 'workspace:*', 'npm:@vue/compat@^3.5.0', 'github:vuejs/core',
  'git+https://github.com/vuejs/core.git#v2.7.0', '>=2', '>= 2.7', '^2 || ^3', '2 - 3', '<3.5.0', '<=3', '20.0.0', ''];
const VUE_2_RANGES = ['2.7.16', '^2.7.0', '~2', '2', '2.x', 'v2.7.0', '=2.7.16', '2.7.0-beta.1', '^2.6 || ^2.7', '2.0 - 2.7', '<3', '<3.0.0',
  '<= 2.7', '>=2 <3', '>= 2.6.0 < 3.0.0', 'npm:vue@^2.7', 'workspace:^2.7', '2.7.16-beta+build', '^2.7.16 <3.0.0', '<3.0.0-beta',
  '^2.7.0 <=2.7.16'];

// These two tests compare how one range is read. They do not say that the installer and the audit pick the same kind for
// every package.json: `vue` in both peerDependencies and devDependencies is an app here and a library there.
const auditSaysVue2 = async () => {
  const { classify } = await import('../../kanon/kanon-pr-audit/scripts/node-packages.mjs');
  return (range) => classify({ dependencies: { vue: range } }, []).kind === 'vue2';
};

test('the installer and kanon-pr-audit agree on which vue ranges are Vue 2', async () => {
  const audit = await auditSaysVue2();
  // The last two are not strings, which a hand-written package.json can hold.
  for (const range of [...VUE_RANGES, ...VUE_2_RANGES, 2, null]) {
    assert.equal(installer.isVue2(range), audit(range), JSON.stringify(range));
  }
});

test('the installer and kanon-pr-audit agree on generated one-part and two-part vue ranges', async () => {
  const audit = await auditSaysVue2();
  const operators = ['', '^', '~', '=', '<', '<=', '>', '>=', '< ', '>= '];
  const versions = ['1', '2', '2.x', 'v2.7.16-beta+build', '3', '3.0.0-beta', '3.0.1', '3.1', '*', 'latest', 'next'];
  const singles = operators.flatMap((operator) => versions.map((version) => operator + version));
  const pairs = singles.flatMap((left) => singles.flatMap((right) => [' ', ' || ', ' - '].map((join) => left + join + right)));
  const differ = [...singles, ...pairs].filter((range) => installer.isVue2(range) !== audit(range));
  assert.deepEqual(differ.slice(0, 10), [], `${differ.length} ranges differ`);
});

test('--project detects vue from any of the three dependency keys, VitePress sites included', () => {
  const f = projectFixture();
  const cases = [
    { dependencies: { vue: '^3.5.0' } },
    { devDependencies: { vue: '^3.5.0' } },
    { optionalDependencies: { vue: '^3.5.0' } },
    { dependencies: { vue: '^3.5.0', vitepress: '^1.0.0' } },
    // The audit calls this one a library. The installer follows the Detection table of vue-kanon.
    { peerDependencies: { vue: '^3.5.0' }, devDependencies: { vue: '^3.5.0' } },
    // One key that allows Vue 3 is enough, whatever another says.
    { dependencies: { vue: 'catalog:' }, devDependencies: { vue: '^2.7.0' } },
    // Only a range that is plainly below 3 is Vue 2. Everything else counts.
    ...VUE_RANGES.map((vue) => ({ dependencies: { vue } })),
  ];
  for (const pkg of cases) {
    const dir = projectDir(f, { 'package.json': JSON.stringify(pkg) });
    const { code, out, stderr } = runProject(f, dir);
    assert.equal(code, 0, `${JSON.stringify(pkg)}: ${stderr}`);
    assert.equal(out.stack, 'vue', JSON.stringify(pkg));
    assert.deepEqual(folders(dir), VUE_SET);
  }
});

test('--project does not take a Vue 2 range, a peer-only vue or a Nuxt app for a vue app', () => {
  const f = projectFixture();
  const cases = [
    ...VUE_2_RANGES.map((vue) => ({ dependencies: { vue } })),
    { devDependencies: { vue: '^2.7.0' } },
    { peerDependencies: { vue: '^3.5.0' } },
    { dependencies: { nuxt: '^4.0.0', vue: '^3.5.0' } },
    { dependencies: { vue: '^3.5.0' }, devDependencies: { nuxt: '^4.0.0' } },
  ];
  for (const pkg of cases) {
    const dir = projectDir(f, { 'package.json': JSON.stringify(pkg) });
    const { code, stderr } = runProject(f, dir);
    assert.equal(code, 2, `${JSON.stringify(pkg)}: ${stderr}`);
    assert.match(stderr, /no stack found/);
    assert.ok(!existsSync(join(dir, '.claude')), stderr);
  }
});

test('--project takes next over vue, a PHP framework over a Vue 2 frontend, and --stack over both', () => {
  const f = projectFixture();
  const cases = [
    [{ 'package.json': JSON.stringify({ dependencies: { next: '16', vue: '^3.5.0' } }) }, [], NEXTJS_SET],
    [{ 'composer.json': LARAVEL_JSON, 'package.json': JSON.stringify({ dependencies: { vue: '^2.7.0' } }) }, [], LARAVEL_SET],
    [{ 'composer.json': LARAVEL_JSON, 'package.json': VUE_JSON }, ['--stack', 'laravel'], LARAVEL_SET],
    [{ 'composer.json': LARAVEL_JSON }, ['--stack', 'vue'], VUE_SET],
  ];
  for (const [files, args, set] of cases) {
    const dir = projectDir(f, files);
    const { code, stderr } = runProject(f, dir, ...args);
    assert.equal(code, 0, stderr);
    assert.deepEqual(folders(dir), set);
  }
});

test('--project with no stack, two stacks or a broken manifest is a usage error that writes nothing', () => {
  const f = projectFixture();
  const cases = [
    [{}, /no stack found.*--stack laravel\|symfony\|nextjs\|vue\|go/],
    [{ 'composer.json': 'null', 'package.json': '{}' }, /no stack found/],
    [{ 'package.json': JSON.stringify({ peerDependencies: { next: '1' } }) }, /no stack found/],
    [{ 'composer.json': LARAVEL_JSON, 'package.json': NEXT_JSON }, /laravel and nextjs.*--stack/],
    [{ 'composer.json': LARAVEL_JSON, 'package.json': VUE_JSON }, /laravel and vue.*--stack/],
    [{ 'composer.json': JSON.stringify({ require: { 'symfony/framework-bundle': '*' } }), 'package.json': VUE_JSON }, /symfony and vue.*--stack/],
    [{ 'composer.json': JSON.stringify({ require: { 'laravel/framework': '1', 'symfony/framework-bundle': '1' } }) }, /laravel and symfony.*--stack/],
    [{ 'composer.json': '{}', 'go.mod': GO_MOD }, /found composer\.json and go\.mod.*--stack/],
    [{ 'composer.json': 'null', 'go.mod': GO_MOD }, /found composer\.json and go\.mod.*--stack/],
    [{ 'composer.json': '{}', 'package.json': NEXT_JSON, 'go.mod': GO_MOD }, /found composer\.json and go\.mod.*--stack/],
    [{ 'composer.json': LARAVEL_JSON, 'go.mod': GO_MOD }, /found laravel and go in .*--stack/],
    [{ 'package.json': NEXT_JSON, 'go.mod': GO_MOD }, /found nextjs and go in .*--stack/],
    [{ 'package.json': VUE_JSON, 'go.mod': GO_MOD }, /found vue and go in .*--stack/],
    [{ 'package.json': JSON.stringify({ dependencies: { nuxt: '^4.0.0' } }), 'go.mod': GO_MOD }, /Nuxt or Vue 2 package\.json and go\.mod.*--stack/],
    [{ 'package.json': JSON.stringify({ dependencies: { vue: '^2.7.0' } }), 'go.mod': GO_MOD }, /Nuxt or Vue 2 package\.json and go\.mod.*--stack/],
    [{ 'composer.json': '{nope' }, /composer\.json is not valid JSON/],
    [{ 'composer.json': LARAVEL_JSON, 'package.json': '{nope' }, /package\.json is not valid JSON/],
  ];
  for (const [files, message] of cases) {
    const dir = projectDir(f, files);
    const { code, stderr } = runProject(f, dir);
    assert.equal(code, 2, stderr);
    assert.match(stderr, message);
    assert.ok(!existsSync(join(dir, '.claude')), stderr);
  }
  const broken = projectDir(f, { 'composer.json': '{nope' });
  assert.equal(runProject(f, broken, '--stack', 'laravel').code, 0, '--stack does not read the manifests');
});

test('--project flag usage errors exit 2 and write nothing', () => {
  const f = projectFixture();
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const cases = [
    [['--stack', 'laravel'], /--stack needs --project/],
    [['--standards-discovery'], /--standards-discovery needs --project/],
    [['--project', dir, '--stack', 'laravel', '--standards-discovery'], /--stack cannot be combined with --standards-discovery/],
    [['--project', dir, '--kanon-only'], /--project cannot be combined with --kanon-only/],
    [['--project', join(dir, 'missing')], /not a directory/],
    [['--project', join(dir, 'composer.json')], /not a directory/],
    [['--project'], /--project needs a value/],
    [['--project', ''], /--project needs a value/],
    [['--project', dir, '--stack', 'constructor'], /unknown stack: constructor \(known: laravel, symfony, nextjs, vue, go\)/],
  ];
  for (const [args, message] of cases) {
    const { code, stderr } = f.run('--source', f.source, '--ref', 'HEAD', ...args);
    assert.equal(code, 2, `${args.join(' ')}: ${stderr}`);
    assert.match(stderr, message);
  }
  assert.deepEqual(listFiles(dir), ['composer.json']);
  nothingWritten(f);
});

test('--standards-discovery installs only that skill and its snapshot, with no stack detection', () => {
  const f = projectFixture();
  commit(f.source, [['kanon/nextjs-kanon/references/nextjs.md', 'nextjs v2\n']], 'v2');
  const dir = projectDir(f);
  const { code, out, stderr } = runProject(f, dir, '--standards-discovery');
  assert.equal(code, 0, stderr);
  assert.equal(out.standardsDiscovery, true);
  assert.ok(!('stack' in out));
  assert.deepEqual(folders(dir), ['standards-discovery']);
  assert.equal(read(skillsOf(dir), 'standards-discovery/kanon/catalog/families.json'), 'families v1\n');
  assert.equal(read(skillsOf(dir), 'standards-discovery/kanon/nextjs-kanon/references/nextjs.md'), 'nextjs v2\n');
  assert.equal(read(skillsOf(dir), 'standards-discovery/scripts/check-policy.py'), 'check-policy v1\n');
  assert.ok(!existsSync(join(skillsOf(dir), 'standards-discovery/tests')));
});

test('--project leaves out tests and fixtures, the global install still copies them', () => {
  const f = projectFixture();
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  assert.equal(runProject(f, dir).code, 0);
  for (const path of LEFT_OUT) assert.ok(!existsSync(join(skillsOf(dir), path)), path);
  assert.ok(!existsSync(join(skillsOf(dir), 'kanon-pr-audit/scripts/fixtures')));
  assert.equal(read(skillsOf(dir), 'php-kanon/references/tests'), 'a file called tests\n');
  assert.equal(f.run('--source', f.source, '--ref', 'HEAD').code, 0);
  for (const path of LEFT_OUT) assert.equal(read(f.skillsDir, path), 'left out\n');
  assert.equal(read(f.skillsDir, 'standards-discovery/tests/test_x.py'), 'test v1\n');
});

test('--project ignores claim locks and writes nothing but the skills folder of the project', () => {
  const f = projectFixture();
  writeLock(f.home, 'o-r-1', Date.now());
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const { code, stderr } = runProject(f, dir);
  assert.equal(code, 0, stderr);
  nothingWritten(f);
  assert.deepEqual(listFiles(f.home), ['locks/o-r-1/claim.json']);
  const written = listFiles(dir).filter((p) => p !== 'composer.json');
  assert.ok(written.length);
  assert.deepEqual(written.filter((p) => !p.startsWith('.claude/skills/')), []);
  assert.deepEqual(written.filter((p) => /\.installed-sha$|\.install-refused$|\.tmp$/.test(p)), []);
});

test('a --project rerun changes nothing, and after a new commit only the changed file', () => {
  const f = projectFixture();
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  assert.equal(runProject(f, dir).code, 0);
  const old = new Date('2020-01-01T00:00:00Z');
  const files = listFiles(skillsOf(dir)).map((p) => join(skillsOf(dir), p));
  for (const file of files) utimesSync(file, old, old);
  const again = runProject(f, dir);
  assert.equal(again.code, 0);
  assert.deepEqual(again.out.changed, []);
  for (const file of files) assert.equal(statSync(file).mtimeMs, old.getTime(), file);

  commit(f.source, [['kanon/core-kanon/SKILL.md', 'core-kanon v2\n']], 'v2');
  const changed = join(skillsOf(dir), 'core-kanon/SKILL.md');
  assert.deepEqual(runProject(f, dir).out.changed, [changed]);
  assert.equal(read(changed), 'core-kanon v2\n');
  for (const file of files.filter((p) => p !== changed)) assert.equal(statSync(file).mtimeMs, old.getTime(), file);
});

test('--project refuses a .claude or skills folder that leads out of the project', () => {
  const f = projectFixture();
  for (const link of ['.claude', '.claude/skills', '.claude/skills/core-kanon']) {
    const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
    const outside = mkdtempSync(join(f.root, 'outside-'));
    mkdirSync(dirname(join(dir, link)), { recursive: true });
    symlinkSync(outside, join(dir, link));
    const { code, stderr } = runProject(f, dir);
    assert.equal(code, 1, `${link}: ${stderr}`);
    assert.match(stderr, /symlink|outside/);
    assert.deepEqual(readdirSync(outside), [], link);
    assert.deepEqual(listFiles(dir).filter((p) => p.endsWith('SKILL.md')), [], link);
  }
  const real = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const linked = join(f.root, 'linked-project');
  symlinkSync(real, linked);
  const { code, stderr } = runProject(f, linked);
  assert.equal(code, 0, stderr);
  assert.deepEqual(folders(real), LARAVEL_SET);
});

test('--project reads the sets from the commit it installs, fetched first, not from beside the script', () => {
  const f = projectFixture();
  git(f.source, 'push', '-q', 'origin', 'main');
  git(f.seed, 'pull', '-q', 'origin', 'main');
  const sets = JSON.parse(read(f.seed, 'playbooks/scripts/stack-sets.json'));
  sets.stacks.laravel.skills.push('kanon-drift');
  const sha = commit(f.seed, [['playbooks/scripts/stack-sets.json', JSON.stringify(sets)]], 'add a skill to the laravel set');
  git(f.seed, 'push', '-q', 'origin', 'main');
  assert.notEqual(git(f.source, 'rev-parse', 'origin/main'), sha, 'the checkout has not seen the commit yet');
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const { code, out, stderr } = f.run('--source', f.source, '--project', dir);
  assert.equal(code, 0, stderr);
  assert.equal(out.sha, sha);
  assert.deepEqual(folders(dir), [...LARAVEL_SET, 'kanon-drift'].sort());
});

test('--project at a commit without stack-sets.json exits 1, names it and writes nothing', () => {
  const f = projectFixture();
  git(f.source, 'rm', '-q', 'playbooks/scripts/stack-sets.json');
  git(f.source, 'commit', '-q', '-m', 'drop the list');
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const { code, stderr } = runProject(f, dir);
  assert.equal(code, 1, stderr);
  assert.ok(stderr.includes('playbooks/scripts/stack-sets.json') && stderr.includes(git(f.source, 'rev-parse', 'HEAD')), stderr);
  assert.ok(!existsSync(join(dir, '.claude')), stderr);
});

test('--project deletes nothing, not even a file the global install removes as moved', () => {
  const f = projectFixture();
  const moved = '.claude/skills/laravel-kanon/references/php-core.md';
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON, [moved]: 'mine\n' });
  const { code, out, stderr } = runProject(f, dir);
  assert.equal(code, 0, stderr);
  assert.deepEqual(out.removed, []);
  assert.equal(read(dir, moved), 'mine\n');
});

// True where the temp filesystem ignores letter case, as macOS does by default.
const CASE_INSENSITIVE = existsSync(TMP.toUpperCase());

test('--project refuses the global skills folder spelled in another letter case', { skip: !CASE_INSENSITIVE }, () => {
  const f = projectFixture();
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  mkdirSync(skillsOf(dir), { recursive: true });
  const d = { ...depsWith(f, (args, real) => real(args)), skillsDir: skillsOf(dir) };
  const project = join(dirname(dir), 'APP');
  assert.throws(() => installer.installProject(d, { source: f.source, ref: 'HEAD', project }), /global skills folder/);
  assert.deepEqual(readdirSync(skillsOf(dir)), []);
});

test('--project refuses when its skills folder is the global one', () => {
  const f = projectFixture();
  const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
  // As with `--project ~`: the global skills dir is <dir>/.claude/skills, here reached through a symlink.
  mkdirSync(skillsOf(dir), { recursive: true });
  rmSync(f.skillsDir, { recursive: true });
  symlinkSync(skillsOf(dir), f.skillsDir);
  const { code, stderr } = runProject(f, dir);
  assert.equal(code, 2, stderr);
  assert.match(stderr, /global skills folder/);
  assert.deepEqual(readdirSync(skillsOf(dir)), []);
  // The same when the folder does not exist yet and FACTORY_SKILLS_DIR names it outright.
  const fresh = projectDir(f, { 'composer.json': LARAVEL_JSON });
  const d = { ...depsWith(f, (args, real) => real(args)), skillsDir: skillsOf(fresh) };
  assert.throws(() => installer.installProject(d, { source: f.source, ref: 'HEAD', project: fresh }), /global skills folder/);
  assert.ok(!existsSync(join(fresh, '.claude')));
});

test('a set folder or snapshot path with no files at the commit exits 1, names it and writes nothing', () => {
  const f = projectFixture();
  git(f.source, 'rm', '-q', '-r', 'kanon/php-kanon', 'kanon/laravel-kanon/references');
  git(f.source, 'commit', '-q', '-m', 'drop folders');
  const sha = git(f.source, 'rev-parse', 'HEAD');
  for (const [args, missing] of [[[], 'kanon/php-kanon'], [['--standards-discovery'], 'kanon/laravel-kanon/references']]) {
    const dir = projectDir(f, { 'composer.json': LARAVEL_JSON });
    const { code, stderr } = runProject(f, dir, ...args);
    assert.equal(code, 1, stderr);
    assert.ok(stderr.includes(missing) && stderr.includes(sha), stderr);
    assert.ok(!existsSync(join(dir, '.claude')), stderr);
  }
});

test('setFolders follows extends, keeps order, drops duplicates and refuses an unknown stack', () => {
  const stacks = {
    base: { skills: ['a', 'b'], siblings: ['c'] },
    pack: { extends: 'base', skills: ['d', 'a'] },
    top: { extends: 'pack', siblings: ['c', 'e'] },
  };
  assert.deepEqual(installer.setFolders(stacks, 'base'), ['a', 'b', 'c']);
  assert.deepEqual(installer.setFolders(stacks, 'top'), ['a', 'b', 'c', 'd', 'e']);
  assert.throws(() => installer.setFolders(stacks, 'nope'), /unknown stack: nope \(known: base, pack, top\)/);
});

test('every folder and snapshot path in stack-sets.json exists in this repo', () => {
  const sets = JSON.parse(readFileSync(SETS_FILE, 'utf8'));
  const names = [...Object.keys(sets.stacks).flatMap((s) => installer.setFolders(sets.stacks, s)), ...sets.standardsDiscovery.skills];
  for (const name of names) {
    assert.ok(existsSync(join(REPO, 'kanon', name, 'SKILL.md')), name);
    assert.ok(KANON_SKILLS.includes(name), name);
  }
  for (const path of sets.standardsDiscovery.snapshot) assert.ok(existsSync(join(REPO, 'kanon', path)), path);
});

// The references kanon/kanon-pr-audit/SKILL.md step 5 passes for each framework, below the installed skills folder.
const AUDIT_REFERENCES = {
  laravel: ['core-kanon/references', 'php-kanon/references', 'laravel-kanon/references'],
  symfony: ['core-kanon/references', 'php-kanon/references', 'symfony-kanon/references'],
  nextjs: ['core-kanon/references', 'nextjs-kanon/references', 'nextjs-kanon/references/add-ons', 'nextjs-kanon/references/overlays'],
  vue: ['core-kanon/references', 'typescript-kanon/references', 'vue-kanon/references'],
};

test('the audit script runs from each installed set of this repo', () => {
  const f = fixture();
  const sha = git(REPO, 'rev-parse', 'HEAD');
  for (const [stack, references] of Object.entries(AUDIT_REFERENCES)) {
    const dir = projectDir(f);
    const installed = f.run('--source', REPO, '--ref', 'HEAD', '--project', dir, '--stack', stack);
    assert.equal(installed.code, 0, installed.stderr);
    const out = mkdtempSync(join(f.root, 'audit-'));
    writeFileSync(join(out, 'auditor.jsonl'), '');
    const r = spawnSync('node', [
      join(skillsOf(dir), 'kanon-pr-audit/scripts/findings.mjs'), '--framework', stack,
      ...references.flatMap((p) => ['--references', join(skillsOf(dir), p)]),
      '--families', 'none', '--base', sha, '--head', sha, '--repo', REPO,
      '--input', join(out, 'auditor.jsonl'), '--out-json', join(out, 'findings.json'), '--out-report', join(out, 'report.md'),
    ], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${stack}: ${r.stderr}`);
    assert.ok(existsSync(join(out, 'findings.json')), stack);
  }
});

test('a runtime skill that exists in kanon/ is in KANON_SKILLS, so a skill stage cannot ship without its install entry', async () => {
  const { RUNTIMES } = await import('../../kanon/kanon-pr-audit/scripts/findings.mjs');
  const kanonDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'kanon');
  for (const { skill } of Object.values(RUNTIMES)) {
    if (existsSync(join(kanonDir, skill, 'SKILL.md'))) assert.ok(KANON_SKILLS.includes(skill), `${skill} is not in KANON_SKILLS`);
  }
});
