import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  FACTORY_LABELS, ensureLabels, SKIP_LABELS, parseDependsOn, parseChildren, parseParent, parseBuildsOn, buildsOnVerdict, isStale, evaluateIssue, attemptFromTimeline, cmdList, cmdClaim, makeGh, cmdRelease, parseArgs, UsageError, lockName,
  makeDashboard, resolveDashboardUrl, resolveIngestToken, main, cli, cmdFamily, cmdLint, ownPriority, withPriority, classifyLock, cmdBusy, inspectLock, cmdSweep, cmdAge, OWN_LIMIT_MS, STALE_MS,
  DEAD_DEP_WORDS, readDeadDepNotice,
} from './pick-up.mjs';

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

const R = 'o/r';
const T0 = Date.parse('2026-01-01T12:00:00Z');
const H = 3600 * 1000;
const ISO0 = new Date(T0).toISOString();

function issue(number, labels = ['factory'], extra = {}) {
  return {
    number, title: `t${number}`, state: 'OPEN', labels: labels.map((name) => ({ name })), body: '',
    author: { login: 'owner' }, authorAssociation: 'OWNER', ...extra,
  };
}

function fake({ issues = {}, labels = {}, timelines = {}, nowMs = T0, armed = true, dashboardResult = 'sent', stageResult = 'sent', builds = {}, closing = {}, archive = {} } = {}) {
  const stateDir = makeTmp('pickup-');
  if (armed) writeFileSync(join(stateDir, 'armed'), '');
  const calls = [];
  const rec = (name, fn) => (...a) => {
    calls.push([name, ...a]);
    return fn(...a);
  };
  const all = (repo) => issues[repo] ?? [];
  const labelState = Object.fromEntries(Object.entries(labels).map(([repo, ls]) => [repo, [...ls]]));
  const gh = {
    listOpen: rec('listOpen', (repo) => all(repo).filter((i) => i.state === 'OPEN')),
    listClosedApproved: rec('listClosedApproved', (repo) =>
      all(repo).filter((i) => i.state === 'CLOSED' && i.labels.some((l) => l.name === 'plan-approved'))),
    getIssue: rec('getIssue', (repo, n) => all(repo).find((i) => i.number === n)),
    issueState: rec('issueState', (repo, n) => all(repo).find((i) => i.number === n)?.state),
    listLabels: rec('listLabels', (repo) => (labelState[repo] ?? []).map((l) => l.name)),
    createLabel: rec('createLabel', (repo, label) => void (labelState[repo] ??= []).push({ ...label })),
    addLabel: rec('addLabel', (repo, n, name) => {
      const i = all(repo).find((x) => x.number === n);
      if (i && !i.labels.some((l) => l.name === name)) i.labels.push({ name });
    }),
    removeLabel: rec('removeLabel', (repo, n, name) => {
      const i = all(repo).find((x) => x.number === n);
      if (i) i.labels = i.labels.filter((l) => l.name !== name);
    }),
    comment: rec('comment', () => {}),
    closingPrs: rec('closingPrs', (repo, n) => {
      const v = closing[`${repo}#${n}`];
      if (v instanceof Error) throw v;
      return v ?? [];
    }),
    openArchivePrs: rec('openArchivePrs', (repo, n) => {
      const v = archive[`${repo}#${n}`];
      if (v instanceof Error) throw v;
      return v ?? [];
    }),
    timeline: rec('timeline', (repo, n) => timelines[`${repo}#${n}`] ?? []),
    // builds: `owner/name#n` -> facts for buildsOnVerdict, or an Error to throw
    buildsOn: rec('buildsOn', (ref) => {
      const v = builds[`${ref.repo}#${ref.number}`];
      if (v === undefined || v instanceof Error) throw v ?? new Error('no fake facts');
      return v;
    }),
  };
  const events = [];
  const stageEvents = [];
  const dashboard = {
    post: async (ev) => (events.push(ev), dashboardResult),
    postStage: async (ev) => {
      stageEvents.push(ev);
      if (stageResult instanceof Error) throw stageResult;
      return typeof stageResult === 'function' ? stageResult(stageEvents.length) : stageResult;
    },
  };
  return { d: { stateDir, gh, dashboard, now: () => nowMs }, calls, stateDir, events, stageEvents, labelState };
}

const FACTORY_ONLY = { [R]: [{ name: 'factory', color: '47cbb0', description: '' }] };
const allLabels = () => ({ [R]: FACTORY_LABELS.map((l) => ({ ...l })) });
const created = (calls) => calls.filter(([n]) => n === 'createLabel').map(([, , l]) => l.name);

function writeLock(stateDir, repo, n, runId, claimedAt) {
  const dir = join(stateDir, 'locks', lockName(repo, n));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo, issue: n, action: 'plan', run_id: runId, claimed_at: claimedAt }));
  return dir;
}

// A lock folder with an optional raw claim.json, its folder mtime set after the write.
function rawLock(stateDir, name, content, mtimeMs) {
  const dir = join(stateDir, 'locks', name);
  mkdirSync(dir, { recursive: true });
  if (content !== undefined) writeFileSync(join(dir, 'claim.json'), content);
  utimesSync(dir, new Date(mtimeMs), new Date(mtimeMs));
  return dir;
}

test('parseDependsOn handles same-repo, cross-repo, none and missing line', () => {
  assert.deepEqual(parseDependsOn('x\nDepends on: #12, #13 #14\ny', R).refs, [
    { repo: R, number: 12 }, { repo: R, number: 13 }, { repo: R, number: 14 },
  ]);
  assert.deepEqual(parseDependsOn('Depends on: a/b#7, #8', R).refs, [
    { repo: 'a/b', number: 7 }, { repo: R, number: 8 },
  ]);
  assert.deepEqual(parseDependsOn('Depends on: none', R), { refs: [], invalid: [] });
  assert.deepEqual(parseDependsOn('Depends on:', R), { refs: [], invalid: [] });
  assert.deepEqual(parseDependsOn('no such line', R), { refs: [], invalid: [] });
  assert.deepEqual(parseDependsOn(null, R), { refs: [], invalid: [] });
  assert.deepEqual(parseDependsOn('Depends on: soon', R).invalid, ['soon']);
});

const ok = { hasLock: false, depState: () => 'CLOSED' };

for (const label of SKIP_LABELS) {
  test(`evaluateIssue skips an issue with ${label}`, () => {
    const r = evaluateIssue(issue(1, ['factory', label]), R, ok);
    assert.equal(r.eligible, false);
    assert.match(r.reason, new RegExp(label));
  });
}

for (const a of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
  test(`evaluateIssue trusts author association ${a}`, () => {
    assert.equal(evaluateIssue(issue(1, ['factory'], { authorAssociation: a }), R, ok).eligible, true);
  });
}

for (const a of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', undefined]) {
  test(`evaluateIssue skips author association ${a}`, () => {
    const r = evaluateIssue(issue(1, ['factory'], { author: { login: 'eve' }, authorAssociation: a }), R, ok);
    assert.equal(r.eligible, false);
    assert.equal(r.reason, `untrusted author eve (${a ?? 'unknown'})`);
  });
}

test('untrusted author is skipped for closed archive candidates and --only', async () => {
  const closed = issue(1, ['factory', 'plan-approved'], { state: 'CLOSED', authorAssociation: 'NONE' });
  assert.equal(evaluateIssue(closed, R, ok).eligible, false);
  const { d } = fake({ issues: { [R]: [issue(2, ['factory'], { authorAssociation: 'CONTRIBUTOR' })] } });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', only: { repo: R, issue: 2 }, dryRun: false });
  assert.equal(out.status, 'none');
  assert.match(out.reason, /untrusted author/);
});

test('evaluateIssue: an open plan-approved issue with post-merge-check is archive', () => {
  const open = (labels, extra) => issue(1, ['factory', 'plan-approved', ...labels], extra);
  assert.equal(evaluateIssue(open(['post-merge-check']), R, ok).action, 'archive');
  // checked before the Depends on rule: an open dependency does not hold it back
  const dep = open(['post-merge-check'], { body: 'Depends on: #9' });
  assert.equal(evaluateIssue(dep, R, { hasLock: false, depState: () => 'OPEN' }).action, 'archive');
  // the skip labels still win, so a pending owner answer is not picked up
  for (const label of SKIP_LABELS) {
    const r = evaluateIssue(open(['post-merge-check', label]), R, ok);
    assert.equal(r.eligible, false, label);
    assert.equal(r.reason, `has label ${label}`);
  }
  assert.equal(evaluateIssue(open(['post-merge-check']), R, { ...ok, hasLock: true }).eligible, false);
  // without plan-approved the label alone is not enough
  assert.equal(evaluateIssue(issue(1, ['factory', 'post-merge-check']), R, ok).action, 'plan');
  // after a revert the issue keeps plan-approved and factory-failed: skipped until the owner retries
  assert.equal(evaluateIssue(open(['factory-failed']), R, ok).eligible, false);
});

test('evaluateIssue: lock, open dependency, plan, implement, archive', () => {
  assert.equal(evaluateIssue(issue(1), R, { ...ok, hasLock: true }).eligible, false);
  const dep = issue(1, ['factory'], { body: 'Depends on: #2' });
  assert.equal(evaluateIssue(dep, R, { hasLock: false, depState: () => 'OPEN' }).eligible, false);
  assert.equal(evaluateIssue(dep, R, ok).action, 'plan');
  assert.equal(evaluateIssue(issue(1, ['factory', 'plan-approved']), R, ok).action, 'implement');
  assert.equal(evaluateIssue(issue(1, ['factory', 'plan-approved'], { state: 'CLOSED' }), R, { ...ok, closingPrMerged: () => true }).action, 'archive');
  assert.equal(evaluateIssue(issue(1, ['factory'], { state: 'CLOSED' }), R, ok).eligible, false);
  assert.equal(evaluateIssue(issue(1, ['plan-approved']), R, ok).eligible, false);
});

test('evaluateIssue: each dependency state', () => {
  const dep = issue(1, ['factory'], { body: 'Depends on: #2' });
  const run = (s) => evaluateIssue(dep, R, { hasLock: false, depState: () => s });
  assert.deepEqual(run('OPEN'), { eligible: false, reason: 'open dependency o/r#2' });
  assert.deepEqual(run('CLOSED'), { eligible: true, action: 'plan', builds_on: null });
  assert.deepEqual(run('MERGED'), { eligible: true, action: 'plan', builds_on: null });
  assert.deepEqual(run('CLOSED_UNMERGED'), { eligible: false, reason: 'dependency o/r#2 is a PR closed without merging' });
  assert.deepEqual(run(undefined), { eligible: false, reason: 'dependency o/r#2 unreadable' });
});

test('attemptFromTimeline counts factory-failed additions only', () => {
  const failed = { event: 'labeled', label: { name: 'factory-failed' } };
  const noise = [
    { event: 'unlabeled', label: { name: 'factory-failed' } },
    { event: 'labeled', label: { name: 'factory' } },
    { event: 'commented' },
  ];
  assert.equal(attemptFromTimeline([]), 1);
  assert.equal(attemptFromTimeline(noise), 1);
  assert.equal(attemptFromTimeline([failed, ...noise]), 2);
  assert.equal(attemptFromTimeline([failed, ...noise, failed]), 3);
});

test('list reports candidates and skipped', () => {
  const { d } = fake({ issues: { [R]: [issue(5), issue(6, ['factory', 'needs-decision'])] } });
  const out = cmdList(d, { repos: [R] });
  assert.deepEqual(out.candidates, [{ repo: R, issue: 5, title: 't5', action: 'plan', builds_on: null, priority: 'normal', effective_priority: 'normal' }]);
  assert.equal(out.skipped[0].issue, 6);
});

test('list: a merged PR dependency clears, a PR closed without merging blocks', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Depends on: #2' }),
    issue(2, [], { state: 'MERGED' }),
    issue(3, ['factory'], { body: 'Depends on: #4' }),
    issue(4, [], { state: 'CLOSED_UNMERGED' }),
  ] } });
  const out = cmdList(d, { repos: [R] });
  assert.deepEqual(out.candidates, [{ repo: R, issue: 1, title: 't1', action: 'plan', builds_on: null, priority: 'normal', effective_priority: 'normal' }]);
  assert.deepEqual(out.skipped, [{ repo: R, issue: 3, reason: 'dependency o/r#4 is a PR closed without merging' }]);
});

test('claim: not armed returns not_armed and makes no gh call', async () => {
  const { d, calls } = fake({ armed: false, issues: { [R]: [issue(1)] } });
  assert.deepEqual(await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false }), { status: 'not_armed' });
  assert.equal(calls.length, 0);
});

test('claim: --only bypasses the arm file', async () => {
  const { d, calls } = fake({ armed: false, issues: { [R]: [issue(1)] } });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', only: { repo: R, issue: 1 }, dryRun: true });
  assert.equal(out.status, 'claimed');
  assert.equal(out.dry_run, true);
  assert.ok(calls.some(([n, , , body]) => n === 'comment' && / Dry run: no work will be done\.$/.test(body)));
});

test('claim: --only on an ineligible issue prints none with reason', async () => {
  const { d } = fake({ issues: { [R]: [issue(1, ['factory', 'needs-pr-read'])] } });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', only: { repo: R, issue: 1 }, dryRun: false });
  assert.equal(out.status, 'none');
  assert.match(out.reason, /needs-pr-read/);
});

test('claim: takes the oldest eligible, writes lock, label and comment', async () => {
  const { d, calls, stateDir } = fake({ issues: { [R]: [issue(9), issue(3)] } });
  const out = await cmdClaim(d, { repos: [R], runId: 'run1', dryRun: false });
  assert.equal(out.issue, 3);
  assert.equal(out.action, 'plan');
  const claim = JSON.parse(readFileSync(join(stateDir, 'locks', lockName(R, 3), 'claim.json'), 'utf8'));
  assert.equal(claim.run_id, 'run1');
  assert.equal(claim.claimed_at, new Date(T0).toISOString());
  assert.ok(calls.some(([n, , , l]) => n === 'addLabel' && l === 'factory-running'));
  assert.ok(calls.some(([n, , , b]) => n === 'comment' && b === `Claimed by factory run run1 at ${new Date(T0).toISOString()}. Action: plan.`));
});

test('claim removes run-now after adding factory-running, for a --only claim and a lane claim', async () => {
  for (const only of [true, false]) {
    const { d, calls } = fake({ issues: { [R]: [issue(1, ['factory', 'run-now'])] } });
    const out = await cmdClaim(d, { repos: [R], runId: 'a', ...(only ? { only: { repo: R, issue: 1 } } : {}), dryRun: false });
    assert.equal(out.status, 'claimed');
    const writes = calls.filter(([n]) => ['addLabel', 'removeLabel'].includes(n)).map(([n, , , l]) => `${n}:${l}`);
    assert.deepEqual(writes, ['addLabel:factory-running', 'removeLabel:run-now']);
  }
});

test('claim: a failing run-now removal does not fail the claim, and no removal happens without the label', async () => {
  const a = fake({ issues: { [R]: [issue(1, ['factory', 'run-now'])] } });
  a.d.gh.removeLabel = () => { throw new Error('gh down'); };
  assert.equal((await cmdClaim(a.d, { repos: [R], runId: 'a', dryRun: false })).status, 'claimed');
  const b = fake({ issues: { [R]: [issue(1)] } });
  await cmdClaim(b.d, { repos: [R], runId: 'a', dryRun: false });
  assert.equal(b.calls.filter(([n]) => n === 'removeLabel').length, 0);
});

test('claim: atomic lock, a second claim moves to the next issue', async () => {
  const { d } = fake({ issues: { [R]: [issue(1), issue(2)] } });
  const a = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  const b = await cmdClaim(d, { repos: [R], runId: 'b', dryRun: false });
  assert.equal(a.issue, 1);
  assert.equal(b.issue, 2);
  assert.equal((await cmdClaim(d, { repos: [R], runId: 'c', dryRun: false })).status, 'none');
});

test('claim: lock created after evaluation is skipped via EEXIST', async () => {
  const { d, stateDir } = fake({ issues: { [R]: [issue(1, ['factory'], { body: 'Depends on: #99' }), issue(2)] } });
  // The dependency lookup runs after hasLock was read for issue 1, so issue 1 is still eligible
  // and the claim meets the other run's lock at mkdir.
  d.gh.issueState = () => {
    writeLock(stateDir, R, 1, 'other', new Date(T0).toISOString());
    return 'CLOSED';
  };
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.equal(out.issue, 2);
  const claim = JSON.parse(readFileSync(join(stateDir, 'locks', lockName(R, 1), 'claim.json'), 'utf8'));
  assert.equal(claim.run_id, 'other');
});

const FAILED_ADDED = { event: 'labeled', label: { name: 'factory-failed' } };
const failedTimes = (n) => Array(n).fill(FAILED_ADDED);

test('claim returns attempt 1, 2 and 3 from the timeline', async () => {
  for (const n of [0, 1, 2]) {
    const { d } = fake({ issues: { [R]: [issue(1)] }, timelines: { [`${R}#1`]: failedTimes(n) } });
    const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
    assert.equal(out.attempt, n + 1);
  }
});

test('dry-run claim returns attempt', async () => {
  const { d } = fake({ issues: { [R]: [issue(1)] }, timelines: { [`${R}#1`]: failedTimes(1) } });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: true });
  assert.equal(out.attempt, 2);
  assert.equal(out.dry_run, true);
});

test('claim writes attempt to claim.json, the output and the claimed event', async () => {
  const { d, stateDir, events } = fake({ issues: { [R]: [issue(1)] }, timelines: { [`${R}#1`]: failedTimes(1) } });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  const claim = JSON.parse(readFileSync(join(stateDir, 'locks', lockName(R, 1), 'claim.json'), 'utf8'));
  assert.equal(claim.attempt, 2);
  assert.equal(out.attempt, 2);
  assert.equal(events[0].attempt, 2);
});

// A gh failure as execFileSync throws it: the message names the command, stderr says what went wrong.
const ghFailure = () => Object.assign(new Error('Command failed: gh api --paginate --slurp ...'), { stderr: 'HTTP 502: Bad Gateway\n' });
const BAD_TIMELINE = 'attempt unknown: HTTP 502: Bad Gateway';

// Issue 1's timeline fails, a stale lock on issue 4 is swept first.
function unreadableTimeline(issues) {
  const f = fake({ nowMs: T0 + 5 * H, issues: { [R]: issues } });
  writeLock(f.stateDir, R, 4, 'old', ISO0);
  const read = f.d.gh.timeline;
  f.d.gh.timeline = (repo, n) => {
    if (n === 1) throw ghFailure();
    return read(repo, n);
  };
  const touched = (n) => f.calls.filter(([name, , num]) => (name === 'addLabel' || name === 'comment') && num === n);
  return { ...f, touched, locked: (n) => existsSync(join(f.stateDir, 'locks', lockName(R, n))) };
}

test('claim with an unreadable timeline skips the issue and moves on', async () => {
  const { d, touched, locked } = unreadableTimeline([issue(1), issue(2)]);
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 2);
  assert.deepEqual(out.skipped, [{ repo: R, issue: 1, reason: BAD_TIMELINE }]);
  assert.deepEqual(out.stale.map((e) => e.issue), [4]);
  assert.equal(locked(1), false);
  assert.deepEqual(touched(1), []);
  assert.equal(locked(2), true);
});

test('claim with only an unreadable timeline returns none with the skip and keeps stale', async () => {
  const { d, touched, locked } = unreadableTimeline([issue(1)]);
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.equal(out.status, 'none');
  assert.deepEqual(out.skipped, [{ repo: R, issue: 1, reason: BAD_TIMELINE }]);
  assert.deepEqual(out.stale.map((e) => e.issue), [4]);
  assert.equal(locked(1), false);
  assert.deepEqual(touched(1), []);
});

test('claim --only with an unreadable timeline returns none with the reason and keeps stale', async () => {
  const { d, touched, locked } = unreadableTimeline([issue(1), issue(2)]);
  const out = await cmdClaim(d, { repos: [R], runId: 'a', only: { repo: R, issue: 1 }, dryRun: false });
  assert.deepEqual(Object.keys(out).sort(), ['reason', 'stale', 'status']);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, BAD_TIMELINE);
  assert.deepEqual(out.stale.map((e) => e.issue), [4]);
  assert.equal(locked(1), false);
  assert.deepEqual(touched(1), []);
});

test('claims with readable timelines carry no skipped field', async () => {
  const { d } = fake({ issues: { [R]: [issue(1)] } });
  assert.equal('skipped' in await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false }), false);
  assert.deepEqual(await cmdClaim(d, { repos: [R], runId: 'b', dryRun: false }), { status: 'none', stale: [] });
});

test('stale: exactly 4h is not stale, just over is', () => {
  const at = new Date(T0).toISOString();
  assert.equal(isStale(at, T0 + 4 * H), false);
  assert.equal(isStale(at, T0 + 4 * H + 1), true);
});

test('#240: isStale judges claimed_at by its distance from now in both directions', () => {
  const at = (ms) => new Date(ms).toISOString();
  assert.equal(isStale(at(T0 + 4 * H), T0), false, 'exactly 4h ahead');
  assert.equal(isStale(at(T0 - 4 * H), T0), false, 'exactly 4h behind');
  assert.equal(isStale(at(T0 + 4 * H + 1), T0), true, 'just over 4h ahead');
});

test('stale: claim marks factory-failed, comments, deletes lock and lists it', async () => {
  const { d, calls, stateDir } = fake({ nowMs: T0 + 4 * H + 1000, issues: { [R]: [] } });
  const claimedAt = new Date(T0).toISOString();
  const dir = writeLock(stateDir, R, 4, 'old', claimedAt);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: claimedAt, dashboard: 'sent' }]);
  assert.equal(existsSync(dir), false);
  assert.ok(calls.some(([n, , , l]) => n === 'removeLabel' && l === 'factory-running'));
  assert.ok(calls.some(([n, , , l]) => n === 'addLabel' && l === 'factory-failed'));
  assert.ok(calls.some(([n, , , b]) => n === 'comment' && b ===
    `Factory run old claimed this issue at ${claimedAt} and did not release it within 4 hours. Marked factory-failed. Remove the label to retry.`));
});

test('stale: a lock at exactly 4h is left alone', async () => {
  const { d, stateDir } = fake({ nowMs: T0 + 4 * H, issues: { [R]: [] } });
  const dir = writeLock(stateDir, R, 4, 'old', new Date(T0).toISOString());
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), true);
});

test('#240: the stale sweep keeps a lock claimed an hour ahead and finishes one claimed more than 4 hours ahead', async () => {
  const kept = fake({ nowMs: T0, issues: { [R]: [] } });
  const keptDir = writeLock(kept.stateDir, R, 4, 'old', new Date(T0 + 1 * H).toISOString());
  const keptOut = await cmdClaim(kept.d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(keptOut.stale, []);
  assert.equal(existsSync(keptDir), true);

  const late = fake({ nowMs: T0, issues: { [R]: [] } });
  const lateDir = writeLock(late.stateDir, R, 4, 'old', new Date(T0 + 4 * H + 1000).toISOString());
  const lateOut = await cmdClaim(late.d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(lateOut.stale.length, 1);
  assert.equal(lateOut.stale[0].lock, 'o-r-4');
  assert.equal(lateOut.stale[0].run_id, 'old');
  assert.equal(existsSync(lateDir), false);
});

test('dry-run lists stale locks and changes nothing on stale issues', async () => {
  const { d, calls, stateDir } = fake({ nowMs: T0 + 5 * H, issues: { [R]: [] } });
  const dir = writeLock(stateDir, R, 4, 'old', new Date(T0).toISOString());
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: true });
  assert.equal(out.stale.length, 1);
  assert.equal(existsSync(dir), true);
  assert.equal(calls.filter(([n]) => ['createLabel', 'addLabel', 'removeLabel', 'comment'].includes(n)).length, 0);
});

// ---------- unreadable and contested stale locks ----------

const OLD = T0 + 4 * H + 1000;
const GH_WRITES = ['createLabel', 'addLabel', 'removeLabel', 'comment'];
const unreadableComment = (reason) =>
  `A factory run left an unreadable lock on this issue (${reason}), last changed at ${ISO0}, more than 4 hours ago. Marked factory-failed. Remove the label to retry.`;

test('stale: an old lock folder with no claim.json is removed and listed', async () => {
  const { d, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] } });
  const dir = rawLock(stateDir, lockName(R, 4), undefined, T0);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, reason: 'no claim.json', changed_at: ISO0 }]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(readdirSync(join(stateDir, 'expired')), []);
});

for (const [name, content, reason] of [
  ['stale: an old lock with unparseable claim.json is removed and listed', '{not json', 'claim.json does not parse'],
  [
    'stale: an old lock whose claimed_at is not a date is removed and listed',
    JSON.stringify({ repo: R, issue: 4, action: 'plan', run_id: 'old', claimed_at: 'yesterday' }),
    'claimed_at is not a date',
  ],
]) {
  test(name, async () => {
    const { d, stateDir, events } = fake({ nowMs: OLD, issues: { [R]: [] } });
    const dir = rawLock(stateDir, lockName(R, 4), content, T0);
    const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
    assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, reason, changed_at: ISO0 }]);
    assert.equal(existsSync(dir), false);
    assert.deepEqual(events, []);
  });
}

test('stale: a young lock folder with no claim.json is kept and its issue stays locked', async () => {
  const { d, stateDir } = fake({ nowMs: T0 + 3 * H, issues: { [R]: [issue(4)] } });
  const dir = rawLock(stateDir, lockName(R, 4), undefined, T0);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out, { status: 'none', stale: [] });
  assert.equal(existsSync(dir), true);
  assert.deepEqual(cmdList(d, { repos: [R] }).skipped, [{ repo: R, issue: 4, reason: 'locked' }]);
});

test('#240: an unreadable lock folder dated an hour ahead is kept, one more than 4 hours ahead is stale', async () => {
  const kept = fake({ nowMs: T0, issues: { [R]: [issue(4)] } });
  const keptDir = rawLock(kept.stateDir, lockName(R, 4), undefined, T0 + 1 * H);
  assert.deepEqual(await cmdClaim(kept.d, { repos: [R], runId: 'new', dryRun: false }), { status: 'none', stale: [] });
  assert.equal(existsSync(keptDir), true);

  const late = fake({ nowMs: T0, issues: { [R]: [] } });
  const lateMtime = T0 + 4 * H + 1000;
  const lateDir = rawLock(late.stateDir, lockName(R, 4), undefined, lateMtime);
  const lateOut = await cmdClaim(late.d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(lateOut.stale, [{ lock: 'o-r-4', repo: R, issue: 4, reason: 'no claim.json', changed_at: new Date(lateMtime).toISOString() }]);
  assert.equal(existsSync(lateDir), false);
});

test('stale: an unreadable lock matching a --repo marks the issue factory-failed', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: OLD, issues: { [R]: [] }, labels: allLabels() });
  rawLock(stateDir, lockName(R, 4), undefined, T0);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(out.stale[0].repo, R);
  assert.equal(out.stale[0].issue, 4);
  assert.deepEqual(calls.filter(([n]) => GH_WRITES.includes(n)), [
    ['addLabel', R, 4, 'factory-failed'],
    ['comment', R, 4, unreadableComment('no claim.json')],
    ['removeLabel', R, 4, 'factory-running'],
  ]);
  assert.deepEqual(events, []);
});

