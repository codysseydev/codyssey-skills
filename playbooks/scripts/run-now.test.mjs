import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockName, UsageError, classifyLock, inspectLock } from './pick-up.mjs';
import { findLimitStop } from './usage-limit.mjs';
import { encodeCwd } from './startup-load.mjs';
import {
  AGENT_LABEL, agentPlan, buildPlist, checkOwner, claudeArgs, dropComment, fillTemplate, installAgent, latestRunNowEvent,
  makeRunNowGh, ensureLaneLabels, parseArgs, runWrapper, summarizeInstall, tick, uninstallAgent,
} from './run-now.mjs';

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
const OWNER = 42;
const BACK = 'codysseydev/codyssey';
const FRONT = 'codysseydev/codyssey-frontend';
const SKILLS = 'codysseydev/codyssey-skills';
const CLI = 'codysseydev/codyssey-cli';
const TEMPLATE = readFileSync(new URL('../templates/run-now.md', import.meta.url), 'utf8');

const issue = (number, labels = ['factory', 'run-now'], extra = {}) => ({
  number, title: `t${number}`, state: 'OPEN', labels: labels.map((name) => ({ name })), body: '',
  author: { login: 'owner' }, authorAssociation: 'OWNER', ...extra,
});
const byOwner = (id = OWNER) => [{ event: 'labeled', label: { name: 'run-now' }, actor: { id, login: 'someone' } }];
const claimLock = (stateDir, repo, n, claimedAt = new Date(T0 - H).toISOString(), extra = {}) => {
  const dir = join(stateDir, 'locks', lockName(repo, n));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo, issue: n, run_id: 'other', claimed_at: claimedAt, ...extra }));
};
const limitTranscript = (dir, runId, claimedAt, resetsAtMs) => {
  mkdirSync(join(dir, 'p'), { recursive: true });
  writeFileSync(join(dir, 'p', 's.jsonl'), [
    JSON.stringify({ type: 'user', timestamp: new Date(Date.parse(claimedAt) - 1000).toISOString(), message: { content: `RUN_ID ${runId}` } }),
    JSON.stringify({ type: 'assistant', apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: resetsAtMs / 1000, rateLimitType: 'weekly' } } }),
  ].join('\n'));
};

