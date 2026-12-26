---
paths:
  - 'src/**'
---

# Node: isolation

Module isolation and dependency injection in a Node.js backend.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Module isolation

- `NISO-001` **A module is one business capability.** It is a folder `src/modules/<module>/`, named in the words of the business, such as `orders` or `billing`. It is not a technical layer (`services`, `api`) and not a catch-all (`common`, `core`). A word that means two things in two modules gets a type in each. **MUST**.
  - Why: `orders` and `billing` change for different reasons, so each change stays in one folder. A customer in `orders` has a delivery address, and a customer in `billing` has a credit limit. One shared `Customer` type would carry both and change for both.
  - Source: Bounded Contexts in Domain-Driven Design https://codyssey.dev/courses/building-maintainable-php-applications-domain-driven-design/bounded-contexts-in-domain-driven-design
  - From: ARCH-001
- `NISO-002` **Another module is imported only through its `index.ts` or `contracts.ts`.** Only `src/app.ts` may import a module's inner files, to wire them (NISO-011). **MUST**.
  - Why: a module can then rename and move its inner files without a change in any other module. If `orders` imports `../../billing/get-credit-limit/get-credit-limit.handler.js`, a refactoring inside `billing` breaks `orders`.
  - Check: guard row NISO-002 in `guard-rows.md`.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: ISO-001
- `NISO-003` **Ask through a facade, tell through an event.** A module that needs an answer, or needs the other module to act before it can go on, calls the facade of the other module. A module that only reports what happened publishes an event and expects no answer. When two modules would call each other's facade, one direction becomes an event. **MUST**.
  - Why: `orders` needs the credit limit before it places an order, so it calls `billing.creditLimit(customerId)`. It does not need to know that an invoice follows, so it publishes `OrderPlaced`, and `billing` listens. A new listener needs no change in `orders`.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: ISO-002
- `NISO-004` **Each module owns its tables.** No other module reads, writes or joins them, and no foreign key crosses modules: the reference is a plain id column. A module that needs the data calls the owner's facade, or keeps its own copy and updates it from the owner's events. **MUST**.
  - Why: when `orders` joins the `invoices` table, `billing` cannot rename a column without breaking a query it does not know about. When `invoices` holds a plain `order_id` column, each module changes its own tables alone.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: ISO-006
- `NISO-005` **No import cycle in `src/` at run time.** A cycle that an `import type` closes is allowed, because `tsc` erases that import. To break a cycle inside one module, move the shared code into its own file. Between modules, export it from `contracts.ts` as well, or replace one direction with an event (NISO-003). **MUST**.
  - Why: with ES modules a cycle can stop the app at startup with `ReferenceError: Cannot access 'OrderPlaced' before initialization`. It depends on which file loads first, so a new import in an unrelated file can start the crash.
  - Check: Oxlint `import/no-cycle`, with `import` in the `plugins` list. The rule is off by default, and without the plugin it does nothing and prints no warning. The config is in the Import cycles section of `guard-rows.md`.
  - Source: Oxlint, import/no-cycle https://oxc.rs/docs/guide/usage/linter/rules/import/no-cycle
  - From: new
- `NISO-006` **The guard test enforces the boundary and lists every exception.** This is the Node form of PHP-073. `test/architectureRules.test.ts` holds the rows of `guard-rows.md` and runs with the test suite, in CI too. A permitted import is an allowlist entry of its row with a reason, as TSTEST-004 asks. **MUST**.
  - Why: a boundary that only review checks breaks with the first import that nobody notices. An entry such as `{ key: 'orders -> billing', reason: 'removed with the old invoice page' }` shows in the diff, so a reviewer sees each new exception.
  - Check: the helper of `guard-rows.md` fails on an entry with a blank reason and on an entry that matches no violation.
  - Source: Modular Monolith: Draw and Enforce Module Boundaries https://codyssey.dev/courses/building-maintainable-php-applications-architectures/modular-monolith-module-boundaries
  - From: PHP-073

## Public API

