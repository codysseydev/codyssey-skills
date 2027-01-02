# Orchestration & Dependency Injection

Applies to: controllers, command/query handlers, console commands, event listeners,
jobs, application services, middleware.

## The orchestrator pattern

- Application-layer classes **MUST** be orchestrators, not executors: resolve
  dependencies, delegate to a domain method, dispatch events/commands. Nothing else.
- An orchestrator **MUST NOT**:
  - contain business logic (calculations, eligibility decisions, status derivation,
    interpreting vendor data vocabularies);
  - mutate model state directly (`$model->forceFill(...)->save()`, attribute
    assignment) instead of calling a domain method that owns the change;
  - create related records inline (looping over children calling `create()`) instead
    of one aggregate method;
  - call an external system (HTTP, filesystem, PDF, mail transport) directly instead
    of a dedicated infrastructure class.
- Business logic **MUST** live in domain model methods (`Team::createPersonal()`,
  `$subscription->recordRenewal()`); infrastructure **MUST** live in dedicated
  service classes.
- Guard clauses on coordination data (null payload, empty list), parsing inbound
  payloads into typed values, and routing an external event to the right domain
  method **MAY** stay in the orchestrator; that is coordination, not business logic.

## Tell, Don't Ask

- Condition-plus-action **MUST** live on the model: `$sub->recoverIfPastDue()`, never
  `if ($sub->isPastDue()) { $sub->activate(); }` in a handler.
- Lookups **MUST** use `findByXOrFail()` model methods, not `find()` plus a null check in the caller. A plain "find by id or 404" on the module's own models **MUST** use Eloquent's `findOrFail()`; a bespoke not-found exception **MUST NOT** be invented for a missing row. An owned record looked up with a user's id is not a plain id lookup: its finder throws the 403 exception of AUTH-003. One exception: a lookup through the cross-module read route (ISO-007) has no model to call `findOrFail()` on, so it **MAY** throw a named not-found exception of the reading module. Other custom exceptions are for genuine domain errors.
  - Duplicate of: `MD-030`
- Comparisons **SHOULD** hide behind intention-revealing methods on the owning
  object (`$achievement->isEarnedAtLevel($level)`, `$a->isHigherThan($b)`), not raw
  attribute comparisons in an orchestrator. A primitive validity guard on a single
  scalar **MAY** stay inline.

## Dependency injection: no facades, no helpers

- Production classes **MUST NOT** use facades or global helpers. Pure static helper
  classes (`Str`, `Arr`) are not facades and stay allowed. Inject contracts:
  - `config()` -> `Illuminate\Contracts\Config\Repository`
  - `event()` -> `Illuminate\Contracts\Events\Dispatcher`
  - `now()` -> `CarbonImmutable::now()` (explicit import) or an injected `Psr\Clock\ClockInterface`
  - `Log::` -> `Psr\Log\LoggerInterface`
  - `DB::` -> `Illuminate\Database\ConnectionInterface`
  - `Auth::` -> `Illuminate\Contracts\Auth\Factory` (controllers, middleware,
    and the adapter behind a module-owned session contract; handlers never read the
    authenticated user, see "Controllers and handlers")
  - `Cache::` -> `Illuminate\Contracts\Cache\Repository` (decorators only, see below)
  - `response()->json()` -> `new JsonResponse(...)`
  - `app()`, `resolve()`, `collect()`: production classes **MUST NOT** call them.
    `app()` and `resolve()` are the Laravel form of the no-service-location rule in
    `php-core.md`.
- Regular classes **MUST** use constructor injection; queued jobs **MUST** use method injection on `handle()`. A queued listener takes its services in the constructor, and a queued notification takes none there (ORCH-039).
- Facades and helpers **MAY** be used in: blade views, route files, migrations,
  service providers, factories, and tests. Filament pages and widgets have their own
  sanctioned `App::make(Dispatcher::class)` exception (see `filament.md`).
- A production class **MUST NOT** receive the container itself (`Container`,
  `ContainerInterface`) in its constructor.
- A class bound as a container singleton **MUST NOT** hold per-request or
  per-job state. When such a value has to be shared through the container (a
  correlation id for the logs, for example), its class **MUST** be bound with
  `scoped()`, receive the value in its constructor and never change it afterwards
  (PHP-061). A singleton that receives such a class in its constructor holds that
  state too, because it keeps the first instance. A scoped class is not a way to hand a
  handler its input: the acting user and the request fields still reach it as ORCH-021
  and ORCH-049 say. A queue worker has no request to
  read, so a request value that a job needs is carried in the job's payload.

## Class shape

- `declare(strict_types=1);` **MUST** open every PHP file. This family owns the
  file-shape rules for the whole codebase (models, migrations, factories, config,
  tests included).
