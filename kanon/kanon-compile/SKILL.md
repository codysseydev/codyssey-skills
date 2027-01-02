---
name: kanon-compile
description: >-
  Compiles the Kanon's PHPArkitect, PHPStan and Deptrac checks into project config for a Laravel, Symfony or
  plain PHP project (PHPArkitect rules, a PHPStan neon file, a Deptrac YAML file), and its Oxlint checks into an
  .oxlintrc.json fragment for a Next.js project. For a Node or NestJS project it compiles three outputs: an
  Oxlint fragment, a tsconfig fragment for tsc, and the guard-test rows for Vitest. It proves each check on the
  bad and good examples of its catalog entry. Use it when the user invokes /kanon-compile, or asks to generate
  PHPArkitect, PHPStan, Deptrac, Oxlint, tsc or Vitest guard-test config from the Kanon, to enforce the Kanon in
  CI, or to check that a catalog check still proves after an edit. It never generates Pest tests.
---

# kanon-compile

The Kanon catalog (`kanon/catalog/*.json`) marks some rules with a PHPArkitect, PHPStan, Deptrac, Oxlint, tsc or Vitest check. `kanon-compile` turns those checks into PHPArkitect rules, PHPStan config (spaze/phpstan-disallowed-calls items, core levels and rule classes of its own), Deptrac layers, an Oxlint rule fragment, a tsconfig fragment and the rows of a guard test, and runs each check on the entry's `bad` and `good` examples to prove it: the bad example must trip the check, the good one must not. A check that proves gets `status: verified` in the catalog. One that cannot stays `draft`, with its reason in the tool's spec file (`phparkitect.json`, `phpstan.json`, `deptrac.json`, `oxlint.json`, `tsc.json`, `vitest.json`). It never generates Pest.

## Setup

Needs PHP 8.5 or newer, Composer and Node 22.18 or newer (or 24.2 or newer). It pins PHPArkitect 1.3, PHPStan 2.4 with spaze/phpstan-disallowed-calls 4.15, and Deptrac 4.7.

```
composer install --working-dir=kanon/kanon-compile
```

The first run needs the network. `vendor/` is git-ignored.

The Next.js stack needs only Node and npm. `prove` fetches the pinned `oxlint` (1.94.0, the release the catalog entries name) with `npm install --prefix <scratch folder> oxlint@1.94.0` and deletes the folder when it ends, so every `prove` run needs the network. The same one install adds the extra packages (pinned in `oxlint.json`, listed under "Compile Oxlint rules for a Next.js project") that the entries being proved need, and nothing else: a proof of only plain rules installs just `oxlint`, and `prove --only TOOLING-005` adds just `@tanstack/eslint-plugin-query`. The extras are large (about 80 MB for the TanStack plugin, 155 MB for `vite-plus`). There is no pnpm and no root `package.json`. Compiling the fragment needs no install.

The Node and NestJS stacks need Node and npm too. `prove` makes a second scratch install, used only when an entry of those stacks is proved, with `npm install --prefix <scratch folder> --save-exact --ignore-scripts` of exact versions: TypeScript 7.1.2, Vitest 5.1.2, `@types/node` 26.6.12 (the constants in `kanon/kanon-compile/scripts/example-project.mjs`), the pinned `oxlint`, and every package that an entry of the two stacks lists in `needs`, `jsPlugins` or `typeAware`. The packages are real ones, not stubs. The list does not shrink with `--only`. Compiling needs no install.

## Compile rules for a project

```
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel --params <json> --out <php>
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack symfony --params <json> --out <php>
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack php --params <json> --out <php>
```

`--stack` is required, and anything but `laravel`, `symfony` or `php` is a usage error for these three tools (`phparkitect`, `phpstan`, `deptrac`). `laravel` emits entries whose `scope` is laravel, filament, php-core or language-agnostic. `symfony` emits symfony, php-core or language-agnostic. `php` (a plain PHP project) emits php-core or language-agnostic, from the `php-core` and `reliability` families only. `deptrac --stack php` compiles nothing today (no verified Deptrac check applies to it), writes no file and exits 1.

`--params` is a JSON object of string lists, one per parameter in `phparkitect.json` under `params`. Each entry there says what to put in. For example:

```json
{
  "modules": ["Billing", "Orders"],
  "applications": ["Admin", "Web"],
  "cross_module_allowed": [],
  "cross_module_test_allowed": ["Orders\\Order\\Order"],
  "read_only_namespaces": ["App\\Reporting"],
  "message_class_names": ["*Command", "*Query"]
}
```

