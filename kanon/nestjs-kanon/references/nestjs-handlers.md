---
paths:
  - 'src/modules/**'
---

# NestJS: handlers

Command and query handlers as providers, and how modules talk to each other through events and exported facades.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Handlers as providers

- `NESTHAND-001` **Every use case is a handler, and every handler is a provider of its module.** The Nest form of NARCH-003: an `@Injectable()` class with one public method `handle`, listed in the `providers` of the module and not in its `exports`. This holds from the first slice, and no `OrdersService` collects several use cases. It overrides item 40 of the upstream conventions (clash list in `SKILL.md`). **MUST**.
  - Why: the constructor of `OrdersService` grows with each use case, so a test of `placeOrder` has to supply what `cancelOrder` needs. `PlaceOrderHandler` names three dependencies, and its test passes three plain objects.
  - Check: guard row NARCH-001 of `node-kanon`, for a slice without exactly one handler file.
  - Source: NestJS documentation, Providers https://docs.nestjs.com/providers
  - From: NARCH-003
- `NESTHAND-002` **A controller has one route and calls one handler.** The Nest form of NARCH-006 for HTTP: `place-order.controller.ts` in the slice holds one route method. It gets the parsed input (NESTHTTP-003) and the authenticated user, builds the command, awaits `handle` and returns the response body. It injects its handler and nothing else. Two controllers of one module may share a path prefix such as `orders`. **MUST**.
  - Why: a controller with all routes of `orders` injects the handlers of all slices, so deleting a use case edits a shared file. A rule in the route method does not run when a queue consumer starts the same use case.

    ```ts
    // src/modules/orders/place-order/place-order.controller.ts
    import { Body, Controller, Post } from '@nestjs/common';
    import { CustomerId } from '../../../shared/http/customer-id.decorator.js';
    import { PlaceOrderHandler } from './place-order.handler.js';
    import { placeOrderSchema, type PlaceOrderInput } from './place-order.schema.js';

    @Controller('orders')
    export class PlaceOrderController {
      constructor(private readonly placeOrder: PlaceOrderHandler) {}

      @Post()
      async place(
        @Body({ schema: placeOrderSchema }) input: PlaceOrderInput,
        @CustomerId() customerId: string,
      ): Promise<{ orderId: string }> {
        const { orderId } = await this.placeOrder.handle({
          orderId: input.orderId,
          customerId,
          totalInCents: input.totalInCents,
        });
        return { orderId };
      }
    }
    ```
  - Source: NestJS documentation, Controllers https://docs.nestjs.com/controllers
  - From: NARCH-006
- `NESTHAND-003` **The controller injects its handler, not a command bus.** The Nest form of NARCH-007: no `CommandBus` and no `QueryBus` of `@nestjs/cqrs`. A project that adds one writes down which behavior has to run around most of its handlers. **SHOULD**.
  - Why: with the bus, a handler that is missing from `providers` is found by the first request, which fails with `CommandHandlerNotFoundException`. With the handler in the constructor of the controller, the app does not start. An editor also finds every caller of `handle`, while `commandBus.execute(command)` names no handler.
  - Check: Oxlint `no-restricted-imports` with the package name: `"no-restricted-imports": ["error", "@nestjs/cqrs"]`. Merge the list with the one of NISO-011.
  - Source: NestJS documentation, CQRS https://docs.nestjs.com/recipes/cqrs
  - From: NARCH-007

## Cross-module events

- `NESTHAND-004` **Events are published through the contract in `src/shared/`, and `@nestjs/event-emitter` stands behind it.** A handler injects `EVENT_PUBLISHER` (NESTMOD-005) and publishes after the commit (NARCH-010). Only `src/shared/events/` names `EventEmitter2`. The event travels under the name of its class, so two modules do not give their event classes the same name. Nothing publishes before the app has started, since the package registers the listeners in `onApplicationBootstrap`. **MUST**.
  - Why: a test passes `{ publish: async () => {} }` to the handler, and moving to an outbox or a broker changes one class. `emitAsync` returns after the listeners have run. The `EventBus` of `@nestjs/cqrs` returns earlier, so a test that checks the invoice after placing an order would have to poll for it.

    ```ts
    // src/shared/events/event-publisher.ts
    export type EventPublisher = {
      publish(event: object): Promise<void>;
    };

    export const EVENT_PUBLISHER = Symbol('EventPublisher');
    ```

    ```ts
    // src/shared/events/in-process-events.ts
    import { Injectable } from '@nestjs/common';
    import { EventEmitter2 } from '@nestjs/event-emitter';
    import type { EventPublisher } from './event-publisher.js';

    @Injectable()
    export class InProcessEvents implements EventPublisher {
      constructor(private readonly emitter: EventEmitter2) {}

      async publish(event: object): Promise<void> {
        await this.emitter.emitAsync(event.constructor.name, event);
      }
    }
    ```

    ```ts
    // src/shared/events/events.module.ts
    import { Module } from '@nestjs/common';
    import { EventEmitterModule } from '@nestjs/event-emitter';
    import { EVENT_PUBLISHER } from './event-publisher.js';
    import { InProcessEvents } from './in-process-events.js';

    @Module({
      imports: [EventEmitterModule.forRoot()],
      providers: [{ provide: EVENT_PUBLISHER, useClass: InProcessEvents }],
      exports: [EVENT_PUBLISHER],
    })
    export class EventsModule {}
    ```
  - Check: guard row NESTHAND-004 in `guard-rows.md`.
  - Source: NestJS documentation, Events https://docs.nestjs.com/application/events
  - From: NARCH-010
