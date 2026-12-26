# Node: guard rows

The Vitest rows for the rules of this pack that Oxlint does not cover, or covers only in part, as text to copy into a project. A row is a pattern, an allowlist, a rule id and a fix over one shared helper.

## Where the test goes

A project has one guard test: `test/architectureRules.test.ts`, next to `src/`. Copy the `ts` blocks of this file into it in order, the helper first. In a Nest app, append the blocks of `guard-rows.md` in `nestjs-kanon` after them. The typecheck needs `@types/node`, and `node` in the `types` of the `tsconfig`.

Then run `vitest run test/architectureRules.test.ts`. If it reports no test files, the `include` of the Vitest config leaves the file out: add the path there.

## Allowlists

Every allowlist starts empty. TSTEST-004 in `typescript-kanon` sets how it changes: an exception is an entry with a reason beside the row, and the pattern stays as it is. An entry is `{ key: 'src/jobs/import.ts', reason: 'why this file may do it' }`. The key matches exactly and is never a glob. It is the file path, unless the failure prints another one, such as `(key: orders -> billing)`. One entry covers every violation with its key: a second `process.env` in that file, or every deep import between that pair of modules.

A row also fails when:

- an entry suppressed no violation, for example because the file was fixed or deleted;
- an entry has a blank reason;
- another row has the same id;
- its `files` globs match no file.

`except` lists the files where the rule allows the thing. It is part of the rule, not a place for exceptions.

## Rule ids

The rules that these rows check are not written yet. Each `id` is a placeholder of the form `<PREFIX>-xxx-<name>`. The issue that writes the rule replaces the whole string with the rule's id, here and in the rule's `Check:` line. Until then the placeholders differ per row, because two rows with one id fail.

## The helper

