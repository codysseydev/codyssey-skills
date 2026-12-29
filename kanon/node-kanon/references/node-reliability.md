---
paths:
  - 'src/**'
  - 'package.json'
  - 'Dockerfile*'
  - 'Procfile'
  - '*.yml'
  - '*.yaml'
---

# Node: reliability

Reliability of a Node.js backend: the event loop, promises and errors, timeouts, retries, graceful shutdown, idempotency and batch work.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Event loop

- `NREL-001` **No synchronous Node call once the server runs.** Code that handles a request, a message or a job calls the asynchronous form of `node:fs`, `node:child_process`, `node:crypto` and `node:zlib`, not the `*Sync` form. A `*Sync` call is fine where it runs once at startup (`src/main.ts`, `src/config/`, the top level of a module), in `scripts/`, in tests, in the listener of NREL-007 and the shutdown code of NREL-011, and where it only fills memory, as `randomFillSync` does. **MUST**.
  - The queries of `node:sqlite` have no asynchronous form and are outside this rule.
  - Why: one thread runs the JavaScript of all requests, so while a `*Sync` call works, no other request moves. The first block breaks the rule, the second follows it.

    ```ts
    import { readFileSync } from 'node:fs';

    export function showTerms(): { body: string } {
      return { body: readFileSync('legal/terms.html', 'utf8') };
    }
    ```

    ```ts
    import { readFile } from 'node:fs/promises';

    export async function showTerms(): Promise<{ body: string }> {
      return { body: await readFile('legal/terms.html', 'utf8') };
    }
    ```
  - Check: Oxlint `node/no-sync` with `allowAtRootLevel: true`, turned off through `overrides` for `src/main.ts`, `src/config/**`, `scripts/**` and test files. `node` has to be added to the `plugins` list, or the rule does nothing and prints no warning. It reports every call whose name ends in `Sync`, the project's own functions included; its option `ignores` takes the names of the calls that only fill memory. It misses a renamed import.
  - Source: Don't Block the Event Loop, "Node.js core modules" https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop#blocking-the-event-loop-nodejs-core-modules
  - From: new
- `NREL-002` **Input is capped before synchronous work reads it.** `JSON.parse`, `JSON.stringify`, a sort, a regular expression and a loop each run to the end before another request gets a turn. When the input is a file, a queue message or a list with no fixed upper size, code checks its size first and rejects or splits what is over the cap. Where the work grows faster than the input, as in comparing every pair, the cap is on the number of items. The cap comes from config. `node-security.md` covers the cap on an HTTP request body. **SHOULD**.
  - Why: the time these calls take grows with the input, so one oversized file holds up every request of the process. Here the size is checked before the file is read and parsed.

    ```ts
    import { readFile, stat } from 'node:fs/promises';

    export class FeedTooLargeError extends Error {}

    export async function readFeed(path: string, maxBytes: number): Promise<unknown> {
      const { size } = await stat(path);
      if (size > maxBytes) {
        throw new FeedTooLargeError(`${path} has ${size} bytes, the cap is ${maxBytes}`);
      }
      return JSON.parse(await readFile(path, 'utf8'));
    }
    ```
  - Source: Don't Block the Event Loop, "How careful should you be?" and "JSON DOS" https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop#how-careful-should-you-be
  - From: new
- `NREL-003` **CPU-heavy work leaves the event loop.** Rendering a PDF, building a spreadsheet, planning a route and similar computation in JavaScript run in a pool of worker threads, or in a queue job that a separate process works off. A new `Worker` per request is not a pool. Making the function `async` does not move the work: its synchronous part still runs on the same thread. A native call that already runs in a thread pool, such as a `sharp` resize, may stay. **SHOULD**.
  - Why: a computation that takes a second stops every other request for that second. Here the handler only puts the work on a queue, and the process that takes the job renders the file.

    ```ts
    type JobQueue = {
      add(name: 'render-invoice-pdf', data: { invoiceId: string }): Promise<void>;
    };

    export async function requestInvoicePdf(queue: JobQueue, invoiceId: string): Promise<void> {
      await queue.add('render-invoice-pdf', { invoiceId });
    }
    ```
  - Source: Don't Block the Event Loop, "Offloading" https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop#offloading; Worker threads https://nodejs.org/api/worker_threads.html#worker-threads
  - From: ORCH-029
