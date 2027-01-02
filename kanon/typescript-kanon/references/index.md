# TypeScript Kanon: index

The rule files of `typescript-kanon`, the id scheme, the format every rule entry follows, and the map of which `nextjs-kanon` rules this layer takes.

## Source

The layer's rules are copied from three `nextjs-kanon` files: `types-and-tests.md` (40 rules, prefix `TYPES`), `tooling.md` (12 rules, prefix `TOOLING`) and `design-principles.md` (20 rules, prefix `DESIGN`). Those 72 rules are the source rules. A copied rule gets a new id under this layer's prefix and names its `nextjs-kanon` id in a `From:` line. `nextjs-kanon` keeps its own rules and ids; it is not edited here.

## Files and id prefixes

Ids are `<PREFIX>-<NNN>`, numbered from 001 within each file. The prefixes match `^[A-Z]+$` and collide with no prefix of the Kanon catalog (`kanon/catalog/families.json`) or of `nextjs-kanon`, so the layer can join the catalog without renumbering.

| file | family | prefix |
|---|---|---|
| `ts-types.md` | `ts-types` | `TS` |
| `ts-tests.md` | `ts-tests` | `TSTEST` |
| `ts-design.md` | `ts-design` | `TSDESIGN` |
| `ts-tooling.md` | `ts-tooling` | `TSTOOL` |

Order within a file: the source files in the order `types-and-tests.md`, `tooling.md`, `design-principles.md`, then the source rule number. A rule cites another rule by its id in this layer, never by its `nextjs-kanon` id. An id that is reserved and never used stays reserved and is never reused for another rule.

A rule that holds in any language is not given an id here. It is cited by its id in `core.md` of `core-kanon`.

## Entry format

```
- `TS-001` **<title>** <rule text> **MUST**.
  - Why: <reason, with a neutral example>
  - Example: <a bad and a good fenced `ts` block, complete and runnable> (only where the source rule has catalog examples)
  - Check: <the lint rule, `tsc` option or guard-test row> (only where one exists)
  - Source: <title> <public URL>
  - From: <nextjs-kanon id>, for example TYPES-015
```

- The id is in a code span, the shape `kanon/kanon-pr-audit/scripts/findings.mjs` reads.
- The keyword ends the rule text: **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** or **MAY**.
- Sub-bullets come in the order `Why`, `Example`, `Check`, `Source`, `From`; `Example`, `Check` and `Source` appear only where they apply.
- `From:` is on every entry.
- A rule here names no Vite+ command or import path. A `Check:` line may name an Oxlint rule, a `tsc` option or a guard-test row.

## Source policy

A source that is live on https://codyssey.dev/ when the rule is written cites its URL. A draft or a scheduled item that is not live yet is not cited.

## Extraction map

One row for each of the 72 source rules. The rows follow the source files in the order `types-and-tests.md`, `tooling.md`, `design-principles.md`, then the rule number.

The bucket is a draft, open for review, not a decision:

- **a**: the rule text and its `Check:` port as written. A reference to another rule that moves too is re-pointed to its new id and does not make a row b.
- **b**: the idea is general, but the rule text or its `Check:` names the Next.js stack, Vite+, a project path or a `nextjs-kanon` rule that stays, so it needs rewording.
- **c**: the rule is about React, the DOM, TanStack Query, Storybook or the `nextjs-template` layout only, so it stays in `nextjs-kanon`.

The columns:

- **scope tag today**: the `scope` of the rule in `kanon/catalog/`. `nextjs (proposed: typescript)` marks a rule this layer takes: the value `typescript` is not yet in `kanon/catalog/schema.json` and is added by the change that joins the layer to the catalog. The five rules tagged `language-agnostic` are rendered in `core.md` already.
- **target**: a file of this layer, `core.md` of `core-kanon`, or the rule stays in `nextjs-kanon`.
- **rewording needed**: `yes` and what changes, or `no`. For a rule that goes to `core.md` or stays, `no` and the reason it needs none.
- **target id**: the new id in this layer, the existing id in `core.md`, or `none`.

