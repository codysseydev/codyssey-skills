# Plan for #268, typescript-kanon: skeleton and the map of TypeScript rules taken from nextjs-kanon

Issue codysseydev/codyssey-skills#268. Base origin/main ece1145. Branch `claude/zealous-villani-44fbb5`. Kind: feature.

Estimate: ~330 changed lines, tests included, plus this plan file (under the 400 split budget).

## Goal

Build layer 2 of the Node pack: the skeleton of `kanon/typescript-kanon` and the 72-row extraction map of the TypeScript rules taken from `nextjs-kanon` (types-and-tests TYPES 40, tooling TOOLING 12, design-principles DESIGN 20). No rule entries; #269 writes them. Rules are copied, not moved: a row that targets a `typescript-kanon` file gets a new id under that file's prefix; `nextjs-kanon` keeps its own ids and is not edited (#273 switches it over).

## Changes

### `kanon/typescript-kanon/SKILL.md` (new)

- Frontmatter `name` and `description`: the TypeScript rules shared by `nextjs-kanon` and `node-kanon`; loaded through those skills, or alone with `/typescript-kanon`; not auto-applied in a codebase with established team standards.
- `## Normative language`, copied verbatim from `kanon/laravel-kanon/SKILL.md` lines 25-34.
- `## How to apply while writing`: a table from what you are writing to the reference file (`ts-types.md`, `ts-tests.md`, `ts-design.md`, `ts-tooling.md`).
- `## Who reads it`: `node-kanon` and `nextjs-kanon` read `references/` from the sibling skill folder, `.claude/skills/typescript-kanon/references/` in a project install and `~/.claude/skills/typescript-kanon/references/` in a global one. Wording as `kanon/symfony-kanon/SKILL.md` lines 38-41. It also says the layer sits above `core-kanon`: an id of `core.md` is cited, never restated.
- `## Companions`: `core-kanon` below it, `kanon-pr-audit`.
- No Vite+ or ESLint names anywhere in it.

### `kanon/typescript-kanon/references/index.md` (new)

- Files, families and prefixes: `ts-types.md` `ts-types` `TS`; `ts-tests.md` `ts-tests` `TSTEST`; `ts-design.md` `ts-design` `TSDESIGN`; `ts-tooling.md` `ts-tooling` `TSTOOL`.
- Id scheme `<PREFIX>-<NNN>`, numbered from 001 within each target file, in the order of the source files as the issue lists them (types-and-tests, tooling, design-principles) and then by source number.
- Entry format: the #260 code-span shape, `` - `TS-001` **<title>** <rule text> **MUST**. ``, with `Why`, `Check`, `Source` and `From` sub-bullets in that order. Every entry carries `From: <nextjs-kanon id>`.
- Source policy, copied from `## Source policy` of `kanon/nextjs-kanon/references/index.md`.
- The extraction map: 72 rows. Columns: source id, bucket (a, b or c), scope tag in the catalog today, target (a `typescript-kanon` file, `core.md`, or stays in `nextjs-kanon`), rewording needed (yes or no, one line), target id.
  - The 5 ids already tagged `language-agnostic` and rendered in `kanon/core-kanon/references/core.md` (TYPES-024, TYPES-031, TYPES-037, DESIGN-001, DESIGN-011) target `core.md` and get no new id.
  - DESIGN-012 is tagged `nextjs` today, so it is judged on its merits. Its rule text is general and its fail-loudly half overlaps PHP-056 in `core.md`. Its row says it is a candidate for the `language-agnostic` scope.
  - For a row that targets a `typescript-kanon` file the scope-tag column adds `proposed: typescript` (the value is not yet in `schema.json`).
  - Vite+ and Oxlint dependent text is reworded or stays in `nextjs-kanon`, and the row says which. TYPES-022 and TOOLING-004 are reworded. Every `Check:` that names Oxlint is marked kept (a plain Oxlint rule or option, minus the version number), reworded (a Vite+ plugin or a `vite.config.ts` block is dropped), or the rule stays (TOOLING-005).
  - TYPES-016 row: `node-kanon` uses `verbatimModuleSyntax`, and TYPES-016 keeps it and `exactOptionalPropertyTypes` off. The layer rule keeps only the flags both stacks set and leaves those two to the stack skill. Flagged for the owner's diff read.
  - Bucket assignment is a draft for the owner's review, not a decision.

