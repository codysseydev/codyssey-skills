# Plan for #54, link the insights as catalog sources

Issue codysseydev/codyssey-skills#54. Base origin/main 0ab8570 (includes #53, PR #212, and core-kanon, PR #321). Kind: feature. Approved by the owner on 2026-12-11.

## Goal

Each rule-shaped idea in the 14 published Codyssey insights is either linked as a `sources` entry on the catalog rule it backs, proposed as a `status: candidate` entry, listed as a departure from an active rule, listed as a rewording item, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes without the owner's decision.

## Owner decisions taken before the plan (2026-12-10)

1. Same strict link bar as #52 and #53: link only where the insight states the rule's point or shows a before/after fix. A pair the strict re-check marked `contradicts` is not linked.
2. A pair whose insight sample code breaks the rule in a small way stays unlinked and is listed in the PR with the snippet detail. No departure is recorded for it.
3. Firm and borderline ideas become `status: candidate` entries with the mapper's draft wording (all 8). Style heuristics and project-specific ideas are listed as dropped with their reason. An idea that would narrow, widen or contradict an active entry goes to a rewording follow-up, not to an entry.
4. New departures go to one new follow-up issue (one decision each). Repeats of items #204, #207 or #210 already hold get a comment on that issue with the #54 insight links. Group A items (the insight calls optional what the Kanon requires, or about the project-first mode) are listed in the PR only.
5. No examples in this PR. A comment on #205 lists the entries whose insight has a usable bad and good pair.
6. All 14 published insights are in scope, including "Building a Software Factory With Claude Code" (published 2026-12-01, after the issue was written). The 11 insight drafts in the vault that are not in the Codyssey catalog are out of scope.
7. The five Laravel insights the issue calls scheduled are published (2026-11-30, free) and are read through the MCP like the others; no vault read and no separate link OK.
8. An entry linked from a Top 20 item and from the deep dive that shows the fix gets both links.
9. The links already in the catalog that fail the strict bar (MUTATION-001 and STRUCT-014 to the tools insight) stay; the PR lists them with the reason. #54 removes no link.
10. Rewording ideas that repeat a #211 item go into a comment on #211 with the #54 insight links (R2, R3, R4); the new ones go into one new rewording issue (R1, R5, R6, R7; R8 only if the owner rejects candidate INT-017, since R8 is its alternative home).
11. Thin links dropped: PHP-073 on the PHP books insight (book blurb) and PHP-036 on the tools insight (config sample only).
12. MD-022 is linked on the Top 20 (item 19) and on "Your Laravel Code Needs More Objects"; the snapshot-DTO question is rewording R1.
13. PERF-006 stays unlinked on the two report sections (Top 20 item 4, Slow section 4): injected-connection report, repeat of #204 item 14, as in #53 decision 8. ORCH-047 on Objects section 1 is an intermediate state, not a departure; the pair links on section 2.
14. The plan is archived in the PR (playbook stage 4): the last commit before the gates is `chore(factory): archive the #54 plan` (`git rm .factory/plans/54-*.md`). Applying the candidate decisions after the PR opens first reverts the archive commit, applies and records the decisions, then archives again with the same subject. The PR body links the plan at the plan commit sha. This differs from #49 to #53, which left their plans on main.
15. At the plan stop (2026-12-11) the owner approved the plan and chose the `<Title> <URL>` form for the new insight links, matching the five insight links already in the catalog.

## Owner decisions at the candidate stop (2026-12-12)

1. HTTP-036: approved as written, MUST. Status active.
2. HTTP-037: approved as SHOULD. The keyword is SHOULD and the rule text reads "**SHOULD** exclude" in place of "**MUST** exclude"; nothing else in the text changes. Status active.
3. INT-017: approved, MUST NOT, rule text unchanged. The check coverage is replaced with: "Review gateway exceptions for where the response status is set (a `render()` method or the status given to the HTTP exception), and grep for a status code read from the vendor response." The old coverage named `statusCode()`, which is not a Laravel API. Tool and status stay `review` and `draft`. Status active.
4. MD-042: approved as written, MUST. Status active.
5. PHP-076: rejected and removed from `php-core.json`.
6. PHP-077: approved as written. Status active.
7. PHP-078: approved as written. Status active.
8. TEST-018: approved as written. Status active.
9. PHP-076 is never reused as an ID, like TEST-017 and PHP-069.
10. The PHP-076 idea (a typed DTO in place of a keyed array between classes) moves to rewording issue #351.
11. Result: 8 candidates proposed, 7 active and 1 rejected. INT-017 is approved, so rewording item R8 does not go into the new rewording issue.
12. The 7 active entries are generated into `references/*.md` and `detect.json`, and the five base fixtures of their families (`http-api`, `integrations`, `models-domain`, `php-core`, `testing`) carry the new text. `catalog.test.mjs` is unchanged and its pins hold.

