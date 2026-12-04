# PHP Core

Applies to: every PHP class, production code and tests, whatever the framework. These rules hold in Laravel and Symfony alike; framework overlays name the framework-specific calls (`orchestration-di.md` for Laravel, the `symfony-kanon` skill's `references/symfony.md` for Symfony).

Lane boundaries: this family owns the plain-PHP file shape (`strict_types`, `final readonly`, constructor promotion) for every framework, in its File shape section; `orchestration-di.md` owns the Laravel calls (`app()`, `resolve()`, facades, helpers) and the Laravel-only file kinds (migrations, factories, config).

## Dependencies

- Production classes **MUST NOT** locate services at runtime; dependencies come through the constructor. A located dependency is hidden from the constructor signature, so readers and tests cannot see what the class needs. Overlays: Laravel `app()` / `resolve()` (`orchestration-di.md`), Symfony `$container->get()` (`symfony-kanon`).
- Classes **MUST NOT** implement static `getInstance()` singletons; shared instances **MUST** be registered in the container. A container singleton binding (`$this->app->singleton(...)` in a service provider, as `integrations.md` does for connectors) is the sanctioned form, not the banned pattern.
- A class **SHOULD NOT** extend another class only to reuse one of its methods; inject the collaborator instead.
- An optional collaborator **MAY** be replaced with a Null Object implementing the same interface instead of null checks in every method.

## Control flow

- Preconditions **SHOULD** be handled with early-return guard clauses instead of nested ifs.
- Code **SHOULD NOT** chain through several objects to reach a value (`a->b()->c()->d()`); ask the nearest object for what you need.
- Code **MUST NOT** null-check or type-check a value its declared non-nullable type already guarantees.
- `assert()` **MUST NOT** enforce a business rule or input check, because production compiles it out.
- A precondition **MUST NOT** be left as a comment ("caller must ensure"); a guard or a type enforces it.
- Code **MUST NOT** swallow an exception: no empty `catch`, no catch that only logs and carries on, no catch of `Throwable` or `Exception` it cannot act on.
- An exception thrown from a `catch` **MUST** pass the caught exception as `previous`.
- A `match` over an enum or a set of result variants **MUST NOT** have a `default` arm.

## Immutability

- A readonly class **SHOULD** hold immutable collections or copies, not mutable objects that callers can change. `readonly` only freezes the property, not the object behind it.
- Date-time values held by domain objects, DTOs and events **MUST** be immutable types (`DateTimeImmutable`, `CarbonImmutable`).

## Commands and queries

- A method **SHOULD NOT** both change state and return data for display. A command **MAY** return the id it created or the outcome or decision of the change (see the handler Result DTO rule in `orchestration-di.md` and the command/query slices in `architecture.md`).
- A handler **MUST NOT** call another handler; use cases chain through an event.
- A query handler **MUST NOT** load entities through the write repository, and a command handler **MUST NOT** use read DTOs to decide.

## Naming

## File shape

- A class **MUST** be `final` unless the framework needs a base class or it is built as an extension point.
- A method that overrides a parent method **MUST** carry `#[\Override]`.
- A class **MUST NOT** extend a vendor class to override its protected internals; use the documented extension point or wrap it.

## Domain model

- Numbers with a domain meaning (page size, thresholds, formula factors, lock and retry
  timings) **SHOULD** be named constants, not bare literals.
- A service class **MUST** be stateless: no mutable state kept between calls.
- A Null Object **MUST NOT** stand in where absence is a real problem (payments, authorization).

## Boundaries and integrations

- A repository or gateway **MUST** translate a framework or vendor exception for a domain concept into a named domain exception; domain and application code **MUST NOT** catch the framework or vendor exception.
- Uniqueness **MUST** be guaranteed by a unique index, and the insert **MUST** translate the duplicate-key violation into a domain exception; a lookup first is a convenience only.

## Input and authorization

## Time and caching

## Events

- A listener **MUST NOT** call another listener; ordered or all-or-nothing work stays in the handler.

## Testing

- A test **SHOULD** assert outcomes through a fake or spy, not call counts or private methods; a mock fits only when the call sequence is the contract.
