# Plan for #224, pick-up.mjs: show a split issue's family and lint its link lines

Issue codysseydev/codyssey-skills#224. Base origin/main cc6dcb9. Branch `factory/224`. Kind: feature.

Estimate: ~360 changed lines, tests included.

## Goal

Two new operator commands in `playbooks/scripts/pick-up.mjs` for factory issues that were split into child issues: `family` prints one issue's parent and children, and `lint` reports broken `Parent:`, `Children:` and `Depends on:` lines across the open `factory` issues of one or more repos. Both read the lines with the parsers `claim` already uses, so lint and claim never disagree about a line. `claim`, `release`, `list` and `busy` keep their behaviour and output.

## Inputs read

- `playbooks/scripts/pick-up.mjs` at cc6dcb9 (1093 lines): `parseDependsOn` (104), `parseChildren` (121), `parseParent` (138), `refName` (154), `makeGh` (310, `getIssue` returns `null` for a PR and throws on a gh error), `gatherIssues` (593), `familyOf` (737), `parseArgs` (1024), `main` (1074) and the CLI block (1082), which prints one JSON object and exits 0, 1 on an unexpected error with `pick-up failed: <gh stderr>`, or 2 on a usage error.
- `playbooks/scripts/pick-up.test.mjs` at cc6dcb9 (2091 lines): the `fake()` helper (25) builds a faked `gh` object (`listOpen`, `getIssue`, `issueState` and the writes) and records calls; `issue()` (18) builds one issue.
- README `## playbooks/` (153), whose `scripts/pick-up.mjs` bullet names `claim`, `release` and `list`.
- Playbook `playbooks/factory.md`, section "Split into child issues": the `Parent:` and `Children:` body lines and their token rules.
- Project file and recipe at cc6dcb9: the gate `pick-up-tests` runs `node --test playbooks/scripts/pick-up.test.mjs`.

## Owner decisions (2026-12-08, one question round)

1. `family`: a parent or child that cannot be read (deleted issue, a PR number, a gh error) is printed with `state: "unreadable"` and a one-line `error`, and the command still exits 0.
2. `family`: bad tokens on the issue's own `Parent:` or `Children:` line are printed in an `invalid` object next to the refs that parse, exit 0. `lint` is the command that fails on bad lines.
3. `lint`: a filing run creates the children before it writes the parent's `Children:` line, so a lint during a filing run reports those children as missing. Lint reports it like any other mismatch, and the README says so. No extra logic.
4. No event model journey covers codyssey-skills, and no diagram trigger fires, so the journey and board steps of stage 2 are skipped.

## Design

### Data shapes

A relative (the parent or one child) is `{ ref, number, title, state, labels }`: `ref` is `owner/name#n` (children may live in another repo), `state` is `open` or `closed`, `labels` is an array of label names. An unreadable relative is `{ ref, number, state: "unreadable", error }`.

`family` prints:

```json
{
  "ref": "codysseydev/codyssey-skills#9",
  "title": "...",
  "state": "open",
  "parent": null,
  "children": [{ "ref": "codysseydev/codyssey-skills#12", "number": 12, "title": "...", "state": "open", "labels": ["factory", "plan-approved"] }],
  "invalid": { "parent": [], "children": [] }
}
```

`children` keeps the order of the `Children:` line. A plain issue has `parent: null` and `children: []`.

`lint` prints a JSON array of problems, `[]` when there are none. Each problem is one of:

- `{ kind: "unparseable", ref, line: "Parent" | "Children" | "Depends on", tokens: [...] }`
- `{ kind: "missing-from-parent", ref, parent }`: the child's `Parent:` names `parent`, and the parent's `Children:` line does not list the child (or the parent has no `Children:` line).
- `{ kind: "parent-mismatch", ref, child, child_parent }`: the parent lists `child`, whose `Parent:` line names `child_parent` (another issue, or none).
- `{ kind: "unreadable", ref, error }`: a parent or listed child lint had to read could not be read.

### Code

