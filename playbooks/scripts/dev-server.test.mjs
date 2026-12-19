import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { lockName } from './pick-up.mjs';
import {
  LOOKUP_TIMEOUT_MS, LockTimeoutError, RefusedError, UsageError, cmdLock, cmdRelease, descendsFrom, isLauncher, isNeverKill, cmdReap, cmdStart, cmdStop, isInside, isLiveClaim, isNodeFamily, killTree,
  lockMatchesWorktree, main, makeSys, parseArgs, parseLsofCwd, parseLsofPids, parsePs, takeOverStale, TAKEOVER_MUTEX_MS, TAKEOVER_POLL_MS,
} from './dev-server.mjs';

const SCRIPT = fileURLToPath(new URL('./dev-server.mjs', import.meta.url));
const T0 = Date.parse('2026-12-03T12:00:00Z');
const WT_ROOT = '/home/u/.factory/worktrees';

// The real tree seen on 2026-12-03, plus a shell above it.
const REAL_TREE = [
  { pid: 1, ppid: 0, command: '/sbin/launchd' },
  { pid: 90, ppid: 1, command: '-zsh' },
  { pid: 100, ppid: 1, command: 'node /opt/pnpm/bin/pnpm.cjs exec next dev --turbo -p 3000 --hostname 0.0.0.0' },
  { pid: 101, ppid: 100, command: 'node ./node_modules/.bin/../next/dist/bin/next dev --turbo -p 3000 --hostname 0.0.0.0' },
  { pid: 102, ppid: 101, command: 'next-server (v16.4.5)' },
  { pid: 103, ppid: 102, command: '/x/node_modules/workerd/bin/workerd serve --binary' },
  { pid: 500, ppid: 1, command: '/usr/bin/other' },
];

// A fake machine: a process table, a listener map, cwds, and a clock that sleep() advances.
function fakeWorld({ table = REAL_TREE, listening = { 3000: [102] }, cwds = { 102: '/Users/me/code/frontend' }, stubborn = [], selfPid = 9999 } = {}) {
  const w = {
    table: table.map((r) => ({ ...r })), listening: { ...listening }, cwds: { ...cwds }, t: T0, kills: [], spawned: [], selfPid,
  };
  const dead = (pid) => !w.table.some((r) => r.pid === pid);
  w.sys = {
    listeners: (port) => (w.listening[port] ?? []).filter((p) => !dead(p)),
    cwdOf: (pid) => w.cwds[pid],
    ps: () => w.table.map((r) => ({ ...r })),
    kill(pid, signal) {
      w.kills.push([pid, signal]);
      if (signal === 'SIGKILL' || !stubborn.includes(pid)) w.table = w.table.filter((r) => r.pid !== pid);
    },
    alive: (pid) => !dead(pid),
    now: () => w.t,
    probes: 0,
    probe: async () => { w.sys.probes += 1; return w.sys.probes > (w.probeMisses ?? 0) ? 200 : undefined; },
    readLog: () => 'boom from the log',
    sleep: async (ms) => { w.t += ms; },
    selfPid,
    spawnDetached(command, cwd) {
      const pid = 700 + w.spawned.length;
      w.spawned.push({ command, cwd, pid });
      w.table.push({ pid, ppid: 1, command: command.join(' ') });
      w.cwds[pid] = cwd;
      w.listening[w.port ?? 3000] = [pid];
      return { pid, error: undefined };
    },
  };
  return w;
}

// Every folder tmp() makes goes in madeFolders. The last `after` of the file removes them (see after(cleanup)
// below), also when a test fails. A scenario that starts a server also tracks its root with trackRoot(), so
// cleanup() reads the pids from the root before the folder is removed.
const madeFolders = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-server-test-'));
  madeFolders.push(dir);
  return dir;
};
const opts = (over = {}) => ({
  port: 3000, timeoutS: 5, graceMs: 1000, worktrees: WT_ROOT, locks: '/nonexistent', ports: '/nonexistent', command: ['pnpm', 'dev'], ...over,
});

test('parsers read ps and lsof field output', () => {
  assert.deepEqual(parsePs('  10     1 /bin/zsh -l\n 11 10 node x.js\n'), [
    { pid: 10, ppid: 1, command: '/bin/zsh -l' }, { pid: 11, ppid: 10, command: 'node x.js' },
  ]);
  assert.deepEqual(parseLsofPids('p102\ncnext-server\nf21\np102\np7\n'), [102, 7]);
  assert.equal(parseLsofCwd('p102\nfcwd\nn/Users/me/code\n'), '/Users/me/code');
  assert.equal(parseLsofCwd(''), undefined);
});

test('isNodeFamily accepts node-family commands and nothing else', () => {
  for (const c of ['node x.js', '/usr/local/bin/node x', 'next-server (v16.4.5)', 'pnpm dev', 'bun run dev', 'vite']) {
    assert.equal(isNodeFamily(c), true, c);
  }
  for (const c of ['/bin/zsh', '-zsh', '/sbin/launchd', 'workerd serve', '/Applications/Google Chrome.app/x', 'com.docker.backend', 'OrbStack Helper', '']) {
    assert.equal(isNodeFamily(c), false, c);
  }
});

test('killTree takes the listener, node ancestors and all descendants', () => {
  assert.deepEqual(killTree(REAL_TREE, 102, 9999).sort(), [100, 101, 102, 103]);
});

test('killTree stops at a shell parent and at pid 1', () => {
  const table = [
    { pid: 1, ppid: 0, command: '/sbin/launchd' },
    { pid: 20, ppid: 1, command: '-zsh' },
    { pid: 21, ppid: 20, command: 'node ./next dev' },
    { pid: 22, ppid: 21, command: 'next-server (v16)' },
    { pid: 23, ppid: 20, command: 'sleep 100' },
  ];
  assert.deepEqual(killTree(table, 22, 9999).sort(), [21, 22]);
  assert.deepEqual(killTree([{ pid: 1, ppid: 0, command: 'node' }, { pid: 5, ppid: 1, command: 'node a' }], 5, 9999), [5]);
});

test('killTree skips never-kill commands and the script itself', () => {
  const table = [
    { pid: 1, ppid: 0, command: '/sbin/launchd' },
    { pid: 30, ppid: 1, command: 'node dev' },
    { pid: 31, ppid: 30, command: '/Applications/Google Chrome.app/Contents/Helper' },
    { pid: 32, ppid: 31, command: 'node child-of-chrome' },
    { pid: 33, ppid: 30, command: 'node ok' },
  ];
  assert.deepEqual(killTree(table, 30, 9999).sort(), [30, 33]);
  // The caller sits under the server's parent: the walk stops below it and never kills it.
  const caller = [
    { pid: 1, ppid: 0, command: '/sbin/launchd' },
    { pid: 50, ppid: 1, command: 'node runner' },
    { pid: 51, ppid: 50, command: 'node dev-server.mjs stop' },
    { pid: 52, ppid: 50, command: 'next-server (v16)' },
    { pid: 53, ppid: 52, command: 'workerd serve' },
  ];
  assert.deepEqual(killTree(caller, 52, 51).sort(), [52, 53]);
});

test('start refuses when a non-node process holds the port, and kills nothing', async () => {
  for (const command of ['/Applications/Google Chrome.app/Contents/Helper (Network)', 'com.docker.backend run', 'OrbStack Helper']) {
    const w = fakeWorld({ table: [{ pid: 1, ppid: 0, command: 'launchd' }, { pid: 40, ppid: 1, command }], listening: { 3000: [40] } });
    const evidence = tmp();
    await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: evidence })), (e) => e instanceof RefusedError && e.reason === 'port-held-by-non-node' && e.detail.pid === 40);
    assert.deepEqual(w.kills, []);
    assert.equal(existsSync(join(evidence, 'dev-server-takeover.json')), false);
    rmSync(evidence, { recursive: true });
  }
});

test('start refuses when one of several listeners is not node', async () => {
  const table = [...REAL_TREE, { pid: 41, ppid: 1, command: 'com.docker.backend' }];
  const w = fakeWorld({ table, listening: { 3000: [102, 41] } });
  const evidence = tmp();
  await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: evidence })), RefusedError);
  assert.deepEqual(w.kills, []);
  rmSync(evidence, { recursive: true });
});

test('start takes over a non-factory node server and records it', async () => {
  const w = fakeWorld();
  const evidence = tmp();
  const r = await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  assert.equal(r.ok, true);
  assert.equal(r.took_over.length, 1);
  assert.equal(r.took_over[0].pid, 102);
  assert.equal(r.took_over[0].cwd, '/Users/me/code/frontend');
  assert.match(r.took_over[0].command, /next-server/);
  const rec = JSON.parse(readFileSync(join(evidence, 'dev-server-takeover.json'), 'utf8'));
  assert.equal(rec.length, 1);
  assert.equal(rec[0].pid, 102);
  assert.match(rec[0].killed_at, /^2026-12-03T12:/);
  for (const pid of [100, 101, 102, 103]) assert.ok(w.kills.some(([p, s]) => p === pid && s === 'SIGTERM'), `SIGTERM ${pid}`);
  assert.ok(!w.kills.some(([p]) => p === 500 || p === 90));
  assert.deepEqual(w.spawned.map((s) => [s.command, s.cwd]), [[['pnpm', 'dev'], '/wt/run']]);
  const state = JSON.parse(readFileSync(join(evidence, 'dev-server.json'), 'utf8'));
  assert.equal(state.listener_pid, 700);
  assert.equal(state.port, 3000);
  assert.equal(state.command, 'pnpm dev');
  rmSync(evidence, { recursive: true });
});

test('start appends to the takeover file and never overwrites it', async () => {
  const evidence = tmp();
  writeFileSync(join(evidence, 'dev-server-takeover.json'), JSON.stringify([{ pid: 1, command: 'old', cwd: '/x', killed_at: 'then' }]));
  const w = fakeWorld();
  await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  const rec = JSON.parse(readFileSync(join(evidence, 'dev-server-takeover.json'), 'utf8'));
  assert.deepEqual(rec.map((e) => e.pid), [1, 102]);
  rmSync(evidence, { recursive: true });
});