function fake({ issues = {}, timelines = {}, ownerId = OWNER, projects, install = { exit: 0, stdout: '{"status":"installed","changed":["a","b"],"skipped":[]}', stderr: '' }, spawnThrows = false } = {}) {
  const home = makeTmp('runnow-home-');
  const stateDir = join(home, '.factory');
  mkdirSync(stateDir, { recursive: true });
  const codyssey = join(home, 'Code', 'GitHub', 'Codyssey');
  for (const n of ['codyssey', 'codyssey-frontend', 'codyssey-skills']) mkdirSync(join(codyssey, n), { recursive: true });
  if (projects !== undefined) writeFileSync(join(stateDir, 'projects-lane.json'), typeof projects === 'string' ? projects : JSON.stringify(projects));
  const calls = [];
  const rec = (name, fn) => (...a) => (calls.push([name, ...a]), fn(...a));
  const all = (repo) => issues[repo] ?? [];
  const find = (repo, n) => all(repo).find((i) => i.number === n);
  const gh = {
    listRunNow: rec('listRunNow', (repo) => all(repo).filter((i) => i.state === 'OPEN' && i.labels.some((l) => l.name === 'run-now'))),
    ownerId: rec('ownerId', () => ownerId),
    timeline: rec('timeline', (repo, n) => timelines[`${repo}#${n}`] ?? byOwner()),
    getIssue: rec('getIssue', (repo, n) => find(repo, n)),
    issueState: rec('issueState', (repo, n) => find(repo, n)?.state),
    listLabels: rec('listLabels', () => []),
    createLabel: rec('createLabel', () => {}),
    addLabel: rec('addLabel', (repo, n, name) => find(repo, n)?.labels.push({ name })),
    removeLabel: rec('removeLabel', (repo, n, name) => {
      const i = find(repo, n);
      if (i) i.labels = i.labels.filter((l) => l.name !== name);
    }),
    comment: rec('comment', () => {}),
  };
  let seq = 0;
  const d = {
    stateDir, home, codyssey, gh, claudeProjects: join(home, 'claude-projects'), env: {}, now: () => T0, scriptsDir: '/inst/scripts', claude: '/bin/claude',
    dashboard: { post: async () => 'sent' },
    uuid: () => `run-${++seq}`,
    runInstall: rec('install', () => install),
    startWrapper: rec('startWrapper', () => {
      if (spawnThrows) throw new Error('spawn failed');
      return 1000 + seq;
    }),
    readTemplate: () => TEMPLATE,
    runClaude: rec('runClaude', async () => ({ code: 0, signal: null })),
    runReap: rec('reap', () => ({ reaped: [] })),
  };
  const writes = () => calls.filter(([n]) => ['addLabel', 'removeLabel', 'comment', 'createLabel'].includes(n));
  const log = () => (existsSync(join(stateDir, 'run-now', 'dispatch.log'))
    ? readFileSync(join(stateDir, 'run-now', 'dispatch.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : []);
  return { d, calls, stateDir, home, writes, log, issues };
}
const names = (calls) => calls.map(([n]) => n);

// ---------- pure logic ----------

test('latestRunNowEvent takes the last run-now labeled event only', () => {
  const ev = [
    { event: 'labeled', label: { name: 'run-now' }, actor: { id: 1 } },
    { event: 'labeled', label: { name: 'factory' }, actor: { id: 3 } },
    { event: 'unlabeled', label: { name: 'run-now' }, actor: { id: 4 } },
    { event: 'labeled', label: { name: 'run-now' }, actor: { id: 2 } },
    { event: 'commented' },
  ];
  assert.equal(latestRunNowEvent(ev).actor.id, 2);
  assert.equal(latestRunNowEvent([]), undefined);
});

test('checkOwner needs the latest event to carry the owner numeric id', () => {
  assert.deepEqual(checkOwner(byOwner(42), 42), { ok: true });
  assert.equal(checkOwner(byOwner(7), 42).ok, false);
  assert.equal(checkOwner(byOwner('42'), 42).ok, false, 'a string id is not the numeric id');
  assert.match(checkOwner([], 42).reason, /no run-now label event/);
  assert.equal(checkOwner([...byOwner(42), ...byOwner(7)], 42).ok, false, 'the owner label was replaced by someone else');
  assert.equal(checkOwner([{ event: 'labeled', label: { name: 'run-now' } }], 42).ok, false, 'no actor');
});

test('fillTemplate fills once, keeps projects blocks only for the projects lane and rejects an unfilled placeholder', () => {
  const t = 'a {{x}} b\n<!-- projects-lane:start -->\nP {{brain}}\n<!-- projects-lane:end -->\nc {{x}}\n';
  assert.equal(fillTemplate(t, { x: '1', brain: '/b' }, { projects: true }), 'a 1 b\nP /b\nc 1\n');
  assert.equal(fillTemplate(t, { x: '1' }, { projects: false }), 'a 1 b\nc 1\n');
  assert.throws(() => fillTemplate(t, { x: '1' }, { projects: true }), /unfilled placeholder: brain/);
  assert.throws(() => fillTemplate('{{missing}}', { x: '1' }, { projects: false }), /unfilled placeholder: missing/);
  assert.equal(fillTemplate('{{x}}', { x: '{{y}}' }, { projects: false }), '{{y}}', 'values are not scanned again');
});

test('the shipped template fills for a backend and a projects run and holds no em dash', () => {
  const values = { repo: 'o/r', issue: 3, run_id: 'rid', action: 'plan', attempt: 1, lane: 'backend', checkout: '/c', stale_entries: 'none', brain: '/brain', brain_repo: 'o/docs' };
  const backend = fillTemplate(TEMPLATE, values, { projects: false });
  assert.match(backend, /RUN_ID: rid/);
  assert.match(backend, /release --repo o\/r --issue 3 --run-id rid/);
  assert.ok(!backend.includes('{{') && !backend.includes('brain'));
  const projects = fillTemplate(TEMPLATE, { ...values, lane: 'projects' }, { projects: true });
  assert.match(projects, /\/brain\/Architecture\/event-model-generator\/wb_state\.json/);
  assert.match(projects, /Artifact and ArtifactData/);
  assert.ok(!TEMPLATE.includes(String.fromCharCode(0x2014)));
});

test('summarizeInstall maps exit 0, 3 and others', () => {
  assert.deepEqual(summarizeInstall({ exit: 0, stdout: '{"changed":["a","b"],"skipped":[]}' }), { exit: 0, result: 'installed', changed: 2 });
  assert.deepEqual(summarizeInstall({ exit: 0, stdout: '{"changed":[],"skipped":["x"]}' }), { exit: 0, result: 'installed', changed: 0, skipped: ['x'] });
  assert.deepEqual(summarizeInstall({ exit: 3, stdout: '{}', stderr: '\ninstall refused: live\nmore' }), { exit: 3, result: 'refused', stderr: 'install refused: live' });
  assert.equal(summarizeInstall({ exit: 1, stdout: 'garbage', stderr: 'boom' }).result, 'failed');
});

test('claudeArgs carries the fixed flags and no --bare', () => {
  const a = claudeArgs('P');
  assert.deepEqual(a.slice(0, 2), ['-p', 'P']);
  assert.ok(!a.includes('--bare'));
  assert.deepEqual(a.slice(2), ['--permission-mode', 'auto', '--permission-prompts', 'none', '--model', 'claude-opus-5-5', '--effort', 'high', '--output-format', 'stream-json', '--verbose']);
});

test('parseArgs: subcommands, flags and usage errors', () => {
  assert.deepEqual(parseArgs(['tick']), { cmd: 'tick', dryRun: false });
  assert.equal(parseArgs(['tick', '--dry-run']).dryRun, true);
  assert.deepEqual(
    parseArgs(['run', '--repo', 'o/r', '--issue', '5', '--run-id', 'x', '--action', 'plan', '--attempt', '2']),
    { cmd: 'run', dryRun: false, repo: 'o/r', issue: 5, runId: 'x', action: 'plan', attempt: 2 },
  );
  assert.equal(parseArgs(['install-agent', '--interval', '120', '--dry-run']).interval, 120);
  for (const bad of [[], ['nope'], ['run'], ['run', '--repo', 'bad', '--issue', '1'], ['tick', '--x'], ['install-agent', '--interval', '0'],
    ['run', '--repo', 'o/r', '--issue', '1', '--run-id', 'x', '--action', 'zap', '--attempt', '1'], ['run', '--dry-run']]) {
    assert.throws(() => parseArgs(bad), UsageError, bad.join(' '));
  }
});

test('buildPlist writes the label, program arguments, interval, env and log paths', () => {
  const plist = buildPlist({
    node: '/n/bin/node', script: '/h/.agents/playbooks/scripts/run-now.mjs', interval: 300,
    env: [['PATH', '/n/bin:/usr/bin'], ['HOME', '/h'], ['X', 'a&b<c']], logPath: '/h/.factory/run-now/launchd.log',
  });
  assert.match(plist, /<key>Label<\/key>\s*<string>dev\.codyssey\.factory-run-now<\/string>/);
  assert.match(plist, /<array>\s*<string>\/n\/bin\/node<\/string>\s*<string>\/h\/\.agents\/playbooks\/scripts\/run-now\.mjs<\/string>\s*<string>tick<\/string>\s*<\/array>/);
  assert.match(plist, /<key>StartInterval<\/key>\s*<integer>300<\/integer>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<false\/>/);
  assert.match(plist, /<key>AbandonProcessGroup<\/key>\s*<true\/>/);
  assert.match(plist, /<key>PATH<\/key>\s*<string>\/n\/bin:\/usr\/bin<\/string>/);
  assert.match(plist, /<key>X<\/key>\s*<string>a&amp;b&lt;c<\/string>/);
  assert.match(plist, /<key>StandardOutPath<\/key>\s*<string>\/h\/\.factory\/run-now\/launchd\.log<\/string>\s*<key>StandardErrorPath<\/key>\s*<string>\/h\/\.factory\/run-now\/launchd\.log<\/string>/);
});

test('agentPlan: PATH holds the binary dirs once plus the system dirs, and the launchctl commands', () => {
  const plan = agentPlan({
    home: '/h', uid: 501, agentsDir: '/h/.agents', stateDir: '/h/.factory',
    bins: { node: '/n/bin/node', claude: '/h/.local/bin/claude', gh: '/opt/homebrew/bin/gh', git: '/usr/bin/git' },
  });
  assert.equal(plan.plistPath, `/h/Library/LaunchAgents/${AGENT_LABEL}.plist`);
  assert.match(plan.plist, /<string>\/n\/bin:\/opt\/homebrew\/bin:\/h\/\.local\/bin:\/usr\/bin:\/bin:\/usr\/sbin:\/sbin<\/string>/);
  assert.match(plan.plist, /<key>FACTORY_RUN_NOW_CLAUDE<\/key>\s*<string>\/h\/\.local\/bin\/claude<\/string>/);
  assert.match(plan.plist, /<string>\/h\/\.agents\/playbooks\/scripts\/run-now\.mjs<\/string>/);
  assert.deepEqual(plan.commands, [
    ['launchctl', 'bootout', `gui/501/${AGENT_LABEL}`],
    ['launchctl', 'bootstrap', 'gui/501', plan.plistPath],
  ]);
});

test('agentPlan copies the host env, dedupes PATH keeping order, skips unset vars and adds missing dirs', () => {
  const plan = agentPlan({
    home: '/h', uid: 501, agentsDir: '/h/.agents', stateDir: '/h/.factory',
    bins: { node: '/n/bin/node', claude: '/h/.local/bin/claude', gh: '/opt/homebrew/bin/gh', git: '/usr/bin/git' },
    hostEnv: { PATH: '/opt/homebrew/bin:/Applications/OrbStack/bin:/opt/homebrew/bin:/usr/bin', SHELL: '/bin/zsh', USER: 'me', LANG: 'en_US.UTF-8' },
    extraEnv: [['FACTORY_HOME', '/f']],
  });
  assert.deepEqual(plan.env, [
    ['PATH', '/opt/homebrew/bin:/Applications/OrbStack/bin:/usr/bin:/n/bin:/h/.local/bin:/bin:/usr/sbin:/sbin'],
    ['SHELL', '/bin/zsh'], ['USER', 'me'], ['LANG', 'en_US.UTF-8'],
    ['HOME', '/h'], ['FACTORY_RUN_NOW_CLAUDE', '/h/.local/bin/claude'], ['FACTORY_HOME', '/f'],
  ]);
  assert.match(plan.plist, /<key>SHELL<\/key>\s*<string>\/bin\/zsh<\/string>/);
  assert.ok(!plan.plist.includes('LOGNAME') && !plan.plist.includes('TMPDIR'));
});

test('installAgent --dry-run prints the plist and commands and writes and runs nothing', () => {
  const { d, home } = fake();
  const execs = [];
  Object.assign(d, {
    agentsDir: join(home, '.agents'), realpath: (p) => p, which: (n) => `/bin/${n}`, uid: () => 501, exec: (...a) => execs.push(a),
  });
  const out = installAgent(d, { dryRun: true });
  assert.equal(out.dry_run, true);
  assert.match(out.plist, /<string>tick<\/string>/);
  assert.equal(out.commands.length, 2);
  assert.ok(out.env.includes(`HOME=${home}`) && out.env.some((l) => l.startsWith('PATH=')));
  assert.equal(execs.length, 0);
  assert.ok(!existsSync(join(home, 'Library')));
  assert.equal(uninstallAgent(d, { dryRun: true }).commands.length, 1);
  assert.equal(execs.length, 0);
});

test('installAgent writes the plist, ignores a failing bootout and runs bootstrap', () => {
  const { d, home } = fake();
  const execs = [];
  Object.assign(d, {
    agentsDir: join(home, '.agents'), realpath: (p) => p, which: (n) => `/bin/${n}`, uid: () => 501,
    exec: (...a) => { execs.push(a); if (a[1][0] === 'bootout') throw new Error('not loaded'); },
  });
  const res = installAgent(d, {});
  assert.equal(res.labels.repos.length, 8, 'install-agent ensures labels after loading');
  assert.ok(existsSync(join(home, 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`)));
  assert.deepEqual(execs.map((e) => e[1][0]), ['bootout', 'bootstrap']);
  uninstallAgent(d, {});
  assert.ok(!existsSync(join(home, 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`)));
});

test('makeRunNowGh lists run-now issues through the REST issues API without PRs, and reads the owner id', () => {
  const calls = [];
  const raw = [[
    { number: 1, title: 'a', state: 'open', labels: [{ name: 'factory' }, { name: 'run-now' }], body: null, user: { login: 'o' }, author_association: 'OWNER' },
    { number: 2, title: 'pr', state: 'open', labels: [], pull_request: {} },
  ]];
  const gh = makeRunNowGh((args) => { calls.push(args); return args[1] === 'user' ? '{"id":42}' : JSON.stringify(raw); });
  const rows = gh.listRunNow('o/r');
  assert.deepEqual(calls[0], ['api', '--paginate', '--slurp', 'repos/o/r/issues?labels=factory,run-now&state=open&per_page=100']);
  assert.deepEqual(rows.map((r) => [r.number, r.state, r.authorAssociation]), [[1, 'OPEN', 'OWNER']]);
  assert.equal(gh.ownerId(), 42);
  assert.throws(() => makeRunNowGh(() => '{"login":"x"}').ownerId(), /numeric id/);
});

// ---------- tick ----------

test('tick with no run-now issue makes no write, no owner lookup, no install, no log line', async () => {
  const f = fake({ issues: { [BACK]: [issue(1, ['factory'])] } });
  const out = await tick(f.d);
  assert.equal(out.status, 'idle');
  assert.equal(f.writes().length, 0);
  assert.ok(!names(f.calls).includes('ownerId'));
  assert.ok(!names(f.calls).includes('install'));
  assert.ok(!names(f.calls).includes('startWrapper'));
  assert.deepEqual(f.log(), []);
});

test('tick drops a run-now label that a non-owner added: label removed, one comment, no claim', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] }, timelines: { [`${BACK}#1`]: byOwner(7) } });
  const out = await tick(f.d);
  assert.equal(out.results[0].outcome, 'dropped');
  assert.deepEqual(f.calls.filter(([n]) => n === 'removeLabel'), [['removeLabel', BACK, 1, 'run-now']]);
  const comments = f.calls.filter(([n]) => n === 'comment');
  assert.equal(comments.length, 1);
  assert.match(comments[0][3], /^Run now dropped: the run-now label was not added by the owner/);
  assert.equal(names(f.calls).filter((n) => n === 'ownerId').length, 1);
  assert.ok(!names(f.calls).includes('install'));
  assert.equal(f.log().length, 1);
});

