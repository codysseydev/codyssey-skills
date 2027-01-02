<!-- Generated from kanon/catalog/http-api.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Routes, HTTP & API Serialization

Applies to: route files, middleware wiring, Form Request field rules, HTTP statuses, API resources, response shape, inbound webhooks.

Lane boundaries: Form Request shape (array-syntax rules, `authorize()` plus `rules()`, no inline `$request->validate()`) is owned by `orchestration-di.md`. This file owns what the rules accept and how input reaches the handler.

## Routes

- `HTTP-001` Each module **MUST** own its route file (`{module}-routes.php`), loaded by the module's service provider. A module route file loaded with `loadRoutesFrom()` **MUST** declare its `api` prefix and `api` middleware explicitly, because `loadRoutesFrom()` adds neither (`Route::prefix('api')->middleware('api')->group(...)`).
- `HTTP-002` Each user intent **MUST** have its own route; one endpoint **MUST NOT** pick its action from the request body, and one intent **MUST NOT** be reachable through two routes (a status change on a `PATCH` next to a dedicated cancel route). One endpoint serving several intents forces a single authorization rule to cover all of them.
- `HTTP-003` Every route **MUST** be named, following `{module}.{resource}.{action}` (`commerce.orders.create`). Thin public one-off routes **MAY** use a simple single-segment name.
- `HTTP-004` Route parameters **MUST** be plain ids, or the token of a link that meets AUTH-002, resolved inside the query/command handler. Route-model binding **MUST NOT** be used; implicit binding hides the lookup, skips the ownership gate, and couples routes to Eloquent.
- `HTTP-031` Every route id parameter **MUST** carry a pattern constraint (`whereNumber()`, `whereUlid()`, `whereUuid()`), so an id with the wrong format is a router 404 and reaches neither the controller nor the database. Without the constraint the result of a request with the id `abc` depends on the parameter type and the column: a 500 (`TypeError`) when the controller takes an `int`, a 500 (`QueryException`) on a PostgreSQL `uuid` or `bigint` column, and a 404 after a needless query on a ULID column. On a MySQL `bigint` column a string `12abc` finds row 12. `whereNumber()` checks for digits, not for size: a number above `PHP_INT_MAX` still passes it, and is a 500 when the controller takes an `int` or when a string reaches a PostgreSQL `bigint` column.
- `HTTP-005` Middleware aliases and groups **MUST** be registered in `bootstrap/app.php`; route files only apply them by name, they do not define them.
  - Duplicate of: `ORCH-037`

## Public vs authenticated

- `HTTP-006` State-changing routes and owned-data routes **MUST** sit inside an auth middleware group (`auth:sanctum`, plus `verified` for sensitive operations). Only genuinely public reads, and endpoints reached through a signed or token link that meets AUTH-002, **MAY** live outside it.
- `HTTP-007` Abuse-prone endpoints (login, signup, email resend, password reset) **MUST** carry a `throttle:` limiter.
- `HTTP-008` Privileged writes **MUST** carry capability middleware (`abilities:` / `can:`) referencing a typed constant, never a magic string (see `authorization.md`).
  - Duplicate of: `AUTH-006`
- `HTTP-034` A register or sign-in endpoint **MUST NOT** reveal whether an email exists: a taken and a new email get the same status and body.

## Form Request input

