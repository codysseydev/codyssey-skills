---
name: factory-onboard
description: Write or update a repository's `.factory/recipe.yml` (setup, checks, teardown) and its `.factory/playbook.md` (the project file the factory playbook reads), prove the recipe from a clean clone, and open a PR with both. Use on a fresh bootstrap repo or on a client repo the factory will work in, and whenever the gate commands or the toolchain changed. Not for writing application code or fixing failing tests.
---

# Factory onboard

Give a repository a recipe the factory can run: how to set it up, which checks gate a change, and how to tear it down. Then prove the recipe from a clean copy, so "it works on my machine" is not the evidence. Next to the recipe goes `.factory/playbook.md`, the project file the factory playbook reads at pick-up: how this repo reviews, scaffolds, sets up and cleans up.

## Inputs

- The repository path.
- Mode: normal (open a PR) or dry run (commit the recipe and the playbook on the current branch, open nothing).

## The recipe

`.factory/recipe.yml`, in exactly this shape:

```
version: 1
setup:
  - name: <id>
    run: <one-line shell command, run from the repo root>
checks:
  - name: <id>
    run: <command>
teardown:
  - name: <id>
    run: <command>
```

- Names match `[A-Za-z0-9][A-Za-z0-9_.-]*` and are unique within a section.
- Values are plain or quoted one-liners. No block scalars, no lists, no anchors, no extra keys.
- Put several commands on one line with `&&`, or move them into a script in the repo and call it.
- `setup` and `teardown` may be `[]`. `checks` needs at least one step.
- Setup steps run in order and the first failure stops the run. Checks run in order. Teardown always runs.

A stack pack from `bootstrap` (Laravel, Symfony, Node or Next.js) writes this file for a fresh repo. For any other repo, write it from what the repo already says.

## The project file

`.factory/playbook.md` has a `# Factory project file: <repo>` title, a one-paragraph intro, and seven `## ` sections in this order. `<repo>` is the repo name from the `origin` URL, or the folder name when `origin` is missing or is not an `owner/repo` URL. The meanings are in `playbooks/factory.md` under "Project file".

1. `## Checks`: the gates. With a recipe, one line names `.factory/recipe.yml` as the gate source, then only the gates the recipe lacks. Without a recipe, a `| Gate | Command |` table.
2. `## Review`: the reviewer skill and rule pack, and how to confirm the fan-out ran.
3. `## Scaffolding`: scaffolding commands and the implementer agent.
4. `## Local setup`: how to prepare the one worktree.
5. `## Cleanup`: what archive removes.
6. `## Notes`: anything else run-specific.
7. `## Post-merge`: the deploy check run name on main commits and the Sentry `org/project`, each `none` when the repo has none. The deploy check is never a GitHub Actions job, because the factory never uses GitHub Actions: the archive run ignores check runs from the `github-actions` app and reports a name that only Actions runs carry as not exercised, naming the check and the reason `github-actions` in the archived summary. If the repo's only deploy signal is an Actions workflow, write `none`. The starter writes an explanation, `- Deploy check: none`, `- Sentry: none` and a `- Failure simulator:` line saying the failure simulator covers the repo only after an owner change in codysseydev/codyssey-failure-sim.

A section with nothing to say keeps its heading and the line `None yet.`. `## Post-merge` keeps its two `none` lines instead.

`scripts/write-playbook.py` writes the starter from facts it reads mechanically: the recipe, `package.json` and `composer.json` scripts, `.claude/skills`, `.claude/agents` and `.ai/rules/`. You then refine it from the README, `docs/`, `CLAUDE.md` and any workflow files. State only what the repo says.

An existing playbook is kept. The script never rewrites its text. It appends any missing section with `None yet.` and prints JSON with `unresolved`: backticked repo paths that do not exist, and backticked `pnpm`, `npm run`, `yarn` or `composer` scripts that are not in `package.json` or `composer.json`. Check each listed item first. A path in another repo, or one that is named as absent, is correct as written. Change a line only when the repo, the README, `docs/` or a workflow file shows it drifted. Leave the intro, run notes and every other line as written.

## Steps

1. Read the repo's `README`, `composer.json` or `package.json` scripts, `Makefile`, any `CONTRIBUTING` or `docs/` setup page, and its workflow files (`.github/workflows/`, `.gitlab-ci.yml`, or the equivalent). Workflow files are a source of gate commands only. Never run, trigger or wait for GitHub Actions, and never add a workflow to a repo that has none. The proof in step 8 is the evidence.
2. If `.factory/recipe.yml` exists, keep every step that still matches the documented gates (workflow files, scripts, docs). Change only what drifted.
3. Setup steps install dependencies and prepare the app the way a new developer would on a clean machine. Use the ones the stack has: copy the env file, install, generate keys, migrate, build assets.
4. Checks are the commands the repo uses to decide a change is good: tests, static analysis, architecture rules, formatting. Copy them from the workflow files, scripts and docs, do not invent new ones. One check per command, so a failure names the check.
5. Teardown stops anything setup started (containers, servers). Leave it `[]` when setup starts nothing.
6. Write the project file: `python3 ~/.claude/skills/factory-onboard/scripts/write-playbook.py <repo>`. Refine its sections from the README, `docs/`, `CLAUDE.md` and any workflow files. If the file already existed, change only the lines in `unresolved` and other drifted facts. Then run it again with `--check`, which fails when the file or any of the seven headings is missing.
7. Commit the recipe and the playbook together. The proof clones `HEAD`, so an uncommitted recipe is refused.
8. Prove the recipe: `python3 ~/.claude/skills/factory-onboard/scripts/prove-recipe.py <repo> --out recipe-evidence.json`. Fix the recipe, commit, and prove again until it passes. Add `--keep-going` to see every failing check in one run. `prove-recipe.py` checks the recipe only. The playbook check is the `--check` run in step 6.
9. Open a PR with the recipe, the playbook and the evidence summarized in the description: head sha, each step with its exit code and duration. List `.factory/recipe.yml` and `.factory/playbook.md` together, and say a human reads both, because an edit to either can change what the gates run. In a dry run, stop after the commit and report the same summary.

