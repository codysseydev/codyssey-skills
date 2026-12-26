---
paths:
  - 'src/**'
  - 'scripts/**'
  - 'package.json'
  - 'pnpm-lock.yaml'
  - 'pnpm-workspace.yaml'
  - 'Dockerfile*'
  - '.dockerignore'
  - 'compose*.yml'
  - 'compose*.yaml'
  - 'docker-compose*.yml'
  - 'docker-compose*.yaml'
  - '.github/workflows/**'
---

# Node: security

Security of a Node.js backend: the threats of the Node.js Security Best Practices guide, each by its CWE id, plus injection and access to owned records, which the guide does not have, secrets and dependencies.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

"Input" is any value that comes from outside the process while it runs: a request, a message, a file, a response of another service. A value from `src/config/` is not input.

## Threats by CWE id

- `NSEC-001` **The HTTP edge caps the size of a request body.** The app sets the cap itself: a limit in the proxy in front does not replace it. One limit applies to every route. A route that needs more, such as an upload, sets its own. A body over the limit is refused, also when it has no `Content-Length`, and the use case never runs. When the edge decompresses the body, the limit counts the decompressed bytes. **MUST**.
  - Why: `node:http` sets no limit on a body. A server that collects the body before it parses it keeps all of it in memory, so one client can fill that memory (CWE-400 in the guide, CWE-770 more exactly). A chunked request has no `Content-Length`, so the bytes are counted while they are read:

    ```ts
    // src/shared/read-body.ts
    export class BodyTooLargeError extends Error {}

    export async function readBody(body: AsyncIterable<Buffer>, maxBytes: number): Promise<Buffer> {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of body) {
        size += chunk.length;
        if (size > maxBytes) throw new BodyTooLargeError(`Over ${maxBytes} bytes`);
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    }
    ```
  - Check: a named test, "refuses a body over the limit". It sends one with `Content-Length` and one chunked, and asserts that the use case did not run. It accepts a 413 or a closed connection, because the socket can close before the client reads the 413.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-002` **The time limits of the HTTP server stay on.** The edge limits how long a client may take to send its headers and its whole request: `headersTimeout` and `requestTimeout` of `http.Server` are never 0. When a framework creates the server, the code sets `requestTimeout` itself, above 0. With a plain `http.createServer`, Node's defaults are enough. A `clientError` listener always closes the socket. **MUST**.
  - Why: a client that sends its request a few bytes at a time holds a connection until the server ends it (CWE-400). Node's defaults are 60 seconds for the headers and 300 seconds for the request. A framework can create the server with 0: one documents 0 as its default for `requestTimeout`. A `clientError` listener replaces Node's own handling. If it does not close the socket, `headersTimeout` no longer ends the connection. `socket.end()` alone closes only the server's side, and a client that never closes its own side keeps the socket open. So the listener calls `destroy()`:

    ```ts
    import { createServer } from 'node:http';
    import type { Server } from 'node:http';

    export function createHttpServer(): Server {
      const server = createServer();
      server.on('clientError', (_error, socket) => {
        if (socket.writable) {
          socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        }
        socket.destroy();
      });
      return server;
    }
    ```
  - Source: Node.js HTTP, class http.Server https://nodejs.org/api/http.html#class-httpserver
  - From: new
- `NSEC-003` **A raw socket the code owns has an `error` listener.** That is a socket the code opens with `net.connect` or `tls.connect`, one a `net` server accepts, and one an `upgrade` event hands over. It gets the listener before anything else is done with it. A socket that a driver, an HTTP client or an ordinary request owns needs none. **MUST**.
  - Why: an `error` event with no listener ends the process. A client that resets an accepted connection causes one, so any client can stop the server (CWE-400). A refused `net.connect` or `tls.connect` causes one too, so the process ends when the other service is down. Only the TLS sockets that a server accepts get a listener from Node itself.

    ```ts
    import { createServer } from 'node:net';
    import type { Server } from 'node:net';

    export function createEchoServer(): Server {
      return createServer((socket) => {
        socket.on('error', () => socket.destroy());
        socket.pipe(socket);
      });
    }
    ```
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-004` **The inspector port is never open in production, and elsewhere it listens on loopback only.** No production start command, image or `NODE_OPTIONS` has an `--inspect` flag, and no production code calls `inspector.open()`. A development command keeps the default host, 127.0.0.1. Inside a development container it may bind `0.0.0.0` when the port is published on `127.0.0.1` of the host. **MUST**.
  - Why: whoever reaches the inspector port can run any code in the process, and no password protects it. On `0.0.0.0`, every machine that can reach the port can connect. The guide files the inspector under DNS rebinding (CWE-346): a web page points its own host name at 127.0.0.1, so that the browser of a developer reaches the loopback port. Node 26 answers a foreign host name with a 400, but that check does not stop a client that connects by IP address.
  - Check: the guard row `NSEC-004` reports an inspector host that is not loopback, so a development container needs an allowlist entry. Review decides whether a command is for production.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-005` **The production process ignores SIGUSR1.** `--disable-sigusr1` stands before the script path in the start command, or in `NODE_OPTIONS`. **SHOULD**.
  - Why: a Node process that receives SIGUSR1 opens the inspector on 127.0.0.1:9229, also when it was started without a flag, so NSEC-004 alone does not keep the inspector off (CWE-346). Node ignores a flag that comes after the script path. The option is no longer experimental since Node 24.8.0.
  - Source: Node.js command-line options https://nodejs.org/api/cli.html#--disable-sigusr1
  - From: new
- `NSEC-006` **A published package and an image hold nothing secret.** An application sets `"private": true`. A package that is published lists its content in `files`. The `.dockerignore` of an image build keeps `.env` files at every depth and `.git` out of the build, in whatever pattern does that. No secret goes through `ARG`, `ENV` or `COPY`, in any build stage. **MUST**.
  - Why: whoever can download the package or the image can read all of it (CWE-552). Without `files`, `pnpm pack` takes every file that no ignore file excludes. Once the package has a `.npmignore`, pnpm does not read its `.gitignore`, so a `.env` named only in `.gitignore` ships. `pnpm pack --dry-run` lists what would ship. In an image, a layer keeps a file that a later layer deletes or replaces, and the values of `ARG` and `ENV` stay readable. A build step that needs a secret mounts it with `RUN --mount=type=secret`. In a `.dockerignore`, `.env*` matches only at the root of the build, so write `**/.env*`.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-007` **The insecure HTTP parser is not used.** No code sets `insecureHTTPParser: true` or `httpValidation: 'insecure'`, for a server or a client, and no command passes `--insecure-http-parser`. **MUST**.
  - Why: with it, Node accepts a request that has both `Content-Length` and `Transfer-Encoding`, which it otherwise refuses with a 400. A proxy in front can read the same bytes as two requests, so an attacker can hide the second one from it (CWE-444, request smuggling). `httpValidation: 'insecure'` is the same setting under a second name, since Node 26.3. A peer that sends bad headers is fixed on its side, or a separate process talks to it.
  - Check: the guard row `NSEC-007`.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-008` **A secret from a request is compared in constant time.** An API key, a webhook signature or a reset token is compared with `crypto.timingSafeEqual` over two buffers of equal length: hash both sides, or check the length first. It is never compared with `===`, and never the raw key of a `Map` or of a database lookup: look up its digest instead. **MUST**.
  - Why: `===` can stop at the first character that differs, so the response time tells an attacker how much of a guess is right (CWE-208). `timingSafeEqual` throws when the lengths differ. Hashing both sides makes them equal:

    ```ts
    import { createHash, timingSafeEqual } from 'node:crypto';

    const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest();

    type SecretPair = { received: string; expected: string };

    export const isSameSecret = ({ received, expected }: SecretPair): boolean =>
      timingSafeEqual(sha256(received), sha256(expected));
    ```
  - Source: Node.js crypto.timingSafeEqual https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b
  - From: new
- `NSEC-009` **A password is stored with a slow, salted hash.** Use `argon2` or `scrypt` of `node:crypto` in the async form, with a new random salt per password, or a maintained argon2 package. The cost is at least the OWASP minimum, or another setting that its sheet accepts and Why lists. The minimum for `argon2id` is `memory: 19456` (in KiB), `passes: 2` and `parallelism: 1`. For `scrypt` it is `N: 2 ** 17`, `r: 8` and `p: 1`. bcrypt stays only where the stored hashes already use it, and PBKDF2 only where FIPS 140 is required, with that reason in a comment. A stored PIN or short code counts as a password, unless it expires and allows only a few attempts. Never `createHash` or `createHmac`. **MUST**.
  - Why: a fast hash is also fast for an attacker who has the table and tries one guess after the other (CWE-916). OWASP puts Argon2id first and scrypt second, and keeps bcrypt for legacy systems. Its sheet also accepts these settings. For `argon2id` with `parallelism: 1`, they are `memory` 47104 with 1 pass, 12288 with 3, 9216 with 4 and 7168 with 5. For `scrypt` with `r: 8`, they are `N` 2 ** 16 with `p` 2, 2 ** 15 with 3, 2 ** 14 with 5 and 2 ** 13 with 10. Most versions of bcrypt read only 72 bytes. Without options, `scrypt` runs below the minimum, with `N: 2 ** 14`, `r: 8` and `p: 1`. The code uses the OWASP minimum for scrypt. That cost needs 128 MiB per call, and Node throws unless `maxmem` is raised above its default of 32 MiB. The stored value carries the cost beside the salt and the key, so a later cost increase leaves older rows verifiable, and the verify step reads the cost back, compares with `timingSafeEqual` (NSEC-008) and returns `false` for a malformed stored value without calling `scrypt`. `MAX_N_TIMES_R` (1 GiB of memory) and `MAX_P` bound what a corrupt row can make one call allocate and run. They are a choice of this pack, not an OWASP number, and all five settings above stay inside them. The check also rejects extra parts and an empty salt. The code catches nothing: an operational failure, such as a memory limit, is not a wrong password and reaches the caller. Node uses `ERR_CRYPTO_INVALID_SCRYPT_PARAMS` both for a bad `N` and for a `maxmem` that is too low, and takes `0` for `N`, `r` or `p` as the default, so the code validates the parameters itself. Each call holds a thread of Node's pool and 128 MiB, so the login route limits its attempts: 32 logins together added about 400 MB in a test with Node's default pool of 4 threads, and an unrelated `fs.stat` waited 2.1 s.

    ```ts
    import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
    import type { ScryptOptions } from 'node:crypto';
    import { promisify } from 'node:util';

    const derive = promisify<string, Buffer, number, ScryptOptions, Buffer>(scrypt);
    const KEY_LENGTH = 64;
    const CURRENT = { N: 2 ** 17, r: 8, p: 1 };
    const MAX_N_TIMES_R = 2 ** 23;
    const MAX_P = 16;

    function maxmem(cost: { N: number; r: number; p: number }): number {
      return 256 * cost.r * (cost.N + cost.p);
    }

    export async function hashPassword(password: string): Promise<string> {
      const salt = randomBytes(16);
      const key = await derive(password, salt, KEY_LENGTH, { ...CURRENT, maxmem: maxmem(CURRENT) });
      return [
        'scrypt',
        CURRENT.N,
        CURRENT.r,
        CURRENT.p,
        salt.toString('base64'),
        key.toString('base64'),
      ].join('$');
    }

    export async function verifyPassword(password: string, stored: string): Promise<boolean> {
      const [scheme, n, r, p, salt, key, ...rest] = stored.split('$');
      const cost = { N: Number(n), r: Number(r), p: Number(p) };
      const saltBytes = Buffer.from(salt ?? '', 'base64');
      const expected = Buffer.from(key ?? '', 'base64');
      const valid =
        scheme === 'scrypt' &&
        rest.length === 0 &&
        saltBytes.length > 0 &&
        expected.length === KEY_LENGTH &&
        Number.isSafeInteger(cost.N) &&
        cost.N >= 2 &&
        (cost.N & (cost.N - 1)) === 0 &&
        Number.isSafeInteger(cost.r) &&
        cost.r >= 1 &&
        Number.isSafeInteger(cost.p) &&
        cost.p >= 1 &&
        cost.p <= MAX_P &&
        cost.N * cost.r <= MAX_N_TIMES_R;
      if (!valid) {
        return false;
      }
      const actual = await derive(password, saltBytes, KEY_LENGTH, { ...cost, maxmem: maxmem(cost) });
      return timingSafeEqual(actual, expected);
    }
    ```
  - Source: OWASP Password Storage Cheat Sheet https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
  - From: new
- `NSEC-010` **Memory from `Buffer.allocUnsafe` is overwritten before anything reads it.** `Buffer.alloc` is the default. A buffer from `allocUnsafe` is fine, without a measurement, when it is fully written, or cut to the bytes written, before it is read, sent or stored. The `.buffer` of a Buffer is passed on only together with its `byteOffset` and `byteLength`. No `new Buffer()`. **MUST**.
  - Why: `allocUnsafe` returns memory that still holds old data, so bytes of an earlier request can go out in a response (CWE-908). Small buffers share one pool, so the `.buffer` of one holds the bytes of others. `new Buffer()` is deprecated, and it allocates or copies depending on the type of its argument. The memory section of the guide (CWE-284) is about attacks on the heap and names `--secure-heap`. This pack does not require that flag.
  - Check: Oxlint `unicorn/no-new-buffer`, off by default, reports `new Buffer()`. The rest is review.
  - Source: Node.js Buffer, what makes allocUnsafe unsafe https://nodejs.org/api/buffer.html#what-makes-bufferallocunsafe-and-bufferallocunsafeslow-unsafe
  - From: new
- `NSEC-011` **Built-in prototypes, globals and `node:` modules are not changed.** No assignment to a built-in prototype, to a global such as `fetch`, or to an export of a `node:` module. Pass a wrapper instead. **MUST**.
  - Why: every module in the process gets the changed version, dependencies included (CWE-349). A wrapper reaches only the code that asks for it.
  - Check: Oxlint `no-extend-native`, off by default, and `no-global-assign`, on by default as a warning. The second one knows `fetch` and `process` only with `"env": { "node": true }` in the config. Both miss a cast such as `(Array.prototype as X).last = ...`, `Object.assign(Array.prototype, ...)`, `globalThis.fetch = ...` and an assignment to an export of a `node:` module.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-012` **An unchecked key from input is never assigned to a plain object.** Raw input passes a schema first. No deep merge of input into an object, and no `target[key] = value` with a key from input, unless the key was checked against a fixed list. Free keys that the code collects itself go into a `Map`. **MUST**.
  - Why: `JSON.parse` keeps `__proto__` as an ordinary key. A recursive merge then writes to `Object.prototype`, which every plain object in the process inherits from (CWE-1321). `Object.create(null)` protects only the top level. In Zod 4, `z.object` drops unknown keys, `z.record` and `z.looseObject` drop `__proto__` but keep `constructor`, and `z.unknown()` keeps both, so the result of a schema is still not deep-merged. Free keys go into a `Map`:

    ```ts
    type Label = { key: string; value: string };

    export function fromLabels(labels: readonly Label[]): ReadonlyMap<string, string> {
      const byKey = new Map<string, string>();
      for (const { key, value } of labels) byKey.set(key, value);
      return byKey;
    }
    ```
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-013` **An own key is tested with `Object.hasOwn`.** When the key comes from input and no schema has narrowed it to a fixed set, the test is `Object.hasOwn(table, key)`. It is not `key in table`, `table[key]` alone or `table.hasOwnProperty(key)`. **SHOULD**.
  - Why: `'constructor' in handlers` is true for a plain object, so a lookup by a request value finds an inherited function (CWE-1321). A `Map` needs no such test.
  - Check: Oxlint `no-prototype-builtins` and `prefer-object-has-own`, both off by default. They do not report `key in table` or a bare `table[key]`.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-014` **The production process starts with `__proto__` disabled.** `--disable-proto=delete` or `--disable-proto=throw` stands before the script path in the start command, or in `NODE_OPTIONS`. The tests run with it too, since a dependency may still use the property. **SHOULD**.
  - Why: most prototype pollution goes through this property. `delete` removes it and `throw` makes every use of it throw, for dependencies as well (CWE-1321). Node ignores a flag that comes after the script path. A write through `constructor.prototype` still works, so NSEC-012 still applies.
  - Source: Node.js command-line options https://nodejs.org/api/cli.html#--disable-protomode
  - From: new