## Measured on origin/main 0ab8570

- Codyssey MCP, 2026-12-10: all 14 insights are `published`, `access_level: free`. Publish dates: 2026-04-13 (PHP books), 2026-04-19 (7 tools), 2026-10-19 (the six "Building Laravel Apps With Claude Code" parts), 2026-11-30 (the four "Top 20 Laravel Mistakes" parts plus the Top 20 index), 2026-12-01 (software factory). No item is scheduled, so no vault source is read.
- Insight URL form: `https://codyssey.dev/insights/<slug>`. The catalog holds 5 insight links today (STRUCT-014 and MUTATION-001 to the tools insight, TYPES-027, TYPES-036 and TYPES-039 to the 14 rule breaks insight). All 5 use the form `<Title> <URL>`. Course links in the catalog are mostly bare URLs (635 bare, 64 with a title), but the insight links are 5 of 5 titled, so the new insight links use `<Title> <URL>`, with the title as the MCP returns it (for example `Why Your Laravel App Is Slow https://codyssey.dev/insights/why-your-laravel-app-is-slow`). #53 linked lessons as bare URLs; the insight form follows the existing insight links (decision 15).
- `kanon/scripts/catalog.mjs` reads `sources` in one place: `noteLines` (line 203), called from `itemLines` (line 216) only when the family sets `render_notes` (`catalog.render_notes ? noteLines(entry) : []`). All 8 families this PR links into (orchestration-di, models-domain, http-api, php-core, architecture, performance, authorization, integrations) and the testing family do not set `render_notes` (0 occurrences in each file), so their `sources` never reach a reference. `render_notes` is set only in the Next.js and tool families (18 family files). So for these families `catalog.mjs` never reads `sources`.
- `generate` skips non-active entries: `renderDetect` at line 175 (`if (entry.status !== 'active') continue;`), the reference body at line 257 (`isRule(entry) && (entry.status !== 'active' || viewed.has(entry.scope))`) and the scope view at line 278 (`entry.status === 'active' && ...`). Links and candidates therefore leave every `references/*.md` and `detect.json` unchanged.
- `kanon/scripts/catalog.test.mjs` pins: `orchestration-di` at 49 entries (`assert.equal(entries.length, 49)` at line 797, ID list `deepEqual` at lines 799 to 822, ORCH-049 at line 812); 87 code spans in the orchestration base fixture (line 724); 33 families (line 831). None of the 8 candidates is in `orchestration-di` and none adds a family, so no pin moves. The spans pin counts active entries only.
- Schema property order (`kanon/catalog/schema.json`, entry `properties`): `id, family, scope, keyword, title, rule, condition, from, table, tags, items, why, applies_to, allowed_in, detect, checks, examples, sources, lane_note, duplicate_of, status`. `sources` is an array of at least one non-blank string, placed after `examples` and before `lane_note`, `duplicate_of` and `status`. A new entry lists `id, family, scope, keyword, rule, checks, sources, status`, in that order.
- The catalog holds the IDs below at its top: HTTP-035, INT-016, MD-041, PHP-075, TEST-016. Next free IDs: HTTP-036, INT-017, MD-042, PHP-076, PHP-077, PHP-078. **TEST-017 is not free**: #52 rejected it and removed it, and "rejected IDs are not reused" (plan 52, owner decisions). The testing candidate therefore takes **TEST-018**. The mapper's notes call it TEST-017; every table below uses TEST-018. PHP-069 stays unused for the same reason (below PHP-075, so no effect).
- Placement of each candidate, at the end of its family's natural section (the owner moves it in the PR if a section fits better):
  - HTTP-036 in `http-api`, section "Form Request input", after HTTP-015.
  - INT-017 in `integrations`, section "Anti-corruption layer", after INT-016.
  - MD-042 in `models-domain`, section "Events", after MD-023.
  - PHP-076 in `php-core`, section "Boundaries and integrations", after PHP-075.
  - PHP-077 and PHP-078 in `php-core`, section "Testing", after PHP-071 (the section that holds the quality gates; PHP-073 in "Boundaries and integrations" is the nearest existing gate rule).
  - TEST-018 in `testing`, section "Framework and shape", after TEST-006 (the section "The ten rules" is named for its count and holds ten entries).
  - HTTP-037 in `http-api`, section "Form Request input", after HTTP-036.
