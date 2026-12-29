---
paths:
  - '**/*.test.ts'
  - '**/*.spec.ts'
  - 'vitest.config.*'
  - 'test/**'
---

# Node: testing

Testing a Node.js backend: Vitest, test doubles and test boundaries.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

The test rules of the lower layers apply here and are not repeated: TSTEST-001 to TSTEST-007 and TSDESIGN-007 (time and randomness arrive as arguments) in `typescript-kanon`, and TYPES-024 (data factories) and TYPES-031 (test names) in `core-kanon`. The examples share one small app with an `orders` and a `billing` module.

## Vitest

- `NTEST-001` **Tests run on Vitest.** No file imports `node:test` or `node:test/reporters`. **MUST**.
  - Why: Vitest does not see a `node:test` test. When one file holds tests of both kinds and the `node:test` one fails, `vitest run` counts only its own tests and exits 0, so CI stays green. A file with only `node:test` tests fails with "No test suite found", even when all of them pass. Both were measured on Vitest 5.1.2.
  - Check: the `NTEST-001` row in `guard-rows.md`. Oxlint `vitest/no-import-node-test` also reports `import` and `export ... from` of `node:test`, but only when `vitest` is in the `plugins` list. It misses `node:test/reporters`, `import('node:test')` and `require('node:test')`, which the row reports.
  - Source: Oxlint vitest/no-import-node-test https://oxc.rs/docs/guide/usage/linter/rules/vitest/no-import-node-test
  - From: TEST-001

## Test doubles

- `NTEST-002` **An interface the project owns gets a fake, not a mock.** A test gives a handler a working in-memory implementation of each repository or port the handler needs, and asserts on what the fake holds afterwards. A port is an interface for something outside the module. The test does not build the implementation from `vi.fn()` and does not `vi.mock` a file of the project. **SHOULD**.
  - TSTEST-002 covers `vi.mock` of an external package. Its example mocks a relative `./mailer`. In a Node.js backend such a file is a dependency that is passed in and faked.
  - Another module's facade that only answers a question may be an object with a fixed answer, as `billing` is in NTEST-005. A facade is a plain class that other modules call, not a Laravel facade.
  - Why: a mock lists the calls the handler makes today. A refactor lets the handler look the order up with `find` before it stores it. A mock that has only `add` then fails, although the result is the same. A fake has both methods and keeps state, so its test still passes. The test in NTEST-005 uses this fake.

    ```ts
    // src/modules/orders/tests/in-memory-orders.ts
    import { DuplicateOrder } from '../order/duplicate-order.ts';
    import type { Order } from '../order/order.ts';
    import type { OrderRepository } from '../order/order.repository.ts';

    export class InMemoryOrders implements OrderRepository {
      readonly #orders = new Map<string, Order>();

      async add(order: Order): Promise<void> {
        if (this.#orders.has(order.id)) throw new DuplicateOrder(order.id);
        this.#orders.set(order.id, order);
      }

      async find(id: string): Promise<Order | undefined> {
        return this.#orders.get(id);
      }
    }
    ```
  - Source: Test Doubles - Mocks, Stubs, Fakes and Spies https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/test-doubles-mocks-stubs-fakes-and-spies
  - From: new
- `NTEST-003` **A fake passes the same tests as the real adapter.** The adapter is the class that implements the interface against the real system. The tests of a repository interface are one function that takes a way to make the implementation. The function runs against the in-memory fake and against the real repository (NTEST-009). **SHOULD**.
  - Why: a handler that stores one order twice passes its test when the fake accepts the duplicate, and fails in production when the database refuses it. The shared tests fail on such a fake. They are in the `.contract.ts` file, which is not the `contracts.ts` of the module.

    ```ts
    // src/modules/orders/tests/order-repository.contract.ts
    import { describe, expect, test } from 'vitest';
    import { DuplicateOrder } from '../order/duplicate-order.ts';
    import type { OrderRepository } from '../order/order.repository.ts';

    type Make = () => OrderRepository | Promise<OrderRepository>;
    const order = { id: 'o-1', customerId: 'c-1', totalInCents: 1500 };

    export function orderRepositoryContract(name: string, make: Make): void {
      describe(name, () => {
        test('finds an order it stored', async () => {
          const orders = await make();
          await orders.add(order);
          expect(await orders.find('o-1')).toEqual(order);
        });

        test('refuses a second order with the same id', async () => {
          const orders = await make();
          await orders.add(order);
          await expect(orders.add(order)).rejects.toThrow(DuplicateOrder);
        });
      });
    }
    ```

    ```ts
    // src/modules/orders/tests/in-memory-orders.test.ts
    import { InMemoryOrders } from './in-memory-orders.ts';
    import { orderRepositoryContract } from './order-repository.contract.ts';

    orderRepositoryContract('InMemoryOrders', () => new InMemoryOrders());
    ```
  - Source: Testing Across the Boundary https://codyssey.dev/courses/building-maintainable-php-applications-architectures/testing-across-the-boundary
  - From: new