test('stale: an unreadable lock matching no --repo is listed by folder only with no gh call', async () => {
  const { d, calls, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] } });
  const dir = rawLock(stateDir, 'other-repo-7', undefined, T0);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'other-repo-7', reason: 'no claim.json', changed_at: ISO0 }]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(calls.filter(([n]) => GH_WRITES.includes(n)), []);
});

test('stale: a folder name matching two --repo values is treated as no match', async () => {
  const { d, calls, stateDir } = fake({ nowMs: OLD });
  const dir = rawLock(stateDir, 'a-b-c-5', undefined, T0);
  const out = await cmdClaim(d, { repos: ['a/b-c', 'a-b/c'], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'a-b-c-5', reason: 'no claim.json', changed_at: ISO0 }]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(calls.filter(([n]) => GH_WRITES.includes(n)), []);
});

test('dry-run lists a stale unreadable lock and changes nothing', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: OLD, issues: { [R]: [] } });
  const dir = rawLock(stateDir, lockName(R, 4), undefined, T0);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: true });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, reason: 'no claim.json', changed_at: ISO0 }]);
  assert.equal(existsSync(dir), true);
  assert.equal(existsSync(join(stateDir, 'expired')), false);
  assert.deepEqual(calls.filter(([n]) => GH_WRITES.includes(n)), []);
  assert.deepEqual(events, []);
});

test('stale: two claims sweeping one lock comment, label and post once', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: OLD, issues: { [R]: [] } });
  writeLock(stateDir, R, 4, 'old', ISO0);
  // Claim B starts inside claim A's first clock read: after A read the lock, before A takes it.
  const dB = { ...d };
  let claimB;
  d.now = () => {
    claimB ??= cmdClaim(dB, { repos: [R], runId: 'b', dryRun: false });
    return OLD;
  };
  const a = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  const b = await claimB;
  assert.equal(a.stale.length + b.stale.length, 1);
  assert.equal(calls.filter(([n]) => n === 'comment').length, 1);
  assert.equal(calls.filter(([n, , , l]) => n === 'addLabel' && l === 'factory-failed').length, 1);
  assert.deepEqual(events.map((e) => e.event), ['expired']);
});

test('stale sweep leaves the dev-server port locks under ports/ alone', async () => {
  const { d, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] } });
  writeLock(stateDir, R, 4, 'old', ISO0);
  const holder = join(stateDir, 'ports', '3000', 'holder.json');
  mkdirSync(join(stateDir, 'ports', '3000'), { recursive: true });
  writeFileSync(holder, JSON.stringify({ run_id: 'old', repo: R, issue: 4 }));
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(out.stale.length, 1);
  assert.equal(readFileSync(holder, 'utf8'), JSON.stringify({ run_id: 'old', repo: R, issue: 4 }));
});

test('stale: a gh error after the take puts the lock back and throws', async () => {
  for (const content of [JSON.stringify({ repo: R, issue: 4, action: 'plan', run_id: 'old', claimed_at: ISO0 }), undefined]) {
    const { d, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] } });
    const dir = rawLock(stateDir, lockName(R, 4), content, T0);
    const addLabel = d.gh.addLabel;
    d.gh.addLabel = () => { throw new Error('gh down'); };
    await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun: false }), /gh down/);
    assert.equal(existsSync(dir), true);
    assert.equal(existsSync(join(dir, 'claim.json')), content !== undefined);
    assert.deepEqual(readdirSync(join(stateDir, 'expired')), []);
    d.gh.addLabel = addLabel;
    const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
    assert.equal(out.stale.length, 1);
    assert.equal(existsSync(dir), false);
  }
});

test('stale: a gh error after another claim relocked the issue throws the gh error and keeps that lock', async () => {
  const { d, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] } });
  writeLock(stateDir, R, 4, 'old', ISO0);
  let fresh;
  d.gh.addLabel = () => {
    fresh = readFileSync(join(writeLock(stateDir, R, 4, 'other', new Date(OLD).toISOString()), 'claim.json'), 'utf8');
    throw new Error('gh down');
  };
  await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun: false }), /gh down/);
  assert.equal(readFileSync(join(stateDir, 'locks', lockName(R, 4), 'claim.json'), 'utf8'), fresh);
});

test('stale: a plain file in locks/ is ignored', async () => {
  const { d, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] } });
  mkdirSync(join(stateDir, 'locks'));
  const file = join(stateDir, 'locks', '.DS_Store');
  writeFileSync(file, '');
  utimesSync(file, new Date(T0), new Date(T0));
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(file), true);
});

test('release refuses a different run id and changes nothing', async () => {
  const { d, calls, stateDir } = fake();
  const dir = writeLock(stateDir, R, 1, 'owner-run', new Date(T0).toISOString());
  assert.deepEqual(await cmdRelease(d, { repo: R, issue: 1, runId: 'intruder' }), { status: 'not_owner' });
  assert.equal(existsSync(dir), true);
  assert.equal(calls.length, 0);
});

test('release by the owner removes label, comments and deletes the lock', async () => {
  const { d, calls, stateDir } = fake();
  const dir = writeLock(stateDir, R, 1, 'me', new Date(T0).toISOString());
  assert.deepEqual(await cmdRelease(d, { repo: R, issue: 1, runId: 'me' }), { status: 'released', repo: R, issue: 1, dashboard: 'sent' });
  assert.equal(existsSync(dir), false);
  assert.ok(calls.some(([n]) => n === 'removeLabel'));
  assert.ok(calls.some(([n, , , b]) => n === 'comment' && b === `Released by factory run me at ${new Date(T0).toISOString()}.`));
});

const claimComment = (run) => ({ event: 'commented', user: { login: 'me' }, body: `Claimed by factory run ${run} at ${ISO0}. Action: implement.`, created_at: ISO0 });
const labeledEv = (name) => ({ event: 'labeled', actor: { login: 'me' }, label: { name }, created_at: ISO0 });
const commentEv = (body) => ({ event: 'commented', user: { login: 'me' }, body, created_at: ISO0 });
const stopFixture = async (timeline) => {
  const f = fake({ timelines: { [`${R}#1`]: timeline } });
  const dir = writeLock(f.stateDir, R, 1, 'me', new Date(T0).toISOString());
  const out = await cmdRelease(f.d, { repo: R, issue: 1, runId: 'me' });
  return { ...f, dir, out };
};

test('release with a stop label and a later comment holding the run id releases', async () => {
  const { out, dir } = await stopFixture([claimComment('me'), commentEv('PR #3 waits for the owner. Run me.'), labeledEv('needs-pr-read')]);
  assert.equal(out.status, 'released');
  assert.equal(existsSync(dir), false);
});

test('release with a stop label and no comment refuses, keeps the lock and factory-running, and exits 1', async () => {
  const { out, dir, calls, events } = await stopFixture([claimComment('me'), labeledEv('needs-pr-read')]);
  assert.equal(out.status, 'stop_comment_missing');
  assert.deepEqual(out.stop_labels, ['needs-pr-read']);
  assert.match(out.message, /run id me/);
  assert.equal(existsSync(dir), true);
  assert.ok(!calls.some(([n]) => n === 'removeLabel' || n === 'comment'));
  assert.equal(events.length, 0);
  const err = [];
  const f = fake({ timelines: { [`${R}#1`]: [claimComment('me'), labeledEv('factory-failed')] } });
  writeLock(f.stateDir, R, 1, 'me', new Date(T0).toISOString());
  const code = await cli(['release', '--repo', R, '--issue', '1', '--run-id', 'me'], f.d, { stdout: () => {}, stderr: (l) => err.push(l) });
  assert.equal(code, 1);
  assert.match(err[0], /factory-failed/);
});

test('release refuses when the only later comment lacks the run id', async () => {
  const { out, dir } = await stopFixture([claimComment('me'), commentEv('Answer: option 1'), labeledEv('needs-decision')]);
  assert.equal(out.status, 'stop_comment_missing');
  assert.equal(existsSync(dir), true);
});

test('release does not count the claim comment or a comment before the claim as the stop comment', async () => {
  const { out } = await stopFixture([commentEv('old comment for run me'), claimComment('me'), labeledEv('needs-plan-approval')]);
  assert.equal(out.status, 'stop_comment_missing');
});

test('release ignores a stop label added before the claim and non-stop labels after it', async () => {
  const { out } = await stopFixture([labeledEv('needs-pr-read'), claimComment('me'), labeledEv('plan-approved')]);
  assert.equal(out.status, 'released');
});

test('release uses claimed_at when the claim comment is not in the timeline', async () => {
  const late = { ...labeledEv('needs-pr-read'), created_at: new Date(T0 + 1000).toISOString() };
  const { out } = await stopFixture([late]);
  assert.equal(out.status, 'stop_comment_missing');
});

test('release with an unreadable timeline throws and keeps the lock', async () => {
  const { d, stateDir } = fake();
  const dir = writeLock(stateDir, R, 1, 'me', new Date(T0).toISOString());
  d.gh.timeline = () => { throw new Error('boom'); };
  await assert.rejects(() => cmdRelease(d, { repo: R, issue: 1, runId: 'me' }), /boom/);
  assert.equal(existsSync(dir), true);
});

test('release of an unclaimed issue prints not_claimed', async () => {
  const { d } = fake();
  assert.deepEqual(await cmdRelease(d, { repo: R, issue: 1, runId: 'me' }), { status: 'not_claimed' });
});

test('parseArgs rejects bad usage', () => {
  assert.throws(() => parseArgs(['nope']), UsageError);
  assert.throws(() => parseArgs(['claim', '--repo', 'o/r']), UsageError);
  assert.throws(() => parseArgs(['claim', '--repo', 'bad', '--run-id', 'x']), UsageError);
  assert.throws(() => parseArgs(['release', '--repo', 'o/r', '--run-id', 'x']), UsageError);
  assert.equal(parseArgs(['claim', '--repo', 'o/r', '--run-id', 'x', '--only', 'o/r#4', '--dry-run']).only.issue, 4);
});

test('parseArgs: claim --issue is the same as --only for one repo', () => {
  assert.deepEqual(parseArgs(['claim', '--repo', 'o/r', '--run-id', 'x', '--issue', '4']).only, { repo: 'o/r', issue: 4 });
  const dry = parseArgs(['claim', '--repo', 'o/r', '--run-id', 'x', '--issue', '4', '--dry-run']);
  assert.deepEqual(dry.only, { repo: 'o/r', issue: 4 });
  assert.equal(dry.dryRun, true);
});

test('parseArgs: claim --issue rejects bad combinations', () => {
  assert.throws(() => parseArgs(['claim', '--repo', 'o/r', '--repo', 'o/s', '--run-id', 'x', '--issue', '4']), /exactly one --repo/);
  assert.throws(() => parseArgs(['claim', '--repo', 'o/r', '--run-id', 'x', '--issue', '4', '--only', 'o/r#4']), /not both/);
  assert.throws(() => parseArgs(['claim', '--repo', 'o/r', '--run-id', 'x', '--issue', 'abc']), /bad issue number/);
});

test('main: claim --issue bypasses the arm file on an eligible issue', async () => {
  const { d } = fake({ armed: false, issues: { [R]: [issue(1)] } });
  const out = await main(['claim', '--repo', R, '--issue', '1', '--run-id', 'a', '--dry-run'], d);
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 1);
  assert.equal(out.dry_run, true);
});

test('main: claim --issue on an ineligible issue prints none with reason', async () => {
  const { d } = fake({ issues: { [R]: [issue(1, ['factory', 'needs-pr-read'])] } });
  const out = await main(['claim', '--repo', R, '--issue', '1', '--run-id', 'a'], d);
  assert.equal(out.status, 'none');
  assert.match(out.reason, /needs-pr-read/);
});

test('makeGh flattens paginated REST pages and drops pull requests', () => {
  const rest = (n, extra = {}) => ({
    number: n, title: `t${n}`, state: 'open', labels: [{ name: 'factory' }], body: '',
    user: { login: 'owner' }, author_association: 'OWNER', ...extra,
  });
  const seen = [];
  const gh = makeGh((args) => {
    seen.push(args);
    return JSON.stringify([[rest(1), rest(2)], [rest(3), rest(4, { pull_request: {} })]]);
  });
  const out = gh.listOpen(R);
  assert.deepEqual(out.map((i) => i.number), [1, 2, 3]);
  assert.equal(out[0].state, 'OPEN');
  assert.equal(out[0].authorAssociation, 'OWNER');
  assert.ok(seen[0].includes('--paginate') && seen[0].includes('--slurp'));
});

test('makeGh timeline flattens pages and rejects bad output', () => {
  const seen = [];
  let out = JSON.stringify([[{ event: 'labeled' }, { event: 'commented' }], [{ event: 'unlabeled' }]]);
  const gh = makeGh((args) => {
    seen.push(args);
    return out;
  });
  assert.deepEqual(gh.timeline(R, 2).map((e) => e.event), ['labeled', 'commented', 'unlabeled']);
  assert.deepEqual(seen[0], ['api', '--paginate', '--slurp', 'repos/o/r/issues/2/timeline?per_page=100']);
  for (const bad of ['', 'not json', '{"message":"Not Found"}']) {
    out = bad;
    assert.throws(() => gh.timeline(R, 2));
  }
  assert.throws(() => makeGh(() => { throw new Error('gh down'); }).timeline(R, 2), /gh down/);
});

test('makeGh issueState maps the REST issue to a dependency state', () => {
  const pr = (merged_at) => ({ pull_request: { merged_at } });
  const cases = [
    [{ state: 'open', state_reason: null }, 'OPEN'],
    [{ state: 'closed', state_reason: 'completed' }, 'CLOSED'],
    [{ state: 'closed', state_reason: null }, 'CLOSED'],
    [{ state: 'closed', state_reason: 'reopened' }, 'CLOSED'],
    [{ state: 'closed' }, 'CLOSED'],
    [{ state: 'closed', state_reason: 'not_planned' }, 'CLOSED_NOT_PLANNED'],
    [{ state: 'closed', state_reason: 'duplicate' }, 'CLOSED_DUPLICATE'],
    [{ state: 'closed', state_reason: 'not_planned', ...pr(null) }, 'CLOSED_UNMERGED'],
    [{ state: 'closed', state_reason: 'duplicate', ...pr('2026-11-17T01:22:26Z') }, 'MERGED'],
    [{ state: 'open', state_reason: null, ...pr(null) }, 'OPEN'],
    [{ state: 'closed', state_reason: null, ...pr('2026-11-17T01:22:26Z') }, 'MERGED'],
    [{ state: 'closed', state_reason: null, ...pr(null) }, 'CLOSED_UNMERGED'],
  ];
  for (const [payload, want] of cases) {
    const seen = [];
    const gh = makeGh((args) => (seen.push(args), JSON.stringify({ number: 2, ...payload })));
    const got = gh.issueState(R, 2);
    assert.deepEqual(seen, [['api', 'repos/o/r/issues/2']]);
    assert.equal(got, want);
  }
  assert.throws(() => makeGh(() => JSON.stringify({ number: 2, state: 'unknown' })).issueState(R, 2), /unknown/);
});

// ---------- pick-up order and priority ----------

const P_HIGH = 'priority:high';
const P_LOW = 'priority:low';
const claimOrder = async (issues, repos = [R], extra = {}) => {
  const { d } = fake({ issues: structuredClone(issues), ...extra });
  const out = [];
  for (let i = 0; i < 10; i += 1) {
    const c = await cmdClaim(d, { repos, runId: `r${i}`, dryRun: false });
    if (c.status !== 'claimed') break;
    out.push(`${c.repo}#${c.issue}`);
  }
  return out;
};
const listed = (issues, repos = [R], extra = {}) => cmdList(fake({ issues, ...extra }).d, { repos }).candidates;

test('ownPriority: high, low, normal, and both labels count as high', () => {
  assert.equal(ownPriority(issue(1, ['factory', P_HIGH])), 'high');
  assert.equal(ownPriority(issue(1, ['factory', P_LOW])), 'low');
  assert.equal(ownPriority(issue(1)), 'normal');
  assert.equal(ownPriority(issue(1, ['factory', P_LOW, P_HIGH])), 'high');
});

test('order: unlabeled issues of one stage keep issue number, then repo order', async () => {
  const A = 'o/a';
  const B = 'o/b';
  const issues = { [B]: [issue(2), issue(7)], [A]: [issue(7), issue(1)] };
  assert.deepEqual(await claimOrder(issues, [B, A]), ['o/a#1', 'o/b#2', 'o/b#7', 'o/a#7']);
});

test('order: high beats normal beats low inside a stage', async () => {
  const issues = { [R]: [issue(1, ['factory', P_LOW]), issue(2), issue(3, ['factory', P_HIGH]), issue(4), issue(5, ['factory', P_LOW, P_HIGH])] };
  assert.deepEqual(await claimOrder(issues), ['o/r#3', 'o/r#5', 'o/r#2', 'o/r#4', 'o/r#1']);
});

test('order: an archive and an implement issue each beat a high-priority plan issue', async () => {
  const issues = { [R]: [
    issue(1, ['factory', P_HIGH]),
    issue(2, ['factory', 'plan-approved']),
    issue(3, ['factory', 'plan-approved'], { state: 'CLOSED' }),
    { ...issue(9, ['factory']), state: 'MERGED' },
  ] };
  const closing = { closing: { [`${R}#3`]: [{ repo: R, number: 9 }] } };
  assert.deepEqual(await claimOrder(issues, [R], closing), ['o/r#3', 'o/r#2', 'o/r#1']);
  assert.deepEqual(listed(issues, [R], closing).map((c) => c.action), ['archive', 'implement', 'plan']);
});

test('order: a low blocker of a high issue inherits high', async () => {
  const issues = { [R]: [
    issue(1, ['factory', P_LOW]),
    issue(2),
    issue(3, ['factory', P_HIGH], { body: 'Depends on: #1' }),
  ] };
  assert.deepEqual(await claimOrder(issues), ['o/r#1', 'o/r#2']);
});

test('order: priority passes through a two-step chain and names the label holder', () => {
  const issues = { [R]: [
    issue(12, ['factory', P_HIGH], { body: 'Depends on: #20' }),
    issue(20, ['factory'], { body: 'Depends on: #30' }),
    issue(30, ['factory', P_LOW]),
    issue(5),
  ] };
  const out = listed(issues);
  assert.deepEqual(out.map((c) => c.issue), [30, 5]);
  assert.deepEqual(out[0], { repo: R, issue: 30, title: 't30', action: 'plan', builds_on: null, priority: 'low', effective_priority: 'high', priority_from: 'o/r#12' });
  assert.equal(out[1].priority_from, undefined);
  const rows = withPriority([20, 12, 30].map((n) => ({ repo: R, order: 0, issue: issues[R].find((i) => i.number === n) })));
  assert.equal(rows.find((r) => r.issue.number === 20).priority_from, 'o/r#12');
  assert.equal(rows.find((r) => r.issue.number === 12).priority_from, undefined);
});

test('order: priority crosses repos of the lane, matching repo names case-insensitively', async () => {
  const A = 'o/a';
  const B = 'o/b';
  const issues = { [A]: [issue(9, ['factory', P_HIGH], { body: 'Depends on: O/B#8' })], [B]: [issue(8), issue(1)] };
  assert.deepEqual(await claimOrder(issues, [A, B]), ['o/b#8', 'o/b#1']);
  const out = listed(issues, [A, B]);
  assert.equal(out[0].priority_from, 'o/a#9');
});

test('order: a closed dependent does not lend its priority', () => {
  const issues = { [R]: [
    issue(1, ['factory', P_HIGH, 'plan-approved'], { state: 'CLOSED', body: 'Depends on: #2' }),
    issue(2),
  ] };
  const rows = withPriority(issues[R].map((issue) => ({ repo: R, order: 0, issue })));
  assert.equal(rows[1].effective_priority, 'normal');
});

test('order: the first label holder in sort order is named when two give the same level', () => {
  const issues = [
    issue(9, ['factory', P_HIGH], { body: 'Depends on: #50' }),
    issue(4, ['factory', P_HIGH], { body: 'Depends on: #50' }),
    issue(50),
  ];
  const rows = withPriority(issues.map((issue) => ({ repo: R, order: 0, issue })));
  assert.equal(rows[2].priority_from, 'o/r#4');
});

test('order: a dependency cycle ends and both issues take the high level', async () => {
  const issues = { [R]: [
    issue(1, ['factory'], { body: 'Depends on: #2' }),
    issue(2, ['factory', P_HIGH], { body: 'Depends on: #1' }),
    issue(3, ['factory', P_LOW]),
  ] };
  const rows = withPriority(issues[R].map((issue) => ({ repo: R, order: 0, issue })));
  assert.deepEqual(rows.map((r) => r.effective_priority), ['high', 'high', 'low']);
  assert.equal(rows[0].priority_from, 'o/r#2');
  assert.equal(rows[1].priority_from, undefined);
  assert.deepEqual(listed(issues).map((c) => c.issue), [3]);
});

test('list: shows priority, effective_priority and priority_from only when inherited', () => {
  const issues = { [R]: [
    issue(1, ['factory', P_HIGH]),
    issue(2, ['factory', P_LOW]),
    issue(3, ['factory', P_HIGH], { body: 'Depends on: #2' }),
  ] };
  const out = listed(issues);
  assert.deepEqual(out.map((c) => [c.issue, c.priority, c.effective_priority, c.priority_from]), [
    [1, 'high', 'high', undefined],
    [2, 'low', 'high', 'o/r#3'],
  ]);
});

test('claim: --only is unaffected by priority', async () => {
  const { d } = fake({ issues: { [R]: [issue(1, ['factory', P_HIGH]), issue(2)] } });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', only: { repo: R, issue: 2 }, dryRun: true });
  assert.equal(out.issue, 2);
});

// ---------- factory labels ----------

const OTHER_LABELS = FACTORY_LABELS.filter((l) => l.name !== 'factory');

test('FACTORY_LABELS holds eleven unique names and factory-failed is b60205', () => {
  const names = FACTORY_LABELS.map((l) => l.name);
  assert.equal(names.length, 11);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 11);
  assert.deepEqual(FACTORY_LABELS.find((l) => l.name === 'run-now'), { name: 'run-now', color: '1d76db', description: 'Factory: owner asked to start a run on this issue now' });
  assert.deepEqual(FACTORY_LABELS.filter((l) => l.name.startsWith('priority:')).map((l) => [l.name, l.color]), [['priority:high', 'd73a4a'], ['priority:low', 'c5def5']]);
  assert.equal(FACTORY_LABELS.find((l) => l.name === 'factory-failed').color, 'b60205');
});

test('claim creates the ten missing factory labels with the table values, then none on the next claim', async () => {
  const { d, calls, labelState } = fake({ issues: { [R]: [issue(1), issue(2)] }, labels: FACTORY_ONLY });
  await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.deepEqual(created(calls), OTHER_LABELS.map((l) => l.name));
  assert.deepEqual(labelState[R].filter((l) => l.name !== 'factory'), OTHER_LABELS);
  calls.length = 0;
  await cmdClaim(d, { repos: [R], runId: 'b', dryRun: false });
  assert.deepEqual(created(calls), []);
});

test('claim creates the labels before it adds factory-running', async () => {
  const { d, calls } = fake({ issues: { [R]: [issue(1)] }, labels: FACTORY_ONLY });
  await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  const names = calls.map(([n]) => n);
  assert.ok(names.lastIndexOf('createLabel') < names.indexOf('addLabel'));
});

test('claim leaves an existing label with another colour alone', async () => {
  const labels = { [R]: [{ name: 'factory', color: '47cbb0', description: '' }, { name: 'factory-failed', color: 'D93F0B', description: 'mine' }] };
  const { d, calls, labelState } = fake({ issues: { [R]: [issue(1)] }, labels });
  await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.ok(!created(calls).includes('factory-failed'));
  assert.deepEqual(labelState[R].find((l) => l.name === 'factory-failed'), { name: 'factory-failed', color: 'D93F0B', description: 'mine' });
});

test('claim matches existing label names case-insensitively', async () => {
  const labels = { [R]: [{ name: 'factory' }, { name: 'Factory-Running' }] };
  const { d, calls } = fake({ issues: { [R]: [issue(1)] }, labels });
  await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.ok(!created(calls).includes('factory-running'));
  assert.equal(created(calls).length, 9);
});

test('dry-run claim still creates labels because it adds factory-running for real', async () => {
  const { d, calls } = fake({ issues: { [R]: [issue(1)] }, labels: FACTORY_ONLY });
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: true });
  assert.equal(out.status, 'claimed');
  assert.equal(created(calls).length, 10);
  assert.ok(calls.some(([n, , , l]) => n === 'addLabel' && l === 'factory-running'));
});

test('dry-run stale sweep creates no labels', async () => {
  const { d, calls, stateDir } = fake({ nowMs: T0 + 5 * H, issues: { [R]: [] }, labels: FACTORY_ONLY });
  writeLock(stateDir, R, 4, 'old', ISO0);
  await cmdClaim(d, { repos: [R], runId: 'new', dryRun: true });
  assert.deepEqual(created(calls), []);
});

test('stale sweep creates missing labels before it adds factory-failed', async () => {
  const { d, calls, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] }, labels: FACTORY_ONLY });
  writeLock(stateDir, R, 4, 'old', ISO0);
  await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  const writes = calls.filter(([n]) => GH_WRITES.includes(n)).map(([n]) => n);
  assert.deepEqual(created(calls), OTHER_LABELS.map((l) => l.name));
  assert.ok(writes.lastIndexOf('createLabel') < writes.indexOf('addLabel'));
});

test('a label failure during claim releases the lock and adds no label', async () => {
  const { d, calls, stateDir } = fake({ issues: { [R]: [issue(1)] }, labels: FACTORY_ONLY });
  d.gh.createLabel = () => { throw new Error('gh down'); };
  await assert.rejects(cmdClaim(d, { repos: [R], runId: 'a', dryRun: false }), /gh down/);
  assert.equal(existsSync(join(stateDir, 'locks', lockName(R, 1))), false);
  assert.deepEqual(calls.filter(([n]) => n === 'addLabel' || n === 'comment'), []);
});

test('a label failure during the stale sweep puts the lock back', async () => {
  const { d, stateDir } = fake({ nowMs: OLD, issues: { [R]: [] }, labels: FACTORY_ONLY });
  const dir = writeLock(stateDir, R, 4, 'old', ISO0);
  d.gh.listLabels = () => { throw new Error('gh down'); };
  await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun: false }), /gh down/);
  assert.equal(existsSync(join(dir, 'claim.json')), true);
});

test('ensureLabels returns the created names and creates nothing when all exist', () => {
  const { d } = fake({ labels: allLabels() });
  assert.deepEqual(ensureLabels(d.gh, R), []);
});

test('ensureLabels on a factory-only repo returns the other ten names in table order', () => {
  const { d } = fake({ labels: FACTORY_ONLY });
  assert.deepEqual(ensureLabels(d.gh, R), FACTORY_LABELS.slice(1).map((l) => l.name));
});

test('makeGh lists and creates labels with the expected gh arguments', () => {
  const seen = [];
  const gh = makeGh((args) => {
    seen.push(args);
    return JSON.stringify([{ name: 'bug' }, { name: 'factory' }]);
  });
  assert.deepEqual(gh.listLabels(R), ['bug', 'factory']);
  assert.deepEqual(seen[0], ['label', 'list', '--repo', R, '--limit', '1000', '--json', 'name']);
  gh.createLabel(R, FACTORY_LABELS[2]);
  assert.deepEqual(seen[1], [
    'label', 'create', 'factory-failed', '--repo', R, '--color', 'b60205', '--description', 'Factory: run gave up; see the last comment',
  ]);
  assert.ok(!seen[1].includes('--force'));
});