- `NSEC-015` **Input never chooses the file that is loaded or run.** The argument of `import()`, `require()`, `new Worker()` and `fork`, and the program of `spawn` or `execFile`, is never built from input. It is a literal, an entry of a fixed table or a value from `src/config/`. The `PATH` the process starts with has no `.` and no empty entry. **MUST**.
  - Why: a name such as `../../uploads/x` leaves the folder, and a `data:` URL runs the code it holds (CWE-470). With `.` or an empty entry in `PATH`, a program name can run a file from the working directory (CWE-427). A fixed table lets input pick a key and nothing else:

    ```ts
    const EXPORTS = new Map([
      ['invoices', new URL('./exports/invoices.ts', import.meta.url)],
      ['orders', new URL('./exports/orders.ts', import.meta.url)],
    ]);

    export const exportFile = (name: string): URL | undefined => EXPORTS.get(name);
    ```
  - Check: Oxlint `import/no-dynamic-require` with `{ "esmodule": true }`. It is off by default and needs `import` in the `plugins` list. It reports every specifier that is not a literal, also one that does not come from input. It does not see `spawn`, `execFile`, `fork` or `new Worker()`.
  - Source: Node.js Security Best Practices https://nodejs.org/en/learn/getting-started/security-best-practices
  - From: new