Only `active` catalog entries whose PHPArkitect check is `verified` are compiled. A rule that needs a parameter the JSON lacks is skipped, and the command prints `<ID>: skipped, no value for parameter "<name>"`. An empty list is a value: it means "none allowed". A project with a single application must pass `"applications": []`, or SYM-100 rule 2 is skipped with a "no value for parameter" line. SYM-101 needs `cross_module_test_allowed` for its rule on test classes; without it only the rule for production classes is written (`--only SYM-101` then fails, as described below). The Deptrac checks of ISO-001, ISO-005 and SYM-101 need the same parameter and are skipped without it. SYM-076 needs `read_model_query_namespaces`. The PHPArkitect rule of SYM-101 also lets a test import any class in a namespace that ends in `Factory` under another module's `Tests`, because the pattern `*\Tests\*Factory` matches a namespace too; the Deptrac check of SYM-101 catches that import, so run both. A rule identical to one already emitted is dropped (ARCH-003 and ARCH-012 compile to the same rules): the surviving rule's `because` carries the text of every entry that compiled to it, and the group comment names those IDs. The last line is `wrote <php>: N rule(s) from M check(s)`.

The output is a PHP file that returns a list of PHPArkitect `Rule` objects, grouped under a comment per catalog ID. Each rule's `because` text names its rule ID, so a finding links back to the Kanon. Do not edit it; regenerate it.

Include it in the project's `phparkitect.php`:

```php
return static function (Config $config): void {
    $classSet = ClassSet::fromDir(__DIR__ . '/app');

    $config->add($classSet, ...require __DIR__ . '/kanon-rules.php');
};
```

## Write only named rules, and check that a file is current

`phparkitect` and `phpstan` (not `deptrac` or `oxlint`, which reject both options with the usage error, exit 2) take two more options:

```
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel --params params.json --out kanon-rules.php --only ARCH-014,INT-008,MD-010
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel --params params.json --out kanon-rules.php --only ARCH-014,INT-008,MD-010 --check
```

- `--only <ID,ID>` compiles just those IDs, in the same comma format as `prove --only`. The filter runs before identical rules are merged, so an ID you did not name never appears in a comment, `because` or `message` (ARCH-003 and ARCH-012 compile to the same rules, and `--only ARCH-012` mentions only ARCH-012). The output is sorted by ID, so `--only B,A` and `--only A,B` write the same bytes. `--only ""`, `--only ,` and a repeated `--only` are a usage error (exit 2).
- Naming a rule means all of it is in the file, or nothing is written. With `--only`, the command prints one line per problem, leaves an existing `--out` file untouched and exits 1 when a named ID is not in the catalog, has no check of that tool, has a check that is not `verified`, is not `active`, is outside the `--stack`, or needs a parameter `--params` does not give (`<ID>: no value for parameter "<name>"`; one missing parameter fails the whole ID, so SYM-100 with `{}` fails although its first rule needs none). It also fails when a named ID compiled to nothing although no parameter is missing, for example a `per` rule over an empty list (`<ID>: compiled to nothing although no parameter is missing`). An empty list is still a value: if another part of the rule compiles, the empty part is simply absent. A named core check (MD-033) is a PHPStan level, not an item: `phpstan --only MD-033` writes only a comment for it and prints the `note:` line, so set the level in your `phpstan.neon`.
- `--check` compiles in memory, compares the result byte for byte with the `--out` file and writes nothing, with or without `--only`. Exit 0 and `<out> is current: <counts>` when equal. Exit 1 and `<out> is not current: line N differs; running the same command without --check rewrites it` when not, where N is the first line that differs, and exit 1 with `<out> does not exist: running the same command without --check writes it` when the file is missing (it is not created). The compile problems above also exit 1.

The output does not depend on the machine: no timestamps, no absolute paths, no locale-dependent order. A project can therefore commit the generated file and run the `--check` command in CI to catch a file that no longer matches the catalog.

## Compile PHPStan and Deptrac config

```
node kanon/kanon-compile/scripts/compile.mjs phpstan --stack laravel --params <json> --out <neon>
node kanon/kanon-compile/scripts/compile.mjs deptrac --stack symfony --params <json> --out <yaml>
```

Same `--stack`, `--params` and skip rules as `phparkitect`, and the same `params` JSON serves all three tools. Only `active` entries whose check is `verified` are compiled. The last line is `wrote <file>: N item(s) from M check(s)`.

