// Run now dispatcher: the owner adds the `run-now` label to a factory issue from the dashboard, and a
// launchd job starts a headless `claude -p` run on just that issue. Idle ticks spend no model tokens.
//
// Usage:
//   node run-now.mjs tick [--dry-run]
//   node run-now.mjs run --repo <owner/name> --issue <n> --run-id <id> [--session-id <uuid>] --action <plan|implement|archive> --attempt <k>
//   node run-now.mjs install-agent [--interval 300] [--dry-run]
//   node run-now.mjs uninstall-agent [--dry-run]
//   node run-now.mjs ensure-labels [--dry-run]
//
// tick (launchd runs it every 5 minutes) lists open issues labelled `factory,run-now` in every lane's
// repos. When there is none it writes nothing and makes no other call. Otherwise it reads the owner's
// GitHub id once and, per issue:
//   - the latest `run-now` labeled event on the timeline must come from the owner's numeric id, else the
//     label is removed and one comment says why;
//   - pick-up's evaluateIssue must accept the issue, else the label is removed and one comment gives the
//     reason (`Run now dropped: has label needs-plan-approval.`);
//   - the issue's lane must hold no busy lock (running or paused as pick-up's classifyLock says, the same
//     as `pick-up.mjs busy`; resumable and stale locks do not block; lane lock regexes of lanes.mjs), else the
//     label stays and the next tick retries. The first tick that sees a lane busy for an issue logs it.
// An eligible issue in a free lane is claimed in-process (cmdClaim with `only`, which also removes
// `run-now`), after one install.mjs run for the tick, and the wrapper `run` is spawned detached. At most
// one claim per lane per tick. It works while the factory is disarmed.
//
// Rerun install-agent after a PATH or node change: the plist freezes both.
//
// A lock younger than 4 hours with an unreadable claim.json counts as busy. This differs from the lane
// prompts and `pick-up.mjs busy` on purpose: a claim sits in that state between its mkdir and writing claim.json.
//
// ensure-labels creates the missing factory labels (run-now included) in every repo of every lane,
// projects-lane.json repos too, because pick-up creates labels only at claim time and `gh issue edit
// --add-label run-now` fails on a repo without the label. A repo that fails is reported, not fatal.
// install-agent (not --dry-run) runs the same step after loading the agent.
//
// The dispatcher's claim is not hand_started (cmdClaim handStarted false), so after a usage limit a lane
// tick adopts and resumes the run. The session starts after the claim, so the dispatcher pins it: claim.json
// holds session_id and cwd (the run folder), the wrapper passes --session-id to claude, and findLimitStop
// reads exactly that transcript. The wrapper therefore does not release when findLimitStop finds the
// run stopped at the limit: it logs `release: "skipped: usage limit"` with the reset time. It still reaps
// the frontend dev server: the resumed run's `dev-server.mjs start` takes over :3000, and the frontend
// lane tick reaps the same way before it claims.
//
// run is the wrapper: it fills playbooks/templates/run-now.md, runs `claude -p` in the lane's run folder with
// stdout and stderr in $FACTORY_HOME/run-now/runs/, then releases the claim with the same run id
// (not_claimed when the session already did) and, for the frontend lane, reaps the dev server.
//
// State lives in $FACTORY_HOME (default ~/.factory): run-now/dispatch.log (one JSON line per tick that
// acted or failed, and per finished run), run-now/state.json (lane-busy lines already logged),
// run-now/runs/<run id>.{jsonl,stderr,claim.json,wrapper.log}. One JSON object on stdout.
// Exit 0 for a normal outcome, 1 on an unexpected error (and when a run failed), 2 on bad usage.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync, appendFileSync, closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FACTORY_LABELS, UsageError, byPickUpOrder, cmdClaim, cmdRelease, ensureLabels, evaluateIssue, inspectLock, lockName, locksDir, makeDeps, makeGh, readDeadDepNotice, withPriority,
} from './pick-up.mjs';
import { findLimitStop } from './usage-limit.mjs';
import { buildLanes, laneForRepo, liveLaneLock, readProjectsConfig } from './lanes.mjs';

export const RUN_NOW = 'run-now';
export const AGENT_LABEL = 'dev.codyssey.factory-run-now';
export const DEFAULT_INTERVAL = 300;
export const MODEL = 'claude-opus-5-5';
const ACTIONS = ['plan', 'implement', 'archive'];
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const errText = (e) => String(e?.stderr || e?.message || e).replace(/\s+/g, ' ').trim().slice(0, 200);

