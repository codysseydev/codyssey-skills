---
paths:
  - 'src/modules/**/*.module.ts'
  - 'src/app.module.ts'
  - 'src/config/**'
---

# NestJS: modules

How a NestJS app is cut into modules: boundaries and exports, configurable and global modules, provider scopes and module cycles.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Module boundaries and exports

- `NESTMOD-001` **One Nest module per bounded context.** The Nest form of NISO-001: the class `OrdersModule` in `src/modules/orders/orders.module.ts` is the only `@Module()` class under `src/modules/orders/`. A slice is a folder in that module and gets no Nest module of its own. Infrastructure such as the event publisher has its own small module in `src/shared/`, imported where it is used. There is no `SharedModule` or `CommonModule` that collects unrelated providers. **MUST**.
  - Why: slices of one context share the domain object and its repository. With a Nest module per slice, `PlaceOrderModule` and `CancelOrderModule` both need the order repository, so it has to be exported, and then every other module can inject it too.
  - Source: NestJS documentation, Modules https://docs.nestjs.com/modules
  - From: NISO-001
- `NESTMOD-002` **`exports` lists the facades of the module and nothing else.** The Nest form of NISO-007: a class that `index.ts` exports for other modules is in `exports`, and no handler, repository, token or re-exported module is. A module that needs the facade lists the owner's module class in `imports`. It never lists a class of another module in its own `providers`. **MUST**.
  - Why: Nest refuses to start when a class injects a provider that its owner does not export, so `exports` is a boundary that holds at startup. A class listed in the `providers` of two modules gets one instance in each, and a listener listed twice runs twice for one event.

    ```ts
    // src/modules/billing/billing.module.ts
    import { Module } from '@nestjs/common';
    import { TypeOrmModule } from '@nestjs/typeorm';
    import { CONFIG, type Config } from '../../config/config.js';
    import { EventsModule } from '../../shared/events/events.module.js';
    import { BillingFacade } from './billing.facade.js';
    import { CREDIT_LIMITS } from './credit-limit/credit-limits.js';
    import { FixedCreditLimits } from './credit-limit/fixed-credit-limits.js';
    import { GetCreditLimitHandler } from './get-credit-limit/get-credit-limit.handler.js';
    import { INVOICES } from './invoice/invoices.js';
    import { IssueInvoiceHandler } from './issue-invoice/issue-invoice.handler.js';
    import { IssueInvoiceListener } from './issue-invoice/issue-invoice.listener.js';
    import { InvoiceEntity } from './persistence/invoice.entity.js';
    import { TypeormInvoices } from './persistence/typeorm-invoices.js';

    @Module({
      imports: [TypeOrmModule.forFeature([InvoiceEntity]), EventsModule],
      providers: [
        {
          provide: CREDIT_LIMITS,
          inject: [CONFIG],
          useFactory: (config: Config) => new FixedCreditLimits(config.defaultCreditLimitInCents),
        },
        { provide: INVOICES, useClass: TypeormInvoices },
        GetCreditLimitHandler,
        IssueInvoiceHandler,
        IssueInvoiceListener,
        BillingFacade,
      ],
      exports: [BillingFacade],
    })
    export class BillingModule {}
    ```
  - Check: guard row NESTMOD-002 in `guard-rows.md`: every name in the `exports` of a module file under `src/modules/` ends in `Facade`.
  - Source: NestJS documentation, Modules https://docs.nestjs.com/modules
  - From: NISO-007
- `NESTMOD-003` **Another module's data comes from its facade or its events.** The Nest form of NISO-003 and NISO-004. `orders` does not register an entity of `billing` with `TypeOrmModule.forFeature` and does not call `getRepository` with it. This overrides item 12 of the upstream conventions (clash list in `SKILL.md`). **MUST**.
  - Why: `forFeature([Invoice])` in `OrdersModule` starts without an error and gives `orders` a repository that can write every column of the `invoices` table. The rules in the handlers of `billing` do not run for such a write.
  - Check: guard row NISO-002 of `node-kanon` reports the import of the entity file, and guard row NESTPERS-002 in `guard-rows.md` reports the call.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: NISO-004
- `NESTMOD-004` **`AppModule` composes the app and owns no feature.** It is the counterpart of `src/app.ts` in NISO-011. Its `imports` hold the config module, the root modules of packages such as `TypeOrmModule.forRootAsync(...)` and the feature modules. Its `providers` hold only `APP_*` providers (NESTHTTP-002). It has no controller and exports nothing. **MUST**.
  - Why: a provider that sits in `AppModule` can be injected by no feature module, since `AppModule` imports them and not the other way round. A controller there belongs to no bounded context, and no test can start it without the whole app.

    ```ts
    // src/app.module.ts
    import { Module } from '@nestjs/common';
    import { APP_FILTER, APP_PIPE } from '@nestjs/core';
    import { ConfigModule } from './config/config.module.js';
    import { BillingModule } from './modules/billing/index.js';
    import { OrdersModule } from './modules/orders/index.js';
    import { DatabaseModule } from './persistence/database.module.js';
    import { ErrorFilter } from './shared/http/error.filter.js';
    import { createInputPipe } from './shared/http/input-pipe.js';

    @Module({
      imports: [ConfigModule, DatabaseModule, BillingModule, OrdersModule],
      providers: [
        { provide: APP_PIPE, useFactory: createInputPipe },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    })
    export class AppModule {}
    ```
  - Source: NestJS documentation, Modules https://docs.nestjs.com/modules
  - From: NISO-011