| source id | bucket | scope tag today | target | rewording needed | target id |
|---|---|---|---|---|---|
| TYPES-001 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: drop the sentence on the CI typecheck script and stories (Storybook); keep `"strict": true` | `TS-001` |
| TYPES-002 | a | nextjs (proposed: typescript) | `ts-types.md` | no for the rule text and the Check; the Why sentence "each component that reads it" becomes "each place that reads it". Check kept: Oxlint `typescript/no-explicit-any` | `TS-002` |
| TYPES-003 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: `apiClient.get<OrderResponse>` and "the core API client" become a generic typed HTTP call | `TS-003` |
| TYPES-004 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: drop the feature folder path `types/*.types.ts`; keep "declare the shape once and import it" | `TS-004` |
| TYPES-005 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: the title and the example say "component props" and a React component and become a neutral object shape; the disable-directive example names an ESLint-namespaced rule, so use the Oxlint rule name. Check kept: Oxlint `typescript/consistent-type-definitions` | `TS-005` |
| TYPES-006 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: drop `types/*.enums.ts` and the STRUCT-020 reference; keep "an enum for a meaningful reused set, declared once" | `TS-006` |
| TYPES-007 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the feature folder layout of STRUCT-024 and STRUCT-025 | none |
| TYPES-008 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: backend resource classes, `apiClient` services and fixtures of the Next.js frontend (see Open for the owner) | none |
| TYPES-009 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: response caches and CDN turnover of the Next.js frontend (see Open for the owner) | none |
| TYPES-010 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: drop "DOM lookups" and the page-block `renderBlock` example; the cast comment cites the new id | `TS-007` |
| TYPES-011 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: `src/types/` and the feature folder become "a small shared type"; the TYPES-004 link points to the new id | `TS-008` |
| TYPES-012 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: "UI shape" and the duration, difficulty and flag examples become neutral | `TS-009` |
| TYPES-013 | a | nextjs (proposed: typescript) | `ts-types.md` | no | `TS-010` |
| TYPES-014 | a | nextjs (proposed: typescript) | `ts-types.md` | no | `TS-011` |
| TYPES-015 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: drop the template helper `src/lib/exhaustiveFallback.ts`; DESIGN-015 points to the new id. Check cites the template guard-test row: reworded or dropped | `TS-012` |
| TYPES-016 | b | nextjs (proposed: typescript) | `ts-types.md` | yes: keep the six flags listed in TYPES-016; leave `verbatimModuleSyntax` and `exactOptionalPropertyTypes` to the stack skill; drop `next build`, the sentence "stories and `.storybook` are inside it", `tsconfig.scripts.json` and the `at()` test helper. Confirmed against node-kanon by #269. Open for review | `TS-013` |
| TYPES-017 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the `tests/` folder layout of the template (`src/lib/`, `app/`) | none |
| TYPES-018 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the placement exception for `src/lib/` and `app/` | none |
| TYPES-019 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the `@vitest-environment node` pragma separates DOM tests from Node tests; a Node project has one environment | none |
| TYPES-020 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: Testing Library and React component tests | none |
| TYPES-021 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: the catalog examples (bad and good) in `kanon/catalog/types-and-tests.json` import from `vite-plus/test`; the examples are reworded to import from `vitest`; the Check coverage drops the Oxlint version number. Check kept: Oxlint `vitest/expect-expect` and `vitest/no-restricted-matchers`; they assume Vitest, which #270 confirms | `TSTEST-001` |
| TYPES-022 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: drop the `vite-plus/test` import and the Check `vite-plus/prefer-vite-plus-imports` (Vite+ plugin); keep `vi.mock`, `vi.hoisted` and Check `typescript/unbound-method`; Vitest confirmed by #270. Check reworded | `TSTEST-002` |
| TYPES-023 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: TanStack Query `QueryClientProvider` in component tests | none |
| TYPES-024 | a | language-agnostic | `core.md` (`core-kanon`) | no: already `language-agnostic`, rendered in `core.md` as TYPES-024 | `TYPES-024` (existing, no new id) |
| TYPES-025 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: loading, error and success states of an async component or hook | none |
| TYPES-026 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: drop "Same intent as STRUCT-003" and say "without rendering or starting a framework" for "without UI" | `TSTEST-003` |
| TYPES-027 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: the guard-test file `src/lib/tests/architectureRules.test.ts` and the `.ai/rules/` folder become "the repo's architecture test". Premise: a Node project also ships a guard test; if #270 says it will not, the row moves to stays | `TSTEST-004` |
| TYPES-028 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: Storybook stories | none |
| TYPES-029 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: Testing Library `waitFor` and `findBy*` timeouts; Check is a template guard-test row | none |
| TYPES-030 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: drop the Vitest config keys (`clearMocks`, `unstubGlobals`, `unstubEnvs`, `isolate`) and the pool sentence; keep "a test restores the global state it changes". Runner confirmed by #270 | `TSTEST-005` |
| TYPES-031 | a | language-agnostic | `core.md` (`core-kanon`) | no: already `language-agnostic`, rendered in `core.md` as TYPES-031 | `TYPES-031` (existing, no new id) |
| TYPES-032 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: the example (theme colors copied from `@theme` in `app/globals.css`) becomes a neutral copied constant | `TSTEST-006` |
| TYPES-033 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the check reads `.ai/rules/*.md` and the template guard test | none |
| TYPES-034 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the shared `QueryClient` test helper | none |
| TYPES-035 | b | nextjs (proposed: typescript) | `ts-tests.md` | yes: "services, stores, hooks, utils, schemas and metadata builders" becomes a neutral list of logic units | `TSTEST-007` |
| TYPES-036 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: names `vp check`, `vp staged`, `vp test`, Oxfmt and `next build`; rewrite as "a change passes every gate CI runs" with the gates named generically; the hook paragraph stays in nextjs-kanon (Vite+). #270 names the gates | `TSTOOL-001` |
| TYPES-037 | a | language-agnostic | `core.md` (`core-kanon`) | no: already `language-agnostic`, rendered in `core.md` as TYPES-037 | `TYPES-037` (existing, no new id) |
| TYPES-038 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the template guard-test rows for a new page or route | none |
| TYPES-039 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: drop the React Compiler rule list and the `eslint-disable` aside; keep "lint output stays clean" and "a disable names one rule and a reason after `--`". Check kept: Oxlint `--max-warnings 0` and `reportUnusedDisableDirectives` (options, not rules) | `TSTOOL-002` |
| TYPES-040 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: Storybook stories are optional | none |
| TOOLING-001 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: drop the STRUCT-032 reference; keep knip and its `knip.json` entry points | `TSTOOL-003` |
| TOOLING-002 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: "the `lint` block of `vite.config.ts`" becomes "the lint config"; keep the stale `.prettierrc` example | `TSTOOL-004` |
| TOOLING-003 | a | nextjs (proposed: typescript) | `ts-tooling.md` | no | `TSTOOL-005` |
| TOOLING-004 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: drop the Vite+ hook text (`vp config`, `.vite-hooks/`, the `staged` block of `vite.config.ts`); keep the `allowBuilds` rule. Assumes pnpm, which #270 confirms | `TSTOOL-006` |
| TOOLING-005 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: `@tanstack/eslint-plugin-query` guards TanStack Query hooks and loads as an Oxlint JS plugin | none |
| TOOLING-006 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: drop the Storybook and Vite+ families; the "exact specifiers" part lives in the Vite+ `catalog:` block of `pnpm-workspace.yaml` and is dropped with it; the kept rule is the grouped Dependabot updates for packages that peer-pin each other | `TSTOOL-007` |
| TOOLING-007 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: drop `tsconfig.scripts.json`, the `verbatimModuleSyntax` aside (TYPES-016) and the template guard; keep TypeScript scripts run with Node type stripping and `erasableSyntaxOnly`. Check (guard) reworded or dropped | `TSTOOL-008` |
| TOOLING-008 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: the rule text names project paths of this template, the `paths-ignore` list (`docs/`, `/*.md`, `.agents/`, `.claude/`), and it is dropped; keep least-privilege `permissions` and the shared typecheck and lint job as a neutral statement. Re-tag candidate: holds in any language, so #261 may take it into `core-kanon` instead | `TSTOOL-009` |
| TOOLING-009 | a | nextjs (proposed: typescript) | `ts-tooling.md` | no | `TSTOOL-010` |
| TOOLING-010 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: the `import { Metadata } from 'next'` example becomes a neutral one. Check kept: Oxlint `typescript/consistent-type-imports` | `TSTOOL-011` |
| TOOLING-011 | b | nextjs (proposed: typescript) | `ts-tooling.md` | yes: drop the `overrides` entry in `vite.config.ts` and the `app/`, `src/` folder list. Check kept: Oxlint `typescript/no-unnecessary-condition`, type-aware | `TSTOOL-012` |
| TOOLING-012 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the Storybook bundle `define` of `NEXT_PUBLIC_*` keys | none |
| DESIGN-001 | a | language-agnostic | `core.md` (`core-kanon`) | no: already `language-agnostic`, rendered in `core.md` as DESIGN-001 | `DESIGN-001` (existing, no new id) |
| DESIGN-002 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: the React layers `components/`, `hooks/`, `services/`, `store/`, `utils/` | none |
| DESIGN-003 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: drop the `src/features/<name>/` example path and the `@vitest-environment node` pragma (TYPES-019 stays in nextjs-kanon) | `TSDESIGN-001` |
| DESIGN-004 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: "query cache, store or props" becomes "shared data"; drop `utils/` and `src/lib/`. Check reworded: keep `readonly` and `tsc`; drop the React rule `react/immutability` | `TSDESIGN-002` |
| DESIGN-005 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: a status that gates UI actions; cites DATA-021 and ACCESS-007 | none |
| DESIGN-006 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: keep "convert once at the boundary"; drop the first-party-API premise (nextjs-kanon lists runtime validation as not proposed), the query `select` call and the client-side input limit. #270 decides runtime validation | `TSDESIGN-003` |
| DESIGN-007 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: "component, hook or util" becomes "function"; drop the query `select` reference. Check stays review only | `TSDESIGN-004` |
| DESIGN-008 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: drop `types/*.types.ts`, the dehydrated query cache and the server-to-client props boundary; keep "a plain type survives JSON" | `TSDESIGN-005` |
| DESIGN-009 | a | nextjs (proposed: typescript) | `ts-design.md` | no | `TSDESIGN-006` |
| DESIGN-010 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: drop `utils/`, `src/lib/env.ts` (DATA-042), browser storage and `window.location`; keep clock, randomness and environment as arguments; the server and browser time zone reason becomes a testing reason | `TSDESIGN-007` |
| DESIGN-011 | a | language-agnostic | `core.md` (`core-kanon`) | no: already `language-agnostic`, rendered in `core.md` as DESIGN-011 | `DESIGN-011` (existing, no new id) |
| DESIGN-012 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: the `NotFoundError` from `src/lib/apiErrors.ts` and `notFound()` example is Next.js; use a neutral one. Provisional id. Candidate for the `language-agnostic` scope: its fail-loudly half overlaps PHP-056 in `core.md` | `TSDESIGN-008` |
| DESIGN-013 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: drop the `queryFn` and `mutationFn` paragraph and DATA-025 and DATA-026 (TanStack Query, stay) | `TSDESIGN-009` |
| DESIGN-014 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: boolean props on a React component | none |
| DESIGN-015 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: Check cites the template guard-test row TYPES-015; point it at the reworded TYPES-015 Check | `TSDESIGN-010` |
| DESIGN-016 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: cites STRUCT-011 and STRUCT-012, the feature folder direction (see Open for the owner) | none |
| DESIGN-017 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: React 19 `ref` prop and `use(Context)` | none |
| DESIGN-018 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: a `metadata: string[]` display array printed by a card | none |
| DESIGN-019 | b | nextjs (proposed: typescript) | `ts-design.md` | yes: drop the `queryOptions` factory paragraph (TanStack Query) and the DESIGN-014 reference (component props, stays) | `TSDESIGN-011` |
| DESIGN-020 | c | nextjs | stays in `nextjs-kanon` | no, the rule stays: a render helper inside a React component | none |

