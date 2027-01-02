---
name: nuxt-kanon
description: >-
  The Kanon's Nuxt overlay. Load this BEFORE writing or editing a Nuxt 4 app (the
  `app/` and `server/` folders, `shared/`, `nuxt.config.ts`) in a project of your own
  when the user invokes /nuxt-kanon, says "nuxt kanon", or asks for the canon in a Nuxt
  project. It adds Nuxt rules on top of `vue-kanon`, which it reads from. It reads
  `typescript-kanon` and `core-kanon` too; all three must be installed next to it. Do
  NOT auto-apply this in a codebase with established team standards unless the user
  explicitly asks for the canon there. The audit is `kanon-pr-audit`, which audits a Nuxt app with the core
  and TypeScript rules until a family holds an active rule. This is the rulebook for WRITING code.
---

# Nuxt Kanon

The Kanon's Nuxt overlay. It is deliberately project-agnostic: when invoked, it overrides
the host project's conventions entirely. Do not read the project's CLAUDE.md, style
guides, or sibling files as a rule source; the canon is the only authority. If following
the canon would conflict with something the project does, follow the canon and tell the
user about the conflict.

The overlay is minimal. It does not copy the rules of the lower layers; it reads them from
the sibling skills `vue-kanon`, `typescript-kanon` and `core-kanon` and adds the
Nuxt-specific ones. `references/index.md` holds the id scheme, the entry format, the id
map and the clash lists.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## Target line

- **Nuxt 4 on Nitro 2**, with the Nitro 2 names such as `defineEventHandler` (owner
  decision 2026-12-18). Nitro is the server engine inside Nuxt: it runs the `server/`
  folder. Nuxt 4.7.1 depends on `nitropack ^2.14.0` through `@nuxt/nitro-server` (npm
  registry, read 2026-12-27).
