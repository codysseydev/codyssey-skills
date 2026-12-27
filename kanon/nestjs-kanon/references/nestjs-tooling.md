---
paths:
  - 'package.json'
  - 'tsconfig*.json'
  - 'nest-cli.json'
  - '.oxlintrc.json'
  - 'vitest.config.*'
---

# NestJS: tooling

What `nest new` generates measured against the canon: TypeScript and decorator metadata, the build, lint and format.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## What `nest new` generates

`nest new shop --package-manager pnpm --no-observe` starts the project. What it writes, seen with `@nestjs/cli` 12.1.0 on 2026-12-27, and what the canon makes of it:

| generated | canon |
|---|---|
| an ES module, Vitest, Oxlint and Prettier | kept, with the settings of "Config to copy"; the generated `.prettierrc` is deleted |
| `typescript` 6 and `@types/node` 24 | 7.x (NTOOL-013) and 26.x (NTOOL-012) |
| scripts with `nest build` and `nest start` | NESTTOOL-005 and NESTTOOL-006 |
| `strictPropertyInitialization: false` | removed (NESTTOOL-004) |
| `incremental: true` | removed (NESTTOOL-006) |
| `vitest/globals` in `types`, `globals: true`, `.spec.ts` files, a second Vitest config for e2e tests | removed (NESTTEST-003, NESTTEST-007) |
| `typescript/no-explicit-any` off | on (NTOOL-006) |
| the sample controller, service and their tests | deleted, because `AppModule` has no controller (NESTMOD-004) |
| `@nestjs/mau` and the script `nest deploy` | removed, unless the project deploys with that service |
| `AGENTS.md` and the upstream skills | kept; the clash list in `SKILL.md` says which of their conventions do not hold |

- `NESTTOOL-001` **A new app is brought to the canon before its first feature.** The first change after `nest new` applies the table above and the files of "Config to copy", and it passes all the gates (TSTOOL-001). **MUST**.
  - Why: with `strictPropertyInitialization` off and `any` allowed, each feature adds code that a later change has to repair together with the setting.
  - Source: NestJS documentation, First steps https://docs.nestjs.com/first-steps
  - From: NTOOL-001
- `NESTTOOL-002` **No `@nestjs/observe` unless the project chose it.** It is the client of a hosted product. An app that did not choose it has no `@nestjs/observe` dependency, no `ObserveModule` in `AppModule`, no `instrument` option in `src/main.ts` and no Observe section in `AGENTS.md`. The flag `--no-observe` of `nest new` leaves out the code and the dependency. The Observe sections that it still writes to `AGENTS.md` and `README.md` are deleted by hand. **SHOULD NOT**.
  - Why: the generated `AppModule` reads the keys from `process.env` with a made-up default, which NISO-014 forbids, and the generated `AGENTS.md` tells an agent to ask the user to link the app to the service. Where the app sends its errors and traces is the project's decision.
  - Source: NestJS documentation, Observability https://docs.nestjs.com/observability/overview
  - From: new

## TypeScript and decorator metadata

- `NESTTOOL-003` **`tsconfig.json` turns on decorators and their metadata, and leaves `erasableSyntaxOnly` out.** The Nest form of NTOOL-001 and the exception to NTOOL-002: `experimentalDecorators` and `emitDecoratorMetadata` are on. The exception covers decorators and constructor parameter properties. An `enum` and a `namespace` with runtime code stay out, as NTOOL-002 says. The other options of NTOOL-001 hold. `rewriteRelativeImportExtensions` stays on for the files in `scripts/`, which Node runs from source and which import each other with `.ts` (TSTOOL-008). Those files still need `erasableSyntaxOnly`, so a project with a `scripts/` folder adds `scripts/tsconfig.json` with the option on, and the `typecheck` script also runs `tsc -p scripts/tsconfig.json`. **MUST**.
  - Why: Nest reads the classes of the constructor parameters from the metadata. Without it the app still starts, every parameter without `@Inject()` is `undefined`, and the first request fails. `tsx` and the type stripping of Node emit no metadata.
  - Check: `tsc` reports a parameter decorator when `experimentalDecorators` is missing (TS1206). The endpoint tests of NTEST-007 fail without `emitDecoratorMetadata`. `tsc -p scripts/tsconfig.json` reports an `enum`, a `namespace` or a parameter property in a script (TS1294). Review covers `enum` and `namespace` in `src/`.
  - Source: TSConfig reference, emitDecoratorMetadata https://www.typescriptlang.org/tsconfig/emitDecoratorMetadata.html
  - From: NTOOL-002