- `phpstan` writes a neon file of disallowed-calls items. Each carries `errorIdentifier: kanon.<ID without hyphen>.<n>` and `message: <ID>: <rule text>`, so a finding names its rule. Core checks (MD-033, PHP-018) set no `parameters.level`, because an include after the project's own config would silently change the level the project chose. The neon carries a comment, and the command prints `note: MD-033, PHP-018 need PHPStan level 6 or higher. Set it in your phpstan.neon.`; set the level in your `phpstan.neon`. A proof run sets its own level. A file PHPStan reports as `phpstan.internal` is an incomplete result: `prove` stops with a crash and `--write` writes nothing. Include it after the extension in the project's `phpstan.neon`: `includes: [vendor/spaze/phpstan-disallowed-calls/extension.neon, kanon.neon]`. `allowIn` paths are relative to the PHPStan working directory.
- `deptrac` writes layers and a ruleset with `analyser.types: [class, function, use]`, so an import counts as a dependency. It has no `paths`: import it from the project's `deptrac.yaml` (`imports: [kanon-deptrac.yaml]`) and set `deptrac.paths` there. Test files no longer need `deptrac.exclude_files`. Leave them in the run, because ISO-001 and ISO-005 tell a test's allowed import from a banned one (next bullet). Each entry's layers are named `<ID>_<layer>` (`INT-001_From`, `ISO-001_Billing`), so entries never share or override a layer, and each layer may depend on every layer of the other entries. With nothing to compile it writes no file and exits 1. An entry with `tests_allow` (ISO-001, ISO-005, SYM-101) needs one more parameter, `cross_module_test_allowed` (declared in `phparkitect.json` under `params`), and is skipped with the usual "no value for parameter" line when it is absent. An empty list is a value: it turns the check on and allows none.
- `deptrac`, ISO-001 and ISO-005 on test files. A class is a test of the module `Billing` when one of these holds:
  - It is below the module and its name ends in `Test`, for example `Billing\ExpireInvoice\ExpireInvoiceTest`. The suffix is case-sensitive, so `Billing\Prizes\Contest` is production code.
  - It is below the module and its namespace has a `Tests` segment, for example `Billing\ExpireInvoice\Tests\OverdueOrder`.
  - It is below `Tests\Billing` or `Tests\Unit\Billing`. A leading `App\` of the module name is dropped here, so the root tests of `App\Billing` are in `Tests\Billing` too.

  A test may import the classes of another module that `cross_module_allowed` or `cross_module_test_allowed` lists. Each class in `cross_module_test_allowed` brings the `<Class>Factory` of its own namespace with it: `Orders\Order\Order` also allows `Orders\Order\OrderFactory`. No other factory of the module is allowed, so list a factory with another name or in another namespace by its own name. That works for a class below the module, `Tests\Orders` or `Tests\Unit\Orders`. A factory anywhere else, such as `Database\Factories\OrderFactory`, is in no layer, so an import of it is never reported, from production code either. Every other import of another module's class is reported, its test classes included. Production code of another module that imports the listed model or its factory is reported too.

  What follows from these rules:
  - A helper or a fake in a slice folder whose name does not end in `Test` is judged as production code. Put it in the slice's `Tests` namespace to let it import a factory.
  - A file's imports count for every class in that file. In a slice folder, a fake declared in the same file as `ExpireInvoiceTest` is production code, so it is reported for the test's factory import. Give it its own file.
  - `Tests\Feature\...` is in no layer and is not checked, because ISO-018 puts the tests that run two modules there. Any other namespace under the root `Tests`, such as `Tests\Integration\...`, is not checked either. Review the imports of those tests.
  - The root `tests` folder must be in `deptrac.paths`. Without it those tests are not checked, and nothing warns.
  - Deptrac gives a class the dependencies of its parent class and of the traits it uses. When the run reads a shared `Tests\TestCase` or a shared trait that depends on a class of one module, it checks that dependency for each test that extends or uses it, and names the file of the `TestCase` or trait in the report.
  - A helper that is itself test code and is listed in `cross_module_test_allowed`, such as a factory kept in `Tests\Orders`, may not import a listed model or factory of another module: the import is reported. A factory beside its model (ARCH-007) has no right to such an import either. Keep a helper that needs one out of the list, in the module whose tests use it.
  - The other Laravel Deptrac checks (AUTH-007, INT-001, ISO-009, ISO-011) read test files too, and their rules have no exception for tests. A project that removes its `exclude_files` can get new reports from them.
- Some PHPStan checks use rule classes of the Kanon instead of disallowed-calls items, for example MD-002 (`$fillable` on a model) and SYM-017 (the return type of a handler). They are written by hand in `rules/phpstan-rules.php`. When a compiled check needs one, `phpstan` also writes a copy of that file, marked as generated, next to `--out`, named after it (`kanon.neon` gets `kanon-rules.php`), and the neon includes the copy and registers the classes as services. Commit both files; the project needs no autoload entry and no other include. The classes need PHP 8.4 or newer and are tested on PHPStan 2.3.7 and 2.4.0. Leave the copy out of the project's formatter, because `--check` compares both files byte for byte and exits 1 when either is missing or differs. Without such a check only the neon is written, and an older copy is not deleted. A class name pattern in `--params` that holds `@` or `:` (`@name`, `Foo::BAR`) is an error for these checks: nothing is written and the command exits 1. The finding has the same identifier, and its message says what was found before the rule text (`App\Member declares $fillable. MD-002: ...`).
- spaze keeps one item per key and drops an earlier item with the same key; the key is the disallowed name plus, for function, method and static calls, `allowExceptParams` or an alias of it. When two items share a key and any other field differs, `phpstan` writes nothing, exits 1 and names both rules, with `--only` and `--check` too. To resolve it for a call, repeat the item's parameter condition as `allowExceptParams`, as AUTH-004 does, but only on an item that also has a `disallowInInstanceOf` or `allowExceptInInstanceOf` context (`check` rejects `disallowIn`, `disallowInFunctions` and `disallowInMethods`, which `prove` cannot probe): without one the extension reads it as a real condition and the item goes silent for every other argument. The command cannot see the items in the project's own `phpstan.neon`, and one of those with the same key silently replaces the Kanon item.

## Compile Oxlint rules for a Next.js project

```
node kanon/kanon-compile/scripts/compile.mjs oxlint --stack nextjs --out kanon.oxlintrc.json
```

`--stack nextjs` is required, and any other value is a usage error here. There is no `--params`. The `nextjs` stack takes the entries of the Next.js families (the ones `kanon/catalog/families.json` points at `kanon/nextjs-kanon/`) whose `scope` is `nextjs` or `language-agnostic`. Only `active` entries whose Oxlint check is `verified` are compiled. The last line is `wrote <file>: N rule(s) from M check(s)`; with nothing to compile it writes no file and exits 1.

The file is JSON with `//` comments, which Oxlint reads in a config file. Oxlint rules carry no message, so each rule has a comment naming its rule ID and rule text (`// UI-024: Every next/image has an alt.`); a finding in Oxlint's output names the Oxlint rule, and the comment links it back to the Kanon. A rule two entries share is written once, with a comment line per ID. Do not edit it; regenerate it. Include it from the project's `.oxlintrc.json`:

```json
{ "extends": ["./kanon.oxlintrc.json"] }
```

The fragment sets `plugins`, `rules` and, for an entry with `exempt` globs (UI-051: test and story files), an `overrides` block that turns the rule off there. For an entry that loads a JS plugin it also sets `jsPlugins`, a list of bare package specifiers, and for a type-aware entry `"options": { "typeAware": true }`. Oxlint skips type-aware rules without that option, with no message.

A consuming project installs the extra packages the fragment names, at these exact versions (the tested set; they are the `packages` of `oxlint.json`):

- `oxlint-tsgolint@7.0.2007`, for the type-aware rules (TOOLING-011 `typescript/no-unnecessary-condition`, TYPES-022 `typescript/unbound-method`). Oxlint finds it through `node_modules/.bin` or a parent `node_modules`, and `node` must be on PATH.
- `@tanstack/eslint-plugin-query@5.108.7`, the JS plugin of TOOLING-005. It pulls in its eslint and typescript peers.
- `vite-plus@1.10.0`, which holds the `vite-plus/oxlint-plugin` JS plugin of TYPES-022 and brings its own copy of oxlint; keep the top-level `oxlint` at 1.94.0.

Oxlint resolves `jsPlugins` specifiers from the folder of the config that names them, so install the packages where `kanon.oxlintrc.json` sits or in a parent folder, and run the type-aware rules with a `tsconfig.json` in the project. Guard-test rows (Vitest `architectureRules.test.ts`) and tsc fragments are not compiled for the Next.js stack. The Node and NestJS stacks have them, in the next section.

## Compile Oxlint, tsc and Vitest rows for a Node or NestJS project