### Stub files (new, 4)

`kanon/typescript-kanon/references/ts-types.md`, `ts-tests.md`, `ts-design.md`, `ts-tooling.md`. Each has a title, a one-paragraph scope, the severity paragraph (wording copied from the severity paragraph of `kanon/nextjs-kanon/references/tooling.md`) and section headings. No entries and no text matching `[A-Z]+-[0-9]{3}`. No `paths:` frontmatter, since the issue does not ask for it.

### `playbooks/scripts/install.mjs` and `install.test.mjs`

Add `'typescript-kanon'` to `KANON_SKILLS` after `'symfony-kanon'` (`install.mjs:49`) and to the sorted assertion at `install.test.mjs:186`. The fixture list at `install.test.mjs:68` is left alone. `KANON_SNAPSHOT` is unchanged.

### `README.md`

The Kanon table row at line 11, one `typescript-kanon` bullet in the `kanon/` section, and the install-section list (around lines 243-252). Not the Next.js install paragraph (lines 80-84): `nextjs-kanon` does not read this layer until #273.

## Owner decisions (2026-12-17, interactive session)

1. Scope value: `typescript`, added to `kanon/catalog/schema.json` later, by the issue that joins the layer to the catalog. This PR does not touch `schema.json`. The map records it as proposed. (Issue open question 2.)
2. Prose now, catalog later: no new rows in `kanon/catalog/families.json`, no catalog JSON, so the `catalog.test.mjs` counts (34 families, 18 Next.js references) stay. (Issue open question 3.)
3. File and family names `ts-types`, `ts-tests`, `ts-design`, `ts-tooling` confirmed.
4. Doc lists: README table row, bullet and install list only. `.factory/playbook.md:30` and `playbooks/factory.md:28` (both say "eleven Kanon skills", stale against the 12 in `KANON_SKILLS`) are left for a follow-up.

Also decided earlier (2026-12-09, from the issue): copy, not move; prefixes `TS`, `TSTEST`, `TSDESIGN`, `TSTOOL`; code-span entry format.

## Readings of the issue

Facts re-read on origin/main ece1145 (the issue was checked at bbaa186, 34 commits earlier):

- The three source files are catalog-generated: `types-and-tests.json` 40, `tooling.json` 12, `design-principles.json` 20 entries, 72 in all. Their `What is NOT a violation` and `Considered and not proposed` notes are not entries and are not rows.
- 67 of the 72 are scope `nextjs`. 5 are already `language-agnostic` and rendered in `core.md`, so they map to `core-kanon`, not to a new id. The issue's own rule: a rule tagged `language-agnostic` goes to #261.
- Line 83 of `types-and-tests.md`, which the issue points to for TYPES-016, is now `## Source policy` in the Next.js `index.md`. TYPES-016 is read from `kanon/catalog/types-and-tests.json:239`.
- The scope enum in `kanon/catalog/schema.json:54-56` has no `typescript` value. Nothing named `typescript-kanon` exists yet. No other PR or claim holds #268 or #270.
- Nothing derives the Kanon skill list from directory names, so a new folder with no catalog files changes no existing test. The tests that would break only under the catalog-now option, which was not chosen: `kanon/scripts/catalog.test.mjs:830`, `848-849`, `1332`, `1406`.

Bucket definitions used for the draft sort: a, the rule text and `Check:` port as written; b, the idea is general but the rule text or `Check:` names the Next.js stack, Vite+, a project path or a `nextjs-kanon` id, so it needs rewording; c, React, DOM, TanStack Query, Storybook or the `nextjs-template` layout only, so it stays. This is stricter than the issue's sort, which put TYPES-022 and TOOLING-004 in a. The draft totals are a 15, b 33, c 24 (the issue had 46, 12, 14 at bbaa186). The map's totals replace the issue's, and the PR says they differ.

