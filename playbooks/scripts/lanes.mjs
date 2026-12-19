// Lane table for the Run now dispatcher (run-now.mjs): which repos belong to which lane, where each
// repo's checkout and run folder are, and whether a lane holds a live claim lock. The lane prompts in
// scheduled-tasks/ and factory/factory-run keep their own copies of this table for now.
//
// Lanes: backend, frontend, tools, projects. The projects lane is every repo key in
// $FACTORY_HOME/projects-lane.json: {"repos": {"<owner>/<name>": {"checkout", "brain", "brain_repo"}}}.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { classifyLock, inspectLock, locksDir, lockName } from './pick-up.mjs';
export { buildLanes, readProjectsConfig } from './lane-table.mjs';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Lock folder regex for one repo: `^<owner>-<name>-[0-9]+$`, same as the lane prompts.
export function lockRegex(repo) {
  return new RegExp(`^${escapeRegex(lockName(repo, ''))}[0-9]+$`);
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
