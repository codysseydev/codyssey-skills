# Factory project file: codyssey-skills

Holds codyssey-skills' specifics for the factory playbook in codysseydev/codyssey-skills (playbooks/factory.md). `factory-onboard` wrote the first version from the repo. A PR that changes a check command or the local setup updates this file in the same change.

## Checks

The gates are the checks in `.factory/recipe.yml`: `pick-up-tests`, `post-merge-tests`, `capture-ui-tests`, `dev-server-tests`, `trial-decision-tests`, `test-first-tests`, `tmp-leak-check-tests`, `bootstrap-tests`, `event-model-tests`, `factory-onboard-tests`, `standards-discovery-tests`, `install-tests`, `startup-load-tests`, `run-now-tests`, `run-cost-tests`, `usage-limit-tests`, `kanon-proof-tests`, `kanon-catalog-check`, `kanon-catalog-tests`, `kanon-skills-check`, `kanon-skills-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-explain-tests`, `typescript-kanon-entries-tests`, `kanon-compile-tests` and `kanon-compile-prove`. All but `kanon-catalog-check`, `kanon-skills-check` and `kanon-compile-prove` are the test files the repo ships; `kanon-catalog-check` is a data check that runs `kanon/scripts/catalog.mjs check` on the Kanon catalog, `kanon-skills-check` is a data check that runs `kanon/scripts/skills.mjs check` on the front matter and the paths of every `SKILL.md`, and `kanon-compile-prove` runs `kanon/kanon-compile/scripts/compile.mjs prove`, which proves each PHPArkitect, PHPStan and Deptrac check on its catalog examples. `pick-up-tests`, `post-merge-tests`, `capture-ui-tests`, `dev-server-tests`, `trial-decision-tests`, `test-first-tests`, `startup-load-tests`, `run-now-tests`, `run-cost-tests`, `usage-limit-tests`, `kanon-proof-tests`, `bootstrap-tests` and `factory-onboard-tests` run under `playbooks/scripts/tmp-leak-check.mjs`, which gives the suite a private `TMPDIR` and fails the check when it leaves a folder or file in it. `tmp-leak-check-tests` runs the helper's own tests, which include a run of both Python suites and of each recipe test file that makes temp folders (those above plus `lanes.test.mjs`) under the helper. The repo has no `.github/workflows/`, no `package.json` and no `pyproject.toml`, and configures no linter, so there are no workflow files to take commands from. These local runs are the gates. The factory does not use GitHub Actions. Gates the recipe lacks:

None yet.

Before a PR of this repo merges, by whoever merges it, factory run or not, `node playbooks/scripts/kanon-proof.mjs` decides from the changed paths whether the full Kanon proof is needed and runs it. It runs once, on the commit to be merged. For a PR from a fork, or whose author is not an OWNER, MEMBER or COLLABORATOR, do not run the script or the recipe, `--decide` included, until the owner has read the whole diff of that commit, the scripts included, because both run the PR's own code. A full recipe run at that same head counts as the proof when `kanon-compile-prove` passed there and `kanon-proof.mjs --decide` exits 0. A new commit needs a new proof, and so does a change on main under `kanon/catalog/`, `kanon/kanon-compile/` or `kanon/scripts/fixtures/`. `compile.mjs prove --only <ID,ID>` is quick feedback while working and never replaces it, because it does not check the other rules against the changed examples. When PHP, Composer, npm or the network is missing the script fails and names it, and the PR does not merge until it passes. The repo has no GitHub Actions, so nothing enforces this for a PR merged by hand.

## Review

None yet. The repo has no `.claude/skills` reviewer and no `.ai/rules/`.

## Scaffolding

None yet.

## Local setup

The recipe has one setup step, `kanon-compile-deps`, which runs `composer install` in `kanon/kanon-compile` (PHPArkitect, PHPStan with spaze/phpstan-disallowed-calls, and Deptrac) and needs the network on its first run. `kanon-compile-prove` also needs the network on every run, for the pinned `oxlint` that `compile.mjs prove` installs into a scratch folder with `npm install --prefix`. The checks need `node` 22.18 or newer, or 24.2 or newer (for `node --test`; `kanon-catalog-check` and `kanon-skills-check` fail on an older Node), `python3`, and PHP 8.5 or newer with Composer, and no `.env` file or services. `kanon-compile-prove` fails, and says why, when PHP or a tool under `kanon/kanon-compile/vendor/bin/` is missing. A full run takes about two minutes. A failed setup step leaves every gate not exercised, not only `kanon-compile-prove`. `kanon-catalog-check` also needs `git` and an `origin/main` ref in the checkout, because it reads the base IDs at the merge-base with `origin/main`. The check compares against the `origin` remote's main, so a clone of a fork compares against the fork's main. The checkout must be a full clone: in a shallow clone that lacks the common ancestor, the check falls back to the `origin/main` tip, which can fail a branch that is behind main.

## Cleanup

Setup starts no containers or servers. Nothing to remove.

## Notes

- `factory/event-model/scripts/lint.py` lints event models, not this repo's code, so it is not a gate.
- The factory runs the installed copies, not this repo: `~/.agents/playbooks/`, the six factory skills, `standards-discovery` and the thirteen Kanon skills (`core-kanon`, `laravel-kanon`, `laravel-kanon-audit`, `php-kanon`, `symfony-kanon`, `nextjs-kanon`, `nextjs-kanon-audit`, `typescript-kanon`, `node-kanon`, `kanon-pr-audit`, `kanon-codebase-audit`, `kanon-drift`, `kanon-explain`) in `~/.claude/skills/`, the lane prompts in `~/.claude/scheduled-tasks/`, and the session profile in `~/.factory/session/`. `node playbooks/scripts/install.mjs --source <checkout>` syncs them from `origin/main` (README "Install"), and the scheduled pick-up runs it before `claim` when the factory is armed. A merged change to `playbooks/`, `factory/`, `kanon/standards-discovery/`, `kanon/core-kanon/`, `kanon/laravel-kanon/`, `kanon/laravel-kanon-audit/`, `kanon/php-kanon/`, `kanon/symfony-kanon/`, `kanon/nextjs-kanon/`, `kanon/nextjs-kanon-audit/`, `kanon/typescript-kanon/`, `kanon/node-kanon/`, `kanon/kanon-pr-audit/`, `kanon/kanon-codebase-audit/`, `kanon/kanon-drift/`, `kanon/kanon-explain/` or `scheduled-tasks/` takes effect on the next install, not at merge. The install never deletes, so a file removed from the repo stays installed, with one exception: it deletes `laravel-kanon/references/php-core.md` and `laravel-kanon/references/reliability.md` from an installed `laravel-kanon` (the files moved to `php-kanon`). It prunes nothing else. An install can be refused for as long as any lane holds a running claim lock (#82), so a change can lag several ticks. A run on this repo edits its worktree, never the installed copies.

## Post-merge

The archive run checks main after the PR merges. This repo ships no deployed service, so there is nothing to watch.

- Deploy check: none
- Sentry: none
