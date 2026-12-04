---
name: kanon-compile
description: >-
  Compiles the Kanon's PHPArkitect, PHPStan and Deptrac checks into project config for a Laravel or
  Symfony project (PHPArkitect rules, a PHPStan neon, a Deptrac YAML), and proves each check on the bad
  and good examples of its catalog entry. Use it when the user invokes /kanon-compile, or asks to generate
  PHPArkitect, PHPStan or Deptrac config from the Kanon, to enforce the Kanon in CI with them, or to check
  that a catalog check still proves after an edit. It never generates Pest tests.
---

# kanon-compile

The Kanon catalog (`kanon/catalog/*.json`) marks some rules with a PHPArkitect, PHPStan or Deptrac check. `kanon-compile` turns those checks into project config, and runs each check's config on the entry's `bad` and `good` examples to prove it: the bad example must trip it, the good one must not. A check that proves gets `status: verified` in the catalog. One that cannot stays `draft`, with its reason in the tool's spec file. It never generates Pest.

| Tool | Spec file | Output |
|---|---|---|
| PHPArkitect | `phparkitect.json` | a PHP file of rules |
| PHPStan | `phpstan.json` | a neon built on `spaze/phpstan-disallowed-calls` and PHPStan's own error identifiers |
| Deptrac | `deptrac.json` | a YAML of layers and a ruleset |

## Setup

Needs PHP 8.5 or newer, Composer and Node 22.18 or newer (or 24.2 or newer). It pins PHPArkitect 1.3, PHPStan 2.4, `spaze/phpstan-disallowed-calls` 4.15 and Deptrac 4.7.

```
composer install --working-dir=kanon/kanon-compile
```

The first run needs the network. `vendor/` is git-ignored.

## Compile rules for a project

```
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack laravel --params <json> --out <php>
node kanon/kanon-compile/scripts/compile.mjs phparkitect --stack symfony --params <json> --out <php>
```

`--stack` is required, and anything but `laravel` or `symfony` is a usage error. `laravel` emits entries whose `scope` is laravel, filament, php-core or language-agnostic. `symfony` emits symfony, php-core or language-agnostic.

`--params` is a JSON object of string lists, one per parameter in `phparkitect.json` under `params`. Each entry there says what to put in. For example:

```json
{
  "modules": ["Billing", "Orders"],
  "applications": ["Admin", "Web"],
  "cross_module_allowed": [],
  "read_only_namespaces": ["App\\Reporting"],
  "message_class_names": ["*Command", "*Query"]
}
```

Only `active` catalog entries whose PHPArkitect check is `verified` are compiled. A rule that needs a parameter the JSON lacks is skipped, and the command prints `<ID>: skipped, no value for parameter "<name>"`. An empty list is a value: it means "none allowed". A project with a single application must pass `"applications": []`, or SYM-100 rule 2 is skipped with a "no value for parameter" line. A rule identical to one already emitted is dropped (ARCH-003 and ARCH-012 compile to the same rules): the surviving rule's `because` carries the text of every entry that compiled to it, and the group comment names those IDs. The last line is `wrote <php>: N rule(s) from M check(s)`.

The output is a PHP file that returns a list of PHPArkitect `Rule` objects, grouped under a comment per catalog ID. Each rule's `because` text names its rule ID, so a finding links back to the Kanon. Do not edit it; regenerate it.

Include it in the project's `phparkitect.php`:

```php
return static function (Config $config): void {
    $classSet = ClassSet::fromDir(__DIR__ . '/app');

    $config->add($classSet, ...require __DIR__ . '/kanon-rules.php');
};
```

## Compile PHPStan and Deptrac config

```
node kanon/kanon-compile/scripts/compile.mjs phpstan --stack laravel|symfony --params <json> --out <neon>
node kanon/kanon-compile/scripts/compile.mjs deptrac --stack laravel|symfony --params <json> --out <yaml>
```

Stacks, `--params`, skipped checks and the last `wrote ...` line work as for `phparkitect`, and the params file is the same one. The parameters PHPStan and Deptrac add are `handler_class_names`, `admin_namespaces`, `customer_role_enum_namespaces` and `domain_class_names`. Only `active` entries whose check for that tool is `verified` are compiled. `deptrac` with no check compiled (every one skipped, or none verified in the stack) writes no file, prints `no Deptrac check compiled: nothing written` and exits 1, since Deptrac rejects a config with no layers.

