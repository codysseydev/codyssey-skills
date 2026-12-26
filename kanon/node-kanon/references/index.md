# Node Kanon: index

The rule files of `node-kanon`, the id scheme, the format every rule entry follows, the names rules may cite and the id map.

## Source

The pack's rules are written for a Node.js backend that is not tied to one framework. Each rule has its own id and names its origin in a `From:` line: the `laravel-kanon` rule it is the Node form of, or `new`. Every rule file holds its rules, and `guard-rows.md` holds the guard-test rows that check them.

## Layers

`node-kanon` is layer 3. It sits above `core-kanon` (layer 1) and `typescript-kanon` (layer 2) and below `nestjs-kanon`.

A rule of a lower layer is cited by its id and never restated here. Where a lower rule needs a Node form, the entry that cites it adds one line saying what the rule means in a Node.js backend, as `SYM-001` does in `symfony-kanon`.

## Files and id prefixes

Ids are `<PREFIX>-<NNN>`, numbered from 001 in prose order within each file. The prefixes match `^[A-Z]+$` and collide with no prefix of the Kanon catalog (`kanon/catalog/families.json`), `nextjs-kanon` or `typescript-kanon` (`TS`, `TSTEST`, `TSDESIGN`, `TSTOOL`).

| file | family | prefix | holds |
|---|---|---|---|
| `node-architecture.md` | `node-architecture` | `NARCH` | slices, handlers, orchestration |
| `node-isolation.md` | `node-isolation` | `NISO` | module isolation, dependency injection |
| `node-http.md` | `node-http` | `NHTTP` | the HTTP edge, validation, DTOs, error mapping |
| `node-persistence.md` | `node-persistence` | `NPERS` | repository boundary, transactions, migrations |
| `node-reliability.md` | `node-reliability` | `NREL` | event loop, timeouts, retries, shutdown, idempotency |
| `node-security.md` | `node-security` | `NSEC` | Node security guide rules by CWE id |
| `node-testing.md` | `node-testing` | `NTEST` | Vitest, test doubles, test boundaries |
| `node-tooling.md` | `node-tooling` | `NTOOL` | TS config, ESM, lint, format, pnpm, CI, pins |

Six prefixes end with an existing prefix: `NARCH` and `ARCH`, `NISO` and `ISO`, `NHTTP` and `HTTP`, `NPERS` and `PERS`, `NREL` and `REL`, `NTEST` and `TEST`. A match on an id prefix therefore includes the hyphen, for example `NREL-`, never `NREL` alone.

Order within a file is prose order. A rule cites another rule by its id. An id that is reserved and never used stays reserved and is never reused for another rule.

## Entry format

```
  - `NARCH-001` **<title>** <rule text> **MUST**.
    - Why: <reason, with a neutral example>
    - Check: <the lint rule, `tsc` option or guard-test row> (only where one exists)
    - Source: <title> <public URL>
    - From: <laravel-kanon id, for example ARCH-001> | new
```

- The id is in a code span, the shape `kanon/kanon-pr-audit/scripts/findings.mjs` reads.
- The keyword ends the rule text: **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** or **MAY**.
- Sub-bullets come in the order `Why`, `Check`, `Source`, `From`. `Check` and `Source` appear only where the rule has one.
- `From:` is on every entry. It is a `laravel-kanon` id or `new`.
- A rule names no HTTP server. It speaks of the HTTP edge.
- The example above is indented inside its fence. `findings.mjs` `parseRules` reads every `*.md` file in a rules folder, this one included, without tracking fences, and registers any line that starts with a dash and a code-span id as a rule. No line of this file or of a stub may start that way.

## Source policy

A source that is live on https://codyssey.dev/ when the rule is written cites its URL. A public documentation page cites its URL. A draft or a scheduled item that is not live yet is not cited.

No text is copied from `goldbergyoni/nodebestpractices` (CC-BY-SA-4.0) or from `Kadajett/agent-nestjs-skills` (no LICENSE). An idea taken from either is written in the rule's own words and named in the PR.

