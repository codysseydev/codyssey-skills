# #163: an answer that waits on other work parks the issue on a dependency

Issue: codysseydev/codyssey-skills#163
Kind: feature (docs)
Tier: 2, set by playbooks/factory.md.

## Reading

The dashboard's Answer button posts the answer and removes `needs-decision` in one go (`codyssey-factory-dashboard` `src/inboxActions.ts:189-207`). Pick-up then claims the issue on the next tick. An option whose effect is "wait for X, then resume" cannot hold: codysseydev/codyssey#946 was answered "run `factory-onboard`, and once it merges remove `needs-decision`", and the next tick claimed it as `implement` while the recipe did not exist. That run did the onboarding itself (codysseydev/codyssey#1042) and parked #946 on `needs-pr-read`, but nothing in `playbooks/factory.md` told it to.

The issue offers three options. This plan takes option 1 (the run that reads the answer does or files the work, then parks the issue), plus the useful half of option 3 (stop comments stop telling the owner to hold the answer).

`Kind: feature (docs)`: the change is playbook prose only, the issue has no `bug` label, and the playbook counts docs as a feature. The owner confirms this at plan approval.

## Finding against the code

- Pick-up already holds an issue on a dependency. `parseDependsOn` (`playbooks/scripts/pick-up.mjs:93-106`) reads `#n` and `owner/repo#n` refs, so cross-repo PRs and issues work. `evaluateIssue` (`pick-up.mjs:225-234`) skips the issue while a ref is open, or is a PR closed without merging, and checks this before it picks `plan` or `implement` (`pick-up.mjs:235`). An approved issue parked at `implement` is held the same way. The tests at `playbooks/scripts/pick-up.test.mjs:145-164` and `:186-196` cover these states. So option 1 needs no script change.
- `parseDependsOn` matches only the first `Depends on:` line (a single `exec` at `pick-up.mjs:94`). A second line is ignored with no error, so the run must append to an existing line.
- The dashboard shows a `pr_read` stop with a Merge button only while the issue carries `needs-pr-read`. Without the label the row reads as paused ("needs-pr-read removed, waits for the factory", `src/lib/githubState.ts:131-155`). The Merge write merges `pr_number` in the issue's own repo (`src/inboxActions.ts:209-216`), so the inbox can only show a precondition PR from the same repo.
- `needs-pr-read` alone does not hold the issue safely: "Send PR back" removes it without merging (`src/inboxActions.ts:217-222`), and pick-up would then claim the issue while the PR is still open. The `Depends on:` line is the guard; the label is only how the inbox shows the PR.
- The stop that produced #946's option is the missing-recipe stop in `## Project file` (`playbooks/factory.md:110`). The AI policy stops (`factory.md:119-120`) ask the owner to act before answering (fix git access, rerun `install.mjs`); an early resume there only hits the same stop again, so they stay as they are.
- The interactive path (`factory/factory-run/SKILL.md:39-45`) posts the answer, removes `needs-decision` and re-claims, then goes on from the returned action under this playbook. The new rule therefore covers it with no skill edit.

## Change

One file, `playbooks/factory.md`, three edits. No script, test, recipe, lane prompt or dashboard change.

1. `#### Mode`, the Unattended bullet (line 14). After "post ONE comment on the issue with 2 or 3 concrete options," add: "An option that waits on other work says what the run will do with it ("the factory runs X now in a PR and resumes after it merges", "file X as a dependency"), never "once X merges, remove `needs-decision`", because the Answer button removes the label at once (see Resume after a question)."
2. `#### Scheduled pick-up`, the "Resume after a question" bullet (line 32). Append:
   > An answer can hold the run until other work lands: the chosen option names a PR or issue that must merge or close first. The run that reads such an answer parks the issue before any other work. It does the work in its own PR when the option says the factory does it (for a missing recipe, `factory-onboard`, which proves the recipe from a clean clone), files the issue when the option says to file it, or takes the PR or issue the option names. It adds that ref to the issue's `Depends on:` line, appending to the line when one exists, because pick-up reads only the first such line (`parseDependsOn` in `pick-up.mjs`). Pick-up then skips the issue until every ref is closed or merged. When the ref is a PR in the issue's own repo that waits for the owner's read, the run also adds `needs-pr-read` and sends `waiting` with reason `pr_read` and `pr_number` set to that PR, so the inbox shows its Merge button, as the post-merge revert does (stage 8 step 5). Otherwise it sends no `waiting` event, because the owner has nothing to do. Either way it posts one comment naming what the issue waits for, sends the event of the stage it is in with a summary that starts `Parked on <ref>.`, and releases the claim. An answer whose precondition is the owner's own step before answering (fix git access, rerun `install.mjs`) needs no parking: a run that resumes too early hits the same stop again.
3. `#### Project file`, the paragraph at line 110. Replace its first two sentences ("If a repo has none, report ... interactive, ask.") with: "If a repo has none, or `.factory/recipe.yml` is missing on origin/main, stop with a question. Unattended: post one issue comment with the options (the factory runs `factory-onboard` now, which writes the missing file in a PR, and parks this issue on that PR, see Resume after a question; the owner closes the issue), add `needs-decision` and report `waiting` with reason `question`. Interactive: ask with the same options." The rest of the paragraph stays.

Rewrap nothing outside the touched sentences. The `#### Changes to the bundled steps` anchors are not touched, so `check-playbooks.mjs` keeps passing.

## Acceptance checks