- Link targets: all 52 entries exist in the catalog with the status the link table states, and none already carries an insight link.
- `compile.mjs` reads only `checks` with `tool: "PHPArkitect"`, so a candidate's check idea uses `tool: "grep"` or `"review"` with `status: "draft"`.
- The mapping is in the run notes (`issue54-map-G1..G6.tsv`, `issue54-strict-S1..S4.tsv`, and the consolidated files listed under Acceptance evidence).

## Changes

### `kanon/catalog/*.json`: sources on matched entries

The strict re-check examined 144 pairs: 85 keep, 37 drop, 13 duplicates of a kept pair, 5 already linked, 2 added, 2 contradicts. That gave 84 links; the owner's decision 11 removes two (PHP-073 on the PHP books insight, PHP-036 on the tools insight). Result: **82 new links on 52 entries** (49 active, 3 candidate-status: PHP-010, PHP-016, PHP-026, carrying 5 links). The two dropped pairs move to the unlinked list with the class `strict drop, owner 2026-12-10`.

- Families touched (8), links and entries: orchestration-di 25 links on 17 entries, models-domain 18 on 12, http-api 11 on 7, architecture 9 on 4, performance 9 on 5, php-core 8 on 5, authorization 1 on 1, integrations 1 on 1.
- Links per insight: Top 20 index 23, Why Your Laravel Codebase Is Unmaintainable 18, Your Laravel Code Needs More Objects 12, Stop Writing Laravel APIs Like This 8, Why Your Laravel App Is Slow 8, Claude Code Skills That Replace php artisan make 6, Claude Code Found 14 Rule Breaks 3, OpenSpec and Claude Code 2, Rulebook and Separate Auditor 1, 7 PHP Code Quality Tools 1. Four insights carry no link: the workflow overview, the software factory, the path-scoped rules insight and the PHP books.
- Double links (decision 8): 21 entries are linked from a Top 20 item and from the deep dive that shows the fix.
- Strength of the links: 40 show a before/after fix, 38 state the rule, 4 are borderline keeps the re-checkers named (ORCH-003 on Objects, ARCH-009 on APIs, ARCH-004 and PHP-010 on the plan insight).
- The form of each new `sources` string is `<Title> <URL>`, one string per link, appended after the entry's existing `sources`. An entry with no `sources` gets the array (2 entries). The PR lists every linked entry with its insight sections (`issue54-links-final-v2.tsv`).
- Existing insight links stay (decision 9). The PR lists MUTATION-001 and STRUCT-014 (Next.js entries pointing at a PHP-tool article that never states scoping, schedule or gate for mutation testing, nor a guard test) as failing the bar; TYPES-027 meets it, TYPES-036 and TYPES-039 meet it as borderline.

### `kanon/catalog/*.json`: candidate entries

8 candidates proposed (7 active and 1 rejected after the 2026-12-12 decisions), each `status: candidate` when proposed with the proposed keyword, family, a `checks` item (`tool` `grep` or `review`, `status: draft`) and the insight link. Wording is the mapper's draft. IDs are the next free number per family in this order and are computed again at build time and after any merge of main.

