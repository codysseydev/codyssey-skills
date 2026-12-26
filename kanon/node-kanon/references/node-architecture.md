---
paths:
  - 'src/**'
---

# Node: architecture

Vertical slices, command and query handlers and orchestration in a Node.js backend.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Vertical slices

- `NARCH-001` **One use case, one folder.** A slice is the folder `src/modules/<module>/<slice>/`, named after the use case, for example `place-order`. It holds the command or query (`place-order.command.ts` or `place-order.query.ts`), its handler (`place-order.handler.ts`), its input schema (`place-order.schema.ts`), its tests in `tests/` and one entry file for each way to start it: `place-order.http.ts` for HTTP, `place-order.consumer.ts` for a queue, `place-order.cli.ts` for the command line, `place-order.listener.ts` for an event. A schedule starts one of these, for example the CLI entry. A piece that the use case does not need is left out, for example a query type when there is no input. Every slice has exactly one handler. **MUST**.
  - Why: a change to a use case stays in one folder, and deleting the use case means deleting that folder. When the way an order is placed changes, the change is in `src/modules/orders/place-order/`.
  - Check: guard row NARCH-001 in `guard-rows.md`: a folder with an HTTP, queue or command-line entry file (`*.controller.*` in a Nest app) or a handler file holds exactly one handler file. It does not judge a listener and does not see a missing test or schema.
  - Source: Vertical Slice Architecture https://codyssey.dev/courses/building-maintainable-php-applications-architectures/vertical-slice-architecture
  - From: ARCH-005
- `NARCH-002` **Folders are named for the business, not for a file type or a layer.** Below a module there is no `controllers/`, `services/`, `dto/`, `infrastructure/` or similar folder. Code that several slices of a module share sits in a folder named for the domain concept: `src/modules/orders/order/` holds the `Order` class and its errors. An adapter for an outside system sits in the concept folder it serves and is named for that system, for example `credit-limit/acme-credit-limits.ts`. A `tests/` folder is allowed, and `node-persistence.md` names the persistence folder. **MUST**.
  - Why: the name `src/modules/orders/services/` says nothing about what the code does, so any class can end up there. In `src/modules/orders/order/` a reader finds the `Order` class, its status and its errors together.
  - Check: guard row NARCH-002 in `guard-rows.md`: a list of folder names such as `controllers`, `dto` and `infrastructure`, judged only below the module root.
  - Source: Laravel Folder Structure Is Not an Architecture https://codyssey.dev/courses/laravel-best-practices/laravel-folder-structure-is-not-an-architecture
  - From: ARCH-006

## Command and query handlers

- `NARCH-003` **A handler has one public method, `handle`.** There is one handler class per use case. Its dependencies come through the constructor (NISO-010). `handle` takes the command or query and returns a plain typed result, or nothing. It never returns a domain object or a database row. A second public method is a second use case with its own slice. **MUST**.
  - Why: the constructor and `handle` show what the use case needs and what it returns, so a test builds the class with fakes and calls one method. A class with `place`, `cancel` and `refund` needs the dependencies of all three in every test.

    ```ts
    // src/modules/orders/place-order/place-order.handler.ts
    import type { EventPublisher } from '../../../shared/event-publisher.ts';
    import type { BillingFacade } from '../../billing/index.ts';
    import { OrderNotFound } from '../order/order-not-found.ts';
    import type { Order } from '../order/order.ts';
    import { OrderPlaced } from './order-placed.event.ts';
    import type { PlaceOrderCommand } from './place-order.command.ts';

    type Orders = {
      find(key: { orderId: string; customerId: string }): Promise<Order | undefined>;
      save(order: Order): Promise<void>;
    };

    export type PlaceOrderResult = { readonly orderId: string; readonly totalInCents: number };

    export class PlaceOrderHandler {
      readonly #orders: Orders;
      readonly #billing: Pick<BillingFacade, 'creditLimit'>;
      readonly #events: EventPublisher;

      constructor(orders: Orders, billing: Pick<BillingFacade, 'creditLimit'>, events: EventPublisher) {
        this.#orders = orders;
        this.#billing = billing;
        this.#events = events;
      }

      async handle({ orderId, customerId }: PlaceOrderCommand): Promise<PlaceOrderResult> {
        const order = await this.#orders.find({ orderId, customerId });
        if (order === undefined) throw new OrderNotFound(orderId);

        const creditLimit = await this.#billing.creditLimit(customerId);
        const { totalInCents } = order.place(creditLimit.amountInCents);
        await this.#orders.save(order);
        await this.#events.publish(new OrderPlaced({ orderId, customerId, totalInCents }));

        return { orderId, totalInCents };
      }
    }
    ```
  - Source: The Command Pattern: Commands and Command Handlers https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/command-pattern-commands-and-command-handlers
  - From: ORCH-019
- `NARCH-004` **A command changes state, a query only reads.** A query handler saves nothing, publishes no event and calls no command handler. A command handler may return an id or a small result. **MUST**.
  - Why: a query can then run twice, be cached or be retried without harm. If `GetInvoiceHandler` also marks the invoice as seen, a page refresh changes the data.
  - Source: Command Query Separation: Commands Change State, Queries Return It https://codyssey.dev/quick-tips/commands-change-state-queries-return-it
  - From: new