test('tick drops an issue with no run-now event on its timeline', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] }, timelines: { [`${BACK}#1`]: [] } });
  const out = await tick(f.d);
  assert.match(out.results[0].reason, /no run-now label event/);
});

test('tick reads the owner id once for several issues, and stops with an error when it cannot', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)], [FRONT]: [issue(2)] } });
  await tick(f.d);
  assert.equal(names(f.calls).filter((n) => n === 'ownerId').length, 1);
  const g = fake({ issues: { [BACK]: [issue(1)] } });
  g.d.gh.ownerId = () => { throw new Error('gh down'); };
  const out = await tick(g.d);
  assert.equal(out.status, 'error');
  assert.equal(g.writes().length, 0);
  assert.equal(g.log()[0].results[0].step, 'owner lookup');
});

test('tick leaves an issue alone when its timeline cannot be read', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  f.d.gh.timeline = () => { throw new Error('timeline down'); };
  const out = await tick(f.d);
  assert.equal(out.results[0].step, 'timeline');
  assert.equal(f.writes().length, 0);
});

test('tick drops an ineligible issue with the evaluateIssue reason', async () => {
  const cases = [
    [issue(1, ['factory', 'run-now', 'needs-plan-approval']), 'has label needs-plan-approval'],
    [issue(2, ['factory', 'run-now', 'factory-failed']), 'has label factory-failed'],
    [issue(3, ['factory', 'run-now'], { authorAssociation: 'NONE', author: { login: 'eve' } }), 'untrusted author eve (NONE)'],
    [issue(4, ['factory', 'run-now'], { body: 'Depends on: #9' }), 'open dependency codysseydev/codyssey#9'],
    [issue(5, ['factory', 'run-now'], { body: 'Depends on: soon' }), 'unparseable Depends on: soon'],
  ];
  const f = fake({ issues: { [BACK]: [...cases.map(([i]) => i), issue(9, ['factory'])] } });
  await tick(f.d);
  const comments = f.calls.filter(([n]) => n === 'comment').map(([, , n, body]) => [n, body]);
  assert.deepEqual(comments, cases.map(([i, reason]) => [i.number, dropComment(reason)]));
  assert.equal(dropComment('has label needs-plan-approval'), 'Run now dropped: has label needs-plan-approval.');
  assert.equal(f.calls.filter(([n]) => n === 'removeLabel').length, cases.length);
  assert.ok(!names(f.calls).includes('startWrapper'));
});