Include the neon next to the extension, then run PHPStan as usual. The generated file has no `includes`, so the project's own neon holds both:

```neon
includes:
    - vendor/spaze/phpstan-disallowed-calls/extension.neon
    - kanon-phpstan.neon
```

- The project needs `spaze/phpstan-disallowed-calls` in its own `composer.json`. Every finding carries the Kanon ID in its message and the identifier `kanon.<ID without the hyphen>.<n>`, n the number of the check's ban item.
- A check with a `level` (MD-033, PHP-018) sets the project-wide PHPStan level: the file's `level` is the highest any compiled check needs, and it applies to every rule PHPStan runs, not only that check's identifier. A `level` in the project neon overrides the included one, so a lower project level silently turns those checks off.
- `allowIn` paths such as `config/*.php` (INT-011, PERS-007) are relative to the directory PHPStan runs in, not to the neon file (checked with PHPStan 2.4 and disallowed-calls 4.15), so run it from the project root or set `filesRootDir` in the project neon to the root. PHPStan caches results in `tmpDir`: after changing where it runs from, clear the cache, or an earlier result may hide the difference.
- The `Framework` and `Shared` layers match the root namespaces named `Framework` and `Shared`, so a project without them gets empty layers there. Deptrac reads `./app` for `laravel` and `./src` for `symfony`.
- The Deptrac YAML holds one layer per module plus the layers other checks add. A class in `cross_module_allowed` sits in its module's `<module> (allowed)` layer: that layer has its module's ruleset, so the class may not depend on another module, and every other module may depend on it. A class that sits in two of them, such as `Billing\IssueInvoiceHandler` in `Billing` and in the handler layer, makes Deptrac print a warning. The warning does not change the exit code, and the ruleset still reports only the forbidden edges.

## Prove the checks

```
node kanon/kanon-compile/scripts/compile.mjs prove
node kanon/kanon-compile/scripts/compile.mjs prove --write
node kanon/kanon-compile/scripts/compile.mjs check
```

- `prove` runs every PHPArkitect, PHPStan and Deptrac check on its examples and compares the result to the catalog. It exits 0 and prints one line per tool, `prove ok: <n> verified, <m> draft of <total> PHPArkitect checks`, then `prove ok: PHPStan <n> verified, <m> draft of <total>` and `prove ok: Deptrac ...`, or exits 1 and prints one line per mismatch. A PHPStan or Deptrac mismatch line is `<ID>: [PHPStan] ...`. It fails with a message if PHP or a `vendor/bin/` tool is missing, and exits 1 when a tool crashes on any check, draft or not (`prove --write` then writes nothing). A tool that runs over 300 s is a crash that names it. The cross-check also skips an example that declares no `namespace`.
- PHPStan counts only the findings tagged with one of the check's `kanon.<ID>.<n>` identifiers, plus the core identifiers the spec lists. A framework class missing from the snippet is noise, and a `phpstan.parse` finding means the example does not parse. The proof loads the framework shells in `kanon/kanon-compile/stubs/`, used by `prove` only, each with a header comment listing the catalog IDs that need it. Deptrac proves a good example only when it reports at least one allowed dependency.
- A check is proven only if each rule in the entry's spec reports a violation on the bad example, the good example has none, and the rules still select a class in the good example. For PHPArkitect a rule is an item of `rules`, before `per` expansion (for a `per` rule, at least one expanded rule). For PHPStan it is an item of `disallowed`, numbered `<n>` from 1 across the sections in emission order (`disallowedFunctionCalls` first, as `DISALLOWED_SECTIONS` lists them), each with its own `kanon.<ID>.<n>` tag, and the listed `identifiers` of a `level` check count as one more item. A Deptrac check is one rule. The reason names the silent ones: `Rules 2 and 3 of 4 report no violation on the bad example.` Once the examples prove, a PHPStan item that lists several names (functions, methods, classes, attributes, superglobals) also gets one name probe per name: a generated class that uses that one name where the item bans it, all of a check's probes in one run with its own config. An item with several `disallowInInstanceOf` values also gets one probe per value after the first, with its first name in that context, whether it lists one name or several. Each probe must trip its own item's tag, or the reason names the item and the name, or the item and the context: `The name probes of item 1 Error report no violation.`, `The name probes of item 1 context Billing\Invoice report no violation.` A `*` in a name is probed as `KanonProbe`, so a wildcard ban is probed on a name it matches. An item with another `disallowIn*` option, or in another section, has no probe and keeps the check `draft`. Then the cross-check runs the same rules over the good example of every other entry in the same stack (laravel stack: laravel, filament, php-core, language-agnostic; symfony stack: symfony, php-core, language-agnostic; php-core belongs to both). A violation there keeps the check `draft`, and the reason names that entry's ID. An example that holds no class is skipped. For PHPArkitect an example that does not parse is skipped too. PHPStan analyses none of the files when one does not parse, so for PHPStan and Deptrac a good example of another entry that does not parse gives no verdict: `prove` reports a crash naming the tool, never "no conflict".
- A mismatch line reads `<ID>: catalog status is "<status>" but the proof says "<status>" (<reason>)`. Either the example or the spec is wrong, or the status is stale. The reason says which: the bad example trips nothing, the good example trips the rules, an example does not parse, or an example lacks a class the rules select. Fix the example or the spec, never the rule text. A draft check without a `draft` reason in the spec is also a mismatch.
- `prove --write` sets each check's `status` in the catalog to what the proof says and prints the draft reasons. It edits only the `status` lines, each tool's own.
- `check` validates the three spec files against the catalog without PHP and prints `<file> ok` per file: every check has a key, every parameter is declared, every expression, disallowed-calls section and layers key exists, no entry carries two checks of one tool, and no `{param}` sits inside a longer string (only a whole list element is substituted; `{item}` may sit in a string).

