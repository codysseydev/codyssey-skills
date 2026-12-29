---
paths:
  - 'src/modules/**'
  - 'src/config/**'
  - 'src/persistence/**'
  - 'src/**/*.entity.ts'
---

# NestJS: persistence

TypeORM 1.x in a NestJS app: module registration, repositories, transactions and migrations.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## TypeORM module registration

- `NESTPERS-001` **TypeORM 1.x is connected once, in `src/persistence/database.module.ts`.** NESTMOD-007 shows the file: `TypeOrmModule.forRootAsync` gets its options from the config, with `autoLoadEntities: true`. The time limits that NREL-008 asks for are, for PostgreSQL, `connectTimeoutMS`, and `statement_timeout` and `query_timeout` in `extra`, set together. For MySQL they are `connectTimeout` and `max_execution_time`, which covers only `SELECT` and is set as the server's default. `AppModule` imports the module. A class that needs the connection injects `DataSource`. **MUST**.
  - Why: `Connection`, `getConnection()`, the global `getRepository()` and `@EntityRepository()` of older examples do not exist in TypeORM 1.x. With `autoLoadEntities`, an entity is known as soon as its module registers it, so `src/persistence/` imports nothing from a module (NPERS-001). TypeORM sets no time limit by itself. `query_timeout` alone gives up on the client side while the server keeps working, so the next query on that connection waits behind it and fails too. `statement_timeout` makes the server stop, and `query_timeout` covers a server that no longer answers. mysql2 ignores `max_execution_time` in `extra`, and one `SET SESSION` reaches only one connection of the pool.
  - Check: `tsc` reports an import of a name that TypeORM 1.x removed (TS2305).
  - Source: NestJS documentation, TypeORM https://docs.nestjs.com/data/typeorm; PostgreSQL, `statement_timeout` https://www.postgresql.org/docs/current/runtime-config-client.html#GUC-STATEMENT-TIMEOUT; MySQL 8.4, `max_execution_time` https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html#sysvar_max_execution_time
  - From: NPERS-001
- `NESTPERS-002` **A module registers its own entities, in its own module file.** `TypeOrmModule.forFeature([OrderEntity])` stands in the `imports` of `OrdersModule` with entities from `src/modules/orders/persistence/`, and nowhere else. This is NESTMOD-003 for the call that breaks it most easily. **MUST**.
  - Why: Nest accepts the entity of any module there. The repository it then provides can write the table, and the handlers of the owner do not run.
  - Check: guard row NESTPERS-002 in `guard-rows.md`.
  - Source: NestJS documentation, TypeORM https://docs.nestjs.com/data/typeorm
  - From: NISO-004
- `NESTPERS-003` **A column names its database type, and a relation property is typed `Relation<>`.** Write `@Column({ type: 'text', nullable: true })`, also where TypeORM could guess the type. A relation between two entities in two files is `lines!: Relation<OrderLineEntity>[]`, with `import { type Relation } from 'typeorm'`. **MUST**.
  - Why: TypeORM guesses the type from the decorator metadata, and `coupon!: string | null` is `Object` there. The app then stops at startup with `Data type "Object" is not supported`. Two entity files that import each other stop it with a `ReferenceError`, because the metadata reads the other class while its file is still loading. `Relation<>` leaves the class out of the metadata.

    ```ts
    // src/modules/orders/persistence/order.entity.ts
    import { Column, Entity, PrimaryColumn } from 'typeorm';

    @Entity({ name: 'orders' })
    export class OrderEntity {
      @PrimaryColumn({ type: 'text' })
      id!: string;

      @Column({ name: 'customer_id', type: 'text' })
      customerId!: string;

      @Column({ name: 'total_in_cents', type: 'integer' })
      totalInCents!: number;

      @Column({ type: 'text', nullable: true })
      coupon!: string | null;
    }
    ```
  - Check: a test that starts the app or the module with its database fails.
  - Source: TypeORM documentation, Relations in ESM projects https://typeorm.io/docs/getting-started#relations-in-esm-projects
  - From: new

## Repositories

- `NESTPERS-004` **The repository class implements the contract and keeps TypeORM behind it.** The Nest form of NPERS-001 and NPERS-002: `TypeormOrders` in `persistence/` injects the TypeORM repository with `@InjectRepository(OrderEntity)` and maps each row to a domain object. The module file binds it: `{ provide: ORDER_REPOSITORY, useClass: TypeormOrders }`. A handler never injects a `Repository<OrderEntity>`, and no class extends the `Repository` of TypeORM. **MUST**.
  - Why: a handler with `@InjectRepository(OrderEntity)` can call every method of the TypeORM repository, and its test needs a database or a mock of that API. A class that extends `Repository` offers the same methods under a domain name.

    ```ts
    // src/modules/orders/persistence/typeorm-orders.ts
    import { Injectable } from '@nestjs/common';
    import { InjectRepository } from '@nestjs/typeorm';
    import { Repository } from 'typeorm';
    import { Order } from '../order/order.js';
    import type { OrderRepository } from '../order/order-repository.js';
    import { OrderEntity } from './order.entity.js';

    @Injectable()
    export class TypeormOrders implements OrderRepository {
      constructor(@InjectRepository(OrderEntity) private readonly rows: Repository<OrderEntity>) {}

      async add(order: Order): Promise<void> {
        const { orderId, customerId, totalInCents } = order.snapshot();
        await this.rows.insert({ id: orderId, customerId, totalInCents });
      }

      async find(id: string): Promise<Order | undefined> {
        const row = await this.rows.findOneBy({ id });
        return row === null ? undefined : fromOrderRow(row);
      }
    }

    const fromOrderRow = (row: OrderEntity): Order =>
      Order.restore({ orderId: row.id, customerId: row.customerId, totalInCents: row.totalInCents });
    ```
  - Check: guard rows NPERS-001 and NPERS-002 of `node-kanon`, and guard row NESTPERS-004 in `guard-rows.md` for `InjectRepository` outside `persistence/`.
  - Source: NestJS documentation, TypeORM https://docs.nestjs.com/data/typeorm
  - From: NPERS-002