```
node kanon/kanon-compile/scripts/compile.mjs oxlint --stack node --out kanon.oxlintrc.json
node kanon/kanon-compile/scripts/compile.mjs tsc --stack node --out kanon.tsconfig.json
node kanon/kanon-compile/scripts/compile.mjs vitest --stack node --out test/architectureRules.test.ts [--allowlists allowlists.json]
```

Use `--stack nestjs` for a Nest app. The `node` stack takes the families of `kanon/typescript-kanon/` and `kanon/node-kanon/` (a family is a reference file name there) and the scopes `typescript`, `node` and `language-agnostic`. The `nestjs` stack adds the six families of `kanon/nestjs-kanon/` and the scope `nestjs`. A test keeps the two lists equal to those folders. Only `active` entries whose check is `verified` are compiled. Each command writes nothing and exits 1 when no check applies, and none of them takes `--params`. The last line of each is `wrote <file>: N rule(s) from M check(s)` (Oxlint), `N option(s) from M check(s)` (tsc) or `N row(s)` (Vitest).

An entry may be replaced in a stack by another pack, for example NTOOL-002 (`erasableSyntaxOnly`) by NESTTOOL-003. Its spec says so with `superseded_in`, and the entry is then left out of that stack's output, its clash check and the cross-check.

**Oxlint.** The file is the same kind as the Next.js one: `plugins`, `rules`, `options.typeAware`, and `overrides`, with a `@generated` comment on the first line. A rule that carries a message (`no-restricted-imports`, `no-restricted-properties`, `no-restricted-globals`, `vitest/no-restricted-matchers`) has the rule ID and text in every message. An entry can limit its rules to `files` and switch them off in `exempt`. Oxlint replaces the options of a rule in an override and does not add to them, so the command works out, for each rule, the regions that the `files` and `exempt` lists of all entries cut the tree into, and writes one override per region with the merged options of the entries that hold there. A zone ban such as `@nestjs/cqrs` in `src/**` therefore also keeps the base ban of NISO-011 in that zone. A rule whose entries cannot merge (two severities, or options that are not lists of names) is a problem and nothing is written. Include the file from the project's `.oxlintrc.json` with `extends`. The globs in its overrides resolve from the folder of the project config that extends it, so `src/**` means `src/**` of the project. Do not set the same rule in the project's own `rules`: a setting there replaces the generated list outside the overrides. The Node stacks need the `plugins` of the fragment and, for type-aware rules, `oxlint-tsgolint` and a `tsconfig.json`.

**tsc.** The file is a tsconfig with `//` comments, and it holds only `compilerOptions`. Each option has one comment line per entry that sets it (`// NESTTOOL-004: <rule text>`). Two entries that set one option to one value share it. Two values for one option is a problem. A project uses it with `"extends": "./kanon.tsconfig.json"` in its own `tsconfig.json`, which keeps the other options of "Config to copy" in `kanon/node-kanon/references/node-tooling.md` (or `kanon/nestjs-kanon/references/nestjs-tooling.md`).

**Vitest.** The file is `test/architectureRules.test.ts`: the helper (the first `ts` block of `kanon/node-kanon/references/guard-rows.md`), then every declaration that the wanted rows use, then the rows. The rows come from the `ts` blocks of `kanon/node-kanon/references/guard-rows.md` and `kanon/nestjs-kanon/references/guard-rows.md`, each block split into top-level statements, and a row that uses a declaration of the other file (NESTPERS-004 uses `PERSISTENCE_FILES`) gets it once, in order. Each row has a comment `// <ID>: <rule text>`. The header says that the file is generated, so `isGenerated` in `kanon/kanon-pr-audit/scripts/changes.mjs` skips it in the audit. Exceptions do not go into the file. `--allowlists` takes a JSON file `{ "<ID>": [{ "key": "...", "reason": "..." }] }` and writes the entries into `allowlist: []` of that row. An ID that is not in the output, a blank reason, a blank key or any other shape is a problem, and nothing is written. Run it with `vitest run test/architectureRules.test.ts`.

Oxlint's `no-unused-vars` and `typescript/no-unnecessary-condition` can report on the generated file, because the helper holds declarations that the compiled rows do not use. Add the file to `ignorePatterns` of the project's `.oxlintrc.json`, or turn those two rules off for it in an override.

## Prove the checks

```
node kanon/kanon-compile/scripts/compile.mjs prove
node kanon/kanon-compile/scripts/compile.mjs prove --write
node kanon/kanon-compile/scripts/compile.mjs check
```

