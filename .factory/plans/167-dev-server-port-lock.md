# Plan for #167, a per-port lock in dev-server.mjs so two runs cannot share a port

Issue codysseydev/codyssey-skills#167. Base origin/main d9c0ad9. Branch `factory/167`.

Kind: feature

## Goal

Two factory runs never hold the same dev-server port at once. A run takes a lock on the port for its whole capture window, another run waits up to 20 minutes and then reports its captures as not exercised, and a crashed run's lock is taken over. `playbooks/factory.md` tells a run when to take and release the lock.

## What exists today

Line numbers are origin/main d9c0ad9.

- `playbooks/scripts/dev-server.mjs` has `start`, `stop` and `reap`. `start` runs `cmdStop`, then kills any node-family listener on the port (`inspectListener`, `treeOf`, `killPids`), then spawns the run's server. Nothing records which run owns the port. `parseArgs` accepts only start, stop and reap and requires `--evidence` for every command except reap. `main` maps `UsageError` and `RefusedError` to exit 2, anything else to 1.
- `playbooks/scripts/pick-up.mjs` writes `locks/<lockName>/claim.json` as `{repo, issue, action, attempt, run_id, claimed_at}` (:566). `lockName(repo, issue)` is exported (:79). The module has a main guard (:675), so another script can import it without side effects. `handleStale` (:456) lists only `locksDir` and `expiredDir`, never anything else under `$FACTORY_HOME`.
- Callers of `dev-server.mjs`: `playbooks/factory.md` :132, :138, :140, :145, :150, :157, :173 (start and stop, no run id); the frontend lane prompt `scheduled-tasks/factory-pickup-frontend/SKILL.md:20` runs `reap` every tick; codyssey-frontend `origin/main:.factory/playbook.md:34` runs `start` without a run id, and :40 runs `stop`.

## Data shape

`$FACTORY_HOME/ports/<port>/holder.json` (default `~/.factory/ports/`), written once by the run that takes the lock:

```
{ "run_id": "85EF8D4C-...", "lane": "factory-pickup-frontend", "repo": "codysseydev/codyssey-frontend", "issue": 1080, "pid": 41234, "taken_at": "2026-12-03T13:00:00.000Z" }
```

