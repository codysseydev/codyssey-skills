<!-- Generated from kanon/catalog/symfony.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony

Applies to: Symfony controllers, services, Messenger message handlers, console commands.

## Dependency injection

- `SYM-001` Services **MUST NOT** be fetched with `$container->get()` (`symfony/dependency-injection`); they **MUST** be autowired through the constructor. This is the Symfony form of the no-service-location rule in `php-core.md` (`php-kanon` skill).
- `SYM-003` Product modules **MUST NOT** depend on a `ContainerInterface` (`psr/container`) (a closed locator under SYM-005 excepted), and production classes **MUST** inject contracts (`LoggerInterface` (`psr/log`), `ClockInterface` (`psr/clock`), `Security` (`symfony/security-bundle` 6.2+) in controllers only) instead of globals. Production classes **MUST** read the current time only through an injected `ClockInterface`: `new DatePoint()` with no argument, `Clock::get()` (`symfony/clock`), `date()` with no timestamp argument, `time()`, `new \DateTimeImmutable()` and `new \DateTimeImmutable('now')` are banned in them. A relative-time string (`'now'`, `'+1 day'`, `'tomorrow'` and the like) passed to `DatePoint` or `\DateTimeImmutable` counts as reading the current time and is banned in production classes. Tests **MAY** set the static clock (`Clock::set()`, `ClockSensitiveTrait`). `Framework\` is exempt.
- `SYM-004` Credentials and config values **MUST** come from `%env(...)%` (`symfony/dependency-injection`) parameters or the secrets vault (`symfony/framework-bundle` 4.4+), and production classes **MUST NOT** call `getenv()` or read `$_ENV` or `$_SERVER` outside `Framework\`.
- `SYM-005` A service locator with a closed, declared service list (`#[AutowireLocator]` (`symfony/dependency-injection` 6.4+), `getSubscribedServices()` (`symfony/service-contracts` 1.0+)) **MAY** be used for runtime selection such as a keyed strategy map; `->get()` on such a closed locator is not the container fetch SYM-001 bans.
- `SYM-006` CI **SHOULD** run `bin/console lint:container` (`symfony/framework-bundle` 5.3+) so a service injected with an argument that does not match its type declaration fails in CI, not on first request.
- `SYM-007` A query handler **MUST** stay pure (no cache reads or writes); caching **MUST** live in a middleware on `query.bus`, and logging around the handler **SHOULD** live there too.
- `SYM-008` Cache keys, tags and TTLs **MUST** come from centralized enum or key classes, never raw strings or hardcoded integers.

## Writes

- `SYM-002` Writes **MUST** go through a Symfony Messenger (`symfony/messenger` 4.1+) command dispatched to one handler, so every write shares one transaction and validation path through the bus's `doctrine_transaction` (`doctrine/doctrine-bundle`) and `validation` middleware. This is the Symfony counterpart of the Laravel command/handler slice (`architecture.md` in the `laravel-kanon` skill).

## Messenger slices