// ---------- pure logic ----------

// Timeline events -> the latest `labeled` event for `run-now`, or undefined. The timeline is in time order.
export function latestRunNowEvent(events) {
  return [...events].reverse().find((e) => e.event === 'labeled' && e.label?.name === RUN_NOW);
}

// {ok: true} or {ok: false, reason}. The actor's numeric id must equal the owner's.
export function checkOwner(events, ownerId) {
  const ev = latestRunNowEvent(events);
  if (!ev) return { ok: false, reason: 'no run-now label event found on the timeline' };
  if (typeof ev.actor?.id !== 'number' || ev.actor.id !== ownerId) {
    return { ok: false, reason: `the run-now label was not added by the owner (actor ${ev.actor?.login ?? 'unknown'})` };
  }
  return { ok: true };
}

export const dropComment = (reason) => `Run now dropped: ${reason}.`;
export const busyKey = (repo, issue, lock) => `${repo}#${issue}|${lock}`;

// "installed" | "refused" | "failed", plus the number of changed files and any skipped folder.
export function summarizeInstall({ exit, stdout = '', stderr = '' }) {
  let json;
  try {
    json = JSON.parse(stdout);
  } catch {
    json = undefined;
  }
  const result = exit === 0 ? 'installed' : exit === 3 ? 'refused' : 'failed';
  return {
    exit,
    result,
    ...(Array.isArray(json?.changed) ? { changed: json.changed.length } : {}),
    ...(json?.skipped?.length ? { skipped: json.skipped } : {}),
    ...(exit !== 0 ? { stderr: stderr.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? '' } : {}),
  };
}

const PROJECTS_BLOCK = /<!-- projects-lane:start -->\n?([\s\S]*?)<!-- projects-lane:end -->\n?/g;

// Fills `{{name}}` placeholders in one pass. The projects-lane blocks stay for the projects lane and
// go for the others. Throws when the template names a placeholder that values does not fill.
export function fillTemplate(template, values, { projects }) {
  const text = template.replace(PROJECTS_BLOCK, (_, inner) => (projects ? inner : ''));
  const names = [...new Set([...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]))];
  const missing = names.filter((n) => values[n] === undefined || values[n] === null || values[n] === '');
  if (missing.length) throw new Error(`unfilled placeholder: ${missing.join(', ')}`);
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, n) => String(values[n]));
}

export function staleText(stale) {
  return stale?.length ? JSON.stringify(stale) : 'none';
}

