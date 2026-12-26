---
paths:
  - 'src/modules/**'
  - 'src/config/**'
  - 'src/persistence/**'
  - '**/migrations/**'
---

# Node: persistence

How a Node.js backend stores data, ORM-neutral: the repository boundary, queries, transactions and migrations.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Repository boundary

- `NPERS-001` **Handlers and domain code reach the database through a repository contract.** The contract is a TypeScript `interface` named in the words of the domain: `OrderRepository`, with a method `findOverdue`. It sits outside `persistence/`: in the slice that uses it, or at the root of the module when several slices share it. Every file under `src/` that imports an ORM, a query builder (a library that builds SQL from method calls) or a database driver (the package that opens the connection and sends the SQL) sits in a `persistence/` folder. `src/modules/<module>/persistence/` holds the module's repositories, entities (the classes an ORM maps to tables) and table definitions. `src/persistence/` holds the connection, a generated client (the database code that some ORMs generate from the schema) and whatever no module owns. **MUST**.
  - Why: the handler below knows the interface and nothing about the database. Its test passes a plain object, `{ findOverdue: async () => [order] }`, and starts no database. A new major version of the ORM changes files in `persistence/` and no handler.

    ```ts
    interface Order {
      id: string;
      dueAt: Date;
    }

    interface OrderRepository {
      findOverdue(now: Date, limit: number): Promise<Order[]>;
    }

    export class ListOverdueOrdersHandler {
      readonly #orders: OrderRepository;

      constructor(orders: OrderRepository) {
        this.#orders = orders;
      }

      handle(now: Date): Promise<Order[]> {
        return this.#orders.findOverdue(now, 50);
      }
    }
    ```
  - Check: guard row `NPERS-001` in `guard-rows.md`.
  - Source: Repository https://martinfowler.com/eaaCatalog/repository.html
  - From: new