test('tick takes a dead dependency the owner answered and drops an unanswered one', async () => {
  const notice = { event: 'commented', body: `Blocked on ${BACK}#9.\n\ndetail`, author_association: 'OWNER' };
  const cycle = [{ event: 'labeled', label: { name: 'needs-decision' } }, { event: 'unlabeled', label: { name: 'needs-decision' } }];
  const dead = (n) => issue(n, ['factory', 'run-now'], { body: 'Depends on: #9' });
  const f = fake({
    issues: { [BACK]: [dead(1), dead(2), dead(3), issue(9, ['factory'], { state: 'CLOSED_NOT_PLANNED' })] },
    timelines: {
      [`${BACK}#1`]: [...byOwner(), notice, ...cycle],
      [`${BACK}#2`]: [...byOwner(), notice],
      [`${BACK}#3`]: [...byOwner(), { ...notice, author_association: 'NONE' }, ...cycle],
    },
  });
  const out = await tick(f.d, { dryRun: true });
  assert.deepEqual(out.results.map((r) => [r.issue, r.outcome, r.reason]), [
    [2, 'would_drop', `dependency ${BACK}#9 is an issue closed as not planned`],
    [3, 'would_drop', `dependency ${BACK}#9 is an issue closed as not planned`],
    [1, 'would_claim', undefined],
  ]);
  const real = await tick(fake({ issues: { [BACK]: [dead(2), issue(9, ['factory'], { state: 'CLOSED_UNMERGED' })] }, timelines: { [`${BACK}#2`]: [...byOwner(), notice] } }).d);
  assert.deepEqual(real.results.map((r) => [r.outcome, r.reason]), [['dropped', `dependency ${BACK}#9 is a PR closed without merging`]]);
});

test('tick drops an issue whose own lock exists', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  claimLock(f.stateDir, BACK, 1);
  const out = await tick(f.d);
  assert.equal(out.results[0].reason, 'locked');
});

