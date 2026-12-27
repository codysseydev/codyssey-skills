---
paths:
  - '**/*.test.ts'
  - '**/*.spec.ts'
  - 'vitest.config.*'
  - 'test/**'
---

# NestJS: testing

Testing a NestJS app with the Nest testing module and Vitest, overriding providers and end-to-end tests.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## The testing module with Vitest

- `NESTTEST-001` **Vitest compiles the decorators itself.** `vitest.config.ts` holds no compiler plugin. Vitest reads `experimentalDecorators` and `emitDecoratorMetadata` from the root `tsconfig.json` (NESTTOOL-003) and emits the metadata that Nest needs. `unplugin-swc` and `@swc/core` of the older Nest recipe are not installed. Every test and source file is in the `include` of that `tsconfig.json`: Vitest compiles any other file without the two options. **MUST**.
  - Why: a second compiler in the test run has its own settings, which can differ from those of the build. With `emitDecoratorMetadata` missing, the test app still starts, each controller gets `undefined` in place of its handler, and every request answers 500. Vite calls its support for this option partial, because it does not infer types. An injected class is always named in the constructor, so it is not affected, and NESTPERS-003 covers the columns.

    ```ts
    // vitest.config.ts
    import { defineConfig } from 'vitest/config';

    export default defineConfig({
      test: { include: ['src/**/tests/**/*.test.ts', 'test/**/*.test.ts'] },
    });
    ```
  - Check: the endpoint tests of NTEST-007 fail without the metadata.
  - Source: Vite documentation, emitDecoratorMetadata https://vite.dev/guide/features#emitdecoratormetadata
  - From: NTEST-001
- `NESTTEST-002` **A test of a class builds it with `new`.** The Nest form of NTEST-005: a handler, a listener and a repository get their dependencies as constructor arguments. `Test.createTestingModule()` is for the wiring of a module (NESTTEST-004) and for HTTP (NESTTEST-006). **SHOULD**.
  - Why: `new PlaceOrderHandler(orders, billing, events)` fails to compile when a dependency is added, and it starts no container. A testing module finds the missing provider only when the test runs.
  - Source: NestJS documentation, Testing https://docs.nestjs.com/fundamentals/testing
  - From: NTEST-005
- `NESTTEST-003` **Unit tests are `*.test.ts` files in a `tests/` folder next to the code.** The test of `place-order.handler.ts` is `src/modules/orders/place-order/tests/place-order.handler.test.ts`. This overrides item 26 of the upstream conventions (clash list in `SKILL.md`). `nest generate` writes a `.spec.ts` file beside the class unless `nest-cli.json` sets `"generateOptions": { "spec": false }`. **MUST**.
  - Why: the build leaves tests out with one pattern, `src/**/tests/**`, and a slice folder shows its own files without the tests between them.
  - Check: guard row NESTTEST-003 in `guard-rows.md`.
  - Source: NestJS documentation, CLI scripts and generate options https://docs.nestjs.com/cli/monorepo#global-generate-options
  - From: NARCH-001

## Overriding providers

- `NESTTEST-004` **Each module has a test that starts it with its neighbours replaced.** The Nest form of NTEST-006. The test is `test/<module>.module.test.ts`, since it imports the classes of other modules. It imports the module and the global `ConfigModule`, replaces each neighbour with `overrideModule()` and each provider that reaches a database or a third party with `overrideProvider()`, and runs one use case. The fake is the one in the `tests/` folder of the module (NTEST-002). A repository that `forFeature` registers is replaced by its `getRepositoryToken()`, because its own provider asks for the connection. **MUST**.
  - Why: a provider that the module forgot to import, or an export that is missing in the neighbour's place, stops this test and not the next deploy. `overrideProvider(BillingFacade)` alone still builds everything else in `BillingModule`, so the test of `orders` would need the database of `billing`.

    ```ts
    // test/orders.module.test.ts
    import { Module } from '@nestjs/common';
    import { Test } from '@nestjs/testing';
    import { getRepositoryToken } from '@nestjs/typeorm';
    import { expect, it, onTestFinished } from 'vitest';
    import { CONFIG } from '../src/config/config.js';
    import { ConfigModule } from '../src/config/config.module.js';
    import { BillingFacade, BillingModule } from '../src/modules/billing/index.js';
    import { OrdersModule } from '../src/modules/orders/index.js';
    import { InMemoryOrders } from '../src/modules/orders/tests/in-memory-orders.js';
    import { ORDER_REPOSITORY } from '../src/modules/orders/order/order-repository.js';
    import { OrderEntity } from '../src/modules/orders/persistence/order.entity.js';
    import { PlaceOrderHandler } from '../src/modules/orders/place-order/place-order.handler.js';

    @Module({
      providers: [
        {
          provide: BillingFacade,
          useValue: {
            creditLimit: async () => ({ amountInCents: 5000 }),
          } satisfies Pick<BillingFacade, 'creditLimit'>,
        },
      ],
      exports: [BillingFacade],
    })
    class FakeBillingModule {}

    it('places an order with billing replaced', async () => {
      const orders = new InMemoryOrders();
      const module = await Test.createTestingModule({ imports: [ConfigModule, OrdersModule] })
        .overrideModule(BillingModule)
        .useModule(FakeBillingModule)
        .overrideProvider(CONFIG)
        .useValue({})
        .overrideProvider(getRepositoryToken(OrderEntity))
        .useValue({})
        .overrideProvider(ORDER_REPOSITORY)
        .useValue(orders)
        .compile();
      onTestFinished(() => module.close());

      const placeOrder = module.get(PlaceOrderHandler, { strict: false });
      await placeOrder.handle({ orderId: 'order-1', customerId: 'customer-1', totalInCents: 4900 });

      expect((await orders.find('order-1'))?.id).toBe('order-1');
    });
    ```
  - Check: the named test per module. Review looks for a module without one.
  - Source: NestJS documentation, Testing https://docs.nestjs.com/fundamentals/testing
  - From: NTEST-006