- `NSEC-016` **Input is never part of an SQL or shell string.** SQL gets values as bound parameters, and a sort column or a table name comes from a fixed list. A program starts with `execFile` or `spawn` and an argument array, without `shell: true`. An argument from input must not be read as an option: a pattern that refuses a leading `-` checks it first, or it follows the end-of-options marker of the program, `--` for most. `exec` runs only a constant string. **MUST**.
  - Why: a quote in the value ends the SQL string, and a `;` in the value starts a second shell command, so input becomes code (CWE-89, CWE-78). In a diff, look for the raw helper of an ORM, such as `sql.raw` or `$queryRawUnsafe`. Without a shell, an argument that starts with `-` is still read as an option. `git log` reads what follows `--` as a path, so there a revision goes after `--end-of-options`.

    ```ts
    import { execFile } from 'node:child_process';
    import { promisify } from 'node:util';

    type Database = { query: (sql: string, values: readonly unknown[]) => Promise<unknown[]> };

    const run = promisify(execFile);

    export const ordersOf = (db: Database, customerId: string): Promise<unknown[]> =>
      db.query('SELECT id, total FROM orders WHERE customer_id = $1', [customerId]);

    export const checksumOf = (file: string): Promise<{ stdout: string }> => run('cksum', ['--', file]);
    ```
  - Source: Node.js child_process.execFile https://nodejs.org/api/child_process.html#child_processexecfilefile-args-options-callback
  - From: new