- `HTTP-009` Each write action that reads request input **MUST** have its own Form Request; a request **MUST NOT** branch on `isMethod()` to serve several actions. Request input means the body, the query string and uploaded files, not route parameters or the signed-in user, so a write action that reads none of it (`DELETE /threads/{id}`) needs no Form Request.
- `HTTP-010` Every field the handler reads **MUST** be `required`, or `required` plus `nullable`, or given an explicit default in the Form Request (an accessor on the request that returns a literal fallback, such as `''`, `false`, `25` or an explicit `null`; an accessor that returns the raw input with no fallback, such as `$this->get('note')`, is not a default); `sometimes` **MUST NOT** be used for a field the handler reads.
- `HTTP-033` A partial-update Form Request **MAY** use `sometimes` when the handler receives a changes object whose `null` means "not sent".
- `HTTP-011` Fields an endpoint ignores **SHOULD** be marked `prohibited` so clients get a 422 instead of a silent 204. A Form Request **SHOULD NOT** keep a validation rule for a field the handler no longer reads: delete the rule, or mark the field `prohibited` when clients may still send it.
- `HTTP-012` Date inputs **MUST** be validated with `date_format:Y-m-d` (or an explicit format) and read with `$request->date()`, never the loose `date` rule.
- `HTTP-013` Client-chosen sort and filter columns **MUST** be validated with `Rule::enum()` and mapped to columns you chose to expose; raw input never reaches `orderBy()` or `where()` as a column name.
- `HTTP-035` A controller **MUST** convert an enum-validated field into its enum case (`$request->enum()`) before it builds the command or query; a handler **MUST NOT** receive a raw wire string for a field that has an enum type.
- `HTTP-014` A field rule **MUST** stay in the Form Request even when a value object also enforces it, so form users get a field-level 422 instead of a 500 (the value object's invariants are in `models-domain.md`).
- `HTTP-015` A whole input array **MUST NOT** be passed or spread into `create()`, `update()` or `fill()`; the handler **MUST** list the columns it writes. A whole input array is `validated()`, `$request->all()` or `$request->input()` without a key, or any array taken out of the input by a key (`$request->input('order')`, `$request->only(['order'])['order']`). Not a violation: one field for one listed column (`'title' => $request->input('title')`), also when that column holds JSON, whatever the client puts inside it, and `$request->only([...])` when the names it lists are the columns. Models are unguarded (see `models-domain.md`), so every key of the array would become a column write: every validated key with `validated()`, any key the client sends with `all()` and `input()`.
- `HTTP-036` A list endpoint **MUST** bound its result set: a client-chosen limit or page size has a default and a maximum set in the Form Request, and the query never receives a null or unvalidated limit.
- `HTTP-037` A Form Request used for an update **SHOULD** exclude the current record from any `unique` rule with `Rule::unique(...)->ignore($id)`, so a caller can resubmit its own value; `$id` is a cast integer or a validated ULID, never free-form request input.

## HTTP status discipline

- `HTTP-016` Create **MUST** return 201 (via the resource's `withResponse()` or `->response()->setStatusCode(201)`).
- `HTTP-017` State changes and deletes **MUST** return 204 with no body.
- Reads return 200.
- A create returning 200, or a delete returning a body, is a violation.

## Response shape

- `HTTP-018` Responses **MUST** be built by dedicated `JsonResource` classes; controllers never hand-assemble arrays.
- `HTTP-019` A resource **MUST NOT** manually map a collection (`$this->items->map(...)`); nested relations get their own resource class and `::collection()`.
- `HTTP-020` A resource **MUST** read typed DTO/model properties, never associative-array keys; the feeding handler returns a Result DTO.
- `HTTP-021` Keys **MUST** be snake_case; a single object is wrapped in `data`; collections add `meta` and `links`; errors are a bare `message` (plus `errors` for validation) with no `data` wrapper.
- `HTTP-022` Dates **MUST** serialize via `->toIso8601String()`.
- `HTTP-023` Optional/relation fields **MUST** be conditional (`when(...)`, `whenLoaded(...)`).
- `HTTP-030` A resource **MUST** name every key it returns; it **MUST NOT** spread `parent::toArray()` or the model's attributes, with or without `Arr::except()`. A spread response leaks every new column, secrets included.

## API documentation

- `HTTP-024` Every API controller **MUST** carry attribute-driven documentation (Scribe's `#[Endpoint]`, `#[Group]`, `#[Response]`, plus `#[Authenticated]` and `#[UrlParam]` where relevant, from the `knuckleswtf/scribe` package, or an equivalent generator's attributes). An undocumented endpoint is incomplete work.
- `HTTP-025` The `#[Response]` example **MUST** match the resource's actual output shape, with realistic example data; a documented shape that lies is worse than none.
- `HTTP-026` Every route parameter **MUST** have a matching `#[UrlParam]`.
- `HTTP-032` Every query parameter an endpoint reads **MUST** have a matching `#[QueryParam]`.

## Inbound webhooks

- `HTTP-027` Webhook routes **MUST** live in their own route file loaded via `loadRoutesFrom()`, behind a signature-verification middleware, CSRF-excepted in `bootstrap/app.php`, and **MUST NOT** sit behind user auth middleware. A signature that covers the request body **MUST** be checked against the raw body (`$request->getContent()`), never against a parsed and re-encoded copy: the copy can differ from the signed bytes, and then a genuine message is refused. A signature the code computes itself **MUST** be compared in constant time with `hash_equals()`. When the provider signs the time of sending with each delivery (a timestamp header, for example), the check **SHOULD** refuse a message older than a tolerance the project sets (the default of the provider's SDK counts), so a captured message cannot be sent again later. A date that says when the event happened, such as `created_at` in the body, is not such a timestamp, because a later retry carries the same value. Not a violation: a provider's SDK or a package that does these checks itself (the code still has to hand it the raw body when the signature covers the body), a public-key signature checked with a verify function instead of `hash_equals()`, a provider that signs something other than the raw body (selected fields, sorted form parameters, a timestamp and a token), for the raw-body part only (the check then signs what the provider's documentation names), and a provider that signs no time of sending, for the tolerance part only.
- `HTTP-028` Webhook processing **MUST** be queued and **MUST** be idempotent with tracking: check an idempotency key against a tracking record and no-op on repeats BEFORE any domain work; then record the outcome (`markProcessed()` / `markFailed($error)`), with the domain work wrapped so the tracking record always settles.
- `HTTP-029` Webhook jobs **MUST** declare explicit `$tries` and `$backoff`.