test('makeGh createLabel ignores an already-exists error and throws any other', () => {
  const failing = (stderr) => makeGh(() => { throw Object.assign(new Error('exit 1'), { stderr }); });
  assert.doesNotThrow(() => failing('label with name "factory" already exists').createLabel(R, FACTORY_LABELS[0]));
  assert.throws(() => failing('HTTP 403: forbidden').createLabel(R, FACTORY_LABELS[0]), /exit 1/);
});

const SKILL_PATH = fileURLToPath(new URL('../../factory/brief-to-backlog/SKILL.md', import.meta.url));

test('brief-to-backlog creates factory, needs-decision and the priority labels with the table values', {
  skip: existsSync(SKILL_PATH) ? false : `${SKILL_PATH} not found (installed copy)`,
}, () => {
  const skill = readFileSync(SKILL_PATH, 'utf8');
  const lines = skill.match(/`gh label create [^`]+`/g) ?? [];
  for (const name of ['factory', 'needs-decision', 'priority:high', 'priority:low']) {
    const line = lines.find((l) => l.includes(`gh label create ${name} `));
    assert.ok(line, `no gh label create line for ${name}`);
    const row = FACTORY_LABELS.find((l) => l.name === name);
    assert.equal(/--color (\w+)/.exec(line)?.[1].toLowerCase(), row.color.toLowerCase());
    assert.equal(/--description "([^"]*)"/.exec(line)?.[1] ?? '', row.description);
  }
});

// ---------- dashboard events ----------

test('claim posts claimed with the claim.json time and action, and reports sent', async () => {
  const { d, events, stateDir } = fake({ issues: { [R]: [issue(3, ['factory', 'plan-approved'])] } });
  const out = await cmdClaim(d, { repos: [R], runId: 'RUN-1', dryRun: false });
  const claim = JSON.parse(readFileSync(join(stateDir, 'locks', lockName(R, 3), 'claim.json'), 'utf8'));
  assert.deepEqual(events, [
    { run_id: 'RUN-1', repo: R, issue_number: 3, event: 'claimed', action: 'implement', attempt: 1, occurred_at: claim.claimed_at },
  ]);
  assert.equal(claim.claimed_at, ISO0);
  assert.equal(out.dashboard, 'sent');
});

test('dry run posts nothing and reports skipped: dry run', async () => {
  const { d, events } = fake({ nowMs: T0 + 5 * H, issues: { [R]: [issue(1)] } });
  writeLock(d.stateDir, R, 4, 'old', ISO0);
  const out = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: true });
  assert.equal(out.status, 'claimed');
  assert.equal(out.dashboard, 'skipped: dry run');
  assert.equal(out.stale[0].dashboard, undefined);
  assert.deepEqual(events, []);
});

test('release posts released only when status is released', async () => {
  const { d, events, stateDir } = fake();
  assert.equal((await cmdRelease(d, { repo: R, issue: 1, runId: 'me' })).status, 'not_claimed');
  writeLock(stateDir, R, 1, 'owner-run', ISO0);
  const intruder = await cmdRelease(d, { repo: R, issue: 1, runId: 'intruder' });
  assert.deepEqual(intruder, { status: 'not_owner' });
  assert.deepEqual(events, []);
  const out = await cmdRelease(d, { repo: R, issue: 1, runId: 'owner-run' });
  assert.equal(out.dashboard, 'sent');
  assert.deepEqual(events, [{ run_id: 'owner-run', repo: R, issue_number: 1, event: 'released', occurred_at: ISO0 }]);
  assert.equal('action' in events[0], false);
});

test('stale sweep posts expired per entry with run_id, repo, issue and now', async () => {
  const now = T0 + 5 * H;
  const { d, events, stateDir } = fake({ nowMs: now, issues: { [R]: [] } });
  writeLock(stateDir, R, 4, 'old-a', ISO0);
  writeLock(stateDir, 'o/s', 7, 'old-b', ISO0);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  const nowIso = new Date(now).toISOString();
  assert.deepEqual(events.map((e) => [e.event, e.run_id, e.repo, e.issue_number, e.occurred_at]).sort(), [
    ['expired', 'old-a', R, 4, nowIso], ['expired', 'old-b', 'o/s', 7, nowIso],
  ]);
  assert.ok(out.stale.length === 2 && out.stale.every((s) => s.dashboard === 'sent'));
});

test('stale sweep skips the post when the claim has no run_id', async () => {
  const { d, events, stateDir } = fake({ nowMs: T0 + 5 * H, issues: { [R]: [] } });
  const dir = join(stateDir, 'locks', lockName(R, 4));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo: R, issue: 4, action: 'plan', claimed_at: ISO0 }));
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(events, []);
  assert.equal(out.stale.length, 1);
  assert.equal(existsSync(dir), false);
});

test('dashboard failure never changes claim, release or stale results', async () => {
  for (const mode of ['failed: 500', 'throws']) {
    const { d, stateDir } = fake({ nowMs: T0 + 5 * H, issues: { [R]: [issue(1)] }, dashboardResult: mode });
    if (mode === 'throws') d.dashboard = { post: async () => { throw new Error('boom'); } };
    writeLock(stateDir, R, 4, 'old', ISO0);
    const claimed = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
    assert.equal(claimed.status, 'claimed');
    assert.equal(claimed.dashboard, mode === 'throws' ? 'failed: boom' : mode);
    assert.equal(claimed.stale[0].dashboard, mode === 'throws' ? 'failed: boom' : mode);
    assert.ok(existsSync(join(stateDir, 'locks', lockName(R, 1))));
    const released = await cmdRelease(d, { repo: R, issue: 1, runId: 'a' });
    assert.equal(released.status, 'released');
    assert.equal(existsSync(join(stateDir, 'locks', lockName(R, 1))), false);
  }
});

test('main awaits the command and keeps list output free of a dashboard field', async () => {
  const { d } = fake({ issues: { [R]: [issue(5)] } });
  const out = await main(['list', '--repo', R], d);
  assert.equal('dashboard' in out, false);
  assert.equal(out.candidates.length, 1);
  const none = await main(['claim', '--repo', R, '--run-id', 'x'], fake({ armed: false }).d);
  assert.deepEqual(none, { status: 'not_armed' });
});

// ---------- dashboard config and sender ----------

test('resolveDashboardUrl: default, env override, https or localhost http only', () => {
  assert.equal(resolveDashboardUrl({}), 'https://factory.codyssey.dev');
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'https://x.example/' }), 'https://x.example');
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'http://localhost:8787' }), 'http://localhost:8787');
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'http://127.0.0.1:3000' }), 'http://127.0.0.1:3000');
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'http://factory.codyssey.dev' }), undefined);
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'http://localhost.evil.com' }), undefined);
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'ftp://localhost' }), undefined);
  assert.equal(resolveDashboardUrl({ FACTORY_DASHBOARD_URL: 'not a url' }), undefined);
});

test('resolveIngestToken: env wins, else Keychain through the runner, trimmed', () => {
  let ran = 0;
  const run = (args) => (ran++, assert.deepEqual(args, ['find-generic-password', '-s', 'codyssey-factory-ingest', '-w']), 'kc-token\n');
  assert.equal(resolveIngestToken({ FACTORY_INGEST_TOKEN: 'env-token' }, run), 'env-token');
  assert.equal(ran, 0);
  assert.equal(resolveIngestToken({}, run), 'kc-token');
  assert.equal(resolveIngestToken({}, () => { throw new Error('not found'); }), undefined);
  assert.equal(resolveIngestToken({}, () => '\n'), undefined);
});

function captureStderr(fn) {
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  return fn().finally(() => { console.error = orig; }).then((r) => [r, lines]);
}

const EV = { run_id: 'R1', repo: R, issue_number: 3, event: 'claimed', action: 'plan', occurred_at: ISO0 };
const res = (status) => ({ status });

test('sender posts the contract request and treats 201 and 200 as sent', async () => {
  for (const status of [201, 200]) {
    const reqs = [];
    const dash = makeDashboard({
      env: { FACTORY_INGEST_TOKEN: 'secret', FACTORY_DASHBOARD_URL: 'https://dash.example/' },
      fetchImpl: async (url, init) => (reqs.push([url, init]), res(status)),
    });
    assert.equal(await dash.post(EV), 'sent');
    const [[url, init]] = reqs;
    assert.equal(url, 'https://dash.example/api/runs');
    assert.equal(init.method, 'POST');
    assert.deepEqual(init.headers, { Authorization: 'Bearer secret', 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(init.body), EV);
    assert.ok(init.signal instanceof AbortSignal);
  }
});

test('sender: no token and bad url skip without fetching, with one stderr line and no token', async () => {
  let fetched = 0;
  const fetchImpl = async () => (fetched++, res(201));
  const noToken = makeDashboard({ env: {}, fetchImpl, runSecurity: () => { throw new Error('nope'); } });
  const [r1, l1] = await captureStderr(() => noToken.post(EV));
  assert.equal(r1, 'skipped: no token');
  assert.deepEqual(l1, [`pick-up: dashboard claimed for ${R}#3 skipped: no token`]);
  const badUrl = makeDashboard({ env: { FACTORY_DASHBOARD_URL: 'http://evil.example', FACTORY_INGEST_TOKEN: 'secret' }, fetchImpl });
  const [r2, l2] = await captureStderr(() => badUrl.post(EV));
  assert.equal(r2, 'skipped: bad url');
  assert.deepEqual(l2, [`pick-up: dashboard claimed for ${R}#3 skipped: bad url`]);
  assert.equal(fetched, 0);
});

test('sender retries 5xx with 0.5s then 1s waits, 3 attempts in all', async () => {
  const waits = [];
  let calls = 0;
  const dash = makeDashboard({
    env: { FACTORY_INGEST_TOKEN: 'secret' },
    fetchImpl: async () => (calls++, res(503)),
    sleep: async (ms) => void waits.push(ms),
  });
  const [r, lines] = await captureStderr(() => dash.post(EV));
  assert.equal(r, 'failed: 503');
  assert.equal(calls, 3);
  assert.deepEqual(waits, [500, 1000]);
  assert.deepEqual(lines, [`pick-up: dashboard claimed for ${R}#3 failed: 503`]);
  assert.ok(!lines.join().includes('secret'));
});

test('sender recovers when a retry succeeds', async () => {
  const seq = [res(500), res(502), res(201)];
  const dash = makeDashboard({ env: { FACTORY_INGEST_TOKEN: 's' }, fetchImpl: async () => seq.shift(), sleep: async () => {} });
  assert.equal(await dash.post(EV), 'sent');
  assert.equal(seq.length, 0);
});

test('sender never retries 4xx', async () => {
  let calls = 0;
  const dash = makeDashboard({ env: { FACTORY_INGEST_TOKEN: 's' }, fetchImpl: async () => (calls++, res(401)), sleep: async () => { throw new Error('slept'); } });
  const [r] = await captureStderr(() => dash.post(EV));
  assert.equal(r, 'failed: 401');
  assert.equal(calls, 1);
});

test('sender retries network errors and timeouts, and reports a short reason', async () => {
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  let calls = 0;
  const dash = makeDashboard({ env: { FACTORY_INGEST_TOKEN: 's' }, fetchImpl: async () => { calls++; throw timeout; }, sleep: async () => {} });
  const [r] = await captureStderr(() => dash.post(EV));
  assert.equal(r, 'failed: timeout');
  assert.equal(calls, 3);
  const net = makeDashboard({
    env: { FACTORY_INGEST_TOKEN: 's' },
    fetchImpl: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); },
    sleep: async () => {},
  });
  const [r2] = await captureStderr(() => net.post(EV));
  assert.equal(r2, 'failed: ECONNREFUSED');
});

test('sender resolves the Keychain token once per process', async () => {
  let kc = 0;
  const dash = makeDashboard({ env: {}, runSecurity: () => (kc++, 'tok'), fetchImpl: async () => res(201) });
  await dash.post(EV);
  await dash.post(EV);
  assert.equal(kc, 1);
});

// ---------- folders a killed sweep left in expired/ ----------

// A folder in expired/ named <lock>.<takenAtMs>.<uuid>, or <lock>.<uuid> (a #10 sweep) when takenAtMs is undefined.
function expiredLock(stateDir, lock, takenAtMs, content) {
  const name = takenAtMs === undefined ? `${lock}.${randomUUID()}` : `${lock}.${takenAtMs}.${randomUUID()}`;
  const dir = join(stateDir, 'expired', name);
  mkdirSync(dir, { recursive: true });
  if (content !== undefined) writeFileSync(join(dir, 'claim.json'), content);
  utimesSync(dir, new Date(T0), new Date(T0));
  return dir;
}

const CLAIM4 = JSON.stringify({ repo: R, issue: 4, action: 'plan', run_id: 'old', claimed_at: ISO0 });
const stuck = () => ({ [R]: [issue(4, ['factory', 'factory-running'])] });
const TAKEN = T0 + 5 * H;
const LATER = TAKEN + 4 * H + 1000;
const staleComment = `Factory run old claimed this issue at ${ISO0} and did not release it within 4 hours. Marked factory-failed. Remove the label to retry.`;
const ghWrites = (calls) => calls.filter(([n]) => GH_WRITES.includes(n));

test('expired: a folder taken more than 4 hours ago is finished like a stale lock', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck(), labels: allLabels() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, dashboard: 'sent' }]);
  assert.deepEqual(ghWrites(calls), [
    ['addLabel', R, 4, 'factory-failed'],
    ['comment', R, 4, staleComment],
    ['removeLabel', R, 4, 'factory-running'],
  ]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(readdirSync(join(stateDir, 'expired')), []);
  assert.deepEqual(events.map((e) => [e.event, e.run_id]), [['expired', 'old']]);
});

test('expired: a folder taken exactly 4 hours ago is left alone', async () => {
  const { d, calls, stateDir } = fake({ nowMs: TAKEN + 4 * H, issues: stuck() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), true);
  assert.deepEqual(ghWrites(calls), []);
});

test('#240: a folder in expired/ taken an hour ahead is left alone, one taken more than 4 hours ahead is finished', async () => {
  const kept = fake({ nowMs: T0, issues: stuck() });
  const keptDir = expiredLock(kept.stateDir, 'o-r-4', T0 + 1 * H, CLAIM4);
  const keptOut = await cmdClaim(kept.d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(keptOut.stale, []);
  assert.equal(existsSync(keptDir), true);
  assert.deepEqual(ghWrites(kept.calls), []);

  const late = fake({ nowMs: T0, issues: stuck(), labels: allLabels() });
  const lateDir = expiredLock(late.stateDir, 'o-r-4', T0 + 4 * H + 1000, CLAIM4);
  const lateOut = await cmdClaim(late.d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(lateOut.stale.length, 1);
  assert.equal(lateOut.stale[0].run_id, 'old');
  assert.equal(existsSync(lateDir), false);
  assert.deepEqual(readdirSync(join(late.stateDir, 'expired')), []);
});

test('expired: two claims sweeping one folder handle it once', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck() });
  expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  // Claim B starts inside claim A's first clock read: after A listed the folder, before A takes it.
  const dB = { ...d };
  let claimB;
  d.now = () => {
    claimB ??= cmdClaim(dB, { repos: [R], runId: 'b', dryRun: false });
    return LATER;
  };
  const a = await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
  assert.ok(claimB);
  const b = await claimB;
  assert.equal(a.stale.length + b.stale.length, 1);
  assert.equal(calls.filter(([n]) => n === 'comment').length, 1);
  assert.equal(calls.filter(([n, , , l]) => n === 'addLabel' && l === 'factory-failed').length, 1);
  assert.deepEqual(events.map((e) => e.event), ['expired']);
});

for (const [name, setup] of [
  ['a lock another claim just took from locks/', (stateDir) => rawLock(stateDir, lockName(R, 4), CLAIM4, T0)],
  ['a folder another claim just took again', (stateDir) => expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4)],
]) {
  test(`expired: ${name} is not taken by a second claim while the first one handles it`, async () => {
    const { d, calls, stateDir } = fake({ nowMs: LATER, issues: stuck() });
    setup(stateDir);
    // Claim B sweeps while claim A removes factory-running, after A moved the folder.
    const dB = { ...d, gh: { ...d.gh } };
    const removeLabel = d.gh.removeLabel;
    let claimB;
    d.gh.removeLabel = (...a) => {
      claimB ??= cmdClaim(dB, { repos: [R], runId: 'b', dryRun: false });
      return removeLabel(...a);
    };
    await cmdClaim(d, { repos: [R], runId: 'a', dryRun: false });
    assert.ok(claimB);
    await claimB;
    assert.equal(calls.filter(([n]) => n === 'comment').length, 1);
    assert.equal(calls.filter(([n, , , l]) => n === 'addLabel' && l === 'factory-failed').length, 1);
  });
}

test('expired: dry-run lists an old folder and changes nothing', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: true });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0 }]);
  assert.equal(existsSync(dir), true);
  assert.equal(readdirSync(join(stateDir, 'expired')).length, 1);
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events, []);
});

test('expired: a folder whose issue a live claim holds again is removed with no gh write', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck() });
  const live = writeLock(stateDir, R, 4, 'live', new Date(LATER - H).toISOString());
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), false);
  assert.equal(JSON.parse(readFileSync(join(live, 'claim.json'), 'utf8')).run_id, 'live');
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events, []);
});

test('expired: a folder whose issue has needs-plan-approval and no factory-running is removed with no gh write', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: { [R]: [issue(4, ['factory', 'needs-plan-approval'])] } });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events, []);
});

test('expired: a folder whose issue has factory-failed and no factory-running is listed with the expired event and no gh write', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: { [R]: [issue(4, ['factory', 'factory-failed'])] } });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, dashboard: 'sent' }]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events.map((e) => [e.event, e.run_id]), [['expired', 'old']]);
});

test('expired: dry-run lists a folder whose issue has factory-failed and changes nothing', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: { [R]: [issue(4, ['factory', 'factory-failed'])] } });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: true });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0 }]);
  assert.equal(existsSync(dir), true);
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events, []);
});

test('expired: an unreadable folder whose issue has factory-failed and no factory-running is listed with no event and no gh write', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: { [R]: [issue(4, ['factory', 'factory-failed'])] } });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, undefined);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, reason: 'no claim.json', changed_at: ISO0 }]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events, []);
});

test('expired: a gh error puts the folder back under its old name and the next tick retries', async () => {
  const { d, stateDir } = fake({ nowMs: LATER, issues: stuck() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const addLabel = d.gh.addLabel;
  d.gh.addLabel = () => { throw new Error('gh down'); };
  await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun: false }), /gh down/);
  assert.equal(existsSync(join(dir, 'claim.json')), true);
  assert.equal(readdirSync(join(stateDir, 'expired')).length, 1);
  assert.equal(existsSync(join(stateDir, 'locks', 'o-r-4')), false);
  d.gh.addLabel = addLabel;
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(out.stale.length, 1);
  assert.equal(existsSync(dir), false);
});

test('expired: a folder from a #10 sweep, with no take time in its name, is finished at once', async () => {
  const { d, calls, stateDir } = fake({ nowMs: TAKEN, issues: stuck() });
  const dir = expiredLock(stateDir, 'o-r-4', undefined, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(out.stale.length, 1);
  assert.equal(out.stale[0].lock, 'o-r-4');
  assert.equal(calls.filter(([n]) => n === 'comment').length, 1);
  assert.equal(existsSync(dir), false);
});

test('expired: an unreadable folder of a repo with dots in its name keeps its full lock name', async () => {
  const D = 'o/my.repo';
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: { [D]: [issue(4, ['factory', 'factory-running'])] }, labels: { [D]: FACTORY_LABELS } });
  expiredLock(stateDir, 'o-my.repo-4', TAKEN, undefined);
  const out = await cmdClaim(d, { repos: [D], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-my.repo-4', repo: D, issue: 4, reason: 'no claim.json', changed_at: ISO0 }]);
  assert.deepEqual(ghWrites(calls), [
    ['addLabel', D, 4, 'factory-failed'],
    ['comment', D, 4, unreadableComment('no claim.json')],
    ['removeLabel', D, 4, 'factory-running'],
  ]);
  assert.deepEqual(events, []);
});

test('expired: an unreadable folder matching no --repo is removed and listed by folder only', async () => {
  const { d, calls, stateDir } = fake({ nowMs: LATER, issues: { [R]: [] } });
  const dir = expiredLock(stateDir, 'other-repo-7', TAKEN, undefined);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'other-repo-7', reason: 'no claim.json', changed_at: ISO0 }]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(calls.filter(([n]) => n === 'getIssue' || GH_WRITES.includes(n)), []);
});

test('expired: a plain file and a folder without a taken name are left alone', async () => {
  const { d, stateDir } = fake({ nowMs: LATER, issues: { [R]: [] } });
  const file = join(stateDir, 'expired', `o-r-4.${TAKEN}.${randomUUID()}`);
  const other = join(stateDir, 'expired', 'notes');
  mkdirSync(other, { recursive: true });
  writeFileSync(file, '');
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(file), true);
  assert.equal(existsSync(other), true);
});

test('expired: a folder whose issue has factory-running and factory-failed is finished', async () => {
  const { d, calls, stateDir } = fake({ nowMs: LATER, issues: { [R]: [issue(4, ['factory', 'factory-running', 'factory-failed'])] }, labels: allLabels() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.equal(out.stale.length, 1);
  assert.deepEqual(ghWrites(calls), [
    ['addLabel', R, 4, 'factory-failed'],
    ['comment', R, 4, staleComment],
    ['removeLabel', R, 4, 'factory-running'],
  ]);
  assert.equal(existsSync(dir), false);
});

test('expired: a failed issue read puts the folder back under its old name', async () => {
  for (const dryRun of [false, true]) {
    const { d, calls, stateDir } = fake({ nowMs: LATER, issues: stuck() });
    const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
    d.gh.getIssue = () => { throw new Error('gh down'); };
    await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun }), /gh down/);
    assert.equal(existsSync(join(dir, 'claim.json')), true);
    assert.equal(readdirSync(join(stateDir, 'expired')).length, 1);
    assert.deepEqual(ghWrites(calls), []);
  }
});

for (const [name, setup] of [
  ['a stale lock', (stateDir) => rawLock(stateDir, lockName(R, 4), CLAIM4, T0)],
  ['a folder in expired/', (stateDir) => expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4)],
]) {
  test(`expired: a failed factory-running removal keeps ${name} and the next tick finishes the issue`, async () => {
    const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck(), labels: allLabels() });
    const dir = setup(stateDir);
    const removeLabel = d.gh.removeLabel;
    d.gh.removeLabel = () => { throw new Error('HTTP 502'); };
    await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun: false }));
    assert.equal(existsSync(join(dir, 'claim.json')), true);
    assert.deepEqual(events, []);
    d.gh.removeLabel = removeLabel;
    const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
    assert.equal(out.stale.length, 1);
    assert.equal(existsSync(dir), false);
    assert.ok(!labelNamesOf(d, 4).includes('factory-running'));
    assert.ok(labelNamesOf(d, 4).includes('factory-failed'));
    assert.ok(calls.filter(([n]) => n === 'comment').length <= 2);
  });
}

const labelNamesOf = (d, n) => d.gh.getIssue(R, n).labels.map((l) => l.name);

test('expired: a confirming read that fails once is reported by the next tick with no gh write', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck(), labels: allLabels() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const getIssue = d.gh.getIssue;
  let reads = 0;
  d.gh.getIssue = (...a) => {
    reads += 1;
    if (reads === 2) throw new Error('HTTP 502');
    return getIssue(...a);
  };
  // Tick 1: the re-take read is read 1, the confirming read after the label writes is read 2 and throws.
  await assert.rejects(cmdClaim(d, { repos: [R], runId: 'new', dryRun: false }), /HTTP 502/);
  assert.deepEqual(events, []);
  assert.equal(existsSync(join(dir, 'claim.json')), true);
  const writes = ghWrites(calls).length;
  assert.equal(writes, 3);
  // Tick 2, same clock: factory-failed is on, factory-running is gone, no lock holds the issue.
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, dashboard: 'sent' }]);
  assert.equal(ghWrites(calls).length, writes);
  assert.deepEqual(events.map((e) => [e.event, e.run_id]), [['expired', 'old']]);
  assert.deepEqual(readdirSync(join(stateDir, 'expired')), []);
});

test('expired: dry-run neither lists nor removes a folder whose issue moved on', async () => {
  const { d, calls, stateDir } = fake({ nowMs: LATER, issues: { [R]: [issue(4, ['factory', 'needs-plan-approval'])] } });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: true });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), true);
  assert.deepEqual(ghWrites(calls), []);
});

test('expired: a lock seen before the issue read wins over a release that finishes during the read', async () => {
  const { d, calls, stateDir } = fake({ nowMs: LATER, issues: stuck() });
  const live = writeLock(stateDir, R, 4, 'live', new Date(LATER - H).toISOString());
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const getIssue = d.gh.getIssue;
  // Covers the lock check before the issue read: it sees the live lock and returns, so this read never
  // runs. Without that check, the read would return the labels from before the release while the
  // release removes the lock, and the issue would look stuck.
  d.gh.getIssue = (...a) => {
    const found = structuredClone(getIssue(...a));
    rmSync(live, { recursive: true, force: true });
    return found;
  };
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(ghWrites(calls), []);
});

test('expired: a claim that locks the issue during the issue read is not marked failed', async () => {
  const { d, calls, stateDir, events } = fake({ nowMs: LATER, issues: stuck() });
  const dir = expiredLock(stateDir, 'o-r-4', TAKEN, CLAIM4);
  const getIssue = d.gh.getIssue;
  // No lock before the read, so the read runs. A new claim locks the issue meanwhile; the read still
  // shows factory-running, and only the lock check after the read sees the claim.
  d.gh.getIssue = (...a) => {
    const found = structuredClone(getIssue(...a));
    writeLock(stateDir, R, 4, 'live', new Date(LATER).toISOString());
    return found;
  };
  const out = await cmdClaim(d, { repos: [R], runId: 'new', dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(readdirSync(join(stateDir, 'expired')), []);
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'locks', lockName(R, 4), 'claim.json'), 'utf8')).run_id, 'live');
  assert.deepEqual(ghWrites(calls), []);
  assert.deepEqual(events, []);
});

// ---------- usage limit: classification, busy, adoption ----------

const OLD_RUN = 'aaaaaaaa-0000-4000-8000-000000000001';
const NEW_RUN = 'bbbbbbbb-0000-4000-8000-000000000002';
const MINUTE = 60 * 1000;

