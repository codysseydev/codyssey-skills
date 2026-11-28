# Plan for #143, send cost in stage events so /metrics shows cost per merged PR

Issue codysseydev/codyssey-skills#143. Base origin/main 67edd6a. Branch `factory/143`.

Kind: feature

## Goal

Every stage event a factory run sends for its claimed issue carries `cost_usd`: the estimated cost of the run's API calls since the run's previous event, main session and subagents together. The dashboard already sums `cost_usd` per issue, so that sum becomes the cost of the issue across its plan, implement and archive runs. Showing it on `/metrics` is a dashboard change, filed as a linked follow-up.

## What exists today

Line numbers are origin/main 67edd6a in this repo, and origin/main of codysseydev/codyssey-factory-dashboard where the path is a dashboard path.

- `playbooks/factory.md:176`: "`cost_usd` is not sent. A run cannot read its own spend: the desktop app's `get_usage` tool (checked 2026-11-24) returns plan-limit percentages, an account-level extra-usage flag and context tokens, with no per-session dollar figure." Plan 79 decision 3 chose this and named the alternative this plan takes: "a follow-up issue for a script that estimates cost from the session transcript's token usage and model prices" (`.factory/plans/79-dashboard-stage-fields.md:111`).
- The `report_stage` tool already takes `cost_usd: z.number().optional()` (dashboard `mcp/report-stage/server.ts:102`). The ingest validator accepts a number of 0 or more, strict, with no coercion (dashboard `src/stage-event.ts:225`). The column is `cost_usd REAL`, nullable (dashboard `migrations/0001_stage_events.sql:13`). `playbooks/scripts/send-stage.mjs` passes its arguments through untouched. No sender change is needed for the field.
- The dashboard sums `cost_usd` over an issue's events (dashboard `src/lib/runDetail.ts:24-40` `summarizeEvents`, `src/lib/boardStore.ts:103`) and shows it as "Spend" on the issue page. So each event must carry the increment since the previous event, never a running total.
- `/metrics` selects no cost: dashboard `src/lib/metricsStore.ts:34-37` reads `id, repo, issue_number, pr_number, stage, waiting_reason, owner_count, occurred_at`. Its unit is the merged issue (`IssueMetrics`, dashboard `src/lib/metrics.ts:125-138`).
- The dashboard repo has no `.factory/` and is not in any lane's `--repo` list, so a factory run cannot change it.

## Probes against the code

Run on 2026-11-28 on the factory machine. Scratch scripts in `/private/tmp/claude-501/probe-143/`, not committed.

1. Where a run can read its own use. A subagent's Bash sees `CLAUDE_CODE_SESSION_ID` equal to the parent session's id. The session transcript is `~/.claude/projects/<encoded cwd>/<session_id>.jsonl`. Subagent transcripts sit under `<session_id>/subagents/`: flat for every spawn depth (0 to 3 seen), plus `subagents/workflows/wf_*/agent-*.jsonl`. Only `type: "assistant"` lines carry `.message.usage`. One API response is written once per content block with identical usage, so sums dedupe by `.message.id` (1:1 with `requestId`). Main and subagent message ids do not overlap.
2. Advisor calls. They are not on `.message.model`. Each line's `usage.iterations[]` holds `type: "advisor_message"` entries with their own `model` and token counts. The top-level `usage` excludes them, so adding them counts nothing twice.
3. Calibration against the app's own figure (`~/.claude.json` `projects.<cwd>.lastCost` and `lastModelUsage`) on four finished sessions, priced with the desktop app's `additionalModelCostsCache` rates, advisor iterations included:

| Session | Estimate | App `lastCost` | Gap |
|---|---|---|---|
| codyssey-frontend 4403aa80 | $16.12 | $16.88 | 4.5% |
| vantagejobs 4b5bec20 | $34.80 | $35.69 | 2.5% |
| codyssey-docs 45ecbe95 | $0.88 | $0.91 | 4.0% |
| home 7d442017 | $0.66 | $0.76 | 13% |

   Sonnet and the advisor model match the app to the token and the cent in every session. The gap is calls the app counts that write no assistant line: extra uncached opus input and cache reads, and haiku use (up to 937k input tokens and 28 web searches) with few or no haiku lines. Side calls such as title generation are the likely source (inferred, not proven). The estimate is a floor, 2.5% to 13% under the app's figure on these sessions.