- `SYM-009` A read-only context (reporting projection, query layer) **MUST NOT** contain a message dispatched on `command.bus`, its handler, or a domain event it emits; it reacts to events with listeners and answers queries.
- `SYM-010` Every capability **MUST** ship as a vertical slice (message, handler, `*Controller`, `*Request`, `*Resource` in one folder), and a module **SHOULD NOT** group slices under domain folders (`Lifecycle/`, `Queries/`) before about ten slices; names carry the suffix `{Action}Command`, `{Action}Query`, `{Action}CommandHandler`, `{Action}QueryHandler`, `{Action}Controller`, `{Action}Request`, `{Action}Resource` or `{Action}ConsoleCommand`, with no `*Job`.
- `SYM-011` Slice pieces **MUST** be co-located in that slice's folder, and code **MUST NOT** be scattered across type-named folders (`Controller/`, `Request/`, `Resource/`, `Enum/`, `Event/`, `Entity/`, `Repository/`, `Message/`, `Dto/`) inside a module; a project with no `modules.php` falls under SYM-100, not this rule.
- `SYM-012` Every command and query **MUST** have exactly one handler, bound to its bus explicitly with `#[AsMessageHandler(bus: 'command.bus')]` (`symfony/messenger` 5.4+) or `#[AsMessageHandler(bus: 'query.bus')]`; Messenger has no bus option enforcing one handler (`HandleTrait` checks it only for its own caller), so a project **MUST** run a check (the PHPStan rule in the catalog, or an architecture test) that fails when one message class has two handlers.
- `SYM-013` A message handler **MUST NOT** be a pass-through whose body only dispatches an event with no preceding mutation.
- `SYM-014` Application-layer classes (handlers, listeners, console commands) **MUST** be orchestrators that resolve dependencies, delegate to an entity or domain-service method, and dispatch; they **MUST NOT** hold business logic, mutate entity state directly, create related rows inline, or call an external system directly, where directly means without an injected port (calling an injected framework port such as `MailerInterface` or an HTTP client behind a gateway is not direct); guard clauses and payload parsing **MAY** stay; a mail call is SYM-020's, do not re-report it under this rule.
- `SYM-015` Controllers, handlers, listeners, messages (`*Command`, `*Query`), events, `*Request` and `*Resource` DTOs **MUST** be `final readonly class` (PHP 8.2+); entities and console commands extending a non-readonly base **MAY** drop `readonly`.
- `SYM-016` A message handler **MUST** be named `{Action}CommandHandler` or `{Action}QueryHandler` and expose exactly one public method, `__invoke(Message)`.
- `SYM-017` A query handler **MUST** return a typed `*Result` DTO, never an array, and a command handler **MUST** return nothing (`void`), so the caller creates the id and puts it in the command.
- `SYM-018` Domain events **MUST** be dispatched from the application layer on `event.bus`, and an entity **MUST NOT** dispatch events or receive an `EventDispatcherInterface` (`symfony/event-dispatcher`) or a message bus.
- `SYM-019` Audit and history records **MUST NOT** be written inline in handlers or entity methods; a state change **MUST** dispatch a domain event and a dedicated `final readonly` (PHP 8.2+) listener on `event.bus` **MUST** record it. One exception: a history row that the application itself reads back to decide something (a status history that a later step checks, ledger entries that a balance is counted from) is state, not an audit record or a side effect. It has to be written in the same `command.bus` transaction as the change, so a crash keeps both or neither. The exception needs code of the application that reads these rows to decide a later business change; reading them to show, report, export, prune or archive them does not count, but counting a balance from them does.
- `SYM-020` Mail that follows a domain change **MUST** be sent from a listener through `MailerInterface` (`symfony/mailer` 4.3+), with `SendEmailMessage` routed to the async transport, never inline from a handler; a console command whose output is the mail **MAY** send it through `MailerInterface`, as long as `SendEmailMessage` is routed to the async transport; this rule owns a mail call, so SYM-014 and SYM-091 do not re-report it.
- `SYM-021` Messages and events **MUST NOT** hold Doctrine entities; they **MUST** carry ids, scalars, value objects or a small DTO.
- `SYM-022` Events **MUST** be past-tense facts dispatched on `event.bus` with `DispatchAfterCurrentBusStamp` (`symfony/messenger`), so listeners run after the command's transaction commits and never run if the handler throws.
- `SYM-023` Events **MUST** be `final readonly` (PHP 8.2+), constructor only, with no query or business helper methods.
- `SYM-024` Commands, queries and events **MUST** use separate Messenger (`symfony/messenger` 4.1+) buses (`command.bus`, `query.bus`, `event.bus`), each with its own middleware.
- `SYM-025` The event bus **MUST** set `allow_no_handlers: true` (`symfony/framework-bundle`) and register one `#[AsMessageHandler(bus: 'event.bus')]` (`symfony/messenger` 5.4+) handler per listener.
- `SYM-026` The command bus **SHOULD** include the `validation` middleware (`symfony/messenger`), with `Assert` constraints (`symfony/validator`) on command classes that no `*Request` validates (console, scheduler, consumers), so a constraint is declared once and invalid input never reaches a handler.
- `SYM-027` Every write **MUST** run in one transaction opened by the `doctrine_transaction` middleware (`doctrine/doctrine-bundle`) on `command.bus`; handlers, controllers, aggregates and domain services **MUST NOT** open, commit or flush a transaction themselves.
- `SYM-028` A `catch (DomainException)` (PHP 8.0+) around `dispatch()` (`symfony/messenger` 4.3+) **MUST NOT** be used, because Messenger wraps handler exceptions in `HandlerFailedException`; code dispatching on a synchronous bus **MUST** unwrap it so the domain exception reaches the exception listener.
- `SYM-029` A handler **MUST NOT** populate an entity from a command or request DTO wholesale (serializer `OBJECT_TO_POPULATE` (`symfony/serializer`), ObjectMapper (`symfony/object-mapper` 7.3+) mapping onto an existing object, array hydration); it **MUST** list the fields it writes.