// A lock for run `runId` of o/r#n plus, unless `transcript` is false, a session transcript for it.
// `stoppedAt` is the limit's resetsAt in ms; `transcript: 'working'` ends with a normal assistant turn.
function limitLock(f, { n = 1, repo = R, runId = OLD_RUN, claimedAt = T0 - 1 * H, stoppedAt, action = 'implement', attempt = 2, stage, transcript = true, type = 'five_hour', startedAt } = {}) {
  const dir = join(f.stateDir, 'locks', lockName(repo, n));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo, issue: n, action, attempt, run_id: runId, claimed_at: new Date(claimedAt).toISOString() }));
  f.d.claudeProjects ??= makeTmp('projects-');
  if (transcript) {
    const folder = join(f.d.claudeProjects, '-work-repo');
    mkdirSync(folder, { recursive: true });
    const rec = (o) => JSON.stringify(o);
    const lines = [rec({ type: 'user', timestamp: new Date(startedAt ?? claimedAt - 10 * MINUTE).toISOString(), message: { content: `RUN_ID ${runId}` } })];
    if (stage) lines.push(rec({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__report-stage__report_stage', input: { stage } }] } }));
    lines.push(transcript === 'working'
      ? rec({ type: 'assistant', message: { content: [{ type: 'text', text: 'still going' }] } })
      : rec({
        type: 'assistant', isApiErrorMessage: true, apiError: 'usage_limit_reached',
        apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt: Math.floor(stoppedAt / 1000), rateLimitType: type } },
        message: { content: [{ type: 'text', text: 'limit' }] },
      }));
    writeFileSync(join(folder, `${runId}.jsonl`), `${lines.join('\n')}\n`);
  }
  return dir;
}

const classify = (f, name = lockName(R, 1)) => classifyLock(f.d, inspectLock(join(f.stateDir, 'locks', name)));

test('classify: no transcript follows the 4 hour rule, running then stale', () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { transcript: false, claimedAt: T0 - 1 * H });
  assert.equal(classify(f).state, 'running');
  limitLock(f, { transcript: false, claimedAt: T0 - 4 * H });
  assert.equal(classify(f).state, 'running', 'exactly 4 hours');
  limitLock(f, { transcript: false, claimedAt: T0 - 4 * H - 1 });
  assert.equal(classify(f).state, 'stale');
});

test('classify: a transcript that does not end at the limit is running', () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { transcript: 'working' });
  assert.equal(classify(f).state, 'running');
});

test('classify: paused before the reset, resumable from reset + 1 minute, stale after reset + 4 hours', () => {
  const resetsAt = T0 - 30 * MINUTE;
  const at = (nowMs) => {
    const f = fake({ nowMs });
    limitLock(f, { stoppedAt: resetsAt, stage: 'plan' });
    return classify(f);
  };
  assert.equal(at(resetsAt - 1).state, 'paused');
  assert.equal(at(resetsAt + MINUTE - 1).state, 'paused');
  const resumable = at(resetsAt + MINUTE);
  assert.equal(resumable.state, 'resumable');
  assert.equal(resumable.stop.lastStage, 'plan');
  assert.equal(resumable.stop.rateLimitType, 'five_hour');
  assert.equal(at(resetsAt + 4 * H).state, 'resumable', 'exactly 4 hours after the reset');
  assert.equal(at(resetsAt + 4 * H + 1).state, 'stale');
});

test('classify: a weekly limit holds a lock for days, although claimed_at is long past 4 hours', () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { claimedAt: T0 - 30 * H, stoppedAt: T0 + 3 * 24 * H, type: 'seven_day' });
  assert.equal(classify(f).state, 'paused');
});

test('busy: reports a running lock, a paused one with paused_until, and nothing for resumable or stale', async () => {
  const f = fake({ nowMs: T0 });
  const stale2 = { lock: 'o-r-2', repo: R, issue: 2, run_id: OLD_RUN, claimed_at: new Date(T0 - 5 * H).toISOString(), age_minutes: 300 };
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), { busy: false, stale: [] });
  limitLock(f, { n: 1, stoppedAt: T0 - 10 * MINUTE });
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), { busy: false, stale: [] }, 'resumable');
  limitLock(f, { n: 2, transcript: false, claimedAt: T0 - 5 * H });
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), { busy: false, stale: [stale2] }, 'stale');
  limitLock(f, { n: 3, runId: NEW_RUN, stoppedAt: T0 + 2 * H });
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), {
    busy: true, lock: 'o-r-3', claimed_at: new Date(T0 - 1 * H).toISOString(), state: 'paused', paused_until: new Date(T0 + 2 * H).toISOString(), stale: [stale2],
  });
  limitLock(f, { n: 4, runId: 'cccccccc-0000-4000-8000-000000000003', transcript: false, claimedAt: T0 - 1 * H });
  assert.equal((await cmdBusy(f.d, { repos: [R] })).lock, 'o-r-3', 'first by folder name');
  rmSync(join(f.stateDir, 'locks', 'o-r-3'), { recursive: true });
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), {
    busy: true, lock: 'o-r-4', claimed_at: new Date(T0 - 1 * H).toISOString(), state: 'running', stale: [stale2],
  });
});

test('#240: busy counts a lock claimed an hour ahead as running and one more than 4 hours ahead as not busy', async () => {
  const kept = fake({ nowMs: T0 });
  limitLock(kept, { n: 1, transcript: false, claimedAt: T0 + 1 * H });
  assert.deepEqual(await cmdBusy(kept.d, { repos: [R] }), {
    busy: true, lock: 'o-r-1', claimed_at: new Date(T0 + 1 * H).toISOString(), state: 'running', stale: [],
  });

  const late = fake({ nowMs: T0 });
  limitLock(late, { n: 1, transcript: false, claimedAt: T0 + 4 * H + 1000 });
  assert.deepEqual((await cmdBusy(late.d, { repos: [R] })).busy, false);
});

test('busy: a lock claimed more than 4 hours ahead is listed under stale with a negative age and is not moved', async () => {
  const f = fake({ nowMs: T0 });
  const claimedAt = T0 + 5 * H;
  limitLock(f, { n: 1, transcript: false, claimedAt });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.equal(out.busy, false);
  assert.equal(out.stale.length, 1);
  assert.equal(out.stale[0].lock, 'o-r-1');
  assert.equal(out.stale[0].claimed_at, new Date(claimedAt).toISOString());
  assert.equal(out.stale[0].age_minutes, -300);
  assert.equal(existsSync(join(f.stateDir, 'locks', 'o-r-1')), true);
  assert.equal(existsSync(join(f.stateDir, 'expired')) && readdirSync(join(f.stateDir, 'expired')).length > 0, false);
});

const pausedEvent = (n, runId, resetMs) => ({
  run_id: runId, repo: R, issue_number: n, event: 'paused', paused_until: new Date(resetMs).toISOString(), occurred_at: ISO0,
});

test('busy: a paused lock posts one paused event without an action, and the output is unchanged', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { n: 3, runId: NEW_RUN, stoppedAt: T0 + 2 * H });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.deepEqual(out, {
    busy: true, lock: 'o-r-3', claimed_at: new Date(T0 - 1 * H).toISOString(), state: 'paused', paused_until: new Date(T0 + 2 * H).toISOString(), stale: [],
  });
  assert.deepEqual(f.events, [pausedEvent(3, NEW_RUN, T0 + 2 * H)]);
  assert.equal('action' in f.events[0], false);
});

test('busy: a running lock first and a paused one later: output names the running lock, the paused one is still sent', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { n: 1, runId: 'cccccccc-0000-4000-8000-000000000003', transcript: false, claimedAt: T0 - 1 * H });
  limitLock(f, { n: 2, runId: NEW_RUN, stoppedAt: T0 + 2 * H });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.deepEqual(out, { busy: true, lock: 'o-r-1', claimed_at: new Date(T0 - 1 * H).toISOString(), state: 'running', stale: [] });
  assert.deepEqual(f.events, [pausedEvent(2, NEW_RUN, T0 + 2 * H)]);
});

test('busy: two paused locks post two events in folder order', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { n: 7, runId: NEW_RUN, stoppedAt: T0 + 3 * H });
  limitLock(f, { n: 2, runId: OLD_RUN, stoppedAt: T0 + 2 * H });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.equal(out.lock, 'o-r-2');
  assert.deepEqual(f.events, [pausedEvent(2, OLD_RUN, T0 + 2 * H), pausedEvent(7, NEW_RUN, T0 + 3 * H)]);
});

test('busy: resumable, stale, running, unreadable, hand-started and other-repo locks send no paused event', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { n: 1, stoppedAt: T0 - 10 * MINUTE });
  limitLock(f, { n: 2, runId: 'cccccccc-0000-4000-8000-000000000003', transcript: false, claimedAt: T0 - 5 * H });
  limitLock(f, { n: 3, runId: 'cccccccc-0000-4000-8000-000000000004', transcript: false, claimedAt: T0 - 1 * H });
  rawLock(f.stateDir, 'o-r-4', '{not json', T0 - 1 * H);
  handStartedLock(f, { n: 5, runId: 'cccccccc-0000-4000-8000-000000000005' });
  limitLock(f, { repo: 'o/other', n: 6, runId: 'cccccccc-0000-4000-8000-000000000006', stoppedAt: T0 + 2 * H });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.equal(out.state, 'running');
  assert.deepEqual(f.events, []);
});

test('busy: a failing dashboard leaves the output unchanged', async () => {
  for (const mode of ['failed: 503', 'throws']) {
    const f = fake({ nowMs: T0, dashboardResult: mode });
    if (mode === 'throws') f.d.dashboard = { post: async () => { throw new Error('boom'); } };
    limitLock(f, { n: 3, runId: NEW_RUN, stoppedAt: T0 + 2 * H });
    assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), {
      busy: true, lock: 'o-r-3', claimed_at: new Date(T0 - 1 * H).toISOString(), state: 'paused', paused_until: new Date(T0 + 2 * H).toISOString(), stale: [],
    });
  }
});

test('busy: calling it twice sends the paused event twice', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { n: 3, runId: NEW_RUN, stoppedAt: T0 + 2 * H });
  await cmdBusy(f.d, { repos: [R] });
  await cmdBusy(f.d, { repos: [R] });
  assert.deepEqual(f.events, [pausedEvent(3, NEW_RUN, T0 + 2 * H), pausedEvent(3, NEW_RUN, T0 + 2 * H)]);
});

test('busy: only locks of the given repos count, and a longer repo name does not match a shorter one', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { repo: 'codysseydev/codyssey-frontend', n: 12, transcript: false });
  assert.deepEqual(await cmdBusy(f.d, { repos: ['codysseydev/codyssey'] }), { busy: false, stale: [] });
  assert.equal((await cmdBusy(f.d, { repos: ['codysseydev/codyssey', 'codysseydev/codyssey-frontend'] })).lock, 'codysseydev-codyssey-frontend-12');
  assert.equal((await cmdBusy(f.d, { repos: ['codysseydev/codyssey-frontend'] })).busy, true);
});

test('busy: an unreadable lock is not busy, young or old', async () => {
  const f = fake({ nowMs: Date.now() });
  rawLock(f.stateDir, 'o-r-5', undefined, Date.now() - 1 * H);
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), { busy: false, stale: [] });
  rawLock(f.stateDir, 'o-r-6', '{not json', Date.now() - 1 * H);
  assert.deepEqual(await cmdBusy(f.d, { repos: [R] }), { busy: false, stale: [] });
  rawLock(f.stateDir, 'o-r-5', undefined, Date.now() - 5 * H);
  const old = await cmdBusy(f.d, { repos: [R] });
  assert.equal(old.busy, false);
  assert.deepEqual(old.stale.map((e) => e.lock), ['o-r-5']);
});

test('classify: a later-started session that mentions the run id and ends at the limit does not pause the lock', () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { transcript: 'working', startedAt: T0 - 70 * MINUTE });
  const other = join(f.d.claudeProjects, '-other');
  mkdirSync(other, { recursive: true });
  const rec = (o) => JSON.stringify(o);
  writeFileSync(join(other, 'owner.jsonl'), [
    rec({ type: 'user', timestamp: new Date(T0 - 10 * MINUTE).toISOString(), message: { content: `cat claim.json ${OLD_RUN}` } }),
    rec({ type: 'assistant', apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: Math.floor((T0 + 2 * H) / 1000), rateLimitType: 'five_hour' } }, message: { content: [] } }),
  ].join('\n'));
  assert.equal(classify(f).state, 'running');
});

test('classify: an earlier-started unrelated session that mentions the run id does not shadow the real transcript', () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { stoppedAt: T0 - 10 * MINUTE, startedAt: T0 - 70 * MINUTE });
  const other = join(f.d.claudeProjects, '-other');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'earlier.jsonl'), `${JSON.stringify({ type: 'user', timestamp: new Date(T0 - 90 * MINUTE).toISOString(), message: { content: OLD_RUN } })}\n`);
  assert.equal(classify(f).state, 'resumable');
});

test('parseArgs and main: busy takes only --repo and prints one object', async () => {
  assert.deepEqual(parseArgs(['busy', '--repo', R, '--repo', 'o/s']).repos, [R, 'o/s']);
  for (const extra of [['--run-id', 'x'], ['--dry-run'], ['--only', 'o/r#1'], ['--issue', '1']]) {
    assert.throws(() => parseArgs(['busy', '--repo', R, ...extra]), UsageError);
  }
  assert.throws(() => parseArgs(['busy']), UsageError);
  const f = fake({ nowMs: T0 });
  assert.deepEqual(await main(['busy', '--repo', R], f.d), { busy: false, stale: [] });
});

const resumable = (extra = {}) => ({ stoppedAt: T0 - 10 * MINUTE, stage: 'implementation', ...extra });
const commentsOf = (f) => f.calls.filter(([n]) => n === 'comment');

test('claim adopts a resumable lock: same issue, action and attempt, new run id, one comment, two events', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved']), issue(2)] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable({ type: 'seven_day' }));
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.deepEqual(out, {
    status: 'claimed',
    resumed: true,
    resumed_from: OLD_RUN,
    stopped_at_limit: {
      resets_at: new Date(T0 - 10 * MINUTE).toISOString(),
      rate_limit_type: 'seven_day',
      transcript: join(f.d.claudeProjects, '-work-repo', `${OLD_RUN}.jsonl`),
      last_stage: 'implementation',
    },
    repo: R, issue: 1, title: 't1', parent: null, children: [], builds_on: null, action: 'implement', attempt: 2, run_id: NEW_RUN, dry_run: false, dashboard: 'sent', stale: [],
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'claim.json'), 'utf8')), {
    repo: R, issue: 1, action: 'implement', attempt: 2, run_id: NEW_RUN, claimed_at: ISO0, resumed_from: OLD_RUN,
  });
  assert.ok(existsSync(join(dir, `adopted-${OLD_RUN}`)));
  assert.deepEqual(commentsOf(f), [[
    'comment', R, 1,
    `Factory run ${OLD_RUN} stopped at the Claude usage limit (seven_day, resets ${new Date(T0 - 10 * MINUTE).toISOString()}). Resumed by factory run ${NEW_RUN} at ${ISO0}. Action: implement. Last stage reported: implementation.`,
  ]]);
  assert.deepEqual(f.calls.filter(([n]) => n === 'addLabel' || n === 'removeLabel'), [], 'factory-running stays as it is');
  assert.deepEqual(f.events, [
    { run_id: OLD_RUN, repo: R, issue_number: 1, event: 'released', occurred_at: ISO0 },
    { run_id: NEW_RUN, repo: R, issue_number: 1, event: 'claimed', action: 'implement', attempt: 2, resumed_from: OLD_RUN, occurred_at: ISO0 },
  ]);
  assert.ok(!f.calls.some(([n]) => n === 'listOpen'), 'no new candidate is looked up');
});

test('adopted lock: a second claim sees a running lock, and release by the new run id works', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable());
  await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(classify(f).state, 'running');
  const again = await cmdClaim(f.d, { repos: [R], runId: 'dddddddd-0000-4000-8000-000000000004', dryRun: false });
  assert.equal(again.status, 'none');
  assert.equal((await cmdRelease(f.d, { repo: R, issue: 1, runId: OLD_RUN })).status, 'not_owner');
  const out = await cmdRelease(f.d, { repo: R, issue: 1, runId: NEW_RUN });
  assert.equal(out.status, 'released');
  assert.ok(!existsSync(dir));
  assert.equal(f.events.at(-1).event, 'released');
  assert.equal(f.events.at(-1).run_id, NEW_RUN);
});

test('adopt: a second adopter loses on EEXIST and claims a new issue instead', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved']), issue(2)] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable());
  mkdirSync(join(dir, `adopted-${OLD_RUN}`)); // the winner's marker
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.resumed, undefined);
  assert.equal(out.issue, 2);
  assert.equal(JSON.parse(readFileSync(join(dir, 'claim.json'), 'utf8')).run_id, OLD_RUN, 'the old lock is untouched');
  assert.ok(!f.events.some((e) => e.event === 'released'));
});

test('adopt: two claims at once adopt the lock once', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, resumable());
  const [a, b] = await Promise.all([
    cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false }),
    cmdClaim(f.d, { repos: [R], runId: 'dddddddd-0000-4000-8000-000000000004', dryRun: false }),
  ]);
  assert.equal([a, b].filter((x) => x.resumed).length, 1);
  assert.equal(commentsOf(f).length, 1);
});

test('adopt: at most one lock per claim, and a lock of another lane is left alone', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved']), issue(2, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, resumable({ n: 1 }));
  limitLock(f, resumable({ n: 2, runId: 'cccccccc-0000-4000-8000-000000000003' }));
  limitLock(f, resumable({ n: 3, repo: 'o/other', runId: 'eeeeeeee-0000-4000-8000-000000000005' }));
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.issue, 1);
  assert.equal(classify(f, 'o-r-2').state, 'resumable');
  assert.equal(classify(f, 'o-other-3').state, 'resumable');
});

test('adopt: a paused lock is not adopted and a plain claim carries on', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved']), issue(2)] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, { stoppedAt: T0 + 2 * H });
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.resumed, undefined);
  assert.equal(out.issue, 2);
  assert.equal(out.status, 'claimed');
});

test('claim with no lock at all is unchanged: no resumed fields', async () => {
  const f = fake({ issues: { [R]: [issue(1)] }, labels: allLabels(), nowMs: T0 });
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.deepEqual(Object.keys(out), ['status', 'repo', 'issue', 'title', 'parent', 'children', 'builds_on', 'action', 'attempt', 'run_id', 'dry_run', 'dashboard', 'stale']);
});

test('adopt --only: only that issue, and only when its lock is resumable', async () => {
  const mk = (stoppedAt) => {
    const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved']), issue(2, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
    limitLock(f, { n: 1, stoppedAt });
    limitLock(f, { n: 2, runId: 'cccccccc-0000-4000-8000-000000000003', stoppedAt: T0 - 10 * MINUTE });
    return f;
  };
  const f = mk(T0 - 10 * MINUTE);
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 2 }, dryRun: false });
  assert.equal(out.resumed, true);
  assert.equal(out.issue, 2);
  assert.equal(classify(f, 'o-r-1').state, 'resumable', 'issue 1 was not adopted');
  const paused = mk(T0 + 2 * H);
  const none = await cmdClaim(paused.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false });
  assert.deepEqual(none, { status: 'none', reason: 'has label factory-running', stale: [] });
  const running = fake({ issues: { [R]: [issue(1)] }, nowMs: T0 });
  limitLock(running, { transcript: 'working' });
  assert.equal((await cmdClaim(running.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false })).reason, 'locked');
});

test('adopt --dry-run reports the resume and writes, comments and sends nothing', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable());
  const before = readFileSync(join(dir, 'claim.json'), 'utf8');
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: true });
  assert.equal(out.resumed, true);
  assert.equal(out.dry_run, true);
  assert.equal(out.dashboard, 'skipped: dry run');
  assert.equal(readFileSync(join(dir, 'claim.json'), 'utf8'), before);
  assert.deepEqual(readdirSync(dir), ['claim.json']);
  assert.deepEqual(commentsOf(f), []);
  assert.deepEqual(f.events, []);
});

test('adopt: a failing comment restores the old claim and the marker, so the next tick retries', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable());
  f.d.gh.comment = () => {
    throw new Error('gh down');
  };
  await assert.rejects(cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false }), /gh down/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'claim.json'), 'utf8')).run_id, OLD_RUN);
  assert.deepEqual(readdirSync(dir), ['claim.json']);
  assert.equal(classify(f).state, 'resumable');
});

test('stale sweep: a limit-stopped lock 4 hours past its reset says so and carries paused_until', async () => {
  const resetsAt = T0 - 4 * H - MINUTE;
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, { claimedAt: T0 - 9 * H, stoppedAt: resetsAt });
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  const resetIso = new Date(resetsAt).toISOString();
  assert.deepEqual(out.stale, [{
    lock: 'o-r-1', repo: R, issue: 1, run_id: OLD_RUN, claimed_at: new Date(T0 - 9 * H).toISOString(), paused_until: resetIso, dashboard: 'sent',
  }]);
  assert.deepEqual(commentsOf(f)[0], [
    'comment', R, 1,
    `Factory run ${OLD_RUN} claimed this issue at ${new Date(T0 - 9 * H).toISOString()}, stopped at the Claude usage limit, reset at ${resetIso}, and was not resumed within 4 hours. Marked factory-failed. Remove the label to retry.`,
  ]);
  assert.ok(!existsSync(dir));
  assert.equal(f.events[0].event, 'expired');
});

test('stale sweep: a lock paused on a weekly reset is left alone although claimed_at is old', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, { claimedAt: T0 - 30 * H, stoppedAt: T0 + 3 * 24 * H, type: 'seven_day' });
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.deepEqual(out, { status: 'none', stale: [] });
  assert.ok(existsSync(dir));
});

const DROP_CASES = [
  ['gone', [], 'gone', 'implement'],
  ['no factory label', [issue(1, ['factory-running'])], 'no longer labelled factory', 'implement'],
  ['closed with a non-archive action', [issue(1, ['factory', 'factory-running'], { state: 'CLOSED' })], 'closed', 'implement'],
];

for (const [name, issues, reason, action] of DROP_CASES) {
  test(`drop: a resumable lock whose issue is ${name} is released and listed, not adopted`, async () => {
    const f = fake({ issues: { [R]: [...issues, issue(2)] }, labels: allLabels(), nowMs: T0 });
    const dir = limitLock(f, { ...resumable(), action });
    const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
    assert.deepEqual(out.dropped, [{ repo: R, issue: 1, run_id: OLD_RUN, reason }]);
    assert.equal(out.resumed, undefined);
    assert.equal(out.issue, 2, 'a normal claim follows');
    assert.ok(!existsSync(dir));
    assert.deepEqual(commentsOf(f)[0], [
      'comment', R, 1,
      `Factory run ${OLD_RUN} stopped at the Claude usage limit (resets ${new Date(T0 - 10 * MINUTE).toISOString()}). The issue is ${reason}, so it was not resumed. Lock released at ${ISO0}.`,
    ]);
    assert.deepEqual(f.events[0], { run_id: OLD_RUN, repo: R, issue_number: 1, event: 'released', occurred_at: ISO0 });
  });
}

test('drop: a closed issue is still resumed for an archive action', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'], { state: 'CLOSED' })] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, { ...resumable(), action: 'archive' });
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.resumed, true);
  assert.equal(out.dropped, undefined);
});

test('drop: goes on to the next resumable lock, and dropped shows on a none result', async () => {
  const f = fake({ issues: { [R]: [issue(2, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, resumable({ n: 1 }));
  limitLock(f, resumable({ n: 2, runId: 'cccccccc-0000-4000-8000-000000000003' }));
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.resumed, true);
  assert.equal(out.issue, 2);
  assert.deepEqual(out.dropped, [{ repo: R, issue: 1, run_id: OLD_RUN, reason: 'gone' }]);
  const g = fake({ nowMs: T0 });
  limitLock(g, resumable());
  const none = await cmdClaim(g.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.deepEqual(none, { status: 'none', dropped: [{ repo: R, issue: 1, run_id: OLD_RUN, reason: 'gone' }], stale: [] });
});

test('drop: the adopted marker makes a second claim skip the release', async () => {
  const f = fake({ issues: { [R]: [] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable());
  mkdirSync(join(dir, `adopted-${OLD_RUN}`));
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.dropped, undefined);
  assert.ok(existsSync(dir));
  assert.deepEqual(commentsOf(f), []);
  assert.deepEqual(f.events, []);
});

test('drop --dry-run lists the entry and writes, comments and sends nothing', async () => {
  const f = fake({ issues: { [R]: [] }, labels: allLabels(), nowMs: T0 });
  const dir = limitLock(f, resumable());
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: true });
  assert.deepEqual(out.dropped, [{ repo: R, issue: 1, run_id: OLD_RUN, reason: 'gone' }]);
  assert.deepEqual(readdirSync(dir), ['claim.json']);
  assert.deepEqual(commentsOf(f), []);
  assert.deepEqual(f.events, []);
  assert.ok(!f.calls.some(([n]) => n === 'removeLabel'));
});

test('drop --only: the dropped entry shows on the none result', async () => {
  const f = fake({ issues: { [R]: [] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, resumable());
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false });
  assert.deepEqual(out, { status: 'none', reason: 'not an issue', dropped: [{ repo: R, issue: 1, run_id: OLD_RUN, reason: 'gone' }], stale: [] });
});

const handStartedLock = (f, extra = {}) => {
  const dir = limitLock(f, { ...resumable(), ...extra });
  const file = join(dir, 'claim.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), hand_started: true }));
  return dir;
};

test('hand-started: a fresh --only claim writes hand_started, a lane claim does not', async () => {
  const f = fake({ issues: { [R]: [issue(1), issue(2)] }, labels: allLabels(), nowMs: T0 });
  await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false });
  await cmdClaim(f.d, { repos: [R], runId: OLD_RUN, dryRun: false });
  const claim = (n) => JSON.parse(readFileSync(join(f.stateDir, 'locks', `o-r-${n}`, 'claim.json'), 'utf8'));
  assert.equal(claim(1).hand_started, true);
  assert.equal('hand_started' in claim(2), false);
});

test('hand-started: an adoption under --only marks the adopted claim, a lane adoption does not', async () => {
  const mk = () => fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  const a = mk();
  const dirA = limitLock(a, resumable());
  await cmdClaim(a.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false });
  assert.equal(JSON.parse(readFileSync(join(dirA, 'claim.json'), 'utf8')).hand_started, true);
  const b = mk();
  const dirB = limitLock(b, resumable());
  await cmdClaim(b.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal('hand_started' in JSON.parse(readFileSync(join(dirB, 'claim.json'), 'utf8')), false);
});

test('hand-started: a lock whose transcript ends at the limit stays running and is not adopted by a lane claim or --only', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved']), issue(2)] }, labels: allLabels(), nowMs: T0 });
  const dir = handStartedLock(f);
  assert.equal(classify(f).state, 'running');
  assert.deepEqual((await cmdBusy(f.d, { repos: [R] })).state, 'running');
  const lane = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(lane.resumed, undefined);
  assert.equal(lane.issue, 2);
  const only = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false });
  assert.equal(only.status, 'none');
  assert.equal(JSON.parse(readFileSync(join(dir, 'claim.json'), 'utf8')).run_id, OLD_RUN);
});

test('hand-started: the lock goes stale at claimed_at + 4 hours, even with a weekly limit in the transcript', () => {
  const at = (nowMs) => {
    const f = fake({ nowMs });
    handStartedLock(f, { claimedAt: T0, stoppedAt: T0 + 3 * 24 * H, type: 'seven_day' });
    return classify(f).state;
  };
  assert.equal(at(T0 + 4 * H), 'running');
  assert.equal(at(T0 + 4 * H + 1), 'stale');
});

// ---------- Children: / Parent: ----------

test('parseChildren reads same-repo and cross-repo refs', () => {
  assert.deepEqual(parseChildren('x\nChildren: #12, o/other#15 #3\n', R), {
    present: true, refs: [{ repo: R, number: 12 }, { repo: 'o/other', number: 15 }, { repo: R, number: 3 }], invalid: [],
  });
  assert.equal(parseChildren('  children: #4', R).present, true);
});