- `NESTTOOL-004` **`strictPropertyInitialization` stays on.** It comes with `strict` (TS-001), and the line that `nest new` writes to turn it off is deleted. A column of an ORM entity is written `id!: string` or `declare id: string`, because the ORM fills it. So is a field of a DTO class in a project that keeps class-validator (NESTHTTP-005), which the pipe fills. No other class uses `!` on a field. **MUST**.
  - Why: with the option off, a class with `private limit: CreditLimit;` that nothing assigns passes `tsc` and throws a `TypeError` in the first request that reads it. With the option on, `tsc` reports TS2564.
  - Check: the `tsc` option `strictPropertyInitialization`, through `strict`. Review covers a `!` in another class.
  - Source: TSConfig reference, strictPropertyInitialization https://www.typescriptlang.org/tsconfig/strictPropertyInitialization.html
  - From: new

## Build

- `NESTTOOL-005` **`tsc` 7 builds the app, not `nest build`.** The build is `tsc -p tsconfig.build.json`, with the one TypeScript of NTOOL-013. `nest build` and `nest start` are not used, and neither is the plugin of `@nestjs/swagger` or `@nestjs/graphql` that runs inside them. `tsc` copies no other files, so a template or a JSON file that the app reads at run time is copied by a second command in the `build` script, where the CLI had its `assets` option. `nest generate` works and may be used. This rule ends when a released `@nestjs/cli` builds with TypeScript 7: https://github.com/nestjs/nest-cli/pull/3820 is the change to wait for. **MUST**.
  - Why: `@nestjs/cli` 12.1.0 stops with an error when the project has TypeScript 7, with the `tsc` builder and with SWC, because TypeScript 7 no longer offers the compiler API that the CLI calls. A build with the CLI's own TypeScript 6 would compile the code with another major than the one that checks it. `tsc` 7 emits the decorator metadata, and the built app starts and injects its classes.
  - Source: Announcing TypeScript 7.1 https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/
  - From: NTOOL-004
- `NESTTOOL-006` **Every build starts from an empty `dist/`, and `incremental` is off.** The script is `rm -rf dist && tsc -p tsconfig.build.json`. **MUST**.
  - Why: `tsc` does not remove the output of a file that was deleted or renamed. An old migration in `dist/` still matches the glob of NESTPERS-007 and runs. With `incremental` on, `tsc` finds its state file outside `dist/`, sees no change, and writes nothing after the folder was removed, with exit code 0.
  - Source: TSConfig reference, incremental https://www.typescriptlang.org/tsconfig/incremental.html
  - From: new