## Controllers

- `SYM-030` Controllers **MUST NOT** extend `AbstractController` (`symfony/framework-bundle`); a `readonly` class (PHP 8.2+) cannot extend the non-readonly `AbstractController`, so a controller injects any service it needs explicitly.
- `SYM-031` Controllers **MUST** be single-action (`__invoke()` only) with `#[Route]` (`symfony/routing` 5.2+) on the class, never multi-action controllers.
- `SYM-032` A controller **MUST NOT** call or inject another controller, including through `forward()` (`symfony/framework-bundle`); shared work moves into a handler that both controllers call through a bus.
- `SYM-033` Each user intent **MUST** have its own route, and an endpoint **MUST NOT** pick its action from the request body.
- `SYM-034` Every route **MUST** be named `{module}.{resource}.{action}` through `#[Route(name:)]` (`symfony/routing` 5.2+); thin public one-off routes **MAY** use a single-segment name.
- `SYM-035` Route parameters **MUST** be plain ids resolved inside the handler, and `#[MapEntity]` (`symfony/doctrine-bridge` 6.2+) or an entity-typed controller argument **MUST NOT** be used.
- `SYM-036` Controllers **MUST NOT** call `persist()` (`doctrine/orm`) or `flush()` and **SHOULD NOT** hold business rules; they turn the request into a command, dispatch it, and build the response.

## HTTP API

