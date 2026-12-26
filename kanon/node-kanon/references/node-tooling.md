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
  - Why: Node ignores `tsconfig.json`, so a looser option hides a crash. `import { Order } from './order.ts'`, where `Order` is only a type, passes `tsc` without `verbatimModuleSyntax` and stops Node with "does not provide an export named 'Order'". The `.ts` extension in that import is what Node needs. `tsc` accepts it only because `rewriteRelativeImportExtensions` is on; without that option it reports TS5097 on every such import. `exactOptionalPropertyTypes` rejects a Zod `.optional()` field passed to a function that takes `{ note?: string }`.
  - Check: review reads `tsconfig.json`, because `tsc` does not report a missing option such as `types` or `verbatimModuleSyntax`. The options that are set then report the code through `tsc --noEmit`.
  - Source: Node.js, Modules: TypeScript https://nodejs.org/api/typescript.html
  - From: new
- `NTOOL-002` **Only syntax that Node can erase.** `erasableSyntaxOnly` is on, so the code has no `enum`, no parameter property and no `namespace` with runtime code. Decorators are out too. Where TS-006 asks for an enum, write an `as const` object and a union type of the same name: `export const OrderStatus = { Paid: 'paid' } as const;` with `export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];`. `nestjs-kanon` overrides this rule, because Nest needs decorators and parameter properties. **MUST**.
  - Why: Node runs a `.ts` file by blanking out its types, and an enum is code. `enum OrderStatus { Paid = 'paid' }` passes Vitest and stops Node with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`.
  - Check: the `tsc` option `erasableSyntaxOnly`, which does not report a decorator. The start test of NTOOL-011 reports a decorator only in a file that loads at startup.
  - Source: TSConfig reference, erasableSyntaxOnly https://www.typescriptlang.org/tsconfig/erasableSyntaxOnly.html
  - From: new

## ESM

- `NTOOL-003` **The package is an ES module.** `package.json` sets `"type": "module"`, and the code uses `import` and `export`, never `require` or `module.exports`. **MUST**.
  - Why: `module.exports = { total }` in a `.ts` file passes `tsc` and Vitest and stops Node with a `ReferenceError`.
  - Check: Oxlint `import/no-commonjs` reports `module.exports` and a top-level `require`. Oxlint `typescript/no-require-imports` reports a `require(...)` call anywhere, also inside a function or an `if`. Neither rule reports `require.resolve` or `createRequire`. With `verbatimModuleSyntax` on, `tsc` reports a missing `"type": "module"` (TS1287 on `export const`, TS1295 on most other imports and exports).
  - Source: Node.js, Modules: Packages, "type" https://nodejs.org/api/packages.html#type
  - From: new
- `NTOOL-004` **Node runs the source.** The app starts with `node src/main.ts`, and with `node --watch src/main.ts` in development. There is no build step, and no `tsx`, `ts-node` or `nodemon`. A package that ends up copied under `node_modules`, published to npm or deployed with `pnpm deploy`, is built, because Node strips no types there. `nestjs-kanon` differs: Node cannot run decorators, so a Nest app is built first. **SHOULD**.
  - Why: there is no second copy of the code to keep in step. A stack trace names the line in `src/` without source maps, and the image holds the files that were reviewed. With `rewriteRelativeImportExtensions` on, `tsc` can emit a `dist/` later with no relative import to edit. A `#` alias needs a new target before that `dist/` runs. `tsc` rewrites the extension in an `import`, an `export ... from` and a dynamic `import()` with a literal. It does not rewrite `new URL('./x.ts', import.meta.url)`, `import.meta.resolve('./x.ts')` or a `Worker` built on such a URL, so a package that is built first changes those by hand.
  - Source: Node.js, Modules: TypeScript https://nodejs.org/api/typescript.html
  - From: new
