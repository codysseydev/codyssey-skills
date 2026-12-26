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

The `id` of a row is the id of the rule that the row checks, such as `NARCH-001`. The rules are in the `node-*.md` files of this pack. A row whose rule is not written yet is not added: it waits for its rule. Two rows with one id fail.

## The helper

```ts
import { globSync, readFileSync, statSync } from 'node:fs';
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

/** The regular files that match. A glob such as `Dockerfile*` also matches a folder, and a folder cannot be read. */
const listFiles = (patterns: string[], exclude: string[] = []): string[] =>
  globSync(patterns, { cwd: ROOT, exclude })
    .filter((path) => statSync(join(ROOT, path), { throwIfNoEntry: false })?.isFile() === true)
    .sort();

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
    if (listFiles(files).length === 0) {
      problems.push(`${id} scans no file: ${files.join(', ')} matches nothing in ${ROOT}`);
    }
    for (const path of listFiles(files, except)) {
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
- The rows that read every specifier (NISO-002, NISO-007, NISO-009 and NARCH-011) do not see a specifier with a space in it. They also miss an import that follows a string ending in `from` or `import` with no space between them: `log('comes from',import('./x.ts'))`. Prettier adds that space.
- The import rows do not see `import.meta.resolve('...')` or `new Worker(new URL('...', import.meta.url))`.
- A folder or file whose name starts with a dot is not scanned.
- A folder under `src/` that is a symbolic link is not followed, so the files inside it are not scanned. A link that points nowhere is skipped. A link to a file is scanned.

## A slice has one handler

Every slice has exactly one handler (NARCH-001). A folder under `src/modules/` that holds an entry file (`*.http.*`, `*.consumer.*`, `*.cli.*`, or `*.controller.*` in a Nest app) or a handler file (`*.handler.*`) holds exactly one handler file. A listener is not judged, because a Nest app may keep several beside one use case. The key is the folder, so a folder with two handlers prints two lines and needs one entry.

```ts
guardRow({
  id: 'NARCH-001',
  files: SOURCE,
  pattern: /^/,
  judge: (_match, file) => {
    if (!/^src\/modules\/.+\.(?:http|consumer|cli|controller|handler)\.\w+$/.test(file))
      return null;
    const folder = posix.dirname(file);
    const handlers = globSync('*', { cwd: join(ROOT, folder) }).filter((name) =>
      /\.handler\.\w+$/.test(name),
    );
    return handlers.length === 1 ? null : folder;
  },
  allowlist: [],
  fix: 'Give each use case its own folder with its entry file and one handler file.',
});
```

Misses: a slice without tests or without a schema. A slice whose only entry is a listener and that has no handler. Two handler classes in one file. A handler or an entry in a file with another name. It also reports an entry file at the module root that serves several slices, and a second class in a file named `*.handler.*`, such as a Nest event handler next to the handler of the use case. The same goes for an outbound adapter named `*.http.*` in a concept folder: name it for the outside system (NARCH-002).

## Folders have business names

Below the module root no folder is named after a file type or a layer (NARCH-002). The module name itself is not judged, and neither is a folder inside `tests/`. The key is the folder, so one entry covers every file in it.

```ts
const TYPE_FOLDERS = [
  'commands',
  'common',
  'constants',
  'consumers',
  'controllers',
  'dtos?',
  'enums',
  'errors',
  'events',
  'exceptions',
  'handlers',
  'helpers',
  'infrastructure',
  'interfaces',
  'lib',
  'listeners',
  'mappers',
  'middlewares?',
  'models',
  'presentation',
  'queries',
  'routes',
  'schemas',
  'services',
  'types',
  'use-cases',
  'utils?',
  'validators',
];