- `SYM-037` Each module **MUST** own its route file (`<module>-routes.php`), imported from `modules.php` with its `/api` prefix declared there.
- `SYM-038` Abuse-prone endpoints (login, signup, email resend, password reset) **MUST** be rate limited: `login_throttling` (`symfony/security-bundle`) on the login firewall, `#[RateLimit]` (`symfony/http-kernel` 8.1+) on the controllers of the others, naming a limiter configured under `framework.rate_limiter`; both need `symfony/rate-limiter`.
- `SYM-039` HTTP input **MUST** be a `*Request` DTO bound with `#[MapRequestPayload]` (`symfony/http-kernel` 6.4+) or `#[MapQueryString]` and validated with `#[Assert\...]` (`symfony/validator` 5.2+) constraints, never an inline `$validator->validate()` call; `#[MapQueryString]` **MUST** set `validationFailedStatusCode: 422` because it defaults to 404, and authorization **MUST NOT** live in the DTO. A non-nullable typed field whose denormalization format alone decides validity, such as a `\DateTimeImmutable` bound with `DateTimeNormalizer::FORMAT_KEY` (`symfony/serializer`), needs no `#[Assert\...]` constraint: a missing or malformed value already fails denormalization with the 422 before validation runs, and SYM-115 asks for its test instead. Input that a Symfony security authenticator (`json_login`, `form_login` or a custom authenticator, `symfony/security-bundle`) reads before any controller runs is outside this rule; the firewall config is the contract.
- `SYM-040` Each write action **MUST** have its own `*Request` DTO, and a `*Request` **MUST NOT** serve several actions. Input that a Symfony security authenticator (`json_login`, `form_login` or a custom authenticator, `symfony/security-bundle`) reads before any controller runs is outside this rule; the firewall config is the contract.
- `SYM-041` Every field the handler reads **MUST** be a required constructor parameter of the `*Request`, or optional with a default written in the constructor signature; a handler-read field **MUST NOT** be optional by accident (an uninitialized property).
- `SYM-042` Fields an endpoint ignores **SHOULD** be rejected by setting `AbstractNormalizer::ALLOW_EXTRA_ATTRIBUTES => false` and `DenormalizerInterface::COLLECT_EXTRA_ATTRIBUTES_ERRORS => true` (`symfony/serializer` 8.1+) in the `#[MapRequestPayload]` (`symfony/http-kernel`) `serializationContext`, so clients get a 422 instead of a silent success; `ALLOW_EXTRA_ATTRIBUTES => false` alone throws an `ExtraAttributesException` that the payload resolver does not turn into a 422. Input that a Symfony security authenticator (`json_login`, `form_login` or a custom authenticator, `symfony/security-bundle`) reads before any controller runs is outside this rule; the firewall config is the contract.
- `SYM-043` Date inputs **MUST** use an explicit format, `#[Assert\Date]` (`symfony/validator` 5.2+) on a `Y-m-d` string or `DateTimeNormalizer::FORMAT_KEY` (`symfony/serializer`) in the `serializationContext` of `#[MapRequestPayload]` or `#[MapQueryString]` (`symfony/http-kernel` 6.3+), never the loose default parser.
- `SYM-044` Client-chosen sort and filter fields **MUST** arrive as backed-enum (PHP 8.1+) `*Request` properties mapped to columns you chose to expose; raw input **MUST NOT** reach `orderBy()` (`doctrine/orm`), `addOrderBy()` or `where()` as a field name.
- `SYM-045` A `#[Assert\...]` (`symfony/validator` 5.2+) constraint **MUST** stay on the `*Request` property even when a value object also enforces it, so form users get a field-level 422 instead of a 500.
- `SYM-046` Create **MUST** return 201 (`Response::HTTP_CREATED`, `symfony/http-foundation`); a create that returns 200 is a violation.
- `SYM-047` State changes and deletes **MUST** return 204 with no body; reads return 200.
- `SYM-048` Controllers **MUST** return a `*Resource` in a `JsonResponse` (`symfony/http-foundation` 2.1+) or `Response` with an explicit status, and **MUST NOT** hand-assemble arrays; dedicated `*Resource` classes build the body.
- `SYM-049` A `*Resource` **MUST NOT** map a nested collection inline; nested relations **MUST** get their own `*Resource` class.
- `SYM-050` A `*Resource` **MUST** be built from the typed Result DTO the handler returns through `QueryBus::ask()`, never from array keys. A secret returned once at creation and stored only hashed (an access token, an API key) **MAY** be put in the `*Resource` from the value the controller generated; every other field of that `*Resource` still comes from a Result DTO read back through `QueryBus::ask()`.
- `SYM-051` Response keys **MUST** be snake_case, a single object **MUST** be wrapped in `data`, collections **MUST** add `meta` and `links`, and errors **MUST** use the RFC 9457 (formerly 7807) problem details shape Symfony's `ProblemNormalizer` (`symfony/serializer` 4.4+) emits (`type`, `title`, `status`, `detail`).
- `SYM-052` Dates **MUST** serialize as ISO 8601 with `format(\DATE_ATOM)` or the default `DateTimeNormalizer` (`symfony/serializer`).
- `SYM-053` Every API controller **MUST** carry attribute-driven OpenAPI documentation (`#[OA\Response]` (`zircote/swagger-php` 4.0+) and the like), with a matching `#[OA\Parameter]` for every route parameter.
- `SYM-054` The documented response example **MUST** match the `*Resource` output shape, with realistic data.
- `SYM-055` Webhook routes **MUST** live in their own route file (or be mounted by the Webhook component, `symfony/webhook` 6.3+), behind signature verification, on an entry open to the provider (`PUBLIC_ACCESS`, `symfony/security-core`), and **MUST NOT** sit behind user authentication.
- `SYM-056` Webhook processing **MUST** be dispatched to an async transport and **MUST** be idempotent: check an idempotency key against a tracking record first, no-op on repeats, and record the outcome so the tracking record always settles.
- `SYM-057` Controllers **MUST NOT** try/catch domain exceptions; each module **MUST** have a base `*Exception`, and its concrete domain exceptions extend it and carry `#[WithHttpStatus]` (`symfony/http-kernel` 6.3+) so they render themselves.

