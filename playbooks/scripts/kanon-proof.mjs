// Decide whether a branch needs the full Kanon compile proof, and run it.
//
// Usage:
//   node kanon-proof.mjs [--decide] [--base <ref>]
//
// Run it from anywhere in the checkout. It finds the changed paths (`git diff <base>...HEAD`, base
// default origin/main) and needs the proof when one is under kanon/catalog/, kanon/kanon-compile/ or
// kanon/scripts/fixtures/, in any letter case (a deletion or a move out counts). The full proof is
// `node kanon/kanon-compile/scripts/compile.mjs prove`: about 3 minutes, PHP 8.5 or newer,
// Composer, npm and the network. It checks every rule against every example, so one entry's good
// example can trip another entry's rule: each PR alone can be green while main goes red.
//
// Steps, each ending the run with its own status when it fails:
//   1. A dirty tree is refused (`dirty`): the proof reads the working tree, so a dirty one proves no commit.
//   2. No changed path in those folders: `not_needed`, exit 0, no network and no PHP needed.
//   3. Needed: the default base is refreshed first (`git fetch origin main`; a failure is `error`).
//      An explicit --base is not fetched. When the base has changes in those folders that HEAD lacks,
//      the status is `behind`: merge the base, then prove the new head.
//   4. --decide stops here: `needed`, exit 0.
//   5. Else the tools are checked, every missing one named at once (`missing_tools`: php 8.5 or
//      newer, composer, npm, the network by `npm ping`). Then `composer install` and the full
//      `compile.mjs prove` run, their output on stderr. `proved` (exit 0) or `failed`.
//      A HEAD that moved during the proof is `failed`.
//
// Stdout is one JSON object { status, head, base, paths, ... }. Exit 0 for not_needed, needed and
// proved, 1 for the others, 2 for bad usage (message on stderr). There is no --only flag: a partial
// run never replaces the full proof.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export class UsageError extends Error {}

const PROOF_DIRS = ['kanon/catalog/', 'kanon/kanon-compile/', 'kanon/scripts/fixtures/'];
const DEFAULT_BASE = 'origin/main';
const USAGE = 'usage: kanon-proof.mjs [--decide] [--base <ref>]';

// A case-insensitive disk opens the real folder for any letter case. Upper then lower also folds
// letters such as \u017f (s) and \ufb01 (fi), which macOS folds and toLowerCase alone does not.
const foldCase = (path) => path.toUpperCase().toLowerCase();
const needsProof = (path) => PROOF_DIRS.some((dir) => foldCase(path).startsWith(dir));

export function parseArgs(argv) {
  const opts = { decide: false, base: DEFAULT_BASE, explicitBase: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--only' || arg.startsWith('--only=')) throw new UsageError('a partial run never replaces the full proof: there is no --only');
    if (arg === '--decide') opts.decide = true;
    else if (arg === '--base') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) throw new UsageError(`--base needs a ref\n${USAGE}`);
      opts.base = value;
      opts.explicitBase = true;
    } else throw new UsageError(`unknown argument ${arg}\n${USAGE}`);
  }
  return opts;
}

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8' });
  if (r.error || r.status !== 0) return { ok: false, out: '', err: (r.error?.message ?? r.stderr).trim() };
  return { ok: true, out: r.stdout.trim(), raw: r.stdout, err: '' };
}

// The paths in the proof folders that a diff range changes. -z: without it git quotes some names.
function proofPaths(root, range) {
  const r = git(root, 'diff', '--name-only', '--no-renames', '-z', range);
  return r.ok ? { ok: true, paths: r.raw.split('\0').filter(needsProof) } : { ok: false, reason: `git diff ${range} failed: ${r.err}` };
}

const lines = (text) => text.split('\n').filter(Boolean);

function phpProblem(cwd) {
  const r = spawnSync('php', ['-r', 'echo PHP_VERSION;'], { cwd, encoding: 'utf8' });
  if (r.error) return 'php is missing';
  const version = r.stdout.trim();
  const [major, minor] = version.split('.').map(Number);
  if (major > 8 || (major === 8 && minor >= 5)) return undefined;
  return `php ${version || 'of unknown version'} found, 8.5 or newer needed`;
}

const hasTool = (name, cwd) => !spawnSync(name, ['--version'], { cwd, stdio: 'ignore' }).error;

