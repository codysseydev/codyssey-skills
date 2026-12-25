# Node: guard rows

The Vitest rows that check the rules of this pack that Oxlint cannot express, as text to copy into a project. A row is a pattern, an allowlist, a rule id and a fix over one shared helper.

## Where the test goes

A project has one guard test: `test/architectureRules.test.ts`, next to `src/`. Copy the `ts` blocks of this file into it in order, the helper first. In a Nest app, append the blocks of `guard-rows.md` in `nestjs-kanon` after them. The typecheck needs `@types/node`.

Then run `vitest run test/architectureRules.test.ts`. If it reports no test files, the `include` of the Vitest config leaves the file out: add the path there.

## Allowlists

Every allowlist starts empty. TSTEST-004 in `typescript-kanon` sets how it changes: an exception is an entry with a reason beside the row, and the pattern stays as it is. An entry is `{ key: 'src/jobs/import.ts', reason: 'why this file may do it' }`. The key matches exactly and is never a glob. It is the file path, unless the row says otherwise.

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
  it(id, () => {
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
        problems.push(`${violation}\n  Fix: ${fix}`);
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
    if (problems.length > 0) expect.fail(problems.join('\n'));
  });
}
```

The rows read text, not a syntax tree. In a code file, comments are blanked and a match inside a quoted string is skipped, so a comment or an error message that names a forbidden thing is fine. The text of a template literal counts as code, since `${}` holds code. Every other file is read as plain text, so `files` can name a `package.json`.

These limits hold for every row:

- After a quote in a regex literal, such as `/"/g`, code up to the next quote of that kind on the line is not seen.
- After `/*` inside a character class of a regex literal, such as `/[/*]/`, code up to the next `*/` is not seen.
- In a template nested in another template, code between two apostrophes on one line is not seen. The same holds for a template after a backtick in a regex literal, and there a comment can be reported as code.
- A specifier that is not one literal is not seen: `import(path)` and `import('./a/' + name)`. Neither is a `require` made by `createRequire` under another name or called at once.
- A folder or file whose name starts with a dot is not scanned.

## A module is imported through its public entry

A file that imports from another module names that module's `index` file, or its folder. The row scans all of `src/` except the entry point, so a re-export through `src/shared/` is a violation too. The allowlist is the list of allowed pairs: its key is `orders -> billing`, or `src/shared/money.ts -> billing` for a file outside `src/modules/`. The id comes from #276.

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
    return /^(?:index(?:\.\w+)?)?$/.test(target.inside) ? null : `${importer} -> ${target.module}`;
  },
  allowlist: [],
  fix: "Import from the other module's index file, and export there what this file needs.",
});
```

Misses: a path alias that points straight at a module (`#billing/charge/x.js`), because the path holds no `modules/` segment. `vi.mock('../../billing/charge/x.js')` with a string, though `vi.mock(import('...'))` is caught. Imports in `src/main.ts` and in `test/`, which the row does not scan. It also reports an npm package with a `modules/<name>/` folder in the specifier.

## The environment is read in the config module

`process.env` is read only under `src/config/`. Tests are exempt, since TSTEST-005 lets a test set a variable and restore it. The id comes from #276.

```ts
const ENV_READ = /\bprocess\s*!?(?:\s*\??\.\s*env\b|\s*(?:\?\.\s*)?\[\s*['"`]env['"`])/;
const ENV_DESTRUCTURED =
  /\{(?:[^{}]|\{[^{}]*\})*\benv\b(?:[^{}]|\{[^{}]*\})*\}\s*(?:=|from)\s*(?:(?:await\s+import|require)\s*\(\s*)?['"]?(?:node:)?process\b/;

guardRow({
  id: 'NISO-xxx-process-env',
  files: SOURCE,
  except: ['src/config/**', 'src/**/tests/**', 'src/**/*.{test,spec}.*'],
  pattern: new RegExp(`${ENV_READ.source}|${ENV_DESTRUCTURED.source}`),
  allowlist: [],
  fix: 'Read the variable in src/config/ and pass the typed value to this code.',
});
```

Misses: a read through another name, after `const p = process` or `import p from 'node:process'`. `Reflect.get(process, 'env')`, `process[name]` and `(process as NodeJS.Process).env`. It also reports the words `process.env` in the text of a template literal.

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