- `NTOOL-005` **A relative import names the file that exists, extension included.** Write `../billing/index.ts`, never `../billing/index.js`, `../billing/index` or the folder. `tsconfig.json` has no `paths`. An alias is a `#` entry under `imports` in `package.json` whose target carries the extension, such as `"#modules/*": "./src/modules/*.ts"`. A Nest app that is built first may import `.js`. **MUST**.
  - The examples of `typescript-kanon` write relative imports without an extension, as in `'./mailer'`, because that pack also covers code that a bundler resolves. In a Node backend the same import is `'./mailer.ts'`.
  - Why: `./total.js` next to `total.ts` passes `tsc`, Oxlint and Vitest, and Node stops with `ERR_MODULE_NOT_FOUND`.
  - Check: guard-test row `NTOOL-005` for a `.js` specifier. `tsc` reports a missing extension (TS2835) and a folder (TS2834). The message of TS2835 suggests `.js`, so do not follow that hint. Review covers `paths`.
  - Source: Node.js, Modules: TypeScript https://nodejs.org/api/typescript.html
  - From: new

## Lint and format

- `NTOOL-006` **`.oxlintrc.json` turns on every Oxlint rule the canon names.** `oxlint --print-config` lists every Oxlint rule that a `Check:` line or `guard-rows.md` names, in this pack or in `typescript-kanon`, as `deny`, with the options and overrides given there. The `correctness` category is an error, and any other rule, and any rule with an option, goes under `rules`. `plugins` lists `typescript`, `unicorn`, `oxc`, `import`, `node` and `vitest`, because the list replaces Oxlint's default. `options.denyWarnings` makes a warning fail the run (TSTOOL-002). A rule that a `Check:` line names only to say that it is not used or not enough, such as `no-await-in-loop` in NPERS-003 or `node/no-process-env` in NISO-014, is exempt: the rule would also report loops or files that the pack allows. ESLint is not installed. **MUST**.
  - Why: Oxlint skips a rule whose plugin is not listed and prints nothing. With `unicorn` missing, `unicorn/no-array-sort` under `rules` lets `return names.sort()` pass with exit 0.
  - Check: no gate checks this. Review compares the output of `oxlint --print-config`. A rule whose plugin is missing is absent, and a type-aware rule is listed even when `typeAware` is off.
  - Source: Oxlint, Plugins https://oxc.rs/docs/guide/usage/linter/plugins.html
  - From: new
- `NTOOL-007` **Type-aware linting is on wherever Oxlint runs.** `.oxlintrc.json` sets `options.typeAware` to `true`, so the editor, the local run and CI agree, and `oxlint-tsgolint` is a dev dependency. **MUST**.
  - Why: with it off, `orders.save(order)` without `await` passes with exit 0 and no message, although `typescript/no-floating-promises` is on. The rule of TSTOOL-012 is skipped the same way.
  - Check: Oxlint `typescript/no-floating-promises`, type-aware. With the option on and no type-aware backend installed, Oxlint exits 1.
  - Source: Oxlint, Type-Aware Linting https://oxc.rs/docs/guide/usage/linter/type-aware.html
  - From: new
- `NTOOL-008` **Prettier formats every file, and CI checks it.** `prettier --check .` is one of the gates of TSTOOL-001. `.prettierrc.json` sets `singleQuote` and `printWidth: 100`, the style the guard rows are written in. `pnpm-lock.yaml` is in `.prettierignore`, because pnpm writes that file. **MUST**.
  - Why: without the check, an editor that formats on save mixes layout changes into a pull request that is about something else.
  - Check: `prettier --check .`
  - Source: Prettier, CLI https://prettier.io/docs/cli
  - From: new

## pnpm

- `NTOOL-009` **`packageManager` names one exact pnpm version.** The root `package.json` holds, for example, `"packageManager": "pnpm@12.31.0"`. CI and the Dockerfile read that field and name no pnpm version of their own. Corepack is not used. `devEngines.packageManager` is not set, because pnpm then ignores the field without a message. `pmOnFail` is not set either, because `ignore` and `warn` run whatever version is installed. **MUST**.
  - Why: pnpm switches itself to the version in the field, so every machine resolves dependencies the same way. It ignores a range such as `pnpm@^12.0.0` without a message and runs whatever version is installed.
  - Check: guard-test row `NTOOL-009` for the field and for `devEngines.packageManager`. Review covers `pmOnFail`, the workflow and the Dockerfile.
  - Source: pnpm, package.json https://pnpm.io/package_json
  - From: new
