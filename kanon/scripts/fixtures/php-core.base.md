# PHP Core

Applies to: every PHP class, production code and tests, whatever the framework. These rules hold in Laravel and Symfony alike; framework overlays name the framework-specific calls (`orchestration-di.md` for Laravel, the `symfony-kanon` skill's `references/symfony-di.md` for Symfony).

Lane boundaries: this family owns the plain-PHP file shape (`strict_types`, `final readonly`, constructor promotion) for every framework, in its File shape section; `orchestration-di.md` owns the Laravel calls (`app()`, `resolve()`, facades, helpers) and the Laravel-only file kinds (migrations, factories, config).

## Dependencies

- Production classes **MUST NOT** locate services at runtime; dependencies come through the constructor. A located dependency is hidden from the constructor signature, so readers and tests cannot see what the class needs. Overlays: Laravel `app()` / `resolve()` (`orchestration-di.md`), Symfony `$container->get()` (`symfony-kanon`).
- Classes **MUST NOT** implement static `getInstance()` singletons; shared instances **MUST** be registered in the container. A container singleton binding (`$this->app->singleton(...)` in a service provider, as `integrations.md` does for connectors) is the sanctioned form, not the banned pattern.
- A class **SHOULD NOT** extend another class only to reuse one of its methods; inject the collaborator instead.
- An optional collaborator **MAY** be replaced with a Null Object implementing the same interface instead of null checks in every method.

## Control flow

- Preconditions **SHOULD** be handled with early-return guard clauses instead of nested ifs. An `if`/`else` where one branch returns or throws is written as an early-return guard. A fallback chain written with nested `if` statements, or with `if` statements joined by `else` or `elseif`, where every branch returns a value counts too: write it as a sequence of guards (separate `if` statements that each return).
- Code **SHOULD NOT** chain through several objects to reach a value (`a->b()->c()->d()`); ask the nearest object for what you need. A chain of two links or more after an injected container counts as well (`$this->container->fines->openFor($reader)`), and so does one after a service registry or a service locator. A service registry or service locator is an object that hands out services of different kinds by class name or id. A property (also one read through `__get()`), a method call and an array offset (`$this->container->settings['loan.days']`) are each a link. A static accessor that returns the current context or container counts as the container (`LibraryContext::current()->journal()->record($loan)`). Two uses of a container are not covered. The first is registering or configuring services on the container in wiring code (`$container->parameters()->set('loan.days', 21)`). The second is fetching one service by its class name or id, with a call such as `get()` or `make()` or with an array offset, directly on the container in wiring code or in a test, or directly on a closed service locator (one limited to a declared list of services): the fetched service is then the first object of the chain. Wiring code is a service provider, a container configuration file, a compiler pass, a bundle extension, or the bootstrap file that builds the container; a file of helper functions is not. A property of the container is always a link. A two-link chain between plain objects does not count. A chain is not a violation when every link after the first object returns an immutable value (a value object, `DateTimeImmutable`, `DateTimeZone` or another standard-library value type), or when it is a fluent builder that returns itself.
- Code **MUST NOT** null-check or type-check a value its declared non-nullable type already guarantees.
- `assert()` **MUST NOT** enforce a business rule or input check, because production compiles it out.
- A precondition **MUST NOT** be left as a comment ("caller must ensure"); a guard or a type enforces it. A precondition is something the caller must do, or must have made true, for the code to be correct; a comment that asks nothing of the caller, such as a note on why the keys of an object have their order, is not one. One form is allowed: a condition that no guard or type can check, such as whether a write on a remote server is idempotent, may be a comment at the place where the caller decides (the call site, or the option that opts in). At an option, the comment names the condition; at the call site it also says why it holds. In a language that cannot check who holds a lock, the called function may state that the caller holds it, when its name says so (Go: `removeLocked`). The shape of data from outside can be checked by parsing it, so it is not such a condition. A comment that states something a guard or a type could check stays forbidden. An inline `@var` in PHP that tells the analyzer a type is not a precondition and is not governed by this rule. It does not count as a check on data from outside (a decoded API response, for example); that data still has to be parsed.
- Code **MUST NOT** swallow an exception: no empty `catch`, no catch that only logs and carries on, no catch-all (a `catch` of the language's base exception type, of everything throwable, or with no type) it cannot act on. One form is allowed: a `catch` around one operation whose body holds a comment that names the failure and says why nothing is lost. All of these hold: the `try` holds one call, or one read together with the parsing of its result; a call that itself does several steps with side effects does not count as one. Where the language can name a type in a `catch`, it names the expected one, never the base type. The failed work is optional: a payment, a saved change, a message to a person or a record in a batch is never dropped this way, and the caller is not told that it succeeded. A fallback the comment relies on is named. Returning a default or logging next to the comment is fine. "Ignore errors", "should not happen" and "not important" are not reasons. The form does not cover Go's `recover`. Every other `catch` that swallows an exception stays forbidden, and so does a catch-all wherever the language can name a type. In a language whose `catch` takes no type, the other conditions decide.
- An exception thrown from a `catch` **MUST** pass the caught exception as `previous`. Rethrowing the caught exception itself, or an exception it already wraps (such as a framework wrapper's cause), unchanged, does not count as throwing from a `catch`, because an existing exception cannot take a new `previous`.
- A `match` over an enum or a set of result variants **MUST NOT** have a `default` arm.

## Immutability

- A readonly class **SHOULD** hold immutable collections or copies, not mutable objects that callers can change. `readonly` only freezes the property, not the object behind it.
- Date-time values held by domain objects, DTOs and events **MUST** be immutable types (`DateTimeImmutable`, `CarbonImmutable`).

## Commands and queries

- A method **SHOULD NOT** both change state and return data for display. A command **MAY** return the id it created or the outcome or decision of the change (see the handler Result DTO rule in `orchestration-di.md` and the command/query slices in `architecture.md`).
- A handler **MUST NOT** call another handler; use cases chain through an event.
- A query handler **MUST NOT** load entities through the write repository, and a command handler **MUST NOT** use read DTOs to decide. Read DTOs of another module's data, obtained through a read-only cross-module query or a consumer-owned contract, **MAY** feed a command handler's decision; the ban stays for read models of the handler's own module.

## Naming

## File shape

- A class **MUST** be `final` unless the framework needs a base class or it is built as an extension point.
- A method that overrides a parent method **MUST** carry `#[\Override]`.
- A class **MUST NOT** extend a vendor class to override its protected internals; use the documented extension point or wrap it.

## Domain model

- Numbers with a domain meaning (page size, thresholds, formula factors, lock and retry timings) **SHOULD** be named constants, not bare literals. Buffer and chunk sizes, unit conversions (`1e5`, `1000`, `60`) and array indexes are exempt. Timeouts and retry timings stay in scope, and so does any duration that controls waiting or polling (`sleep`, `usleep`, a poll interval). The use decides, not the value: in `$grams / 1000` the 1000 converts a unit, in `usleep(1000)` it is a wait. A number that is the value of a string key in an array (`'timeout' => 5`) or the default value of a property (`public int $tries = 3;`) already has a name. A named argument or an option constant beside the number is not enough.
- A service class **MUST** be stateless: no mutable state kept between calls. A private property assigned at most once, from readonly constructor input only, whose value never depends on call order or request data, is not mutable state, so a lazily computed memo of such a value is allowed.
- A Null Object **MUST NOT** stand in where absence is a real problem (payments, authorization).
- A template **MUST NOT** restate a business rule; it **MUST** ask the domain
  object (`$reservation->canBeCancelled($now)`) or show a value the handler or
  read model already decided.
- Business code **MUST NOT** branch on a specific row id; per-customer behaviour
  **MUST** come from a stored attribute, capability or setting.

## Boundaries and integrations

- A repository or gateway **MUST** translate a framework or vendor exception for a domain concept into a named domain exception; domain and application code **MUST NOT** catch the framework or vendor exception. For that ban, only a catch that names a framework or vendor exception class counts (the database driver's `\PDOException` is one). A catch of `\Exception` or `\Throwable` is covered by PHP-056, not by this rule.
- Uniqueness **MUST** be guaranteed by a unique index, and the insert **MUST** translate the duplicate-key violation into a domain exception; a lookup first is a convenience only. On PostgreSQL that violation aborts the whole transaction: later statements fail, and a commit stores nothing and reports no error. Code that catches it and goes on inside one runs the insert in a savepoint (a nested transaction) that the exception leaves: `transaction()` on the injected `Illuminate\Database\ConnectionInterface` in Laravel, or `transactional()` around an insert through the DBAL connection with Doctrine, because a failed `flush()` closes the EntityManager.
- In a codebase being migrated, a new capability **MUST** be built as a new
  slice in a module folder in the target shape; code for it **MUST NOT** be
  added to legacy service classes, fat controllers, or a model that already
  carries unrelated responsibilities (no new feature method on the god model).
- When the project has modules, the module boundary rules **MUST** be enforced by an automated architecture check that fails the build on a forbidden cross-module import; each permitted exception **MUST** be listed in that check's configuration. Where the rules for the project's framework or language say what a module is, they decide whether it has modules and where the boundary is. A plain PHP project has no such rules: it has modules when a file lists them (a README section, an architecture config or a module manifest), and folder names alone do not declare modules. Where the tool cannot be configured to tell a test's allowed import from a banned one, test files **MAY** be left out of the check, and review covers their imports.
- In a codebase being migrated, replacing a legacy route or operation with a new
  slice **SHOULD** sit behind a feature flag that defaults to the legacy path,
  with one class (or route entry) that decides old or new, so that rolling back
  is a flag flip.
- In a codebase being migrated, once a new slice carries 100% of traffic and is
  stable, the legacy path, its flag and the code only that path called **MUST**
  be deleted; a legacy route or method **MUST NOT** be kept alive 'just in case'
  after its replacement is live.

## Input and authorization

- A check that needs stored state beyond a field's own `unique` or `exists` rule
  (room availability, overlapping bookings) **MUST NOT** run in the request
  layer; it **MUST** run in the handler or entity that every entry point calls.

## Time and caching

## Events

- A listener **MUST NOT** call another listener; ordered or all-or-nothing work stays in the handler.

## Testing

- A test **SHOULD** assert outcomes through a fake or spy, not call counts or private methods; a mock fits only when the call sequence is the contract.
- In a codebase being migrated, legacy code without tests **SHOULD** get
  characterization tests that pin its current behavior, including odd or buggy
  cases, before any of it is moved or restructured; the tests **SHOULD** stay
  green through the move.
- A change **MUST NOT** add an entry to a static-analysis or architecture-test
  baseline to get a check passing, and a new inline analyser ignore **MUST** carry a
  stated reason (`// @phpstan-ignore identifier (reason)`).
- A project **MUST** run its formatter, static analyzer, architecture check and tests
  in an automated gate that fails the build on a violation, not only on a developer
  machine.