- `NTEST-004` **A test sets the time and the random values, and never calls a third party.** Code that takes `now` or an id as an argument (TSDESIGN-007) gets a fixed value. Code that makes its own id or random value is a finding on TSDESIGN-007, not here. Code that reads the clock itself runs under `vi.useFakeTimers()` and `vi.setSystemTime()`, and the test restores the clock (TSTEST-005). The client of a third-party API runs against canned responses, an error response included, and no request leaves the machine. The request function passed to that client is the place for a mock. **MUST**.
  - Why: a test that reads the real clock passes today and fails on another date. A test that calls the real API fails when that API is down, and cannot make it answer with a declined card. In the example, `issueInvoice` stands for code that still reads the clock itself. New code takes `now` as an argument.

    ```ts
    // src/modules/billing/invoice/tests/invoice.test.ts
    import { afterEach, expect, test, vi } from 'vitest';
    import { isOverdue, issueInvoice } from '../invoice.ts';

    afterEach(() => {
      vi.useRealTimers();
    });

    test('an invoice is overdue from its due date', () => {
      const invoice = { orderId: 'o-1', dueAt: new Date('2026-03-15T00:00:00Z') };
      expect(isOverdue(invoice, new Date('2026-03-14T23:59:59Z'))).toBe(false);
      expect(isOverdue(invoice, new Date('2026-03-15T00:00:00Z'))).toBe(true);
    });

    test('an issued invoice is due after 14 days', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-03-01T00:00:00Z'));
      expect(issueInvoice('o-1').dueAt).toEqual(new Date('2026-03-15T00:00:00Z'));
    });
    ```

    ```ts
    // src/modules/billing/charge/tests/acme-payments.test.ts
    import { expect, test, vi } from 'vitest';
    import { AcmePayments } from '../acme-payments.ts';
    import { CardDeclined } from '../card-declined.ts';

    const charge = { orderId: 'o-1', totalInCents: 1500 };

    test('returns the id of the charge', async () => {
      const request = vi.fn<typeof fetch>(async () => Response.json({ id: 'ch-1' }));
      expect(await new AcmePayments(request).charge(charge)).toBe('ch-1');
      expect(request.mock.calls[0]?.[1]?.body).toBe('{"amount":1500}');
    });

    test('reports a declined card', async () => {
      const request = vi.fn<typeof fetch>(async () => Response.json({}, { status: 402 }));
      await expect(new AcmePayments(request).charge(charge)).rejects.toThrow(CardDeclined);
    });
    ```
  - Source: Vitest, Mocking https://vitest.dev/guide/mocking
  - From: TEST-018

## Test boundaries

- `NTEST-005` **A handler is tested through its command or query.** The test builds the handler, passes it a command or query and asserts on what the use case promises: the returned value or typed error, the stored state, and the events published with their payload. It does not reach a private method, does not export a helper only for a test, and does not assert the order of internal calls. A pure function that holds a rule (TSDESIGN-001) has its own tests. **MUST**.
  - A mocked repository is a finding on NTEST-002. An assertion on the order of the calls is a finding here as well.
  - Why: the callers of a handler see its result, not its helpers. A test of a private helper fails when the helper is renamed, and still passes when the handler stops calling it. In the example, `InMemoryEvents` keeps each published event in `published`.

    ```ts
    // src/modules/orders/create-order/tests/create-order.handler.test.ts
    import { expect, test } from 'vitest';
    import { CreditLimitExceeded } from '../../order/credit-limit-exceeded.ts';
    import { InMemoryEvents } from '../../tests/in-memory-events.ts';
    import { InMemoryOrders } from '../../tests/in-memory-orders.ts';
    import { CreateOrderHandler } from '../create-order.handler.ts';
    import { OrderCreated } from '../order-created.event.ts';

    const command = { orderId: 'o-1', customerId: 'c-1', totalInCents: 1500 };

    function setUp(amountInCents: number) {
      const orders = new InMemoryOrders();
      const billing = { creditLimit: async () => ({ amountInCents }) };
      const events = new InMemoryEvents();
      return { orders, events, handler: new CreateOrderHandler(orders, billing, events) };
    }

    test('stores an order at the credit limit and publishes OrderCreated', async () => {
      const { orders, events, handler } = setUp(1500);
      await handler.handle(command);
      expect(await orders.find('o-1')).toEqual({ id: 'o-1', customerId: 'c-1', totalInCents: 1500 });
      const created = new OrderCreated({ orderId: 'o-1', totalInCents: 1500 });
      expect(events.published).toStrictEqual([created]);
    });

    test('refuses an order above the credit limit and stores nothing', async () => {
      const { orders, events, handler } = setUp(1499);
      await expect(handler.handle(command)).rejects.toThrow(CreditLimitExceeded);
      expect(await orders.find('o-1')).toBeUndefined();
      expect(events.published).toEqual([]);
    });
    ```
  - Source: Testing Across the Boundary https://codyssey.dev/courses/building-maintainable-php-applications-architectures/testing-across-the-boundary
  - From: TEST-010