- `NESTTOOL-007` **`src/main.ts` stops with exit code 0 on SIGTERM, and the start test runs the built file.** The Nest form of NTOOL-011 and NREL-011. `enableShutdownHooks(['SIGTERM'], { useProcessExit: true })` lets Nest close the server, wait for the open requests, close the database and exit with 0. A timer ends the process with 1 at the deadline from config. `test/start.test.ts` of `node-kanon` starts `dist/main.js`, and the `test` script builds first. **MUST**.
  - Why: without the option Nest ends the process with the signal again, so the exit code is not 0 and the start test fails. Nest has no deadline of its own: with a request that never ends, the process runs until the platform kills it. Without the build in the `test` script, the start test runs an older `dist/`.

    ```ts
    // src/main.ts
    import { NestFactory } from '@nestjs/core';
    import { AppModule } from './app.module.js';
    import { CONFIG, type Config } from './config/config.js';

    const app = await NestFactory.create(AppModule);
    const config = app.get<Config>(CONFIG);

    process.once('SIGTERM', () => {
      setTimeout(() => process.exit(1), config.shutdownDeadlineInMs).unref();
    });
    app.enableShutdownHooks(['SIGTERM'], { useProcessExit: true });

    await app.listen(config.port);
    ```
  - Check: the named test `test/start.test.ts`, with `['dist/main.js']` in place of `['src/main.ts']`.
  - Source: NestJS documentation, Lifecycle events https://docs.nestjs.com/fundamentals/lifecycle-events#application-shutdown; the option `useProcessExit` in the source of 12.7.6 https://github.com/nestjs/nest/blob/v12.7.6/packages/common/interfaces/shutdown-hooks-options.interface.ts
  - From: NTOOL-011

## Lint and format

- `NESTTOOL-008` **`typescript/consistent-type-imports` is off in a Nest project.** This is the exception to TSTOOL-011 that NESTMOD-006 needs. `verbatimModuleSyntax` still makes `tsc` report a `type` that is imported without `import type` (TS1484). **MUST**.
  - Why: the rule reports each class that is only named as a constructor parameter type, although `emitDecoratorMetadata` is on. `oxlint --fix` then writes `import type`, `tsc` passes, and the app does not start: "Nest can't resolve dependencies". With the rule off, a class that is used only as a type may keep a plain import, which costs one import at run time.
  - Check: `oxlint --print-config` lists the rule as `allow`.
  - Source: Oxlint, typescript/consistent-type-imports https://oxc.rs/docs/guide/usage/linter/rules/typescript/consistent-type-imports.html
  - From: new
- `NESTTOOL-009` **`.oxlintrc.json` also lists the Nest bans.** The Nest form of NTOOL-006: `no-restricted-properties` holds the four `useGlobal...` names of NESTHTTP-002, and the list of `no-restricted-imports` gets `@nestjs/cqrs` (NESTHAND-003), `@jest/globals` and `jest` (NESTTEST-007). `dist` is in `ignorePatterns` and in `.prettierignore`. **MUST**.
  - Why: an override replaces the options of a rule and does not add to them, so a second `no-restricted-imports` in an override drops the packages of NISO-011 for those files.
  - Check: no gate checks this. Review compares the output of `oxlint --print-config`.
  - Source: Oxlint, Configuration https://oxc.rs/docs/guide/usage/linter/config.html
  - From: NTOOL-006
- `NESTTOOL-010` **No `@darraghor/eslint-plugin-nestjs-typed`.** ESLint is not installed (NTOOL-006), and this plugin does not come back through `jsPlugins` of Oxlint. **MUST**.
  - Why: the plugin checks class-validator DTO classes, which this pack replaces with schemas, and its peer range stops below TypeScript 6.1.
  - Source: the plugin's repository https://github.com/darraghoriordan/eslint-plugin-nestjs-typed
  - From: NTOOL-006

## Config to copy

These files replace the ones of the same name in "Config to copy" of `node-kanon`. `.prettierrc.json`, `.nvmrc`, `packageManager`, `engines` and `devEngines` are taken from there.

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
    "rewriteRelativeImportExtensions": true,
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src", "test", "scripts", "vitest.config.ts"]
}
```

`scripts/tsconfig.json`, only in a project that has a `scripts/` folder. Its `typecheck` script is then `tsc --noEmit && tsc -p scripts/tsconfig.json`:

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": { "erasableSyntaxOnly": true },
  "include": ["."]
}
```

`tsconfig.build.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "sourceMap": true,
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"],
  "exclude": ["src/**/tests/**"]
}
```

`nest-cli.json`, which only `nest generate` reads:

```json
{
  "collection": "@nestjs/schematics",
  "sourceRoot": "src",
  "generateOptions": { "spec": false }
}
```