guardRow({
  id: 'NARCH-002',
  files: SOURCE,
  pattern: /^/,
  judge: (_match, file) =>
    new RegExp(
      `^src/modules/[^/]+/(?:(?!tests/)[^/]+/)*?(?:${TYPE_FOLDERS.join('|')})(?=/)`,
      'i',
    ).exec(file)?.[0] ?? null,
  allowlist: [],
  fix: 'Move each file to the slice that uses it, or to a folder named for the domain concept.',
});
```

Misses: a type name that is not in the list, such as `repositories` or `entities`, which belong in `persistence/` (NPERS-001). A singular name such as `service` or `event`, because it can be a business word. `application`, `domain` and `jobs` for the same reason. It also reports a name that is a business word in this module, such as `events` in a ticket shop, `presentation` or `infrastructure`: add an allowlist entry.

## A module is imported through its public entry

A module has two public files at its root (NISO-002). `index.ts` exports what other modules call: the facades, and in a Nest app the module class (NISO-007). `contracts.ts` exports the event classes, error classes, value sets, types and any other class that another module names while its files load. A file loads when Node first runs it, so a class named in a decorator argument, in `extends` or in top-level code must be ready by then.

Why two files: this pack uses ES modules. With one public file, a `billing` listener that imports an event of `orders`, while `orders` calls `billing`, makes the two `index` files import each other. Node can then stop at startup with `ReferenceError: Cannot access 'OrderPlaced' before initialization`.

A file that imports from another module names its `index` file, its folder, or its `contracts` file. The row scans all of `src/` except the composition root `src/app.ts`, so a re-export through `src/shared/` is a violation too. The allowlist is the list of allowed pairs: its key is `orders -> billing`, or `src/shared/money.ts -> billing` for a file outside `src/modules/`.

```ts
guardRow({
  id: 'NISO-002',
  files: SOURCE,
  except: ['src/app.ts'],
  pattern: importOf('[^\'"`\\s]+'),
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

Misses: a path alias that points straight at a module (`#billing/charge/x.ts`), because the path holds no `modules/` segment. `vi.mock`, `vi.doMock` and `vi.importActual` with a string, though `vi.mock(import('...'))` is caught. Imports in `src/app.ts` and in `test/`, which the row does not scan. It also reports an npm package with a `modules/<name>/` folder in the specifier.

## The index file exports facades only

`src/modules/<module>/index.ts` exports the facades of the module, and in a Nest app the module class (NISO-007). Every specifier in the file points at a `*.facade` or `*.module` file at the root of the same module, and the file declares nothing itself. The key is the file path. The row reads every source file and judges the path, because a project whose modules do not call each other has no index file.

```ts
const DECLARATION =
  /^[ \t]*(?:export\s+default\b|(?:export\s+)?(?:declare\s+)?(?:(?:abstract\s+|async\s+)?(?:class|function|const|let|var|enum|interface|namespace)\b|type\s+[\w$]+\s*[=<]))/;

guardRow({
  id: 'NISO-007',
  files: SOURCE,
  pattern: new RegExp(`${importOf('[^\'"`\\s]+').source}|${DECLARATION.source}`, 'm'),
  judge: (match, file) => {
    if (!/^src\/modules\/[^/]+\/index\.\w+$/.test(file)) return null;
    const target = moduleOf(match.groups?.specifier ?? '', file);
    const own = target !== null && target.module === moduleOf(file, file)?.module;
    return own && /^[^/]+\.(?:facade|module)(?:\.\w+)?$/.test(target.inside) ? null : file;
  },
  allowlist: [],
  fix: 'Export only the facade, and in a Nest app the module class. Export an event, an error, a value set or a type from contracts.ts.',
});
```

Misses: anything else that a facade or module file exports, such as an event class declared in it, also through `export *`. A facade that returns a domain object (NISO-008).

## The contracts file imports no entry file

`contracts.ts` imports no `index`, facade or module file. Neither do the files it exports from, except with `import type`, which is erased. This is NISO-009. Only files named `src/modules/<module>/contracts.<ext>` are judged, and the row reports an import of the `index` file at the module root (also written as the module folder or `.`), and of a file named `*.facade.*` or `*.module.*` at any depth. The key is the file path. NISO-007 fixes the `.facade` suffix. The `.module` suffix is provisional until #283 writes the Nest module rules. The row reads every source file and judges the path, because `files: ['src/modules/*/contracts.*']` would fail with "scans no file" in a project that has no contracts file.

```ts
guardRow({
  id: 'NISO-009',
  files: SOURCE,
  pattern: importOf('[^\'"`\\s]+'),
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

Misses: an event file behind `contracts.ts` that imports an `index` file, because only `contracts.ts` itself is read. `import/no-cycle` reports it when it closes a cycle (see the next section). A class or a value set declared in `contracts.ts` instead of its own file. A path alias that points straight at a module (`#billing/index.ts`).

## Shared code imports no module

A file in `src/shared/` or `src/config/` imports nothing from `src/modules/` (NARCH-011). The public entry row allows an import of a module's `index` or `contracts` file there, so this row reports it. The key is the file path. The row reads every source file and judges the path, because a small project may have neither folder.

```ts
guardRow({
  id: 'NARCH-011',
  files: SOURCE,
  pattern: importOf('[^\'"`\\s]+'),
  judge: (match, file) =>
    /^src\/(?:shared|config)\//.test(file) && moduleOf(match.groups?.specifier ?? '', file) !== null
      ? file
      : null,
  allowlist: [],
  fix: 'Move the code into the module it belongs to, or pass the value in from src/app.ts.',
});
```

Misses: a path alias that points straight at a module (`#billing/index.ts`). A domain concept in `src/shared/` that imports nothing. It also reports a specifier with a `modules/<name>` folder that is not under `src/modules/`, such as an npm package.