- `NTOOL-010` **CI installs from the committed lockfile.** `pnpm-lock.yaml` is committed. CI and the image build run `pnpm install --frozen-lockfile`, with the flag written out. **MUST**.
  - Why: pnpm turns the flag on in CI only when a lockfile is there. When the file is missing, `CI=true pnpm install` picks new versions, writes a lockfile and exits 0.
  - Check: `pnpm install --frozen-lockfile` fails on a missing or a stale lockfile. It tests the lockfile, not the flag, so review reads the workflow and the Dockerfile for the flag.
  - Source: pnpm, pnpm install https://pnpm.io/cli/install
  - From: new

## CI

- `NTOOL-011` **One test starts the app with Node.** The gates of TSTOOL-001 in a Node backend are `tsc --noEmit`, `oxlint`, `prettier --check .` and `vitest run`, which includes the guard test. `test/start.test.ts` starts `node src/main.ts` as a child process, with a free port in the environment. It waits for an HTTP answer, sends SIGTERM and expects exit code 0. `src/main.ts` closes the server on SIGTERM, because without a handler Node reports a signal and no exit code. A Nest app starts its built entry file instead. **MUST**.
  - Why: Vitest transforms the source itself, so a green suite does not show that Node can load it. A decorator passes `tsc`, Oxlint and Vitest and stops Node with a `SyntaxError`.
  - Check: the named test `test/start.test.ts`, which "Config to copy" holds.
  - Source: Vite, Features, TypeScript https://vite.dev/guide/features.html#typescript
  - From: new

## Version pins

- `NTOOL-012` **Node is pinned to 26, and pnpm stops on another major.** This is the Node form of TSTOOL-005 and TSTOOL-010. `.nvmrc` holds `26`, `engines.node` is `26.x`, `devEngines.runtime` is `{ "name": "node", "version": "26.x", "onFail": "error" }`, and `@types/node` is 26.x. **MUST**.
  - Why: with `engines.node` alone, pnpm prints a warning on Node 24 and carries on. `devEngines.runtime` without `onFail` adds no message of its own. With `onFail: "error"`, `pnpm install` and `pnpm run` stop with `ERR_PNPM_BAD_RUNTIME_VERSION`, so a CI job that installs Node from `.nvmrc` fails when `.nvmrc` and `package.json` disagree.
  - Check: pnpm, through `devEngines.runtime` with `onFail` set to `error`. Review covers `@types/node`.
  - Source: pnpm, package.json https://pnpm.io/package_json
  - From: new
- `NTOOL-013` **TypeScript is 7.x, with no 6.x beside it.** `package.json` lists one `typescript`, at 7.x. An npm alias to 6.x counts as a second one. **MUST**.
  - Why: the two majors accept different configs. `baseUrl` with `ignoreDeprecations: "6.0"` passes `tsc` 6 and stops `tsc` 7 with TS5102, so an editor on one major and CI on the other disagree about the same file. The TypeScript 7 announcement describes running 6 and 7 side by side for tools that need the 6.x API, such as typescript-eslint, and this pack uses no such tool.
  - Source: Announcing TypeScript 7.0 https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/
  - From: new

## Config to copy

The files below hold the settings that the rules above name, for a new project. The file `test/architectureRules.test.ts` is not here: its blocks are in `guard-rows.md`.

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

