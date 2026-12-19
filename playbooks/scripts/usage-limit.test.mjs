import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeTranscript, findLimitStop, limitStopFromTranscript } from './usage-limit.mjs';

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

const RUN = '11111111-2222-3333-4444-555555555555';
const RESETS = 1796374800;
const T0 = Date.parse('2026-12-03T10:00:00Z');

const line = (rec) => JSON.stringify(rec);
const user = (text, timestamp = '2026-12-03T09:00:00Z') => line({ type: 'user', timestamp, message: { role: 'user', content: text } });
const assistant = (content) => line({ type: 'assistant', message: { role: 'assistant', content } });
const limit = (resetsAt = RESETS, rateLimitType = 'seven_day') => line({
  type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached',
  message: { model: '<synthetic>', usage: { input_tokens: 0 }, content: [{ type: 'text', text: "You've hit your weekly limit" }] },
  apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt, rateLimitType, overageStatus: 'rejected' } },
  timestamp: '2026-12-03T10:00:00Z',
});
const stage = (name) => assistant([{ type: 'tool_use', name: 'mcp__report-stage__report_stage', input: { stage: name } }]);
const notification = line({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>done</task-notification>' });
const file = (...lines) => `${lines.join('\n')}\n`;

test('analyze: a limit record last means stopped, with reset and type', () => {
  const a = analyzeTranscript(file(user('go'), assistant([{ type: 'text', text: 'hi' }]), limit()));
  assert.deepEqual(a, { stopped: true, resetsAtMs: RESETS * 1000, rateLimitType: 'seven_day', lastStage: undefined });
});

test('analyze: records after the limit that are not assistant records keep it stopped', () => {
  const a = analyzeTranscript(file(user('go'), limit(), notification, user('task notification')));
  assert.equal(a.stopped, true);
});

test('analyze: a normal assistant turn after the limit means running', () => {
  const a = analyzeTranscript(file(limit(), assistant([{ type: 'text', text: 'resumed' }])));
  assert.equal(a.stopped, false);
});

test('analyze: two limit records use the last one', () => {
  const a = analyzeTranscript(file(limit(1000, 'five_hour'), notification, limit(2000, 'seven_day')));
  assert.equal(a.resetsAtMs, 2_000_000);
  assert.equal(a.rateLimitType, 'seven_day');
});

test('analyze: the last report_stage stage is kept, bad lines are skipped', () => {
  const a = analyzeTranscript(file(stage('triage'), 'not json', stage('plan'), assistant([{ type: 'text', text: 'x' }]), limit()));
  assert.equal(a.lastStage, 'plan');
  assert.equal(analyzeTranscript(file(user('x'), limit())).lastStage, undefined);
});

test('analyze: a limit record without a reset time is stopped with no resetsAtMs', () => {
  const rec = JSON.parse(limit());
  delete rec.apiErrorParams;
  const a = analyzeTranscript(file(line(rec)));
  assert.equal(a.stopped, true);
  assert.equal(a.resetsAtMs, undefined);
});

test('limitStopFromTranscript: needs the run id, also JSON-escaped inside a tool result', () => {
  const escaped = user(`{\\"RUN_ID\\":\\"${RUN}\\"}`);
  const nested = line({ type: 'user', message: { content: [{ type: 'tool_result', content: JSON.stringify({ run_id: RUN }) }] } });
  for (const first of [escaped, nested, user(RUN)]) {
    assert.deepEqual(limitStopFromTranscript(file(first, stage('plan'), limit()), RUN), {
      resetsAtMs: RESETS * 1000, rateLimitType: 'seven_day', lastStage: 'plan',
    });
  }
  assert.equal(limitStopFromTranscript(file(user('other'), limit()), RUN), undefined);
  assert.equal(limitStopFromTranscript(file(user(RUN), limit(), assistant([])), RUN), undefined);
});

function projects() {
  const root = makeTmp('usage-limit-');
  const put = (folder, name, text, mtimeMs = T0) => {
    mkdirSync(join(root, folder), { recursive: true });
    const path = join(root, folder, name);
    writeFileSync(path, text);
    utimesSync(path, new Date(mtimeMs), new Date(mtimeMs));
    return path;
  };
  return { root, put };
}

test('findLimitStop: finds the transcript in any project folder and returns its path', () => {
  const p = projects();
  p.put('-a', 'one.jsonl', file(user('other run'), limit()));
  const path = p.put('-b', 'two.jsonl', file(user(RUN), stage('implement'), limit()));
  const got = findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 - 1000 });
  assert.deepEqual(got, { transcript: path, resetsAtMs: RESETS * 1000, rateLimitType: 'seven_day', lastStage: 'implement' });
});

test('findLimitStop: no transcript, a missing folder or a running run gives undefined', () => {
  const p = projects();
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }), undefined);
  assert.equal(findLimitStop({ projectsDir: join(p.root, 'nope'), runId: RUN, claimedAtMs: T0 }), undefined);
  p.put('-a', 's.jsonl', file(user(RUN), assistant([{ type: 'text', text: 'working' }])));
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }), undefined);
});

test('findLimitStop: a transcript older than claimed_at minus the margin is ignored', () => {
  const p = projects();
  p.put('-a', 's.jsonl', file(user(RUN), limit()), T0 - 10 * 60 * 1000);
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }), undefined);
  assert.ok(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 - 6 * 60 * 1000 }));
});

test('findLimitStop: subagent transcripts and non-jsonl files are never read', () => {
  const p = projects();
  p.put('-a/session-id/subagents', 'agent.jsonl', file(user(RUN), limit()));
  p.put('-a', 'notes.txt', file(user(RUN), limit()));
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }), undefined);
});

test('findLimitStop: a session that started after the claim is not the run, even when it ends at the limit', () => {
  const p = projects();
  p.put('-a', 'run.jsonl', file(user(RUN, '2026-12-03T09:00:00Z'), assistant([{ type: 'text', text: 'running' }])));
  p.put('-b', 'owner.jsonl', file(user(RUN, '2026-12-03T10:30:00Z'), limit()), T0 + 1000);
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }), undefined);
});

test('findLimitStop: an earlier-started session that mentions the id does not shadow the run', () => {
  const p = projects();
  const run = p.put('-a', 'run.jsonl', file(user(RUN, '2026-12-03T09:30:00Z'), limit()), T0);
  p.put('-b', 'earlier.jsonl', file(user(RUN, '2026-12-03T08:00:00Z'), assistant([{ type: 'text', text: 'chat' }])), T0 + 1000);
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }).transcript, run);
});

test('findLimitStop: a transcript with no timestamp is not a candidate', () => {
  const p = projects();
  p.put('-a', 'run.jsonl', `${line({ type: 'user', message: RUN })}\n${limit().replace(/"timestamp":"[^"]*"/, '')}\n`);
  assert.equal(findLimitStop({ projectsDir: p.root, runId: RUN, claimedAtMs: T0 }), undefined);
});