- `NREL-004` **No regular expression that can backtrack without limit on outside input.** A pattern that runs on text from outside the process has no quantified group whose content can match the same text in more than one way, such as `(a+)+` or `(\w+\s?)*`. Text from outside becomes part of a pattern only through `RegExp.escape()`, not through a hand-written escape. A pattern whose time grows with the square of the length, such as `/\s+$/`, runs only on a string whose own length is capped; a cap on the file that holds it does not count. **MUST**.
  - `RegExp.escape()` typechecks with `es2025` in the `lib` or `target` of the `tsconfig`.
  - Why: when the text almost matches, the engine tries every way to split it before it gives up. The number of ways can double with each extra character, so a short string holds the process. The two patterns below accept the same strings; in the second, each word has one way to match.

    ```ts
    export function isWordList(text: string): boolean {
      return /^(\w+\s?)*$/.test(text);
    }
    ```

    ```ts
    export function isWordList(text: string): boolean {
      return /^(?:\w+(?:\s|$))*$/.test(text);
    }
    ```
  - Source: Don't Block the Event Loop, "REDOS" https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop#blocking-the-event-loop-redos
  - From: new

## Promises and errors

- `NREL-005` **Every promise is awaited, returned or handled.** There is no bare call of an async function, and no async function where the caller ignores the promise (`forEach`, `emitter.on`, `setInterval`). `void` does not count as handling: `void save()` breaks the rule, `void save().catch(report)` does not (NREL-006 says what `report` does). Inside a `try` the promise is awaited before it is returned. Otherwise `catch` never sees the rejection, and `finally` runs too early. Work that must not be lost goes to a queue. **MUST**.
  - A promise kept in a variable is awaited, or passed to `Promise.all`, before anything else is awaited. In `const p = save(); await other(); await p`, the process ends when `save()` rejects while `other()` runs.
  - `.then(onValue, onError)` does not handle a throw in `onValue`, so the chain ends in `.catch`, or is awaited or returned.
  - Why: when nothing waits for a promise, the code after it runs too early and its rejection has no handler, which ends the process (NREL-007). In the first block the function returns before one receipt is sent. The second waits for each.

    ```ts
    type Order = { id: string };
    type Mailer = { sendReceipt(order: Order): Promise<void> };

    export function sendReceipts(mailer: Mailer, orders: readonly Order[]): void {
      orders.forEach(async (order) => {
        await mailer.sendReceipt(order);
      });
    }
    ```

    ```ts
    type Order = { id: string };
    type Mailer = { sendReceipt(order: Order): Promise<void> };

    export async function sendReceipts(mailer: Mailer, orders: readonly Order[]): Promise<void> {
      for (const order of orders) {
        await mailer.sendReceipt(order);
      }
    }
    ```
  - Check: Oxlint `typescript/no-floating-promises` with `ignoreVoid: false`, `typescript/no-misused-promises`, and `typescript/return-await` with `error-handling-correctness-only`. All three are type-aware: with type-aware linting off they report nothing and the lint run still passes. The `tsconfig.json` that lint reads includes every linted file and has `node` in `types`, or `no-misused-promises` misses `emitter.on` and `setInterval`. They do not report `save().catch(() => {})` (NREL-006), a promise kept in a variable, or `.then(onValue, onError)`.
  - Source: Node.js process, "Event: 'unhandledRejection'" https://nodejs.org/api/process.html#event-unhandledrejection
  - From: new
