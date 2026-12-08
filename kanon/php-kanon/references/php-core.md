<!-- Generated from kanon/catalog/php-core.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# PHP Core

Applies to: every PHP class, production code and tests, whatever the framework. These rules hold in Laravel and Symfony alike; framework overlays name the framework-specific calls (`orchestration-di.md` for Laravel, the `symfony-kanon` skill's `references/symfony.md` for Symfony).

Lane boundaries: this family owns the plain-PHP file shape (`strict_types`, `final readonly`, constructor promotion) for every framework, in its File shape section; `orchestration-di.md` owns the Laravel calls (`app()`, `resolve()`, facades, helpers) and the Laravel-only file kinds (migrations, factories, config).

## Dependencies

- `PHP-001` Production classes **MUST NOT** locate services at runtime; dependencies come through the constructor. A located dependency is hidden from the constructor signature, so readers and tests cannot see what the class needs. Overlays: Laravel `app()` / `resolve()` (`orchestration-di.md`), Symfony `$container->get()` (`symfony-kanon`).
- `PHP-002` Classes **MUST NOT** implement static `getInstance()` singletons; shared instances **MUST** be registered in the container. A container singleton binding (`$this->app->singleton(...)` in a service provider, as `integrations.md` does for connectors) is the sanctioned form, not the banned pattern.
- `PHP-003` A class **SHOULD NOT** extend another class only to reuse one of its methods; inject the collaborator instead.
- `PHP-004` An optional collaborator **MAY** be replaced with a Null Object implementing the same interface instead of null checks in every method.

## Control flow

- `PHP-005` Preconditions **SHOULD** be handled with early-return guard clauses instead of nested ifs.
- `PHP-006` Code **SHOULD NOT** chain through several objects to reach a value (`a->b()->c()->d()`); ask the nearest object for what you need.
- `PHP-053` Code **MUST NOT** null-check or type-check a value its declared non-nullable type already guarantees.
- `PHP-054` `assert()` **MUST NOT** enforce a business rule or input check, because production compiles it out.
- `PHP-055` A precondition **MUST NOT** be left as a comment ("caller must ensure"); a guard or a type enforces it.
- `PHP-056` Code **MUST NOT** swallow an exception: no empty `catch`, no catch that only logs and carries on, no catch of `Throwable` or `Exception` it cannot act on.
- `PHP-057` An exception thrown from a `catch` **MUST** pass the caught exception as `previous`.
- `PHP-060` A `match` over an enum or a set of result variants **MUST NOT** have a `default` arm.

## Immutability

- `PHP-007` A readonly class **SHOULD** hold immutable collections or copies, not mutable objects that callers can change. `readonly` only freezes the property, not the object behind it.
- `PHP-052` Date-time values held by domain objects, DTOs and events **MUST** be immutable types (`DateTimeImmutable`, `CarbonImmutable`).

## Commands and queries

- `PHP-008` A method **SHOULD NOT** both change state and return data for display. A command **MAY** return the id it created or the outcome or decision of the change (see the handler Result DTO rule in `orchestration-di.md` and the command/query slices in `architecture.md`).
- `PHP-064` A handler **MUST NOT** call another handler; use cases chain through an event.
- `PHP-065` A query handler **MUST NOT** load entities through the write repository, and a command handler **MUST NOT** use read DTOs to decide.

## Naming

## File shape

- `PHP-049` A class **MUST** be `final` unless the framework needs a base class or it is built as an extension point.
- `PHP-050` A method that overrides a parent method **MUST** carry `#[\Override]`.
- `PHP-051` A class **MUST NOT** extend a vendor class to override its protected internals; use the documented extension point or wrap it.

## Domain model

- `PHP-048` Numbers with a domain meaning (page size, thresholds, formula factors, lock and retry timings) **SHOULD** be named constants, not bare literals.
- `PHP-061` A service class **MUST** be stateless: no mutable state kept between calls.
- `PHP-062` A Null Object **MUST NOT** stand in where absence is a real problem (payments, authorization).
- `PHP-067` A template **MUST NOT** restate a business rule; it **MUST** ask the domain object (`$reservation->canBeCancelled($now)`) or show a value the handler or read model already decided.
- `PHP-068` Business code **MUST NOT** branch on a specific row id; per-customer behaviour **MUST** come from a stored attribute, capability or setting.

## Boundaries and integrations

- `PHP-058` A repository or gateway **MUST** translate a framework or vendor exception for a domain concept into a named domain exception; domain and application code **MUST NOT** catch the framework or vendor exception.
- `PHP-059` Uniqueness **MUST** be guaranteed by a unique index, and the insert **MUST** translate the duplicate-key violation into a domain exception; a lookup first is a convenience only.
- `PHP-072` In a codebase being migrated, a new capability **MUST** be built as a new slice in a module folder in the target shape; code for it **MUST NOT** be added to legacy service classes, fat controllers, or a model that already carries unrelated responsibilities (no new feature method on the god model).
- `PHP-073` The module boundaries (ISO-001, ISO-002) **MUST** be enforced by an automated architecture check (PHPArkitect or Deptrac) that fails the build on a forbidden cross-module import; each permitted exception **MUST** be listed in that check's configuration.
- `PHP-074` In a codebase being migrated, replacing a legacy route or operation with a new slice **SHOULD** sit behind a feature flag that defaults to the legacy path, with one class (or route entry) that decides old or new, so that rolling back is a flag flip.
- `PHP-075` In a codebase being migrated, once a new slice carries 100% of traffic and is stable, the legacy path, its flag and the code only that path called **MUST** be deleted; a legacy route or method **MUST NOT** be kept alive 'just in case' after its replacement is live.

## Input and authorization

- `PHP-070` A check that needs stored state beyond a field's own `unique` or `exists` rule (room availability, overlapping bookings) **MUST NOT** run in the request layer; it **MUST** run in the handler or entity that every entry point calls.

## Time and caching

## Events

- `PHP-063` A listener **MUST NOT** call another listener; ordered or all-or-nothing work stays in the handler.

## Testing

- `PHP-066` A test **SHOULD** assert outcomes through a fake or spy, not call counts or private methods; a mock fits only when the call sequence is the contract.
- `PHP-071` In a codebase being migrated, legacy code without tests **SHOULD** get characterization tests that pin its current behavior, including odd or buggy cases, before any of it is moved or restructured; the tests **SHOULD** stay green through the move.
