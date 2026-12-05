# #169: the post-merge gate rerun diffs the merge commit against itself

Issue: codysseydev/codyssey-skills#169
Kind: bug fix
Tier: 3, set by `factory/factory-onboard/scripts/prove-recipe.py`.

All line cites are on origin/main at 7c7c8f3 unless a path says otherwise. The failure-sim cites are in the private clone `codyssey-failure-sim` at f309fb8. The codyssey cites are on its origin/main at da97a37.

## Reading

`Kind: bug fix`. The issue has no `bug` label, so this is read from the text. Its Problem section describes existing behaviour that is wrong: two gates report `pass` and `not-applied` on a real diff, and the issue gives a concrete run (codysseydev/codyssey#977 archive run, PR #1087). Nothing new is asked for. The owner confirms this at plan approval.

## Root cause

A diff-based gate reads `origin/main` as a stand-in for "main before this change". That holds before the merge and is false after it, because `origin/main` is then the merge commit. A gate run at the merge commit diffs the commit against itself and sees 0 changed files.

Three gates read it, and the proof carries the false stand-in into its clone:

- `api-versions` in the codyssey recipe: `php tools/api-versions/check.php origin/main` (codyssey `.factory/recipe.yml:24-25`). The script runs `git diff --name-only <ref>...HEAD` (`tools/api-versions/check.php:35`). With ref = HEAD the merge-base is HEAD and the diff is empty.
- `kanon-catalog-check` in this repo: `node kanon/scripts/catalog.mjs check --base origin/main` (`.factory/recipe.yml:32-33`). `baseIds` reads the catalog at `git merge-base <ref> HEAD` (`kanon/scripts/catalog.mjs:289-297`). With ref = HEAD that is HEAD itself, so no ID can count as removed or changed. This is a third example the issue does not name.
- failure-sim: `--base` defaults to `origin/main` (`lib/gate.mjs:15`, `lib/args.mjs:6`) and the changed files come from `git diff --name-only <base>...HEAD` (`lib/gate.mjs:10`).
- `prove-recipe.py` copies the source repo's `refs/remotes/origin/*` into the clone unchanged (`prove-recipe.py:229-233`, documented at `:14-15`). The stage 8 rerun is a proof at the merge sha (`playbooks/factory.md:160`, `:181`), so every recipe gate that reads `origin/main` sees the merge commit there.

The playbook never tells the run what base to give these gates after the merge (`playbooks/factory.md:181`). `post-merge.mjs facts` prints the parent count and the merge method but no parent sha (`playbooks/scripts/post-merge.mjs:172-182`), so nothing computes the first parent today. It is a plain revspec, `<merge_sha>^1`, and needs no script.

## Chosen fix

Two parts. The first overturns the starting read in one respect: the proof fixes itself without a new flag.

1. `prove-recipe.py` moves `origin/main` in its clone back to the first parent when the commit being proven is already on `origin/main`. After the ref copy (`prove-recipe.py:233`) and before the checkout (`:234`), run `git merge-base --is-ancestor <head> refs/remotes/origin/main` in the clone. When it exits 0 and `<head>^1` resolves, run `git update-ref refs/remotes/origin/main <head>^1` and record `base_moved_to: <sha>` in the evidence. A commit with no parent, or an `origin/main` that does not contain the commit (every pre-merge proof), leaves the clone as it is today. Only `origin/main` is rewritten.
   - Why no `--base` flag: the failing test has to fail on an assertion about the bug, and a new flag would fail it on a usage error at the test-only commit (see Failing test). The issue also says the manual step "is easy to skip", and a default cannot be skipped.
   - Why it is the right default: a commit already contained in `origin/main` adds nothing over `origin/main`, so any diff against `origin/main` is empty by construction. The first parent is the only base that means something.
   - It fixes every recipe gate that reads `origin/main` at once (`api-versions`, `kanon-catalog-check`, any future one), with no recipe edit.
   - Stage 8 step 4 ("Already red") gets the same fix for free. It proves `<merge_sha>^1`, which is an ancestor of `origin/main`, so `origin/main` moves to `<merge_sha>^1^1`, the right base for the parent's own change.
2. `playbooks/factory.md`, stage 8 steps 3 and 4: pass the base to the one gate that runs outside the proof.
   - Step 3 passes `--base <merge_sha>^1` to the failure-sim gate command.
   - Step 4 passes `--base <merge_sha>^1^1` to it.
   - Step 3 also says why (the merge diffs against itself) and adds the sentence the issue asks for: prepare the worktree first, because failure-sim stops with "vendor is missing" in a bare one (`lib/stack.mjs:196-197`).

Squash and merge commit. `^1` is the first parent in both. A squash merge has one parent: main before the PR. A merge commit has two: `^1` is main's tip before the merge and `^2` is the PR head. For a merge commit, `M^1...M` is the PR's own changes, because the merge-base of `M^1` and `M` is `M^1` itself. Both cases give the diff the PR brought.

Rebase merge is not covered. It lands the PR's commits on main one by one, so `M^1` is the previous PR commit and the diff is partial. `post-merge.mjs revert` already stops on a rebase merge (`post-merge.mjs:199-200`). See Open questions.

Stage 8 step 4 is covered by both parts, as above.

## Failing test

Name: `ProveOptionsTest.test_rev_already_on_origin_main_diffs_against_first_parent`, in `factory/factory-onboard/tests/test_prove_recipe.py`.

One command:

```
python3 -m unittest discover -s factory/factory-onboard/tests -p test_prove_recipe.py -k already_on_origin_main
```

Setup, using the file's own `make_repo` and `commit_recipe`:

1. `make_repo(recipe, untracked=False)` with a recipe holding one check, `test "$(git diff --name-only origin/main...HEAD)" = pr-change.txt`.
2. Write `pr-change.txt`, then `git add pr-change.txt` and `git commit` as a second commit `M`. Do not use `git add -A` or `commit_recipe`, because `M` must change only that file. `M` is a squash merge: one parent, the recipe unchanged.
3. `git update-ref refs/remotes/origin/main M` in the source repo. This is the state after `post-merge.mjs facts` has fetched the merge.
4. `code, ev, _ = self.run_script(repo, "--rev", M)`, then `assertEqual(code, 0, ev)` and `assertTrue(ev["steps"][0]["passed"])`. In `ProveOptionsTest` the helper returns three values (`factory/factory-onboard/tests/test_prove_recipe.py:134-140`: `return p.returncode, json.load(f), p`). The recipe has no setup step, so `ev["steps"][0]` is the check row.

Why it fails on an assertion at the test-only commit: the script already accepts `--rev`, so there is no usage error. The clone's `origin/main` is `M`, the check sees an empty diff, the step exits 1, the script exits 1, and `assertEqual(code, 0, ev)` fails with `1 != 0` and the evidence shows the check's command and exit code. That is the bug, stated as an assertion. After the fix `origin/main` is `M^1`, the diff is `pr-change.txt`, and the test passes.

The test-only commit holds this one test. The other tests below land in the fix commit, so the test-first gate sees one failing test commit.

## Files to change

- `factory/factory-onboard/scripts/prove-recipe.py`: the rule above, one helper, the `base_moved_to` evidence field, and a line in the docstring next to `:14-15`.
- `factory/factory-onboard/tests/test_prove_recipe.py`: the failing test (own commit), then in the fix commit:
  - a merge commit (two parents): `origin/main` becomes `M^1` and the check sees only the PR's file;
  - stage 4: `--rev M^1` with `origin/main` = `M` sees the parent's own file;
  - a pre-merge proof (`origin/main` behind the proven commit) keeps `origin/main` and has no `base_moved_to`;
  - a root commit on `origin/main` is left alone.
- `factory/factory-onboard/SKILL.md`: append the rule and the `base_moved_to` field to the last sentence of `:76`, which says `origin/main` in the clone is the source's.
- `playbooks/factory.md`: stage 8 steps 3 and 4 (`:181`, `:182`), as below. Nothing in the failure-sim gate command in stage 5 (`:171`) changes.
- No change to `post-merge.mjs`, the recipes, the lane prompts or the dashboard.

The text of the playbook edits:

- Step 3, after "prepare it as `## Local setup` says": "(a gate that needs prepared state fails in a bare worktree: failure-sim stops with "vendor is missing")". After "run every gate from a clean tree (stage 5 says which).": "Diff-based gates read `origin/main` as their base, and after the merge `origin/main` is `<merge_sha>`, so they diff the merge against itself and pass on an empty diff. The base is the merge commit's first parent, `<merge_sha>^1`, for a squash merge and a merge commit alike. `prove-recipe.py` moves `origin/main` there on its own when `--rev` is already on `origin/main`. Give the failure-sim gate command `--base <merge_sha>^1`."
- Step 4, after "Rerun the gate in a fresh worktree there": ", with the base one commit further back: the failure-sim gate takes `--base <merge_sha>^1^1`, and `prove-recipe.py --rev <merge_sha>^1` moves `origin/main` back by itself".

## Blast radius

The new rule fires for any proof whose `--rev` is already on `origin/main`, not only in stage 8. A `factory-onboard` proof of a checkout that sits on main, or a manual proof of main, now diffs the last commit against its parent. Before, a diff-based check passed on an empty diff there.

Stage 8 now changes what failure-sim and every diff-based recipe gate see. failure-sim gets it through the new `--base` text in stage 8, and the recipe gates get it through `prove-recipe.py`. None of these paths is on the trusted-commands list, so `flagged` stays `[]`, and this line is the disclosure.

## Tier and the trusted-commands guard

Tier 3: `prove-recipe.py` and the test file are code. `playbooks/factory.md`, `SKILL.md` and this plan are lower tiers.

Trusted-commands guard (`playbooks/factory.md:170`): no planned path is on the list. `.factory/recipe.yml`, `.factory/playbook.md`, `.factory/ui-capture.json`, `scheduled-tasks/` and `factory/session/` are not touched, and the stage 5 failure-sim gate command (`:171`) is not edited. The new `--base` text sits in stage 8. `flagged` stays `[]`. The run keeps `flagged: []` per the literal guard list. Blast radius discloses the stage 8 change.

Checks at tier 3: recipe gates from a clean-clone proof, the guard, one independent diff review on the default model, the acceptance run, and the test-first gate. No `## Review` fan-out (the project file names none), no Kanon audit (no root `composer.json`), no dry run (nothing under `factory/bootstrap/`), no UI capture (no `.factory/ui-capture.json`).

## Acceptance checks

Written from the issue text. Each runs from the repo root.

1. The squash-merge case from the issue: the proof of a commit already on `origin/main` diffs against its first parent. At the test-only commit it fails with `1 != 0`. On origin/main the test does not exist and `-k` selects no test.
   ```
   python3 -m unittest discover -s factory/factory-onboard/tests -p test_prove_recipe.py -k already_on_origin_main
   ```
2. The two-parent merge, the stage 4 parent proof, the pre-merge proof and the root commit behave as the plan says, and the existing `prove-recipe` tests still pass.
   ```
   python3 -m unittest discover -s factory/factory-onboard/tests
   ```
3. Stage 8 step 3 names the cause and passes the base to failure-sim. Each prints one line and exits 1 on origin/main.
   ```
   git grep -n -F 'diff the merge against itself' -- playbooks/factory.md
   git grep -n -F -e '--base <merge_sha>^1`' -- playbooks/factory.md
   ```
4. Stage 8 step 4 moves the base one commit back. Prints one line, exits 1 on origin/main.
   ```
   git grep -n -F -e '--base <merge_sha>^1^1' -- playbooks/factory.md
   ```
5. Step 3 says to prepare the worktree because failure-sim needs it. Prints one line, exits 1 on origin/main.
   ```
   git grep -n -F 'failure-sim stops with "vendor is missing"' -- playbooks/factory.md
   ```
6. The proof's new behaviour is documented. Exits 0 after the change and 1 on origin/main.
   ```
   git grep -n -F 'base_moved_to' -- factory/factory-onboard/SKILL.md factory/factory-onboard/scripts/prove-recipe.py
   ```
7. The project playbooks still match pstack's.
   ```
   node <pstack>/skills/poteto-mode/scripts/check-playbooks.mjs
   ```
8. `post-merge.mjs` is untouched and its tests still pass.
   ```
   node --test playbooks/scripts/post-merge.test.mjs
   ```
9. The recipe gates in `.factory/recipe.yml` stay green from a clean-clone proof.

## Diagrams

Triggers checked:

- Two or more actors: not fired. The archive run is the only actor. The tick that starts it and the owner who reads the result are unchanged.
- New status or transitions: not fired.
- Flow across two or more modules or repos: fired. The base ref travels from the playbook through `prove-recipe.py` (this repo) and failure-sim (a private repo) to gate commands that live in the product repo's recipe (codyssey) and in this repo's recipe.
- New external system or journey: not fired.

```mermaid
sequenceDiagram
  participant Run as Archive run (playbooks/factory.md stage 8)
  participant Git as Checkout (origin/main = merge commit M)
  participant Proof as prove-recipe.py
  participant Clone as Clean clone at M
  participant Gates as Recipe gates (api-versions, kanon-catalog-check)
  participant Sim as failure-sim gate

  Run->>Git: facts, fetch, tree_equals_head is false
  Run->>Proof: --rev M
  Proof->>Clone: clone, copy origin/* refs (origin/main = M)
  Proof->>Clone: M is on origin/main, so origin/main := M^1
  Proof->>Gates: run each check at M
  Gates->>Clone: git diff origin/main...HEAD sees the PR's files
  Run->>Sim: gate --base M^1
  Sim->>Git: git diff M^1...HEAD sees the PR's files
  Note over Run,Sim: step 4 repeats this at M^1 with bases M^1^1
```

## Event model and brain

Event model: no journey change, because the vault's journey files (`codyssey-docs/Architecture/event-model-generator/f01.py` to `f12.py`) draw the learner product, none covers the factory's post-merge check, and this change adds no event, command or view to any journey. No vault edit and no board sync (`codyssey-docs/CLAUDE.md:167-169`). The row for `Ideas/Software Factory Build Log.md` is added at archive (stage 8), as for #163.

## Open questions

Only what the code cannot settle. Each has a default the plan already takes.

1. Add an explicit `--base REF` flag to `prove-recipe.py` as well?
   - (a) No, the default is enough. Recommended: one mechanism, nothing to forget.
   - (b) Add `--base REF` that overrides the default, for a base the default cannot guess (a rebase merge). Costs a second path and its tests.
   - (c) Flag only, no default. Rejected here: the failing test would fail on a usage error, and the step can be skipped again.
2. Rebase merges, where `<merge_sha>^1` is the previous PR commit and the diff is partial.
   - (a) Leave it and say so in `## Not covered`. Recommended: the revert path already refuses rebase (`post-merge.mjs:199-200`) and the issue's evidence is a squash merge.
   - (b) Add a `base_sha` to `facts` (`<merge_sha>~<PR commit count>` for a rebase) and use it in both parts. A script change, tier 3, and needs the PR commit count from `countPrCommits` (`post-merge.mjs:128-131`).
3. Which remote-tracking branch the proof rewrites.
   - (a) `origin/main` only. Recommended: every recipe and the factory's own docs use `origin/main`.
   - (b) Every `origin/*` branch that contains the proven commit. More general, and it rewrites refs no gate reads.

## Not covered

- Rebase merges (question 2).
- A repo whose base branch is not `main`.
- A merge commit's own conflict resolution is part of `M^1...M`, so it is checked. Changes that main gained between the PR's merge-base and `M^1` are not in the diff, which is intended.
