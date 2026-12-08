---
name: brief-to-backlog
description: Turn an approved product brief into a backlog of GitHub issues labeled `factory`, one per feature, in dependency order, each with checkable acceptance criteria and a machine-readable `Depends on:` line. Supports a dry run that writes drafts to a markdown file and touches nothing on GitHub. Use after the brief is approved, or when a phase is added to one. Not for writing the brief (use brief-writer) and not for implementing issues.
---

# Brief to backlog

Convert an approved brief into GitHub issues. A scheduler picks up open `factory` issues whose dependencies are merged, so every issue states its dependencies in a parseable line. An agent that cannot write an acceptance check from the issue text alone will stop and ask, so every issue carries checks it can run.

## Inputs

- Brief path.
- Target repos as `owner/name`. One product can have several (for example an API repo and a web repo).
- `--dry-run <file>`: write the drafts to that file, make no GitHub calls.

## Refuse an unapproved brief

The brief must have a line `Approved: YYYY-MM-DD`. If it does not, stop and tell the user to run brief-writer and approve it first.

A line ending in `(simulated)` counts only with `--dry-run`. In real mode, refuse it and say a human must approve the brief first.

## Read

- The brief: requirements `R`, features `F`, phases, non-goals, open questions `Q`.
- If present in the brief's folder or its brain vault: the glossary, domain design and ADRs. Use the domain's words in titles and bodies. Do not copy design into issues.

## Split

- One issue per feature per repository it touches.
- A feature that spans two repos becomes one issue per repo, linked in each body ("Pair: #N" or "Pair: D4"). "Pair:" is a link, not a dependency: each paired issue keeps its own dependency edge in the breakdown table.
- Dependencies follow what is needed to run the acceptance check. An issue depends on every issue whose output its checks need.
- Merge features that share one screen and one request pair in the same repo into one issue, but only while the merged issue stays within the size budget below. Split only when a feature can ship and be checked alone.
- Size budget: an issue whose estimated diff would be over about 400 changed lines (tests included) is split before filing, along slices that can each ship and be checked alone. An issue under the budget stays whole, even when it holds several slices. Chain the split issues with `Depends on:`.
- Each split issue leaves main releasable. A slice whose user-facing part is unfinished stays unreachable (no route, link or menu entry) until the slice that turns it on.
- Each issue is a vertical slice: the outcome end to end, not one layer.
- If the target repo plans changes before code (a spec or proposal folder, an RFC folder, a design-doc step), default to one issue that produces both the spec and the code, run by the per-issue loop's own plan step, and say so in the issue body. Add a separate spec issue first only when the user asks for it.
- When a criterion reads or writes a "setting" or other state, decide which repo owns it from the brief and the repos' docs, and say so in the body. If that is unclear, it is an open question.
- Order issues by phase, then by dependency. Phase 1 first.
- When the brief has signed-in users, the first issue is sign-up and sign-in, in Phase 1 before any feature that needs a signed-in user, because the app templates ship with no auth. Every such feature depends on it.

## Issue template

Title: `<Feature ID> <outcome in the domain's words>`, plus ` (<repo>)` with the bare repo name, not owner/name, when the feature has more than one issue.

```markdown
Brief feature: F1.2, phase 1
Requirements: R2, R5

## What to build
The outcome end to end, in words a user would use. No file paths, no tables, no classes.

## Acceptance criteria
- [ ] Observable check, including the main path.
- [ ] Observable check for a negative case (bad input, missing permission, replay, empty state).

## Out of scope
- Relevant non-goals from the brief, each with its reason.

Depends on: #12, #15

## Open questions
- Q3: question text. Decides: <who>. Decision: <filled in when the plan settles it>
  (or "none")
```

Rules for the body:

- Every criterion can be checked from outside the code: a request and its response, a screen, a file, a message. No criterion says "clean" or "well tested".
- At least one negative case per issue.
- The `Depends on:` line has exactly this form: `Depends on: #12, #15` or `Depends on: none`. In a dry run use draft IDs: `Depends on: D3, D5`. It sits on its own line.
- Each carried open question names who decides it. The issue gets a `Decision:` line, filled in when the plan settles the question, so the question closes on the issue.
- A question that blocks only an edge case: keep the main criteria and write the edge case as a criterion marked "pending Q<n>". Add `needs-decision` (as well as `factory`) only when the question blocks the main path, meaning no acceptance check can be written for it.
- Labels: `factory`, plus `needs-decision` when needed, plus `priority:high` or `priority:low` when the approved breakdown gives the issue that priority. Do not add others.
- Priority: each issue is high, normal or low, default normal. The user sets it in the breakdown table. Label only the issues the user marks (normal gets no label). Do not copy it onto the issues they depend on: pick-up gives a blocker the highest priority of the open issues whose `Depends on:` line names it.

