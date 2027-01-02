# Nuxt Kanon: index

The rule files of `nuxt-kanon`, the id scheme, the format every rule entry follows, the names rules may cite, the id map and the clash lists.

## Source

The pack's rules are written for Nuxt 4 on Nitro 2. The rules live in the catalog, `kanon/catalog/<family>.json`, one file per family. `node kanon/scripts/catalog.mjs generate` writes the five rule files below from it, so they are never edited by hand. This index is not generated.

The rule issues (#387 and #395 to #398) add the entries to the catalog. A rule shows in its rule file once its entry is `active`; until then the file holds scope and headings only, plus any notes of the catalog file, such as the "What is NOT a violation" list of `nuxt-page.md`. The `paths` globs and the section headings in the five catalog files are proposed; the owner has not decided on them.

The globs start at the repo root. They do not match a Nuxt app in a subfolder such as `apps/web/`. Only the globs of `nuxt-page.md` and `nuxt-structure.md` also match an app that keeps its pages in the project root instead of `app/`; for `nuxt-structure.md` that is how a file outside `app/` reaches `NUXT-001`. The globs of `nuxt-structure.md`, `nuxt-data.md`, `nuxt-server.md` and `nuxt-page.md` also match a layer in `layers/`; those of `nuxt-tooling.md` do not.

## Layers

`nuxt-kanon` is layer 4. It sits above `core-kanon` (layer 1), `typescript-kanon` (layer 2) and `vue-kanon` (layer 3). There is no layer above it.

A rule of a lower layer is cited by its id and never restated here. A `vue-kanon` rule that reads differently in a Nuxt app gets a row in the Overrides table of `SKILL.md`.

`node-kanon` is not a layer of this pack. It holds the rules for standalone Node services, and the rules for `server/` do not cite its ids.

## Files, families and prefixes

| file | family | prefix | holds |
|---|---|---|---|
| `nuxt-structure.md` | `nuxt-structure` | `NUXT` | project layout, `nuxt.config.ts`, modules, layers, plugins, middleware, auto-import rules |
| `nuxt-data.md` | `nuxt-data` | `NUXTDATA` | `useFetch`, `useAsyncData`, `$fetch`, `useState`, payload and cache keys |
| `nuxt-server.md` | `nuxt-server` | `NUXTSRV` | Nitro routes in `server/`, validation, runtime config, repositories, imports, the boundary with `app/` and `shared/`, server middleware, Nitro plugins, cached functions |
| `nuxt-tooling.md` | `nuxt-tooling` | `NUXTTOOL` | Nuxt CLI, generated types and tsconfig, test utils, build and deploy settings |
| `nuxt-page.md` | `nuxt-page` | `NUXTPAGE` | fonts, link prefetch, images, head tags, structured data, the caller check of a server handler |

`guard-rows.md` is not a rule file. It holds the guard-test row for `process.env` in `server/`, and it is written by hand.

`NUXT` is a strict prefix of `NUXTDATA`, `NUXTSRV`, `NUXTTOOL` and `NUXTPAGE`. Ids stay unique because the letters of an id end at the hyphen.

The names, families and prefixes are owner decisions of 2026-12-18.

## Id scheme

Ids are `<PREFIX>-<NNN>`, numbered from 001 in prose order within each file. A prefix matches `^[A-Z]+$`. An id is never reused, also when its rule is dropped. A rule cites another rule by its id. Match on the whole id, from its first letter to the hyphen.

## Entry format

The generator prints an entry in this shape. The catalog field behind each line is in parentheses:

```
  - `NUXTDATA-001` **<title>** <rule text> **MUST**.
    - Condition: <the stack setting the rule assumes>   (catalog field `condition`)
    - Why: <reason, with a neutral example>             (`why`)
    - Check: <Oxlint rule, tsconfig option, guard-test row>  (`checks[].coverage`)
    - Source: <public URL>                              (`sources`)
    - From: <the nextjs-kanon id of a copied rule> or new  (`from`)
```

- The id is in a code span, the shape `RULE_LINE` in `kanon/kanon-pr-audit/scripts/findings.mjs` reads.
- An entry requires `id`, `family`, `scope`, `keyword`, `rule` and `status`. The first bold keyword in `rule` equals `keyword`.
- `scope` is `nuxt` for every entry of this pack.
- `status` follows `vue-kanon` (#380, open question 2): entries are written as `candidate`, and #399 flips them to `active`. The reason is that an `active` entry of a family that no framework lists fails `findings.test.mjs`. Only `active` entries are printed, so a `candidate` rule is in the catalog and in the id map below, and not in its rule file.
- `render_notes: true` in a family's catalog file prints the sub-bullets. A sub-bullet appears only where the entry has the field.
- The example above is indented inside its fence. `parseRules` in `findings.mjs` reads every `*.md` file in a rules folder, this one included, without tracking fences, and registers any line that starts with a dash or a number and a code-span id as a rule. No line of this file may start that way.

## Source policy

A rule cites a public documentation page (nuxt.com, v2.nitro.build, v1.h3.dev, vuejs.org, vitest.dev, oxc.rs, unhead.unjs.io, nodejs.org) or a page that is live on https://codyssey.dev/, by its URL. The text is paraphrased and never copied. The `main` branch of `nuxt/nuxt` holds the docs of Nuxt 5. A rule cites the pages under `https://nuxt.com/docs/4.x/` or a `v4` tag.

## Names rules may cite

The places in the table "Layout the rules may name" of `SKILL.md`. That list is proposed; the owner has not decided on it.

## Id map

One section per file. Each rule issue fills only its own table.

### `nuxt-structure.md`

| id | title | From |
|---|---|---|
| `NUXT-001` | Each kind of code has one folder. | new |
| `NUXT-002` | The source folder and the folder names keep their defaults. | new |
| `NUXT-003` | Framework functions are used without an import. | new |
| `NUXT-004` | Project code is imported explicitly, by its path. | new |
| `NUXT-005` | Scanning for project code is off in the root config. | new |
| `NUXT-006` | A project component is imported in the file that uses it. | new |
| `NUXT-007` | Component folders are not registered, and an unknown component is a type error. | new |
| `NUXT-008` | A component file carries the full component name. | new |
| `NUXT-009` | The pages folder holds only pages. | new |
| `NUXT-010` | Middleware, plugin and layout folders hold only what Nuxt registers. | new |
| `NUXT-011` | A page is thin. | new |
| `NUXT-012` | A page and a layout have one root element. | new |
| `NUXT-013` | Route middleware does not call useRoute. | new |
| `NUXT-014` | Route middleware returns its redirect or its stop. | new |
| `NUXT-015` | A layer is a folder in layers with its own nuxt.config.ts. | new |
| `NUXT-016` | Code outside a layer reaches it through its alias. | new |
| `NUXT-017` | Code in a layer does not use the app aliases or import from the app. | new |
| `NUXT-018` | Paths in the config of a layer are absolute. | new |
| `NUXT-019` | A local module is a file that Nuxt finds by itself. | new |
| `NUXT-020` | nuxt.config.ts only declares. | new |
| `NUXT-021` | The config sets a compatibility date. | new |
| `NUXT-022` | Generated folders are not edited or imported by path. | new |
| `NUXT-023` | A project setting lives in nuxt.config.ts, and the small config files are tracked. | new |
| `NUXT-024` | The root tsconfig.json is not pointed at source folders. | new |

Every entry of this table is `candidate`.

### `nuxt-data.md`

| id | title | From |
|---|---|---|
| `NUXTDATA-001` | Data of the first render comes from useFetch or useAsyncData. | new |
| `NUXTDATA-002` | No $fetch runs during setup outside a useAsyncData or callOnce handler. | new |
| `NUXTDATA-003` | The handler of useAsyncData loads and returns, and does nothing else. | new |
| `NUXTDATA-004` | A request for the visitor's own data carries the cookie during the server render. | new |
| `NUXTDATA-005` | Independent requests start together. | new |
| `NUXTDATA-006` | A request that an event handler sends itself uses $fetch. | new |
| `NUXTDATA-007` | Loaded data is replaced, not changed in place. | new |
| `NUXTDATA-008` | A visitor's value is not kept at module level in app code. | new |
| `NUXTDATA-009` | useState carries a value from the server render to the browser. | new |
| `NUXTDATA-010` | A useAsyncData call that runs for more than one input has an explicit key. | new |
| `NUXTDATA-011` | The key and the address follow the values in them. | new |
| `NUXTDATA-012` | One key has one handler and one set of options. | new |
| `NUXTDATA-013` | useState and useAsyncData hold only values that the payload can carry. | new |
| `NUXTDATA-014` | pick and transform hide nothing from the visitor. | new |
| `NUXTDATA-015` | Code of the server render touches no browser API. | new |
| `NUXTDATA-016` | The server and the browser render the same first output. | new |
| `NUXTDATA-017` | A date, time or number in the first render is formatted with a locale, and a date with a time zone, that the server and the browser share. | new |
| `NUXTDATA-018` | A preference that changes the first render is in a cookie. | new |
| `NUXTDATA-019` | Every load shows its error and its empty state, and its loading state where one can occur. | new |
| `NUXTDATA-020` | A page whose record could not be loaded answers with an error status. | new |

### `nuxt-server.md`

| id | title | From |
|---|---|---|
| `NUXTSRV-001` | A route file exports one event handler. | new |
| `NUXTSRV-002` | A handler validates its input, calls one function and returns. | new |
| `NUXTSRV-003` | The file name of a route holds its HTTP method. | new |
| `NUXTSRV-004` | API routes are in server/api, and server/routes is for addresses without the prefix. | new |
| `NUXTSRV-005` | No import from nuxt/server. | new |
| `NUXTSRV-006` | createError holds no internal detail. | new |
| `NUXTSRV-007` | An answer for some callers only is not cached as a response. | new |
| `NUXTSRV-008` | Input is read with the validated helpers. | new |
| `NUXTSRV-009` | The validator is a function, and bad input is refused. | new |
| `NUXTSRV-010` | No process.env in server and app code. | new |
| `NUXTSRV-011` | A private or environment-specific setting is a declared runtimeConfig key. | new |
| `NUXTSRV-012` | No private value from the environment is written into the build. | new |
| `NUXTSRV-013` | No secret in runtimeConfig.public or app.config. | new |
| `NUXTSRV-014` | Only a repository touches the database or a store. | new |
| `NUXTSRV-015` | Project code in server is imported with an import line. | new |
| `NUXTSRV-016` | A function receives its dependencies as arguments. | new |
| `NUXTSRV-017` | A value of one request is not kept at module level. | new |
| `NUXTSRV-018` | The app and the server do not import each other. | new |
| `NUXTSRV-019` | Shared code imports no Vue, Nuxt or Nitro code. | new |
| `NUXTSRV-020` | What both sides use is declared once in shared. | new |
| `NUXTSRV-021` | Server middleware holds only work that every request needs. | new |
| `NUXTSRV-022` | Server middleware returns no value. | new |
| `NUXTSRV-023` | A Nitro plugin registers hooks, opens a connection or starts a background service. | new |
| `NUXTSRV-024` | The key of a cached function holds every value that changes the result. | new |

### `nuxt-tooling.md`

| id | title | From |
|---|---|---|
| `NUXTTOOL-001` | The Nuxt CLI develops and builds the app. | new |
| `NUXTTOOL-002` | nuxt prepare runs after every install. | new |
| `NUXTTOOL-003` | Generated folders are in .gitignore. | new |
| `NUXTTOOL-004` | The root tsconfig.json only points to the generated configs. | new |
| `NUXTTOOL-005` | nuxt typecheck is the typecheck, and CI requires it. | new |
| `NUXTTOOL-006` | The app itself pins TypeScript 6 and vue-tsc. | new |
| `NUXTTOOL-007` | The strict compiler flags are set once, in nuxt.config.ts. | new |
| `NUXTTOOL-008` | Tests, scripts and config files are in the typecheck. | new |
| `NUXTTOOL-009` | Vitest has a unit project and a nuxt project, and the folder of a test decides. | new |
| `NUXTTOOL-010` | A test that needs Nuxt goes in test/nuxt, and every other test in test/unit. | new |
| `NUXTTOOL-011` | End-to-end tests use Playwright, in test/e2e. | new |
| `NUXTTOOL-012` | Oxlint and Oxfmt check a Nuxt app, without the ESLint module. | new |
| `NUXTTOOL-013` | The deploy preset is written in nuxt.config.ts. | new |
| `NUXTTOOL-014` | The folder that the build writes is what is deployed. | new |
| `NUXTTOOL-015` | Nuxt stays on the 4.x line. | new |
| `NUXTTOOL-016` | pnpm-workspace.yaml answers the install script of esbuild. | new |
| `NUXTTOOL-017` | CI runs the gates of a Nuxt app in one order. | new |

### `nuxt-page.md`

| id | title | From |
|---|---|---|
| `NUXTPAGE-001` | Fonts load only through the Nuxt Fonts module, and code uses them through a CSS variable. | `UI-043` |
| `NUXTPAGE-002` | A `NuxtLink` inside a `v-for` prefetches on interaction, not when it becomes visible. | `UI-049` |
| `NUXTPAGE-003` | Use `<NuxtImg>` or `<NuxtPicture>`, never `<img>`. | `UI-051` |
| `NUXTPAGE-004` | An image whose width follows the viewport sets `sizes`; content images take it from one shared constant. | `UI-052` |
| `NUXTPAGE-005` | Remote image hosts are an exact allowlist. | `UI-054` |
| `NUXTPAGE-006` | Every page sets its own head tags with `useSeoMeta` or `useHead`. | `UI-056` |
| `NUXTPAGE-007` | Build head tags with one composable per kind of page. | `UI-057` |
| `NUXTPAGE-008` | Private and per-visitor pages set `robots` to noindex | `UI-059` |
| `NUXTPAGE-009` | Emit JSON-LD through `useHead`, never as a `<script>` in a template. | `UI-069` |
| `NUXTPAGE-010` | A detail page whose content comes from the API also registers JSON-LD | `UI-070` |
| `NUXTPAGE-011` | A server handler that purges a cache or changes data checks its caller before it acts. | `ACCESS-012` |

## Clashes with the layers below

What a Nuxt app needs where a lower layer reads differently. A `settled` row names the Nuxt rules that settle it. In a `candidate` row the Nuxt rule is not written yet.

| # | lower layer | what it says | what a Nuxt app has | settled by | status |
|---|---|---|---|---|---|
| a | TS-001 and TS-013 in `typescript-kanon`, and row TYPES-016 of its extraction map | `tsconfig.json` sets `strict` and holds six extra strictness flags. The map leaves `verbatimModuleSyntax` to the stack skill. | Nuxt generates one `tsconfig` for each of `app/`, `server/`, `shared/` and the config files, and the root `tsconfig.json` only references them. All four turn on `strict`. The files for `app/`, `shared/` and the config files turn on `verbatimModuleSyntax`, `noImplicitOverride` and `noUncheckedIndexedAccess`, and leave out the other four flags. The file for `server/` turns on `noUncheckedIndexedAccess` only, because Nitro 2 writes it, so five of the six flags are missing there. TypeScript 6.0.3 applies `noUncheckedSideEffectImports` by default, so that flag holds in all four files without a line. The Nuxt docs say to set options in `nuxt.config.ts`, not in `tsconfig.json`. | `NUXTTOOL-004`, `NUXTTOOL-007` | settled |
| b | the `vue-kanon` examples that show `import { ref } from 'vue'` (no rule demands it yet) | a file imports what it uses from `vue` | framework APIs are auto-imported (owner decision 2026-12-18) | `NUXT-003`: `app/` uses them with no import, and types and files that Nuxt does not build keep theirs | settled |
| c | the fixed stack of `vue-kanon` | `vue-tsc` 3.4.x on TypeScript 6.0.3, in an isolated package | `nuxt typecheck` looks up `typescript` and `vue-tsc` from the folder of the Nuxt app. With the pins only in an isolated package it works through the packages that pnpm hoists, and it exits 1 with `hoist: false`. So the `package.json` of the Nuxt app pins `vue-tsc` and `typescript` 6.0.3 exactly, and `tsc` 7 is used only in `.ts`-only packages. | `NUXTTOOL-006` | settled |

Sources, read on 2026-12-27:

- Row a: `packages/kit/src/template.ts` in `nuxt/nuxt` at `v4.7.1`, https://nuxt.com/docs/4.x/directory-structure/tsconfig, and the files that `nuxt prepare` 4.7.1 generated on 2026-12-27 (again on 2027-01-02, for `strict`). A flag set in `typescript.tsConfig` reaches all four files, except `noUncheckedSideEffectImports`: it reaches the files for `app/` and `server/`, and a value for the other two goes in `sharedTsConfig` and `nodeTsConfig`. On TypeScript 6.0.3 no line is needed, because the flag is on by default: https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/, read on 2027-01-02, and runs of `nuxt typecheck` and `vue-tsc` without the flag on 2027-01-01.
- Row c: `packages/nuxt-cli/src/commands/typecheck.ts` in `nuxt/cli` at `v4.2.0`, and runs of `nuxt typecheck` in a Nuxt 4.7.1 app on 2026-12-27. The runs in a pnpm workspace, with and without `hoist: false`, are of 2027-01-01.

## Upstream statements a rule could contradict

Statements in upstream agent skills and in the official docs that a Nuxt or Vue rule could contradict. Nothing is installed from these sources (owner decision 2026-12-18). Every statement is paraphrased and cited, not copied. A row stays `candidate` until a rule exists; a rule that contradicts a row names it by its number and changes its status.

Rows C1 to C16 were read again at their pinned commits on 2026-12-27, and C17 to C24 were read on 2027-01-02. The `nuxt/nuxt` pages of C13 and C14 are pinned on the `main` branch, which holds the docs of Nuxt 5, and the page of C17 on the `4.x` branch; the docs at the tag `v4.7.1` say the same on all three points. The `nuxt/nuxt` pages of C18 to C20 and C22 to C24 are pinned at the commit `da381c4` of the tag `v4.7.1`.

| # | Item | Upstream says (paraphrase) | Source | Rule area | Status |
|---|---|---|---|---|---|
| C1 | default stack of a Vue best-practices skill | the Composition API with `<script setup lang="ts">` is the default, and the Options API skill loads only for a project that uses that API; its description claims every Vue task, which competes with this pack's own trigger | https://github.com/vuejs-ai/skills/blob/198f0cd/skills/vue-best-practices/SKILL.md | Composition API only | candidate |
| C2 | Options API skill | a whole skill on the Options API; installing the repository whole installs it | https://github.com/vuejs-ai/skills/blob/198f0cd/skills/vue-options-api-best-practices/SKILL.md | Options API out | candidate |
| C3 | API style in the Vue docs | both styles cover the common cases; for production, the Composition API with single-file components for a full application, and the Options API without build tools or for low-complexity use | https://github.com/vuejs/docs/blob/f66b582/src/guide/introduction.md ("Which to Choose?"), live at https://vuejs.org/guide/introduction.html | Composition API only | candidate |
| C4 | primitives and objects | always declare a primitive with `shallowRef`; use `reactive()` for one object whose properties change in place, `ref()` when the whole value is often replaced, and `shallowRef()` for a value that must not be proxied | https://github.com/vuejs-ai/skills/blob/198f0cd/skills/vue-best-practices/references/reactivity.md | `ref` over `reactive` | candidate |
| C5 | a community preference | prefer `shallowRef` over `ref` when deep reactivity is not needed | https://github.com/antfu/skills/blob/33347c7/skills/vue/SKILL.md ("Preferences") | `ref` over `reactive` | candidate |
| C6 | props destructure, for | use reactive props destructure on Vue 3.5 and later, and pass a destructured prop to `watch` through a getter | https://github.com/vuejs-ai/skills/blob/198f0cd/skills/vue-best-practices/references/component-data-flow.md | props destructure | candidate |
| C7 | props destructure, against | discourages reactive props destructure | https://github.com/antfu/skills/blob/33347c7/skills/vue/SKILL.md ("Preferences") | props destructure | candidate |
| C8 | `v-html` in a skill | never with untrusted or user-provided content; trusted or sanitized HTML is allowed | https://github.com/vuejs-ai/skills/blob/198f0cd/skills/vue-best-practices/references/sfc.md | `v-html` | candidate |
| C9 | Vue security guide on HTML | HTML from a user is never fully safe, except in a sandboxed iframe or in a part of the app that only its author sees; a team may weigh the risk for a feature that needs it | https://github.com/vuejs/docs/blob/f66b582/src/guide/best-practices/security.md, live at https://vuejs.org/guide/best-practices/security.html | `v-html` | candidate |
| C10 | Pinia store syntax | option stores and setup stores are both supported, and the reader picks the more comfortable one | https://github.com/vuejs/pinia/blob/fd007fb/packages/docs/core-concepts/index.md, live at https://pinia.vuejs.org/core-concepts/ | Pinia setup stores | candidate |
| C11 | where shared state lives | a small app without server rendering may use a singleton composable or a VueUse global-state helper; Pinia is for server rendering, Nuxt and larger apps | https://github.com/vuejs-ai/skills/blob/198f0cd/skills/vue-best-practices/references/state-management.md | Pinia for shared state | agrees for a Nuxt app: `VSTATE-001` puts state that unrelated components share in a Pinia store, `NUXTDATA-008` keeps a visitor's value out of module level, and `NUXTDATA-009` leaves `useState` for a value of the server render or a small value that one composable owns (candidate) |
| C12 | component test tooling | Vitest for unit tests and for components that render headlessly, Vue Test Utils as the low-level library, Testing Library as an alternative, a browser-based runner where styles or native events matter | https://github.com/vuejs/docs/blob/f66b582/src/guide/scaling-up/testing.md, live at https://vuejs.org/guide/scaling-up/testing.html | Vitest with Vue Test Utils | candidate |
| C13 | `$fetch` | right for requests that an event triggers; `useFetch` or `useAsyncData` for initial data; `$fetch` alone in setup can fetch twice. A rule that bans `$fetch` outright would contradict both sources | https://github.com/nuxt/nuxt/blob/d764c80/docs/1.getting-started/12.data-fetching.md, live at https://nuxt.com/docs/4.x/getting-started/data-fetching; https://github.com/antfu/skills/blob/33347c7/skills/nuxt/references/best-practices-data-fetching.md | `useFetch` against `$fetch` | agrees, `$fetch` is not banned: `NUXTDATA-001` asks for `useFetch` or `useAsyncData` for initial data, `NUXTDATA-002` rules out `$fetch` alone in setup, and `NUXTDATA-006` asks for `$fetch` in an event (candidate) |
| C14 | auto-imports | auto-import is the default, for framework functions and for the project's own composables, utils and components; an explicit import goes through `#imports`; `imports.autoImport: false` turns auto-import off, and `imports.scan: false` turns it off for the project's own composables and utils only | https://github.com/nuxt/nuxt/blob/d764c80/docs/3.guide/1.concepts/3.auto-imports.md, live at https://nuxt.com/docs/4.x/guide/concepts/auto-imports | explicit against auto imports | contradicted by `NUXT-004` and `NUXT-006` for project code, and by `NUXTSRV-015` in `server/`; `NUXT-003` agrees on framework functions (candidate) |
| C15 | composable imports | a composable imports another one directly when a root `composables/index.ts` barrel exists; auto-import is fine in a flat layout | https://github.com/vinayakkulkarni/vue-nuxt-best-practices/blob/4e202e8/skills/nuxt-best-practices/rules/imports-direct-composable-imports.md | explicit against auto imports | contradicted in part by `NUXT-004`: no auto-import in a flat layout either; the direct import agrees (candidate) |
| C16 | install bundle | installing one of the two skill repositories whole also installs skills that touch Kanon areas without matching them; the overlay would need an include list | https://github.com/vuejs-ai/skills/tree/198f0cd, https://github.com/antfu/skills/tree/33347c7 | all areas | candidate |
| C17 | handler functions in `server/` | import the handler function and its helpers from `nuxt/server` explicitly, because the auto-imported functions of the same names are the ones of h3 and behave differently in places | https://github.com/nuxt/nuxt/blob/6c1be3d/docs/3.guide/6.going-further/5.server-imports.md, live at https://nuxt.com/docs/4.x/guide/going-further/server-imports | auto-imported h3 functions | contradicted by `NUXTSRV-005` |
| C18 | a Pinia store filled through `callOnce` | a page calls a store action through `callOnce`; the action loads data with `$fetch` and keeps the answer in the store | https://github.com/nuxt/nuxt/blob/da381c4/docs/1.getting-started/13.state-management.md ("Usage with Pinia"), live at https://nuxt.com/docs/4.x/getting-started/state-management; https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/3.utils/call-once.md, live at https://nuxt.com/docs/4.x/api/utils/call-once | server data in a store | contradicted by `VDESIGN-001`, which `NUXTDATA-001` and `NUXTDATA-003` cite: a store holds no server data; `callOnce` itself is fine (candidate) |
| C19 | a 404 for empty data | a detail page throws a 404 when `data` is empty; the example does not read `error` and sets no `fatal` | https://github.com/nuxt/nuxt/blob/da381c4/docs/1.getting-started/14.error-handling.md, live at https://nuxt.com/docs/4.x/getting-started/error-handling; https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/3.utils/create-error.md, live at https://nuxt.com/docs/4.x/api/utils/create-error | status of a page whose load failed | contradicted by `NUXTDATA-020`: the page checks `error` first and passes its status on, and it sets `fatal: true` (candidate) |
| C20 | a fixed key with `watch` | a list that depends on a page number is loaded under the fixed key `posts` and loaded again through `watch: [page]`; the same page also shows a key that follows its value | https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/2.composables/use-async-data.md ("Watch Parameters"), live at https://nuxt.com/docs/4.x/api/composables/use-async-data | cache keys | contradicted by `NUXTDATA-011`: the key holds every value that changes the result; the key that follows its value agrees (candidate) |
| C21 | `data-allow-mismatch` | the attribute may silence the warning for a mismatch that cannot be avoided; the example is a date in the local format | https://github.com/vuejs/docs/blob/da187f0/src/guide/scaling-up/ssr.md ("Suppressing Hydration Mismatches"), live at https://vuejs.org/guide/scaling-up/ssr.html; https://github.com/vuejs/docs/blob/da187f0/src/api/ssr.md, live at https://vuejs.org/api/ssr.html | hydration | contradicted by `NUXTDATA-016`, which does not accept it as a fix, and by `NUXTDATA-017` for a date (candidate) |
| C22 | an address or a key as a plain string | pages of the docs load data for a path parameter with a plain string as the address or the key: `useFetch` with a template string of `route.params.slug`, `useLazyFetch` with the same kind of address and a template string as its `key`, and `useAsyncData` with `route.params.slug` itself as the key; the upgrade guide names the last form as the fix for data that is shared between prerendered pages | https://github.com/nuxt/nuxt/blob/da381c4/docs/1.getting-started/14.error-handling.md (line 169), live at https://nuxt.com/docs/4.x/getting-started/error-handling; https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/2.composables/use-route.md (line 28), live at https://nuxt.com/docs/4.x/api/composables/use-route; https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/3.utils/create-error.md (line 31), live at https://nuxt.com/docs/4.x/api/utils/create-error; https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/2.composables/use-nuxt-data.md (lines 58 and 59), live at https://nuxt.com/docs/4.x/api/composables/use-nuxt-data; https://github.com/nuxt/nuxt/blob/da381c4/docs/1.getting-started/20.upgrade.md (line 875, "Shared Prerender Data"), live at https://nuxt.com/docs/4.x/getting-started/upgrade | cache keys | contradicted by `NUXTDATA-011`: the address and the key are a getter or a ref; a string works only while Nuxt creates the page anew for each path parameter (candidate) |
| C23 | `useState` for shared state | `useState` is the way to share state across components: any component that calls `useState('counter')` gets the same value, a composable such as `useColor` wraps one key for the whole app, and a tip shows `useState('x')` with no function for a start value; the page names Pinia as one of the options too | https://github.com/nuxt/nuxt/blob/da381c4/docs/1.getting-started/13.state-management.md ("Best Practices" tip, line 28; "Basic Usage", line 36; "Initializing State", line 68; "Shared State", line 204; "Using Third-Party Libraries", line 228), live at https://nuxt.com/docs/4.x/getting-started/state-management | shared state | contradicted in part by `NUXTDATA-009`: state that unrelated components share and change is in a Pinia store, a key stands in one composable, and a call has a function for the start value; a small value with a start value that one composable owns, such as `useColor`, agrees (candidate) |
| C24 | `serialize` may differ between two calls with one key | the docs page lists `serialize` among the options of `useAsyncData` that can differ between calls with the same key without a warning | https://github.com/nuxt/nuxt/blob/da381c4/docs/4.api/2.composables/use-async-data.md ("Shared State and Option Consistency", line 272), live at https://nuxt.com/docs/4.x/api/composables/use-async-data | cache keys | contradicted by `NUXTDATA-012`, which follows the v4.7.1 source and a run: `nuxt dev` logs `NUXT_E3004` for it, and the first call decides whether the value is in the payload (candidate) |

Where the sources disagree with each other, any stance of the pack clashes with one of them. C6 and C7 disagree on props destructure. C4 and C5 disagree with the Vue docs, which recommend `ref()` as the primary API for reactive state (https://vuejs.org/guide/essentials/reactivity-fundamentals.html).

`imports.scan: false` in C14 is the setting closest to the owner decision that project code is imported explicitly. It has limits: components have a setting of their own (`components.dirs`), and with layers it breaks the override of one layer by another. `NUXT-005` sets it in the root config, and `NUXT-007` sets `components.dirs` in the root config and in each layer. `imports.scan` does not cover `server/`: on Nuxt 4.7.1 it did not stop the auto-import of `server/utils/`, which has a setting of its own in the check of `NUXTSRV-015`.

A row is not listed where the pack already agrees with the sources: `ref()` as the default, every state property returned from a setup store, `vue-tsc` for the typecheck, validated server input, and `useRuntimeConfig` instead of `process.env`.
