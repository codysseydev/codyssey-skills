# Plan for #53, link the Laravel Best Practices course as sources

Issue codysseydev/codyssey-skills#53. Base origin/main 3f65e43 (includes #52, PR #209). Kind: feature. Approved by the owner on 2026-12-05.

## Goal

Each rule-shaped idea in the 22 lessons of "Laravel Best Practices: Clean Code and Architecture" is either linked as a `sources` entry on the catalog rule it backs, proposed as a `status: candidate` entry, listed as a departure from an active rule, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes without the owner's decision.

## Owner decisions taken before the plan (2026-12-04)

1. Same strict link bar as #52: link only where the lesson states the rule's point or shows a before/after fix for it. A pair the strict re-check marked `contradicts` is not linked.
2. A pair whose lesson sample code breaks the rule in a small way stays unlinked and is listed in the PR with the snippet detail as the reason. No departure is recorded for it.
3. Firm ideas become candidates with the mapper's draft wording. Style heuristics are listed as dropped with their reason. An idea that would narrow, widen or contradict an active entry goes to a new rewording follow-up issue, not to an entry.
4. New departures go to one new follow-up issue (one decision each). Repeats of items #204 already holds get a comment on #204 with the #53 lesson links. A departure that partly repeats #204 item 2 (ORCH-003, pricing rule in its own class) or #207 item 4 (ISO-004, shared Money) is a new item in the new issue, cross-linked to that item.
5. No examples in this PR. A comment on #205 lists the entries whose #53 lessons have a usable bad and good pair (`issue53-examples.tsv`).
6. Candidate rule text is not reworded, with two exceptions: the console-command candidate and the factory-wiring candidate are worded without naming one mechanism, because Laravel 13 offers several (commands: auto-discovery folder, `withCommands()` in `bootstrap/app.php`, `$this->commands()` in a provider; factories: `newFactory()`, static `$factory`, `#[UseFactory]` on the model, `#[UseModel]` on the factory). The owner edits drafts in the PR.
7. The inline mail through an injected Mailer in the dependency-injection lesson is incidental sample code, not a departure. ORCH-028 stays linked to the command-bus lesson.
8. PERF-006 x `query-builder-for-reports-not-eloquent-loops` stays unlinked. Its departure repeats #204 item 14 and goes into the #204 comment. That lesson is listed with 0 links and the reason.
9. The `pluck()` idea goes to the rewording issue as a widening of PERF-005. No entry.
10. The idea that observers are only for side effects is a no-yield point ("weak in lesson").
11. The plan file stays on main after the merge, as for #49 to #52 (no archive commit).
12. At the plan stop (2026-12-05) the owner kept the four borderline strict links (ORCH-048 on `laravel-controllers-and-the-second-caller`, PERS-011 on `laravel-folder-structure-is-not-an-architecture`, AUTH-005 and MD-032 on `laravel-api-design-one-endpoint-doing-four-things`) and kept the `withSum` accessor idea (MD-009) and the stale-rule idea (HTTP-011) as rewording items.
13. ORCH-049 keeps its draft text and takes the keyword MUST, its first bold keyword (catalog check; owner, 2026-12-05).

## Measured on origin/main 3f65e43

- Codyssey MCP, 2026-12-04: the course `laravel-best-practices` is `published` (2026-11-13), `access_level: free`. All 22 lessons sit in 6 chapters with `published: true`. No item is scheduled, so no vault source is read.
- Lesson URL form: `https://codyssey.dev/courses/laravel-best-practices/<lesson-slug>`. The `fetch` tool returns it in the `url` field; checked for the observers and value-objects lessons. No catalog entry links to this course yet.
- The catalog holds 424 entries: 385 active, 39 candidates. Highest IDs: ARCH-016, HTTP-034, MD-038, ORCH-048, PERF-006. Next free IDs: ARCH-017, HTTP-035, MD-039, ORCH-049. The rejected PHP-069 and TEST-017 are never reused.
- `catalog.mjs` never reads `sources`; `generate` skips non-active entries (lines 154 and 178). Links and candidates therefore leave every `references/*.md` and `detect.json` unchanged.
- `kanon/scripts/catalog.test.mjs` pins one family: `orchestration-di` at 48 entries, `assert.equal` at line 781 and the ID list at lines 785 to 804 (the `deepEqual` call spans 783 to 805). Line 709 pins 86 code spans in the orchestration base fixture (active entries only) and line 814 pins 14 families; neither moves. The new IDs touch the `orchestration-di` pin only (ORCH-049). The other five sit in architecture, http-api, models-domain, which are not pinned.
- `compile.mjs` reads only `checks` with `tool: "PHPArkitect"`, so a candidate's check idea uses `tool: "grep"` or `"review"` with `status: "draft"`; PHPArkitect or Deptrac ideas go in the `coverage` text.
- The lesson-by-lesson mapping is in the run notes (`issue53-map-L1..L5.tsv`, `issue53-strict-S1..S3.tsv`, and the consolidated files listed under Acceptance evidence).