- `NREL-006` **A rejection is not swallowed.** The Node form of PHP-056 in `core-kanon`: it also covers `.catch(() => {})`, `.catch(() => undefined)`, an ignored `err` argument of a callback, and a `Promise.allSettled` whose rejected results nobody reads. An error that wraps another passes it as `cause`. The exception of PHP-056 holds with all its conditions: a `catch` or a `.catch(() => { /* reason */ })` around one operation is allowed when its comment names the failure and says why nothing is lost, and the work is optional (a cache write whose miss costs one slower read). A payment, a saved change or a message to a person is never dropped this way, and the caller is not told that it succeeded. "Ignore errors", "should not happen" and "not important" are not reasons, and a handler around several steps is still a swallowed rejection. **MUST**.
  - Work that nobody waits for may end in a handler that reports the error where someone is alerted. A fallback for data the caller needs, such as the database when the cache is down, is allowed when its handler reports the error too. Optional work under the exception above needs no report.
  - Why: a swallowed rejection reads as success to the caller, and a wrapper without `cause` hides the fault that has to be fixed. With `cause`, a log of the error shows both.

    ```ts
    export class RateUnavailableError extends Error {}

    export async function loadRate(fetchRate: () => Promise<number>): Promise<number> {
      try {
        return await fetchRate();
      } catch (error) {
        throw new RateUnavailableError('The exchange rate is not available', { cause: error });
      }
    }
    ```
  - Check: Oxlint `no-empty`, `no-empty-function`, `preserve-caught-error` and `node/handle-callback-err`, all off by default; the last needs `node` added to the `plugins` list. A comment inside the empty block silences the first two, whatever it says: Oxlint cannot read the reason, so a comment-only block is checked in review against the exception above. `() => undefined` and an unread `Promise.allSettled` are not reported. `preserve-caught-error` reports a built-in error class without `cause`, such as `new Error()`, and misses a class of the project and a `catch` without a parameter. `node/handle-callback-err` reports an unused parameter named `err`; its option takes a pattern for other names.
  - Source: Node.js errors, "error.cause" https://nodejs.org/api/errors.html#errorcause
  - From: PHP-056
- `NREL-007` **The process ends on an uncaught exception or an unhandled rejection.** Either no listener is registered, and Node prints the error and exits with code 1, or one `uncaughtException` listener in `src/main.ts` writes one log line synchronously and calls `process.exit(1)`. There is no other listener for `uncaughtException` or `unhandledRejection`, and no start command and no `NODE_OPTIONS` passes `--unhandled-rejections` with `warn`, `warn-with-error-code` or `none`. **MUST**.
  - A listener for `uncaughtExceptionMonitor` is allowed: it sees the error and does not keep the process alive.
  - A process with its own entry file, such as a queue worker, follows this rule in that file. The file is added to `ENTRY_FILES` of the guard row, and to the `overrides` of NREL-001 for `writeSync`.
  - Why: after an uncaught error nobody knows which state the process is in, and the platform can start a clean one. In Node's default mode an unhandled rejection reaches the `uncaughtException` listener too, with `origin` set to `unhandledRejection`. `process.exit()` drops output that is still on its way, so the line is written with `writeSync` (2 is standard error).

    ```ts
    // src/main.ts
    import { writeSync } from 'node:fs';
    import { describeError } from './shared/describe-error.ts';

    process.on('uncaughtException', (error, origin) => {
      // `describeError` of NSEC-020: stack and causes, no properties. `throw null` and `throw 'text'` reach this listener too.
      writeSync(2, `${JSON.stringify({ level: 'fatal', origin, error: describeError(error) })}\n`);
      process.exit(1);
    });
    ```
  - Check: the guard row `NREL-007` in `guard-rows.md`.
  - Source: Node.js process, "Warning: Using 'uncaughtException' correctly" https://nodejs.org/api/process.html#warning-using-uncaughtexception-correctly; Node.js command line, "--unhandled-rejections=mode" https://nodejs.org/api/cli.html#--unhandled-rejectionsmode
  - From: new

## Timeouts

- `NREL-008` **Every outbound call has a time limit from config.** An HTTP call passes `AbortSignal.timeout(ms)`, or sets the timeout option of the SDK that makes it; a database, cache or queue client sets its connect and command timeouts. A connection that waits for new work, such as a consumer's blocking read, sets the connect timeout only. The limit is never left to the client's default. A signal that the caller passes in is joined with the limit through `AbortSignal.any`. **MUST**.
  - Why: a vendor that accepts the connection and never answers holds the request and its pool slot. Node's `fetch` has default limits, but they are minutes long and count the wait for the headers and the gaps in the body, not the whole call. The signal below covers the call until the body is read.

    ```ts
    export class RatesRequestError extends Error {}

    type RatesConfig = { url: string; timeoutMs: number };

    export async function fetchRates(config: RatesConfig, caller?: AbortSignal): Promise<unknown> {
      const limit = AbortSignal.timeout(config.timeoutMs);
      const signal = caller ? AbortSignal.any([caller, limit]) : limit;
      const response = await fetch(config.url, { signal });
      if (!response.ok) {
        throw new RatesRequestError(`The rates service answered ${response.status}`);
      }
      return response.json();
    }
    ```
  - Source: Node.js globals, "AbortSignal.timeout(delay)" https://nodejs.org/api/globals.html#static-method-abortsignaltimeoutdelay; undici Client options, the defaults of Node's `fetch` https://github.com/nodejs/undici/blob/main/docs/docs/api/Client.md
  - From: INT-007