### Totals

| bucket | rows |
|---|---|
| a | 11 |
| b | 37 |
| c | 24 |
| total | 72 |

| target | rows | a | b | c |
|---|---|---|---|---|
| `ts-types.md` | 13 | 3 | 10 | 0 |
| `ts-tests.md` | 7 | 0 | 7 | 0 |
| `ts-tooling.md` | 12 | 2 | 10 | 0 |
| `ts-design.md` | 11 | 1 | 10 | 0 |
| `core.md` (no new id) | 5 | 5 | 0 | 0 |
| stays in `nextjs-kanon` | 24 | 0 | 0 | 24 |
| total | 72 | 11 | 37 | 24 |

### Target ids

#### `ts-types.md` (`TS`), 13 ids

| target id | source id |
|---|---|
| `TS-001` | `TYPES-001` |
| `TS-002` | `TYPES-002` |
| `TS-003` | `TYPES-003` |
| `TS-004` | `TYPES-004` |
| `TS-005` | `TYPES-005` |
| `TS-006` | `TYPES-006` |
| `TS-007` | `TYPES-010` |
| `TS-008` | `TYPES-011` |
| `TS-009` | `TYPES-012` |
| `TS-010` | `TYPES-013` |
| `TS-011` | `TYPES-014` |
| `TS-012` | `TYPES-015` |
| `TS-013` | `TYPES-016` |