## Changes

### `kanon/catalog/*.json`: sources on matched entries

The strict re-check examined 117 pairs (116 from the first pass plus 1 the strict reviewer added): 75 keep, 1 added, 39 drop (lesson mentions the topic only in passing), 2 contradicts (PERF-006 x query-builder-for-reports, ORCH-028 x dependency-injection-vs-facades-and-app; neither is linked). ORCH-028's pair is then treated as incidental (decision 7). Result: **76 new links on 70 entries** (67 active, 3 candidate: PHP-016, PHP-026, PHP-027, with 3 links on them). Families touched (11): models-domain 14 entries, orchestration-di 21, http-api 10, architecture 6, performance 5, php-core 4, integrations 3, testing 3, persistence 2, authorization 1, reliability 1.

`sources` goes where the schema lists it, after `examples` and before `lane_note`, `duplicate_of` and `status`; an entry with `sources` gets the URL appended. The PR lists every linked entry with its lessons (`issue53-links-final.tsv`).

### `kanon/catalog/*.json`: candidate entries

6 candidates, each `status: candidate` with the proposed keyword, family, a `checks` item (`tool` `grep` or `review`, `status: draft`) and the lesson link. Wording is the draft the mapper wrote, except ARCH-017 and MD-039 (decision 6). IDs are the next free number per family, assigned in this order, and are computed again at build time and after any merge of main.

| ID | Proposed rule (draft) | Keyword | Family / scope | Check idea | Lesson |
|---|---|---|---|---|---|
| ARCH-017 | A console command **MUST** live in the slice folder of the capability it triggers and **MUST** be registered by that capability's module, not left in `app/Console/Commands`. | MUST | architecture / laravel | grep command classes under `app/Console/Commands`; review that each command sits in an action folder and is registered by its module | laravel-console-commands-the-second-caller-ships |
| HTTP-035 | A controller **MUST** convert an enum-validated field into its enum case (`$request->enum()`) before it builds the command or query; a handler **MUST NOT** receive a raw wire string for a field that has an enum type. | MUST | http-api / laravel | grep `Rule::enum(` in a Form Request whose controller passes the raw input into a command or query; review string-typed properties where an enum exists | laravel-validation-is-not-enough |
| MD-039 | A model that lives outside `App\Models` **MUST** wire its factory explicitly and the factory **MUST** name its model; the default `App\Models` name guess **MUST NOT** be relied on. | MUST | models-domain / laravel | grep classes with `HasFactory` outside `App\Models` that have no explicit factory wiring; review a test that calls `Model::factory()` for every model | laravel-folder-structure-is-not-an-architecture |
| MD-040 | A pricing, policy or other domain-rule class **MUST NOT** take an Eloquent model as a parameter to read attributes; it **MUST** receive the values or value objects it computes from, and the caller that loaded the model passes them in. | MUST NOT | models-domain / laravel | review; PHPArkitect or Deptrac idea in coverage for rule namespaces; grep model type-hints in their signatures | laravel-queued-mailables-that-carry-eloquent-models |
| MD-041 | A money amount **MUST** carry its currency as an ISO 4217 code wherever it is stored, passed or returned: a currency column beside every minor-unit column, and a `Money` value object holding both, never a bare integer of cents. | MUST | models-domain / laravel | review migrations for `*_cents` or `*_amount` columns with no currency column; grep bare cents parameters outside the Money class | laravel-value-objects-instead-of-primitives |
| ORCH-049 | A command or query **MUST** declare one typed constructor property per input field and the controller **MUST** fill each from the request by name; a command or query **MUST NOT** carry a request-shaped `array` of attributes. | MUST | orchestration-di / laravel | grep `public array` or `array $attributes\|$data\|$payload` in a `*Command` or `*Query` constructor; grep `validated()` or `all()` passed into a command | laravel-mass-assignment-straight-from-the-request |