4. The app also writes `type: "cost-state"` lines whose `totalCostUSD` equals `lastCost` exactly, but only at turn end. A scheduled run is one long turn, so none exists while the run works (the planning session had none at the probe). It cannot feed a mid-run event.
5. Price table. `additionalModelCostsCache` (USD per million tokens, web search USD per request) agrees with the published price table on every price both list: Opus 5.5 $4 / $20, cache read $0.20; Sonnet 5.5 $2 / $10, cache read $0.10; Haiku 5.5 $0.10 / $0.50; Fable 5.2 $8 / $40, cache read $0.20. Cache writes are 1.25x input for 5 minutes and 2x input for 1 hour. Opus 5.5 has a `fast` tier ($8 / $40, writes $10 / $16, read $0.40). Haiku 5.5 has a tier above 100,000 prompt tokens ($0.50 / $2.50, writes $0.625 / $1, read $0.05).
6. Overhead of reading it. A haiku subagent that runs one command cost $0.008 and $0.016 in the planning session, whose own estimate at the probe was about $6.
7. The `report-stage` MCP server process of the planning session has `CLAUDE_CODE_SESSION_ID` (equal to that session's id) and `CLAUDE_PROJECT_DIR` in its environment, so it could compute the cost itself (decision 2).

## Change

### `playbooks/scripts/run-cost.mjs` (new)

One command, `next`, in an importable module with injectable `home`, `env` and file reads, like `pick-up.mjs`.

`node run-cost.mjs next [--session <id>] [--state-dir <dir>]`

- Session id: `--session`, else `CLAUDE_CODE_SESSION_ID`. Neither: print `{ "cost_usd": null, "reason": "no session id" }` and exit 0.
- Files: the one `~/.claude/projects/*/<id>.jsonl` (found by session id, never by newest file) and every `*.jsonl` under `~/.claude/projects/*/<id>/subagents/`, recursively. No transcript: `cost_usd` null with the reason, exit 0.
- Calls: `type: "assistant"` lines, deduped by `.message.id`. Each call prices its top-level `usage` at `.message.model`, plus each `usage.iterations[]` entry of `type: "advisor_message"` at its own `model`.
- Price per call: input, output, cache read, 5-minute and 1-hour cache writes (`usage.cache_creation.ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`), and `server_tool_use.web_search_requests` at $0.01 each. Use the `fast` rates when `usage.speed` is `"fast"`, and the long-prompt rates when the call's prompt tokens (input, cache read and cache writes) exceed the model's threshold.
- Prices: a `PRICES` table in the file, USD per million tokens, with `PRICES_CHECKED = '2026-11-28'` and the source named in a comment. Models: claude-fable-5, 5-1 and 5-2; claude-opus-4-5, 4-6, 4-7, 4-8, 5 and 5-5; claude-sonnet-4-6, 5 and 5-5; claude-haiku-4-5 and 5-5. Ids are matched after dropping a trailing `-YYYYMMDD`.
- Any call on a model the table lacks: print `cost_usd: null` and `unpriced: [<models>]`, and leave the state as it was. No partial sum.
- Increment: the state file `<state dir>/<session id>.json` (default `~/.factory/cost/`) holds `reported_usd`. `next` computes the session total, prints `cost_usd = max(0, total - reported_usd)` rounded to 6 decimals, then writes `reported_usd = total` through a temp file and a rename.
- Output: one JSON line `{ session_id, cost_usd, total_usd, calls, unpriced, files }`. Exit 0, except on a usage error (exit 2).

### `playbooks/scripts/run-cost.test.mjs` (new)

`node:test` with fixture transcripts written into a `mkdtemp` home. One test per row 1 to 7 of the tests table.

### `playbooks/factory.md`

1. Dashboard events: replace the `cost_usd` bullet (`:176`) with this rule. Every event a run sends for its claimed issue carries `cost_usd`. Right before each `report_stage` call, the subagent that runs `node ~/.agents/playbooks/scripts/run-cost.mjs next` returns its JSON. The event sends its `cost_usd` when it is a number, and leaves the field out when it is null, with `reason` or `unpriced` named in the summary. It is an estimate at API list prices, a floor 2.5% to 13% under the app's own figure (probe 3), not the bill on a Team plan. It is the increment since the run's previous event, because the dashboard sums the field. A subagent still running when an event is sent counts in the next event. What the run spends after its last event (the release step and the final message) is not sent. The stale-lock `failed` events the lane prompt sends carry no `cost_usd`.
2. Models and check tiers table, the `haiku` row: add "the `run-cost.mjs next` read".

### `.factory/recipe.yml` and `.factory/playbook.md`

Add the check `run-cost-tests: node --test playbooks/scripts/run-cost.test.mjs` to the recipe, and name it in the project file's `## Checks` list. Both are trusted-commands paths, so the PR flags them.

## Diagrams

No diagrams: no trigger fired. As in plan 79, the change sets a field on the existing `report_stage` call. The new script reads local transcript files inside the run. It adds no actor, no status or transition, no new flow across modules or repos, and no external system or journey.

## Tests, one per acceptance criterion

| # | Criterion | Check |
|---|---|---|
| 1 | Duplicate lines of one `message.id` count once | `run-cost.test.mjs` |
| 2 | Subagent files count, at any depth and under `workflows/` | `run-cost.test.mjs` |
| 3 | Advisor iterations price at their own model, and top-level usage is not doubled | `run-cost.test.mjs` |
| 4 | Fast and long-prompt tiers apply, and web search prices per request | `run-cost.test.mjs` |
| 5 | An unknown model gives `cost_usd` null, names the model, and leaves the state | `run-cost.test.mjs` |
| 6 | Two `next` calls with new lines between: the second prints only the increment, and the increments sum to the total | `run-cost.test.mjs` |
| 7 | No session id or no transcript gives `cost_usd` null with a reason and exit 0; the session's own file is picked when other sessions share the folder | `run-cost.test.mjs` |
| 8 | On the four calibration sessions the script reproduces the probe's estimates to the cent, and the sonnet and advisor rows equal the app's `costUSD` | acceptance run with `--state-dir` in a temp dir, recorded in the PR |
| 9 | All 13 recipe checks pass at the head commit | gates |
| 10 | A real run sends `cost_usd` on its stage events | met after merge: the first armed run after install, where `GET /api/stage-events` for its issue shows non-null `cost_usd` |
| 11 | `/metrics` shows cost per merged PR | waits on the dashboard follow-up |

## Gates

```sh
node --test playbooks/scripts/pick-up.test.mjs
node --test playbooks/scripts/post-merge.test.mjs
node --test playbooks/scripts/capture-ui.test.mjs
node --test playbooks/scripts/trial-decision.test.mjs
node --test playbooks/scripts/test-first.test.mjs
python3 -m unittest discover -s factory/bootstrap/tests
python3 -m unittest discover -s factory/event-model/tests
python3 -m unittest discover -s factory/factory-onboard/tests
python3 -m unittest discover -s kanon/standards-discovery/tests
node --test playbooks/scripts/install.test.mjs
node kanon/scripts/catalog.mjs check --base origin/main
node --test kanon/scripts/catalog.test.mjs
node --test playbooks/scripts/run-cost.test.mjs
```

## Implement

One delegate in one worktree (`factory/143`): the script and its test first (tests 1 to 7), then the playbook, recipe and project-file edits. Tier 3, set by `playbooks/scripts/run-cost.mjs`. Reviews: one independent diff reviewer, since the repo's `## Review` names none, and no Kanon audit (no PHP). Trusted-commands flag: `.factory/recipe.yml` and `.factory/playbook.md`. After approval, file the dashboard follow-up below and link it on this issue.

Draft follow-up for codysseydev/codyssey-factory-dashboard, "Show estimated run cost per merged issue on /metrics": select `cost_usd` in `src/lib/metricsStore.ts`, add it to `MetricEvent` and `IssueMetrics`, and add a Cost tile (total and per merged issue, with "N of M issues report cost" and null shown as not reported, as the owner-asks tile does) and a weekly column. Label it estimated. An issue's cost is the sum of its events over every run and attempt. Also give `cost_usd` a `.describe()` in `mcp/report-stage/server.ts`: "Estimated USD for the run's calls since its previous event". The dashboard has no `.factory/` and is in no lane, so this is hand-run work, not a `factory` issue.

## Out of scope

- The `/metrics` change (follow-up above).
- Calls that write no assistant line (probe 3). The run cannot see them.
- Pruning `~/.factory/cost/` state files. Each is one small JSON file per session.
- Event model. Skip, no journey for internal tooling (plans 79 and 141). `codyssey-docs/Architecture/event-model-generator` holds no factory journey.

## Open decisions

1. Source. Chosen: price the transcript's assistant lines and advisor iterations, a floor 2.5% to 13% under the app (probe 3) that can be read at any point in the run. Alternative: the app's `cost-state` `totalCostUSD`, exact, but written only at turn end, so a scheduled run has none until it finishes.
2. Where the reading runs. Chosen: `run-cost.mjs` in this repo, read by a haiku subagent before each event (about $0.01 each, probe 6, for 3 to 8 events a run going by the Dashboard events table). Alternative: the `report-stage` MCP server fills `cost_usd` itself from `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PROJECT_DIR` (probe 7). That needs no extra subagent and no step a run can forget, but it lives in the dashboard repo, which the factory does not run.
3. Prices. Chosen: a table committed in the script, checked against the published prices and the app's cache on 2026-11-28. Alternative: read `~/.claude.json` `additionalModelCostsCache` at run time, always current and equal to the app's rates, but app-owned, unlabelled and undocumented.
4. Per stage or per run. Chosen: the increment since the previous event, because the dashboard sums the field. Subagent cost lands in the stage during which it ran, which matches "the stage that started the subagent" except for a background subagent still running at the next event. Alternative: attribute each subagent file to the stage that spawned it through its `.meta.json` `toolUseId` and the main transcript's timestamps. That is exact, but it needs per-stage start markers the events do not carry.