#### `ts-tests.md` (`TSTEST`), 7 ids

| target id | source id |
|---|---|
| `TSTEST-001` | `TYPES-021` |
| `TSTEST-002` | `TYPES-022` |
| `TSTEST-003` | `TYPES-026` |
| `TSTEST-004` | `TYPES-027` |
| `TSTEST-005` | `TYPES-030` |
| `TSTEST-006` | `TYPES-032` |
| `TSTEST-007` | `TYPES-035` |

#### `ts-tooling.md` (`TSTOOL`), 12 ids

| target id | source id |
|---|---|
| `TSTOOL-001` | `TYPES-036` |
| `TSTOOL-002` | `TYPES-039` |
| `TSTOOL-003` | `TOOLING-001` |
| `TSTOOL-004` | `TOOLING-002` |
| `TSTOOL-005` | `TOOLING-003` |
| `TSTOOL-006` | `TOOLING-004` |
| `TSTOOL-007` | `TOOLING-006` |
| `TSTOOL-008` | `TOOLING-007` |
| `TSTOOL-009` | `TOOLING-008` |
| `TSTOOL-010` | `TOOLING-009` |
| `TSTOOL-011` | `TOOLING-010` |
| `TSTOOL-012` | `TOOLING-011` |

#### `ts-design.md` (`TSDESIGN`), 11 ids