- `NTEST-006` **A module's tests run without the other modules.** Each module has a test that builds it with every dependency from outside the module faked and runs one use case, through its facade where it has one. A test under `src/modules/<module>/` imports from another module only types (`import type`) and what its `contracts.ts` exports. A test that runs two modules together lives in the root `test/` folder. **MUST**.
  - Why: a test that imports `billing` to run `orders` fails when `billing` fails to load, so a mistake in one module breaks the tests of another. The type of the `billing` facade is enough to fake it. tsc removes an `import type` from the JavaScript it writes, so the file is never loaded. The test imports `OrdersFacade` from its own file, because in a Nest app `index.ts` also exports the module class and through it loads the other modules.

    ```ts
    // src/modules/orders/tests/orders.module.test.ts
    import { expect, test } from 'vitest';
    import type { BillingFacade } from '../../billing/index.ts';
    import { CreateOrderHandler } from '../create-order/create-order.handler.ts';
    import { OrdersFacade } from '../orders.facade.ts';
    import { InMemoryEvents } from './in-memory-events.ts';
    import { InMemoryOrders } from './in-memory-orders.ts';

    test('creates an order while billing is faked', async () => {
      const billing: Pick<BillingFacade, 'creditLimit'> = {
        creditLimit: async () => ({ amountInCents: 2000 }),
      };
      const repository = new InMemoryOrders();
      const createOrder = new CreateOrderHandler(repository, billing, new InMemoryEvents());
      const orders = new OrdersFacade(createOrder);
      await orders.createOrder({ orderId: 'o-1', customerId: 'c-1', totalInCents: 1500 });
      expect((await repository.find('o-1'))?.totalInCents).toBe(1500);
    });
    ```
  - Check: the `NTEST-006` row in `guard-rows.md`, for the imports. A review checks that the module test exists.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: ISO-018
