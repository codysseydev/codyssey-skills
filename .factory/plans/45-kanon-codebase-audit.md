# Plan for #45, kanon-codebase-audit: a whole-repo audit that reads hotspots first

Issue codysseydev/codyssey-skills#45. Base origin/main aa83359. Branch `claude/factory-45-codebase-audit`. Kind: feature.

Open choices decided by the owner on 2026-12-04, before the plan was written, all on the recommended option (D1 to D8 below).

## Goal

A skill `kanon/kanon-codebase-audit` audits a whole Laravel or Symfony repository against the Kanon. Git churn picks the hotspot files, and only hotspots get a deep read by the family auditors. Other files are pre-filtered with each rule's `detect` data and listed, not read. The findings file is the same as #44's, so #46 can compare a codebase audit with a PR audit.

## Measured on origin/main c4fdff2 (aa83359 adds only #184)

- `detect` coverage, active rules: 329 in all. 26 have `paths`, 210 have `signals`, 18 have both, and 111 have neither. The 111 include all 38 `orchestration-di` rules, 12 of 14 `isolation`, 11 of 15 `integrations`, 13 of 33 `models-domain`, 10 of 16 `architecture` and the one `reliability` rule. `authorization` and `performance` have detect on every rule.
- Signals: 381 distinct strings. About 216 are literal code (`Bus::map(`, `belongsTo`). 69 are call shapes with empty or `(...)` parens (`app()`, `$this->app->singleton(...)`). 26 are prose, placeholders or globs (`a->b()->c()->d()`, `{Action}Command`, the AUTH prose signals). 70 are broad words (`data`, `Service`, `201`).
- Paths: 40 distinct globs using `**` and `*` only, plus one placeholder (`{module}-routes.php`, HTTP-001).
- `render()` (`kanon/scripts/catalog.mjs:149-181`) writes only `id`, `rule` and `items` to the references. `install.mjs` copies only `kanon/<skill>/` folders. An installed skill therefore cannot see `detect` today.
- `findings.mjs` (#44) checks only that `--base` and `--head` are present. Equal values are allowed. The report header reads `## Kanon audit - <base>...<head>`, and `mode_source` reads `... at <base>`. `moduleOf` is at `findings.mjs:318-323`.
- The auditor contract (`kanon-pr-audit/references/auditor-contract.md`) is diff-only: it says to read `git diff` and not to flag pre-existing issues on untouched lines.
- `KANON_SKILLS` (`install.mjs:44`) has no `kanon-pr-audit`. `install.test.mjs:166` and `:362` assert the exact list. `playbooks/factory.md:22` and `.factory/playbook.md:30` say "the five Kanon skills".
- `catalog.test.mjs:720-723` lists the skills whose backticked `.md` names must exist.
- `git log --since=<date> --no-merges --no-renames --name-only --format=` works and is deterministic.

## Decisions (owner, 2026-12-04)

- D1, rules with no detect: a family fallback route. A family that has rules without detect also routes by its file patterns, taken from the "Mostly covers" column of `kanon-pr-audit/references/fan-out.md`. The report labels such files "routed by family fallback, not rule detect". A file that matches no rule's detect and no fallback pattern gets no deep read.
- D2, detect data: `catalog.mjs generate` also writes `kanon/kanon-codebase-audit/references/detect.json` from the catalog, and `catalog.mjs check` fails when that file drifts.
- D3, hotspots: commits per file over the last 12 months, using the full history when the repo is younger. The count skips merges and renames and counts only files present at HEAD. The hotspot set is the top 20% of in-scope files, at least 10 files, with ties broken by path. `--since` and `--top-percent` override the defaults. The report states the values used and flags a shallow clone.
- D4, pre-filter: listing only. No auditor reads a pre-filtered file. The report lists it with the matched rule IDs and hit counts, marked "pre-filtered, not verified".
- D5, output: the findings schema stays unchanged. The skill runs kanon-pr-audit's `findings.mjs` as it is, with `--base` and `--head` both set to the audited HEAD sha and a `--note` naming the codebase audit, the window and the cut. Coverage goes in a separate `coverage.json` and in a Coverage section of the report.
- D6, contract: a codebase variant `references/auditor-contract-codebase.md` in the new skill. It keeps the JSON line format and the rules of engagement and replaces the diff-only lines with "audit the whole file at HEAD". kanon-pr-audit's contract stays as it is.
- D7, install: add `kanon-pr-audit` and `kanon-codebase-audit` to `KANON_SKILLS`, and update the install tests and the skill count and list in `playbooks/factory.md:22` and `.factory/playbook.md:30`.
- D8, signal matching: case-sensitive substring. Empty or `(...)` parens shrink to the call prefix, so `app()` matches `app(Foo::class)`. A signal with a placeholder (`{...}`, `*`, `[...]`), a multi-call pseudo chain or prose never matches, and the report lists it as unmatchable. Broad words count as written.

## Defaults the plan sets (approval covers them)

- Scope: files tracked at HEAD (`git ls-files`), never the working tree. PHP files plus what the Kanon covers (`config/`, migrations, `bootstrap/`, route files, `composer.json`). Skip `vendor/`, `node_modules/`, `storage/`, `public/` and generated files. The 20% is taken over this set.
- Mode: `git show HEAD:.ai/kanon.yml`, with the same exit-code handling as kanon-pr-audit step 3.
- Framework: the same `composer.json` check as kanon-pr-audit step 2.
- The plan file stays on main after merge, as `44-kanon-pr-audit.md` did.

## Changes

### `kanon/kanon-codebase-audit/SKILL.md` (new)

1. Scope: HEAD sha, in-scope file list, and a dirty tree noted and excluded.
2. Framework and 3. Mode, as in the defaults above.
4. Plan the reads: run `scripts/hotspots.mjs plan`. It writes `coverage.json`, which gives each hotspot's families and the reason for each.
5. Fan out: one auditor per family that has deep-read files. Use the routing and inlining of `kanon-pr-audit/references/fan-out.md` with this skill's codebase contract. Each auditor gets only the hotspot files routed to its family.
6. Synthesize: run kanon-pr-audit's `findings.mjs` per D5, then `hotspots.mjs report` to write the Coverage section. Present `report.md` and the Coverage section, and keep `findings.json` and `coverage.json`.

### `kanon/kanon-codebase-audit/references/` (new)

- `detect.json` (generated, D2): `{ rules: [{ id, family, keyword, paths?, signals? }] }` for every active rule, sorted by ID.
- `family-routes.json` (D1): globs per family for the fallback, written from fan-out.md's "Mostly covers" column, for both frameworks.
- `auditor-contract-codebase.md` (D6).

### `kanon/kanon-codebase-audit/scripts/hotspots.mjs` and `hotspots.test.mjs` (new)

- `plan --repo <dir> --framework laravel|symfony --detect <detect.json> --routes <family-routes.json> [--since <date>] [--top-percent <n>] --out <coverage.json>`. It computes churn (D3), sorts files into hotspots and others, and routes each file. A file is routed to a family when it matches one of that family's rule `paths` globs or signals (D8), or when the family has rules without detect and the file matches the family's fallback globs (D1). Each file in `coverage.json` carries `commits`, `hotspot`, `decision` (`deep`, `pre-filtered` or `none`), the families with a reason each (`detect paths <ID>`, `detect signal <ID>`, `family fallback`), and the pre-filter hits (`{ id: count }`). It also records the window, the cut, a shallow-clone flag and the unmatchable signals.
- `report --coverage <coverage.json> --out <coverage.md>` writes the Coverage section: the deep-read files with their families and reasons, the pre-filtered files with rule IDs and counts, the files with no read and why, and the unmatchable signals.
- Plain node, no packages, exit codes as in `findings.mjs` (0 ok, 2 bad input, 1 unexpected).
- Tests, on a temp git fixture repo built in the test with dated commits:
  - Criterion 1: `coverage.json` and `coverage.md` list the deep-read and pre-filtered files with their reasons.
  - Criterion 3: a high-churn file that matches no rule's detect and no family fallback gets `decision: none`.
  - Criterion 2, deterministic part: a high-churn file with a planted violation of a rule with a literal signal (the php-core service-location rule, signal `app()`) is a hotspot routed to that rule's family for a deep read.
  - Determinism: ties are broken by path, renames do not count, merges do not count, and the window fallback works.
  - D8 matching: call-shape normalisation, and unmatchable signals are listed.
  - Shape: the generated `detect.json` matches the catalog.

### `kanon/scripts/catalog.mjs` and `catalog.test.mjs`

- `generate` writes `detect.json`, and `check` reports drift with the same message style as the references. Tests cover generation, the drift message and that only active rules appear.
- Add `kanon-codebase-audit` to the skill list at `catalog.test.mjs:723` and its `references` folder at `:720`.

### Other files

- `playbooks/scripts/install.mjs:44` and `install.test.mjs` (D7).
- `playbooks/factory.md:22`, `.factory/playbook.md:30`: seven Kanon skills, and the list of paths in `.factory/playbook.md` Notes.
- `.factory/recipe.yml`: a new check, `kanon-codebase-audit-tests` (`node --test kanon/kanon-codebase-audit/scripts/hotspots.test.mjs`), also listed in `.factory/playbook.md ## Checks`. Flagged under the trusted-commands guard.
- `README.md`: the new skill row and install note.
- `kanon/kanon-pr-audit/SKILL.md`: the last note names `kanon-codebase-audit` in place of "(#45)".

## Acceptance evidence

1. `hotspots.test.mjs` covers criteria 1 and 3 and the routing half of criterion 2 (gate).
2. A blind subagent follows `kanon-codebase-audit/SKILL.md` on a scratch fixture repo with a planted violation in a high-churn file. Its report, `findings.json` and `coverage.json` go under `## Verification`, and the finding must cite the planted rule.

## Gates

The 17 recipe checks plus `kanon-codebase-audit-tests`, from a clean clone at the pushed head (`prove-recipe.py`). Tier 3. No Kanon audit of this repo: it has no PHP. One independent diff review. Diagrams: no trigger fired. Event model: none, internal tooling.

## Overlap

- #46 (kanon-drift, no branch yet) will touch `README.md`, `.factory/recipe.yml`, `.factory/playbook.md ## Checks` and the `KANON_SKILLS` line. It reads the findings schema, which this PR leaves unchanged (D5). Whichever merges second merges main and resolves.
- PR #189 (#47) touches `README.md`, `.factory/recipe.yml`, `.factory/playbook.md` and 8 catalog files. A catalog `detect` edit there changes the generated `detect.json`, so whichever merges second runs `catalog.mjs generate`.
- PR #177 touches `.factory/recipe.yml` and `README.md`. PR #185 touches `README.md` and `playbooks/factory.md`.
- Once this branch is pushed it is never rebased: main is merged into it, and every gate reruns.

## Out of scope

- Adding `detect` data to the 111 rules without it: a follow-up issue.
- Monthly comparison (#46) and client report formatting.
- Any rule wording or keyword.

## Decided after approval (2026-12-04)

- Signals: only `[...]`, `{`, `}` and a `*` touching a name character are placeholders. Other brackets and a free-standing `*` are literal code. Two or more `(` make a pseudo chain, and four or more plain lowercase words make prose. Both never match.
- The skip list (`vendor`, `node_modules`, `storage`, `public`, `var`) applies at any depth. A broad-word hit alone makes a file pre-filtered. A path match counts as one hit.
- A rule whose detect is entirely unmatchable counts as having no detect, so its family's fallback route applies. Measured, all 7 AUTH rules and FIL-002, FIL-004, FIL-005, HTTP-003, PERF-001, PHP-006 and TEST-005 are such rules, so the plan's line "authorization and performance have detect on every rule" holds only on paper.
- php-core has rules without detect (PHP-003, PHP-004, PHP-005, PHP-008), so its fallback `**/*.php` routes every PHP hotspot. Criterion 3 therefore holds on real data only for files the fallbacks do not cover, until the follow-up issue adds detect to those rules. Accepted and documented.
- `--no-renames` stays: history before a rename is not followed.
