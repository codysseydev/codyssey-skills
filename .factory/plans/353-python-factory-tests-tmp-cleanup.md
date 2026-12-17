# 353: Python factory tests leave tmp* folders in $TMPDIR

Issue: codysseydev/codyssey-skills#353. Kind: bug fix. Estimate: ~170 changed lines, tests included.

## Cause

`test_prove_recipe.py`, `test_write_playbook.py` and `test_bootstrap.py` call `tempfile.mkdtemp()` with no prefix and never remove the result. Call sites on the base commit: `test_prove_recipe.py` lines 26, 135, 143, 153, 239, 243, 250; `test_write_playbook.py` line 23; `test_bootstrap.py` line 46.

## Approach

1. Give each call a prefix: `prove-recipe-test-`, `write-playbook-test-`, `bootstrap-test-`.
2. Register removal at the call. In the two module-level `make_repo` helpers use `unittest.addModuleCleanup(shutil.rmtree, d, True)`, so the 46 call sites keep their signature (owner decision, see below). In `test_bootstrap.py` use `self.addCleanup(shutil.rmtree, self.tmp, True)` in `setUp`. For the bare `os.path.join(tempfile.mkdtemp(), ...)` calls in `test_prove_recipe.py`, create the folder through a small helper that registers the same cleanup.
3. New helper `playbooks/scripts/tmp-leak-check.mjs`: `node playbooks/scripts/tmp-leak-check.mjs -- <command...>`. It creates a private empty folder, runs the command with `TMPDIR`, `TMP` and `TEMP` set to it, lists what is left in the folder afterwards, removes it, prints `{ "leaked": [names] }`, and exits with the command's own code when that is non-zero, else 1 when anything leaked, else 0. Exit 2 for usage errors. A private folder, not a before/after count, because other sessions run the same suites on this machine at the same time (owner decision, see below).
4. `playbooks/scripts/tmp-leak-check.test.mjs` proves the helper: a command that leaves a folder fails and names it, a clean command passes, a failing command keeps its exit code, and the private folder is removed in every case.
5. `.factory/recipe.yml`: wrap `bootstrap-tests` and `factory-onboard-tests` in the helper, and add a `tmp-leak-check-tests` check. Update `.factory/playbook.md` `## Checks` in the same change.

## Failing test first

The helper's test file, committed alone with the subject `test: failing test for #353`, plus a recipe-level proof run by hand on the base commit: `node playbooks/scripts/tmp-leak-check.mjs -- python3 -m unittest discover -s factory/bootstrap/tests` reports the leaked `tmp*` folders before the fix.

## Files

- `factory/factory-onboard/tests/test_prove_recipe.py`, `factory/factory-onboard/tests/test_write_playbook.py`, `factory/bootstrap/tests/test_bootstrap.py`
- `playbooks/scripts/tmp-leak-check.mjs`, `playbooks/scripts/tmp-leak-check.test.mjs`
- `.factory/recipe.yml`, `.factory/playbook.md` (both flagged by the trusted-commands guard)

## Risks

- A private `TMPDIR` is a longer path than a shared one. Tests that put a unix socket in it could hit the path limit. None of the wrapped suites does.
- `addModuleCleanup` removes folders when the module finishes, not after each test. About 57 folders stay for the length of one run.

## Out of scope

`factory/event-model/tests/test_engine.py` and `kanon/standards-discovery/tests/` also call `mkdtemp`. They are not named by #353. They get a follow-up issue if the helper shows they leak.

## Owner decisions made

Private `TMPDIR` per run, not a before/after count. `addModuleCleanup`, not a test case passed into `make_repo`.
