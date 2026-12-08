---
name: kanon-codebase-audit
description: >-
  The Kanon codebase audit: checks a whole Laravel, Symfony or plain PHP repository at HEAD against
  the Kanon's MUST/MUST NOT/SHOULD rules, by rule ID, hotspot-first. Git churn picks the
  files that change most, only those get a deep read by the family auditors, and every
  other file is pre-filtered with the rules' detect data and listed, not read. Writes the
  same findings JSON as kanon-pr-audit plus a coverage file and a markdown report with a
  Coverage section. Use when the user invokes /kanon-codebase-audit or asks to audit "the
  whole repo", "the codebase" or "the project" against the canon or the Kanon, for example
  for an inherited codebase or a client audit. Do NOT use for a branch, PR or diff (use
  kanon-pr-audit), for bug or security review (/code-review), or for a house-style review
  (laravel-standards-review).
---

# Kanon codebase audit

Audit a whole repository against the Kanon, the fixed doctrine in the `references/` folders of `php-kanon`, `laravel-kanon` and `symfony-kanon`. It is the whole-repo sibling of `kanon-pr-audit` and reuses its modes, auditor routing, `findings.mjs` and report. Every finding cites a rule ID.

Reading every file is too slow and too noisy, so the audit reads by churn: the files changed most in the last 12 months are the hotspots, and a hotspot gets a deep read by each family auditor whose rules could apply to it. Other files get a cheap pre-filter from each rule's `detect` data (`paths` globs and `signals` substrings). A pre-filtered file is listed with the rule IDs that matched and is marked "pre-filtered, not verified": no auditor reads it. The Coverage section of the report says exactly what was read, what was only pre-filtered and what was skipped, so a clean report is never read as "the repo is clean".

The mode (canon-first or project-first) works as in `kanon-pr-audit`. Say it in the report header.

## Needs

Install next to `kanon-pr-audit` and `php-kanon`, plus `laravel-kanon` or `symfony-kanon` for the framework. `<skill>` is this skill's folder, `<skills>` is the folder it is installed in (`.claude/skills` or `~/.claude/skills`), `<pr-skill>` is `<skills>/kanon-pr-audit`. `<repo>` is the audited repository root. `<scratch>` is a temp directory outside the repo. Node and git are required.

## Workflow

### 1. Scope at HEAD

Run steps 1 and 3 from `<repo>` (or use `git -C <repo>`), and pass the repository top level as `<repo>`: the script rejects a subfolder.

```bash
git rev-parse HEAD
git status --porcelain
```

`<head-sha>` is the `git rev-parse HEAD` output. The audit reads committed content at HEAD only, never the working tree. `dirty` in `coverage.json` is true when an in-scope file at HEAD differs from the working tree. Untracked files and out-of-scope files do not count. Only HEAD content is read either way, and the Coverage section says when it is true. Tell the user. Do not stop.

### 2. Find the framework

If the repo has no root `composer.json`, stop, say it is not a Composer-based PHP repo, and audit nothing. Otherwise read its `require` as `kanon-pr-audit` step 2 does:

- `laravel/framework`: Laravel.
- `symfony/framework-bundle`: Symfony.
- Neither: the framework is `php`, with the families `php-core` and `reliability`.
- Both: stop and ask the user which one to audit.

### 3. Read the mode at HEAD

```bash
git show <head-sha>:.ai/kanon.yml > <scratch>/kanon.yml
```

Check the exit code of `git show`, not the file. On failure there is no file at HEAD, but the redirect leaves an empty scratch file: delete it, do not pass `--kanon-yml` in step 6, and the run is canon-first. A file with no `mode:` key, or an empty file, is also canon-first. If `findings.mjs` cannot parse the file it stops and names the line: report that line and stop.

### 4. Plan the reads

```bash
node <skill>/scripts/hotspots.mjs plan --repo <repo> --framework laravel|symfony|php \
  --detect <skill>/references/detect.json --routes <skill>/references/family-routes.json \
  [--since <YYYY-MM-DD>] [--top-percent <n>] --out <scratch>/coverage.json
```