export function claudeArgs(prompt, sessionId) {
  return [
    '-p', prompt,
    ...(sessionId ? ['--session-id', sessionId] : []),
    '--permission-mode', 'auto',
    '--permission-prompts', 'none',
    '--model', MODEL,
    '--effort', 'high',
    '--output-format', 'stream-json',
    '--verbose',
  ];
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// env: ordered [key, value] pairs. AbandonProcessGroup keeps launchd from killing the detached
// wrapper when the tick process exits.
export function buildPlist({ label = AGENT_LABEL, node, script, interval = DEFAULT_INTERVAL, env, logPath }) {
  const item = (s) => `    <string>${xml(s)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${[node, script, 'tick'].map(item).join('\n')}
  </array>
  <key>StartInterval</key>
  <integer>${interval}</integer>
  <key>RunAtLoad</key>
  <false/>
  <key>AbandonProcessGroup</key>
  <true/>
  <key>EnvironmentVariables</key>
  <dict>
${env.map(([k, v]) => `    <key>${xml(k)}</key>\n    <string>${xml(v)}</string>`).join('\n')}
  </dict>
  <key>StandardOutPath</key>
  <string>${xml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

// Everything install-agent writes or runs, as data. bins: {node, claude, gh?, git?} absolute paths.
// hostEnv is the environment install-agent runs in. PATH, SHELL, USER, LOGNAME, LANG and TMPDIR are
// copied from it (unset ones skipped), because a run's shell steps need docker, pnpm, php, composer and
// Homebrew tools, and Claude Code's Bash tool needs SHELL to load the owner's profile. PATH keeps its
// order without duplicates, then gets the node, gh, claude and git dirs and the system dirs if missing.
export function agentPlan({ home, uid, agentsDir, stateDir, bins, hostEnv = {}, interval = DEFAULT_INTERVAL, extraEnv = [] }) {
  const plistPath = join(home, 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`);
  const binDirs = [bins.node, bins.gh, bins.claude, bins.git].filter(Boolean).map((p) => dirname(p));
  const path = [...new Set([...(hostEnv.PATH ?? '').split(':').filter(Boolean), ...binDirs, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
  const copied = ['SHELL', 'USER', 'LOGNAME', 'LANG', 'TMPDIR'].filter((k) => hostEnv[k]).map((k) => [k, hostEnv[k]]);
  const env = [['PATH', path], ...copied, ['HOME', home], ['FACTORY_RUN_NOW_CLAUDE', bins.claude], ...extraEnv];
  const plist = buildPlist({
    node: bins.node,
    script: join(agentsDir, 'playbooks', 'scripts', 'run-now.mjs'),
    interval,
    env,
    logPath: join(stateDir, 'run-now', 'launchd.log'),
  });
  return {
    plistPath,
    plist,
    env,
    commands: [
      ['launchctl', 'bootout', `gui/${uid}/${AGENT_LABEL}`],
      ['launchctl', 'bootstrap', `gui/${uid}`, plistPath],
    ],
  };
}

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!['tick', 'run', 'install-agent', 'uninstall-agent', 'ensure-labels'].includes(cmd)) {
    throw new UsageError('command must be tick, run, install-agent, uninstall-agent or ensure-labels');
  }
  const o = { cmd, dryRun: false };
  for (let i = 0; i < rest.length; i++) {
    const f = rest[i];
    const val = () => {
      if (i + 1 >= rest.length) throw new UsageError(`${f} needs a value`);
      return rest[++i];
    };
    if (f === '--dry-run' && cmd !== 'run') o.dryRun = true;
    else if (cmd === 'run' && f === '--repo') {
      o.repo = val();
      if (!REPO_RE.test(o.repo)) throw new UsageError(`bad repo: ${o.repo}`);
    } else if (cmd === 'run' && f === '--issue') {
      const n = val();
      if (!/^\d+$/.test(n)) throw new UsageError(`bad issue number: ${n}`);
      o.issue = Number(n);
    } else if (cmd === 'run' && f === '--run-id') o.runId = val();
    else if (cmd === 'run' && f === '--session-id') {
      o.sessionId = val();
      if (!/^[0-9a-f-]{36}$/i.test(o.sessionId)) throw new UsageError(`bad session id: ${o.sessionId}`);
    }
    else if (cmd === 'run' && f === '--action') {
      o.action = val();
      if (!ACTIONS.includes(o.action)) throw new UsageError(`bad action: ${o.action}`);
    } else if (cmd === 'run' && f === '--attempt') {
      const n = val();
      if (!/^[1-9]\d*$/.test(n)) throw new UsageError(`bad attempt: ${n}`);
      o.attempt = Number(n);
    } else if (cmd === 'install-agent' && f === '--interval') {
      const n = val();
      if (!/^[1-9]\d*$/.test(n)) throw new UsageError(`bad interval: ${n}`);
      o.interval = Number(n);
    } else throw new UsageError(`unknown flag: ${f}`);
  }
  if (cmd === 'run') {
    for (const [k, flag] of [['repo', '--repo'], ['issue', '--issue'], ['runId', '--run-id'], ['action', '--action'], ['attempt', '--attempt']]) {
      if (o[k] === undefined) throw new UsageError(`${flag} is required`);
    }
  }
  return o;
}

// ---------- boundary (gh, filesystem, processes, clock) ----------

function defaultRun(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// pick-up's gh boundary plus the two calls the dispatcher adds. listRunNow has the call shape of
// makeGh().list (REST issues API, PRs filtered out); its row shape is makeGh's normalize.
export function makeRunNowGh(run = defaultRun) {
  const base = makeGh(run);
  return {
    ...base,
    listRunNow: (repo) =>
      JSON.parse(run(['api', '--paginate', '--slurp', `repos/${repo}/issues?labels=factory,${RUN_NOW}&state=open&per_page=100`]) || '[]')
        .flat()
        .filter((i) => !i.pull_request)
        .map((i) => ({
          number: i.number,
          title: i.title,
          state: String(i.state).toUpperCase(),
          labels: (i.labels ?? []).map((l) => ({ name: typeof l === 'string' ? l : l.name })),
          body: i.body ?? '',
          author: { login: i.user?.login },
          authorAssociation: i.author_association,
        })),
    // The gh user on this Mac, as the numeric id the timeline's actor.id carries.
    ownerId() {
      const id = JSON.parse(run(['api', 'user'])).id;
      if (!Number.isInteger(id)) throw new Error('gh api user returned no numeric id');
      return id;
    },
  };
}

function which(name, env = process.env) {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, name);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      /* next dir */
    }
  }
  return undefined;
}

