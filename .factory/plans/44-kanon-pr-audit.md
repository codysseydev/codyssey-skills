# Plan for #44, kanon-pr-audit with a shared auditor contract and the mode setting

Issue codysseydev/codyssey-skills#44. Base origin/main 99bd2e6. Branch `claude/factory-44-966fa3`. Kind: feature.

Approved by the owner on 2026-11-26: option A for all four open decisions.

## Goal

A skill `kanon/kanon-pr-audit` takes over the diff-scoped audit from `laravel-kanon-audit`, for Laravel and Symfony repositories. It reads the mode from the audited repository's `.ai/kanon.yml`: in `canon-first` a Kanon rule the project contradicts is a finding, in `project-first` it is a suggestion. Every run writes the findings as JSON that validates against a schema committed with the skill, so #46 can compare runs. The auditor contract and the family routing move to reference files #45 reuses.

## Measured on origin/main 99bd2e6

- `kanon/laravel-kanon-audit/SKILL.md` (173 lines) holds the whole flow: scope (step 1), one auditor per family (step 2, a 13-row table), the auditor contract (step 3) and synthesis with the report template (step 4). It is Laravel only. Findings cite rule IDs since #43.
- 14 families in `kanon/catalog/families.json`. `check-overlay.py:32` already defines the Symfony set as `symfony`, `php-core`, `reliability`; Laravel is the other 13 (`check-overlay.py:139`).
- Each generated reference writes a rule as `` - `ID` ... **KEYWORD** ... `` (bullets) or `` 1. `ID` ... `` (numbered sections). `catalog.mjs:15` has the `BOLD_KEYWORD` pattern.
- `.ai/kanon.yml`: schema `kanon/standards-discovery/references/kanon-yml.schema.json`, subset parser `parse_kanon_yml` in `check-overlay.py:88` (Python, not importable from an installed audit skill). Missing file or missing `mode` means canon-first, although that schema requires `mode`. `check-policy.py` reads the file from origin/main, never the working tree.
- The only JSON Schema validator in node is `validate()` in `catalog.mjs:133`. It supports `type, required, properties, additionalProperties, enum, pattern, items, minItems, oneOf, $ref, $defs` and throws on any other keyword. `type` takes one string, not an array.
- `catalog.test.mjs:715` hardcodes `['laravel-kanon', 'laravel-kanon-audit', 'symfony-kanon']` and requires every backticked `name.md` in those `SKILL.md` files to exist in the two reference folders (lines 713-729). A new skill or a renamed `.md` changes this test.
- `kanon/scripts/fixtures/audit/` holds the #43 fixture: `violation.diff` adds a handler under `app/Modules/Billing/` that calls `Log::info` (ORCH-008).
- Mentions of `laravel-kanon-audit`: README lines 11, 23, 46, 161; `laravel-kanon/SKILL.md:14,83`; `symfony-kanon/SKILL.md:10,68`; `catalog.test.mjs:715`. `playbooks/factory.md:102` says "Run the Kanon audit too." `trial-decision.mjs:164` accepts any review whose name contains `kanon`.
- `install.mjs` installs no audit skill (`KANON_SKILLS = ['standards-discovery']`). #119, worked in a sibling session, changes that list (see Overlap).
- Baseline gates: taken on 99bd2e6 before the first change; numbers go in the PR.

## Changes

### `kanon/kanon-pr-audit/SKILL.md` (new)

1. Scope: as today (base, diff, dirty tree, what the Kanon covers).
2. Framework: from the root `composer.json` `require`. `laravel/framework` gives the 13 Laravel families, `symfony/framework-bundle` gives `symfony`, `php-core`, `reliability`. Neither: stop and say the repo is not a Laravel or Symfony app. Both: stop and ask which one.
3. Mode: `git show <base>:.ai/kanon.yml`, the base ref of step 1, never the working tree, so a PR cannot change the mode or the overlay it is audited under. No file or no `mode:` key: `canon-first`. A file the script cannot parse: stop and name the line.
4. Fan-out: per `references/fan-out.md`.
5. Synthesis: the auditors' findings go through `scripts/findings.mjs`, which writes `findings.json` and the markdown report. The report header names the mode, the framework and where the mode came from ("no `.ai/kanon.yml` on <base>, canon-first by default").

### `kanon/kanon-pr-audit/references/` (new, shared with #45)

- `auditor-contract.md`: the contract from today's step 3, mode-agnostic. Each auditor returns one JSON line per occurrence: `{ id, file, line, why, fix, justification? }`. The markdown report still consolidates repeats; the JSON keeps one record per occurrence so per-module counts in #46 add up.
- `fan-out.md`: the routing table for both frameworks, the conditional families (Filament, Reliability) and how to inline each reference.
- `findings.schema.json`: the findings file, inside the `validate()` keyword subset.

### Findings file

```json
{
  "run": { "mode": "canon-first", "mode_source": "default", "framework": "laravel", "base": "<sha>", "head": "<sha>" },
  "findings": [
    { "id": "ORCH-008", "family": "orchestration-di", "file": "app/Modules/Billing/...Handler.php", "line": 27,
      "module": "Billing", "keyword": "MUST NOT", "severity": "high", "kind": "finding", "overlay": null }
  ]
}
```

- `kind`: `finding` or `suggestion`. `overlay`: the overlay entry's effect for that ID (`adopt`, `change`, `off`) or null.
- `keyword` and `family` come from the reference the ID sits in, never from the auditor. Severity from the keyword as today (MUST high, SHOULD med, a quoted justification drops it to low, MAY low).
- `module`: the folder after `app/Modules/` or `src/Modules/`, else the first folder under `app/` or `src/`, else null (tests, config, routes, migrations).

