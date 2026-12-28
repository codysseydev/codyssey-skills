# TypeScript: types

How TypeScript code is typed: compiler settings, type declarations, type assertions and narrowing, and the types of data that comes from an API.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Strictness and API types

- `TS-001` **TypeScript strict mode stays on.** `tsconfig.json` sets `"strict": true`; do not loosen it. **MUST**.
  - Why: strict mode turns on the null checks and implicit-`any` errors the other typing rules rely on, and loosening it hides those errors in every file at once.
  - From: TYPES-001
- `TS-002` **No `any`, no implicit `any`.** Use `unknown` and narrow, or a real type. **MUST**.
  - Why: `any` switches off checking for every value it touches, so one untyped response spreads unchecked fields into each place that reads it.
  - Example: the first block breaks the rule, the second follows it.

    ```ts
    export function parse(input: string): any {
      return JSON.parse(input);
    }
    ```

    ```ts
    export function parse(input: string): unknown {
      return JSON.parse(input);
    }
    ```
  - Check: Oxlint `typescript/no-explicit-any`.
  - From: TYPES-002
- `TS-003` **Type every service response.** Pass the response type to the call, `http.get<OrderResponse>(...)`, and give the service function an explicit return type. Whenever the code reads the body, the call has a type argument. A call that ignores the body is exempt. **SHOULD**.
  - Why: an HTTP client's response is untyped unless the call names its type, so every field read from it escapes the type checker, as an `any` does under TS-002.
  - From: TYPES-003
- `TS-004` **Type API boundaries once.** Response and request shapes are declared once and imported; do not re-declare the shape inline where it is used. **SHOULD**.
  - Why: the code already restates each backend response in TypeScript and nothing checks that the two agree; a second inline copy can drift from both.
  - From: TYPES-004

## Declarations

- `TS-005` **Use `type` for object shapes.** Extend with an intersection (`type A = B & { ... }`); there is no exception for `interface ... extends`. Augmenting a global (`Window`, `Navigator`) inside `declare global` stays `interface`, with `// oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging only`. **SHOULD**.
  - Why: one form for every object shape ends the choice in review, and two `interface` declarations with one name merge silently where two `type` declarations fail to compile.
  - Example: the first block breaks the rule, the second follows it.

    ```ts
    interface LabelOptions {
      text: string;
    }

    export function caption({ text }: LabelOptions): string {
      return `<span>${text}</span>`;
    }
    ```

    ```ts
    type LabelOptions = {
      text: string;
    };

    export function caption({ text }: LabelOptions): string {
      return `<span>${text}</span>`;
    }

    declare global {
      // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging only
      interface Window {
        dataLayer: unknown[];
      }
    }
    ```
  - Check: Oxlint `typescript/consistent-type-definitions` set to `'type'`.
  - From: TYPES-005
- `TS-006` **Use an enum when the value set is meaningful and reused** (event names, states, categories the code switches on). An enum is declared once. A string union is fine for a short local set. A set is declared once: not as a union in one file and an enum in another. **SHOULD**.
  - Why: a set declared twice drifts when one copy gains a member, and the code that switches on the other copy never sees it.
  - From: TYPES-006

## Assertions and API data

- `TS-007` **Type assertions are for `as const`, brands and test fixtures.** In production code `as X` is allowed for `as const`, for a branded type, and inside the body of a type-guard function (a guard that checks `includes` on a readonly tuple needs `value as Status`). Everything else narrows with a type guard, a generic parameter, `satisfies` or a discriminated union. A non-null assertion `!` follows the same rule: do not use it where an earlier guard already narrows. `as unknown as` is for tests only. Exception, a correlated-union Record lookup: a table typed `{ [K in U['type']]: (s: Extract<U, { type: K }>) => R }` is dispatched with one cast at the lookup, `(table[u.type] as (s: U) => R)(u)`, because TypeScript cannot correlate `table[u.type]` with `u`. Keep it to that one site, guard unknown kinds with `Object.hasOwn` first, and comment the cast with `TS-007`. **SHOULD**.
  - Why: an assertion tells the compiler to stop checking, and `typescript/no-explicit-any` (TS-002) does not see `as`.
  - From: TYPES-010
- `TS-008` **A field that many resources share is declared once.** A field carried by several API resources (for example `slug`, or `created_at` and `updated_at`) is a small shared type, and is intersected into each resource type. A new such field is added in one place. This extends TS-004, which forbids re-declaring a response shape inline but not a field shared across shapes. **SHOULD**.
  - Why: a field declared by hand in many types changes in one of them and not the others, so its type drifts from resource to resource.
  - From: TYPES-011
- `TS-009` **A mapper does not invent data.** A function that maps an API response to an internal shape leaves an absent field absent (`undefined` or `null`). It does not fill in a placeholder name, description, count or flag. A function does not compare against a backend placeholder either: the mapper turns the sentinel into an absent value and the function tests for absence. **SHOULD**.
  - Why: an invented placeholder looks like real data, so the program shows a value the backend never sent and no later code can tell the two apart.
  - From: TYPES-012
- `TS-010` **An API response type is named for its resource.** `OrdersResponse`, `InvoiceResponse`, never `ApiResponse`, and it is not renamed with `as` on import to avoid a clash. **SHOULD**.
  - Why: a generic name clashes across modules, and the `as` rename that works around the clash gives one type two names.
  - From: TYPES-013
- `TS-011` **A list of enum values used with `.includes` is typed with the enum.** `OrderStatus[]` or `ReadonlySet<OrderStatus>`, not `string[]`. A `Record<string, X>` that maps each value to itself is a membership check too: test membership against the enum values and keep the enum type. **SHOULD**.
  - Why: a `string[]` widens the argument of `.includes`, so any string passes the check and a misspelled status compiles.
  - From: TYPES-014

## Narrowing and compiler flags

- `TS-012` **A `switch` that remains over a union or enum ends in a `never` check.** A kind that maps to a static value or a handler uses a `Record<Kind, handler>` typed by the union instead of a `switch` (TSDESIGN-010), so a new kind fails to compile. A helper may take the `never` value and return a fallback at run time instead of throwing. **MUST**.
  - Why: a `switch` with no exhaustive end still compiles when the union gains a member, so the new kind falls through unnoticed; the `never` check turns that into a compile error.
  - Check: a guard-test row in the repo's architecture test: a `switch` over a union or enum ends in a `never` check.
  - Source: The State Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-state-pattern
  - From: TYPES-015
- `TS-013` **Extra `tsconfig` flags are on.** `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noImplicitReturns`, `noUncheckedSideEffectImports`, `noUnusedParameters` and `noUncheckedIndexedAccess` are set. Prefix a parameter you must accept but do not read with `_`. `tsconfig.json` holds the flags and serves the build and type-aware lint. `scripts/` is type-checked too (TSTOOL-008). A guard that `noUncheckedIndexedAccess` needs never trips `typescript/no-unnecessary-condition` (TSTOOL-012). Unused locals are left to the `no-unused-vars` lint rule. **MUST**.
  - Why: each flag turns a class of run-time bug into a compile error; for example, `noUncheckedIndexedAccess` types `items[0]` as possibly `undefined`.
  - From: TYPES-016

## What is NOT a violation

- `as` inside a type-guard body, `as const`, a branded type, and `as unknown as` in a test (TS-007).
- A `declare global` augmentation of a built-in, for example `Window`, with a `-- declaration merging only` disable (TS-005).