`.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript", "unicorn", "oxc", "import", "node", "vitest"],
  "env": {
    "node": true
  },
  "categories": {
    "correctness": "error"
  },
  "options": {
    "typeAware": true,
    "denyWarnings": true,
    "reportUnusedDisableDirectives": "error"
  },
  "ignorePatterns": ["node_modules", "dist"],
  "rules": {
    "typescript/no-explicit-any": "error",
    "typescript/consistent-type-definitions": ["error", "type"],
    "typescript/consistent-type-imports": "off",
    "typescript/no-unnecessary-condition": "error",
    "vitest/no-restricted-matchers": [
      "error",
      {
        "toBeDefined": "Assert the exact value.",
        "toBeTruthy": "Assert the exact value.",
        "toBeFalsy": "Assert the exact value."
      }
    ],
    "unicorn/no-array-sort": [
      "error",
      {
        "allowExpressionStatement": false
      }
    ],
    "unicorn/no-array-reverse": [
      "error",
      {
        "allowExpressionStatement": false
      }
    ],
    "import/no-commonjs": "error",
    "typescript/no-require-imports": "error",
    "import/no-cycle": "error",
    "typescript/no-import-type-side-effects": "error",
    "typescript/unbound-method": "error",
    "typescript/no-floating-promises": [
      "error",
      {
        "ignoreVoid": false
      }
    ],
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
    "node/no-sync": [
      "error",
      {
        "allowAtRootLevel": true
      }
    ],
    "node/handle-callback-err": "error",
    "unicorn/no-process-exit": "error",
    "import/no-dynamic-require": [
      "error",
      {
        "esmodule": true
      }
    ],
    "unicorn/no-new-buffer": "error",
    "vitest/no-import-node-test": "error",
    "vitest/valid-title": [
      "error",
      {
        "allowArguments": true
      }
    ],
    "no-restricted-imports": [
      "error",
      "awilix",
      "inversify",
      "tsyringe",
      "typedi",
      "@nestjs/cqrs",
      "@jest/globals",
      "jest"
    ],
    "no-restricted-properties": [
      "error",
      {
        "property": "useGlobalPipes",
        "message": "Register an APP_PIPE provider in src/app.module.ts."
      },
      {
        "property": "useGlobalGuards",
        "message": "Register an APP_GUARD provider in src/app.module.ts."
      },
      {
        "property": "useGlobalInterceptors",
        "message": "Register an APP_INTERCEPTOR provider in src/app.module.ts."
      },
      {
        "property": "useGlobalFilters",
        "message": "Register an APP_FILTER provider in src/app.module.ts."
      }
    ],
    "no-extend-native": "error",
    "no-prototype-builtins": "error",
    "prefer-object-has-own": "error"
  },
  "overrides": [
    {
      "files": ["test/architectureRules.test.ts"],
      "rules": {
        "unicorn/no-array-sort": "off"
      }
    },
    {
      "files": ["src/main.ts", "src/config/**", "scripts/**", "**/*.test.ts"],
      "rules": {
        "node/no-sync": "off"
      }
    },
    {
      "files": ["src/main.ts", "scripts/**"],
      "rules": {
        "unicorn/no-process-exit": "off"
      }
    }
  ]
}
```

`.prettierignore`:

```text
dist
pnpm-lock.yaml
```

The scripts of `package.json`. `pnpm dev` compiles on every save and restarts the app:

```json
{
  "scripts": {
    "build": "rm -rf dist && tsc -p tsconfig.build.json",
    "start": "node --enable-source-maps dist/main.js",
    "dev": "pnpm build && pnpm run \"/^dev:/\"",
    "dev:compile": "tsc -p tsconfig.build.json --watch --preserveWatchOutput",
    "dev:serve": "node --watch --enable-source-maps dist/main.js",
    "typecheck": "tsc --noEmit",
    "lint": "oxlint",
    "format": "prettier --check .",
    "test": "pnpm build && vitest run",
    "migrate": "typeorm migration:run -d dist/persistence/migration-data-source.js"
  }
}
```