## Retries

- `NREL-009` **Retries are capped and spaced.** A retry has a maximum number of attempts, a delay that doubles up to a ceiling, and random jitter. The numbers come from config. One layer retries: a client that retries inside a queue job that retries multiplies the calls. The retries built into an SDK count as a layer. **MUST**.
  - The time limit of NREL-008 starts inside the retried function, so each attempt gets its own. A signal made outside it is already aborted on the attempt after a timeout.
  - Why: a service that fails under load gets more load from every client that calls again at once, and without jitter all clients come back at the same moment.

    ```ts
    import { setTimeout as sleep } from 'node:timers/promises';

    type RetryPolicy = {
      maxAttempts: number;
      baseDelayMs: number;
      maxDelayMs: number;
      /** Math.random in production, a fixed value in a test. */
      random: () => number;
    };

    export async function withRetry<T>(
      call: () => Promise<T>,
      isTransient: (error: unknown) => boolean,
      policy: RetryPolicy,
    ): Promise<T> {
      for (let attempt = 1; ; attempt++) {
        try {
          return await call();
        } catch (error) {
          if (attempt >= policy.maxAttempts || !isTransient(error)) throw error;
          const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
          await sleep(policy.random() * ceiling);
        }
      }
    }
    ```
  - Source: Exponential Backoff And Jitter https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/; Timeouts, retries, and backoff with jitter https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter
  - From: INT-007
- `NREL-010` **Only a safe call is retried, and only after a failure that can pass.** A call is safe when repeating it changes nothing more: a read, an idempotent write, or a write that carries an idempotency key the receiver honours. A timeout, a lost connection, a 408, a 429, a 5xx and any other status the vendor documents as temporary can pass. Every other 4xx and a domain error cannot, and fail at once. **MUST**.
  - A queue that delivers a failed job again retries it. A job that meets a failure that cannot pass, such as a message that cannot be parsed, is marked failed or parked, not thrown back to the queue.
  - Why: after a timeout the caller does not know whether the first attempt went through, so a second one without a key can charge the customer twice. In the first block every attempt has a new key, which the receiver sees as a new charge. In the second the key was made once and stored with the order, so a job that is delivered again sends the same key too.

    ```ts
    import { randomUUID } from 'node:crypto';

    type Order = { cents: number };
    type Retry = <T>(call: () => Promise<T>) => Promise<T>;
    type Payments = { charge(cents: number, idempotencyKey: string): Promise<string> };

    export function chargeOrder(payments: Payments, retry: Retry, order: Order): Promise<string> {
      return retry(() => payments.charge(order.cents, randomUUID()));
    }
    ```

    ```ts
    type Order = { cents: number; paymentKey: string };
    type Retry = <T>(call: () => Promise<T>) => Promise<T>;
    type Payments = { charge(cents: number, idempotencyKey: string): Promise<string> };

    export function chargeOrder(payments: Payments, retry: Retry, order: Order): Promise<string> {
      return retry(() => payments.charge(order.cents, order.paymentKey));
    }
    ```
  - Source: RFC 9110, "Idempotent Methods" https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2; Stripe, "Idempotent requests" https://docs.stripe.com/api/idempotent_requests
  - From: ORCH-046

## Graceful shutdown

