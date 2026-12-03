---
name: kanon-compile
description: >-
  Compiles the Kanon's PHPArkitect checks into PHPArkitect rules for a Laravel or Symfony project, and
  proves each check on the bad and good examples of its catalog entry. Use it when the user invokes
  /kanon-compile, or asks to generate PHPArkitect rules from the Kanon, to enforce the Kanon in CI with
  PHPArkitect, or to check that a catalog check still proves after an edit. It never generates Pest tests.
---

# kanon-compile

The Kanon catalog (`kanon/catalog/*.json`) marks some rules with a PHPArkitect check. `kanon-compile` turns those checks into PHPArkitect rules, and runs each check's rules on the entry's `bad` and `good` examples to prove them: the bad example must trip the rules, the good one must not. A check that proves gets `status: verified` in the catalog. One that cannot stays `draft`, with its reason in `phparkitect.json`. It never generates Pest.

## Setup

Needs PHP 8.5 or newer, Composer and Node 22.18 or newer (or 24.2 or newer). It pins PHPArkitect 1.3.

```
composer install --working-dir=kanon/kanon-compile
```

The first run needs the network. `vendor/` is git-ignored.

## Compile rules for a project

```
node kanon/kanon-compile/scripts/compile.mjs phparkitect --params <json> --out <php>
```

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

Only `active` catalog entries whose PHPArkitect check is `verified` are compiled. A rule that needs a parameter the JSON lacks is skipped, and the command prints `<ID>: skipped, no value for parameter "<name>"`. An empty list is a value: it means "none allowed". The last line is `wrote <php>: N rule(s) from M check(s)`.

The output is a PHP file that returns a list of PHPArkitect `Rule` objects, grouped under a comment per catalog ID. Each rule's `because` text names its rule ID, so a finding links back to the Kanon. Do not edit it; regenerate it.

Include it in the project's `phparkitect.php`:

```php
return static function (Config $config): void {
    $classSet = ClassSet::fromDir(__DIR__ . '/app');

    $config->add($classSet, ...require __DIR__ . '/kanon-rules.php');
};
```

## Prove the checks

```
node kanon/kanon-compile/scripts/compile.mjs prove
node kanon/kanon-compile/scripts/compile.mjs prove --write
node kanon/kanon-compile/scripts/compile.mjs check
```

- `prove` runs every PHPArkitect check on its examples and compares the result to the catalog. It exits 0 and prints `prove ok: <n> verified, <m> draft of <total> PHPArkitect checks`, or exits 1 and prints one line per mismatch. It fails with a message if PHP or `vendor/bin/phparkitect` is missing.
- A mismatch line reads `<ID>: catalog status is "<status>" but the proof says "<status>" (<reason>)`. Either the example or the spec is wrong, or the status is stale. The reason says which: the bad example trips nothing, the good example trips the rules, an example does not parse, or an example lacks a class the rules select. Fix the example or the spec, never the rule text. A draft check without a `draft` reason in the spec is also a mismatch.
- `prove --write` sets each check's `status` in the catalog to what the proof says and prints the draft reasons. It edits only the `status` lines.
- `check` validates `phparkitect.json` against the catalog without PHP: every PHPArkitect check has a key, every parameter is declared, every expression exists.

## The spec file

`kanon/kanon-compile/phparkitect.json` holds:

- `imports`: short class names the examples use without a `use` line, mapped to their full names, so a snippet parses.
- `params`: the project parameters and what each means.
- `entries`: one key per catalog ID that has a PHPArkitect check. Each holds either `rules` (a `that` and `should` list of PHPArkitect expressions, `{param}` tokens, optional `per` to emit one rule per list item) or a `draft` reason that says why no built-in expression covers the check. `proof_params` gives the values `prove` uses for the entry's parameters.

To add a spec for a new catalog check: give the entry a PHPArkitect check in the catalog with `coverage` and `status: draft`, add `bad` and `good` examples, add its key under `entries`, run `prove`, then `prove --write`. If no rule fits, write the `draft` reason instead of `rules`.