- `NSEC-017` **An owned record is looked up by its id and its owner together.** The actor id comes from the authenticated principal, and the owner condition is part of the query, or of a row-level security policy that the database enforces on it. Loading by id and then comparing is not enough. A missing row and a row of someone else give the same answer. **MUST**.
  - Why: a user who changes an id in the URL otherwise reads the record of someone else (CWE-639), and a different answer for each case tells which ids exist. This is AUTH-002 in a Node.js backend. Without such a policy, one repository method takes both ids:

    ```ts
    type Order = { id: string; memberId: string; total: number };

    export type OrderRepository = {
      findForMember: (key: { orderId: string; memberId: string }) => Promise<Order | null>;
    };
    ```
  - Source: CWE-639, Authorization Bypass Through User-Controlled Key https://cwe.mitre.org/data/definitions/639.html
  - From: AUTH-002
- `NSEC-018` **The production process may run with Node's permission model.** Whether to use it is optional. A project that uses it must follow the next sentences. It starts with `node --permission` and `--allow-net`, and names the folders of `--allow-fs-read` and `--allow-fs-write`, never `*`. It gives `--allow-child-process` only to a process that starts programs. **MAY**.
  - Why: a path bug or a careless dependency reaches fewer files (CWE-250). It is a limit on mistakes, not a sandbox, and it replaces no other rule here. A program that is not Node runs without the limits. The model is stable, but a server cannot listen without `--allow-net`. That flag is still in development (Stability 1.1) and prints an `ExperimentalWarning`, so this rule is not a SHOULD yet.
  - Source: Node.js permissions https://nodejs.org/api/permissions.html
  - From: new

