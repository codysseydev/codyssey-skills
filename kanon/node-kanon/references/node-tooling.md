---
paths:
  - 'package.json'
  - 'pnpm-workspace.yaml'
  - 'pnpm-lock.yaml'
  - 'tsconfig*.json'
  - '.nvmrc'
  - '.github/**'
  - 'scripts/**'
  - '.oxlintrc.json'
  - '.prettierrc*'
  - 'prettier.config.*'
  - '.prettierignore'
  - 'vitest.config.*'
  - 'src/**/*.ts'
  - 'test/**/*.ts'
  - 'Dockerfile*'
---

# Node: tooling

Tooling of a Node.js backend: TypeScript config, ESM, lint and format, pnpm, CI and version pins.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## TypeScript config

- `NTOOL-001` **`tsconfig.json` matches how Node loads the code.** Next to `strict` (TS-001) and the flags of TS-013 it sets `module: nodenext`, `target: esnext`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`, `noEmit` and `types: ["node"]`. `module: nodenext` also sets `moduleResolution`. `exactOptionalPropertyTypes` stays off. **MUST**.
  - Why: Node ignores `tsconfig.json`, so a looser option hides a crash. `import { Order } from './order.ts'`, where `Order` is only a type, passes `tsc` without `verbatimModuleSyntax` and stops Node with "does not provide an export named 'Order'". `exactOptionalPropertyTypes` rejects a Zod `.optional()` field passed to a function that takes `{ note?: string }`.
  - Check: the `tsc` options named above, run by `tsc --noEmit`.
  - Source: Node.js, Modules: TypeScript https://nodejs.org/api/typescript.html
  - From: new
- `NTOOL-002` **Only syntax that Node can erase.** `erasableSyntaxOnly` is on, so the code has no `enum`, no parameter property and no `namespace` with runtime code. Decorators are out too. Where TS-006 asks for an enum, write an `as const` object and a union type of the same name. `nestjs-kanon` overrides this rule, because Nest needs decorators and parameter properties. **MUST**.
  - Why: Node runs a `.ts` file by blanking out its types, and an enum is code. `enum OrderStatus { Paid = 'paid' }` passes Vitest and stops Node with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`. The form that runs is `export const OrderStatus = { Paid: 'paid' } as const;` with `export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];`.
  - Check: the `tsc` option `erasableSyntaxOnly`. It does not report a decorator. The start test of NTOOL-011 does.
  - Source: TSConfig reference, erasableSyntaxOnly https://www.typescriptlang.org/tsconfig/erasableSyntaxOnly.html
  - From: new

## ESM

- `NTOOL-003` **The package is an ES module.** `package.json` sets `"type": "module"`, and the code uses `import` and `export`, never `require` or `module.exports`. **MUST**.
  - Why: `module.exports = { total }` in a `.ts` file passes `tsc` and Vitest and stops Node with a `ReferenceError`.
  - Check: Oxlint `import/no-commonjs`. With `verbatimModuleSyntax` on, `tsc` reports a missing `"type": "module"` (TS1287).
  - Source: Node.js, Modules: Packages, "type" https://nodejs.org/api/packages.html#type
  - From: new
- `NTOOL-004` **Node runs the source.** The app starts with `node src/main.ts`, and with `node --watch src/main.ts` in development. There is no build step, and no `tsx`, `ts-node` or `nodemon`. A package published to npm is built, because Node strips no types under `node_modules`. `nestjs-kanon` differs: Node cannot run decorators, so a Nest app is built first. **SHOULD**.
  - Why: there is no second copy of the code to keep in step. A stack trace names the line in `src/` without source maps, and the image holds the files that were reviewed. With `rewriteRelativeImportExtensions` on, `tsc` can emit a `dist/` later with no relative import to edit.
  - Source: Node.js, Modules: TypeScript https://nodejs.org/api/typescript.html
  - From: new