## Injection

- `NESTMOD-005` **A dependency is a constructor parameter, and a contract is injected by its token.** The Nest form of NISO-010. A contract is a `type`, which does not exist at run time, so its file also exports a `Symbol` with the name of the contract in capitals, and the constructor names it with `@Inject()`. The facade of another module is injected with `@Inject(BillingFacade)` and typed as a `Pick` of the methods the class calls. A handler of the same module is injected by its class into its controller, listener or facade. There is no `@Inject()` on a field and no lookup through `ModuleRef` (NISO-012). The one object a class may build in a field is Nest's `new Logger(PlaceOrderHandler.name)`, which hands each line to the logger of the app. This overrides item 23 of the upstream conventions (clash list in `SKILL.md`). **MUST**.
  - Why: the constructor lists what the class needs, and a test passes fakes for the contracts. A parameter typed as a handler class accepts no plain object, because the class has private fields, so the test builds the real handler with fakes. A field injection is filled only by the container, so `new PlaceOrderHandler(...)` in a test leaves it `undefined`. A contract without `@Inject()` stops the app at startup: Nest reads the type `Pick<BillingFacade, 'creditLimit'>` as `Object` and finds no provider for it.

    ```ts
    // src/modules/orders/order/order-repository.ts
    import type { Order } from './order.js';

    export type OrderRepository = {
      add(order: Order): Promise<void>;
      find(id: string): Promise<Order | undefined>;
    };

    export const ORDER_REPOSITORY = Symbol('OrderRepository');
    ```

    ```ts
    // src/modules/orders/place-order/place-order.handler.ts
    import { Inject, Injectable } from '@nestjs/common';
    import { EVENT_PUBLISHER, type EventPublisher } from '../../../shared/events/event-publisher.js';
    import { BillingFacade } from '../../billing/index.js';
    import { Order } from '../order/order.js';
    import { ORDER_REPOSITORY, type OrderRepository } from '../order/order-repository.js';
    import type { PlaceOrderCommand } from './place-order.command.js';

    @Injectable()
    export class PlaceOrderHandler {
      constructor(
        @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
        @Inject(BillingFacade) private readonly billing: Pick<BillingFacade, 'creditLimit'>,
        @Inject(EVENT_PUBLISHER) private readonly events: EventPublisher,
      ) {}

      async handle(command: PlaceOrderCommand): Promise<{ readonly orderId: string }> {
        const creditLimit = await this.billing.creditLimit(command.customerId);
        const { order, placed } = Order.place(command, creditLimit);
        await this.orders.add(order);
        await this.events.publish(placed);
        return { orderId: order.id };
      }
    }
    ```

    ```ts
    // src/modules/orders/orders.module.ts
    import { Module } from '@nestjs/common';
    import { TypeOrmModule } from '@nestjs/typeorm';
    import { EventsModule } from '../../shared/events/events.module.js';
    import { BillingModule } from '../billing/index.js';
    import { ORDER_REPOSITORY } from './order/order-repository.js';
    import { OrderEntity } from './persistence/order.entity.js';
    import { TypeormOrders } from './persistence/typeorm-orders.js';
    import { PlaceOrderController } from './place-order/place-order.controller.js';
    import { PlaceOrderHandler } from './place-order/place-order.handler.js';

    @Module({
      imports: [TypeOrmModule.forFeature([OrderEntity]), BillingModule, EventsModule],
      controllers: [PlaceOrderController],
      providers: [{ provide: ORDER_REPOSITORY, useClass: TypeormOrders }, PlaceOrderHandler],
    })
    export class OrdersModule {}
    ```
  - Check: guard row NESTMOD-005 in `guard-rows.md` for an injection decorator on a field, and guard row NISO-012 of `node-kanon` for a lookup on `moduleRef`.
  - Source: NestJS documentation, Custom providers https://docs.nestjs.com/fundamentals/custom-providers
  - From: NISO-010
- `NESTMOD-006` **An injected class is imported as a value.** A class that a constructor names as the type of an injected parameter, or in `@Inject()`, has a plain `import`, never `import type` and never the inline `type`. This is the exception to TSTOOL-011 in the pack-internal clash list. A contract type next to its token keeps the inline `type`. **MUST**.
  - Why: Nest reads the class from the metadata that the compiler writes into the JavaScript. `import type` erases the class, `tsc` writes `Function` in its place and reports no error, and the app stops at startup with "Nest can't resolve dependencies".
  - Check: a test that starts the module fails. `tsc` does not see it, and the autofix of Oxlint `typescript/consistent-type-imports` causes it.
  - Source: NestJS documentation, Providers https://docs.nestjs.com/providers
  - From: new