- `NESTTEST-005` **A provider is replaced by its token, with a fake that has a type.** The Nest form of NTEST-002: `overrideProvider(ORDER_REPOSITORY).useValue(new InMemoryOrders())`. `useMocker()` and a mock generated for every missing provider are not used. **SHOULD**.
  - Why: `useValue()` accepts any object, so a fake written inline is checked only when it ends in `satisfies` and the contract. `new InMemoryOrders()` implements `OrderRepository`, and `tsc` reports the method it lacks. With `useMocker()`, a provider that the module forgot is filled with a mock, and the test that should find it passes.
  - Source: NestJS documentation, Testing https://docs.nestjs.com/fundamentals/testing
  - From: NTEST-002

## End-to-end tests

- `NESTTEST-006` **An endpoint test starts `AppModule` and sends requests with Supertest.** The Nest form of NTEST-007. The app comes from `createNestApplication()` with the same options as in `src/main.ts`, `init()` runs and `listen()` does not, and the requests go to `app.getHttpServer()`. Every such test closes its app, and test files that run at the same time use separate databases (NTEST-010). **MUST**.
  - Why: the global pipe, guard and filter are providers of `AppModule` (NESTHTTP-002), so the test sends its request through them. An app that is not closed keeps its database connections, and they add up over the test files. The example assumes that `AppModule` also registers the guard of the app, and that the environment of the test names a test database with the migrations applied (NTEST-009).

    ```ts
    // test/orders/place-order.test.ts
    import type { Server } from 'node:http';
    import type { INestApplication } from '@nestjs/common';
    import { Test } from '@nestjs/testing';
    import request from 'supertest';
    import { afterAll, beforeAll, expect, it } from 'vitest';
    import { AppModule } from '../../src/app.module.js';

    let app: INestApplication<Server>;

    beforeAll(async () => {
      const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = module.createNestApplication();
      await app.init();
    });

    afterAll(() => app.close());

    it('refuses an order without a total', async () => {
      const response = await request(app.getHttpServer()).post('/orders').send({ orderId: 'order-1' });

      expect(response.status).toBe(422);
      expect(response.body).toEqual({
        message: 'The request is not valid.',
        errors: { totalInCents: ['Invalid input: expected number, received undefined'] },
      });
    });
    ```
  - Source: NestJS documentation, Testing https://docs.nestjs.com/fundamentals/testing#end-to-end-testing
  - From: NTEST-007
- `NESTTEST-007` **No Jest.** The examples of older Nest guides use `jest.fn()` and `@jest/globals`. Here `vi`, `it` and `expect` are imported from `vitest`, `globals` stays off, and neither `jest` nor `ts-jest` is installed. **MUST**.
  - Why: `jest.fn()` is a `ReferenceError` under Vitest, and a guide or an agent that writes it tends to install Jest next to Vitest to make it pass. Two runners then need two configs for the same decorators.
  - Check: Oxlint `no-restricted-imports` with `"@jest/globals"` and `"jest"`, merged into the list of NISO-011. `tsc` reports a test function that is not imported (TS2593), since `types` holds only `node`.
  - Source: Vitest documentation, Migrating from Jest https://vitest.dev/guide/migration/jest
  - From: NTEST-001