Overlaps, flagged in the PR table: ORCH-049 overlaps HTTP-015 (handler lists the columns it writes) and ORCH-043 (no Eloquent model in a command or query) and sits next to HTTP-035 (both cover how request input becomes typed command fields). MD-040 sits next to the departure item for ORCH-003 and is settled with it. MD-041 assumes a multi-currency product, extends MD-035 (integer minor units) without changing its text, and touches the shared-Money departure item for ISO-004. HTTP-035 is next to HTTP-012 (dates) and HTTP-013 (`Rule::enum` on sort and filter columns). ARCH-017 sits next to ARCH-005 and ARCH-006 (slice co-location), which do not name console commands. MD-040 says "policy", which can be read as a Laravel Policy class; Policy methods take the model by design (authorization family), so the PR table flags this for the owner's wording.

The full draft text, check idea and open question per row are in `issue53-candidates.tsv`. The seventh first-pass candidate (`pluck()`) is a rewording item, and two more ideas moved to rewording (`withSum` accessors, stale `prohibited` rule), so the first-pass 9 became 6.

### `kanon/scripts/catalog.test.mjs`

The `orchestration-di` pin goes from 48 to 49 entries (line 781) and the ID list (lines 785 to 804) gains ORCH-049 at the position where it is placed in `orchestration-di.json`. Nothing else changes.

## Departures (for the owner, no change in this PR)

Nothing is linked to a rule a lesson departs from. 9 items, all group B; group A (the course calls optional what the Kanon requires): none (`issue53-departures.tsv`, minus its item 10, decision 7).

New items for the follow-up issue (6, one decision each; the number in brackets is the row in `issue53-departures.tsv`):
1. (3) Pricing rule in its own injected class, not a model method (ORCH-003, also MD-037, MD-012). Cross-linked to #204 item 2; narrower, because only shared rules move out. Settled together with candidate MD-040.
2. (4) Staff-only check-in gated by a Gate ability string in a Form Request `authorize()` (AUTH-006, AUTH-004).
3. (5) The import job resolves the guest with `firstOrCreate` and looks up the room before it dispatches the command (ORCH-001, ORCH-048).
4. (6) Money in a shared namespace, and Pricing imports a Reservations value object (ISO-004, ISO-001). Cross-linked to #207 item 4. Settled together with candidate MD-041.
5. (8) The confirmation mail stays on the default queue (ORCH-030).
6. (9) The import job catches `ModelNotFoundException` and `InvalidArgumentException` and only logs (PHP-058, PHP-056; REL-001 allows per-row catches).

Repeats of #204 items (3, for the #204 comment with the #53 lesson links):
- (1) Reservation and payment written in one transaction (MD-007, MD-036): #204 item 13.
- (2) Report query built from the injected connection builder (PERF-006, MD-010): #204 item 14.
- (7) Value objects throw `InvalidArgumentException` (MD-031, MD-029, also MD-032, PHP-030): #204 item 5.

## Unlinked pairs (listed in the PR)

114 pairs stay unlinked (`issue53-unlinked.tsv`): 113 are incidental sample-code style, listed with the snippet detail and no departure, and 1 is the strict `contradicts` pair PERF-006 x query-builder-for-reports, tagged with its repeat of #204 item 14. The ORCH-028 x dependency-injection-vs-facades-and-app pair counts among the 113 (decision 7).

## Points that yield nothing (listed in the PR with the reason)

73 first-pass ideas (`issue53-noyield.tsv`), by reason: framing or overview 20, already covered by an existing entry 15, design heuristic with no code form 12, weak in lesson 8 (includes observers only for side effects), optional tool or tool detail 5, process advice 4, definition or comparison 4, merged into a candidate 4, merged into a rewording item 1.