- `NTEST-007` **Each HTTP endpoint is tested over HTTP.** The test starts the app, sends a request and asserts the status and the whole response body. The success request runs the real handler and repository. Each field of the input schema has a request with a value the schema refuses. Each error the use case can return has a request that asserts its status and error body. The requests for the schema and for the errors may run on fakes. The business rule itself is asserted once, in the handler test (NTEST-005). **MUST**.
  - A test that starts the whole app runs more than one module, so it lives in the root `test/` folder (NTEST-006). A test that starts the HTTP edge with one module and fakes the others stays in the slice.
  - The cited lesson asks for one end-to-end test per slice and advises against asserting a business rule again over HTTP. The requests for the schema and for the errors are an addition of this pack. They check the status and the body, not the rule behind them.
  - A missing request for a caller the endpoint refuses is a finding on NTEST-008, not here.
  - Why: a handler test does not touch the route, the input schema, the error mapping or the response body. An endpoint that answers 500 for a duplicate order passes every handler test. In the example, `POST /orders` is public. `startApp` is a helper of the project that starts the app on a free port and returns its URL. It gives every customer a credit limit of 100,000 cents.

    ```ts
    // test/http/create-order.test.ts
    import { beforeAll, expect, test } from 'vitest';
    import { testDatabase } from '../database.ts';
    import { startApp } from '../start-app.ts';

    const database = testDatabase();
    let url = '';
    beforeAll(async () => {
      const app = await startApp({ database: database() });
      url = app.url;
      return () => app.close();
    });

    const order = { orderId: 'o-1', customerId: 'c-1', totalInCents: 1500 };
    async function post(body: object) {
      const headers = { 'content-type': 'application/json' };
      const init = { method: 'POST', headers, body: JSON.stringify(body) };
      const response = await fetch(`${url}/orders`, init);
      const answer: unknown = await response.json();
      return { status: response.status, body: answer };
    }

    test('answers 201 with the order', async () => {
      expect(await post(order)).toEqual({ status: 201, body: order });
    });

    test('answers 409 for an order id that is taken', async () => {
      await post({ ...order, orderId: 'o-2' });
      const second = await post({ ...order, orderId: 'o-2' });
      expect(second).toEqual({ status: 409, body: { message: 'Order o-2 already exists.' } });
    });

    const invalid = (errors: object) => ({ message: 'The request is not valid.', errors });
    test.each([
      { change: { orderId: '' }, status: 422, body: invalid({ orderId: ['Required.'] }) },
      { change: { customerId: '' }, status: 422, body: invalid({ customerId: ['Required.'] }) },
      { change: { totalInCents: 9.5 }, status: 422, body: invalid({ totalInCents: ['Not whole.'] }) },
      { change: { totalInCents: 100_001 }, status: 409, body: { message: 'Above the credit limit.' } },
    ])('answers $status for $change', async ({ change, ...answer }) => {
      expect(await post({ ...order, orderId: 'o-3', ...change })).toEqual(answer);
    });
    ```
  - Source: Testing Across the Boundary https://codyssey.dev/courses/building-maintainable-php-applications-architectures/testing-across-the-boundary
  - From: TEST-008
- `NTEST-008` **A protected endpoint has a test for each caller it refuses.** One request without credentials asserts 401. Where the endpoint needs a role or permission, a request from a signed-in caller without it asserts 403. Where the record belongs to a user, a request from another user asserts the same status and body as a request for a record that does not exist, because a different answer shows which ids exist. After each refused request that would change something, the record is unchanged. **MUST**.
  - Why: an endpoint that lost its access check still answers every request of the owner correctly, so only a request from someone else shows the hole. For example, `POST /orders/o-1/cancel` is sent once without a session and once as customer `c-2`. The first answers 401, the second the same 404 as an unknown order, and after both the order of `c-1` is still open.
  - Source: OWASP Authorization Cheat Sheet https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
  - From: TEST-014
- `NTEST-009` **A repository is tested on the production database engine.** The tests of a repository, and of any other code that writes SQL, run against the engine and major version production uses, with the schema built by the project's migrations. An in-memory substitute, another engine or a mocked driver does not count. When the database cannot be reached, the test run fails. It does not skip those tests and pass. **MUST**.
  - The test below uses MySQL 8.4 because its production server runs MySQL 8.4. Use the engine and tag of your own server, in the Compose file and in CI.
  - Why: engines disagree on what they accept. SQLite stores a 40-character id in a `VARCHAR(36)` column, and MySQL 8.4 with its default `sql_mode` refuses the same insert, so a test on SQLite passes for code that fails in production.

    ```yaml
    # compose.yaml
    services:
      mysql:
        image: mysql:8.4 # the tag production runs
        environment:
          MYSQL_ROOT_PASSWORD: root # for tests only
        ports: ['127.0.0.1:3307:3306'] # 3306 is often taken
        healthcheck:
          test: ['CMD', 'mysqladmin', 'ping', '-h', '127.0.0.1', '-uroot', '-proot']
          interval: 2s
          retries: 30
    ```

    The same file for PostgreSQL. `-h 127.0.0.1` matters: the server that the image starts for its first setup listens only on a socket, and without the host the check passes too early.

    ```yaml
    # compose.yaml
    services:
      postgres:
        image: postgres:18 # the tag production runs
        environment:
          POSTGRES_PASSWORD: postgres # for tests only
        ports: ['127.0.0.1:5433:5432'] # 5432 is often taken
        healthcheck:
          test: ['CMD', 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']
          interval: 2s
          retries: 30
    ```

    `docker compose up --wait` starts it, and the tests read `TEST_DATABASE_URL=mysql://root:root@127.0.0.1:3307`, or `postgres://postgres:postgres@127.0.0.1:5433` for PostgreSQL. The CI job runs the same image tag in a Docker container next to the job (GitHub Actions calls it a service container) and sets the same variable. The shared tests are the ones in NTEST-003, and `testDatabase` is in NTEST-010, for both engines.

    ```ts
    // src/modules/orders/persistence/tests/mysql-orders.test.ts
    import { testDatabase } from '../../../../../test/database.ts';
    import { orderRepositoryContract } from '../../tests/order-repository.contract.ts';
    import { MysqlOrders } from '../mysql-orders.ts';

    const database = testDatabase();

    orderRepositoryContract('MysqlOrders', async () => {
      await database().query('DELETE FROM orders');
      return new MysqlOrders(database());
    });
    ```
  - Source: The Twelve-Factor App, Dev/prod parity https://12factor.net/dev-prod-parity
  - From: new