- `NTOOL-005` **A relative import ends in `.ts`.** It names the file that exists: `../billing/index.ts`, never `../billing/index.js`, `../billing/index` or the folder. `tsconfig.json` has no `paths`. An alias is a `#` entry under `imports` in `package.json` whose target carries the extension, such as `"#modules/*": "./src/modules/*.ts"`. A Nest app that is built first may import `.js`. **MUST**.
  - Why: `./total.js` next to `total.ts` passes `tsc`, Oxlint and Vitest, and Node stops with `ERR_MODULE_NOT_FOUND`.
  - Check: guard-test row `NTOOL-005` for a `.js` specifier. `tsc` reports a missing extension (TS2835) and a folder (TS2834).
  - Source: Node.js, Modules: TypeScript https://nodejs.org/api/typescript.html
  - From: new

## Lint and format

- `NTOOL-006` **`.oxlintrc.json` turns on every Oxlint rule the canon names.** The `correctness` category is an error. A rule that a `Check:` line names, in this pack or in `typescript-kanon`, and that `correctness` lacks, is listed under `rules`. `plugins` lists `typescript`, `unicorn`, `oxc`, `import` and `vitest`, because the list replaces Oxlint's default. Add `node` only with a rule that needs it. `options.denyWarnings` makes a warning fail the run, the config form of `--max-warnings 0` in TSTOOL-002. ESLint is not installed. **MUST**.
  - Why: Oxlint skips a rule whose plugin is not listed and prints nothing. With `unicorn` missing, `unicorn/no-array-sort` under `rules` lets `return names.sort()` pass with exit 0.
  - Check: `oxlint --print-config` shows the rules in effect. A rule whose plugin is missing is not in it.
  - Source: Oxlint, Plugins https://oxc.rs/docs/guide/usage/linter/plugins.html
  - From: new
- `NTOOL-007` **Type-aware linting is on wherever Oxlint runs.** `.oxlintrc.json` sets `options.typeAware` to `true`, so the editor, the local run and CI agree, and `oxlint-tsgolint` is a dev dependency. **MUST**.
  - Why: with it off, `orders.save(order)` without `await` passes with exit 0 and no message, although `typescript/no-floating-promises` is on. The rule of TSTOOL-012 is skipped the same way.
  - Check: Oxlint `typescript/no-floating-promises`, type-aware. With the option on and `oxlint-tsgolint` missing, Oxlint exits 1.
  - Source: Oxlint, Type-Aware Linting https://oxc.rs/docs/guide/usage/linter/type-aware.html
  - From: new
- `NTOOL-008` **Prettier formats every file, and CI checks it.** `prettier --check .` is one of the gates of TSTOOL-001. `.prettierrc.json` sets `singleQuote` and `printWidth: 100`, the style the guard rows are written in. `pnpm-lock.yaml` is in `.prettierignore`, because pnpm writes that file. **MUST**.
  - Why: without the check, an editor that formats on save mixes layout changes into a pull request that is about something else.
  - Check: `prettier --check .`
  - Source: Prettier, CLI https://prettier.io/docs/cli
  - From: new

## pnpm

- `NTOOL-009` **`packageManager` names one exact pnpm version.** The root `package.json` holds, for example, `"packageManager": "pnpm@12.31.0"`. CI and the Dockerfile read that field and name no pnpm version of their own. Corepack is not used. **MUST**.
  - Why: pnpm switches itself to the version in the field, so every machine resolves dependencies the same way. It ignores a range such as `pnpm@^12.0.0` without a message and runs whatever version is installed.
  - Check: guard-test row `NTOOL-009`.
  - Source: pnpm, package.json https://pnpm.io/package_json
  - From: new
- `NTOOL-010` **CI installs from the committed lockfile.** `pnpm-lock.yaml` is committed. CI and the image build run `pnpm install --frozen-lockfile`, with the flag written out. **MUST**.
  - Why: pnpm turns the flag on in CI only when a lockfile is there. When the file is missing, `CI=true pnpm install` picks new versions, writes a lockfile and exits 0.
  - Check: `pnpm install --frozen-lockfile` fails on a missing or a stale lockfile.
  - Source: pnpm, pnpm install https://pnpm.io/cli/install
  - From: new

## CI