- `repo` and `issue` come from the claim lock whose `claim.json` has `run_id` equal to `--run-id`, found by scanning `$FACTORY_HOME/locks/*/claim.json`. No such claim: `lock` and `start --run-id` refuse with exit 2, reason `no-claim`, because a holder without a claim would be stale the moment it is written.
- `lane` comes from a new optional `--lane <name>` flag (the lane's scheduled task name) and is `null` when absent. `claim.json` has no lane field, and adding one to pick-up is not needed for any rule.
- `pid` is the pid of the process that called `dev-server.mjs` (`process.ppid`). The script itself exits at once. It is a hint for a human reading the file; no rule reads it.

A holder is live unless one of these is true (the issue's stale rule):

1. `locks/<lockName(repo, issue)>/claim.json` is missing or does not parse.
2. Its `claimed_at` is more than 4 hours old (`isLiveClaim`, already in dev-server.mjs).
3. It has a `run_id` field that differs from the holder's. A `claim.json` without `run_id` skips this test.

A port folder with no readable `holder.json` counts as live for 60 seconds from its mtime (a take caught between `mkdir` and the write), then as stale.

## Change

### `playbooks/scripts/dev-server.mjs`

1. A lock module inside the file, one function `takeLock(sys, o)` used by `lock` and `start`:
   - `mkdirSync(ports/<n>)` without `recursive` (parent created first). Success: write `holder.json`, return `{held: true, taken: true}`.
   - EEXIST: read `holder.json`. Same run id: return at once without rewriting (`{held: true, taken: false}`). Live holder of another run: sleep 5 s (`sys.sleep`) and try again until `--lock-wait` seconds have passed, then throw `LockTimeoutError` with the holder. Stale holder: rename the folder to `ports/.stale-<n>.<ms>.<uuid>`, read the moved `holder.json`, and if it is not the holder judged stale (another run took it in between), rename it back and loop; otherwise remove the moved folder and loop to `mkdir`. Same move-and-compare idea as pick-up's `expired/` take.
   - `--lock-wait 0` tries once.
2. New commands:
   - `lock --run-id <id> --port <n> [--lane <name>] [--lock-wait <s>]`: `takeLock` only, spawns nothing, kills nothing. A backend run uses it for :8001, where its own Docker container listens and `start` would refuse.
   - `release --run-id <id> --port <n>`: removes `ports/<n>/` when its holder has that run id. A port with no folder, or held by another run id, exits 0 with `{ok: true, released: false}` and changes nothing.
3. `start` gains `--run-id <id>`, `--lane <name>` and `--lock-wait <s>`. With `--run-id`, `cmdStart` calls `takeLock` first, before `cmdStop` and before it touches the port. Without `--run-id` (the codyssey-frontend project file today), `start` takes no lock but still waits for a live holder of the port and exits 3 the same way, so an old caller can never kill a locked run's server. Existing flags keep their meaning; `--timeout` stays the server start-up timeout.
   - A `start` that fails after taking the lock keeps it. The run releases on its failure path (factory.md). `stop` never releases, because stage 5 runs stop, start (second `main` worktree), stop, start under one run id.
4. `reap` returns `{ok: true, reaped: [], reason: 'port-locked', holder}` when a live holder holds the port. The frontend lane prompt runs `reap` every tick, and a backend run's frontend server sits in a worktree whose name matches no claim lock, so without this a tick would kill it mid-capture.
5. `parseArgs`: commands start, stop, reap, lock, release. `--evidence` required for start and stop only. `lock` and `release` require `--run-id` and an explicit `--port`, and take no `--evidence`, `--worktree` or command. `--lock-wait` is an integer of 0 or more, default 1200. `o.ports` is `$FACTORY_HOME/ports`.
6. `main`: `LockTimeoutError` exits 3 with `{ok: false, reason: 'port-locked', port, holder, waited_s}` on stdout. Exit 2 and 1 keep their meaning. The header comment lists the new commands and exit 3.
7. `import { lockName } from './pick-up.mjs'` rather than a copy, so the two scripts cannot disagree on lock names. Both install to `~/.agents/playbooks/scripts/`.

### `playbooks/scripts/dev-server.test.mjs`

Tests use a temp `FACTORY_HOME` with fake claim locks and the existing fake `sys` (injected `now`, `sleep`, `spawnDetached`), plus one subprocess test of the real CLI for exit 3.

### `playbooks/scripts/pick-up.test.mjs`

One test: a sweep over a stale lock leaves `ports/3000/holder.json` in place.

### `playbooks/factory.md`

- New bullet in stage 2 UI evidence, after the `start` sentence at :138: the port lock. `start` takes `--run-id <run id>` (the `run_id` from the claim JSON) and `--lane <scheduled task name>` when the run has one. The lock covers the whole capture window, the same run id takes it again without waiting, another run waits up to `--lock-wait` seconds (default 1200, 20 minutes), and exit 3 means every capture is not exercised, like exit 2. A backend run that needs :8001 without a node server runs `dev-server.mjs lock --run-id <run id> --port 8001`.
- Release lines, each right after the `stop` the step already names: :132 (any `failed` or give-up in stages 2 to 5), :140 (plan stop), :145 (before the clean-clone proof, the end of the stage 5 capture window), :157 (three fix rounds), :173 (archive). Each is `node ~/.agents/playbooks/scripts/dev-server.mjs release --run-id <run id> --port <n>` for each port the run took. `release` is safe when the run holds nothing.
- :150 UI gate: `start` gains `--run-id <run id>`, and the second `main` worktree's server starts under the same run id.

### `README.md`

:147 to :150: list `lock` and `release` next to start, stop and reap, and the lock folder.

No ADR: the decisions are recorded in the design note (codyssey-docs `Technical/Backend UI Captures.md` at 86534838, decisions 2, 13, 14) and live in one script.

## Tests, one per acceptance criterion

1. First `start --run-id` takes the lock and writes `holder.json` with all six fields.
2. The same run id takes it again without waiting (`sleep` never called) and leaves `taken_at` as it was.
3. `lock` writes `holder.json` and never calls `spawnDetached`, `kill` or `listeners`.
4. A second run id with `--lock-wait 3` waits and throws `LockTimeoutError`; the CLI subprocess test with `--lock-wait 1` exits 3 with reason `port-locked`.
5. `release` removes the folder, parses without `--evidence`, and a release by another run id or for a free port exits 0 and changes nothing.
6. Takeover: holder with a missing claim lock, with `claimed_at` older than 4 hours, with a `claim.json` naming another run id. A `claim.json` with no `run_id` field and a fresh `claimed_at` stays live.
7. A port folder with no `holder.json` younger than 60 s is live, older is taken over.
8. `start` without `--run-id` waits for a live holder and exits 3; with no holder it starts and writes no `holder.json`.
9. `reap` leaves a listener alone while a live holder holds the port.
10. `lock` and `start --run-id` with no matching claim refuse with exit 2, reason `no-claim`.
11. `parseArgs`: lock and release need `--run-id` and `--port`; `--lock-wait` rejects negatives and non-integers.
12. pick-up's stale sweep leaves `ports/` untouched (pick-up.test.mjs).

## Gates

Tier 3 (`playbooks/scripts/dev-server.mjs`). Every recipe check in `.factory/recipe.yml`, proven from a clean clone. One independent reviewer on the diff. No Kanon audit (no PHP). Acceptance run: the issue's checks as gate rows, including `ls $FACTORY_HOME/ports/<n>/holder.json` after `lock` and after `release` against a temp `FACTORY_HOME`, and `grep -n -e 'exit 3' -e 'lock-wait' -e '20 minutes' playbooks/factory.md`. No dry run (nothing under `factory/bootstrap/`). No UI evidence (no `.factory/ui-capture.json`).

Baseline at d9c0ad9 (Node 26.13.0): dev-server 39 pass, pick-up 108 pass.

## Out of scope

- The codyssey-frontend `.factory/playbook.md` wording (pass `--run-id` and `--lane` to `start`, release at its stops). This run files that issue in codysseydev/codyssey-frontend at the PR stage, once the interface is final. Until it lands, the frontend's `start` takes no lock but still waits for a locked port.
- `capture-ui.mjs` (separate issue), the backend `.factory/playbook.md` and `.factory/ui-capture.json` (codysseydev/codyssey).
- Taking over unlocked node servers stays as merged in #165.
- Event model. Skip, no journey for internal tooling, as plans 10 and 21 did.

## Diagrams

Three triggers fired: actors (frontend lane run, backend lane run, the owner's own dev server), a new status with transitions (the port lock), and a flow across two modules (`dev-server.mjs` reads `pick-up.mjs` claim locks).

```mermaid
flowchart LR
    FR[Frontend lane run]
    BR[Backend lane run]
    OW[Owner's own pnpm dev]
    subgraph DS[dev-server.mjs]
        U1([Take :3000 for a capture window])
        U2([Take :8001 without a server])
        U3([Release a port])
        U4([Take over an unlocked node server])
    end
    FR --> U1
    BR --> U1
    BR --> U2
    FR --> U3
    BR --> U3
    U4 --> OW
```

```mermaid
stateDiagram-v2
    [*] --> Free
    Free --> Held: lock or start --run-id
    Held --> Held: same run id takes it again
    Held --> Free: release by the holder's run id
    Held --> Stale: claim lock gone, claimed_at over 4 h, or another run id in claim.json
    Stale --> Held: next lock or start moves it aside and takes it
    Held --> Held: another run waits up to --lock-wait (default 1200 s), then exits 3
```

```mermaid
sequenceDiagram
    participant B as Backend run (run id B)
    participant F as Frontend run (run id F)
    participant D as dev-server.mjs
    participant P as ~/.factory/ports/3000
    participant L as ~/.factory/locks
    B->>D: start --run-id B
    D->>L: find claim.json with run_id B
    D->>P: mkdir, write holder.json
    D-->>B: ok, server up
    F->>D: start --run-id F
    D->>P: mkdir fails, read holder.json
    D->>L: B's claim live?
    loop every 5 s, up to --lock-wait
        D->>P: try again
    end
    B->>D: release --run-id B --port 3000
    D->>P: remove folder
    D->>P: mkdir, write holder.json for F
    D-->>F: ok, server up
```

## Open decisions

None blocking. Choices the owner confirms at plan approval: `--run-id` optional on `start` (old callers wait but take no lock), `lane` from an optional `--lane` flag, `pid` is the caller's pid and informational, refusal with exit 2 when the run id has no claim, the 60 second grace for a folder with no `holder.json`, and `reap` skipping a locked port.
