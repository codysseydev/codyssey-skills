---
paths:
  - 'src/**'
---

# Node: HTTP

The HTTP edge of a Node.js backend: validation, DTOs and error mapping. The HTTP edge is the code that reads the request or writes the response: the HTTP entry of a slice, authentication and the error mapper. A handler is not part of it.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## The HTTP edge

- `NHTTP-001` **The actor comes from the authenticated principal, never from request input.** Who is calling, with their roles and their tenant, comes from what authentication verified (a session, a verified token). The HTTP edge passes it on the command or query to each handler that needs it. No body, path, query or header value that the client can set names the caller or sets the caller's own role. An id in the request says which record is meant and is not proof of access; the lookup of an owned record is in `node-security.md`. An admin who acts on another user sends that user's id as the target, next to the actor. **MUST**.
  - Why: a client can send any value, so a `userId` in the body lets each caller act as anyone.

    ```ts
    type Principal = { userId: string };
    type CancelOrder = { orderId: string; actorId: string };

    // Wrong: the caller picks the actor.
    export const fromBody = (body: {
      orderId: string;
      userId: string;
    }): CancelOrder => ({ orderId: body.orderId, actorId: body.userId });

    // Right: the body names the order, the session names the actor.
    export const fromRequest = (
      body: { orderId: string },
      principal: Principal,
    ): CancelOrder => ({ orderId: body.orderId, actorId: principal.userId });
    ```
  - Source: Insecure Direct Object Reference Prevention https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html
  - From: AUTH-001
- `NHTTP-002` **A breaking change to a published endpoint gets a new version.** An endpoint is published when a client that is deployed separately from the API calls it: a mobile app, a browser bundle, another team, a customer. Treat an endpoint as published unless the project says that all its clients ship with it. A breaking change removes, renames or retypes a response field, adds a required request field, rejects input that was accepted, or changes a status code. It goes into a new version of that endpoint with its own schema and response mapper, and the old version stays until its clients have moved. A new response field or an optional request field is not a breaking change. Rejecting input that never worked is not one either. A change that another rule of this file asks for, such as a maximum page size, goes into a new version too. Once the new version exists, the old one may keep breaking that rule until it is removed. A data leak or a missing access check is fixed in place at once. **SHOULD**.
  - Why: a separately deployed client cannot change at the same moment as the API, so the old client breaks on the day of the release.

    ```ts
    export type OrderResponseV1 = { id: string; total: string };
    export type OrderResponseV2 = { id: string; total: number };

    // Wrong: the endpoint that sent OrderResponseV1 starts to send a number.
    // Right: a second version sends OrderResponseV2, and the first one keeps its type.
    ```
  - Source: AIP-180: Backwards compatibility https://google.aip.dev/180
  - From: new

## Validation

- `NHTTP-003` **Every request input is parsed once at the HTTP edge, with a schema.** The body, the path parameters, the query and each header the code reads go through a schema of a Standard Schema library before a handler or other use-case code reads them. Authentication and a webhook signature check read the raw request first. Zod is the named implementation. The handler gets the parsed output and does not check its shape again (TSDESIGN-003). The type of the parsed input is derived from the schema with `z.infer`, not written a second time (TS-004). A command that adds the actor or a path id is a type of its own. The schema checks shape and format; a rule that needs a lookup, such as "this email is taken", stays in the handler or the domain. **MUST**.
  - Why: types are gone at run time, so a typed body that no schema parsed can hold anything, and each query value is a string.

    ```ts
    import type { IncomingMessage } from 'node:http';
    import * as z from 'zod';

    const MAX_BODY_BYTES = 1_048_576;

    // The capped read of NSEC-001: `json(request)` would collect a body of any size.
    async function readBody(body: AsyncIterable<Buffer>, maxBytes: number): Promise<Buffer> {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of body) {
        size += chunk.length;
        if (size > maxBytes) throw new RangeError(`Over ${maxBytes} bytes`);
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    }

    const placeOrder = z.object({ sku: z.string(), quantity: z.int().positive() });
    export type PlaceOrder = z.infer<typeof placeOrder>;

    export async function readPlaceOrder(
      request: IncomingMessage,
    ): Promise<z.ZodSafeParseResult<PlaceOrder>> {
      // Throws when the body is over the cap (the caller answers 413) or is not valid JSON (400, NHTTP-009).
      const text = (await readBody(request, MAX_BODY_BYTES)).toString('utf8');
      const body: unknown = JSON.parse(text);
      return placeOrder.safeParse(body);
    }
    ```
  - Check: in part, the type-aware Oxlint rules of NHTTP-004: `typescript/no-unsafe-type-assertion` reports a body that is cast to a type, and `typescript/no-unsafe-assignment`, `typescript/no-unsafe-member-access`, `typescript/no-unsafe-return` and `typescript/no-unsafe-argument` report a body typed `any` that is used without a schema. Nothing reports a query value or a header read without one.
  - Source: Input Validation vs Domain Validation: Where Each Belongs https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/input-validation-vs-domain-validation
  - From: ORCH-025