- `prove` runs every PHPArkitect, PHPStan, Deptrac, Oxlint, tsc and Vitest check on its examples and compares the result to the catalog. It proves up to eight checks at the same time, one per worker thread, and prints the lines in catalog order. It exits 0 and prints `prove ok: <n> verified, <m> draft of <total> PHPArkitect checks` and one `prove ok: PHPStan <n> verified, <m> draft of <total>` line per other tool, or exits 1 and prints one line per mismatch. It fails with a message if PHP or a `vendor/bin/` tool is missing, and exits 1 when a tool crashes on any check, draft or not (`prove --write` then writes nothing). `prove --only ID,ID` proves just those checks and cannot be combined with `--write`. All its temporary files go into one folder, which is removed when it ends, also when Ctrl-C, SIGTERM or SIGHUP stops it; after SIGKILL or SIGQUIT the folder `kanon-compile-prove-*` stays. The cross-check also skips an example that declares no `namespace`.
- A check is proven only if each rule in the entry's spec (each item of `rules`, before `per` expansion; for a `per` rule, at least one expanded rule) reports a violation on the bad example, the good example has none, and the rules still select a class in the good example. Then the cross-check runs the same rules over the good example of every other entry in the same stack (laravel stack: laravel, filament, php-core, language-agnostic; symfony stack: symfony, php-core, language-agnostic; php-core belongs to both). A violation there keeps the check `draft`, and the reason names that entry's ID. An example that does not parse or holds no class is skipped.
- A mismatch line reads `<ID>: catalog status is "<status>" but the proof says "<status>" (<reason>)`. Either the example or the spec is wrong, or the status is stale. The reason says which: the bad example trips nothing, the good example trips the rules, an example does not parse, or an example lacks a class the rules select. Fix the example or the spec, never the rule text. A draft check without a `draft` reason in the spec is also a mismatch.
- `prove --write` sets each check's `status` in the catalog to what the proof says and prints the draft reasons. It edits only the `status` lines, of the named tool's check.
- PHPStan: one run per example with a generated neon (the entry's items, the `stubs/*.php` files in `scanFiles`, `phpVersion: 80500`). Only errors with the entry's own tag count. A check proves only when every item trips on the bad example and none trips on the good one. An item that bans several names or contexts also gets probe classes, one per name in its first `disallowInInstanceOf` context and one per later context, run with the check's own config: a silent probe keeps the check `draft` and the reason names the item and the name. An item that bans only some arguments carries a `probe` argument list (for example `["status: 403"]`), used by the probes and never emitted. The cross-check runs the check over the other entries' good examples in one run; an example that does not parse is left out, and any parse error in that run fails `prove`.
- Oxlint: the pinned oxlint and the extra packages of the entries being proved are installed into a scratch folder, then each rule of the entry runs alone, in a config that turns Oxlint's default categories off, on `examples.bad` and `examples.good` (written as `Example.tsx`). Each run happens in a folder under the install folder, with a `tsconfig.json` (`strict: true`), so `jsPlugins` specifiers and oxlint-tsgolint resolve from its `node_modules`; the install's `.bin` is first on PATH. A config with `typeAware` also sets `options.typeAware`. Oxlint with no tsgolint prints plain text and exits 1, which is a crash, not a result. A rule proves when the bad example has a diagnostic from it and the good one has none. A diagnostic without a rule is a syntax error, so an example that does not parse is a mismatch, never a pass. Then all the entry's rules run over the good example of every other entry of the nextjs stack: a diagnostic there keeps the check `draft` and the reason names that entry's ID, so write each good example to satisfy every compiled rule. A failed `npm install` stops `prove` with a line that says it needs the network.
- Oxlint, Node and NestJS: the example is a project folder, not one `Example.tsx`. `bad_project` and `good_project` in the catalog entry (see "The spec file") name the path of the example text, default `src/example.ts`, and other files. Each folder holds `package.json` (`"type": "module"`), the `tsconfig.json` of "Config to copy" (for a NestJS-only entry with `experimentalDecorators` and `emitDecoratorMetadata` and without `erasableSyntaxOnly`) and the files, and sits under the install folder so packages resolve. Each rule of the entry runs alone on the bad and the good project with its `files` and `exempt` (the Next.js proof drops `exempt`), with a config in the project folder. The good project needs a file inside `files` and outside `exempt`, or a pass proves nothing. Then all the entry's rules run over the good project of every other entry that is in effect in a stack they share, each in a folder of its own. Last, for each stack where the entry is in effect, the whole compiled fragment of that stack (every entry with a spec, draft or verified) runs over the entry's bad project: each of its rules must still report, and a rule that carries a message must name the entry's ID in the message or the help. A failure keeps the check `draft` and the reason names the stack.
- tsc: the option is on, the bad project gets one of the entry's `codes`. The option is off (the opposite value for a boolean, left out for any other), the bad project gets none of them. The option is on, the good project has no error. The main file must sit inside the `include` of the tsconfig. The other entries' good projects run with the option on and off, and only an error that appears with it on counts. A diagnostic without a file, or tsc that did not run, is a crash.
- Vitest: a project with `test/architectureRules.test.ts` holding only this row runs with the JSON reporter. The proof lifts the 40-character limit of Vitest's assertion messages with a config outside the project. The bad project must fail with a line `<ID> <file>:<line>` of this row. A row that scans no file, repeats an ID or has an unused allowlist entry is not a violation. The good project must pass. The good projects of the other entries run in one Vitest run over a parent folder, and only violation lines count. A test file that does not load is a crash.
- Deptrac: one run per example. The bad example must report a violation, the good one none, and the good one must reach a layer (an allowed or uncovered dependency).
- `check` validates `phparkitect.json`, `phpstan.json`, `deptrac.json`, `oxlint.json`, `tsc.json` and `vitest.json` against the catalog (the last two may be absent: an absent file counts as empty, and every tsc or Vitest check then lacks a key) without PHP or the network (every check of the tool has a key, a key holds a spec or a `draft` reason, only known disallowed-calls sections, only the keys the extension knows in a section, no narrowing key without a probe, declared parameters, `proof_params` complete). For `phparkitect.json`: every PHPArkitect check has a key, every parameter is declared, every expression exists, no entry carries two PHPArkitect checks, and no `{param}` sits inside a longer string (only a whole list element is substituted; `{item}` may sit in a string).

## The spec file

`kanon/kanon-compile/phparkitect.json` holds:

- `imports`: short class names the examples use without a `use` line, mapped to their full names, so a snippet parses.
- `params`: the project parameters and what each means.
- `entries`: one key per catalog ID that has a PHPArkitect check. Each holds either `rules` (a `that` and `should` list of PHPArkitect expressions, `{param}` tokens, optional `per` to emit one rule per list item) or a `draft` reason that says why no built-in expression covers the check. `proof_params` gives the values `prove` uses for the entry's parameters.

To add a spec for a new catalog check: give the entry a PHPArkitect check in the catalog with `coverage` and `status: draft`, add `bad` and `good` examples, add its key under `entries`, run `prove`, then `prove --write`. If no rule fits, write the `draft` reason instead of `rules`.

`oxlint.json` has no `imports` or `params`. Its top-level `packages` maps each extra npm package to an exact version (`oxlint-tsgolint`, `@tanstack/eslint-plugin-query`, `vite-plus`); the `oxlint` pin itself is `OXLINT_VERSION` in `oxlint.mjs`. An entry holds `rules` (an Oxlint rule name mapped to `"error"`, `"warn"` or `[severity, ...options]`, as in a config file), optional `plugins` (the Oxlint plugins the rules need), `jsPlugins` (JS plugin specifiers, each from a package in `packages`: a scoped specifier belongs to its first two path segments, any other to its first), `typeAware: true` (the rules need type information; `packages` must hold `oxlint-tsgolint`), `exempt` (globs where the rules are off) and `note` (a non-empty string naming what the rules do not cover, for example UI-021's keyboard half; it is not written to the fragment), or a `draft` reason. Every Oxlint check in the catalog has a key. One rule name may appear in two entries only with the same setting. A check that needs a flag instead of a rule (TYPES-039's `--max-warnings 0`) cannot be proved here and carries a `draft` reason; type information and JS plugins are supported through `typeAware` and `jsPlugins`. To prove a new type-aware or JS-plugin check, add the package and its exact version to `packages`, and name it in this file's list of pins. To add one: give the catalog entry an Oxlint check with `coverage` and `status: draft`, add `bad` and `good` examples as TSX, add its key, run `prove`, then `prove --write`.

`phpstan.json` and `deptrac.json` share `imports` and `params` with `phparkitect.json`. In `phpstan.json` an entry holds `disallowed` (disallowed-calls sections as the extension reads them, `{param}` tokens as whole list elements, never `message` or `errorIdentifier`) or `level` with `identifiers` (a core check) or `rules` (a list of rule classes from `rules/phpstan-rules.php`, each `{ "rule": "<class>", ... }` with the constructor arguments after the identifier and the message), plus optional `proof_params`, `imports` and `draft`. In `deptrac.json` an entry holds `layers`: `{per, shared, allow}` (one layer per item of a list parameter, no dependency between them, shared namespaces allowed from all, allowed classes kept in a `<module> (allowed)` layer; the optional `tests_allow`, a list or one `{param}` token, adds test layers: a module's classes under a `Tests` namespace segment leave its layer and form `<module> tests` and `<module> factories` (the `*Factory` classes under `Tests`), the `tests_allow` classes of the module sit in a `<module> (test allowed)` layer (which the module's `(allowed)` layer may also depend on), and any module's tests may depend on every module's `factories` layer and on every `(test allowed)` layer, so no other cross-module import from tests is allowed and no production layer may depend on a test layer. Without `tests_allow` the layers are the ones above, unchanged. The optional `tests_beside_code: true`, valid only with `tests_allow`, is for tests that sit next to the code they test: a class is a test by the name and namespace rule under "Compile PHPStan and Deptrac config", there is no `factories` layer, and each `tests_allow` class brings its `<Class>Factory` into the `<module> (test allowed)` layer. A class that is also in `allow` stays in the `<module> (allowed)` layer. Each layer of a module may depend on the module's other layers, only its tests may also depend on the `(test allowed)` layers of other modules, and no layer of a module may depend on another module's tests) or `{from, to}` (one forbidden direction). A `rules` item names one thing (one property, one bus, one class name pattern or `{param}`), so its bad example shows that it is found and it needs no probe; to ban two names, write two items. A new rule class goes into `rules/phpstan-rules.php` and its arguments into `RULE_ARGUMENTS` in `phpstan.mjs`; add the look-alikes it must not report to the real PHPStan tests. Framework classes the proofs need are shells in `stubs/*.php`, loaded by `scanFiles` in proofs only and never emitted; each stub file lists the entries that need it.