## Authorization

- `SYM-058` A message handler **MUST** receive the acting user as a field of its command and **MUST NOT** read `Security` (`symfony/security-bundle` 6.2+) or `TokenStorageInterface` (`symfony/security-core`); the controller takes the actor from the authenticated principal, never from the request body.
- `SYM-059` Every endpoint touching owned data **MUST** authorize the actor against the loaded entity with a Voter (`symfony/security-core`), checked in the handler through `AuthorizationCheckerInterface`; the controller **MUST** build the command's actor from the same authenticated token the Voter reads, so the handler runs on the synchronous bus, where the token is still in `TokenStorage`, and a handler **MUST NOT** use `find()` (`doctrine/orm`) plus a hand-written ownership check.
- `SYM-060` The authorization gate **MUST** throw a product `*Exception` carrying `#[WithHttpStatus(403)]` (`symfony/http-kernel` 6.3+) (or an `AccessDeniedException` (`symfony/security-core`) thrown on a Voter denial), and controllers **MUST NOT** build 403 responses inline.
- `SYM-061` Capability-gated endpoints **MUST** use `#[IsGranted]` (`symfony/security-http` 6.2+) with a class constant or a backed-enum (PHP 8.2+) `->value`, never a string literal.
- `SYM-062` State-changing and owned-data routes **MUST** require authentication through `access_control` (`symfony/security-bundle`) or `#[IsGranted('IS_AUTHENTICATED_FULLY')]` (`symfony/security-http` 6.2+); only genuinely public reads **MAY** use `PUBLIC_ACCESS` (`symfony/security-core`).
- `SYM-063` Once a product has a second application, each application surface **MUST** authenticate through its own firewall (`symfony/security-bundle`) and user provider, and firewalls and role enums (PHP 8.1+) are never shared.

## Domain model

- `SYM-064` Business logic **MUST** live in entity methods (invariants and state transitions), finders **MUST NOT** live on the entity, entities **SHOULD NOT** expose public setters that skip the rules, and logic spanning several aggregates **MUST** live in a handler.
- `SYM-065` A command handler **SHOULD** save one aggregate; other aggregates **SHOULD** be updated by a listener on `event.bus` that reacts to a domain event dispatched with `DispatchAfterCurrentBusStamp` (`symfony/messenger`).
- `SYM-066` Collection associations **MUST** be typed `Collection` (`doctrine/collections`) with generics (`Collection<int, OrderLine>`).
- `SYM-067` Entities and custom Doctrine types (`doctrine/dbal`) **MUST NOT** run queries or depend on `EntityManagerInterface` (`doctrine/orm`) or a repository; derived values **MUST** be computed from data already loaded.
- `SYM-068` A read model **MUST** be read-only: a `final readonly` (PHP 8.2+) DTO built by a query handler, or an `#[ORM\Entity(readOnly: true)]` (`doctrine/orm`) over a table the module does not write; mutations belong to the write entity.
- `SYM-069` Handlers and entities **MUST NOT** throw `\RuntimeException` or Symfony HTTP exceptions (`symfony/http-kernel`) for business rules; they **MUST** throw a named product exception.
- `SYM-070` Domain and application classes **MUST NOT** import `HttpFoundation` (`symfony/http-foundation`), `HttpKernel` (`symfony/http-kernel` 6.3+) or `Doctrine\` types, except ORM mapping attributes (`doctrine/orm`) and `Collection` (`doctrine/collections`) on entities, `#[WithHttpStatus]` on product exceptions and `Doctrine\DBAL\Connection` (`doctrine/dbal`) in read-model query classes (SYM-074, SYM-076); each vendor SDK or HTTP client **MUST** sit behind an interface with an adapter (the Doctrine repository is that adapter), while Symfony attributes, `Assert` constraints (`symfony/validator`), Messenger (`symfony/messenger` 4.1+), Uid (`symfony/uid` 5.1+) and PSR contracts **MAY** be imported.