- `NISO-007` **`index.ts` exports the module's facades and nothing else.** A facade is a class in `<module>.facade.ts` at the module root, or in `<name>.facade.ts` when a module has more than one. In a Nest app `index.ts` also exports the module class. It exports no handler, repository, domain object, event, error or type: those that another module needs come from `contracts.ts` (NISO-009). A module that nobody calls has no `index.ts`. In a Nest app every module has one, since `src/app.module.ts` imports the module class through it. **MUST**.
  - Why: the file is the list of what other modules may call. The whole `index.ts` of `billing` is `export { BillingFacade } from './billing.facade.js';`. An event class exported there can bring back the startup crash of NISO-005.
  - Check: guard row NISO-007 in `guard-rows.md`: every specifier in `src/modules/<module>/index.*` points at a `*.facade` or `*.module` file at the root of the same module, and the file declares nothing itself.
  - Source: NestJS documentation, Modules https://docs.nestjs.com/modules
  - From: new
- `NISO-008` **A facade speaks in plain data.** Its methods take and return ids, scalars and plain types that `contracts.ts` exports, never a domain object, a database row or a repository. It holds no rule: a method calls one handler. **MUST**.
  - Why: the caller depends on a few fields and not on the classes behind them. If `creditLimit` returned a database row, `orders` could read any column, and `billing` could not change one safely.

    ```ts
    // src/modules/billing/billing.facade.ts
    import type { CreditLimit } from './contracts.js';
    import type { GetCreditLimitHandler } from './get-credit-limit/get-credit-limit.handler.js';

    export class BillingFacade {
      readonly #getCreditLimit: Pick<GetCreditLimitHandler, 'handle'>;

      constructor(getCreditLimit: Pick<GetCreditLimitHandler, 'handle'>) {
        this.#getCreditLimit = getCreditLimit;
      }

      creditLimit(customerId: string): Promise<CreditLimit> {
        return this.#getCreditLimit.handle({ customerId });
      }
    }
    ```
  - Source: Don't Return the Eloquent Model From a Handler https://codyssey.dev/quick-tips/dont-return-the-eloquent-model-from-a-handler
  - From: ORCH-020
- `NISO-009` **`contracts.ts` exports the classes and types that other modules name.** These are the event classes, error classes, enums, types and any other class that another module names in a decorator argument, in `extends` or in top-level code. A file loads when Node first runs it, so such a class must be ready by then. `contracts.ts` imports no `index`, facade or module file. Neither do the files it exports from, except with `import type`, which is erased. `contracts.ts` may declare a plain type itself. A class or an enum lives in its own file and is re-exported. A module with nothing of the kind has no `contracts.ts`. In this pack an enum is an `as const` object with a union type of the same name, because `erasableSyntaxOnly` rejects `enum`. **MUST**.
  - Why: a listener in `billing` imports `OrderPlaced` while `orders` calls `billing`. `contracts.ts` loads no `index` file, so the two modules do not load each other. These are the contracts of `orders` and the enum behind them.

    ```ts
    // src/modules/orders/contracts.ts
    export { OrderNotFound } from './order/order-not-found.js';
    export { OrderStatus } from './order/order-status.js';
    export { OrderPlaced } from './place-order/order-placed.event.js';
    ```

    ```ts
    // src/modules/orders/order/order-status.ts
    export const OrderStatus = { Draft: 'draft', Placed: 'placed' } as const;
    export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];
    ```
  - Check: guard row NISO-009 in `guard-rows.md`. It reads only `contracts.ts` itself. The check of NISO-005 reports a cycle through the files behind it.
  - Source: MDN, Can't access lexical declaration before initialization https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Errors/Cant_access_lexical_declaration_before_init
  - From: new

## Dependency injection

- `NISO-010` **Dependencies come through the constructor, typed as contracts.** A contract is a `type` that lists the methods the class calls. The module that needs the contract declares it: in the file of the class, or beside the domain concept when several slices use the same one, for example in `src/modules/orders/order/`. A contract for shared infrastructure, such as `EventPublisher`, is declared once in `src/shared/`. An adapter or the facade of another module satisfies it, and `tsc` checks the fit where they are wired. `Pick<BillingFacade, 'creditLimit'>` over an `import type` of a facade or a handler is a contract too. A class does not build a collaborator with `new` and does not import a ready collaborator. A constant such as a schema may be imported. Fields are assigned in the constructor body, since `erasableSyntaxOnly` rejects parameter properties. Value objects, events and errors are created with `new` anywhere. **MUST**.
  - Why: the constructor lists what the class needs, and a test passes plain objects. A test of the handler in NARCH-003 passes `{ creditLimit: async () => limit }` as its billing. If the parameter had the type `BillingFacade`, that object would not compile (TS2741), because the class has a private field. `Pick` takes only the public method.
  - Source: Dependency Injection vs the Service Locator Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/dependency-injection-vs-service-location
  - From: ORCH-009