- `NARCH-005` **A command or query is plain typed data, the acting user included.** It is a `type` with one readonly property per input field: ids, scalars, value objects, and readonly lists or plain objects made of these. When it has exactly the fields of the input schema, it may be `Readonly<z.infer<typeof schema>>`, with `.readonly()` on each list and object inside the schema. It carries no request object, domain object or database row. The id of the acting user is a field. An HTTP entry fills it from the authenticated user, never from the request. A queue message or a CLI argument carries the id, and the schema checks it. A command that no person started, such as one from an event or a schedule, has no such field. A handler does not read that id from a request or from `AsyncLocalStorage`. A query whose result depends on the user names the user too. **MUST**.
  - Why: a queue consumer and a test have no logged-in user, so they can run the handler only when the user is part of the input. In this command `customerId` is the customer who places the order.

    ```ts
    // src/modules/orders/place-order/place-order.command.ts
    export type PlaceOrderCommand = {
      readonly orderId: string;
      readonly customerId: string;
    };
    ```
  - Source: Laravel Auth::user() Inside the Use Case https://codyssey.dev/courses/laravel-best-practices/laravel-auth-user-inside-the-use-case
  - From: ORCH-021
- `NARCH-006` **An entry point turns input into a command or query and calls one handler.** This holds for an HTTP entry, an event listener, a queue consumer and a CLI command. The entry point checks input from outside the app with the schema, builds the command, awaits the handler and builds the response. An in-process event is already typed and needs no schema check. An entry point holds no business rule and touches no repository or transaction. Middleware and hooks that run before it hold no business rule either. Authentication and a check of the caller's role are not business rules in this sense. Whether the caller may act on this record is decided by the handler's lookup when it is a question of ownership (NSEC-017), and by the domain code for any other rule. Two entry points of one use case call the same handler. **MUST**.
  - Why: a second way to start the use case then needs only a new entry point. If the credit check sits in the HTTP entry, an order placed from a queue skips it. In this example the HTTP edge parses the JSON and passes the body and the authenticated customer to `respond`, so a malformed body never reaches the entry. `node-http.md` sets the error body. The mapper names every field of the body, because `Response.json(result)` also sends a field that a later change adds to the result.

    ```ts
    // src/modules/orders/place-order/place-order.http.ts
    import { fromInputError } from '../../../shared/http-errors.ts';
    import type { PlaceOrderHandler, PlaceOrderResult } from './place-order.handler.ts';
    import { placeOrderSchema } from './place-order.schema.ts';

    export class PlaceOrderHttp {
      readonly #placeOrder: Pick<PlaceOrderHandler, 'handle'>;

      constructor(placeOrder: Pick<PlaceOrderHandler, 'handle'>) {
        this.#placeOrder = placeOrder;
      }

      async respond(body: unknown, customer: { id: string }): Promise<Response> {
        const input = placeOrderSchema.safeParse(body);
        if (!input.success) return Response.json(fromInputError(input.error), { status: 422 });

        const { orderId } = input.data;
        const result = await this.#placeOrder.handle({ orderId, customerId: customer.id });
        return Response.json(fromPlaceOrderResult(result));
      }
    }

    function fromPlaceOrderResult(result: PlaceOrderResult) {
      return { orderId: result.orderId, totalInCents: result.totalInCents };
    }
    ```
  - Source: Laravel Controllers Calling Other Controllers https://codyssey.dev/courses/laravel-best-practices/laravel-controllers-calling-other-controllers
  - From: ORCH-047
- `NARCH-007` **The entry point calls its handler directly, not through a bus.** It gets the handler when it is wired and calls `handle`. Behavior around one handler, such as a log line or a cache, is a class with the same `handle` that wraps the handler in the composition root (NISO-011). It sits in the slice folder, in a file such as `cached-get-credit-limit.ts` and not `*.handler.ts`, which the NARCH-001 row counts. A project may add a command and query bus when the same middleware has to run around most handlers, and it writes down which middleware. A framework that brings its own bus is decided in that framework's pack. **SHOULD**.
  - Why: with `placeOrder.handle(command)`, `tsc` checks the argument and the result, and "go to definition" opens the handler. With `bus.execute(command)` the bus finds the handler at run time, so a missing registration shows only on the first call.
  - Source: The Command Bus https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/command-bus
  - From: new

## Orchestration

