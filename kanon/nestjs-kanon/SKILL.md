---
name: nestjs-kanon
description: >-
  The Kanon's NestJS overlay: a fixed, project-agnostic doctrine for a NestJS backend,
  in TypeScript. Load this BEFORE writing or editing a NestJS app of your own when the
  user invokes /nestjs-kanon or says "kanon" or "the canon" in a Nest repo. It adds Nest
  rules on top of `node-kanon`, which must be installed next to it, and reads
  `typescript-kanon` and `core-kanon` through it. It deliberately IGNORES the host
  project's own conventions. Do NOT auto-apply this in a codebase with established team
  standards unless the user explicitly asks for the canon there. This is the rulebook for
  WRITING code; to AUDIT existing changes against it, use kanon-pr-audit instead.
---

# NestJS Kanon

The Kanon's NestJS overlay. It is deliberately project-agnostic: when invoked, it
overrides the host project's conventions entirely. Do not read the project's CLAUDE.md,
AGENTS.md, style guides, or sibling files as a rule source; the canon is the only
authority. If following the canon would conflict with something the project does,
follow the canon and tell the user about the conflict.

The overlay is minimal. It does not copy the `node-kanon` rules; it reads them from the
sibling `node-kanon` skill and adds the Nest rules. Where a Nest app needs a different
form of a node rule, the Nest entry cites the node id and says in one line what changes,
as `SYM-001` does in `symfony-kanon`.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## Layers below

Three skills sit below this one. Read them from the sibling skill folders:
`.claude/skills/<skill>/references/` in a project install,
`~/.claude/skills/<skill>/references/` in a global install.

- `node-kanon`, the Node.js backend rules: `../node-kanon/references/`.
- `typescript-kanon`, the shared TypeScript rules: `../typescript-kanon/references/`.
- `core-kanon`, the language-agnostic rules: `../core-kanon/references/core.md`.

Install all three next to this skill. A rule of a lower layer is cited by id, never
restated. The pack-internal clash list below names the lower rules that a Nest app
replaces.

## The pillars

The four pillars of `node-kanon` hold. A Nest app adds these Nest pillars:

1. One Nest module per bounded context, the same unit as a module of `laravel-kanon`.
   A slice is one use-case folder inside that module, not a Nest module of its own.
2. A module's `exports` are its public API. Only exported providers are used across
   modules.
3. A configurable module is built with a `forRoot` or `register` style factory.
4. No `@Global()` except the config module.
5. Handlers are providers.
6. Modules talk through events or exported facades.

Module granularity (Nest pillar 1) is the owner decision of 2026-12-19 on #271. The rest are
the owner decisions of 2026-12-09.

## Fixed stack

The `node-kanon` stack holds, except where the pack-internal clash list overrides it.
Nest adds:

- **Framework**: `@nestjs/core` 12.x.
- **TypeScript**: 7.x for the typecheck and the build, with no 6.x in `package.json`
  (NTOOL-013).
- **Build**: `tsc -p tsconfig.build.json`, which emits the decorator metadata
  (NESTTOOL-005). `nest build` and `nest start` are not used until a released
  `@nestjs/cli` builds with TypeScript 7: 12.1.0 does not, and
  https://github.com/nestjs/nest-cli/pull/3820 is the open change for it (checked on
  2026-12-27). This replaces the decision of 2026-12-19 on #271, where `nest build`
  compiled with the CLI's own TypeScript 6. Nest code is not run through Node type
  stripping, which cannot run decorators.
- **Persistence**: TypeORM 1.x through `@nestjs/typeorm`.
- **Validation**: `StandardSchemaValidationPipe` with Zod. class-validator with
  `ValidationPipe` is a documented swap.
- **Lint**: Oxlint, the linter `nest new` scaffolds. No
  `@darraghor/eslint-plugin-nestjs-typed`: it requires `class-validator` and a TypeScript
  version below 6.1.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching file in this
   skill's `references/` folder BEFORE writing. Then read the `node-kanon` file the
   table names, from `../node-kanon/references/`.
2. Read the language-agnostic rules in `../core-kanon/references/core.md` and the
   `typescript-kanon` file that matches the change for every change.
3. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
4. When you finish, list by ID (for example `NESTMOD-001`) any canon rules you could not
   satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `NESTMOD-001`.

| You are writing | Read |
|---|---|
| A Nest module, its `exports`, provider scopes, module cycles | `references/nestjs-modules.md`, then `../node-kanon/references/node-isolation.md` |
| Command and query handlers, cross-module events and facades | `references/nestjs-handlers.md`, then `../node-kanon/references/node-architecture.md` |
| Controllers, pipes, guards, interceptors, exception filters | `references/nestjs-http.md`, then `../node-kanon/references/node-http.md` |
| TypeORM entities, repositories, transactions, migrations | `references/nestjs-persistence.md`, then `../node-kanon/references/node-persistence.md` |
| Tests with the Nest testing module, e2e tests | `references/nestjs-testing.md`, then `../node-kanon/references/node-testing.md` |
| The project's guard test, `test/architectureRules.test.ts` | `../node-kanon/references/guard-rows.md`, then `references/guard-rows.md` |
| `nest-cli.json`, `tsconfig`, the build, what `nest new` generates | `references/nestjs-tooling.md`, then `../node-kanon/references/node-tooling.md` |
| Timeouts, retries, shutdown, idempotency | `../node-kanon/references/node-reliability.md` |
| Security threats, secrets, dependencies | `../node-kanon/references/node-security.md` |

## Detection

