# Plan for #112, #113, #75 and #120, factory playbook fixes

Issues codysseydev/codyssey-skills#112, #113, #75 and #120. Base origin/main 28afce8 (approved against 99bd2e6, rechecked 2026-12-03, see `## Changes since approval`). Branch `factory/113`. One plan, one PR.

Kind (proposed, the owner confirms):

- #112: feature (changes a counting rule, no fault in a rule that was meant to hold)
- #113: bug fix (the playbook reads a good read as failed)
- #75: bug fix (merge-ready is reported while review or merge state blocks)
- #120: feature

## Goal

- #112. A run no longer counts the `plan-approved` label swap or a "merge it" instruction as an answer outside questions, because the dashboard already counts those stops as approvals.
- #113. A run tells "the issue has no events" (failed read) from "the issue has events, none with `owner_count`" (good read, start from zero).
- #75. The factory babysit holds merge-ready on `CHANGES_REQUESTED`, `BLOCKED` and `UNKNOWN`, and says what to do with a `merged` or `closed` watcher row, without stopping stage 8's archive flow.
- #120. `pint.json` is on both trusted-commands lists.

## Data shape

Prose only. Three edits in `playbooks/factory.md` (stage 5 guard line 169, "Counting the owner" lines 218 to 235, the babysit item line 255) and one in `factory/factory-onboard/SKILL.md` (line 80). The one code-like change is the owner-count pipeline's printed shape, `{"events": <n>, "owner_count": <value or null>}`.

## Decisions already made

- #112: option 1, "Stop counting in playbook" (owner, 2026-11-26). The dashboard metric (`src/lib/metrics.ts` in the dashboard repo) stays as it is. This plan does not touch the dashboard.

## Change

### `playbooks/factory.md`, "Counting the owner" (#112 and #113 together)

