# Plan for #50, link the six Ergodnc code reviews as sources

Issue codysseydev/codyssey-skills#50. Base origin/main c4fdff2 (includes #49, PR #146), rebased onto aa83359 before the PR. Branch `claude/friendly-leavitt-48a033`. Kind: feature.

Approved by the owner on 2026-12-04: the recommended option for all four open decisions.

## Goal

Each rule-shaped point in the six Ergodnc code reviews is either linked as a `sources` entry on the catalog rule it backs, proposed as a `status: candidate` entry, listed for the owner where the review departs from an active rule, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes without the owner's decision.

## Measured on origin/main c4fdff2

- Codyssey MCP, 2026-12-04: all six reviews are `published`, `access_level: free`, publish date 2026-10-12. Each URL is the `url` field of the MCP `fetch` response, of the form `https://codyssey.dev/code-reviews/<slug>`:
  - R0 `reviewing-ergodnc-clean-laravel-api` (overview: findings across every controller, the module map)
  - R1 `ergodnc-business-logic-out-of-laravel-controllers` (POST /reservations)
  - R2 `ergodnc-laravel-ownership-checks` (DELETE /reservations/{id})
  - R3 `ergodnc-laravel-form-requests` (POST and PUT /offices)
  - R4 `ergodnc-laravel-domain-exceptions` (DELETE /offices/{id} and its images)
  - R5 `ergodnc-laravel-query-handlers` (GET /offices, /reservations, /host/reservations)
- No Laravel-family entry has `examples` on main; only `php-core.json` (39) and `symfony.json` (118) do. `catalog.mjs` never reads `sources` or `examples`, and skips any entry whose `status` is not `active`, so linking changes no reference file and candidates stay out of the references.
- `catalog.test.mjs:691-708` asserts that `orchestration-di.json` holds exactly 38 entries in a fixed ID order. A new `ORCH-` candidate changes that list.
- Highest IDs today: ARCH-016, AUTH-007, HTTP-029, ISO-014, MD-033, ORCH-038, PERS-011, PHP-047, TEST-016. Candidate IDs take the next free number per family, computed again at build time and after any merge of main.
- The point-by-point mapping is in the run notes (`issue50-review-mapping.tsv` in the shared notes folder). This plan is its summary.

## Changes

### `kanon/catalog/*.json`: sources on matched entries