- Controllers, handlers, listeners, events, DTOs **MUST** be `final readonly class`.
  Queued jobs **MUST** be `final` but **MAY** drop `readonly` (queue interaction
  mutates state). The same applies to queued listeners that use
  `InteractsWithQueue`, whose untyped `$job` property a readonly class cannot hold.
- Controllers **MUST NOT** extend the framework base `Controller` class; a
  single-action controller needs nothing from it, and PHP forbids a `readonly`
  class extending a non-readonly parent, so the extend itself blocks the shape
  rule. Import any needed concern explicitly instead.
- Constructor property promotion and explicit parameter/return types **MUST** be
  used. An empty constructor body **MUST NOT** exist; remove it.
- Control structures **MUST** use curly braces, even single-line bodies.
- Truthy/falsy checks (`if (! $x)`) **SHOULD** be preferred over explicit
  `=== null` comparisons, except where a falsy non-null value is legitimately
  distinct from null.
- Comments **MUST NOT** narrate what the next line does and **MUST NOT** form
  step-by-step blocks. A brief why-comment (workaround, ordering constraint) or a
  short class-level PHPDoc **MAY** exist.

## Controllers and handlers

- Controllers **MUST** be single-action (`__invoke()` only), never multi-action
  resource controllers.
- A handler **MUST** expose exactly one public `handle(Command|Query): ReturnType`.
- Handlers **MUST** return typed Result DTOs, never associative arrays or Eloquent
  models. A handler with nothing to return **MAY** return `void`. A list of
  same-shaped report rows **MAY** stay a list of arrays.
- A handler **MUST** receive the acting user, and the id of any other user or subject the use case writes (a guest id, not the guest model), as a parameter on its command or its `handle()` call; it **MUST NOT** read the authenticated user itself. Queued jobs and console commands have no logged-in user. The controller takes the actor from the authenticated principal, never from request input (see `authorization.md`). A use case reached through a signed or token link (AUTH-002) has no acting user to pass; it receives what the link carries: the record id from a link with a verified signature, or the token the handler finds the record by. Work without a user id (the first two cases of AUTH-003) has no acting user either; its command carries the ids, or the provider's reference, of the records it works on. A job that continues what a user started carries that user's id and passes it on with the command.
- A handler **MAY** check, start or end a session through a module-owned session
  contract (for example `assertAvailable()`, `start($accountId)`, `end()`),
  implemented by an adapter that holds the guard and the session. It still **MUST
  NOT** read the authenticated user, and a command that starts or ends a session
  only runs from an HTTP request.
- A controller **MUST NOT** call or inject another controller; shared work **MUST** move into a handler both call. The controllers that share it then live in the action folder of that handler, next to its command or query, so the folder is still a complete slice (ARCH-016). One exception: one controller serves a link that meets AUTH-002, and the handler of the other looks the record up for its user (AUTH-003). Each then has its own command or query and its own handler in its own action folder, and both handlers call the same model method for the shared work. Each controller keeps its own name, route and user intent (HTTP-002).
- Controllers **MUST** return an API Resource or `JsonResponse` with an explicit
  status, never a bare array.
- Controllers **MUST NOT** try/catch domain exceptions; domain exceptions render
  themselves (see `models-domain.md`).
  - Duplicate of: `MD-029`
- Validation of HTTP input **MUST** live in Form Request classes with array-syntax rules (`['required', 'string']`), never inline `$request->validate([...])` and never string-pipe rules. Every Form Request **MUST** define both `authorize()` and `rules()`. Input that does not come from an HTTP request (console arguments and options, rows read from an imported file) **MUST** be validated with an injected validator factory and array-syntax rules, in the console command class or a small rules class.
- A command or query object **MUST NOT** carry an Eloquent model; it carries
  ids, scalars and value objects.
- All pipes of one bus **MUST** be registered in a single `pipeThrough()` call,
  because each call replaces the list.
- A controller **MUST** only turn the validated request into a command or query,
  dispatch it and build the response; it **MUST NOT** hold business rules or
  construct or call domain entities or models.
- A console command or queued job **MUST NOT** duplicate use-case logic; it dispatches the same command or query the controller uses, to the same handler. One exception: when that handler looks the record up for its user and this work loads it without the user's id in the query (the three cases of AUTH-003), the work has its own command and handler, separate from that user's. Both handlers call the same model method for the change, so the use-case logic still exists once.
- A command or query **MUST** declare one typed constructor property per input field
  and the controller **MUST** fill each from the request by name; a command or query
  **MUST NOT** carry a request-shaped `array` of attributes.

## Events, side effects, and audit

- Domain events **MUST** be dispatched from the application layer. A model **MUST
  NOT** dispatch events and **MUST NOT** receive a `Dispatcher`; the model returns a
  value/decision, the orchestrator dispatches. Repeated decide-then-dispatch logic
  **SHOULD** be extracted into one small application-layer service.
