# NestJS: guard rows

The Vitest rows for the Nest rules that Oxlint does not cover, or covers only in part, as text to copy into a project.

## Where the rows go

The rows use the helper of `node-kanon`. Copy the `ts` blocks of `../../node-kanon/references/guard-rows.md` into `test/architectureRules.test.ts` first, then append the `ts` blocks of this file in order. The allowlists and the limits of the helper are described there and hold here. A row whose rule is not written yet has an id of the form `<PREFIX>-xxx-<name>`. The issue that writes the rule replaces the whole string with the rule's id, and two rows with one id fail.

## The node rows in a Nest app

The public entry row of the node file holds as written. The module root `index.ts` re-exports the Nest module class and the exported facades. `src/app.module.ts` and the other modules import the module class through it. The event classes and error classes are in `contracts.ts` next to it, and a listener imports the event from there.

Why: Nest reads classes while a file loads, in `@EventsHandler(OrderPlaced)` and in `@Module({ imports: [BillingModule] })`. If two `index` files import each other, Node can reach one of those lines before the class is initialized and throws a `ReferenceError`, so the app stops at startup. The node file explains the cycle, has the row that keeps `contracts.ts` free of `index` imports, and turns on Oxlint `import/no-cycle`, which reports the cycle.

The ORM import row of the node file does not list `@nestjs/typeorm`. A Nest module file imports `TypeOrmModule` from it to register its entities, and the `forFeature` row below checks that call.

## Only the config module is global

`@Global()` appears only under `src/config/`. The pattern also matches `@common.Global()`, `applyDecorators(Global())` and an import of `Global` under another name. The id comes from #283.

```ts
guardRow({
  id: 'NESTMOD-xxx-global',
  files: SOURCE,
  except: ['src/config/**'],
  pattern: /@?\bGlobal\s*\(|(?<!\.)\bGlobal\s+as\b/,
  allowlist: [],
  fix: 'Remove @Global() and import the module in each module that uses its exports.',
});
```

Misses: `global: true` in a dynamic module and `isGlobal: true` in the options of a package's module, which make a module global without the decorator. `const G = common.Global` and `common['Global']()`.

## No forwardRef

No code names `forwardRef`, so an import under another name is a violation at the import. The id comes from #283.

```ts
guardRow({
  id: 'NESTMOD-xxx-forward-ref',
  files: SOURCE,
  pattern: /\bforwardRef\b/,
  allowlist: [],
  fix: "Break the cycle: publish an event and import its class from the other module's contracts.ts, or move the shared part into a module both import.",
});
```

Misses: `common['forwardRef']`. A cycle hidden behind a `ModuleRef` lookup at runtime. It also reports React's `forwardRef` in a `.tsx` file.

## An entity is registered by the module that owns it

`TypeOrmModule.forFeature(` registers only entities of its own module: each name in the array is a class that the file declares or imports from the same module. A call outside `src/modules/<module>/`, an argument that is not an array of names, and an import of `TypeOrmModule` under another name are violations too. The allowlist key is `orders -> Invoice`, with every foreign name of the call in alphabetical order, or the file path when there is no name to report. The id comes from #286.

```ts
/** True when the code declares the class or imports it from the module that owns the file. */
function isOwnEntity(name: string, code: string, file: string): boolean {
  if (!/^\w+$/.test(name)) return false;
  if (new RegExp(`\\bclass\\s+${name}\\b`).test(code)) return true;
  const imported = new RegExp(
    `\\bimport\\b[^'"\`;]*\\b${name}\\b(?!\\s+as\\b)[^'"\`;]*\\bfrom\\s*['"](?<specifier>[^'"]+)`,
  ).exec(code);
  const owner = moduleOf(imported?.groups?.specifier ?? '', file)?.module;
  return owner !== undefined && owner === moduleOf(file, file)?.module;
}

guardRow({
  id: 'NESTPERS-xxx-for-feature',
  files: SOURCE,
  pattern:
    /\bTypeOrmModule\s+as\b|\bTypeOrmModule\s*\.\s*forFeature\s*\((?:\s*\[(?<entities>[^\]]*)\]\s*[,)])?/,
  judge: (match, file) => {
    const module = moduleOf(file, file)?.module;
    const entities = match.groups?.entities;
    if (module === undefined || entities === undefined) return file;
    const names = entities.split(',').map((name) => name.trim());
    const foreign = names.filter((name) => name !== '' && !isOwnEntity(name, match.input, file));
    return foreign.length === 0 ? null : `${module} -> ${foreign.sort().join(', ')}`;
  },
  allowlist: [],
  fix: "Write TypeOrmModule.forFeature([Entity]) with this module's own entities, and call the owner's facade for the rest.",
});
```

Misses: a foreign entity that another file of the same module re-exports, or a local subclass of one. `const Db = TypeOrmModule` and `TypeOrmModule['forFeature']`. `dataSource.getRepository(Invoice)` in another module, which registers nothing. It also reports an own entity imported through an alias that points straight at the module (`#orders/persistence/order.entity.js`): import it by a relative path.

## No barrel inside a module

The only `index` file of a module is its public entry, `src/modules/<module>/index.ts`, next to `contracts.ts`. A slice or another folder of the module has none. A clean project has no file to match, so the row reads every source file and judges its path. The id comes from #283.

```ts
guardRow({
  id: 'NESTMOD-xxx-slice-barrel',
  files: SOURCE,
  pattern: /^/,
  judge: (_match, file) => (/^src\/modules\/[^/]+\/.+\/index\.\w+$/.test(file) ? file : null),
  allowlist: [],
  fix: 'Delete the index file and import the files of the folder by their own paths.',
});
```

Misses: a barrel under another file name, such as `place.ts` with only `export *` lines. An `index` file outside `src/modules/`.
