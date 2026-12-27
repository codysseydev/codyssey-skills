# Vue Kanon: index

The rule files of `vue-kanon`, the id scheme, the format every rule entry follows, the rules for copied entries, the names rules may cite and the id map.

## Source

The pack's rules are written for Vue 3 with or without Nuxt. The rules live in the catalog, `kanon/catalog/<family>.json`, one file per family. `node kanon/scripts/catalog.mjs generate` writes the rule files below from it, so they are never edited by hand. This index is not generated.

The rule issues (#388 to #394) add the entries to the catalog. A rule shows in its rule file once its entry is `active`; until then the file holds scope and headings only. The `paths` globs and the section headings in the catalog files are proposed, not yet confirmed by the owner.

## Layers

`vue-kanon` is layer 3. It sits above `core-kanon` (layer 1) and `typescript-kanon` (layer 2) and below `nuxt-kanon`.

A rule of a lower layer is cited by its id and never restated here. Where a lower rule needs a Vue form, the entry that cites it adds one line saying what the rule means in Vue code, as `SYM-001` does in `symfony-kanon`.

## Files, families and prefixes

| file | family | prefix | holds |
|---|---|---|---|
| `vue-components.md` | `vue-components` | `VSFC` | single-file components, `<script setup>`, props, emits, slots, `v-model` |
| `vue-reactivity.md` | `vue-reactivity` | `VREACTIVE` | refs, computed, watchers, composables, lifecycle |
| `vue-state.md` | `vue-state` | `VSTATE` | Pinia stores |
| `vue-routing.md` | `vue-routing` | `VROUTE` | Vue Router, guards, lazy routes |
| `vue-security.md` | `vue-security` | `VSEC` | `v-html`, URL and attribute binding, untrusted content |
| `vue-testing.md` | `vue-testing` | `VTEST` | Vitest, Vue Test Utils, component test boundaries |
| `vue-tooling.md` | `vue-tooling` | `VTOOL` | Vite, typecheck, lint, format, pnpm |
| `vue-access.md` | `vue-access` | `VACCESS` | redirects and URLs from the API, the auth session, route guards, gated content, headers, third-party scripts, consent |

`guard-rows.md` is not a rule file. It holds the guard-test rows for the rules that Oxlint cannot check, and it is written by hand.

Two more families join this table when the UI rules are copied: `vue-ui` (`VUI`, #384) and `vue-design` (`VDESIGN`, #385). `vue-access` (`VACCESS`, #386) is in the table.

`nuxt-kanon` owns the prefixes `NUXT`, `NUXTDATA`, `NUXTSRV`, `NUXTTOOL` and `NUXTPAGE`. `NUXT` is a strict prefix of the other four. Ids stay unique because the letters of an id end at the hyphen.

The names, families and prefixes were confirmed by the owner on 2026-12-18.

## Id scheme

Ids are `<PREFIX>-<NNN>`, numbered from 001 in prose order within each file. A prefix matches `^[A-Z]+$`. An id is never reused, also when its rule is dropped. A rule cites another rule by its id.

`VTEST` ends with the existing prefix `TEST`, so a search for `TEST-` also finds `VTEST-`. `VACCESS`, and the planned `VUI` and `VDESIGN`, end with `ACCESS`, `UI` and `DESIGN` in the same way. Match on the whole id, from its first letter to the hyphen.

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

Eleven more `DESIGN-` sources are in `typescript-kanon` as TSDESIGN-001 to TSDESIGN-011 (see its extraction map). Whether `vue-design` copies or cites them is open (#385, open question 1).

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

### `vue-reactivity.md`

| id | title | From |
|---|---|---|

### `vue-state.md`

| id | title | From |
|---|---|---|

### `vue-routing.md`

| id | title | From |
|---|---|---|

### `vue-security.md`

| id | title | From |
|---|---|---|

### `vue-testing.md`

| id | title | From |
|---|---|---|

### `vue-tooling.md`

| id | title | From |
|---|---|---|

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