**Node and NestJS entries.** A catalog example may carry `examples.bad_project` and `examples.good_project`: `{ "path": "src/config/config.ts", "files": [{ "path": "src/b.ts", "code": "..." }] }`. `path` is where the text of `bad` or `good` goes (default `src/example.ts`), and `files` are the other files of the project. A path is relative to the project: no absolute path, no `..`, no backslash, and the same path twice in one project is a problem for `check`. The schema is in `kanon/catalog/schema.json`.

`oxlint.json` entries may also hold `files` (globs where the rules are on, default everywhere), `exempt` (globs where they are off), `needs` (npm packages the examples import, each pinned in `packages`) and `superseded_in` (`{ "nestjs": "NESTTOOL-008: why" }`, the stacks where another pack replaces the entry). Globs support `*`, `**`, `?` and `{a,b}`, and a slashless glob matches at any depth. Brackets, `!`, backslashes and `**` inside a segment are refused.

`kanon/kanon-compile/tsc.json` has an optional `packages` and `entries`. An entry holds `options` (the `compilerOptions` the check turns on), `codes` (the TS error codes the bad example gets, such as `["TS1294"]`), and optional `needs` and `superseded_in`, or a `draft` reason. Every catalog check with the tool name `tsc` has a key. DESIGN-004 is a Next.js check and carries a `draft` reason, because tsc checks are compiled for the node and nestjs stacks only.

`kanon/kanon-compile/vitest.json` has a top-level `helper` (the Markdown file whose first `ts` block is the helper) and `entries`. An entry holds `rows` (the Markdown file that holds the row with the entry's ID) and optional `needs` and `superseded_in`, or a `draft` reason. Paths are relative to the root. The catalog tool name is `Vitest`, not `repo guard test`. Every check with that name has a key.

A package that two spec files pin at two versions is a problem for `check`. The tests run against a fixture root, `kanon/kanon-compile/fixtures/node/` (`--root` takes it), because the Node rules are prose and have no catalog rows yet. Its entries use real rule IDs and texts.

**Reuse for Vue and Nuxt (#400).** The Vue and Nuxt stacks can take `kanon/kanon-compile/scripts/option-sets.mjs` for the merge of options over `files` and `exempt`, `kanon/kanon-compile/scripts/example-project.mjs` for the project folder and the pinned install, and the `bad_project` and `good_project` fields of the catalog. A new stack adds its families and scopes to `STACKS` and its tools to `TOOL_STACKS` in `kanon/kanon-compile/scripts/shared.mjs`, and its default example path to `DEFAULT_EXAMPLE_PATH`.