- `cmdFamily(d, { repo, issue })`: `d.gh.getIssue`. A missing issue (gh 404) or a PR (`null`) throws a not-found error with a one-line message. Parent and children come from `parseParent` and `parseChildren`; each relative is read with `d.gh.getIssue` in a try/catch, so one bad relative does not stop the rest.
- `cmdLint(d, { repos })`: `d.gh.listOpen(repo)` per repo (open `factory` issues, through the existing REST call). For each issue: the three parsers, and an `unparseable` problem for each line with `invalid` tokens. A child's parent is read once (cached by `owner/name#n`, open issues first, else `getIssue`) and checked with `parseChildren`; a parent's listed children are read the same way and checked with `parseParent`. Problems are sorted by `ref`, then kind, so the output is stable.
- CLI: `parseArgs` accepts `family` (exactly one `--repo` and `--issue`, no other flag) and `lint` (one or more `--repo`, no other flag). A new exported `cli(argv, d, io)` returns the exit code and writes to `io.stdout` and `io.stderr`, so tests check exit codes and output without a subprocess. `lint` exits 1 when it prints a problem. `family` on a missing issue prints one stderr line, `pick-up failed: <repo>#<n> not found`, no JSON, and exits 1. The existing commands keep their output and exit codes. The CLI block at the end calls `cli`.
- No new gh call: both commands use `listOpen` and `getIssue`, which the faked `gh` in the tests already has.

### Tests (`node:test`, faked `gh`, in `pick-up.test.mjs`)

- family: a parent prints its children in `Children:` order with state and labels; a child prints its parent; a plain issue prints `parent: null` and `children: []`; an unreadable child is marked and the command exits 0; bad tokens land in `invalid`.
- family negative: an issue number that does not exist exits 1, prints one stderr line, and prints nothing on stdout.
- lint: clean repos print `[]` and exit 0; `Parent: soon` and `Children: #2 later` are reported as `unparseable` with the bad tokens, exit 1; a child missing from its parent's `Children:` line; a parent listing an issue whose `Parent:` names another issue; two `--repo` flags with a cross-repo parent.
- parseArgs: `family` without `--issue`, `family` with two `--repo`, and `lint` with `--run-id` are usage errors (exit 2).

### Docs

README `## playbooks/`, the `scripts/pick-up.mjs` bullet: name `busy`, `family` and `lint`, the output shape of each in one sentence, lint's exit codes, and the note on a lint during a filing run. The usage header at the top of `pick-up.mjs` gets the two commands.

## Verification

The recipe gates, with `pick-up-tests` holding the new tests. By hand, after each child, read-only against the live repos: `node playbooks/scripts/pick-up.mjs family --repo codysseydev/codyssey-skills --issue 224` (a parent once its children exist) and `node playbooks/scripts/pick-up.mjs lint --repo codysseydev/codyssey-skills --repo codysseydev/codyssey-cli --repo codysseydev/symfony-template`.

## Size check

Estimate: ~360 changed lines, tests included (the plan file not counted): about 135 in `pick-up.mjs`, 210 in tests, 15 in the README. That is under 400. The plan has 2 slices that can each ship and be checked alone: `family` and `lint` share no code beyond the existing parsers and the `cli` runner, and each has its own acceptance criteria. The split fires on the slice count.

## Breakdown

| child | outcome | acceptance criteria | Depends on | est. lines | how main stays releasable |
|---|---|---|---|---|---|
| 1 | `pick-up.mjs family` prints one issue's parent and children | `family` on a parent prints its children in `Children:` order with state; on a child it prints the parent; on a plain issue `parent` is null and `children` is empty. An unreadable relative is marked `unreadable` and the command exits 0. Negative: `family` on an issue number that does not exist exits non-zero with a one-line stderr error and prints no JSON. Uses `parseParent` and `parseChildren`. `node:test` tests with a faked `gh`. README documents it. Brings the plan file onto main. | none | ~150 | A new command only. `claim`, `release`, `list` and `busy` keep their output and exit codes (the existing tests pass unchanged). No lane prompt or playbook calls `family`. |
| 2 | `pick-up.mjs lint` reports broken link lines | `lint` prints `[]` and exits 0 for repos with no problems. Negative: an issue with `Parent: soon` or `Children: #2 later` is reported as unparseable with the bad tokens, exit 1. Reports a child missing from its parent's `Children:` line, and a parent listing an issue whose `Parent:` line names another issue. Uses `parseParent`, `parseChildren` and `parseDependsOn`. `node:test` tests with a faked `gh`. README documents it, with the note on a lint during a filing run. | 1 | ~210 | A new command only, not run by any lane tick (out of scope in the issue). The existing commands are unchanged. |

## Out of scope

From the issue: fixing malformed lines automatically, dashboard changes, running `lint` inside a lane tick.

## Diagrams

No diagrams: no trigger fired. One actor (the operator), no new status, one script, and GitHub is an existing external system.
