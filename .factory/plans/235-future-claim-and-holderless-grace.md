# Plan for #235, dev-server.mjs: isLiveClaim and the holderless grace count a future time as live

Issue codysseydev/codyssey-skills#235. Base origin/main 51da113. Branch `factory/235`. Kind: bug fix.

Tier 3, set by `playbooks/scripts/dev-server.mjs`. AI policy: not-client, no warnings.

Estimate: ~72 changed lines, tests included.

## Goal

A claim whose `claimed_at` lies far in the future, or a holderless port folder whose mtime lies far in the future, no longer keeps a dev-server port lock held until the clock catches up. Both are judged by their distance from now in both directions, as #195 (PR #236) does for the takeover mutex.

## Root cause

Two time checks in `playbooks/scripts/dev-server.mjs` are one-sided:

- `isLiveClaim` (lines 203 to 206) returns live while `nowMs - t <= STALE_MS`. A `claimed_at` ahead of now gives a negative difference, so the claim counts as live until real time passes `claimed_at` plus 4 hours.
- `portState` (line 363) counts a port folder with no `holder.json` as live while `sys.now() - st.mtimeMs <= HOLDERLESS_GRACE_MS`. A future mtime keeps it live the same way.

`lock` and `start --run-id` then wait in `waitOrTimeout` for `--lock-wait` and exit 3, so every capture window on that port is not exercised until the clock passes the future time. No loop is unbounded.

## Change

`playbooks/scripts/dev-server.mjs`:

```js
// line 205
return !Number.isNaN(t) && Math.abs(nowMs - t) <= STALE_MS;
// line 363
const live = holder ? holderIsLive(o, holder, sys.now()) : Math.abs(sys.now() - st.mtimeMs) <= HOLDERLESS_GRACE_MS;
```

Each line gets a one-line comment above it naming the future-time case, worded like PR #236's.

Consequences, stated so the approval covers them:

- The threshold is the one the issue asks for. A claim up to 4 hours ahead, and a holderless folder up to 60 seconds ahead, still count as live. Only a time further ahead than the window becomes stale. No separate skew allowance is added.
- `isLiveClaim` has two callers. Besides `holderIsLive` (port lock, line 351), `cmdReap` (line 646) uses it to spare a worktree's dev server while its claim is live. After the change, `reap` kills the dev server of a worktree whose only claim is more than 4 hours ahead. Today it leaves that server alone. This follows from the same rule, and test 4 covers it.
- Risk: a run whose clock stepped back by more than 4 hours while it was live loses its port lock, and its server to `reap`. The old check already judged a claim more than 4 hours behind as dead, so this is the same window mirrored.

## Tests

`playbooks/scripts/dev-server.test.mjs`, four tests whose titles start with `#235: `. They sit next to the tests they extend, not at the end of the file, where open PR #236 appends its tests. Every `cmdLock` call passes `lockWaitS: 0` and catches the error, so the bug fails by assertion and a failing run cannot wait 20 minutes. In each test the kept case runs before the taken case, so the kept half is also proven on main.

1. `#235: isLiveClaim judges claimed_at by its distance from now in both directions`, after `helpers: path and claim rules`: `T0 + 4h` is live, `T0 + 4h + 1s` is not, `T0 - 4h` is still live.
2. `#235: a holder whose claimed_at is more than 4 hours ahead is taken over, one an hour ahead is kept`, after the holderless test at line 795. Run a holds the port. Its `claim.json` is rewritten with `claimed_at` 1 hour ahead (run b gets `LockTimeoutError`, the holder is unchanged), then 4 hours and 1 second ahead (run b takes the port).
3. `#235: a port folder without holder.json dated more than 60 seconds ahead is taken over, one 10 seconds ahead is kept`, next to test 2. The folder mtime is set with `utimesSync` to `T0 + 10s` (kept) and `T0 + 61s` (taken).
4. `#235: reap kills a factory server whose only claim is more than 4 hours ahead, and leaves one an hour ahead alone`, after the reap tests near line 300. A claim 1 hour ahead gives `reason: 'live-claim'`. One 4 hours and 1 second ahead is reaped.

Failing-test command, from the repo root:

```sh
node --test --test-name-pattern='#235' playbooks/scripts/dev-server.test.mjs
```

It selects all four tests. A pattern that matches no title runs zero tests and exits 0, so the titles keep the `#235: ` prefix.

## Proof from the prototype (scratch copy of origin/main 51da113)

Against unchanged main code, all four tests fail by `AssertionError [ERR_ASSERTION]`, none by a thrown error:

- `4h and 1s ahead is not live` (`true !== false`)
- `ahead 14401000: taken over` (`undefined !== true`)
- `ahead 61000: taken over` (`undefined !== true`)
- `reaped nothing, reason live-claim`

The prototype ran the taken case first in tests 2 and 4. The plan puts the kept case first. With the two lines changed, the four tests pass and the whole file passes 68 of 68.

## Files to touch

- `playbooks/scripts/dev-server.mjs` (lines 205 and 363, one comment line above each)
- `playbooks/scripts/dev-server.test.mjs` (four tests)

## Doc lines to update

None. The script header (lines 1 to 25) and `playbooks/factory.md` describe the port lock and the 4-hour rule but not their direction, and no flag or exit code changes.

## Acceptance checks

1. The failing-test command fails at the test commit and passes at the head (test-first gate).
2. A port held by a claim more than 4 hours ahead is taken by `lock` at once: test 2.
3. A claim 1 hour ahead still holds the port: test 2, kept case.
4. A holderless port folder more than 60 seconds ahead is taken over, and one 10 seconds ahead is kept: test 3.
5. `reap` spares a server whose claim is 1 hour ahead and reaps one whose claim is more than 4 hours ahead: test 4.
6. `node --test playbooks/scripts/dev-server.test.mjs` passes in full.
7. Every recipe check passes in the clean-clone proof.

## Gates

`.factory/recipe.yml` checks. `dev-server-tests` is the relevant one. The others do not read this file.

## Overlap with open PRs

PR #236 (#195) and PR #234 (#194) also change `dev-server.mjs` and its test file. The changed code lines do not overlap. If one merges first and this branch conflicts, main is merged into `factory/235` and the gates rerun. The branch is never rebased.

## Open decisions

1. Threshold. **A (planned):** the issue's rule, `Math.abs` with the existing 4-hour and 60-second windows. **B:** a small fixed allowance for future times (for example 60 seconds), so a claim more than a minute ahead is stale at once. B departs from PR #236's shape and from the issue text.
2. `pick-up.mjs` keeps the same one-sided checks: `isStale` (line 176), the unreadable-lock mtime (line 518), and the usage-limit reset and retake checks (lines 535 and 667). After this change, `dev-server` can judge a claim more than 4 hours ahead dead, and take its port or reap its server, while `pick-up busy` still counts the same lock as running. This is not in this change, because the issue scopes it to `dev-server.mjs`. A follow-up `factory` issue is filed with the PR.

## Not in this change

- Diagrams: none. No trigger fired: one actor (the run that calls the script), no new status or transitions, one module, no new external system or journey.
- Journey: none, internal tooling, as in #167, #170 and #195. The vault's event model board lists #167 as internal tooling with no journey, so no board changes.
- UI evidence: not applicable, the repo has no `.factory/ui-capture.json` on origin/main.