- `NREL-011` **SIGTERM drains the process before a hard deadline.** On `SIGTERM` the shutdown code in `src/main.ts` stops taking new work, finishes the requests and jobs in progress, then closes the pools, and the process exits with code 0. The HTTP edge closes each connection after the response it sends during the drain. A deadline from config, shorter than the platform's kill delay, ends the process with a non-zero code. **MUST**.
  - The start command runs `node` itself, in a Dockerfile in the exec form (`CMD ["node", "<entry file>"]`). A shell or a chained package script may not pass the signal on. An init process that passes signals on, such as `tini` or the one `docker run --init` adds, may stand in front of `node`.
  - A short wait before closing, so that a load balancer can notice, is allowed inside the deadline.
  - No other file under `src/` calls `process.exit()`, which would skip the drain.
  - A process with its own entry file, such as a queue worker, follows this rule in that file, and the file is added to the `overrides` of the check.
  - Why: without a listener Node ends at once on `SIGTERM`, or, as the first process of a container, ignores it until the platform kills it. Either way a deploy cuts the open requests. A keep-alive client can hold its connection after the response, and the process then waits for it, up to the deadline. In the example an intake is whatever takes new work, such as the HTTP edge or a queue consumer, and its `close()` resolves when the work in progress is done. The timer calls `unref()`, so it does not keep a drained process alive.

    ```ts
    // src/main.ts
    import { describeError } from './shared/describe-error.ts';

    type Closable = { close(): Promise<void> };
    /** Stands for the app that this file builds and starts. */
    declare const app: { intakes: Closable[]; pools: Closable[]; deadlineMs: number };

    async function drain(): Promise<void> {
      await Promise.all(app.intakes.map((intake) => intake.close()));
      await Promise.all(app.pools.map((pool) => pool.close()));
    }

    process.once('SIGTERM', () => {
      setTimeout(() => process.exit(1), app.deadlineMs).unref();
      drain().catch((error: unknown) => {
        console.error('The shutdown failed', describeError(error));
        process.exitCode = 1;
      });
    });
    ```
  - Check: a test that starts the process, opens a slow request with a keep-alive client, sends `SIGTERM`, and expects the response, a refused new connection and exit code 0 before the deadline. A second case opens a request that never ends and expects a non-zero exit code at the deadline. For the ban on `process.exit()`, Oxlint `unicorn/no-process-exit`, off by default, turned off again for `src/main.ts` and `scripts/**` through `overrides`. It does not report a `process.exit()` written inline in a `process.on` or `process.once` callback.
  - Source: Node.js process, "Signal events" https://nodejs.org/api/process.html#signal-events; Dockerfile reference, "ENTRYPOINT" https://docs.docker.com/reference/dockerfile/#entrypoint
  - From: new

## Idempotency

- `NREL-012` **Work that can arrive twice carries an idempotency key.** A webhook, a queue message and a command whose repeat would change something a second time (a charge, an order) carry a key: one the client sends, or one that names the fact the sender reports. The handler inserts the key under a unique constraint in the same transaction as the change. When the key exists, it does no work and answers with the recorded outcome. A look-up before the insert is not enough. A call to a provider inside that work passes the key on, because the transaction does not cover it. When that call is the only effect, the handler may store nothing, as long as the provider remembers the key for longer than a repeat can arrive. **MUST**.
  - Work such as deleting a row by its id needs no key: a repeat changes nothing more. This does not hold for a write that would undo a later change, such as setting a status.
  - The event id is not enough when a sender reports one fact in two events. For a fact that happens once per object, the key is the object id plus the event type. For a fact that can happen again, such as a parcel scan, it also holds what tells two apart, such as the version the sender reports.
  - A key that a client sends is stored and looked up together with the id of that client.
  - On PostgreSQL the insert skips a key that exists (`ON CONFLICT DO NOTHING`) and does not fail on it: a failed insert aborts the whole transaction.
  - On MySQL the insert fails on a key that exists with error 1062 (`ER_DUP_ENTRY`), which undoes only that statement. `claim` catches this error, no other, and returns `false`. The claim is the first statement of the transaction: at the default isolation level, a read before it hides the row that the other delivery has just stored, and the recorded outcome is not found. `INSERT IGNORE` is not a substitute: it also turns other errors, such as a missing foreign key row, into warnings, so work that was never recorded looks like a repeat.
  - Why: two deliveries at the same moment both pass a look-up, and both do the work. A key committed before the work loses the work when the process crashes in between, because the next delivery finds the key and stops.

    ```ts
    type PlaceOrder = { clientId: string; key: string; sku: string };
    type Transaction = {
      /** Inserts the client id and the key. Returns false when the pair exists. */
      claim(command: PlaceOrder): Promise<boolean>;
      insertOrder(command: PlaceOrder): Promise<string>;
      orderIdFor(command: PlaceOrder): Promise<string>;
    };
    type Database = { transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> };

    export function placeOrder(database: Database, command: PlaceOrder): Promise<string> {
      return database.transaction(async (tx) => {
        const isFirst = await tx.claim(command);
        return isFirst ? tx.insertOrder(command) : tx.orderIdFor(command);
      });
    }
    ```
  - Source: Anti-Corruption Layer: Keeping Stripe Out of Your Domain https://codyssey.dev/courses/building-maintainable-php-applications-domain-driven-design/anti-corruption-layer-keeping-stripe-out-of-your-domain; Stripe webhooks, "Handle duplicate events" https://docs.stripe.com/webhooks#handle-duplicate-events; PostgreSQL, INSERT, "ON CONFLICT Clause" https://www.postgresql.org/docs/current/sql-insert.html#SQL-ON-CONFLICT; PostgreSQL, Transactions https://www.postgresql.org/docs/current/tutorial-transactions.html; MySQL 8.4, InnoDB Error Handling https://dev.mysql.com/doc/refman/8.4/en/innodb-error-handling.html; MySQL 8.4, Consistent Nonlocking Reads https://dev.mysql.com/doc/refman/8.4/en/innodb-consistent-read.html; MySQL 8.4, "The Effect of IGNORE on Statement Execution" https://dev.mysql.com/doc/refman/8.4/en/sql-mode.html#ignore-effect-on-execution
  - From: HTTP-028