- `NHTTP-004` **Decoded data from outside is `unknown` until a schema has parsed it.** This covers webhook payloads, third-party responses and queue messages; other request input is NHTTP-003. The payload is decoded to `unknown` and parsed with a schema where it enters, before any code reads a field. A type assertion or a type argument is not a parse: `JSON.parse(text) as PaymentEvent` and the typed call of TS-003 check nothing at run time, so the type that TS-003 asks for is derived from the schema. The schema lists only the fields the code uses and does not reject others, because the sender may add a field at any time. This is the Node form of TSDESIGN-003 for these payloads. Rows of the project's own database are not covered. **MUST**.
  - Why: a wrong type from a cast fails far from the cause, for example as `NaN` in a stored total. In this example the text is a queue message.

    ```ts
    import * as z from 'zod';

    const paymentEvent = z.object({
      orderId: z.string(),
      status: z.enum(['paid', 'failed']),
    });
    export type PaymentEvent = z.infer<typeof paymentEvent>;

    // Wrong: JSON.parse(text) as PaymentEvent
    export function fromPaymentEvent(text: string): PaymentEvent {
      const body: unknown = JSON.parse(text);
      return paymentEvent.parse(body);
    }
    ```
  - Check: Oxlint, type-aware: `typescript/no-unsafe-type-assertion` reports the cast; `typescript/no-unsafe-assignment`, `typescript/no-unsafe-member-access`, `typescript/no-unsafe-return` and `typescript/no-unsafe-argument` report an `any` from `JSON.parse` that is used without a schema. They run only with `--type-aware` or `options.typeAware`; without it they pass with no warning. `typescript/no-unsafe-type-assertion` also reports casts that TS-007 allows: a brand, a type guard, the `Record` lookup and a test fixture. Write the first two without a cast, or disable that one rule with a reason (TSTOOL-002). It does not report a call such as `http.get<PaymentEvent>(url)`, only a cast inside the client.
  - Source: Turn Decoded JSON Into a DTO at the Edge https://codyssey.dev/quick-tips/turn-decoded-json-into-a-dto-at-the-edge
  - From: INT-004
- `NHTTP-005` **A list endpoint has a default and a maximum page size.** Both are set in the query schema of the endpoint (NHTTP-003), so the handler always gets a page size within the limit. This holds for a stored list that is only small today. Exempt are a fixed list in the code, an endpoint that always returns a fixed number of rows (a top ten), and the parts of one object that are saved with it, such as the lines of one order. How the query pages is in `node-persistence.md`. **MUST**.
  - Why: without a maximum one request can load a whole table.

    ```ts
    import * as z from 'zod';

    const listOrders = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
    });
    export type ListOrders = z.infer<typeof listOrders>;

    export const readListOrders = (url: URL): z.ZodSafeParseResult<ListOrders> =>
      listOrders.safeParse(Object.fromEntries(url.searchParams));
    ```
  - Source: API4:2023 Unrestricted Resource Consumption https://api-security.owasp.org/editions/2023/en/0xa4-unrestricted-resource-consumption/
  - From: HTTP-036

## DTOs

- `NHTTP-006` **Input, output and persistence shapes are separate types.** The input type and the output type of a handler are declared for its use case, and neither is the type of a database row or an ORM entity. Use cases that return the same resource may share its output type. The output type is what the handler returns; the mapper of NHTTP-007 builds the response from it. A row is never sent as a response. This asks for one type per boundary, not for a chain of types with the same fields (DESIGN-001): the output of the input schema may be the command itself when the command adds no actor or path id (NHTTP-001, NHTTP-003). **MUST**.
  - Why: TypeScript accepts a variable with extra fields where a type with fewer is expected, and `JSON.stringify` sends every field the object has.

    ```ts
    type OrderRow = { id: string; total: number; note: string };
    type OrderResult = { id: string; total: number };

    // Wrong, and it compiles: the result still holds the internal note.
    export const show = (row: OrderRow): OrderResult => row;

    // Right
    export const fromOrderRow = (row: OrderRow): OrderResult => ({
      id: row.id,
      total: row.total,
    });
    ```
  - Source: Don't Return the Eloquent Model From a Handler https://codyssey.dev/quick-tips/dont-return-the-eloquent-model-from-a-handler
  - From: ORCH-020