- `NTOOL-011` **One test starts the app with Node.** The gates of TSTOOL-001 in a Node backend are `tsc --noEmit`, `oxlint`, `prettier --check .` and `vitest run`, which includes the guard test. In that suite `test/start.test.ts` starts `node src/main.ts` as a child process, waits until the HTTP edge answers, stops it with SIGTERM, and fails on an exit code other than 0. A Nest app starts its built entry file instead. **MUST**.
  - Why: Vitest transforms the source itself, so a green suite does not show that Node can load it. A decorator passes `tsc`, Oxlint and Vitest and stops Node with a `SyntaxError`.
  - Check: the named test `test/start.test.ts`.
  - Source: Vite, Features, TypeScript https://vite.dev/guide/features.html#typescript
  - From: new

## Version pins

- `NTOOL-012` **Node is pinned to 26, and pnpm stops on another major.** This is the Node form of TSTOOL-005 and TSTOOL-010. `.nvmrc` holds `26`, `engines.node` is `26.x`, `devEngines.runtime` is `{ "name": "node", "version": "26.x", "onFail": "error" }`, and `@types/node` is 26.x. **MUST**.
  - Why: with `engines.node` alone, pnpm prints a warning on Node 24 and carries on. `devEngines.runtime` without `onFail` prints nothing at all. With `onFail: "error"`, `pnpm install` and `pnpm run` stop with `ERR_PNPM_BAD_RUNTIME_VERSION`, so CI also fails when `.nvmrc` and `package.json` disagree.
  - Check: pnpm, through `devEngines.runtime` with `onFail` set to `error`.
  - Source: pnpm, package.json https://pnpm.io/package_json
  - From: new
- `NTOOL-013` **TypeScript is 7.x, with no 6.x beside it.** `package.json` lists one `typescript`, at 7.x, and no tool that needs the compiler API of 6.x, such as typescript-eslint. **MUST**.
  - Why: the two majors accept different configs. `baseUrl` with `ignoreDeprecations: "6.0"` passes `tsc` 6 and stops `tsc` 7 with TS5102, so an editor on one major and CI on the other disagree about the same file.
  - Source: Announcing TypeScript 7.0 https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/
  - From: new

## Config to copy

The four files below hold the settings of the rules above for a new project.

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "strict": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "noImplicitReturns": true,
    "noUncheckedSideEffectImports": true,
    "noUnusedParameters": true,
    "noUncheckedIndexedAccess": true,
    "module": "nodenext",
    "target": "esnext",
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "rewriteRelativeImportExtensions": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src", "test", "scripts", "vitest.config.ts"]
}
```

`.oxlintrc.json`, with the rules that `typescript-kanon` and this file name and that `correctness` does not turn on. The other files of this pack add their own rules in their `Check:` lines. The override is there because the shared helper of the guard test sorts a fresh array with `.sort()`.

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript", "unicorn", "oxc", "import", "vitest"],
  "categories": { "correctness": "error" },
  "options": {
    "typeAware": true,
    "denyWarnings": true,
    "reportUnusedDisableDirectives": "error"
  },
  "rules": {
    "typescript/no-explicit-any": "error",
    "typescript/consistent-type-definitions": ["error", "type"],
    "typescript/consistent-type-imports": "error",
    "typescript/no-unnecessary-condition": "error",
    "vitest/no-restricted-matchers": [
      "error",
      {
        "toBeDefined": "Assert the exact value.",
        "toBeTruthy": "Assert the exact value.",
        "toBeFalsy": "Assert the exact value."
      }
    ],
    "unicorn/no-array-sort": "error",
    "unicorn/no-array-reverse": "error",
    "import/no-commonjs": "error"
  },
  "overrides": [
    {
      "files": ["test/architectureRules.test.ts"],
      "rules": { "unicorn/no-array-sort": "off" }
    }
  ]
}
```

`.prettierrc.json`:

```json
{
  "singleQuote": true,
  "printWidth": 100
}
```

The fields of `package.json`:

```json
{
  "type": "module",
  "packageManager": "pnpm@12.31.0",
  "engines": { "node": "26.x" },
  "devEngines": {
    "runtime": { "name": "node", "version": "26.x", "onFail": "error" }
  },
  "scripts": {
    "start": "node src/main.ts",
    "dev": "node --watch src/main.ts",
    "typecheck": "tsc --noEmit",
    "lint": "oxlint",
    "format": "prettier --check .",
    "test": "vitest run"
  }
}
```