```ts
import { globSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { expect, it } from 'vitest';

type GuardRow = {
  id: string;
  files: string[];
  /** Globs where the rule itself allows the match. */
  except?: string[];
  pattern: RegExp;
  /** Returns the allowlist key of a violation, or null when the match is fine. Default: the file path. */
  judge?: (match: RegExpExecArray, file: string) => string | null;
  allowlist: { key: string; reason: string }[];
  fix: string;
};

const ROOT = join(import.meta.dirname, '..');
const SOURCE = ['src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'];

// Strings, templates and comments. The lookbehinds keep `://` and an escaped `/` in a regex literal
// from opening a comment.
const TOKEN =
  /(['"])(?:\\.|(?!\1)[^\\\n])*\1|`(?:\\[\s\S]|[^\\`])*`|(?<!\\)\/\*[\s\S]*?\*\/|(?<![:\\])\/\/.*/g;

/** Blanks the comments of a code file and lists its quoted strings. Any other file is plain text. */
function readSource(file: string): { text: string; quoted: [number, number][] } {
  const raw = readFileSync(join(ROOT, file), 'utf8');
  const quoted: [number, number][] = [];
  if (!/\.[cm]?[jt]sx?$/.test(file)) return { text: raw, quoted };
  const text = raw.replace(TOKEN, (token, quote: string | undefined, start: number) => {
    if (quote !== undefined) quoted.push([start, start + token.length]);
    return token.startsWith('/') ? token.replace(/[^\n]/g, ' ') : token;
  });
  return { text, quoted };
}

/** Matches a specifier after `from`, `import`, `import(` or `require(`. `specifier` is regex source. */
const importOf = (specifier: string): RegExp =>
  new RegExp(
    String.raw`\b(?:from|import|(?:import|require|getBuiltinModule)\s*\()\s*(['"\x60])(?<specifier>${specifier})\1`,
  );

/** The module a specifier points into, and the path inside that module. */
function moduleOf(specifier: string, file: string): { module: string; inside: string } | null {
  const path = specifier.startsWith('.') ? `${posix.dirname(file)}/${specifier}` : specifier;
  const [, module, inside = ''] =
    /(?:^|[/#@~])modules\/([^/]+(?=\/)|[^/.]+$)\/?(.*)$/.exec(posix.normalize(path)) ?? [];
  return module === undefined ? null : { module, inside };
}

const rowIds: string[] = [];

function guardRow({ id, files, except = [], pattern, judge, allowlist, fix }: GuardRow): void {
  rowIds.push(id);
  it(`${id} finds no violation`, () => {
    const problems: string[] = [];
    const suppressed = new Set<string>();
    const everyMatch = new RegExp(pattern, `${pattern.flags.replace('g', '')}g`);
    if (rowIds.filter((other) => other === id).length > 1) {
      problems.push(`${id} is the id of more than one row. Give each row its own id.`);
    }
    if (globSync(files, { cwd: ROOT }).length === 0) {
      problems.push(`${id} scans no file: ${files.join(', ')} matches nothing in ${ROOT}`);
    }
    for (const path of globSync(files, { cwd: ROOT, exclude: except }).sort()) {
      const file = path.replaceAll('\\', '/');
      const { text, quoted } = readSource(file);
      for (const match of text.matchAll(everyMatch)) {
        if (quoted.some(([start, end]) => match.index > start && match.index < end)) continue;
        const key = judge ? judge(match, file) : file;
        if (key === null) continue;
        if (allowlist.some((entry) => entry.key === key)) {
          suppressed.add(key);
          continue;
        }
        const line = text.slice(0, match.index).split('\n').length;
        const violation = `${id} ${file}:${line} ${match[0].replace(/\s+/g, ' ')}`.trim();
        const entry = key === file ? '' : ` (key: ${key})`;
        problems.push(`${violation}${entry}\n  Fix: ${fix}`);
      }
    }
    for (const { key, reason } of allowlist) {
      if (reason.trim() === '') problems.push(`${id} allowlist entry "${key}" has no reason.`);
      if (!suppressed.has(key)) {
        problems.push(
          `${id} allowlist entry "${key}" (${reason}) matches no violation: delete the entry.`,
        );
      }
    }
    expect(problems.join('\n')).toBe('');
  });
}
```

The rows read text, not a syntax tree. In a code file, comments are blanked and a match inside a quoted string is skipped. A comment or an error message may name a forbidden thing, except in the cases of the first limit below. The text of a template literal counts as code, since `${}` holds code. Every other file is read as plain text, so `files` can name a `package.json`.

These limits hold for every row:

- The reader can lose its place after a quote or a backtick in a regex literal (`/"/g`), after `//` or `/*` in a character class (`/[/*]/`), and after an apostrophe, `//` or `/*` in JSX text or in a template nested in another template. Code after it can be missed, and a comment or a string after it can be reported as code. Reword the comment or split the expression. Do not add an allowlist entry for it.
- A specifier that is not one literal is not seen: `import(path)` and `import('./a/' + name)`. Neither is a `require` made by `createRequire` under another name or called at once.
- A folder or file whose name starts with a dot is not scanned.

## A module is imported through its public entry

A module has two public files at its root. `index.ts` exports what other modules call: the facades, and in a Nest app the module class. `contracts.ts` exports the event classes, error classes, enums, types and any other class that another module names while its files load. A file loads when Node first runs it, so a class named in a decorator argument, in `extends` or in top-level code must be ready by then. `contracts.ts` and the files it exports from import no `index`, facade or module file.

Why two files: this pack uses ES modules. With one public file, a `billing` listener that imports an event of `orders`, while `orders` calls `billing`, makes the two `index` files import each other. Node can then stop at startup with `ReferenceError: Cannot access 'OrderPlaced' before initialization`.

A file that imports from another module names its `index` file, its folder, or its `contracts` file. The row scans all of `src/` except the entry point, so a re-export through `src/shared/` is a violation too. The allowlist is the list of allowed pairs: its key is `orders -> billing`, or `src/shared/money.ts -> billing` for a file outside `src/modules/`. The id comes from #276.

```ts
guardRow({
  id: 'NISO-xxx-public-entry',
  files: SOURCE,
  except: ['src/main.ts'],
  pattern: importOf('[^\'"`]+'),
  judge: (match, file) => {
    const target = moduleOf(match.groups?.specifier ?? '', file);
    const importer = moduleOf(file, file)?.module ?? file;
    if (target === null || target.module === importer) return null;
    return /^(?:(?:index|contracts)(?:\.\w+)?)?$/.test(target.inside)
      ? null
      : `${importer} -> ${target.module}`;
  },
  allowlist: [],
  fix: "Import from the other module's index or contracts file. Export a facade from index, and from contracts a class or type that other code needs while it loads, such as an event or error class.",
});
```

Misses: a load-time class, such as an event or error class, that `index.ts` exports: the import is allowed and the cycle comes back. A path alias that points straight at a module (`#billing/charge/x.js`), because the path holds no `modules/` segment. `vi.mock`, `vi.doMock` and `vi.importActual` with a string, though `vi.mock(import('...'))` is caught. Imports in `src/main.ts` and in `test/`, which the row does not scan. It also reports an npm package with a `modules/<name>/` folder in the specifier.

## The contracts file imports no entry file

`contracts.ts` and the files it exports from import no `index`, facade or module file. Only files named `src/modules/<module>/contracts.<ext>` are judged, and the row reports an import of the `index` file at the module root (also written as the module folder or `.`), and of a file named `*.facade.*` or `*.module.*` at any depth. The key is the file path. The `.facade` and `.module` suffixes are provisional: no node rule fixes them yet. The row reads every source file and judges the path, because `files: ['src/modules/*/contracts.*']` would fail with "scans no file" in a project that has no contracts file. The id comes from #276.

```ts
guardRow({
  id: 'NISO-xxx-contracts-imports',
  files: SOURCE,
  pattern: importOf('[^\'"`]+'),
  judge: (match, file) => {
    if (!/^src\/modules\/[^/]+\/contracts\.\w+$/.test(file)) return null;
    const target = moduleOf(match.groups?.specifier ?? '', file);
    if (target === null) return null;
    const entry = /^(?:index(?:\.\w+)?|(?:.*\/)?[^/]*\.(?:facade|module)(?:\.\w+)?)?$/;
    return entry.test(target.inside) ? file : null;
  },
  allowlist: [],
  fix: "Import from the file that declares it, or from the other module's contracts file. Move a class out of an index, facade or module file into its own file first.",
});
```

Misses: an event file behind `contracts.ts` that imports an `index` file, because only `contracts.ts` itself is read. `import/no-cycle` reports it when it closes a cycle (see the next section). A path alias that points straight at a module (`#billing/index.js`).

