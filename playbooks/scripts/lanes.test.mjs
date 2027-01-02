import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildLanes, laneForRepo, liveLaneLock, lockRegex, readProjectsConfig } from './lanes.mjs';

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

const T0 = Date.parse('2026-01-01T12:00:00Z');
const H = 3600 * 1000;
const CODY = '/home/me/Code/GitHub/Codyssey';
const dep = (stateDir, claudeProjects = join(stateDir, 'no-projects')) => ({ stateDir, now: () => T0, claudeProjects });
const projects = { 'acme/tally': { checkout: '/p/tally', brain: '/p/tally-docs', brain_repo: 'acme/tally-docs' } };

function lock(stateDir, name, claimedAt, raw) {
  const dir = join(stateDir, 'locks', name);
  mkdirSync(dir, { recursive: true });
  const body = raw !== undefined ? raw : JSON.stringify({ run_id: 'r', claimed_at: claimedAt });
  if (body !== null) writeFileSync(join(dir, 'claim.json'), body);
  return dir;
}

test('buildLanes: backend, frontend, tools share the skills run folder, projects use their checkout', () => {
  const lanes = buildLanes({ codyssey: CODY, projects });
  assert.deepEqual(lanes.map((l) => l.name), ['backend', 'frontend', 'tools', 'projects']);
  assert.deepEqual(lanes[0].repos, [{ repo: 'codysseydev/codyssey', checkout: `${CODY}/codyssey`, runFolder: `${CODY}/codyssey` }]);
  assert.equal(lanes[1].repos[0].runFolder, `${CODY}/codyssey-frontend`);
  assert.deepEqual(lanes[2].repos.map((r) => r.repo), ['codysseydev/codyssey-skills', 'codysseydev/codyssey-cli', 'codysseydev/symfony-template', 'codysseydev/laravel-template', 'codysseydev/node-template', 'codysseydev/nestjs-template']);
  assert.deepEqual(lanes[2].repos.map((r) => r.checkout), ['codyssey-skills', 'codyssey-cli', 'symfony-template', 'laravel-template', 'node-template', 'nestjs-template'].map((n) => `${CODY}/${n}`));
  assert.ok(lanes[2].repos.every((r) => r.runFolder === `${CODY}/codyssey-skills`));
  assert.deepEqual(lanes[3].repos, [{ repo: 'acme/tally', checkout: '/p/tally', runFolder: '/p/tally', brain: '/p/tally-docs', brainRepo: 'acme/tally-docs' }]);
  assert.deepEqual(buildLanes({ codyssey: CODY })[3].repos, []);
});

test('laneForRepo maps each repo to its lane and an unknown repo to undefined', () => {
  const lanes = buildLanes({ codyssey: CODY, projects });
  assert.equal(laneForRepo(lanes, 'codysseydev/codyssey').lane.name, 'backend');
  assert.equal(laneForRepo(lanes, 'codysseydev/codyssey-frontend').lane.name, 'frontend');
  assert.equal(laneForRepo(lanes, 'codysseydev/symfony-template').lane.name, 'tools');
  assert.equal(laneForRepo(lanes, 'codysseydev/laravel-template').lane.name, 'tools');
  assert.equal(laneForRepo(lanes, 'codysseydev/node-template').lane.name, 'tools');
  assert.equal(laneForRepo(lanes, 'codysseydev/nestjs-template').lane.name, 'tools');
  assert.equal(laneForRepo(lanes, 'acme/tally').lane.name, 'projects');
  assert.equal(laneForRepo(lanes, 'acme/other'), undefined);
});

test('lockRegex anchors the name, takes digits only and escapes regex characters', () => {
  const re = lockRegex('codysseydev/codyssey');
  assert.ok(re.test('codysseydev-codyssey-12'));
  assert.ok(!re.test('codysseydev-codyssey-frontend-12'));
  assert.ok(!re.test('codysseydev-codyssey-12x'));
  const dotted = lockRegex('a.b/c+d');
  assert.ok(dotted.test('a.b-c+d-3'));
  assert.ok(!dotted.test('aXb-ccd-3'));
});

test('liveLaneLock: a fresh lock of the lane is live, others are not', () => {
  const stateDir = makeTmp('lanes-');
  const lanes = buildLanes({ codyssey: CODY, projects });
  const ctx = dep(stateDir);
  assert.equal(liveLaneLock(lanes[0], ctx), undefined, 'no locks dir');
  lock(stateDir, 'codysseydev-codyssey-frontend-4', new Date(T0 - H).toISOString());
  assert.equal(liveLaneLock(lanes[0], ctx), undefined, 'frontend lock is not a backend lock');
  assert.equal(liveLaneLock(lanes[1], ctx).name, 'codysseydev-codyssey-frontend-4');
  lock(stateDir, 'codysseydev-codyssey-cli-2', new Date(T0 - 3 * H).toISOString());
  assert.deepEqual(liveLaneLock(lanes[2], ctx), { name: 'codysseydev-codyssey-cli-2', state: 'running', claimed_at: new Date(T0 - 3 * H).toISOString() });
});