## Doctrine persistence

- `SYM-072` A lookup by id **MUST** go through a repository method that throws a product exception when the row is missing, mapped to 404 with `#[WithHttpStatus(404)]` (`symfony/http-kernel` 6.3+); callers **MUST NOT** `find()` (`doctrine/orm`) and null-check the result.
- `SYM-073` A module **MUST NOT** add columns to another module's tables; it **MUST** create its own table keyed by the other module's id.
- `SYM-074` Cross-module data access that is not materialized under SYM-104 **MUST** be read-only, through an injected `Doctrine\DBAL\Connection` (`doctrine/dbal`) inside a repository or read-model query with id-based queries; a module **MUST NOT** insert, update or delete rows in another module's tables.
- `SYM-075` Once a second application exists, each application **MUST** own its read models (entities mapped `#[ORM\Entity(readOnly: true)]` (`doctrine/orm`)), its write models and its enums (PHP 8.1+).
- `SYM-076` Queries **MUST** go through a repository and fetch-join what they iterate; production classes outside repositories and read-model queries **MUST NOT** depend on DBAL `Connection` (`doctrine/dbal`).
- `SYM-077` A query rule used by more than one handler **SHOULD** live in one Specification or one named repository method instead of being repeated.
- `SYM-078` A Doctrine lifecycle callback or entity listener **MUST NOT** call `flush()` (`doctrine/orm`), or call `persist()` for the entity that triggered it; decide every field first and write once.
- `SYM-079` Publicly exposed identifiers **MUST NOT** be enumerable auto-increment integers; ids **MUST** be ULIDs or UUIDv7 (`symfony/uid` 6.2+) created by the caller.
- `SYM-080` A Doctrine migration **MUST** implement a `down()` (`doctrine/migrations`) that reverses it, or call `throwIrreversibleMigrationException()` with a note.
- `SYM-081` PHP FQCNs **MUST NOT** be stored in database columns (defaults, seeds, discriminator values); use plain string identifiers.
- `SYM-082` Lifecycle state **MUST** be a string column mapped to a backed enum with an index, never a boolean flag.
- `SYM-083` Doctrine-backed repositories **SHOULD** implement a domain interface by wrapping `EntityManagerInterface` (`doctrine/orm`), not extend `ServiceEntityRepository` (`doctrine/doctrine-bundle`), so `find*` is not public; `add()` **SHOULD** only `persist()`, because the `doctrine_transaction` middleware on `command.bus` flushes. `add()` **MAY** `flush()` when the entity has a unique index whose duplicate-key violation it translates under PHP-059: the `doctrine_transaction` middleware has already opened the transaction, so the flush sends the INSERT inside it, and the commit still happens in the middleware.
- `SYM-123` A repository **SHOULD** cover one aggregate (root plus children), not one table.

## Integrations

- `SYM-085` Every external system **MUST** sit behind a dedicated gateway class owned by the integrating module, one per vendor, with domain-language methods and typed DTOs; handlers, listeners and controllers **MUST NOT** call a vendor SDK or `HttpClientInterface` (`symfony/http-client-contracts` 1.1+) directly.
- `SYM-086` A decoded external payload **MUST** become a typed DTO once, at the edge, before any other code reads it.
- `SYM-087` HTTP integrations **MUST** use one scoped `HttpClient` (`symfony/http-client` 4.3+) per vendor, with base URL, timeouts and retry set in config and injected with `#[Target]` (`symfony/dependency-injection` 5.3+).
- `SYM-088` A parameter default for a vendor host **SHOULD** point at the real production host, not a placeholder.
- `SYM-089` A class that needs config values **SHOULD** receive them as typed constructor parameters with `#[Autowire(param: ...)]` (`symfony/dependency-injection`), not through `ParameterBagInterface`.
- `SYM-090` Outbound effects triggered by domain changes **MUST** hang off domain events handled by listeners on `event.bus`, so the integration can be replayed, retried or removed without touching domain code.