## Import cycles

A row judges one import at a time, and a cycle only shows in the graph of all imports. The rows above can all pass on an app that stops at startup because of a cycle. NISO-005 forbids every import cycle at run time, and the project turns on Oxlint `import/no-cycle` to find one. It also reports a cycle that happens to start today, because the order of the imports decides whether Node crashes. It skips a cycle that an `import type` closes, which NISO-005 allows, since `tsc` erases that import. When it reports a cycle inside one module, move the shared code into its own file. Between modules, export it from the owning module's `contracts.ts` as well and import it from there. If two modules need each other's facades, publish an event instead. Oxlint leaves the rule off by default. Add `import` to the `plugins` list of `.oxlintrc.json` and turn the rule on. The `plugins` list replaces the default one, so keep the plugins you already have (Oxlint turns on `typescript`, `unicorn` and `oxc` by default). Naming the rule without the `import` plugin does nothing and prints no warning:

The rule is in the `.oxlintrc.json` of `node-tooling.md`, with the `import` plugin it needs. A project that writes its own config adds `"import/no-cycle": "error"` and keeps `import` in `plugins`. The `plugins` list replaces Oxlint's default (NTOOL-006).

Misses: with `verbatimModuleSyntax` on, `import { type X } from '../orders/index.ts'` still loads the file, because tsc emits `import {} from '../orders/index.ts'`. The rule skips it by default (its option `ignoreTypes` is `true`), so a cycle made of it goes unreported. `export { type X } from` is the same: tsc emits `export {} from`. Write `import type { X }`, as TSTOOL-011 in `typescript-kanon` asks, which tsc erases. Oxlint `typescript/no-import-type-side-effects` is off by default. When it is on it reports `import { type X }`, but not `export { type X } from`. A cycle through `import { type X, Y }` is reported, since `Y` is a value. The draft rule NISO-015 closes this gap with that lint rule and a row for the re-export.

## A type-only re-export is erased

This row belongs to NISO-015, a draft that the owner has not approved. If the owner rejects the rule, delete this section.

`export { type X } from './x.ts'` still loads `x.ts`, because tsc keeps `export {} from './x.ts'`. The row reports a re-export in which every name has an inline `type`. Oxlint `typescript/no-import-type-side-effects` reports the same form of an import, and the project turns it on: `"typescript/no-import-type-side-effects": "error"`.

```ts
const INLINE_TYPE = /type\s+[\w$]+(?:\s+as\s+[\w$]+)?/.source;

guardRow({
  id: 'NISO-015',
  files: SOURCE,
  pattern: new RegExp(
    String.raw`\bexport\s*\{\s*${INLINE_TYPE}(?:\s*,\s*${INLINE_TYPE})*\s*(?:,\s*)?\}\s*from\b`,
  ),
  allowlist: [],
  fix: 'Write export type { X } from, which tsc erases.',
});
```

Misses: `export {} from './x.ts'` and a bare `import './x.ts'`, which load the file on purpose. A name written as a string, as in `export { type X as 'x' }`.

## No service location

A class gets its dependencies through its constructor and does not look them up (NISO-012). The row reports a `.get(`, `.getAsync(`, `.resolve(`, `.resolveAsync(` or `.make(` call on a name that ends in `container`, `injector`, `locator` or `moduleRef`, in any case. It also reports an assignment to a property of `globalThis`. Tests are exempt, since a test may replace a global and restore it (TSTEST-005).