The section is edited once, with both changes. Other places in the file that name label swaps or "merge it" as owner answers: none. A search for `label swap`, `merge it`, `outside questions` and `answers_outside` finds line 223 (the list), line 227 (the summary format), line 208 (the field name), line 235 (Run 1's reference total), and line 62 (`label swaps` as a haiku step in the model table, a different meaning, not edited). The field name stays. Run 1's total (3 answers outside questions) was counted under the old rule, so it stays as a historical figure.

1. Line 223, old:

```
- Answers given outside questions: label swaps, "merge it" instructions.
```

new:

```
- Answers given outside questions, for example the owner's PR comments when removing `needs-pr-read`. The `plan-approved` label swap and a "merge it" instruction are not counted: the dashboard already counts those two stops as approvals.
```

2. Line 227, the paragraph's tail. Old, from "Zero when the issue has none." to the colon:

```
Zero when the issue has none. A `null` is a failed read when the action is `implement` or `archive`, or the attempt is above 1, because an earlier run already sent events with `owner_count`. It reads them in a `factory-shell` subagent that runs the block below with `set -o pipefail`. The URL and token default as shown, the same defaults `pick-up.mjs` uses, and the token is never printed or logged. The pipeline prints the last `owner_count` as JSON, or `null` when the issue has none, and exits non-zero on a failed request or a response without an `events` array:
```

new:

```
Zero when the issue has none. It reads the totals in a `factory-shell` subagent that runs the block below with `set -o pipefail`. The URL and token default as shown, the same defaults `pick-up.mjs` uses, and the token is never printed or logged. The pipeline prints `{"events": <n>, "owner_count": <value or null>}`. `events` is how many stage events the issue has. `owner_count` is the last one any event carries, or `null` when none does. It exits non-zero on a failed request or a response without an `events` array. On `implement`, `archive` or an attempt above 1, an earlier run already sent events, so `events: 0` is a failed read, as is a non-zero exit. Events present with no `owner_count` (they predate it) are a good read: start from zero.
```

3. Lines 229 to 233, the pipeline (the `node -e` line is 232). Only the `console.log` argument changes. Old: `console.log(JSON.stringify(c?c.owner_count:null))`. New: `console.log(JSON.stringify({events:e.length,owner_count:c?c.owner_count:null}))`.

4. Line 235, old, the first sentence:

```
When the read fails (a non-zero exit), the run sends no `owner_count` until a read succeeds, keeps its own entries, and says so in the summary.
```

new:

```
When the read fails (a non-zero exit, or `events: 0` where line 227 makes that a failure), the run sends no `owner_count` until a read succeeds, keeps its own entries, and says so in the summary. A run whose reads all fail writes the summary line as `Owner count (not in the dashboard total): <m> manual steps, <a> answers outside questions, <r> question rounds, <q> questions.`
```

The rest of line 235 stays.

### `playbooks/factory.md`, babysit item (#75), line 255

The anchor `**In** "On GitHub, status comes from the watcher at"` stays word for word. The sentence about the three gates and the last sentence change. The middle (flags, exit 7 fallback) stays, except the fallback's `gh pr view` fields.

Facts the text rests on (pstack 0.9.143, `skills/poteto-mode/scripts/watch-pr/`, newest in the cache and identical in the marketplace copy):

- The watcher prints JSON by default, `--pretty` for text. A STATUS verdict holds `rows`, each a snapshot with a `kind` of `open`, `merged` or `closed` (`types.ts:185-190`).
- `policy.ts:176-179` (`readSnapshot`): returns `{ kind: "merged", context, facts }` when `facts.state` is `MERGED` or `mergedAt` is set, and `{ kind: "closed", context, facts }` when `state` is `CLOSED`, before it reads threads or checks. Those two rows have no `threads` and no `ci`.
- `render.ts:40-41` (`mergeCell`, `--pretty` only): `✅ merged` and `❌ closed`; `ciCell` and `reviewCell` print a dash for them (`render.ts:5`, `render.ts:27`).
- `policy.ts:291-300` (`gateReason`): `merged` has no reason, `closed` is `closed-without-merge`, `CHANGES_REQUESTED` is `changes-requested`, `REVIEW_REQUIRED` is `review-required`. `render.ts:51-53` prints `mergeStateStatus` UNKNOWN as "mergeability unknown" and BLOCKED as "blocked".

Old, from "From each row read only three gates" to the end of the item:

```
From each row read only three gates, a conflict (`facts.mergeable` is `CONFLICTING` or `facts.mergeStateStatus` is `DIRTY`), open `threads`, and behind-base (`facts.mergeStateStatus` is `BEHIND`). Ignore the row's `ci` field. When the watcher exits non-zero, for example 7 with a `checks-unavailable` failure, the status read failed, not the PR. Read `mergeable`, `mergeStateStatus` and `headRefOid` with `gh pr view <pr> --json mergeable,mergeStateStatus,headRefOid`, read the unresolved review threads (`isResolved` false) with `gh api graphql`, and apply the same gates. In `drive` mode, merge-ready means none of the three gates is open, `mergeable` is `MERGEABLE` so a still-computing `UNKNOWN` is not ready, and the stage 5 evidence was taken at the PR's current head commit.
```

New:

```
Read each row's `kind` first. A `merged` row means the PR is done and there is nothing to babysit: the row has no `threads` or `ci`, so drop that PR and go on with the run's next step. For an old-flow archive PR (the stage 8 fallback) that step is the stage 8 clean-up, then sending `archived` once nothing else is pending for the owner. A `closed` row means the PR was closed without merging, and it also has no `threads` or `ci`: stop babysitting that PR and report it in the run's final message. A closed old-flow archive PR leaves the plan unarchived, so stage 8 does not send `archived` while it is closed. For an `open` row read three gates, a conflict (`facts.mergeable` is `CONFLICTING` or `facts.mergeStateStatus` is `DIRTY`), open `threads`, and behind-base (`facts.mergeStateStatus` is `BEHIND`). Ignore the row's `ci` field. When the watcher exits non-zero, for example 7 with a `checks-unavailable` failure, the status read failed, not the PR. Read `state`, `mergeable`, `mergeStateStatus`, `reviewDecision` and `headRefOid` with `gh pr view <pr> --json state,mergeable,mergeStateStatus,reviewDecision,headRefOid`, read the unresolved review threads (`isResolved` false) with `gh api graphql`, and apply the same rules (`state` `MERGED` or `CLOSED` is the `merged` or `closed` row). In `drive` mode, merge-ready means none of the three gates is open, `facts.mergeable` is `MERGEABLE`, `facts.mergeStateStatus` is neither `UNKNOWN` (still computing, read again) nor `BLOCKED`, `facts.reviewDecision` is not `CHANGES_REQUESTED`, and the stage 5 evidence was taken at the PR's current head commit. A `BLOCKED` or `CHANGES_REQUESTED` PR waits on the owner or the reviewer: the run reports which one holds merge-ready and does not act on it.
```

### `playbooks/factory.md` line 169 and `factory/factory-onboard/SKILL.md` line 80 (#120)

`playbooks/factory.md:169`, old: `phpstan, phparkitect, phpunit, rector or PHP CS Fixer (`.php-cs-fixer.dist.php`) configs`. New: `phpstan, phparkitect, phpunit, rector, PHP CS Fixer (`.php-cs-fixer.dist.php`) or Pint (`pint.json`) configs`.

`factory/factory-onboard/SKILL.md:80`, old: `the phpstan, phparkitect, phpunit, rector or PHP CS Fixer (`.php-cs-fixer.dist.php`) configs`. New: `the phpstan, phparkitect, phpunit, rector, PHP CS Fixer (`.php-cs-fixer.dist.php`) or Pint (`pint.json`) configs`.

No other file lists these configs. `kanon/standards-discovery/scripts/inventory.py:48` already matches `pint.json` as a linter file, and is a different list.

## Tests, one per acceptance criterion

No test reads `factory.md` prose or runs the owner-count snippet. The bug-fix issues get `test-first` rows with `--none`, plus recorded probes.

| # | Issue | Criterion | Check |
|---|---|---|---|
| 1 | #112 | "Counting the owner" no longer counts the `plan-approved` swap or "merge it" | Read the new line 223. `git grep -n 'label swaps, "merge it"' -- playbooks/factory.md` returns nothing (plain `label swaps` still matches the model table at line 62). Dashboard unchanged: the diff touches no file outside this repo. |
| 2 | #113 | `events: 0` is the only failed read; events without `owner_count` start from zero | Probe P3: new pipeline on codysseydev/codyssey-skills issues 9 and 17 prints `{"events":8,"owner_count":null}` and `{"events":1,"owner_count":null}`, exit 0. Run the snippet text from the edited file, not a copy. Gate row: `test-first --none "no test reads factory.md prose or runs the owner-count snippet"`. |
| 3 | #113 | Minor items: "reads the totals", the all-reads-failed summary line | Read the new lines 227 and 235. |
| 4 | #75 | The babysit holds merge-ready on `CHANGES_REQUESTED`, `BLOCKED`, `UNKNOWN`; says what a `merged` or `closed` row means; stage 8 still sends `archived` after a merged old-flow archive PR | Read the new item against the facts above. `check-playbooks.mjs` exits 0 with it and 1 when the anchor is altered (P1). Gate row: `test-first --none "prose rule in a playbook, no test reads it"`. |
| 5 | #120 | Both lists name `pint.json` | `git grep -n 'pint.json' -- playbooks/factory.md factory/factory-onboard/SKILL.md` prints both lines. |
| 6 | all | Tests pass per `.factory/recipe.yml` | The 15 recipe checks at the head commit, clean tree (stage 5 gets them from the clean-clone proof, `prove-recipe.py`). |

## Probes against the code

Base 99bd2e6 at approval; origin/main is now 28afce8. The figures below were taken at 99bd2e6, so the implement run records a fresh baseline at the new base. Worktree `factory/113`.

- Baseline (at 99bd2e6, stale; recipe now has 15 checks, new ones are dev-server, startup-load and run-cost tests). All 12 recipe checks then passed: pick-up 108, post-merge 23, capture-ui 115, trial-decision 39, test-first 36, install 30 and kanon-catalog-tests 43 tests pass; kanon-catalog-check prints "catalog ok: 14 family file(s), 326 entries"; bootstrap 5, event-model 4, factory-onboard 29 and standards-discovery 273 tests OK (standards-discovery took 442 s on a loaded machine).
- P1. Rerun 2026-12-03 at origin/main 28afce8: pstack 0.9.143 still has the anchor `On GitHub, status comes from the watcher at` in `playbooks/babysit.md`, and `check-playbooks.mjs` exits 0 on the merged `playbooks/factory.md` (copy under a temp `$HOME`). Original: `check-playbooks.mjs` from pstack 0.9.143, with the unchanged `playbooks/factory.md` copied to a temp `$HOME/.agents/playbooks/`: prints "Every project playbook matches this pstack's playbooks." and exits 0. The implement run repeats it with the edited file (expect 0), then with "watcher at" changed to "watcher from" in the copy (expect 1). The real `~/.agents/playbooks/` is not touched.
- P2. (Rechecked 2026-12-03, unchanged.) pstack 0.9.143 is the only version in `~/.claude/plugins/cache/pstack-claude/pstack/`. The marketplace copy reports the same version.
- P3. Dashboard read, today's pipeline against the new one, `set -o pipefail`, token from the default (never printed):

| Issue | Today's pipeline | New pipeline | Exit |
|---|---|---|---|
| #9 | `null` | `{"events":8,"owner_count":null}` | 0 |
| #17 | `null` | `{"events":1,"owner_count":null}` | 0 |

  Today's pipeline cannot tell these two issues (events, no `owner_count`) from an issue with no events. By line 227, an `archive` run on #9 treats `null` as a failed read, which is the bug. The new output shows `events` above 0, so the run starts from zero. The `events: 0` branch was not exercised: no known issue has no events, and a made-up issue number would test the API, not the rule.
- P4. `reviewDecision` and BLOCKED. `policy.ts:300` treats `REVIEW_REQUIRED` as its own gate (`review-required`) and `render.ts:35` prints it in the Review column. The plan does not verify against GitHub's documentation that a required review always shows `mergeStateStatus` BLOCKED. I do not know that. See open decision 3.

## Gates

From the worktree root, at the head commit, clean tree. These are the 15 checks in `.factory/recipe.yml` at 28afce8 (read the file again at implement time):

```sh
node --test playbooks/scripts/pick-up.test.mjs
node --test playbooks/scripts/post-merge.test.mjs
node --test playbooks/scripts/capture-ui.test.mjs
node --test playbooks/scripts/dev-server.test.mjs
node --test playbooks/scripts/trial-decision.test.mjs
node --test playbooks/scripts/test-first.test.mjs
python3 -m unittest discover -s factory/bootstrap/tests
python3 -m unittest discover -s factory/event-model/tests
python3 -m unittest discover -s factory/factory-onboard/tests
python3 -m unittest discover -s kanon/standards-discovery/tests
node --test playbooks/scripts/install.test.mjs
node --test playbooks/scripts/startup-load.test.mjs
node --test playbooks/scripts/run-cost.test.mjs
node kanon/scripts/catalog.mjs check --base origin/main
node --test kanon/scripts/catalog.test.mjs
```

Plus the `check-playbooks.mjs` run from P1, and two `test-first --none` rows (one reason per bug-fix issue, #113 and #75). `playbooks/scripts/usage-limit.test.mjs` is not a recipe check, so it is not a gate here. Stage 5 also adds the clean-clone proof rows (`proof-gates.json`), the acceptance run rows (tier 2) and a `failure-sim` row (expected `not-applied`: no `targets.yml` path in this diff; the gate's own result decides).

## Diagrams

No diagrams: no trigger fired. The change is prose and one printed shape, with no new data model, no flow across more than two components, no state machine and no UI.

## Implement

One delegate, one worktree, two files (`playbooks/factory.md` and `factory/factory-onboard/SKILL.md`). The factory.md edits are in one file and touch neighbouring sections, so they go in one commit per issue, in this order: #120, #75, #113 and #112 together (the same section). Bug-fix issues normally commit a failing test first; with `--none` there is no test commit, so the `test-first` rows are `not_exercised` and the reasons go under `## Merge assessment`.

Tier: the diff touches `playbooks/factory.md`, `factory/factory-onboard/SKILL.md` and `.factory/plans/` (Markdown or tier 1 paths, none a trusted-commands path), so the change is tier 2 (Models and check tiers). It gets one default-model reviewer, the acceptance run (the checks of the tests table above, run as gate rows), and no Kanon audit or dry run. The first line of `## Merge assessment` is `Tier: 2, set by playbooks/factory.md.`, and the `verify` summary starts with it. Recompute at each head.

Archive commit (stage 4): the last commit before the gates deletes the plan with `git rm .factory/plans/112-113-75-120-playbook-fixes.md`, subject `chore(factory): archive the #113 plan`. Name the file by its full path: the default `git rm .factory/plans/<issue>-*.md` matches nothing for #113, because this plan's file name starts with 112.

Trusted-commands flag in the PR: `factory/factory-onboard/SKILL.md` and `playbooks/factory.md` are not on the guard's list, so nothing is flagged. The change does edit the guard's own list text, which the owner should read.

## Out of scope

- The dashboard, including `src/lib/metrics.ts`. #112 is decided as "stop counting in the playbook".
- pstack's watcher. A rule about `merged` and `closed` rows belongs in this playbook, not in pstack.
- Branch protection on factory repos. None has it on main (plan 16), so `BLOCKED` is rare there.
- `REVIEW_REQUIRED` as its own hold (see open decision 3).

## Open decisions

1. #75, closed-unmerged PR row. Chosen (recommended): stop babysitting that PR and report it in the run's final message; in stage 8 do not send `archived` while a closed old-flow archive PR leaves the plan unarchived. Alternative: report `waiting` with reason `question`, asking the owner what to do with the closed PR. Exact chosen text is in the babysit item above.
2. #75, merged row. Chosen (recommended): nothing to babysit; the run goes on with its next step (for an old-flow archive PR, the stage 8 fallback, sending `archived` when nothing else is pending). No alternative needed.
3. #75, `reviewDecision` `REVIEW_REQUIRED`. Chosen (recommended): no separate hold. In a factory repo the owner's merge is the review, and a required review through branch protection normally shows as `BLOCKED`, which already holds merge-ready (not verified against GitHub documentation). Alternative: add `facts.reviewDecision` `REVIEW_REQUIRED` to the hold list, matching `policy.ts:300`.
4. Tests. Chosen (recommended): `test-first` rows with `--none "<reason>"` for #113 and #75, plus the check-playbooks probe and the #113 dashboard probe as recorded evidence. Alternative: a new node test that extracts the `node -e` program from `factory.md` and runs it on three fixtures (no events, events without `owner_count`, events with). That adds a check to `.factory/recipe.yml`, which the trusted-commands guard flags.
5. Kinds. Chosen: #112 feature, #113 bug fix, #75 bug fix, #120 feature. The owner confirms them; the Kind of a bug fix decides whether `test-first` runs.
6. #112, which owner actions still count. Chosen (recommended): keep counting the owner's PR comments when removing `needs-pr-read`, because the dashboard counts only plan and merge approvals. Alternative: stop counting every label swap, so only manual steps and questions remain.
7. #75, `BLOCKED` in a repo that requires Actions checks. Chosen: `BLOCKED` holds merge-ready even though the babysit ignores `ci`, because GitHub itself will not merge a blocked PR. The standing rule (no Actions gate) still holds for every repo without such protection. Alternative: none that keeps merge-ready true.

## Changes since approval (2026-11-26)

Rechecked 2026-12-03 against origin/main 28afce8 (merged into `factory/113` as c7b0c70, no conflicts). main moved by PRs #150, #152, #154, #156, #158, #159, #160, #165, #166, #172 and #174. None of #112, #113, #75 or #120 is fixed or partly fixed on main: the list line, the owner-count pipeline, the babysit item and both trusted-commands lists read as the approved plan's "old" text, except the one phrase named in item 1. No owner decision is touched, and the dashboard probe result (P3) stands, because the pipeline text is unchanged.

Follow-ups with no change of substance (applied above, no owner decision needed):

1. Line numbers moved: stage 5 guard 105 to 169, "Counting the owner" 157 to 223, 161 to 227, 163 to 167 to 229 to 233, 169 to 235, babysit item 189 to 255. `factory/factory-onboard/SKILL.md:80` is unchanged. The old text of the #113 paragraph changed in one phrase: #150 made it "It reads them in a `factory-shell` subagent that runs the block below with `set -o pipefail`" (was "through a subagent that runs this"). The new text keeps that wording and only turns "them" into "the totals", which is the issue's "reads the totals" fix.
2. #154 moved the plan archive into the implementation PR's last commit (stage 4) and made the stage 8 archive PR an old-flow fallback. The #75 text and the decisions below now say "old-flow archive PR" where they said "plan-archive PR". The rule is the owner's, unchanged: a merged row lets the run go on and still sends `archived`, a closed row stops the babysit and blocks `archived` while the plan stays unarchived.
3. Test row 1 greps `label swaps, "merge it"`, because plain `label swaps` now also matches the model table (line 62, from #152).
4. Gates: the recipe has 15 checks, not 12 (dev-server-tests, startup-load-tests and run-cost-tests were added). Stage 5 now builds the recipe rows from the clean-clone proof (#159).
5. #152's tiers: this change is tier 2 (see Implement). #154's archive commit: new step in Implement, with the explicit file path because the plan file name starts with 112.
6. #156 (run cost) and #174 (resume) do not touch the owner-count section or the babysit item. #156 adds a separate `cost_usd` bullet in Dashboard events and the `run-cost.mjs next` read to the haiku row. #174 adds `#### Resume after a usage limit`. A resumed run keeps its attempt and starts a new session, so it reads the totals like any new session: on `implement` or `archive` an `events: 0` read is a failure, on `plan` it is a good read of zero. No plan change.
7. pstack is still 0.9.143. The babysit anchor is unchanged and `check-playbooks.mjs` exits 0 on the merged `factory.md`.

Needs the owner:

8. #75, a `closed` row for a PR the run itself closed under stage 8 "Superseded archive PRs". The approved text reports every `closed` row in the final message. That step closes other issues' archive PRs on purpose and already lists them in the `archived` summary, so a babysit on one of them would report its own closure. Chosen (recommended): add to the `closed` sentence "a PR the run closed itself under Superseded archive PRs is already in the archived summary and is not reported again". Alternative: keep the approved text, so the run may report that closure twice.
9. Plan file name and claim. The claimed issue is #113 (branch `factory/113`), but the plan file starts with 112, and stage 4 reads the plan at `.factory/plans/<issue>-<slug>.md` while stage 8's "Superseded archive PRs" takes the issue number from the file name prefix (112). Chosen (recommended): keep the file name (the approved plan, and `34-42-kanon-conversions.md` is a precedent), and have the implement run name the path in full for the archive commit and in the PR body. Alternative: rename the file to `113-112-75-120-playbook-fixes.md` so the default glob matches the claimed issue. This is a process note, no playbook text changes either way.

## Decided 2026-12-03

The owner decided the two items under "Needs the owner":

8. #75, a `closed` row for a PR the run closed itself under "Superseded archive PRs": decided as recommended. The `closed` sentence gets the exception: a PR the run closed itself under stage 8 "Superseded archive PRs" is already in the `archived` summary and is not reported again.
9. Plan file name: decided as recommended. The name stays `112-113-75-120-playbook-fixes.md`. The archive commit and the PR body name its full path, `.factory/plans/112-113-75-120-playbook-fixes.md`.
