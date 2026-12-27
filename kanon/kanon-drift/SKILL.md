---
name: kanon-drift
description: >-
  Kanon drift: compares two findings files from the same repo, usually this month's and
  last month's, and writes a markdown report of new, fixed and still-open Kanon
  violations per rule and per module. Use when the user invokes /kanon-drift or asks
  how the Kanon findings changed between two audits, "what did we fix since last month",
  or "is the codebase drifting from the canon". The input is two findings.json files
  written by kanon-pr-audit or kanon-codebase-audit. Do NOT use to audit code (use
  kanon-pr-audit for a diff, kanon-codebase-audit for the whole repo), and do NOT use to
  compare findings of two different frameworks or repos.
---

# Kanon drift

Compares two `findings.json` files and counts, per rule and per module, what is new, what was fixed and what is still open. The comparison is a script, so the same two files always give the same report. It reads the files and writes one report. It never changes the findings files.

## Install

Install next to `kanon-pr-audit`. The script validates both files with that skill's `scripts/findings.mjs` and `references/findings.schema.json`, so the two folders must sit side by side: `.claude/skills/` in a project install, `~/.claude/skills/` in a global install.

## Keep each month's file

The skill stores nothing. Keep each audit's `findings.json` yourself, one file per month, named `YYYY-MM.json` (for example `2026-10.json` and `2026-11.json`).

## Run

```bash
node <skill>/scripts/drift.mjs \
  --previous 2026-10.json --current 2026-11.json \
  [--previous-label 2026-10] [--current-label 2026-11] \
  --out drift.md
```

`<skill>` is this skill's folder. The labels default to each file's base name. A label must not be empty or contain a line break, and the two labels must differ: when both files share a base name, pass `--previous-label` and `--current-label`. A `|` in a label is escaped in the tables. Present `drift.md` to the user.

## What the counts mean

- A finding is matched on its rule ID and its module. The line, the file, `why` and `fix` are ignored, so a violation whose line moved is still open.
- Per rule and module: still open is the smaller of the two counts, new is the rest of this month's count, fixed is the rest of last month's. The By rule and By module tables add up to the same totals.
- A rule that appears in only one month is all new or all fixed.
- Only `kind: "finding"` entries are counted. Suggestions are shown in the header and are not counted. `dropped` entries are ignored.
- `(no module)` holds findings in files outside a folder under `app/` or `src/`: tests, config, routes, files directly in `app/`, and migrations outside `app/` and `src/`.
- Rows sort by New, highest first, then by rule ID or module name.

## Warnings

The report prints a `Warning:` line when the two runs are not like for like:

- The mode differs (canon-first against project-first).
- A family was audited in one run only. Its rows are marked `(audited in <label> only)` and keep their counts. The Symfony rules were one family, `symfony`, before they were split into 12 topic families, so a run from before the split against one from after it prints this for `symfony` and for the topic families, although the same rules were audited. Findings are matched by rule ID, so the totals are still comparable.
- Either run has suggestions, or the mode differs: a finding that turned into a suggestion counts as fixed.

Say these warnings when you present the report. A drop in findings after one of them may come from a narrower audit, not from fixes.

## Exit codes

- 0: the report is written.
- 2: bad input. Nothing was written, and an existing `--out` file is never changed on a failed run. The message names the problem: a bad or missing argument, an empty or multi-line label, equal labels, an unreadable file, a file that fails the schema, runs for two different frameworks, or `--out` being the same file as an input (a link or a case variant of the path counts). Fix it and run again. Never hand-edit a findings file.
- 1: an unexpected error. Stop and report the message.

## Notes

- Read-only: it never edits the findings files or the code.
- Both files must come from the same repo and the same framework. The script refuses a framework difference. It cannot tell two repos apart, so check that yourself.
- The schema comes from `kanon-pr-audit`, so a schema change there applies here too.