The Node.js Security Best Practices guide, https://nodejs.org/en/learn/getting-started/security-best-practices, is a source for `node-security.md`.

## Names rules may cite

The file and folder names of a Node.js backend that follows this pack:

| name | what it is |
|---|---|
| `src/modules/<module>/` | a module folder |
| `src/modules/<module>/<slice>/` | one vertical slice of a module, one use case |
| `<slice>.command.ts`, `<slice>.query.ts`, `<slice>.handler.ts`, `<slice>.schema.ts`, `tests/` | the files of a slice: its command or query, its handler, its input schema and its tests |
| `<slice>.http.ts`, `<slice>.consumer.ts`, `<slice>.cli.ts`, `<slice>.listener.ts` | the entry files of a slice: HTTP, a queue, the command line and an event |
| `<event>.event.ts` | a domain event class, in the slice that raises it, or in the concept folder when the domain code creates it or two slices raise it |
| `src/modules/<module>/<concept>/` | code that several slices of a module share, named for the domain concept |
| `src/modules/<module>/index.ts` | the public API of a module: the facades, and in a Nest app the module class |
| `src/modules/<module>/<module>.facade.ts` | a facade of a module, `<name>.facade.ts` when the module has more than one |
| `src/modules/<module>/contracts.ts` | the second public file of a module: the event classes, error classes, value sets (`as const` objects), types and any other class that another module names while its files load (in a decorator argument, in `extends` or in top-level code) |
| `src/app.ts` | the composition root: `buildApp(config)` builds the app and returns it. In a Nest app this is `src/app.module.ts` |
| `src/main.ts` | the start file of the HTTP server: it reads the config, calls `buildApp`, starts the server and closes the app on a stop signal. A second process has its own, for example `src/worker.ts` or `src/cli.ts`, which closes the app when its work is done |
| `src/config/` | the typed configuration read from the environment |
| `src/shared/` | infrastructure that every module may import, such as the event publisher contract, a logger and a clock |
| `src/modules/<module>/persistence/` | the repositories, entities and table definitions of a module (NPERS-001). A slice may have its own `persistence/` folder for what only it uses |
| `src/persistence/` | the database connection, a generated client and what no single module owns (NPERS-001) |

## Id map

One section per file. The rows come from the rule issues.

### `node-architecture.md`

| id | title | From |
|---|---|---|
| `NARCH-001` | One use case, one folder | ARCH-005 |
| `NARCH-002` | Folders are named for the business, not for a file type or a layer | ARCH-006 |
| `NARCH-003` | A handler has one public method, `handle` | ORCH-019 |
| `NARCH-004` | A command changes state, a query only reads | new |
| `NARCH-005` | A command or query is plain typed data, the acting user included | ORCH-021 |
| `NARCH-006` | An entry point turns input into a command or query and calls one handler | ORCH-047 |
| `NARCH-007` | The entry point calls its handler directly, not through a bus | new |
| `NARCH-008` | A handler coordinates and holds no business rule | ORCH-001 |
| `NARCH-009` | A domain event is a past-tense fact that carries ids and plain values | MD-022 |
| `NARCH-010` | The handler publishes the event, after the change is committed | ORCH-026 |
| `NARCH-011` | `src/shared/` holds infrastructure and imports no module | ISO-004 |
| `NARCH-012` | In a codebase being migrated, a new capability is a slice in `src/modules/` | PHP-072 |

### `node-isolation.md`