export function makeRunNowDeps(env = process.env) {
  const base = makeDeps(env);
  const home = env.HOME || homedir();
  const scriptsDir = dirname(fileURLToPath(import.meta.url));
  const claude = env.FACTORY_RUN_NOW_CLAUDE || 'claude';
  const source = join(home, 'Code', 'GitHub', 'Codyssey', 'codyssey-skills');
  return {
    ...base,
    gh: makeRunNowGh(),
    env,
    home,
    scriptsDir,
    agentsDir: env.FACTORY_AGENTS_DIR || join(home, '.agents'),
    codyssey: join(home, 'Code', 'GitHub', 'Codyssey'),
    source,
    node: process.execPath,
    claude,
    uuid: randomUUID,
    readTemplate: () => readFileSync(join(scriptsDir, '..', 'templates', 'run-now.md'), 'utf8'),
    runInstall() {
      try {
        const stdout = execFileSync(process.execPath, [join(scriptsDir, 'install.mjs'), '--source', source], {
          encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000,
        });
        return { exit: 0, stdout, stderr: '' };
      } catch (e) {
        return { exit: typeof e.status === 'number' ? e.status : 1, stdout: String(e.stdout ?? ''), stderr: String(e.stderr || e.message) };
      }
    },
    // Detached (own process group), stdio to a file, unref'd. Returns the pid; throws when nothing started.
    startWrapper({ args, logPath }) {
      mkdirSync(dirname(logPath), { recursive: true });
      const fd = openSync(logPath, 'a');
      try {
        const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', fd, fd], env });
        child.on('error', () => {});
        if (!child.pid) throw new Error('wrapper did not start');
        child.unref();
        return child.pid;
      } finally {
        closeSync(fd);
      }
    },
    // Resolves {code, signal} when claude exits, whatever the code. Rejects when it cannot start.
    runClaude({ bin, args, cwd, stdoutPath, stderrPath }) {
      mkdirSync(dirname(stdoutPath), { recursive: true });
      const out = openSync(stdoutPath, 'a');
      const err = openSync(stderrPath, 'a');
      return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { cwd, stdio: ['ignore', out, err], env });
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      }).finally(() => {
        closeSync(out);
        closeSync(err);
      });
    },
    runReap() {
      const out = execFileSync(process.execPath, [join(scriptsDir, 'dev-server.mjs'), 'reap'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      try {
        return JSON.parse(out);
      } catch {
        return out.trim();
      }
    },
    which: (name) => which(name, env),
    realpath: (p) => realpathSync(p),
    exec: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    uid: () => process.getuid(),
  };
}

const runNowDir = (d) => join(d.stateDir, 'run-now');
const runsDir = (d) => join(runNowDir(d), 'runs');
const iso = (d) => new Date(d.now()).toISOString();

export function appendLog(d, entry) {
  mkdirSync(runNowDir(d), { recursive: true });
  appendFileSync(join(runNowDir(d), 'dispatch.log'), `${JSON.stringify({ ts: iso(d), ...entry })}\n`);
}

function readState(d) {
  try {
    const s = JSON.parse(readFileSync(join(runNowDir(d), 'state.json'), 'utf8'));
    return { busy_logged: Array.isArray(s.busy_logged) ? s.busy_logged : [] };
  } catch {
    return { busy_logged: [] };
  }
}

function writeState(d, state) {
  mkdirSync(runNowDir(d), { recursive: true });
  const tmp = join(runNowDir(d), `state.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, join(runNowDir(d), 'state.json'));
}

// ---------- tick ----------

// evaluateRows of pick-up.mjs, with the same lock check and dependency lookup.
function evaluateRows(d, rows) {
  const cache = new Map();
  const depState = (ref) => {
    const key = `${ref.repo}#${ref.number}`;
    if (!cache.has(key)) {
      try {
        cache.set(key, d.gh.issueState(ref.repo, ref.number));
      } catch {
        cache.set(key, undefined);
      }
    }
    return cache.get(key);
  };
  return rows.map((r) => ({
    ...r,
    result: evaluateIssue(r.issue, r.repo, {
      hasLock: existsSync(join(d.stateDir, 'locks', lockName(r.repo, r.issue.number))),
      depState,
      // A dead dependency the owner answered no longer blocks; an unanswered one is dropped.
      deadDepNotice: (issue, refs) => readDeadDepNotice(d.gh, r.repo, issue.number, refs),
    }),
  }));
}