```ts
const LOOKUP =
  /\b[\w$]*(?:container|injector|locator|moduleRef)(?:\s*\(\s*\))?\s*[?!]?\s*\.\s*(?:get|getAsync|resolve|resolveAsync|make)\s*[(<]/;
const GLOBAL_WRITE =
  /(?<!\btypeof\s)\bglobalThis\b(?:\s+as\s+[^()]{1,200}\))?(?:\s*\??\.\s*[\w$]+|\s*\[[^\]]{1,200}\])+\s*(?:\?\?|\|\||&&|[-+*/])?=(?![=>])/;

guardRow({
  id: 'NISO-012',
  files: SOURCE,
  except: ['src/**/tests/**', 'src/**/*.{test,spec}.*'],
  pattern: new RegExp(`${LOOKUP.source}|${GLOBAL_WRITE.source}`, 'i'),
  allowlist: [],
  fix: 'Take the dependency in the constructor and pass it in from src/app.ts.',
});
```

Misses: a container under another name, such as `app.get(Orders)` or `const c = container`. A lookup through brackets, `container['get'](Orders)`, and one through a destructured `get`. A class that takes the container as an argument and does not call it. A read of a `globalThis` property, `Object.assign(globalThis, { db })`, `globalThis.count++` and a write through `global`. It also reports a business object with such a name, such as `cargoContainer.get(id)`.

## No shared instance at module level

The top level of a file holds no shared instance and no value that changes (NISO-013). The row reports a static `getInstance`, a `let` or `var`, an empty `new Map()`, `new Set()`, `new WeakMap()` or `new WeakSet()`, and a `new` of a class whose name ends in one of the names in `SHARED_CLASSES`. Top level means that the line starts at column 0, which is how Prettier prints it. Tests are exempt, because a test file often has a `let` that `beforeEach` fills. A start file needs no `let` for the shutdown: `process.once('SIGTERM', ...)` runs once, and NREL-011 says what its handler does. The row also reports a queue or a client that a start file creates itself: take it from the app that `buildApp` returns.

```ts
const SHARED_CLASSES = [
  'Pool',
  'Client',
  'Connection',
  'DataSource',
  'Repository',
  'Service',
  'Handler',
  'Facade',
  'Gateway',
  'Publisher',
  'Logger',
  'Cache',
  'Emitter',
  'Queue',
];
const TOP_LEVEL_CONST = /^(?:export\s+)?const\s+[\w$]+\s*(?::(?:=>|[^=;]){1,300})?=\s*/.source;
const TYPE_ARGUMENTS = /(?:<(?:[^;()]|\([^()]{0,200}\)\s*=>){1,300}?>)?/.source;

guardRow({
  id: 'NISO-013',
  files: SOURCE,
  except: ['src/**/tests/**', 'src/**/*.{test,spec}.*'],
  pattern: new RegExp(
    [
      String.raw`\bstatic\s+(?:\w+\s+){0,3}getInstance\b`,
      String.raw`^(?:export\s+)?(?:let|var)\s`,
      String.raw`${TOP_LEVEL_CONST}new\s+(?:Map|Set|WeakMap|WeakSet)\s*${TYPE_ARGUMENTS}\s*\(\s*\)`,
      String.raw`(?:${TOP_LEVEL_CONST}|^export\s+default\s+|^)(?:await\s+)?new\s+[\w$.]*(?:${SHARED_CLASSES.join('|')})\b`,
    ].join('|'),
    'm',
  ),
  allowlist: [],
  fix: 'Build the instance in buildApp in src/app.ts and pass it to the constructor of each class that uses it.',
});
```

A lookup set that never changes passes when it is filled where it is declared: `const PAID: ReadonlySet<OrderStatus> = new Set([OrderStatus.Placed])`.

Misses: an instance from a function, `export const db = createPool()` or `drizzle(url)`. A class with another name, such as `new Mailer()` or `new Kysely()`. An empty array or object that code changes later, a filled `Map` or `Set` that code changes later, and a static field that holds state. A field that `handle` sets on a shared handler, such as `this.user = command.user`. An instance inside another expression, `export const db = wrap(new Pool())`. It also reports a line at column 0 inside a template literal, and the exported `new DataSource()` that the TypeORM CLI reads: add an allowlist entry for that file.

## The environment is read in the config module

`process.env` is read only under `src/config/` (NISO-014). Tests are exempt, since TSTEST-005 lets a test set a variable and restore it. Oxlint `node/no-process-env` does not replace this row: it misses `const { env } = process` and `import { env } from 'node:process'`.

