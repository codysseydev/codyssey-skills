# Node Kanon: index

The rule files of `node-kanon`, the id scheme, the format every rule entry follows, the names rules may cite and the id map.

## Source

The pack's rules are written for a Node.js backend that is not tied to one framework. Each rule has its own id and names its origin in a `From:` line: the `laravel-kanon` rule it is the Node form of, or `new`. The rule files hold scope and headings until the rule issues fill them.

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
| `src/modules/<module>/index.ts` | the public API of a module: the facades, and in a Nest app the module class |
| `src/modules/<module>/contracts.ts` | the second public file of a module: the event classes, error classes, enums, types and any other class that another module names while its files load (in a decorator argument, in `extends` or in top-level code) |
| `src/main.ts` | the entry point that builds the app and starts it |
| `src/config/` | the typed configuration read from the environment |

## Id map

One section per file. The rows come from the rule issues.

### `node-architecture.md`

| id | title | From |
|---|---|---|

### `node-isolation.md`

| id | title | From |
|---|---|---|

### `node-http.md`

| id | title | From |
|---|---|---|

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
| `NPERS-008` | Every query of a transaction runs on that transaction's connection, and is awaited inside it | new |
| `NPERS-009` | A transaction holds only database work of its own module | MD-042 |
| `NPERS-010` | The schema changes only through committed migration files | new |
| `NPERS-011` | An applied migration is never edited; the fix is a new migration | new |
| `NPERS-012` | A schema change works with the code that is already running | PERS-012 |
| `NPERS-013` | A migration file changes the tables of one module | PERS-004 |

### `node-reliability.md`

| id | title | From |
|---|---|---|

### `node-security.md`

| id | title | From |
|---|---|---|

### `node-testing.md`

| id | title | From |
|---|---|---|

### `node-tooling.md`

| id | title | From |
|---|---|---|