| id | title | From |
|---|---|---|
| `NISO-001` | A module is one business capability | ARCH-001 |
| `NISO-002` | Another module is imported only through its `index.ts` or `contracts.ts` | ISO-001 |
| `NISO-003` | Ask through a facade, tell through an event | ISO-002 |
| `NISO-004` | Each module owns its tables | ISO-006 |
| `NISO-005` | No import cycle in `src/` at run time | new |
| `NISO-006` | The guard test enforces the boundary and lists every exception | PHP-073 |
| `NISO-007` | `index.ts` exports the module's facades and nothing else | new |
| `NISO-008` | A facade speaks in plain data | ORCH-020 |
| `NISO-009` | `contracts.ts` exports the classes and types that other modules name | new |
| `NISO-010` | Dependencies come through the constructor, typed as contracts | ORCH-009 |
| `NISO-011` | `src/app.ts` wires the app by hand | new |
| `NISO-012` | No service location | PHP-001 |
| `NISO-013` | No shared instance and no mutable state at module level | PHP-002 |
| `NISO-014` | `process.env` is read only in `src/config/` | PERS-007 |
| `NISO-015` | A type-only import or re-export from another file is written `import type` or `export type` (draft) | new |

### `node-http.md`

| id | title | From |
|---|---|---|
| `NHTTP-001` | The actor comes from the authenticated principal, never from request input | AUTH-001 |
| `NHTTP-002` | A breaking change to a published endpoint gets a new version | new |
| `NHTTP-003` | Every request input is parsed once at the HTTP edge, with a schema | ORCH-025 |
| `NHTTP-004` | Decoded data from outside is `unknown` until a schema has parsed it | INT-004 |
| `NHTTP-005` | A list endpoint has a default and a maximum page size | HTTP-036 |
| `NHTTP-006` | Input, output and persistence shapes are separate types | ORCH-020 |
| `NHTTP-007` | One mapper per resource names every response field | HTTP-030 |
| `NHTTP-008` | Domain errors carry no HTTP, and one function maps them to a status | MD-032 |
| `NHTTP-009` | Every error response has the same body | HTTP-021 |
| `NHTTP-010` | An unexpected error is logged once at the HTTP edge and answers a generic 500 | new |

### `node-persistence.md`

| id | title | From |
|---|---|---|
| `NPERS-001` | Handlers and domain code reach the database through a repository contract | new |
| `NPERS-002` | A repository returns domain objects or plain read types, never what the ORM returned | new |
| `NPERS-003` | No query runs once per item of a list | MD-010 |
| `NPERS-004` | The database filters, sorts, limits and counts | PERF-001 |
| `NPERS-005` | A list query has a limit and a unique order | new |
| `NPERS-006` | A read query names the columns it uses | PERF-005 |
| `NPERS-007` | A command that runs more than one write statement runs them in one transaction, opened by its handler | MD-036 |
| `NPERS-008` | Every query of a transaction runs on that transaction's connection, awaited one at a time | new |
| `NPERS-009` | A transaction holds only database work of its own module | MD-042 |
| `NPERS-010` | The schema changes only through committed migration files | new |
| `NPERS-011` | A merged migration keeps its statements; the fix is a new migration | new |
| `NPERS-012` | A schema change works with the code that is already running | PERS-012 |
| `NPERS-013` | A migration file changes the tables of one module | PERS-004 |

### `node-reliability.md`

| id | title | From |
|---|---|---|
| `NREL-001` | No synchronous Node call once the server runs | new |
| `NREL-002` | Input is capped before synchronous work reads it | new |
| `NREL-003` | CPU-heavy work leaves the event loop | `ORCH-029` |
| `NREL-004` | No regular expression that can backtrack without limit on outside input | new |
| `NREL-005` | Every promise is awaited, returned or handled | new |
| `NREL-006` | A rejection is not swallowed | `PHP-056` |
| `NREL-007` | The process ends on an uncaught exception or an unhandled rejection | new |
| `NREL-008` | Every outbound call has a time limit from config | `INT-007` |
| `NREL-009` | Retries are capped and spaced | `INT-007` |
| `NREL-010` | Only a safe call is retried, and only after a failure that can pass | `ORCH-046` |
| `NREL-011` | SIGTERM drains the process before a hard deadline | new |
| `NREL-012` | Work that can arrive twice carries an idempotency key | `HTTP-028` |
| `NREL-013` | A batch has a fixed number of items in flight | new |
| `NREL-014` | One bad row does not stop a batch | `REL-001` |