- `NISO-011` **`src/app.ts` wires the app by hand.** It is the composition root. It exports `buildApp(config)`, which builds every adapter, handler, facade and entry point with plain constructor calls and returns the app: what the HTTP server serves, what a second process runs, and a method that closes its connections when it has any. It starts nothing and reads no environment. It may be split into one function per module in the same file, and an optional second argument lets a test replace an adapter, such as the clock. A start file reads the config, calls `buildApp`, starts what its process runs, and closes the app on a stop signal or when its work is done (`node-reliability.md` covers the shutdown). It wires nothing itself. `src/main.ts` is the start file of the HTTP server. A second process has its own, such as `src/worker.ts` for a queue or `src/cli.ts` for the command line. No file in `src/` imports a start file. The app uses no container library such as `inversify`, `tsyringe`, `awilix` or `typedi`. A framework with its own container, such as NestJS, does the wiring in its place, and `src/app.module.ts` is then the counterpart of `src/app.ts`. **MUST**.
  - Why: `tsc` checks every argument, and one file shows how the app is built. A test calls `buildApp` with its own config and sends a request to the returned app, so it runs the real wiring, and a route wired wrongly fails the test that calls it. With the wiring in `src/main.ts`, importing it would start the server. Two classes that take each other directly as constructor arguments do not compile (TS2448, a variable used before its declaration). A function such as `() => billing` hides that cycle from `tsc`. The adapters in this example keep their data in memory.

    ```ts
    // src/app.ts
    import type { Config } from './config/config.js';
    import { InMemoryCreditLimits } from './modules/billing/credit-limit/in-memory-credit-limits.js';
    import { GetCreditLimitHandler } from './modules/billing/get-credit-limit/get-credit-limit.handler.js';
    import { BillingFacade } from './modules/billing/index.js';
    import { InMemoryInvoices } from './modules/billing/invoice/in-memory-invoices.js';
    import { IssueInvoiceHandler } from './modules/billing/issue-invoice/issue-invoice.handler.js';
    import { IssueInvoiceListener } from './modules/billing/issue-invoice/issue-invoice.listener.js';
    import { OrderPlaced } from './modules/orders/contracts.js';
    import { InMemoryOrders } from './modules/orders/order/in-memory-orders.js';
    import { PlaceOrderHandler } from './modules/orders/place-order/place-order.handler.js';
    import { PlaceOrderHttp } from './modules/orders/place-order/place-order.http.js';
    import { createHttpApp, type HttpApp } from './shared/http-app.js';
    import { InProcessEvents } from './shared/in-process-events.js';

    export function buildApp(config: Config): HttpApp {
      const events = new InProcessEvents();

      const creditLimits = new InMemoryCreditLimits(config.defaultCreditLimitInCents);
      const billing = new BillingFacade(new GetCreditLimitHandler(creditLimits));
      const issueInvoice = new IssueInvoiceHandler(new InMemoryInvoices());
      const issueInvoiceListener = new IssueInvoiceListener(issueInvoice);
      events.subscribe(OrderPlaced, (event) => issueInvoiceListener.on(event));

      const placeOrder = new PlaceOrderHandler(new InMemoryOrders(), billing, events);
      const placeOrderHttp = new PlaceOrderHttp(placeOrder);

      return createHttpApp({
        'POST /orders/place': (body, customer) => placeOrderHttp.respond(body, customer),
      });
    }
    ```

    ```ts
    // src/main.ts
    import { buildApp } from './app.js';
    import { readConfig } from './config/config.js';
    import { startHttpServer } from './shared/http-server.js';

    const config = readConfig();
    // The SIGTERM shutdown is written as NREL-011 says: drain, deadline, exit code.
    startHttpServer(config.port, buildApp(config));
    ```
  - Check: Oxlint `no-restricted-imports` with the package names: `"no-restricted-imports": ["error", "awilix", "inversify", "tsyringe", "typedi"]`. It does not see `require()` or a subpath such as `inversify/lib/x.js`.
  - Source: Dependency Injection vs the Service Locator Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/dependency-injection-vs-service-location
  - From: new