## The spec files

`phparkitect.json` holds the shared `imports` and `params`, and the PHPArkitect entries. `phpstan.json` and `deptrac.json` hold `entries` only, and read the shared parameters and imports from `phparkitect.json`. Every PHPStan and Deptrac check has a key. A key holds a spec, a `draft` reason, or both. A spec with a `draft` reason is a check whose proof is expected to fail, and `prove` reports it if the proof passes. "Needs a custom PHPStan rule." marks a check that only a hand-written PHPStan `Rule` class can enforce.

- `phpstan.json` entry: `disallowed`, a map from a `spaze/phpstan-disallowed-calls` section (`disallowedFunctionCalls`, `disallowedMethodCalls`, `disallowedClasses` and the others) to its items, with `{param}` tokens; or `level` with `identifiers`, for a check PHPStan's own rules cover. `proof_params` gives the values `prove` uses.
- `probe` on a `disallowed` item: the PHP argument list each name probe of the item passes, for an item that bans only some arguments, such as `"probe": "status: 403"` (SYM-060) or `"probe": "fetch: 'EAGER'"` (SYM-098). Named arguments fit every name of the item. It is never emitted. A name probe sits in a class whose name matches its `disallowInInstanceOf` value (the first one for a probe per name), each `*` replaced (`*Handler` gives `KanonProbe\KanonProbe1Handler`, `Billing\*` gives `Billing\KanonProbe1`). A plain class value is extended when a stub in `stubs/` declares it (`Illuminate\Database\Eloquent\Model`). Otherwise the probe takes that exact name (`Billing\Invoice`), and a later probe of the same class in the run extends that first one.
- `deptrac.json` entry: `layers` with `per` (one layer per list item, optional `shared` and `allow`; each `allow` class stays in its module and gets a `<module> (allowed)` layer) or `from` and `to`. The spec names the forbidden edges, and the YAML writer allows every other pair.

`phparkitect.json` holds:

- `imports`: short class names the examples use without a `use` line, mapped to their full names, so a snippet parses.
- `params`: the project parameters and what each means.
- `entries`: one key per catalog ID that has a PHPArkitect check. Each holds either `rules` (a `that` and `should` list of PHPArkitect expressions, `{param}` tokens, optional `per` to emit one rule per list item) or a `draft` reason that says why no built-in expression covers the check. `proof_params` gives the values `prove` uses for the entry's parameters.

To add a spec for a new catalog check: give the entry a PHPArkitect check in the catalog with `coverage` and `status: draft`, add `bad` and `good` examples, add its key under `entries`, run `prove`, then `prove --write`. If no rule fits, write the `draft` reason instead of `rules`.
