# Plan for #170, owner-checked dev-server takeover mutex

Issue codysseydev/codyssey-skills#170. Base origin/main 8ef8001. Branch `factory/170`.

Kind: bug fix

`Kind` is `bug fix` although the issue has no `bug` label. Findings 1 to 3 are defects and the acceptance check is test-first. The owner confirms at approval.

## Goal

The takeover mutex in `playbooks/scripts/dev-server.mjs` is removed only by the run that owns it, or by a waiter that proves the owner is gone. Findings 2 to 5 of the issue are fixed or pinned in the same change.

## What the code does today

The issue was written against ff1cd9c (#167). `git diff ff1cd9c origin/main` over `dev-server.mjs` and `dev-server.test.mjs` is empty, so every finding still describes main. Line numbers below are main's.

- `:374` `tryTakeMutex` makes the folder `.takeover-<port>` with `mkdirSync`. When it exists, it stats the folder, and when the mtime is over 30 s old it renames whatever is at the path to a unique name and deletes that. It never checks that the folder it removes is the one it judged.
- `:396` `takeOverStale` and `:463` `cmdRelease` remove the mutex path in their `finally`. An owner that stalled for over 30 s deletes the mutex of whichever run holds the path by then.
- `:464` `cmdRelease` runs `mkdirSync(o.ports, { recursive: true })` before it looks at anything, so a release with no `ports/` folder creates one.
- `:503` `cmdStart` awaits `cmdRelease` inside its `catch`. A throw there replaces the start error.
- `:654` `--port` and `--timeout` share one check, `Number(v)` is a positive integer. `65536` and `1e3` pass. `parseArgs` takes `--timeout` for every command.
- `takeLock` returns `{ taken: false, holder }` for the run's own holder before it looks at staleness (`holder?.run_id === o.runId`), so finding 5 already holds on main. The test pins it.

## Finding 1: the race, and the design

Waiters W1 and W2 both judge the old mutex M1 stale. W1 clears it. W3 creates M2. W2's rename then moves M2 aside, and W4 takes the path while W3 is inside. The cause is that the check (a stat of the path) and the act (a rename of the path) name a place, not a generation of the mutex.

### Design: address the generation, not the path

The mutex folder holds one file, `<token>.owner`, with a random hex token. Only a rename or unlink of that exact file name can act on that generation.

- Take. Make `<mutex>.new-<token>/` with `<token>.owner` inside, then `renameSync(tmp, mutex)`. Success means taken, and the call returns the token. `ENOTEMPTY` or `EEXIST` means held: remove the temporary folder and judge. The path is never a folder without an owner file.
- Judge. Read the folder, find the `*.owner` entry, stat it, then call `sys.now()`. Over 30 s old is stale. No `.owner` entry means an owner is mid-release: return false and poll.
- Break a stale generation. `unlinkSync(mutex/<T>.owner)`. One caller wins per generation. `ENOENT` means another waiter or the owner got there first: return false. The winner then calls `rmdirSync(mutex)` and ignores `ENOENT` and `ENOTEMPTY`.
- Release (the owner's `finally` in `takeOverStale` and `cmdRelease`). The same `unlinkSync(mutex/<T>.owner)`. `ENOENT` means a waiter broke this generation, and nothing else is removed, because the folder at the path may be another run's. Otherwise `rmdirSync(mutex)`, ignoring `ENOENT` and `ENOTEMPTY`.

Invariant. Only the caller whose `unlink` of `<token>.owner` succeeds may clear that generation, and `rmdir` refuses a folder that holds another owner file. A waiter holding a stale judgement of generation T cannot touch generation T2, because `T.owner` is not in it.

### Where this differs from the proposed design

The brief proposed `rename(mutex/T.owner, mutex/T.broken)`, then renaming the folder to a unique name and deleting it. The prototype uses `unlink` and `rmdir` instead, for two reasons.

1. Liveness (argued, not run in the prototype). After the rename to `.broken`, the folder is non-empty and has no `.owner` file. Waiters return false and poll. If the winner dies before it removes the folder, nobody can take or clear the path again. With `unlink`, the worst leftover is an empty folder, and the next take renames onto it.
2. Size. No `.broken`, `.released` or `gone` names, and no second rename on the path. The folder rename in the proposal acts on the path, which is the mistake being fixed.

If the owner prefers the `.broken` marker for diagnosing (open decision 1), the cost is a cleanup rule for a folder that holds only `.broken` or `.released` files.

### Checked on this machine (Darwin 27.2.0, APFS)

- `rename(dir, emptyDir)` succeeds. An empty mutex folder left by the old code is replaced by the first take.
- `rename(dir, nonEmptyDir)` fails with `ENOTEMPTY`.
- `mock.method(fs, 'renameSync', ...)` plus `syncBuiltinESMExports()` reaches the named imports in `dev-server.mjs`. The interleaving test sees W2's rename on main and W2's unlink on the fix.

### Residual risk

A paused owner whose mutex was broken still runs its in-flight critical section while the new holder runs. The token only stops it from deleting the new holder's mutex. The critical section is a re-read of one `holder.json` and one `rmSync` of a port folder, so the overlap needs a stall over 30 s inside it, and the re-check against `judged` guards the remove. The change does not close this window and does not claim to.

A crash between the temporary folder's `mkdir` and its rename leaves `.takeover-<port>.new-<token>/` behind. It is harmless and never read. Nothing removes it.

### Rejected: re-stat inode and mtime right before the rename

The issue's other option. It narrows the window between the check and the act, and does not close it. A stat and a rename are two system calls, and W3 can create M2 between them. It also relies on mtime resolution and inode reuse. The generation-addressed `unlink` has no such gap.

## Fix per finding

| # | Fix |
|---|---|
| 1 | The design above. `tryTakeMutex` returns a token or `undefined`, `releaseMutex(o, token)` is new, `takeOverStale` and `cmdRelease` pass the token to it. Imports gain `rmdirSync` and `unlinkSync`. |
| 2 | `cmdRelease` returns `{ ok: true, port, released: false }` when `ports/<port>` does not exist, before it takes the mutex. The mutex take creates a folder inside `ports/`, so it cannot run without that folder. |
| 3 | The cleanup `cmdRelease` in `cmdStart`'s `catch` sits in its own `try/catch` that drops the cleanup error. The start error is rethrown. |
| 4 | `--port` must match `^[1-9]\d{0,4}$` and be at most 65535. `--timeout` stays a positive integer. `lock` and `release` throw `UsageError` on `--timeout`, in the same block as their other flag checks. The CLI maps `UsageError` to exit 2. |
| 5 | A test only. |

## Tests

One command, no docker: `node --test playbooks/scripts/dev-server.test.mjs`.

The failing-test commit holds the tests for findings 1 to 4, subject `test: failing test for #170`. It also changes three existing tests (`a held takeover mutex ...`, `release waits for a held takeover mutex ...`, `release clears a takeover mutex older than 30 seconds ...`) to build the held mutex through a `holdMutex` helper instead of a bare `mkdirSync`. The helper writes a `someone.owner` file and sets the time on both the file and the folder, so these three pass on main and on the fix. The implement run renames the third one, since under the fix nothing is renamed.

Two helpers serve the new tests.

- `crashedOwner`: a child process runs `takeOverStale` and kills itself with SIGKILL on its first clock read, so the old mutex comes from a real crashed owner and not from a hand-made folder. It works on both versions.
- `interceptNextMutexWrite`: a one-shot mock of `renameSync` and `unlinkSync`, armed for the first call whose source is the mutex path or inside it. A take rename (`<mutex>.new-<token>`) does not match. On main nothing goes through `sys` between the stat and the rename, so a `sys.now()` hook cannot interleave there.

Results on main (base 8ef8001) with the new tests only. Six of the seven new tests fail, each on an assertion about the bug:

| Test | On main | Failing assertion |
|---|---|---|
| `two waiters that judged one crashed mutex stale cannot let a fourth caller in while a third holds the mutex` | fail | `W4 got the mutex while W3 held it` (`true !== false`) |
| `an owner paused past 30 seconds does not delete the mutex of the run that took over` | fail | `A's release deleted C's mutex` (`true !== false`) |
| `release with no ports folder reports released:false and creates no folder` | fail | `existsSync(h.ports)` is `true`, expected `false` |
| `a start that fails reports its own error when the cleanup release throws` | fail | input `Error: cleanup boom` did not match `/could not start: nope/` |
| `parseArgs takes a canonical port from 1 to 65535, and --timeout only on start` | fail | `Missing expected exception (UsageError): --port "65536"` |
| `CLI: a bad --port, or --timeout on lock or release, exits 2 with a usage error` | fail | `lock --port 65536`: exit code `0`, reason `undefined`, expected `2` and `usage` |
| `a lock by the run that holds a stale holder returns at once and keeps the holder and the port folder` (finding 5) | pass | pins behaviour, goes in a later commit |

With the fix, all 64 tests pass in three consecutive runs, and `node --test playbooks/scripts/pick-up.test.mjs` passes (168 tests). A direct CLI run exits 2 with `reason: usage` for `--port 65536`, `--port 1e3`, `--port 03`, and `--timeout 5` on `lock` and on `release`.

The CLI test creates a valid claim first. With no claim, `lock` exits 2 on main too, for the wrong reason (`no-claim`), and the test would pass without the fix.

## Commit order

1. `test: failing test for #170`: the six failing tests and the three adapted ones. Only the test file changes.
2. Fix finding 1: the mutex.
3. Fix finding 2: `release` without `ports/`.
4. Fix finding 3: cleanup error.
5. Fix finding 4: argument checks.
6. Pin finding 5: the same-run-id test, which passes on main.
7. Archive: delete `.factory/plans/170-owner-checked-takeover-mutex.md`, last commit.

The prototype diff is saved at `~/.factory/evidence/codysseydev-codyssey-skills-170-a1/prototype.patch` for the implement run to reuse.

## Acceptance checks

| Issue check | Test |
|---|---|
| The interleaved-waiter test fails on ff1cd9c and passes after the change | `two waiters that judged one crashed mutex stale cannot let a fourth caller in while a third holds the mutex`, and `an owner paused past 30 seconds does not delete the mutex of the run that took over` |
| `release` on a missing `ports/` folder leaves no folder behind | `release with no ports folder reports released:false and creates no folder` |
| A throwing cleanup release surfaces the original start error | `a start that fails reports its own error when the cleanup release throws` |
| `--port 65536`, `--port 1e3` and `--timeout 5` on `lock` or `release` exit 2 | `parseArgs takes a canonical port from 1 to 65535, and --timeout only on start`, and `CLI: a bad --port, or --timeout on lock or release, exits 2 with a usage error` |
| `node --test playbooks/scripts/dev-server.test.mjs` passes | the whole file, run at the head commit |
| Same-run-id re-take over a stale holder (change item 5) | `a lock by the run that holds a stale holder returns at once and keeps the holder and the port folder` |

## Gates

The `.factory/recipe.yml` checks, from the worktree root at the head commit, plus the test-first gate: `node ~/.agents/playbooks/scripts/test-first.mjs --dir <worktree> --issue 170 --command 'node --test playbooks/scripts/dev-server.test.mjs'`. The repo has no reviewer skill and no PHP, so the Kanon audit does not apply.

## Journey

None. Internal tooling, as in #167. No event model change.

## Diagrams

Trigger fired: new transitions on one status (the mutex generation). No other trigger fired: one actor role (a run), one module, no external system.

```mermaid
stateDiagram-v2
    [*] --> absent
    absent --> held: take by rename of the temporary folder
    held --> held: another take fails with ENOTEMPTY
    held --> released: owner unlinks T.owner
    held --> broken: waiter unlinks T.owner after 30 s
    released --> removed: rmdir of the empty folder
    broken --> removed: rmdir by the waiter that won the unlink
    removed --> [*]
    broken --> held: a newer take renames onto the empty folder
    released --> held: a newer take renames onto the empty folder
```

`released` and `broken` are the same folder state, an empty folder, reached by two different callers. Whoever loses the unlink gets `ENOENT` and removes nothing, so a stale `T.owner` unlink never changes a newer `held` generation.

## Out of scope

- `stop` and `reap` also accept `--timeout` and ignore it. Left as they are. Follow-up issue at the PR stage.
- Closing the paused-owner overlap (see Residual risk).
- Removing stray `.takeover-<port>.new-<token>/` folders.

## Owner follow-ups

- The factory runs the installed copy. The change reaches `~/.agents/playbooks/scripts` on the next `install.mjs` run after merge. Nothing under `~/.agents` or `~/.claude` is touched by this run.

## Open decisions

The plan implements each recommended option. Answer on the issue to change one.

1. How a waiter breaks a stale generation.
   - **A. `unlink` of `T.owner`, then `rmdir` (recommended).** No stuck state if the winner dies. Smaller.
   - **B. Rename `T.owner` to `T.broken`, then rename the folder away**, as first proposed. Leaves a `.broken`-only folder that nobody can clear if the winner dies, unless a cleanup rule is added.
2. Whether a throwing cleanup release is reported anywhere.
   - **A. Drop it silently (recommended).** The issue asks only that the start error survive.
   - **B. Attach it to the start error as `cause` or print it to stderr.**
3. Whether `--timeout` gets the same canonical-decimal check as `--port`.
   - **A. Leave it (recommended).** The issue names only `--port`. `--timeout 1e3` still passes.
   - **B. Apply `^[1-9]\d*$`.**
