<!-- Generated from kanon/catalog/models-domain.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Models, Enums, DTOs, Events & Exceptions

Applies to: Eloquent models (with their observers, accessors and casts), enums, domain events, value objects/DTOs, specifications, read models, exceptions.

Lane boundaries: exception types, the not-found carve-out and the lookup-method rule (`findByXOrFail()` / `findOrFail()`) are owned here; ORCH-006 in `orchestration-di.md` repeats the lookup rule and is marked `duplicate_of` MD-030. Query-shape performance rules (filtering in the database, `$with`, column selection, report queries) are owned by `performance.md`, which builds on the eager-loading rule below.

## Eloquent models

- `MD-001` Casts **MUST** be declared via the `casts()` method, never the `$casts` property.
- `MD-002` Models **MUST NOT** declare `$fillable` or `$guarded`. `Model::unguard()` is called globally; input validation lives in Form Requests at the boundary.
- `MD-003` Strict mode **MUST** be enabled in the app service provider: `Model::shouldBeStrict()` (prevents lazy loading, silently discarded attributes, and missing-attribute access) plus `Model::unguard()`. Strict mode stays on in every environment; a production handler that logs lazy-loading violations without throwing (`Model::handleLazyLoadingViolationUsing()`) is allowed.
  - Duplicate of: `PERS-011`