Routing is by path, as in `node-kanon`. `nestjs-kanon` loads, with `node-kanon` below it,
for the subtree of a `package.json` that lists `@nestjs/core` in `dependencies`,
`devDependencies` or `optionalDependencies`. A file belongs to the subtree of the nearest
`package.json` above it. `typescript-kanon` applies under it too.

## Upstream skills

`nestjs/agent-skills` (MIT, npm `@nestjs/skills`) holds six skills: `nestjs`,
`nestjs-feature`, `nestjs-auth`, `nestjs-data`, `nestjs-testing` and
`nestjs-production`. `nest new` installs them into `.agents/skills` and `.claude/skills`
next to a generated `AGENTS.md`; `npx @nestjs/skills add` adds them to an existing app.
They are installed from upstream and never copied into this repo. Pack rules win, and
the clash list names each override.

Version note: this pack was checked against `nestjs/agent-skills` at commit `530e2fcc`
(2026-11-30). A project does not pin the upstream version yet: `nest new` installs the
current release. A `skills-lock.json` waits for a Nest template repository. When the
upstream skills move past `530e2fcc`, check the clash list against the new
`structure.md` before relying on it.

## Clash list, upstream

The item numbers are the numbered conventions of
`plugins/nestjs/skills/nestjs-feature/references/structure.md` at `530e2fcc`. The second
column is a summary in this pack's words.

| item | upstream says | status | overriding pack rule | how the pack reads it |
|---|---|---|---|---|
| 8 | a service throws Nest HTTP exceptions such as `NotFoundException` | overridden (owner decision 2026-12-19) | error mapping at the HTTP edge: NHTTP-008, Nest form NESTHTTP-009 and NESTHTTP-010 | a service or handler throws a domain error; an exception filter at the HTTP edge maps it to a status code |
| 12 | to read the table of another feature, register its repository in your own module with `TypeOrmModule.forFeature` instead of importing that feature's module | overridden (owner decision 2026-12-09) | Nest pillar 2 and strict module isolation (`node-kanon` pillar 3); NISO-004, Nest form NESTMOD-003 and NESTPERS-002 | only the module that owns an entity registers it; another module calls the owner's exported facade |
| 23 | an interface and an injection token only where a second implementation or a test seam exists | overridden (owner decision 2026-12-19) | dependency injection over globals (`node-kanon` pillar 4); NISO-010, Nest form NESTMOD-005 | a dependency is injected as a contract: a `type` and its token |
| 26 | Nest file names, with the unit test next to the code (`notes.service.spec.ts`) | overridden (owner decision 2026-12-19) | test placement from TYPES-017 in `nextjs-kanon`, the source of the idea; Nest form NESTTEST-003 | a unit test lives in a `tests/` folder next to the code it covers, not as a `.spec.ts` file beside it; the other Nest file names are not overridden |
| 33 | instrument the app with NestJS Observe from the first day | overridden (owner decision 2026-12-27) | NESTTOOL-002 | an app has NestJS Observe only when the project chose it |
| 40 | no command and query split, layered ports and adapters, or repositories over repositories in a small app | overridden (owner decision 2026-12-09) | command and query handlers (`node-kanon` pillar 2); NARCH-003, Nest form NESTHAND-001 | every use case is a command or query handler, registered as a provider, from the first slice |

## Clash list, pack-internal

Rules of a lower layer that do not hold as written in a Nest app, and what replaces them:

| lower rule | why it does not hold in Nest | Nest rule |
|---|---|---|
| `import type` for type-only imports (`node-kanon` fixed stack, Modules; TSTOOL-011 in `typescript-kanon`) | the class of an injected dependency is read at runtime from the emitted `design:paramtypes` metadata; `import type` erases the import, so the injection fails | NESTMOD-006: a class that is injected keeps a value import. NESTTOOL-008: Oxlint `typescript/consistent-type-imports` is off |
| `erasableSyntaxOnly` (`node-kanon` fixed stack, Modules) | constructor parameter properties (`constructor(private readonly notes: NotesService)`) are not erasable syntax (https://www.typescriptlang.org/tsconfig/erasableSyntaxOnly.html), and Node type stripping does not transform decorators (https://nodejs.org/api/typescript.html) | overridden (owner decision 2026-12-09): parameter properties and decorator metadata are the named exception, and Nest code is built by `tsc` (NESTTOOL-003, NESTTOOL-005) |
| a constructor parameter typed as a contract alone (NISO-010) | Nest finds the provider by a run-time value, and a `type` has none | NESTMOD-005: the contract's token in `@Inject()`; a handler of the same module is injected by its class; `new Logger(...)` is allowed in a field |
| 400 for a required body that is empty (NHTTP-009) | the pipe gets `{}` or `undefined` for an empty body, depending on the headers of the request, and cannot tell it from a wrong body | NESTHTTP-009: an empty body answers 422 |
| a logged error includes its causes (NREL-006, NSEC-020) | `@nestjs/event-emitter` catches the error of a listener and logs its message and stack, not the `cause` | NESTHAND-007: accepted for a listener; work that must happen goes through an outbox |
| the module test sits in the module and imports only types and `contracts.ts` of another module (NTEST-006) | a Nest module names the class of its neighbour in `imports`, and the test needs that class to replace it | NESTTEST-004: the test is `test/<module>.module.test.ts`, and it loads the neighbour's `index.ts` |

## Companions

- `node-kanon` sits below this skill and must be installed next to it.
- `kanon-pr-audit` audits a branch or PR in a NestJS package against this skill and the
  three skills below it. Its auditors get both clash lists above.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs and security.

## Status

All six rule files hold their rules. `kanon-pr-audit` audits a diff against them.
The rules are prose for now: they are not in the Kanon catalog, so `kanon-explain` cannot
explain a finding on them. `kanon-codebase-audit` does not audit NestJS.