- `NISO-012` **No service location.** This is the Node form of PHP-001 in `php-kanon`. A class does not look a dependency up in a container, a registry or `globalThis`, and does not take the container as an argument. A typed table of collaborators (TSDESIGN-010) that comes through the constructor is not a registry. **MUST**.
  - Why: a lookup hides what the class needs. `container.get(BillingFacade)` inside `handle` shows in no constructor, and it fails on the first order and not at startup.
  - Check: guard row NISO-012 in `guard-rows.md`, for named patterns: a `.get(`, `.resolve(` or `.make(` call on a container, injector, locator or `moduleRef`, and an assignment to a property of `globalThis`. It skips test files.
  - Source: Service Location Is a Hidden Dependency https://codyssey.dev/quick-tips/service-location-is-a-hidden-dependency
  - From: PHP-001
- `NISO-013` **No shared instance and no mutable state at module level.** This is the Node form of PHP-002 in `php-kanon`. Node runs a file once and every importer gets the same values, so `export const db = new Pool()` is a singleton without a `getInstance()`. The top level of a file holds types, classes, functions and constants that never change. An instance is built in `buildApp` (NISO-011) and passed in. An instance that `buildApp` creates serves all requests at the same time, so it keeps no data of one request in a field: that data comes in as an argument. A field may hold a dependency such as a connection pool, or a store that is meant to be shared, such as a cache whose key names everything the result depends on, the user included. A domain object such as `Order`, built for one request, may change its own state. A start file may keep its config, app and server at the top level, since no file imports it. **MUST**.
  - Why: one Node process serves many requests at the same time. A top-level `const drafts = new Map()` in `orders` is shared by all of them, and a test sees what the test before it left there. If `handle` sets `this.user = ...`, another request can overwrite it during an `await`.
  - Check: guard row NISO-013 in `guard-rows.md`, for named patterns: a static `getInstance`, a top-level `let` or `var`, a top-level empty `Map` or `Set`, and a top-level `new` of a class with a name such as `Pool`, `HttpClient` or `OrdersRepository`. It skips test files.
  - Source: The Singleton Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-singleton-pattern
  - From: PHP-002
- `NISO-014` **`process.env` is read only in `src/config/`.** The config module checks the variables once at startup, stops the start when one is missing, and returns a typed object. Only a start file, a test, or a config file that a command-line tool loads, such as the migration tool of the ORM, calls `readConfig`. A test may read and set its own variables. `buildApp` (NISO-011) passes each class the values it needs, not the whole config. TSDESIGN-007 has the reason for logic. This rule fixes the place. **MUST**.
  - Why: Node gives every variable as a string, or as `undefined` when it is not set. Read in one place, a missing variable stops the start with a message that names it. Read in a handler, it fails on the first order.

    ```ts
    // src/config/config.ts
    export type Config = {
      readonly port: number;
      readonly defaultCreditLimitInCents: number;
    };

    export function readConfig(): Config {
      return {
        port: readWholeNumber('PORT'),
        defaultCreditLimitInCents: readWholeNumber('DEFAULT_CREDIT_LIMIT_IN_CENTS'),
      };
    }

    function readWholeNumber(name: string): number {
      const value = process.env[name] ?? '';
      if (!/^\d+$/.test(value)) throw new Error(`${name} must be a whole number`);
      return Number(value);
    }
    ```
  - Check: guard row NISO-014 in `guard-rows.md`. Oxlint `node/no-process-env` is not enough: it misses `const { env } = process` and `import { env } from 'node:process'`.
  - Source: Node.js documentation, process.env https://nodejs.org/api/process.html#processenv
  - From: PERS-007

## Draft, for the owner to decide

NISO-015 is a draft that the owner has not approved. If the owner rejects it, remove this section, the NISO-015 section of `guard-rows.md`, the sentence that names it in the Import cycles section there, and its row in the id map of `index.md`.

- `NISO-015` **A type-only import or re-export from another file is written `import type` or `export type`.** The inline form alone, `import { type X } from` or `export { type X } from`, still loads the file, since `verbatimModuleSyntax` keeps `import {} from`. TSTOOL-011 asks for `import type`, but its lint rule accepts the inline form. **MUST**.
  - Why: a load that nobody sees can close an import cycle. `import { type OrderStatus } from '../orders/contracts.js'` loads that file at startup, and `import/no-cycle` skips the import because it names only a type. `import type { OrderStatus }` is erased.
  - Check: Oxlint `typescript/no-import-type-side-effects` for the import form, and guard row NISO-015 in `guard-rows.md` for the re-export form.
  - Source: TypeScript documentation, verbatimModuleSyntax https://www.typescriptlang.org/tsconfig/verbatimModuleSyntax.html
  - From: new
