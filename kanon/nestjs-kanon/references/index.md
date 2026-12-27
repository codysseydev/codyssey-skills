# NestJS Kanon: index

The rule files of `nestjs-kanon`, the id scheme, the format every rule entry follows, the names rules may cite and the id map.

## Source

The pack's rules are written for a NestJS app on top of `node-kanon`. Each rule has its own id and names its origin in a `From:` line: the `node-kanon` id it is the Nest form of, or `new`.

The examples import with `.js`, as the files that `nest new` and `nest generate` write do (NTOOL-005).

## Layers

`nestjs-kanon` is layer 4. It sits above `node-kanon` (layer 3), `typescript-kanon` (layer 2) and `core-kanon` (layer 1).

A rule of a lower layer is cited by its id and never restated here. Where a lower rule needs a Nest form, the entry that cites it adds one line saying what the rule means in a Nest app, as `SYM-001` does in `symfony-kanon`.

## Files and id prefixes

Ids are `<PREFIX>-<NNN>`, numbered from 001 in prose order within each file. The prefixes match `^[A-Z]+$` and collide with no prefix of the Kanon catalog (`kanon/catalog/families.json`), `nextjs-kanon`, `typescript-kanon` (`TS`, `TSTEST`, `TSDESIGN`, `TSTOOL`) or `node-kanon`.

| file | family | prefix | holds |
|---|---|---|---|
| `nestjs-modules.md` | `nestjs-modules` | `NESTMOD` | modules, exports, DI scopes, cycles |
| `nestjs-handlers.md` | `nestjs-handlers` | `NESTHAND` | handlers as providers, cross-module events and facades |
| `nestjs-http.md` | `nestjs-http` | `NESTHTTP` | pipes, guards, interceptors, filters |
| `nestjs-persistence.md` | `nestjs-persistence` | `NESTPERS` | TypeORM 1.x overlay |
| `nestjs-testing.md` | `nestjs-testing` | `NESTTEST` | testing module with Vitest, e2e |
| `nestjs-tooling.md` | `nestjs-tooling` | `NESTTOOL` | `nest new` defaults against the canon |

Three prefixes end with an existing prefix: `NESTHTTP` and `HTTP`, `NESTPERS` and `PERS`, `NESTTEST` and `TEST`. A match on an id prefix therefore includes the hyphen, for example `NESTTEST-`, never `NESTTEST` alone. The names were confirmed by the owner on 2026-12-19.

Order within a file is prose order. A rule cites another rule by its id. An id that is reserved and never used stays reserved and is never reused for another rule.

## Entry format

```
  - `NESTMOD-001` **<title>** <rule text> **MUST**.
    - Why: <reason, with a neutral example>
    - Check: <the lint rule, `tsc` option or guard-test row> (only where one exists)
    - Source: <title> <public URL>
    - From: <node-kanon id, for example NISO-001> | new
```

- The id is in a code span, the shape `kanon/kanon-pr-audit/scripts/findings.mjs` reads.
- The keyword ends the rule text: **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** or **MAY**.
- Sub-bullets come in the order `Why`, `Check`, `Source`, `From`. `Check` and `Source` appear only where the rule has one.
- `From:` is on every entry. It is a `node-kanon` id or `new`.
- A rule names no HTTP server beyond what the Nest platform adapter gives. It speaks of the HTTP edge.
- The example above is indented inside its fence. `findings.mjs` `parseRules` reads every `*.md` file in a rules folder, this one included, without tracking fences, and registers any line that starts with a dash and a code-span id as a rule. No line of this file or of a stub may start that way.

## Source policy

A source that is live on https://codyssey.dev/ when the rule is written cites its URL. A public documentation page cites its URL. A draft or a scheduled item that is not live yet is not cited. The public NestJS documentation, https://docs.nestjs.com/, is a source.

No text is copied from `nestjs/agent-skills` or from `Kadajett/agent-nestjs-skills` (no LICENSE). An idea taken from either is written in the rule's own words and named in the PR.

## Names rules may cite

The names in the index of `node-kanon` hold. A Nest app adds:

| name | what it is |
|---|---|
| `src/modules/<module>/<module>.module.ts` | the Nest module of a bounded context; its `exports` are the module's public API |
| `src/modules/<module>/<slice>/` | one use case of the module: its handler, its controller route and their tests |
| `src/app.module.ts` | the root module, which imports the modules and the config module |
| `src/config/` | the config module, the only `@Global()` module |
| `src/persistence/` | the database module and the data source that the TypeORM CLI reads |
| `src/shared/events/` | the event publisher contract, its adapter and `EventsModule` |
| `src/shared/http/` | the global pipe, the exception filter and the param decorators |

## Id map

One section per file. The rows come from the rule issues.

### `nestjs-modules.md`

| id | title | From |
|---|---|---|
| `NESTMOD-001` | One Nest module per bounded context | NISO-001 |
| `NESTMOD-002` | `exports` lists the facades of the module and nothing else | NISO-007 |
| `NESTMOD-003` | Another module's data comes from its facade or its events | NISO-004 |
| `NESTMOD-004` | `AppModule` composes the app and owns no feature | NISO-011 |
| `NESTMOD-005` | A dependency is a constructor parameter, and a contract is injected by its token | NISO-010 |
| `NESTMOD-006` | An injected class is imported as a value | new |
| `NESTMOD-007` | A module that needs options takes them through a factory | NISO-014 |
| `NESTMOD-008` | Only the config module is `@Global()` | new |
| `NESTMOD-009` | Every provider is a singleton | NISO-013 |
| `NESTMOD-010` | No `forwardRef()` | NISO-005 |
| `NESTMOD-011` | No barrel file inside a module | NISO-002 |