## Secrets

- `NSEC-019` **A secret has no literal and no fallback in the code.** No `?? 'dev-secret'`, no `.default('dev-secret')` in the config schema, and no random value for a missing one. NISO-014 sets where the environment is read and that a missing variable stops the start. TYPES-037 keeps `.env` files out of git. **MUST**.
  - Why: whoever can read the code has the secret, and git keeps it after it is deleted (CWE-798). A fallback also keeps the stop at startup from firing, so a deployment without the variable runs with a value that is in the repository, or with a random one that differs in every process.
  - Check: a named test, "does not start without the secret". It loads the config without the variable and expects an error.
  - Source: CWE-798, Use of Hard-coded Credentials https://cwe.mitre.org/data/definitions/798.html
  - From: INT-011
- `NSEC-020` **A secret is never logged.** A log line names its fields. Do not log a request, its headers, a config object, or an error of an HTTP client that carries its request. A redact list in the logger does not replace this rule: it hides only the names on the list. **MUST**.
  - Why: logs are kept longer than a request and more people read them (CWE-532). TypeScript `private` hides nothing from `console.log` or `JSON.stringify`. A `#private` field is hidden from both, so a class can hold the secret and print a placeholder:

    ```ts
    export class Secret {
      readonly #value: string;

      constructor(value: string) {
        this.#value = value;
      }

      reveal(): string {
        return this.#value;
      }

      toJSON(): string {
        return '[redacted]';
      }

      toString(): string {
        return '[redacted]';
      }
    }
    ```

    An error needs the same care. `console.error(error)` and `inspect(error)` print the properties of the error, and an error from an HTTP client can hold its request with the `Authorization` header. `describeError` is the one function that turns a thrown value into log text. It gives the stack of the error and then the stack of each cause, because NREL-006 wants both in the log. It follows at most five causes and stops at one it has seen, so a cause that points back cannot loop. A thrown string or other primitive is logged as text, and a thrown object that is not an `Error` is logged as a fact, without its properties. A crash handler can safely call it with `null`:

    ```ts
    // src/shared/describe-error.ts
    const MAX_CAUSES = 5;

    export function describeError(thrown: unknown): string {
      const lines: string[] = [];
      const seen = new Set<unknown>();
      let current: unknown = thrown;
      while (lines.length <= MAX_CAUSES) {
        const prefix = lines.length === 0 ? '' : 'Caused by: ';
        if (!(current instanceof Error)) {
          const isObject =
            (typeof current === 'object' && current !== null) || typeof current === 'function';
          lines.push(prefix + (isObject ? 'A non-Error object was thrown' : String(current)));
          break;
        }
        if (seen.has(current)) break;
        seen.add(current);
        lines.push(prefix + (current.stack ?? `${current.name}: ${current.message}`));
        if (current.cause === undefined) break;
        current = current.cause;
      }
      return lines.join('\n');
    }
    ```

    The message of an error is part of the stack, so a secret inside a message still reaches the log. Keep secrets out of error messages.
  - Source: CWE-532, Insertion of Sensitive Information into Log File https://cwe.mitre.org/data/definitions/532.html
  - From: new