test('start kills a factory-worktree server and reports it without the takeover file', async () => {
  const cwd = `${WT_ROOT}/codyssey-frontend-1040`;
  const w = fakeWorld({ cwds: { 102: cwd } });
  const evidence = tmp();
  const r = await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  assert.deepEqual(r.took_over, []);
  assert.equal(r.killed_factory.length, 1);
  assert.equal(r.killed_factory[0].cwd, cwd);
  assert.equal(existsSync(join(evidence, 'dev-server-takeover.json')), false);
  rmSync(evidence, { recursive: true });
});

test('start escalates to SIGKILL for a pid that ignores SIGTERM', async () => {
  const w = fakeWorld({ stubborn: [102] });
  const evidence = tmp();
  await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  assert.ok(w.kills.some(([p, s]) => p === 102 && s === 'SIGKILL'));
  rmSync(evidence, { recursive: true });
});

test('start stops its own earlier server first, without a takeover record', async () => {
  const evidence = tmp();
  const w = fakeWorld({ listening: {}, cwds: {} });
  await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  const first = JSON.parse(readFileSync(join(evidence, 'dev-server.json'), 'utf8'));
  const r = await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  assert.deepEqual(r.stopped_earlier.sort(), first.pids.sort());
  assert.deepEqual(r.took_over, []);
  assert.equal(existsSync(join(evidence, 'dev-server-takeover.json')), false);
  rmSync(evidence, { recursive: true });
});

test('start kills what it spawned and fails when the port never listens', async () => {
  const w = fakeWorld({ listening: {} });
  w.sys.spawnDetached = (command, cwd) => {
    w.table.push({ pid: 800, ppid: 1, command: command.join(' ') });
    return { pid: 800, error: undefined };
  };
  const evidence = tmp();
  await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: '/wt/run', timeoutS: 2 })), /did not listen/);
  assert.ok(w.kills.some(([p]) => p === 800));
  assert.equal(existsSync(join(evidence, 'dev-server.json')), false);
  rmSync(evidence, { recursive: true });
});

test('#309: start kills the spawned process group and rethrows when a lookup times out after the spawn', async () => {
  for (const stubbornGroup of [false, true]) {
    const w = fakeWorld({ listening: {} });
    const timeout = new RefusedError('lookup-timeout', { command: 'lsof -nP', timeout_s: 60 });
    let group = true;
    w.sys.spawnDetached = (command) => {
      w.table.push({ pid: 800, ppid: 1, command: command.join(' ') });
      return { pid: 800, error: undefined };
    };
    // The group is a negative pid: the fake keeps it alive after SIGTERM when stubborn.
    w.sys.kill = (pid, signal) => {
      w.kills.push([pid, signal]);
      if (pid === -800 && (signal === 'SIGKILL' || !stubbornGroup)) group = false;
    };
    w.sys.alive = (pid) => (pid === -800 ? group : true);
    // Lookups before the spawn (stop, takeover) succeed; the first one after it times out.
    let spawnedYet = false;
    const spawn = w.sys.spawnDetached;
    w.sys.spawnDetached = (...args) => { spawnedYet = true; return spawn(...args); };
    w.sys.listeners = () => { if (spawnedYet) throw timeout; return []; };
    const evidence = tmp();
    await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' })), (e) => e === timeout);
    assert.deepEqual(w.kills, stubbornGroup ? [[-800, 'SIGTERM'], [-800, 'SIGKILL']] : [[-800, 'SIGTERM']]);
    assert.equal(existsSync(join(evidence, 'dev-server.json')), false);
    rmSync(evidence, { recursive: true });
  }
});

test('#309: a failing group kill does not replace the lookup-timeout error, and an unknown pid skips the kill', async () => {
  const timeout = new RefusedError('lookup-timeout', {});
  for (const pid of [800, undefined]) {
    const w = fakeWorld({ listening: {} });
    w.sys.spawnDetached = () => ({ pid, error: undefined });
    w.sys.kill = (p, signal) => { w.kills.push([p, signal]); throw new Error('EPERM'); };
    // Lookups before the spawn (stop, takeover) succeed; the first one after it times out.
    let spawnedYet = false;
    const spawn = w.sys.spawnDetached;
    w.sys.spawnDetached = (...args) => { spawnedYet = true; return spawn(...args); };
    w.sys.listeners = () => { if (spawnedYet) throw timeout; return []; };
    const evidence = tmp();
    await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' })), (e) => e === timeout);
    assert.deepEqual(w.kills, pid ? [[-800, 'SIGTERM']] : []);
    rmSync(evidence, { recursive: true });
  }
});

test('stop with no state file or only dead pids is a no-op', async () => {
  const evidence = tmp();
  const w = fakeWorld({ listening: {} });
  assert.deepEqual(await cmdStop(w.sys, opts({ evidence })), { ok: true, stopped: [] });
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [4242], commands: { 4242: 'node gone' }, cwd: '/wt/run' }));
  assert.deepEqual(await cmdStop(w.sys, opts({ evidence })), { ok: true, stopped: [] });
  assert.equal(existsSync(join(evidence, 'dev-server.json')), false);
  assert.deepEqual(await cmdStop(w.sys, opts({ evidence })), { ok: true, stopped: [] });
  assert.deepEqual(w.kills, []);
  rmSync(evidence, { recursive: true });
});

test('stop skips a recorded pid that now runs a different command', async () => {
  const evidence = tmp();
  const w = fakeWorld({ listening: {} });
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [500], commands: { 500: 'node old-server' }, cwd: '/wt/run' }));
  const r = await cmdStop(w.sys, opts({ evidence }));
  assert.deepEqual(r.stopped, []);
  assert.deepEqual(w.kills, []);
  rmSync(evidence, { recursive: true });
});

test('stop also kills a listener in the recorded cwd that is missing from the record', async () => {
  const evidence = tmp();
  const w = fakeWorld({ cwds: { 102: '/wt/run' } });
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [], commands: {}, cwd: '/wt/run' }));
  const r = await cmdStop(w.sys, opts({ evidence }));
  assert.deepEqual(r.stopped.sort(), [100, 101, 102, 103]);
  rmSync(evidence, { recursive: true });
});

test('stop leaves a listener in another cwd alone', async () => {
  const evidence = tmp();
  const w = fakeWorld();
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [], commands: {}, cwd: '/wt/run' }));
  const r = await cmdStop(w.sys, opts({ evidence }));
  assert.deepEqual(r.stopped, []);
  assert.deepEqual(w.kills, []);
  rmSync(evidence, { recursive: true });
});

function lockDir(locks, name, claimedAt) {
  mkdirSync(join(locks, name), { recursive: true });
  if (claimedAt) writeFileSync(join(locks, name, 'claim.json'), JSON.stringify({ claimed_at: claimedAt }));
}
const wtWorld = () => fakeWorld({ cwds: { 102: `${WT_ROOT}/codyssey-frontend-1040/apps/web` } });

test('reap kills a factory server with no claim, a stale claim or an unreadable claim', async () => {
  const stale = new Date(T0 - 5 * 3600 * 1000).toISOString();
  for (const setup of [() => {}, (l) => lockDir(l, 'codysseydev-codyssey-frontend-1040', stale), (l) => lockDir(l, 'codysseydev-codyssey-frontend-1040', undefined)]) {
    const locks = tmp();
    setup(locks);
    const w = wtWorld();
    const r = await cmdReap(w.sys, opts({ locks }));
    assert.deepEqual(r.reaped.sort(), [100, 101, 102, 103]);
    assert.equal(r.worktree, 'codyssey-frontend-1040');
    assert.deepEqual(w.sys.listeners(3000), []);
    rmSync(locks, { recursive: true });
  }
});

test('reap leaves a server alone while the claim is live', async () => {
  const locks = tmp();
  lockDir(locks, 'codysseydev-codyssey-frontend-1040', new Date(T0 - 3 * 3600 * 1000).toISOString());
  lockDir(locks, 'codysseydev-codyssey-frontend-1041', new Date(T0 - 9 * 3600 * 1000).toISOString());
  const w = wtWorld();
  const r = await cmdReap(w.sys, opts({ locks }));
  assert.deepEqual(r.reaped, []);
  assert.equal(r.reason, 'live-claim');
  assert.deepEqual(w.kills, []);
  rmSync(locks, { recursive: true });
});

test('reap ignores a claim for another issue', async () => {
  const locks = tmp();
  lockDir(locks, 'codysseydev-codyssey-frontend-1041', new Date(T0).toISOString());
  const w = wtWorld();
  const r = await cmdReap(w.sys, opts({ locks }));
  assert.equal(r.reaped.length, 4);
  rmSync(locks, { recursive: true });
});

test('#235: reap kills a factory server whose only claim is more than 4 hours ahead, and leaves one an hour ahead alone', async () => {
  const kept = tmp();
  lockDir(kept, 'codysseydev-codyssey-frontend-1040', new Date(T0 + 3600 * 1000).toISOString());
  const wk = wtWorld();
  const rk = await cmdReap(wk.sys, opts({ locks: kept }));
  assert.deepEqual([rk.reaped, rk.reason], [[], 'live-claim']);
  assert.deepEqual(wk.kills, []);
  rmSync(kept, { recursive: true });
  const taken = tmp();
  lockDir(taken, 'codysseydev-codyssey-frontend-1040', new Date(T0 + 4 * 3600 * 1000 + 1000).toISOString());
  const wt = wtWorld();
  const rt = await cmdReap(wt.sys, opts({ locks: taken }));
  assert.deepEqual(rt.reaped.sort(), [100, 101, 102, 103]);
  rmSync(taken, { recursive: true });
});