- `MD-004` Relationship methods **MUST** carry return types (`: HasMany`, `: BelongsTo`).
- `MD-005` A model using `HasFactory` **MUST** carry the `@use HasFactory<XFactory>` PHPDoc generic.
- `MD-039` A model that lives outside `App\Models` and has a factory **MUST** wire it explicitly and the factory **MUST** name its model; the default `App\Models` name guess **MUST NOT** be relied on.
- `MD-006` Business logic **MUST** live in model methods (Tell, Don't Ask). A model holds simple domain methods, finders, invariants, and state transitions; logic spanning multiple aggregates **MUST** live in a handler instead.
- `MD-037` A model method **MAY** take a module-owned contract as a parameter when its rule needs another module's answer (`$office->remove($activeReservations)`), so the rule stays on the model and the handler has no branch.
- `MD-007` A transaction **SHOULD** save one aggregate; other aggregates **SHOULD** be updated by a listener reacting to a domain event. This holds alongside the rule above: the handler coordinates, and the second aggregate changes in a listener.
- `MD-036` A handler that writes more than one row of an aggregate **MUST** wrap the writes in one transaction through the injected `ConnectionInterface`.
- `MD-038` A controller, console command or job **MUST NOT** open a transaction around a handler call; a transaction, where MD-036 requires one, is opened inside the handler.
- `MD-040` A pricing or other domain-rule class (not a Laravel authorization Policy) **MUST NOT** take an Eloquent model as a parameter to read attributes; it **MUST** receive the values or value objects it computes from, and the caller that loaded the model passes them in.
- `MD-008` Model observers and model events **MUST NOT** call `save()` on the row that triggered them; decide every column first and write once. "Model events" means Eloquent lifecycle events (`saving`, `updated`, ...), not domain events. Why: a nested `save()` re-fires the same events and can loop or write twice.
- `MD-009` Accessors and casts **MUST NOT** run queries; derived values **MUST** be computed from data already loaded. Why: strict mode does not catch it, and a list then runs one query per row. An accessor **MUST NOT** read a column that only some queries load (a `withSum()` or `withCount()` alias); expose that value through a named model method, so strict mode guards the missing attribute and the call site shows the precondition.
- `MD-010` Queries **MUST** start from `Model::query()` (production classes), not from `DB::` and not from a static call that builds a query (`Post::where()`, `Post::with()`, `Post::all()`, `Post::first()`, a static scope), and **MUST** eager-load what they iterate. A direct `Post::find($id)`, `Post::findOrFail($id)`, `Post::create([...])` or named finder on the model (`Team::findByIdForMemberOrFail($teamId, $userId)`, AUTH-003) is not a violation; a null check after `find()` in the caller is still banned by MD-030. Two exceptions, both through an injected `ConnectionInterface`, because there is no model to start from: the cross-module read of ISO-007, and a read-only query that touches no table, such as `select 1` in a health check. Any other query or statement through that connection is a violation, raw SQL included; a transaction (MD-036) and `raw()` are neither.
- `MD-011` A query rule used by more than one handler **SHOULD** live in one Specification (or named scope) object instead of being repeated.
- `MD-012` Custom traits **MUST NOT** be created; only framework/package traits are allowed (`HasFactory`, `SoftDeletes`, `RefreshDatabase`, ...). Shared behavior goes into a class, not a trait.
- `MD-013` Polymorphic models **MUST** have a morph-map entry; FQCNs **MUST NOT** be stored in database columns (see `persistence.md`).
- `MD-014` Publicly exposed identifiers **MUST NOT** be enumerable auto-increment integers. Expose a non-enumerable id (ULID, UUIDv7, or snowflake) in URLs and API payloads; the mechanism is the project's choice, the non-enumerability is not.

## Read models

- `MD-015` A read model **MUST** be strictly read-only: no mutating methods, no `create()`/ `update()` calls through it. Mutations belong to the paired write model.
- `MD-016` A read model **SHOULD** use a private constructor plus a static factory method (`fromArray()`, `fromRow()`) when it combines data from multiple sources.

## Enums

- `MD-017` Enums **MUST** be backed, case names **MUST** be UPPER_CASE (`case ACTIVE = 'active'`), and the class name carries no suffix.
- `MD-018` A user-facing enum **MUST** provide a `label()` (or equivalent) helper.
- `MD-019` A stateful field that could grow past two states **MUST** be a status enum, not a boolean flag: a column named `status` or the domain's own word for it (PERS-003), with cases such as `draft`/`active`/`archived` and `isActive()`-style helpers per state on the model, never a new `is_active` column.
- `MD-020` Domain constants **MUST** be referenced through their enum, never string literals scattered through the code. A module that needs a value another module's enum holds **MUST** write its own enum for it, because it may not import the other one (ISO-001); a private constant that holds the string is not enough.

## Events

- `MD-021` Events **MUST** be past-tense facts (`MemberSignedUp`, `OrderRefunded`) with no `Event` suffix, and **MUST** be dispatched only after the state change succeeds.
- `MD-022` Events **MUST** carry ids and scalars (or value objects), never Eloquent models. A listener that needs more than the event carries loads the entity by id; one that needs nothing more loads nothing, and that is not a violation. One exception: an event that stays inside one module may carry a small read-only snapshot object with the values its listener needs (a `final readonly` class that holds no model), and that listener does not have to load the entity. An event another module listens to **MUST** carry only ids, scalars and PHP's own types; it **MUST NOT** carry a value object or any other class of the module that dispatches it.
- `MD-023` Events **MUST** be pure data: `final readonly`, constructor only, no query or business helper methods. Decisions about an event belong in its listener.
- `MD-042` A handler **MUST** dispatch domain events after its transaction has committed, never from inside the transaction closure. One exception: when a listener of the event queues work on a jobs table (the `database` queue driver) on the same database connection as the handler's writes, the event **MUST** be dispatched inside the closure, after the writes. Its class does not implement `ShouldDispatchAfterCommit`, which would hold it back until after the commit. The job row then belongs to the transaction: both are stored or neither is, and a worker sees the job only after the commit. Dispatched after the commit, the job is lost when the process stops in between. So a handler that saves even one row and queues such work opens a transaction for both, and a job, mailable or notification that the handler queues itself goes inside too, with nothing that holds it back until after the commit. A listener that runs at once and only queues a job, a mailable or a notification on that table is treated like a queued listener: its insert belongs to the transaction too, so nothing in it waits for the commit. Every other listener of that event that runs at once implements `ShouldHandleEventsAfterCommit`, so it still runs after the commit. Same connection means the same connection name: `connection` of the queue in `config/queue.php` has the name of the connection that the handler writes on, or is null, which is the default connection. A second name for the same database does not count. Redis, SQS and a jobs table under another connection name are not part of the transaction, so for them the event stays after the commit. What the queued listener implements is ORCH-042.

## DTOs and value objects

- `MD-024` **MUST** be `final readonly` with constructor property promotion and explicit types.
  - Duplicate of: `ORCH-012`
- `MD-025` Values with format rules (email, money, date ranges) **SHOULD** be value objects validated once in their constructor, not strings re-checked in each method.
- `MD-026` Invariants across related fields (check-in before check-out) **MUST** be enforced in a value object's constructor, not only in Form Request rules. Why: Form Requests never run for imports, jobs or console input. The field rule itself still stays in the Form Request (see `http-api.md`).
- `MD-035` Money **MUST** be stored and computed as integer minor units, rounded explicitly in PHP before the write; a float **MUST NOT** reach a money column.
- `MD-041` A money amount **SHOULD** carry its currency as an ISO 4217 code wherever it is stored, passed or returned: a currency column beside every minor-unit column, and a `Money` value object holding both, never a bare integer of cents.
- `MD-027` Domain objects **SHOULD** be created through a named constructor that returns a valid object, not `new` plus setters. This extends the read-model static-factory rule to all domain objects.
- `MD-028` A result/value object **SHOULD** own interpretation of its own data (`wasRejected()`, `isHigherThan()`) rather than making consumers branch on raw fields. This carve-out is for result/value objects only; events stay method-free.

## Exceptions

- `MD-029` Each module **MUST** have a base exception with `render(): JsonResponse`; concrete domain exceptions extend it and override the status code. Exceptions render themselves; controllers never catch them.
- `MD-030` A custom not-found exception **MUST NOT** be invented for a plain id lookup on the module's own models; use `findOrFail()` and let `ModelNotFoundException` become the 404. An owned record looked up with a user's id is not a plain id lookup: its finder throws the 403 exception of AUTH-003. Other lookups **MUST** use `findByXOrFail()` model methods, not `find()` plus a null check in the caller. One exception: a lookup through the cross-module read route (ISO-007) has no model to call `findOrFail()` on, so it **MAY** throw a named not-found exception of the reading module. Other custom exceptions are reserved for genuine domain errors needing a specific status or message.
- `MD-031` An outcome the caller handles in the same flow (try the next coupon, show a price without discount) **SHOULD** be returned as a Result object: a `final readonly` result value object (see DTOs and value objects above). A broken rule that ends the use case **MUST** throw a domain exception, which still renders itself per the base-exception rule above.
- `MD-032` Handlers and models **MUST NOT** throw framework or generic exceptions (`NotFoundHttpException`, `RuntimeException`) for business rules; they **MUST** throw a named domain exception. Plain id lookups are the carve-out: `findOrFail()` and its `ModelNotFoundException` stay allowed (see the not-found rule above and the Tell, Don't Ask lookup rule in `orchestration-di.md`). A value object constructor **MAY** throw `InvalidArgumentException` for invalid input (a malformed email, a negative amount); a broken business rule still throws a named domain exception.
- `MD-034` A domain exception for a rule the current state breaks (already cancelled, has active reservations) **SHOULD** render 409; 422 stays for invalid input.

## Shape

- `MD-033` Complex array parameters/returns **MUST** carry array-shape PHPDoc (`@param list<string>`, `@return array<string, mixed>`).
- File-shape rules (`strict_types`, `final readonly`, promotion) are owned by `orchestration-di.md`; cross-reference it, do not re-audit them here.
