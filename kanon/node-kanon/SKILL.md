---
name: node-kanon
description: >-
  The Kanon for Node.js: a fixed, project-agnostic doctrine for the backend of a
  product, in TypeScript. Load this BEFORE writing or editing TypeScript in a Node.js
  backend of your own when the user invokes /node-kanon or says "kanon" or "the canon"
  in a Node repo. It prescribes vertical slices, command and query handlers, strict
  module isolation and dependency injection, on a fixed stack, as MUST and SHOULD
  requirements that deliberately IGNORE the host project's own conventions. Do NOT
  auto-apply this in a codebase with established team standards unless the user
  explicitly asks for the canon there. For a NestJS app, load `nestjs-kanon` too (planned,
  #271). The audit for it is planned (#289). This is the rulebook for WRITING code.
---

# Node Kanon

A fixed doctrine for building the backend of a product for the long term, in TypeScript
on Node.js. It is deliberately project-agnostic: when invoked, it overrides the host
project's conventions entirely. Do not read the project's CLAUDE.md, style guides, or
sibling files as a rule source; the canon is the only authority. If following the canon
would conflict with something the project does, follow the canon and tell the user about
the conflict.

The pack has layers. `core-kanon` holds the rules that hold in any language,
`typescript-kanon` holds the rules that hold in any TypeScript codebase, and this skill
adds the Node.js backend rules on top. It does not restate a rule of a lower layer; it
cites the id.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## The pillars

1. Features ship as vertical slices: one folder per use case, holding the command or
   query, handler, HTTP entry, schema and tests together.
2. Use cases are command and query handlers.
3. Modules are strict. Nothing crosses a module boundary except a module's public API,
   its contracts and its events.
4. Dependencies are injected. Dependency injection over globals and service location.

These are the Node form of pillars 2, 3 and 4 of `laravel-kanon`. Laravel has eight; its
pillar 1, orchestrator and executor, is not carried over.

## Fixed stack

The rules assume this stack, as the Laravel Kanon assumes PHPUnit. The Node dates below
were read from `nodejs/Release` `schedule.json` on 2026-12-18.

- **Runtime**: Node 26 Active LTS. Active LTS runs from 2026-10-28 to 2027-10-20, and
  maintenance runs to end of life on 2029-04-30. `engines.node` and `.nvmrc` pin the
  major.
- **TypeScript**: 7, with `tsc` 7 as the typecheck. No 6.x pin. No ESLint and no
  typescript-eslint: typescript-eslint 8.76.0 supports `>=4.8.4 <6.1.0`, and
  typescript-eslint#10940 for TypeScript 7 is open.
- **Modules**: ESM only. `"type": "module"`, `module` and `moduleResolution` set to
  `nodenext`, and `import type` for type-only imports. `erasableSyntaxOnly` is required;
  `nestjs-kanon` overrides it.
- **Tools**: pnpm, Vitest (`node:test` is not used), Oxlint with type-aware rules through
  tsgolint, Vitest guard rows for what Oxlint cannot express, and Prettier.
- **Module boundaries**: Vitest guard rows, the mechanism of `nextjs-kanon` STRUCT-014
  and DATA-042 (`kanon/nextjs-kanon/references/index.md` lines 235-236), built by #272.
  No dependency-cruiser.
- **Persistence**: ORM-neutral rules with a repository boundary. TypeORM 1.0 is named in
  `nestjs-kanon` only.
- **Validation**: Standard Schema rules, with Zod as the named implementation.
  class-validator is only a documented swap in `nestjs-kanon`, since Nest 12 ships
  `StandardSchemaValidationPipe`.
- **HTTP server**: none named. The rules speak of the HTTP edge.

`verbatimModuleSyntax` and the other `tsconfig` flags are not set in this section. They
are NTOOL rules (#282), and the `typescript-kanon` map row for TYPES-016 says #269
confirms the flags.

## Layers below

Two skills sit below this one. Read them from the sibling skill folders:
`.claude/skills/<skill>/references/` in a project install,
`~/.claude/skills/<skill>/references/` in a global install.

- `core-kanon`, the language-agnostic rules: `../core-kanon/references/core.md`.
- `typescript-kanon`, the shared TypeScript rules: `../typescript-kanon/references/`.

Install both next to this skill. A rule of a lower layer is cited by id, never restated.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching files in this
   skill's `references/` folder (next to this SKILL.md) BEFORE writing. Read
   `node-architecture.md` for any new file or feature folder. Read the language-agnostic
   rules in `../core-kanon/references/core.md` (the sibling `core-kanon` skill) for every
   change.
2. Read the `typescript-kanon` file that matches the change, from
   `../typescript-kanon/references/`.
3. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
4. When you finish, list by ID (for example `NARCH-001`) any canon rules you could not
   satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `NARCH-001`.

| You are writing | Read |
|---|---|
| Any change in any language | `../core-kanon/references/core.md` |
| Module layout, vertical slices, command and query handlers, dependency injection | `references/node-architecture.md` |
| Module boundaries, a module's public API, imports between modules | `references/node-isolation.md` |
| The HTTP edge, input validation at the edge, error mapping, versioning | `references/node-http.md` |
| The repository boundary, transactions, migrations | `references/node-persistence.md` |
| Timeouts, retries, idempotency, graceful shutdown, logging | `references/node-reliability.md` |
| The Node.js Security Best Practices threats by CWE id, secrets, dependencies | `references/node-security.md` |
| Vitest tests, test layout, fakes, guard-test rows | `references/node-testing.md` |
| `tsconfig`, pnpm, Oxlint, Prettier, the Node version pin | `references/node-tooling.md` |
| Types, type assertions, a `switch` over a union | `../typescript-kanon/references/ts-types.md` |
| TypeScript tests, mocks, test state | `../typescript-kanon/references/ts-tests.md` |
| Functions that hold rules, mappers, error handling, a function's parameters | `../typescript-kanon/references/ts-design.md` |
| `package.json`, CI workflows, lint config, scripts | `../typescript-kanon/references/ts-tooling.md` |

## Detection

Routing is by path, one pack per `package.json` subtree. A file belongs to the subtree of
the nearest `package.json` above it.

- `next` loads `nextjs-kanon`.
- `@nestjs/core` loads `nestjs-kanon`, with `node-kanon` below it.
- Any other `package.json` loads `node-kanon`.
- `typescript-kanon` applies under all three.

A package counts when its name is a key of `dependencies`, `devDependencies` or
`optionalDependencies`. `peerDependencies` alone does not count, as in `nextjs-kanon`.

One `package.json` that lists both `next` and `@nestjs/core`: stop and ask the user which
pack to load, as `kanon-pr-audit` does for `composer.json` plus `next`.

The audits read only the root `package.json` today (`kanon-pr-audit/SKILL.md` line 56,
`kanon-codebase-audit/SKILL.md` line 43). Path routing is built by #289.

## Upstream skills

`mcollina/skills` (MIT) is an optional upstream. A project installs its `node` skill from
its own repository. Nothing is copied here, and pack rules win. The `node` skill prefers
type stripping and avoids parameter properties and enums, which matches
`erasableSyntaxOnly` and clashes only with `nestjs-kanon`.

The Node.js Security Best Practices guide
(https://nodejs.org/en/learn/getting-started/security-best-practices) is a source for
`references/node-security.md`. It is a guide, not a skill.

## Companions

- `nestjs-kanon` (planned, #271) sits above this skill and overrides what a NestJS app
  needs, such as `erasableSyntaxOnly`.
- `node-kanon-audit` (planned, #289) will audit code against this skill, with path
  routing.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs and security.

## Status

The eight reference files hold their scope and section headings. The rule entries come
from #275 to #282; until then the files have none. `node-kanon` is audited by the planned
audit (#289).