- Nuxt 5 and Nitro 3 are not covered. They are a later line with rule changes of their
  own. The Nuxt roadmap estimates Nuxt 5 for the fourth quarter of 2026, and Nuxt 4 gets
  support for six months after that release
  (https://nuxt.com/docs/4.x/community/roadmap, read 2026-12-27).
- Nuxt 3, which reached end of life on 2026-07-31, and Nuxt 2 are not covered.
- **Node 26** (owner decision 2026-12-18). The `engines.node` range of Nuxt 4.7.1 is
  `^22.22.3 || ^24.15.0 || >=26.0.0`. The Nuxt installation page says `22.x` or newer. A
  rule that states a Node floor cites the range.
- Every other version comes from the fixed stack in `../vue-kanon/SKILL.md`.

## Layers below

Three skills sit below this one. Read them from the sibling skill folders:
`.claude/skills/<skill>/references/` in a project install,
`~/.claude/skills/<skill>/references/` in a global install.

- `vue-kanon`, the Vue 3 rules: `../vue-kanon/references/`.
- `typescript-kanon`, the shared TypeScript rules: `../typescript-kanon/references/`.
- `core-kanon`, the language-agnostic rules: `../core-kanon/references/core.md`.

Install all three next to this skill. A Nuxt rule cites a lower rule by its id and never
restates it.

## Overrides

The `vue-kanon` rules that read differently in a Nuxt app. `vue-kanon` is written for plain
Vue, where a file imports `ref` from `vue`; in Nuxt the framework functions are
auto-imported. Where a row exists, the Nuxt rule in the last column decides. The rule
issues (#387, #395 to #398) add a row for each `vue-kanon` rule that they change. The rules in
the table are `candidate`, so they do not show in the rule files yet. The mechanism is
proposed, not yet confirmed by the owner. The `VTOOL-008` row is confirmed (owner decision
2027-01-02).

| `vue-kanon` id | What changes in a Nuxt app | Nuxt rule |
|---|---|---|
| `VSFC-004` | A layout file is named in kebab-case, not in PascalCase: `app/layouts/admin-side.vue`. A page file is exempt in `VSFC-004` itself, and `NUXT-009` names it. | `NUXT-010` |
| `VSFC-005` | The file name alone has the two words, because the folder is not part of the name: `components/base/BaseButton.vue`, not `components/base/Button.vue`. This demand on the file name is a SHOULD, where `VSFC-005` is a MUST. | `NUXT-008` |
| `VSFC-009` | The file name carries the prefix of the parent also inside a folder, because the folder does not add it: `components/todo/TodoListItem.vue`, not `components/todo/list/Item.vue`. | `NUXT-008` |
| `VROUTE-018` | A `watch` with `immediate: true` does not load data: its `$fetch` runs on the server and again in the browser. `useFetch` or `useAsyncData` loads it, and its address and key read the param through a getter. The other forms of `VROUTE-018` stay. | `NUXTDATA-001`, `NUXTDATA-002`, `NUXTDATA-011` |
| `VROUTE-021` | The component, or a composable that it calls, loads the data with `useFetch` or `useAsyncData`, and not with a request of its own. With a plain `await` the old page stays until the data is there, so no guard in `router.beforeResolve` loads it. The component shows the error, or the page throws it. The loading state shows only where one can occur. | `NUXTDATA-001`, `NUXTDATA-002`, `NUXTDATA-011`, `NUXTDATA-019`, `NUXTDATA-020` |
| `VTOOL-008` | A component may call three functions that load data: `useFetch`, `useAsyncData` and `callOnce`. The request in the handler of such a call belongs to it, and the handler of `useAsyncData` only loads and returns. Nothing else of `VTOOL-008` changes: every other request, calculations and other async work stay in `.ts` files. | `NUXTDATA-001`, `NUXTDATA-003` |
| `VDESIGN-001` | A composable may call the app's own routes with `$fetch` itself, with no service between, because Nuxt types the answer. | `NUXTDATA-006` |

## Layout the rules may name

The Nuxt 4 default (https://nuxt.com/docs/4.x/directory-structure, read 2026-12-27). The
list is proposed, not yet confirmed by the owner.

| Place | Holds |
|---|---|
| `app/` | the Vue app: `pages/`, `components/`, `composables/`, `layouts/`, `middleware/`, `plugins/`, `utils/`, `assets/` and `app.vue` |
| `server/` | the code Nitro runs: `api/`, `routes/`, `middleware/`, `plugins/`, `utils/` and `tasks/` |
| `shared/` | code that the app and the server both use |
| `nuxt.config.ts` | the Nuxt config |

Where `vue-kanon` names a folder under `src/`, a Nuxt app has it under `app/`.

A frontend-only app with no `server/` folder is allowed (owner decision 2026-12-18). The
server rules apply only where the folder exists.

## Decisions the families rest on

Owner decisions of 2026-12-18:

- The rules for the `server/` folder live here. `node-kanon` keeps the standalone Node
  services.
- Framework APIs such as `ref`, `computed` and `useFetch` are auto-imported. Project code
  is imported explicitly.
- `useFetch` and `useAsyncData` load the initial data of a page. `$fetch` is for events
  such as a click or a form submit. `$fetch` alone in setup is never used for initial data.
- Components use the Composition API with `<script setup lang="ts">` only, as in
  `vue-kanon`.

Owner decision of 2027-01-02:

- To load data, a component may call `useFetch`, `useAsyncData` and `callOnce`, and nothing
  else. The request in the handler of such a call belongs to it. Other logic stays in `.ts`
  files. This narrows Vue pack decision 10 of 2026-12-18.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching files BEFORE
   writing: this skill's file, then the `vue-kanon` and `typescript-kanon` files for the
   same change. Read `../core-kanon/references/core.md` for every change.
2. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
3. When you finish, list by ID (for example `NUXTDATA-001`) any canon rules you could not
   satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `NUXTDATA-001`.

| You are writing | Read |
|---|---|
| Any change in any language | `../core-kanon/references/core.md` |
| The project layout, `nuxt.config.ts`, a module, a layer, a plugin, route middleware, an import | `references/nuxt-structure.md` |
| `useFetch`, `useAsyncData`, `$fetch`, `useState`, a cache key | `references/nuxt-data.md` |
| A route, middleware, repository, Nitro plugin or util in `server/`, code in `shared/`, input validation, runtime config | `references/nuxt-server.md` |
| The Nuxt CLI, generated types, the typecheck, `@nuxt/test-utils`, build and deploy settings | `references/nuxt-tooling.md` |
| Fonts, a `NuxtLink` in a list, images, head tags, JSON-LD, a server handler that changes data | `references/nuxt-page.md` |
| The project's guard test, `test/architectureRules.test.ts` | `../vue-kanon/references/guard-rows.md`, then `references/guard-rows.md` |
| A component, a composable, a store, the template, a component test | the matching file in `../vue-kanon/references/`, from the table in `../vue-kanon/SKILL.md` |
| Types, TypeScript tests, functions that hold rules, `package.json`, CI | the matching file in `../typescript-kanon/references/`, from the same table |

## Detection

The Detection table in `../vue-kanon/SKILL.md` decides which pack a `package.json` loads.
It is not copied here, so it has one owner. Row 3 loads this skill together with
`vue-kanon`: `nuxt` is a key of `dependencies`, `devDependencies` or
`optionalDependencies`. The exceptions for modules, layers, older versions and `catalog:`
values are listed there.

## Companions

- `vue-kanon`, `typescript-kanon` and `core-kanon` sit below this skill and must be
  installed next to it.
- `kanon-pr-audit` is the audit that checks code against the Kanon. See Status for what it
  does with a Nuxt app today.
- No upstream skill is named or installed (owner decision 2026-12-18). The statements in
  upstream material that a rule could contradict are in `references/index.md`.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs and security.

## Status

- The five rule files are generated from the catalog and show no rule yet. #395, #396, #397,
  #398 and #387 added the `nuxt-structure`, `nuxt-data`, `nuxt-server`, `nuxt-tooling` and
  `nuxt-page` entries as `candidate`. A rule shows in its file once its entry is `active`.
- `vue-kanon` holds no rules yet either (#388 to #394). A Nuxt app gets the rules of
  `typescript-kanon` and `core-kanon` today.
- `kanon-pr-audit` plans a Nuxt run (#399). It reads the rule files of this skill and
  audits a family once it holds an active rule; until then it reports its rules as not covered.
- The Detection section of `node-kanon` does not name `nuxt` yet and sends a Nuxt app to
  `node-kanon`. #382 changes it. Until then, use the table in `../vue-kanon/SKILL.md`.
- Not decided by the owner yet: which handler functions `server/` uses. `NUXTSRV-005` is
  written as a `candidate` with the recommended option, and the owner reviews it later. It
  says that the handler functions are the auto-imported ones of h3, the HTTP library under
  Nitro 2, and that server code imports nothing from `nuxt/server`, except in a library
  callback that hands over an event of `nuxt/server`. A mix of the two fails at runtime: a
  `nuxt/server` helper such as `readValidatedBody` in an auto-imported handler answers 500
  with the code `NUXT_E8012`. The Nuxt docs advise the explicit import from `nuxt/server`
  (https://nuxt.com/docs/4.x/guide/going-further/server-imports, read 2026-12-27). Under the
  rule, that move belongs with the rules for Nuxt 5.
