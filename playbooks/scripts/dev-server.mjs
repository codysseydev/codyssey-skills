// Dev server control for factory runs that take UI screenshots: start the run's dev server on a
// fixed port (default 3000), stop it, or reap one a crashed run left behind. A per-port lock keeps
// two runs from sharing a port.
//
// Usage:
//   node dev-server.mjs start --worktree <path> --evidence <dir> [--port 3000] [--timeout <s>]
//                             [--run-id <id>] [--lane <name>] [--lock-wait <s>] -- <command...>
//   node dev-server.mjs stop  --evidence <dir> [--port 3000]
//   node dev-server.mjs reap  [--port 3000] [--worktrees ~/.factory/worktrees] [--locks ~/.factory/locks]
//   node dev-server.mjs lock    --run-id <id> --port <n> [--lane <name>] [--lock-wait <s>]
//   node dev-server.mjs release --run-id <id> --port <n>
//
// The port is fixed because the backend allows CORS and sets cookies only for
// http://codyssey.test:3000. `start` takes the port over: it stops whatever node dev server holds
// it, including one the factory did not start, then starts the run's own. A server the factory
// did not start is recorded in <evidence>/dev-server-takeover.json and is not restarted.
//
// Only node-family processes are killed (node, pnpm, npm, npx, next, next-server, vite, bun).
// When the listener is anything else (Docker, OrbStack, a browser), the script refuses. Kills go
// by explicit pid, never by port: `lsof -ti :3000 | xargs kill` also kills Chrome's network helper.
//
// Evidence dir files: dev-server.json (the running server), dev-server-takeover.json (an array of
// killed servers the factory did not start), dev-server.log (server output).
// One JSON object on stdout. Exit 0 ok, 2 refused or bad usage, 3 the port lock stayed held by another
// run for the whole wait, 1 unexpected error.
//
// lsof and ps lookups are bounded by LOOKUP_TIMEOUT_MS. A lookup that does not return (a process in
// uninterruptible sleep ignores SIGKILL) is abandoned and refused as reason lookup-timeout, exit 2.
// It never counts as "no listeners".
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockName } from './pick-up.mjs';

export const DEFAULT_PORT = 3000;
export const DEFAULT_TIMEOUT_S = 180;
export const GRACE_MS = 10_000;
export const STALE_MS = 4 * 60 * 60 * 1000; // same rule as pick-up.mjs and the frontend pick-up task
export const DEFAULT_LOCK_WAIT_S = 1200;
export const LOCK_POLL_MS = 5000;
export const HOLDERLESS_GRACE_MS = 60_000;
export const TAKEOVER_MUTEX_MS = 30_000;
export const TAKEOVER_POLL_MS = 200;
export const LOOKUP_TIMEOUT_MS = 60_000;
const NODE_FAMILY = new Set(['node', 'pnpm', 'npm', 'npx', 'next', 'next-server', 'vite', 'bun']);
// Matched against the executable's base name and its .app bundle names, never the whole command
// line, so a path or argument that happens to say "chrome" or "docker" does not count.
const NEVER_KILL = /chrome|chromium|safari|firefox|brave|microsoft edge|opera|docker|orbstack|(^|[^a-z])arc([^a-z]|$)/i;
const LAUNCHERS = new Set(['pnpm', 'npm', 'npx', 'next']);

export class UsageError extends Error {}
export class LockTimeoutError extends Error {
  constructor(port, holder, waitedS) {
    super(`port ${port} is locked by another run`);
    this.port = port;
    this.holder = holder;
    this.waitedS = waitedS;
  }
}
export class RefusedError extends Error {
  constructor(reason, detail = {}) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
  }
}

// ---------- pure logic ----------

export function parsePs(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3].trim() });
  }
  return rows;
}

// `lsof -F` output with p<pid> lines (and any other field lines) -> unique pids.
export function parseLsofPids(text) {
  const pids = [];
  for (const line of String(text).split('\n')) {
    const m = /^p(\d+)$/.exec(line);
    if (m && !pids.includes(Number(m[1]))) pids.push(Number(m[1]));
  }
  return pids;
}