## Batch work

- `NREL-013` **A batch has a fixed number of items in flight.** Code works on one item at a time, or on a set number that comes from config. A source under the cap of NREL-002 may be read whole; any other source is read in pages or as a stream. `Promise.all(rows.map(importRow))` over the whole source starts all of them at once. **SHOULD**.
  - Why: thousands of rows started together sit in memory and wait for the same few database connections, so requests that share the pool wait behind them. Here the page size is the number of rows in flight. `importRow` handles a rejected row itself (NREL-014), so only an error that ends the run rejects the page.

    ```ts
    type Row = { reference: string };
    type ReadPages = (pageSize: number) => AsyncIterable<readonly Row[]>;

    export async function importRows(
      readPages: ReadPages,
      importRow: (row: Row) => Promise<void>,
      pageSize: number,
    ): Promise<void> {
      for await (const page of readPages(pageSize)) {
        await Promise.all(page.map((row) => importRow(row)));
      }
    }
    ```
  - Source: Backpressuring in Streams, "Memory Exhaustion" https://nodejs.org/en/learn/modules/backpressuring-in-streams#memory-exhaustion; Node.js stream, the `concurrency` option of "readable.map" https://nodejs.org/api/stream.html#readablemapfn-options
  - From: new
- `NREL-014` **One bad row does not stop a batch.** The Node form of REL-001 in `php-kanon`: the loop catches the named domain error of a row (TSDESIGN-008) or reads its failed result (TSDESIGN-009), records the row's source reference and goes on with the next row. Any other error ends the run. A re-run repeats the good rows, so NREL-012 applies to each row. **SHOULD**.
  - On PostgreSQL each row gets its own transaction or savepoint: a failed statement aborts the transaction it runs in, so in one transaction around the whole loop every later row fails too.
  - Why: one typo in a file of a thousand rows should not throw away the others, and the recorded reference lets someone fix that row and run it again. An error that is not about the row, such as a lost database connection, would fail every row after it.

    ```ts
    export class RowRejectedError extends Error {}

    type Row = { reference: string };
    type RowImport = {
      importRow(row: Row): Promise<void>;
      recordRejected(reference: string, reason: string): Promise<void>;
    };

    export async function importRows(rows: AsyncIterable<Row>, job: RowImport): Promise<void> {
      for await (const row of rows) {
        try {
          await job.importRow(row);
        } catch (error) {
          if (!(error instanceof RowRejectedError)) throw error;
          await job.recordRejected(row.reference, error.message);
        }
      }
    }
    ```
  - Source: Handling errors for an SQS event source in Lambda, "Implementing partial batch responses" https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-errorhandling.html#services-sqs-batchfailurereporting; PostgreSQL, Transactions https://www.postgresql.org/docs/current/tutorial-transactions.html
  - From: REL-001