// Every missing tool in one pass: [{ name, problem }].
function missingTools(cwd) {
  const missing = [];
  const php = phpProblem(cwd);
  if (php) missing.push({ name: 'php', problem: php });
  if (!hasTool('composer', cwd)) missing.push({ name: 'composer', problem: 'composer is missing' });
  if (!hasTool('npm', cwd)) missing.push({ name: 'npm', problem: 'npm is missing' });
  else if (spawnSync('npm', ['ping'], { cwd, stdio: 'ignore' }).status !== 0) missing.push({ name: 'network', problem: 'the network is missing (`npm ping` failed)' });
  return missing;
}

const step = (cwd, command, args) => spawnSync(command, args, { cwd, stdio: ['ignore', 2, 2] }).status === 0;

// Returns { code, result }. Messages for the user go to `say`.
export function decide(opts, cwd, say) {
  const fail = (status, extra = {}) => ({ code: 1, result: { status, head, base: opts.base, paths, ...extra } });
  let head;
  let paths = [];
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  if (!top.ok) return fail('error', { reason: `not in a git checkout: ${top.err}` });
  const root = top.out;
  const dirty = git(root, 'status', '--porcelain');
  if (!dirty.ok) return fail('error', { reason: `git status failed: ${dirty.err}` });
  head = git(root, 'rev-parse', 'HEAD').out;
  if (dirty.out) {
    say('the working tree is dirty: the proof reads the working tree, so a dirty one proves no commit. Commit or clean it first.');
    return fail('dirty', { dirty: lines(dirty.out) });
  }
  const changed = () => proofPaths(root, `${opts.base}...HEAD`);
  let found = changed();
  if (!found.ok) return fail('error', { reason: found.reason });
  paths = found.paths;
  if (paths.length === 0) return { code: 0, result: { status: 'not_needed', head, base: opts.base, paths } };

  if (!opts.explicitBase) {
    const fetched = git(root, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    if (!fetched.ok) return fail('error', { reason: `could not refresh ${opts.base}: the network or the remote is missing (${fetched.err})` });
    found = changed();
    if (!found.ok) return fail('error', { reason: found.reason });
    paths = found.paths;
    if (paths.length === 0) return { code: 0, result: { status: 'not_needed', head, base: opts.base, paths } };
  }
  const ahead = proofPaths(root, `HEAD...${opts.base}`);
  if (!ahead.ok) return fail('error', { reason: ahead.reason });
  const behind = ahead.paths;
  if (behind.length > 0) {
    say(`${opts.base} changed ${behind.join(', ')} and this head lacks it. Merge ${opts.base} first and prove the new head: a green proof on this head says nothing about the merged result.`);
    return fail('behind', { behind });
  }
  if (opts.decide) return { code: 0, result: { status: 'needed', head, base: opts.base, paths, behind: [] } };

  const missing = missingTools(root);
  if (missing.length > 0) {
    say(`the proof needs: ${missing.map((m) => m.problem).join('; ')}. The PR does not merge until it passes.`);
    return fail('missing_tools', { missing: missing.map((m) => m.name), problems: missing.map((m) => m.problem) });
  }
  if (!step(root, 'composer', ['install', '--no-interaction', '--no-progress', '--working-dir=kanon/kanon-compile'])) return fail('failed', { step: 'composer install' });
  if (!step(root, process.execPath, ['kanon/kanon-compile/scripts/compile.mjs', 'prove'])) return fail('failed', { step: 'prove' });
  const after = git(root, 'rev-parse', 'HEAD').out;
  if (after !== head) return fail('failed', { step: 'prove', reason: `HEAD moved during the proof (${head} to ${after})` });
  return { code: 0, result: { status: 'proved', head, base: opts.base, paths } };
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    process.stderr.write(`kanon-proof: ${err.message}\n`);
    return 2;
  }
  const { code, result } = decide(opts, process.cwd(), (message) => process.stderr.write(`kanon-proof: ${message}\n`));
  if (result.reason) process.stderr.write(`kanon-proof: ${result.reason}\n`);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return code;
}

// Fail closed: when argv[1] cannot be resolved (for example `node - < file`), this file is the entry
// point. A plain path compare would exit 0 having done nothing when run through a symlink.
function isEntryPoint() {
  if (process.argv.length < 2) return false;
  let entry;
  try {
    entry = realpathSync(process.argv[1]);
  } catch {
    return true;
  }
  return realpathSync(fileURLToPath(import.meta.url)) === entry;
}

if (isEntryPoint()) process.exitCode = main(process.argv.slice(2));
