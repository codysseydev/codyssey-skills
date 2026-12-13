# Plan for #55, link the first 15 project briefs and add the domain-correctness family

Issue codysseydev/codyssey-skills#55. Base origin/main 1d6408b (includes #54, PR #349, and the fixes up to #352). Kind: feature.

Approved by the owner on 2026-12-13.

Estimate: ~1650 changed lines, tests included. The split check is waived by owner decision 14: one PR, because the links, the candidates and the family registration share one catalog change and one set of gates. The figure is explained under Verification.

## Goal

Each rule-shaped idea in the first 15 published Codyssey project briefs is either linked as a `sources` entry on the catalog rule it backs, proposed as a `status: candidate` entry in a new `domain-correctness` family, listed as a departure from an active rule, listed as a rewording item, deferred to one follow-up issue, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes without the owner's decision.

## Owner decisions (2026-12-13)

Decisions 1 to 12 were taken before the mapping, decisions 13 to 18 after it.

1. Batch: the first 15 briefs in publish order (five whole themes: Video courses, Coaching, Retail stock, Event ticketing, Restaurants), not 14, because 14 splits the Restaurants theme. #56 takes briefs 16 to 30, #57 takes briefs 31 to 42 (the four scheduled themes).
2. Candidate bar: the #54 bar. Firm and borderline ideas become `status: candidate` entries. Style heuristics and project-specific ideas (one brief's business rule, for example a 24-hour cancellation window) are dropped with their reason. An idea that would narrow, widen or contradict an active entry goes to a rewording follow-up.
3. Link bar: the strict bar. Every brief-to-rule pair is re-read; link only where the brief states the rule's point or shows a before-and-after fix. Passing mentions and contradicting pairs are not linked. A small sample-code break stays unlinked and is listed with the detail, no departure.
4. Plan archive: in the PR, as #54. The last commit before the gates is `chore(factory): archive the #55 plan`.
5. Family home: php-kanon, reference `kanon/php-kanon/references/domain-correctness.md`, entries scoped `php-core` or `language-agnostic`.
6. Family name and prefix: `domain-correctness`, `DC`.
7. Candidate-only stage: the findings union test compares against families that have an active entry. The full wiring (audit family lists, `family-routes.json`, kanon-compile STACKS, standards-discovery lists and pins, SKILL and fan-out tables) goes in the decisions commit once entries turn active.
8. Overlaps: link only, gaps only. Brief ideas that match an existing rule (MD-035, MD-041, PHP-041, PHP-059, HTTP-028 and others) become `sources` links on it. The new family holds only uncovered ideas. No `lane_note`, no `duplicate_of`.
9. Link form: `<Title> <URL>`, as #54, with the URL from the Codyssey MCP.
10. Follow-ups: new departures in one new issue, new rewording ideas in one new rewording issue. A repeat of an open #350 or #351 item becomes a comment there. A repeat of a closed issue's settled item is checked against that decision and listed in the PR, not reopened.
11. Label: add `needs-pr-read` at PR open; the owner removes it.
12. Boundary comments are posted on #55, #56 and #57.
13. Scope: every domain-correctness entry takes `scope: php-core`, so it renders into `kanon/php-kanon/references/domain-correctness.md` and the approved wiring works. Lifting rules to `language-agnostic` later is a separate decision.
14. One PR, split check waived (as #51). The plan states the estimate and the waiver.
15. Candidates: merge near-duplicates, trim each draft to what its kept briefs state, keep all in-topic ideas (single-brief ones included). Brief disagreements go in each row's open question for the owner to settle in the PR.
16. The out-of-topic ideas (test design, security and privacy, API and persistence) are listed in the PR as out of scope and filed as one follow-up issue that decides their families and scope, with the brief links.
17. Weak links: every PHP-059 link is dropped (a lock or a conditional update fixes the same failure, so the brief does not teach the unique index). The other weak links stay and are flagged in the PR's linked-entries table.
18. Symfony twins: link both the Laravel entry and its Symfony twin where a stack-neutral brief states the shared point.

## Owner decisions at plan approval (2026-12-13)

19. F11 is added to the new rewording issue as an MD-035 item, narrowed to the point the Ticketing platform states: a provider's percentage fee is computed once on the whole payment, not per ticket.
20. F05 (ORCH-027 ledger lines, Booking studio) is removed: a credit ledger is state, not audit history, so ORCH-027 does not apply, and the MD-007 half is settled by #204. The PR lists it as checked, not a departure.
21. The six candidates backed by one theme take SHOULD now: DC-004, DC-014, DC-026, DC-028 and DC-030 become SHOULD, DC-041 becomes SHOULD NOT. Every bold keyword inside those six rules changes to match (the first bold keyword must equal `keyword`).

## Measured on origin/main 1d6408b

- Codyssey MCP, 2026-12-13: all 15 briefs are `published` and `access_level: free`. Publish dates: 2026-10-29 (briefs 1 to 12, four themes) and 2026-11-05 (briefs 13 to 15, Restaurants). The URL form is `https://codyssey.dev/projects/<slug>`, taken from the `url` field of the MCP fetch. No catalog entry links a `/projects/` URL today (0 of 762 entries), so the form is new. The link string is `<Title> <URL>` with the title as the MCP returns it, for example `Build a Course Shop for a Small Studio https://codyssey.dev/projects/build-a-course-shop-for-a-small-studio`, matching the insight links of #54.
- Catalog: 762 rule entries, 722 active, 39 candidate, 1 deprecated. 43 new candidates make 805. `kanon/catalog/families.json` has 33 rows (32 catalog rows and the `core` view row); the new family makes 34.
- Render facts in `kanon/scripts/catalog.mjs`: `renderDetect` skips non-active entries at line 175 (`if (entry.status !== 'active') continue;`); the reference body skips them at line 257 (`isRule(entry) && (entry.status !== 'active' || viewed.has(entry.scope))`); the scope view at line 278 writes only active entries of the viewed scope, and the `language-agnostic` view renders into `core.md`. That is why decision 13 sets `php-core`: a `language-agnostic` entry would leave its family file and appear only in `core.md`. `sources` are read in one place, `noteLines` (line 198), called from `itemLines` (line 216) only when a family sets `render_notes`; `domain-correctness` does not, so links and sources on its entries never reach a reference.
- Next IDs: the `DC` prefix is unused (used prefixes: ORCH, HTTP, AUTH, MD, TEST, PERF, SYM, INT, ARCH, FIL, ISO, PERS, PHP, REL, TOOLING, STRUCT, DATA, TYPES, UI, DESIGN, ACCESS, AXIOS, CMDK, HEROICONS, MUTATION, PLAUSIBLE, RADIX, SENTRY, SYNTAX, TURNSTILE, UNTRUSTED, CF), so IDs start at DC-001. The rejected IDs TEST-017, PHP-069 and PHP-076 stay unused (highest today: TEST-018, PHP-078). The catalog holds no `DC-` ID.
- Test pins in `kanon/scripts/catalog.test.mjs`: `families.length` 33 at line 831 moves to 34; `orchestration-di` 49 entries at line 797 and the 93 code spans of its base fixture at line 724 do not move (no candidate lands in that family; the span count of the earlier #54 plan, 87, is out of date). The naming test at lines 847 to 860 requires every family to be named as `` `<family>.md` `` in a Kanon SKILL.md and its reference to exist. In `kanon/kanon-pr-audit/scripts/findings.test.mjs` the union test (line 212) pins `FRAMEWORK_FAMILIES.laravel.length` 14 (line 214), the php list (215), `nextjs` 19 (216) and the union against `families.json` (218); the laravel length and the php list stay unchanged in the build commit.
- Recipe: `.factory/recipe.yml` at 1d6408b has 22 checks after the `kanon-compile-deps` setup step (the #54 plan counted 21; `kanon-explain-tests` is new).
- Experiment, run on a scratch copy of the tree and discarded: with the new family file, the families row, the SKILL.md mention, the fixture and the pin at 34, `catalog.mjs generate` and `check` pass (33 family files, 805 entries), `catalog.test.mjs` passes, `findings.test.mjs` passes with the union change below, `hotspots.test.mjs`, `compile.test.mjs` and the 435 `standards-discovery` tests pass unchanged. `generate` rewrites no other reference and leaves `detect.json` byte for byte unchanged.

## Briefs in scope

The first 15 briefs in the catalog's publish order (the MCP `publish_date`). Within one release date the catalog gives no tie order, so the list is by theme, advanced, intermediate, beginner. The short name is used in the tables below.

| # | Theme | Level | Title | Published | Short name | URL |
|---|---|---|---|---|---|---|
| 1 | Video courses | advanced | Build a Video Course Platform | 2026-10-29 | Video platform | https://codyssey.dev/projects/build-a-video-course-platform |
| 2 | Video courses | intermediate | Build a Course Shop for a Small Studio | 2026-10-29 | Course shop | https://codyssey.dev/projects/build-a-course-shop-for-a-small-studio |
| 3 | Video courses | beginner | Build a Weekly Mini-Course | 2026-10-29 | Mini-course | https://codyssey.dev/projects/build-a-weekly-mini-course |
| 4 | Coaching | advanced | Build a Coaching Platform | 2026-10-29 | Coaching platform | https://codyssey.dev/projects/build-a-coaching-platform |
| 5 | Coaching | intermediate | Build a Booking System for a Coaching Studio | 2026-10-29 | Booking studio | https://codyssey.dev/projects/build-a-booking-system-for-a-coaching-studio |
| 6 | Coaching | beginner | Build a Session Pack Tracker | 2026-10-29 | Pack tracker | https://codyssey.dev/projects/build-a-session-pack-tracker |
| 7 | Retail stock | advanced | Build a Multi-Warehouse Retail Platform | 2026-10-29 | Multi-warehouse | https://codyssey.dev/projects/build-a-multi-warehouse-retail-platform |
| 8 | Retail stock | intermediate | Build a Two-Location Online Shop | 2026-10-29 | Two-location shop | https://codyssey.dev/projects/build-a-two-location-online-shop |
| 9 | Retail stock | beginner | Build a Two-Room Stock and Order Book | 2026-10-29 | Two-room book | https://codyssey.dev/projects/build-a-two-room-stock-and-order-book |
| 10 | Event ticketing | advanced | Build an Event Ticketing Platform | 2026-10-29 | Ticketing platform | https://codyssey.dev/projects/build-an-event-ticketing-platform |
| 11 | Event ticketing | intermediate | Build a Ticket Shop for a Small Music Venue | 2026-10-29 | Ticket shop | https://codyssey.dev/projects/build-a-ticket-shop-for-a-small-music-venue |
| 12 | Event ticketing | beginner | Build a Box Office for a Village Hall Show | 2026-10-29 | Box office | https://codyssey.dev/projects/build-a-box-office-for-a-village-hall-show |
| 13 | Restaurants | advanced | Build a Restaurant Group Back-Office | 2026-11-05 | Restaurant group | https://codyssey.dev/projects/build-a-restaurant-group-back-office |
| 14 | Restaurants | intermediate | Build a Till and Stockroom for a Tapas Bar | 2026-11-05 | Tapas bar | https://codyssey.dev/projects/build-a-till-and-stockroom-for-a-tapas-bar |
| 15 | Restaurants | beginner | Build a Table Book for a Small Bistro | 2026-11-05 | Bistro | https://codyssey.dev/projects/build-a-table-book-for-a-small-bistro |

Why 15 (decision 1): the first 12 are the 2026-10-29 launch batch of four whole themes, and briefs 13 to 15 are the three Restaurants briefs. A batch of 14 would put the Restaurants intermediate brief in this PR and its beginner brief in the next.

Boundaries: #56 takes briefs 16 to 30 (Courier, Food delivery, Field service, Creator memberships, Meal subscriptions; published 2026-11-12 to 2026-12-10). #57 takes briefs 31 to 42 (Affiliate or referral, Translation, Cold chain, Wallets or remittance; scheduled 2026-12-17 to 2027-01-21). Boundary comments are posted on #55, #56 and #57 (decision 12). This PR reads nothing from the scheduled briefs.

## The domain-correctness family

Two commits carry it. The build commit is candidate-only and needs no owner decision on the candidates. The decisions commit exists only if the owner turns at least one entry active.

### Build commit (candidate-only)

Verified against the code at 1d6408b and by the scratch experiment above.

1. `kanon/catalog/domain-correctness.json` (new, 981 lines): `family`, `title` (`Domain correctness`), one `intro` line (`Applies to: code that handles money, time, scarce capacity, retried or repeated requests, and events that arrive late or out of order.`), seven sections in the order below, and the 43 candidate entries. Each entry lists `id, family, scope, keyword, rule, checks, sources, status` in the schema's property order, with `scope: php-core`, one `checks` item (`tool` `review` or `grep`, `status: draft`; `compile.mjs` reads only `PHPArkitect` checks) and the brief links as `sources`. Section intros are empty and `list` is `bullet`, as in `reliability.json`. The entry-ID rules are enforced at `catalog.mjs:479` (a file must be a row of `families.json`) and `:488` (an ID must start with the row's prefix), and the row shape at `loadFamilies` (line 326). `schema.json` line 7 allows any `^[a-z][a-z0-9-]*$` family name, so no schema change.
   - Time and calendars: DC-001 to DC-011 (11)
   - Races and claims: DC-012 to DC-018 (7)
   - Holds: DC-019 to DC-020 (2)
   - Retries and keys: DC-021 to DC-026 (6)
   - Ordering and events: DC-027 to DC-034 (8)
   - Money arithmetic and records: DC-035 to DC-041 (7)
   - Ledgers and reconciliation: DC-042 to DC-043 (2)
2. `kanon/catalog/families.json`: one row `{ "family": "domain-correctness", "prefix": "DC", "reference": "kanon/php-kanon/references/domain-correctness.md" }`, inserted at line 16, between the `reliability` row (line 15) and the `tooling` row. It sits with the other php-kanon families. Row order sets the digest order and the order of sections in `core.md`; no entry is `language-agnostic`, so `core.md` is unaffected.
3. `kanon/php-kanon/references/domain-correctness.md` (generated, 19 lines): the header comment, `# Domain correctness`, the intro and the seven `##` headings, and no rule lines, because the reference body skips every candidate (line 257). `generate` writes it even with no active entry; `check` fails until it exists.
4. `kanon/scripts/fixtures/domain-correctness.base.md` (new, 17 lines): the generated file without its first two lines (header and blank line). `baseFixtureProblems` (`catalog.test.mjs`, line 687) fails with `missing base fixture` otherwise, and compares the active-only render with this fixture, so a candidate-only family needs the title, intro and headings only. The fixture grows when entries turn active.
5. `kanon/scripts/catalog.test.mjs` line 831: `assert.equal(families.length, 33)` becomes 34.
6. `kanon/php-kanon/SKILL.md`: name `` `references/domain-correctness.md` `` in the read table (lines 43 to 47, after the `reliability.md` row at line 46) and add it to the description at line 7 and the companion text at lines 52 to 53. The naming test (`catalog.test.mjs`, lines 847 to 860) requires the mention for a candidate-only family too.
7. `kanon/kanon-pr-audit/scripts/findings.test.mjs`, the union test (line 212), line 213 (the `families` constant) and line 218: compare the framework lists against the families that have an active entry rendered into their own reference (decision 7) instead of every row of `families.json`. A family with no active rule line is absent from `parseRules` (`findings.mjs`, line 186), so listing it in `FRAMEWORK_FAMILIES` (line 24) would make every audit throw at lines 631 to 634 (`the --references folders hold no rules for <family>`); the test change lets the family exist unlisted. The view row (`core`) always counts. The laravel length (214), php list (215) and nextjs length (216) pins stay.

What `generate` changes in the build commit: it adds `domain-correctness.md`; `detect.json` (`kanon/kanon-codebase-audit/references/detect.json`) is unchanged while every entry is a candidate (line 175); `core.md` and every other reference are unchanged. The standards-discovery digest (`catalog-digest.py`) is computed at run time, not a generated file; it lists every entry with an ID, active or candidate, for the families in `LARAVEL_FAMILIES` and `SYMFONY_FAMILIES`. The new family is in neither list in this commit, so the digest does not list the DC entries yet; after the decisions commit it lists all 43, as it lists the 39 php-core candidates today.

### Decisions commit (only if at least one DC entry becomes active)

Applied after the owner's candidate decisions, per decision 4 and playbook stage 4: revert the archive commit, apply and record the decisions, then archive again. The commit holds the status changes and this wiring, so the family is read by the audits:

1. `kanon/kanon-pr-audit/scripts/findings.mjs`, `FRAMEWORK_FAMILIES` (line 24): add `domain-correctness` to `laravel` (14 becomes 15), `symfony` and `php`. Pins in `findings.test.mjs`: line 214 (14 to 15) and the php list at line 215; the union test then lists the family because it has an active entry. The required-families check (lines 631 to 634) then needs the new reference folder content, which holds an active rule line.
2. `kanon/kanon-codebase-audit/references/family-routes.json`: one `domain-correctness` key in each of the `laravel`, `symfony` and `php` tables (lines 2, 18 and 24 start them), with globs the owner approves. `hotspots.test.mjs` lines 987 to 989 require the keys of each table to equal `FRAMEWORK_FAMILIES[framework]`. `hotspots.mjs` (lines 275 to 281) uses a family fallback only for a family with active rules that have no `detect`.
3. `kanon/kanon-compile/scripts/shared.mjs`, `STACKS` (line 18): add the family to the `laravel` list (lines 20 to 23) and the `symfony` list (line 27). An entry counts for a stack only when family and scope both match (`inStack`, line 39); `php-core` is already a scope of both stacks. Compile ignores candidates, so only active entries with a verified check are compiled.
4. `kanon/standards-discovery/scripts/check-overlay.py`: `SYMFONY_FAMILIES` (line 33) and `LARAVEL_FAMILIES` (lines 36 to 39). Pins: `tests/test_catalog_digest.py` line 80 (13 to 14), the Symfony set at lines 67 to 69; `tests/test_check_overlay.py` lines 791 to 796 and 993 (13 to 14, and the Symfony set `{symfony, php-core, reliability}`); the golden `tests/fixtures/expected/standards-report.md` "Silent on" list (lines 26 to 36, one new bullet); and the prose "the 13 Laravel families" at `references/standards-report.md` line 58.
5. Docs that name families or reference files: `kanon/kanon-pr-audit/references/fan-out.md` (auditor tables for Laravel, Symfony and plain PHP, rows at lines 27, 43 and 55, and the sentence at line 13), `kanon/kanon-pr-audit/SKILL.md` (lines 62 to 64), `kanon/kanon-codebase-audit/SKILL.md` (lines 50 to 51 and 80), `kanon/php-kanon/SKILL.md` (read table), `kanon/laravel-kanon/SKILL.md` (lines 72 and 85), `kanon/symfony-kanon/SKILL.md` (lines 7 and 50) and `README.md` (lines 21, 52 and 56, which list the php-kanon files).
6. Regenerate: `node kanon/scripts/catalog.mjs generate` rewrites `domain-correctness.md` with the active rule lines and `detect.json` with the active entries (they then appear under their own family, because their scope is `php-core`). Extend `kanon/scripts/fixtures/domain-correctness.base.md` with each active rule's text, ID stripped and code spans identical (the base-fixture test compares both).

If no entry is approved, the decisions commit does not exist: the family stays registered with no active entry, the reference holds headings only, no audit or compile run reads it, and the tests stay as in the build commit. The next owner decision turns the first entry active and brings the wiring with it.

## Links

95 links on 21 entries (19 active, 2 candidate-status). 38 links are flagged weak (decision 17: flagged, not dropped; every PHP-059 link is dropped). 10 links are Symfony twin links under decision 18. 12 links sit on the candidate-status entries PHP-041 (11) and PHP-031 (1). Links per family: models-domain 23, symfony 21, http-api 15, php-core 15, testing 10, integrations 7, orchestration-di 3, authorization 1. 95 `sources` lines are added to 21 entries, appended after any existing `sources` (8 entries have none today and get the array); no `keyword`, `rule` or `items` changes. Every link string is `<Title> <URL>` for one of the 15 briefs.

Strength of the links by the first pass's own tag: 88 state the rule, 3 show a before-and-after fix, 4 were added by the strict re-check without a first-pass strength.

The re-check is a second, stricter read of every first-pass pair against the strict bar (decision 3). Briefs are named by short name (see Briefs in scope). A weak flag means the brief states the behaviour but not the rule's mechanism, or states only one half of it.

| Entry | Status | Briefs | Weak flags |
|---|---|---|---|
| AUTH-008 | active | Course shop | 1 of 1: Course shop |
| HTTP-027 | active | Course shop, Multi-warehouse, Two-location shop, Video platform, Ticketing platform | 1 of 5: Course shop |
| HTTP-028 | active | Booking studio, Coaching platform, Course shop, Multi-warehouse, Restaurant group, Ticket shop, Tapas bar, Two-location shop, Video platform, Ticketing platform | 4 of 10: Multi-warehouse, Ticket shop, Tapas bar, Video platform |
| INT-002 | active | Course shop, Restaurant group, Video platform | 2 of 3: Course shop, Restaurant group |
| INT-007 | active | Booking studio, Ticket shop | 2 of 2: Booking studio, Ticket shop |
| INT-014 | active | Coaching platform, Multi-warehouse | 0 of 2 |
| MD-035 | active | Booking studio, Box office, Coaching platform, Course shop, Restaurant group, Pack tracker, Two-location shop, Two-room book, Video platform, Ticketing platform | 5 of 10: Booking studio, Coaching platform, Course shop, Video platform, Ticketing platform |
| MD-036 | active | Booking studio, Box office, Coaching platform, Multi-warehouse, Restaurant group, Pack tracker, Ticket shop, Tapas bar, Two-location shop, Two-room book, Video platform, Mini-course, Ticketing platform | 8 of 13: Multi-warehouse, Restaurant group, Ticket shop, Tapas bar, Two-location shop, Two-room book, Video platform, Mini-course |
| ORCH-029 | active | Coaching platform | 0 of 1 |
| ORCH-031 | active | Ticketing platform | 1 of 1: Ticketing platform |
| ORCH-046 | active | Restaurant group | 1 of 1: Restaurant group |
| PHP-031 | candidate | Restaurant group | 1 of 1: Restaurant group |
| PHP-041 | candidate | Booking studio, Box office, Coaching platform, Course shop, Multi-warehouse, Restaurant group, Pack tracker, Bistro, Ticket shop, Two-room book, Ticketing platform | 3 of 11: Booking studio, Bistro, Two-room book |
| PHP-065 | active | Multi-warehouse, Two-location shop | 0 of 2 |
| PHP-067 | active | Booking studio | 0 of 1 |
| SYM-055 | active | Course shop (twin), Multi-warehouse, Two-location shop, Video platform (twin), Ticketing platform (twin) | 1 of 5: Course shop |
| SYM-056 | active | Booking studio, Coaching platform, Course shop (twin), Multi-warehouse, Restaurant group, Ticket shop (twin), Tapas bar, Two-location shop, Video platform (twin), Ticketing platform (twin) | 4 of 10: Multi-warehouse, Ticket shop, Tapas bar, Video platform |
| SYM-091 | active | Coaching platform (twin), Multi-warehouse (twin) | 0 of 2 |
| SYM-093 | active | Booking studio, Coaching platform, Ticketing platform (twin) | 3 of 3: Booking studio, Coaching platform, Ticketing platform |
| SYM-094 | active | Restaurant group | 1 of 1: Restaurant group |
| TEST-018 | active | Booking studio, Box office, Coaching platform, Course shop, Pack tracker, Bistro, Ticket shop, Video platform, Mini-course, Ticketing platform | 0 of 10 |

The Symfony twins carry the links their Laravel entry carries where the brief is stack-neutral: SYM-055 (HTTP-027), SYM-056 (HTTP-028), SYM-091 (INT-014 and ORCH-029), SYM-093 (ORCH-031) and SYM-094 (ORCH-046). The per-pair reason for each weak flag is in the PR body.

### Unlinked pairs

94 brief-to-entry rows stay unlinked, grouped by class:

| Class | Rows | Meaning |
|---|---|---|
| strict drop, re-checked | 33 | the brief mentions the topic in passing or states a different point |
| first-pass drop, not re-checked | 25 | the first pass judged the pair too thin to send to the re-check |
| owner decision 17 | 3 | PHP-059 on the Booking studio, Coaching platform and Tapas bar: a lock or a conditional update fixes the same failure, so the brief does not teach the unique index; these were weak keeps on the re-check |
| rewording, not a link | 15 | the pair would change an active entry; see Follow-ups |
| departure, not a link | 13 | the brief departs from the entry; see Follow-ups (6 confirmed, 6 rejected on the re-check, 1 added) |
| sample break, no departure | 1 | MD-014 on the Course shop: a prose sample uses an enumerable order number as a public reference; listed with the detail, no departure (decision 3) |
| draft contradicted | 4 | a candidate draft that a brief contradicts, so the draft was narrowed or the brief left out of its sources: the Bistro against the zone-refusal clause of DC-001, the Video platform against the calendar-day draft (it counts drip days as 24 hours, so it sources DC-006), the Course shop against a half-open window draft (its window end is inclusive), and the Ticketing platform against the percentage-fee draft (decision 19) |

Five extra pairs the strict pass did not score (Box office on DC-003 and DC-010, Video platform on DC-018 and DC-030, Coaching platform on DC-012) were all kept and are already among the candidates' sources.

## Candidates

43 candidates, DC-001 to DC-043, each `status: candidate`, `scope: php-core`, keyword as shown. After decision 21, 28 are MUST, 3 MUST NOT, 11 SHOULD and 1 SHOULD NOT (the first pass had 33, 4, 6 and 0); 24 firm and 19 borderline (the six SHOULD entries of the first pass are borderline). Candidates are not rendered into any reference. Each has one check item with `status: draft`: `review` (35) or `grep` (8). Rule text is the exact draft the catalog will hold, trimmed to what the kept briefs state. Section order is the order of the family file.

| DC ID | Section | Keyword | Rule | Check idea | Sources | Open question |
|---|---|---|---|---|---|---|
| DC-001 | Time and calendars | MUST | A point in time **MUST** be stored and passed between systems as a UTC instant or with its offset, converted to a local time only where a person reads or enters it and shown with its zone or offset, and a date-time that arrives with no offset or zone **MUST** be refused unless the system fixes the zone in a setting. | review: Review where date-times are stored, sent and shown: a field that holds a local time with no zone or offset, formatting with no zone argument, and request parsing that accepts a date-time ... | Course shop, Mini-course, Coaching platform, Booking studio, Pack tracker, Two-room book, Ticketing platform, Ticket shop, Tapas bar | Keep the 'unless the system fixes the zone' exception, or always require an offset? Is a rule this broad one entry or two (storage and display, input refusal)? Should the display half require zone or offset only, as written (briefs show local, UTC, or both)? |
| DC-002 | Time and calendars | MUST | A time zone **MUST** be held as an IANA region name validated against the zone database where it is entered, and an unknown name, a fixed offset or an abbreviation **MUST** be refused at that write, never later when a date is computed. | review: Review the path where a zone is entered or stored: a zone string saved or passed to a zone constructor without a membership check, a field named utc_offset used as a person's zone, and a ... | Mini-course, Coaching platform, Booking studio, Pack tracker, Ticket shop | Input validation or domain correctness? Should a fixed offset and an abbreviation be refused as written (booking studio, session pack tracker state it)? |
| DC-003 | Time and calendars | MUST NOT | Code **MUST NOT** depend on the host's default time zone: every conversion to or from local time **MUST** name its zone from a setting, and the test suite **MUST** give the same results when run under two different host zones. | grep: Flags `date_default_timezone_get()` and `date_default_timezone_set()`, local-time formatting with no explicit zone argument, and a suite that is only ever run under one host zone | Box office, Tapas bar, Bistro | Is the two-host-zone test run part of the rule (both bistro and tapas state it) or only a check idea? Accept the box office reassignment? |
| DC-004 | Time and calendars | SHOULD | A recurring schedule (weekly hours, a standing appointment) **SHOULD** be stored as a local wall time plus its named zone and expanded to an instant for each date, never as one UTC instant repeated every week. | review: Review schedule rows that hold a UTC start per weekday and code that adds seven days to a stored instant to get the next occurrence; a test dated on each side of a clock change | Coaching platform, Booking studio | For a one-off future booking (19:30 local next month), store the instant or the local time plus zone? Ticket shop stores UTC plus a zone name; a zone-rule change moves a stored UTC instant. Rule covers recurring schedules only. Keyword SHOULD by owner decision 21 (one theme of support). |
| DC-005 | Time and calendars | MUST | A window counted in calendar days, or released at a local time of day, **MUST** be computed from the local date in a named time zone and then converted to an instant, never by adding a multiple of 24 hours to an instant. | grep: Flags `+ N * 24 hours`, `+ 168 hours`, `addHours(24 *`, `strtotime('+N days')` and `startOfDay` on a UTC value in scheduling or release code; review that the zone is the one the business ... | Video platform, Mini-course, Multi-warehouse, Two-location shop, Ticket shop | Pick one reading per kind of window, or only require that each window names its reading (as drafted)? The video and shop briefs count days as 24 hours; weekly, ticket shop, two-location and multi-warehouse count calendar days. |
| DC-006 | Time and calendars | MUST | A cutoff, expiry or duration promised in hours **MUST** be computed as elapsed time between instants, never from the difference of two wall-clock readings or by moving the same clock time to another day, and each such figure **MUST** state whether it counts elapsed time or calendar days. | review: Review cutoff and expiry code that subtracts a day from a local date-time or compares local clock text, and that each stated duration is classed as elapsed or calendar; a test that crosses ... | Video platform, Course shop, Coaching platform, Booking studio, Pack tracker, Restaurant group | Same choice as DC-005: fix a reading or only require each figure to state one? Is MUST right when the course shop and the video platform deliberately count days as 24 hours? |
| DC-007 | Time and calendars | MUST | A calendar-day boundary (a search by date, a daily report, a trading-day cutoff, a holiday) **MUST** be cut from the local time in the zone of the party that owns the rule, never from the UTC date or the host's zone. | review: Review date filters and month or day grouping on UTC columns or server time; tests on the last included day, a time exactly on the cutoff and both clock-change nights (a 23-hour and a ... | Coaching platform, Booking studio, Multi-warehouse, Two-location shop, Ticketing platform, Restaurant group, Tapas bar | Name the 'cutoff' concept or stay with any local-day boundary? Keep separate from DC-005 (counted windows) or fold the two? |
| DC-008 | Time and calendars | SHOULD | A value that is a calendar day with no time of day (a start date, a birthday) **SHOULD** be stored as a date and read in the zone of the thing it belongs to, not as a timestamp that moves with the viewer. | review: Review a date-only field stored as a timestamp or converted with the viewer's zone | Mini-course | Single brief, keep or fold into DC-005 and DC-007? |
| DC-009 | Time and calendars | MUST | Code that turns a local wall time into an instant **MUST** apply one documented policy for a time that does not exist (the clock jumps forward) and a time that occurs twice (the clock goes back), resolving it to a named instant or refusing it, and **MUST** have a test on each change date. | review: Review local-to-instant conversions that give no handling of a missing or doubled local time, and the absence of a test dated on a clock-change day | Coaching platform, Booking studio, Ticketing platform, Ticket shop | Fix one policy or only require an explicit one (as written)? Owner call. Keyword MUST kept from the draft although support is two themes and the policies differ. |
| DC-010 | Time and calendars | SHOULD | A time window **SHOULD** have its start and end instants decided once as inside or outside it, written down, and tested one tick before and at each edge. | review: Review comparisons that mix `<=` and `<` on the same boundary and deadline tests that have only a mid-window case | Course shop, Mini-course, Ticketing platform, Ticket shop, Box office | Correctness convention, or a per-project business definition (possible class b)? SHOULD kept from the draft. |
| DC-011 | Time and calendars | MUST | Two time ranges on one resource **MUST** be treated as overlapping only when each starts before the other ends, so a range that starts exactly when another ends is allowed and a range that starts earlier but ends inside another is caught. | grep: Flags overlap checks that compare only starts or use `<=` on an end; review tests with back-to-back, one-minute-overlap and same-start pairs | Coaching platform, Bistro | Merge with DC-010 as proposed in the plan? I refused it, reason in the review note. |
| DC-012 | Races and claims | MUST | A rule that two ranges or records on one resource must not overlap **MUST** be enforced where the concurrent writers meet, not by a check followed by a separate write in application code, because two requests can each find the resource free. | review: Review that the booking path enforces the rule where writers meet (a constraint or a lock taken before the check and held until the write); grep a select followed by an insert with no lock ... | Coaching platform, Booking studio, Restaurant group | Candidate beside PHP-059 (the re-check rejected widening PHP-059 to ranges because a unique index cannot cover ranges)? Accept the coaching platform as a source through its former PHP-059 row? Is the wording acceptable without a stack split? |
| DC-013 | Races and claims | MUST | A limited quantity (stock, seats, credits, attempts) **MUST** be checked and taken in one atomic step, and a read followed by a separate write **MUST NOT** decide the claim. | review: Review a read of a remaining count followed by a separate write of count minus n, and decrements with no guard; check that the claim is conditional or locked and refused when short; a test ... | Video platform, Course shop, Coaching platform, Booking studio, Multi-warehouse, Two-location shop, Ticketing platform, Ticket shop, Restaurant group, Tapas bar | Should all-or-nothing (2 requested, 1 left grants nothing) be a second rule? Where does this stop and PHP-059 start? |
| DC-014 | Races and claims | SHOULD | A basket or order with several lines **SHOULD** add up the quantities per product before checking stock, so two lines for the same product are checked against the stock together. | review: Review a loop that compares each line's quantity to the stock on its own; check that per-product totals are taken before the check | Two-room book | Generic enough, or one brief's edge case? Keyword SHOULD by owner decision 21 (one source). |
| DC-015 | Races and claims | MUST | An effect that must happen once (a refund, a capture, an admission, a release) **MUST** be claimed first by an atomic change on the expected current state, so a repeated or simultaneous attempt applies it once and leaves the first outcome unchanged, and the project states whether a repeat is refused or answered with that first outcome. | review: Review transitions written as read-then-update with no condition on the current status, and second attempts that overwrite the first timestamp; a test that fires the trigger twice at the ... | Course shop, Coaching platform, Booking studio, Pack tracker, Multi-warehouse, Two-location shop, Ticketing platform, Ticket shop, Box office, Bistro | One rule, or one per transition type (admit once, cancel once, refund once)? Repeat answer: refuse or return the first result, leave to the project as written? |
| DC-016 | Races and claims | SHOULD | A state change **SHOULD** be accepted only from the states that allow it and refused with the state unchanged otherwise, and a change that already happened **SHOULD** change nothing when it is repeated, whether the repeat is refused or answered as already done. | review: Review a transition table per status; tests from every source state and a repeat of each legal change | Mini-course, Bistro | Which answer for a repeat? Fold into DC-015? SHOULD kept from the draft. |
| DC-017 | Races and claims | MUST | Seeding or repairing a counter, and any first-start setup, **MUST** be safe to run twice and **MUST NOT** reset or double a value that users have already changed. | review: Review repair or startup code that sets counters to capacity or inserts them with no existence check; a test that runs the seed twice and counts rows | Ticketing platform, Ticket shop, Bistro | Domain correctness or a persistence or tooling family (a seeder idiom)? MUST kept from the draft. |
| DC-018 | Races and claims | MUST | A value that follows from other records (a balance, a remaining count, an expiry date, a right to access) **MUST** be derived from them, not kept as a separate figure that any code path can set by hand or that several flows overwrite. | review: Review a stored balance, remaining or access column with a setter, a form field or several writers, and a check that recomputes the figure from the records and compares | Video platform, Course shop, Booking studio, Pack tracker, Multi-warehouse, Two-location shop, Box office | Design preference or correctness rule? |
| DC-019 | Holds | MUST | A hold on limited capacity or credit (a seat, a stock unit, a waitlist offer, a credit with an expiry) **MUST** carry its own end instant and be released by the system when that instant passes, never by someone remembering to release it, and whether it is still usable **MUST** be decided at the moment it is used by comparing that end instant with the clock, not from a status that a cleanup job maintains. | review: Review hold rows with no end instant, a release that needs a manual step, and spend or confirm paths that trust a status column a sweeper writes; a test that moves the clock past the end ... | Video platform, Booking studio, Multi-warehouse, Two-location shop, Ticketing platform, Ticket shop, Restaurant group | Accept the merge of the two rules? 'Release safe to run twice' left to the check. |
| DC-020 | Holds | MUST | A flow that takes more than one scarce resource before it finishes (a stock hold and a card authorisation, a slot and a credit) **MUST** release every one on every failure path, including a success message that arrives after the flow was cancelled or expired, and a late completion **MUST** re-check that the hold still belongs to the caller before it confirms. | review: Review each failure path and the late-callback path for a release of every hold taken; a test that delivers the authorisation after the stock hold expired | Coaching platform, Multi-warehouse, Two-location shop | None. |
| DC-021 | Retries and keys | MUST | A request that moves money at an outside system (a charge, a refund, a payout) **MUST** carry one key made once for that operation and resent unchanged on every retry, so a retry after a timeout or a crash cannot act twice. | review: Review outbound charge, refund and payout calls built with no key or with a fresh key per attempt; a test in which the provider answers late and the captures are counted | Course shop, Coaching platform, Booking studio, Two-location shop, Ticketing platform, Ticket shop, Tapas bar | Is the key's origin (derived from the local record) worth naming? Keep this beside DC-022 or merge the sending and receiving sides? |
| DC-022 | Retries and keys | MUST | An endpoint that creates something or moves money and that a client may send twice (a double tap, a lost answer, a retry) **MUST** accept a caller-generated key, return the first answer for a repeat with the same content (including one that arrives at the same moment), and refuse the same key arriving with different content. | review: Review create, refund and payout endpoints with no key, or a key checked by lookup-then-insert; a test that sends the same request twice at once and once with changed content | Video platform, Course shop, Coaching platform, Multi-warehouse, Two-location shop, Ticketing platform, Ticket shop, Tapas bar | Include the key's retention period (video platform: 24 hours)? Candidate beside HTTP-028 or widen it? |
| DC-023 | Retries and keys | MUST | A call to an outside system that times out or gets no answer **MUST** be treated as an unknown outcome, its amount **MUST** stay reserved, and it **MUST** be settled by asking about or repeating the same request, never by sending a new one. | review: Review what state a timeout stores and whether the retry reuses the key; check that captured plus reserved never exceeds the total | Multi-warehouse, Two-location shop, Restaurant group, Tapas bar | None. |
| DC-024 | Retries and keys | MUST | A handler that causes an external side effect **MUST** first write a durable record of the intent, and a recovery step on restart **MUST** settle every intent that has no recorded result. | review: Review external calls made before any intent row is written, and the lack of a startup or scheduled recovery for rows with no result | Course shop, Ticketing platform | Is the technique stated enough for a MUST (neither brief names the durable-intent record)? MUST kept from the draft. |
| DC-025 | Retries and keys | MUST | A batch run that moves money or sends messages (a payout, a refund of every order, a renewal) **MUST** act once per record, so that running it twice, at the same moment or after a kill part-way does only what was not yet done, and one failing record **MUST NOT** stop the rest. | review: Review a payout or send loop with no per-record done marker or unique key; a test that kills the run midway and starts it again, and one with a permanently failing record among many | Video platform, Coaching platform, Ticketing platform, Ticket shop | Split the continue-past-failure clause out to widen REL-001 (follow-up F10)? |
| DC-026 | Retries and keys | SHOULD | A reminder or notice tied to an occurrence **SHOULD** go out once per recipient and occurrence and **SHOULD** re-read the occurrence's current state when it is sent, so a moved or cancelled occurrence sends nothing for its old time. | review: Review reminders queued with no recipient and occurrence key, and send paths that do not re-read the booking | Coaching platform | A generic delayed-message rule or one brief's reminder policy? Keyword SHOULD by owner decision 21 (one source). |
| DC-027 | Ordering and events | MUST | State built from messages or batches that can arrive late, twice or out of order **MUST** be derived from the event time or sequence the sender states (or from a fresh read of the source), never from arrival order, so an older message that arrives later changes nothing, any arrival order gives the same result, and events with the same time are ordered by one stated rule. | review: Review a handler that overwrites status with the latest message received; a test that replays the same messages and batches in every order and compares the final state | Video platform, Course shop, Coaching platform, Booking studio, Two-location shop, Ticketing platform, Ticket shop, Restaurant group, Tapas bar | Leave the tie rule to the project (as written)? Candidate, or widen HTTP-028 from repeats to ordering (follow-up F16)? Is 'trust the sender's event time' acceptable next to DC-030 (deadlines use the server's clock)? |
| DC-028 | Ordering and events | SHOULD | A status driven by messages from an outside system **SHOULD** move only along declared forward transitions; a message that would move it backward or sideways **SHOULD** be recorded and ignored, and a later fact **SHOULD** imply the earlier steps it needs. | review: Review that the status update uses a transition table; a test that delivers the same messages in every order | Multi-warehouse, Two-location shop | Fold into DC-027? Keyword SHOULD by owner decision 21 (one theme of support). |
| DC-029 | Ordering and events | MUST | A record created from a delayed or batched source (an offline terminal, a webhook, an import) **MUST** keep the time the event happened and the time the system received it as two values, the received time taken from the server's own clock, and a report **MUST** assign the record to a period by the event time. | grep: Flags a single created_at used as the business time; review that tables fed by offline sync, webhooks or imports hold both timestamps | Course shop, Two-location shop, Restaurant group, Tapas bar | Is 'trust the sender's event time' part of the rule or an assumption? |
| DC-030 | Ordering and events | SHOULD | A deadline, limit or window that decides an outcome **SHOULD** be judged on the server's clock; a time sent by a device or caller is data to store, never the basis for the decision. | review: Review a refund, grading or expiry decision that reads a request-supplied timestamp | Video platform, Course shop | Is 'never the basis' consistent with ordering by sender-stated event time in DC-027? Keyword SHOULD by owner decision 21 (one theme of support). |
| DC-031 | Ordering and events | MUST | State that depends on notices from an outside system **MUST** also be re-read from that system on a schedule, so a notice that never arrives is corrected without a person acting. | review: Review external state kept only from webhooks with no scheduled re-read and no operator trigger | Coaching platform, Booking studio, Restaurant group | MUST or SHOULD? |
| DC-032 | Ordering and events | SHOULD | A message that refers to something the system cannot match (a payment for an unknown order) **SHOULD** be acknowledged and recorded for an operator, not refused, so the sender does not retry it forever. | review: Review a webhook handler that returns an error for an unknown reference | Course shop | Single brief, keep? |
| DC-033 | Ordering and events | MUST | A projection fed from changes (a search index, an availability badge, a listing) **MUST** be rebuildable from the source by an idempotent command, never replace a newer value with an older one, and catch up after a crash without a manual step. | review: Review that the projector has a version or timestamp guard and a rebuild command; a test that kills the process between save and projection | Multi-warehouse, Two-location shop, Ticketing platform | Rule-shaped or architecture advice? |
| DC-034 | Ordering and events | MUST | A side effect that must follow a committed change (opening access after a payment, a ticket email, a follow-up charge) **MUST** still happen once after a crash between the commit and the effect, without anyone running a repair. | review: Review, for each follow-up effect, what happens if the process dies after the commit; a test that kills the process at that point and restarts | Video platform, Course shop, Multi-warehouse, Two-location shop, Ticketing platform, Ticket shop, Restaurant group, Tapas bar | Name the outbox or stay technique-neutral (as written)? New entry, rewording of MD-042 and ORCH-042 (follow-up F08), or both? |
| DC-035 | Money arithmetic and records | MUST | A record **MUST** keep the values it was made with (the unit price, a rule parameter, an end time, the business day) or point to an immutable numbered version of them, so a later change to a price, a rule or a setting never alters it. | review: Review joins from a record to a current price or settings table in totals, refunds and reports, and update paths on a published version; a test that changes the setting and re-reads the old ... | Video platform, Course shop, Multi-warehouse, Two-location shop, Two-room book, Ticket shop, Restaurant group, Tapas bar, Bistro | Merge accepted, or keep the copy-the-values and the versioning rules apart? Family: domain correctness or persistence? |
| DC-036 | Money arithmetic and records | MUST | The amount of an order or payment **MUST** come from server-side data saved as a quote when the order is created, a request that names its own amount **MUST** be refused, and a payment message whose amount differs from the order **MUST NOT** mark it paid. | review: Review an order or checkout request that accepts an amount, payment code that recomputes the price at charge time, and a test that posts a mismatching amount | Course shop, Ticketing platform, Ticket shop | Keep separate from AUTH-001? |
| DC-037 | Money arithmetic and records | MUST NOT | The total returned for one charge **MUST NOT** exceed the amount captured, and every path that returns money (customer refund, dispute, goodwill credit) **MUST** be checked against the amount already returned, so the provider never has to refuse an oversized refund. | review: Review two refund paths that each compare with the charge but not with each other; a test that fires a refund and a dispute together | Video platform, Multi-warehouse, Two-location shop | None. |
| DC-038 | Money arithmetic and records | MUST | Splitting or sharing an amount (shipping, a discount, a tip pool) **MUST** be done in whole minor units under one stated rule for the leftover units, so the shares add up to the total exactly. | grep: Flags per-share rounding applied to a proportional share; review a test with an awkward remainder that checks the shares sum to the total, and that a partial refund of a share uses the ... | Video platform, Multi-warehouse, Two-location shop, Restaurant group | Fix largest remainder or leave the rule to the project (as written)? |
| DC-039 | Money arithmetic and records | SHOULD | A threshold on a ratio (90 percent of a length) **SHOULD** be compared in whole numbers by cross-multiplying, not by dividing and comparing fractions. | grep: Flags float division compared with a fraction in threshold code | Course shop | Style heuristic, drop? |
| DC-040 | Money arithmetic and records | SHOULD | A measured quantity that must not drift (a weight) **SHOULD** be stored as an integer in its smallest unit. | grep: Flags float or decimal columns and fields for weights and similar measures | Restaurant group | New entry or widen MD-035 to measures (follow-up F17)? |
| DC-041 | Money arithmetic and records | SHOULD NOT | A ratio over several groups (a prime cost percent for three sites) **SHOULD NOT** be an average of the groups' ratios; it **SHOULD** be computed from the summed numerators and denominators, with rounding for display last. | review: Review group-level percent formulas; a test with two unequal sites (the brief's example gives 63.0 percent, not 67.5) | Restaurant group | Reporting arithmetic: is it in this family at all? Keyword SHOULD NOT by owner decision 21 (one source). |
| DC-042 | Ledgers and reconciliation | MUST NOT | A ledger, a history, an evidence record, or an issued statement or report for a closed period **MUST NOT** be edited, deleted or recomputed in place; a correction is a new entry that refers to the earlier one, says who made it and why, and keeps the earlier figure readable. | grep: Flags UPDATE or DELETE on ledger, history, evidence and issued-report tables and routes; review that corrections are inserts with an actor and a reason, that a count appends the difference, ... | Video platform, Course shop, Coaching platform, Booking studio, Multi-warehouse, Two-location shop, Ticketing platform, Restaurant group, Tapas bar, Bistro | Keep 'says who made it' or leave authorisation out? Accept the merge of the ledger and issued-report rules? |
| DC-043 | Ledgers and reconciliation | MUST | A system that holds money, balances or entitlements **MUST** have a reconciliation check that compares its records with an independent source (the provider's report, or a second calculation that shares no code), lists every difference, and exits non-zero on any difference, and the check **MUST** have been seen to fail on a planted violation. | review: Review for a reconciliation job per external money holder, a check that reads only the system's own view, and a test that plants a fault | Video platform, Course shop, Coaching platform, Booking studio, Multi-warehouse, Ticketing platform, Restaurant group | MUST or SHOULD? |

Framework claims inside check ideas are verified against current PHP documentation before the PR opens; until then they carry the status below. The check ideas that name a PHP call are the only ones with a claim; the others are review prompts with no framework fact.

| Claim | Candidate | Status |
|---|---|---|
| `new DateTimeImmutable($input)` on a string with no offset takes the host default zone | DC-001 | to verify |
| `new DateTimeZone()` accepts abbreviations and fixed offsets as well as region names | DC-002 | to verify |
| `date_default_timezone_get()` and `date_default_timezone_set()` are the host-default accessors, and Carbon and `DateTimeImmutable` formatting use that default when no zone is named | DC-003 | to verify |
| `Carbon::addDays` and `DateTimeImmutable::modify('+N days')` are calendar arithmetic in a named zone, while `+ N * 24 hours` is elapsed time | DC-005 | to verify |

### Overlaps with existing entries

Decision 8 keeps these candidates to what no active entry covers. The overlaps below are what the draft sits next to; the owner can fold any candidate into a wording change on the neighbour instead.

| DC ID | Overlaps |
|---|---|
| DC-001 | PHP-052 (weak: immutability of date types, not storage); PHP-041 (weak: clock source only); HTTP-022 (laravel ISO 8601 output, partial for display); DATA-059 (nextjs display pin, partial); PHP-039 (weak: input checked at the boundary) |
| DC-002 | PHP-039 (partial: validate at the boundary) |
| DC-003 | TEST-018 (weak: freezes the clock, not zones); PHP-041 (weak); DATA-059 (nextjs display pin, partial) |
| DC-004 | none found in the catalog |
| DC-005 | PHP-052 (weak); PHP-041 (partial: clock source); TEST-018 (partial); DC-007 and DC-006 (partial, same family) |
| DC-006 | PHP-052 (weak); DC-005 (partial, the calendar side) |
| DC-007 | DC-005 (partial: counted windows); PHP-041 (weak); DC-001 (partial) |
| DC-008 | DC-001 (partial); DC-007 (partial) |
| DC-009 | none found in the catalog |
| DC-010 | TEST-007 and PHP-044 (weak: edge-case tests in general); DC-011 (partial) |
| DC-011 | PHP-070 (weak: where the check runs, not the formula); DC-010 (partial) |
| DC-012 | PHP-059 (partial: uniqueness only); PHP-070 (partial); MD-036 (partial); DC-013 (partial) |
| DC-013 | PHP-059 (partial: uniqueness only); MD-036 (partial: transaction, not the race); PHP-070 (weak); DC-012 (partial) |
| DC-014 | MD-036 (weak) |
| DC-015 | PHP-059 (partial); HTTP-028 (partial: inbound webhooks only); TEST-015 (test side); MD-019 and PHP-024 (status enum); MD-034 (409 render); PHP-042 (partial: async reaction safe to run twice); DC-016 (partial) |
| DC-016 | MD-006, MD-019 and PHP-024, MD-034, TEST-015 and PHP-045 (all partial); DC-015 (partial) |
| DC-017 | none found in the catalog |
| DC-018 | MD-009 (weak: derived values on loaded data); MD-036 (partial); PHP-024 (weak) |
| DC-019 | PHP-041 (partial: clock injection); TEST-018 (partial); DC-020 (partial) |
| DC-020 | MD-036 (partial); DC-019 (partial) |
| DC-021 | INT-007, ORCH-031 and HTTP-029 (weak: retry configuration only); HTTP-028 (inbound only, no overlap); DC-022 (partial, the receiving side) |
| DC-022 | HTTP-028 and SYM-056 (partial: same mechanism for inbound webhooks only); PHP-059 (partial); MD-036 (weak); DC-021 (partial) |
| DC-023 | INT-007 (weak: explicit timeouts only); ORCH-031 and ORCH-046 (weak); DC-021 (partial) |
| DC-024 | DC-023 and DC-034 (partial); INT-015 (weak) |
| DC-025 | REL-001 (partial: batch import per-row catch); PHP-059 (partial); HTTP-028 (weak) |
| DC-026 | ORCH-042 and ORCH-028 (weak) |
| DC-027 | HTTP-028 and SYM-056 (partial: repeats only); INT-004 (weak); DC-029 (partial) |
| DC-028 | MD-019 and PHP-024 (weak); PHP-045 (weak); DC-027 (partial) |
| DC-029 | DC-027 (partial) |
| DC-030 | PHP-041 and TEST-018 (partial) |
| DC-031 | HTTP-028 and SYM-056 (weak) |
| DC-032 | HTTP-028 and HTTP-029 (weak) |
| DC-033 | ISO-008 (partial: materialised data kept in sync); DC-027 and DC-034 (partial) |
| DC-034 | MD-042 and ORCH-042 (partial: they order dispatch after commit and leave this gap); MD-036 (partial); PHP-042 (partial); HTTP-028 (weak); DC-024 (partial) |
| DC-035 | MD-035 (weak: storage of money); ISO-016 (weak: a MAY to copy a value at write) |
| DC-036 | AUTH-001 (weak: request input not trusted); MD-035 (weak) |
| DC-037 | MD-035 (weak) |
| DC-038 | MD-035 (partial: explicit rounding before the write; this adds sum exactness) |
| DC-039 | MD-035 (weak) |
| DC-040 | MD-035 (money only, partial) |
| DC-041 | MD-035 (weak) |
| DC-042 | ORCH-027 (weak: audit written by a listener); PHP-046 and TEST-016 (weak: tests) |
| DC-043 | none found in the catalog |

## Dropped ideas

8 ideas are dropped under decision 2. Reason class for all: project-specific business policy.

| ID | Draft rule (not carried) | Detail |
|---|---|---|
| B1 | A payment that succeeds for a reservation that has already lapsed **MUST** claim the capacity again in one atomic step at settlement and, when it cannot, **MUST** refund in full, so money is never kept without fulfilment or a refund. | what to do with a payment that arrives after its hold lapsed (seats if free, else a full refund) is the client's rule in both briefs; the invariant behind it is carried by DC-020 and DC-043 |
| B2 | A checkout **SHOULD** take the stock hold before it asks for the card authorisation, so a card is never held for an order that cannot be filled. | the order of stock hold and card authorisation is one checkout's design choice |
| B3 | A cancel or return **MUST** reverse what placing recorded (the stored allocation of each line), never recompute it from current counts. | reversing the stored allocation of each line on a cancel is how one shop splits stock between two rooms; the general form is stated by one brief |
| B4 | A check paid in several parts **MUST** settle only when the captured parts add up exactly to the total, and reading the amount still to pay and reserving a new part **MUST** be one atomic step, so two requests for the last amount cannot both succeed and a declined part gives its share back. | the settlement rule of a split bill is a restaurant feature; its atomic part is DC-013 and its unknown-timeout part is DC-023 |
| B5 | A scarce count **SHOULD NOT** be kept as separate copies that each seller reduces on its own; sellers that must keep working while cut off **SHOULD** sell only from an allocation they were handed in advance, bounded in size and time. | an allocation scheme for offline terminals is architecture advice for one product, not a domain rule |
| B6 | When the outcome of a unit handed to another actor is unknown (the holder went silent), the unit **SHOULD** stay counted as used and return to the available count only when the holder reports back. | counting a unit of unknown fate as sold is each business's own trade; no kept source |
| B7 | Choosing among equally valid candidates (which table, which lot, which row) **MUST** use an explicit total order, a best-fit key and then a stable tie-break such as the id, so the same inputs always give the same choice. | the tie-break order for choosing a table is one bistro's seating policy; one brief |
| B8 | A control that sets or advances the application clock or injects failures **MUST NOT** be reachable outside an environment where it is explicitly enabled. | a control that sets the clock or injects failures belongs to the briefs' simulated worlds; an application rarely ships one |

## Deferred to one follow-up issue

Decision 16: the out-of-topic ideas are listed in the PR as out of scope and filed as one follow-up issue that decides their families and scope, with the brief links. The file holds 20 rows: the 19 out-of-topic ideas of decision 16 and OT-20, a door-policy idea the re-check suggested that the first pass did not propose. OT-09 has no kept source and is listed for completeness only (the Booking studio brief says too little about email comparison). No family fits any of them as a language-agnostic or `php-core` rule today: `testing`, `http-api`, `authorization`, `persistence` and `integrations` are `laravel` scoped, `access-and-security` and `mutation-testing` are Next.js scoped, and `types-and-tests` has no test-design entry.

| ID | Group | Keyword | Idea | Candidate families | Scope problem | Kept briefs |
|---|---|---|---|---|---|---|
| OT-01 | security and privacy | MUST | Data a user may not see yet (an unreleased link, a quiz answer key) **MUST** be left out of the response; hiding it in the page, a hidden field or a later script counts as sent | http-api (laravel scoped); access-and-security (Next.js scoped only) | Security and privacy; neither family fits a language-agnostic rule. HTTP-030 and HTTP-034 are partial neighbours. | Mini-course, Course shop, Video platform |
| OT-02 | security and privacy | MUST | A code that grants entry or access (an access code, a ticket, a certificate verification code) **MUST** come from a cryptographically secure random source, be long enough to resist guessing, encode ... | access-and-security (Next.js scoped only); php-core (PHP-055 and PHP-056 are agnostic) | Security and privacy; access-and-security has no php-core or language-agnostic entry. | Mini-course, Course shop, Video platform, Ticketing platform, Ticket shop, Box office |
| OT-03 | security and privacy | MUST | A link or token that grants access to protected content **MUST** expire, **MUST** be signed so that a changed character, expiry or target is refused, and **MUST NOT** carry personal data | access-and-security (Next.js scoped only); php-core | Security and privacy; same family question as OT-02. | Course shop, Video platform |
| OT-04 | security and privacy | MUST NOT | A full card number **MUST NOT** be stored, logged, returned or sent onward; the application keeps only the provider's token and a display label | access-and-security (Next.js scoped only); php-core | Security and privacy; no fitting family. Five themes state it. | Video platform, Course shop, Booking studio, Two-location shop, Multi-warehouse, Ticketing platform, Tapas bar, Restaurant group |
| OT-05 | security and privacy | MUST | An erasure request **MUST** run as a resumable, repeatable process that removes or replaces every copy of the personal fields (stored rows, queued mail, search entries, logs, exports) while business ... | access-and-security (Next.js scoped only); php-core | Privacy; no fitting family. Five themes state it. Retention law (7 years) versus erasure is a business question in the briefs. | Course shop, Video platform, Booking studio, Coaching platform, Two-location shop, Multi-warehouse, Ticketing platform, Ticket shop, Tapas bar, Restaurant group |
| OT-06 | security and privacy | MUST | A record readable only by its author (a private note) **MUST** be kept apart from shared records and read only after an author check, a refusal **MUST NOT** reveal whether it exists, and notices, ... | authorization (laravel scoped); access-and-security (Next.js scoped only) | Privacy of one author's records; both families scope-limited. Coaching only. | Booking studio, Coaching platform |
| OT-07 | access | MUST | Whether a person may use something that can be revoked or expire **MUST** be decided when they ask, from the records at that moment, not remembered from login or purchase, and the longest a revoked ... | authorization (laravel scoped) | Access control decided at request time; authorization is laravel scoped (AUTH-001 is a weak neighbour). | Course shop, Video platform |
| OT-08 | persistence | MUST | An identifier that other records point to **MUST** stay the same when its item is reordered or renamed, and **MUST NOT** be given to another item after the first is deleted | persistence (laravel scoped) | Identifier stability is persistence design; no agnostic persistence entry exists. | Video platform |
| OT-09 | persistence | MUST | An email address used as an identifier **MUST** be normalised before the uniqueness check, and the unique index **MUST** cover the normalised value | persistence (laravel scoped) | Normalise an email before the unique check; persistence is laravel scoped. No kept source: the booking studio says only 'compared without regard to case' and names no reason or index. | none |
| OT-10 | queue and API | SHOULD | An outbound caller that receives a rate-limit answer with a wait time **SHOULD** wait that long and delay only the throttled key (one account, one coach), not every call | integrations (laravel scoped; retry rules INT-007 and ORCH-031 are Laravel) | Outside the domain-correctness topic (queue and API client behaviour); the only fitting family is laravel scoped, so a language-agnostic rule has no home. | Coaching platform |
| OT-11 | queue and API | MUST | A list that is read in pages while rows are being added **MUST** use a stable total order with a cursor rather than offset paging, so no row is skipped or shown twice | http-api (laravel scoped) | API paging; no language-agnostic API family. The brief states the failure (the page boundary moves when a show is published) but not the keyset technique. | Ticketing platform |
| OT-12 | process | SHOULD | A read-only invariant check **SHOULD** exist that fails with the ids involved when sold plus held exceeds capacity, when a successful payment has neither a ticket nor a refund, or when a ticket was ... | reliability (php-core scoped, one entry REL-001) | Process advice (a read-only invariant check); sits beside DC-043 (reconciliation) and could be an entry in reliability. | Ticketing platform, Ticket shop |
| OT-13 | process | SHOULD | A question (is it free, can it be booked) and the action it guards **SHOULD** share one implementation of the rule, and asking **MUST NOT** use up the thing asked about | php-core (has language-agnostic entries such as PHP-055) | Design advice (question and action share one rule, asking must not use up the thing asked about); php-core can hold agnostic entries. | Bistro |
| OT-14 | test design | MUST | A test of concurrent behaviour **MUST** release the competing requests together from separate clients against the real datastore and repeat the run, because requests sent one after another pass with ... | testing (laravel scoped, 17 entries) | Test design; types-and-tests has only 3 agnostic entries and none on test design. TEST-004 (RefreshDatabase) is not an overlap: it concerns database test setup, and the conflict with real simultaneous requests is a framework claim to verify (follow-up F13). | Course shop, Booking studio, Coaching platform, Two-location shop, Multi-warehouse, Ticketing platform, Ticket shop, Tapas bar, Restaurant group |
| OT-15 | test design | SHOULD | Expected results for a rule with boundary or time-zone cases **SHOULD** be literal values worked out by hand or taken from the zone database, never generated from the code under test | testing (laravel scoped) | Test design (hand-worked expected values); process advice. | Mini-course, Course shop, Video platform, Booking studio, Pack tracker |
| OT-16 | test design | SHOULD | A rule with a time or numeric threshold **SHOULD** have named tests at the exact threshold and one unit either side of it | testing (laravel scoped) | Test design (named tests at the threshold and one unit either side); TEST-007 and PHP-044 are weak neighbours. | Pack tracker, Coaching platform |
| OT-17 | test design | SHOULD | A test that guards a rule **SHOULD** be run once against a deliberately wrong implementation to show that it can fail | testing (laravel scoped); mutation-testing (Next.js scoped) | Test design (a guard test seen failing); mutation-testing is Next.js scoped. | Pack tracker, Booking studio, Coaching platform |
| OT-18 | test design | SHOULD | Tests for an integration whose messages can repeat, arrive late, arrive out of order or never come **SHOULD** run against a double that can be switched to each of those behaviours, and one check ... | testing (laravel scoped); integrations (laravel scoped) | Test design (provider double with failure switches and replay orders). | Booking studio, Coaching platform, Two-location shop, Multi-warehouse |
| OT-19 | test design | SHOULD | A multi-step write **SHOULD** be tested by stopping the process between each pair of steps and asserting that the end state is either complete or untouched | testing (laravel scoped) | Test design (kill between steps and assert complete or untouched). | Booking studio, Coaching platform, Ticketing platform, Ticket shop, Box office |
| OT-20 | security and availability | MUST | A system that cannot reach the authority it depends on to verify something (a door scanner that cannot reach the ticket platform) fails closed: it refuses and admits nobody instead of deciding from a ... | not proposed by the first pass; nearest families: reliability (php-core scoped) or a new rule beside DC-043 | Product-level door policy; no family fits. Suggested by the re-check (ticket shop), not by a first-pass candidate. | Ticket shop, Ticketing platform |

## Follow-ups

13 items remain after the re-check; 5 more were removed. None repeats an open #350 item (flat module layout, the admin panel boundary, a loop over child records) or an open #351 item (MD-022, the blanket model rule, HTTP-015, ARCH-005, the DTO against a keyed array): no item below names ORCH-002, ORCH-003, ISO-009, ISO-010, FIL-004, FIL-005, ARCH-005 to ARCH-007, MD-022, HTTP-015, PHP-018 or MD-033.

### New rewording issue (decision 10)

Filed when the PR opens, one decision each. F11 joined at plan approval (decision 19). F16 and F17 are alternatives to candidates DC-027 and DC-040: the issue holds them only if the owner prefers widening an entry to adding a candidate.

| Key | Entries | Difference | Briefs |
|---|---|---|---|
| F07 | HTTP-027 (SYM-055 twin) | Widen the signature-verification entry with a signed-timestamp freshness window so a captured genuine message cannot be replayed (5-minute tolerance in video, a 6-minute-old notice refused in ticketing). Video notes the brief signs at send time so a 3-hour-late genuine message still passes. | Course shop, Video platform, Ticketing platform |
| F08 | MD-042; ORCH-042 (see candidate DC-034) | A crash between commit and the dispatched follow-up work (charge, pick lists, parcels, ticket email) loses the work. MD-042 and ORCH-042 order dispatch after commit and leave this gap. Proposed: require a durable record of the follow-up (outbox or pending state), or carry it in candidate DC-034 only. | Multi-warehouse, Two-location shop, Course shop, Video platform, Ticketing platform, Ticket shop, Restaurant group, Tapas bar |
| F10 | REL-001 (see candidate DC-025) | Widen from 'a batch import' to any batch over records (refund every order of a cancelled show, release every payout), or keep it import-only and rely on candidate DC-025. | Ticketing platform, Ticket shop |
| F11 | MD-035 | Narrowed by decision 19: a payment provider's percentage fee is computed once on the whole payment, not per ticket. The Ticketing platform rounds its service fee per ticket. MD-035 already requires explicit rounding, so the item is limited to this one point and a named rounding mode stays project policy. | Ticketing platform |
| F13 | TEST-004 | 'Tests touching the database MUST use RefreshDatabase' conflicts with the brief requirement for tests that send real simultaneous requests to a running instance, which transaction-wrapped tests cannot do. Needs a carve-out or a concurrency testing rule. Framework claim to check: RefreshDatabase wraps each test in a transaction. | Ticketing platform, Ticket shop |
| F14 | ORCH-046; ORCH-031; SYM-094 | A failing item is set aside after bounded attempts, visible with cause, retried by an operator, not blocking the rest; an outage must not count toward the limit. Laravel's failed-jobs store already parks and retries. | Course shop, Video platform, Coaching platform, Multi-warehouse, Restaurant group |
| F15 | HTTP-028; SYM-056 | Require the message to be stored durably before it is acknowledged. HTTP-028 requires queueing and idempotent tracking but not durability before the 2xx. | Ticket shop |
| F16 | HTTP-028; SYM-056 (alternative to candidate DC-027) | Alternative to candidate DC-027: widen HTTP-028 from repeats to ordering (an older message never overwrites a newer one). Judged a candidate because HTTP-028 is laravel-scoped and about repeats; listed so the owner can choose. | Restaurant group, Tapas bar, Ticketing platform, Ticket shop, Booking studio, Coaching platform, Course shop, Video platform, Multi-warehouse, Two-location shop |
| F17 | MD-035 (alternative to candidate DC-040) | Alternative to candidate DC-040: widen MD-035 from money to any measured quantity kept as an integer in its smallest unit. Judged a candidate (MD-035 is money-specific and laravel-scoped). | Tapas bar, Restaurant group |

F05 (ORCH-027, ledger lines that are state rather than audit history) is not in the list. Decision 20 removes it: a credit ledger is state, not audit history, so ORCH-027 does not apply, and its MD-007 half is F04 below. The PR lists it as checked, not a departure.

### Settled by an earlier decision (listed in the PR only)

- F03, INT-014, ORCH-029 and SYM-091: a payment call made synchronously inside the request with a bounded wait. Settled by #204 item 10, comment dated 2026-12-10: "Keep the rule, no link." The briefs do not put the call inside a transaction, and #204's item does, so the owner may confirm that the decision carries over.
- F04, MD-007: two aggregates saved in one transaction because a half-done pair is unacceptable. Settled by #204 item 13, comment dated 2026-12-10: "Keep MD-007 (SHOULD) and MD-010." The Booking studio proposal to exempt ledger lines is the opposite of that decision.

Both confirmed departures are settled, so **no departures issue is filed**.

### Detail only (listed in the PR, no filing)

- F01, AUTH-001 and AUTH-002: the Course shop names the acting learner by an id in the request, with one studio key and no sign-in. The brief calls it a teaching simplification and says not to deploy it. A sample break, not a departure (decision 3).
- F18, MD-014: the Video platform's prose samples refer to an order by a plain integer number and break ties by it. Small, in prose, not code: stays unlinked, no departure.

### Removed on the re-check

| Key | Entry | Reason it was removed |
|---|---|---|
| F02 | PHP-041 | a request-supplied time for testing is not a departure: PHP-041 bans building the current time ad hoc, and the briefs say the input exists for testing and falls back to the real clock |
| F06 | MD-041 | the briefs name the currency as a system constant and do not forbid storing a code; MD-041 is a SHOULD, so no contradiction |
| F09 | ORCH-031, INT-007 | a retry until a hold's deadline is project behaviour; it does not contradict or narrow tries, backoff or explicit timeouts |
| F05 | ORCH-027 | decision 20: a credit ledger is state, not audit history, so ORCH-027 does not apply; the MD-007 half is settled by #204 item 13 (F04); listed in the PR as checked, not a departure |
| F12 | PHP-059 | a unique index cannot cover ranges, so widening PHP-059 would change its meaning; range overlap is candidate DC-012 |

## Briefs and what yields nothing

Per brief: kept links, candidate sources (the number of candidates that cite the brief), and the ideas that yield nothing by reason class. 178 ideas yield nothing across the 15 briefs. Reason classes: PB project-specific business rule, PA process advice, UI UI or product requirement, OT other (scope, tooling, no family), AC already covered, TL tool choice or scope limit.

| Brief | Links | Candidate sources | No yield | PB | PA | UI | OT | AC | TL |
|---|---|---|---|---|---|---|---|---|---|
| Video platform | 8 | 15 | 11 | 6 | 3 | 1 |  | 1 |  |
| Course shop | 9 | 19 | 7 | 4 | 1 |  |  | 1 | 1 |
| Mini-course | 2 | 6 | 4 | 1 |  | 1 | 1 |  | 1 |
| Coaching platform | 10 | 19 | 18 | 10 | 3 |  | 5 |  |  |
| Booking studio | 9 | 16 | 9 | 4 | 3 |  | 2 |  |  |
| Pack tracker | 4 | 5 | 6 | 3 | 2 |  | 1 |  |  |
| Multi-warehouse | 9 | 17 | 11 | 3 | 4 | 3 |  |  | 1 |
| Two-location shop | 7 | 19 | 8 | 3 | 4 |  | 1 |  |  |
| Two-room book | 3 | 3 | 8 | 1 | 4 |  | 2 | 1 |  |
| Ticketing platform | 10 | 18 | 36 | 20 | 5 | 9 | 2 |  |  |
| Ticket shop | 6 | 16 | 11 | 5 | 2 | 1 |  | 2 | 1 |
| Box office | 4 | 4 | 9 | 2 | 3 | 2 |  | 2 |  |
| Restaurant group | 9 | 16 | 22 | 14 | 4 | 1 | 2 |  | 1 |
| Tapas bar | 3 | 12 | 10 | 6 | 3 | 1 |  |  |  |
| Bistro | 2 | 7 | 8 | 3 | 2 | 1 | 2 |  |  |
| Total | 95 | 192 | 178 | 85 | 43 | 20 | 18 | 7 | 5 |

Every brief is linked or hosts candidates; none is left with nothing. The PR lists each no-yield idea with its brief and reason.

## Steps

1. Plan commit: `docs(factory): plan for #55, link the first 15 project briefs and add the domain-correctness family`, pushed on `claude/eloquent-moser-bdf8d7`. The branch merges origin/main if main moves; it never rebases.
2. Approval record: `docs(factory): record plan approval for #55`.
3. Build commit: `feat(kanon): link the first 15 project briefs and add the domain-correctness family (#55)`. It adds the 95 `sources` strings, `domain-correctness.json`, the families row, the SKILL.md mention, the base fixture, the two test edits, and the output of `generate`.
4. Archive commit, last before the gates: `chore(factory): archive the #55 plan` (`git rm .factory/plans/55-kanon-project-brief-sources.md`). The PR body links the plan at the plan commit's sha.
5. Gates (below), then the PR with the label `needs-pr-read`.
6. After the owner's candidate decisions: revert the archive commit, apply the decisions and the wiring in one decisions commit (only if an entry becomes active), run the gates, archive again with the same subject (decision 4).

## Verification

- `node kanon/scripts/catalog.mjs generate`, then every check in `.factory/recipe.yml` locally (22 checks after the `kanon-compile-deps` setup), including `kanon-catalog-check` (`catalog.mjs check --base origin/main`), `kanon-catalog-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-explain-tests`, `kanon-compile-tests`, `kanon-compile-prove` (needs the network) and `standards-discovery-tests`.
- `factory/factory-onboard/scripts/prove-recipe.py` from a clean clone at the pushed head.
- A read-only script compares every pre-existing entry in `kanon/catalog/*.json` with origin/main and shows that only `sources` changed (no `keyword`, `rule`, `items`, `checks` or `status` line), that every new `sources` string is `<Title> <URL>` for one of the 15 briefs, and that every new entry is a candidate with a source.
- Every linked URL matches the MCP `url` for that brief, every title matches the MCP `title`, and all 15 briefs are `published` on the day of the PR.
- `git diff origin/main -- kanon` shows no change to `detect.json` and no new rule line in any reference.
- Tier 3 (the change touches `kanon/catalog/*.json`): one independent diff review on the default model. No Kanon audit (no PHP in the repo). No diagram, event model or board: internal data change.

Estimate: the 43 candidate entries as they sit in the JSON are 923 lines (pretty-printed at the catalog's indentation, one `checks` object each); the family wrapper (title, intro, seven sections) is 58; `families.json` 1; the generated reference 19; the base fixture 17; `catalog.test.mjs` 2; `findings.test.mjs` 6; the `php-kanon` SKILL.md edits 4; the 95 `sources` lines are 124 added lines (95 links, 16 for the eight entries that get a new array, 13 for the comma on an existing last line) and 13 changed, so 137; the decisions-commit wiring is about 60 lines (docs, lists, pins, routes, golden fixture), without the lines that scale with the number of approved entries (about 4 per approved entry across the reference and the fixture, up to about 175 if all 43 are approved); the plan file is about 420 lines.

## Out of scope

- Briefs 16 to 42 (#56 and #57).
- Acceptance-criteria extraction: the vault note keeps it beside the catalog.
- Examples: the briefs hold no sample code, so there are no bad and good pairs and no comment on #205 applies.
- Rule wording, keyword or `items` changes to active entries (the rewording issue).
- The departures themselves (none open: F03 and F04 are settled).
- Any change to `kanon/kanon-compile/` or `kanon/scripts/` beyond the pin at `catalog.test.mjs` line 831.
- Lifting rules to `language-agnostic` (decision 13).

## Open questions for the owner at plan approval

Items 1 to 3 were decided at approval (decisions 19 to 21). Items 4 to 6 stay open and are carried in the candidate rows for the PR:

1. Decided (decision 19): F11, narrowed, goes to the rewording issue as an MD-035 item.
2. Decided (decision 20): F05 is removed.
3. Decided (decision 21): DC-004, DC-014, DC-026, DC-028 and DC-030 are SHOULD, DC-041 is SHOULD NOT.
4. DC-001, the exception clause: keep "unless the system fixes the zone in a setting", because the Bistro takes site-local clock time with a fixed zone, or require an offset always (and list the Bistro as a departure)? Open, in the DC-001 row.
5. Brief disagreements stay in the candidate rows, one decision each: elapsed or calendar days (DC-005, DC-006), the clock-change policy (DC-009), the leftover unit rule (DC-038), the tie rule for equal event times (DC-027), the answer to a repeated request (DC-015, DC-016), one-off future bookings stored as an instant or as a local time with a zone (DC-004), and the two-host-zone test run as part of DC-003 or only a check idea.
6. The ticketing fee draft the strict pass found contradicted (the Ticketing platform rounds its service fee per ticket) is not a candidate. It is the source of the narrowed MD-035 rewording item F11 (decision 19) only.