## Import cycles

A row judges one import at a time, and a cycle only shows in the graph of all imports. The rows above can all pass on an app that stops at startup because of a cycle. The project turns on Oxlint `import/no-cycle`. It also reports a cycle that happens to start today, because the order of the imports decides whether Node crashes. When it reports a cycle, move the class that closes it into its own file, export it from the owning module's `contracts.ts` and import it from there. If two modules need each other's facades, publish an event instead. Oxlint leaves the rule off by default. Add `import` to the `plugins` list of `.oxlintrc.json` and turn the rule on. The `plugins` list replaces the default one, so keep the plugins you already have (Oxlint turns on `typescript`, `unicorn` and `oxc` by default). Naming the rule without the `import` plugin does nothing and prints no warning:

```json
{
  "plugins": ["typescript", "unicorn", "oxc", "import"],
  "rules": { "import/no-cycle": "error" }
}
```

Misses: with `verbatimModuleSyntax` on, `import { type X } from '../orders/index.js'` still loads the file, because tsc emits `import {} from '../orders/index.js'`. The rule skips it by default (its option `ignoreTypes` is `true`), so a cycle made of it goes unreported. `export { type X } from` is the same: tsc emits `export {} from`. Write `import type { X }`, as TSTOOL-011 in `typescript-kanon` asks, which tsc erases. Oxlint `typescript/no-import-type-side-effects` is off by default. When it is on it reports `import { type X }`, but not `export { type X } from`. A cycle through `import { type X, Y }` is reported, since `Y` is a value.

## The environment is read in the config module

`process.env` is read only under `src/config/`. Tests are exempt, since TSTEST-005 lets a test set a variable and restore it. The id comes from #276.

