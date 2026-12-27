# NestJS: guard rows

The Vitest rows for the Nest rules that Oxlint does not cover, or covers only in part, as text to copy into a project.

## Where the rows go

The rows use the helper of `node-kanon`. Copy the `ts` blocks of `../../node-kanon/references/guard-rows.md` into `test/architectureRules.test.ts` first, then append the `ts` blocks of this file in order. The allowlists and the limits of the helper are described there and hold here. Two rows with one id fail.

## The node rows in a Nest app

The public entry row of the node file holds as written. The module root `index.ts` re-exports the Nest module class and the exported facades. `src/app.module.ts` and the other modules import the module class through it. The event classes and error classes are in `contracts.ts` next to it, and a listener imports the event from there.

Why: Nest reads classes while a file loads, in `@OnEvent(OrderPlaced.name)` and in `@Module({ imports: [BillingModule] })`. If two `index` files import each other, Node can reach one of those lines before the class is initialized and throws a `ReferenceError`, so the app stops at startup. The node file explains the cycle, has the row that keeps `contracts.ts` free of `index` imports, and turns on Oxlint `import/no-cycle`, which reports the cycle.

The ORM import row of the node file does not list `@nestjs/typeorm`. A Nest module file imports `TypeOrmModule` from it to register its entities, and the `forFeature` row below checks that call.

Two rows of the node file fail in a Nest app that follows the canon:

- Leave out the `NTOOL-005` row. The app is built, and its imports end in `.js`.
- Give the `NISO-013` row the allowlist entry `{ key: 'src/persistence/migration-data-source.ts', reason: 'The TypeORM CLI reads this export (NESTPERS-007).' }`.

## A module exports only its facades

Every name in the `exports` array of a module file under `src/modules/` ends in `Facade`, as the class in `<name>.facade.ts` does. The allowlist key is `billing -> GetCreditLimitHandler`, with every other name of the array in alphabetical order.

```ts
guardRow({
  id: 'NESTMOD-002',
  files: SOURCE,
  pattern: /\bexports\s*:\s*\[(?<names>[^\]]*)\]/,
  judge: (match, file) => {
    if (!/^src\/modules\/.+\.module\.\w+$/.test(file)) return null;
    const names = (match.groups?.names ?? '').split(',').map((name) => name.trim());
    const other = names.filter((name) => name !== '' && !/^\w+Facade$/.test(name));
    return other.length === 0
      ? null
      : `${moduleOf(file, file)?.module ?? file} -> ${other.sort().join(', ')}`;
  },
  allowlist: [],
  fix: 'Export a facade that calls the handler, and inject the facade in the other module.',
});
```

Misses: an `exports` value that is a constant (`exports: PUBLIC`). A class of another module in `providers`: the NISO-002 row reports the import when the class is not a facade.

## Nothing is injected into a field

`@Inject()`, `@InjectRepository()` and `@InjectDataSource()` stand before a constructor parameter. The pattern finds one that ends with a semicolon, as a field does.

```ts
guardRow({
  id: 'NESTMOD-005',
  files: SOURCE,
  pattern:
    /@Inject\w*\s*\([^()]*\)\s*(?:(?:private|protected|public|readonly|declare)\s+)*#?\w+[!?]?\s*:[^;(){}]*;/,
  allowlist: [],
  fix: 'Move the dependency to the constructor.',
});
```

Misses: a decorator argument with parentheses (`@Inject(getRepositoryToken(Order))`), a field with a function or object type, and a field without a semicolon.

## Only the config module is global

`@Global()` appears only under `src/config/`. The pattern also matches `@common.Global()`, `applyDecorators(Global())` and an import of `Global` under another name.

```ts
guardRow({
  id: 'NESTMOD-008',
  files: SOURCE,
  except: ['src/config/**'],
  pattern: /@?\bGlobal\s*\(|(?<!\.)\bGlobal\s+as\b/,
  allowlist: [],
  fix: 'Remove @Global() and import the module in each module that uses its exports.',
});
```

Misses: `global: true` in a dynamic module and `isGlobal: true` in the options of a package's module, which make a module global without the decorator. `const G = common.Global` and `common['Global']()`.

## Every provider is a singleton

No code names `Scope.REQUEST` or `Scope.TRANSIENT`, and none injects `REQUEST` or `INQUIRER`, which changes the scope of the class as well. An allowlist entry carries the written reason that NESTMOD-009 asks for.