test('reap leaves a non-factory listener alone and exits ok when nothing listens', async () => {
  const w = fakeWorld();
  const r = await cmdReap(w.sys, opts());
  assert.deepEqual(r.reaped, []);
  assert.equal(r.reason, 'not-a-factory-worktree');
  assert.deepEqual(w.kills, []);
  const none = fakeWorld({ listening: {} });
  assert.deepEqual(await cmdReap(none.sys, opts()), { ok: true, reaped: [], reason: 'nothing-listening' });
});

test('reap refuses when a non-node process holds the port', async () => {
  const w = fakeWorld({ table: [{ pid: 1, ppid: 0, command: 'launchd' }, { pid: 40, ppid: 1, command: 'com.docker.backend' }], listening: { 3000: [40] } });
  await assert.rejects(cmdReap(w.sys, opts()), RefusedError);
  assert.deepEqual(w.kills, []);
});

test('helpers: path and claim rules', () => {
  assert.equal(isInside('/a/b/c', '/a/b'), true);
  assert.equal(isInside('/a/bc', '/a/b'), false);
  assert.equal(isInside(undefined, '/a/b'), false);
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-frontend-1040', 'codyssey-frontend-1040'), true);
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-frontend-1040', 'frontend-104'), false);
  assert.equal(isLiveClaim(new Date(T0 - 4 * 3600 * 1000).toISOString(), T0), true);
  assert.equal(isLiveClaim(new Date(T0 - 4 * 3600 * 1000 - 1000).toISOString(), T0), false);
  assert.equal(isLiveClaim('nope', T0), false);
});

test('#235: isLiveClaim judges claimed_at by its distance from now in both directions', () => {
  assert.equal(isLiveClaim(new Date(T0 + 4 * 3600 * 1000).toISOString(), T0), true);
  assert.equal(isLiveClaim(new Date(T0 - 4 * 3600 * 1000).toISOString(), T0), true);
  assert.equal(isLiveClaim(new Date(T0 + 4 * 3600 * 1000 + 1000).toISOString(), T0), false);
});

test('parseArgs defaults and usage errors', () => {
  const env = { HOME: '/h' };
  const wt = tmp();
  const o = parseArgs(['start', '--worktree', wt, '--evidence', '/e', '--timeout', '30', '--', 'pnpm', 'dev', '--port', '3000'], env);
  assert.deepEqual([o.port, o.timeoutS, o.command], [3000, 30, ['pnpm', 'dev', '--port', '3000']]);
  assert.equal(o.worktrees, '/h/.factory/worktrees');
  assert.equal(parseArgs(['reap'], env).locks, '/h/.factory/locks');
  for (const argv of [[], ['nope'], ['start', '--evidence', '/e', '--', 'x'], ['start', '--worktree', wt, '--evidence', '/e'], ['stop'],
    ['stop', '--evidence', '/e', '--bogus'], ['stop', '--evidence', '/e', '--port', 'abc'], ['stop', '--evidence', '/e', '--', 'x'],
    ['start', '--worktree', '/does/not/exist', '--evidence', '/e', '--', 'x']]) {
    assert.throws(() => parseArgs(argv, env), UsageError, argv.join(' '));
  }
  rmSync(wt, { recursive: true });
});


// ---------- review fixes ----------

test('reap: attempt and archive worktrees of a claimed issue are not reaped', async () => {
  for (const wt of ['codyssey-frontend-1052', 'codyssey-frontend-1052-a2', 'codyssey-frontend-1052-archive', 'codyssey-frontend-1052-a3-archive']) {
    const locks = tmp();
    lockDir(locks, 'codysseydev-codyssey-frontend-1052', new Date(T0 - 3600 * 1000).toISOString());
    const w = fakeWorld({ cwds: { 102: `${WT_ROOT}/${wt}` } });
    const r = await cmdReap(w.sys, opts({ locks }));
    assert.equal(r.reason, 'live-claim', wt);
    assert.deepEqual(w.kills, []);
    rmSync(locks, { recursive: true });
  }
});

test('lockMatchesWorktree handles the real worktree and lock names', () => {
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-frontend-1030', 'codyssey-frontend-1030-archive'), true);
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-skills-26', 'codyssey-skills-26-a2'), true);
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-969', 'codysseydev-codyssey-969'), true);
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-frontend-1052', 'codyssey-frontend-105'), false);
  assert.equal(lockMatchesWorktree('codysseydev-codyssey-frontend-1053', 'codyssey-frontend-1052-a2'), false);
});

test('start fails at once when the spawned command exits, with the log tail', async () => {
  const w = fakeWorld({ listening: {} });
  w.sys.spawnDetached = () => ({ pid: 800, error: undefined, exit: { code: 1, signal: null } });
  const evidence = tmp();
  await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: '/wt/run', timeoutS: 600 })), /exited at once \(code 1.*boom from the log/);
  assert.ok(w.t - T0 < 1000, 'did not wait out the timeout');
  assert.equal(existsSync(join(evidence, 'dev-server.json')), false);
  rmSync(evidence, { recursive: true });
});

test('start rejects a listener that is not the spawned pid or its descendant', async () => {
  const w = fakeWorld({ listening: {}, cwds: {} });
  w.sys.spawnDetached = (command) => {
    w.table.push({ pid: 800, ppid: 1, command: command.join(' ') });
    w.table.push({ pid: 801, ppid: 1, command: 'node unrelated-server.js' });
    w.listening[3000] = [801];
    return { pid: 800, error: undefined };
  };
  const evidence = tmp();
  await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' })), /held by pid 801, which the run did not spawn/);
  assert.ok(w.kills.some(([p]) => p === 800));
  assert.ok(!w.kills.some(([p]) => p === 801));
  assert.equal(existsSync(join(evidence, 'dev-server.json')), false);
  rmSync(evidence, { recursive: true });
});

test('start accepts a descendant of the spawned pid as the listener', async () => {
  const w = fakeWorld({ listening: {}, cwds: {} });
  w.sys.spawnDetached = (command, cwd) => {
    w.table.push({ pid: 800, ppid: 1, command: 'node /x/pnpm.cjs dev' }, { pid: 801, ppid: 800, command: 'next-server (v16)' });
    w.cwds[801] = cwd;
    w.listening[3000] = [801];
    return { pid: 800, error: undefined };
  };
  const evidence = tmp();
  const r = await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  assert.equal(r.listener_pid, 801);
  assert.deepEqual(r.pids.sort(), [800, 801]);
  rmSync(evidence, { recursive: true });
});

test('start polls the HTTP probe until any status comes back', async () => {
  const w = fakeWorld({ listening: {}, cwds: {} });
  w.probeMisses = 2;
  const evidence = tmp();
  await cmdStart(w.sys, opts({ evidence, worktree: '/wt/run' }));
  assert.equal(w.sys.probes, 3);
  assert.ok(existsSync(join(evidence, 'dev-server.json')));
  rmSync(evidence, { recursive: true });
});

test('start fails and kills the server when the port listens but never answers HTTP', async () => {
  const w = fakeWorld({ listening: {}, cwds: {} });
  w.probeMisses = Infinity;
  const evidence = tmp();
  await assert.rejects(cmdStart(w.sys, opts({ evidence, worktree: '/wt/run', timeoutS: 3 })), /listens but gave no HTTP response/);
  assert.ok(w.kills.some(([p]) => p === 700));
  assert.equal(existsSync(join(evidence, 'dev-server.json')), false);
  rmSync(evidence, { recursive: true });
});

test('stop kills a recorded pid only when it is node-family or descends from the recorded root', async () => {
  const evidence = tmp();
  const table = [
    { pid: 1, ppid: 0, command: '/sbin/launchd' },
    { pid: 200, ppid: 1, command: 'node /x/pnpm.cjs dev' },
    { pid: 201, ppid: 200, command: 'workerd serve' },
    { pid: 300, ppid: 1, command: '/usr/bin/other-thing' },
    { pid: 301, ppid: 1, command: 'node standalone.js' },
  ];
  const w = fakeWorld({ table, listening: {}, cwds: {} });
  const commands = Object.fromEntries(table.map((r) => [r.pid, r.command]));
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ root_pid: 200, pids: [200, 201, 300, 301], commands, cwd: '/wt/run' }));
  const r = await cmdStop(w.sys, opts({ evidence }));
  assert.deepEqual(r.stopped.sort(), [200, 201, 301]);
  assert.ok(!w.kills.some(([p]) => p === 300));
  rmSync(evidence, { recursive: true });
});

test('a pid whose command changed since the tree was built is not signalled', async () => {
  const evidence = tmp();
  const w = fakeWorld({ cwds: { 102: '/wt/run' } });
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [], commands: {}, cwd: '/wt/run' }));
  const real = w.sys.ps;
  let calls = 0;
  w.sys.ps = () => {
    calls += 1;
    return real().map((r) => (calls > 1 && r.pid === 103 ? { ...r, command: 'python3 reused-pid.py' } : r));
  };
  await cmdStop(w.sys, opts({ evidence }));
  assert.ok(!w.kills.some(([p]) => p === 103), 'reused pid left alone');
  assert.ok(w.kills.some(([p]) => p === 102));
  rmSync(evidence, { recursive: true });
});

test('a pid whose command changed before SIGKILL is not killed', async () => {
  const evidence = tmp();
  const w = fakeWorld({ cwds: { 102: '/wt/run' }, stubborn: [102] });
  writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [], commands: {}, cwd: '/wt/run' }));
  const real = w.sys.ps;
  let calls = 0;
  w.sys.ps = () => {
    calls += 1;
    return real().map((r) => (calls > 2 && r.pid === 102 ? { ...r, command: 'python3 reused-pid.py' } : r));
  };
  await cmdStop(w.sys, opts({ evidence, graceMs: 300 })).catch(() => {});
  assert.ok(w.kills.some(([p, sig]) => p === 102 && sig === 'SIGTERM'));
  assert.ok(!w.kills.some(([p, sig]) => p === 102 && sig === 'SIGKILL'));
  rmSync(evidence, { recursive: true });
});

