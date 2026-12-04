# Plan for #52, link the Foundations and Architectures courses as sources

Issue codysseydev/codyssey-skills#52. Base origin/main 97c4b97 (includes #51, PR #206). Kind: feature. Approved by the owner on 2026-12-04.

## Goal

Each rule-shaped idea in the 32 lessons of "Building Maintainable PHP Applications: Foundations" (17 lessons) and "Building Maintainable PHP Applications: Architectures" (15 lessons) is either linked as a `sources` entry on the catalog rule it backs, proposed as a `status: candidate` entry, listed as a departure from an active rule, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes without the owner's decision.

## Owner decisions taken before the plan (2026-12-04)

1. Link bar is strict: link only where the lesson states the rule's point or shows a before/after fix for it. A pair the strict re-check marked `contradicts` is not linked.
2. A pair whose lesson sample code breaks the rule in a small way stays unlinked and is listed in the PR with the snippet detail as the reason. No departure is recorded for it.
3. Candidates: the firm ones plus the module-line and legacy-migration ideas become `status: candidate` entries (16). Style heuristics are listed as dropped with their reason (13). Ideas that would narrow or contradict an active rule go to a follow-up rewording issue, not to entries (4). The four legacy-migration rules keep an existing scope and carry the condition "In a codebase being migrated" in the rule text.
4. Departures: a new follow-up issue for the new ones (one decision each), and a comment on #204 adding the #52 lesson links for items it already holds. The list is the first-pass departures plus the strict `contradicts` pairs that are design advice.
5. Examples: none in this PR. A comment on #205 widens it to the #52 sources and lists the entries whose lessons have a usable bad and good pair.
6. Rule text of a candidate is not reworded except to apply the legacy condition. The owner edits drafts in the PR.
7. The PR, the new issue and the two comments are opened after the branch is pushed; the PR is where the owner edits the candidate drafts.

## Measured on origin/main 97c4b97