## Dependencies

- `NSEC-021` **The supply-chain defaults of pnpm stay on.** Six settings are never set in `pnpm-workspace.yaml`, in a `PNPM_CONFIG_*` variable or as a pnpm flag, in CI either: `dangerouslyAllowAllBuilds: true`, `strictDepBuilds: false`, `blockExoticSubdeps: false`, `trustLockfile: true`, `minimumReleaseAge: 0` and `minimumReleaseAgeStrict: false`. An install script is allowed one package at a time in `allowBuilds` (TSTOOL-006). **MUST**.
  - Why: Node trusts the code it is asked to run, so a malicious package can do everything the process can (CWE-1357). These six settings turn off checks: on install scripts nobody approved, on a dependency of a dependency that comes from a git or tarball URL, on the entries of the lockfile, and on the age of a version. With `minimumReleaseAgeStrict: false`, pnpm installs a version that is too new when no older one fits, also when `minimumReleaseAge` is set. The committed lockfile and the frozen install are NTOOL-010.
  - Check: the guard row `NSEC-021`. It does not read CI workflow files.
  - Source: pnpm, Mitigating supply chain attacks https://pnpm.io/supply-chain-security
  - From: new
- `NSEC-022` **`minimumReleaseAge` is written out in `pnpm-workspace.yaml`.** It is at least 1440 minutes, one day. Every entry of `minimumReleaseAgeExclude` names its version. An urgent fix goes there. **SHOULD**.
  - Why: the npm registry usually removes a compromised version within hours, so a delay of one day most likely keeps it out (CWE-1357). 1440 is also the default, but pnpm is strict only about a value that is set. With the default alone, pnpm 12 installed a version seven hours old and added it to the exclude list by itself.
  - Source: pnpm, minimumReleaseAge https://pnpm.io/settings/dependency-resolution#minimumreleaseage
  - From: new