- `NARCH-008` **A handler coordinates and holds no business rule.** It loads, calls a domain object or a pure function beside the type (TSDESIGN-001), saves and publishes. Calculations, eligibility and status decisions live in the domain code. SQL, HTTP calls, files and mail live in a class behind a contract (NISO-010). A guard on missing data and the choice of which domain method to call may stay in the handler. A handler does not call another handler, the same as PHP-064 in `php-kanon`: what two use cases share moves into the domain code, and a use case that follows another one starts from an event. The wrapper of NARCH-007 is not a handler in this sense. **MUST**.
  - Why: a rule in the domain class holds for every caller, and a test of it needs no fakes. The handler of NARCH-003 calls `order.place(limit)`. If it compared the total with the limit itself and then set `order.status = 'placed'`, the next handler that places an order would need a copy of that check. A repository saves `order.state` and passes it to the constructor on the next load, so an order that is already placed is refused then too.

    ```ts
    // src/modules/orders/order/order.ts
    import { CreditLimitExceeded } from './credit-limit-exceeded.ts';
    import { OrderAlreadyPlaced } from './order-already-placed.ts';
    import { OrderStatus } from './order-status.ts';

    export type OrderState = {
      readonly id: string;
      readonly customerId: string;
      readonly totalInCents: number;
      readonly status: OrderStatus;
    };

    export class Order {
      #state: OrderState;

      constructor(state: OrderState) {
        this.#state = state;
      }

      get state(): OrderState {
        return this.#state;
      }

      place(creditLimitInCents: number): { totalInCents: number } {
        const { id, totalInCents, status } = this.#state;
        if (status !== OrderStatus.Draft) throw new OrderAlreadyPlaced(id);
        if (totalInCents > creditLimitInCents) throw new CreditLimitExceeded(id);
        this.#state = { ...this.#state, status: OrderStatus.Placed };
        return { totalInCents };
      }
    }
    ```
  - Source: Domain Services and Application Services https://codyssey.dev/courses/building-maintainable-php-applications-domain-driven-design/domain-services-and-application-services
  - From: ORCH-001
- `NARCH-009` **A domain event is a past-tense fact that carries ids and plain values.** It is a class such as `OrderPlaced`, without an `Event` suffix, in `order-placed.event.ts` in the slice that raises it, or in the concept folder when the domain code creates it or two slices raise it. When another module listens, `contracts.ts` exports it (NISO-009). Its fields are readonly: ids, strings, numbers, booleans, dates, and readonly lists or plain objects made of these. It carries no domain object and no other class of the module, and it has no methods. **MUST**.
  - Why: the listener gets a record of what happened. If the event carried the `Order`, a listener in `billing` could call `order.place()`, and a change to `Order` could break it.

    ```ts
    // src/modules/orders/place-order/order-placed.event.ts
    export class OrderPlaced {
      readonly orderId: string;
      readonly customerId: string;
      readonly totalInCents: number;

      constructor(fact: { orderId: string; customerId: string; totalInCents: number }) {
        this.orderId = fact.orderId;
        this.customerId = fact.customerId;
        this.totalInCents = fact.totalInCents;
      }
    }
    ```
  - Source: Domain Events in Domain-Driven Design https://codyssey.dev/courses/building-maintainable-php-applications-domain-driven-design/domain-events-in-domain-driven-design
  - From: MD-022
- `NARCH-010` **The handler publishes the event, after the change is committed.** The domain object, the repository and the entry point do not publish. The domain method returns the event, or the values to build it. A row written to an outbox in the same transaction is a save, not a publish. With an outbox, the process that reads the rows publishes them, and the handler does not. `node-persistence.md` covers the transaction. **MUST**.
  - Why: if the handler publishes `OrderPlaced` first and the save fails, or publishes inside a transaction that is then rolled back, `billing` sends an invoice for an order that was never placed.
  - Source: Domain Events https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/domain-events
  - From: ORCH-026
- `NARCH-011` **`src/shared/` holds infrastructure and imports no module.** It holds, for example, the event publisher contract, a logger and a clock. A domain concept does not go there, even when two modules have one: each module has its own. `src/config/` imports no module either. **MUST**.
  - Why: every module may import `src/shared/`. A `Money` class there ties all modules to one class, and a change for `billing` can break `orders`. If `src/shared/` also imports `orders`, every module depends on `orders`.
  - Check: guard row NARCH-011 in `guard-rows.md`: a file in `src/shared/` or `src/config/` that imports from `src/modules/`. The NISO-002 row does not report this when the import names the module's `index.ts`.
  - Source: Context Mapping in Domain-Driven Design https://codyssey.dev/courses/building-maintainable-php-applications-domain-driven-design/context-mapping-in-domain-driven-design
  - From: ISO-004
- `NARCH-012` **In a codebase being migrated, a new capability is a slice in `src/modules/`.** This is the Node form of PHP-072 in `core-kanon`. No code for it goes into legacy code, which is what sits outside `src/modules/`, `src/shared/`, `src/config/`, `src/persistence/`, `src/app.ts` and the start files, such as `src/routes/` and `src/services/`. PHP-071, PHP-074 and PHP-075 hold with their own keywords. The switch of PHP-074 sits where `src/app.ts` registers the route. **MUST**.
  - Why: a refund added to `src/services/orders.service.ts` makes the class that has to move bigger. As the slice `src/modules/orders/refund-order/` it is already in its final place.
  - Source: The Strangler Fig Pattern https://codyssey.dev/courses/building-maintainable-php-applications-architectures/the-strangler-fig-pattern
  - From: PHP-072