- `NESTPERS-005` **A `where` value that can be missing is handled before the query.** `null` is written as `IsNull()`. An `undefined` value is refused by the schema or leaves the condition out on purpose. The option `invalidWhereValuesBehavior` stays at its default. **MUST**.
  - Why: TypeORM 1.x throws on `findOneBy({ id: undefined })`. With the option set to `ignore`, the same call drops the condition and returns the first order of the table, which can belong to another customer. The query builder does not throw: `where('o.id = :id', { id: undefined })` finds nothing.
  - Check: guard row NESTPERS-005 in `guard-rows.md`, for the option.
  - Source: TypeORM documentation, null and undefined in where conditions https://typeorm.io/docs/data-source/null-and-undefined-handling
  - From: new

## Transactions

- `NESTPERS-006` **The unit of work wraps `DataSource.transaction()`.** The Nest form of NPERS-007 and NPERS-008. The handler injects the unit of work by its token, and the class behind it builds each repository from the `EntityManager` of the callback. `createQueryRunner()` is used only where the callback form cannot do the work, with `release()` in a `finally`. A repository that Nest injected is not used inside the callback. **MUST**.
  - Why: an injected repository runs on another connection of the pool. When the transaction rolls back, what that repository wrote stays in the database. `transaction()` commits, rolls back and gives the connection back by itself, and a query runner without `release()` never gives its connection back, so the pool runs out.

    ```ts
    // src/modules/orders/order/orders-unit-of-work.ts
    import type { OrderRepository } from './order-repository.js';

    export type OrdersUnitOfWork = {
      run<T>(work: (repositories: { orders: OrderRepository }) => Promise<T>): Promise<T>;
    };

    export const ORDERS_UNIT_OF_WORK = Symbol('OrdersUnitOfWork');
    ```

    ```ts
    // src/modules/orders/persistence/typeorm-orders-unit-of-work.ts
    import { Injectable } from '@nestjs/common';
    import { DataSource } from 'typeorm';
    import type { OrderRepository } from '../order/order-repository.js';
    import type { OrdersUnitOfWork } from '../order/orders-unit-of-work.js';
    import { OrderEntity } from './order.entity.js';
    import { TypeormOrders } from './typeorm-orders.js';

    @Injectable()
    export class TypeormOrdersUnitOfWork implements OrdersUnitOfWork {
      constructor(private readonly dataSource: DataSource) {}

      run<T>(work: (repositories: { orders: OrderRepository }) => Promise<T>): Promise<T> {
        return this.dataSource.transaction((manager) =>
          work({ orders: new TypeormOrders(manager.getRepository(OrderEntity)) }),
        );
      }
    }
    ```
  - Source: NestJS documentation, TypeORM https://docs.nestjs.com/data/typeorm
  - From: NPERS-007

## Migrations

- `NESTPERS-007` **Migrations run through the TypeORM CLI on the built app, as a step of their own.** The Nest form of NPERS-010. `src/persistence/migration-data-source.ts` exports the one data source for the CLI. A migration sits in the `persistence/migrations/` folder of the module whose tables it changes (NPERS-013). The deploy runs `typeorm migration:run -d dist/persistence/migration-data-source.js` before it starts the new version. Its statement limit is a config value of its own, since a migration may take longer than a request. `synchronize` and `migrationsRun` are absent or the literal `false`. **MUST**.
  - Why: with `migrationsRun: true` two processes that start together run the same migration at the same time, and it fails in one of them. The CLI loads JavaScript, so it reads `dist/`, and decorators in the entities need no second tool to run.

    ```ts
    // src/persistence/migration-data-source.ts
    import { join } from 'node:path';
    import { DataSource } from 'typeorm';
    import { readConfig } from '../config/config.js';

    const config = readConfig();
    const modules = join(import.meta.dirname, '..', 'modules', '*', 'persistence');

    // Only the TypeORM CLI loads this file.
    export default new DataSource({
      type: 'postgres',
      url: config.databaseUrl,
      connectTimeoutMS: config.databaseTimeoutInMs,
      extra: { statement_timeout: config.migrationTimeoutInMs },
      entities: [join(modules, '*.entity.js')],
      migrations: [join(modules, 'migrations', '*.js')],
    });
    ```
  - Check: guard row NESTPERS-007 in `guard-rows.md`, for `synchronize` and `migrationsRun`. The data source file needs an entry in the allowlist of the NISO-013 row of `node-kanon`.
  - Source: TypeORM documentation, Migrations https://typeorm.io/docs/migrations/why
  - From: NPERS-010
