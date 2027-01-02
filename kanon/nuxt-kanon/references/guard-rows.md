# Nuxt: guard rows

The Vitest row for the Nuxt rule that Oxlint covers only in part, as text to copy into a project.

## Where the row goes

The row uses the helper of `vue-kanon`. Copy the `ts` blocks of `../../vue-kanon/references/guard-rows.md` into `test/architectureRules.test.ts` first, then append the `ts` block of this file. The allowlists, the id placeholders and the limits of the helper are described there and hold here. Two rows with one id fail.

The component name row of the Vue file does not fit a Nuxt app: see its section there.

`nuxt typecheck` does not read `test/`, and `types` in the root `tsconfig.json` changes nothing, because that file only points to the generated ones. Add the file in `nuxt.config.ts`. The path starts at `.nuxt/`:

```js
export default defineNuxtConfig({
  typescript: {
    nodeTsConfig: {
      include: ['../test/architectureRules.test.ts'],
      compilerOptions: { types: ['node'] },
    },
  },
});
```

## Server code reads settings through the runtime config

Code in `server/` reads a setting with `useRuntimeConfig`, not from `process.env`. Nuxt fills `runtimeConfig` from the `NUXT_` environment variables when the server starts, and converts and types the values (https://nuxt.com/docs/4.x/guide/going-further/runtime-config, read 2026-12-27). `nuxt.config.ts` is outside `server/` and may read a value at build time, but not a private one that ends up in the build (`NUXTSRV-012`). Tests are exempt, since TSTEST-005 in `typescript-kanon` lets a test set a variable and restore it: files named `*.test.*` or `*.spec.*`, and folders named `test`, `tests` or `__tests__`. The rule is `NUXTSRV-010`.

Oxlint `node/no-process-env` does not replace this row: it misses `const { env } = process` and `import { env } from 'node:process'`. It does cover `app/`, which the row leaves out: the helper reads a `.vue` file as plain text and would report `process.env` in a comment or in page text.

The row lists `nuxt.config.*` in `files` and in `except`. That file is never judged. Without it, the row would fail with "scans no file" in a frontend-only app, which has no `server/` folder.

```ts
const ENV_READ = /\bprocess\s*!?(?:\s*\??\.\s*env\b|\s*(?:\?\.\s*)?\[\s*['"`]env['"`])/;
const ENV_DESTRUCTURED =
  /\{(?:[^{}]|\{[^{}]*\}){0,200}\benv\b(?:[^{}]|\{[^{}]*\}){0,200}\}\s*(?:=|from)\s*(?:(?:await\s+import|require)\s*\(\s*)?['"]?(?:node:|globalThis\.)?process\b(?!-)/;

guardRow({
  id: 'NUXTSRV-010-process-env',
  files: ['{server,layers/*/server}/**/*.{ts,mts,cts,js,mjs,cjs}', 'nuxt.config.*'],
  except: [
    'nuxt.config.*',
    '**/node_modules/**',
    '**/{test,tests,__tests__}/**',
    '**/*.{test,spec}.*',
  ],
  pattern: new RegExp(`${ENV_READ.source}|${ENV_DESTRUCTURED.source}`),
  allowlist: [],
  fix: 'Declare the setting under runtimeConfig in nuxt.config.ts, set it with a NUXT_ variable, and read it with useRuntimeConfig(event).',
});
```

Misses: a read in `app/` or `shared/`, and `import.meta.env` anywhere. A route in a folder named `test`, such as `server/api/test/ping.get.ts`. A server file that imports a module outside `server/` that reads the environment. A read through another name, after `const p = process` or `import p from 'node:process'`. `Reflect.get(process, 'env')`, `process[name]` and `(process as NodeJS.Process).env`. It also reports `process.env.NODE_ENV`: use `import.meta.dev`. And it reports the words `process.env` in the text of a template literal.

## Row index

| Row | Files scanned | Rule area | Row id |
|---|---|---|---|
| `process.env` in server code | `server/`, also in a layer | server | `NUXTSRV-010-process-env` |

A rule that has a row here names it in its `Check:` line.