test('liveLaneLock: older than 4 hours is stale, exactly 4 hours is live, unreadable is live until its folder is 4 hours old', () => {
  const stateDir = makeTmp('lanes-');
  const lanes = buildLanes({ codyssey: CODY, projects });
  const ctx = dep(stateDir);
  lock(stateDir, 'codysseydev-codyssey-1', new Date(T0 - 4 * H - 1000).toISOString());
  assert.equal(liveLaneLock(lanes[0], ctx), undefined);
  lock(stateDir, 'codysseydev-codyssey-2', new Date(T0 - 4 * H).toISOString());
  assert.equal(liveLaneLock(lanes[0], ctx).name, 'codysseydev-codyssey-2');
  const stateDir2 = makeTmp('lanes-');
  const dir = lock(stateDir2, 'codysseydev-codyssey-3', null, null);
  utimesSync(dir, new Date(T0 - 1000), new Date(T0 - 1000));
  assert.equal(liveLaneLock(lanes[0], dep(stateDir2)).name, 'codysseydev-codyssey-3');
  utimesSync(dir, new Date(T0 - 5 * H), new Date(T0 - 5 * H));
  assert.equal(liveLaneLock(lanes[0], dep(stateDir2)), undefined);
});

test('liveLaneLock: the projects lane watches every config repo', () => {
  const stateDir = makeTmp('lanes-');
  const two = { ...projects, 'acme/ledger': { checkout: '/p/l', brain: '/p/ld', brain_repo: 'acme/ld' } };
  const lanes = buildLanes({ codyssey: CODY, projects: two });
  lock(stateDir, 'acme-ledger-9', new Date(T0).toISOString());
  assert.equal(liveLaneLock(lanes[3], dep(stateDir)).name, 'acme-ledger-9');
});

test('readProjectsConfig: missing file is no repos and no warning', () => {
  const stateDir = makeTmp('lanes-');
  assert.deepEqual(readProjectsConfig(stateDir), { repos: {}, warnings: [] });
});

test('readProjectsConfig: a file that does not parse warns and gives no repos', () => {
  const stateDir = makeTmp('lanes-');
  writeFileSync(join(stateDir, 'projects-lane.json'), '{ not json');
  const out = readProjectsConfig(stateDir);
  assert.deepEqual(out.repos, {});
  assert.match(out.warnings[0], /does not parse/);
  writeFileSync(join(stateDir, 'projects-lane.json'), '[]');
  assert.match(readProjectsConfig(stateDir).warnings[0], /no repos object/);
});

test('readProjectsConfig: reads repos and drops incomplete entries with a warning', () => {
  const stateDir = makeTmp('lanes-');
  writeFileSync(join(stateDir, 'projects-lane.json'), JSON.stringify({
    repos: { 'acme/tally': projects['acme/tally'], 'acme/bad': { checkout: 'relative' }, 'nope': projects['acme/tally'] },
  }));
  const out = readProjectsConfig(stateDir);
  assert.deepEqual(Object.keys(out.repos), ['acme/tally']);
  assert.equal(out.warnings.length, 2);
});

// A run that stopped at the usage limit: its transcript ends in a usage_limit_reached assistant record.
function limitTranscript(projectsDir, runId, claimedAt, resetsAtMs) {
  const dir = join(projectsDir, 'proj');
  mkdirSync(dir, { recursive: true });
  const rec = (o) => JSON.stringify(o);
  writeFileSync(join(dir, 's.jsonl'), [
    rec({ type: 'user', timestamp: new Date(Date.parse(claimedAt) - 1000).toISOString(), message: { content: `RUN_ID ${runId}` } }),
    rec({ type: 'assistant', apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: resetsAtMs / 1000, rateLimitType: 'weekly' } } }),
  ].join('\n'));
}

test('liveLaneLock: a paused lock older than 4 hours blocks the lane, a resumable one and a limit-stale one do not', () => {
  const lanes = buildLanes({ codyssey: CODY, projects });
  const claimedAt = new Date(T0 - 30 * H).toISOString();
  const mk = (resetsAtMs) => {
    const stateDir = makeTmp('lanes-');
    const projectsDir = join(stateDir, 'cp');
    lock(stateDir, 'codysseydev-codyssey-7', claimedAt, JSON.stringify({ run_id: 'r7', claimed_at: claimedAt }));
    limitTranscript(projectsDir, 'r7', claimedAt, resetsAtMs);
    return dep(stateDir, projectsDir);
  };
  const paused = liveLaneLock(lanes[0], mk(T0 + 2 * H));
  assert.equal(paused.state, 'paused');
  assert.equal(paused.paused_until, new Date(T0 + 2 * H).toISOString());
  assert.equal(liveLaneLock(lanes[0], mk(T0 - 10 * 60 * 1000)), undefined, 'resumable');
  assert.equal(liveLaneLock(lanes[0], mk(T0 - 5 * H)), undefined, 'stale 4 hours after the reset');
});

test('liveLaneLock: a hand_started lock is running even when its transcript ends at the limit', () => {
  const lanes = buildLanes({ codyssey: CODY, projects });
  const stateDir = makeTmp('lanes-');
  const claimedAt = new Date(T0 - H).toISOString();
  lock(stateDir, 'codysseydev-codyssey-7', claimedAt, JSON.stringify({ run_id: 'r7', claimed_at: claimedAt, hand_started: true }));
  limitTranscript(join(stateDir, 'cp'), 'r7', claimedAt, T0 - 10 * 60 * 1000);
  assert.equal(liveLaneLock(lanes[0], dep(stateDir, join(stateDir, 'cp'))).state, 'running');
});