## Console and scheduling

- `SYM-091` Time-consuming or external work (HTTP calls, mail, heavy processing) **MUST** run in an asynchronous Messenger handler (`symfony/messenger` 4.1+) on a routed transport, never synchronously in a handler or controller; a mail call, including mail a console command sends as its own output, is SYM-020's, do not re-report it under this rule.
- `SYM-092` Every asynchronous message **MUST** be routed to a named transport explicitly (`#[AsMessage('async')]` (`symfony/messenger` 7.2+) or `framework.messenger.routing` (`symfony/framework-bundle`)), never left to a default or a fallback.
- `SYM-093` A transport carrying messages that call external systems (webhooks included) **MUST** declare an explicit `retry_strategy` (`symfony/framework-bundle`) and a `failure_transport`.
- `SYM-094` Handlers **SHOULD** throw `UnrecoverableMessageHandlingException` (`symfony/messenger`) for failures a retry cannot fix and `RecoverableMessageHandlingException` to force a retry.
- `SYM-095` Handlers in a long-running Messenger worker (`symfony/messenger` 4.1+) **SHOULD** load their entities by id on every call and keep none in properties, because the worker clears the entity manager after each message (`DoctrineClearEntityManagerWorkerSubscriber` from the Doctrine bridge, `symfony/doctrine-bridge` 4.4+).

## Performance

- `SYM-096` A query **MUST NOT** load a whole table and filter it in PHP (`findAll()` (`doctrine/orm`) then `array_filter()`); the condition **MUST** go into the DQL or `QueryBuilder`.
- `SYM-097` Filtering on an association **SHOULD** use a DQL (`doctrine/orm`) join, an `EXISTS` subquery or `COUNT` so the database decides; fetching every association row to filter in PHP **SHOULD NOT** be used.
- `SYM-098` A mapping **MUST NOT** declare `fetch: 'EAGER'` (`doctrine/orm`) on an association; associations **MUST** be loaded per query with a fetch join (`SELECT o, l FROM Billing\Order\Order o JOIN o.lines l`).
- `SYM-099` List and report queries **SHOULD** select only the columns they use (`SELECT NEW ResultClass(...)` (`doctrine/orm`) or a scalar select), and an aggregate report **SHOULD** be one `GROUP BY` query, never a PHP loop over entities.

## Module isolation