### `node-security.md`

| id | title | From |
|---|---|---|
| `NSEC-001` | The HTTP edge caps the size of a request body. | new |
| `NSEC-002` | The time limits of the HTTP server stay on. | new |
| `NSEC-003` | A raw socket the code owns has an `error` listener. | new |
| `NSEC-004` | The inspector port is never open in production, and elsewhere it listens on loopback only. | new |
| `NSEC-005` | The production process ignores SIGUSR1. | new |
| `NSEC-006` | A published package and an image hold nothing secret. | new |
| `NSEC-007` | The insecure HTTP parser is not used. | new |
| `NSEC-008` | A secret from a request is compared in constant time. | new |
| `NSEC-009` | A password is stored with a slow, salted hash. | new |
| `NSEC-010` | Memory from `Buffer.allocUnsafe` is overwritten before anything reads it. | new |
| `NSEC-011` | Built-in prototypes, globals and `node:` modules are not changed. | new |
| `NSEC-012` | An unchecked key from input is never assigned to a plain object. | new |
| `NSEC-013` | An own key is tested with `Object.hasOwn`. | new |
| `NSEC-014` | The production process starts with `__proto__` disabled. | new |
| `NSEC-015` | Input never chooses the file that is loaded or run. | new |
| `NSEC-016` | Input is never part of an SQL or shell string. | new |
| `NSEC-017` | An owned record is looked up by its id and its owner together. | AUTH-002 |
| `NSEC-018` | The production process may run with Node's permission model. | new |
| `NSEC-019` | A secret has no literal and no fallback in the code. | INT-011 |
| `NSEC-020` | A secret is never logged. | new |
| `NSEC-021` | The supply-chain defaults of pnpm stay on. | new |
| `NSEC-022` | `minimumReleaseAge` is written out in `pnpm-workspace.yaml`. | new |
| `NSEC-023` | CI fails on a known vulnerability in a production dependency. | new |

### `node-testing.md`

| id | title | From |
|---|---|---|
| `NTEST-001` | Tests run on Vitest | TEST-001 |
| `NTEST-002` | An interface the project owns gets a fake, not a mock | new |
| `NTEST-003` | A fake passes the same tests as the real adapter | new |
| `NTEST-004` | A test sets the time and the random values, and never calls a third party | TEST-018 |
| `NTEST-005` | A handler is tested through its command or query | TEST-010 |
| `NTEST-006` | A module's tests run without the other modules | ISO-018 |
| `NTEST-007` | Each HTTP endpoint is tested over HTTP | TEST-008 |
| `NTEST-008` | A protected endpoint has a test for each caller it refuses | TEST-014 |
| `NTEST-009` | A repository is tested on the production database engine | new |
| `NTEST-010` | Database tests start from a known state and share no database while they run in parallel | TEST-004 |
| `NTEST-011` | A behaviour change ships with tests for its failure paths too | TEST-007 |

### `node-tooling.md`

| id | title | From |
|---|---|---|
| `NTOOL-001` | `tsconfig.json` matches how Node loads the code | new |
| `NTOOL-002` | Only syntax that Node can erase | new |
| `NTOOL-003` | The package is an ES module | new |
| `NTOOL-004` | Node runs the source | new |
| `NTOOL-005` | A relative import names the file that exists, extension included | new |
| `NTOOL-006` | `.oxlintrc.json` turns on every Oxlint rule the canon names | new |
| `NTOOL-007` | Type-aware linting is on wherever Oxlint runs | new |
| `NTOOL-008` | Prettier formats every file, and CI checks it | new |
| `NTOOL-009` | `packageManager` names one exact pnpm version | new |
| `NTOOL-010` | CI installs from the committed lockfile | new |
| `NTOOL-011` | One test starts the app with Node | new |
| `NTOOL-012` | Node is pinned to 26, and pnpm stops on another major | new |
| `NTOOL-013` | TypeScript is 7.x, with no 6.x beside it | new |
