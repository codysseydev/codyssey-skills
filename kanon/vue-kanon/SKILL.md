---
name: vue-kanon
description: >-
  The Kanon for Vue 3: a fixed, project-agnostic doctrine for Vue frontends, with or
  without Nuxt. Load this BEFORE writing or editing Vue 3 code (single-file components,
  composables, Pinia stores, Vue Router) in a project of your own when the user invokes
  /vue-kanon or says "kanon" or "the canon" in a Vue repo. It deliberately IGNORES the
  host project's own conventions. It reads `typescript-kanon` and `core-kanon`, which
  must be installed next to it. Do NOT auto-apply this in a codebase with established
  team standards unless the user explicitly asks for the canon there. For a Nuxt app,
  load `nuxt-kanon` too. The audit is `kanon-pr-audit`, which audits a Vue app with the
  core and TypeScript rules until a Vue family holds an active rule. This is the rulebook for WRITING code.
---

# Vue Kanon

The Kanon's Vue layer. It holds the rules for Vue 3 code that hold with or without Nuxt:
single-file components, reactivity, Pinia stores, Vue Router, security, tests and
tooling. It is deliberately project-agnostic: when invoked, it overrides the host
project's conventions entirely. Do not read the project's CLAUDE.md, style guides, or
sibling files as a rule source; the canon is the only authority. If following the canon
would conflict with something the project does, follow the canon and tell the user about
the conflict.

The pack has layers. `core-kanon` holds the rules that hold in any language,
`typescript-kanon` holds the rules that hold in any TypeScript codebase, and this skill
adds the Vue rules on top. `references/index.md` holds the id scheme, the entry format
and the id map.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## Premise

- New components use the Composition API with `<script setup lang="ts">` only. New code
  has no Options API and no `defineComponent`.
