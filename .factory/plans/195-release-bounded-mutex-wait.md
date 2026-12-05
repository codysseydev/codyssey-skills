# Plan for #195, dev-server.mjs: release can wait forever on a future-dated takeover mutex

Issue codysseydev/codyssey-skills#195. Base origin/main 7c7c8f3. Branch `factory/195`. Kind: bug fix.

Tier 3, set by `playbooks/scripts/dev-server.mjs`. AI policy: not-client, no warnings.

## Goal

`dev-server.mjs release` (and the `lock`/`start` wait that shares the code) never loops forever on a takeover mutex whose owner file has an mtime in the future. Such a mutex is cleared like an old one.

## Root cause

The staleness test is one-sided. `tryTakeMutex` (`playbooks/scripts/dev-server.mjs:376`) clears a held mutex only when `sys.now() - modified > TAKEOVER_MUTEX_MS` (line 393). With `modified` ahead of `sys.now()` the difference is negative, so the owner is never judged stale. A clock stepped back after the take, or a file system with skewed timestamps, gives that mtime.

Two loops poll `tryTakeMutex` with no way out:

- `cmdRelease` (line 499): `while (!(token = tryTakeMutex(sys, o))) await sys.sleep(TAKEOVER_POLL_MS);`. `release` takes no `--lock-wait` (`parseArgs` line 703, `release: ['--run-id']`).
- `takeLock` (line 463): `if (!takeOverStale(sys, o, holder)) await sys.sleep(TAKEOVER_POLL_MS);`. It loops while the port holder is stale and never reaches `waitOrTimeout`, so `--lock-wait` does not bound it. This is the same mutex code, so it is in scope and the same one-line fix covers it. `start --run-id` reaches it through `takeLock`.

## Change

`playbooks/scripts/dev-server.mjs`, line 393: judge the owner stale when its mtime is more than `TAKEOVER_MUTEX_MS` away from `sys.now()` in either direction:

```js
if (Math.abs(sys.now() - modified) > TAKEOVER_MUTEX_MS) {
```

The unlink-by-owner invariant from #170 is unchanged: only the caller that unlinks `<token>.owner` clears that generation. One line in code, plus a comment above it naming the future-dated case.

Risk note: on a file system whose mtimes run more than 30 s ahead of the clock, a live owner can now be judged stale early. The old check already had that risk for mtimes more than 30 s behind, so this is not a regression.

Rejected: a deadline on `release` (the issue's first option). It needs a new `release --lock-wait` flag or a fixed limit, a new timeout error and exit code, and a new `parseArgs` branch, and it leaves the stuck mutex in place. Then `release` fails and the port lock stays held for the 4-hour stale limit, the outcome the issue complains about. It is also unneeded. An alive owner never holds the mutex long: its critical section is `portState` plus one `rmSync` (lines 430 to 437) or `readJson` plus `rmSync` (lines 501 to 506), local file system calls of milliseconds. The only long hold is a paused or crashed owner, which the 30 s rule already clears (tests at lines 910 and 1098). So the two-sided check removes the only way the loop spins unbounded, and no deadline is added.

Other spin paths checked, none open: a mutex folder with no owner file returns `undefined` for one poll, then the next `renameSync(tmp, mutex)` replaces an empty folder (line 387 comment, `dropMutexFolder`). A failed unlink other than ENOENT throws rather than loops.

## Tests

`playbooks/scripts/dev-server.test.mjs`, appended after the #170 block, using `lockWorld`, `holdMutex` and the `w.onSleep` hook:

1. `release does not wait on a takeover mutex with a future-dated owner file`. Run a holds the port, then `holdMutex(h, T0 + 60 * 60 * 1000)` makes an owner file one hour ahead of the fake clock. `w.onSleep` calls `assert.fail` once `w.sleeps.length >= 10`, so the unbounded loop fails by assertion. It then asserts `released === true`, that `h.ports` is empty, and that `w.sleeps.length <= 1` (release cleared the future-dated mutex within one poll).
2. `takeOverStale clears a future-dated mutex and a mutex up to 30 seconds ahead is kept`. A mutex at `T0 + 20_000` is left alone and the call returns false, the guard against over-clearing a live owner. A mutex at `T0 + TAKEOVER_MUTEX_MS + 1000` is cleared by the next call (which still returns false, as for an old mutex at line 928 of the test file), and the call after that takes the stale holder over and returns true.

Failing-test command, from the repo root:

```sh
node --test --test-name-pattern='future-dated owner file' playbooks/scripts/dev-server.test.mjs
```

It selects test 1 only. A name pattern that does not match any title runs zero tests and exits 0, so the title must keep the words `future-dated owner file`.

## Proof from the prototype (scratch copy of origin/main 7c7c8f3)

Both tests against unmodified main code (the title of test 1 as written above): the file runs 66 tests, 64 pass, 2 fail, both on assertions about the bug. The failing-test command alone runs 1 test, 0 pass, 1 fail.

- `AssertionError [ERR_ASSERTION]: release polled 10 times on a future-dated owner file`, raised from `cmdRelease` at `dev-server.mjs:499`.

Test 2 on main fails with `false !== true` at its last assertion. With the one-line change applied in the scratch copy, the whole file passes 66 of 66.

## Files to touch

- `playbooks/scripts/dev-server.mjs` (line 393, one comment line above it)
- `playbooks/scripts/dev-server.test.mjs` (two tests)

## Doc lines to update

None required. The header (lines 1 to 22) and `playbooks/factory.md` lines 146 to 188 describe `release` and the port lock but not the mutex or its staleness rule, and no flag or exit code changes. The comment above `tryTakeMutex` (lines 371 to 375) gets one sentence that staleness is judged by distance from now in both directions.

## Acceptance checks

1. Failing-test command above fails at the test commit and passes at the head (test-first gate).
2. `release` with a future-dated owner file returns `released: true` after at most one poll: test 1.
3. A future-dated mutex no longer blocks `lock`/`start` takeover of a stale port: test 2.
4. A mutex 20 s ahead is still treated as held: test 2, first half.
5. `node --test playbooks/scripts/dev-server.test.mjs` passes in full.
6. Every recipe check passes in the clean-clone proof.

## Gates

`.factory/recipe.yml` checks. `dev-server-tests` (`node --test playbooks/scripts/dev-server.test.mjs`) is the relevant one. The others do not read this file; they run unchanged.

## Open decisions

1. Deadline as well as the two-sided check. **A (planned):** two-sided check only. **B:** also bound `release` with a fixed limit and a timeout exit. B adds a flag, an exit path and docs for a case A already removes.
2. Same one-sided pattern outside the mutex, not in this change: `isLiveClaim` (`dev-server.mjs:203`, a future `claimed_at` counts as live) and the holderless grace in `portState` (line 363, a future folder mtime counts as live). Both keep a port lock held, not a loop. Suggest a separate issue.

## Not in this change

- Diagrams: none. No trigger fired: one actor (the run that calls the script), no new status or transitions, one module, no new external system or journey.
- Journey: none, internal tooling, as in #167 and #170. The vault holds no journey or event for the capture window or port lock, so no event model board changes.
- UI evidence: not applicable, the repo has no `.factory/ui-capture.json` on origin/main.