```ts
const ENV_READ = /\bprocess\s*!?(?:\s*\??\.\s*env\b|\s*(?:\?\.\s*)?\[\s*['"`]env['"`])/;
const ENV_DESTRUCTURED =
  /\{(?:[^{}]|\{[^{}]*\}){0,200}\benv\b(?:[^{}]|\{[^{}]*\}){0,200}\}\s*(?:=|from)\s*(?:(?:await\s+import|require)\s*\(\s*)?['"]?(?:node:|globalThis\.)?process\b(?!-)/;

guardRow({
  id: 'NISO-014',
  files: SOURCE,
  except: ['src/config/**', 'src/**/tests/**', 'src/**/*.{test,spec}.*'],
  pattern: new RegExp(`${ENV_READ.source}|${ENV_DESTRUCTURED.source}`),
  allowlist: [],
  fix: 'Read the variable in src/config/ and pass the typed value to this code.',
});
```

Misses: a module that imports `readConfig` and calls it. A read through another name, after `const p = process` or `import p from 'node:process'`. `Reflect.get(process, 'env')`, `process[name]` and `(process as NodeJS.Process).env`. `const { env }: NodeJS.Process = process`, and a destructuring with more than 200 characters on one side of `env`. It also reports the words `process.env` in the text of a template literal, and a test helper that is neither in `tests/` nor named `*.test.*` or `*.spec.*`.

## The ORM is imported in persistence files

NPERS-001 in `node-persistence.md` sets the folder names. An ORM, a query builder, a database driver or a subpath of one, such as `drizzle-orm/pg-core`, is imported only under a `persistence/` folder. The row accepts any folder of that name under `src/`, one inside a slice included. A file name such as `order.repository.ts` or `order.entity.ts` allows nothing. The repository contract has such a name and sits outside the folder, so an ORM type in it is a violation. The row also reports a migration, a data source or a generated client in another folder under `src/`. Move it into `persistence/`.

```ts
const DATABASE_PACKAGES = [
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
  'pg',
  'postgres',
  'mysql2',
  'better-sqlite3',
  'node:sqlite',
  'mongodb',
];
const PERSISTENCE_FILES = ['src/**/persistence/**'];

guardRow({
  id: 'NPERS-001',
  files: SOURCE,
  except: PERSISTENCE_FILES,
  pattern: importOf(`(?:${DATABASE_PACKAGES.join('|')})(?:/[^'"\`]*)?`),
  allowlist: [],
  fix: 'Move the query into a persistence/ folder and call its repository contract from here.',
});
```

Misses: a package that is not in `DATABASE_PACKAGES`, such as the drivers `mssql` and `mariadb`, `@prisma/adapter-pg` or an npm alias. A generated client imported by a relative path, and an ORM type that a persistence file re-exports: the next row reports both when the imported file sits in `persistence/`. A migration or a tool config outside `src/`, which the row does not scan. A handler file placed inside `persistence/`. A database handle passed in under a hand-written type. It also reports a test or test helper under `src/` that imports a driver outside the folder, and a database options type imported in `src/config/`.

## Persistence files are imported by the wiring only

NPERS-002 in `node-persistence.md`: what the ORM returns stays in `persistence/`. A file outside the folder imports nothing from it, types included, because an imported entity or row type is how the ORM leaks. The file that wires the app is exempt: it builds the repositories and passes them to the handlers. The row exempts `src/app.ts`, the composition root of NISO-011. A start file such as `src/main.ts` or `src/worker.ts` calls `buildApp` and is not exempt. A persistence file may import another one. The `index.ts` of a module is not exempt, so a module cannot export its entities.

In a Nest app the module files do the wiring: they list the repositories as providers. The row exempts `src/app.module.ts` and a `*.module.*` file at the root of a module. The `.module` suffix is provisional until #283.

The row matches a specifier with a folder named `persistence`: `../persistence/x.ts`, `#orders/persistence/x.ts`, `#persistence/db.ts` or `./persistence`. A file named `persistence.ts` is not one.

```ts
guardRow({
  id: 'NPERS-002',
  files: SOURCE,
  except: [...PERSISTENCE_FILES, 'src/app.ts', 'src/app.module.ts', 'src/modules/*/*.module.*'],
  pattern: importOf('(?:[^\'"`]*[/#@~])?persistence(?:/[^\'"`]*)?'),
  allowlist: [],
  fix: 'Import the repository contract, and build the class from persistence/ in the file that wires the app (in a Nest app, the module file).',
});
```

Misses: a repository in `persistence/` whose inferred return type is a row. An alias that hides the folder (`#db/order.repository.ts`), and a folder spelled `Persistence`. A wiring file that passes a row on. `vi.mock` with a string. It also reports a repository test under `src/` that sits outside `persistence/`: put the test in the folder. It also reports an npm package with `persistence` as a segment of the specifier, such as `@acme/persistence`.

## An uncaught error ends the process

The row reports two things that keep a process alive after an uncaught error. The first is the flag `--unhandled-rejections` with `warn`, `warn-with-error-code` or `none`, in `package.json`, in a `Dockerfile` or `Procfile`, in a YAML file at the project root, or at the start of a string in the source. The second is a listener for `uncaughtException` or `unhandledRejection` in any source file, on `process` or on another name for it. A file in `ENTRY_FILES` may register one for `uncaughtException`. Add the entry file of each further process, such as a queue worker, to that list, not to the allowlist. `uncaughtExceptionMonitor` is not reported, since it only observes.

```ts
const ENTRY_FILES = ['src/main.ts'];

guardRow({
  id: 'NREL-007',
  files: ['package.json', 'Dockerfile*', 'Procfile', '*.{yml,yaml}', ...SOURCE],
  pattern:
    /['"`]?--unhandled[-_]rejections[-=\s'"`,\\]+(?:warn|none)\b|(?:\bprocess\s*\??)?\.\s*(?:on|once|addListener|prependListener|prependOnceListener)\s*\(\s*(['"`])(?<event>uncaughtException|unhandledRejection)\1/,
  judge: (match, file) =>
    ENTRY_FILES.includes(file) && match.groups?.event === 'uncaughtException' ? null : file,
  allowlist: [],
  fix: 'Remove the flag or the listener, so that Node exits with code 1. To log the error first, register one uncaughtException listener in the entry file of the process (a file in ENTRY_FILES, such as src/main.ts) that writes the line and calls process.exit(1).',
});
```

Misses: whether the listener in an entry file writes the line and exits, and whether it is the only one there. Any of these listeners in a file on the allowlist, since one entry covers the whole file. An event name in a variable. `process.setUncaughtExceptionCaptureCallback()` and `process.addUncaughtExceptionCaptureCallback()`. The flag later in a source string (`'--enable-source-maps --unhandled-rejections=warn'`). The flag in a file the row does not read: `.env`, `.npmrc`, `node.config.json`, a file in a subfolder outside `src/`, or the settings of the hosting platform. It also reports the flag in a `#` comment of a `Dockerfile`, `Procfile` or YAML file.