export function parseLsofCwd(text) {
  for (const line of String(text).split('\n')) if (line.startsWith('n')) return line.slice(1);
  return undefined;
}

const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
const stripExt = (n) => n.replace(/\.(c|m)?js$/, '');

// The executable part of a command line. A macOS app path can hold spaces
// ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome Helper --type=gpu"), so for
// those the executable runs up to the first flag.
function executable(command) {
  const c = String(command).trim();
  const cut = c.search(/\s-/);
  const head = cut >= 0 ? c.slice(0, cut) : c;
  return head.includes('.app/') ? head : (c.split(/\s+/)[0] ?? '');
}

// For `node script.js ...` and `bun script.js ...`: the script's base name without extension.
function scriptName(command) {
  const [exe, ...args] = String(command).trim().split(/\s+/);
  if (!['node', 'bun'].includes(baseName(exe ?? ''))) return undefined;
  const script = args.find((a) => !a.startsWith('-'));
  return script ? stripExt(baseName(script)) : undefined;
}

export function isNeverKill(command) {
  const exe = executable(command);
  const names = [baseName(exe), ...exe.split('/').filter((seg) => seg.endsWith('.app'))];
  return names.some((n) => NEVER_KILL.test(n));
}

// Executable base name is node-family, or it is node/bun running a node-family script
// (`node .../pnpm.cjs`). `next-server (v16.4.5)` counts through its first word.
export function isNodeFamily(command) {
  if (isNeverKill(command)) return false;
  const exe = baseName(executable(command));
  if (NODE_FAMILY.has(exe)) return true;
  return NODE_FAMILY.has(scriptName(command) ?? '');
}

// A process that only launches the dev server: pnpm, npm, npx or next itself, directly or as
// `node .../pnpm.cjs` and `node .../next/dist/bin/next`. Generic node supervisors, turbo and
// concurrently are not launchers, because they can own other servers.
export function isLauncher(command) {
  if (isNeverKill(command)) return false;
  const exe = baseName(executable(command));
  return LAUNCHERS.has(exe) || LAUNCHERS.has(scriptName(command) ?? '');
}

// Pids to kill for a listener: the listener, its ancestors while they are launchers (never pid 1,
// a shell, launchd or a generic node process), and all descendants of the topmost kept ancestor. Anything that matches
// NEVER_KILL is skipped with its subtree. `self` and the processes above it (the caller, often a
// node process too) are never included, and the ancestor walk stops below them.
export function killTree(table, listenerPid, self = process.pid) {
  const byPid = new Map(table.map((r) => [r.pid, r]));
  const protectedPids = new Set();
  for (let p = self; p > 1 && byPid.has(p) && !protectedPids.has(p); p = byPid.get(p).ppid) protectedPids.add(p);
  const kids = new Map();
  for (const r of table) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid]);
  let top = listenerPid;
  for (;;) {
    const parent = byPid.get(byPid.get(top)?.ppid);
    if (!parent || parent.pid <= 1 || protectedPids.has(parent.pid) || !isLauncher(parent.command)) break;
    top = parent.pid;
  }
  return descendants(byPid, kids, top, protectedPids);
}

function descendants(byPid, kids, root, protectedPids) {
  const out = [];
  const walk = (pid) => {
    const row = byPid.get(pid);
    if (!row || protectedPids.has(pid) || isNeverKill(row.command)) return;
    out.push(pid);
    for (const k of kids.get(pid) ?? []) walk(k);
  };
  walk(root);
  return out;
}

// lsof reports real paths (/private/var on macOS), so both sides go through realpath when they exist.
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

// True when pid is root or sits below it in the process table.
export function descendsFrom(byPid, pid, root) {
  for (let p = pid, hops = 0; p && hops < 64; p = byPid.get(p)?.ppid, hops += 1) {
    if (p === root) return true;
    if (!byPid.has(p)) return false;
  }
  return false;
}

export function isInside(path, root) {
  if (!path) return false;
  const p = real(path);
  const r = real(root);
  return p === r || p.startsWith(r + sep);
}