test('ancestor walk climbs only through launchers', () => {
  const table = [
    { pid: 1, ppid: 0, command: '/sbin/launchd' },
    { pid: 60, ppid: 1, command: 'node /x/node_modules/concurrently/dist/bin/concurrently.js "next dev" "vite"' },
    { pid: 61, ppid: 60, command: 'node ./node_modules/.bin/../next/dist/bin/next dev -p 3000' },
    { pid: 62, ppid: 61, command: 'next-server (v16.4.5)' },
    { pid: 63, ppid: 60, command: 'node ./node_modules/.bin/vite --port 5173' },
  ];
  assert.deepEqual(killTree(table, 62, 9999).sort(), [61, 62]);
  const turbo = table.map((r) => (r.pid === 60 ? { ...r, command: 'turbo run dev' } : r));
  assert.deepEqual(killTree(turbo, 62, 9999).sort(), [61, 62]);
  const supervisor = table.map((r) => (r.pid === 60 ? { ...r, command: 'node supervisor.js' } : r));
  assert.deepEqual(killTree(supervisor, 62, 9999).sort(), [61, 62]);
  assert.deepEqual(killTree(REAL_TREE, 102, 9999).sort(), [100, 101, 102, 103]);
});

test('isLauncher and descendsFrom', () => {
  for (const c of ['pnpm dev', 'node /opt/pnpm/bin/pnpm.cjs exec next dev', 'node ./next/dist/bin/next dev', 'npx next dev', 'npm run dev']) assert.equal(isLauncher(c), true, c);
  for (const c of ['node server.js', 'turbo run dev', 'node /x/concurrently.js', '-zsh', 'bun run dev']) assert.equal(isLauncher(c), false, c);
  const byPid = new Map(REAL_TREE.map((r) => [r.pid, r]));
  assert.equal(descendsFrom(byPid, 103, 100), true);
  assert.equal(descendsFrom(byPid, 100, 100), true);
  assert.equal(descendsFrom(byPid, 500, 100), false);
});

test('name matching uses the executable, not paths or arguments', () => {
  // Paths and arguments that mention a browser or Docker do not cause a refusal.
  assert.equal(isNodeFamily('node /Users/me/chrome-extension/node_modules/.bin/next dev'), true);
  assert.equal(isNodeFamily('node /Users/me/docker-compose-app/node_modules/.bin/vite --open chrome'), true);
  assert.equal(isNodeFamily('/Users/me/My Projects/dockerfiles/node_modules/.bin/next dev'), false, 'spaces in the executable path stay a refusal');
  assert.equal(isNeverKill('node /Users/me/chrome/server.js'), false);
  assert.equal(isNodeFamily('next-server (v16.4.5)'), true);
  assert.equal(isNodeFamily('node /opt/pnpm/bin/pnpm.cjs exec next dev'), true);
  // Browsers and Docker are matched by executable or bundle name.
  for (const c of [
    '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Network).app/Contents/MacOS/Google Chrome Helper (Network) --type=utility',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Arc.app/Contents/MacOS/Arc',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Opera.app/Contents/MacOS/Opera',
    '/Applications/Firefox.app/Contents/MacOS/firefox',
    '/Applications/Safari.app/Contents/MacOS/Safari',
    '/Applications/OrbStack.app/Contents/MacOS/OrbStack Helper',
    'com.docker.backend run',
  ]) {
    assert.equal(isNeverKill(c), true, c);
    assert.equal(isNodeFamily(c), false, c);
  }
  assert.equal(isNeverKill('node /srv/arc/server.js'), false);
  assert.equal(isNeverKill('/usr/bin/search-indexer'), false);
});

// ---------- real processes ----------

const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => res(port));
  });
});

const cli = (args, factoryHome) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 180_000, env: { ...process.env, FACTORY_HOME: factoryHome } });
  return { code: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout) : undefined, err: r.stderr };
};

// Everything a real-process test starts or creates is recorded here. cleanup() runs when a scenario ends,
// by return or by a throwing assertion, and once more when the file ends.
// A pid is stored with the command line it had when it was recorded, and is signalled only while it still has it.
const trackedPids = new Map();
const trackedRoots = new Set();
const commandOf = (pid) => {
  const r = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : undefined;
};
const record = (pid, command) => {
  if (Number.isInteger(pid) && pid > 1 && !trackedPids.has(pid)) trackedPids.set(pid, command ?? commandOf(pid));
};
const track = (...pids) => { for (const pid of pids) record(pid); };
const trackRoot = (dir) => { trackedRoots.add(dir); return dir; };
const present = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// The [pid, command] pairs that `start` wrote to dev-server.json in the folder or in a folder one level below it.
// The command is undefined when the file has none for that pid.
function statePids(dir) {
  let names = [];
  try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* no such folder */ }
  const pids = [];
  for (const file of [join(dir, 'dev-server.json'), ...names.map((n) => join(dir, n, 'dev-server.json'))]) {
    try {
      const state = JSON.parse(readFileSync(file, 'utf8'));
      for (const pid of state.pids) pids.push([pid, state.commands?.[pid] || undefined]);
    } catch { /* no state file, or not readable */ }
  }
  return pids;
}

// Never throws, so it cannot hide the failure that made a scenario end early.
function cleanup() {
  for (const dir of trackedRoots) {
    try { for (const [pid, command] of statePids(dir)) record(pid, command); } catch { /* nothing more to find */ }
  }
  for (const [pid, command] of trackedPids) {
    if (command === undefined || !present(pid) || commandOf(pid) !== command) continue;
    for (const target of [-pid, pid]) {
      try { process.kill(target, 'SIGKILL'); } catch { /* already gone, or not ours */ }
    }
  }
  for (const dir of trackedRoots) {
    try { rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error(`cleanup could not remove ${dir}: ${e.message}`); }
  }
  trackedPids.clear();
  trackedRoots.clear();
}
after(cleanup);
// Registered after after(cleanup), so it runs last: cleanup() needs the roots to read dev-server.json from,
// and node:test skips the later `after` hooks when one throws. Each removal has its own try/catch, so one
// folder that cannot be removed neither stops the others nor hides a test result.
after(() => {
  for (const dir of madeFolders) {
    try { rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error(`cleanup could not remove ${dir}: ${e.message}`); }
  }
  madeFolders.length = 0;
});

// The parent node process spawns a child that listens, so the tree has a parent and a listener child.
const SERVER = `
const { spawn } = require('node:child_process');
spawn(process.execPath, ['-e', "require('node:http').createServer((q,r)=>r.end('ok')).listen(Number(process.env.PORT),'127.0.0.1');setInterval(()=>{},1e6)"], { stdio: 'inherit' });
setInterval(() => {}, 1e6);
`;