- `NTEST-010` **Database tests start from a known state and share no database while they run in parallel.** Each test creates the rows it reads, apart from reference rows that the migrations insert. Two test files that run at the same time use separate databases. **MUST**.
  - Rolling back a transaction after each test, as Laravel's `RefreshDatabase` does, is allowed only when the test and the code under test use the same single connection and the code opens no transaction of its own.
  - Why: Vitest runs test files in parallel by default (`fileParallelism` is `true`). Two files on one database see each other's rows, so a test that counts orders fails or passes depending on what the other file did first. The example gives each test file its own database. The tests of one file share it, so each uses its own ids or clears the tables first, as in NTEST-009. `migrate` is the project's function that runs its migrations. The function that `beforeAll` returns runs after the last test of the file.

    ```ts
    // test/database.ts
    import { randomUUID } from 'node:crypto';
    import { createConnection, createPool, escapeId, type Pool } from 'mysql2/promise';
    import { beforeAll } from 'vitest';
    import { migrate } from './migrate.ts';

    /** Call it at the top of a test file. The returned function gives the file's own database. */
    export function testDatabase(): () => Pool {
      const uri = process.env.TEST_DATABASE_URL;
      if (!uri) throw new Error('Set TEST_DATABASE_URL to the test server.');
      const name = `test_${randomUUID()}`;
      let pool: Pool;

      beforeAll(async () => {
        const server = await createConnection(uri);
        await server.query(`CREATE DATABASE ${escapeId(name)}`);
        return async () => {
          await server.query(`DROP DATABASE ${escapeId(name)}`);
          await server.end();
        };
      });
      beforeAll(async () => {
        pool = createPool({ uri, database: name });
        await migrate(pool);
        return () => pool.end();
      });
      return () => pool;
    }
    ```

    The same file for PostgreSQL, with the `pg` driver:

    ```ts
    // test/database.ts
    import { randomUUID } from 'node:crypto';
    import pg from 'pg';
    import { beforeAll } from 'vitest';
    import { migrate } from './migrate.ts';

    /** Call it at the top of a test file. The returned function gives the file's own database. */
    export function testDatabase(): () => pg.Pool {
      const uri = process.env.TEST_DATABASE_URL;
      if (!uri) throw new Error('Set TEST_DATABASE_URL to the test server.');
      const name = `test_${randomUUID()}`;
      const ownUri = new URL(uri);
      ownUri.pathname = name; // `pg` ignores a `database` option next to `connectionString`
      let pool: pg.Pool;

      beforeAll(async () => {
        const server = new pg.Client({ connectionString: uri });
        await server.connect();
        await server.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
        return async () => {
          await server.query(`DROP DATABASE ${pg.escapeIdentifier(name)}`);
          await server.end();
        };
      });
      beforeAll(async () => {
        pool = new pg.Pool({ connectionString: ownUri.href });
        await migrate(pool);
        return () => pool.end();
      });
      return () => pool;
    }
    ```
  - Source: Vitest, fileParallelism https://vitest.dev/config/fileparallelism
  - From: TEST-004
- `NTEST-011` **A behaviour change ships with tests for its failure paths too.** This is the Node form of TSTEST-007, raised from SHOULD to MUST. The change has a test for the success path, one for each way the use case can fail, and the edge cases: empty input, the limit, a repeated call and, for a state change, each state it can start from. **MUST**.
  - A missing HTTP request for an error is a finding on NTEST-007, not here. A change that only adds tests to existing code is not a finding here.
  - Why: the success path is the one a developer tries by hand, so a mistake in another path is found by a user. For example, `cancelOrder` has a test for an open order, a shipped order, an order that is already cancelled and an id that does not exist.
  - Source: Vitest, Testing in Practice https://vitest.dev/guide/learn/testing-in-practice
  - From: TEST-007