## Configurable modules

- `NESTMOD-007` **A module that needs options takes them through a factory.** A package's root module is imported with `forRootAsync` or `registerAsync`, with `inject: [CONFIG]` and a `useFactory` that picks the values. A module of our own that differs per consumer has a static `register` or `forRoot` method that returns a `DynamicModule`. An adapter that needs one value gets it from a provider with `useFactory`, as `CREDIT_LIMITS` in NESTMOD-002. No options object reads `process.env` (NISO-014). **MUST**.
  - Why: the argument of `forRoot({ host: process.env.DB_HOST })` is read while the file is imported, before the config has checked anything. With the variable missing, the module gets `undefined` and the app starts with the default host of the package.

    ```ts
    // src/persistence/database.module.ts
    import { Module } from '@nestjs/common';
    import { TypeOrmModule } from '@nestjs/typeorm';
    import { CONFIG, type Config } from '../config/config.js';

    @Module({
      imports: [
        TypeOrmModule.forRootAsync({
          inject: [CONFIG],
          useFactory: (config: Config) => ({
            type: 'postgres',
            url: config.databaseUrl,
            connectTimeoutMS: config.databaseTimeoutInMs,
            extra: {
              statement_timeout: config.databaseTimeoutInMs,
              query_timeout: config.databaseTimeoutInMs,
            },
            autoLoadEntities: true,
          }),
        }),
      ],
    })
    export class DatabaseModule {}
    ```
  - Check: guard row NISO-014 of `node-kanon`.
  - Source: NestJS documentation, Dynamic modules https://docs.nestjs.com/fundamentals/dynamic-modules
  - From: NISO-014

## Global modules

- `NESTMOD-008` **Only the config module is `@Global()`.** `src/config/config.module.ts` provides the object that `readConfig` of NISO-014 returns, under the token `CONFIG`. Every other module of the project is imported where it is used. A root module that its package makes global, such as `TypeOrmModule.forRootAsync` or `EventEmitterModule.forRoot`, is allowed. **MUST**.
  - Why: with a global `BillingModule`, `OrdersModule` can inject `BillingFacade` without importing the module. The whole app starts, and a test that starts `OrdersModule` alone fails with "Nest can't resolve dependencies", because the import list does not show what the module needs.

    ```ts
    // src/config/config.module.ts
    import { Global, Module } from '@nestjs/common';
    import { CONFIG, readConfig } from './config.js';

    @Global()
    @Module({
      providers: [{ provide: CONFIG, useFactory: readConfig }],
      exports: [CONFIG],
    })
    export class ConfigModule {}
    ```
  - Check: guard row NESTMOD-008 in `guard-rows.md`.
  - Source: NestJS documentation, Global modules https://docs.nestjs.com/modules#global-modules
  - From: new

## Provider scopes

- `NESTMOD-009` **Every provider is a singleton.** A provider has no `scope` and does not inject `REQUEST`, which makes it request-scoped too. The user, the tenant and other data of one request come in as fields of the command (NARCH-005). A provider that cannot work without another scope has an entry with its reason in the allowlist of the guard row. **MUST**.
  - Why: a request scope spreads to every class that injects the provider, up to the controller. With one request-scoped class below a handler, Nest builds that class, the handler and the controller again for each request. A singleton that keeps request data in a field instead mixes the data of two users (NISO-013).
  - Check: guard row NESTMOD-009 in `guard-rows.md`.
  - Source: NestJS documentation, Injection scopes https://docs.nestjs.com/fundamentals/injection-scopes
  - From: NISO-013

## Module cycles

- `NESTMOD-010` **No `forwardRef()`.** Two modules or two providers that need each other are cut as NISO-003 and NISO-005 say: one direction becomes an event, or the shared part moves into its own provider or file. **MUST**.
  - Why: `forwardRef()` lets the app start with the cycle still in it. Which of the two classes is built first is not defined, so a constructor that uses its partner can find it half-built. A class with a `forwardRef()` parameter is injected as a placeholder object that Nest made before its constructor ran, so a method that reads a `#private` field throws a `TypeError`.
  - Check: guard row NESTMOD-010 in `guard-rows.md`.
  - Source: NestJS documentation, Circular dependency https://docs.nestjs.com/fundamentals/circular-dependency
  - From: NISO-005
- `NESTMOD-011` **No barrel file inside a module.** The only `index.ts` of a module is its public entry (NISO-007). A slice, a concept folder and the persistence folder have none, and their files import each other by their own paths. **MUST**.
  - Why: a class that imports its neighbour through the `index.ts` of their own folder closes an import cycle. With ES modules the app then stops at startup with a `ReferenceError`, because the decorator metadata names a class that has not loaded yet.
  - Check: guard row NESTMOD-011 in `guard-rows.md`.
  - Source: NestJS documentation, Circular dependency https://docs.nestjs.com/fundamentals/circular-dependency
  - From: NISO-002