test('tick keeps run-now and comments nothing when the lane is busy, and logs the busy pair once across two ticks', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  claimLock(f.stateDir, BACK, 50);
  const first = await tick(f.d);
  assert.equal(first.results[0].outcome, 'busy');
  assert.equal(f.writes().length, 0);
  assert.ok(!names(f.calls).includes('install'));
  assert.equal(f.log().length, 1);
  assert.equal(f.log()[0].results[0].lock, lockName(BACK, 50));
  await tick(f.d);
  assert.equal(f.log().length, 1, 'same issue and lock: not logged again');
  // The lock changes: a new pair is logged.
  const { rmSync } = await import('node:fs');
  rmSync(join(f.stateDir, 'locks', lockName(BACK, 50)), { recursive: true });
  claimLock(f.stateDir, BACK, 51);
  await tick(f.d);
  assert.equal(f.log().length, 2);
  assert.equal(f.log()[1].results[0].lock, lockName(BACK, 51));
});

test('a busy lane does not block another lane, and a stale or other-lane lock does not count', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)], [FRONT]: [issue(2)] } });
  claimLock(f.stateDir, BACK, 50);
  claimLock(f.stateDir, FRONT, 60, new Date(T0 - 5 * H).toISOString());
  const out = await tick(f.d);
  assert.deepEqual(out.results.map((r) => [r.repo, r.outcome]), [[BACK, 'busy'], [FRONT, 'claimed']]);
});

test('two eligible issues in one lane: one claim, the lowest number, one wrapper', async () => {
  const f = fake({ issues: { [BACK]: [issue(8), issue(3)] } });
  const out = await tick(f.d);
  assert.equal(out.results.filter((r) => r.outcome === 'claimed').length, 1);
  assert.equal(out.results[0].issue, 3);
  assert.equal(f.calls.filter(([n]) => n === 'startWrapper').length, 1);
  assert.ok(existsSync(join(f.stateDir, 'locks', lockName(BACK, 3), 'claim.json')));
  assert.ok(!existsSync(join(f.stateDir, 'locks', lockName(BACK, 8))));
  assert.ok(f.issues[BACK].find((i) => i.number === 8).labels.some((l) => l.name === 'run-now'), 'the second issue keeps run-now for the next tick');
});

test('tools lane: issues in two repos of one lane give one claim, picked in pick-up order', async () => {
  const f = fake({ issues: { [CLI]: [issue(1, ['factory', 'run-now', 'priority:high'])], [SKILLS]: [issue(1)] } });
  const out = await tick(f.d);
  assert.deepEqual(out.results.map((r) => [r.repo, r.outcome]), [[CLI, 'claimed']]);
});

test('eligible issues in two lanes give two claims, with one install for the tick', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)], [FRONT]: [issue(2)] } });
  const out = await tick(f.d);
  assert.deepEqual(out.results.map((r) => [r.lane, r.outcome]), [['backend', 'claimed'], ['frontend', 'claimed']]);
  assert.equal(f.calls.filter(([n]) => n === 'install').length, 1);
  const names1 = names(f.calls);
  assert.ok(names1.indexOf('install') < names1.indexOf('addLabel'), 'install runs before the first claim');
  const log = f.log();
  assert.equal(log.length, 1);
  assert.deepEqual(log[0].install, { exit: 0, result: 'installed', changed: 2 });
  assert.notEqual(out.results[0].run_id, out.results[1].run_id);
});

test('a claim removes run-now, passes the run id, action and attempt to the wrapper and writes the claim file', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  const out = await tick(f.d);
  assert.ok(!f.issues[BACK][0].labels.some((l) => l.name === 'run-now'));
  assert.ok(f.issues[BACK][0].labels.some((l) => l.name === 'factory-running'));
  const [, spec] = f.calls.find(([n]) => n === 'startWrapper');
  assert.deepEqual(spec.args, ['/inst/scripts/run-now.mjs', 'run', '--repo', BACK, '--issue', '1', '--run-id', out.results[0].run_id, '--session-id', spec.args[spec.args.indexOf('--session-id') + 1], '--action', 'plan', '--attempt', '1']);
  assert.match(spec.args[spec.args.indexOf('--session-id') + 1], /^run-\d+$/);
  const claim = JSON.parse(readFileSync(join(f.stateDir, 'run-now', 'runs', `${out.results[0].run_id}.claim.json`), 'utf8'));
  assert.equal(claim.status, 'claimed');
});

test('works while disarmed: no armed file, the claim still happens', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  assert.ok(!existsSync(join(f.stateDir, 'armed')));
  assert.equal((await tick(f.d)).results[0].outcome, 'claimed');
});

test('an install that refuses (exit 3) or fails does not stop the claim and is logged', async () => {
  for (const [install, result] of [[{ exit: 3, stdout: '{}', stderr: 'install refused: live' }, 'refused'], [{ exit: 1, stdout: '', stderr: 'boom' }, 'failed']]) {
    const f = fake({ issues: { [BACK]: [issue(1)] }, install });
    const out = await tick(f.d);
    assert.equal(out.results[0].outcome, 'claimed');
    assert.equal(f.log()[0].install.result, result);
  }
});

test('a failed spawn releases the claim and logs the error', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] }, spawnThrows: true });
  const out = await tick(f.d);
  assert.equal(out.results[0].outcome, 'error');
  assert.equal(out.results[0].step, 'spawn');
  assert.equal(out.results[0].release, 'released');
  assert.ok(!existsSync(join(f.stateDir, 'locks', lockName(BACK, 1))));
});