// Worktree folder name -> the lock folders that can belong to it. Lock names are
// <owner>-<repo>-<issue> (pick-up.mjs lockName), worktrees <repo>-<issue>.
// Worktrees of one issue carry a suffix: `-a2` (a later attempt), `-archive`, or both.
export function lockMatchesWorktree(lock, worktree) {
  const name = worktree.replace(/(-a\d+)?(-archive)?$/, '');
  return lock === name || lock.endsWith(`-${name}`);
}

export function isLiveClaim(claimedAt, nowMs) {
  const t = Date.parse(claimedAt);
  // Distance in both directions: a clock stepped back or a skewed file system leaves a future claimed_at.
  return !Number.isNaN(t) && Math.abs(nowMs - t) <= STALE_MS;
}

// ---------- boundary (lsof, ps, kill, clock, filesystem) ----------

// Runs a lookup and resolves its stdout, also for a non-zero exit (lsof exits 1 when nothing matches)
// and for a binary that cannot start. On timeout the child is killed best effort and abandoned, never
// awaited: a child stuck in a kernel call ignores SIGKILL, and waiting for it would hang the caller.
function runLookup(cmd, args, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch { /* already gone */ }
      child.stdout.destroy();
      child.unref();
      settle(reject, new RefusedError('lookup-timeout', { command: [cmd, ...args].join(' '), timeout_s: timeoutMs / 1000 }));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('error', () => settle(resolvePromise, ''));
    child.on('close', () => settle(resolvePromise, out));
  });
}

export function makeSys({ lsof = 'lsof', ps = 'ps', lookupTimeoutMs = LOOKUP_TIMEOUT_MS } = {}) {
  const run = (cmd, args) => runLookup(cmd, args, lookupTimeoutMs);
  return {
    listeners: async (port) => parseLsofPids(await run(lsof, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'])),
    cwdOf: async (pid) => parseLsofCwd(await run(lsof, ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])),
    ps: async () => parsePs(await run(ps, ['-ax', '-o', 'pid=,ppid=,command='])),
    kill(pid, signal) {
      try {
        process.kill(pid, signal);
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
      }
    },
    alive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (e) {
        return e.code === 'EPERM';
      }
    },
    // Any HTTP status means the server answers; a refused or reset connection gives undefined.
    async probe(port) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
        await res.body?.cancel();
        return res.status;
      } catch {
        return undefined;
      }
    },
    readLog(path) {
      try {
        return readFileSync(path, 'utf8').split('\n').slice(-15).join('\n').slice(-1500);
      } catch {
        return '';
      }
    },
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    spawnDetached(command, cwd, logPath) {
      const fd = openSync(logPath, 'a');
      const child = spawn(command[0], command.slice(1), { cwd, detached: true, stdio: ['ignore', fd, fd] });
      closeSync(fd);
      const state = { pid: child.pid, error: undefined, exit: undefined };
      child.on('error', (e) => { state.error = e; });
      child.on('exit', (code, signal) => { state.exit = { code, signal }; });
      child.unref();
      return state;
    },
    selfPid: process.pid,
  };
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

// `table` is the process table the pids were chosen from. A pid is signalled only while it still
// runs the command it had there: pids get reused, and a tree can shift under a slow kill.
async function killPids(sys, pids, graceMs, table) {
  const expected = new Map(table.map((r) => [r.pid, r.command]));
  const same = async () => {
    const now = new Map((await sys.ps()).map((r) => [r.pid, r.command]));
    return (p) => now.get(p) === expected.get(p);
  };
  let ok = await same();
  for (const p of pids) if (ok(p)) sys.kill(p, 'SIGTERM');
  const deadline = sys.now() + graceMs;
  let left = pids.filter((p) => sys.alive(p));
  while (left.length && sys.now() < deadline) {
    await sys.sleep(100);
    left = left.filter((p) => sys.alive(p));
  }
  ok = await same();
  for (const p of left) if (ok(p)) sys.kill(p, 'SIGKILL');
  left = left.filter((p) => sys.alive(p) && ok(p));
  for (let i = 0; left.length && i < 20; i += 1) {
    await sys.sleep(100);
    left = left.filter((p) => sys.alive(p));
  }
  if (left.length) throw new Error(`pids survived SIGKILL: ${left.join(' ')}`);
}