```ts
const ENV_READ = /\bprocess\s*!?(?:\s*\??\.\s*env\b|\s*(?:\?\.\s*)?\[\s*['"`]env['"`])/;
const ENV_DESTRUCTURED =
  /\{(?:[^{}]|\{[^{}]*\}){0,200}\benv\b(?:[^{}]|\{[^{}]*\}){0,200}\}\s*(?:=|from)\s*(?:(?:await\s+import|require)\s*\(\s*)?['"]?(?:node:|globalThis\.)?process\b(?!-)/;

guardRow({
  id: 'NISO-xxx-process-env',
  files: SOURCE,
  except: ['src/config/**', 'src/**/tests/**', 'src/**/*.{test,spec}.*'],
  pattern: new RegExp(`${ENV_READ.source}|${ENV_DESTRUCTURED.source}`),
  allowlist: [],
  fix: 'Read the variable in src/config/ and pass the typed value to this code.',
});
```

Misses: a read through another name, after `const p = process` or `import p from 'node:process'`. `Reflect.get(process, 'env')`, `process[name]` and `(process as NodeJS.Process).env`. `const { env }: NodeJS.Process = process`, and a destructuring with more than 200 characters on one side of `env`. It also reports the words `process.env` in the text of a template literal, and a test helper that is neither in `tests/` nor named `*.test.*` or `*.spec.*`.

## The ORM is imported in persistence files

An ORM or query-builder package, or a subpath such as `drizzle-orm/pg-core`, is imported only in persistence files. No rule of the pack fixes the names in `PERSISTENCE_FILES` yet. The persistence rules (#278) settle them and fill the id. With these names the row reports a migration, a data source or a generated client that lives in another folder under `src/`.

```ts
const ORM_PACKAGES = [
  'typeorm',
  'drizzle-orm',
  '@prisma/client',
  '@prisma/orm-[\\w-]+',
  'kysely',
  'knex',
  'objection',
  'sequelize',
  'sequelize-typescript',
  'mongoose',
  '@mikro-orm/(?:core|decorators|sql|knex|postgresql|mysql|mariadb|sqlite|libsql|mssql|mongodb)',
];
const PERSISTENCE_FILES = ['src/**/persistence/**', 'src/**/*.repository.*', 'src/**/*.entity.*'];

guardRow({
  id: 'NPERS-xxx-orm-import',
  files: SOURCE,
  except: PERSISTENCE_FILES,
  pattern: importOf(`(?:${ORM_PACKAGES.join('|')})(?:/[^'"\`]*)?`),
  allowlist: [],
  fix: 'Move the query into a persistence file and call its repository from here.',
});
```

Misses: a package that is not in `ORM_PACKAGES`, such as the driver `pg` or an npm alias. A generated client imported by a relative path. An ORM type that a persistence file re-exports.

## Tests run on Vitest

No file imports `node:test` or `node:test/reporters`. The row scans `test/` as well as `src/`, this guard test included. The id comes from #281.

```ts
guardRow({
  id: 'NTEST-xxx-node-test',
  files: [...SOURCE, 'test/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  pattern: importOf('node:test(?:/[^\'"`]*)?'),
  allowlist: [],
  fix: 'Import describe, it, expect and vi from vitest.',
});
```

Misses: a test file outside `src/` and `test/`. `process.getBuiltinModule` under another name, though a direct call is caught.

## The inspector listens on loopback only

An `--inspect` flag names no host, or a loopback host: `localhost`, `127.0.0.1` or `[::1]` (NSEC-004). Whoever reaches the inspector port can run any code in the process. The row covers `--inspect`, `--inspect-brk`, `--inspect-wait` and `--inspect-port`, and `--debug-port`, the second name of the last one. It does not decide whether a command is for production: that part of the rule is review. `START_FILES` lists the files that hold start commands, and the next row uses it too. Add a file of your project that holds one, such as a `Procfile` or the Dockerfile of a workspace package. A development container that needs `0.0.0.0`, with its port published on `127.0.0.1` of the host, is an allowlist entry with that reason.

```ts
const START_FILES = [
  'package.json',
  'Dockerfile{,.*}',
  '{docker-,}compose*.{yml,yaml}',
  'scripts/**/*.{sh,ts,mts,cts,js,mjs,cjs}',
];

guardRow({
  id: 'NSEC-004',
  files: START_FILES,
  // The lookbehind skips a `#` comment of a shell, YAML or Docker file.
  pattern:
    /(?<!(?:^|\s)#.*)--(?:inspect(?:[-_](?:brk|wait))?=["'\\]*|(?:inspect|debug)[-_]port(?:=["'\\]*|["',\s]+))(?!(?:\d+|(?:localhost|127\.0\.0\.1|\[::1\])(?::[^\s"'`\\,]*)?)(?![^\s"'`\\,;&|)]))[^\s"'`\\,]+/,
  allowlist: [],
  fix: 'Remove the host from the flag, so that the inspector listens on 127.0.0.1. A production command has no --inspect flag at all.',
});
```

Misses: a flag inside a quoted string of a code file, such as `execArgv: ['--inspect=0.0.0.0']`, and a call of `inspector.open()` with a host. A start command in a file that `START_FILES` does not list, or in a dot folder such as `.github/`. It also reports a flag whose host or bare port comes from a variable, such as `--inspect=${DEBUG_PORT}`: write `--inspect=127.0.0.1:${DEBUG_PORT}`.

## The insecure HTTP parser is off

No code sets `insecureHTTPParser` to anything but `false` or `httpValidation` to `'insecure'`, and no command passes `--insecure-http-parser` (NSEC-007). With that parser, Node accepts a request that a proxy in front can read as two.

```ts
guardRow({
  id: 'NSEC-007',
  files: [...START_FILES, ...SOURCE],
  pattern:
    /(?<!(?:^|\s)#.*)--insecure[-_]http[-_]parser\b|(?:(["'])insecureHTTPParser\1|\binsecureHTTPParser)\]?\s*(?::|=(?![=>]))(?!\s*(?:false|boolean)\b)|(?:(["'])httpValidation\2|\bhttpValidation)\]?\s*(?::|=(?![=>]))\s*["'`]insecure["'`]/,
  allowlist: [],
  fix: 'Remove the option or the flag. Fix the peer that sends the bad headers, or talk to it from a separate process.',
});
```

Misses: the shorthand `{ insecureHTTPParser }`, and an `httpValidation` value that comes from a variable or a condition. The flag inside a quoted string of a code file. A command in a file that `START_FILES` does not list, or in a dot folder such as `.github/`.

## The supply-chain defaults of pnpm stay on

None of the six pnpm settings that turn off a check on a dependency before it is installed is set (NSEC-021). The row reads a key at the start of a line of `pnpm-workspace.yaml`, and a `PNPM_CONFIG_*` variable or a pnpm flag in `package.json` and the other `START_FILES`.

```ts
guardRow({
  id: 'NSEC-021',
  files: [...START_FILES, 'pnpm-workspace.yaml'],
  // In order: a setting that must not be true, one that must not be false, an age of 0, a flag without a value.
  pattern:
    /(?<!(?:^|\s)#.*)(?:(?:^["']?|\bpnpm_config_|--(?:config\.)?)(?:(?:dangerously[-_]?allow[-_]?all[-_]?builds|trust[-_]?lockfile)["']?(?:\s*[:=]\s*|\s+)["'\\]*true\b|(?:strict[-_]?dep[-_]?builds|block[-_]?exotic[-_]?subdeps|minimum[-_]?release[-_]?age[-_]?strict)["']?(?:\s*[:=]\s*|\s+)["'\\]*false\b|minimum[-_]?release[-_]?age["']?(?:\s*[:=]\s*|["',\s]+)["'\\]*0+(?![\w.]))|--(?:config\.)?(?:dangerously-?allow-?all-?builds|trust-?lockfile)(?![-\w=.]))/im,
  allowlist: [],
  fix: 'Delete the setting. Allow one install script with allowBuilds, and one urgent version with minimumReleaseAgeExclude.',
});
```

Misses: a CI workflow, since `.github/` is a dot folder, and any other file that `START_FILES` does not list. A variable or flag inside a quoted string of a code file. The global pnpm config. A workspace file whose top-level keys are indented or written as one `{ }` map.