test('--dry-run decides and prints but writes, claims, installs, spawns and logs nothing', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)], [FRONT]: [issue(2, ['factory', 'run-now', 'needs-decision'])], [SKILLS]: [issue(3)] } });
  claimLock(f.stateDir, SKILLS, 70);
  const out = await tick(f.d, { dryRun: true });
  assert.deepEqual(out.results.map((r) => r.outcome), ['would_drop', 'would_claim', 'busy']);
  assert.equal(f.writes().length, 0);
  for (const n of ['install', 'startWrapper']) assert.ok(!names(f.calls).includes(n));
  assert.ok(!existsSync(join(f.stateDir, 'locks', lockName(BACK, 1))));
  assert.deepEqual(f.log(), []);
  assert.ok(!existsSync(join(f.stateDir, 'run-now', 'state.json')));
});

test('a repo that cannot be listed is logged and the other repos still run', async () => {
  const f = fake({ issues: { [FRONT]: [issue(2)] } });
  const list = f.d.gh.listRunNow;
  f.d.gh.listRunNow = (repo) => { if (repo === BACK) throw new Error('rate limited'); return list(repo); };
  const out = await tick(f.d);
  assert.deepEqual(out.results.map((r) => r.outcome), ['error', 'claimed']);
});

// ---------- projects lane config ----------

const PROJ = { repos: { 'acme/tally': { checkout: '/tmp/tally', brain: '/tmp/tally-docs', brain_repo: 'acme/tally-docs' } } };

test('projects lane: a repo in projects-lane.json is watched and claimed', async () => {
  const f = fake({ projects: PROJ, issues: { 'acme/tally': [issue(4)] } });
  const out = await tick(f.d);
  assert.deepEqual(out.results.map((r) => [r.repo, r.lane, r.outcome]), [['acme/tally', 'projects', 'claimed']]);
});

test('projects-lane.json missing: no projects repo is listed and nothing is logged', async () => {
  const f = fake({ issues: {} });
  const out = await tick(f.d);
  assert.equal(out.status, 'idle');
  assert.ok(!names(f.calls.filter(([n, repo]) => n === 'listRunNow' && repo === 'acme/tally')).length);
  assert.deepEqual(f.log(), []);
});

test('projects-lane.json that does not parse: no projects repos and one warning in the tick line, every tick', async () => {
  const f = fake({ projects: '{ nope', issues: { [BACK]: [issue(1)] } });
  const out = await tick(f.d);
  assert.match(out.warnings[0], /does not parse/);
  assert.equal(out.results[0].outcome, 'claimed', 'the other lanes still work');
  assert.match(f.log()[0].warnings[0], /does not parse/);
  const idle = fake({ projects: '{ nope' });
  assert.equal((await tick(idle.d)).status, 'idle');
  assert.equal(idle.log().length, 1);
  assert.equal(idle.log()[0].results.length, 0);
});

// ---------- run wrapper ----------

const RUN = { repo: BACK, issue: 1, runId: 'rid', action: 'plan', attempt: 1 };

function held(f, repo, n, runId) {
  const dir = join(f.stateDir, 'locks', lockName(repo, n));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claim.json'), JSON.stringify({ repo, issue: n, run_id: runId, claimed_at: new Date(T0).toISOString() }));
}

test('wrapper runs claude in the run folder with the filled prompt, then releases; no reap outside the frontend lane', async () => {
  const f = fake({ issues: { [BACK]: [issue(1, ['factory', 'factory-running'])] } });
  held(f, BACK, 1, 'rid');
  const out = await runWrapper(f.d, RUN);
  const [, spec] = f.calls.find(([n]) => n === 'runClaude');
  assert.equal(spec.bin, '/bin/claude');
  assert.equal(spec.cwd, join(f.d.codyssey, 'codyssey'));
  assert.equal(spec.stdoutPath, join(f.stateDir, 'run-now', 'runs', 'rid.jsonl'));
  assert.equal(spec.stderrPath, join(f.stateDir, 'run-now', 'runs', 'rid.stderr'));
  assert.equal(spec.args[0], '-p');
  assert.match(spec.args[1], /RUN_ID: rid/);
  assert.match(spec.args[1], /Code checkout: .*Codyssey\/codyssey$/m);
  assert.ok(!spec.args[1].includes('{{'));
  assert.equal(out.release, 'released');
  assert.ok(!existsSync(join(f.stateDir, 'locks', lockName(BACK, 1))));
  assert.ok(!names(f.calls).includes('reap'));
  const line = f.log().at(-1);
  assert.deepEqual([line.event, line.exit_code, line.release, line.duration_ms], ['run_finished', 0, 'released', 0]);
  assert.equal(out.ok, true);
});

test('wrapper releases after claude exits non-zero and reports not_claimed when the session already released', async () => {
  const f = fake();
  f.d.runClaude = async () => ({ code: 7, signal: null });
  const out = await runWrapper(f.d, RUN);
  assert.equal(out.release, 'not_claimed');
  assert.equal(out.exit_code, 7);
  assert.equal(out.ok, false);
  const g = fake();
  held(g, BACK, 1, 'other-run');
  assert.equal((await runWrapper(g.d, RUN)).release, 'not_owner');
});

test('wrapper reaps the dev server for the frontend lane only, also when claude exits non-zero', async () => {
  const f = fake({ issues: { [FRONT]: [issue(2, ['factory', 'factory-running'])] } });
  held(f, FRONT, 2, 'rid');
  f.d.runClaude = async () => ({ code: 1, signal: null });
  const out = await runWrapper(f.d, { ...RUN, repo: FRONT, issue: 2 });
  assert.equal(out.release, 'released');
  assert.deepEqual(out.reap, { reaped: [] });
  assert.equal(f.calls.filter(([n]) => n === 'reap').length, 1);
  const tools = fake();
  await runWrapper(tools.d, { ...RUN, repo: SKILLS });
  assert.ok(!names(tools.calls).includes('reap'));
});

