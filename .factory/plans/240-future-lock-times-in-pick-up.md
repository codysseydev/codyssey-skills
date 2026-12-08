# Plan for #240, pick-up.mjs: lock staleness checks count a future time as live

Issue codysseydev/codyssey-skills#240. Base origin/main c9a39c1. Branch `factory/240`. Kind: bug fix.

Tier 3, set by `playbooks/scripts/pick-up.mjs`. AI policy: not-client, no warnings.

Estimate: ~85 changed lines, tests included.

## Goal

A claim lock whose time lies more than 4 hours in the future no longer counts as running or paused until the clock catches up. `pick-up.mjs` judges each lock time by its distance from now in both directions, as #195 (PR #236) did for the takeover mutex and #235 (PR #241) does in `dev-server.mjs`, so `pick-up busy` and `dev-server` agree on the same lock.

## Root cause

Three time checks in `playbooks/scripts/pick-up.mjs` (line numbers at c9a39c1; the issue cites 4189558) are one-sided:

- `isStale`, line 188: `return nowMs - t > STALE_MS;`. A `claimed_at` ahead of now gives a negative difference, so the claim is never stale. `lockIsStale` uses it for every readable lock, and `classifyLock` uses `lockIsStale` for every lock with no usage limit stop.
- `lockIsStale`, unreadable lock folder, line 550: `return nowMs - lock.mtimeMs > STALE_MS;`. A folder mtime in the future is never stale.
- `handleStale`, retake of a folder left in `expired/`, line 720: `retake ? d.now() - takenAtMs <= STALE_MS`. A take time in the future (from the name `<lock>.<takenAtMs>.<uuid>`) is always inside the window, so the folder is never retaken.

`classifyLock` lines 567 and 568 compare `nowMs - stop.resetsAtMs`. They stay as they are: a usage limit reset is in the future by design while the run is paused.

## Change

`playbooks/scripts/pick-up.mjs`:

```js
// line 188
return Math.abs(nowMs - t) > STALE_MS;
// line 550
if (lock.kind === 'unreadable') return Math.abs(nowMs - lock.mtimeMs) > STALE_MS;
// line 720
if (retake ? Math.abs(d.now() - takenAtMs) <= STALE_MS : state !== 'stale') continue;
```

Comments and docs that state the one-sided rule change with it:

- `pick-up.mjs` header, line 22: "any other lock is stale 4 hours after claimed_at" says the lock is stale once `claimed_at` is more than 4 hours from now, in either direction.
- The comments above `isStale` (line 184), `lockIsStale` (line 547) and `classifyLock` (line 557) say "more than 4 hours from now in either direction" in place of "older than 4 hours" and "4 hours after". The `isStale` comment names the cause: a clock stepped back or a skewed file system.
- `playbooks/factory.md` line 36 (Scheduled pick-up, the stale lock bullet): a `claimed_at` "older than 4 hours", a folder "more than 4 hours old", and "alone for 4 hours after the move" each become a distance from now in either direction.
- `playbooks/factory.md` line 181 (the port lock takeover): "whose `claimed_at` is over 4 hours old" becomes "more than 4 hours from now in either direction", as the owner's comment on this issue asks. That sentence describes `dev-server.mjs`, which #235 (PR #241, still open) changes. If PR #241 has not merged when this PR opens, the merge assessment says "Merge after #241", so main never describes behaviour it lacks.

The sweep's issue comments ("did not release it within 4 hours", "last changed at <time>, more than 4 hours ago") stay as they are. See open decision 2.

Callers the change reaches, stated so the approval covers them. Every one goes through `classifyLock` or the sweep:

- The stale sweep in `claim` now marks an issue `factory-failed`, comments on it, sends `expired` and removes `factory-running` when its lock is more than 4 hours ahead. Today it leaves that lock alone.
- `busy` stops counting such a lock as running, so the lane is free again.
- `install.mjs` (line 93) no longer refuses for such a lock. `lanes.mjs` (line 88) and `run-now.mjs` no longer count it as busy.
- Risk: a run whose clock steps back by more than 4 hours while it is live gets its issue marked failed mid-run. The old check already treated a claim more than 4 hours behind that way, so this is the same window mirrored, and it matches what `dev-server.mjs` does after #235.

## Tests

`playbooks/scripts/pick-up.test.mjs`, five tests whose titles start with `#240: `. Each sits right after the test it extends, not at the end of the file, where open PR #239 appends its tests. In each test the kept case (1 hour ahead) runs before the stale case (4 hours and 1 second ahead), with a fresh `fake()` per case, so the kept half is also proven on main.