- Codyssey MCP, 2026-12-04: both courses are `published`, `access_level: free`. All 17 Foundations lessons and all 15 Architectures lessons sit in chapters with `published: true`. No item is scheduled, so no vault source is read.
- Lesson URL form: `https://codyssey.dev/courses/<course-slug>/<lesson-slug>`. The `fetch` tool returns it in the `url` field; `search` and `get_course_lesson` return no `url`. Checked for `layers-before-architectures`, `action-domain-responder` (Architectures) and `planning-before-you-code`, `recording-the-why` (Foundations): each returned the form above with the same slug. Five links to `framework-coupling-vs-framework-decoupling` already exist (PHP-031, PHP-032, PHP-033, PHP-036, SYM-070) and are not added twice.
- The catalog holds 410 entries: 371 active, 39 candidates (PHP-009 to PHP-047 from #137; PHP-048 to PHP-066 from #51 are active). Highest IDs: ARCH-016, AUTH-009, FIL-015, HTTP-034, INT-015, ISO-016, MD-037, ORCH-046, PERF-006, PERS-012, PHP-066, REL-001, SYM-123, TEST-016.
- `catalog.mjs` never reads `sources`; `generate` skips non-active entries (lines 154 and 178); `check --base` fails only when an ID present at the merge base is gone. Links and candidates therefore leave every `references/*.md` and `detect.json` unchanged.
- `kanon/scripts/catalog.test.mjs` pins one family: `orchestration-di` at 46 entries in a fixed ID order (lines 781-806). Line 709 pins 86 code spans in the orchestration base fixture (active entries only, unaffected by candidates); line 812 pins 14 families (unaffected). No other family has a count or ID list. The new IDs touch the `orchestration-di` pin only (ORCH-047, ORCH-048). The 14 other new IDs sit in php-core, testing, isolation, integrations and models-domain, which are not pinned.
- `compile.mjs:65` reads only `checks` with `tool: "PHPArkitect"`. A candidate's check idea therefore uses `tool: "grep"` or `"review"` with `status: "draft"`; PHPArkitect or Deptrac ideas go in the `coverage` text (as #51).
- The lesson-by-lesson mapping is in the run notes (`issue52-map-F1..A4.tsv`, `issue52-strict-*.tsv`, and the consolidated files listed under Acceptance evidence).

## Changes

### `kanon/catalog/*.json`: sources on matched entries

The strict re-check examined 461 pairs from the first pass (460 proposed links plus one pair the strict reviewer added): 114 keep, 1 added, 305 drop (lesson mentions the topic only in passing), 41 contradicts. Result: **115 new links on 64 entries** (50 active, 14 candidate entries). 30 of the links sit on the php-core candidates PHP-009 to PHP-047. The first pass proposed 460 links; the strict bar removed 345 of them. Families touched: php-core 16 entries, orchestration-di 14, isolation 8, architecture 7, symfony 7, models-domain 5, integrations 4, http-api 1, persistence 1, testing 1.

`sources` goes where the schema lists it, after `examples` and before `lane_note`, `duplicate_of` and `status`; an entry with `sources` gets the URL appended. The PR lists every linked entry with its lessons (`issue52-links-strict.tsv`).

### `kanon/catalog/*.json`: candidate entries

16 candidates, each `status: candidate` with the proposed keyword, family, a `checks` item (`tool` `grep` or `review`, `status: draft`) and the lesson links. Wording is the draft the mappers wrote; only the four legacy rules carry the added condition. IDs are the next free number per family (PHP 67, ORCH 47, TEST 17, ISO 17, INT 16, MD 38), assigned in the owner's order within each family, and are computed again at build time and after any merge of main.

| ID | Proposed rule (draft) | Keyword | Family / scope | Check idea | Lessons |
|---|---|---|---|---|---|
| PHP-067 | A template **MUST NOT** restate a business rule; it asks the domain object or shows a value the handler or read model decided. | MUST NOT | php-core / php-core | review (grep templates for comparisons on domain columns and dates) | model-view-controller-the-baseline-we-all-know |
| PHP-068 | Business code **MUST NOT** branch on a specific row id or other environment-specific literal; per-customer behaviour comes from a stored attribute, capability or setting. | MUST NOT | php-core / php-core | grep id comparisons against literals; review | recording-the-why |
| ORCH-047 | A controller **MUST** only turn the validated request into a command, dispatch it and build the response; it **MUST NOT** hold business rules or construct or call domain entities or models. | MUST NOT | orchestration-di / laravel | import scan of controller namespace; review | layers-before-architectures |
| PHP-069 | Domain and application code **MUST NOT** import infrastructure, adapter or presentation namespaces; they depend on interfaces they own. | MUST NOT | php-core / php-core | PHPArkitect or Deptrac idea in coverage; review of `use` lines | layers-before-architectures |
| TEST-017 | Every port with a test fake **MUST** have one abstract contract test run against both the fake and the real adapter. | MUST | testing / php-core | review; PHPArkitect idea for InMemory* classes | testing-across-the-boundary |
| ISO-017 | A dispatched event **MUST NOT** be used to obtain a result from another module; the module asks through an interface it defines. | MUST NOT | isolation / laravel | review; grep dispatch results assigned to a variable | modular-monolith-module-boundaries |
| ISO-018 | A test in a module's `Tests/` folder **MUST NOT** import another module's classes; a two-module test lives in root `tests/Feature/`. | MUST NOT | isolation / laravel | Deptrac or PHPArkitect including module Tests namespaces | modular-monolith-module-boundaries |
| INT-016 | The interface fronting an integration **MUST** be named for the domain role; the vendor name appears only on the adapter class. | MUST | integrations / laravel | grep interfaces for vendor names | naming-things-by-intent |
| PHP-070 | Validation that needs stored state **MUST NOT** run in the request layer; it runs in the handler or entity every entry point calls (`unique` and `exists` field rules excepted). | MUST NOT | php-core / php-core | review of Form Requests that query beyond `exists` and `unique` | the-request-lifecycle-through-the-layers |
| ORCH-048 | A controller, console command or queued job **MUST NOT** duplicate use-case logic or call another entry point; shared work lives in a handler. | MUST NOT | orchestration-di / laravel | review | the-request-lifecycle-through-the-layers |
| MD-038 | A controller, console command or job **MUST NOT** open a transaction around a handler call; the handler opens its own through `ConnectionInterface`. | MUST NOT | models-domain / laravel | grep `DB::transaction`, `beginTransaction` in those classes | the-request-lifecycle-through-the-layers |
| PHP-071 | In a codebase being migrated, legacy code without tests **MUST** get characterization tests before it is moved; they stay green through the move. | MUST | php-core / language-agnostic | review | capstone-legacy-laravel-app-to-modular-monolith, migrating-a-legacy-php-app-step-by-step, reading-a-codebase-you-didnt-write, the-strangler-fig-pattern |
| PHP-072 | In a codebase being migrated, a new capability **MUST** be a new slice in the target shape, not added to legacy services, fat controllers or a god model. | MUST | php-core / language-agnostic | review; grep baseline on legacy namespaces | capstone-legacy-laravel-app-to-modular-monolith, migrating-a-legacy-php-app-step-by-step |
| PHP-073 | Module isolation **MUST** be enforced by an automated architecture check that runs in CI; each exception is listed in the rule. | MUST | php-core / language-agnostic | review; Deptrac or PHPArkitect config in coverage | six lessons (hexagonal, vertical-slice, modular-monolith, where-framework, migrating, capstone) |
| PHP-074 | In a codebase being migrated, replacing a legacy route with a new slice **MUST** sit behind a flag defaulting to legacy, with one deciding class. | MUST | php-core / language-agnostic | review; grep routes and flag checks | capstone-legacy-laravel-app-to-modular-monolith, the-strangler-fig-pattern |
| PHP-075 | In a codebase being migrated, once the new slice carries all traffic and is stable, the legacy path, its flag and dead callers **MUST** be deleted. | MUST | php-core / language-agnostic | review; unused-code rule | capstone-legacy-laravel-app-to-modular-monolith, the-strangler-fig-pattern |

The PR candidate table flags two overlaps: TEST-017 with PHP-047 and PHP-069 with PHP-036.

The full rule text, the origin number in the first-pass file and the open question per row are in `issue52-candidates-final.tsv`. 13 candidates are dropped (1, 2, 3, 4, 5, 7, 10, 13, 21, 23, 24, 26, 27, with reasons in `issue52-dropped-candidates.tsv`); four are rewording items (see Follow-up issues).

### `kanon/scripts/catalog.test.mjs`

The `orchestration-di` pin at lines 781-806 goes from 46 to 48 entries and the ID list gains ORCH-047 and ORCH-048 at the positions where they are placed in the file. Nothing else changes.

## Departures (for the owner, no change in this PR)

Nothing is linked to a rule a lesson departs from. 19 items: 3 in group A, 16 in group B (`issue52-departures-final.tsv`).

Group A (the course calls optional what the Kanon requires; canon-first by design, listed only):
- A1 (D1): first version of a small or throwaway feature goes straight in the controller (ARCH-005, ARCH-016, ORCH-001, ORCH-008, ORCH-018, ORCH-025).
- A2 (D2): slice style is a per-module choice, a thin page may call a repository, a CRUD-like app may use horizontal layers (ARCH-001, ARCH-005, ARCH-006, ARCH-016, MD-010, ORCH-001, SYM-010).
- A3 (D3): a get-by-id wrapper over a list slice is probably not its own slice (ARCH-005, ARCH-016).

Group B, new items for the follow-up issue (11, one decision each):
1. D4, layer folders and a flat application service inside a module, and a Form Request outside the slice folder in a migration tree (ARCH-005, ARCH-006, ARCH-016, ORCH-019, SYM-011).
2. D5, slice tests in a module-level `Tests/` folder (ARCH-005; depends on how the entry reads "slice ships tests").
3. D10, assert a business rule once at the lowest layer (TEST-007, TEST-013).
4. D11, a shared rule moves up one level when two modules want it (ISO-001, ISO-004).
5. D12, the strangler switch class injects the container (ORCH-040, PHP-001).
6. D13, the switch holds two controllers and calls one (ORCH-022).
7. D14, one listed import exception for an event across modules (ISO-001; same text as rewording item 32).
8. D15, facades at the edges and Illuminate imports in listeners (ORCH-008).
9. D17, provider imports the consumer contract and its value objects (ISO-004, SYM-102, ISO-001).
10. D18, fetch the other module's data at query time (ISO-008; ISO-015 already allows a request-time read where the value must be current).
11. D19, a technical event name called acceptable (MD-021; borderline, one sentence of advice).

Group B, repeats of #204 items (5, for the #204 comment with the #52 lesson links): D6 plain domain object behind a repository port (#204 item 2; 11 lessons, also ORCH-001 and ORCH-002 where the handler decides eligibility), D7 own Clock and DomainEvents ports (items 6 and 7), D8 central exception mapping in `bootstrap/app.php` (item 3), D9 handlers return a value (item 1), D16 hand-written dispatcher spy (item 7).

## Unlinked pairs (listed in the PR)

66 pairs stay unlinked (`issue52-unlinked-strict.tsv`): 48 are departures (25 from the first pass, 23 strict `contradicts` that are design advice, each tagged with its departure item) and 18 are incidental sample-code style, listed with the snippet detail and no departure. The 18: a hand-built JSON array (HTTP-020), `handle()` injection in a console command (ORCH-009), `guest_id` taken from the body (ORCH-021, two lessons), an empty constructor body (ORCH-014), a ten-module exhibit class (ARCH-011), ad hoc `CarbonImmutable::now()` (PHP-041), a bare literal (PHP-048, two lessons), `config()` inside a class (INT-013, PHP-001), test names without `it_` (PHP-043 and TEST-003, two lessons each), a characterization test outside the Unit suite (TEST-002), a unit test on the Laravel `TestCase` (TEST-002), and sample classes importing across modules (ISO-001, premature-abstraction).

## Points that yield nothing (listed in the PR with the reason)

212 first-pass ideas (`issue52-noyield-final.tsv`), by reason: process advice 45, framing or overview 44, design heuristic with no code form 39, incidental sample-code style 25, definition or comparison 20, optional tool or tool detail 13, weak in lesson 9, merged into a candidate 7, merged into a dropped candidate 6, already covered by an existing entry 2 (MD-031, MD-034; ORCH-033, ORCH-036, ORCH-027, HTTP-007, MD-036), merged into a rewording item 1, merged into a departure 1.

Lessons with no new link (`issue52-lesson-coverage.tsv`): 
- Hosts a candidate: `reading-a-codebase-you-didnt-write` (PHP-071).
- Listed with reason, no link and no candidate (7): `introduction-when-architecture-earns-its-place` (framing, costs, signals), `it-all-depends-on-the-context-you-are-in` (context heuristics; ARCH-011 pair incidental), `the-cost-of-change-curve` (every pair a passing mention), `technical-debt-and-the-boy-scout-rule` (definitions and process), `strategic-vs-tactical-programming` (pairs are departure D6 or incidental), `premature-abstraction` and `under-engineering-vs-over-engineering` (their only rule-shaped ideas were dropped candidates 3, 4 and 21; the pairs left are incidental or departure D1).
- `framework-coupling-vs-framework-decoupling` keeps its five existing links and gains two.

## Follow-up issues (filed when the PR opens)

1. New issue: "Kanon: settle where the Foundations and Architectures courses depart from active rules" with the 11 new group B items; codyssey.dev links only, no lesson text. Group A is not in it.
2. New issue: reword active entries (owner's call on each): PHP-052 against Carbon in the domain (item 22), PHP-036 widened to framework glue (item 31, overlaps PHP-069), ISO-001 event and interface exceptions as SYM-101 has (item 32), MD-022 events carry only ids and scalars across modules (item 33).
3. Comment on #204: the five repeats with their #52 lesson links.
4. Comment on #205: widen it to the #52 sources and list the entries whose lessons have a usable bad and good pair (all 16 candidates have one in the mapper notes; the active entries come from `issue52-links-strict.tsv` at PR time).

## Overlap with other open work

`gh pr list --repo codysseydev/codyssey-skills --state open` shows one PR, #177 (run-now dispatcher), which touches no file under `kanon/`. #48 works in `kanon/kanon-compile/`, which this run does not touch. #53 to #57 run after this one.

## Acceptance evidence

1. Every one of the 32 lessons is linked, hosts a candidate, or is listed with its reason (`issue52-lesson-coverage.tsv`); every departure and every unlinked pair is listed.
2. Every candidate has a source link, a proposed keyword and a family.
3. `git diff origin/main -- kanon/catalog` shows added `sources` lines on existing entries and new `status: candidate` entries only.
4. `node kanon/scripts/catalog.mjs generate` leaves every `references/*.md` and `detect.json` unchanged while the candidates stay `candidate`.
5. Every linked URL uses the form above and matches the MCP `url` for that lesson; both courses and all 32 lessons are `published` on the day of the PR.
6. Counts match: 115 links, 64 entries, 30 links on candidates PHP-009 to PHP-047, 16 new candidates, 13 dropped, 4 rewording items, 66 unlinked pairs.

## Gates

Every check in `.factory/recipe.yml` on main at PR time, run in the worktree and then from a clean clone at the pushed head with `factory/factory-onboard/scripts/prove-recipe.py`: the playbooks script tests, `bootstrap-tests`, `event-model-tests`, `factory-onboard-tests`, `standards-discovery-tests`, `kanon-catalog-check` (`catalog.mjs check --base origin/main`), `kanon-catalog-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-compile-tests` and `kanon-compile-prove`. No Kanon audit: the repo has no PHP. No diagram, event model or board: internal data change.

## Out of scope

- Rule wording or keyword changes to active entries (follow-up issue 2).
- Examples (comment on #205).
- The departures themselves (follow-up issue 1).
- Any change to `kanon/kanon-compile/` (#48).
- The Laravel Best Practices course, insights and project briefs (#53 to #57).

## Owner decisions on candidates (2026-12-04)

The owner gave these decisions in the Claude session. All 16 candidates are settled: 14 are now `active`, 2 are rejected and removed. Rejected IDs are not reused.

| ID | Decision | Final keyword |
| --- | --- | --- |
| PHP-067 | approved as drafted | MUST NOT |
| PHP-068 | edited (row id only, no "other environment-specific literal") | MUST NOT |
| ORCH-047 | edited (command or query; no "to a handler") | MUST |
| PHP-069 | rejected | removed |
| TEST-017 | rejected | removed |
| ISO-017 | approved as drafted | MUST NOT |
| ISO-018 | approved as drafted | MUST NOT |
| INT-016 | edited (interface a handler depends on; vendor names stay on classes behind it) | MUST |
| PHP-070 | edited (beyond a field's own `unique` or `exists` rule) | MUST NOT |
| ORCH-048 | edited (dispatches the same command or query the controller uses) | MUST NOT |
| MD-038 | edited (transaction opened inside the handler, where MD-036 requires one) | MUST NOT |
| PHP-071 | approved as SHOULD (each bold MUST became SHOULD) | SHOULD |
| PHP-072 | approved as drafted | MUST |
| PHP-073 | edited (tied to ISO-001 and ISO-002, PHPArkitect or Deptrac) | MUST |
| PHP-074 | approved as SHOULD (each bold MUST became SHOULD) | SHOULD |
| PHP-075 | approved as drafted | MUST |

PHP-069 folded into #208; TEST-017's lesson linked on PHP-047 (`testing-across-the-boundary` appended to its `sources`).

The coverage sentences of PHP-070, ORCH-047 and ORCH-048 were aligned to the new rule text. The references, `detect.json` and the base fixtures were regenerated.