test('wrapper: a tools repo runs in the codyssey-skills folder, a projects repo in its checkout with brain text', async () => {
  const f = fake({ projects: { repos: { 'acme/tally': { checkout: tmpdir(), brain: '/tmp/tally-docs', brain_repo: 'acme/tally-docs' } } } });
  mkdirSync(join(f.d.codyssey, 'codyssey-cli'), { recursive: true });
  await runWrapper(f.d, { ...RUN, repo: CLI });
  assert.equal(f.calls.find(([n]) => n === 'runClaude')[1].cwd, join(f.d.codyssey, 'codyssey-skills'));
  f.calls.length = 0;
  await runWrapper(f.d, { ...RUN, repo: 'acme/tally' });
  const spec = f.calls.find(([n]) => n === 'runClaude')[1];
  assert.equal(spec.cwd, tmpdir());
  assert.match(spec.args[1], /tally-docs/);
  assert.match(spec.args[1], /Whiteboard/);
});

test('wrapper passes the claim stale entries into the prompt', async () => {
  const f = fake();
  mkdirSync(join(f.stateDir, 'run-now', 'runs'), { recursive: true });
  const stale = [{ lock: 'x-1', repo: 'o/r', issue: 9, run_id: 'old', claimed_at: '2025-12-31T00:00:00.000Z' }];
  writeFileSync(join(f.stateDir, 'run-now', 'runs', 'rid.claim.json'), JSON.stringify({ status: 'claimed', stale }));
  await runWrapper(f.d, RUN);
  assert.ok(f.calls.find(([n]) => n === 'runClaude')[1].args[1].includes(JSON.stringify(stale)));
});

test('wrapper fails with a log line, still releases, and starts no claude when a placeholder is left unfilled', async () => {
  const f = fake({ issues: { [BACK]: [issue(1, ['factory', 'factory-running'])] } });
  held(f, BACK, 1, 'rid');
  f.d.readTemplate = () => `${TEMPLATE}\n{{surprise}}\n`;
  const out = await runWrapper(f.d, RUN);
  assert.equal(out.ok, false);
  assert.match(out.error, /unfilled placeholder: surprise/);
  assert.ok(!names(f.calls).includes('runClaude'));
  assert.equal(out.release, 'released');
  assert.match(f.log().at(-1).error, /unfilled placeholder/);
});

test('wrapper fails for a repo in no lane and when claude cannot start, and still tries to release', async () => {
  const f = fake();
  const out = await runWrapper(f.d, { ...RUN, repo: 'x/unknown' });
  assert.match(out.error, /in no lane/);
  assert.equal(out.release, 'not_claimed');
  const g = fake();
  g.d.runClaude = async () => { throw new Error('spawn ENOENT'); };
  const out2 = await runWrapper(g.d, RUN);
  assert.match(out2.error, /ENOENT/);
  assert.equal(out2.release, 'not_claimed');
});

// ---------- ensure-labels ----------

test('ensure-labels creates every missing factory label in every lane repo, projects repos included', () => {
  const f = fake({ projects: PROJ });
  const out = ensureLaneLabels(f.d);
  assert.deepEqual(out.repos.map((r) => r.repo), [BACK, FRONT, SKILLS, CLI, 'codysseydev/symfony-template', 'codysseydev/laravel-template', 'codysseydev/node-template', 'codysseydev/nestjs-template', 'acme/tally']);
  assert.ok(out.repos.every((r) => r.created.includes('run-now') && r.created.length === 11));
  assert.equal(f.calls.filter(([n]) => n === 'createLabel').length, 99);
});

test('ensure-labels --dry-run lists what is missing and writes nothing; a repo that fails is reported and the rest go on', () => {
  const f = fake();
  const list = f.d.gh.listLabels;
  f.d.gh.listLabels = (repo) => { if (repo === FRONT) throw new Error('403'); return repo === BACK ? ['factory', 'RUN-NOW'] : list(repo); };
  const out = ensureLaneLabels(f.d, { dryRun: true });
  assert.ok(!out.repos[0].would_create.includes('run-now') && !out.repos[0].would_create.includes('factory'));
  assert.equal(out.repos[1].error, '403');
  assert.ok(out.repos[2].would_create.includes('run-now'));
  assert.equal(f.calls.filter(([n]) => n === 'createLabel').length, 0);
  assert.equal(parseArgs(['ensure-labels', '--dry-run']).dryRun, true);
});

// ---------- usage limit ----------

test('tick: a paused lock older than 4 hours blocks the lane, a resumable lock does not', async () => {
  const claimedAt = new Date(T0 - 30 * H).toISOString();
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  claimLock(f.stateDir, BACK, 50, claimedAt, { run_id: 'p50' });
  limitTranscript(f.d.claudeProjects, 'p50', claimedAt, T0 + 3 * H);
  const out = await tick(f.d);
  assert.deepEqual([out.results[0].outcome, out.results[0].state, out.results[0].paused_until], ['busy', 'paused', new Date(T0 + 3 * H).toISOString()]);
  const g = fake({ issues: { [BACK]: [issue(1)] } });
  claimLock(g.stateDir, BACK, 50, claimedAt, { run_id: 'p50' });
  limitTranscript(g.d.claudeProjects, 'p50', claimedAt, T0 - 10 * 60 * 1000);
  assert.equal((await tick(g.d)).results[0].outcome, 'claimed');
});

test('dispatcher claim.json has no hand_started, a CLI --only claim and --issue claim still have it', async () => {
  const f = fake({ issues: { [BACK]: [issue(1)] } });
  await tick(f.d);
  const claim = JSON.parse(readFileSync(join(f.stateDir, 'locks', lockName(BACK, 1), 'claim.json'), 'utf8'));
  assert.equal(claim.hand_started, undefined);
  const { cmdClaim } = await import('./pick-up.mjs');
  const g = fake({ issues: { [BACK]: [issue(2, ['factory'])] } });
  await cmdClaim(g.d, { repos: [BACK], runId: 'x', only: { repo: BACK, issue: 2 }, dryRun: false });
  assert.equal(JSON.parse(readFileSync(join(g.stateDir, 'locks', lockName(BACK, 2), 'claim.json'), 'utf8')).hand_started, true);
});