// failAt names where the scenario throws on purpose: 'before-start', 'before-track' or 'after-start'.
async function runScenario({ failAt, seen = {} } = {}) {
  const port = await freePort();
  const root = trackRoot(tmp());
  try {
    const worktree = join(root, 'wt');
    const evidence = join(root, 'evidence');
    mkdirSync(worktree);
    // A script named pnpm.cjs makes the parent node process a launcher, like `node .../pnpm.cjs exec next dev`.
    const launcher = join(root, 'pnpm.cjs');
    writeFileSync(launcher, SERVER);
    process.env.PORT = String(port);
    Object.assign(seen, { port, root });
    const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
    const failHere = (point) => {
      if (failAt !== point) return;
      seen.aliveAtFailure = [seen.outsiderPid, ...(seen.startedPids ?? [])].filter(alive);
      throw new Error(`forced failure at ${point}`);
    };
    const common = ['--worktree', worktree, '--evidence', evidence, '--port', String(port), '--timeout', '30', '--worktrees', join(root, 'factory-worktrees')];

    // 1. A server the factory did not start holds the port: start takes it over.
    const outsider = spawnSync(process.execPath, ['-e', `
      const { spawn } = require('node:child_process');
      const c = spawn(process.execPath, ['-e', "require('node:http').createServer((q,r)=>r.end('x')).listen(Number(process.env.PORT),'127.0.0.1');setInterval(()=>{},1e6)"], { detached: true, stdio: 'ignore' });
      c.unref(); console.log(c.pid);`], { encoding: 'utf8' });
    const outsiderPid = Number(outsider.stdout.trim());
    seen.outsiderPid = outsiderPid;
    track(outsiderPid);
    for (let i = 0; i < 50 && !(await makeSys().listeners(port)).length; i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.ok(alive(outsiderPid), 'outsider server runs');
    failHere('before-start');

    const started = cli(['start', ...common, '--', process.execPath, launcher], root);
    assert.equal(started.code, 0, started.err);
    seen.startedPids = started.out.pids;
    failHere('before-track');
    track(...started.out.pids);
    failHere('after-start');
    assert.equal(started.out.took_over.length, 1);
    assert.equal(started.out.took_over[0].pid, outsiderPid);
    assert.equal(alive(outsiderPid), false, 'outsider is gone');
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
    const state = JSON.parse(readFileSync(join(evidence, 'dev-server.json'), 'utf8'));
    assert.ok(state.pids.length >= 2, 'parent and listener recorded');
    assert.ok(existsSync(join(evidence, 'dev-server.log')));
    assert.equal(JSON.parse(readFileSync(join(evidence, 'dev-server-takeover.json'), 'utf8'))[0].pid, outsiderPid);

    // 2. Reap leaves it alone: its cwd is outside the factory worktrees root.
    const reaped = cli(['reap', '--port', String(port), '--worktrees', join(root, 'factory-worktrees'), '--locks', join(root, 'locks')], root);
    assert.equal(reaped.code, 0);
    assert.deepEqual(reaped.out.reaped, []);
    assert.ok(state.pids.every(alive), 'still running after reap');

    // 3. Stop kills the whole tree and frees the port.
    const stopped = cli(['stop', '--evidence', evidence, '--port', String(port)], root);
    console.log('integration stop output:', JSON.stringify(stopped.out));
    assert.equal(stopped.code, 0, stopped.err);
    assert.deepEqual(stopped.out.stopped.sort(), [...state.pids].sort());
    for (const p of state.pids) assert.equal(alive(p), false, `pid ${p} gone`);
    assert.deepEqual(await makeSys().listeners(port), []);
    assert.equal(existsSync(join(evidence, 'dev-server.json')), false);

    // 4. Stop again is a no-op.
    const again = cli(['stop', '--evidence', evidence, '--port', String(port)], root);
    assert.equal(again.code, 0);
    assert.deepEqual(again.out, { ok: true, stopped: [] });

    // 5. Reap kills a leftover inside the factory worktrees root.
    const fwt = join(root, 'factory-worktrees', 'codyssey-frontend-1040');
    mkdirSync(fwt, { recursive: true });
    const left = cli(['start', '--worktree', fwt, '--evidence', join(root, 'e2'), '--port', String(port), '--timeout', '30', '--worktrees', join(root, 'factory-worktrees'), '--', process.execPath, launcher], root);
    assert.equal(left.code, 0, left.err);
    const leftPids = left.out.pids;
    track(...leftPids);
    const reaped2 = cli(['reap', '--port', String(port), '--worktrees', join(root, 'factory-worktrees'), '--locks', join(root, 'locks')], root);
    console.log('integration reap output:', JSON.stringify(reaped2.out));
    assert.equal(reaped2.code, 0);
    assert.deepEqual(reaped2.out.reaped.sort(), [...leftPids].sort());
    assert.ok(leftPids.length >= 2, 'launcher and listener both reaped');
    for (const p of leftPids) assert.equal(alive(p), false, `pid ${p} gone after reap`);
    assert.deepEqual(await makeSys().listeners(port), []);
  } finally {
    delete process.env.PORT;
    cleanup();
  }
}

test('integration: start, take over, stop and reap against real node processes', () => runScenario(), { timeout: 600_000 });

for (const point of ['before-start', 'before-track', 'after-start']) {
  test(`#344: a scenario that throws ${point} leaves no process, listener or temp folder behind`, async () => {
    const seen = {};
    try {
      await assert.rejects(runScenario({ failAt: point, seen }), { message: `forced failure at ${point}` });
      const live = point === 'before-start' ? [seen.outsiderPid] : seen.startedPids;
      assert.deepEqual([...seen.aliveAtFailure].sort(), [...live].sort(), 'the pids were running when the scenario threw');
      assert.ok(live.length > 0);
      // A killed process can stay visible for a moment until init reaps it.
      for (const pid of live) {
        for (let i = 0; i < 50 && present(pid); i += 1) await new Promise((r) => setTimeout(r, 100));
        assert.equal(present(pid), false, `pid ${pid} is gone`);
      }
      assert.deepEqual(await makeSys().listeners(seen.port), []);
      assert.equal(existsSync(seen.root), false, 'temp root is removed');
    } finally {
      cleanup();
    }
  }, { timeout: 600_000 });
}

test('#344: cleanup leaves a pid alone when its command line is no longer the recorded one', async () => {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  try {
    track(child.pid);
    trackedPids.set(child.pid, 'a command this pid did not have when it was recorded');
    cleanup();
    // A signalled child would exit within this time.
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null, 'the pid was not signalled');
    assert.equal(trackedPids.size, 0, 'the registry is emptied');
  } finally {
    child.kill('SIGKILL');
  }
});

test('#344: cleanup reports a folder it cannot remove and does not throw', { skip: process.getuid?.() === 0 && 'root can remove files inside a read-only folder' }, () => {
  const parent = tmp();
  const stuck = trackRoot(join(parent, 'stuck'));
  mkdirSync(stuck);
  writeFileSync(join(stuck, 'file'), 'x');
  const errors = mock.method(console, 'error', () => {});
  try {
    chmodSync(parent, 0o500);
    assert.doesNotThrow(cleanup);
    assert.match(String(errors.mock.calls[0]?.arguments[0]), /cleanup could not remove .*stuck/);
  } finally {
    errors.mock.restore();
    chmodSync(parent, 0o700);
    rmSync(parent, { recursive: true, force: true });
  }
});

// A lookup binary that ignores SIGTERM and never returns, plus one that exits 1 with no output.
// The stuck script writes its pid to <script>.pid so the test can check it and clean it up.
function stubBinary(name, body) {
  const file = join(tmp(), name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}
const STUCK = 'trap "" TERM\necho $$ > "$0.pid"\nwhile true; do sleep 1; done';
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function withStuck(fn) {
  const bin = stubBinary('stuck', STUCK);
  try {
    return await fn(bin);
  } finally {
    try {
      const pid = Number(readFileSync(`${bin}.pid`, 'utf8'));
      // The shell and its current sleep child both need to go.
      spawnSync('pkill', ['-KILL', '-P', String(pid)]);
      process.kill(pid, 'SIGKILL');
    } catch { /* never started or already gone */ }
  }
}

test('#309: a lookup that never returns is abandoned and refused as lookup-timeout', async () => {
  assert.equal(LOOKUP_TIMEOUT_MS, 60_000);
  await withStuck(async (bin) => {
    const sys = makeSys({ lsof: bin, ps: bin, lookupTimeoutMs: 300 });
    for (const [label, call] of [['listeners', () => sys.listeners(3000)], ['cwdOf', () => sys.cwdOf(123)], ['ps', () => sys.ps()]]) {
      const t0 = Date.now();
      await assert.rejects(call(), (e) => {
        assert.ok(e instanceof RefusedError, `${label} rejects with RefusedError`);
        assert.equal(e.reason, 'lookup-timeout');
        assert.equal(e.detail.timeout_s, 0.3);
        assert.ok(e.detail.command.startsWith(bin), e.detail.command);
        return true;
      });
      assert.ok(Date.now() - t0 < 3000, `${label} returned promptly`);
    }
    const stuckPid = Number(readFileSync(`${bin}.pid`, 'utf8'));
    assert.ok(pidAlive(stuckPid), 'the stuck child is abandoned, not waited for');
  });
});

test('#309: the lookup command line is reported', async () => {
  await withStuck(async (bin) => {
    const sys = makeSys({ lsof: bin, lookupTimeoutMs: 100 });
    await assert.rejects(sys.listeners(3000), (e) => {
      assert.equal(e.detail.command, `${bin} -nP -iTCP:3000 -sTCP:LISTEN -Fp`);
      return true;
    });
  });
});

test('#309: a non-zero exit with no output is still "nothing found", not an error', async () => {
  const bin = stubBinary('nomatch', 'exit 1');
  const sys = makeSys({ lsof: bin, ps: bin, lookupTimeoutMs: 5000 });
  assert.deepEqual(await sys.listeners(3000), []);
  assert.equal(await sys.cwdOf(1), undefined);
  assert.deepEqual(await sys.ps(), []);
});

test('#309: a lookup binary that cannot start gives an empty result', async () => {
  const sys = makeSys({ lsof: join(tmp(), 'missing'), lookupTimeoutMs: 5000 });
  assert.deepEqual(await sys.listeners(3000), []);
});

test('#309: reap and stop reject with lookup-timeout instead of reporting the port free', async () => {
  await withStuck(async (bin) => {
    const sys = makeSys({ lsof: bin, ps: bin, lookupTimeoutMs: 300 });
    const dir = tmp();
    await assert.rejects(main(['reap', '--worktrees', dir, '--locks', dir], sys, { HOME: '/h' }), (e) => e instanceof RefusedError && e.reason === 'lookup-timeout');
    const evidence = tmp();
    writeFileSync(join(evidence, 'dev-server.json'), JSON.stringify({ pids: [], commands: {}, cwd: dir }));
    await assert.rejects(main(['stop', '--evidence', evidence], sys, { HOME: '/h' }), (e) => e instanceof RefusedError && e.reason === 'lookup-timeout');
  });
});

test('main wires the commands through an injected system', async () => {
  const evidence = tmp();
  const w = fakeWorld({ listening: {} });
  assert.deepEqual(await main(['stop', '--evidence', evidence], w.sys, { HOME: '/h' }), { ok: true, stopped: [] });
  assert.deepEqual(await main(['reap', '--worktrees', '/nowhere', '--locks', '/nowhere'], w.sys, { HOME: '/h' }), { ok: true, reaped: [], reason: 'nothing-listening' });
  rmSync(evidence, { recursive: true });
});

const REPO = 'codysseydev/codyssey-frontend';
const UNUSED_PORT = 47311;
const H = 3600 * 1000;

function lockHome() {
  const home = tmp();
  const h = { home, locks: join(home, 'locks'), ports: join(home, 'ports') };
  mkdirSync(h.locks);
  return h;
}
function claim(h, runId, issue, claimedAt = new Date(T0).toISOString(), extra = {}) {
  const dir = join(h.locks, lockName(REPO, issue));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo: REPO, issue, action: 'implement', attempt: 1, run_id: runId, claimed_at: claimedAt, ...extra }));
  return dir;
}
const lockOpts = (h, runId, over = {}) => opts({ port: UNUSED_PORT, locks: h.locks, ports: h.ports, runId, lockWaitS: 1200, ...over });
const holderPath = (h) => join(h.ports, String(UNUSED_PORT), 'holder.json');
const readHolder = (h) => JSON.parse(readFileSync(holderPath(h), 'utf8'));
function lockWorld() {
  const w = fakeWorld({ listening: {} });
  w.port = UNUSED_PORT;
  w.sleeps = [];
  const sleep = w.sys.sleep;
  w.sys.sleep = async (ms) => {
    w.sleeps.push(ms);
    await sleep(ms);
    await w.onSleep?.();
  };
  return w;
}

