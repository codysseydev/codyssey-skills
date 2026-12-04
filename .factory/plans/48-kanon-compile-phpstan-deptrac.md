# Plan for #48, Kanon: PHPStan and Deptrac targets in kanon-compile

Issue codysseydev/codyssey-skills#48. Base origin/main e08593f. Branch `factory/48`. Kind: feature. Hand-started `/factory-run`, attempt 1.

## Goal

`kanon/kanon-compile` also turns catalog checks whose tool is PHPStan or Deptrac into project config: a PHPStan neon file built on spaze/phpstan-disallowed-calls and core identifiers, and a Deptrac YAML file of layers and a ruleset. `prove` runs each generated check on the entry's bad and good examples. A check that proves becomes `verified`. One that does not stays `draft` with its reason. No Pest output.

## Measured before planning

Scratchpad prototype, not committed. PHP 8.6.0, Composer 2.11.3, `config.platform.php` 8.5.0.

- The catalog has 84 such checks, all `draft`: 76 PHPStan and 8 Deptrac. No entry has two of them. Six entries also carry a PHPArkitect check: SYM-012, SYM-016, SYM-023, SYM-057, SYM-108 and TEST-001 (PHPStan), and SYM-101 (Deptrac).
- Examples: 36 of the 76 PHPStan checks have a bad and a good example, nearly all in `symfony.json` and `php-core.json`. The other 40 and all 8 Deptrac checks have none. Several Symfony examples are fragments that do not parse once wrapped (SYM-027 is a bare method: `[phpstan.parse] Syntax error, unexpected T_PUBLIC`).
- Rough split by what enforces the coverage text: about 28 config-only (disallowed-calls bans, core typing identifiers, Deptrac layers) and about 48 that need a hand-written PHPStan `Rule` class.
- Versions: phpstan/phpstan 2.4.0, spaze/phpstan-disallowed-calls 4.15.1 and deptrac/deptrac 4.7.3 resolve with phparkitect/phparkitect 1.3.1 in one `composer.json` under platform PHP 8.5.0. `composer check-platform-reqs` passes and `vendor/bin/phparkitect` still runs. Deptrac pulls symfony/* 8.2, which needs PHP 8.4.1 or newer, below the existing 8.5 floor.
- disallowed-calls proved on catalog examples: SYM-004 (`disallowedFunctionCalls` for `getenv()`, `disallowedSuperglobals` for `$_ENV` and `$_SERVER`, `allowInInstanceOf: ['Framework\*']`), PHP-041 (`DateTimeImmutable::__construct()` with no argument or `'now'`; `time()`; `date()` without a timestamp), SYM-060 (`Response::__construct()` with `allowExceptParamsInAllowed` status 403 and `disallowInInstanceOf: ['*Controller']`). Misses recorded for PHP-041: a named-argument-only `new DateTimeImmutable(timezone: $tz)` and `' now'`.
- Method-call bans match only when PHPStan knows the class. With Doctrine absent, SYM-027's bad example gives only `class.notFound`. With a small stub (`interface EntityManagerInterface`, loaded by `scanFiles`) it gives `disallowed.method`. Function, superglobal and `new` bans match by name without stubs. `disallowParamsAnywhere` together with `disallowInInstanceOf` ignores the argument condition; `allowExceptParamsInAllowed` composes correctly.
- Noise: every snippet run reports framework classes as missing (`class.notFound`, `property.notFound`, `return.missing`), even at level 0, and some are not ignorable. The exit code is therefore useless. `errorIdentifier` per disallowed-calls item works: `[kanon.SYM004] Calling getenv() is forbidden`. Identifiers must match `[a-zA-Z0-9](?:[a-zA-Z0-9\.]*[a-zA-Z0-9])?`, so `kanon.PHP-014` is refused and the tag is `kanon.PHP014`. stdout of `--error-format=json` is clean JSON; the banner goes to stderr.
- Deptrac 4.7.3: `vendor/bin/deptrac analyse --config-file=<yaml> --formatter=json --no-progress --no-cache`. Layers use `classLike` collectors with a regex; an allow-listed class is kept out of its own module layer with a `bool` collector's `must_not`. With the default emitters SYM-101's bad example (an unused import of `Orders\Order\Order`) reports 0 violations. With `analyser.types: [class, function, use]` it reports `Billing on Orders` at line 5, and the good example reports 0 violations and `Allowed: 3`.
- A custom PHPStan rule is feasible: a 39-line `Rule<FileNode>` proved PHP-014. Not built here (out of scope, decision 1).
- Time: one PHPStan run about 0.9 s warm, 1.6 s cold. One Deptrac run about 0.4 s.
- Overlap: PR #198 (#45) is merged at e08593f, so there is no ordering question. #51's branch (`claude/magical-feynman-a51001`, 51eeb93, no PR yet) changes 13 `kanon/catalog/*.json` files and `kanon/scripts/catalog.test.mjs` (sources and 27 candidate rules, no PHPStan or Deptrac check). It does not touch `kanon/kanon-compile/` or `.factory/`. Whichever merges second merges origin/main and reruns `prove --write`.

## Owner decisions

2026-12-04, before the plan:

1. Scope: config targets only. This PR ships the PHPStan and Deptrac emitters and the prove runner. Every check that needs a custom PHPStan `Rule` class stays `draft` with the reason "Needs a custom PHPStan rule." and one follow-up issue lists them.
2. Examples: the run drafts bad and good examples only for entries whose check this PR can generate and that have none. The owner approves each in a PR table. No rule text, keyword, `coverage` or `sources` change. Other checks without examples stay `draft` with "No examples yet."
3. Framework classes: small hand-written stub files in `kanon/kanon-compile/stubs/`, loaded by `scanFiles` in proof runs only.
4. Deptrac: the generated config turns on the `use` emitter (`analyser.types: [class, function, use]`), so an import of another module's class counts, as ISO-001's coverage says ("Covers imports and `::class` references").

Carried over from #47 (`.factory/plans/47-kanon-compile-phparkitect.md`), not asked again:

- A check is `verified` only when its generated config does what its `coverage` text says. No name proxies.
- Specs reference named parameters. One `params` block and one `imports` map, both in `phparkitect.json`, serve all three tools. The proof supplies `proof_params`.
- Required `--stack laravel|symfony` with the same scope sets. Only `active` entries with a `verified` check are emitted. A rule whose parameter is missing is skipped with a printed line.
- Identical emitted items are emitted once and carry every entry's text (INT-011 and PERS-007 both ban `env()` outside config).
- The catalog diff is status lines plus the new examples. Symfony examples that do not parse stay as they are, and their checks stay `draft` with the reason.
- Pins at the minor: phpstan/phpstan `2.4.*`, spaze/phpstan-disallowed-calls `4.15.*`, deptrac/deptrac `4.7.*`.
- No wait on other Kanon work. After the first push, origin/main is merged in, never rebased, and `prove --write` and every gate run again.

## Data shape

Two new spec files next to `phparkitect.json`, keyed by catalog ID. Every catalog check with that tool has a key, and every key is such a check.

`kanon/kanon-compile/phpstan.json`:

```json
{
  "entries": {
    "SYM-004": {
      "disallowed": {
        "disallowedFunctionCalls": [{ "function": "getenv()", "allowInInstanceOf": ["Framework\\*"] }],
        "disallowedSuperglobals": [{ "superglobal": ["$_ENV", "$_SERVER"], "allowInInstanceOf": ["Framework\\*"] }]
      }
    },
    "MD-033": { "level": 6, "identifiers": ["missingType.iterableValue"] },
    "SYM-027": {
      "disallowed": { "disallowedMethodCalls": [{ "method": ["Doctrine\\ORM\\EntityManagerInterface::flush()"], "disallowInInstanceOf": ["*Handler", "*Controller"] }] },
      "draft": "The bad and good examples are bare methods, so they do not parse as PHP."
    },
    "MD-001": { "draft": "Needs a custom PHPStan rule." }
  }
}
```

- `disallowed`: disallowed-calls sections, written as the extension reads them, `{param}` tokens allowed. The emitter adds `errorIdentifier: kanon.<ID without the hyphen>` and `message: <ID>: <rule text>` to every item, so a finding names its rule.
- `level` and `identifiers`: a core PHPStan check. The emitter sets `parameters.level` to the highest level among emitted entries, and the proof counts only the listed identifiers.
- `draft`, `proof_params` and `imports`: as in `phparkitect.json`.

`kanon/kanon-compile/deptrac.json`:

```json
{
  "entries": {
    "ISO-001": {
      "layers": { "per": "modules", "shared": ["Framework", "Shared"], "allow": "{cross_module_allowed}" },
      "proof_params": { "modules": ["Billing", "Orders"], "cross_module_allowed": [] }
    },
    "AUTH-007": {
      "layers": { "from": "{admin_namespaces}", "to": "{customer_role_enum_namespaces}" }
    }
  }
}
```

- `layers.per`: one layer per item of a list parameter, no dependency between them; `shared` namespaces are allowed from every layer; `allow` classes are kept out of their own layer by `must_not` and allowed from all. `layers.from` and `to`: one forbidden direction. New parameters are declared in `phparkitect.json` `params`.
- The emitted YAML always sets `analyser.types: [class, function, use]` (decision 4).

## Changes

### `kanon/kanon-compile/scripts/compile.mjs`

- `loadCatalog` returns the checks of all three tools, keyed by tool and ID. `setCheckStatus` and `writeStatuses` take the tool, so an entry with a PHPArkitect and a PHPStan check changes only the right `status`.
- `check` validates `phpstan.json` and `deptrac.json` too: unknown ID, a check with no key, a key with no spec and no `draft`, an unknown disallowed-calls section, an undeclared parameter, a `proof_params` gap.
- `phpstan --stack laravel|symfony --params <json> --out <neon>` and `deptrac --stack laravel|symfony --params <json> --out <yaml>`: write the project config from every `active` entry in the stack whose check is `verified`. The last line is `wrote <file>: N item(s) from M check(s)`.
- `prove` proves all three tools and prints one ok line per tool, for example `prove ok: PHPStan 12 verified, 64 draft of 76`.
  - PHPStan: one run per example with a generated neon (the entry's items, `scanFiles` of the stubs, `phpVersion: 80500`, level as given or 0), `--error-format=json`. Counted are only errors whose identifier is the entry's `kanon.<ID>` tag or one of its `identifiers`. `phpstan.parse` means the example does not parse. Every other error is noise and ignored.
  - Deptrac: one run per example with a generated YAML. Violations count; the good example must also report at least one `Allowed` dependency, so the layers reached something.
  - Judge: as #47. The bad example trips, the good example does not, and the good example parses and holds a class. The cross-check runs each check over the good examples of the other entries in its stack and keeps the check `draft` on a hit, naming that entry.
  - A missing `php`, `vendor/bin/phpstan` or `vendor/bin/deptrac`, or a tool crash, fails `prove` with a message, and `--write` then writes nothing.
- The emitter and every rendered file stay free of `pest`, `arch(` and `expect(`.

### `kanon/kanon-compile/` other files

- `phpstan.json`, `deptrac.json`: a key for each of the 76 and 8 checks.
- `phparkitect.json`: new parameters only (the Deptrac layers name them). No PHPArkitect spec changes.
- `stubs/laravel.php`, `stubs/symfony.php`, `stubs/doctrine.php`: class and interface shells with only the members, constants and parents the proofs need (for example `Response::HTTP_FORBIDDEN`, `JsonResponse extends Response`, `EntityManager implements EntityManagerInterface`). Used by `prove` only, never emitted.
- `composer.json`, `composer.lock`: add the three pins.
- `SKILL.md`: the two new commands, how to include the generated neon (`includes:`) and run Deptrac, the params, and the new `prove` output. The description names PHPStan and Deptrac and still says Pest is never generated.
- `scripts/compile.test.mjs`: see Tests.

### Catalog

- `checks[].status` becomes `verified` for every PHPStan or Deptrac check that proves. Expected candidates (the prototype proved SYM-004, PHP-041, SYM-060 and SYM-101; the rest are estimates that the proof settles): bans in AUTH-001, AUTH-003, AUTH-004, HTTP-009, INT-011, MD-032, PERS-007, PHP-001, PHP-030, PHP-041, SYM-001 (with SYM-005's `ServiceLocator` exemption), SYM-004, SYM-059, SYM-060, SYM-069, SYM-096, SYM-111, SYM-116, TEST-005, TEST-010; core typing in MD-033 and PHP-018; Deptrac in AUTH-007, INT-001, ISO-001, ISO-005, ISO-009, ISO-011, SYM-063, SYM-101. Any of them whose config cannot do what its coverage says stays `draft` with the reason.
- New bad and good examples (decision 2) for the candidates above that have none: AUTH-001, AUTH-003, AUTH-004, HTTP-009, INT-011, MD-032, MD-033, PERS-007, PHP-001, SYM-001, TEST-005, TEST-010, AUTH-007, INT-001, ISO-001, ISO-005, ISO-009, ISO-011. Complete classes with their own `namespace` and `use` lines, following the Kanon's model-first handler shape as #47 did. Listed in a PR table for approval.
- Draft without examples or tooling this PR adds: MD-005 (needs larastan's generics), SYM-066 (needs phpstan-doctrine), SYM-029 and SYM-086 (the coverage names a request body or hydration source a call ban cannot see). Their reasons say so.
- References are regenerated and show no diff, because `render()` writes neither `checks` nor `examples`.

### `.factory/playbook.md` and `README.md`

- `## Checks` and `## Local setup`: `kanon-compile-prove` proves PHPArkitect, PHPStan and Deptrac checks, and the setup step now also installs PHPStan, disallowed-calls and Deptrac. `.factory/recipe.yml` keeps its 20 checks and its setup step unchanged, so the issue's "flags the recipe change" becomes a flag on `.factory/playbook.md`.
- `README.md`: the `kanon-compile` line names PHPStan and Deptrac.

### Follow-up issues, filed with the PR

- The custom PHPStan rules: one issue listing every check left `draft` with "Needs a custom PHPStan rule."
- MD-005 and SYM-066 (larastan, phpstan-doctrine), and the Symfony examples that do not parse.

## Tests

`kanon/kanon-compile/scripts/compile.test.mjs`, no PHP needed. Each new row fails at base.

| Test | Checks |
|---|---|
| neon render | A spec with function, method, superglobal and `new` items, a `{param}` and a `level` renders the expected neon text (golden), each item with its `kanon.<ID>` identifier and rule message. |
| yaml render | A `per` layer spec with `shared` and `allow` renders the expected Deptrac YAML (golden), including `analyser.types` with `use`. |
| spec check | Each new `check` problem exits 1 and names the ID. |
| PHPStan parse | On recorded JSON: only `kanon.<ID>` and listed identifiers count; `class.notFound` and other noise do not; `phpstan.parse` reads as does not parse. |
| Deptrac parse | On recorded JSON: violations count; a good example with no `Allowed` dependency is not proven. |
| status per tool | `setCheckStatus` on an entry with a PHPArkitect and a PHPStan check changes only the named tool's `status`; `catalog.mjs check` still passes. |
| missing params | `phpstan` and `deptrac` skip an item whose parameter is absent and print its ID and parameter. |
| no Pest | No rendered neon or YAML holds `pest`, `arch(` or `expect(`, in any case (acceptance criterion 3). |

`kanon-compile-prove` is the proof on the real catalog (acceptance criteria 1 and 2).

## Gates

From the worktree at the head commit, clean tree, after `kanon-compile-deps`: the 20 checks in `.factory/recipe.yml`, then the clean-clone proof. Tier 3 (`compile.mjs`, JSON specs, PHP stubs). No Kanon audit: the stubs are test shells, not application code, the same reading #47 gave. No UI, no `ui-capture.json`.

## Diagrams

Fired trigger: new external systems (PHPStan, spaze/phpstan-disallowed-calls and Deptrac, from Packagist through Composer). One actor, no new status. Diagram board pending: the Artifact tool is not in this session.

No event model change: `kanon-compile` is a developer tool with no product journey.

```mermaid
sequenceDiagram
  participant O as Owner or run
  participant K as compile.mjs
  participant C as kanon/catalog
  participant S as phpstan.json, deptrac.json
  participant P as PHPStan + disallowed-calls
  participant D as Deptrac
  O->>K: prove
  K->>C: checks, examples, status
  K->>S: specs, proof params, draft reasons
  loop each PHPStan check with a spec
    K->>P: example + stubs + generated neon
    P-->>K: JSON errors, kept by kanon.ID identifier
  end
  loop each Deptrac check with a spec
    K->>D: example + generated yaml
    D-->>K: violations, allowed
  end
  K-->>O: mismatches (exit 1) or ok per tool
  O->>K: prove --write
  K->>C: checks[].status per tool
```

```mermaid
flowchart LR
  subgraph kanon[kanon/]
    catalog[catalog JSON]
    compile[kanon-compile]
    stubs[stubs/*.php]
  end
  subgraph ext[Packagist]
    ark[phparkitect 1.3]
    stan[phpstan 2.4 + disallowed-calls 4.15]
    dep[deptrac 4.7]
  end
  subgraph proj[A Laravel or Symfony project]
    params[params JSON]
    neon[kanon.neon]
    yaml[deptrac.yaml]
  end
  catalog --> compile
  stubs --> compile
  ark --> compile
  stan --> compile
  dep --> compile
  params --> compile
  compile --> neon
  compile --> yaml
```

## Out of scope

- Custom PHPStan `Rule` classes (decision 1, follow-up issue).
- larastan and phpstan-doctrine.
- Fixing Symfony examples that do not parse.
- Any change to a rule's wording, keyword, `coverage` or `sources`.
- Installing `kanon-compile` through `install.mjs`, and wiring the output into laravel-template or symfony-template.

## Risks

- Stubs are an interpretation of framework classes. A wrong parent or constant makes a proof pass or fail for the wrong reason. Each stub file lists which entries need it, and the PR flags the stubs.
- Ban configs are heuristics, as their coverage texts say. A proof on fixture values does not show a real project's false positive rate.
- The `use` emitter counts every unused import of another module, which can flag files a project considers fine. ISO-001's coverage asks for it.
- A full `prove` grows by about one second per PHPStan example run; with about 60 examples and the cross-checks, a few minutes at most.
- `kanon/catalog/*.json` status lines sit next to #51's edits. A conflict is resolved by hand, then `prove --write` recomputes every status.
- Trusted-commands paths in this change: `.factory/playbook.md`, `kanon/kanon-compile/composer.json`, `phpstan.json`, `deptrac.json` and the stubs. The PR flags each under Blast Radius.

## Owner decisions (2026-12-04, after the review)

- R1: per-item proof, as the #47 PHPArkitect rule. Each disallowed-calls item has its own tag `kanon.<ID without hyphen>.<n>` (n across the entry's sections), a check proves only when every item trips on the bad example, and the reason names the silent items. An `identifiers` check is one item, a Deptrac check one rule. Only the bad examples this PR added are extended; SYM-004 and PHP-041 keep theirs and go draft naming the silent item.
- R2: (a) try disallowed-calls specs for SYM-039, SYM-061 and SYM-098 and verify only where the config does what the coverage says; (b) wrap the fragment examples of SYM-027, PHP-030, SYM-059, SYM-069, SYM-096, SYM-111, SYM-116 and SYM-103 in a minimal class; (c) add PHPDoc array value types to the good examples of ARCH-003, MD-010 and PERS-006 so MD-033 and PHP-018 can verify.
- Reviewer findings 2, 3, 4, 6, 7, 8 and 9 were fixed: 2 a second item needing the same absent parameter is skipped too; 3 an allow-listed class keeps its module's Deptrac rules in a `<module> (allowed)` layer; 4 MD-032 covers the generic, Symfony and Laravel exception families and the abort helpers; 6 SYM-004 allows `Framework\*` by method and function namespace; 7 `allowIn` paths checked against PHPStan (relative to the working directory, the text was right, and now says how to set the root); 8 `deptrac` with nothing compiled writes no file and exits 1; 9 tool timeouts, `Object.hasOwn` command lookup and the project-wide `level` note.
- Second review round (2026-12-04): D1 AUTH-001 goes back to draft, "Does not flag a request property read such as $request->user_id.", with the extended bad example and the spec kept, and a second item on `Request::__get()` that the proof reports silent.
- D2: SYM-111 and SYM-116 stay unwrapped fragments and draft.
- D3: SYM-098's fragment examples are wrapped like the other six and its `disallowedAttributes` spec proves, so it is verified; SYM-039 stays draft with its spec kept.

## Owner decisions (2026-12-04, third review)

Applied at 294e3da:

- SYM-005's good example gets a namespace (other lines verbatim), the `ServiceLocator` and `AutowireLocator` imports and an `AutowireLocator` stub, so the cross-check catches the `ContainerInterface::get()` over-flag. SYM-001 and PHP-001 go back to draft naming SYM-005.
- `entity_namespaces` says class name patterns, since spaze's `disallowInInstanceOf` ignores a bare namespace.
- The AUTH-001 draft reason names its `Request::__get()` sentinel.
- ISO-001 proves with a non-empty `cross_module_allowed` (`Orders\PlaceOrder\OrderPlaced`).

Applied after 46cdb6c:

- T1: SYM-027's ban item adds `{entity_namespaces}` and `{domain_class_names}` to its `disallowInInstanceOf`, next to `*Handler` and `*Controller`, in the same item. Proof values from its own examples: `Billing\Invoice` and `Billing\*`.
- T2: PHP-001 stays draft, as the proof says. No code change.
- T3: SYM-063's `proof_params` are `*ListUsersController` and `*CustomerRole`. `classRegex` already turns `*` into `.*` with anchors, and Deptrac matches the regex case-insensitively on the class name without a leading backslash.
- T4: name probes. `prove` generates one probe per name of every PHPStan item that lists several names, a namespaced class in the item's banned context that uses that one name, and runs all of a check's probes in one PHPStan run with the check's own config. A probe that does not trip its own `kanon.<ID>.<n>` tag keeps the check draft, and the reason names the item and the name. An item that bans only some arguments carries a `probe` argument list (SYM-060 `status: 403`, SYM-098 `fetch: 'EAGER'`), which is never emitted.

Follow-ups the owner files:

- Per-stack status for php-core checks.
- Colliding names in a compiled project neon: spaze keys ban items by name, so two items with one name replace each other.

## Owner decisions (2026-12-04, fourth round)

1. Probe every context. An item keeps one probe per name in its first `disallowInInstanceOf` context and gets one probe per later context, with its first name. All in the check's one PHPStan run. A plain class context follows the existing rule: the probe class extends it. A silent context keeps the check draft and the reason names the item and the resolved context, for example `item 1 context Billing\Invoice`.
2. Wildcard ban names stay probed with the made-up `...\KanonProbe` class.
3. Fail-closed stays: an unsupported multi-name item makes its check draft.
4. SYM-027's proof values stay `entity_namespaces: ["Billing\\Invoice"]` and `domain_class_names: ["Billing\\*"]`.
5. 2026-12-05: extend if stubbed, else name. A plain class context is extended when a stub declares it, as MD-032's `Illuminate\Database\Eloquent\Model`. Otherwise the probe class takes the exact name, as SYM-027's `Billing\Invoice`, and SYM-027's PHPStan check loses its draft reason.
6. 2026-12-05: SYM-027's proof values must not overlap, so `domain_class_names` becomes `["Billing\\Domain\\*"]`, which `Billing\Invoice` does not match. This replaces decision 4 for that value. The probe edge cases stay as built: the clash guard, the no-namespace context and the leading backslash.