async function confirmPortFree(sys, port) {
  for (let i = 0; i < 20; i += 1) {
    if (!(await sys.listeners(port)).length) return;
    await sys.sleep(100);
  }
  throw new Error(`port ${port} still has a listener after the kill`);
}

// Describe the current listener, or refuse when it is not a node-family process.
async function inspectListener(sys, port, table) {
  const pids = await sys.listeners(port);
  if (!pids.length) return undefined;
  table ??= await sys.ps();
  const byPid = new Map(table.map((r) => [r.pid, r]));
  const entries = pids.map((pid) => ({ pid, command: byPid.get(pid)?.command ?? '' }));
  const bad = entries.find((e) => !isNodeFamily(e.command));
  if (bad) {
    throw new RefusedError('port-held-by-non-node', { port, pid: bad.pid, command: bad.command || 'unknown' });
  }
  const [first] = entries;
  return { pid: first.pid, command: first.command, cwd: await sys.cwdOf(first.pid), table, pids: entries.map((e) => e.pid) };
}

function treeOf(listener, self) {
  const all = new Set();
  for (const pid of listener.pids) for (const p of killTree(listener.table, pid, self)) all.add(p);
  return [...all];
}

const holderFile = (o) => join(o.ports, String(o.port), 'holder.json');

function findClaim(o) {
  let names = [];
  try {
    names = readdirSync(o.locks);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  for (const name of names) {
    const c = readJson(join(o.locks, name, 'claim.json'), {});
    if (c.run_id === o.runId && typeof c.repo === 'string' && c.issue !== undefined) return { repo: c.repo, issue: c.issue };
  }
  return undefined;
}

function holderIsLive(o, holder, nowMs) {
  if (typeof holder?.repo !== 'string' || holder.issue === undefined) return false;
  const claim = readJson(join(o.locks, lockName(holder.repo, holder.issue), 'claim.json'), undefined);
  if (!claim || !isLiveClaim(claim.claimed_at, nowMs)) return false;
  return claim.run_id === undefined || claim.run_id === holder.run_id;
}

function portState(sys, o) {
  let st;
  try {
    st = statSync(join(o.ports, String(o.port)));
  } catch {
    return { state: 'free' };
  }
  const holder = readJson(holderFile(o), undefined);
  // Distance in both directions: a clock stepped back or a skewed file system leaves a future folder mtime.
  const live = holder ? holderIsLive(o, holder, sys.now()) : Math.abs(sys.now() - st.mtimeMs) <= HOLDERLESS_GRACE_MS;
  return { state: live ? 'live' : 'stale', holder };
}

const mutexPath = (o) => join(o.ports, `.takeover-${o.port}`);
const OWNER_SUFFIX = '.owner';
const gone = (e) => e.code === 'ENOENT';

// The mutex is a folder holding one file, <token>.owner. The folder is made complete under a
// temporary name and renamed into place, so the path is never a folder without an owner file.
// Returns the token when this call took the mutex, else undefined and the caller polls again.
// Invariant: only the caller that unlinks <token>.owner may clear that generation, so a waiter
// that judged an old generation stale cannot touch a newer one (its unlink finds no such file).
// Staleness is judged by the owner file's distance from now in both directions.
function tryTakeMutex(sys, o) {
  const mutex = mutexPath(o);
  const token = randomBytes(8).toString('hex');
  const tmp = `${mutex}.new-${token}`;
  mkdirSync(tmp);
  writeFileSync(join(tmp, `${token}${OWNER_SUFFIX}`), '');
  try {
    renameSync(tmp, mutex);
    return token;
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') throw e;
  }
  try {
    const owner = readdirSync(mutex).find((f) => f.endsWith(OWNER_SUFFIX));
    if (owner === undefined) return undefined; // an owner is clearing it, or it was just cleared
    const modified = statSync(join(mutex, owner)).mtimeMs;
    // Distance in both directions: a clock stepped back or a skewed file system leaves a future mtime.
    if (Math.abs(sys.now() - modified) > TAKEOVER_MUTEX_MS) {
      unlinkSync(join(mutex, owner)); // one winner per generation, ENOENT for the rest
      dropMutexFolder(mutex);
    }
  } catch (e) {
    if (!gone(e)) throw e;
  }
  return undefined;
}

// An empty folder is all that is left once the owner file is gone. A new mutex can replace it by
// rename, and rmdir refuses a folder that holds a newer owner file.
function dropMutexFolder(mutex) {
  try {
    rmdirSync(mutex);
  } catch (e) {
    if (!gone(e) && e.code !== 'ENOTEMPTY') throw e;
  }
}

// The owner's release. ENOENT means a waiter judged this generation stale and cleared it: the
// folder at the path may belong to someone else now, so nothing else is removed.
function releaseMutex(o, token) {
  const mutex = mutexPath(o);
  try {
    unlinkSync(join(mutex, `${token}${OWNER_SUFFIX}`));
  } catch (e) {
    if (gone(e)) return;
    throw e;
  }
  dropMutexFolder(mutex);
}

// Removes the port folder of a holder judged stale. Returns false when another run holds the
// mutex.
export function takeOverStale(sys, o, judged) {
  const token = tryTakeMutex(sys, o);
  if (!token) return false;
  try {
    const now = portState(sys, o);
    if (now.state === 'stale' && JSON.stringify(now.holder) === JSON.stringify(judged)) {
      rmSync(join(o.ports, String(o.port)), { recursive: true, force: true });
    }
  } finally {
    releaseMutex(o, token);
  }
  return true;
}

async function waitOrTimeout(sys, o, start, holder) {
  const remaining = o.lockWaitS * 1000 - (sys.now() - start);
  if (remaining <= 0) throw new LockTimeoutError(o.port, holder ?? null, o.lockWaitS);
  await sys.sleep(Math.min(LOCK_POLL_MS, remaining));
}

async function takeLock(sys, o) {
  const claim = findClaim(o);
  if (!claim) throw new RefusedError('no-claim', { run_id: o.runId });
  mkdirSync(o.ports, { recursive: true });
  const dir = join(o.ports, String(o.port));
  const start = sys.now();
  for (;;) {
    try {
      mkdirSync(dir);
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const { state, holder } = portState(sys, o);
      if (state === 'free') continue;
      if (holder?.run_id === o.runId) return { taken: false, holder };
      if (state === 'stale') {
        if (!takeOverStale(sys, o, holder)) await sys.sleep(TAKEOVER_POLL_MS);
      } else await waitOrTimeout(sys, o, start, holder);
      continue;
    }
    const holder = {
      run_id: o.runId, lane: o.lane ?? null, repo: claim.repo, issue: claim.issue, pid: process.ppid, taken_at: new Date(sys.now()).toISOString(),
    };
    try {
      writeFileSync(holderFile(o), `${JSON.stringify(holder, null, 2)}\n`);
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    return { taken: true, holder };
  }
}

async function waitForFree(sys, o) {
  const start = sys.now();
  for (;;) {
    const { state, holder } = portState(sys, o);
    if (state !== 'live') return;
    await waitOrTimeout(sys, o, start, holder);
  }
}

export async function cmdLock(sys, o) {
  const { taken, holder } = await takeLock(sys, o);
  return { ok: true, port: o.port, taken, holder };
}

// Takes the same mutex as a takeover, so a takeover's re-check and remove cannot interleave
// with this remove, and a new holder can only mkdir after the old folder is gone.
export async function cmdRelease(sys, o) {
  if (!existsSync(join(o.ports, String(o.port)))) return { ok: true, port: o.port, released: false };
  let token;
  while (!(token = tryTakeMutex(sys, o))) await sys.sleep(TAKEOVER_POLL_MS);
  try {
    const holder = readJson(holderFile(o), undefined);
    if (holder?.run_id !== o.runId) return { ok: true, port: o.port, released: false };
    rmSync(join(o.ports, String(o.port)), { recursive: true, force: true });
    return { ok: true, port: o.port, released: true };
  } finally {
    releaseMutex(o, token);
  }
}

// ---------- commands ----------

export async function cmdStop(sys, o) {
  const file = join(o.evidence, 'dev-server.json');
  const rec = readJson(file, undefined);
  if (!rec) return { ok: true, stopped: [] };
  const table = await sys.ps();
  const byPid = new Map(table.map((r) => [r.pid, r]));
  const commands = rec.commands ?? {};
  // A recorded pid counts only while it still runs the recorded command: pids get reused.
  // On top of that, it must be node-family or descend from the recorded root.
  const pids = new Set((rec.pids ?? []).filter((p) => byPid.get(p)?.command === commands[p]
    && !isNeverKill(commands[p]) && (isNodeFamily(commands[p]) || descendsFrom(byPid, p, rec.root_pid))));
  const listenerPids = await sys.listeners(o.port);
  for (const pid of listenerPids) {
    const row = byPid.get(pid);
    if (row && isNodeFamily(row.command) && (await sys.cwdOf(pid)) === rec.cwd) {
      for (const p of killTree(table, pid, sys.selfPid)) pids.add(p);
    }
  }
  const stopped = [...pids];
  await killPids(sys, stopped, o.graceMs ?? GRACE_MS, table);
  if (stopped.length) await confirmPortFree(sys, o.port);
  rmSync(file, { force: true });
  return { ok: true, stopped };
}

export async function cmdStart(sys, o) {
  let lock = null;
  if (o.runId) {
    const { taken, holder } = await takeLock(sys, o);
    lock = { taken, run_id: holder.run_id };
  } else await waitForFree(sys, o);
  try {
    return await startServer(sys, o, lock);
  } catch (e) {
    if (lock?.taken) {
      try {
        await cmdRelease(sys, o);
      } catch { /* the start error is the one to report */ }
    }
    throw e;
  }
}

// The spawned server is detached, so it leads its own process group. Best effort: an error here
// must not replace the error the caller is about to rethrow.
async function killGroup(sys, pid, graceMs) {
  if (!pid) return;
  try {
    sys.kill(-pid, 'SIGTERM');
    const deadline = sys.now() + graceMs;
    while (sys.alive(-pid) && sys.now() < deadline) await sys.sleep(100);
    if (sys.alive(-pid)) sys.kill(-pid, 'SIGKILL');
  } catch { /* the lookup timeout is the error to report */ }
}

async function startServer(sys, o, lock) {
  mkdirSync(o.evidence, { recursive: true });
  const stopResults = await cmdStop(sys, o);
  const tookOver = [];
  const killedFactory = [];
  const listener = await inspectListener(sys, o.port);
  if (listener) {
    const killed = treeOf(listener, sys.selfPid);
    const entry = { pid: listener.pid, command: listener.command, cwd: listener.cwd ?? null, killed_at: new Date(sys.now()).toISOString() };
    await killPids(sys, killed, o.graceMs ?? GRACE_MS, listener.table);
    await confirmPortFree(sys, o.port);
    if (isInside(listener.cwd, o.worktrees)) killedFactory.push(entry);
    else {
      const file = join(o.evidence, 'dev-server-takeover.json');
      writeFileSync(file, `${JSON.stringify([...readJson(file, []), entry], null, 2)}\n`);
      tookOver.push(entry);
    }
  }
  const startedAt = new Date(sys.now()).toISOString();
  const spawned = sys.spawnDetached(o.command, o.worktree, join(o.evidence, 'dev-server.log'));
  const logPath = join(o.evidence, 'dev-server.log');
  // A lookup timeout leaves no usable process table, so abort cannot run: signal the spawned group instead.
  try {
    const deadline = sys.now() + o.timeoutS * 1000;
    // Kill what the run spawned and fail with a reason. Nothing is written to dev-server.json.
    const abort = async (message) => {
      const table = await sys.ps();
      const tree = new Set(spawned.pid ? killTree(table, spawned.pid, sys.selfPid) : []);
      await killPids(sys, [...tree], o.graceMs ?? GRACE_MS, table);
      throw new Error(message);
    };
    let found;
    let listening = false;
    while (!found) {
      if (spawned.error) await abort(`could not start: ${spawned.error.message}`);
      if (spawned.exit) {
        await abort(`dev server exited at once (code ${spawned.exit.code}, signal ${spawned.exit.signal}): ${sys.readLog(logPath)}`);
      }
      if (sys.now() >= deadline) {
        await abort(listening ? `port ${o.port} listens but gave no HTTP response within ${o.timeoutS}s` : `port ${o.port} did not listen within ${o.timeoutS}s`);
      }
      const pids = await sys.listeners(o.port);
      if (pids.length) {
        const byPid = new Map((await sys.ps()).map((r) => [r.pid, r]));
        const ours = pids.filter((p) => descendsFrom(byPid, p, spawned.pid));
        if (!ours.length) await abort(`port ${o.port} is held by pid ${pids[0]}, which the run did not spawn`);
        listening = true;
        if ((await sys.probe(o.port)) !== undefined) found = ours;
      }
      if (!found) await sys.sleep(500);
    }
    const table = await sys.ps();
    const byPid = new Map(table.map((r) => [r.pid, r]));
    const tree = new Set();
    for (const pid of found) for (const p of killTree(table, pid, sys.selfPid)) tree.add(p);
    if (spawned.pid) for (const p of killTree(table, spawned.pid, sys.selfPid)) tree.add(p);
    const pids = [...tree];
    const rec = {
      root_pid: spawned.pid,
      listener_pid: found[0],
      pids,
      commands: Object.fromEntries(pids.map((p) => [p, byPid.get(p)?.command ?? ''])),
      cwd: (await sys.cwdOf(found[0])) ?? o.worktree,
      port: o.port,
      command: o.command.join(' '),
      started_at: startedAt,
    };
    writeFileSync(join(o.evidence, 'dev-server.json'), `${JSON.stringify(rec, null, 2)}\n`);
    return {
      ok: true,
      root_pid: rec.root_pid,
      listener_pid: rec.listener_pid,
      pids,
      port: o.port,
      took_over: tookOver,
      killed_factory: killedFactory,
      stopped_earlier: stopResults.stopped,
      lock,
    };
  } catch (e) {
    if (e instanceof RefusedError && e.reason === 'lookup-timeout') await killGroup(sys, spawned.pid, o.graceMs ?? GRACE_MS);
    throw e;
  }
}

export async function cmdReap(sys, o) {
  const { state, holder } = portState(sys, o);
  if (state === 'live') return { ok: true, reaped: [], reason: 'port-locked', holder: holder ?? null };
  const listener = await inspectListener(sys, o.port);
  if (!listener) return { ok: true, reaped: [], reason: 'nothing-listening' };
  if (!isInside(listener.cwd, o.worktrees)) return { ok: true, reaped: [], reason: 'not-a-factory-worktree', cwd: listener.cwd ?? null };
  const worktree = real(listener.cwd).slice(real(o.worktrees).length + 1).split(sep)[0];
  const nowMs = sys.now();
  let locks = [];
  try {
    locks = readdirSync(o.locks).filter((l) => lockMatchesWorktree(l, worktree));
  } catch { /* no locks dir: no claims */ }
  const live = locks.find((l) => isLiveClaim(readJson(join(o.locks, l, 'claim.json'), {}).claimed_at, nowMs));
  if (live) return { ok: true, reaped: [], reason: 'live-claim', worktree, lock: live };
  const pids = treeOf(listener, sys.selfPid);
  await killPids(sys, pids, o.graceMs ?? GRACE_MS, listener.table);
  await confirmPortFree(sys, o.port);
  return { ok: true, reaped: pids, worktree, cwd: listener.cwd, command: listener.command };
}

// ---------- CLI ----------

export function parseArgs(argv, env = process.env) {
  const home = env.HOME ?? homedir();
  const [cmd, ...rest] = argv;
  if (!['start', 'stop', 'reap', 'lock', 'release'].includes(cmd)) throw new UsageError('first argument must be start, stop, reap, lock or release');
  const factoryHome = env.FACTORY_HOME ?? join(home, '.factory');
  const o = {
    cmd, port: DEFAULT_PORT, timeoutS: DEFAULT_TIMEOUT_S, lockWaitS: DEFAULT_LOCK_WAIT_S, command: [],
    worktrees: join(factoryHome, 'worktrees'),
    locks: join(factoryHome, 'locks'),
    ports: join(factoryHome, 'ports'),
  };
  const given = new Set();
  for (let i = 0; i < rest.length; i += 1) {
    const f = rest[i];
    if (f === '--') {
      o.command = rest.slice(i + 1);
      break;
    }
    const v = rest[i + 1];
    const need = () => {
      if (v === undefined) throw new UsageError(`${f} needs a value`);
      if ((f === '--run-id' || f === '--lane') && (v === '' || v.startsWith('--'))) throw new UsageError(`${f} needs a non-empty value that does not start with --`);
      i += 1;
      given.add(f);
      return v;
    };
    if (f === '--worktree') o.worktree = resolve(need());
    else if (f === '--evidence') o.evidence = resolve(need());
    else if (f === '--worktrees') o.worktrees = resolve(need());
    else if (f === '--locks') o.locks = resolve(need());
    else if (f === '--run-id') o.runId = need();
    else if (f === '--lane') o.lane = need();
    else if (f === '--lock-wait') {
      const raw = need();
      if (!/^\d+$/.test(raw)) throw new UsageError('--lock-wait must be an integer of 0 or more');
      o.lockWaitS = Number(raw);
    } else if (f === '--port') {
      const raw = need();
      if (!/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 65535) throw new UsageError('--port must be a whole number from 1 to 65535');
      o.port = Number(raw);
    } else if (f === '--timeout') {
      const n = Number(need());
      if (!Number.isInteger(n) || n <= 0) throw new UsageError('--timeout must be a positive integer');
      o.timeoutS = n;
    } else throw new UsageError(`unknown flag: ${f}`);
  }
  const lockFlags = ['--run-id', '--lane', '--lock-wait'];
  const accepts = { start: [...lockFlags, '--timeout'], lock: lockFlags, release: ['--run-id'], stop: [], reap: [] }[cmd];
  for (const f of [...lockFlags, '--timeout']) if (given.has(f) && !accepts.includes(f)) throw new UsageError(`${cmd} does not take ${f}`);
  if (cmd === 'lock' || cmd === 'release') {
    if (!o.runId) throw new UsageError('--run-id is required');
    if (!given.has('--port')) throw new UsageError('--port is required');
    for (const f of ['--evidence', '--worktree']) if (given.has(f)) throw new UsageError(`${cmd} does not take ${f}`);
  } else if (cmd !== 'reap' && !o.evidence) throw new UsageError('--evidence is required');
  if (cmd === 'start') {
    if (!o.worktree) throw new UsageError('--worktree is required');
    if (!existsSync(o.worktree)) throw new UsageError(`worktree does not exist: ${o.worktree}`);
    if (!o.command.length) throw new UsageError('a command is required after --');
  } else if (o.command.length) throw new UsageError(`${cmd} takes no command`);
  return o;
}

export async function main(argv, sys = makeSys(), env = process.env) {
  const o = parseArgs(argv, env);
  if (o.cmd === 'start') return cmdStart(sys, o);
  if (o.cmd === 'stop') return cmdStop(sys, o);
  if (o.cmd === 'lock') return cmdLock(sys, o);
  if (o.cmd === 'release') return cmdRelease(sys, o);
  return cmdReap(sys, o);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2))));
  } catch (e) {
    if (e instanceof UsageError) {
      console.log(JSON.stringify({ ok: false, reason: 'usage', message: e.message }));
      process.exit(2);
    }
    if (e instanceof LockTimeoutError) {
      console.log(JSON.stringify({ ok: false, reason: 'port-locked', port: e.port, holder: e.holder, waited_s: e.waitedS }));
      process.exit(3);
    }
    if (e instanceof RefusedError) {
      console.log(JSON.stringify({ ok: false, reason: e.reason, ...e.detail }));
      process.exit(2);
    }
    console.error(`dev-server failed: ${e?.message || e}`);
    process.exit(1);
  }
}