- `NESTHAND-005` **A listener is a provider in the slice that reacts, and it calls one handler.** The Nest form of NARCH-006 for events: `issue-invoice.listener.ts` holds one method with `@OnEvent(OrderPlaced.name)`. The event class comes from the `contracts.ts` of the module that publishes it (NISO-009). The module of the listener imports `EventsModule`, so that the listener is registered when a test starts the module alone. **MUST**.
  - Why: `orders` does not know who listens, and `billing` finds the reaction next to the use case it starts. A string such as `'order.placed'` in the decorator still compiles after the event is renamed, and the listener is then never called.

    ```ts
    // src/modules/billing/issue-invoice/issue-invoice.listener.ts
    import { Injectable } from '@nestjs/common';
    import { OnEvent } from '@nestjs/event-emitter';
    import { OrderPlaced } from '../../orders/contracts.js';
    import { IssueInvoiceHandler } from './issue-invoice.handler.js';

    @Injectable()
    export class IssueInvoiceListener {
      constructor(private readonly issueInvoice: IssueInvoiceHandler) {}

      @OnEvent(OrderPlaced.name)
      async on(event: OrderPlaced): Promise<void> {
        await this.issueInvoice.handle({
          orderId: event.orderId,
          totalInCents: event.totalInCents,
        });
      }
    }
    ```
  - Check: guard row NESTHAND-005 in `guard-rows.md`, for an `@OnEvent()` argument that is not the `name` of a class.
  - Source: NestJS documentation, Events https://docs.nestjs.com/application/events
  - From: NARCH-006
- `NESTHAND-006` **A listener reads everything it needs from the event.** It reads no request, no current user and no request-scoped provider. When the reaction needs to know who acted, the event has a field for it. **MUST**.
  - Why: a scheduled job publishes the same event without any request. In a request-scoped listener, the token `REQUEST` holds the event and not the HTTP request, so `this.request.user` is `undefined` there.
  - Check: guard row NESTMOD-009 in `guard-rows.md`, for the injection of `REQUEST`.
  - Source: NestJS documentation, Events https://docs.nestjs.com/application/events
  - From: NARCH-005
- `NESTHAND-007` **A failing listener is logged and does not fail the publisher.** `@OnEvent()` keeps its default `suppressErrors: true`. The order is already saved when the listener runs, so its failure is not an answer to the request. The package logs the message and the stack of the error, but not its `cause`, which NREL-006 and NSEC-020 want in the log. Work that must happen, such as an invoice the law asks for, needs something durable: a row in an outbox that is saved with the change (NARCH-010), not an in-process listener. **SHOULD**.
  - Why: with `suppressErrors: false` the client gets a 500 for an order that is saved, and it sends the order again. An in-process event exists only in memory, so a crash between the commit and the listener loses it.
  - Source: NestJS documentation, Transactional outbox https://docs.nestjs.com/reliability/outbox
  - From: NARCH-010

## Exported facades

- `NESTHAND-008` **A facade is a provider that calls the handlers of its module.** The Nest form of NISO-008: `BillingFacade` is `@Injectable()`, gets the handlers by their classes and returns plain types from `contracts.ts`. The controllers and listeners of its own module call the handler, not the facade. **MUST**.
  - Why: `orders` sees one method and one plain type. The handler behind `creditLimit` can be split or renamed without a change in `orders`.

    ```ts
    // src/modules/billing/billing.facade.ts
    import { Injectable } from '@nestjs/common';
    import type { CreditLimit } from './contracts.js';
    import { GetCreditLimitHandler } from './get-credit-limit/get-credit-limit.handler.js';

    @Injectable()
    export class BillingFacade {
      constructor(private readonly getCreditLimit: GetCreditLimitHandler) {}

      creditLimit(customerId: string): Promise<CreditLimit> {
        return this.getCreditLimit.handle({ customerId });
      }
    }
    ```
  - Source: NestJS documentation, Modules https://docs.nestjs.com/modules
  - From: NISO-008