1. The run that reads a "wait for X" answer parks the issue: `git grep -n "Parked on <ref>" -- playbooks/factory.md` prints one line inside the "Resume after a question" bullet. It exits 1 on origin/main.
2. The park appends to an existing `Depends on:` line: `git grep -n "appending to the line when one exists" -- playbooks/factory.md` prints one line. It exits 1 on origin/main.
3. `needs-pr-read` parking is limited to a same-repo PR: `git grep -n "a PR in the issue's own repo that waits for the owner's read" -- playbooks/factory.md` prints one line. It exits 1 on origin/main.
4. Stop comments no longer ask the owner to hold the answer: `git grep -n "never \"once X merges, remove" -- playbooks/factory.md` prints one line in `#### Mode`, and `git grep -n "parks this issue on that PR" -- playbooks/factory.md` prints one line in `#### Project file`. Both exit 1 on origin/main.
5. Pick-up's hold still behaves as the text says: the `pick-up-tests` gate passes (`pick-up.test.mjs:145-164`, `:186-196`).
6. `node <pstack>/skills/poteto-mode/scripts/check-playbooks.mjs` from the repo root prints "Every project playbook matches this pstack's playbooks."
7. The recipe gates in `.factory/recipe.yml` stay green from a clean-clone proof.

## Alternatives

- Option 2: a machine-readable resume condition on stop options that the Answer button respects. It needs a change in `codysseydev/codyssey-factory-dashboard`, outside this lane's repos, and pick-up already has the condition in `Depends on:`. If the owner prefers it, it becomes a follow-up issue in the dashboard repo.
- Option 3 alone: stop offering "after X merges" options. It removes the trap but drops a useful option. Taken here only for the wording in stop comments.
- Park on `needs-pr-read` alone, as #946's run did. Rejected: "Send PR back" removes the label without a merge and the issue would resume early, and it does not work for a PR in another repo.

## Not covered

- When the owner sends a parked same-repo PR back, the comment lands on that PR and no run picks it up; the issue stays held by `Depends on:` until the PR merges or the line is edited. This is the same as for any open dependency today.
- A precondition PR in another repo gets no inbox entry; the comment names it.

## Diagrams

Triggers fired: two or more actors (the owner, the scheduled pick-up tick, the factory run), new transitions on the issue's factory status (answered to parked to resumed), and a flow across two repos (the dashboard and this repo's pick-up). No new module or external system.

```mermaid
flowchart LR
  Owner([Owner])
  Tick([Scheduled pick-up tick])
  Run([Factory run])
  subgraph Factory
    UC1[Answer a question with the dashboard Answer button]
    UC2[Claim the issue]
    UC3[Do or file the precondition work]
    UC4[Park the issue on its Depends on line]
    UC5[Read and merge the precondition PR]
    UC6[Resume the issue once every dependency landed]
  end
  Owner --> UC1
  Owner --> UC5
  Tick --> UC2
  Tick --> UC6
  Run --> UC3
  Run --> UC4
```

```mermaid
stateDiagram-v2
  [*] --> Waiting: run posts the question and adds needs-decision
  Waiting --> Claimable: Answer button removes needs-decision
  Claimable --> Running: a tick claims the issue
  Running --> ParkedOnDependency: answer names a precondition, run appends it to Depends on
  Running --> ParkedOnPrRead: precondition is a same-repo PR for the owner, run also adds needs-pr-read
  ParkedOnPrRead --> ParkedOnDependency: Merge or Send PR back removes needs-pr-read
  ParkedOnDependency --> Claimable: every Depends on ref is closed or merged
  Running --> [*]: run reaches its next stop
```

```mermaid
sequenceDiagram
  actor Owner
  participant Dash as Factory dashboard
  participant GH as GitHub issue
  participant Tick as Pick-up tick
  participant Run as Factory run
  Owner->>Dash: Answer with an option that waits on X
  Dash->>GH: comment the answer, remove needs-decision
  Tick->>GH: claim, add factory-running
  Tick->>Run: start at plan, implement or archive
  Run->>GH: read the answer
  Run->>GH: open or file X, append X to Depends on
  alt X is a same-repo PR for the owner to read
    Run->>GH: add needs-pr-read
    Run->>Dash: waiting pr_read with pr_number X
  else anything else
    Run->>Dash: stage event, summary Parked on X
  end
  Run->>Tick: release the claim
  Tick->>GH: skip the issue while X is open
  Owner->>GH: merge X
  Tick->>GH: claim again, the run resumes
```

## Event model and brain

No journey: this is internal factory tooling, as for #167 and #170. No journey file and no board changes. The vault has no decision on the Answer button; `Ideas/Software Factory Build Log.md` gets its row at archive (stage 8).

## Checks for this change (tier 2)

Recipe gates from a clean-clone proof, the trusted-commands guard (`playbooks/factory.md` is not a trusted-commands path, and the failure-sim gate command in stage 5 is not edited), one independent diff review on the default model, and the acceptance run (checks 1 to 6 above as gate rows). No `## Review` fan-out (the project file names none), no Kanon audit (no PHP), no dry run (nothing under `factory/bootstrap/`), no UI capture (origin/main has no `.factory/ui-capture.json`), no test-first gate (not a bug fix), and the failure-sim gate decides from the diff.

## Fix round 1

The tier 2 review found that the parking text never said who removes `needs-pr-read`, which pick-up also skips on, and left the order of the stage event and the `waiting` event open, while the inbox drops a run on any later event. The bullet now sends the `Parked on <ref>.` stage event first and the `waiting` event last, and says that the dashboard's Merge button removes `needs-pr-read`, or the owner removes it by hand after a merge on GitHub, as stage 8 says for the revert PR. The missing-recipe stop now numbers its two options.
