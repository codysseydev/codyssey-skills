# Plan for #194, dev-server.mjs: stop and reap reject --timeout

Issue codysseydev/codyssey-skills#194. Base origin/main 7c7c8f3. Branch `factory/194`. Kind: bug fix.

The issue has no `bug` label. It describes a defect: `stop` and `reap` accept a flag and do nothing with it, so a caller gets no error and no timeout. Swap the kind at approval if you read it as a feature.

Tier 3, set by `playbooks/scripts/dev-server.mjs`. AI policy: not-client, no warnings.

## Goal

`node playbooks/scripts/dev-server.mjs stop ... --timeout <s>` and `reap ... --timeout <s>` exit 2 with `{"ok":false,"reason":"usage","message":"<cmd> does not take --timeout"}`, as `lock` and `release` do since #170. `start` keeps `--timeout`.

## Change

`playbooks/scripts/dev-server.mjs`, `parseArgs` (lines 702 to 706 at 7c7c8f3):

- `--timeout` joins the per-command flag table, accepted only by `start`: `accepts.start` becomes `[...lockFlags, '--timeout']`, and the rejection loop runs over `[...lockFlags, '--timeout']` with the existing message `${cmd} does not take ${f}`.
- The line `if (given.has('--timeout')) throw new UsageError(...)` in the `lock`/`release` branch is deleted, because the table now covers it. The message for `lock` and `release` stays the same.

The usage header (lines 5 to 11) already lists `--timeout` only on `start`. No doc, lane prompt or playbook line passes `--timeout` to `stop` or `reap` (searched the repo, `~/.agents/playbooks/` and `~/.claude/scheduled-tasks/`), so no caller breaks.

## Tests

`playbooks/scripts/dev-server.test.mjs`, the two tests #170 added:

- `parseArgs takes a canonical port from 1 to 65535, and --timeout only on start`: the `lock`/`release` loop becomes a loop over four argument shapes (`lock` and `release` with `--run-id r --port 3000`, `stop --evidence /e`, `reap`). Each shape first parses without `--timeout` (control), then throws `UsageError` with `--timeout 5` added.
- `CLI: a bad --port, or --timeout on lock or release, exits 2 with a usage error` is retitled `... or --timeout on any command but start, ...`. Its local `run` helper stops inserting `--run-id r`, each `lock`/`release` case spells it out, and two cases are added: `stop --evidence <tmp> --port 47311 --timeout 5` and `reap --port 47311 --timeout 5`. Both expect exit 2 and reason `usage`. Port 47311 (`UNUSED_PORT`) keeps a pre-fix run away from the real :3000.

Failing-test command, from the repo root:

```sh
node --test --test-name-pattern=timeout playbooks/scripts/dev-server.test.mjs
```

The pattern selects exactly these two tests.

## Proof from the prototype (scratch copy of origin/main 7c7c8f3)

Before the fix, the command exits 1, 2 tests, 0 pass, 2 fail, both on assertions about the bug:

- `AssertionError [ERR_ASSERTION]: Missing expected exception (UsageError): stop --timeout`
- `AssertionError: stop --evidence <tmp> --port 47311 --timeout 5`, actual `[ 0, undefined ]`, expected `[ 2, 'usage' ]`

After the fix, the command exits 0 (2 of 2 pass), and the whole file passes 64 of 64. By hand, `stop --evidence <tmp> --port 47311 --timeout 5` and `reap --port 47311 --timeout 5` each print the usage JSON and exit 2.

## Acceptance checks

1. The failing-test command fails at the test commit and passes at the head (test-first gate).
2. `node playbooks/scripts/dev-server.mjs stop --evidence <tmp> --port 47311 --timeout 5` exits 2 with reason `usage`; the same for `reap --port 47311 --timeout 5`.
3. `start --timeout 30` still parses (the existing assertion in the parseArgs test).
4. Every recipe check passes in the clean-clone proof.

## Open decision

1. Where the rule lives. **A (planned):** `--timeout` joins the `accepts` table, and the duplicate `lock`/`release` line goes, so one table says which command takes which flag. **B:** add a literal `if (given.has('--timeout'))` throw for `stop` and `reap`, next to the one `lock` and `release` have, as the issue's "as lock and release do" reads literally.

## Not in this change

- Diagrams: none. No trigger fired: one actor (the run that calls the script), no new status or transitions, one module, no new external system or journey.
- Journey: none, internal tooling, as in #167 and #170. No event model board changed.
- UI evidence: not applicable, the repo has no `.factory/ui-capture.json` on origin/main.