- `NPERS-002` **A repository returns domain objects or plain read types, never what the ORM returned.** One function in `persistence/` maps a row to them. No entity, generated row type, query builder or lazy relation (a property that runs a query when it is read) appears in a contract or leaves the folder. Outside `persistence/`, only the file that wires the app imports from it: `src/main.ts`. The output type of an endpoint is a separate type again, and `node-http.md` (#277) sets it. **MUST**.
  - Why: a row carries every column. When someone adds a `password_hash` column, it reaches every caller that spreads the row or returns it. TypeScript does not stop this, because an object with extra fields still fits a type with fewer. A renamed column breaks code in every layer that reads the row, where a mapper is one place to fix.

    ```ts
    interface CustomerRow {
      id: string;
      email: string;
      password_hash: string;
    }

    interface Customer {
      id: string;
      email: string;
    }

    // Fault: this compiles, and password_hash goes out with the row.
    export const passOn = (row: CustomerRow): Customer => row;

    export const fromCustomerRow = (row: CustomerRow): Customer => ({
      id: row.id,
      email: row.email,
    });
    ```
  - Check: guard row `NPERS-002` in `guard-rows.md`. It reports an import from `persistence/`. It does not report a repository whose inferred return type is a row.
  - Source: Don't Return the Eloquent Model From a Handler https://codyssey.dev/quick-tips/dont-return-the-eloquent-model-from-a-handler
  - From: new

## Queries

- `NPERS-003` **No query runs once per item of a list.** The repository takes all the ids and reads the rows in one query or a join (`findByIds(ids)`), and it writes many rows in one statement. `Promise.all(ids.map(...))` with a query inside is the same fault. Two loops are not this fault: one where each step needs the result of the step before, and a batch job that commits each item or chunk on its own. **MUST**.
  - Why: a list of 50 orders that loads the lines of each order makes 51 round trips to the database. With `Promise.all` the 50 queries start together and can take every connection of the pool, the fixed set of open connections that all requests of the process share. Other requests then wait for a free one.

    ```ts
    interface OrderLine {
      orderId: string;
      sku: string;
    }

    interface OrderLineRepository {
      findByOrderId(orderId: string): Promise<OrderLine[]>;
      findByOrderIds(orderIds: readonly string[]): Promise<OrderLine[]>;
    }

    // Fault: one query per order.
    export const loadEach = (ids: readonly string[], lines: OrderLineRepository) =>
      Promise.all(ids.map((id) => lines.findByOrderId(id)));

    // One query for all orders, then grouped by order in memory.
    export const loadAll = async (ids: readonly string[], lines: OrderLineRepository) =>
      Map.groupBy(await lines.findByOrderIds(ids), (line) => line.orderId);
    ```
  - Check: Oxlint `eslint/no-await-in-loop`, off by default (category perf). It reports every `await` in a loop, also one that this rule allows or that has nothing to do with the database. It does not report `Promise.all` over a `map`, and its help text suggests `Promise.all`, which is no fix for a query.
  - Source: Prisma query optimization https://www.prisma.io/docs/orm/v7/prisma-client/queries/advanced/query-optimization-performance
  - From: MD-010
- `NPERS-004` **The database filters, sorts, limits and counts.** A repository has one method per question, with the condition as arguments: `findOverdue(now, limit)`, `countOpen(customerId)`. No caller loads all rows and then uses `.filter()`, `.sort()`, `.slice()` or `.length` on them. **MUST**.
  - Why: `(await orders.findAll()).filter((order) => order.dueAt < now)` sends every order over the network and builds an object for each one, to keep ten. With `WHERE due_at < $1` the database can use an index and sends the ten rows. The cost of the first form grows with the table, so it is fast with a hundred rows and slow with a million.
  - Source: Don't Filter in PHP What the Database Can Filter https://codyssey.dev/quick-tips/dont-filter-in-php-what-the-database-can-filter
  - From: PERF-001
- `NPERS-005` **A list query has a limit and a unique order.** A repository method that reads a list that can grow takes the limit as an argument, and its order ends in a unique column (`ORDER BY created_at, id`). A list that the domain keeps short, such as the lines of one order, needs neither. A read by ids that the caller already holds (`findByIds(ids)`) also needs neither. A job that must read everything reads it in batches of this form. The page parameters of an endpoint and their maximum belong to `node-http.md` (#277). **MUST**.
  - Why: a query without a limit works with 200 rows in development and loads two million into memory in production. The order matters because rows with an equal `created_at` have no fixed order between two queries, so a row can show on two pages or on none. The `id` at the end settles the tie.
  - Source: PostgreSQL LIMIT and OFFSET https://www.postgresql.org/docs/current/queries-limit.html
  - From: new
- `NPERS-006` **A read query names the columns it uses.** `SELECT *`, or the ORM call that loads every column, is fine for one row that a use case is about to change. **SHOULD**.
  - Why: a page that lists the number and total of 50 orders does not need the long `internal_note` text of each. With `SELECT id, number, total_cents` the database reads and sends less, and a column added later stays out of the result.
  - Source: Prisma select fields https://www.prisma.io/docs/orm/v7/prisma-client/queries/select-fields
  - From: PERF-005

## Transactions

- `NPERS-007` **A command that runs more than one write statement runs them in one transaction, opened by its handler.** One SQL statement is atomic on its own: the database applies all of it or nothing, even when it writes many rows, so it needs no unit of work. For more than one, the handler opens the transaction through a unit-of-work contract: an interface with one method that takes a callback, runs it in a transaction and passes it the repositories bound to that transaction. An error thrown in the callback rolls the transaction back. A repository, a domain object or the HTTP edge opens none. One command has one transaction, except a batch job that commits per chunk. **MUST**.
  - Why: when two repositories each open their own transaction and the second write fails, the first one stays in the database. Below, both rows are written or neither is. The interface sits outside `persistence/` and its implementation inside.

    ```ts
    interface Repositories {
      orders: { markPaid(orderId: string): Promise<void> };
      history: { add(orderId: string, event: string): Promise<void> };
    }

    interface OrdersUnitOfWork {
      run<T>(work: (repositories: Repositories) => Promise<T>): Promise<T>;
    }

    export class MarkOrderPaidHandler {
      readonly #unitOfWork: OrdersUnitOfWork;

      constructor(unitOfWork: OrdersUnitOfWork) {
        this.#unitOfWork = unitOfWork;
      }

      async handle(orderId: string): Promise<void> {
        await this.#unitOfWork.run(async ({ orders, history }) => {
          await orders.markPaid(orderId);
          await history.add(orderId, 'paid');
        });
      }
    }
    ```
  - Source: Unit of Work and Identity Map https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/unit-of-work-and-identity-map
  - From: MD-036
- `NPERS-008` **Every query of a transaction runs on that transaction's connection, and is awaited inside it.** In the callback, code uses only the repositories the callback received, never one from the constructor. In `persistence/`, the repository of a transaction is built from the transaction handle that the driver or ORM passes, not from the pool. **MUST**.
  - Why: a transaction belongs to one connection, and the pool can hand out a different connection for each query. A query sent through the pool commits although the transaction rolls back, and it does not see the rows the transaction has not committed yet. It can also wait forever, for a row the transaction has locked or for a free connection. A query that is not awaited can run after the commit. A test that never rolls back shows none of this.

    ```ts
    interface OrderRepository {
      cancel(orderId: string): Promise<void>;
    }

    interface OrdersUnitOfWork {
      run<T>(work: (repositories: { orders: OrderRepository }) => Promise<T>): Promise<T>;
    }

    export const cancelBoth = (orders: OrderRepository, unitOfWork: OrdersUnitOfWork) =>
      unitOfWork.run(async (transaction) => {
        // Fault: this repository uses the pool, so a rollback does not undo the write.
        await orders.cancel('order-1');

        // This one uses the connection of the transaction.
        await transaction.orders.cancel('order-2');
      });
    ```
  - Source: node-postgres Transactions https://node-postgres.com/features/transactions
  - From: new
- `NPERS-009` **A transaction holds only database work of its own module.** In the callback there is no call to another module's facade (the object a module exports for other modules to call), no HTTP or queue call and no event publish. Those run before the transaction opens or after it commits. A row in an outbox table is database work of the module and stays inside. An outbox table holds messages that are stored in the same transaction and sent later by a job. **MUST**.
  - Why: `await payments.charge(order)` in the callback keeps the row locks and a connection of the pool for as long as the payment service takes to answer. An event published before the commit announces an order that a rollback then removes. The facade of another module writes on its own connection, so a rollback does not undo its work, or it shares the transaction, and then one module's error rolls back the other's data.
  - Source: Prisma Transactions https://www.prisma.io/docs/orm/v7/prisma-client/queries/transactions
  - From: MD-042

## Migrations

- `NPERS-010` **The schema changes only through committed migration files.** Each file has an order in its name, is in git, and is applied once by a tool that records it in the database. Every database except a developer's own throwaway one is changed by running these files. Schema sync and schema push, which change the tables to match the code without a file, are off everywhere else. This pack names no migration tool: any tool that does this fits. **MUST**.
  - Why: sync compares the code with the database and applies the difference. It cannot know that `total` was renamed to `totalCents`, so it can drop the column with its data and add an empty one. To find sync, search the data source config and the `package.json` scripts for `synchronize: true`, `sync(`, `schema:update` or a `push` command.
  - Source: TypeORM migrations https://typeorm.io/docs/migrations/why
  - From: new
- `NPERS-011` **An applied migration is never edited; the fix is a new migration.** Once a file has run on any database beyond its author's, it is not changed, renamed or deleted. Production goes forward only: the next migration repairs a mistake, not a `down` step. A `down` step may exist for local work. **MUST**.
  - Why: an edited file does not run again where it already ran, so a new database gets a different schema from production, and some tools report nothing. A `down` step that drops a column in production also drops the data written to it since the deploy.
  - Source: Prisma migration histories https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/migration-histories
  - From: new
- `NPERS-012` **A schema change works with the code that is already running.** A rename, a removal or a new required column takes separate deploys. Add the new column as nullable. Write both columns, and backfill the new one (fill it for the rows that exist). Read the new column and make it required. Drop the old column once no running code reads or writes it. **SHOULD**.
  - Why: during a deploy, old and new processes run side by side against one database. A migration that renames `total` to `total_cents` in one step makes every query of the old processes that names `total` fail until the last of them stops.
  - Source: Expand and contract pattern https://www.prisma.io/dataguide/types/relational/expand-and-contract-pattern
  - From: PERS-012
- `NPERS-013` **A migration file changes the tables of one module.** A reference to a row of another module is a plain id column with no foreign key. Who may read or write a table is the table-ownership rule of `node-isolation.md` (#276). **MUST**.
  - Why: with `order_id uuid NOT NULL REFERENCES orders (id)` in the invoices table, the orders module cannot delete a row or change its key without the billing module, and neither can move to its own database. With `order_id uuid NOT NULL` each module changes its tables alone. A file that changes tables of both modules ties their releases together in the same way.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: PERS-004