| target id | source id |
|---|---|
| `TSDESIGN-001` | `DESIGN-003` |
| `TSDESIGN-002` | `DESIGN-004` |
| `TSDESIGN-003` | `DESIGN-006` |
| `TSDESIGN-004` | `DESIGN-007` |
| `TSDESIGN-005` | `DESIGN-008` |
| `TSDESIGN-006` | `DESIGN-009` |
| `TSDESIGN-007` | `DESIGN-010` |
| `TSDESIGN-008` | `DESIGN-012` |
| `TSDESIGN-009` | `DESIGN-013` |
| `TSDESIGN-010` | `DESIGN-015` |
| `TSDESIGN-011` | `DESIGN-019` |

The five rules that go to `core.md` keep their ids: `TYPES-024`, `TYPES-031`, `TYPES-037`, `DESIGN-001` and `DESIGN-011`. The 24 rules that stay keep their `nextjs-kanon` ids.

### Row notes

- **`TYPES-016`**: in `nextjs-kanon` it keeps `verbatimModuleSyntax` and `exactOptionalPropertyTypes` off. The layer rule keeps the six flags listed in TYPES-016 and leaves those two to the stack skill. Open for review.
- **`TYPES-022` and `TOOLING-004`**: the Vite+ text stays in `nextjs-kanon`: the `vite-plus/test` import, the `vite-plus/prefer-vite-plus-imports` check, `vp config`, `.vite-hooks/` and the `staged` block of `vite.config.ts`. What is kept assumes Vitest (`vi.hoisted`) and pnpm (`allowBuilds`). #270 confirms the test runner and the package manager before the entries are written. The same assumption sits under `TYPES-021` and `TYPES-030` (Vitest).
- **`TOOLING-005`**: the rule stays in `nextjs-kanon`. Its plugin guards TanStack Query hooks, and its `Check:` loads the plugin as an Oxlint JS plugin.
- **`TYPES-027`**: the row assumes a Node project may also ship a guard test. If #270 says it will not, the row moves to stays.
- **`DESIGN-006`**: the layer rule keeps only "convert once at the boundary". The `nextjs-kanon` premise is a first-party typed API with no runtime validation (its `design-principles.md` lists runtime schema validation as not proposed). That premise does not hold for a backend that reads request bodies, so #270 decides validation.
- **`TOOLING-008`**: workflow least privilege holds in any language. It is mapped to `ts-tooling.md` because its scope tag today is `nextjs`. It is a re-tag candidate for `language-agnostic`; if it is re-tagged, it goes to #261 and `TSTOOL-009` stays reserved.
- **`DESIGN-012`**: its rule text is general and its fail-loudly half overlaps `PHP-056` in `core.md`. It is a candidate for the `language-agnostic` scope. It has the provisional id `TSDESIGN-008` so the ids of the rows after it are stable; if it is re-tagged, `TSDESIGN-008` stays reserved and is never reused.
- **`TYPES-036` and `TYPES-039`** sit in `types-and-tests.md` today and are tooling rules, so they target `ts-tooling.md` and take `TSTOOL-001` and `TSTOOL-002`.