Draft target of each source id, for the owner's review (13 + 7 + 11 + 12 = 43 rows get a new id, 5 go to `core.md`, 24 stay):

- `ts-types.md` (13): TYPES-001, 002, 003, 004, 005, 006, 010, 011, 012, 013, 014, 015, 016.
- `ts-tests.md` (7): TYPES-021, 022, 026, 027, 030, 032, 035.
- `ts-tooling.md` (12): TYPES-036, 039; TOOLING-001, 002, 003, 004, 006, 007, 008, 009, 010, 011. TYPES-036 (CI gates) and TYPES-039 (lint output) are in types-and-tests today but are tooling rules.
- `ts-design.md` (11): DESIGN-003, 004, 006, 007, 008, 009, 010, 012, 013, 015, 019.
- `core.md` (5, no new id): TYPES-024, 031, 037; DESIGN-001, 011.
- Stay in `nextjs-kanon` (24): TYPES-007, 008, 009, 017, 018, 019, 020, 023, 025, 028, 029, 033, 034, 038, 040; TOOLING-005, 012; DESIGN-002, 005, 014, 016, 017, 018, 020.

Judgment calls the PR lists for the owner:

- DESIGN-012 gets a provisional `TSDESIGN` id so the numbering of the rows after it is stable. If the owner re-tags it `language-agnostic`, the id stays reserved and is never reused (the same handling as CF-020 in #88).
- TYPES-006 and TYPES-011 are b because their text names `types/*.enums.ts` and `src/types/`. TYPES-007 stays: its whole content is the feature folder layout of STRUCT-024 and STRUCT-025.
- DESIGN-006 keeps only "convert once at the boundary". The `nextjs-kanon` premise (a first-party typed API, no runtime validation, per its "Considered and not proposed" note) does not hold for a backend that reads request bodies, so the row says #270 decides validation.
- TYPES-022 assumes Vitest and TOOLING-004 assumes pnpm for what is kept (`vi.hoisted`, `allowBuilds`). The rows say #270 confirms the runner and the package manager before #269 writes the entries. The Vite+ clauses (`vite-plus/test`, `vp config`, `.vite-hooks/`) stay in `nextjs-kanon`.
- TYPES-027 is b on the premise that a node project may also ship a guard test. If #270 says it will not, the row moves to stays.
- TOOLING-008 (workflow least privilege) holds in any language. It is mapped to `ts-tooling.md` because it is tagged `nextjs` today; the owner may send it to #261 instead.

## Verification

The acceptance scripts of the issue, run and their output pasted in the PR:

1. A script lists the ids of the three source catalogs and of the map table and prints no difference.
2. A Python check of `kanon/catalog/families.json` and the prefix table of `kanon/nextjs-kanon/references/index.md` against `TS`, `TSTEST`, `TSDESIGN`, `TSTOOL` and the four family names prints nothing, and every prefix matches `^[A-Z]+$`.
3. `grep -rcE '[A-Z]+-[0-9]{3}' kanon/typescript-kanon/references --include='ts-*.md'` prints `:0` for every file.
4. `grep -rniE 'eslint|vite-plus|vp (check|config|staged|test)' kanon/typescript-kanon --include='*.md' | grep -v 'references/index.md'` prints nothing.
5. No em dash under `kanon/typescript-kanon`.
6. `node --test playbooks/scripts/install.test.mjs`.
7. Every check of `.factory/recipe.yml`, from the clean-clone proof (`prove-recipe.py`) at the pushed head, not from the worktree.

## Out of scope

- The rule entries (#269).
- Any edit to `kanon/nextjs-kanon` or `kanon/nextjs-kanon-audit` (#273).
- The language-agnostic layer (#261, merged as `core-kanon`).
- Catalog JSON and the `schema.json` scope value for this layer (a later issue).
- The two factory docs' skill lists.
- The `node-kanon` skeleton (#270, its own PR after this one merges).