- `NHTTP-007` **One mapper per resource names every response field.** Every endpoint that returns the resource builds it with the same mapper, named as TSDESIGN-006 asks. A new version of the response (NHTTP-002) has a mapper of its own, with the version in its name. The mapper writes each field by name: no spread of the source object and no source object returned as it is. A nested resource goes through its own mapper. A plain value, such as an amount with its currency, may be written inline, field by field. A shorter form for a list is a resource of its own. Values are written in their JSON form: a date as an ISO 8601 string, a `bigint` as a string, a missing value as `null`. **MUST**.
  - Why: a spread sends each column added later, secrets included, and `tsc` accepts it. `JSON.stringify` throws on a `bigint` and drops a field whose value is `undefined`.

    ```ts
    type Order = { id: string; total: number; date: Date; note: string };
    type OrderResponse = { id: string; total: number; date: string };

    // Wrong, and it compiles: the spread also sends note.
    export const fromOrderSpread = (order: Order): OrderResponse => ({
      ...order,
      date: order.date.toISOString(),
    });

    // Right
    export const fromOrder = (order: Order): OrderResponse => ({
      id: order.id,
      total: order.total,
      date: order.date.toISOString(),
    });
    ```
  - Source: Refactoring Ergodnc - Business Logic Out of a Laravel Controller https://codyssey.dev/code-reviews/ergodnc-business-logic-out-of-laravel-controllers
  - From: HTTP-030

## Error mapping

- `NHTTP-008` **Domain errors carry no HTTP, and one function maps them to a status.** For an expected failure, handlers and domain code throw named error classes (TSDESIGN-008) that hold no status code, and never an HTTP exception of a framework. One function at the HTTP edge turns a thrown error into a status for all endpoints; an endpoint does not catch a domain error itself. A failure that a handler returns as a union (TSDESIGN-009) gets its status and message at the HTTP edge too, in a lookup or a `switch` that covers every reason (TSDESIGN-010, TS-012). **MUST**.
  - Why: the same handler also runs from a queue job or a command-line script, where a 409 means nothing. One function keeps one status per kind of error, and the `Record` fails to compile when a kind has no status.

    ```ts
    type ErrorKind = 'not_found' | 'conflict' | 'forbidden';

    export abstract class DomainError extends Error {
      abstract readonly kind: ErrorKind;
    }

    export class OrderAlreadyShipped extends DomainError {
      readonly kind = 'conflict';

      constructor() {
        super('The order has already shipped.');
      }
    }

    const statusByKind: Record<ErrorKind, number> = {
      not_found: 404,
      conflict: 409,
      forbidden: 403,
    };

    // For thrown errors of our own code. An error of the server or framework keeps its status (NHTTP-009).
    export const statusOf = (error: unknown): number =>
      error instanceof DomainError ? statusByKind[error.kind] : 500;
    ```
  - Check: in part, Oxlint `typescript/only-throw-error` (type-aware) reports a thrown string or plain object. It does not see a status on an error class.
  - Source: Throw a Domain Exception, Not a Framework One https://codyssey.dev/quick-tips/throw-a-domain-exception-not-a-framework-one
  - From: MD-032
- `NHTTP-009` **Every error response has the same body.** The body is one type, declared once: `message`, plus `errors` with the messages per field when request input fails its schema. For a domain error, `message` is the error's own message. Failed request input answers 422, and a required body that is empty, or a body that is not valid JSON, answers 400; a webhook the API receives is request input too. A third-party response the API fetched is not: when it fails its schema (NHTTP-004), that is an unexpected error (NHTTP-010), so the mapper of NHTTP-008 does not turn every thrown schema error into a 422. An error that the server or framework raises while the error mapper can still send a response, such as an unknown route, a missing session or a body over the size limit, keeps its status and gets this body too, with a `message` the project writes. No endpoint writes its own error body, and no error is sent with a 2xx status. **MUST**.
  - Why: a client parses errors with one function, and a second shape needs a second one. RFC 9457 also defines one error format, with other field names.

    ```ts
    import * as z from 'zod';

    export type ErrorBody = {
      message: string;
      errors?: Record<string, string[] | undefined>;
    };

    // The error of a failed safeParse of request input, sent with a 422.
    export const fromInputError = (error: z.ZodError): ErrorBody => ({
      message: 'The request is not valid.',
      errors: z.flattenError(error).fieldErrors,
    });
    ```
  - Source: RFC 9457: Problem Details for HTTP APIs https://www.rfc-editor.org/rfc/rfc9457
  - From: HTTP-021
- `NHTTP-010` **An unexpected error is logged once at the HTTP edge and answers a generic 500.** An error with no status under NHTTP-008 or NHTTP-009 is logged there with its stack, and the client gets a fixed `message`: no text, stack, query or class name of the error. A queue consumer or a script logs it at its own entry point. Code below the edge does not log an error and throw it again; swallowing it is PHP-056. **MUST**.
  - Why: an error message can hold a table name, a file path or a query, and an error logged at each level shows as several failures.

    ```ts
    import type { ServerResponse } from 'node:http';

    type Log = { error(fields: { stack: string | undefined }, message: string): void };

    export function answerUnexpected(
      error: unknown,
      response: ServerResponse,
      log: Log,
    ): void {
      // The stack only: the error object can carry a request with its Authorization header (NSEC-020).
      log.error({ stack: error instanceof Error ? error.stack : undefined }, 'request failed');
      response.writeHead(500, { 'content-type': 'application/json' });
      // The body type of NHTTP-009.
      response.end(JSON.stringify({ message: 'Something went wrong.' }));
    }
    ```
  - Source: Error Handling https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html
  - From: new