```ts
guardRow({
  id: 'NESTMOD-009',
  files: SOURCE,
  pattern: /\bScope\s*\.\s*(?:REQUEST|TRANSIENT)\b|@Inject\s*\(\s*(?:REQUEST|INQUIRER)\s*\)/,
  allowlist: [],
  fix: 'Remove the scope and pass the data of the request as a field of the command.',
});
```

Misses: `scope: 2`, `Scope['REQUEST']`, an import of `Scope` or `REQUEST` under another name, and `inject: [REQUEST]` in a factory provider.

## No forwardRef

No code names `forwardRef`, so an import under another name is a violation at the import.

```ts
guardRow({
  id: 'NESTMOD-010',
  files: SOURCE,
  pattern: /\bforwardRef\b/,
  allowlist: [],
  fix: "Break the cycle: publish an event and import its class from the other module's contracts.ts, or move the shared part into a module both import.",
});
```

Misses: `common['forwardRef']`. A cycle hidden behind a `ModuleRef` lookup at runtime. It also reports React's `forwardRef` in a `.tsx` file.

## An entity is registered by the module that owns it

`TypeOrmModule.forFeature(` registers only entities of its own module: each name in the array is a class that the file declares or imports from the same module. A call outside `src/modules/<module>/`, an argument that is not an array of names, and an import of `TypeOrmModule` under another name are violations too. The allowlist key is `orders -> Invoice`, with every foreign name of the call in alphabetical order, or the file path when there is no name to report.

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
  id: 'NESTPERS-002',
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

## TypeORM is injected only in persistence

`@InjectRepository()`, `@InjectDataSource()`, `@InjectEntityManager()` and `getRepositoryToken()` appear only in a `persistence/` folder. The ORM import row of the node file does not see them, since they come from `@nestjs/typeorm`.

```ts
guardRow({
  id: 'NESTPERS-004',
  files: SOURCE,
  except: [...PERSISTENCE_FILES, 'src/**/tests/**'],
  pattern:
    /\bInject(?:Repository|DataSource|EntityManager)\b|\bget(?:Repository|DataSource|EntityManager)Token\b/,
  allowlist: [],
  fix: 'Inject the repository contract by its token, and keep the TypeORM repository in the class under persistence/.',
});
```

Misses: `@Inject('OrderEntityRepository')`, the string that the token function returns.

## A missing where value is an error

`invalidWhereValuesBehavior` is not set, so TypeORM throws on `null` and `undefined` in a `where`.

```ts
guardRow({
  id: 'NESTPERS-005',
  files: SOURCE,
  pattern: /\binvalidWhereValuesBehavior\b/,
  allowlist: [],
  fix: 'Remove the option. Write IsNull() for null, and refuse undefined before the query.',
});
```

Misses: a value that can be missing in the query builder, where TypeORM checks nothing.

## The app does not change the schema when it starts

`synchronize`, `migrationsRun` and `dropSchema` are absent or the literal `false`. The row also reports a call of `dataSource.synchronize()`.

```ts
guardRow({
  id: 'NESTPERS-007',
  files: SOURCE,
  pattern: /\b(?:synchronize|migrationsRun|dropSchema)\b(?!\s*:\s*false\b)/,
  allowlist: [],
  fix: 'Remove the option, and change the schema with a migration that the deploy runs.',
});
```

Misses: `runMigrations()` in `src/main.ts`, and an options object that a package or an environment variable builds. It also reports another function or field with one of these names.

## No barrel inside a module

The only `index` file of a module is its public entry, `src/modules/<module>/index.ts`, next to `contracts.ts`. A slice or another folder of the module has none. A clean project has no file to match, so the row reads every source file and judges its path.

```ts
guardRow({
  id: 'NESTMOD-011',
  files: SOURCE,
  pattern: /^/,
  judge: (_match, file) => (/^src\/modules\/[^/]+\/.+\/index\.\w+$/.test(file) ? file : null),
  allowlist: [],
  fix: 'Delete the index file and import the files of the folder by their own paths.',
});
```

Misses: a barrel under another file name, such as `place.ts` with only `export *` lines. An `index` file outside `src/modules/`.

## Only the publisher names the event package

`EventEmitter2` and the `EventBus` of `@nestjs/cqrs` appear only under `src/shared/events/`. A listener imports `OnEvent`, which is allowed everywhere.

```ts
guardRow({
  id: 'NESTHAND-004',
  files: SOURCE,
  except: ['src/shared/events/**'],
  pattern: /\b(?:EventEmitter2|EventBus)\b/,
  allowlist: [],
  fix: 'Inject EVENT_PUBLISHER and call publish().',
});
```