Lessons with no new link (`issue53-lesson-coverage.tsv`):
- Listed with reason, no link and no candidate (1): `laravel-query-builder-for-reports-not-eloquent-loops` (its only match, PERF-006, is a strict contradiction and a repeat of #204 item 14; the other matches were dropped).
- The other 21 lessons hold at least one link; 6 of them also host a candidate (console-commands, folder-structure, mass-assignment, queued-mailables, validation, value-objects).

## Follow-up issues (filed when the PR opens)

1. New issue: "Kanon: settle where the Laravel Best Practices course departs from active rules" with the 6 new items; codyssey.dev links only, no lesson text.
2. New issue: reword active entries (owner's call on each), 9 items from `issue53-rewording.tsv`: PERF-005 (widen to read-only lookups, add the single-row exception, and name `pluck()` for one column or one column keyed by another), PERF-001 (sort, limit and count in PHP), ORCH-021 (acting user versus any subject id the use case writes), ORCH-008 (static helper classes such as Str and Arr allowed), HTTP-002 (one intent not reachable through two routes), ORCH-020 (name the Eloquent model as a forbidden handler return), ORCH-032, ORCH-039 and ORCH-028 (queued mailables carrying models; owner picks the entry), MD-009 (accessors on `withSum` or `withCount` aliases become model methods; a narrowing), HTTP-011 (delete stale validation rules; a widening).
3. Comment on #204: the three repeats with their #53 lesson links.
4. Comment on #205: widen it to the #53 sources and list the entries whose lessons have a usable bad and good pair (`issue53-examples.tsv`, 39 distinct entry and lesson pairs: 34 active entries and 5 candidates; the candidates with a pair are HTTP-035, MD-039, MD-040, MD-041 and ORCH-049).

## Overlap with other open work

`gh pr list --repo codysseydev/codyssey-skills --state open` shows one PR, #177 (run-now dispatcher), which touches no file under `kanon/`. #48 works in `kanon/kanon-compile/`, which this run does not touch. #54 to #57 run after this one.

## Acceptance evidence

1. Every one of the 22 lessons is linked, hosts a candidate, or is listed with its reason (`issue53-lesson-coverage.tsv`); every departure and every unlinked pair is listed.
2. Every candidate has a source link, a proposed keyword and a family.
3. `git diff origin/main -- kanon/catalog` shows added `sources` lines on existing entries and new `status: candidate` entries only.
4. `node kanon/scripts/catalog.mjs generate` leaves every `references/*.md` and `detect.json` unchanged while the candidates stay `candidate`.
5. Every linked URL uses the form above and matches the MCP `url` for that lesson; the course and all 22 lessons are `published` on the day of the PR.
6. Counts match: 76 links, 70 entries (67 active, 3 candidate), 3 links on PHP-016, PHP-026 and PHP-027, 11 families, 6 new candidates, 9 rewording items, 9 departures (6 new, 3 repeats), 114 unlinked pairs, 73 no-yield ideas, 39 strict drops, 1 lesson with 0 links.

## Gates

Every check in `.factory/recipe.yml` on main at PR time (20 checks after the `kanon-compile-deps` setup step), run in the worktree and then from a clean clone at the pushed head with `factory/factory-onboard/scripts/prove-recipe.py`, including `kanon-catalog-check` (`catalog.mjs check --base origin/main`), `kanon-catalog-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-compile-tests` and `kanon-compile-prove`. The change touches `kanon/catalog/*.json`, so it is tier 3: one independent diff review on the default model. `.factory/playbook.md` adds no checks beyond the recipe and names no reviewer. No Kanon audit: the repo has no PHP. No diagram, event model or board: internal data change.

## Out of scope

- Rule wording or keyword changes to active entries (follow-up issue 2).
- Examples (comment on #205).
- The departures themselves (follow-up issue 1).
- Any change to `kanon/kanon-compile/` (#48).
- Insights and project briefs (#54 to #57).

## Owner decisions on candidates (2026-12-05)

The owner gave these decisions in the Claude session. All 6 candidates are settled and are now `active`.

| ID | Decision | Final keyword |
| --- | --- | --- |
| ARCH-017 | approved as drafted | MUST |
| HTTP-035 | approved as drafted | MUST |
| MD-039 | approved as drafted | MUST |
| MD-040 | edited ("policy" dropped; now "A pricing or other domain-rule class (not a Laravel authorization Policy)") | MUST NOT |
| MD-041 | approved as SHOULD (the bold MUST became SHOULD) | SHOULD |
| ORCH-049 | approved as drafted | MUST |

No coverage sentence misstated its final rule, so none changed. The references, `detect.json` and the base fixtures were regenerated. One pin moved in `kanon/scripts/catalog.test.mjs`: the orchestration-di base fixture code-span count, 86 to 87 (ORCH-049 adds the `array` span).