If a check fails because the repo itself is broken (the tests fail on a clean clone), do not weaken the recipe. Report the failure with the output tail and stop.

## What the proof does

`scripts/prove-recipe.py` runs `git clone` of the local repo into a temp directory, so `vendor/`, `node_modules/`, `.env` and untracked files are gone. It runs the steps with `shell=True` from the clone's root, then prints JSON and writes it to `--out`: repo, head sha, `clean: true`, each step's phase, name, command, exit code, duration and output tail, and an overall `passed`. Exit code 0 only when everything passed, 1 when a step failed, 2 when the recipe is missing, uncommitted or malformed. Each step runs in its own process group: a timeout sends SIGTERM to the group, then SIGKILL after a grace period, and waits until the group is gone. SIGTERM, SIGINT or SIGHUP sent to the script stops the running step's group the same way, skips the remaining setup and checks, still runs the teardown steps, removes the clone and exits with 128 plus the signal's number (the first one), without printing evidence or writing `--out` or `--gates-out`. One signal does not bound the teardown: each teardown step may run up to its `--timeout`, and a second signal while teardown runs stops the teardown's group and goes straight to removing the clone. SIGKILL of the script cannot be handled: it leaves the running step and the clone behind, and because steps run in their own session they no longer die with the script. A step that exits 0 can leave a child running in its group, and the group is not stopped when the step ends, so a server started in setup stays up for the checks. After teardown, and before the clone is removed, every step's process group still alive is stopped (SIGTERM, then SIGKILL after the grace period), also with `--keep-copy`. That stop does not change the result or the exit code. The evidence lists those steps in `stopped_after_teardown` as `<phase>:<name>`, and has no such key when nothing was stopped. A child that calls `setsid` itself leaves the group and is not stopped.

Options: `--rev REV` (the commit to prove, default `HEAD`; the evidence `head` is the full sha), `--base REV` (sets the clone's `origin/main` to `REV` instead, for a proof after a rebase merge, where the commit before the PR is more than one commit back; exit 2 if `REV` does not resolve), `--keep-going`, `--timeout SECONDS` per step (default 1800), `--keep-copy` to leave the clean copy for debugging, `--workdir DIR` (parent folder for the temp clone, for when `TMPDIR` is not writable), `--gates-out FILE` (writes `{ head_sha, gates }` in the dashboard evidence shape: one row per step, checks keep their recipe name, setup and teardown rows are `setup:<name>` and `teardown:<name>`, a check that did not run is `not_exercised` with exit code -1). `--gates-out` writes no file when the proof errors before any step. It also accepts a linked worktree path as `REPO`. The source repo's `refs/remotes/origin/*` are copied into the clone, so `origin/main` there is the source's `origin/main`, except when `--rev` is already on `origin/main` (the proof after a merge): then `origin/main` in the clone is moved to `--rev`'s first parent, so a diff-based check sees the change `--rev` brought and not an empty diff, and the evidence has `base_moved_to` with that sha. A commit with no parent is left as it is.

## Trusted commands

The gates depend on the recipe, so the recipe is trusted input. A PR that edits `.factory/recipe.yml`, `.factory/playbook.md`, the phpstan, phparkitect, phpunit, rector, PHP CS Fixer (`.php-cs-fixer.dist.php`) or Pint (`pint.json`) configs, the Vite+ config (`vite.config.ts`, which holds the Oxlint, Oxfmt and Vitest config), the TypeScript configs (`tsconfig.json`, `tsconfig.scripts.json`), `knip.json`, `playwright.config.ts`, the Vitest setup file (`tests/setup.ts`), the size budget (`scripts/size-budget.ts`, `scripts/lib/sizeBudget.ts`, `scripts/size-budget.baseline.json`), the architecture guard with its rows and allowlists (`src/lib/tests/architectureRules.test.ts`, `src/lib/tests/guard*.ts`), the pnpm settings (`pnpm-workspace.yaml`, where `scriptShell` can make every `pnpm` check pass without running it), the Node stack's Oxlint (`.oxlintrc.json`), Prettier (`.prettierrc.json`, `.prettierignore`) and Vitest (`vitest.config.ts`) configs, its architecture guard (`test/architectureRules.test.ts`), the Compose file of its test database (`docker-compose.factory.yml`), its Kanon copies (`.claude/skills/`) and its audit mode (`.ai/kanon.yml`), composer or `package.json` scripts, `.ai/rules/` or workflow files, which list gate commands, can switch off a gate, so a human reads it carefully before merge. Say so in the PR description when your change touches any of them.

## Return

The recipe path, the playbook path, the evidence file, pass or fail with the failing step, and the PR link (or the commit hash in a dry run).