| ID | Proposed rule (draft) | Keyword | Family / scope | Check idea | Source |
|---|---|---|---|---|---|
| HTTP-036 | A list endpoint **MUST** bound its result set: a client-chosen limit or page size has a default and a maximum set in the Form Request, and the query never receives a null or unvalidated limit. | MUST | http-api / laravel | review; grep `->limit(` or `->take(` fed by `$request->input(` or `$request->query(`, `paginate(` with an unvalidated per-page value, a Form Request with a limit rule but no `max:` | Stop Writing Laravel APIs Like This, section 2 |
| HTTP-037 | A Form Request used for an update **MUST** exclude the current record from any `unique` rule with `Rule::unique(...)->ignore($id)`, so a caller can resubmit its own value; `$id` is a cast integer or a validated ULID, never free-form request input. | MUST | http-api / laravel | grep Form Requests named Update* or Edit* with `unique:` or `Rule::unique(` and no `->ignore(` | Stop Writing Laravel APIs Like This, section 4 |
| INT-017 | An exception that wraps a vendor failure **MUST NOT** render the vendor's HTTP status to our client; it **MUST** map to a status of our own (502 for a failed upstream call). | MUST NOT | integrations / laravel | review gateway exceptions and their `statusCode()`; grep a `statusCode` taken from the vendor response | Claude Code Found 14 Rule Breaks in Merged Laravel Code |
| MD-042 | A handler **MUST** dispatch domain events after its transaction has committed, never from inside the transaction closure. | MUST | models-domain / laravel | grep `->dispatch(` or `event(` inside a `transaction(` closure; review events dispatched before the handler leaves the transaction | Why Your Laravel App Is Slow, section 1 |
| PHP-076 | A method that passes request, command or domain data between application or domain classes **MUST NOT** take or return an associative array of fixed named keys; it **MUST** use a typed DTO or value object. A list of same-shaped rows, such as report rows, **MAY** stay an array. | MUST NOT | php-core / php-core | grep parameters typed `array $data`, `$payload` or `$input` on non-boundary methods; same string keys read in two or more classes | Top 20 index item 18; Your Laravel Code Needs More Objects, section 1 |
| PHP-077 | A change **MUST NOT** add an entry to a static-analysis or architecture-test baseline to get a check passing, and a new inline analyser ignore **MUST** carry a stated reason (`// @phpstan-ignore identifier (reason)`). | MUST NOT | php-core / php-core | grep new lines in a baseline file in a diff and `@phpstan-ignore` without a trailing `(reason)`; review the intent | Claude Code Found 14 Rule Breaks in Merged Laravel Code |
| PHP-078 | A project **MUST** run its formatter, static analyzer, architecture check and tests in an automated gate that fails the build on a violation, not only on a developer machine. | MUST | php-core / php-core | review the CI workflow or recipe file for each gate; composer scripts exist for each; analyser level set in the tool config | 7 PHP Code Quality Tools That Pay Off Years Later |
| TEST-018 | A test that asserts on a time-dependent value **MUST** freeze or fake the clock first (`freezeTime()` or `travelTo()`), never compare against a fresh `now()`. | MUST | testing / laravel | grep tests using `now()` or `Carbon::now()` in assertions without `freezeTime`, `travelTo` or `travel` in the same test | Claude Code Found 14 Rule Breaks in Merged Laravel Code |

Firmness: firm HTTP-036, INT-017, MD-042, PHP-077; borderline HTTP-037, PHP-076, PHP-078, TEST-018. Owner decision 3 turns all 8 into candidates; the PR table keeps the firmness column so the owner can decide each.

Overlaps flagged in the PR table:
- HTTP-036 sits next to HTTP-013 (sort and filter columns), HTTP-010 and PERF-001. DATA-018 is the Next.js twin. Open: MUST or SHOULD, http-api or performance; the insight sample itself applies the default in the controller with `sometimes`.
- HTTP-037 sits next to HTTP-009, PHP-059 (unique index) and TEST-009. Its wording must carry the cast-id condition because the Kanon has no route-model binding and the id comes from the route.
- INT-017 sits next to MD-029 (concrete exceptions override the status code, satisfied literally by a pass-through status), INT-002 and SYM-057. Alternative home: a sentence on MD-029 or INT-002 (rewording R8). Only one of the two lands.
- MD-042 sits next to MD-021, ORCH-042, ORCH-026, MD-036 and MD-038. Open: a clarifying sentence on MD-021 instead, and whether an event that implements `ShouldDispatchAfterCommit` is an allowed alternative.
- PHP-076 sits next to ORCH-049, ORCH-020, HTTP-020, INT-006, PHP-033 (candidate, typed objects across an integration boundary), PHP-017 (candidate), MD-033 (array-shape PHPDoc is the accepted mitigation) and DESIGN-001. It merges Top 20 item 18 with Objects section 1. Open: a general rule when MD-033 accepts shaped arrays; it may narrow MD-033, which would make it a rewording item.
- PHP-077 sits next to TYPES-027 and TYPES-039 (Next.js counterparts, already linked to the same insight) and PHP-073. Open: a Kanon rule or a project or CI policy; tool-neutral wording or PHPStan syntax.
- PHP-078 sits next to PHP-073, PHP-077, TYPES-036 (Next.js gate list), TYPES-001, SYM-006 and CF-009. Open: MUST or SHOULD; tool-neutral wording; "CI" must read "automated gate" because the software-factory insight runs gates locally on a clean clone.
- TEST-018 sits next to PHP-041 (candidate, production clock injection) and TEST-003. It has thin support: a findings-table row in one insight and a row in the workflow insight.

