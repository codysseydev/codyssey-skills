// The lane table: which repos belong to which lane, and the projects-lane.json reader. Split out of
// lanes.mjs so pick-up.mjs can read it without a module cycle (lanes.mjs imports pick-up.mjs).
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const CODYSSEY = 'codysseydev';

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
      repos: ['codyssey-skills', 'codyssey-cli', 'symfony-template', 'laravel-template', 'node-template', 'nestjs-template'].map((n) => own(n, join(codyssey, 'codyssey-skills'))),
    },
    {
      name: 'projects',
      repos: Object.entries(projects).map(([repo, e]) => ({
        repo, checkout: e.checkout, runFolder: e.checkout, brain: e.brain, brainRepo: e.brain_repo,
      })),
    },
  ];
}