function drop(d, { repo, issue }, reason, dryRun) {
  const base = { repo, issue: issue.number };
  if (dryRun) return { ...base, outcome: 'would_drop', reason };
  try {
    d.gh.removeLabel(repo, issue.number, RUN_NOW);
    d.gh.comment(repo, issue.number, dropComment(reason));
    return { ...base, outcome: 'dropped', reason };
  } catch (e) {
    return { ...base, outcome: 'error', step: 'drop', reason, error: errText(e) };
  }
}

export async function tick(d, { dryRun = false } = {}) {
  const config = readProjectsConfig(d.stateDir);
  const lanes = buildLanes({ codyssey: d.codyssey, projects: config.repos });
  const results = [];
  let install;
  let ownerId;

  const finish = (status) => {
    const state = readState(d);
    const busyNow = results.filter((r) => r.outcome === 'busy');
    const keys = busyNow.map((r) => busyKey(r.repo, r.issue, r.lock));
    for (const r of busyNow) r.first = !state.busy_logged.includes(busyKey(r.repo, r.issue, r.lock));
    const out = {
      status, dry_run: dryRun, ...(ownerId !== undefined ? { owner_id: ownerId } : {}),
      ...(install ? { install } : {}), ...(config.warnings.length ? { warnings: config.warnings } : {}), results,
    };
    if (dryRun) return out;
    const loggable = results.filter((r) => !(r.outcome === 'busy' && !r.first));
    if (loggable.length || install || config.warnings.length) {
      appendLog(d, {
        event: 'tick', ...(install ? { install } : {}), ...(config.warnings.length ? { warnings: config.warnings } : {}), results: loggable,
      });
    }
    // The busy pairs seen now replace the old set, so an issue that left the lane's queue is logged again if it returns.
    if (JSON.stringify(keys) !== JSON.stringify(state.busy_logged)) writeState(d, { busy_logged: keys });
    return out;
  };

  const found = [];
  for (const lane of lanes) {
    lane.repos.forEach((entry, order) => {
      try {
        for (const issue of d.gh.listRunNow(entry.repo)) found.push({ lane, repo: entry.repo, order, issue });
      } catch (e) {
        results.push({ repo: entry.repo, outcome: 'error', step: 'list', error: errText(e) });
      }
    });
  }
  if (!found.length) return finish('idle');

  try {
    ownerId = d.gh.ownerId();
  } catch (e) {
    results.push({ outcome: 'error', step: 'owner lookup', error: errText(e) });
    return finish('error');
  }

  const passed = [];
  for (const row of found) {
    let events;
    try {
      events = d.gh.timeline(row.repo, row.issue.number);
    } catch (e) {
      results.push({ repo: row.repo, issue: row.issue.number, outcome: 'error', step: 'timeline', error: errText(e) });
      continue;
    }
    const owner = checkOwner(events, ownerId);
    if (owner.ok) passed.push(row);
    else results.push(drop(d, row, owner.reason, dryRun));
  }

  const eligible = [];
  for (const e of withPriority(evaluateRows(d, passed))) {
    if (e.result.eligible) eligible.push(e);
    else results.push(drop(d, e, e.result.reason, dryRun));
  }

  for (const lane of lanes) {
    const candidates = eligible.filter((e) => e.lane === lane).sort(byPickUpOrder);
    if (!candidates.length) continue;
    const busy = liveLaneLock(lane, d);
    if (busy) {
      for (const c of candidates) {
        results.push({ repo: c.repo, issue: c.issue.number, outcome: 'busy', lane: lane.name, lock: busy.name, state: busy.state, claimed_at: busy.claimed_at, ...(busy.paused_until ? { paused_until: busy.paused_until } : {}) });
      }
      continue;
    }
    if (dryRun) {
      const c = candidates[0];
      results.push({ repo: c.repo, issue: c.issue.number, outcome: 'would_claim', lane: lane.name, action: c.result.action });
      continue;
    }
    install ??= summarizeInstall(d.runInstall());
    for (const c of candidates) {
      const runId = d.uuid();
      const sessionId = d.uuid();
      const base = { repo: c.repo, issue: c.issue.number, lane: lane.name };
      let claim;
      try {
        claim = await cmdClaim(d, {
          repos: [c.repo], runId, only: { repo: c.repo, issue: c.issue.number }, dryRun: false, handStarted: false,
          session: { id: sessionId, cwd: lane.repos.find((r) => r.repo === c.repo).runFolder },
        });
      } catch (e) {
        results.push({ ...base, outcome: 'error', step: 'claim', error: errText(e) });
        break;
      }
      if (claim.status !== 'claimed') {
        results.push({ ...base, outcome: 'claim_none', reason: claim.reason });
        continue;
      }
      try {
        mkdirSync(runsDir(d), { recursive: true });
        writeFileSync(join(runsDir(d), `${runId}.claim.json`), JSON.stringify(claim));
        const pid = d.startWrapper({
          args: [
            join(d.scriptsDir, 'run-now.mjs'), 'run', '--repo', c.repo, '--issue', String(c.issue.number),
            '--run-id', runId, '--session-id', sessionId, '--action', claim.action, '--attempt', String(claim.attempt),
          ],
          logPath: join(runsDir(d), `${runId}.wrapper.log`),
        });
        results.push({ ...base, outcome: 'claimed', run_id: runId, action: claim.action, attempt: claim.attempt, pid, stale: claim.stale?.length ?? 0 });
      } catch (e) {
        // The claim is held and no wrapper will release it.
        let release;
        try {
          release = (await cmdRelease(d, { repo: c.repo, issue: c.issue.number, runId })).status;
        } catch (re) {
          release = `error: ${errText(re)}`;
        }
        results.push({ ...base, outcome: 'error', step: 'spawn', run_id: runId, error: errText(e), release });
      }
      break;
    }
  }
  return finish('done');
}