test('parseChildren: none is present with no refs, an invalid token is reported, no line is not present', () => {
  assert.deepEqual(parseChildren('Children: none', R), { present: true, refs: [], invalid: [] });
  assert.deepEqual(parseChildren('Children: #1 soon', R), { present: true, refs: [{ repo: R, number: 1 }], invalid: ['soon'] });
  assert.deepEqual(parseChildren('Depends on: #1', R), { present: false, refs: [], invalid: [] });
  assert.deepEqual(parseChildren(undefined, R), { present: false, refs: [], invalid: [] });
});

test('parseParent reads #N and owner/name#N', () => {
  assert.deepEqual(parseParent('Parent: #7', R), { ref: { repo: R, number: 7 }, invalid: [] });
  assert.deepEqual(parseParent('Parent: o/other#9', R), { ref: { repo: 'o/other', number: 9 }, invalid: [] });
});

test('parseParent: no line and none give null, two tokens and garbage are invalid', () => {
  assert.deepEqual(parseParent('nothing', R), { ref: null, invalid: [] });
  assert.deepEqual(parseParent('Parent: none', R), { ref: null, invalid: [] });
  assert.deepEqual(parseParent('Parent: #1 #2', R).invalid, ['#2']);
  assert.deepEqual(parseParent('Parent: soon', R), { ref: null, invalid: ['soon'] });
});

const approved = (body, extra = {}) => issue(1, ['factory', 'plan-approved'], { body, ...extra });
const states = (map) => ({ hasLock: false, depState: (ref) => map[`${ref.repo}#${ref.number}`] });

test('evaluateIssue: an open parent waits on an open child', () => {
  const r = evaluateIssue(approved('Children: #2, #3'), R, states({ 'o/r#2': 'CLOSED', 'o/r#3': 'OPEN' }));
  assert.deepEqual(r, { eligible: false, reason: 'open child o/r#3' });
});

test('evaluateIssue: an open parent with every child closed or merged archives', () => {
  const r = evaluateIssue(approved('Children: #2, #3, #4'), R, states({ 'o/r#2': 'CLOSED', 'o/r#3': 'MERGED', 'o/r#4': 'CLOSED_UNMERGED' }));
  assert.deepEqual(r, { eligible: true, action: 'archive' });
});

test('evaluateIssue: an unreadable child blocks the parent', () => {
  assert.deepEqual(evaluateIssue(approved('Children: #2'), R, states({})), { eligible: false, reason: 'child o/r#2 unreadable' });
});

test('evaluateIssue: invalid and empty Children lines are not eligible', () => {
  assert.deepEqual(evaluateIssue(approved('Children: #2 soon'), R, ok), { eligible: false, reason: 'unparseable Children: soon' });
  assert.deepEqual(evaluateIssue(approved('Children: none'), R, ok), { eligible: false, reason: 'empty Children: line' });
  assert.deepEqual(evaluateIssue(approved('Children:'), R, ok), { eligible: false, reason: 'empty Children: line' });
});

test('evaluateIssue: an open plan-approved issue without Children still implements', () => {
  assert.deepEqual(evaluateIssue(approved('plain body'), R, ok), { eligible: true, action: 'implement', builds_on: null });
});

test('evaluateIssue: Children is ignored without plan-approved', () => {
  assert.deepEqual(evaluateIssue(issue(1, ['factory'], { body: 'Children: #2' }), R, states({ 'o/r#2': 'OPEN' })), { eligible: true, action: 'plan', builds_on: null });
});

test('evaluateIssue: a closed parent waits on an open child and archives once all are closed', () => {
  const closed = approved('Children: #2', { state: 'CLOSED' });
  assert.deepEqual(evaluateIssue(closed, R, states({ 'o/r#2': 'OPEN' })), { eligible: false, reason: 'open child o/r#2' });
  assert.deepEqual(evaluateIssue(closed, R, states({ 'o/r#2': 'CLOSED' })), { eligible: true, action: 'archive' });
});

test('evaluateIssue: a closed issue without plan-approved stays closed even with Children', () => {
  const r = evaluateIssue(issue(1, ['factory'], { state: 'CLOSED', body: 'Children: #2' }), R, ok);
  assert.deepEqual(r, { eligible: false, reason: 'closed' });
});

test('evaluateIssue: post-merge-check archive keeps precedence over Children and Depends on', () => {
  const i = issue(1, ['factory', 'plan-approved', 'post-merge-check'], { body: 'Parent: #9\nDepends on: #5\nChildren: #2' });
  assert.deepEqual(evaluateIssue(i, R, states({ 'o/r#5': 'OPEN', 'o/r#2': 'OPEN' })), { eligible: true, action: 'archive' });
});

test('evaluateIssue: Depends on is checked before Children', () => {
  const r = evaluateIssue(approved('Depends on: #5\nChildren: #2'), R, states({ 'o/r#5': 'OPEN', 'o/r#2': 'CLOSED' }));
  assert.deepEqual(r, { eligible: false, reason: 'open dependency o/r#5' });
});

test('evaluateIssue: an unparseable Parent line is not eligible, open or closed', () => {
  for (const state of ['OPEN', 'CLOSED']) {
    const r = evaluateIssue(approved('Parent: #1 #2', { state }), R, ok);
    assert.deepEqual(r, { eligible: false, reason: 'unparseable Parent: #2' });
  }
  assert.deepEqual(evaluateIssue(approved('Parent: soon'), R, ok), { eligible: false, reason: 'unparseable Parent: soon' });
});

test('evaluateIssue: a child issue (Parent line, plan-approved, open) implements', () => {
  assert.deepEqual(evaluateIssue(approved('Parent: #9\nDepends on: none'), R, ok), { eligible: true, action: 'implement', builds_on: null });
});

test('claim output carries parent and children: child issue, parent issue, plain issue', async () => {
  const f = fake({
    issues: { [R]: [issue(1, ['factory', 'plan-approved'], { body: 'Parent: #9' })] },
    labels: allLabels(),
  });
  const child = await cmdClaim(f.d, { repos: [R], runId: 'a', dryRun: false });
  assert.equal(child.parent, `${R}#9`);
  assert.deepEqual(child.children, []);
  assert.deepEqual(JSON.parse(readFileSync(join(f.stateDir, 'locks', lockName(R, 1), 'claim.json'), 'utf8')).parent, undefined);

  const g = fake({
    issues: { [R]: [issue(1, ['factory', 'plan-approved'], { state: 'CLOSED', body: 'Children: #2, x/y#3' }), issue(2, ['factory'], { state: 'CLOSED' }), issue(3, ['factory'], { state: 'CLOSED' })] },
    labels: allLabels(),
  });
  g.d.gh.issueState = () => 'CLOSED'; // the cross-repo child x/y#3 is not in the fake
  const parent = await cmdClaim(g.d, { repos: [R], runId: 'a', dryRun: false, only: { repo: R, issue: 1 } });
  assert.equal(parent.status, 'claimed');
  assert.equal(parent.action, 'archive');
  assert.equal(parent.parent, null);
  assert.deepEqual(parent.children, [`${R}#2`, 'x/y#3']);

  const h = fake({ issues: { [R]: [issue(1)] }, labels: allLabels() });
  const plain = await cmdClaim(h.d, { repos: [R], runId: 'a', dryRun: false });
  assert.equal(plain.parent, null);
  assert.deepEqual(plain.children, []);
});

test('resumed claim carries parent and children; both are omitted when the issue read fails', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'], { body: 'Parent: #9' })] }, labels: allLabels(), nowMs: T0 });
  limitLock(f, resumable());
  const out = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out.resumed, true);
  assert.equal(out.parent, `${R}#9`);
  assert.deepEqual(out.children, []);

  const g = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'])] }, labels: allLabels(), nowMs: T0 });
  limitLock(g, resumable());
  const real = g.d.gh.getIssue;
  let n = 0;
  g.d.gh.getIssue = (...a) => { if (++n === 2) throw new Error('gh down'); return real(...a); };
  const out2 = await cmdClaim(g.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.equal(out2.resumed, true);
  assert.equal('title' in out2, false);
  assert.equal('parent' in out2, false);
  assert.equal('children' in out2, false);
});

// ---------- family ----------

const runCli = async (argv, d) => {
  const out = [];
  const err = [];
  const code = await cli(argv, d, { stdout: (l) => out.push(l), stderr: (l) => err.push(l) });
  return { code, out, err };
};

test('family on a parent prints its children in Children: order with state and labels', async () => {
  const { d } = fake({ issues: { [R]: [
    issue(9, ['factory'], { body: 'Children: #12, #11' }),
    issue(11, ['factory', 'plan-approved']),
    issue(12, ['factory'], { state: 'CLOSED' }),
  ] } });
  const r = await runCli(['family', '--repo', R, '--issue', '9'], d);
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.out[0]), {
    ref: 'o/r#9', title: 't9', state: 'open', parent: null,
    children: [
      { ref: 'o/r#12', number: 12, title: 't12', state: 'closed', labels: ['factory'] },
      { ref: 'o/r#11', number: 11, title: 't11', state: 'open', labels: ['factory', 'plan-approved'] },
    ],
    invalid: { parent: [], children: [] },
  });
});

test('family on a child prints its parent, which may live in another repo', () => {
  const { d } = fake({ issues: {
    [R]: [issue(11, ['factory'], { body: 'Parent: x/y#9' })],
    'x/y': [issue(9, ['factory'])],
  } });
  const out = cmdFamily(d, { repo: R, issue: 11 });
  assert.deepEqual(out.parent, { ref: 'x/y#9', number: 9, title: 't9', state: 'open', labels: ['factory'] });
  assert.deepEqual(out.children, []);
});

test('family on a plain issue has parent null and no children', () => {
  const { d } = fake({ issues: { [R]: [issue(5)] } });
  const out = cmdFamily(d, { repo: R, issue: 5 });
  assert.equal(out.parent, null);
  assert.deepEqual(out.children, []);
});

test('family marks an unreadable child and still succeeds', async () => {
  const { d } = fake({ issues: { [R]: [issue(9, ['factory'], { body: 'Children: #11, #12' }), issue(11)] } });
  const real = d.gh.getIssue;
  d.gh.getIssue = (repo, n) => {
    if (n === 12) throw new Error('gh: HTTP 500\nsecond line');
    return real(repo, n);
  };
  const r = await runCli(['family', '--repo', R, '--issue', '9'], d);
  assert.equal(r.code, 0);
  const kids = JSON.parse(r.out[0]).children;
  assert.equal(kids[0].state, 'open');
  assert.deepEqual(kids[1], { ref: 'o/r#12', number: 12, state: 'unreadable', error: 'gh: HTTP 500' });
});

test('family marks a missing parent unreadable', () => {
  const { d } = fake({ issues: { [R]: [issue(9, ['factory'], { body: 'Parent: #77' })] } });
  const out = cmdFamily(d, { repo: R, issue: 9 });
  assert.equal(out.parent.state, 'unreadable');
  assert.equal(out.parent.number, 77);
  assert.equal(out.parent.error, 'not an issue (a pull request or missing)');
});

test('cli runs an existing command: exit 0 and one JSON line on stdout', async () => {
  const { d } = fake({ issues: { [R]: [issue(5)] } });
  const r = await runCli(['list', '--repo', R], d);
  assert.equal(r.code, 0);
  assert.equal(r.out.length, 1);
  assert.equal(JSON.parse(r.out[0]).candidates.length, 1);
  assert.deepEqual(r.err, []);
});

test('cli list with a non-empty candidate list exits 0', async () => {
  const { d } = fake({ issues: { [R]: [issue(5), issue(6)] } });
  const r = await runCli(['list', '--repo', R], d);
  assert.ok(JSON.parse(r.out[0]).candidates.length > 0);
  assert.equal(r.code, 0);
});

test('cli turns a non-usage error from a command into exit 1 and a pick-up failed line', async () => {
  const { d } = fake({ issues: { [R]: [issue(5)] } });
  d.gh.listOpen = () => { throw new Error('gh down'); };
  const r = await runCli(['list', '--repo', R], d);
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  assert.equal(r.err.length, 1);
  assert.ok(r.err[0].startsWith('pick-up failed: '));
});

test('family reports bad tokens in invalid next to the refs that parse', () => {
  const body = 'Parent: #9 nope more\nChildren: #11, bad, #12x';
  const { d } = fake({ issues: { [R]: [issue(5, ['factory'], { body }), issue(9), issue(11)] } });
  const out = cmdFamily(d, { repo: R, issue: 5 });
  assert.equal(out.parent.number, 9);
  assert.deepEqual(out.children.map((c) => c.number), [11]);
  assert.deepEqual(out.invalid, { parent: ['nope', 'more'], children: ['bad', '#12x'] });
});

test('family on an issue that does not exist exits 1 with one stderr line and no stdout', async () => {
  const { d } = fake({ issues: { [R]: [issue(5)] } });
  const r = await runCli(['family', '--repo', R, '--issue', '999'], d);
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.err, ['pick-up failed: o/r#999 not found']);
});

test('family on a gh 404 exits 1 with the same not-found line', async () => {
  const { d } = fake();
  d.gh.getIssue = () => { throw Object.assign(new Error('Command failed'), { stderr: 'gh: Not Found (HTTP 404)\n' }); };
  const r = await runCli(['family', '--repo', R, '--issue', '999'], d);
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.err, ['pick-up failed: o/r#999 not found']);
});

test('family on a pull request number is not found', async () => {
  const { d } = fake();
  d.gh.getIssue = () => null;
  const r = await runCli(['family', '--repo', R, '--issue', '3'], d);
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, ['pick-up failed: o/r#3 not found']);
});

test('family on another gh error exits 1 with one stderr line', async () => {
  const { d } = fake();
  d.gh.getIssue = () => { throw Object.assign(new Error('x'), { stderr: 'gh: HTTP 502\nmore' }); };
  const r = await runCli(['family', '--repo', R, '--issue', '3'], d);
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.err, ['pick-up failed: gh: HTTP 502']);
});

test('family usage errors exit 2', async () => {
  const { d } = fake();
  for (const argv of [['family', '--repo', R], ['family', '--repo', R, '--repo', 'o/s', '--issue', '1'], ['family', '--repo', R, '--issue', '1', '--dry-run']]) {
    assert.throws(() => parseArgs(argv), UsageError);
    assert.equal((await runCli(argv, d)).code, 2);
  }
});

// ---------- Builds on: an open PR in another repo ----------

const BE = 'o/backend';
const SHA = 'f4b3b10aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const BE_REF = { repo: BE, number: 7 };
const prFacts = (extra = {}) => ({
  kind: 'pr', state: 'OPEN', merged: false, head_ref: 'factory/7', head_sha: SHA, head_repo: BE, author_association: 'MEMBER', ...extra,
});
const openPr = (extra = {}) => ({ number: 9, head_ref: 'factory/7', head_sha: SHA, head_repo: BE, author_association: 'MEMBER', ...extra });
const issueFacts = (open_prs, state = 'OPEN') => ({ kind: 'issue', state, open_prs });
const OPEN_V = { status: 'open', pr: `${BE}#7`, head_ref: 'factory/7', head_sha: SHA };

test('parseBuildsOn: none, one cross-repo ref, same-repo ref, two refs, garbage', () => {
  assert.deepEqual(parseBuildsOn('nothing', R), { ref: null, invalid: [] });
  assert.deepEqual(parseBuildsOn('Builds on: none', R), { ref: null, invalid: [] });
  assert.deepEqual(parseBuildsOn('Builds on:', R), { ref: null, invalid: [] });
  assert.deepEqual(parseBuildsOn(`x\nBuilds on: ${BE}#7\ny`, R), { ref: BE_REF, invalid: [] });
  assert.deepEqual(parseBuildsOn('Builds on: #12', R), { ref: null, invalid: ['#12'] });
  assert.deepEqual(parseBuildsOn(`Builds on: ${R}#12`, R), { ref: null, invalid: [`${R}#12`] });
  assert.deepEqual(parseBuildsOn(`Builds on: ${BE}#7 o/other#2`, R), { ref: BE_REF, invalid: ['o/other#2'] });
  assert.deepEqual(parseBuildsOn('Builds on: soon', R), { ref: null, invalid: ['soon'] });
});

test('parseBuildsOn: a ref in the same repo is invalid whatever its case', () => {
  assert.deepEqual(parseBuildsOn('Builds on: O/R#12', R), { ref: null, invalid: ['O/R#12'] });
  assert.deepEqual(parseBuildsOn('Builds on: o/r#12', 'O/R'), { ref: null, invalid: ['o/r#12'] });
});

test('buildsOnVerdict: an open PR and an open issue with one open PR are open', () => {
  assert.deepEqual(buildsOnVerdict(BE_REF, prFacts()), OPEN_V);
  assert.deepEqual(buildsOnVerdict(BE_REF, issueFacts([openPr()])), { ...OPEN_V, pr: `${BE}#9` });
  assert.deepEqual(buildsOnVerdict(BE_REF, prFacts({ author_association: 'OWNER', head_repo: 'O/Backend' })), OPEN_V);
});

test('buildsOnVerdict: each blocked reason', () => {
  const reason = (facts) => buildsOnVerdict(BE_REF, facts);
  const blocked = (why) => ({ status: 'blocked', reason: `builds on ${BE}#7: ${why}` });
  assert.deepEqual(reason(issueFacts([])), blocked('no open PR'));
  assert.deepEqual(reason(issueFacts([openPr(), openPr({ number: 10 })])), blocked('several open PRs'));
  assert.deepEqual(reason(prFacts({ head_repo: 'fork/backend' })), blocked('head is a fork'));
  assert.deepEqual(reason(issueFacts([openPr({ head_repo: 'fork/backend' })])), blocked('head is a fork'));
  assert.deepEqual(reason(prFacts({ head_repo: null })), blocked('head is a fork'));
  assert.deepEqual(reason(prFacts({ author_association: 'CONTRIBUTOR' })), blocked('untrusted author CONTRIBUTOR'));
  assert.deepEqual(reason(issueFacts([openPr({ author_association: 'NONE' })])), blocked('untrusted author NONE'));
  assert.deepEqual(reason(prFacts({ state: 'CLOSED' })), blocked('is a PR closed without merging'));
  assert.deepEqual(reason(undefined), blocked('unreadable'));
  assert.deepEqual(reason({ kind: 'other' }), blocked('unreadable'));
});

test('buildsOnVerdict: a merged PR and a closed issue are done', () => {
  assert.deepEqual(buildsOnVerdict(BE_REF, prFacts({ state: 'MERGED', merged: true })), { status: 'done' });
  assert.deepEqual(buildsOnVerdict(BE_REF, prFacts({ state: 'CLOSED', merged: true })), { status: 'done' });
  assert.deepEqual(buildsOnVerdict(BE_REF, issueFacts([], 'CLOSED')), { status: 'done' });
});

test('makeGh buildsOn: one GraphQL call, PR facts, a null head repository', () => {
  const seen = [];
  const node = (extra) => ({ data: { repository: { issueOrPullRequest: extra } } });
  const pr = { __typename: 'PullRequest', state: 'OPEN', merged: false, headRefName: 'factory/7', headRefOid: SHA, authorAssociation: 'MEMBER', headRepository: { nameWithOwner: BE } };
  let payload = node(pr);
  const gh = makeGh((args) => (seen.push(args), JSON.stringify(payload)));
  assert.deepEqual(gh.buildsOn(BE_REF), prFacts());
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].slice(0, 2), ['api', 'graphql']);
  assert.ok(seen[0].includes('owner=o') && seen[0].includes('name=backend') && seen[0].includes('number=7'));
  payload = node({ ...pr, headRepository: null });
  assert.equal(gh.buildsOn(BE_REF).head_repo, null);
  assert.equal(buildsOnVerdict(BE_REF, gh.buildsOn(BE_REF)).reason, `builds on ${BE}#7: head is a fork`);
});

test('makeGh buildsOn: an issue keeps only its open PRs based in the ref repo; a failed or empty read throws', () => {
  const closing = (n, state, extra = {}) => ({ number: n, state, headRefName: `b${n}`, headRefOid: SHA, authorAssociation: 'OWNER', headRepository: { nameWithOwner: BE }, baseRepository: { nameWithOwner: BE }, ...extra });
  const issueNode = { __typename: 'Issue', state: 'OPEN', closedByPullRequestsReferences: { nodes: [closing(1, 'OPEN'), closing(2, 'CLOSED'), closing(3, 'MERGED'), closing(4, 'OPEN', { headRepository: null }), closing(5, 'OPEN', { baseRepository: { nameWithOwner: 'o/elsewhere' } }), closing(6, 'OPEN', { baseRepository: { nameWithOwner: 'O/Backend' } })] } };
  const gh = makeGh(() => JSON.stringify({ data: { repository: { issueOrPullRequest: issueNode } } }));
  assert.deepEqual(gh.buildsOn(BE_REF), {
    kind: 'issue',
    state: 'OPEN',
    open_prs: [
      { number: 1, head_ref: 'b1', head_sha: SHA, head_repo: BE, author_association: 'OWNER' },
      { number: 4, head_ref: 'b4', head_sha: SHA, head_repo: null, author_association: 'OWNER' },
      { number: 6, head_ref: 'b6', head_sha: SHA, head_repo: BE, author_association: 'OWNER' },
    ],
  });
  const otherBase = { __typename: 'Issue', state: 'OPEN', closedByPullRequestsReferences: { nodes: [closing(1, 'OPEN', { baseRepository: { nameWithOwner: 'o/elsewhere' } })] } };
  const facts = makeGh(() => JSON.stringify({ data: { repository: { issueOrPullRequest: otherBase } } })).buildsOn(BE_REF);
  assert.equal(buildsOnVerdict(BE_REF, facts).reason, `builds on ${BE}#7: no open PR`);
  assert.throws(() => makeGh(() => { throw new Error('gh down'); }).buildsOn(BE_REF), /gh down/);
  assert.throws(() => makeGh(() => JSON.stringify({ data: { repository: { issueOrPullRequest: null } } })).buildsOn(BE_REF), /not an issue or pull request/);
  assert.throws(() => makeGh(() => JSON.stringify({ errors: [{ message: 'nope' }] })).buildsOn(BE_REF), /nope/);
});

const withBuilds = (verdict, extra = {}) => ({ ...states({}), buildsOn: () => verdict, ...extra });
const BUILDS_BODY = `Builds on: ${BE}#7`;

test('evaluateIssue: Builds on in branch mode is eligible for plan and implement', () => {
  const branch = { ref: `${BE}#7`, open: true, pr: `${BE}#7`, head_ref: 'factory/7', head_sha: SHA };
  assert.deepEqual(evaluateIssue(issue(1, ['factory'], { body: BUILDS_BODY }), R, withBuilds(OPEN_V)), { eligible: true, action: 'plan', builds_on: branch });
  assert.deepEqual(evaluateIssue(approved(BUILDS_BODY), R, withBuilds(OPEN_V)), { eligible: true, action: 'implement', builds_on: branch });
});

test('evaluateIssue: a done Builds on ref is eligible with open false', () => {
  const r = evaluateIssue(approved(BUILDS_BODY), R, withBuilds({ status: 'done' }));
  assert.deepEqual(r, { eligible: true, action: 'implement', builds_on: { ref: `${BE}#7`, open: false } });
});

test('evaluateIssue: a blocked Builds on verdict skips plan and implement with its reason', () => {
  const v = { status: 'blocked', reason: `builds on ${BE}#7: no open PR` };
  assert.deepEqual(evaluateIssue(issue(1, ['factory'], { body: BUILDS_BODY }), R, withBuilds(v)), { eligible: false, reason: v.reason });
  assert.deepEqual(evaluateIssue(approved(BUILDS_BODY), R, withBuilds(v)), { eligible: false, reason: v.reason });
});

test('evaluateIssue: a ref on Depends on and Builds on blocks as an open dependency', () => {
  const body = `Depends on: ${BE}#7\n${BUILDS_BODY}`;
  const r = evaluateIssue(approved(body), R, withBuilds(OPEN_V, { depState: () => 'OPEN' }));
  assert.deepEqual(r, { eligible: false, reason: `open dependency ${BE}#7` });
});

test('evaluateIssue: an unparseable or same-repo Builds on line blocks an open issue', () => {
  const never = withBuilds(OPEN_V, { buildsOn: () => assert.fail('must not read') });
  assert.deepEqual(evaluateIssue(approved('Builds on: #12'), R, never), { eligible: false, reason: 'unparseable Builds on: #12' });
  assert.deepEqual(evaluateIssue(approved('Builds on: soon'), R, never), { eligible: false, reason: 'unparseable Builds on: soon' });
  assert.deepEqual(evaluateIssue(approved(`Builds on: ${BE}#7 o/x#1`), R, never), { eligible: false, reason: 'unparseable Builds on: o/x#1' });
});

test('evaluateIssue: Builds on is not read on archive paths or when Children is present', () => {
  const never = withBuilds(OPEN_V, { buildsOn: () => assert.fail('must not read') });
  assert.deepEqual(evaluateIssue(approved(BUILDS_BODY, { state: 'CLOSED' }), R, { ...never, closingPrMerged: () => true }), { eligible: true, action: 'archive' });
  assert.deepEqual(evaluateIssue(issue(1, ['factory', 'plan-approved', 'post-merge-check'], { body: BUILDS_BODY }), R, never), { eligible: true, action: 'archive' });
  assert.deepEqual(evaluateIssue(approved(`${BUILDS_BODY}\nChildren: #2`), R, states({ 'o/r#2': 'CLOSED' })), { eligible: true, action: 'archive' });
});

test('an unparseable Builds on line does not block the archive of an open split parent', () => {
  const body = 'Children: #2, #3\nBuilds on: soon';
  const never = { ...states({ 'o/r#2': 'CLOSED', 'o/r#3': 'CLOSED' }), buildsOn: () => assert.fail('must not read') };
  assert.deepEqual(evaluateIssue(approved(body), R, never), { eligible: true, action: 'archive' });
  const f = fake({ issues: { [R]: [approved(body, { number: 1 }), issue(2, [], { state: 'CLOSED' }), issue(3, [], { state: 'CLOSED' })] }, labels: allLabels() });
  assert.deepEqual(cmdList(f.d, { repos: [R] }).candidates.map((c) => [c.issue, c.action, c.builds_on]), [[1, 'archive', null]]);
});

const buildsRows = (...bodies) => bodies.map((body, i) => issue(i + 1, ['factory'], { body }));

test('list and claim: builds_on is null without the line and set in branch mode', async () => {
  const f = fake({ issues: { [R]: buildsRows('', BUILDS_BODY) }, labels: allLabels(), builds: { [`${BE}#7`]: prFacts() } });
  const out = cmdList(f.d, { repos: [R] });
  assert.deepEqual(out.candidates.map((c) => [c.issue, c.builds_on]), [
    [1, null],
    [2, { ref: `${BE}#7`, open: true, pr: `${BE}#7`, head_ref: 'factory/7', head_sha: SHA }],
  ]);
  const claimed = await cmdClaim(f.d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 2 }, dryRun: false });
  assert.equal(claimed.status, 'claimed');
  assert.deepEqual(claimed.builds_on, { ref: `${BE}#7`, open: true, pr: `${BE}#7`, head_ref: 'factory/7', head_sha: SHA });
});