test('first start with a run id takes the lock and writes holder.json with six fields', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  const evidence = tmp();
  const r = await cmdStart(w.sys, lockOpts(h, 'run-a', { evidence, worktree: evidence, lane: 'factory-pickup-frontend' }));
  assert.deepEqual(r.lock, { taken: true, run_id: 'run-a' });
  assert.deepEqual(readHolder(h), {
    run_id: 'run-a', lane: 'factory-pickup-frontend', repo: REPO, issue: 167, pid: process.ppid, taken_at: new Date(T0).toISOString(),
  });
  assert.equal(w.spawned.length, 1);
  rmSync(evidence, { recursive: true });
  rmSync(h.home, { recursive: true });
});

test('the same run id takes the lock again without waiting and keeps taken_at', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  const first = await cmdLock(w.sys, lockOpts(h, 'run-a'));
  w.t += 60_000;
  const again = await cmdLock(w.sys, lockOpts(h, 'run-a', { lane: 'other' }));
  assert.equal(first.taken, true);
  assert.equal(again.taken, false);
  assert.deepEqual(w.sleeps, []);
  assert.equal(readHolder(h).taken_at, new Date(T0).toISOString());
  assert.equal(readHolder(h).lane, null);
  rmSync(h.home, { recursive: true });
});

test('lock writes holder.json and spawns, kills and probes nothing', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  const boom = (name) => () => { throw new Error(`${name} must not be called`); };
  Object.assign(w.sys, { spawnDetached: boom('spawnDetached'), kill: boom('kill'), listeners: boom('listeners'), ps: boom('ps'), probe: boom('probe') });
  const r = await cmdLock(w.sys, lockOpts(h, 'run-a', { port: UNUSED_PORT }));
  assert.equal(r.taken, true);
  assert.equal(r.holder.run_id, 'run-a');
  assert.equal(existsSync(holderPath(h)), true);
  rmSync(h.home, { recursive: true });
});

test('a second run id waits for --lock-wait, then times out with the holder; a release during the wait hands the port over', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  claim(h, 'run-b', 168);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  await assert.rejects(cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 3 })), (e) => e instanceof LockTimeoutError && e.holder.run_id === 'run-a' && e.waitedS === 3);
  assert.deepEqual(w.sleeps, [3000]);
  w.sleeps.length = 0;
  await assert.rejects(cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })), LockTimeoutError);
  assert.deepEqual(w.sleeps, []);
  w.onSleep = async () => { await cmdRelease(w.sys, lockOpts(h, 'run-a')); w.onSleep = undefined; };
  const got = await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 30 }));
  assert.equal(got.taken, true);
  assert.equal(readHolder(h).run_id, 'run-b');
  rmSync(h.home, { recursive: true });
});

test('CLI: lock writes holder.json, a second run exits 3 on --lock-wait 1, release works without --evidence', () => {
  const h = lockHome();
  const nowIso = new Date().toISOString();
  claim(h, 'run-a', 167, nowIso);
  claim(h, 'run-b', 168, nowIso);
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, FACTORY_HOME: h.home } });
    return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : undefined };
  };
  assert.equal(run('lock', '--run-id', 'run-a', '--port', String(UNUSED_PORT)).code, 0);
  assert.equal(existsSync(holderPath(h)), true);
  const blocked = run('lock', '--run-id', 'run-b', '--port', String(UNUSED_PORT), '--lock-wait', '1');
  assert.equal(blocked.code, 3);
  assert.deepEqual([blocked.out.reason, blocked.out.holder.run_id, blocked.out.waited_s], ['port-locked', 'run-a', 1]);
  assert.deepEqual(run('release', '--run-id', 'run-b', '--port', String(UNUSED_PORT)).out, { ok: true, port: UNUSED_PORT, released: false });
  assert.equal(existsSync(holderPath(h)), true);
  assert.deepEqual(run('release', '--run-id', 'run-a', '--port', String(UNUSED_PORT)).out, { ok: true, port: UNUSED_PORT, released: true });
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  assert.equal(run('release', '--run-id', 'run-a', '--port', String(UNUSED_PORT)).code, 0);
  assert.equal(run('lock', '--run-id', 'nobody', '--port', String(UNUSED_PORT)).code, 2);
  rmSync(h.home, { recursive: true });
});

test('release removes the folder only for the holder run id; a free port or another holder is left alone', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  assert.deepEqual(await cmdRelease(w.sys, lockOpts(h, 'run-a')), { ok: true, port: UNUSED_PORT, released: false });
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  const before = readFileSync(holderPath(h), 'utf8');
  assert.equal((await cmdRelease(w.sys, lockOpts(h, 'run-b'))).released, false);
  assert.equal(readFileSync(holderPath(h), 'utf8'), before);
  assert.equal((await cmdRelease(w.sys, lockOpts(h, 'run-a'))).released, true);
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  rmSync(h.home, { recursive: true });
});

test('a holder with a missing claim lock, an old claimed_at or another run id in claim.json is taken over', async () => {
  const fresh = new Date(T0).toISOString();
  const cases = {
    'claim lock gone': () => {},
    'claimed_at over 4 hours': (h) => claim(h, 'run-a', 167, new Date(T0 - 4 * H - 1000).toISOString()),
    'claim.json names another run id': (h) => claim(h, 'run-z', 167, fresh),
    'claim.json does not parse': (h) => writeFileSync(join(claim(h, 'run-a', 167), 'claim.json'), '{nope'),
  };
  for (const [name, setup] of Object.entries(cases)) {
    const h = lockHome();
    const w = lockWorld();
    claim(h, 'run-a', 167);
    await cmdLock(w.sys, lockOpts(h, 'run-a'));
    claim(h, 'run-b', 168);
    setup(h);
    if (name === 'claim lock gone') rmSync(join(h.locks, lockName(REPO, 167)), { recursive: true });
    const r = await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 }));
    assert.equal(r.taken, true, name);
    assert.equal(readHolder(h).run_id, 'run-b', name);
    assert.deepEqual(readdirSync(h.ports), [String(UNUSED_PORT)], `${name}: nothing left aside`);
    rmSync(h.home, { recursive: true });
  }
  const h = lockHome();
  const w = lockWorld();
  claim(h, 'run-a', 167);
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  claim(h, 'run-b', 168);
  writeFileSync(join(h.locks, lockName(REPO, 167), 'claim.json'), JSON.stringify({ repo: REPO, issue: 167, claimed_at: fresh }));
  await assert.rejects(cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })), LockTimeoutError);
  rmSync(h.home, { recursive: true });
});

test('a port folder without holder.json is held for 60 seconds, then taken over', async () => {
  for (const [ageMs, live] of [[10_000, true], [61_000, false]]) {
    const h = lockHome();
    claim(h, 'run-b', 168);
    const dir = join(h.ports, String(UNUSED_PORT));
    mkdirSync(dir, { recursive: true });
    utimesSync(dir, new Date(T0 - ageMs), new Date(T0 - ageMs));
    const w = lockWorld();
    if (live) await assert.rejects(cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })), LockTimeoutError);
    else assert.equal((await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 }))).taken, true);
    rmSync(h.home, { recursive: true });
  }
});

test('#235: a holder whose claimed_at is more than 4 hours ahead is taken over, one an hour ahead is kept', async () => {
  const h = lockHome();
  const w = lockWorld();
  claim(h, 'run-a', 167);
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  claim(h, 'run-b', 168);
  const claimAhead = (ms) => writeFileSync(join(h.locks, lockName(REPO, 167), 'claim.json'), JSON.stringify({ repo: REPO, issue: 167, run_id: 'run-a', claimed_at: new Date(T0 + ms).toISOString() }));
  claimAhead(H);
  await assert.rejects(cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })), LockTimeoutError);
  assert.equal(readHolder(h).run_id, 'run-a');
  claimAhead(4 * H + 1000);
  const r = await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })).catch((e) => e);
  assert.equal(r.taken, true);
  assert.equal(readHolder(h).run_id, 'run-b');
  rmSync(h.home, { recursive: true });
});

test('#235: a port folder without holder.json dated more than 60 seconds ahead is taken over, one 10 seconds ahead is kept', async () => {
  for (const [aheadMs, live] of [[10_000, true], [61_000, false]]) {
    const h = lockHome();
    claim(h, 'run-b', 168);
    const dir = join(h.ports, String(UNUSED_PORT));
    mkdirSync(dir, { recursive: true });
    utimesSync(dir, new Date(T0 + aheadMs), new Date(T0 + aheadMs));
    const w = lockWorld();
    if (live) await assert.rejects(cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })), LockTimeoutError);
    else assert.equal((await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 })).catch((e) => e)).taken, true, `ahead ${aheadMs}: taken over`);
    rmSync(h.home, { recursive: true });
  }
});

test('start without a run id waits for a live holder and exits 3; with no holder it starts and writes none', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  const evidence = tmp();
  await assert.rejects(cmdStart(w.sys, lockOpts(h, undefined, { evidence, worktree: evidence, lockWaitS: 2 })), (e) => e instanceof LockTimeoutError && e.holder.run_id === 'run-a');
  assert.deepEqual([w.spawned, w.kills], [[], []]);
  await cmdRelease(w.sys, lockOpts(h, 'run-a'));
  const r = await cmdStart(w.sys, lockOpts(h, undefined, { evidence, worktree: evidence }));
  assert.equal(r.lock, null);
  assert.equal(w.spawned.length, 1);
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  rmSync(evidence, { recursive: true });
  rmSync(h.home, { recursive: true });
});