// ---------- run wrapper ----------

// The run's usage limit stop, read like classifyLock does, from the claim in the lock. Undefined when
// the lock is gone or belongs to another run, or the transcript does not end at the limit.
function limitStop(d, { repo, issue, runId }) {
  const lock = inspectLock(join(locksDir(d), lockName(repo, issue)));
  if (lock.kind !== 'readable' || lock.claim.run_id !== runId) return undefined;
  return findLimitStop({
    projectsDir: d.claudeProjects, runId, claimedAtMs: Date.parse(lock.claim.claimed_at), sessionId: lock.claim.session_id, cwd: lock.claim.cwd,
  });
}

export async function runWrapper(d, { repo, issue, runId, action, attempt, sessionId }) {
  const started = d.now();
  const config = readProjectsConfig(d.stateDir);
  const lanes = buildLanes({ codyssey: d.codyssey, projects: config.repos });
  const found = laneForRepo(lanes, repo);
  const entry = { event: 'run_finished', repo, issue, run_id: runId, action, attempt, lane: found?.lane.name };
  let claudeResult;
  try {
    if (!found) throw new Error(`${repo} is in no lane`);
    const { lane, entry: r } = found;
    if (!existsSync(r.runFolder)) throw new Error(`run folder ${r.runFolder} is missing`);
    let stale = [];
    try {
      stale = JSON.parse(readFileSync(join(runsDir(d), `${runId}.claim.json`), 'utf8')).stale ?? [];
    } catch {
      /* no claim file: no stale entries to report */
    }
    const prompt = fillTemplate(d.readTemplate(), {
      repo, issue, run_id: runId, action, attempt, lane: lane.name, checkout: r.checkout,
      stale_entries: staleText(stale), brain: r.brain, brain_repo: r.brainRepo,
    }, { projects: lane.name === 'projects' });
    claudeResult = await d.runClaude({
      bin: d.claude,
      args: claudeArgs(prompt, sessionId),
      cwd: r.runFolder,
      stdoutPath: join(runsDir(d), `${runId}.jsonl`),
      stderrPath: join(runsDir(d), `${runId}.stderr`),
    });
    entry.exit_code = claudeResult.code;
    if (claudeResult.signal) entry.signal = claudeResult.signal;
  } catch (e) {
    entry.error = errText(e);
  }
  const stop = limitStop(d, { repo, issue, runId });
  if (stop) {
    // The session never got to release. The lock stays so a lane tick resumes the run after the reset.
    entry.release = 'skipped: usage limit';
    entry.resets_at = new Date(stop.resetsAtMs).toISOString();
  } else {
    try {
      entry.release = (await cmdRelease(d, { repo, issue, runId })).status;
    } catch (e) {
      entry.release = `error: ${errText(e)}`;
    }
  }
  if (found?.lane.name === 'frontend') {
    try {
      entry.reap = d.runReap();
    } catch (e) {
      entry.reap = { error: errText(e) };
    }
  }
  entry.duration_ms = d.now() - started;
  appendLog(d, entry);
  return { ...entry, ok: claudeResult?.code === 0 && !entry.error };
}

