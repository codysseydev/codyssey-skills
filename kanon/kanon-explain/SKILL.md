---
name: kanon-explain
description: >-
  Kanon explain: takes the findings.json of a Kanon audit and the Kanon catalog, and writes
  an explanations file that says, for each rule that was broken, what the rule is, why it
  exists, what a bad and a good version look like and which Codyssey lessons teach it. Use
  when the user invokes /kanon-explain, asks to "explain these findings" or "why is this a
  rule", or after a kanon-pr-audit or kanon-codebase-audit run. The input is a findings.json
  written by one of those audits. Do NOT use to find problems: it adds no finding, and it
  does not re-judge, drop or re-rank the findings it is given. Do NOT use to audit code (use
  kanon-pr-audit for a diff, kanon-codebase-audit for the whole repo).
---

# Kanon explain

Takes a `findings.json` and the catalog, and writes `explanations.json` and `explanations.md`: one entry per distinct rule ID, with the rule text, the catalog `why`, the bad and good examples, the Codyssey source links and every place the rule was broken. The lookup and the writing are a script, so the same inputs always give the same files. It reads the findings and never changes them.

## Install

Install next to `kanon-pr-audit`. The script validates the findings file with that skill's `scripts/findings.mjs` and `references/findings.schema.json`, so the two folders must sit side by side: `.claude/skills/` in a project install, `~/.claude/skills/` in a global install.

The catalog is not part of this skill. In this repo it is `kanon/catalog`. In an installed copy the installer puts a snapshot at `standards-discovery/kanon/catalog/` in the skills folder, so pass that path.

## Run

```bash
node <skill>/scripts/explain.mjs \
  --findings findings.json --catalog <kanon/catalog folder> \
  --out-json explanations.json --out-report explanations.md
```

`<skill>` is this skill's folder. Present `explanations.md` to the user.

## What the output holds

- One record per distinct rule ID in `findings[]`, for both `kind: "finding"` and `kind: "suggestion"` entries. `dropped` entries are ignored.
- The catalog is searched by rule ID only, across the file of every family that has a row in the folder's `families.json`. Another file in the folder, such as one left over from an older install, is not read. The record's `family` is the finding's family, so a language-agnostic rule shows `core`. The record's `keyword` is the catalog entry's keyword.
- `items` and `table` are copied from the catalog entry (`null` when absent). They hold the rest of a rule whose text ends in a colon, such as `An orchestrator **MUST NOT**:`, or a markdown table.
- `why`, `examples` and `sources` are copied from the catalog entry. A catalog entry without one of them gives `why: null`, `examples: null` or `sources: []`. `examples` keeps only the keys the catalog has, so it can hold `bad` only or `good` only.
- Each location holds `file`, `line`, `kind` and the finding's own `why`. The kind is written next to every location, so a suggestion is never shown as a violation.
- Records sort by the highest severity among their findings (high, med, low), then by ID. Locations sort by file, then line, then kind.
- The shape is checked against `references/explanations.schema.json` before the markdown is written.
- The markdown has a header with the audit range, the framework and the counts, then one section per rule: the rule text, the table rows and the items as bullets (as the generated references show them), `Why the rule exists` (left out when the catalog has no `why`), the bad and good examples as code blocks, the source links and the locations. File names, the range and the family are escaped so a crafted value cannot add markdown or bidirectional text; a name with a control character or a backtick is shown JSON-escaped and listed again under a closing `Unusual file names` section.
- A rule without a catalog `why` shows the finding's own `why` under each location, labelled `Finding's own why`. That text is the auditor's note about that one line, not the reason the rule exists, and different findings of one rule can differ.
- A rule without `sources` shows the line `No Codyssey source yet.`
- A source string is a link to its address: `title address` shows as `[title](address)`, and text after the address, also a comma, stays after the link. A string that is only an address shows as a link with the address as its text. A string without an address shows as plain text when it holds a space, and as a link to itself when it is one word.

## Add lesson excerpts

The script writes the source links and nothing more. When the Codyssey MCP server is connected, do this after the script runs:

1. Read each source URL through that server. Course lessons, quick tips and code reviews each have a read tool there.
2. Add a short excerpt under the link in `explanations.md`: a sentence or two that says what the lesson teaches about the rule. A scheduled item exposes only its summary through the server, so its excerpt is that summary.
3. Do not change anything else in the file, and do not touch `explanations.json`.

When the server is not connected, skip this step. The links stand alone and the output is complete. Do not guess a lesson's content from its URL.

## Exit codes

- 0: both files are written.
- 2: bad input. Nothing was written, and an old output at the two output paths is removed. The message names the problem: a bad or missing argument, an output path equal to an input or to the other output, a findings file that is unreadable or fails the schema, a catalog folder or its `families.json` that cannot be read, a rule ID found in two catalog files, or a rule ID that is not in the catalog. For the last one the catalog copy may be stale: refresh it and run again; for a `node`, `nestjs`, `vue` or `nuxt` findings file the rule is probably one of `typescript-kanon`, `node-kanon` or `nestjs-kanon`, which are not catalog entries yet. When the message names a file that holds the rule, that file has no row in `families.json`: refresh the copy, or add the row where the catalog is edited. Never hand-edit a findings file.
- 1: an unexpected error, or the script's own `explanations.json` failed its schema (the file is removed). Stop and report the message.

## Notes

- Read-only: it never edits the findings file, the catalog or the code.
- It finds no new problem. It does not re-judge, drop or re-rank a finding, and it does not change a finding's severity.
- The lookup is by rule ID for every framework the findings schema accepts. The rules of `typescript-kanon`, `node-kanon` and `nestjs-kanon` are not in the catalog yet, so a `node`, `nestjs`, `vue` or `nuxt` findings file with one of them stops with exit 2.
- The schema comes from `kanon-pr-audit`, so a schema change there applies here too.