### Checks that name Oxlint or a guard test

| source id | the `Check:` today | state |
|---|---|---|
| `TYPES-002` | Oxlint `typescript/no-explicit-any` | kept (version number dropped) |
| `TYPES-005` | Oxlint `typescript/consistent-type-definitions` | kept |
| `TYPES-021` | Oxlint `vitest/expect-expect`, `vitest/no-restricted-matchers` | kept, assumes Vitest |
| `TYPES-022` | Oxlint `typescript/unbound-method`, and `vite-plus/prefer-vite-plus-imports` | reworded: the Vite+ plugin is dropped |
| `TYPES-039` | Oxlint `--max-warnings 0`, `reportUnusedDisableDirectives` | kept (options, not rules) |
| `TOOLING-010` | Oxlint `typescript/consistent-type-imports` | kept |
| `TOOLING-011` | Oxlint `typescript/no-unnecessary-condition`, type-aware | kept |
| `DESIGN-004` | `tsc` on `readonly`; Oxlint `unicorn/no-array-sort`, `unicorn/no-array-reverse`, `react/immutability` | reworded: the React rule is dropped |
| `TOOLING-005` | Oxlint `@tanstack/query/*` rules through a JS plugin | the rule stays |
| `TYPES-015`, `DESIGN-015` | the template guard-test row `TYPES-015` | reworded or dropped |
| `TOOLING-007` | the template guard that every file under `scripts/` is `.ts` | reworded or dropped |
| `TYPES-027` | the template guard test fails on a stale allowlist entry | reworded with the row |
| `TYPES-029`, `TYPES-033`, `TYPES-038` | the template guard test | the rule stays |

### Open for the owner

The map keeps the draft assignment. These are the points where a reading of the rule text raises a question; none is decided here.

1. Bucket totals. The issue text of #268 sorted the rules a 46, b 12, c 14 at bbaa186 under looser definitions (it put `TYPES-022` and `TOOLING-004`, which name Vite+, in a). This map uses the stricter definitions above and counts a 11, b 37, c 24. c is larger because rules that depend on React, TanStack Query, Storybook, the feature folder layout or the template's guard tests stay in `nextjs-kanon`. The target counts are 13, 7, 12, 11, 5 and 24.
2. **`DESIGN-016`** stays, but its idea (imports point one way) holds in any TypeScript codebase. The text depends on `STRUCT-011` and `STRUCT-012`, which stay. A rule on the same idea could be written fresh for `node-kanon` (#270).
3. **`TYPES-008` and `TYPES-009`** stay, but a Node service that calls another API has the same nullable-field, id-type and cached-response exposure. Their text names the backend resource classes and the `apiClient` services of the frontend.
4. **`TYPES-036`** is nearly all Vite+ gate names. After rewording, `TSTOOL-001` is one short rule, "a change passes every gate CI runs", and #270 names the gates. It could be a `node-kanon` rule instead.
5. **`TOOLING-006`** is left with one idea once Storybook and the Vite+ family are dropped: packages that peer-pin each other move together, with grouped Dependabot updates. It may be too thin for a rule of its own.
6. **`TOOLING-008` and `DESIGN-012`** are re-tag candidates for `language-agnostic` (see the row notes). Moving them out leaves `TSTOOL-009` and `TSDESIGN-008` reserved.
7. **`TYPES-027`** moves to stays if #270 says a Node project ships no guard test.
8. #270 confirms Vitest and pnpm before the entries of `TYPES-021`, `TYPES-022`, `TYPES-030` and `TOOLING-004` are written.
9. `kanon-pr-audit` reads this layer in a Node.js, NestJS, Vue, Nuxt or other TypeScript project. A Next.js audit does not, because `nextjs-kanon` still holds the same rules under its own ids (#273).
