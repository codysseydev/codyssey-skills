# Plan for #68, pick-up.mjs reports an expired/ folder whose sweep finished the issue

Issue codysseydev/codyssey-skills#68. Base origin/main 28afce8 (first drafted at 99bd2e6, rechecked 2026-12-03, see Changes since approval). Branch `factory/68`.

Kind: bug fix

## Goal

A folder in `~/.factory/expired/` whose issue has `factory-failed`, no `factory-running` and no lock is finished but was never reported. The re-take in `handleStale` lists it under `stale` and sends the `expired` dashboard event, with no `gh` write, then removes the folder.

## Decided

The owner chose option 1 of the issue on 2026-11-26. It is not open.

## Changed decision

This changes decision 2 of the #21 plan, "Which old folders are finished". The plan file was removed by #154; read it at `75f31ef` (`git show 75f31ef:.factory/plans/21-pick-up-expired-sweep.md`). #21 removed a folder whose issue has `factory-failed` and no `factory-running` with no output. #68 reports it. The rest of decision 2 stands.

| Old folder, issue state | Before (#21) | After (#68) |
|---|---|---|
| `factory-running`, no lock | finished, listed, event | same |
| `factory-failed`, no `factory-running`, no lock | removed silently | listed, `expired` event, no `gh` write, folder removed |
| no `factory-failed`, no `factory-running` | removed silently | same |
| a lock holds the issue | removed silently | same |
| the issue is a PR (`getIssue` returns null) | removed silently | same |

The test `expired: a folder whose issue has factory-failed and no factory-running is removed with no gh write` (one of two rows of the loop at `pick-up.test.mjs:1202`) changes as described under Tests.

## Why it happens, read against the code

Line numbers at 28afce8, `playbooks/scripts/pick-up.mjs`.

1. A sweep takes a folder (`takeLock`, defined at line 478, called at 614), adds `factory-failed` (line 627), comments (628), removes `factory-running` (629), then reads the issue again (630). The throw at 631 fires when `factory-running` is still there. A `getIssue` that throws at 630 reaches the same `catch` (633).
2. The `catch` renames the taken folder back to `path` (line 636). For a folder from `expired/`, `path` is its old name with the old take time. For a folder from `locks/`, it is `locks/<lock>`.
3. From `locks/`, the next tick handles it again with no `stillStuck`, so it finishes and reports. No gap.
4. From `expired/`, the next tick sees `now - takenAtMs > STALE_MS` at once, takes it, and calls `stillStuck` (lines 493-498, called at 618). `factory-running` is gone, so `stillStuck` is false and line 619 removes the folder. No `stale` entry, no event.
5. A SIGKILL between line 629 and `rmSync` (line 643) leaves the folder under its fresh name `expired/<lock>.<now>.<uuid>`. Four hours later the same path runs. Same end state. The issue has `factory-failed` and the comment, and the session never reports `failed`.

The 4-hour wait applies only to the SIGKILL case, where the folder carries a fresh take time. After a thrown read the folder is back under the old name, so the next tick re-takes it at once. The failing test below runs both ticks at the same clock for that reason.

## Change

### `playbooks/scripts/pick-up.mjs`

Replace `stillStuck` (lines 490-498, comment included) with `retakeState`, which returns a string instead of a boolean:

```js
// What a re-taken folder's issue looks like now. 'moved': a claim holds it, it has neither label, or it
// is not an issue. 'stuck': factory-running and no lock, so the sweep finishes it. 'finished':
// factory-failed, no factory-running and no lock, so a sweep finished it but nobody reported it.
// Lock, labels, lock again, as before.
function retakeState(d, { repo, issue }) {
  const held = () => existsSync(lockPath(d, repo, issue));
  if (held()) return 'moved';
  const found = d.gh.getIssue(repo, issue);
  if (!found) return 'moved';
  const names = labelNames(found);
  if (held()) return 'moved';
  if (names.includes(RUNNING)) return 'stuck';
  return names.includes(FAILED) ? 'finished' : 'moved';
}
```

In `handleStale`, the re-take block (lines 618-621) and the write block (lines 622-632) change:

```js
let state = 'stuck';
try {
  if (retake && entry.repo) state = retakeState(d, entry);
  if (state === 'moved') {
    if (taken) rmSync(taken, { recursive: true, force: true });
    continue;
  }
  stale.push(entry);
  if (dryRun) continue;
  if (entry.repo && state === 'stuck') {
    // unchanged: ensureLabels, addLabel FAILED, comment, removeLabel RUNNING last, confirming read
  }
} catch (err) { /* unchanged */ }
rmSync(taken, { recursive: true, force: true });
// unchanged: post `expired` when entry.run_id
```

`factory-running` with `factory-failed` stays `stuck` (the `names.includes(RUNNING)` test runs first), so the #21 test for that row keeps its behavior. A `finished` entry has the same shape as a `stuck` one, including `dashboard` after the post. Under `--dry-run` it is listed and nothing is removed or posted, as for `stuck`.

Update the comment above the function and the header comment (lines 1-40, which describe the expired/ folders at lines 36-37) if it names the outcomes. Nothing else in the file changes.

A `finished` entry from a lock whose run stopped at the usage limit (#174) carries `paused_until`, as a `stuck` one does. `handleStale` builds `entry` before `retakeState` runs, and `retakeState` does not change it. The `finished` branch writes no comment, so only the entry shape matters: `paused_until` is listed and the session reports `failed` for it like for any entry with `repo` and `issue`.

### `playbooks/factory.md`, "Scheduled pick-up", line 35 (the stale-lock bullet)

Replace this sentence:

```
When the issue has no `factory-running` or a lock holds it, the tick removes the folder and changes no label.
```

with:

```
When the issue has `factory-failed` and no `factory-running` and no lock holds it, a sweep already finished it but was killed or failed its confirming read before it reported. The tick lists the folder under `stale`, sends the `expired` event, changes no label and removes the folder. When a lock holds the issue, or it has neither `factory-running` nor `factory-failed`, the tick removes the folder and changes no label.
```

No other line of the file changes.

## Tests

`playbooks/scripts/pick-up.test.mjs`. The suite is 164 tests at 28afce8 (108 at 99bd2e6).

| # | Acceptance criterion | Test |
|---|---|---|
| 1 | A confirming re-read that throws once, and the next tick lists the entry and sends one `expired` event with no `gh` write | NEW `expired: a confirming read that fails once is reported by the next tick with no gh write` |
| 2 | Option 1: the SIGKILL end state is reported | CHANGED, see below |
| 3 | Dry-run lists a finished folder and posts nothing | NEW `expired: dry-run lists a folder whose issue has factory-failed and changes nothing` |
| 4 | The other branches stay silent | existing tests at lines 1190 (lock held), 1202 (`needs-plan-approval` row of the loop) and the dry-run test at 1323 stay as they are |
| 5 | `node --test playbooks/scripts/pick-up.test.mjs` passes | Gate at the head commit |

The failing test (first build commit, alone, `test: failing test for #68`):

```sh
node --test --test-name-pattern 'a confirming read that fails once' playbooks/scripts/pick-up.test.mjs
```

It starts a folder `expired/o-r-4.<TAKEN>.<uuid>` with the issue at `factory-running`, runs a tick at `LATER` where the second `getIssue` call (the confirming read) throws `HTTP 502`, and asserts the tick rejects, no event went out, and the three `gh` writes happened once. The second tick at the same clock asserts `out.stale` deep-equals `[{ lock: 'o-r-4', repo: R, issue: 4, run_id: 'old', claimed_at: ISO0, dashboard: 'sent' }]`, no `gh` write after the first tick, exactly one `expired` event for `old` in all, and `expired/` empty.

It fails on main for the right reason, see Probes: `out.stale` is `[]` where the entry is expected.

Changed test. In the loop at line 1202, `[['factory', 'needs-plan-approval'], ['factory', 'factory-failed']]`, drop the `factory-failed` row, so the loop keeps the `needs-plan-approval` case. Add `expired: a folder whose issue has factory-failed and no factory-running is listed with the expired event and no gh write`: the issue has `factory`, `factory-failed`; assert `out.stale` is the entry with `dashboard: 'sent'`, `ghWrites(calls)` is `[]`, `events` is `[['expired', 'old']]` and the folder is gone. This is the SIGKILL case (the folder under a fresh name, issue already finished).

New dry-run test: same fixture, `dryRun: true`; assert the entry is listed without `dashboard`, the folder still exists, no `gh` write, no event.

## Probes against the code

Base origin/main 99bd2e6 at approval, rechecked at 28afce8 on 2026-12-03.

- Baseline gates, all 15 checks of `.factory/recipe.yml`, run from the worktree root. Results are in the Gates section.
- Bug probe. A throwaway copy of the test file (`probe68.test.mjs`, not committed, deleted) with the failing test above appended, run with `node --test --test-name-pattern 'a confirming read that fails once' probe68.test.mjs`. Result at 99bd2e6: 1 test, 0 pass, 1 fail. Rerun at 28afce8 (throwaway `probe68.test.mjs`, deleted): the same, 1 test, 0 pass, 1 fail, same `AssertionError`, actual `[]` where the entry is expected. #68 is not fixed on main. The first tick rejects with `HTTP 502` as expected, so the first assertions pass. The failure is `AssertionError: Expected values to be strictly deep-equal`, actual `[]`, expected the entry for lock `o-r-4` with `run_id: 'old'`. That is the missing entry. The event assertion that follows would also fail, since `events` is `[]`.
- The second tick needs no 4-hour wait in this test because the rename-back restores the old take time (line 636). The SIGKILL case needs the wait and is the changed test above.

## Diagrams

The new transition on a folder in `expired/` (a status with a new transition) fires the status trigger. The other three triggers do not fire: one actor (the scheduled tick), one module, no new external system.

```mermaid
stateDiagram-v2
    [*] --> Young: sweep takes a stale lock
    Young --> Retaken: 4 hours pass
    Young --> Gone: sweep finishes and removes it
    Retaken --> Moved: lock held, no factory labels, or not an issue
    Retaken --> Stuck: factory-running and no lock
    Retaken --> Finished: factory-failed, no factory-running, no lock
    Moved --> Gone: remove, no gh write, nothing listed
    Stuck --> Gone: add factory-failed, comment, remove factory-running, list, event
    Stuck --> Retaken: confirming read throws, folder renamed back
    Finished --> Gone: list, event, no gh write
    Gone --> [*]
```

`Finished` and the `Retaken --> Finished` edge are new. `Stuck --> Retaken` is the path that used to end silently in `Moved`.

## Gates

From the worktree root, at the head commit, clean tree. These are the 15 checks of `.factory/recipe.yml` at 28afce8, in recipe order. The run executes them through the clean-clone proof (`prove-recipe.py`, stage 5), not by hand.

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

Baseline at 28afce8: pick-up 164, post-merge 23, capture-ui 115, dev-server 39, trial-decision 39, test-first 36, install 37, startup-load 8, run-cost 12, kanon catalog tests 43 pass. bootstrap 5, event-model 4, factory-onboard 45 OK. `catalog.mjs check --base origin/main` prints `catalog ok: 14 family file(s), 368 entries`. standards-discovery (273 OK at 99bd2e6) was not rerun at 28afce8 in this recheck; the build's clean-clone proof records it. Earlier baseline at 99bd2e6: 12 checks, pick-up 108, install 30.

Expected after the build: pick-up 166 pass (164, minus the dropped loop row, plus the three new tests), the other 14 unchanged.

## Implement

One delegate, one worktree (`factory/68`), two files plus the test file, no fan-out. Commit order: the failing test alone (`test: failing test for #68`), then the fix with the changed and dry-run tests and the doc line, then the plan archive as the last commit with changes of its own (`chore(factory): archive the #68 plan`, `git rm .factory/plans/68-*.md`, stage 4). Gates run through the clean-clone proof at the pushed head (`prove-recipe.py`), plus the test-first gate with the plan's command. Tier 3, set by `playbooks/scripts/pick-up.mjs`: one reviewer on the default model, the repo's `## Review` fan-out, the acceptance run; no Kanon audit (no PHP), no dry run. The first line of `## Merge assessment` is `Tier: 3, set by playbooks/scripts/pick-up.mjs.` Trusted-commands flag: none, since `pick-up.mjs` and `playbooks/factory.md` are not on the guard's list.

## Out of scope

- The `locks/` path. It re-handles without `retakeState`, so it has no gap.
- Changing the rename-back target, or the 4-hour wait for a folder that went back under its old name.
- A change to the scheduled task prompt. Step 4 of the four `factory-pickup*` prompts, and the `factory-run` skill, already report `failed` for each `stale` entry that names `repo` and `issue`, which is what a `finished` entry carries.
- Event model. Skip, no journey for internal tooling. This repo has no brain vault.

## Owner follow-ups

- After merge, `install.mjs` copies `playbooks/` to `~/.agents/playbooks/` at the start of the next pick-up tick when `~/.factory/armed` exists. When the factory is disarmed, run `node playbooks/scripts/install.mjs --source <checkout>` by hand. (At approval this was a manual copy, as for #21.)

## Merge-assessment notes

- Double report. A run that outlived its lock is swept: the sweep moves the lock and is killed before it adds `factory-failed`. That run then gives up on its own, adds `factory-failed` and releases. The later re-take sees `factory-failed`, no `factory-running`, no lock, and reports the entry. The session then sends a second `failed` event for the same run, one from the run itself and one from the sweep. Recommendation: accept it. The run did fail, the events carry the same `run_id`, and telling the two apart needs a record of what the run reported, which pick-up does not have. Not checked: how the dashboard handles two terminal events for one run. If it rejects or double counts, the alternative below applies.
- The SIGKILL case from the issue (killed between label removal and `rmSync`) ends in the `Finished` branch and is covered by the changed test.
- Not exercised: a real `gh` outage, a real SIGKILL. The tests use the fake `gh` and place the folder by hand.

## Open decisions

1. Double `failed` event for a run that failed on its own after a sweep took its lock (see Merge-assessment notes). Chosen (recommended): accept it and report the entry. Alternative: skip the report when the run already reported itself, which needs a way to read what the run sent (the dashboard, or a marker in the issue comments) and one more read per folder.
2. Where the `finished` entry is listed when `claim.json` is unreadable and the repo matches. Chosen (recommended): the same as a `stuck` one, the existing entry shape with `changed_at`, so the session puts it in the final message when it has no `run_id`. Alternative: skip unreadable folders in the `finished` branch and remove them silently.

## Changes since approval (2026-11-26)

Rechecked 2026-12-03 against origin/main 28afce8, merged into the branch from 99bd2e6. Read: #165, #166, #174 (they touch pick-up), #154, #152, #172. The owner's decisions (option 1 of the issue, the two open decisions above) stand unchanged.

Nothing of substance changed. The fix, the tests and the doc sentence are the same as approved. #68 is still open on main, and the bug probe fails the same way. What moved:

- Line numbers, the base sha, the test-suite counts and the recipe: 15 checks now (`dev-server-tests`, `startup-load-tests` and `run-cost-tests` added). Updated in place above.
- The #21 plan file was removed by #154. The reference now points at commit `75f31ef`.
- Stage 4 (#154): the plan is archived in the implementation PR's last commit (`chore(factory): archive the #68 plan`). Added to Implement.
- Stage 5 and the tier table (#152): gates run through the clean-clone proof (`prove-recipe.py`) at the pushed head, and this change is tier 3. Added to Implement and Gates.
- Install: `install.mjs` syncs the scripts at the next armed tick, so the manual copy follow-up changed.
- #174 (resume after the usage limit) adds the `paused` and `resumable` lock states and `adopted-<run id>` markers, all inside `locks/`. It adds no label and no new state in `expired/`. A resumable lock is adopted in place, or dropped (removes `factory-running`, comments, removes the lock folder), and neither path writes an `expired/` folder. A paused lock is swept only 4 hours after the reset, as any stale lock. `retakeState` needs no new value: a claim holding the issue is `moved` through the lock check. The one visible effect is that a `finished` entry for a lock whose run stopped at the limit carries `paused_until` (see Change).
- `handleStale` now calls `classifyLock` before the re-take check. `stillStuck`, the rename-back in the `catch` and the #21 test still read as the plan says.