- Audit/history records **MUST NOT** be written inline in handlers, jobs, or model
  methods. Pattern: state change -> domain event -> a dedicated `final readonly`
  listener records it. One exception: a history row that the application itself reads back to decide something (a status history that a later step checks, ledger entries that a balance is counted from) is state, not an audit record or a side effect. It has to be written in the same transaction as the change, so a crash keeps both or neither. The exception needs code of the application that reads these rows to decide a later business change; reading them to show, report, export, prune or archive them does not count, but counting a balance from them does.
- Mailables **MUST** implement `ShouldQueue` and **MUST** be sent from a listener
  via an injected `Mailer`, never the `Mail` facade and never inline from a command
  handler. Email is a side effect of a domain event. A queued mailable **MUST**
  carry ids or a small DTO, never an Eloquent model, like a queued job.
- A queued listener **MUST** implement `ShouldQueueAfterCommit`, so it never runs before the transaction commits. One exception: when its jobs go to a jobs table (the `database` queue driver) on the same database connection as the handler's writes, it **MUST** implement `ShouldQueue` and not `ShouldQueueAfterCommit`, `$afterCommit` on the listener is not `true`, and `after_commit` of the queue connection in `config/queue.php` is not `true`. `after_commit` may be `true` when such a listener sets `$afterCommit = false`, because its own value wins over the config. The job row is then inserted inside the handler's transaction (MD-042), so a worker sees it only after the commit, and a crash cannot separate the two. With `ShouldQueueAfterCommit` the row is inserted after the commit, and a crash in between loses the job.

## Queues and slow work

- Time-consuming or external work (HTTP calls, emails, heavy processing) **MUST**
  run in a `ShouldQueue` job, never synchronously in a handler or controller.
- Every queued job/mailable **MUST** set its queue explicitly in the constructor via
  a backed `QueueName`-style enum (`$this->queue = QueueName::NOTIFICATIONS->value;`),
  never a raw string and never the implicit default. A job that runs on the
  default queue still names it, through a `DEFAULT` case
  (`QueueName::DEFAULT->value`).
- Jobs that talk to external systems **MUST** declare explicit `$tries` and
  `$backoff`.
- Queued jobs **MUST NOT** hold Eloquent models; they **MUST** carry ids or a small DTO with the values the job needs. Same rule as events (see `models-domain.md`): a held model is either read again by the worker before the job's own code runs, or written whole into the queue payload, where it goes stale. The first happens with the `SerializesModels` trait, which `Illuminate\Foundation\Queue\Queueable` includes: the payload holds the model's id and the names of its loaded relations. If the row is deleted before the job runs, the job fails before its middleware, `handle()` and `failed()` are called, or is dropped silently when the job sets `$deleteWhenMissingModels` or `#[DeleteWhenMissingModels]`; an Eloquent collection loses the missing rows and the job runs with the rest. The second happens without the trait, and for a model inside an array or a plain object. A job that carries the id passes it on to the handler or the contract it calls (ORCH-048). A deleted row is then an exception inside the job's `handle()`: a `ModelNotFoundException`, or the 403 exception of AUTH-003 when the handler looks the record up with a user's id. A retry cannot bring a deleted row back, so the job lists that exception in the `FailOnException` middleware (ORCH-046), as it does for every exception a retry cannot fix, and `failed()` is called.
- Queued notifications and queued listeners **MUST** follow these queued-job rules: the queue comes from the `QueueName` enum (`viaQueue()` on a queued listener, which Laravel 13 reads instead of a `$queue` property), `$tries` and `$backoff` are set when they reach an external system, and they carry ids instead of models. The method injection of ORCH-009 is not one of them. A queued listener takes its services in the constructor: the worker builds it from the container, and its `handle()` receives only the event. A queued notification **MUST NOT** take services in its constructor, because the notification object itself is serialized into the queue payload.
- A queued job **MUST** fail at once on a domain failure a retry cannot fix (the
  `FailOnException` job middleware) and let infrastructure errors propagate so
  the queue retries.

## Caching and logging

- Query handlers **MUST** stay pure: no cache reads/writes inside a handler. Caching
  lives in a `Cached{Handler}` decorator wired in the service provider.
- Cache keys, tags, and TTLs **MUST** come from centralized enum/key classes, never
  raw strings or hardcoded integers.
- Cached payloads **MUST** stay user-agnostic: per-user data (access verdicts,
  ownership flags, personalization) resolves after the cache, in the controller,
  never baked into a shared cached entry.
- Logging around a query handler **SHOULD** live in a decorator, like caching, not
  inside the handler. A handler **MAY** still log a domain decision only it knows.
- Every class stored in the cache, nested classes included, **MUST** be listed
  in `cache.serializable_classes`.

## Middleware

- Middleware aliases, groups and global middleware **MUST** be registered in
  `bootstrap/app.php` (`->withMiddleware(...)`), not in route files or an HTTP
  kernel. Route files only apply middleware by name (`->middleware('auth:sanctum')`).