test('reap leaves a factory server alone while a live holder holds the port, and reaps it once the holder is stale', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const lw = lockWorld();
  await cmdLock(lw.sys, lockOpts(h, 'run-a', { port: 3000 }));
  const w = wtWorld();
  w.t = T0;
  const r = await cmdReap(w.sys, opts({ locks: h.locks, ports: h.ports }));
  assert.deepEqual([r.reaped, r.reason, r.holder.run_id], [[], 'port-locked', 'run-a']);
  assert.deepEqual(w.kills, []);
  rmSync(join(h.locks, lockName(REPO, 167)), { recursive: true });
  const after = await cmdReap(w.sys, opts({ locks: h.locks, ports: h.ports }));
  assert.equal(after.reaped.length, 4);
  rmSync(h.home, { recursive: true });
});

test('lock and start --run-id refuse with no-claim when no claim.json holds the run id', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  const evidence = tmp();
  const refused = (e) => e instanceof RefusedError && e.reason === 'no-claim' && e.detail.run_id === 'ghost';
  await assert.rejects(cmdLock(w.sys, lockOpts(h, 'ghost')), refused);
  await assert.rejects(cmdStart(w.sys, lockOpts(h, 'ghost', { evidence, worktree: evidence })), refused);
  assert.equal(existsSync(h.ports), false);
  assert.deepEqual(w.spawned, []);
  rmSync(evidence, { recursive: true });
  rmSync(h.home, { recursive: true });
});

test('parseArgs: lock and release need --run-id and --port and take no --evidence; --lock-wait is an integer of 0 or more', () => {
  const env = { HOME: '/h', FACTORY_HOME: '/fh' };
  const wt = tmp();
  const lock = parseArgs(['lock', '--run-id', 'r', '--port', '8001', '--lane', 'lane-x', '--lock-wait', '0'], env);
  assert.deepEqual([lock.cmd, lock.runId, lock.port, lock.lane, lock.lockWaitS, lock.ports], ['lock', 'r', 8001, 'lane-x', 0, '/fh/ports']);
  const release = parseArgs(['release', '--run-id', 'r', '--port', '3000'], env);
  assert.deepEqual([release.cmd, release.runId, release.port], ['release', 'r', 3000]);
  assert.equal(parseArgs(['lock', '--run-id', 'r', '--port', '3000'], env).lockWaitS, 1200);
  const start = parseArgs(['start', '--worktree', wt, '--evidence', '/e', '--run-id', 'r', '--lane', 'l', '--lock-wait', '5', '--', 'x'], env);
  assert.deepEqual([start.runId, start.lane, start.lockWaitS, start.timeoutS], ['r', 'l', 5, 180]);
  for (const argv of [['lock', '--port', '8001'], ['lock', '--run-id', 'r'], ['release', '--run-id', 'r'], ['release', '--port', '3000'],
    ['lock', '--run-id', 'r', '--port', '3000', '--evidence', '/e'], ['release', '--run-id', 'r', '--port', '3000', '--lock-wait', '5'],
    ['lock', '--run-id', 'r', '--port', '3000', '--lock-wait', '-1'], ['lock', '--run-id', 'r', '--port', '3000', '--lock-wait', '1.5'],
    ['lock', '--run-id', 'r', '--port', '3000', '--lock-wait', 'abc'], ['lock', '--run-id', 'r', '--port', '3000', '--', 'x'],
    ['stop', '--evidence', '/e', '--run-id', 'r'], ['reap', '--lock-wait', '5']]) {
    assert.throws(() => parseArgs(argv, env), UsageError, argv.join(' '));
  }
  rmSync(wt, { recursive: true });
});

const clearMutex = (h) => rmSync(join(h.ports, `.takeover-${UNUSED_PORT}`), { recursive: true, force: true });
const mutexPath = (h) => join(h.ports, `.takeover-${UNUSED_PORT}`);
// A mutex someone else holds, last touched at `at` (ms). The owner file carries the time the new
// code reads and the folder the time the old code reads.
function holdMutex(h, at) {
  mkdirSync(mutexPath(h));
  writeFileSync(join(mutexPath(h), 'someone.owner'), '');
  for (const p of [join(mutexPath(h), 'someone.owner'), mutexPath(h)]) utimesSync(p, new Date(at), new Date(at));
}

test('takeover removes only the holder it judged stale, and always removes its mutex', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  const judged = readHolder(h);
  // Same stale holder: removed.
  rmSync(join(h.locks, lockName(REPO, 167)), { recursive: true });
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), judged), true);
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  assert.equal(existsSync(mutexPath(h)), false);
  // Another run took the port between the judgement and the removal: its live lock stays.
  claim(h, 'run-a', 167);
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  const staleJudged = { ...judged, run_id: 'run-gone' };
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), staleJudged), true);
  assert.equal(readHolder(h).run_id, 'run-a');
  assert.equal(existsSync(mutexPath(h)), false);
  // The judged holder is the current one but became live again: it stays too.
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), readHolder(h)), true);
  assert.equal(readHolder(h).run_id, 'run-a');
  rmSync(h.home, { recursive: true });
});

test('a held takeover mutex makes the taker poll again; one older than 30 seconds is cleared', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  claim(h, 'run-b', 168);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  const judged = readHolder(h);
  rmSync(join(h.locks, lockName(REPO, 167)), { recursive: true });
  // Fresh mutex: not taken over, port folder untouched, mutex kept, and cmdLock sleeps one short poll.
  holdMutex(h, T0 - 5_000);
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), judged), false);
  assert.equal(readHolder(h).run_id, 'run-a');
  assert.equal(existsSync(mutexPath(h)), true);
  w.onSleep = async () => { clearMutex(h); w.onSleep = undefined; };
  const got = await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 }));
  assert.equal(got.taken, true);
  assert.deepEqual(w.sleeps, [TAKEOVER_POLL_MS]);
  assert.deepEqual(readdirSync(h.ports), [String(UNUSED_PORT)]);
  // Old mutex (a crashed taker): removed, and the next try takes the stale port over.
  rmSync(join(h.locks, lockName(REPO, 168)), { recursive: true });
  holdMutex(h, T0 - TAKEOVER_MUTEX_MS - 1000);
  claim(h, 'run-c', 169);
  const taken = await cmdLock(w.sys, lockOpts(h, 'run-c', { lockWaitS: 0 }));
  assert.equal(taken.taken, true);
  assert.equal(readHolder(h).run_id, 'run-c');
  assert.deepEqual(readdirSync(h.ports), [String(UNUSED_PORT)]);
  rmSync(h.home, { recursive: true });
});

test('release waits for a held takeover mutex, so a takeover never deletes a holder taken after the release', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  claim(h, 'run-d', 169);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  const judged = readHolder(h);
  // A takeover holds the mutex after judging run-a stale.
  rmSync(join(h.locks, lockName(REPO, 167)), { recursive: true });
  holdMutex(h, T0);
  const seen = [];
  w.onSleep = async () => {
    // While the mutex is held, release has removed nothing and a new run cannot mkdir the port.
    seen.push(readHolder(h).run_id);
    assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), true);
    w.onSleep = undefined;
    clearMutex(h);
  };
  const released = await cmdRelease(w.sys, lockOpts(h, 'run-a'));
  assert.deepEqual(seen, ['run-a']);
  assert.equal(released.released, true);
  assert.equal(existsSync(mutexPath(h)), false);
  // Run D takes the freed port; the earlier takeover's judgement of run-a no longer matches.
  await cmdLock(w.sys, lockOpts(h, 'run-d'));
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), judged), true);
  assert.equal(readHolder(h).run_id, 'run-d');
  rmSync(h.home, { recursive: true });
});

test('release clears a takeover mutex older than 30 seconds, leaving nothing behind', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  holdMutex(h, T0 - TAKEOVER_MUTEX_MS - 1000);
  assert.equal((await cmdRelease(w.sys, lockOpts(h, 'run-a'))).released, true);
  assert.deepEqual(readdirSync(h.ports), []);
  rmSync(h.home, { recursive: true });
});

test('start --run-id releases a lock it newly took when start fails, and keeps one the run already held', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const evidence = tmp();
  const startOpts = lockOpts(h, 'run-a', { evidence, worktree: evidence });
  // Non-node listener: refused, lock taken by this call is released.
  const refusing = fakeWorld({ table: [{ pid: 5, ppid: 1, command: '/usr/bin/other' }], listening: { [UNUSED_PORT]: [5] }, cwds: {} });
  await assert.rejects(cmdStart(refusing.sys, startOpts), RefusedError);
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  // The server never listens: abort, lock released.
  const silent = lockWorld();
  silent.sys.spawnDetached = () => ({ pid: undefined, error: new Error('nope') });
  await assert.rejects(cmdStart(silent.sys, startOpts), /could not start/);
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  // Already held by the same run id: a failing start leaves it held.
  await cmdLock(silent.sys, lockOpts(h, 'run-a'));
  await assert.rejects(cmdStart(silent.sys, startOpts), /could not start/);
  assert.equal(readHolder(h).run_id, 'run-a');
  rmSync(evidence, { recursive: true });
  rmSync(h.home, { recursive: true });
});

test('parseArgs rejects an empty --run-id or --lane and a value that starts with --', () => {
  const env = { HOME: '/h', FACTORY_HOME: '/fh' };
  const wt = tmp();
  for (const flag of ['--run-id', '--lane']) {
    for (const v of ['', '--port']) {
      assert.throws(() => parseArgs(['start', '--worktree', wt, '--evidence', '/e', flag, v, '--', 'x'], env), UsageError, `${flag} ${JSON.stringify(v)}`);
    }
  }
  assert.throws(() => parseArgs(['lock', '--run-id', '', '--port', '3000'], env), UsageError);
  assert.equal(parseArgs(['lock', '--run-id', 'r', '--lane', 'l', '--port', '3000'], env).lane, 'l');
  rmSync(wt, { recursive: true });
});

// ---------- #170: owner-checked takeover mutex ----------

