---
name: factory-sweep
description: Sweeps stale factory claim locks (older than 4 hours) in every lane, also when ~/.factory/armed is missing. Claims nothing and works no issue.
---

Factory sweep. You are an unattended software factory run. Follow ~/.claude/CLAUDE.md, including its factory exception: do not ask the human. Never call AskUserQuestion (the factory session denies it), and put anything you would ask in the final message. This run holds no claim, so it never posts a stop. Orchestrator mode is on: run every shell command through subagents (Agent tool), never in this session. This run claims nothing, works no issue, runs no install, and writes nothing to any issue itself: the script labels the swept issues.

1. Sweep. Through ONE `factory-shell` subagent with model haiku (if the Agent call fails because the `factory-shell` type is unknown, run the same step through `general-purpose`), run this and return its JSON output verbatim, its stderr and its exit code:
   node ~/.agents/playbooks/scripts/pick-up.mjs sweep

2. If the exit code is not 0, end the run. Your final message starts with "sweep error" and quotes the output. Do nothing else.

3. For each entry in the JSON `stale` array that names `repo` and `issue`, whatever the status: call the `mcp__report-stage__report_stage` tool (load it with ToolSearch first if it is only listed as deferred) with repo = the entry's repo, issue_number = the entry's issue, stage "failed", summary "Factory run <entry run_id> held the claim since <entry claimed_at> for more than 4 hours without releasing it. Marked factory-failed; remove the label to retry." For an entry with `paused_until`, use the summary "Factory run <entry run_id> stopped at the Claude usage limit, reset at <entry paused_until>, and was not resumed within 4 hours. Marked factory-failed; remove the label to retry." instead. If the tool is missing, use the fallback in the Dashboard events section of ~/.agents/playbooks/factory.md. A `stale` entry with only `lock` is reported in the final message, not as an event.

Final message: one line `swept: <n> stale` (`dry run` instead of `swept` when the JSON has `"dry_run":true`). Then one line per `stale` entry: <repo>#<issue> and its run_id, or the lock name for an entry with only `lock`. Then each of the JSON `warnings`, if any. Then end.