The script counts commits per in-scope file over the churn window (default: 12 months before the HEAD commit, or the full history when the repo is younger), takes the top 20% of files (at least 10; `--top-percent` and `--since` override) and routes each file to families. The routes come from the rules' `detect` data; a family that has rules with no `detect` also routes by file patterns, and such a file is labelled "routed by family fallback, not rule detect". A rule whose `detect` can never match counts as having none. While `php-core` has rules without `detect`, its fallback routes every PHP hotspot to the `php-core` auditor, so a PHP hotspot is never skipped; the Coverage section says so. Exit 2 means bad input: fix what the message names. Exit 1: stop and report the message.

Read `<scratch>/coverage.json`. Its `families` object maps each family to the hotspot files to deep-read. A shallow clone cuts the history short (`shallow` is true): tell the user the hotspots are unreliable and suggest `git fetch --unshallow`.

### 5. Fan out

Spawn one auditor per family in `coverage.json` `families`, as `<pr-skill>/references/fan-out.md` says: parallel, one message, `general-purpose` subagents, once per run, no worktrees. Each auditor gets only the files listed for its family, the verbatim text of only its own family's reference file (`<skills>/php-kanon/references/<family>.md` for `php-core` and `reliability`, `<skills>/laravel-kanon/references/<family>.md` for the other Laravel families, `<skills>/symfony-kanon/references/symfony.md` for the `symfony` family), `<repo>` (the top-level path), `<head-sha>`, and the contract in `references/auditor-contract-codebase.md`, verbatim. Do not hand an auditor the pre-filtered files or any other file. The families you spawn are exactly the keys of `families`: step 6 needs them.

If `families` is empty (no hotspot routed anywhere), spawn nothing, write an empty `<scratch>/auditor.jsonl` and pass `--families none` below.

### 6. Synthesize and report

Write all auditors' JSON lines to `<scratch>/auditor.jsonl`, then run `kanon-pr-audit`'s script unchanged, with the audited HEAD as both ends:

```bash
node <pr-skill>/scripts/findings.mjs --framework laravel|symfony|php \
  --references <skills>/php-kanon/references \
  [--references <skills>/laravel-kanon/references | --references <skills>/symfony-kanon/references] \
  [--kanon-yml <scratch>/kanon.yml] \
  --families <family>,<family>|none \
  --note "codebase audit: churn since <window.since>, top <top_percent>% (<hotspot_count> hotspots, <d> deep-read)" \
  --base <head-sha> --head <head-sha> \
  --input <scratch>/auditor.jsonl \
  --out-json <scratch>/findings.json --out-report <scratch>/report.md
node <skill>/scripts/hotspots.mjs report --coverage <scratch>/coverage.json --out <scratch>/coverage.md
```

`php-kanon` is passed always. The second `--references` is `laravel-kanon` on a Laravel app or `symfony-kanon` on a Symfony app, and is left out on a `php` run: the script stops when the references lack a family of the framework. `--families` is the keys of `coverage.json` `families`, or `none` when it is empty. `<window.since>`, `<top_percent>` and `<hotspot_count>` are fields of `coverage.json`; `<d>` is its `deep_count`, the number of files whose decision is `deep`. Exit codes of `findings.mjs` are those of `kanon-pr-audit` step 5: 0 present, 2 fix the input the message names (re-prompt only the one bad auditor, for JSON lines only), 1 stop and report. Never hand-edit findings or auditor lines: a bad or unclear auditor line is handled by re-prompting that one auditor, as `kanon-pr-audit` step 5 says.

Present `<scratch>/report.md` followed by `<scratch>/coverage.md`. Keep `findings.json` and `coverage.json`: the findings file has the same schema as a PR audit, so the two compare.

## Notes

- Read-only: report, do not edit. Apply fixes only on request, following `php-kanon` rules, plus `laravel-kanon` or `symfony-kanon` for the framework.
- Pre-filtered files are leads, not findings. Offer a deeper read of named files on request, with the same contract.
- Detect signals that cannot match (placeholders, globs, multi-call chains, prose) are listed in the Coverage section so nobody assumes they ran.
- The `references/detect.json` file is generated from the rule catalog in codysseydev/codyssey-skills, so change a rule's `detect` there, not in the copy.
- For a branch, PR or diff, use `kanon-pr-audit`.