- `SYM-100` Product code **MUST** be organised into modules listed in `modules.php`, one root namespace per business capability (`Billing\`, `Orders\`), not into framework-type namespaces (`Service\`, `Repository\`, `Action\`) at the product root.
- `SYM-101` A module **MUST NOT** import another module's classes (entities, enums, messages, handlers, services or value objects), except a published domain event and an interface the consuming module owns that the providing module implements (SYM-102); `Framework\` is allowed from every module. A module's tests **MAY** also import another module's `Tests\*Factory` and the entity type its methods return, so they can seed the rows that module reads (SYM-074, SYM-111); every other cross-module import from tests is banned.
- `SYM-102` Cross-module collaboration **MUST** go through a contract (interface) defined by the consuming module and implemented by the providing module, or through a published domain event, never through any other import; a module **MUST** own its copy of any value object it needs, and a slice **MUST** live in the module that owns the capability.
- `SYM-103` Cross-module references **MUST** be plain columns holding the other module's id, never a Doctrine association (`ManyToOne` (`doctrine/orm`), `OneToMany`, `OneToOne`, `ManyToMany`) to another module's entity and never a database foreign key across modules.
- `SYM-104` Data another module owns but this module needs at runtime **MUST** be materialized on this module's own table and kept in sync by an event listener, not fetched across modules per request; a call through a consumer-owned contract (SYM-102) and a read-only query under SYM-074 are the two exceptions to materializing.
- `SYM-105` Once a second application exists, application namespaces **MUST NOT** import from each other, in either direction.
- `SYM-106` Once a second application exists, an application **MUST NOT** register a listener on another application's event (by attribute, tag or string FQCN).
- `SYM-107` Once a second application exists, every side effect of an application's action **MUST** be handled by that application's own listeners, and an application **MUST NOT** dispatch another application's domain events to reuse its cascades.

## Testing

- `SYM-108` Tests **MUST** use PHPUnit with the `#[Test]` attribute (`phpunit/phpunit`); a test that boots the kernel **MUST** extend `KernelTestCase` (`symfony/framework-bundle`) or `WebTestCase`; Pest **MUST NOT** be used.
- `SYM-109` Pure domain tests **SHOULD** extend `PHPUnit\Framework\TestCase` (`phpunit/phpunit`), so they run without booting the kernel or the database.
- `SYM-110` Tests that touch the database **MUST** isolate state with Foundry's `#[ResetDatabase]` attribute (`zenstruck/foundry` 2.9+, `phpunit/phpunit` 10+) on the test class and the `FoundryExtension` PHPUnit extension registered; the `ResetDatabase` and `Factories` traits are deprecated since Foundry 2.9.
- `SYM-111` Test data **MUST** come from factories and their named states; a hand-built `new Entity(...)` followed by `persist()` (`doctrine/orm`) where a state exists is a violation.
- `SYM-112` Every entity **MUST** ship a test factory: a `final` class extending `PersistentObjectFactory` (`zenstruck/foundry`), with named state methods for each lifecycle position.
- `SYM-113` Tests **MAY** fetch services from the test container (`static::getContainer()->get(...)`, `symfony/framework-bundle` 5.3+); production code still never fetches services from the container.
- `SYM-114` Controller happy-path tests **MUST** assert the full response structure (every key of the `*Resource`), not a spot-check.
- `SYM-115` Every `#[Assert\...]` (`symfony/validator` 5.2+) constraint on a `*Request` **MUST** have a `WebTestCase` (`symfony/framework-bundle`) test that triggers it and asserts the 422; a non-nullable typed field that SYM-039 leaves without a constraint because its denormalization format decides validity **MUST** have a `WebTestCase` test that sends a malformed value for that field and asserts the 422.
- `SYM-116` Any test that creates, updates or deletes data **MUST** assert the resulting database state with `assertSame` (`phpunit/phpunit`), re-reading through an `EntityManager` (`doctrine/orm`) that was cleared first.
- `SYM-117` A handler that dispatches a domain event **MUST** be tested by asserting the event class and its properties on `event.bus` (`InteractsWithMessenger` from `zenstruck/messenger-test` with `ZenstruckMessengerTestBundle` enabled in `test`: `$this->bus('event.bus')->dispatched()->messages(<EventClass>::class)`, or `InMemoryTransport::getSent()` (`symfony/messenger`) for an event routed to an `in-memory://` transport).
- `SYM-118` Side effects **MUST** be asserted (`assertEmailCount()` (`symfony/framework-bundle` 6.2+), `assertQueuedEmailCount()`, the notifier assertions, `InMemoryTransport::getSent()` (`symfony/messenger`)).
- `SYM-119` Every product `*Exception` **MUST** have a test that triggers it and asserts the HTTP status and message.
- `SYM-120` Every authenticated endpoint **MUST** have a test asserting the unauthenticated response, and every owned-resource endpoint a test asserting failure for a non-owner.
- `SYM-121` Controller tests **SHOULD** assert the dispatched command against an in-memory bus instead of running the handler. A controller that builds its `*Resource` from a query after dispatching (a create endpoint that reads the new record back under SYM-050) is exempt; its test runs the real handler, so the read-back finds the record and the full-response assertion of SYM-114 can pass.
- `SYM-122` An outbound-HTTP adapter's own tests **MUST** fake the HTTP client with `MockHttpClient` (`symfony/http-client` 6.3+) and `MockResponse` or `JsonMockResponse`, never the real network; tests of code above the adapter fake the port (SYM-070), not the HTTP client.