- `NSEC-023` **CI fails on a known vulnerability in a production dependency.** A CI step runs at least `pnpm audit --prod --audit-level=high`. A stricter form is fine. An advisory with no fix gets an entry in `audit.ignore` of `pnpm-workspace.yaml`, with the reason in a comment beside it. **SHOULD**.
  - Why: a version that was safe when it was installed can get an advisory later, and nobody sees it until something asks (CWE-1357). The command exits with 1 when a high or critical advisory is left that `audit.ignore` does not list.
  - Check: the CI step itself.
  - Source: pnpm audit https://pnpm.io/cli/audit
  - From: new

## What is NOT a violation

- An in-process `inspector.Session`, for example to take a CPU profile: it opens no port (NSEC-004).
- A `process.on('SIGUSR1', ...)` listener instead of the flag: a process that handles the signal itself does not open the inspector (NSEC-005).
- `httpValidation: 'relaxed'`: Node still refuses a request with both `Content-Length` and `Transfer-Encoding` (NSEC-007).
- `===` on a value that is not secret, such as a status, a record id or a public key id (NSEC-008).
- `createHash` for a checksum, an `ETag` or the stored digest of a random token of at least 128 bits, or of a short code that expires and allows only a few attempts (NSEC-009).
- A process-wide setting through its documented API, made once, while the process starts, such as `EventEmitter.defaultMaxListeners` or `setGlobalDispatcher` of undici (NSEC-011).
- An instrumentation package that patches modules through its own hook, or a test that stubs a global and restores it (NSEC-011).
- The output of `z.record` that is iterated with `Object.entries`, or read after `Object.hasOwn` (NSEC-012).
- A typed table read or written with a key that a schema has narrowed to a fixed set, as in TSDESIGN-010 (NSEC-012, NSEC-013).
- A lookup by id alone for a record that nobody owns, such as a product in a public catalog (NSEC-017).
- An obvious fake secret in a test or in a development compose file, when it opens nothing outside the machine (NSEC-019).
