import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Every folder this file makes is removed in one `after`, also when a test fails.
const madeFolders = [];
const makeTmp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  madeFolders.push(dir);
  return dir;
};
after(() => {
  for (const dir of madeFolders) rmSync(dir, { recursive: true, force: true });
});

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'run-cost.mjs');
const SID = 'aaaaaaaa-0000-4000-8000-000000000001';

function fixture() {
  const home = makeTmp('runcost-');
  const project = join(home, '.claude', 'projects', '-work-repo');
  mkdirSync(project, { recursive: true });
  return { home, project, stateDir: join(home, 'state'), main: join(project, `${SID}.jsonl`) };
}

function assistant(id, model, usage, extra = {}) {
  return `${JSON.stringify({ type: 'assistant', ...extra, message: { id, model, usage } })}\n`;
}

function run(fx, args = ['--session', SID], env = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, 'next', ...args, '--state-dir', fx.stateDir], {
    env: { PATH: process.env.PATH, HOME: fx.home, ...env }, encoding: 'utf8',
  });
  return { status: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout) : null, stderr: r.stderr };
}

const stateOf = (fx) => JSON.parse(readFileSync(join(fx.stateDir, `${SID}.json`), 'utf8'));
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !== ${b}`);

test('1: duplicate lines of one message id count once', () => {
  const fx = fixture();
  const line = assistant('m1', 'claude-sonnet-5-5', { input_tokens: 1_000_000, output_tokens: 0 });
  writeFileSync(fx.main, line + line + line);
  const { out } = run(fx);
  assert.equal(out.calls, 1);
  close(out.cost_usd, 2);
});

test('2: subagent files count at any depth and under workflows/', () => {
  const fx = fixture();
  const one = (id) => assistant(id, 'claude-sonnet-5-5', { input_tokens: 1_000_000, output_tokens: 0 });
  writeFileSync(fx.main, one('m0'));
  const subs = join(fx.project, SID, 'subagents');
  mkdirSync(join(subs, 'workflows', 'wf_1'), { recursive: true });
  mkdirSync(join(subs, 'deep', 'er'), { recursive: true });
  writeFileSync(join(subs, 'agent-a.jsonl'), one('m1'));
  writeFileSync(join(subs, 'workflows', 'wf_1', 'agent-b.jsonl'), one('m2'));
  writeFileSync(join(subs, 'deep', 'er', 'agent-c.jsonl'), one('m3'));
  const { out } = run(fx);
  assert.equal(out.files, 4);
  assert.equal(out.calls, 4);
  close(out.cost_usd, 8);
});

test('3: advisor iterations price at their own model and top-level usage is not doubled', () => {
  const fx = fixture();
  writeFileSync(fx.main, assistant('m1', 'claude-sonnet-5-5', {
    input_tokens: 1_000_000,
    output_tokens: 0,
    iterations: [
      { type: 'message', model: 'claude-sonnet-5-5', input_tokens: 1_000_000, output_tokens: 0 },
      { type: 'advisor_message', model: 'claude-opus-5-5', input_tokens: 1_000_000, output_tokens: 100_000 },
    ],
  }));
  const { out } = run(fx);
  close(out.cost_usd, 2 + 4 + 2);
});

test('4: fast and long-prompt tiers apply and web search prices per request', () => {
  const fx = fixture();
  writeFileSync(fx.main, [
    assistant('fast', 'claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 0, speed: 'fast' }),
    assistant('long', 'claude-haiku-5-5', { input_tokens: 200_000, output_tokens: 0 }),
    assistant('short', 'claude-haiku-5-5', { input_tokens: 100_000, output_tokens: 0 }),
    assistant('web', 'claude-sonnet-5-5', {
      input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3 },
    }),
    assistant('writes', 'claude-sonnet-5-5', {
      cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 1_000_000 },
    }),
  ].join(''));
  const { out } = run(fx);
  close(out.cost_usd, 8 + 0.1 + 0.01 + 0.03 + 2.5 + 4);
});

test('5: an unknown model gives null, names the model and leaves the state', () => {
  const fx = fixture();
  writeFileSync(fx.main, assistant('m1', 'claude-sonnet-5-5', { input_tokens: 1_000_000 }));
  run(fx);
  const before = stateOf(fx);
  appendFileSync(fx.main, assistant('m2', 'claude-mystery-9-20260101', { input_tokens: 5 }));
  const { status, out } = run(fx);
  assert.equal(status, 0);
  assert.equal(out.cost_usd, null);
  assert.deepEqual(out.unpriced, ['claude-mystery-9']);
  assert.deepEqual(stateOf(fx), before);
});

test('6: the second next prints only the increment and the increments sum to the total', () => {
  const fx = fixture();
  const one = (id) => assistant(id, 'claude-sonnet-5-5', { input_tokens: 1_000_000 });
  writeFileSync(fx.main, one('m1'));
  const a = run(fx).out;
  appendFileSync(fx.main, one('m2') + one('m3'));
  const b = run(fx).out;
  const c = run(fx).out;
  close(a.cost_usd, 2);
  close(b.cost_usd, 4);
  assert.equal(c.cost_usd, 0);
  close(a.cost_usd + b.cost_usd + c.cost_usd, c.total_usd);
  close(stateOf(fx).reported_usd, 6);
  assert.deepEqual(readdirSync(fx.stateDir), [`${SID}.json`]);
});

test('7: no session id or no transcript gives null with a reason, and the own file is picked', () => {
  const fx = fixture();
  const none = run(fx, []);
  assert.equal(none.status, 0);
  assert.equal(none.out.cost_usd, null);
  assert.equal(none.out.reason, 'no session id');

  const missing = run(fx);
  assert.equal(missing.status, 0);
  assert.equal(missing.out.cost_usd, null);
  assert.equal(missing.out.reason, 'no transcript');
  assert.equal(existsSync(join(fx.stateDir, `${SID}.json`)), false);

  const other = join(fx.home, '.claude', 'projects', '-other');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'bbbbbbbb-0000-4000-8000-000000000002.jsonl'),
    assistant('x', 'claude-sonnet-5-5', { input_tokens: 9_000_000 }));
  writeFileSync(fx.main, assistant('m1', 'claude-sonnet-5-5', { input_tokens: 1_000_000 }));
  const viaEnv = run(fx, [], { CLAUDE_CODE_SESSION_ID: SID });
  close(viaEnv.out.cost_usd, 2);
  assert.equal(viaEnv.out.files, 1);
});

test('8: synthetic lines cost nothing and do not make the session unpriced', () => {
  const fx = fixture();
  writeFileSync(fx.main, [
    assistant('m1', 'claude-sonnet-5-5', { input_tokens: 1_000_000 }),
    assistant('syn', '<synthetic>', { input_tokens: 0, output_tokens: 0 }),
  ].join(''));
  const { out } = run(fx);
  close(out.cost_usd, 2);
  assert.deepEqual(out.unpriced, []);
  assert.equal(out.calls, 1);
});

test('9: a total that drops and comes back is not reported twice', () => {
  const fx = fixture();
  const one = (id) => assistant(id, 'claude-sonnet-5-5', { input_tokens: 1_000_000 });
  writeFileSync(fx.main, one('m1'));
  const sub = join(fx.project, SID, 'subagents', 'agent-a.jsonl');
  mkdirSync(dirname(sub), { recursive: true });
  writeFileSync(sub, one('m2'));
  const a = run(fx).out;
  const saved = readFileSync(sub, 'utf8');
  rmSync(sub);
  const b = run(fx).out;
  writeFileSync(sub, saved);
  const c = run(fx).out;
  close(a.cost_usd, 4);
  assert.equal(b.cost_usd, 0);
  assert.equal(c.cost_usd, 0);
  close(a.cost_usd + b.cost_usd + c.cost_usd, c.total_usd);
  close(stateOf(fx).reported_usd, 4);
});

test('10: cache writes without a 5m field fall back to the total minus the 1h part', () => {
  const fx = fixture();
  writeFileSync(fx.main, [
    assistant('only-total', 'claude-sonnet-5-5', {
      cache_creation: { ephemeral_1h_input_tokens: 0 }, cache_creation_input_tokens: 1_000_000,
    }),
    assistant('split', 'claude-sonnet-5-5', {
      cache_creation: { ephemeral_1h_input_tokens: 400_000 }, cache_creation_input_tokens: 1_000_000,
    }),
    assistant('over', 'claude-sonnet-5-5', {
      cache_creation: { ephemeral_1h_input_tokens: 1_000_000 }, cache_creation_input_tokens: 500_000,
    }),
  ].join(''));
  const { out } = run(fx);
  close(out.cost_usd, 2.5 + (0.6 * 2.5 + 0.4 * 4) + 4);
});

test('11: a dated model id is priced at the base model rates', () => {
  const fx = fixture();
  writeFileSync(fx.main, assistant('m1', 'claude-haiku-4-5-20251001', { input_tokens: 1_000_000 }));
  const { out } = run(fx);
  close(out.cost_usd, 1);
  assert.deepEqual(out.unpriced, []);
});

test('12: lines a fork or resume copied from another session are not priced again', () => {
  const fx = fixture();
  const OLD = 'bbbbbbbb-0000-4000-8000-000000000002';
  const usage = { input_tokens: 1_000_000 };
  const copied = assistant('m1', 'claude-sonnet-5-5', usage, { sessionId: OLD });
  writeFileSync(fx.main, copied
    + assistant('m2', 'claude-sonnet-5-5', usage, { sessionId: SID })
    + assistant('m3', 'claude-sonnet-5-5', usage));
  const { out } = run(fx);
  assert.equal(out.calls, 2);
  close(out.cost_usd, 4);

  writeFileSync(join(fx.project, `${OLD}.jsonl`), assistant('m1', 'claude-sonnet-5-5', usage, { sessionId: OLD }));
  const old = run(fx, ['--session', OLD]).out;
  assert.equal(old.calls, 1);
  close(old.cost_usd, 2);
  close(out.total_usd + old.total_usd, 6);
});

test('13: subagent lines copied from another session are skipped, and each call is priced once across both', () => {
  const fx = fixture();
  const OLD = 'bbbbbbbb-0000-4000-8000-000000000002';
  const usage = { input_tokens: 1_000_000 };
  const m = 'claude-sonnet-5-5';
  const copiedSub = assistant('s1', m, usage, { sessionId: OLD });
  const subDir = (id) => { const d = join(fx.project, id, 'subagents'); mkdirSync(d, { recursive: true }); return d; };
  writeFileSync(fx.main, assistant('m2', m, usage, { sessionId: SID }));
  writeFileSync(join(subDir(SID), 'agent-a.jsonl'), copiedSub + assistant('s2', m, usage, { sessionId: SID }));
  const now = run(fx).out;
  assert.equal(now.calls, 2);
  close(now.cost_usd, 4);

  writeFileSync(join(fx.project, `${OLD}.jsonl`), assistant('m1', m, usage, { sessionId: OLD }));
  writeFileSync(join(subDir(OLD), 'agent-a.jsonl'), copiedSub);
  const old = run(fx, ['--session', OLD]).out;
  assert.equal(old.calls, 2);
  close(old.cost_usd, 4);
  close(now.total_usd + old.total_usd, 8);
});

test('usage error exits 2', () => {
  const r = spawnSync(process.execPath, [SCRIPT, 'bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});