The full draft text, check idea and open question per row are in `issue54-candidates.tsv`.

Ideas that did not become candidates (11, listed in the PR with the reason, `issue54-dropped-ideas.tsv`): actor as a plain user id (covered by ORCH-043 and ORCH-021); webhook payload built from `toArray()` (INT-006, ORCH-032 and HTTP-030 cover it); the blanket "model never leaves the handler" idea (moved to rewording R5); Filament `$navigationSort` (style heuristic); a saved-event job must not save its entity (Statamic project rule, the Eloquent case is MD-008); one shared visibility filter for batched queries (Statamic project rule); a config class reads the vendor API key (one table row, INT-005 covers it); rename leftovers (style); rule severity tags (agent workflow); no `make:*` commands (tooling choice); gate order (agent workflow, PHP-078 carries the gate list).

### Framework claims checked against the current docs

| Claim | Result | Source |
|---|---|---|
| `Rule::unique(...)->ignore($id)` | Holds. The docs warn never to pass user-controlled request input, so HTTP-037 carries the cast-id condition | https://laravel.com/docs/13.x/validation |
| `freezeTime()`, `travelTo()`, `travel()` | Hold. `Carbon::setTestNow` is not on that page, so TEST-018 names only the documented helpers | https://laravel.com/docs/13.x/mocking |
| After-commit event dispatch | `ShouldDispatchAfterCommit` on an event and `ShouldQueueAfterCommit` on a queued listener hold. The `$afterCommit` property and `DB::afterCommit` were not seen on the page, so MD-042 names neither | https://laravel.com/docs/13.x/events |
| `// @phpstan-ignore identifier (reason)` | Holds | https://phpstan.org/user-guide/ignoring-errors |
| PHPStan baseline file (`phpstan-baseline.neon`, `--generate-baseline`) | Holds. "The baseline only shrinks" is project policy, not PHPStan | https://phpstan.org/user-guide/baseline |
| Filament `$navigationSort` | Holds; the idea is dropped as house style | https://filamentphp.com/docs/4.x/navigation/overview |

### `kanon/scripts/catalog.test.mjs`

No change. No candidate lands in `orchestration-di`, so the entry-count pin (line 797) and its ID list (lines 799 to 822) stay. The 87-span pin (line 724) counts active entries only. The 33-family pin (line 831) holds because no family is added. HTTP, INT, MD, PHP and TEST families carry no entry-count pin. The 325-ID Next.js pin (line 1385) is not touched. If the owner later revives the dropped actor-id idea as ORCH-050, the 49 pin and the ID list move then.

## Departures (for the owner, no change in this PR)

Nothing is linked to a rule an insight departs from. 12 items plus 1 judged not a departure (`issue54-departures.tsv`):

New items for the new follow-up issue (3, one decision each):
1. (D7) A module tree with command, handler, controller and model flat in the module folder, no action folder (ARCH-005, ARCH-007, ARCH-006). Related to #207 item 1, which covers layer folders only.
2. (D8) The admin panel reaches a module only through commands, queries, read models, enums, exceptions and fact events (ISO-009, ISO-010, FIL-004, FIL-005). Open: is AdminPanel an application namespace (ISO-009 bans the imports) or a module. The ISO-009 pair is a strict `contradicts` and stays unlinked.
3. (D9) A loop over child records moves from the model into a command handler, with one single-target model method built from plain values (ORCH-002, ORCH-003). Related to #204 item 2 and #210 item 1.

Repeats, for comments on the issue that already holds them (7):
- #204: D1 MD-007 and MD-036, reservation-style double write in one transaction (item 13); D2 PERF-006 and MD-010, report built from the injected connection builder (item 14); D6 MD-032 and PHP-030, value objects throw the built-in `InvalidArgumentException` (item 5).
- #210: D3 ORCH-003, pricing or proration rule in its own injected class (item 1); D4 AUTH-006 and AUTH-004, staff gate as a Gate ability string in a Form Request (item 2); D5 ISO-004 and ISO-001, Money and other value objects in a shared namespace (item 4).
- #207: D10 ARCH-005, ARCH-006 and ORCH-019, a Deptrac sample with Controller, Service and Repository layers (item 1). Weak: an illustration inside a tool intro, not design advice. The comment carries it with that note.