### `nestjs-handlers.md`

| id | title | From |
|---|---|---|
| `NESTHAND-001` | Every use case is a handler, and every handler is a provider of its module | NARCH-003 |
| `NESTHAND-002` | A controller has one route and calls one handler | NARCH-006 |
| `NESTHAND-003` | The controller injects its handler, not a command bus | NARCH-007 |
| `NESTHAND-004` | Events are published through the contract in `src/shared/`, and `@nestjs/event-emitter` stands behind it | NARCH-010 |
| `NESTHAND-005` | A listener is a provider in the slice that reacts, and it calls one handler | NARCH-006 |
| `NESTHAND-006` | A listener reads everything it needs from the event | NARCH-005 |
| `NESTHAND-007` | A failing listener is logged and does not fail the publisher | NARCH-010 |
| `NESTHAND-008` | A facade is a provider that calls the handlers of its module | NISO-008 |

### `nestjs-http.md`

| id | title | From |
|---|---|---|
| `NESTHTTP-001` | A route method returns its result and leaves the response object alone | new |
| `NESTHTTP-002` | A global pipe, guard, interceptor or filter is an `APP_*` provider in `src/app.module.ts` | new |
| `NESTHTTP-003` | Every input decorator carries a schema | NHTTP-003 |
| `NESTHTTP-004` | One global `StandardSchemaValidationPipe` parses the input | NHTTP-009 |
| `NESTHTTP-005` | class-validator is the one permitted swap for Zod | NHTTP-003 |
| `NESTHTTP-006` | A guard decides whether the caller may use the route, and nothing else | NARCH-006 |
| `NESTHTTP-007` | An interceptor logs, measures or wraps the response | NHTTP-007 |
| `NESTHTTP-008` | No business rule in a guard, a pipe, an interceptor, middleware or a decorator | NARCH-006 |
| `NESTHTTP-009` | One global exception filter answers every error | NHTTP-008 |
| `NESTHTTP-010` | Handlers and domain code throw domain errors, not Nest exceptions | NHTTP-008 |

### `nestjs-persistence.md`

| id | title | From |
|---|---|---|
| `NESTPERS-001` | TypeORM 1.x is connected once, in `src/persistence/database.module.ts` | NPERS-001 |
| `NESTPERS-002` | A module registers its own entities, in its own module file | NISO-004 |
| `NESTPERS-003` | A column names its database type, and a relation property is typed `Relation<>` | new |
| `NESTPERS-004` | The repository class implements the contract and keeps TypeORM behind it | NPERS-002 |
| `NESTPERS-005` | A `where` value that can be missing is handled before the query | new |
| `NESTPERS-006` | The unit of work wraps `DataSource.transaction()` | NPERS-007 |
| `NESTPERS-007` | Migrations run through the TypeORM CLI on the built app, as a step of their own | NPERS-010 |

### `nestjs-testing.md`

| id | title | From |
|---|---|---|
| `NESTTEST-001` | Vitest compiles the decorators itself | NTEST-001 |
| `NESTTEST-002` | A test of a class builds it with `new` | NTEST-005 |
| `NESTTEST-003` | Unit tests are `*.test.ts` files in a `tests/` folder next to the code | NARCH-001 |
| `NESTTEST-004` | Each module has a test that starts it with its neighbours replaced | NTEST-006 |
| `NESTTEST-005` | A provider is replaced by its token, with a fake that has a type | NTEST-002 |
| `NESTTEST-006` | An endpoint test starts `AppModule` and sends requests with Supertest | NTEST-007 |
| `NESTTEST-007` | No Jest | NTEST-001 |

### `nestjs-tooling.md`

| id | title | From |
|---|---|---|
| `NESTTOOL-001` | A new app is brought to the canon before its first feature | NTOOL-001 |
| `NESTTOOL-002` | No `@nestjs/observe` unless the project chose it | new |
| `NESTTOOL-003` | `tsconfig.json` turns on decorators and their metadata, and leaves `erasableSyntaxOnly` out | NTOOL-002 |
| `NESTTOOL-004` | `strictPropertyInitialization` stays on | new |
| `NESTTOOL-005` | `tsc` 7 builds the app, not `nest build` | NTOOL-004 |
| `NESTTOOL-006` | Every build starts from an empty `dist/`, and `incremental` is off | new |
| `NESTTOOL-007` | `src/main.ts` stops with exit code 0 on SIGTERM, and the start test runs the built file | NTOOL-011 |
| `NESTTOOL-008` | `typescript/consistent-type-imports` is off in a Nest project | new |
| `NESTTOOL-009` | `.oxlintrc.json` also lists the Nest bans | NTOOL-006 |
| `NESTTOOL-010` | No `@darraghor/eslint-plugin-nestjs-typed` | NTOOL-006 |