## Approve the breakdown first

Before any file or GitHub write, show a table and ask the user to approve it through AskUserQuestion (approve, change, cancel):

| Draft ID | Title | Repo | Depends on | Priority | Est. lines | Requirements |
|---|---|---|---|---|---|---|

Est. lines is the estimated diff size for the issue, tests included. Priority is high, normal or low and starts at normal. Apply changes the user asks for, priority included, and show it again.

## Checks

Run these on the approved breakdown and fix or report failures before writing:

1. Every requirement is covered by at least one issue.
2. Every issue traces to a brief feature, and every brief feature has an issue.
3. No dependency cycles.
4. Every issue has at least one acceptance check and one negative case.
5. Phase order holds: no issue depends on an issue from a later phase.
6. Every release-order or operator step (keys, config, feature cutoff, rollout order, secrets) has an owner: a `Depends on:` line, or a checklist item under a `## Release steps` section on one named issue.
7. Every issue is within the size budget: estimated at or under about 400 changed lines, tests included. An issue over it is split before filing, or the user keeps it whole and the issue body says why.

## Dry run

Write the file given to `--dry-run`. The caller may have put its own header (title, tags) there already: keep it and write your content after it. For each draft: draft ID, repo, title, labels, then the body. End with the coverage table (requirement to issue IDs). Make no `gh` calls and do not edit the brief.

## Real mode

1. Check `gh auth status`. Stop if it fails.
2. For each repo, create the label if missing: `gh label create factory --repo <repo> --color 47cbb0`. Create `needs-decision` the same way when any issue needs it: `gh label create needs-decision --repo <repo> --color d93f0b --description "Factory: blocked on a question for the owner"`. Create the priority labels the same way when any issue uses them: `gh label create priority:high --repo <repo> --color d73a4a --description "Factory: pick up before normal issues"` and `gh label create priority:low --repo <repo> --color c5def5 --description "Factory: pick up after normal issues"`. The values come from `FACTORY_LABELS` in `playbooks/scripts/pick-up.mjs`; `pick-up.mjs claim` creates the rest.
3. Create issues in dependency order so `Depends on:` holds real numbers. For each: `gh issue create --repo <repo> --title ... --body-file <tmp> --label factory`, plus `--label priority:high` or `--label priority:low` for issues with that priority. Replace draft IDs with the numbers `gh` returned before creating dependents. Paired issues in one feature get each other's number after both exist (`gh issue edit`).
4. Write the issue numbers back into the brief next to each feature ID: `F1.2 (api #14, web #15)`.
5. Write the brain's `Phases/Backlog.md`. The brain is the vault that holds the brief, normally `Product/Brief.md`, so the note is at `<brain root>/Phases/Backlog.md`. If the brief is not inside a brain (no `Phases/` folder next to its `Product/` folder), skip this step and say so in the Return. Rewrite the whole note on each run:

   ```markdown
   # Backlog
   #type/reference #status/active

   The backlog is the GitHub issues labeled `factory`. This note points to them and does not copy their status.

   ## Issue lists

   - [<owner/name> factory issues](https://github.com/<owner/name>/issues?q=is%3Aissue+label%3Afactory)

   ## Issues by feature (updated YYYY-MM-DD)

   | Feature | Issue | Repo |
   |---|---|---|
   | F1.2 | [#14](https://github.com/<owner/name>/issues/14) | api |
   ```

   - One line under "Issue lists" per target repo.
   - One table row per issue, ordered as created. The Repo column holds the bare repo name.
   - No status column: the issues own status.
   - Plain markdown links, not wikilinks.
   - The date goes in the heading, per the brain's index-notes rule.
   - If the brain has `.claude/skills/vault-structure/scripts/check-structure.py`, run it after writing. Fix only errors in this note and report the result in the Return.
   - If the brain has its own `factory-log` skill, follow it: a Build Log row in the brain, then commit and push the brain.
6. Report the table: draft ID, issue URL, repo, depends on.

The dry run never writes `Phases/Backlog.md`.

If a `gh` call fails midway, stop, report which issues exist, and do not retry blindly: duplicates are worse than a gap.

## Return

The file or issue list, the coverage table, issues labeled `needs-decision` and why, issues labeled with a priority, issues kept over the size budget and why, anything the checks flagged, and in real mode whether `Phases/Backlog.md` was written (or skipped because the brief is not in a brain) with the structure checker's result.