Default scope (decision 1): every entry a review gives a concrete finding or fix for, Laravel entries only (no php-core parent, no Symfony counterpart, as #49 decided). 84 entries in `architecture`, `authorization`, `http-api`, `isolation`, `models-domain`, `orchestration-di`, `persistence`, `testing` and `integrations`. Headline examples:

| Entry | Reviews |
|---|---|
| ARCH-001, ARCH-005 (type folders, vertical slices) | R0 to R5 |
| AUTH-002, AUTH-003, AUTH-004 (scoped lookup, `findByIdFor...OrFail`, 403 exception) | R2, R3, R4 |
| AUTH-006 (ability middleware with a constant) | R0 to R5 |
| HTTP-008 (capability middleware on writes) | R0 to R4 |
| HTTP-003 (named routes) | R0 to R5 |
| HTTP-004 (no route-model binding) | R0, R2, R3, R4 |
| HTTP-006 (auth on owned data), HTTP-007 (login throttle) | R0, R5 / R0 |
| ISO-001, ISO-005 (no cross-module imports, relations or FKs) | R0 to R5 |
| ISO-003 (the consumer defines the contract) | R0, R1, R3, R4, R5 |
| PERS-004 (no cross-module FK, backfill command) | R0, R1, R5 |
| MD-006, ORCH-003 (rules on the model) | R1 to R5 |
| ORCH-005 (condition plus action on the model) | R2, R3, R4 |
| MD-029, ORCH-024 (self-rendering domain exceptions, no catching in controllers) | R1 to R4 |
| MD-032 (no `ValidationException` for business rules) | R0, R1, R2, R4 |
| MD-017, PERS-003 (int constants become backed string enums) | R0, R1, R2, R3, R5 / R1, R2, R3, R5 |
| ORCH-008 (facades and helpers) | R0 to R5 |
| TEST-003, TEST-007, TEST-013, TEST-014, TEST-015 (names, boundary, cancel and 401 tests) | R0 |
| TEST-002 (no unit tests) | R0, R1 |

`sources` goes where the schema lists it, after `examples` and before `lane_note`, `duplicate_of` and `status`. An entry that already has `sources` (from #49) gets the review URL appended.

### `kanon/catalog/*.json`: candidate entries

Each candidate is a new entry with `status: candidate`, a proposed keyword, the family, a check idea (decision 3) and the review links. Wording below is a draft for the owner; the owner approves, edits or rejects each one in the PR (as the issue says), and only then do approved ones become `active` and the references get regenerated.

| # | Proposed rule (draft) | Keyword | Family | Check idea | Reviews |
|---|---|---|---|---|---|
| C1 | A resource names every key it returns; it never spreads `parent::toArray()` or the model's attributes, with or without `Arr::except()` (how `wifi_password` and `is_admin` reached the API). | MUST | http-api | grep `parent::toArray(` in `*Resource.php` | R1, R2, R3, R5 |
| C2 | A domain exception for a rule the current state breaks (already cancelled, has active reservations) renders 409; 422 stays for invalid input. | SHOULD | models-domain | review `$status` on module exceptions | R1, R2, R4 |
| C3 | Every route id parameter carries a pattern constraint (`whereNumber()`, `whereUlid()`), so a malformed id is a router 404, not a `TypeError`. | MUST | http-api | route file scan for `{...}` without `where*` | R2, R3, R4 |
| C4 | The ownership gate runs before any state check, so a non-owner learns nothing about the resource's state. (Or merge into AUTH-003.) | MUST | authorization | review | R2, R4 |
| C5 | An ownership comparison is strict (`!==`) on integer-cast id columns, never loose `==`. | MUST | authorization | grep `==` next to `user_id` in models and policies | R3, R4 |
| C6 | Numbers with a domain meaning (page size, thresholds, formula factors, lock and retry timings) are named constants, not bare literals. | SHOULD | php-core | review | R1, R4, R5 |
| C7 | Money is stored and computed as integer minor units, rounded explicitly in PHP before the write; a float never reaches a money column. | MUST | models-domain | review | R1 |
| C8 | A handler that writes more than one row of an aggregate wraps the writes in one transaction through the injected `ConnectionInterface` (the Laravel side of the Symfony transaction rule). | MUST | models-domain | review | R3, R4 |
| C9 | A new required column on a populated table lands in three steps: add it nullable, backfill it (a one-off command when the data sits in another module's table), make it required. | SHOULD | persistence | review of migrations | R0, R1, R5 |
| C10 | Every query parameter an endpoint reads has a matching `#[QueryParam]`. | MUST | http-api | compare request rules with attributes | R5 |
| C11 | Queued notifications and queued listeners follow the queued-job rules: queue from the `QueueName` enum (`viaQueue()` on a queued listener, which Laravel 13 reads instead of a `$queue` property), `$tries` and `$backoff` when they reach an external system, ids instead of models. (Or reword ORCH-030, ORCH-031 and ORCH-032 to cover them.) | MUST | orchestration-di | review | R1, R3, R4 |
| C12 | A model method may take a module-owned contract as a parameter when its rule needs another module's answer (`$office->remove($activeReservations)`), so the rule stays on the model and the handler has no branch. | MAY | models-domain | none | R4 |
| C13 | A module may read another module's data at request time through a contract it defines when the value must be current then (price at booking, active reservations before a delete, counts on a listing); the provider implements it on its own models. Departs from ISO-007 and ISO-008, see below. | MAY | isolation | none | R1, R4, R5 |
| C14 | A value copied from another module that the owning module never changes (the host id on a reservation) may be stored at write time with no sync listener. Departs from ISO-008. | MAY | isolation | none | R0, R1, R5 |
| C15 | A partial-update Form Request may use `sometimes` when the handler receives a changes object whose `null` means "not sent". Departs from HTTP-010. | MAY | http-api | none | R3 |

Candidate IDs in the catalog: C1 HTTP-030, C2 MD-034, C3 HTTP-031, C4 AUTH-008, C5 AUTH-009, C6 PHP-048, C7 MD-035, C8 MD-036, C9 PERS-012, C10 HTTP-032, C11 ORCH-039, C12 MD-037, C13 ISO-015, C14 ISO-016, C15 HTTP-033.

### Points where a review departs from an active rule (for the owner, no change)

Not linked as a source of the rule they depart from. The ISO-007 and ISO-008 departures were settled by the owner on 2026-12-04 (see Owner decisions on candidates below); the other departures change no rule text in this PR:

- ISO-007 said cross-module reads go through an injected `ConnectionInterface`; R4 and R5 chose a consumer-defined contract instead and say why. ISO-008 said runtime data from another module is materialized and kept in sync by a listener; R1 reads the price at booking time, R5 does not materialize the active count. R5 also notes that a listener cannot name another module's event class without importing it, which ISO-001 forbids. C13 and C14 carry these.
- HTTP-001 requires the `api` prefix on module routes; every rebuild drops it on purpose to keep ergodnc's root-path URLs (R0 says so).
- HTTP-010 forbids `sometimes` on a field the handler reads; R3's `ReviseOfficeRequest` uses it for partial updates. C15 carries this.
- HTTP-012 requires `date_format:Y-m-d`; R5's host and guest listing requests keep the original `date` rule on `from_date` and `to_date`.
- ORCH-030 says set the queue in the constructor; R4 sets it in `viaQueue()` on a queued listener. C11 carries this.

### Points that yield nothing (listed in the PR with the reason)

- R3: the `bool` validation rule that does not exist in Laravel 8 (a bug, covered by TEST-009 in spirit).
- R3: `featured_image_id` on create always fails (a bug).
- R5: `count(request('tags'))` on a string throws a `TypeError` (a bug; the fix is ORCH-025 validation, already linked).
- R5: `request('lat') && request('lng')` is false for `"0"` (a bug that illustrates ORCH-016's own exception; not linked).
- R0, R1, R3: scaffold text left in notifications and a console command (not a code rule).
- R0: what ergodnc gets right that no rule asks for (`Cache::lock` against double booking).

### `kanon/scripts/catalog.test.mjs`

Only if an `orchestration-di` candidate is added (C11 as a new entry): the ID list at lines 694-702 gains the new ID and the count goes from 38 to 39. Nothing else changes.

### `kanon/catalog` examples

Default (decision 2): none in this PR. PR #189 (`kanon-compile`) proves each PHPArkitect check against the entry's `examples` and cross-checks every laravel-stack good example that declares a namespace, so examples added here would change #189's results. A follow-up adds bad and good examples, written fresh (no ergodnc or review code), after #189 merges, with its `kanon-compile-prove` gate as the check.

## Overlap with other open work

- PR #189 (#47) edits `architecture.json`, `filament.json`, `integrations.json`, `models-domain.json`, `persistence.json`, `php-core.json`, `symfony.json` and `testing.json` (`checks` status and `examples`), and `.factory/recipe.yml` (a `kanon-compile-deps` setup step, `kanon-compile-tests` and `kanon-compile-prove` gates). This PR adds `sources` arrays and candidate entries in six of those files. A conflict is a local merge. The gates are whatever `.factory/recipe.yml` holds on main at PR time.
- #137 is closed (PR #147, in the base). No other open PR touches `kanon/catalog`.

## Acceptance evidence

1. Every review is linked from at least one entry, and the PR lists every point that is not linked with its reason (departure or nothing).
2. Every candidate has a source link, a proposed keyword and a family.
3. `git diff origin/main -- kanon/catalog` on entries active before the owner's decisions shows only added `sources` lines, plus the ISO-007 and ISO-008 rewording.
4. `node kanon/scripts/catalog.mjs generate` leaves every `references/*.md` unchanged while candidates are `candidate`. After the owner activated the 15 candidates the references change by exactly those entries and the two reworded rules.
5. Every linked URL equals the MCP `fetch` `url` for that review, and its status is `published` on the day of the PR.

## Gates

Every check in `.factory/recipe.yml` on main at PR time, from a clean clone at the pushed head (`prove-recipe.py`). No Kanon audit: the repo has no PHP. Diagrams: no trigger fired. Event model and boards: none, internal data change.

## Out of scope

- Rule wording or keyword changes to active entries, unless the owner decides one on a candidate (the owner did so for ISO-007 and ISO-008).
- Examples (follow-up after #189).
- Course lessons, insights and project briefs: #51 to #57.

## Open decisions

1. Link scope. Recommended: every entry a review gives a concrete finding or fix for (84). Alternative: only each review's headline rules (about 25).
2. Examples. Recommended: none here, a follow-up after #189 merges. Alternatives: add now on entries with no PHPArkitect check; add now everywhere.
3. Where a candidate's check idea goes. Recommended: a `checks` item with `status: draft` and a non-PHPArkitect tool (`grep` or `review`), so #189's compile does not try to prove it. Alternative: `lane_note`.
4. Departures. Recommended: list them in the PR, link nothing to the rule departed from, and carry only C11, C13, C14 and C15 as candidates. Alternative: make every departure a candidate rewording of the active rule.

## Owner decisions on candidates (2026-12-04)

All 15 candidates are approved as drafted, with the keyword shown, and are now `status: active`:

| ID | Decision |
|---|---|
| HTTP-030 | approved as MUST, active |
| HTTP-031 | approved as MUST, active |
| HTTP-032 | approved as MUST, active |
| HTTP-033 | approved as MAY, active |
| MD-034 | approved as SHOULD, active |
| MD-035 | approved as MUST, active |
| MD-036 | approved as MUST, active |
| MD-037 | approved as MAY, active |
| AUTH-008 | approved as MUST, active |
| AUTH-009 | approved as MUST, active |
| PHP-048 | approved as SHOULD, active |
| PERS-012 | approved as SHOULD, active |
| ORCH-039 | approved as MUST, active |
| ISO-015 | approved as MAY, active |
| ISO-016 | approved as MAY, active |

ISO-007 and ISO-008 were reworded in this PR to name ISO-015 and ISO-016 as their exceptions. Only the `rule` text changed; `detect` and every other field stayed.

- ISO-007: "Cross-module data access **MUST** be read-only: through a contract the reading module defines (ISO-015) or an injected `ConnectionInterface` with id-based queries. A module **MUST NOT** insert, update, or delete rows in another module's tables."
- ISO-008: "Data another module owns but this module needs at runtime **MUST** be materialized: stored on this module's own table and kept in sync by an event listener, not fetched cross-module per request. Two exceptions: a value that must be current at that moment is read through a contract (ISO-015), and a value the owning module never changes is stored at write time with no listener (ISO-016)."