### The mode rule

| Overlay entry for the rule (read at base) | canon-first | project-first |
|---|---|---|
| none, or `adopt` | finding | finding |
| `change` or `off` | finding, report notes the overlay entry | suggestion |

A project rule written only in prose (CLAUDE.md, `.ai/rules/`) with no overlay entry is not read by the audit: `standards-discovery` turns such rules into overlay entries. Suggestions get their own report section and never count as open findings.

### `kanon/kanon-pr-audit/scripts/findings.mjs` and `findings.test.mjs` (new)

- Input: the auditors' JSON lines, the references folders, `.ai/kanon.yml` text (or none), base and head. Output: `findings.json` and the report.
- Drops a finding whose ID is in no reference, or whose family is not in the framework's set, and lists each drop with its reason.
- Parses ID, family and keyword from the generated references (bullet and numbered forms). Parses the `.ai/kanon.yml` subset for `mode` and the overlay `id` and `effect`.
- Validates its own output against `findings.schema.json` with a copy of the validator subset, so the installed skill needs no repo file.
- Tests (acceptance criteria): ORCH-008 fixture with a `change` overlay entry gives a finding in canon-first and a suggestion in project-first; no file gives canon-first and the header says so; the output validates against the schema, and a malformed file fails with a message naming it; every active catalog entry's keyword parsed from its reference equals the catalog keyword.

### Fixtures

`kanon/scripts/fixtures/audit/` gains three overlays for the existing diff: `project-first.kanon.yml` and `canon-first.kanon.yml` (both `ORCH-008 effect: change`, rule `.ai/rules/project/logging.md`) and the no-file case, plus the auditor output lines the tests feed the script.

### Other files

- `kanon/laravel-kanon-audit/SKILL.md`: per decision 1.
- `kanon/laravel-kanon/SKILL.md:14,83`, `kanon/symfony-kanon/SKILL.md:10,68`: name `kanon-pr-audit` (Symfony now has an audit).
- README lines 11, 23, 28, 46, 161-163: the new skill, what it needs installed next to it (`laravel-kanon`, and `symfony-kanon` for Symfony), the mode.
- `playbooks/factory.md:102`: "Run `kanon-pr-audit` too. Its suggestions (project-first) are not open findings." Then `check-playbooks.mjs`.
- `catalog.test.mjs:713-729`: add `kanon-pr-audit` to the skill list and its `references/` to the folders.
- `.factory/recipe.yml` and `.factory/playbook.md ## Checks`: per decision 2.

## Acceptance evidence

1. `findings.test.mjs` covers the three criteria (gate).
2. A subagent follows `kanon-pr-audit/SKILL.md` on the fixture diff in a scratch repo, once per overlay. The two reports and JSON files go under `## Verification`.

## Gates

The 12 recipe checks (13 with decision 2 A) from the worktree root at the head commit, clean tree. No Kanon audit of this repo: it has no PHP.

## Overlap

#119 (sibling session) adds the Kanon skills to `install.mjs`. Decision 1 changes what that list should hold. Per decision 4 this PR does not touch `install.mjs`; whichever merges second rebases.

## Out of scope

- Whole-repo audit (#45), drift (#46), `kanon-compile` (#47).
- Switching the laravel-template and symfony-template `/preflight` to `kanon-pr-audit` (other repos): follow-up issue.
- Any rule wording or keyword.
- Diagrams: no trigger fired. Event model: none, internal tooling.

## Open decisions

The plan implements option A of each unless the owner picks otherwise.

1. `laravel-kanon-audit` after the split.
   - **A. Thin pointer (recommended):** a short `SKILL.md` whose description fires only on `/laravel-kanon-audit` and says to use `kanon-pr-audit`. Copies already installed and the templates keep working; removal is a later issue.
   - **B. Remove** the folder and every mention now.
   - **C. Keep both** full skills.
2. Where the mode rule lives.
   - **A. Script with its own gate (recommended):** `findings.mjs` plus `findings.test.mjs`, a new recipe check `kanon-pr-audit-tests` (`node --test kanon/kanon-pr-audit/scripts/findings.test.mjs`), flagged under the trusted-commands guard, and `.factory/playbook.md` updated.
   - **B. Script, tests inside `catalog.test.mjs`:** no recipe change; that file is also edited by #47 and #49.
   - **C. Prose only:** the agent classifies; the criteria are shown by a subagent run, not a gate.
3. Where the shared references live.
   - **A. `kanon/kanon-pr-audit/references/` (recommended):** #45 reads them from the sibling folder, as `symfony-kanon` reads `laravel-kanon`.
   - **B. A new folder `kanon/kanon-audit-shared/`** both audit skills read.
4. `install.mjs`.
   - **A. Leave it to #119 (recommended)** and name the overlap there.
   - **B. Add `kanon-pr-audit` here.**

## Decided after approval (2026-11-26)

- The php-core row in `fan-out.md` is generic ("every changed PHP file, production code and tests"), so it stays right whichever of this PR and #137 merges first.
- D1: `findings.mjs` takes a required `--families a,b,c|none`; the list is stored as `run.families_audited` and printed in the report header.
- D2: canon-first with no findings says "canon-compliant"; project-first says "no findings".
- D3: an empty or out-of-scope diff still runs the script with an empty input and `--families none`, so `findings.json` always exists.
- `findings.json` also carries `dropped` and `run.notes` (for example "uncommitted changes excluded").
