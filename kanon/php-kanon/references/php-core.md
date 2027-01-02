<!-- Generated from kanon/catalog/php-core.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# PHP Core

Applies to: every PHP class, production code and tests, whatever the framework. These rules hold in Laravel and Symfony alike; framework overlays name the framework-specific calls (`orchestration-di.md` for Laravel, the `symfony-kanon` skill's `references/symfony-di.md` for Symfony).

Lane boundaries: this family owns the plain-PHP file shape (`strict_types`, `final readonly`, constructor promotion) for every framework, in its File shape section; `orchestration-di.md` owns the Laravel calls (`app()`, `resolve()`, facades, helpers) and the Laravel-only file kinds (migrations, factories, config).

## Dependencies

- `PHP-001` Production classes **MUST NOT** locate services at runtime; dependencies come through the constructor. A located dependency is hidden from the constructor signature, so readers and tests cannot see what the class needs. Overlays: Laravel `app()` / `resolve()` (`orchestration-di.md`), Symfony `$container->get()` (`symfony-kanon`).
- `PHP-002` Classes **MUST NOT** implement static `getInstance()` singletons; shared instances **MUST** be registered in the container. A container singleton binding (`$this->app->singleton(...)` in a service provider, as `integrations.md` does for connectors) is the sanctioned form, not the banned pattern.
- `PHP-003` A class **SHOULD NOT** extend another class only to reuse one of its methods; inject the collaborator instead.
- `PHP-004` An optional collaborator **MAY** be replaced with a Null Object implementing the same interface instead of null checks in every method.

## Control flow

- `PHP-005` Preconditions **SHOULD** be handled with early-return guard clauses instead of nested ifs. An `if`/`else` where one branch returns or throws is written as an early-return guard. A fallback chain written with nested `if` statements, or with `if` statements joined by `else` or `elseif`, where every branch returns a value counts too: write it as a sequence of guards (separate `if` statements that each return).
- `PHP-006` Code **SHOULD NOT** chain through several objects to reach a value (`a->b()->c()->d()`); ask the nearest object for what you need. A chain of two links or more after an injected container counts as well (`$this->container->fines->openFor($reader)`), and so does one after a service registry or a service locator. A service registry or service locator is an object that hands out services of different kinds by class name or id. A property (also one read through `__get()`), a method call and an array offset (`$this->container->settings['loan.days']`) are each a link. A static accessor that returns the current context or container counts as the container (`LibraryContext::current()->journal()->record($loan)`). Two uses of a container are not covered. The first is registering or configuring services on the container in wiring code (`$container->parameters()->set('loan.days', 21)`). The second is fetching one service by its class name or id, with a call such as `get()` or `make()` or with an array offset, directly on the container in wiring code or in a test, or directly on a closed service locator (one limited to a declared list of services): the fetched service is then the first object of the chain. Wiring code is a service provider, a container configuration file, a compiler pass, a bundle extension, or the bootstrap file that builds the container; a file of helper functions is not. A property of the container is always a link. A two-link chain between plain objects does not count. A chain is not a violation when every link after the first object returns an immutable value (a value object, `DateTimeImmutable`, `DateTimeZone` or another standard-library value type), or when it is a fluent builder that returns itself.
- `PHP-053` Code **MUST NOT** null-check or type-check a value its declared non-nullable type already guarantees.
- `PHP-054` `assert()` **MUST NOT** enforce a business rule or input check, because production compiles it out.
- `PHP-057` An exception thrown from a `catch` **MUST** pass the caught exception as `previous`. Rethrowing the caught exception itself, or an exception it already wraps (such as a framework wrapper's cause), unchanged, does not count as throwing from a `catch`, because an existing exception cannot take a new `previous`.
- `PHP-060` A `match` over an enum or a set of result variants **MUST NOT** have a `default` arm.

## Immutability

- `PHP-007` A readonly class **SHOULD** hold immutable collections or copies, not mutable objects that callers can change. `readonly` only freezes the property, not the object behind it.
- `PHP-052` Date-time values held by domain objects, DTOs and events **MUST** be immutable types (`DateTimeImmutable`, `CarbonImmutable`).

## Commands and queries

- `PHP-008` A method **SHOULD NOT** both change state and return data for display. A command **MAY** return the id it created or the outcome or decision of the change (see the handler Result DTO rule in `orchestration-di.md` and the command/query slices in `architecture.md`).
- `PHP-064` A handler **MUST NOT** call another handler; use cases chain through an event.
- `PHP-065` A query handler **MUST NOT** load entities through the write repository, and a command handler **MUST NOT** use read DTOs to decide. Read DTOs of another module's data, obtained through a read-only cross-module query or a consumer-owned contract, **MAY** feed a command handler's decision; the ban stays for read models of the handler's own module.

## Naming

## File shape

- `PHP-049` A class **MUST** be `final` unless the framework needs a base class or it is built as an extension point.
- `PHP-050` A method that overrides a parent method **MUST** carry `#[\Override]`.
- `PHP-051` A class **MUST NOT** extend a vendor class to override its protected internals; use the documented extension point or wrap it.

## Domain model

- `PHP-048` Numbers with a domain meaning (page size, thresholds, formula factors, lock and retry timings) **SHOULD** be named constants, not bare literals. Buffer and chunk sizes, unit conversions (`1e5`, `1000`, `60`) and array indexes are exempt. Timeouts and retry timings stay in scope, and so does any duration that controls waiting or polling (`sleep`, `usleep`, a poll interval). The use decides, not the value: in `$grams / 1000` the 1000 converts a unit, in `usleep(1000)` it is a wait. A number that is the value of a string key in an array (`'timeout' => 5`) or the default value of a property (`public int $tries = 3;`) already has a name. A named argument or an option constant beside the number is not enough.
- `PHP-061` A service class **MUST** be stateless: no mutable state kept between calls. A private property assigned at most once, from readonly constructor input only, whose value never depends on call order or request data, is not mutable state, so a lazily computed memo of such a value is allowed.
- `PHP-062` A Null Object **MUST NOT** stand in where absence is a real problem (payments, authorization).
- `PHP-067` A template **MUST NOT** restate a business rule; it **MUST** ask the domain object (`$reservation->canBeCancelled($now)`) or show a value the handler or read model already decided.
- `PHP-068` Business code **MUST NOT** branch on a specific row id; per-customer behaviour **MUST** come from a stored attribute, capability or setting.

## Boundaries and integrations

- `PHP-058` A repository or gateway **MUST** translate a framework or vendor exception for a domain concept into a named domain exception; domain and application code **MUST NOT** catch the framework or vendor exception. For that ban, only a catch that names a framework or vendor exception class counts (the database driver's `\PDOException` is one). A catch of `\Exception` or `\Throwable` is covered by PHP-056, not by this rule.
- `PHP-059` Uniqueness **MUST** be guaranteed by a unique index, and the insert **MUST** translate the duplicate-key violation into a domain exception; a lookup first is a convenience only. On PostgreSQL that violation aborts the whole transaction: later statements fail, and a commit stores nothing and reports no error. Code that catches it and goes on inside one runs the insert in a savepoint (a nested transaction) that the exception leaves: `transaction()` on the injected `Illuminate\Database\ConnectionInterface` in Laravel, or `transactional()` around an insert through the DBAL connection with Doctrine, because a failed `flush()` closes the EntityManager.

## Input and authorization

- `PHP-070` A check that needs stored state beyond a field's own `unique` or `exists` rule (room availability, overlapping bookings) **MUST NOT** run in the request layer; it **MUST** run in the handler or entity that every entry point calls.

## Time and caching

## Events

- `PHP-063` A listener **MUST NOT** call another listener; ordered or all-or-nothing work stays in the handler.

## Testing

- `PHP-066` A test **SHOULD** assert outcomes through a fake or spy, not call counts or private methods; a mock fits only when the call sequence is the contract.
- `PHP-077` A change **MUST NOT** add an entry to a static-analysis or architecture-test baseline to get a check passing, and a new inline analyser ignore **MUST** carry a stated reason (`// @phpstan-ignore identifier (reason)`).
- `PHP-078` A project **MUST** run its formatter, static analyzer, architecture check and tests in an automated gate that fails the build on a violation, not only on a developer machine.
