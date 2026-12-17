# 344: dev-server.test.mjs leaves detached node servers running

Issue: codysseydev/codyssey-skills#344. Kind: bug fix. Estimate: ~130 changed lines, tests included.

## Cause

The integration test in `playbooks/scripts/dev-server.test.mjs` ("integration: start, take over, stop and reap against real node processes") spawns an outsider server with `detached: true, stdio: 'ignore'` and `unref()`. It also starts launcher trees through the `start` CLI, which spawns detached. Only the test's own `stop` and `reap` calls kill them, and the final `rmSync(root, ...)` is at the end of the test body. An assertion that throws between `start` and `stop`, or a harness kill, leaves the processes and the temp root behind.

## Approach

1. A small registry in the test file: `track(pid)` records a pid, `trackRoot(dir)` records a folder. `cleanup()` is idempotent. For each pid it sends `SIGKILL` to the process group (`process.kill(-pid, 'SIGKILL')`) and then to the pid itself, and tolerates `ESRCH` and `EPERM`. It then removes each folder with `rmSync(dir, { recursive: true, force: true })`.
2. Pids come from three places: the outsider pid, the pids the `start` CLI prints (`started.out.pids`, `left.out.pids`) and the pids in each evidence dir's `dev-server.json`. Cleanup reads those files too, so a pid is covered even when the assertion that would have recorded it never ran.
3. The integration body runs in `try { ... } finally { cleanup() }`, and `after(cleanup)` covers the case where the test is skipped or aborted by the runner. The temp root removal moves into `cleanup()`.
4. Proof of cleanup: a second test runs the same scenario with a forced throw after `start` (an env switch read by a shared scenario function, not a copy of it) inside its own `try/finally`. It asserts that every recorded pid is dead and `makeSys().listeners(port)` is empty after the finally block.

## Failing test first

The new test from step 4, committed alone with the subject `test: failing test for #344`. It fails on the current code because nothing kills the pids when the scenario throws. Command: `node --test --test-name-pattern="#344" playbooks/scripts/dev-server.test.mjs`.

## Files

- `playbooks/scripts/dev-server.test.mjs` only. No change to `dev-server.mjs`.

## Verification beyond the recipe

Before and after one run of `dev-server-tests`, count processes matching `createServer((q,r)=>r.end(` with `pgrep -fc`. The count must not grow, and no listener may remain on the test ports.

## Out of scope

The `dev-server-test-` folders that the other tests in this file create with `tmp()` and remove inline: #345 covers them. Timeouts on `lsof` are #309 and already merged.

## Owner decisions

None open for this plan.