// ---------- launchd agent ----------

// Every repo of every lane. Dry run lists what is missing and creates nothing.
export function ensureLaneLabels(d, { dryRun = false } = {}) {
  const config = readProjectsConfig(d.stateDir);
  const repos = buildLanes({ codyssey: d.codyssey, projects: config.repos }).flatMap((l) => l.repos.map((r) => r.repo));
  const out = repos.map((repo) => {
    try {
      if (!dryRun) return { repo, created: ensureLabels(d.gh, repo) };
      const have = new Set(d.gh.listLabels(repo).map((n) => n.toLowerCase()));
      return { repo, would_create: FACTORY_LABELS.map((l) => l.name).filter((n) => !have.has(n.toLowerCase())) };
    } catch (e) {
      return { repo, error: errText(e) };
    }
  });
  return { dry_run: dryRun, ...(config.warnings.length ? { warnings: config.warnings } : {}), repos: out };
}

export function installAgent(d, { interval = DEFAULT_INTERVAL, dryRun = false } = {}) {
  const node = d.realpath(process.execPath);
  const claude = d.env.FACTORY_RUN_NOW_CLAUDE || d.which('claude');
  if (!claude) throw new Error('claude is not on PATH; set FACTORY_RUN_NOW_CLAUDE to its absolute path');
  const plan = agentPlan({
    home: d.home,
    uid: d.uid(),
    agentsDir: d.agentsDir,
    stateDir: d.stateDir,
    bins: { node, claude, gh: d.which('gh'), git: d.which('git') },
    hostEnv: d.env,
    interval,
    extraEnv: d.env.FACTORY_HOME ? [['FACTORY_HOME', d.env.FACTORY_HOME]] : [],
  });
  const out = { dry_run: dryRun, plist_path: plan.plistPath, commands: plan.commands.map((c) => c.join(' ')), env: plan.env.map(([k, v]) => `${k}=${v}`) };
  if (dryRun) return { ...out, plist: plan.plist };
  mkdirSync(runNowDir(d), { recursive: true });
  mkdirSync(dirname(plan.plistPath), { recursive: true });
  writeFileSync(plan.plistPath, plan.plist);
  try {
    d.exec(plan.commands[0][0], plan.commands[0].slice(1));
  } catch {
    /* not loaded yet */
  }
  d.exec(plan.commands[1][0], plan.commands[1].slice(1));
  return { ...out, labels: ensureLaneLabels(d) };
}

export function uninstallAgent(d, { dryRun = false } = {}) {
  const plistPath = join(d.home, 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`);
  const command = ['launchctl', 'bootout', `gui/${d.uid()}/${AGENT_LABEL}`];
  const out = { dry_run: dryRun, plist_path: plistPath, commands: [command.join(' ')] };
  if (dryRun) return out;
  try {
    d.exec(command[0], command.slice(1));
  } catch {
    /* not loaded */
  }
  rmSync(plistPath, { force: true });
  return out;
}

// ---------- CLI ----------

export async function main(argv, d = makeRunNowDeps()) {
  const o = parseArgs(argv);
  if (o.cmd === 'tick') return tick(d, { dryRun: o.dryRun });
  if (o.cmd === 'run') return runWrapper(d, o);
  if (o.cmd === 'ensure-labels') return ensureLaneLabels(d, { dryRun: o.dryRun });
  if (o.cmd === 'install-agent') return installAgent(d, { interval: o.interval, dryRun: o.dryRun });
  return uninstallAgent(d, { dryRun: o.dryRun });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const out = await main(process.argv.slice(2));
    console.log(JSON.stringify(out));
    if (out.ok === false) process.exitCode = 1;
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`usage error: ${e.message}`);
      process.exit(2);
    }
    console.error(`run-now failed: ${errText(e)}`);
    process.exit(1);
  }
}