Group A, listed in the PR body only (2): D11 the insight calls MVC fine for a CRUD admin panel while the Kanon requires command and handler for every write (ORCH-001, ORCH-047, ARCH-005); D12 the software-factory insight says a project rule wins over a Kanon rule and the PR lists the set-aside rule, which is about the project-first mode and a process rule. Open for D12: whether project-wins is recorded in the catalog or only in the skills.

Not a departure: ORCH-047 on Your Laravel Code Needs More Objects, section 1. The insight orders the steps (typed input at the controller first, the handler last), and section 2 reduces the controller to a dispatch. The pair links on section 2.

## Rewording items

8 items (`issue54-rewording.tsv`), none repeats #208:
- Comment on #211 with the #54 insight links (3): R2 ORCH-032, ORCH-039 and ORCH-028, name queued mailables among queued classes that must not carry a model (#211 item 7); R3 PERF-001, widen from filtering in PHP to aggregating, sorting, limiting and counting in PHP (#211 item 2); R4 ORCH-020, name the Eloquent model as a forbidden handler return (#211 item 6).
- New rewording issue (4): R1 MD-022, allow a small read-only snapshot DTO in an event and drop the reload sentence for that case (related to #208 item 4, which goes the other way for events that cross modules); R5 the blanket form "a model must not leave the handler that loaded it" across ORCH-032, ORCH-043 and MD-022 (the queued part repeats #211 item 7; it clashes with HTTP-020); R6 HTTP-015, name `$request->all()` and `$request->input()` spread into `create()` or `fill()`; R7 ARCH-005, say what an internal slice with no HTTP surface contains.
- Held (1): R8 INT-002 and MD-029, a sentence that a vendor failure never renders the vendor status. It goes into the new issue only if the owner rejects candidate INT-017.

## Unlinked pairs (listed in the PR)

63 pairs stay unlinked, 66 rows (`issue54-unlinked-v2.tsv`; a pair can span several sections): 26 rows are incidental sample-code style, listed with the snippet detail and no departure (decision 2); 37 are strict drops (the insight mentions the topic only in passing), of which 2 are the owner's drop of 2026-12-10 (PHP-073 on the PHP books insight, PHP-036 on the tools insight); 3 are strict `contradicts` rows (ISO-009 on the 14 rule breaks insight, and PERF-006 on the Top 20 index and on the Slow insight; the last two repeat #204 item 14, per #53 decision 8).

## Points that yield nothing (listed in the PR with the reason)

103 ideas (`issue54-noyield.tsv`), by reason: agent workflow, not a code rule 38; process advice 18; design heuristic with no code form 10; framing or overview 7; tool choice or tool detail 6; already covered by an existing entry 6; weak in the insight 5; style heuristic 3; reading list 3; passing mention 2; benefit claim with no rule form 2; framework fact 1; sample conforms with no stated point 1; definition or comparison 1.

Insight coverage (`issue54-insight-coverage.tsv`, all 14 insights):
- With links: Top 20 index 23, Unmaintainable 18, Objects 12, APIs 8, Slow 8, replace-make 6, 14 rule breaks 3, plan insight 2, rulebook insight 1, 7 tools 1.
- Hosting candidates: Top 20 and Objects (PHP-076), APIs (HTTP-036, HTTP-037), 14 rule breaks (INT-017, PHP-077, TEST-018), Slow (MD-042), 7 tools (PHP-078).
- No link, with the reason: "My Claude Code Workflow for Laravel, From Idea to Merged PR" (workflow overview; its rule content sits in the part 3, 5 and 6 insights, and its 9 listed ideas are passing mentions or workflow); "Building a Software Factory With Claude Code" (agent factory process: claims, labels, stops, evidence; one owner question, D12); "Claude Code Rules: Split Your CLAUDE.md by Path" (how to split rule files; its rule ideas are Statamic project rules, and the MD-010 pair was dropped as a different rule); "The PHP Books That Changed How I Build Software" (a reading list; the one candidate link, PHP-073, was dropped by the owner as a blurb).

## Follow-up issues (filed when the PR opens)

1. New issue: "Kanon: settle where the insights depart from active rules", with D7, D8 and D9. codyssey.dev links only.
2. New issue: reword active entries, owner's call on each: R1, R5, R6, R7 (R8 only if INT-017 is rejected).
3. Comment on #204: D1, D2 and D6 with their #54 insight links.
4. Comment on #210: D3, D4 and D5 with their #54 insight links.
5. Comment on #207: D10 with its link, marked weak.
6. Comment on #211: R2, R3 and R4 with their #54 insight links.
7. Comment on #205: the entries whose insight has a usable bad and good pair (`issue54-examples.tsv`: 44 rows, 41 distinct entries, of which 38 active, 2 candidate-status that exist today (PHP-016, PHP-026) and 4 proposed candidates (HTTP-036, HTTP-037, PHP-076, MD-042); the MD-042 pair was not re-read, so the comment checks the Slow section 1 code first). The Top 20 index rows have no code pair.

## Overlap with other open work

`gh pr list --repo codysseydev/codyssey-skills --state open --json number,title,headRefName,files` on 2026-12-10 shows three PRs:
- #324 "Point SYM-001 at php-kanon as the home of php-core.md" (`fix/308-sym-001-php-kanon-skill`) touches `kanon/catalog/symfony.json`, `kanon/scripts/fixtures/symfony.base.md` and `kanon/symfony-kanon/references/symfony.md`. This PR edits none of those files, so there is no conflict. Both change `kanon/catalog/`, so after #324 merges, `origin/main` is merged into this branch (never a rebase) and every gate runs again.
- #233 (factory-onboard, `factory/169`) and #231 (playbooks, `factory/163`) touch nothing under `kanon/`.
- No open PR touches `kanon/scripts/`. #48 works in `kanon/kanon-compile/`, which this run does not touch. Later issues of the series run after this one.

## Acceptance evidence

1. Every one of the 14 insights is linked, hosts a candidate, or is listed with its reason (`issue54-insight-coverage.tsv`); every departure, rewording item and unlinked pair is listed.
2. Every candidate has a source link, a proposed keyword and a family; TEST-018 is the ID, not TEST-017.
3. `git diff origin/main -- kanon/catalog` shows added `sources` lines on existing entries and new `status: candidate` entries only; no `keyword`, `rule` or `items` line changes.
4. `node kanon/scripts/catalog.mjs generate` leaves every `references/*.md` and `detect.json` unchanged while the candidates stay `candidate`.
5. Every linked URL uses the form `<Title> <URL>`, the URL matches the MCP `slug` for that insight, and the title matches the MCP `title`; all 14 insights are `published` on the day of the PR.
6. Counts match: 82 links on 52 entries (49 active, 3 candidate-status with 5 links on PHP-010, PHP-016 and PHP-026), 8 families, 21 double links, 8 candidates (4 firm, 4 borderline), 11 dropped ideas, 8 rewording items (3 for #211, 4 for the new issue, 1 held), 12 departures plus 1 not a departure (7 repeats, 3 new, 2 group A), 63 unlinked pairs (66 rows), 103 no-yield ideas, 4 insights with 0 links.
7. `catalog.test.mjs` is unchanged and passes with the pins at lines 724, 797 and 831 as measured.

## Gates

Every check in `.factory/recipe.yml` on main at PR time (21 checks after the `kanon-compile-deps` setup step), run in the worktree and then from a clean clone at the pushed head with `factory/factory-onboard/scripts/prove-recipe.py`, including `kanon-catalog-check` (`catalog.mjs check --base origin/main`), `kanon-catalog-tests`, `kanon-pr-audit-tests`, `kanon-codebase-audit-tests`, `kanon-drift-tests`, `kanon-compile-tests` and `kanon-compile-prove`. The change touches `kanon/catalog/*.json`, so it is tier 3: one independent diff review on the default model. No Kanon audit: the repo has no PHP. No diagram, event model or board: internal data change.

Estimate: ~360 changed lines, tests included.

## Out of scope

- Rule wording or keyword changes to active entries (rewording issue and the #211 comment).
- Examples (comment on #205).
- The departures themselves (new departures issue and the comments on #204, #207, #210).
- Removing the existing insight links that fail the strict bar (MUTATION-001, STRUCT-014).
- Any change to `kanon/kanon-compile/` (#48) or to `kanon/scripts/`.
- The 11 insight drafts in the vault that are not in the Codyssey catalog, and the project briefs (later issues of the series).
