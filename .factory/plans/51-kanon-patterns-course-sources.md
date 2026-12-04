# Plan for #51, link the Patterns and Principles course as sources

Issue codysseydev/codyssey-skills#51. Base origin/main 8d3e7be (includes #50, PR #190). Branch `claude/magical-feynman-a51001`. Kind: feature.

Approved by the owner on 2026-12-04, with the four decisions below.

## Goal

Each rule-shaped idea in the 45 lessons of the course "Building Maintainable PHP Applications: Patterns and Principles" is either linked as a `sources` entry on the catalog rule it backs, proposed as a `status: candidate` entry, listed as a departure from an active rule, or listed with the reason it yields nothing. No active entry's `keyword`, `rule` or `items` changes without the owner's decision.

## Owner decisions taken before the plan (2026-12-04)

1. Link scope: every entry a lesson gives a concrete point or fix for. That covers active entries, the php-core candidates PHP-009 to PHP-047, and the Laravel or Symfony overlay where the lesson shows that framework's code.
2. Candidates: firm rules only, merged across lessons. Every dropped idea is listed with its reason.
3. Departures: listed in the PR, nothing linked to the rule departed from, no rewording. The real disagreements go into one follow-up issue.
4. Examples: none in this PR. A follow-up issue adds fresh bad and good examples for the #50 and #51 sources, proven by `kanon-compile-prove`.

## Measured on origin/main 8d3e7be