Misses: Node's own `EventEmitter`. It also reports a class of the project that has the name `EventBus`.

## A listener names the event class

The argument of `@OnEvent()` is the `name` of a class, such as `OrderPlaced.name`.

```ts
guardRow({
  id: 'NESTHAND-005',
  files: SOURCE,
  pattern: /@OnEvent\s*\((?!\s*[A-Z]\w*\.name\s*[,)])/,
  allowlist: [],
  fix: "Write @OnEvent(OrderPlaced.name) and import the class from the publishing module's contracts file.",
});
```

Misses: a class that nobody publishes, and `@common.OnEvent`.

## The response object is left alone

`@Res()` and `@Response()` carry `passthrough: true`, and `@Next()` is not used.

```ts
guardRow({
  id: 'NESTHTTP-001',
  files: SOURCE,
  pattern: /@(?:Next\s*\(|Res(?:ponse)?\s*\((?!\s*\{\s*passthrough\s*:\s*true\b))/,
  allowlist: [],
  fix: 'Return the result. For a cookie or a header use @Res({ passthrough: true }).',
});
```

Misses: an import of `Res` under another name, and `response.json()` after `passthrough: true`.

## Every input decorator has a schema

`@Body()`, `@Param()`, `@Query()` and `@RawBody()` name `schema` in their arguments. `@Headers()` and `@Req()` are reported in every form, since they take none.

```ts
guardRow({
  id: 'NESTHTTP-003',
  files: SOURCE,
  pattern:
    /@(?:(?:Headers|Req|Request)\s*\(|(?:Body|Param|Query|RawBody)\s*\((?!\s*\{\s*schema\b))/,
  allowlist: [],
  fix: 'Write @Body({ schema: placeOrderSchema }). Read a header through a param decorator with a schema.',
});
```

Misses: a custom decorator that is used without a schema, and a schema that accepts everything (`z.any()`). It reports `@Param('orderId', { schema })` too, because its messages have no field name.

## One exception filter

`@Catch()` appears only in `src/shared/http/error.filter.ts`, with no argument, and `UseFilters` appears nowhere.

```ts
guardRow({
  id: 'NESTHTTP-009',
  files: SOURCE,
  pattern: /@Catch\s*\(\s*(?<types>[^)\s]?)|\bUseFilters\b/,
  judge: (match, file) =>
    match.groups?.types === '' && file === 'src/shared/http/error.filter.ts' ? null : file,
  allowlist: [],
  fix: 'Add the case to the filter in src/shared/http/error.filter.ts.',
});
```

Misses: an endpoint that catches an error itself and returns an error body.

## Nest exceptions stay at the HTTP edge

An exception class of `@nestjs/common` is named only in a guard, a pipe or `src/shared/http/`.

```ts
guardRow({
  id: 'NESTHTTP-010',
  files: SOURCE,
  except: ['src/shared/http/**', 'src/**/*.{guard,pipe}.*'],
  pattern:
    /\b(?:Http|BadRequest|Unauthorized|Forbidden|NotFound|MethodNotAllowed|NotAcceptable|RequestTimeout|Conflict|Gone|PreconditionFailed|PayloadTooLarge|UnsupportedMediaType|ImATeapot|Misdirected|UnprocessableEntity|InternalServerError|NotImplemented|BadGateway|ServiceUnavailable|GatewayTimeout|HttpVersionNotSupported)Exception\b/,
  allowlist: [],
  fix: 'Throw a class that extends DomainError, and let the filter choose the status.',
});
```

Misses: an error class of the project with a status on it. It also reports a class of the project that has one of these names.

## Tests sit in a tests folder

A test file under `src/` is named `*.test.*` and sits in a `tests/` folder. A clean project has no file to match, so the row reads every source file and judges its path.

```ts
guardRow({
  id: 'NESTTEST-003',
  files: SOURCE,
  pattern: /^/,
  judge: (_match, file) =>
    /\.spec\.\w+$/.test(file) || (/\.test\.\w+$/.test(file) && !file.includes('/tests/'))
      ? file
      : null,
  allowlist: [],
  fix: 'Move the test to tests/ next to the code and name it <file>.test.ts.',
});
```

Misses: a test under another name, such as `order.check.ts`, which the `include` list of Vitest does not run. A `.spec.ts` file in the root `test/` folder, which that list skips as well.