test('wrapper skips the release and logs the reset time when the run stopped at the usage limit, and still reaps the frontend', async () => {
  const claimedAt = new Date(T0).toISOString();
  const f = fake({ issues: { [FRONT]: [issue(2, ['factory', 'factory-running'])] } });
  claimLock(f.stateDir, FRONT, 2, claimedAt, { run_id: 'rid' });
  limitTranscript(f.d.claudeProjects, 'rid', claimedAt, T0 + 2 * H);
  const out = await runWrapper(f.d, { ...RUN, repo: FRONT, issue: 2 });
  assert.equal(out.release, 'skipped: usage limit');
  assert.equal(out.resets_at, new Date(T0 + 2 * H).toISOString());
  assert.ok(existsSync(join(f.stateDir, 'locks', lockName(FRONT, 2))), 'the lock stays for the lane tick');
  assert.ok(!f.calls.some(([n]) => n === 'removeLabel'));
  assert.equal(f.calls.filter(([n]) => n === 'reap').length, 1);
  assert.equal(f.log().at(-1).release, 'skipped: usage limit');
});

test('wrapper releases when the transcript does not end at the limit', async () => {
  const claimedAt = new Date(T0).toISOString();
  const f = fake({ issues: { [BACK]: [issue(1, ['factory', 'factory-running'])] } });
  claimLock(f.stateDir, BACK, 1, claimedAt, { run_id: 'rid' });
  mkdirSync(join(f.d.claudeProjects, 'p'), { recursive: true });
  writeFileSync(join(f.d.claudeProjects, 'p', 's.jsonl'), JSON.stringify({ type: 'assistant', timestamp: claimedAt, message: { content: 'rid done' } }));
  assert.equal((await runWrapper(f.d, RUN)).release, 'released');
});

// ---------- pinned session ----------

// A session that started 9 seconds after the claim, at <projects>/<encoded cwd>/<session id>.jsonl.
function pinnedTranscript(projectsDir, cwd, sessionId, startedAtMs, resetsAtMs) {
  const dir = join(projectsDir, encodeCwd(cwd));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), [
    JSON.stringify({ type: 'user', timestamp: new Date(startedAtMs).toISOString(), message: { content: 'no run id in here' } }),
    JSON.stringify({ type: 'assistant', apiError: 'usage_limit_reached', apiErrorParams: { rate_limit_info: { resetsAt: resetsAtMs / 1000, rateLimitType: 'weekly' } } }),
  ].join('\n'));
}

test('the dispatcher pins the session: claim.json holds session_id and cwd, the wrapper gets --session-id, claude gets it too', async () => {
  const f = fake({ issues: { [SKILLS]: [issue(1)] } });
  const out = await tick(f.d);
  const claim = JSON.parse(readFileSync(join(f.stateDir, 'locks', lockName(SKILLS, 1), 'claim.json'), 'utf8'));
  assert.match(claim.session_id, /^run-\d+$/);
  assert.equal(claim.cwd, join(f.d.codyssey, 'codyssey-skills'));
  const [, spec] = f.calls.find(([n]) => n === 'startWrapper');
  assert.equal(spec.args[spec.args.indexOf('--session-id') + 1], claim.session_id);
  assert.deepEqual(claudeArgs('P', 'abc').slice(0, 4), ['-p', 'P', '--session-id', 'abc']);
  assert.ok(!claudeArgs('P').includes('--session-id'));
  assert.equal(parseArgs(['run', '--repo', 'o/r', '--issue', '1', '--run-id', 'x', '--session-id', '0a1b2c3d-0000-4000-8000-000000000000', '--action', 'plan', '--attempt', '1']).sessionId, '0a1b2c3d-0000-4000-8000-000000000000');
  assert.equal(out.results[0].outcome, 'claimed');
});

test('findLimitStop reads the pinned transcript even though its first record is after the claim, and only that one', () => {
  const dir = makeTmp('pin-');
  const cwd = '/work/my.repo';
  const claimedAtMs = T0;
  pinnedTranscript(dir, cwd, 'sid-1', T0 + 9000, T0 + 2 * H);
  const stop = findLimitStop({ projectsDir: dir, runId: 'rid', claimedAtMs, sessionId: 'sid-1', cwd });
  assert.equal(stop.resetsAtMs, T0 + 2 * H);
  assert.equal(stop.transcript, join(dir, '-work-my-repo', 'sid-1.jsonl'));
  assert.equal(findLimitStop({ projectsDir: dir, runId: 'rid', claimedAtMs }), undefined, 'the search without a pin rejects a later session');
  assert.equal(findLimitStop({ projectsDir: dir, runId: 'rid', claimedAtMs, sessionId: 'other', cwd }), undefined);
  assert.equal(findLimitStop({ projectsDir: dir, runId: 'rid', claimedAtMs, sessionId: 'sid-1', cwd: '/elsewhere' }), undefined);
});

test('classifyLock sees a pinned session paused, then resumable; wrapper keeps the lock', async () => {
  const claimedAt = new Date(T0).toISOString();
  const f = fake({ issues: { [BACK]: [issue(1, ['factory', 'factory-running'])] } });
  const cwd = join(f.d.codyssey, 'codyssey');
  claimLock(f.stateDir, BACK, 1, claimedAt, { run_id: 'rid', session_id: 'sid-9', cwd });
  pinnedTranscript(f.d.claudeProjects, cwd, 'sid-9', T0 + 9000, T0 + 2 * H);
  const lock = inspectLock(join(f.stateDir, 'locks', lockName(BACK, 1)));
  assert.equal(classifyLock(f.d, lock).state, 'paused');
  assert.equal(classifyLock(f.d, lock, T0 + 2 * H + 61 * 1000).state, 'resumable');
  const out = await runWrapper(f.d, RUN);
  assert.equal(out.release, 'skipped: usage limit');
  assert.ok(existsSync(join(f.stateDir, 'locks', lockName(BACK, 1))));
});