test('claim --only and a normal claim emit builds_on', async () => {
  const mk = () => fake({ issues: { [R]: buildsRows(BUILDS_BODY) }, labels: allLabels(), builds: { [`${BE}#7`]: issueFacts([openPr()]) } });
  const want = { ref: `${BE}#7`, open: true, pr: `${BE}#9`, head_ref: 'factory/7', head_sha: SHA };
  const normal = await cmdClaim(mk().d, { repos: [R], runId: NEW_RUN, dryRun: false });
  assert.deepEqual(normal.builds_on, want);
  const only = await cmdClaim(mk().d, { repos: [R], runId: NEW_RUN, only: { repo: R, issue: 1 }, dryRun: false });
  assert.deepEqual(only.builds_on, want);
  const merged = fake({ issues: { [R]: buildsRows(BUILDS_BODY) }, labels: allLabels(), builds: { [`${BE}#7`]: prFacts({ state: 'MERGED', merged: true }) } });
  assert.deepEqual((await cmdClaim(merged.d, { repos: [R], runId: NEW_RUN, dryRun: false })).builds_on, { ref: `${BE}#7`, open: false });
});

test('list: an unreadable Builds on ref skips the issue, a null head repository blocks it as a fork', () => {
  const f = fake({ issues: { [R]: buildsRows(BUILDS_BODY, `Builds on: ${BE}#8`, 'Builds on: #12') }, builds: {
    [`${BE}#7`]: new Error('gh down'),
    [`${BE}#8`]: prFacts({ head_repo: null }),
  } });
  assert.deepEqual(cmdList(f.d, { repos: [R] }).skipped, [
    { repo: R, issue: 1, reason: `builds on ${BE}#7: unreadable` },
    { repo: R, issue: 2, reason: `builds on ${BE}#8: head is a fork` },
    { repo: R, issue: 3, reason: 'unparseable Builds on: #12' },
  ]);
});

test('evaluateRows reads each Builds on ref once, whatever its case', () => {
  const f = fake({ issues: { [R]: buildsRows(BUILDS_BODY, `Builds on: ${BE.toUpperCase()}#7`) }, builds: { [`${BE}#7`]: prFacts(), [`${BE.toUpperCase()}#7`]: prFacts() } });
  cmdList(f.d, { repos: [R] });
  assert.equal(f.calls.filter(([n]) => n === 'buildsOn').length, 1);
});

test('adopted claim: builds_on is read again, one shape per state', async () => {
  const mk = (body, builds, extra = {}, labels = ['factory', 'factory-running', 'plan-approved']) => {
    const f = fake({ issues: { [R]: [issue(1, labels, { body })] }, labels: allLabels(), nowMs: T0, builds });
    limitLock(f, resumable(extra));
    return f;
  };
  const run = (f) => cmdClaim(f.d, { repos: [R], runId: NEW_RUN, dryRun: false });
  const blockedOf = async (body, builds, extra) => (await run(mk(body, builds, extra))).builds_on;
  const open = await run(mk(BUILDS_BODY, { [`${BE}#7`]: prFacts() }));
  assert.equal(open.resumed, true);
  assert.deepEqual(open.builds_on, { ref: `${BE}#7`, open: true, pr: `${BE}#7`, head_ref: 'factory/7', head_sha: SHA });
  assert.deepEqual((await run(mk(BUILDS_BODY, { [`${BE}#7`]: prFacts({ state: 'MERGED', merged: true }) }))).builds_on, { ref: `${BE}#7`, open: false });
  assert.equal((await run(mk('plain', {}))).builds_on, null);
  assert.deepEqual(await blockedOf(BUILDS_BODY, { [`${BE}#7`]: new Error('gh down') }), { ref: `${BE}#7`, blocked: `builds on ${BE}#7: unreadable` });
  assert.deepEqual(await blockedOf(BUILDS_BODY, { [`${BE}#7`]: prFacts({ head_repo: 'fork/backend' }) }), { ref: `${BE}#7`, blocked: `builds on ${BE}#7: head is a fork` });
  assert.deepEqual(await blockedOf(BUILDS_BODY, { [`${BE}#7`]: issueFacts([]) }), { ref: `${BE}#7`, blocked: `builds on ${BE}#7: no open PR` });
  assert.deepEqual(await blockedOf('Builds on: #12', {}), { ref: null, blocked: 'unparseable Builds on: #12' });
  assert.equal(await blockedOf(BUILDS_BODY, {}, { action: 'archive' }), null);
  assert.equal(await blockedOf(`${BUILDS_BODY}\nChildren: #2`, {}), null);
  const failed = mk(BUILDS_BODY, { [`${BE}#7`]: prFacts() });
  const read = failed.d.gh.getIssue;
  let reads = 0; // the drop check reads the issue first; the adoption read fails
  failed.d.gh.getIssue = (repo, n) => {
    if (++reads > 1) throw new Error('read failed');
    return read(repo, n);
  };
  const out = await run(failed);
  assert.equal(out.resumed, true);
  assert.equal('builds_on' in out, false);
  assert.equal('parent' in out, false);
});

// ---------- builds-on subcommand ----------

test('builds-on prints builds_on for each state and writes nothing', async () => {
  const bodies = ['plain', BUILDS_BODY, `Builds on: ${BE}#8`, 'Builds on: soon'];
  const f = fake({ issues: { [R]: bodies.map((body, i) => issue(i + 1, ['factory'], { body })) }, builds: {
    [`${BE}#7`]: prFacts(),
    [`${BE}#8`]: prFacts({ head_repo: 'fork/backend' }),
  } });
  const get = async (n) => {
    const r = await runCli(['builds-on', '--repo', R, '--issue', String(n)], f.d);
    assert.equal(r.code, 0);
    return JSON.parse(r.out[0]);
  };
  assert.deepEqual(await get(1), { repo: R, issue: 1, builds_on: null });
  assert.deepEqual(await get(2), { repo: R, issue: 2, builds_on: { ref: `${BE}#7`, open: true, pr: `${BE}#7`, head_ref: 'factory/7', head_sha: SHA } });
  assert.deepEqual(await get(3), { repo: R, issue: 3, builds_on: { ref: `${BE}#8`, blocked: `builds on ${BE}#8: head is a fork` } });
  assert.deepEqual(await get(4), { repo: R, issue: 4, builds_on: { ref: null, blocked: 'unparseable Builds on: soon' } });
  const writes = ['addLabel', 'removeLabel', 'createLabel', 'comment'];
  assert.deepEqual(f.calls.filter(([n]) => writes.includes(n)), []);
  assert.deepEqual(f.events, []);
  assert.deepEqual(readdirSync(f.stateDir).sort(), ['armed']);
});

test('builds-on reads a done ref', async () => {
  const f = fake({ issues: { [R]: [issue(1, ['factory'], { body: BUILDS_BODY, state: 'CLOSED' })] }, builds: { [`${BE}#7`]: prFacts({ state: 'MERGED', merged: true }) } });
  const r = await runCli(['builds-on', '--repo', R, '--issue', '1'], f.d);
  assert.deepEqual(JSON.parse(r.out[0]), { repo: R, issue: 1, builds_on: { ref: `${BE}#7`, open: false } });
});

test('builds-on and a resumed claim give null where a fresh claim never reads the line', async () => {
  const garbled = 'Children: #2, #3\nBuilds on: soon';
  const archives = [
    issue(1, ['factory', 'plan-approved'], { body: garbled }),
    issue(2, ['factory', 'plan-approved', 'post-merge-check'], { body: BUILDS_BODY }),
    issue(3, ['factory', 'plan-approved'], { body: BUILDS_BODY, state: 'CLOSED' }),
  ];
  const f = fake({ issues: { [R]: archives }, builds: { [`${BE}#7`]: prFacts() } });
  for (const n of [1, 2, 3]) {
    const r = await runCli(['builds-on', '--repo', R, '--issue', String(n)], f.d);
    assert.deepEqual(JSON.parse(r.out[0]), { repo: R, issue: n, builds_on: null });
  }
  assert.deepEqual(f.calls.filter(([n]) => n === 'buildsOn'), []);
  const g = fake({ issues: { [R]: [issue(1, ['factory', 'factory-running', 'plan-approved'], { body: garbled })] }, labels: allLabels(), nowMs: T0 });
  limitLock(g, resumable());
  assert.equal((await cmdClaim(g.d, { repos: [R], runId: NEW_RUN, dryRun: false })).builds_on, null);
});

test('builds-on exits 1 when the issue read fails and 2 on bad usage', async () => {
  const { d } = fake();
  const r = await runCli(['builds-on', '--repo', R, '--issue', '999'], d);
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  for (const argv of [['builds-on', '--repo', R], ['builds-on', '--repo', R, '--repo', 'o/s', '--issue', '1'], ['builds-on', '--repo', R, '--issue', '1', '--run-id', 'x']]) {
    assert.throws(() => parseArgs(argv), UsageError);
    assert.equal((await runCli(argv, d)).code, 2);
  }
});

// ---------- lint ----------

const lintCli = (d, ...repos) => runCli(['lint', ...repos.flatMap((r) => ['--repo', r])], d);
const lintOut = (r) => JSON.parse(r.out[0]);

test('lint prints [] and exits 0 for repos with no problems', async () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #2, #3\nDepends on: none' }),
    issue(2, ['factory'], { body: 'Parent: #1' }),
    issue(3, ['factory'], { state: 'CLOSED', body: 'Parent: #1' }),
    issue(4),
  ] } });
  const r = await lintCli(d, R);
  assert.equal(r.code, 0);
  assert.deepEqual(r.out, ['[]']);
});

test('lint reports Parent: soon as unparseable with the bad tokens', async () => {
  const { d } = fake({ issues: { [R]: [issue(1, ['factory'], { body: 'Parent: soon' })] } });
  const r = await lintCli(d, R);
  assert.equal(r.code, 1);
  assert.deepEqual(lintOut(r), [{ kind: 'unparseable', ref: 'o/r#1', line: 'Parent', tokens: ['soon'] }]);
});

test('lint reports Children: #2 later as unparseable and still checks #2', async () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #2 later' }),
    issue(2, ['factory']),
  ] } });
  const r = await lintCli(d, R);
  assert.equal(r.code, 1);
  assert.deepEqual(lintOut(r), [
    { kind: 'parent-mismatch', ref: 'o/r#1', child: 'o/r#2', child_parent: null },
    { kind: 'unparseable', ref: 'o/r#1', line: 'Children', tokens: ['later'] },
  ]);
});

test('lint still checks the ref on a Parent: line that also has bad tokens', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: none' }),
    issue(2, ['factory'], { body: 'Parent: #1 soon' }),
  ] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), [
    { kind: 'missing-from-parent', ref: 'o/r#2', parent: 'o/r#1' },
    { kind: 'unparseable', ref: 'o/r#2', line: 'Parent', tokens: ['soon'] },
  ]);
});

test('lint reports an unparseable Depends on: line', () => {
  const { d } = fake({ issues: { [R]: [issue(1, ['factory'], { body: 'Depends on: #2, someday' })] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), [{ kind: 'unparseable', ref: 'o/r#1', line: 'Depends on', tokens: ['someday'] }]);
});

test('lint reports a child missing from its parent Children: line', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #3' }),
    issue(2, ['factory'], { body: 'Parent: #1' }),
    issue(3, ['factory'], { body: 'Parent: #1' }),
  ] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), [{ kind: 'missing-from-parent', ref: 'o/r#2', parent: 'o/r#1' }]);
});

test('lint reports a child whose parent has no Children: line', () => {
  const { d } = fake({ issues: { [R]: [issue(1), issue(2, ['factory'], { body: 'Parent: #1' })] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), [{ kind: 'missing-from-parent', ref: 'o/r#2', parent: 'o/r#1' }]);
});

test('lint reports a listed child whose Parent: names another issue, or none', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #2, #3' }),
    issue(2, ['factory'], { body: 'Parent: #5' }),
    issue(3, ['factory']),
    issue(5, ['factory'], { body: 'Children: #2' }),
  ] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), [
    { kind: 'parent-mismatch', ref: 'o/r#1', child: 'o/r#2', child_parent: 'o/r#5' },
    { kind: 'parent-mismatch', ref: 'o/r#1', child: 'o/r#3', child_parent: null },
  ]);
});

test('lint reports an unreadable relative once, whether gh throws or the number is a PR', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #7' }),
    issue(2, ['factory'], { body: 'Parent: #8' }),
    issue(3, ['factory'], { body: 'Parent: #8' }),
  ] } });
  d.gh.getIssue = (repo, n) => {
    if (n === 7) throw Object.assign(new Error('x'), { stderr: 'gh: HTTP 502\nmore' });
    return null;
  };
  const out = cmdLint(d, { repos: [R] });
  assert.deepEqual(out, [
    { kind: 'unreadable', ref: 'o/r#7', error: 'gh: HTTP 502' },
    { kind: 'unreadable', ref: 'o/r#8', error: 'not an issue (a pull request or missing)' },
  ]);
});

test('lint reads each relative once', () => {
  const { d, calls } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #2, #3' }),
    issue(4, ['factory'], { body: 'Children: #2' }),
    issue(2, ['factory'], { state: 'CLOSED', body: 'Parent: #1' }),
    issue(3, ['factory'], { state: 'CLOSED', body: 'Parent: #1' }),
  ] } });
  cmdLint(d, { repos: [R] });
  assert.deepEqual(calls.filter(([n]) => n === 'getIssue').map(([, , n]) => n).sort(), [2, 3]);
});

test('lint does not flag a closed child that is consistent', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Children: #2' }),
    issue(2, ['factory'], { state: 'CLOSED', body: 'Parent: #1' }),
  ] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), []);
});

test('lint checks a cross-repo parent across two --repo flags', async () => {
  const { d } = fake({ issues: {
    [R]: [issue(1, ['factory'], { body: 'Children: x/y#2' })],
    'x/y': [issue(2, ['factory'], { body: 'Parent: o/r#1' }), issue(3, ['factory'], { body: 'Parent: o/r#1' })],
  } });
  const r = await lintCli(d, R, 'x/y');
  assert.equal(r.code, 1);
  assert.deepEqual(lintOut(r), [{ kind: 'missing-from-parent', ref: 'x/y#3', parent: 'o/r#1' }]);
});

test('lint reads a relative in a repo that is not passed as --repo', () => {
  const { d } = fake({ issues: {
    [R]: [issue(2, ['factory'], { body: 'Parent: x/y#9' })],
    'x/y': [issue(9, ['factory'], { body: 'Children: o/r#2' })],
  } });
  assert.deepEqual(cmdLint(d, { repos: [R] }), []);
});

test('lint sorts by repo, then issue number, then kind', () => {
  const { d } = fake({ issues: {
    [R]: [
      issue(10, ['factory'], { body: 'Parent: soon' }),
      issue(9, ['factory'], { body: 'Parent: later' }),
    ],
    'a/b': [issue(20, ['factory'], { body: 'Parent: never' })],
  } });
  assert.deepEqual(cmdLint(d, { repos: [R, 'a/b'] }).map((p) => p.ref), ['a/b#20', 'o/r#9', 'o/r#10']);
});

test('lint sorts the kinds of one issue', () => {
  const { d } = fake({ issues: { [R]: [
    issue(1, ['factory'], { body: 'Parent: #2 soon\nChildren: #3' }),
    issue(2),
    issue(3),
  ] } });
  assert.deepEqual(cmdLint(d, { repos: [R] }).map((p) => p.kind), ['missing-from-parent', 'parent-mismatch', 'unparseable']);
});

test('lint with a listOpen failure exits 1 with a stderr line and no stdout', async () => {
  const { d } = fake();
  d.gh.listOpen = () => { throw Object.assign(new Error('x'), { stderr: 'gh: HTTP 500' }); };
  const r = await lintCli(d, R);
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.err, ['pick-up failed: gh: HTTP 500']);
});

test('lint usage errors exit 2', async () => {
  const { d } = fake();
  for (const argv of [
    ['lint'], ['lint', '--repo', R, '--run-id', 'x'], ['lint', '--repo', R, '--issue', '1'],
    ['lint', '--repo', R, '--only', 'o/r#1'], ['lint', '--repo', R, '--dry-run'],
  ]) {
    assert.throws(() => parseArgs(argv), UsageError);
    const r = await runCli(argv, d);
    assert.equal(r.code, 2);
    assert.deepEqual(r.out, []);
  }
});

// ---------- needs-pr-read on a closed issue whose PR merged ----------

const CLOSED = { state: 'CLOSED' };
const prEntry = (number, state) => ({ ...issue(number, ['factory']), state });
const closedRead = (n, labels = []) => issue(n, ['factory', 'plan-approved', 'needs-pr-read', ...labels], CLOSED);
const claimOnly = (f, n) => cmdClaim(f.d, { repos: [R], runId: 'a', only: { repo: R, issue: n }, dryRun: true });
const lookups = (f) => f.calls.filter(([n]) => n === 'closingPrs');
const archiveLookups = (f) => f.calls.filter(([n]) => n === 'openArchivePrs');

test('evaluateIssue: needs-pr-read on a closed issue is lifted only when closedByMergedPr is true', () => {
  const i = closedRead(1);
  assert.equal(evaluateIssue(i, R, { ...ok, closingPrMerged: () => true, closedByMergedPr: () => true }).action, 'archive');
  for (const dep of [undefined, () => false]) {
    const r = evaluateIssue(i, R, { ...ok, closedByMergedPr: dep });
    assert.deepEqual(r, { eligible: false, reason: 'has label needs-pr-read' });
  }
});

test('evaluateIssue: a closed plan-approved issue with a merged closing PR and factory-failed is skipped', () => {
  // the stop after a closed old-flow archive PR adds factory-failed, so the hourly pick-up leaves the issue alone
  const i = issue(1, ['factory', 'plan-approved', 'factory-failed'], CLOSED);
  const r = evaluateIssue(i, R, { ...ok, closingPrMerged: () => true, closedByMergedPr: () => true });
  assert.deepEqual(r, { eligible: false, reason: 'has label factory-failed' });
});

test('evaluateIssue: closedByMergedPr is not asked for an open issue or another skip label', () => {
  let asked = 0;
  const dep = () => (asked++, true);
  const open = issue(1, ['factory', 'plan-approved', 'needs-pr-read']);
  assert.equal(evaluateIssue(open, R, { ...ok, closedByMergedPr: dep }).reason, 'has label needs-pr-read');
  assert.equal(evaluateIssue(issue(2, ['factory', 'needs-decision'], CLOSED), R, { ...ok, closedByMergedPr: dep }).reason, 'has label needs-decision');
  assert.equal(asked, 0);
});

test('claim: closed + needs-pr-read + merged closing PR is archive', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'claimed');
  assert.equal(out.action, 'archive');
  assert.deepEqual(archiveLookups(f), [['openArchivePrs', R, 1]]);
});

test('claim: closed + needs-pr-read + merged closing PR + open old-flow archive PR stays skipped', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
    archive: { [`${R}#1`]: [950] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label needs-pr-read');
  assert.deepEqual(archiveLookups(f), [['openArchivePrs', R, 1]]);
});

test('claim: a throwing archive-PR read fails closed without throwing', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
    archive: { [`${R}#1`]: new Error('gh down') },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label needs-pr-read');
  const listedOut = cmdList(f.d, { repos: [R] });
  assert.deepEqual(listedOut.skipped.map((x) => x.reason), ['has label needs-pr-read']);
});

test('claim: the archive-PR lookup is not called unless a closing PR merged', async () => {
  const unmerged = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'CLOSED_UNMERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  assert.equal((await claimOnly(unmerged, 1)).reason, 'has label needs-pr-read');
  assert.equal(archiveLookups(unmerged).length, 0);
  const none = fake({ issues: { [R]: [closedRead(1)] } });
  assert.equal((await claimOnly(none, 1)).reason, 'has label needs-pr-read');
  assert.equal(archiveLookups(none).length, 0);
});

test('claim: closed + needs-pr-read, one merged and one unmerged closing PR is archive', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(8, 'CLOSED_UNMERGED'), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 8 }, { repo: R, number: 9 }] },
  });
  assert.equal((await claimOnly(f, 1)).action, 'archive');
});

test('claim: closed + needs-pr-read, closing PR in another repo that merged, is archive', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1)], 'o/other': [prEntry(5, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: 'o/other', number: 5 }] },
  });
  assert.equal((await claimOnly(f, 1)).action, 'archive');
});

test('claim without --only: closed + needs-pr-read + merged PR is picked up as archive', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await cmdClaim(f.d, { repos: [R], runId: 'a', dryRun: true });
  assert.equal(out.action, 'archive');
  assert.equal(out.issue, 1);
});

test('claim: closed + needs-pr-read + closing PR closed unmerged stays skipped', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'CLOSED_UNMERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label needs-pr-read');
});

test('claim: closed + needs-pr-read + no linked PR stays skipped', async () => {
  const f = fake({ issues: { [R]: [closedRead(1)] } });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label needs-pr-read');
  assert.equal(lookups(f).length, 1);
});

test('claim: open + needs-pr-read stays skipped and the closing-PR lookup is not called', async () => {
  const f = fake({
    issues: { [R]: [issue(1, ['factory', 'plan-approved', 'needs-pr-read']), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label needs-pr-read');
  assert.equal(lookups(f).length, 0);
});

test('claim: factory-failed still wins over a merged PR', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1, ['factory-failed']), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label factory-failed');
  assert.equal(lookups(f).length, 0);
});

test('claim: a throwing closing-PR read fails closed without throwing', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1)] },
    closing: { [`${R}#1`]: new Error('gh down') },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'has label needs-pr-read');
  const listedOut = cmdList(f.d, { repos: [R] });
  assert.deepEqual(listedOut.skipped.map((x) => x.reason), ['has label needs-pr-read']);
});

test('claim: a throwing PR state read fails closed', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1)] },
    closing: { [`${R}#1`]: [{ repo: R, number: 404 }] },
  });
  f.d.gh.issueState = () => { throw new Error('gh down'); };
  assert.equal((await claimOnly(f, 1)).reason, 'has label needs-pr-read');
});

test('list: shows the same verdicts for needs-pr-read issues', () => {
  const f = fake({
    issues: { [R]: [
      closedRead(1), prEntry(91, 'MERGED'),
      closedRead(2), prEntry(92, 'CLOSED_UNMERGED'),
      issue(3, ['factory', 'plan-approved', 'needs-pr-read']),
      closedRead(4, ['factory-failed']),
    ] },
    closing: {
      [`${R}#1`]: [{ repo: R, number: 91 }],
      [`${R}#2`]: [{ repo: R, number: 92 }],
      [`${R}#3`]: [{ repo: R, number: 91 }],
      [`${R}#4`]: [{ repo: R, number: 91 }],
    },
  });
  const out = cmdList(f.d, { repos: [R] });
  assert.deepEqual(out.candidates.map((c) => [c.issue, c.action]), [[1, 'archive']]);
  const skipped = Object.fromEntries(out.skipped.map((x) => [x.issue, x.reason]));
  assert.deepEqual(skipped, { 2: 'has label needs-pr-read', 3: 'has label needs-pr-read', 4: 'has label factory-failed' });
  assert.deepEqual(lookups(f).map(([, , n]) => n), [1, 2]);
});

test('makeGh closingPrs parses closedByPullRequestsReferences into repo and number', () => {
  const seen = [];
  const gh = makeGh((args) => {
    seen.push(args);
    return '{"closedByPullRequestsReferences":[{"id":"PR_kwDOVLkPhM8AAAABU-o0iQ","number":229,"repository":{"id":"R_kgDOVLkPhA","name":"codyssey-skills","owner":{"id":"O_kgDOCoc52A","login":"codysseydev"}},"url":"https://github.com/codysseydev/codyssey-skills/pull/229"}]}';
  });
  assert.deepEqual(gh.closingPrs('codysseydev/codyssey-skills', 226), [{ repo: 'codysseydev/codyssey-skills', number: 229 }]);
  assert.deepEqual(seen, [['issue', 'view', '226', '--repo', 'codysseydev/codyssey-skills', '--json', 'closedByPullRequestsReferences']]);
  assert.deepEqual(makeGh(() => '{"closedByPullRequestsReferences":[]}').closingPrs(R, 1), []);
  assert.throws(() => makeGh(() => { throw new Error('gh down'); }).closingPrs(R, 1), /gh down/);
});

test('makeGh openArchivePrs lists open PRs whose head branch is factory/<n>-archive', () => {
  const seen = [];
  const gh = makeGh((args) => {
    seen.push(args);
    return '[{"number":950},{"number":951}]';
  });
  assert.deepEqual(gh.openArchivePrs('codysseydev/codyssey', 917), [950, 951]);
  assert.deepEqual(seen, [['pr', 'list', '--repo', 'codysseydev/codyssey', '--state', 'open', '--head', 'factory/917-archive', '--json', 'number']]);
  assert.deepEqual(makeGh(() => '[]').openArchivePrs(R, 1), []);
  assert.throws(() => makeGh(() => { throw new Error('gh down'); }).openArchivePrs(R, 1), /gh down/);
});

// ---------- archive of a closed plan-approved issue needs a merged closing PR ----------

const closedApproved = (n = 1, extra = {}) => issue(n, ['factory', 'plan-approved'], { state: 'CLOSED', ...extra });

test('evaluateIssue: a closed plan-approved issue archives only when closingPrMerged is true', () => {
  const i = closedApproved();
  assert.deepEqual(evaluateIssue(i, R, { ...ok, closingPrMerged: () => true }), { eligible: true, action: 'archive' });
  assert.deepEqual(evaluateIssue(i, R, { ...ok, closingPrMerged: () => false }), { eligible: false, reason: 'closed with no merged closing PR' });
  assert.deepEqual(evaluateIssue(i, R, { ...ok, closingPrMerged: () => undefined }), { eligible: false, reason: 'closing PRs unreadable' });
  assert.deepEqual(evaluateIssue(i, R, ok), { eligible: false, reason: 'closing PRs unreadable' });
});

test('evaluateIssue: closingPrMerged is not asked for an open issue, a closed parent or a closed issue without plan-approved', () => {
  const never = { ...ok, closingPrMerged: () => assert.fail('must not ask') };
  assert.equal(evaluateIssue(issue(1, ['factory', 'plan-approved']), R, never).action, 'implement');
  assert.equal(evaluateIssue(issue(1, ['factory', 'plan-approved', 'post-merge-check']), R, never).action, 'archive');
  assert.equal(evaluateIssue(issue(1, ['factory'], CLOSED), R, never).reason, 'closed');
  assert.equal(evaluateIssue(closedApproved(1, { body: 'Children: #2' }), R, { ...never, depState: () => 'CLOSED' }).action, 'archive');
});