`.oxlintrc.json`, with the rules that `typescript-kanon` and this file name and that `correctness` does not turn on or that need an option. It also lists every rule that `guard-rows.md` and the other files of this pack name, with their options and overrides, so a straight copy passes NTOOL-006. A rule that a later entry names is added to it in the same change as the entry. The `node/no-sync` override is off for the entry point, the config folder, scripts and tests, as NREL-001 says, and `unicorn/no-process-exit` is off for the entry point and scripts, as NREL-011 says. `env.node` is on because `no-global-assign` knows `fetch` and `process` only with it. `ignorePatterns` keeps Oxlint out of `node_modules` in a folder with no `.gitignore`. The first override is there because the shared helper of the guard test sorts a fresh array with `.sort()`.

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript", "unicorn", "oxc", "import", "node", "vitest"],
  "env": { "node": true },
  "categories": { "correctness": "error" },
  "options": {
    "typeAware": true,
    "denyWarnings": true,
    "reportUnusedDisableDirectives": "error"
  },
  "ignorePatterns": ["node_modules"],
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
    "unicorn/no-array-sort": ["error", { "allowExpressionStatement": false }],
    "unicorn/no-array-reverse": ["error", { "allowExpressionStatement": false }],
    "import/no-commonjs": "error",
    "typescript/no-require-imports": "error",
    "import/no-cycle": "error",
    "typescript/no-import-type-side-effects": "error",
    "typescript/unbound-method": "error",
    "typescript/no-floating-promises": ["error", { "ignoreVoid": false }],
    "typescript/no-misused-promises": "error",
    "typescript/return-await": ["error", "error-handling-correctness-only"],
    "typescript/only-throw-error": "error",
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/no-unsafe-argument": "error",
    "vitest/expect-expect": "error",
    "no-unused-vars": "error",
    "no-empty": "error",
    "no-empty-function": "error",
    "preserve-caught-error": "error",
    "node/no-sync": ["error", { "allowAtRootLevel": true }],
    "node/handle-callback-err": "error",
    "unicorn/no-process-exit": "error",
    "import/no-dynamic-require": ["error", { "esmodule": true }],
    "unicorn/no-new-buffer": "error",
    "vitest/no-import-node-test": "error",
    "vitest/valid-title": ["error", { "allowArguments": true }],
    "no-restricted-imports": ["error", "awilix", "inversify", "tsyringe", "typedi"],
    "no-extend-native": "error",
    "no-prototype-builtins": "error",
    "prefer-object-has-own": "error"
  },
  "overrides": [
    {
      "files": ["test/architectureRules.test.ts"],
      "rules": { "unicorn/no-array-sort": "off" }
    },
    {
      "files": ["src/main.ts", "src/config/**", "scripts/**", "**/*.test.ts"],
      "rules": { "node/no-sync": "off" }
    },
    {
      "files": ["src/main.ts", "scripts/**"],
      "rules": { "unicorn/no-process-exit": "off" }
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

`.prettierignore`:

```text
pnpm-lock.yaml
```

`.nvmrc`:

```text
26
```

The fields of `package.json`:

```json
{
  "type": "module",
  "packageManager": "pnpm@12.31.0",
  "engines": {
    "node": "26.x"
  },
  "devEngines": {
    "runtime": {
      "name": "node",
      "version": "26.x",
      "onFail": "error"
    }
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

`test/start.test.ts`, the start test of NTOOL-011. It needs `src/main.ts` to read `PORT` and to stop on SIGTERM as NREL-011 says. An app that needs more variables to start, such as a database URL, gets them in the `env` of the test as well. When the app never answers or never stops, the test fails after 20 seconds, and `onTestFinished` kills the child so that `vitest run` can exit. Without a SIGTERM listener, Node ends the child with the signal and the exit code is `null`, so the test fails:

```ts
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';

async function freePort(): Promise<number> {
  const probe = createServer().listen(0);
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  if (address === null || typeof address === 'string') throw new Error('No TCP port');
  return address.port;
}

it('starts with Node, answers and stops on SIGTERM', { timeout: 20_000 }, async () => {
  const port = await freePort();
  const app = spawn(process.execPath, ['src/main.ts'], {
    cwd: join(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port) },
    stdio: 'inherit',
  });
  onTestFinished(() => {
    app.kill('SIGKILL');
  });
  const exited = new Promise<number | null>((resolve) => {
    app.once('exit', (code) => resolve(code));
  });
  let status = 0;
  while (status === 0 && app.exitCode === null) {
    status = await fetch(`http://127.0.0.1:${port}/`).then(
      (response) => response.status,
      () => 0,
    );
    if (status === 0) await sleep(50);
  }
  app.kill('SIGTERM');
  const code = await exited;
  expect({ answered: status > 0, code }).toEqual({ answered: true, code: 0 });
});
```

The dev dependencies are `typescript`, `@types/node`, `oxlint`, `oxlint-tsgolint`, `prettier` and `vitest`.
