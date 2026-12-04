# Plan for #46, kanon-drift: this month's findings against last month's per rule and module

Issue codysseydev/codyssey-skills#46. Base origin/main c4fdff2 (includes #44, merge 8ef8001). Branch `claude/bold-nightingale-d29804`. Kind: feature.

Decisions taken with the owner on 2026-12-04 (all eight: the recommended option). Waiting for plan approval.

## Goal

A skill `kanon/kanon-drift` with a deterministic script that takes two findings files written by `kanon-pr-audit` (#44) or `kanon-codebase-audit` (#45) and writes a markdown report of new, fixed and still-open counts per rule and per module.

## Measured on origin/main c4fdff2

- `kanon/kanon-pr-audit/scripts/findings.mjs` exports `validateFindingsFile(file, schemaPath = SCHEMA_PATH)` (line 152). It returns error strings that start with the file path, and an empty list for a valid file. `SCHEMA_PATH` points at `../references/findings.schema.json` relative to the script.
- A findings file is `{ run: { mode, mode_source, framework, families_audited, base, head, notes }, findings: [...], dropped: [...] }`. Each finding has `id`, `family`, `file`, `line`, `module` (string or null), `keyword`, `severity`, `kind` (`finding` or `suggestion`), `overlay`, `why`, `fix`, optional `justification`.
- `module` is computed once by `moduleOf` (`findings.mjs:318`): the folder after `app/Modules/` or `src/Modules/`, else the first folder under `app/` or `src/`, else null.
- The auditor contract writes one record per occurrence, so counts add up per module.
- `findings.mjs` exit codes: 0 ok, 1 schema failure or unexpected error, 2 bad input.
- `.factory/recipe.yml` has 16 checks; the `## Checks` sentence in `.factory/playbook.md` lists them by name.
- `kanon/scripts/fixtures/audit/` holds the #44 fixtures.
- `playbooks/scripts/install.mjs:44` `KANON_SKILLS` lists neither `kanon-pr-audit` nor any later audit skill, while `playbooks/factory.md:166` tells runs to use `kanon-pr-audit`.

## Changes

### `kanon/kanon-drift/scripts/drift.mjs` (new)

```
node drift.mjs --previous <findings.json> --current <findings.json>
  [--previous-label <text>] [--current-label <text>] --out <report.md>
```

Plain node, no packages, no network.

1. Validate both files with `validateFindingsFile`, imported from the sibling `../../kanon-pr-audit/scripts/findings.mjs` (decision 6). Any error: print every error line (each names its file), write nothing, exit 2.
2. Labels default to each file's base name (decision 5).
3. Framework differs between the two runs: exit 2 naming both (decision 3).
4. Count only entries with `kind: "finding"`. `dropped` is ignored (decision 2).
5. Key each finding on (rule `id`, stored `module`). Line, file, `why` and `fix` are ignored, so a violation whose line moved stays still open (decision 1). Null module is shown as `(no module)`.
6. Per (rule, module) cell: `still_open = min(prev, cur)`, `new = cur - still_open`, `fixed = prev - still_open`. The by-rule and by-module rows and the totals are sums of cells, so the two tables always add up to the same totals. A rule present in only one month appears with all of its count as new or fixed.
7. Exit 0 ok, 2 bad input (arguments, a missing or unreadable file, a schema failure, a framework mismatch, `--out` equal to an input path), 1 an unexpected error.

### Report (decisions 3 and 4)

```
## Kanon drift - <previous label> to <current label>

Previous: <label> (`<path>`), head <head>, mode <mode>, framework <framework>, families: <list or none>.
Current: <label> (`<path>`), head <head>, mode <mode>, framework <framework>, families: <list or none>.
Suggestions, not counted: <n> in <previous label>, <m> in <current label>.
Warning: <one line per difference in mode or families_audited>.

**Totals:** <n> new, <n> fixed, <n> still open (<previous label>: <n>, <current label>: <n>).

### By rule

| Rule | Family | Keyword | <previous label> | <current label> | New | Fixed | Still open |

### By module

| Module | <previous label> | <current label> | New | Fixed | Still open |
```

- Family and keyword come from the current file's entries for that ID, else the previous file's.
- A family in `families_audited` of only one run marks its rows: `architecture (audited in <label> only)`. The counts stay.
- When the mode differs, or either run has suggestions, a warning line says that a finding turned into a suggestion counts as fixed.
- Rows sort by New descending, then rule ID or module name ascending. `(no module)` sorts last among equal counts. Output is byte-stable for the same inputs.
- A table with no rows prints `None.` instead of the table.

### `kanon/kanon-drift/SKILL.md` (new)

When to use (a monthly comparison of two findings files from the same repo, written by `kanon-pr-audit` or `kanon-codebase-audit`), not for auditing code. How to run the script, what the counts mean, the exit codes, and the advice to keep each month's file as `YYYY-MM.json` (no storage built, decision 5). It must be installed next to `kanon-pr-audit`, whose validator and schema it uses (decision 6). Read-only: it never changes the findings files.

### `kanon/kanon-drift/scripts/drift.test.mjs` (new) and fixtures

Fixtures in `kanon/scripts/fixtures/drift/`, as #44 put its fixtures in `kanon/scripts/fixtures/audit/`: `previous.json`, `current.json`, and `expected.md`, the hand-checked report. The pair covers:

- a rule only in the previous month (all fixed) and a rule only in the current month (all new);
- a count change in one module;
- one rule that goes up in one module and down in another (both tables must show the new and the fixed);
- a null module;
- a line shift that stays still open;
- a suggestion (not counted, shown in the header);
- a `dropped` entry (ignored);
- a family audited in one month only.

Tests:

1. The fixture pair gives exactly `expected.md` (acceptance 1), and the by-rule totals equal the by-module totals.
2. A file that fails the schema, given as `--previous` and then as `--current`, exits 2 with a message naming that file, and no report is written (acceptance 2).
3. A rule present in only one month is in the report as new or fixed (acceptance 3).
4. A framework mismatch exits 2. A mode or family difference adds the warning lines and still counts.
5. Bad arguments, a missing file and `--out` equal to an input path exit 2.

### Other files

- `.factory/recipe.yml`: new check `kanon-drift-tests`, `node --test kanon/kanon-drift/scripts/drift.test.mjs` (17 checks).
- `.factory/playbook.md ## Checks`: add `kanon-drift-tests` to the list.
- `README.md` `kanon/` section and folder table: one bullet for `kanon-drift` and that it installs next to `kanon-pr-audit`.
- Not changed: `install.mjs` (decision 7), `catalog.test.mjs` skill list (decision 8).

## Acceptance evidence

1. `drift.test.mjs` covers the three criteria, as the `kanon-drift-tests` gate.
2. A subagent follows `kanon-drift/SKILL.md` on the fixture pair, and the report goes under `## Verification`.

## Gates

Tier 3, set by `kanon/kanon-drift/scripts/drift.mjs` and `.factory/recipe.yml`. The 17 recipe checks from a clean tree, then the clean-clone proof (`prove-recipe.py`) at the pushed head. Trusted-commands guard: `.factory/recipe.yml` and `.factory/playbook.md` are flagged. One independent diff review. No Kanon audit: the repo has no PHP. No dry run: nothing under `factory/bootstrap/`. Diagrams: no trigger fired.

## Overlap

- #45 (`kanon-codebase-audit`, sibling session, no branch changes yet) may change `findings.schema.json`, for example by adding fields to `run`. Drift imports the validator, so it follows the schema. If #45 adds a required field, the drift fixtures need it too: whichever PR merges second updates them.
- PR #189 (#47) edits `.factory/recipe.yml`, `.factory/playbook.md` and `README.md`. PR #184 edits `.factory/playbook.md`, `README.md`, `playbooks/factory.md` and `install.mjs`. Whichever merges second merges main and resolves the gate list.

## Out of scope

- Running drift on a real repository every month, and where the monthly files are stored.
- Installing the audit skills: a follow-up issue covers `kanon-pr-audit`, `kanon-drift` and `kanon-codebase-audit` in `install.mjs` `KANON_SKILLS`.
- Any rule wording or keyword.

## Decisions (owner, 2026-12-04)

1. Matching key: rule ID x stored module; line and text ignored.
2. Counts: findings only; suggestions shown in the header; `dropped` ignored.
3. Mismatch: refuse a framework difference; warn on mode or families; mark one-month families and keep their counts.
4. Report: header, totals, By rule and By module tables, sorted by New descending.
5. Storage: two paths and optional labels; `YYYY-MM.json` suggested, no storage built.
6. Validation: import `validateFindingsFile` from `kanon-pr-audit`.
7. Install: follow-up issue, `install.mjs` unchanged.
8. `catalog.test.mjs` skill list: unchanged.

## Decided after review (2026-12-04)

- `--out` is never touched on a failure. A success writes a temp file in the same folder and renames it into place. `--out` is refused when it is the same file as an input (device and inode match), which covers links and case variants.
- Labels: an empty label or one with a line break exits 2 and names the flag. A `|` is escaped as `\|` in every table cell, headers included.
- Equal labels, after defaults, exit 2 and ask for `--previous-label` and `--current-label`.
- Cells are keyed on the stored module. Null becomes `(no module)` only when rendering and sorting, so a real module named `(no module)` is a separate row.
- Implementation choices the plan left open: the wording of the `Warning:` lines, and a `| --- |` separator row in each table.
