<!-- Generated from kanon/catalog/architecture.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Architecture: Modules & Vertical Slices

Applies to: overall code organization, new features, module layout, slice shape, folder structure, placement of capabilities.

Lane boundaries: this family audits the slice as a unit (completeness, co-location, placement, naming). Route naming/middleware/status rules are owned by `http-api.md`; class-shape and single-action rules by `orchestration-di.md`; isolation import/FK rules by `isolation.md`. Note a missing piece once here; do not re-derive those families' per-line findings.

## Modules are bounded contexts

- `ARCH-001` Domain code **MUST** be organized into modules, one namespace per business capability (`App\Subscriptions`, `App\Orders`, `App\Billing`), not into framework-type folders (`app/Services`, `app/Repositories`, `app/Actions` as a global dumping ground).
- `ARCH-002` A module **MUST** be named after the business capability in the domain's own language, not after a technical role. One exception: an application surface (a panel or a set of routes for a different group of users than the customer app, such as staff; see AUTH-007) **MAY** be named after itself (`Backoffice`, `Admin`).
- `ARCH-003` Read-only contexts (reporting projections, CMS query layers, analytics) **MUST NOT** contain write commands or emit domain events. State changes belong to the owning context; a reporting context reacts to its events and answers queries.
- `ARCH-004` A project **SHOULD** keep a domain glossary (ubiquitous language table) in its docs; a slice that introduces a new context **SHOULD** add its key terms there.

## Vertical slices

- `ARCH-005` Every capability **MUST** ship as a vertical slice: one action folder holding all of its pieces. A slice's test files sit inside that folder itself, not in a module-level `Tests/` folder.
  - Write slice: `{Action}Command`, `{Action}CommandHandler`, `{Action}Controller`, `{Action}Request` (when the action reads request input, HTTP-009), `{Action}Resource` (when a body is returned), a named route, tests, and a past-tense domain event when state changes.
  - Write slice with no HTTP route (its command is dispatched by a job, a listener or a console command, for example): `{Action}Command`, `{Action}CommandHandler`, tests, the command's entry in the module's `Bus::map([...])` (ARCH-009), and a past-tense domain event when state changes. It has no controller, request, resource or named route; that they are missing is not a violation.
  - Batch command (a console command that dispatches another slice's command once per row, ARCH-017): the console command and its tests. It needs no command or handler of its own; that they are missing is not a violation.
  - Read slice: `{Action}Query` (when parameterized), `{Action}QueryHandler`, `{Action}Controller`, `{Action}Resource`, a named route, tests. A fixed-criteria listing **MAY** omit the query object.
  - Shared handler (ORCH-022): controllers that dispatch the same command or query sit in the folder of that action. Each further controller, its resource and its Form Request, when it reads request input, are named after what they do (`ShowPackingSlipController`, `PackingSlipResource`) and have their own named route and tests; they need no command, query or handler of their own, and that these are missing is not a violation.
- `ARCH-016` A write slice **MUST NOT** drop its command or handler because the work looks like infrastructure (a session, a cache); the infrastructure goes behind a contract the handler calls. Every action folder holding a `*Controller` therefore holds a `*Command` and a `*CommandHandler`, or a `*QueryHandler`.
- `ARCH-006` Slice pieces **MUST** be co-located in that one folder. Code **MUST NOT** be scattered across type-named folders (`Controllers/`, `Requests/`, `Resources/`, `Enums/`, `Events/`, `Listeners/` inside a module).
- `ARCH-007` Entity concept folders: a model **MUST** live in a folder with its factory (when PERS-006 requires one), its enums, and its exceptions (`Subscription/` holds `Subscription.php`, `SubscriptionFactory.php`, `SubscriptionStatus.php`, `SubscriptionAlreadyCancelledException.php`).
- `ARCH-017` A console command **MUST** live in the slice folder of the capability it triggers and **MUST** be registered by that capability's module, not left in `app/Console/Commands`. A batch command that dispatches another slice's command once per row is its own capability: it lives in its own folder, in the module that owns the batch, and that module registers it. A console command that triggers one action once stays in that action's folder.
- `ARCH-008` The namespace **MUST** mirror the directory path exactly.
- `ARCH-009` Every command/query **MUST** be wired to its handler explicitly (`Bus::map([...])` in the module's service provider), never by convention-based discovery.
- `ARCH-010` A module **SHOULD NOT** introduce domain-concern grouping (`Lifecycle/`, `Queries/`) until it exceeds roughly ten action folders; premature grouping is a deviation. A grouped action folder **MUST** still contain its full slice.

## Placement

- `ARCH-011` A slice **MUST** live in the context that owns the capability. If the production code of a slice needs to import or instantiate another module's classes to do its job, it is in the wrong place or the collaboration **MUST** become a contract or event (see `isolation.md`).
- `ARCH-012` A write command **MUST NOT** be added to a read-only or reporting context.
  - Duplicate of: `ARCH-003`

## Naming

- `ARCH-013` Classes, methods, commands, events, routes, and abilities **MUST** be named after the business language of their context.
- `ARCH-014` Technical/ETL/CRUD jargon **MUST NOT** be used where a domain term exists: `Manager`, `Processor`, `Helper`, `Util`, `Registry`, `Resolver`, `Transformer`, `Ingest`, `Upsert`, `Outcome`, generic `Service`.
- Suffixes are added only where the role would otherwise be ambiguous. With suffix: `{Action}Command`, `{Action}CommandHandler`, `{Action}Query`, `{Action}QueryHandler`, `{Action}Controller`, `{Action}Request`, `{Action}Resource`, `*Exception`, `*Listener`, `*Job`, `*Mail`. Without suffix: events (past-tense facts), models (nouns), enums (descriptive).
- `ARCH-015` Methods and parameters **MUST** be named after the value actually passed, not aspirational domain language the value is not (`forUser(int $userId)`, not `forMember(int $userId)` when the argument is a plain user id).