// A takeover owner that dies inside its critical section, leaving its mutex behind: a child
// process that kills itself on the first clock read after it took the mutex.
function crashedOwner(h, judged, runId = 'run-crash') {
  const url = new URL('./dev-server.mjs', import.meta.url).href;
  const code = `import { takeOverStale } from ${JSON.stringify(url)};
    const sys = { now() { process.kill(process.pid, 'SIGKILL'); for (;;); } };
    takeOverStale(sys, JSON.parse(process.argv[1]), JSON.parse(process.argv[2]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, JSON.stringify(lockOpts(h, runId)), JSON.stringify(judged)]);
  assert.equal(r.signal, 'SIGKILL', String(r.stderr));
}

// Replaces the next rename or unlink that touches the mutex with `hook`, once. `hook` gets a
// function that performs the call it replaced. Mocking fs reaches the named imports of
// dev-server.mjs after syncBuiltinESMExports.
function interceptNextMutexWrite(mutex, hook) {
  let armed = true;
  for (const name of ['renameSync', 'unlinkSync']) {
    const original = fs[name];
    mock.method(fs, name, (...args) => {
      const src = String(args[0]);
      if (!armed || !(src === mutex || src.startsWith(mutex + sep))) return original(...args);
      armed = false;
      return hook(() => original(...args));
    });
  }
  syncBuiltinESMExports();
}
function restoreFs() {
  mock.restoreAll();
  syncBuiltinESMExports();
}
const clockAhead = (w, ms, onFirstRead) => {
  let fired = false;
  return { ...w.sys, now: () => {
    if (onFirstRead && !fired) {
      fired = true;
      onFirstRead();
    }
    return Date.now() + ms;
  } };
};

function staleHolderWorld() {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  return cmdLock(w.sys, lockOpts(h, 'run-a')).then(() => {
    const judged = readHolder(h);
    rmSync(join(h.locks, lockName(REPO, 167)), { recursive: true });
    return { h, w, judged };
  });
}

test('two waiters that judged one crashed mutex stale cannot let a fourth caller in while a third holds the mutex', async () => {
  const { h, w, judged } = await staleHolderWorld();
  crashedOwner(h, judged);
  const take = (sys, runId) => takeOverStale(sys, lockOpts(h, runId), judged);
  let w2Error;
  let w4;
  // W2 judged M1 stale and is about to remove it. Before it does, W1 clears M1 and W3 takes a
  // new mutex M2. While W3 is inside M2, W2's remove runs, then W4 tries.
  interceptNextMutexWrite(mutexPath(h), (w2Remove) => {
    take(clockAhead(w, 31_000), 'run-w1');
    take(clockAhead(w, 0, () => {
      try {
        w2Remove();
      } catch (e) {
        w2Error = e;
      }
      w4 = take(clockAhead(w, 0), 'run-w4');
    }), 'run-w3');
    if (w2Error) throw w2Error;
  });
  try {
    take(clockAhead(w, 31_000), 'run-w2');
  } finally {
    restoreFs();
  }
  assert.equal(w4, false, 'W4 got the mutex while W3 held it');
  rmSync(h.home, { recursive: true });
});

test('an owner paused past 30 seconds does not delete the mutex of the run that took over', async () => {
  const { h, w, judged } = await staleHolderWorld();
  const take = (sys, runId) => takeOverStale(sys, lockOpts(h, runId), judged);
  // A is in its critical section. B finds A's mutex old and clears it, C takes the path and is
  // still inside when A's finally runs.
  const a = clockAhead(w, 0, () => {
    take(clockAhead(w, 31_000), 'run-b');
    crashedOwner(h, judged, 'run-c');
  });
  assert.equal(take(a, 'run-a'), true);
  assert.equal(take(clockAhead(w, 0), 'run-d'), false, "A's release deleted C's mutex");
  rmSync(h.home, { recursive: true });
});

test('release with no ports folder reports released:false and creates no folder', async () => {
  const h = lockHome();
  const w = lockWorld();
  assert.deepEqual(await cmdRelease(w.sys, lockOpts(h, 'run-a')), { ok: true, port: UNUSED_PORT, released: false });
  assert.equal(existsSync(h.ports), false);
  rmSync(h.home, { recursive: true });
});

test('a start that fails reports its own error when the cleanup release throws', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const evidence = tmp();
  const w = lockWorld();
  w.sys.spawnDetached = () => ({ pid: undefined, error: new Error('nope') });
  const portFolder = join(h.ports, String(UNUSED_PORT));
  const original = fs.rmSync;
  mock.method(fs, 'rmSync', (path, ...rest) => {
    if (String(path) === portFolder) throw new Error('cleanup boom');
    return original(path, ...rest);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(cmdStart(w.sys, lockOpts(h, 'run-a', { evidence, worktree: evidence })), /could not start: nope/);
  } finally {
    restoreFs();
  }
  rmSync(evidence, { recursive: true });
  rmSync(h.home, { recursive: true });
});

test('parseArgs takes a canonical port from 1 to 65535, and --timeout only on start', () => {
  const env = { HOME: '/h', FACTORY_HOME: '/fh' };
  for (const port of ['65536', '99999', '1e3', '03', '0', '-1', '1.5', '0x10', '+3000', ' 3000', '3000 ', '']) {
    assert.throws(() => parseArgs(['lock', '--run-id', 'r', '--port', port], env), UsageError, `--port ${JSON.stringify(port)}`);
  }
  for (const port of ['1', '3000', '65535']) assert.equal(parseArgs(['release', '--run-id', 'r', '--port', port], env).port, Number(port));
  for (const args of [['lock', '--run-id', 'r', '--port', '3000'], ['release', '--run-id', 'r', '--port', '3000'], ['stop', '--evidence', '/e'], ['reap']]) {
    assert.doesNotThrow(() => parseArgs(args, env), args[0]);
    assert.throws(() => parseArgs([...args, '--timeout', '5'], env), UsageError, `${args[0]} --timeout`);
  }
  const wt = tmp();
  assert.equal(parseArgs(['start', '--worktree', wt, '--evidence', '/e', '--timeout', '30', '--', 'x'], env).timeoutS, 30);
  rmSync(wt, { recursive: true });
});

test('CLI: a bad --port, or --timeout on any command but start, exits 2 with a usage error', () => {
  const h = lockHome();
  claim(h, 'r', 167, new Date().toISOString());
  const evidence = tmp();
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, FACTORY_HOME: h.home } });
    return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : undefined };
  };
  const port = String(UNUSED_PORT);
  for (const args of [['lock', '--run-id', 'r', '--port', '65536'], ['lock', '--run-id', 'r', '--port', '1e3'], ['lock', '--run-id', 'r', '--port', '03'],
    ['release', '--run-id', 'r', '--port', '65536'],
    ['lock', '--run-id', 'r', '--port', port, '--timeout', '5'], ['release', '--run-id', 'r', '--port', port, '--timeout', '5'],
    ['stop', '--evidence', evidence, '--port', port, '--timeout', '5'], ['reap', '--port', port, '--timeout', '5']]) {
    const r = run(...args);
    assert.deepEqual([r.code, r.out?.reason], [2, 'usage'], args.join(' '));
  }
  assert.equal(existsSync(h.ports), false, 'a rejected lock must not take a port');
  rmSync(evidence, { recursive: true });
  rmSync(h.home, { recursive: true });
});

test('a lock by the run that holds a stale holder returns at once and keeps the holder and the port folder', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167, new Date(T0 - 5 * H).toISOString());
  claim(h, 'run-b', 168);
  const w = lockWorld();
  assert.equal((await cmdLock(w.sys, lockOpts(h, 'run-a'))).taken, true);
  const before = readFileSync(holderPath(h), 'utf8');
  const again = await cmdLock(w.sys, lockOpts(h, 'run-a'));
  assert.equal(again.taken, false);
  assert.deepEqual(w.sleeps, []);
  assert.equal(readFileSync(holderPath(h), 'utf8'), before);
  assert.deepEqual(readdirSync(h.ports), [String(UNUSED_PORT)]);
  // The holder was stale all along: another run takes the port over.
  assert.equal((await cmdLock(w.sys, lockOpts(h, 'run-b', { lockWaitS: 0 }))).taken, true);
  rmSync(h.home, { recursive: true });
});

// ---------- #195: a future-dated takeover mutex is stale ----------

test('release does not wait on a takeover mutex with a future-dated owner file', async () => {
  const h = lockHome();
  claim(h, 'run-a', 167);
  const w = lockWorld();
  await cmdLock(w.sys, lockOpts(h, 'run-a'));
  // A clock stepped back after the take, or a skewed file system: the owner file is an hour ahead.
  holdMutex(h, T0 + 60 * 60 * 1000);
  w.onSleep = async () => {
    if (w.sleeps.length >= 10) assert.fail(`release polled ${w.sleeps.length} times on a future-dated owner file`);
  };
  const released = (await cmdRelease(w.sys, lockOpts(h, 'run-a'))).released;
  assert.equal(released, true);
  assert.deepEqual(readdirSync(h.ports), []);
  assert.ok(w.sleeps.length <= 1, `release slept ${w.sleeps.length} times`);
  rmSync(h.home, { recursive: true });
});

test('takeOverStale clears a future-dated mutex and a mutex up to 30 seconds ahead is kept', async () => {
  const { h, w, judged } = await staleHolderWorld();
  // 20 seconds ahead is within the 30 second allowance: a live owner, left alone.
  holdMutex(h, T0 + 20_000);
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), judged), false);
  assert.equal(existsSync(mutexPath(h)), true);
  assert.equal(readHolder(h).run_id, 'run-a');
  // Past the allowance it is cleared like an old one, then the next call takes the stale holder over.
  clearMutex(h);
  holdMutex(h, T0 + TAKEOVER_MUTEX_MS + 1000);
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), judged), false);
  assert.equal(existsSync(mutexPath(h)), false);
  assert.equal(takeOverStale(w.sys, lockOpts(h, 'run-b'), judged), true);
  assert.equal(existsSync(join(h.ports, String(UNUSED_PORT))), false);
  rmSync(h.home, { recursive: true });
});