1. `#240: isStale judges claimed_at by its distance from now in both directions`, after `stale: exactly 4h is not stale, just over is`. At `T0`: `T0 + 4h` is not stale, `T0 - 4h` is not stale, `T0 + 4h + 1ms` is stale.
2. `#240: the stale sweep keeps a lock claimed an hour ahead and finishes one claimed more than 4 hours ahead`, after `stale: a lock at exactly 4h is left alone`. `writeLock` plus `cmdClaim`: `stale` is empty and the folder stays, then one stale entry and the folder is gone.
3. `#240: an unreadable lock folder dated an hour ahead is kept, one more than 4 hours ahead is stale`, after `stale: a young lock folder with no claim.json is kept and its issue stays locked`. `rawLock` with no `claim.json` and the folder mtime ahead.
4. `#240: a folder in expired/ taken an hour ahead is left alone, one taken more than 4 hours ahead is finished`, after `expired: a folder taken exactly 4 hours ago is left alone`. `expiredLock` with the take time ahead of now, `stuck()` issues and `allLabels()`. The kept case makes no gh write.
5. `#240: busy counts a lock claimed an hour ahead as running and one more than 4 hours ahead as not busy`, after `busy: reports a running lock, a paused one with paused_until, and nothing for resumable or stale`. `limitLock` with `transcript: false`, then `cmdBusy`.

Failing-test command, from the repo root:

```sh
node --test --test-name-pattern='#240' playbooks/scripts/pick-up.test.mjs
```

It selects all five tests. A pattern that matches no title runs zero tests and exits 0, so the titles keep the `#240: ` prefix.

## Proof from the prototype (worktree at origin/main c9a39c1, reverted after)

Against unchanged main code all five tests fail by `AssertionError [ERR_ASSERTION]`, none by a thrown error, and every kept half passes:

1. `isStale` of `T0 + 4h + 1ms` returns `false`, expected `true`.
2. `out.stale` is `[]`, expected one entry for `o-r-4`, run `old`.
3. `stale` is `[]`, expected `{lock: 'o-r-4', reason: 'no claim.json', ...}`.
4. `stale` is `[]`, expected one entry for run `old`.
5. `busy` returns `{busy: true, lock: 'o-r-1', state: 'running', ...}`, expected `{busy: false}`.

With the three lines changed: the five pass, `pick-up.test.mjs` passes 242 of 242, `run-now.test.mjs` with `lanes.test.mjs` 61 of 61, `install.test.mjs` 38 of 38. The `#10` sweep test (a folder name with no take time, `takenAtMs` 0) still finishes at once. The prototype diff is `prototype.diff` in the run's evidence dir: 3 code lines, 67 test lines.

## Files to touch

- `playbooks/scripts/pick-up.mjs` (lines 188, 550 and 720; header line 22; comments at lines 184, 547 and 557)
- `playbooks/scripts/pick-up.test.mjs` (five tests)
- `playbooks/factory.md` (lines 36 and 181)

## Acceptance checks

1. The failing-test command fails at the test commit and passes at the head (test-first gate).
2. A lock claimed more than 4 hours ahead is swept: `factory-failed`, the comment, the `expired` event, and the folder is gone (test 2).
3. A lock claimed 1 hour ahead stays running and is not swept (tests 2 and 5, kept cases).
4. An unreadable lock folder more than 4 hours ahead is stale, one 1 hour ahead is kept (test 3).
5. A folder in `expired/` taken more than 4 hours ahead is finished, one 1 hour ahead is left alone with no gh write (test 4).
6. `busy` returns `{busy: false}` for a lock claimed more than 4 hours ahead (test 5).
7. Negative case: a lock stopped at the usage limit with its reset in the future stays `paused`. The existing `classify:` and `busy:` tests keep passing unchanged.
8. `factory.md` lines 36 and 181 and the `pick-up.mjs` header no longer say the 4-hour rule runs one way only.
9. Every recipe check passes in the clean-clone proof.

## Gates

`.factory/recipe.yml` checks. `pick-up-tests`, `run-now-tests` (with `lanes.test.mjs`) and `install-tests` read `pick-up.mjs`. The others do not.

## Overlap with open PRs

- PR #239 (#203) changes `pick-up.mjs`, `pick-up.test.mjs` and `factory.md`. Its hunks do not touch lines 184 to 189, 547 to 557 or 717 to 720, and its new tests go at the end of the test file. Its `factory.md` hunks sit at lines 174 to 189, next to line 181.
- PR #231 (#163) changes `factory.md` at lines 29 to 35, next to line 36. PR #233 (#169) changes `factory.md` near line 197.
- PR #241 (#235) changes `dev-server.mjs`, not these files.
- If one merges first and this branch conflicts, main is merged into `factory/240` and the gates rerun. The branch is never rebased.

## Open decisions

1. `factory.md` line 181 and PR #241. **A (planned):** change it here, and say "Merge after #241" in the merge assessment while PR #241 is open. **C:** leave line 181 alone and file a follow-up to change it once both PRs have merged.
2. Sweep comment text. **A (planned):** keep the comments as they are. The rule changes, not the message, and a future time is rare. **B:** reword them for a future time, for example "last changed at <time>, more than 4 hours from now", so the comment is true in both directions.

## Not in this change

- Diagrams: none. No trigger fired: one actor (the scheduled run that calls the script), no new status or transitions (the lock states stay running, paused, resumable and stale), one module, no new external system or journey.
- Journey: none, internal tooling, as for #167 and #170 (the vault's `Architecture/Event Model Board.md` lists both as "no journey, internal tooling"). No board changes.
- UI evidence: not applicable, the repo has no `.factory/ui-capture.json` on origin/main.
