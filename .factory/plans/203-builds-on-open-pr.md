# #203: plan and implement a frontend issue against an open backend PR

Issue: codysseydev/codyssey-skills#203
Kind: feature
Estimate: ~370 changed lines, tests included.
Tier: 3, set by playbooks/scripts/pick-up.mjs.

## Reading

A frontend issue that needs a backend change waits today until the backend PR merges: `evaluateIssue` skips an issue while any `Depends on:` ref is open, for `plan` and `implement` alike (`playbooks/scripts/pick-up.mjs:277-286`; the issue cites the older lines 225-235). The two runs then go one after the other, each with its plan stop and diff read. codysseydev/codyssey-frontend#1082 (PR #1088, merged as `6c73324`) gave frontend runs their own backend on `codyssey.test:8001` at a pinned SHA, the backend's `origin/main`. This issue adds branch mode: the frontend run serves the open backend PR's head instead.

The issue leaves four questions to this plan stop. Each gets a recommended answer below, under Decisions, with the alternatives.

## Finding against the code

- `Depends on:` blocking is relied on elsewhere, across repos too. Child issues chain on it (`Split into child issues` in `playbooks/factory.md`), and the backend UI captures build chained codysseydev/codyssey#1089 on codyssey-skills#167 and #168 (`Technical/Backend UI Captures.md` in the vault, Build issues). This issue itself had `Depends on: codysseydev/codyssey-frontend#1082`, a cross-repo ref that had to block. A rule that makes every open cross-repo `Depends on:` ref claimable would have released all three too early. So branch mode has to be opt-in.
- `depState` returns one state string per ref (`pick-up.mjs:251`, `issueState` at `:340-346`). It knows whether a ref is a PR, but not the PR's head, its head repo, its author, or which open PR closes an issue. Branch mode needs all four.
- GitHub GraphQL gives them in one call for an issue ref: `issue { state closedByPullRequestsReferences(first: 10, includeClosedPrs: false) { nodes { number state headRefName headRefOid authorAssociation headRepository { nameWithOwner } } } }`. Checked on 2026-12-08 against codysseydev/codyssey-skills#195: it returned open PR #236, head `factory/195` at `f4b3b10`, `MEMBER`, head repo `codysseydev/codyssey-skills`. For a PR ref, REST `repos/<repo>/pulls/<n>` gives `state`, `merged_at`, `head.ref`, `head.sha`, `head.repo.full_name` and `author_association` (checked on #236).
- The frontend project file already pins the served backend: `### UI captures` step 2 in codyssey-frontend's `.factory/playbook.md` writes `Backend: codysseydev/codyssey@<sha>` into the plan comment and serves that SHA again at stage 5, and step 4 adds a detached backend worktree at the SHA and runs `.factory/ui-backend.sh up` from it. Step 2 says never pass `--sha-from` to `capture`, so the issue's second trap (the backend SHA landing in each shot's `sha`) is already closed and stays closed.
- `.factory/ui-backend.sh` landed in codysseydev/codyssey at `c774957` (codysseydev/codyssey#1110). A backend branch cut before that has no script, and step 4 then reports every capture as not exercised.
- The run executes the served branch's code on the owner's machine (`composer install`, migrations, seeders in `ui-backend.sh up`). Today that code is always on `origin/main`. A PR head can come from a fork or an outside author, so pick-up must check both.
- The factory never merges; the owner does, on GitHub or with the dashboard's Merge button. Production is the only environment, so a frontend PR merged before its backend PR ships a page against an API that does not exist yet.
- `trial-decision.mjs` takes a fixed input (`validate` at `playbooks/scripts/trial-decision.mjs:71`) and has no field for an unmerged dependency.

## Decisions

1. How an issue opts in. Recommended: a new body line, `Builds on: owner/name#n`, separate from `Depends on:`. `Depends on:` keeps meaning "merged first". `Builds on:` means "plan and implement against this open PR, merge after it". Alternative: keep `Depends on:` and let pick-up release a cross-repo ref when the issue's repo is paired with the ref's repo (for example codyssey-frontend with codyssey) in a map in `pick-up.mjs` or a `--branch-mode` flag in the lane prompt. Rejected: it hard-codes repo pairs into a script every lane shares, and an author cannot keep one backend ref blocking while another serves.
2. Which refs qualify. Recommended: exactly one ref, in another repo. It qualifies when it is an open PR, or an open issue with exactly one open PR that closes it (a factory PR says `Closes #<issue>`). The PR's head must be in the ref's own repo (no fork), and its author must be an OWNER, MEMBER or COLLABORATOR, because the run executes that branch. Both `plan` and `implement` need the open PR. An issue with no open PR, with two or more, a fork head, an outside author, a PR closed without merging or an unreadable ref keeps the issue waiting, with a skip reason that names it. A merged PR, or a closed issue, makes the line done: the run serves `origin/main` as today. A `Builds on:` ref in the issue's own repo is unparseable, because the factory does not stack PRs in one repo. Alternative: let `plan` start once the backend issue has `plan-approved`, before its PR exists, and serve `origin/main` for the plan's captures. Rejected: the plan's before shots would show a backend without the change.
3. Merge order. Recommended: the frontend PR body carries `Merge after: <backend PR>` on its own line, the trial verdict hands over while that PR is open, and the frontend issue's archive run (stage 8) says so in its comment and archived summary when the backend PR was still open at the frontend merge. Alternative: the dashboard's Merge button refuses while the `Merge after:` PR is open. That is a change in codysseydev/codyssey-factory-dashboard, outside this lane; this plan files it as a follow-up issue only if you pick it.
4. Stale captures when the backend PR moves. Recommended: stage 5 reads the backend PR's head again. When it moved since the plan comment's `Backend:` line, the run serves the new head for the after shots and retakes the before shots against the same backend, and the PR body names the served head. At the frontend issue's archive, the run compares the served head with the backend PR's head at its merge, and a mismatch goes in the archived summary as not exercised, with both SHAs. Alternative: keep the plan's pin at stage 5 and hand over in the trial verdict when the head moved. Rejected: the evidence would describe a backend that will never ship.

## Change

Three files in this repo. The frontend project file is a follow-up issue in codysseydev/codyssey-frontend, because project rules win over factory rules (stage 5) and its `### UI captures` step 2 serves `origin/main`.

### `playbooks/scripts/pick-up.mjs`

- `parseBuildsOn(body, repo)` -> `{ref: {repo, number} | null, invalid: [token]}`, the same token rules as `parseParent`: one ref at most, extra tokens invalid, and a ref in `repo` itself invalid.
- A boundary read `gh.buildsOn(ref)`, one GraphQL call that returns raw facts: `{kind: 'pr', state, merged, head_ref, head_sha, head_repo, author_association}` for a PR, or `{kind: 'issue', state, open_prs: [{number, head_ref, head_sha, head_repo, author_association}]}` for an issue.
- A pure `buildsOnVerdict(ref, facts)` -> `{status: 'done'}`, `{status: 'open', pr: 'owner/name#m', head_ref, head_sha}`, or `{status: 'blocked', reason}`. Reasons: `builds on <ref>: no open PR`, `... several open PRs`, `... head is a fork`, `... untrusted author <association>`, `... is a PR closed without merging`, `... unreadable`.
- `evaluateIssue` gains a `buildsOn` callback next to `depState`. It runs after the `Depends on:` loop (`:277-286`), so a ref named in both lines still blocks as an open dependency. A `blocked` verdict makes the issue not eligible with its reason. Otherwise the result carries `builds_on`.
- `claim` and `list` output `builds_on`: `null` without the line, `{ref, open: false}` when done, `{ref, open: true, pr, head_ref, head_sha}` in branch mode. The header comment documents the line and the field.
- `evaluateRows` caches `buildsOn` reads per ref, as it caches `depState`.

### `playbooks/scripts/trial-decision.mjs`

An optional input field `merge_after`: `null`, absent, or an `owner/name#n` string. A string adds the reason `merge after <ref>, which is not merged`. Old inputs give the same verdict as today.

### `playbooks/factory.md`

A new section `#### Builds on an open PR in another repo`, after `#### Split into child issues`: the line, which refs qualify, the claim field, the plan comment's `Backend:` line naming the PR and its head (`Backend: codysseydev/codyssey@<sha>, head of codysseydev/codyssey#<n>`), that the project file says how to serve it, the stage 5 re-read, the PR body's `Merge after:` line, the trial input field, and the archive comparison. Stage 1, the stage 6 trial bullet and stage 8 each get one sentence pointing to it. The `#### Changes to the bundled steps` anchors are not touched.

### Tests

`pick-up.test.mjs`: `parseBuildsOn` (none, one cross-repo ref, same-repo ref, two refs, garbage); `buildsOnVerdict` (open PR, open issue with one open PR, with none, with two, fork head, outside author, merged PR, closed issue, PR closed unmerged, unreadable); `evaluateIssue` for `plan` and `implement` with each verdict; a ref in both lines blocks as an open dependency; `claim` and `list` output `builds_on`. `trial-decision.test.mjs`: `merge_after` absent, `null`, a ref (hand over), and a malformed value (exit 2).

## Follow-up issues

Filed by the implement run after the PR opens:

- codysseydev/codyssey-frontend: `### UI captures` serves the `builds_on` PR head when the claim JSON has `open: true`. Fetch it with `git -C ~/Code/GitHub/Codyssey/codyssey fetch -q origin +refs/pull/<n>/head:refs/remotes/origin/pr/<n>`, write the extended `Backend:` line, run `origin/main`'s `ui-backend.sh` from the branch worktree root (`git -C ~/Code/GitHub/Codyssey/codyssey show origin/main:.factory/ui-backend.sh | bash -s -- up ...`) so a branch cut before `c774957` still serves, and at stage 5 re-read the head and retake the before shots when it moved. `Depends on:` this repo's PR.
- codysseydev/codyssey-factory-dashboard: Merge refuses while the `Merge after:` PR is open. Only if you pick decision 3's alternative.

Not filed: `brief-to-backlog` writes `Depends on:` for cross-repo work today. Teaching it to write `Builds on:` waits until branch mode has run once.

## Known traps

- Open PR #229 (`factory/226`, family command) also edits `pick-up.mjs` and `pick-up.test.mjs`. Whichever merges second merges main into its branch and resolves the conflict there. No rebase.
- Open PR #222 edits `playbooks/factory.md` at stages 1 and 2. Same rule.
- The issue's first trap, #177, merged on 2026-12-07 (`ce1c45d`). Its second trap, `--sha-from`, is closed by codyssey-frontend PR #1088 (see Finding against the code).

## Acceptance checks

1. An open issue with `Builds on: codysseydev/codyssey#<n>`, where #n is an open PR by a MEMBER with its head in codysseydev/codyssey, is eligible for `plan`, and with `plan-approved` for `implement`. `claim` against a fake `gh` in a temporary `FACTORY_HOME` prints `builds_on.open: true` with the PR's head SHA.
2. Negative: the same open PR on the `Depends on:` line still skips the issue with `open dependency codysseydev/codyssey#<n>`, also when it is on the `Builds on:` line as well.
3. Negative: `Builds on:` naming an open issue with no open PR skips the issue with `builds on ... no open PR`. A fork head and a CONTRIBUTOR author skip it with their reasons.
4. Negative: `Builds on: #12` (same repo) skips the issue with `unparseable Builds on: #12`.
5. A merged `Builds on:` PR leaves the issue eligible with `builds_on.open: false`.
6. `trial-decision.mjs` with `merge_after: "codysseydev/codyssey#<n>"` prints `would_merge: false` with that reason. The repo's existing trial fixtures without the field give the same verdicts as on origin/main.
7. Live read: `node playbooks/scripts/pick-up.mjs list --repo codysseydev/codyssey-skills` exits 0 against GitHub, and the new `gh.buildsOn` read of an open factory issue that has an open PR at the time of the run returns that PR's head SHA.
8. `git grep -n "#### Builds on an open PR in another repo" -- playbooks/factory.md` prints one line, and `check-playbooks.mjs` prints "Every project playbook matches this pstack's playbooks."
9. The recipe gates in `.factory/recipe.yml` stay green from a clean-clone proof.

## Diagrams

Triggers fired: two or more actors (the owner, the frontend lane's pick-up tick, the backend lane's run); new transitions on an issue's eligibility (waiting on its `Builds on:` ref, claimable in branch mode, claimable in normal mode); a flow across three repos (codyssey-skills' pick-up, codysseydev/codyssey's PR, codysseydev/codyssey-frontend's run). No new module or external system.

```mermaid
flowchart LR
  Owner([Owner])
  FTick([Frontend lane tick])
  BRun([Backend lane run])
  FRun([Frontend run])
  subgraph Factory
    UC1[Write Builds on: backend ref on a frontend issue]
    UC2[Open the backend PR]
    UC3[Claim the frontend issue while the backend PR is open]
    UC4[Serve the backend PR head on :8001 and capture]
    UC5[Open the frontend PR with Merge after:]
    UC6[Merge the backend PR, then the frontend PR]
  end
  Owner --> UC1
  Owner --> UC6
  BRun --> UC2
  FTick --> UC3
  FRun --> UC4
  FRun --> UC5
```

```mermaid
stateDiagram-v2
  [*] --> Waiting: Builds on ref has no usable open PR
  Waiting --> BranchMode: one open PR, same-repo head, trusted author
  BranchMode --> Waiting: PR closed without merging, or a second open PR
  BranchMode --> NormalMode: backend PR merged
  Waiting --> NormalMode: ref merged or issue closed
  BranchMode --> [*]: claimed, run serves the PR head
  NormalMode --> [*]: claimed, run serves origin/main
```

```mermaid
sequenceDiagram
  actor Owner
  participant BPR as codyssey PR
  participant Tick as Frontend pick-up tick
  participant Run as Frontend run
  participant BE as :8001 backend
  participant FPR as codyssey-frontend PR
  Tick->>BPR: read the Builds on ref (GraphQL)
  BPR-->>Tick: open PR, head sha, head repo, author
  Tick->>Run: claim, builds_on open with head sha
  Run->>BE: ui-backend.sh up at the head sha
  Run->>Run: plan comment, Backend: sha, head of the PR
  Owner->>Run: plan-approved
  Run->>BPR: stage 5 reads the head again
  alt head moved
    Run->>BE: serve the new head, retake before shots
  end
  Run->>FPR: open with Merge after: the backend PR, trial hands over
  Owner->>BPR: merge
  Owner->>FPR: merge
  Run->>FPR: archive compares served sha with merged head
```

## Event model and brain

No journey: internal factory tooling, as for #163, #167 and #1082. No journey file and no Event Model board changes. The vault's `Technical/Backend UI Captures.md` and `Ideas/Software Factory Build Log.md` hold the background; the build log row comes at archive (stage 8).

## Checks for this change (tier 3)

Recipe gates from a clean-clone proof, the trusted-commands guard (no trusted-commands path is edited), one independent diff review on the default model, and the acceptance run (checks 1 to 8 above as gate rows). No `## Review` fan-out (the project file names none), no Kanon audit (no PHP), no dry run (nothing under `factory/bootstrap/`), no UI capture (origin/main has no `.factory/ui-capture.json`), no test-first gate (not a bug fix), and the failure-sim gate decides from the diff.