- Codyssey MCP, 2026-12-04: the course and all 45 lessons are `published`, `access_level: free`. No item is scheduled, so no vault source is read and there is no unpublished list to approve.
- Lesson URL form: `https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/<lesson-slug>`. It is the `url` the MCP `search` returns, and the form already used on 30 entries (from #62 and #137).
- The catalog holds 383 entries. Highest IDs: ARCH-016, AUTH-009, FIL-015, HTTP-033, INT-015, ISO-016, MD-037, ORCH-039, PERF-006, PERS-012, PHP-048, REL-001, SYM-122, TEST-016. PHP-009 to PHP-047 are `status: candidate` (from #137).
- `catalog.mjs` never reads `sources` and skips non-active entries in `generate` (line 159), so links and candidates leave every reference file unchanged. `check --base` fails only when an ID present at the merge base is gone.
- `catalog.test.mjs:694-704` pins `orchestration-di` at 39 entries in a fixed ID order. No other family is pinned.
- `compile.mjs:65` reads only `checks` items with `tool: "PHPArkitect"`, from entries of any status, and `prove` runs them. A candidate's check idea therefore uses `tool: "grep"` or `"review"` with `status: "draft"` (#50 decision 3). A PHPArkitect idea goes in the `coverage` text.
- Laravel 13.x requires PHP ^8.3 and Symfony 8.0 requires PHP 8.4 or newer (their `composer.json`), so `#[\Override]` (PHP 8.3) is available on every stack the Kanon covers.
- Laravel 13.x source, checked for the framework-specific candidates: `Bus\Dispatcher::pipeThrough()` replaces the pipe list (`Dispatcher.php:328-333`); `config/cache.php` has `serializable_classes`, read in `CacheManager.php:473` and passed to `unserialize()` as `allowed_classes`; `ShouldQueueAfterCommit` applies to queued listeners (`Events/Dispatcher.php:754`); `Illuminate\Queue\Middleware\FailOnException` is job middleware, and no attribute of that name exists; `scoped()` instances are forgotten between queue jobs (`QueueServiceProvider.php:267`).
- The lesson-by-lesson mapping is in the run notes (`issue51-map-G1.tsv` to `issue51-map-G7.tsv`, `issue51-links-final.tsv`, `issue51-candidates.tsv`, `issue51-departures.tsv`, `issue51-noyield.tsv`, `issue51-unlinked-departures.tsv` in the shared notes folder). This plan is their summary.

## Changes

### `kanon/catalog/*.json`: sources on matched entries

159 entries get 338 new lesson links, 35 of them on the php-core candidates. 22 links to this course already exist (from #62 and #137) and are not added twice. `sources` goes where the schema lists it, after `examples` and before `lane_note`, `duplicate_of` and `status`; an entry with `sources` gets the URL appended. The PR lists every linked entry with its lessons.

Two lessons get no link and are listed with their reason: `introduction-tools-not-rules` (framing only) and `mutation-testing` (Infection is an optional tool; its exact-assertion point is already TEST-007).

### `kanon/catalog/*.json`: candidate entries

27 candidates, each with `status: candidate`, the proposed keyword, the family, a `checks` item (`tool` `grep` or `review`, `status: draft`) and the lesson links. The wording below is a draft. The owner approves, edits or rejects each one in the PR, and only then do approved ones become `active` and the references get regenerated.

| ID | Proposed rule (draft) | Keyword | Family / scope | Check idea | Lessons |
|---|---|---|---|---|---|
| ORCH-040 | A production class **MUST NOT** receive the container itself (`Container`, `ContainerInterface`) in its constructor. | MUST NOT | orchestration-di / laravel | grep constructors for `Container $` | dependency-injection-vs-service-location |
| ORCH-041 | A class bound as a container singleton **MUST NOT** hold per-request or per-job state; such a class is bound with `scoped()`. | MUST NOT | orchestration-di / laravel | review `singleton(` bindings | the-singleton-pattern |
| ORCH-042 | A queued listener **MUST** implement `ShouldQueueAfterCommit`, so it never runs before the transaction commits. | MUST | orchestration-di / laravel | grep listeners implementing `ShouldQueue` | domain-events, event-bus |
| ORCH-043 | A command or query object **MUST NOT** carry an Eloquent model; it carries ids, scalars and value objects. | MUST NOT | orchestration-di / laravel | grep model types in command and query properties | command-pattern-commands-and-command-handlers |
| ORCH-044 | All pipes of one bus **MUST** be registered in a single `pipeThrough()` call, because each call replaces the list. | MUST | orchestration-di / laravel | grep `pipeThrough(` call sites | command-bus |
| ORCH-045 | Every class stored in the cache, nested classes included, **MUST** be listed in `cache.serializable_classes`. | MUST | orchestration-di / laravel | review cached DTOs against the config | query-bus |
| ORCH-046 | A queued job **MUST** fail at once on a domain failure a retry cannot fix (the `FailOnException` job middleware) and let infrastructure errors propagate so the queue retries. | MUST | orchestration-di / laravel | review job `handle()` catch blocks | exception-handling-as-design |
| HTTP-034 | A register or sign-in endpoint **MUST NOT** reveal whether an email exists: a taken and a new email get the same status and body. | MUST NOT | http-api / laravel | review, feature test comparing both responses | result-pattern |
| SYM-123 | A repository **SHOULD** cover one aggregate (root plus children), not one table. | SHOULD | symfony / symfony | review | the-repository-pattern |
| PHP-049 | A class **MUST** be `final` unless the framework needs a base class or it is built as an extension point. | MUST | php-core / php-core | grep `^class ` in app code | composition-vs-inheritance |
| PHP-050 | A method that overrides a parent method **MUST** carry `#[\Override]`. | MUST | php-core / php-core | review; PHPStan or PHPCS rule | composition-vs-inheritance |
| PHP-051 | A class **MUST NOT** extend a vendor class to override its protected internals; use the documented extension point or wrap it. | MUST NOT | php-core / php-core | review | composition-vs-inheritance |
| PHP-052 | Date-time values held by domain objects, DTOs and events **MUST** be immutable types (`DateTimeImmutable`, `CarbonImmutable`). | MUST | php-core / php-core | grep `Carbon` and `DateTime` type hints | immutable-objects |
| PHP-053 | Code **MUST NOT** null-check or type-check a value its declared non-nullable type already guarantees. | MUST NOT | php-core / php-core | review; PHPStan always-true checks | guard-clauses-and-defensive-programming |
| PHP-054 | `assert()` **MUST NOT** enforce a business rule or input check, because production compiles it out. | MUST NOT | php-core / php-core | grep `assert(` in production code | guard-clauses-and-defensive-programming |
| PHP-055 | A precondition **MUST NOT** be left as a comment ("caller must ensure"); a guard or a type enforces it. | MUST NOT | php-core / language-agnostic | grep `caller must`, `must ensure` | guard-clauses-and-defensive-programming |
| PHP-056 | Code **MUST NOT** swallow an exception: no empty `catch`, no catch that only logs and carries on, no catch of `Throwable` or `Exception` it cannot act on. | MUST NOT | php-core / language-agnostic | grep `catch (\Throwable`, `catch (\Exception`, empty catch | exception-handling-as-design, guard-clauses-and-defensive-programming |
| PHP-057 | An exception thrown from a `catch` **MUST** pass the caught exception as `previous`. | MUST | php-core / php-core | grep `throw new` inside `catch` | exception-handling-as-design |
| PHP-058 | A repository or gateway **MUST** translate a framework or vendor exception for a domain concept into a named domain exception; domain and application code **MUST NOT** catch the framework or vendor exception. | MUST | php-core / php-core | review; PHPArkitect idea in coverage | domain-exceptions-vs-framework-exceptions |
| PHP-059 | Uniqueness **MUST** be guaranteed by a unique index, and the insert **MUST** translate the duplicate-key violation into a domain exception; a lookup first is a convenience only. | MUST | php-core / php-core | review migrations and insert sites | domain-exceptions-vs-framework-exceptions, input-validation-vs-domain-validation, result-pattern |
| PHP-060 | A `match` over an enum or a set of result variants **MUST NOT** have a `default` arm. | MUST NOT | php-core / php-core | grep `default =>` | result-pattern, the-state-pattern |
| PHP-061 | A service class **MUST** be stateless: no mutable state kept between calls. | MUST | php-core / php-core | review | the-service-pattern |
| PHP-062 | A Null Object **MUST NOT** stand in where absence is a real problem (payments, authorization). | MUST NOT | php-core / php-core | review `Null*` classes | the-null-object-pattern |
| PHP-063 | A listener **MUST NOT** call another listener; ordered or all-or-nothing work stays in the handler. | MUST NOT | php-core / php-core | review; PHPArkitect idea in coverage | domain-events |
| PHP-064 | A handler **MUST NOT** call another handler; use cases chain through an event. | MUST NOT | php-core / php-core | review; PHPArkitect idea in coverage | command-pattern-commands-and-command-handlers |
| PHP-065 | A query handler **MUST NOT** load entities through the write repository, and a command handler **MUST NOT** use read DTOs to decide. | MUST NOT | php-core / php-core | review; PHPArkitect idea in coverage | cqrs-separate-models-for-reads-and-writes, queries-and-query-handlers |
| PHP-066 | A test **SHOULD** assert outcomes through a fake or spy, not call counts or private methods; a mock fits only when the call sequence is the contract. | SHOULD | php-core / php-core | grep `expects($this->once())`, `shouldReceive` | test-doubles-mocks-stubs-fakes-and-spies, test-driven-development, testing-pyramid |

PHP-055 and PHP-056 are the first entries with `scope: language-agnostic`; the schema allows it and nothing reads `scope` yet. IDs take the next free number per family, computed again at build time and after any merge of main.

### `kanon/scripts/catalog.test.mjs`

The ID list at lines 694-704 gains ORCH-040 to ORCH-046 at their positions in file order, and the count goes from 39 to 46. Nothing else changes.

## Departures (for the owner, no change in this PR)

Nothing is linked to a rule a lesson departs from. 33 lesson-to-entry pairs where a lesson both backs and departs from the same entry are left unlinked (listed in `issue51-unlinked-departures.tsv` and in the PR).

Group A: the course calls a pattern optional where the Kanon requires it. Canon-first by design, listed only:

- Command and query bus optional (ARCH-009, SYM-002, SYM-024).
- Command and handler optional for a simple write (ARCH-005, ARCH-016).
- Query object optional (ARCH-005).
- Read and write split optional (MD-015).
- Repository interface in front of persistence, which the Laravel Kanon does not use (MD-006, ORCH-003, MD-010, ORCH-006).
- Service location tolerated in scripts, `Log::` a judgment call (ORCH-008, PHP-001).

Group B: the course shows different code. These go into the follow-up issue, one decision each:

1. Command handlers return `void` and the caller makes the id (ORCH-020, PHP-008; SYM-017 already agrees). The course itself returns a result in `result-pattern`.
2. Eloquent model as a persistence object only, rules on a separate plain domain object (MD-006, ORCH-003).
3. HTTP mapping of domain exceptions centralized in `bootstrap/app.php` (MD-029, AUTH-004).
4. Custom not-found exception from the repository instead of `findOrFail()` (MD-030, ORCH-006).
5. Value objects throw `InvalidArgumentException` (MD-032, PHP-030).
6. An injected PSR-20 clock instead of `CarbonImmutable::now()` (ORCH-008, PHP-041).
7. Project-owned Mailer and event dispatcher interfaces with a hand-written spy instead of `Event::fake()` (ORCH-008, ORCH-028, TEST-011).
8. Framework-free tests of handlers with in-memory fakes (TEST-002, TEST-011), and a model-method test on the Laravel `TestCase` (TEST-002).
9. Doctrine `flush()` in the repository or handler, and no `doctrine_transaction` middleware (SYM-027, SYM-083, SYM-014).
10. A synchronous payment capture inside the handler's transaction (INT-014, ORCH-029, SYM-091).
11. The entity records its own events and the handler releases them (ORCH-026, MD-021).
12. Retry in a decorator above the adapter (INT-007).
13. Two entities saved in one handler transaction (MD-007).
14. A query handler reads through an injected `ConnectionInterface` (MD-010).
15. Query caching in a bus pipe instead of a `Cached{Handler}` decorator (ORCH-033), with key and TTL literals on the query (ORCH-034, SYM-008) and the role in the cache key (ORCH-035).
16. A separate `Illuminate\Bus\Dispatcher` instance for queries (ARCH-009 maps every command and query with `Bus::map`). Drafted as a candidate, moved here because it contradicts ARCH-009.
17. A DTO chain warning (one DTO per use case) against the slice's Request, Command and Result (ARCH-005, SYM-010).
18. A handler still guarding with `if canCancel()` before `cancel()` (ORCH-005, PHP-019).
19. A domain service that reads from several modules and imports another module (MD-006, ISO-001, SYM-064).
20. Pure-data singletons or static registries called defensible (PHP-002).
21. A pipeline class injecting the container (PHP-001, ORCH-008).
22. The DAMA test bundle named in passing (SYM-110).

Five entries already cite a lesson that departs from them (links from #62 and #137): PHP-041 and dependency-injection-vs-service-location, SYM-002 and command-bus, SYM-024 and query-bus, SYM-083 and the-repository-pattern, SYM-110 and testing-pyramid. They stay as they are and are named in the follow-up issue.

## Points that yield nothing (listed in the PR with the reason)

132 points, by reason: optional tool or tool detail 45, design heuristic or principle with no code form 31, process advice 16, definition or comparison 15, merged into a candidate 10, weak in the lesson 9, already covered by an existing entry 5 (PHP-008, ORCH-035, PHP-040, PHP-042, TEST-007), incidental sample-code style 1 (the lessons' `test_` prefixes, `$casts` property, unnamed route and Form Request without `authorize()` are trimmed snippets, not ideas).

## Follow-up issues (filed when the PR opens)

1. Kanon: settle the departures found in the Patterns and Principles course (group B above, plus the five existing links).
2. Kanon: add bad and good examples for the #50 and #51 sources, proven by `kanon-compile-prove`.

Both bodies follow the public-repo rule: codyssey.dev links only, no lesson text.

## Overlap with other open work

No open PR touches `kanon/` (only PR #177, the run-now dispatcher, is open). #52 to #57 run after this one.

## Acceptance evidence

1. Every lesson is linked from at least one entry or listed in the PR with its reason, and every departure is listed.
2. Every candidate has a source link, a proposed keyword and a family.
3. `git diff origin/main -- kanon/catalog` on entries active before the owner's decisions shows only added `sources` lines.
4. `node kanon/scripts/catalog.mjs generate` leaves every `references/*.md` unchanged while candidates are `candidate`; after the owner's decisions the references change by exactly the activated entries.
5. Every linked URL matches the MCP `url` for that lesson, and its status is `published` on the day of the PR.

## Gates

Every check in `.factory/recipe.yml` on main at PR time, run in the worktree and then from a clean clone at the pushed head (`prove-recipe.py`). No Kanon audit: the repo has no PHP. Diagrams: no trigger fired. Event model and boards: none, internal data change.

## Out of scope

- Rule wording or keyword changes to active entries.
- Examples (follow-up issue 2).
- The departures (follow-up issue 1).
- The Foundations and Architectures courses (#52), the Laravel Best Practices course (#53), insights (#54), project briefs (#55 to #57).

## Owner decisions on candidates (2026-12-04)

All 27 candidates are approved as drafted, with the keyword shown in the candidate table, and are now `status: active`. The owner gave the decisions in the Claude session; the PR comment records them. No wording edits, no rejections. The references and `detect.json` are regenerated.