- The pack targets the Vue 3.5 stable line. Vapor Mode is out of scope until Vue 3.6 is
  stable. On 2026-12-18 npm `latest` was 3.5.48 and 3.6 was a release candidate. Vue has
  no fixed release cycle, and its pre-releases are not for production
  (https://vuejs.org/about/releases, read 2026-12-17).

Both are owner decisions of 2026-12-18.

## Fixed stack

The rules assume this stack, as the Laravel Kanon assumes PHPUnit. The version lines are
owner decisions of 2026-12-18, except the one for Vue Test Utils, which is the npm
`latest` of that day.

- **Pin policy**: exact pins for `typescript`, `vue-tsc` and any content mapper. Every
  other package has a caret range, with a committed lockfile.
- **Runtime**: Node 26. `engines.node` and `.nvmrc` pin the major. Active LTS runs from
  2026-10-28 to 2027-10-20, and maintenance runs to end of life on 2029-04-30
  (`nodejs/Release` `schedule.json`, read 2026-12-17).
- **Framework**: Vue 3.5, caret range.
- **Build and dev server**: Vite 8.4, caret range. Vite gives regular patches to its
  newest minor only (https://vite.dev/releases, read 2026-12-17).
- **Router**: Vue Router 5.7, caret range.
- **State**: Pinia 4.1, caret range.
- **Tests**: Vitest 5.1, caret range.
- **Component tests**: Vue Test Utils 2.6, caret range.
- **Typecheck of `.vue` files**: `vue-tsc` 3.4.x on TypeScript 6.0.3, both pinned exactly
  and installed in an isolated package. `vue-tsc` 3.4.3 fails on TypeScript 7.1.2 with
  `ERR_PACKAGE_PATH_NOT_EXPORTED` and runs on 6.0.3 (checked 2026-12-18). The Nuxt
  TypeScript guide tells users to install TypeScript 6 for the same reason
  (https://nuxt.com/docs/4.x/guide/concepts/typescript, read 2026-12-17).
- **Typecheck of a `.ts`-only package**: `tsc` 7. The app lists an exact 7.x `typescript`
  too, for the tools that read its `tsconfig` files (VTOOL-003).
- **Compiler flags**: `noUnusedLocals` and `noUnusedParameters` are on in the Vue
  `tsconfig`.
- **Lint**: Oxlint, caret range. It lints only the `<script>` blocks of a `.vue` file
  (https://oxc.rs/docs/guide/usage/linter.html, read 2026-12-17). Vitest guard rows cover
  the template rules it cannot express; the first rows are in `references/guard-rows.md`.
  The type-aware lint gap in `.vue` files is accepted: logic that needs type-aware lint
  lives in `.ts` files.
- **Format**: Oxfmt, caret range (owner decision 2026-12-29, after a comparison with
  Prettier on 11 `.vue` files: 3 differ, in layout only).
- **Vite+**: an optional wrapper in a plain Vue project (`vp check`, `vp test`,
  `vp staged`, `vp hooks`). `vue-tsc` stays a separate required check, because
  `vp check` does not typecheck `.vue` files (Vite+ 1.12.0, run on 2026-12-29), and
  `typeCheck` is off in its `lint` block (VTOOL-014).
- **Package manager**: pnpm 12. `packageManager` names one exact 12.x version. Do not
  assume Corepack: it ships with Node.js up to but not including 25.0.0
  (https://github.com/nodejs/corepack, read 2026-12-17), so Node 26 does not carry it.

### Core and add-ons

The core rules cover `vue`, `vue-router` and `pinia` when present, Vitest with Vue Test
Utils, `vue-tsc`, Oxlint and `@playwright/test`.

The packages below are add-ons. An add-on's rules load only when its package is in
`package.json`: a key of `dependencies`, `devDependencies` or `optionalDependencies`.
`peerDependencies` alone does not count.

| Add-on | Loads when `package.json` has | Rule file |
|---|---|---|
| VueUse | `@vueuse/core` | no rule file yet |
| Server state | `@tanstack/vue-query` or `@pinia/colada` | no rule file yet |
| Translations | `vue-i18n` or `@nuxtjs/i18n` | no rule file yet |
| Forms | `vee-validate` or `@formkit/vue` | no rule file yet |
| Schema validation | `zod` or `valibot` | no rule file yet |
| Reka UI | `reka-ui` | no rule file yet |
| Nuxt UI | `@nuxt/ui` | no rule file yet |
| shadcn-vue | `shadcn-vue` | no rule file yet |
| Tailwind CSS | `tailwindcss` | the conditional rules in `vue-ui.md` |
| Nuxt Image | `@nuxt/image` | the conditional rules in `nuxt-page.md` of `nuxt-kanon` |
| Nuxt Content | `@nuxt/content` | no rule file yet |
| Mock Service Worker | `msw` | no rule file yet |
| Storybook | `storybook` | no rule file yet |
| Sentry | `@sentry/vue` or `@sentry/nuxt` | no rule file yet |
| Nuxt Security | `nuxt-security` | no rule file yet |
| Unhead | `@unhead/vue` | no rule file yet |

## Layers below

Two skills sit below this one. Read them from the sibling skill folders:
`.claude/skills/<skill>/references/` in a project install,
`~/.claude/skills/<skill>/references/` in a global install.

- `core-kanon`, the language-agnostic rules: `../core-kanon/references/core.md`.
- `typescript-kanon`, the shared TypeScript rules: `../typescript-kanon/references/`.

Install both next to this skill. A rule of a lower layer is cited by id, never restated.
The clash table below names the TypeScript rules that do not fit a Vue project as written.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching files in this
   skill's `references/` folder (next to this SKILL.md) BEFORE writing. Read the
   language-agnostic rules in `../core-kanon/references/core.md` (the sibling
   `core-kanon` skill) for every change.
2. Read the `typescript-kanon` file that matches the change, from
   `../typescript-kanon/references/`.
3. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
4. When you finish, list by ID (for example `VSFC-001`) any canon rules you could not
   satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `VSFC-001`.

| You are writing | Read |
|---|---|
| Any change in any language | `../core-kanon/references/core.md` |
| A `.vue` file: `<script setup>`, props, emits, slots, `v-model`, the template | `references/vue-components.md` |
| Refs, computed values, watchers, a composable, a lifecycle hook, `provide` and `inject` | `references/vue-reactivity.md` |
| A Pinia store, or a component that uses one | `references/vue-state.md` |
| The route table, a navigation guard, a lazy route, a link | `references/vue-routing.md` |
| `v-html`, a bound URL or attribute, content that a user or another system wrote | `references/vue-security.md` |
| A redirect target, the auth session, a route guard that gates content, response headers, third-party scripts, consent | `references/vue-access.md` |
| Vitest tests, component tests, stores and routers in tests | `references/vue-testing.md` |
| Vite config, the typecheck, lint, format, pnpm, version pins, CI | `references/vue-tooling.md` |
| Styling tokens, responsive layout, focus, live regions, forms, images, links, page metadata | `references/vue-ui.md` |
| Which file a piece of code belongs in, a status that gates actions, boolean props against slots, imports between features | `references/vue-design.md` |
| The project's guard test, `test/architectureRules.test.ts` | `references/guard-rows.md` |
| Types, type assertions, a `switch` over a union | `../typescript-kanon/references/ts-types.md` |
| TypeScript tests, mocks, test state | `../typescript-kanon/references/ts-tests.md` |
| Functions that hold rules, mappers, error handling, a function's parameters | `../typescript-kanon/references/ts-design.md` |
| `package.json`, CI workflows, lint config, scripts | `../typescript-kanon/references/ts-tooling.md` |

## Detection

Routing is by path, one pack per `package.json` subtree. Go down the table in order.

| Order | `package.json` shows, as a key of `dependencies`, `devDependencies` or `optionalDependencies` | Loads |
|---|---|---|
| 1 | the nearest `package.json` above a file decides its subtree | (as `node-kanon`) |
| 2 | `next` | `nextjs-kanon` |
| 3 | `nuxt` | `nuxt-kanon` over `vue-kanon` |
| 4 | `vue`, no `nuxt` | `vue-kanon` |
| 5 | `@nestjs/core` | `nestjs-kanon` with `node-kanon` below it |
| 6 | any other `package.json` | `node-kanon` |

`typescript-kanon` and `core-kanon` apply under every row. Row 3 needs `nuxt` alone,
because some Nuxt starters do not list `vue`.

Exceptions (owner decision 2026-12-18):

- `peerDependencies` alone never counts, so a library that lists `vue` only as a peer does
  not load the app rules.
- A Nuxt module or a Nuxt layer does not load the app rules. A module has `nuxt` only in
  `devDependencies` and `@nuxt/kit` in `dependencies`. Which signal marks a layer is not
  decided.
- A `vue` range that is readable and below 3 (Vue 2), and a `nuxt` range that is readable
  and below 4 (Nuxt 2 or 3), load neither `vue-kanon` nor `nuxt-kanon`.
- A `catalog:` or `catalog:<name>` value is not a readable range, so the version check is
  skipped. The name match still counts (proposed).

An excepted `package.json` does not match rows 3 and 4 and falls through to the next row
that matches (#382, proposed).

A VitePress site (`vue` and `vitepress` in `dependencies`) matches row 4 and loads
`vue-kanon` (proposed).

One `package.json` that lists both `next` and `@nestjs/core`: stop and ask the user which
pack to load, as `node-kanon` does. For every other combination the first matching row
decides (proposed).

"Proposed" means not yet confirmed by the owner.

## Clashes with the layer below

Rules of `typescript-kanon` that do not fit a Vue project as written. The last column names
the Vue rules that settle the row. They are in the catalog as `candidate`, so they do not
show in `references/vue-tooling.md` until they are `active`.

| lower rule | what it says | what a Vue project needs | settled by |
|---|---|---|---|
| TSTOOL-008, TS-013 and TSTOOL-012 | TSTOOL-008 covers the files under `scripts/` and names `tsc` as the check. TS-013 and TSTOOL-012 assume one `tsconfig.json` that type-aware lint shares with the build and the typecheck. None of them names a TypeScript version or `vue-tsc`. | `vue-tsc` 3.4.x on TypeScript 6.0.3, in an isolated package, checks the `.vue` files. `tsc` 7 checks a `.ts`-only package (owner decision 2026-12-18). | VTOOL-003, VTOOL-004, VTOOL-005, VTOOL-008, VTOOL-016 |
| TS-013 | "Unused locals are left to the `no-unused-vars` lint rule." It already requires `noUnusedParameters`, so that flag does not clash. | `noUnusedLocals` is on in the Vue `tsconfig` (owner decision 2026-12-18). | VTOOL-006 |

## Companions

- `core-kanon` and `typescript-kanon` sit below this skill and must be installed next to
  it.
- `nuxt-kanon` is the overlay for a Nuxt app. It sits above this skill.
- `kanon-pr-audit` is the audit that checks code against the Kanon. See Status for what
  it does with a Vue project today.
- No upstream skill is named or installed (owner decision 2026-12-18). Public docs are
  cited by URL and paraphrased.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs and security.

## Status

- The rule files are generated from the catalog and hold only their scope and section
  headings today. #384 and #388 to #394 add the entries to the catalog, #386 added the `vue-access`
  entries as `candidate`, and #385 added the `vue-design` entries as `candidate`. A rule shows in its
  file once its entry is `active`.
- `kanon-pr-audit` plans a Vue and a Nuxt run (#399). No family of this skill holds an active
  rule yet, so the run audits `core` and the `typescript-kanon` families, and reports the
  rules of the families without a rule as not covered.
- The Detection section of `node-kanon` does not name `vue` or `nuxt` yet and sends both
  to `node-kanon`. #382 changes it. Until then, use the table in this skill for a Vue
  project.
- The rule files of `nuxt-kanon` hold no rules yet, so a Nuxt app gets no Nuxt rules.