test('claim: closed plan-approved + merged closing PR is archive', async () => {
  const f = fake({
    issues: { [R]: [closedApproved(), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'claimed');
  assert.equal(out.action, 'archive');
  assert.equal(archiveLookups(f).length, 0);
});

test('claim: closed plan-approved + no closing PR is skipped as closed with no merged closing PR', async () => {
  const f = fake({ issues: { [R]: [closedApproved()] } });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'closed with no merged closing PR');
});

test('claim: closed plan-approved + closing PR closed unmerged is skipped as closed with no merged closing PR', async () => {
  const f = fake({
    issues: { [R]: [closedApproved(), prEntry(9, 'CLOSED_UNMERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'closed with no merged closing PR');
});

test('claim: closed plan-approved + failed closing-PR read is skipped as closing PRs unreadable', async () => {
  const f = fake({
    issues: { [R]: [closedApproved()] },
    closing: { [`${R}#1`]: new Error('gh down') },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'none');
  assert.equal(out.reason, 'closing PRs unreadable');
  assert.deepEqual(cmdList(f.d, { repos: [R] }).skipped.map((x) => x.reason), ['closing PRs unreadable']);
});

test('claim: closed plan-approved + unreadable closing PR state and no merged PR is skipped as closing PRs unreadable', async () => {
  const f = fake({
    issues: { [R]: [closedApproved()] },
    closing: { [`${R}#1`]: [{ repo: R, number: 404 }] },
  });
  f.d.gh.issueState = () => { throw new Error('gh down'); };
  assert.equal((await claimOnly(f, 1)).reason, 'closing PRs unreadable');
});

test('claim: closed parent with every child closed and no closing PR is archive', async () => {
  const f = fake({
    issues: { [R]: [closedApproved(1, { body: 'Children: #2, #3' }), issue(2, ['factory'], CLOSED), issue(3, ['factory'], CLOSED)] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.status, 'claimed');
  assert.equal(out.action, 'archive');
  assert.equal(lookups(f).length, 0);
});

test('claim: closed parent with an open child is still skipped', async () => {
  const f = fake({
    issues: { [R]: [closedApproved(1, { body: 'Children: #2' }), issue(2, ['factory'])] },
  });
  assert.equal((await claimOnly(f, 1)).reason, 'open child o/r#2');
});

test('list: closed plan-approved issues are archive candidates only with a merged closing PR', () => {
  const f = fake({
    issues: { [R]: [
      closedApproved(1), prEntry(91, 'MERGED'),
      closedApproved(2),
      closedApproved(3), prEntry(93, 'CLOSED_UNMERGED'),
      closedApproved(4),
    ] },
    closing: {
      [`${R}#1`]: [{ repo: R, number: 91 }],
      [`${R}#3`]: [{ repo: R, number: 93 }],
      [`${R}#4`]: new Error('gh down'),
    },
  });
  const out = cmdList(f.d, { repos: [R] });
  assert.deepEqual(out.candidates.map((c) => [c.issue, c.action]), [[1, 'archive']]);
  const skipped = Object.fromEntries(out.skipped.map((x) => [x.issue, x.reason]));
  assert.deepEqual(skipped, { 2: 'closed with no merged closing PR', 3: 'closed with no merged closing PR', 4: 'closing PRs unreadable' });
});

test('claim: closed + needs-pr-read + merged closing PR + open old-flow archive PR keeps the needs-pr-read skip, and the closing PRs are read once', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
    archive: { [`${R}#1`]: [950] },
  });
  const out = await claimOnly(f, 1);
  assert.equal(out.reason, 'has label needs-pr-read');
  assert.equal(lookups(f).length, 1);
  assert.equal(archiveLookups(f).length, 1);
});

test('claim: closed + needs-pr-read + merged closing PR and no open archive PR is archive with one closing-PR read', async () => {
  const f = fake({
    issues: { [R]: [closedRead(1), prEntry(9, 'MERGED')] },
    closing: { [`${R}#1`]: [{ repo: R, number: 9 }] },
  });
  assert.equal((await claimOnly(f, 1)).action, 'archive');
  assert.equal(lookups(f).length, 1);
});

// ---------- sweep, and the read-only `stale` list of busy and list ----------

const lockClaim = (stateDir, repo, n, runId, claimedAt, extra = {}) => {
  const dir = writeLock(stateDir, repo, n, runId, claimedAt);
  const file = join(dir, 'claim.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...extra }));
  return dir;
};
const writesOf = (calls) => calls.filter(([n]) => GH_WRITES.includes(n));

test('claim: a disarmed claim returns not_armed and leaves a stale lock in place', async () => {
  const f = fake({ armed: false, nowMs: OLD, issues: { [R]: [] } });
  const dir = writeLock(f.stateDir, R, 4, 'old', ISO0);
  assert.deepEqual(await cmdClaim(f.d, { repos: [R], runId: 'new', dryRun: false }), { status: 'not_armed' });
  assert.equal(existsSync(dir), true);
  assert.deepEqual(writesOf(f.calls), []);
  assert.deepEqual(f.events, []);
});

test('sweep: clears a stale lock with no armed file', async () => {
  const f = fake({ armed: false, nowMs: OLD, issues: { [R]: [issue(4, ['factory', 'factory-running'])] }, labels: allLabels() });
  assert.equal(existsSync(join(f.stateDir, 'armed')), false);
  const dir = writeLock(f.stateDir, R, 4, 'old', ISO0);
  const out = await cmdSweep(f.d, { repos: [R], dryRun: false });
  assert.deepEqual(out, {
    status: 'swept', dry_run: false, repos: [R],
    stale: [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, dashboard: 'sent' }],
  });
  assert.equal(existsSync(dir), false);
  assert.deepEqual(writesOf(f.calls), [
    ['addLabel', R, 4, 'factory-failed'],
    ['comment', R, 4, staleComment],
    ['removeLabel', R, 4, 'factory-running'],
  ]);
  assert.deepEqual(f.events, [{ run_id: 'old', repo: R, issue_number: 4, event: 'expired', occurred_at: new Date(OLD).toISOString() }]);
});

test('sweep: leaves fresh locks alone, hand-started ones included', async () => {
  const f = fake({ armed: false, nowMs: T0 + 1 * H, issues: { [R]: [] } });
  const a = writeLock(f.stateDir, R, 1, 'a', ISO0);
  const b = lockClaim(f.stateDir, R, 2, 'b', ISO0, { hand_started: true });
  const out = await cmdSweep(f.d, { repos: [R], dryRun: false });
  assert.deepEqual(out.stale, []);
  assert.equal(existsSync(a), true);
  assert.equal(existsSync(b), true);
  assert.deepEqual(writesOf(f.calls), []);
  assert.deepEqual(f.events, []);
});

test('sweep: a hand-started lock older than 4 hours is swept like any other', async () => {
  const f = fake({ armed: false, nowMs: OLD, issues: { [R]: [issue(2, ['factory', 'factory-running'])] }, labels: allLabels() });
  const dir = lockClaim(f.stateDir, R, 2, 'b', ISO0, { hand_started: true });
  const out = await cmdSweep(f.d, { repos: [R], dryRun: false });
  assert.deepEqual(out.stale.map((e) => [e.lock, e.run_id]), [['o-r-2', 'b']]);
  assert.equal(existsSync(dir), false);
  assert.ok(f.calls.some(([n, , , l]) => n === 'addLabel' && l === 'factory-failed'));
  assert.deepEqual(f.events.map((e) => e.event), ['expired']);
});

test('sweep --dry-run writes nothing and lists the stale lock', async () => {
  const f = fake({ armed: false, nowMs: OLD, issues: { [R]: [issue(4, ['factory', 'factory-running'])] }, labels: allLabels() });
  const dir = writeLock(f.stateDir, R, 4, 'old', ISO0);
  const out = await cmdSweep(f.d, { repos: [R], dryRun: true });
  assert.equal(out.status, 'swept');
  assert.equal(out.dry_run, true);
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0 }]);
  assert.equal(existsSync(dir), true);
  assert.equal(existsSync(join(f.stateDir, 'expired')), false);
  assert.deepEqual(writesOf(f.calls), []);
  assert.deepEqual(f.events, []);
});

test('sweep without --repo uses the lane repos and the projects-lane.json repos', async () => {
  const LANE = 'codysseydev/codyssey';
  const f = fake({ armed: false, nowMs: OLD, issues: { [LANE]: [issue(9, ['factory', 'factory-running'])], 'acme/proj': [] }, labels: { [LANE]: FACTORY_LABELS.map((l) => ({ ...l })), 'acme/proj': FACTORY_LABELS.map((l) => ({ ...l })) } });
  writeFileSync(join(f.stateDir, 'projects-lane.json'), JSON.stringify({ repos: { 'acme/proj': { checkout: '/x/proj', brain: '/x/brain', brain_repo: 'acme/brain' } } }));
  rawLock(f.stateDir, 'codysseydev-codyssey-9', undefined, T0);
  rawLock(f.stateDir, 'acme-proj-3', undefined, T0);
  const out = await cmdSweep(f.d, { repos: [], dryRun: false });
  assert.equal('warnings' in out, false);
  assert.deepEqual(out.repos, [
    LANE, 'codysseydev/codyssey-frontend', 'codysseydev/codyssey-skills', 'codysseydev/codyssey-cli', 'codysseydev/symfony-template', 'codysseydev/laravel-template', 'codysseydev/node-template', 'codysseydev/nestjs-template', 'acme/proj',
  ]);
  assert.deepEqual(out.stale.map((e) => [e.lock, e.repo, e.issue]).sort(), [
    ['acme-proj-3', 'acme/proj', 3], ['codysseydev-codyssey-9', LANE, 9],
  ]);
  assert.ok(f.calls.some(([n, r, i, l]) => n === 'addLabel' && r === LANE && i === 9 && l === 'factory-failed'));
  assert.ok(f.calls.some(([n, r, i, l]) => n === 'addLabel' && r === 'acme/proj' && i === 3 && l === 'factory-failed'));
});

test('sweep without --repo passes projects-lane.json warnings through', async () => {
  const f = fake({ armed: false, nowMs: T0 });
  writeFileSync(join(f.stateDir, 'projects-lane.json'), '{nope');
  const out = await cmdSweep(f.d, { repos: [], dryRun: true });
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0], /does not parse/);
  assert.equal(out.repos.length, 8);
});

test('parseArgs: sweep needs no --repo and takes only --repo and --dry-run', async () => {
  assert.deepEqual(parseArgs(['sweep']), { cmd: 'sweep', repos: [], dryRun: false });
  assert.deepEqual(parseArgs(['sweep', '--repo', R, '--dry-run']), { cmd: 'sweep', repos: [R], dryRun: true });
  for (const extra of [['--run-id', 'x'], ['--issue', '1'], ['--only', 'o/r#1']]) {
    assert.throws(() => parseArgs(['sweep', ...extra]), /sweep takes only --repo and --dry-run/);
    assert.throws(() => parseArgs(['sweep', '--repo', R, ...extra]), UsageError);
  }
  const f = fake({ armed: false, nowMs: T0 });
  assert.deepEqual(await main(['sweep', '--repo', R], f.d), { status: 'swept', dry_run: false, repos: [R], stale: [] });
});

test('busy lists a stale lock in `stale` and changes nothing', async () => {
  const f = fake({ nowMs: OLD, issues: { [R]: [issue(4, ['factory', 'factory-running'])] } });
  const dir = writeLock(f.stateDir, R, 4, 'old', ISO0);
  const unreadable = rawLock(f.stateDir, 'o-r-5', undefined, T0);
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.deepEqual(out, {
    busy: false,
    stale: [
      { lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, age_minutes: 240 },
      { lock: 'o-r-5', repo: R, issue: 5, run_id: null, claimed_at: null, reason: 'no claim.json', changed_at: ISO0, age_minutes: 240 },
    ],
  });
  assert.equal(existsSync(dir), true);
  assert.equal(existsSync(unreadable), true);
  assert.equal(existsSync(join(f.stateDir, 'expired')), false);
  assert.deepEqual(writesOf(f.calls), []);
  assert.deepEqual(f.events, []);
});

test('busy: a stale lock next to a running one keeps busy true and the paused events as they were', async () => {
  const f = fake({ nowMs: T0 });
  limitLock(f, { n: 1, runId: 'cccccccc-0000-4000-8000-000000000003', transcript: false, claimedAt: T0 - 1 * H });
  limitLock(f, { n: 2, runId: NEW_RUN, stoppedAt: T0 + 2 * H });
  limitLock(f, { n: 3, transcript: false, claimedAt: T0 - 6 * H });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.equal(out.busy, true);
  assert.equal(out.lock, 'o-r-1');
  assert.deepEqual(out.stale.map((e) => [e.lock, e.age_minutes]), [['o-r-3', 360]]);
  assert.deepEqual(f.events, [pausedEvent(2, NEW_RUN, T0 + 2 * H)]);
  assert.ok(existsSync(join(f.stateDir, 'locks', 'o-r-3')));
});

test('busy: a limit-stale lock carries paused_until in `stale`', async () => {
  const resetsAt = T0 - 4 * H - MINUTE;
  const f = fake({ nowMs: T0 });
  limitLock(f, { claimedAt: T0 - 9 * H, stoppedAt: resetsAt });
  const out = await cmdBusy(f.d, { repos: [R] });
  assert.deepEqual(out.stale, [{
    lock: 'o-r-1', repo: R, issue: 1, run_id: OLD_RUN, claimed_at: new Date(T0 - 9 * H).toISOString(),
    age_minutes: 540, paused_until: new Date(resetsAt).toISOString(),
  }]);
});

test('list: `stale` is always present, lists stale locks and changes nothing', async () => {
  const f = fake({ nowMs: OLD, issues: { [R]: [issue(1)] } });
  assert.deepEqual(cmdList(f.d, { repos: [R] }).stale, []);
  const dir = writeLock(f.stateDir, R, 4, 'old', ISO0);
  const out = cmdList(f.d, { repos: [R] });
  assert.deepEqual(out.stale, [{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, age_minutes: 240 }]);
  assert.deepEqual(out.candidates.map((c) => c.issue), [1]);
  assert.equal(existsSync(dir), true);
  assert.deepEqual(writesOf(f.calls), []);
  assert.deepEqual(f.events, []);
});

// The real CLI, not the library: lanes.mjs imports pick-up.mjs, and a dynamic import of it from the entry
// module deadlocked on the top-level await (node exit 13). Empty FACTORY_HOME and transcript folders, so
// the dry run reads no lock and makes no gh or dashboard call.
test('sweep --dry-run runs from the command line and lists the lane repos', () => {
  const home = makeTmp('pickup-cli-home-');
  mkdirSync(join(home, 'locks'));
  const projects = makeTmp('pickup-cli-projects-');
  const script = fileURLToPath(new URL('./pick-up.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, 'sweep', '--dry-run'], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, FACTORY_HOME: home, FACTORY_CLAUDE_PROJECTS: projects },
  });
  assert.equal(r.status, 0, `exit ${r.status}, signal ${r.signal}, stderr: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, 'swept');
  assert.equal(out.dry_run, true);
  assert.deepEqual(out.stale, []);
  assert.ok(out.repos.includes('codysseydev/codyssey'));
});

// ---------- age (#449) ----------

const MIN = 60 * 1000;
const agoIso = (minutes) => new Date(T0 - minutes * MIN).toISOString();
const quiet = (f) => {
  assert.deepEqual(writesOf(f.calls), []);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.events, []);
};

test('age: held at 209 minutes is not over', () => {
  const f = fake();
  const iso = agoIso(209);
  writeLock(f.stateDir, R, 7, 'run-1', iso);
  assert.deepEqual(cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' }), {
    status: 'held', lock: 'o-r-7', run_id: 'run-1', claimed_at: iso, age_minutes: 209,
    limit_minutes: OWN_LIMIT_MS / MIN, stale_minutes: STALE_MS / MIN, over: false,
  });
  assert.equal(OWN_LIMIT_MS / MIN, 210);
  assert.equal(STALE_MS / MIN, 240);
  quiet(f);
});

test('age: held at 210 minutes is over', () => {
  const f = fake();
  writeLock(f.stateDir, R, 7, 'run-1', agoIso(210));
  const out = cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' });
  assert.equal(out.status, 'held');
  assert.equal(out.age_minutes, 210);
  assert.equal(out.over, true);
  quiet(f);
});

test('age: a claimed_at 211 minutes in the future is over, with a negative age', () => {
  const f = fake();
  writeLock(f.stateDir, R, 7, 'run-1', agoIso(-211));
  const out = cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' });
  assert.equal(out.status, 'held');
  assert.equal(out.age_minutes, -211);
  assert.equal(out.over, true);
  quiet(f);
});

test('age: another run holds the lock', () => {
  const f = fake();
  const iso = agoIso(5);
  writeLock(f.stateDir, R, 7, 'run-2', iso);
  assert.deepEqual(cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' }), {
    status: 'other_run', lock: 'o-r-7', run_id: 'run-2', claimed_at: iso,
  });
  quiet(f);
});

test('age: no lock folder is not_claimed', () => {
  const f = fake();
  assert.deepEqual(cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' }), { status: 'not_claimed', lock: 'o-r-7' });
  quiet(f);
});

test('age: a broken claim.json is unreadable', () => {
  const f = fake();
  rawLock(f.stateDir, 'o-r-7', '{not json', T0);
  assert.deepEqual(cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' }), {
    status: 'unreadable', lock: 'o-r-7', reason: 'claim.json does not parse',
  });
  rmSync(join(f.stateDir, 'locks', 'o-r-7'), { recursive: true });
  rawLock(f.stateDir, 'o-r-7', JSON.stringify({ run_id: 'run-1' }), T0);
  assert.deepEqual(cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' }), {
    status: 'unreadable', lock: 'o-r-7', reason: 'claimed_at is not a date',
  });
  rmSync(join(f.stateDir, 'locks', 'o-r-7'), { recursive: true });
  rawLock(f.stateDir, 'o-r-7', undefined, T0);
  assert.equal(cmdAge(f.d, { repo: R, issue: 7, runId: 'run-1' }).reason, 'no claim.json');
  quiet(f);
});

test('age: main and cli run it and never write the lock', async () => {
  const f = fake();
  const dir = writeLock(f.stateDir, R, 7, 'run-1', agoIso(30));
  const before = readFileSync(join(dir, 'claim.json'), 'utf8');
  const out = await main(['age', '--repo', R, '--issue', '7', '--run-id', 'run-1'], f.d);
  assert.equal(out.age_minutes, 30);
  const lines = [];
  const code = await cli(['age', '--repo', R, '--issue', '8', '--run-id', 'run-1'], f.d, { stdout: (l) => lines.push(l), stderr: () => {} });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(lines[0]), { status: 'not_claimed', lock: 'o-r-8' });
  assert.equal(readFileSync(join(dir, 'claim.json'), 'utf8'), before);
  quiet(f);
});

test('age: parseArgs rejects bad usage and accepts the full form', () => {
  assert.throws(() => parseArgs(['age', '--repo', R, '--issue', '7']), UsageError);
  assert.throws(() => parseArgs(['age', '--repo', R, '--run-id', 'x']), UsageError);
  assert.throws(() => parseArgs(['age', '--repo', R, '--repo', 'o/s', '--issue', '7', '--run-id', 'x']), UsageError);
  assert.throws(() => parseArgs(['age', '--issue', '7', '--run-id', 'x']), UsageError);
  assert.throws(() => parseArgs(['age', '--repo', R, '--issue', '7', '--run-id', 'x', '--dry-run']), UsageError);
  assert.throws(() => parseArgs(['age', '--repo', R, '--issue', '7', '--run-id', 'x', '--only', 'o/r#7']), UsageError);
  const o = parseArgs(['age', '--repo', R, '--issue', '7', '--run-id', 'x']);
  assert.deepEqual([o.cmd, o.repos, o.issue, o.runId], ['age', [R], 7, 'x']);
});

// The real CLI, as for sweep: library tests alone once hid a bug in the entry module.
test('age runs from the command line and reports a held claim over the limit', () => {
  const home = makeTmp('pickup-age-home-');
  const projects = makeTmp('pickup-age-projects-');
  const dir = join(home, 'locks', 'o-r-7');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({
    repo: R, issue: 7, action: 'implement', attempt: 1, run_id: 'run-1', claimed_at: new Date(Date.now() - 215 * MIN).toISOString(),
  }));
  const script = fileURLToPath(new URL('./pick-up.mjs', import.meta.url));
  const env = { ...process.env, FACTORY_HOME: home, FACTORY_CLAUDE_PROJECTS: projects };
  const r = spawnSync(process.execPath, [script, 'age', '--repo', R, '--issue', '7', '--run-id', 'run-1'], { encoding: 'utf8', timeout: 20000, env });
  assert.equal(r.status, 0, `exit ${r.status}, signal ${r.signal}, stderr: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, 'held');
  assert.equal(out.over, true);
  assert.equal(out.limit_minutes, 210);
  assert.equal(out.stale_minutes, 240);
  assert.ok(out.age_minutes >= 215 && out.age_minutes < 218);
  const bad = spawnSync(process.execPath, [script, 'age', '--repo', R, '--issue', '7'], { encoding: 'utf8', timeout: 20000, env });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /usage error/);
});

// ---------- dead dependencies ----------

const OWNER_NOTICE = (refs = 'o/r#2', extra = {}) => ({ event: 'commented', body: `Blocked on ${refs}.\n\nsome detail`, author_association: 'OWNER', ...extra });
const unlabeledEv = (name) => ({ event: 'unlabeled', label: { name } });
const answerEvs = [labeledEv('needs-decision'), { event: 'commented', body: 'Answer: 1', author_association: 'OWNER' }, unlabeledEv('needs-decision')];
const DEAD_STATES = ['CLOSED_UNMERGED', 'CLOSED_NOT_PLANNED', 'CLOSED_DUPLICATE'];
const WHY = (n, state) => `dependency o/r#${n} is ${DEAD_DEP_WORDS[state]}`;

test('DEAD_DEP_WORDS names the three dead states', () => {
  assert.deepEqual(DEAD_DEP_WORDS, {
    CLOSED_UNMERGED: 'a PR closed without merging',
    CLOSED_NOT_PLANNED: 'an issue closed as not planned',
    CLOSED_DUPLICATE: 'an issue closed as a duplicate',
  });
});

test('evaluateIssue: each dead state blocks, with its words and no ask without a notice reader', () => {
  const dep = issue(1, ['factory'], { body: 'Depends on: #2' });
  for (const s of DEAD_STATES) {
    assert.deepEqual(evaluateIssue(dep, R, { hasLock: false, depState: () => s }), { eligible: false, reason: WHY(2, s) });
    for (const answer of [undefined, 'bogus']) {
      assert.deepEqual(evaluateIssue(dep, R, { hasLock: false, depState: () => s, deadDepNotice: () => answer }), { eligible: false, reason: WHY(2, s) });
    }
  }
});

test('evaluateIssue: the notice state decides a dead dependency', () => {
  const dep = issue(1, ['factory'], { body: 'Depends on: #2' });
  for (const s of DEAD_STATES) {
    for (const notice of ['none', 'asked']) {
      assert.deepEqual(
        evaluateIssue(dep, R, { hasLock: false, depState: () => s, deadDepNotice: () => notice }),
        { eligible: false, reason: WHY(2, s), ask: { refs: [{ ref: 'o/r#2', words: DEAD_DEP_WORDS[s] }], notice } }
      );
    }
    assert.deepEqual(evaluateIssue(dep, R, { hasLock: false, depState: () => s, deadDepNotice: () => 'answered' }), { eligible: true, action: 'plan', builds_on: null });
  }
});

test('evaluateIssue: deadDepNotice is asked only for a dead ref, with the issue and the dead refs', () => {
  const dep = issue(1, ['factory'], { body: 'Depends on: #2, #3, #4' });
  const seen = [];
  const deadDepNotice = (i, refs) => (seen.push([i.number, refs.map((r) => `${r.repo}#${r.number}`)]), 'answered');
  const states = { 2: 'CLOSED', 3: 'CLOSED_DUPLICATE', 4: 'MERGED' };
  evaluateIssue(dep, R, { hasLock: false, depState: (ref) => states[ref.number], deadDepNotice });
  assert.deepEqual(seen, [[1, ['o/r#3']]]);
  seen.length = 0;
  evaluateIssue(dep, R, { hasLock: false, depState: () => 'MERGED', deadDepNotice });
  evaluateIssue(dep, R, { hasLock: false, depState: () => 'OPEN', deadDepNotice });
  assert.deepEqual(seen, []);
});

test('evaluateIssue: a dead ref behind an open ref is found, and every dead ref is named', () => {
  const dep = issue(1, ['factory'], { body: 'Depends on: #2, #3, #4, #5' });
  const states = { 2: 'OPEN', 3: 'CLOSED_NOT_PLANNED', 4: undefined, 5: 'CLOSED_UNMERGED' };
  const base = { hasLock: false, depState: (ref) => states[ref.number] };
  const reason = `${WHY(3, 'CLOSED_NOT_PLANNED')}; ${WHY(5, 'CLOSED_UNMERGED')}`;
  assert.deepEqual(evaluateIssue(dep, R, base), { eligible: false, reason });
  const asked = evaluateIssue(dep, R, { ...base, deadDepNotice: () => 'none' });
  assert.equal(asked.reason, reason);
  assert.deepEqual(asked.ask.refs.map((r) => r.ref), ['o/r#3', 'o/r#5']);
  // answered: the dead refs stop blocking and the others are judged as before, in line order
  assert.deepEqual(evaluateIssue(dep, R, { ...base, deadDepNotice: () => 'answered' }), { eligible: false, reason: 'open dependency o/r#2' });
  states[2] = 'CLOSED';
  assert.deepEqual(evaluateIssue(dep, R, { ...base, deadDepNotice: () => 'answered' }), { eligible: false, reason: 'dependency o/r#4 unreadable' });
  states[4] = 'MERGED';
  assert.equal(evaluateIssue(dep, R, { ...base, deadDepNotice: () => 'answered' }).eligible, true);
});

test('childrenVerdict: every non-OPEN child state counts as closed, dead ones included', () => {
  const parent = issue(1, ['factory', 'plan-approved'], { body: 'Children: #2, #3, #4, #5' });
  const states = { 2: 'CLOSED_UNMERGED', 3: 'CLOSED_NOT_PLANNED', 4: 'CLOSED_DUPLICATE', 5: 'MERGED' };
  assert.deepEqual(evaluateIssue(parent, R, { hasLock: false, depState: (ref) => states[ref.number] }), { eligible: true, action: 'archive' });
  states[4] = 'OPEN';
  assert.deepEqual(evaluateIssue(parent, R, { hasLock: false, depState: (ref) => states[ref.number] }), { eligible: false, reason: 'open child o/r#4' });
  const closed = issue(1, ['factory', 'plan-approved'], { state: 'CLOSED', body: 'Children: #2, #3' });
  assert.equal(evaluateIssue(closed, R, { hasLock: false, depState: (ref) => ({ 2: 'CLOSED_DUPLICATE', 3: 'CLOSED_NOT_PLANNED' })[ref.number] }).action, 'archive');
});

const noticeOf = (events, refs = [{ repo: R, number: 2 }]) => readDeadDepNotice({ timeline: () => events }, R, 1, refs);

test('readDeadDepNotice: none, asked, answered', () => {
  assert.equal(noticeOf([]), 'none');
  assert.equal(noticeOf([{ event: 'commented', body: 'hello', author_association: 'OWNER' }, labeledEv('x')]), 'none');
  assert.equal(noticeOf([OWNER_NOTICE()]), 'asked');
  assert.equal(noticeOf([OWNER_NOTICE(), labeledEv('needs-decision')]), 'asked');
  assert.equal(noticeOf([OWNER_NOTICE(), ...answerEvs]), 'answered');
  assert.equal(noticeOf([OWNER_NOTICE(), labeledEv('needs-decision'), unlabeledEv('factory-failed')]), 'asked');
  assert.equal(noticeOf([OWNER_NOTICE(), labeledEv('needs-decision'), unlabeledEv('needs-decision'), labeledEv('needs-decision')]), 'answered');
});

test('readDeadDepNotice: only the cycle after the notice counts, in order', () => {
  // the label cycle before the notice is another question
  assert.equal(noticeOf([labeledEv('needs-decision'), unlabeledEv('needs-decision'), OWNER_NOTICE()]), 'asked');
  // removed without being added after the notice
  assert.equal(noticeOf([OWNER_NOTICE(), unlabeledEv('needs-decision')]), 'asked');
  // removed, then added: not answered
  assert.equal(noticeOf([OWNER_NOTICE(), unlabeledEv('needs-decision'), labeledEv('needs-decision')]), 'asked');
});

test('readDeadDepNotice: an outsider cannot forge a notice, and the first line must match', () => {
  for (const author_association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', undefined]) {
    assert.equal(noticeOf([OWNER_NOTICE('o/r#2', { author_association }), ...answerEvs]), 'none', String(author_association));
  }
  for (const author_association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    assert.equal(noticeOf([OWNER_NOTICE('o/r#2', { author_association }), ...answerEvs]), 'answered', author_association);
  }
  const body = (b) => ({ event: 'commented', body: b, author_association: 'OWNER' });
  for (const b of ['hello\nBlocked on o/r#2.', 'Blocked on o/r#2', 'Blocked on o/r#3.', 'blocked on o/r#2.', 'Blocked on #2.', 'Blocked on o/r#2 and o/r#3.', 'Blocked on o/r#2,o/r#3.', undefined]) {
    assert.equal(noticeOf([body(b), ...answerEvs]), 'none', String(b));
  }
  assert.equal(noticeOf([{ event: 'reviewed', body: 'Blocked on o/r#2.', author_association: 'OWNER' }, ...answerEvs]), 'none');
});

test('readDeadDepNotice: repo names compare case-insensitively and a notice may name several refs', () => {
  assert.equal(noticeOf([OWNER_NOTICE('O/R#2'), ...answerEvs]), 'answered');
  assert.equal(noticeOf([OWNER_NOTICE('o/r#2'), ...answerEvs], [{ repo: 'O/R', number: 2 }]), 'answered');
  const two = [{ repo: R, number: 2 }, { repo: 'a/b', number: 3 }];
  assert.equal(noticeOf([OWNER_NOTICE('o/r#2, A/B#3'), ...answerEvs], two), 'answered');
  // one ref answered, the other never named: ask again
  assert.equal(noticeOf([OWNER_NOTICE('o/r#2'), ...answerEvs], two), 'none');
  // one ref never named wins over one merely asked
  assert.equal(noticeOf([OWNER_NOTICE('o/r#2')], two), 'none');
  assert.equal(noticeOf([OWNER_NOTICE('o/r#2, a/b#3')], two), 'asked');
  // a ref asked again later is answered by its own cycle
  assert.equal(noticeOf([OWNER_NOTICE('o/r#2'), ...answerEvs, OWNER_NOTICE('o/r#2, a/b#3'), ...answerEvs], two), 'answered');
});

test('readDeadDepNotice: an answer is used up once a run parked on that ref or dropped the issue', () => {
  const says = (body, extra = {}) => ({ event: 'commented', body, author_association: 'OWNER', ...extra });
  const answered = [OWNER_NOTICE(), ...answerEvs];
  for (const body of ['Parked on o/r#2.', 'Parked on O/R#2.', 'Parked on #2.', 'Parked on #2. It waits for the schema.\n\nRun r1.', 'Dropped: the owner chose option 3.\n\nRun r1.']) {
    assert.equal(noticeOf([...answered, says(body)]), 'none', body);
    // before the notice, or before the owner answered it, the comment says nothing about this answer
    assert.equal(noticeOf([says(body), ...answered]), 'answered', body);
    assert.equal(noticeOf([OWNER_NOTICE(), says(body), ...answerEvs]), 'answered', body);
    for (const author_association of ['NONE', 'CONTRIBUTOR', undefined]) {
      assert.equal(noticeOf([...answered, says(body, { author_association })]), 'answered', `${author_association} ${body}`);
    }
    // a label cycle with no new notice is another question, a new notice starts over
    assert.equal(noticeOf([...answered, says(body), ...answerEvs]), 'none', body);
    assert.equal(noticeOf([...answered, says(body), OWNER_NOTICE()]), 'asked', body);
    assert.equal(noticeOf([...answered, says(body), ...answered]), 'answered', body);
  }
  // another ref, or a comment that only mentions the words
  for (const body of ['Parked on #3.', 'Parked on #22.', 'Parked on a/b#2.', 'Parked on #2', 'hello\nParked on #2.', 'hello\nDropped: x', 'Not Dropped: x']) {
    assert.equal(noticeOf([...answered, says(body)]), 'answered', body);
  }
  // only the named ref is asked about again, a drop uses up the answer for every ref
  const two = [{ repo: R, number: 2 }, { repo: 'a/b', number: 3 }];
  const both = [OWNER_NOTICE('o/r#2, a/b#3'), ...answerEvs];
  assert.equal(noticeOf([...both, says('Parked on #2.')], [two[0]]), 'none');
  assert.equal(noticeOf([...both, says('Parked on #2.')], [two[1]]), 'answered');
  assert.equal(noticeOf([...both, says('Parked on a/b#3.')], [two[1]]), 'none');
  assert.equal(noticeOf([...both, says('Dropped: x')], [two[1]]), 'none');
});

test('readDeadDepNotice: an unreadable timeline gives undefined', () => {
  const refs = [{ repo: R, number: 2 }];
  assert.equal(readDeadDepNotice({ timeline: () => { throw new Error('gh down'); } }, R, 1, refs), undefined);
  assert.equal(readDeadDepNotice({ timeline: () => 'oops' }, R, 1, refs), undefined);
  assert.equal(readDeadDepNotice({ timeline: () => undefined }, R, 1, refs), undefined);
});

// A fake whose timeline records the comment and label calls as the issue's events, as GitHub does.
// Comments are from OWNER. flags: failFor (issue numbers whose notice comment throws), timelineFor
// (issue numbers whose timeline read throws).
function cycleFake({ stage = 'sent', ...opts } = {}) {
  const f = fake({ ...opts, stageResult: (n) => {
    f.calls.push(['postStage']);
    if (stage instanceof Error) throw stage;
    return typeof stage === 'function' ? stage(n) : stage;
  } });
  const tls = {};
  const flags = { failFor: new Set(), timelineFor: new Set() };
  const push = (repo, n, ev) => void (tls[`${repo}#${n}`] ??= []).push(ev);
  const g = f.d.gh;
  const { comment, addLabel, removeLabel } = g;
  g.comment = (repo, n, body) => {
    if (body.startsWith('Blocked on') && flags.failFor.has(n)) throw new Error('comment boom');
    comment(repo, n, body);
    push(repo, n, { event: 'commented', body, author_association: 'OWNER' });
  };
  g.addLabel = (repo, n, name) => (addLabel(repo, n, name), push(repo, n, labeledEv(name)));
  g.removeLabel = (repo, n, name) => (removeLabel(repo, n, name), push(repo, n, unlabeledEv(name)));
  g.timeline = (repo, n) => {
    if (flags.timelineFor.has(n)) throw new Error('timeline boom');
    return [...(tls[`${repo}#${n}`] ?? [])];
  };
  const answer = (n, text = 'Answer: 1') => {
    push(R, n, { event: 'commented', body: text, author_association: 'OWNER' });
    g.removeLabel(R, n, 'needs-decision');
  };
  return { ...f, flags, tls, push, answer };
}

const tick = (f, runId, extra = {}) => cmdClaim(f.d, { repos: [R], runId, dryRun: false, ...extra });
const deadIssues = (state = 'CLOSED_NOT_PLANNED') => [
  issue(2, [], { state }),
  issue(5, ['factory'], { body: 'Depends on: #2' }),
  issue(7),
];
const blockedComments = (calls) => calls.filter(([n, , , b]) => n === 'comment' && b.startsWith('Blocked on'));
const needsDecisionAdds = (calls) => calls.filter(([n, , , l]) => n === 'addLabel' && l === 'needs-decision');

const NOTICE_BODY = [
  'Blocked on o/r#2.',
  'o/r#2 is an issue closed as not planned, so it did not deliver the work this issue waits for.',
  [
    'Options:',
    '1. Go on without it: the next run takes it off the `Depends on:` line and continues.',
    '2. Wait for other work: name the issue or PR in the answer, and the next run puts it on the line instead.',
    '3. Drop this issue: the next run closes it as not planned.',
  ].join('\n'),
  'Answer in the factory dashboard, or comment `Answer: <option>` here and then remove `needs-decision`. When that label is not on the issue yet, a later run adds it, and you remove it then. You can also reopen the closed one or edit the `Depends on:` line yourself, then remove `needs-decision`. When the line also names open work, the next run starts once that work is done.',
  'Run run1.',
].join('\n\n');

function assertStageContract(ev) {
  assert.deepEqual(Object.keys(ev).sort(), ['id', 'issue_number', 'occurred_at', 'question', 'repo', 'stage', 'summary', 'waiting_reason']);
  assert.match(ev.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(ev.stage, 'waiting');
  assert.equal(ev.waiting_reason, 'question');
  assert.ok(ev.summary.length >= 1 && ev.summary.length <= 2000 && ev.summary.startsWith('Blocked on '));
  assert.deepEqual(Object.keys(ev.question).sort(), ['options', 'text']);
  assert.ok(ev.question.text.length > 0);
  assert.equal(ev.question.options.length, 3);
  assert.equal(new Set(ev.question.options).size, 3);
  for (const o of ev.question.options) assert.ok(o.length >= 1 && o.length <= 500);
  assert.ok(Number.isInteger(ev.issue_number) && !Number.isNaN(Date.parse(ev.occurred_at)));
}

test('claim: the full cycle for a dead dependency, ask, stay silent, answer, claim', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues() } });
  // tick 1: comment, one event, label last; another eligible issue is still claimed
  const out1 = await tick(f, 'run1');
  assert.equal(out1.status, 'claimed');
  assert.equal(out1.issue, 7);
  assert.deepEqual(out1.skipped, [{ repo: R, issue: 5, reason: `asked the owner: ${WHY(2, 'CLOSED_NOT_PLANNED')}` }]);
  const posted = blockedComments(f.calls);
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0].slice(1, 3), [R, 5]);
  assert.equal(posted[0][3], NOTICE_BODY);
  assert.equal(f.stageEvents.length, 1);
  const { id, ...rest } = f.stageEvents[0];
  assertStageContract(f.stageEvents[0]);
  assert.deepEqual(rest, {
    repo: R,
    issue_number: 5,
    stage: 'waiting',
    waiting_reason: 'question',
    summary: 'Blocked on o/r#2. o/r#2 is an issue closed as not planned, so it did not deliver the work this issue waits for.',
    question: {
      text: 'o/r#5 waits for work that was not delivered: o/r#2 is an issue closed as not planned. How should the factory go on?',
      options: [
        'Go on without it: the next run takes it off the `Depends on:` line and continues.',
        'Wait for other work: name the issue or PR in the answer, and the next run puts it on the line instead.',
        'Drop this issue: the next run closes it as not planned.',
      ],
    },
    occurred_at: ISO0,
  });
  const order = f.calls.map(([n, , i, x]) => (n === 'createLabel' && i.name === 'needs-decision' ? 'ensure' : n === 'comment' && i === 5 ? 'comment' : n === 'postStage' ? 'event' : n === 'addLabel' && i === 5 && x === 'needs-decision' ? 'label' : undefined)).filter(Boolean);
  assert.deepEqual(order, ['ensure', 'comment', 'event', 'label']);
  assert.equal(needsDecisionAdds(f.calls).length, 1);

  // tick 2: the label is on, nothing is sent, nothing is said
  const before = f.calls.length;
  const out2 = await tick(f, 'run2');
  assert.deepEqual(out2.status, 'none');
  assert.equal('skipped' in out2, false);
  assert.equal(f.calls.slice(before).filter(([n]) => ['comment', 'postStage', 'addLabel', 'createLabel'].includes(n)).length, 0);
  assert.equal(f.stageEvents.length, 1);

  // the owner answers in the dashboard: a comment, the label removed; the line is not edited
  f.answer(5);
  const out3 = await tick(f, 'run3');
  assert.equal(out3.status, 'claimed');
  assert.equal(out3.issue, 5);
  assert.equal(out3.action, 'plan');
  assert.equal('skipped' in out3, false);
  assert.equal(blockedComments(f.calls).length, 1);
  assert.equal(f.stageEvents.length, 1);
});