## Tests run on Vitest

No file imports `node:test` or `node:test/reporters`. The row scans `test/` as well as `src/`, this guard test included. The rule is NTEST-001.

```ts
guardRow({
  id: 'NTEST-001',
  files: [...SOURCE, 'test/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  pattern: importOf('node:test(?:/[^\'"`]*)?'),
  allowlist: [],
  fix: 'Import describe, it, expect and vi from vitest.',
});
```

Misses: a test file outside `src/` and `test/`. `process.getBuiltinModule` under another name, though a direct call is caught.

## A relative import names the file that exists

A relative import or a `#` alias that ends in `.js`, `.mjs`, `.cjs` or `.jsx` is a violation of NTOOL-005. `tsc`, Oxlint and Vitest accept `./total.js` when only `total.ts` exists, and Node does not. The row scans `src/`, `test/`, `scripts/` and the `.ts` and `.mts` files at the project root. A Nest app that is built and imports `.js` leaves this row out.

```ts
guardRow({
  id: 'NTOOL-005',
  files: [...SOURCE, '{test,scripts}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', '*.{ts,mts}'],
  pattern: importOf('(?:\\.{1,2}/|#)[^\'"`]*\\.(?:js|mjs|cjs|jsx)'),
  allowlist: [],
  fix: 'Name the file that exists: ./total.ts, not ./total.js.',
});
```

Misses: a `require` made by `createRequire`. `vi.mock` and `vi.importActual` with a string, though `vi.mock(import('./total.js'))` is caught. A specifier with a query suffix (`./env.js?v=1`), `new URL('./total.js', import.meta.url)` and `import.meta.resolve('./total.js')`. A `.js` target under `imports` in `package.json`. A file in any other folder, such as `tools/`. It also reports an import of a `.js` file that does exist, and an alias whose key itself ends in `.js`.

## One exact pnpm version

`packageManager` in `package.json` is `pnpm@` and one full version, as NTOOL-009 asks. A prerelease and a `+sha512.` hash after the version are allowed. A missing field, a range, a major alone and another package manager are violations. So is `devEngines.packageManager`, because pnpm then ignores the field. In a pnpm workspace the field sits in the root `package.json`, so a package with its own guard test adds the entry `{ key: 'package.json', reason: 'the workspace root names the version' }`.

```ts
guardRow({
  id: 'NTOOL-009',
  files: ['package.json'],
  pattern:
    /^(?![\s\S]*"packageManager"\s*:\s*"pnpm@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+sha\d+\.[\da-f]+)?")|"packageManager"\s*:\s*[{[]/,
  allowlist: [],
  fix: 'Set "packageManager" to one exact version, for example "pnpm@12.31.0", and remove devEngines.packageManager.',
});
```

Misses: a version that was never published, since the row checks only the form. A string `packageManager` key nested in another object of the file. `pmOnFail` in `pnpm-workspace.yaml`, which with `ignore` or `warn` runs whatever version is installed. A second pnpm version named in a CI workflow or a Dockerfile, and a use of Corepack there. It also reports any object or array named `packageManager` elsewhere in the file.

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

## A module's tests load no other module

A test file inside a module takes from another module only types and what that module's `contracts` file exports. The row reports every other import, `import()`, `require()` and `export ... from` that points into another module, its `index` file included. `import type` and `typeof import('...')` are fine, because tsc and Vitest erase them. `import { type X } from` is a violation: Vitest keeps the import and loads the file, and so does tsc with `verbatimModuleSyntax` on.

A test file is one under `src/modules/<module>/` that is named `*.test.*` or `*.spec.*` or sits in a `tests/` folder. The row reads every source file and judges the path, because globs for test files would fail with "scans no file" in a project that has none yet. The key is the file path, so an exception covers one test file and not every test of the module. The rule is NTEST-006.

```ts
const TEST_FILE = /^src\/modules\/[^/]+\/(?:.*\/)?(?:tests\/.*|[^/]*\.(?:test|spec)\.[^/]*)$/;
// `import type x from` is erased. `import type from` and `import type, { x } from` import a value named `type`.
const ERASED = String.raw`(?!\s*type\b(?!\s*,|\s+from\s*['"]))`;
const VALUE_IMPORT = new RegExp(
  String.raw`(?:(?<!\btypeof\s+)\b(?:import|require)\s*\(\s*` +
    String.raw`|\bimport\b${ERASED}(?:[\w$\s{},*]*?\bfrom\b)?\s*` +
    String.raw`|\bexport\b${ERASED}\s*(?:\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?)\s*from\s*)` +
    String.raw`(['"\x60])(?<specifier>[^'"\x60\s]+)\1`,
);

guardRow({
  id: 'NTEST-006',
  files: SOURCE,
  pattern: VALUE_IMPORT,
  judge: (match, file) => {
    if (!TEST_FILE.test(file)) return null;
    const target = moduleOf(match.groups?.specifier ?? '', file);
    if (target === null || target.module === moduleOf(file, file)?.module) return null;
    return /^contracts(?:\.\w+)?$/.test(target.inside) ? null : file;
  },
  allowlist: [],
  fix: 'Fake the other module and write `import type` for its facade type. Import an event or error class from its contracts file. Move a test that runs two modules to the root test/ folder.',
});
```

Misses: `vi.mock`, `vi.doMock`, `vi.importActual` and `vi.importMock` with a string, though `vi.mock(import('...'))` is caught. `import.meta.glob`. An imported name that is a string (`import { 'a-b' as c } from`) or has a non-ASCII letter. A path alias that points straight at a module (`#billing/index.ts`), because the path holds no `modules/` segment. A test helper in a folder with another name, such as `__tests__/`. Another module that is loaded by a production file of the tested module or by a helper in the root `test/` folder, because the row does not judge those files. A module that has no test at all.

It also reports code that loads no other module in a Vitest run: `import('...').X` in a type and `import type x = require('...')`, which you write as `import type { X } from`. `export { type X } from`, which you write as `export type { X } from`, because tsc keeps the first form with `verbatimModuleSyntax` on. An npm package path that holds `modules/<name>/`. Import text inside a template literal.
