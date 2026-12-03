import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  RefusedError, UsageError, cmdReap, cmdStart, cmdStop, isInside, isLiveClaim, isNodeFamily, killTree,
  lockMatchesWorktree, main, makeSys, parseArgs, parseLsofCwd, parseLsofPids, parsePs,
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

const tmp = () => mkdtempSync(join(tmpdir(), 'dev-server-test-'));
const opts = (over = {}) => ({
  port: 3000, timeoutS: 5, graceMs: 1000, worktrees: WT_ROOT, locks: '/nonexistent', command: ['pnpm', 'dev'], ...over,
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

// ---------- real processes ----------

const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => res(port));
  });
});

const cli = (args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout) : undefined, err: r.stderr };
};

// The parent node process spawns a child that listens, so the tree has a parent and a listener child.
const SERVER = `
const { spawn } = require('node:child_process');
spawn(process.execPath, ['-e', "require('node:http').createServer((q,r)=>r.end('ok')).listen(Number(process.env.PORT),'127.0.0.1');setInterval(()=>{},1e6)"], { stdio: 'inherit' });
setInterval(() => {}, 1e6);
`;

test('integration: start, take over, stop and reap against real node processes', async () => {
  const port = await freePort();
  const root = tmp();
  const worktree = join(root, 'wt');
  const evidence = join(root, 'evidence');
  mkdirSync(worktree);
  process.env.PORT = String(port);
  const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
  const common = ['--worktree', worktree, '--evidence', evidence, '--port', String(port), '--timeout', '30', '--worktrees', join(root, 'factory-worktrees')];

  // 1. A server the factory did not start holds the port: start takes it over.
  const outsider = spawnSync(process.execPath, ['-e', `
    const { spawn } = require('node:child_process');
    const c = spawn(process.execPath, ['-e', "require('node:http').createServer((q,r)=>r.end('x')).listen(Number(process.env.PORT),'127.0.0.1');setInterval(()=>{},1e6)"], { detached: true, stdio: 'ignore' });
    c.unref(); console.log(c.pid);`], { encoding: 'utf8' });
  const outsiderPid = Number(outsider.stdout.trim());
  for (let i = 0; i < 50 && !makeSys().listeners(port).length; i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(alive(outsiderPid), 'outsider server runs');

  const started = cli(['start', ...common, '--', process.execPath, '-e', SERVER]);
  assert.equal(started.code, 0, started.err);
  assert.equal(started.out.took_over.length, 1);
  assert.equal(started.out.took_over[0].pid, outsiderPid);
  assert.equal(alive(outsiderPid), false, 'outsider is gone');
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  const state = JSON.parse(readFileSync(join(evidence, 'dev-server.json'), 'utf8'));
  assert.ok(state.pids.length >= 2, 'parent and listener recorded');
  assert.ok(existsSync(join(evidence, 'dev-server.log')));
  assert.equal(JSON.parse(readFileSync(join(evidence, 'dev-server-takeover.json'), 'utf8'))[0].pid, outsiderPid);

  // 2. Reap leaves it alone: its cwd is outside the factory worktrees root.
  const reaped = cli(['reap', '--port', String(port), '--worktrees', join(root, 'factory-worktrees'), '--locks', join(root, 'locks')]);
  assert.equal(reaped.code, 0);
  assert.deepEqual(reaped.out.reaped, []);
  assert.ok(state.pids.every(alive), 'still running after reap');

  // 3. Stop kills the whole tree and frees the port.
  const stopped = cli(['stop', '--evidence', evidence, '--port', String(port)]);
  console.log('integration stop output:', JSON.stringify(stopped.out));
  assert.equal(stopped.code, 0, stopped.err);
  assert.deepEqual(stopped.out.stopped.sort(), [...state.pids].sort());
  for (const p of state.pids) assert.equal(alive(p), false, `pid ${p} gone`);
  assert.deepEqual(makeSys().listeners(port), []);
  assert.equal(existsSync(join(evidence, 'dev-server.json')), false);

  // 4. Stop again is a no-op.
  const again = cli(['stop', '--evidence', evidence, '--port', String(port)]);
  assert.equal(again.code, 0);
  assert.deepEqual(again.out, { ok: true, stopped: [] });

  // 5. Reap kills a leftover inside the factory worktrees root.
  const fwt = join(root, 'factory-worktrees', 'codyssey-frontend-1040');
  mkdirSync(fwt, { recursive: true });
  const left = cli(['start', '--worktree', fwt, '--evidence', join(root, 'e2'), '--port', String(port), '--timeout', '30', '--worktrees', join(root, 'factory-worktrees'), '--', process.execPath, '-e', SERVER]);
  assert.equal(left.code, 0, left.err);
  const leftPids = left.out.pids;
  const reaped2 = cli(['reap', '--port', String(port), '--worktrees', join(root, 'factory-worktrees'), '--locks', join(root, 'locks')]);
  console.log('integration reap output:', JSON.stringify(reaped2.out));
  assert.equal(reaped2.code, 0);
  assert.deepEqual(reaped2.out.reaped.sort(), [...leftPids].sort());
  for (const p of leftPids) assert.equal(alive(p), false, `pid ${p} gone after reap`);
  assert.deepEqual(makeSys().listeners(port), []);

  rmSync(root, { recursive: true, force: true });
  delete process.env.PORT;
});

test('main wires the commands through an injected system', async () => {
  const evidence = tmp();
  const w = fakeWorld({ listening: {} });
  assert.deepEqual(await main(['stop', '--evidence', evidence], w.sys, { HOME: '/h' }), { ok: true, stopped: [] });
  assert.deepEqual(await main(['reap', '--worktrees', '/nowhere', '--locks', '/nowhere'], w.sys, { HOME: '/h' }), { ok: true, reaped: [], reason: 'nothing-listening' });
  rmSync(evidence, { recursive: true });
});
