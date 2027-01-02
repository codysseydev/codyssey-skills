# Vue Kanon: index

The rule files of `vue-kanon`, the id scheme, the format every rule entry follows, the rules for copied entries, the names rules may cite and the id map.

## Source

The pack's rules are written for Vue 3 with or without Nuxt. The rules live in the catalog, `kanon/catalog/<family>.json`, one file per family. `node kanon/scripts/catalog.mjs generate` writes the rule files below from it, so they are never edited by hand. This index is not generated.

The rule issues (#384, #388 to #394, #385 and #386) add the entries to the catalog. A rule shows in its rule file once its entry is `active`; until then the file holds scope and headings only. The `paths` globs and the section headings in the catalog files are proposed, not yet confirmed by the owner.

## Layers

`vue-kanon` is layer 3. It sits above `core-kanon` (layer 1) and `typescript-kanon` (layer 2) and below `nuxt-kanon`.

A rule of a lower layer is cited by its id and never restated here. Where a lower rule needs a Vue form, the entry that cites it adds one line saying what the rule means in Vue code, as `SYM-001` does in `symfony-kanon`.

## Files, families and prefixes

| file | family | prefix | holds |
|---|---|---|---|
| `vue-components.md` | `vue-components` | `VSFC` | single-file components, `<script setup>`, props, emits, slots, `v-model` |
| `vue-reactivity.md` | `vue-reactivity` | `VREACTIVE` | refs, computed, watchers, composables, lifecycle, provide and inject |
| `vue-state.md` | `vue-state` | `VSTATE` | Pinia stores |
| `vue-routing.md` | `vue-routing` | `VROUTE` | Vue Router, guards, lazy routes |
| `vue-security.md` | `vue-security` | `VSEC` | `v-html`, URL and attribute binding, untrusted content |
| `vue-testing.md` | `vue-testing` | `VTEST` | Vitest, Vue Test Utils, component test boundaries |
| `vue-tooling.md` | `vue-tooling` | `VTOOL` | Vite, typecheck, lint, format, pnpm |
| `vue-ui.md` | `vue-ui` | `VUI` | styling tokens, responsive layout, focus, live regions, forms, images, links, page metadata |
| `vue-access.md` | `vue-access` | `VACCESS` | redirects and URLs from the API, the auth session, route guards, gated content, headers, third-party scripts, consent |
| `vue-design.md` | `vue-design` | `VDESIGN` | layers, a table for status moves, slots against boolean props, import direction, display arrays, the Vue meaning of the shared design rules |

`guard-rows.md` is not a rule file. It holds the guard-test rows for the rules that Oxlint cannot check, and it is written by hand.

The three copied families `vue-ui` (`VUI`, #384), `vue-access` (`VACCESS`, #386) and `vue-design` (`VDESIGN`, #385) are in the table.

`nuxt-kanon` owns the prefixes `NUXT`, `NUXTDATA`, `NUXTSRV`, `NUXTTOOL` and `NUXTPAGE`. `NUXT` is a strict prefix of the other four. Ids stay unique because the letters of an id end at the hyphen.

The names, families and prefixes were confirmed by the owner on 2026-12-18.

## Id scheme

Ids are `<PREFIX>-<NNN>`, numbered from 001 in prose order within each file. A prefix matches `^[A-Z]+$`. An id is never reused, also when its rule is dropped. A rule cites another rule by its id.

`VTEST` ends with the existing prefix `TEST`, so a search for `TEST-` also finds `VTEST-`. `VUI`, `VACCESS` and `VDESIGN` end with `UI`, `ACCESS` and `DESIGN` in the same way. Match on the whole id, from its first letter to the hyphen.

## Entry format

The generator prints an entry in this shape. The catalog field behind each line is in parentheses:

```
  - `VSFC-001` **<title>** <rule text> **MUST**.
    - Condition: <the stack setting the rule assumes>   (catalog field `condition`)
    - Why: <reason, with a neutral example>             (`why`)
    - Check: <Oxlint rule, tsconfig option, guard-test row>  (`checks[].coverage`)
    - Source: <public URL>                              (`sources`)
    - From: <the nextjs-kanon id of a copied rule> or new  (`from`)
```

- The id is in a code span, the shape `RULE_LINE` in `kanon/kanon-pr-audit/scripts/findings.mjs` reads.
- An entry requires `id`, `family`, `scope`, `keyword`, `rule` and `status`. The first bold keyword in `rule` equals `keyword`.
- `scope` is `vue` for an entry of this pack and `nuxt` for an entry of `nuxt-kanon`. Both values are proposed, not yet confirmed by the owner (#380, open question 1).
- `status`: proposed, not yet confirmed by the owner (#380, open question 2): entries are written as `candidate`, and #399 flips them to `active`. The reason is that an `active` entry of a family that no framework lists fails `findings.test.mjs`. Only `active` entries are printed, so a `candidate` rule is in the catalog and in the id map below, and not in its rule file.
- `render_notes: true` in a family's catalog file prints the sub-bullets. A sub-bullet appears only where the entry has the field.
- The example above is indented inside its fence. `parseRules` in `findings.mjs` reads every `*.md` file in a rules folder, this one included, without tracking fences, and registers any line that starts with a dash or a number and a code-span id as a rule. No line of this file may start that way.

## Copied UI rules

The families `vue-ui`, `vue-design` and `vue-access` are copied from three `nextjs-kanon` files. The issues that add them follow these rules:

- A copied entry gets a new id under the prefix of its new family, numbered in the order of the source file. Its `from` field names the `nextjs-kanon` id, for example `UI-020`. `nextjs-kanon` keeps every id and is not edited.
- Bucket a: the entry needs no change beyond names. It is copied as written.
- Bucket b: the entry names Next.js, React, JSX spelling, a Next file or a `next/*` component. It is reworded for Vue.
- Bucket c: the entry rests on a React or Next.js mechanism. The owner decides each one.
- From `design-principles.md` only five rules are copied into `vue-design`: DESIGN-002, DESIGN-005, DESIGN-014, DESIGN-016 and DESIGN-018. DESIGN-017 (React 19 `ref` and `use()`) has no Vue form, and VSFC-003 covers DESIGN-020, so both are left out (owner decision 2027-01-02).
- Eleven entries need a Nuxt built-in and go to the `nuxt-page` family of `nuxt-kanon`, not to a `vue-` family: UI-043, UI-049, UI-051, UI-052, UI-054, UI-056, UI-057, UI-059, UI-069, UI-070 and ACCESS-012.

Rules printed in the source files, read at `55ba72f` on 2026-12-26. The rules that `core.md` prints instead are not counted:

| source file in `nextjs-kanon` | rules |
|---|---|
| `ui-a11y-seo.md` | 69 |
| `design-principles.md` | 18 |
| `access-and-security.md` | 15 |

## Citing a lower layer

Three rules of the source families are in `core-kanon`. They are printed in `kanon/core-kanon/references/core.md`, and a rule here cites them and never copies them:

- UI-021: every form control has a label, and the form works by keyboard alone.
- DESIGN-001: tools, not rules.
- DESIGN-011: guard clauses.

Eleven more `DESIGN-` sources are in `typescript-kanon` as TSDESIGN-001 to TSDESIGN-011 (see its extraction map). `vue-design` cites them and does not copy them; VDESIGN-006 says what they mean in Vue code (owner decision 2027-01-02) and covers them in `.vue` files, which the audit does not give to the TypeScript rules.

A rule here cites a `typescript-kanon` rule by its id in that layer, for example `TS-012`, never by its `nextjs-kanon` id. The extraction map in `kanon/typescript-kanon/references/index.md` gives the target id for a `nextjs-kanon` id.

## Source policy

A rule cites a public documentation page (vuejs.org, router.vuejs.org, pinia.vuejs.org, vitest.dev, vite.dev, oxc.rs) or a page that is live on https://codyssey.dev/, by its URL. The text is paraphrased and never copied.

## Names rules may cite

Proposed, not yet confirmed by the owner:

| name | what it is |
|---|---|
| `src/components/` | components |
| `src/composables/` | composables |
| `src/stores/` | Pinia stores |
| `src/router/index.ts` | the route table and the router instance |
| `src/main.ts` | the entry point that creates the app and mounts it |
| `vite.config.ts` | the Vite config |
| `vitest.config.ts` | the Vitest config |

A Nuxt project uses `app/` in place of `src/`; `nuxt-kanon` says so.

## Id map

One section per file. Each rule issue fills only its own table.

### `vue-components.md`

| id | title | From |
|---|---|---|
| `VSFC-001` | No Options API and no defineComponent. | new |
| `VSFC-002` | Components use script setup with TypeScript. | new |
| `VSFC-003` | One component per file. | new |
| `VSFC-004` | Component files are named in PascalCase. | new |
| `VSFC-005` | A component name has two or more words. | new |
| `VSFC-006` | No component name that an HTML element or a Vue built-in already has. | new |
| `VSFC-007` | Component names go from the general word to the specific one. | new |
| `VSFC-008` | Component names use full words. | new |
| `VSFC-009` | A child component of one parent starts with the parent name. | new |
| `VSFC-010` | Base components share one prefix. | new |
| `VSFC-011` | Compiler macros are not imported. | new |
| `VSFC-012` | No value is exported from script setup. | new |
| `VSFC-013` | defineExpose is called before any await. | new |
| `VSFC-014` | defineOptions declares only what a macro does not. | new |
| `VSFC-015` | Props are declared with a TypeScript type. | new |
| `VSFC-016` | defineProps and defineEmits are each called once, in one form. | new |
| `VSFC-017` | Prop names are camelCase in the declaration and kebab-case in templates. | new |
| `VSFC-018` | A required prop has no default. | new |
| `VSFC-019` | No reserved prop names. | new |
| `VSFC-020` | A default for an array or an object is a fresh value per component. | new |
| `VSFC-021` | A component does not change a prop. | new |
| `VSFC-022` | Emitted events are declared with a TypeScript type. | new |
| `VSFC-023` | Events are emitted in camelCase and listened to in kebab-case. | new |
| `VSFC-024` | A component does not reach into its parent or its children. | new |
| `VSFC-025` | A component that passes data to a slot declares its slots. | new |
| `VSFC-026` | A slot function receives one props object. | new |
| `VSFC-027` | A component with v-model uses defineModel. | new |
| `VSFC-028` | A model has no default. | new |
| `VSFC-029` | Every v-for has a key. | new |
| `VSFC-030` | No v-if and v-for on one element. | new |
| `VSFC-031` | Component styles are scoped. | new |
| `VSFC-032` | Scoped styles do not use element selectors. | new |
| `VSFC-033` | A template expression is simple. | new |
| `VSFC-034` | A component with no content is self-closing. | new |
| `VSFC-035` | Component names are PascalCase in templates and in script. | new |
| `VSFC-036` | Attribute values are quoted. | new |
| `VSFC-037` | Directive shorthands are used everywhere. | new |
| `VSFC-038` | The blocks of a component are in one order. | new |

`provide` and `inject` have no rule here: their rules are in `vue-reactivity.md` (#389). Of the Options API rules of the style guide, the order of the options is dropped, because the pack has no Options API (Vue pack decision 6), and the empty-lines rule has no entry, because spacing is formatting. The entries are `candidate` until #399 flips them to `active`.

### `vue-reactivity.md`

| id | title | From |
|---|---|---|
| `VREACTIVE-001` | State is a ref. | new |
| `VREACTIVE-002` | shallowReactive, markRaw and toRaw have a stated reason. | new |
| `VREACTIVE-003` | A ref has a type. | new |
| `VREACTIVE-004` | A reactive object is not taken apart or reassigned. | new |
| `VREACTIVE-005` | A shallowRef is changed by replacing its value. | new |
| `VREACTIVE-006` | In script, a ref is read through .value. | new |
| `VREACTIVE-007` | A ref that a template reads is a top-level name. | new |
| `VREACTIVE-008` | A value that has to be followed is passed as a ref or a getter. | new |
| `VREACTIVE-009` | A prop is passed on as a getter or a linked ref. | new |
| `VREACTIVE-010` | A computed getter only calculates. | new |
| `VREACTIVE-011` | Every path of a getter returns a value. | new |
| `VREACTIVE-012` | The value of a computed is not changed. | new |
| `VREACTIVE-013` | A derived value is a computed. | new |
| `VREACTIVE-014` | A computed does not depend on a value that Vue cannot follow. | new |
| `VREACTIVE-015` | A complex computed is split into named ones. | new |
| `VREACTIVE-016` | The source of a watcher is something Vue can follow. | new |
| `VREACTIVE-017` | watch and watchEffect each have their case. | new |
| `VREACTIVE-018` | A watchEffect reads what it follows before the first await. | new |
| `VREACTIVE-019` | A watcher cleans up what each run starts. | new |
| `VREACTIVE-020` | A watcher is created while setup runs, or stopped by hand. | new |
| `VREACTIVE-021` | A watcher that reads updated DOM runs after the update. | new |
| `VREACTIVE-022` | Watchers do not run synchronously. | new |
| `VREACTIVE-023` | A large object is not watched deeply. | new |
| `VREACTIVE-024` | The name of a composable starts with use. | new |
| `VREACTIVE-025` | A composable is called synchronously during setup. | new |
| `VREACTIVE-026` | An argument that may change accepts a ref or a getter. | new |
| `VREACTIVE-027` | A parameter is read where its value is followed. | new |
| `VREACTIVE-028` | A composable returns a plain object of refs. | new |
| `VREACTIVE-029` | A composable is in a .ts file. | new |
| `VREACTIVE-030` | A lifecycle hook is registered while setup runs. | new |
| `VREACTIVE-031` | What a component starts, it stops. | new |
| `VREACTIVE-032` | The DOM is read from onMounted onward, and after an update. | new |
| `VREACTIVE-033` | nextTick is awaited, without a callback. | new |
| `VREACTIVE-034` | onUpdated does not change state. | new |
| `VREACTIVE-035` | An injection key is a typed symbol in its own file. | new |
| `VREACTIVE-036` | The provider makes the changes. | new |
| `VREACTIVE-037` | A missing provider is handled. | new |

The entries are `candidate`.

### `vue-state.md`

| id | title | From |
|---|---|---|
| `VSTATE-001` | State that unrelated components share is in a Pinia store. | new |
| `VSTATE-002` | State that one component owns stays in that component. | new |
| `VSTATE-003` | A store is a setup store. | new |
| `VSTATE-004` | One store per file, for one concern. | new |
| `VSTATE-005` | A store id is unique in the app. | new |
| `VSTATE-006` | A setup store returns all of its state. | new |
| `VSTATE-007` | A store does not return what it does not own. | new |
| `VSTATE-008` | A setup store that is reset has its own $reset. | new |
| `VSTATE-009` | The promise of an async action is awaited, returned or handled. | new |
| `VSTATE-010` | A getter only computes. | new |
| `VSTATE-011` | A store calls another store in its setup function, or in an action before the first await. | new |
| `VSTATE-012` | Two stores do not import each other. | new |
| `VSTATE-013` | State and getters leave a store through storeToRefs. | new |
| `VSTATE-014` | A component changes store state through an action. | new |
| `VSTATE-015` | Outside a component, a store is called inside the function that needs it. | new |

The entries are `candidate`. VSTATE-010 cites the Vue docs for now; it gets the id of the computed rule of `vue-reactivity.md` when #389 adds that rule.

### `vue-routing.md`

| id | title | From |
|---|---|---|
| `VROUTE-001` | One router, created in the router module. | new |
| `VROUTE-002` | HTML5 history, with a server fallback. | new |
| `VROUTE-003` | Route records are written by hand and typed. | new |
| `VROUTE-004` | Every route that is navigated to has a unique name. | new |
| `VROUTE-005` | Route meta fields are declared in RouteMeta. | new |
| `VROUTE-006` | One catch-all record shows a not-found page. | new |
| `VROUTE-007` | Redirects and aliases are in the route table. | new |
| `VROUTE-008` | A guard returns its decision and declares no next. | new |
| `VROUTE-009` | A guard that redirects skips its own target. | new |
| `VROUTE-010` | One guard has one job. | new |
| `VROUTE-011` | A guard is placed by what it protects. | new |
| `VROUTE-012` | Component guards are called while the component is set up. | new |
| `VROUTE-013` | The sign-in guard passes the wanted address in the query. | new |
| `VROUTE-014` | A route component is loaded when its route is visited. | new |
| `VROUTE-015` | A route component is not wrapped in defineAsyncComponent. | new |
| `VROUTE-016` | Navigation uses a route name and params. | new |
| `VROUTE-017` | A component gets the router from useRouter and useRoute. | new |
| `VROUTE-018` | A component follows the param it depends on. | new |
| `VROUTE-019` | A route param is converted and checked once. | new |
| `VROUTE-020` | A navigation is awaited when later code depends on it. | new |
| `VROUTE-021` | Data for a route loads in the component or in beforeResolve. | new |

The entries are `candidate`.

### `vue-security.md`

| id | title | From |
|---|---|---|
| `VSEC-001` | v-html shows only what the sanitizer returns. | new |
| `VSEC-002` | No other code writes HTML. | new |
| `VSEC-003` | HTML from content in an iframe is sandboxed. | new |
| `VSEC-004` | Content never becomes a component template. | new |
| `VSEC-005` | A URL from content is checked before it loads a page or receives a form. | new |
| `VSEC-006` | Content never supplies CSS text. | new |
| `VSEC-007` | Content never supplies an attribute name or a handler. | new |
| `VSEC-008` | Content picks a component only through a fixed map. | new |
| `VSEC-009` | No code comes from a string or from content. | new |
| `VSEC-010` | The sanitizer also runs on the server. | new |
| `VSEC-011` | State in the HTML is escaped by a serializer made for it. | new |

The entries are `candidate`.

### `vue-testing.md`

| id | title | From |
|---|---|---|
| `VTEST-001` | Vitest with Vue Test Utils runs every unit and component test. | new |
| `VTEST-002` | The Vitest config builds on the Vite config. | new |
| `VTEST-003` | Component tests run in jsdom, set once in the Vitest config. | new |
| `VTEST-004` | Mounted components are unmounted after each test. | new |
| `VTEST-005` | The guard test runs together with the component tests. | new |
| `VTEST-006` | A test file is in a `__tests__` folder beside the code it tests. | new |
| `VTEST-007` | A component test uses props, slots and events, and checks the output. | new |
| `VTEST-008` | A test does not read or write private state. | new |
| `VTEST-009` | An element is found by what the user meets. | new |
| `VTEST-010` | A component is mounted with its children. | new |
| `VTEST-011` | Every DOM update is awaited. | new |
| `VTEST-012` | A test does not sleep for a fixed time. | new |
| `VTEST-013` | The HTML of a component is not kept in a snapshot file. | new |
| `VTEST-014` | An inline snapshot is small and is not the only assertion. | new |
| `VTEST-015` | The shared TypeScript test rules hold for component and composable tests. | new |
| `VTEST-016` | A request is replaced at the HTTP client or at fetch. | new |
| `VTEST-017` | A component test covers one component, and a flow is a Playwright test. | new |
| `VTEST-018` | A composable that needs a component is tested inside one. | new |
| `VTEST-019` | Every test gets a fresh Pinia. | new |
| `VTEST-020` | A component test uses the real store. | new |
| `VTEST-021` | A component that needs the router gets a real one. | new |
| `VTEST-022` | A navigation guard is tested as a function. | new |

The entries are `candidate`.

### `vue-tooling.md`

| id | title | From |
|---|---|---|
| `VTOOL-001` | Vite builds and serves a Vue app. | new |
| `VTOOL-002` | A new Vite minor is taken with the next dependency update. | new |
| `VTOOL-003` | vue-tsc runs on TypeScript 6 from its own package. | new |
| `VTOOL-004` | The typecheck reads every tsconfig that includes .vue files, and CI requires it. | new |
| `VTOOL-005` | A package without .vue files is typechecked by tsc 7. | new |
| `VTOOL-006` | noUnusedLocals and noUnusedParameters are on. | new |
| `VTOOL-007` | Oxlint lints the script blocks, and guard rows check the templates. | new |
| `VTOOL-008` | Logic that needs type-aware lint is in .ts files. | new |
| `VTOOL-009` | There is one lint config, where the toolchain reads it. | new |
| `VTOOL-010` | Oxfmt formats the repository, and CI checks it. | new |
| `VTOOL-011` | packageManager names one exact pnpm 12 version. | new |
| `VTOOL-012` | The lockfile is committed, and only the typecheck tools have exact pins. | new |
| `VTOOL-013` | Node is pinned to 26. | new |
| `VTOOL-014` | A plain Vue project may use Vite+. | new |
| `VTOOL-015` | A Vue change passes five gates. | new |
| `VTOOL-016` | The shared TypeScript tooling rules hold in a Vue project. | new |

The entries are `candidate`.

### `vue-ui.md`

| id | title | From |
|---|---|---|
| `VUI-001` | Style with Tailwind 4 utilities and the tokens in the `@theme` block of the app's global stylesheet. | `UI-001` |
| `VUI-002` | Corner radius follows a small set of named roles. | `UI-002` |
| `VUI-003` | Container padding follows a small set of named roles. | `UI-003` |
| `VUI-004` | Text color follows three roles. | `UI-004` |
| `VUI-005` | Every utility class in source exists in the Tailwind output, and a color utility names a token defined in `@theme`. | `UI-005` |
| `VUI-006` | A shared primitive whose callers pass overlapping utilities merges the caller's `class` with `twMerge`. | `UI-006` |
| `VUI-007` | A call site does not restyle a primitive. | `UI-007` |
| `VUI-008` | Z-index goes through one constants module. | `UI-008` |
| `VUI-009` | Full-width blocks use one page-container constant, which fixes the page width and gutter. | `UI-009` |
| `VUI-010` | Headings take their size from the base h1 to h6 scale in the app's global stylesheet. | `UI-010` |
| `VUI-011` | Name the properties in `transition-*`; no `transition-all`. | `UI-011` |
| `VUI-012` | The sticky header offset is one CSS variable. | `UI-012` |
| `VUI-013` | Build mobile-first. | `UI-013` |
| `VUI-014` | A page shell that fills the screen uses `min-h-dvh`, not `min-h-screen`. | `UI-014` |
| `VUI-015` | A rendered page has exactly one `<main>`, and the shell owns it. | `UI-015` |
| `VUI-016` | Text that comes from the API wraps long unbroken words. | `UI-016` |
| `VUI-017` | A responsive variant is one tree. | `UI-017` |
| `VUI-018` | A skeleton occupies the final box, and column widths do not use `ch` units. | `UI-018` |
| `VUI-019` | Fixed and sticky chrome does not hide a focused control. | `UI-019` |
| `VUI-020` | Use semantic elements. | `UI-020` |
| `VUI-021` | Keep one keyboard focus style. | `UI-022` |
| `VUI-022` | Heading levels do not skip, and a page has one `h1`. | `UI-023` |
| `VUI-023` | Every image has an `alt`. | `UI-024` |
| `VUI-024` | Respect reduced motion with one global rule. | `UI-025` |
| `VUI-025` | Loading and error feedback is visible and worded for the reader. | `UI-026` |
| `VUI-026` | Run an automated accessibility check. | `UI-027` |
| `VUI-027` | A modal moves focus in, keeps it inside, and returns it. | `UI-028` |
| `VUI-028` | A form reports a failed submit to the keyboard and the screen reader user. | `UI-029` |
| `VUI-029` | A view switch that does not go through the router announces itself. | `UI-030` |
| `VUI-030` | A raw `<button>` sets `type`. | `UI-031` |
| `VUI-031` | A message that disappears on a timer can be read at the reader's pace. | `UI-032` |
| `VUI-032` | Text color pairs meet 4.5:1 (3:1 for large text and UI borders). | `UI-033` |
| `VUI-033` | A pointer target is at least 24 by 24 CSS pixels, and a control a finger meets reaches 40 by 40 with one shared class. | `UI-034` |
| `VUI-034` | A live region exists before its message does. | `UI-035` |
| `VUI-035` | A button group that selects one option exposes the selection. | `UI-036` |
| `VUI-036` | A skeleton or spinner announces that content is loading. | `UI-037` |
| `VUI-037` | A disabled control states why in text. | `UI-038` |
| `VUI-038` | A global overlay is rendered once, in the root component. | `UI-039` |
| `VUI-039` | Use the shared primitives before hand-building a control. | `UI-040` |
| `VUI-040` | One dialog approach across the app. | `UI-041` |
| `VUI-041` | A new shared primitive is added to the project's component catalog. | `UI-042` |
| `VUI-042` | Index keys only for static or skeleton lists. | `UI-044` |
| `VUI-043` | Touch and wheel listeners that never call `preventDefault` pass `{ passive: true }`. | `UI-045` |
| `VUI-044` | A new tab is opened safely, through one helper. | `UI-046` |
| `VUI-045` | Internal links use `RouterLink`; an external URL is a plain `<a>`. | `UI-047` |
| `VUI-046` | A navigation is a `RouterLink`, not a `<button>` that calls `router.push`. | `UI-048` |
| `VUI-047` | A field that asks for a WCAG 1.3.5 input purpose sets `autocomplete`. | `UI-050` |
| `VUI-048` | An image that can be the largest element above the fold is not lazy. | `UI-053` |
| `VUI-049` | Files in the immutable assets folder are never replaced in place. | `UI-055` |
| `VUI-050` | A new page type adds a default description to the description table beside the metadata builders, | `UI-058` |
| `VUI-051` | A build that is not the production site keeps crawlers out through one production flag, with a test for both branches. | `UI-060` |
| `VUI-052` | `og:image` order for detail pages: | `UI-062` |
| `VUI-053` | Declare `1200x630` only on cards known to be that size: | `UI-063` |
| `VUI-054` | Every static page card is wired and present. | `UI-064` |
| `VUI-055` | A static card carries the page's own `h1` word for word | `UI-065` |
| `VUI-056` | An embargoed detail page builds its metadata with the one teaser builder, never with the published-page builder and never by hand. | `UI-066` |
| `VUI-057` | Embargoed items stay out of listings. | `UI-067` |
| `VUI-058` | An aggregate file fetches its lists with `Promise.allSettled`. | `UI-068` |
| `VUI-059` | A page that replaces a layout's `og:image` also replaces or clears the width, height and alt text the layout declares. | `UI-061` |

### `vue-access.md`

| id | title | From |
|---|---|---|
| `VACCESS-001` | One helper decides every redirect target. | `ACCESS-001` |
| `VACCESS-002` | Encode every `?redirect=` value you build. | `ACCESS-002` |
| `VACCESS-003` | A URL from the API is scheme-checked before it goes into `href`, `window.open` or `location`. | `ACCESS-003` |
| `VACCESS-004` | Read a token from the URL once, then remove it from the address bar. | `ACCESS-004` |
| `VACCESS-005` | One module owns the browser auth flag. | `ACCESS-005` |
| `VACCESS-006` | No session token or credential in browser storage. | `ACCESS-006` |
| `VACCESS-007` | Client route guards are UX only; the API enforces access. | `ACCESS-007` |
| `VACCESS-008` | Sign-out, sign-in and session expiry remove every app-prefixed storage key except a short keep-list. | `ACCESS-008` |
| `VACCESS-009` | One API client sends credentials and the CSRF header, and replays once after a CSRF failure. | `ACCESS-009` |
| `VACCESS-010` | Content access is decided by the API response; the client never infers it from an HTTP status or from client state. | `ACCESS-010` |
| `VACCESS-011` | A new third-party script, frame or connect origin goes into the CSP in the same change. | `ACCESS-011` |
| `VACCESS-012` | A password is never copied outside the form. | `ACCESS-013` |
| `VACCESS-013` | Every third-party script has a recorded integrity decision. | `ACCESS-014` |
| `VACCESS-014` | Optional tracking and storage run only after consent, through one module. | `ACCESS-015` |

### `vue-design.md`

| id | title | From |
|---|---|---|
| `VDESIGN-001` | Separation of concerns by layer | `DESIGN-002` |
| `VDESIGN-002` | One transition table for a status that gates UI actions | `DESIGN-005` |
| `VDESIGN-003` | Compose, do not configure | `DESIGN-014` |
| `VDESIGN-004` | Dependencies point one way | `DESIGN-016` |
| `VDESIGN-005` | A display array is output; code does not read it back | `DESIGN-018` |
| `VDESIGN-006` | The shared TypeScript design rules hold in a Vue project. | new |

The entries are `candidate`.
