# NestJS Kanon: index

The rule files of `nestjs-kanon`, the id scheme, the format every rule entry follows, the names rules may cite and the id map.

## Source

The pack's rules are written for a NestJS app on top of `node-kanon`. Each rule has its own id and names its origin in a `From:` line: the `node-kanon` id it is the Nest form of, or `new`. The rule files hold scope and headings until the rule issues fill them.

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

## Id map

One section per file. The rows come from the rule issues.

### `nestjs-modules.md`

| id | title | From |
|---|---|---|

### `nestjs-handlers.md`

| id | title | From |
|---|---|---|

### `nestjs-http.md`

| id | title | From |
|---|---|---|

### `nestjs-persistence.md`

| id | title | From |
|---|---|---|

### `nestjs-testing.md`

| id | title | From |
|---|---|---|

### `nestjs-tooling.md`

| id | title | From |
|---|---|---|
