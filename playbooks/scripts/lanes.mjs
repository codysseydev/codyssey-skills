// Lane table for the Run now dispatcher (run-now.mjs): which repos belong to which lane, where each
// repo's checkout and run folder are, and whether a lane holds a live claim lock. The lane prompts in
// scheduled-tasks/ and factory/factory-run keep their own copies of this table for now.
//
// Lanes: backend, frontend, tools, projects. The projects lane is every repo key in
// $FACTORY_HOME/projects-lane.json: {"repos": {"<owner>/<name>": {"checkout", "brain", "brain_repo"}}}.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { classifyLock, inspectLock, locksDir, lockName } from './pick-up.mjs';

const CODYSSEY = 'codysseydev';
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Lock folder regex for one repo: `^<owner>-<name>-[0-9]+$`, same as the lane prompts.
export function lockRegex(repo) {
  return new RegExp(`^${escapeRegex(lockName(repo, ''))}[0-9]+$`);
}

// Reads $FACTORY_HOME/projects-lane.json. Missing file: no repos and no warning. A file that exists
// but does not parse, or has no `repos` object: no repos and one warning. An entry without absolute
// `checkout`, `brain` and `brain_repo` strings is dropped with a warning.
export function readProjectsConfig(stateDir, read = (p) => readFileSync(p, 'utf8'), exists = existsSync) {
  const path = join(stateDir, 'projects-lane.json');
  if (!exists(path)) return { repos: {}, warnings: [] };
  let json;
  try {
    json = JSON.parse(read(path));
  } catch (e) {
    return { repos: {}, warnings: [`projects-lane.json does not parse: ${String(e?.message ?? e).slice(0, 120)}`] };
  }
  if (!json || typeof json.repos !== 'object' || json.repos === null || Array.isArray(json.repos)) {
    return { repos: {}, warnings: ['projects-lane.json has no repos object'] };
  }
  const repos = {};
  const warnings = [];
  for (const [repo, e] of Object.entries(json.repos)) {
    const ok = /^[\w.-]+\/[\w.-]+$/.test(repo)
      && ['checkout', 'brain', 'brain_repo'].every((k) => typeof e?.[k] === 'string' && e[k])
      && isAbsolute(e.checkout) && isAbsolute(e.brain);
    if (ok) repos[repo] = { checkout: e.checkout, brain: e.brain, brain_repo: e.brain_repo };
    else warnings.push(`projects-lane.json entry ${repo} is incomplete`);
  }
  return { repos, warnings };
}

// codyssey = the folder that holds the Codyssey checkouts (~/Code/GitHub/Codyssey).
// Returns [{name, repos: [{repo, checkout, runFolder, brain?, brainRepo?}]}], repo order is the candidate tie-break.
export function buildLanes({ codyssey, projects = {} }) {
  const own = (name, runFolder = join(codyssey, name)) => ({ repo: `${CODYSSEY}/${name}`, checkout: join(codyssey, name), runFolder });
  return [
    { name: 'backend', repos: [own('codyssey')] },
    { name: 'frontend', repos: [own('codyssey-frontend')] },
    {
      name: 'tools',
      repos: ['codyssey-skills', 'codyssey-cli', 'symfony-template'].map((n) => own(n, join(codyssey, 'codyssey-skills'))),
    },
    {
      name: 'projects',
      repos: Object.entries(projects).map(([repo, e]) => ({
        repo, checkout: e.checkout, runFolder: e.checkout, brain: e.brain, brainRepo: e.brain_repo,
      })),
    },
  ];
}

// {lane, entry} for a repo, or undefined when no lane watches it.
export function laneForRepo(lanes, repo) {
  for (const lane of lanes) {
    const entry = lane.repos.find((r) => r.repo.toLowerCase() === repo.toLowerCase());
    if (entry) return { lane, entry };
  }
  return undefined;
}

// The lane's busy lock, or undefined: {name, claimed_at, state, paused_until?}. Busy = a lock of one of
// the lane's repos that classifyLock (pick-up.mjs) calls running or paused, the same as `pick-up.mjs busy`;
// resumable and stale locks do not block, a lane tick handles them. A lock younger than 4 hours with no
// readable claim.json is running, so it is busy: a claim sits in that state between its mkdir and writing
// claim.json. d: {stateDir, now, claudeProjects} as makeDeps returns.
export function liveLaneLock(lane, d, { list = readdirSync, inspect = inspectLock, exists = existsSync } = {}) {
  const dir = locksDir(d);
  if (!exists(dir)) return undefined;
  const regexes = lane.repos.map((r) => lockRegex(r.repo));
  for (const name of list(dir).sort()) {
    if (!regexes.some((re) => re.test(name))) continue;
    const lock = inspect(join(dir, name));
    if (lock.kind === 'gone') continue;
    const { state, stop } = classifyLock(d, lock);
    if (state !== 'running' && state !== 'paused') continue;
    return {
      name,
      state,
      claimed_at: lock.kind === 'readable' ? lock.claim.claimed_at : undefined,
      ...(state === 'paused' ? { paused_until: new Date(stop.resetsAtMs).toISOString() } : {}),
    };
  }
  return undefined;
}
