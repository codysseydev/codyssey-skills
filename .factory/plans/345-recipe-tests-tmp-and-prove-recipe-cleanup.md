# 345: Recipe tests and prove-recipe.py leave temp folders and child processes behind

Issue: codysseydev/codyssey-skills#345. Kind: bug fix. Estimate: ~300 changed lines, tests included. Depends on the #353 PR (the leak helper and the factory-onboard test files).

## Cause

Many `playbooks/scripts/*.test.mjs` files call `mkdtempSync` and never remove the folder. `prove-recipe.py` removes its clone in a `finally`, but a SIGTERM or SIGINT of the script skips it, and `run_step` runs `subprocess.run(step["run"], shell=True, timeout=...)` with no session or process group, so a timeout kills only the shell and leaves its children running inside `prove-recipe-*/clean/`.

## Approach

1. Re-measure first. Run each file named in the issue through `tmp-leak-check.mjs` on the base commit and keep only the files that leak. `install.test.mjs` already removes one `install-test-` root in `after`, so it is expected to drop out. The measured list goes in the PR body.
2. For each leaking file: a per-file `after` hook, or a `finally` where a test owns its folder, with `rmSync(dir, { recursive: true, force: true })`. Where a file makes many folders, collect them in one array and remove them in one `after`. Files named in the issue table: `lanes`, `post-merge`, `startup-load`, `test-first`, `trial-decision`, `usage-limit`, `capture-ui`, `run-cost`, `run-now`, `pick-up`, plus the inline removals in `dev-server.test.mjs` (moved into its existing cleanup from #344).
3. `prove-recipe.py`: start each step with `start_new_session=True` (use `Popen`), and on `TimeoutExpired` send `SIGTERM` to the group (`os.killpg`), wait a grace period, then `SIGKILL`. Track the running group in a module variable.
4. `prove-recipe.py`: install SIGTERM and SIGINT handlers in `main()` that kill the running step's group and raise `SystemExit`, so the existing `finally` removes the clone. A SIGKILL of the script itself cannot be handled and stays out of scope.
5. Tests in `test_prove_recipe.py`: a step that spawns a background child and times out leaves no live child (checked by pid); a SIGTERM sent to a running `prove-recipe.py` process removes its `prove-recipe-*` clone and kills the step's children.
6. `.factory/recipe.yml`: wrap the node suites whose files changed in `tmp-leak-check.mjs`. Update `.factory/playbook.md` `## Checks`.

## Failing test first

The step 5 tests, committed alone with the subject `test: failing test for #345`. Command: `python3 -m unittest factory/factory-onboard/tests/test_prove_recipe.py -k signal -k timeout_group`. For the folders, `node playbooks/scripts/tmp-leak-check.mjs -- node --test playbooks/scripts/lanes.test.mjs` fails on the base commit.

## Files

- the leaking test files from step 1 under `playbooks/scripts/`
- `factory/factory-onboard/scripts/prove-recipe.py`, `factory/factory-onboard/tests/test_prove_recipe.py`
- `.factory/recipe.yml`, `.factory/playbook.md` (both flagged by the trusted-commands guard)

## Risks

- `prove-recipe.py` produces the gate evidence for every PR, so a mistake in the process-group change would break proofs. The PR runs the clean-clone proof on itself and on a recipe with a deliberately timing-out step.
- With `start_new_session=True` a Ctrl-C in a terminal no longer reaches the step directly. The SIGINT handler in step 4 is what stops it.

## Out of scope

About fourteen `kanon/` test and script files also call `mkdtempSync`. The issue table does not name them. The PR measures them with the helper and a follow-up issue lists the ones that leak (owner decision).

## Owner decisions made

Listed files only, with the `kanon/` files as a follow-up issue.