test('claim: a dependency closed as not planned or duplicate does not start the issue', async () => {
  for (const state of ['CLOSED_NOT_PLANNED', 'CLOSED_DUPLICATE', 'CLOSED_UNMERGED']) {
    const f = cycleFake({ issues: { [R]: [issue(2, [], { state }), issue(5, ['factory'], { body: 'Depends on: #2' })] } });
    const out = await tick(f, 'run1');
    assert.equal(out.status, 'none', state);
    assert.deepEqual(out.skipped, [{ repo: R, issue: 5, reason: `asked the owner: ${WHY(2, state)}` }]);
    assert.ok(!f.calls.some(([n, , , l]) => n === 'addLabel' && l === 'factory-running'));
    assert.equal(existsSync(join(f.stateDir, 'locks', lockName(R, 5))), false);
    assert.equal(blockedComments(f.calls).length, 1);
    assertStageContract(f.stageEvents[0]);
  }
});

test('claim: a dead ref behind an open ref is asked about, several refs read "them"', async () => {
  const f = cycleFake({ issues: { [R]: [
    issue(2, [], { state: 'CLOSED_UNMERGED' }),
    issue(3, [], { state: 'OPEN' }),
    issue(4, [], { state: 'CLOSED_DUPLICATE' }),
    issue(5, ['factory'], { body: 'Depends on: #3, #2, #4' }),
  ] } });
  const out = await tick(f, 'run1');
  assert.equal(out.status, 'none');
  assert.equal(out.skipped[0].reason, `asked the owner: ${WHY(2, 'CLOSED_UNMERGED')}; ${WHY(4, 'CLOSED_DUPLICATE')}`);
  const [[, , , body]] = blockedComments(f.calls);
  assert.ok(body.startsWith('Blocked on o/r#2, o/r#4.\n\no/r#2 is a PR closed without merging, so it did not deliver the work this issue waits for.\no/r#4 is an issue closed as a duplicate, so it did not deliver the work this issue waits for.\n\nOptions:\n1. Go on without them: the next run takes them off the `Depends on:` line and continues.'));
  assertStageContract(f.stageEvents[0]);
  assert.equal(f.stageEvents[0].summary.split('. ')[0], 'Blocked on o/r#2, o/r#4');
  assert.deepEqual(f.stageEvents[0].question.options, [
    'Go on without them: the next run takes them off the `Depends on:` line and continues.',
    'Wait for other work: name the issue or PR in the answer, and the next run puts it on the line instead.',
    'Drop this issue: the next run closes it as not planned.',
  ]);
});

test('claim: a failed event leaves the label off, the next tick sends it again without a second comment', async () => {
  let n = 0;
  const f = cycleFake({ issues: { [R]: deadIssues() }, stage: () => (++n === 1 ? 'failed: 500' : 'sent') });
  const out1 = await tick(f, 'run1');
  assert.equal(out1.status, 'claimed');
  assert.equal(out1.issue, 7);
  assert.deepEqual(out1.skipped, [{ repo: R, issue: 5, reason: `could not ask the owner (dashboard failed: 500): ${WHY(2, 'CLOSED_NOT_PLANNED')}` }]);
  assert.equal(blockedComments(f.calls).length, 1);
  assert.equal(needsDecisionAdds(f.calls).length, 0);
  const out2 = await tick(f, 'run2');
  assert.equal(out2.status, 'none');
  assert.deepEqual(out2.skipped, [{ repo: R, issue: 5, reason: `asked the owner: ${WHY(2, 'CLOSED_NOT_PLANNED')}` }]);
  assert.equal(blockedComments(f.calls).length, 1);
  assert.equal(f.stageEvents.length, 2);
  assert.equal(needsDecisionAdds(f.calls).length, 1);
  // each tick makes its own event id
  assert.notEqual(f.stageEvents[0].id, f.stageEvents[1].id);
  const out3 = await tick(f, 'run3');
  assert.equal('skipped' in out3, false);
  assert.equal(f.stageEvents.length, 2);
});

test('claim: a throwing event sender is folded into skipped, not thrown', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues() }, stage: new Error('socket hang up') });
  const out = await tick(f, 'run1');
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 7);
  assert.equal(out.skipped[0].reason, `could not ask the owner (socket hang up): ${WHY(2, 'CLOSED_NOT_PLANNED')}`);
  assert.equal(needsDecisionAdds(f.calls).length, 0);
});

test('claim: a failing comment for one issue does not stop another ask or the claim', async () => {
  const f = cycleFake({ issues: { [R]: [
    issue(2, [], { state: 'CLOSED_NOT_PLANNED' }),
    issue(5, ['factory'], { body: 'Depends on: #2' }),
    issue(6, ['factory'], { body: 'Depends on: #2' }),
    issue(7),
  ] } });
  f.flags.failFor.add(5);
  const out = await tick(f, 'run1');
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 7);
  assert.deepEqual(out.skipped, [
    { repo: R, issue: 5, reason: `could not ask the owner (comment boom): ${WHY(2, 'CLOSED_NOT_PLANNED')}` },
    { repo: R, issue: 6, reason: `asked the owner: ${WHY(2, 'CLOSED_NOT_PLANNED')}` },
  ]);
  assert.deepEqual(f.stageEvents.map((e) => e.issue_number), [6]);
  assert.deepEqual(needsDecisionAdds(f.calls).map((c) => c[2]), [6]);
  // the next tick, the comment works: 5 is asked as well
  f.flags.failFor.clear();
  const out2 = await tick(f, 'run2');
  assert.deepEqual(out2.skipped, [{ repo: R, issue: 5, reason: `asked the owner: ${WHY(2, 'CLOSED_NOT_PLANNED')}` }]);
  assert.deepEqual(f.stageEvents.map((e) => e.issue_number), [6, 5]);
});

test('claim: an unreadable timeline sends nothing and says nothing', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues() } });
  f.flags.timelineFor.add(5);
  const out = await tick(f, 'run1');
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 7);
  assert.equal('skipped' in out, false);
  assert.equal(blockedComments(f.calls).length, 0);
  assert.equal(f.stageEvents.length, 0);
  assert.equal(needsDecisionAdds(f.calls).length, 0);
  // and the issue is not started
  assert.ok(!f.calls.some(([n, , i, l]) => n === 'addLabel' && i === 5 && l === 'factory-running'));
  const list = cmdList(f.d, { repos: [R] });
  assert.deepEqual(list.skipped.filter((x) => x.issue === 5), [{ repo: R, issue: 5, reason: WHY(2, 'CLOSED_NOT_PLANNED') }]);
  // the timeline reads again later
  f.flags.timelineFor.clear();
  const out2 = await tick(f, 'run2');
  assert.equal(out2.skipped[0].reason.startsWith('asked the owner'), true);
});

test('claim: a notice forged by an outsider does not count', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues() } });
  f.push(R, 5, OWNER_NOTICE('o/r#2', { author_association: 'NONE' }));
  f.push(R, 5, labeledEv('needs-decision'));
  f.push(R, 5, unlabeledEv('needs-decision'));
  const out = await tick(f, 'run1');
  assert.equal(out.issue, 7);
  assert.equal(out.skipped[0].reason.startsWith('asked the owner'), true);
  assert.equal(blockedComments(f.calls).length, 1);
  assert.equal(f.stageEvents.length, 1);
});

test('claim: a second, different dead ref asks again after the first was answered', async () => {
  const f = cycleFake({ issues: { [R]: [
    issue(2, [], { state: 'CLOSED_NOT_PLANNED' }),
    issue(3, [], { state: 'CLOSED_DUPLICATE' }),
    issue(5, ['factory'], { body: 'Depends on: #2' }),
  ] } });
  await tick(f, 'run1');
  f.answer(5);
  // the answer is "go on", the line is still unedited; then another ref on the line dies
  f.d.gh.getIssue(R, 5).body = 'Depends on: #2, #3';
  const out = await tick(f, 'run2');
  assert.equal(out.status, 'none');
  assert.equal(out.skipped[0].reason, `asked the owner: ${WHY(2, 'CLOSED_NOT_PLANNED')}; ${WHY(3, 'CLOSED_DUPLICATE')}`);
  assert.equal(blockedComments(f.calls).length, 2);
  assert.ok(blockedComments(f.calls)[1][3].startsWith('Blocked on o/r#2, o/r#3.'));
  assert.equal(f.stageEvents.length, 2);
  // answered again: both refs are covered by the second notice
  f.answer(5);
  assert.equal((await tick(f, 'run3')).issue, 5);
});

test('claim: a ref that dies again after a run parked on it is asked about again', async () => {
  const f = cycleFake({ issues: { [R]: [issue(2, [], { state: 'CLOSED_NOT_PLANNED' }), issue(5, ['factory'], { body: 'Depends on: #2' })] } });
  const { gh } = f.d;
  await tick(f, 'run1');
  // option 2 names the same ref, which the owner reopened: the run parks on it and releases
  f.answer(5, 'Answer: 2\n\nWait for #2, I reopened it.');
  gh.getIssue(R, 2).state = 'OPEN';
  assert.equal((await tick(f, 'run2')).status, 'none');
  gh.getIssue(R, 2).state = 'CLOSED_NOT_PLANNED';
  assert.equal((await tick(f, 'run3')).issue, 5);
  gh.comment(R, 5, 'Parked on #2.\n\nThe issue waits for it.\n\nRun run3.');
  assert.equal((await cmdRelease(f.d, { repo: R, issue: 5, runId: 'run3' })).status, 'released');
  // the ref is dead and the answer is used up: a new question, no claim
  const again = await tick(f, 'run4');
  assert.deepEqual(again, { status: 'none', stale: [], skipped: [{ repo: R, issue: 5, reason: `asked the owner: ${WHY(2, 'CLOSED_NOT_PLANNED')}` }] });
  assert.equal(blockedComments(f.calls).length, 2);
  assert.equal(f.stageEvents.length, 2);
  assert.equal(needsDecisionAdds(f.calls).length, 2);
  // the new answer returns the issue
  f.answer(5);
  const out = await tick(f, 'run5');
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 5);
  assert.equal(blockedComments(f.calls).length, 2);
});

test('claim: the owner edits the Depends on line and removes the label, the issue just resumes', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues() } });
  await tick(f, 'run1');
  f.d.gh.getIssue(R, 5).body = 'Depends on: none';
  f.d.gh.removeLabel(R, 5, 'needs-decision');
  const out = await tick(f, 'run2');
  assert.equal(out.status, 'claimed');
  assert.equal(out.issue, 5);
  assert.equal('skipped' in out, false);
  assert.equal(blockedComments(f.calls).length, 1);
  assert.equal(f.stageEvents.length, 1);
});

test('claim: the owner reopens the dead dependency, the issue waits as for any open one', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues() } });
  await tick(f, 'run1');
  f.d.gh.getIssue(R, 2).state = 'OPEN';
  f.d.gh.removeLabel(R, 5, 'needs-decision');
  const out = await tick(f, 'run2');
  assert.equal(out.status, 'none');
  assert.equal('skipped' in out, false);
  assert.equal(f.stageEvents.length, 1);
});

test('list, claim --dry-run and claim --only write and send nothing for a dead dependency', async () => {
  const quiet = (f, labels = true) => {
    assert.equal(blockedComments(f.calls).length, 0);
    assert.equal(f.stageEvents.length, 0);
    assert.equal(needsDecisionAdds(f.calls).length, 0);
    if (labels) assert.equal(f.calls.filter(([n]) => n === 'createLabel').length, 0);
  };
  const f1 = cycleFake({ issues: { [R]: deadIssues() } });
  const list = cmdList(f1.d, { repos: [R] });
  assert.deepEqual(list.skipped, [{ repo: R, issue: 5, reason: WHY(2, 'CLOSED_NOT_PLANNED') }]);
  assert.equal('ask' in list.skipped[0], false);
  quiet(f1);
  const f2 = cycleFake({ issues: { [R]: deadIssues() } });
  const dry = await tick(f2, 'run1', { dryRun: true });
  assert.equal(dry.issue, 7);
  assert.equal('skipped' in dry, false);
  quiet(f2, false);
  const f3 = cycleFake({ issues: { [R]: deadIssues() } });
  const only = await tick(f3, 'run1', { only: { repo: R, issue: 5 } });
  assert.deepEqual(only, { status: 'none', reason: WHY(2, 'CLOSED_NOT_PLANNED'), stale: [] });
  quiet(f3);
});

test('list and claim --only take an answered issue', async () => {
  const f = cycleFake({ issues: { [R]: deadIssues('CLOSED_DUPLICATE') } });
  f.push(R, 5, OWNER_NOTICE());
  for (const ev of answerEvs) f.push(R, 5, ev);
  assert.deepEqual(cmdList(f.d, { repos: [R] }).candidates.map((c) => c.issue), [5, 7]);
  const only = await tick(f, 'run1', { only: { repo: R, issue: 5 } });
  assert.equal(only.status, 'claimed');
  assert.equal(only.issue, 5);
  assert.equal(f.stageEvents.length, 0);
});

test('sender posts a stage event to /api/stage-events with the same headers and success codes', async () => {
  for (const status of [201, 200]) {
    const reqs = [];
    const dash = makeDashboard({
      env: { FACTORY_INGEST_TOKEN: 'secret', FACTORY_DASHBOARD_URL: 'https://dash.example/' },
      fetchImpl: async (url, init) => (reqs.push([url, init]), res(status)),
    });
    const ev = { id: randomUUID(), repo: R, issue_number: 5, stage: 'waiting' };
    assert.equal(await dash.postStage(ev), 'sent');
    const [[url, init]] = reqs;
    assert.equal(url, 'https://dash.example/api/stage-events');
    assert.equal(init.method, 'POST');
    assert.deepEqual(init.headers, { Authorization: 'Bearer secret', 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(init.body), ev);
    assert.ok(init.signal instanceof AbortSignal);
  }
});

test('sender retries a stage event on 500 with the same body and id, never on 400', async () => {
  const ev = { id: randomUUID(), repo: R, issue_number: 5, stage: 'waiting' };
  const bodies = [];
  const waits = [];
  const seq = [res(500), res(503), res(201)];
  const dash = makeDashboard({
    env: { FACTORY_INGEST_TOKEN: 's' },
    fetchImpl: async (url, init) => (bodies.push(init.body), seq.shift()),
    sleep: async (ms) => void waits.push(ms),
  });
  assert.equal(await dash.postStage(ev), 'sent');
  assert.equal(bodies.length, 3);
  assert.deepEqual(waits, [500, 1000]);
  assert.deepEqual(new Set(bodies).size, 1);
  assert.equal(JSON.parse(bodies[0]).id, ev.id);
  let calls = 0;
  const bad = makeDashboard({ env: { FACTORY_INGEST_TOKEN: 's' }, fetchImpl: async () => (calls++, res(400)), sleep: async () => { throw new Error('slept'); } });
  const [r, lines] = await captureStderr(() => bad.postStage(ev));
  assert.equal(r, 'failed: 400');
  assert.equal(calls, 1);
  assert.deepEqual(lines, [`pick-up: dashboard stage event for ${R}#5 failed: 400`]);
  const noToken = makeDashboard({ env: {}, runSecurity: () => { throw new Error('nope'); }, fetchImpl: async () => res(201) });
  assert.equal(await captureStderr(() => noToken.postStage(ev)).then(([x]) => x), 'skipped: no token');
});
