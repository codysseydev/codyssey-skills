# Plan for #47, Kanon: build kanon-compile for PHPArkitect, proven on each rule's bad example

Issue codysseydev/codyssey-skills#47. Base origin/main 99bd2e6. Branch `claude/factory-47-db5713`. Kind: feature. Outside the shared conversion plan, so it has its own plan stop. Interactive run: the issue has no `factory` label and none is added.

## Goal

`kanon/kanon-compile` turns each catalog entry's PHPArkitect check into PHPArkitect rules and proves them: the rules report a violation on the entry's `examples.bad`, none on `examples.good`, and reach at least one class in `examples.good`. A proven check is `verified` in the catalog, an unproven one stays `draft` with its reason. A recipe gate reruns every proof and fails when a status and its proof disagree.

## Measured before planning

Prototype in the scratchpad (not committed), phparkitect/phparkitect 1.3.1 on PHP 8.6.0.

- 46 catalog entries have a PHPArkitect check, every one `draft`: 12 Laravel-family (ARCH-001, 003, 006, 012, 014, FIL-013, INT-008, MD-010, 021, 029, PERS-006, TEST-001) and 34 Symfony. 117 entries have `examples`, all in `symfony.json`. The 12 Laravel entries have none.
- The Symfony examples are fragments. 5 of the 34 have a `use` line. A short name resolves into the fragment's namespace, so `ContainerInterface` in SYM-003's bad example is `Billing\IssueInvoice\ContainerInterface` to PHPArkitect, and the rule does not fire.
- With one rule set per entry from built-in expressions only, run on each example three ways: verbatim (`<?php` prepended) proves 8 without a proxy; with an import prelude (the tool adds `use` lines for mapped short names) proves 14: SYM-003, 015, 018, 021, 023, 030, 032, 035, 036, 067, 070, 083, 100, 106. "Proves" means bad trips, good passes and a probe shows the good example holds a class the selector reaches.
- Why the other 20 do not prove: 9 bad examples hold no class (SYM-011, 022, 057, 076, 089, 103, 105, 108, 112); 6 fragments do not parse (class members at top level: SYM-058 good, 076 good, 089, 103); SYM-101's bad example imports a class it never uses, and an unused import is not a dependency; SYM-064's bad example shows a setter, not the dependency its coverage checks; 3 good examples pass only because the selector reaches no class in them (SYM-007, 020, 085); SYM-007, 009, 012, 016, 031 and 068 need attribute arguments (`bus: 'query.bus'`, `readOnly: true`) or method counts, which no built-in expression sees.
- PHPArkitect facts: the DSL is AND-only. OR is expressed by fanning out into several Rule objects, or by negated selectors with an always-failing assertion (SYM-057, 100, 108). `NotDependsOnTheseNamespaces` takes an array. A parse error exits 1 like a violation, with `totalViolations: 0` on stdout and the message on stderr only. `-t 8.5` is misparsed; `--target-php-version=8.5` works and gives the same results as no flag on all 62 prelude runs.
- Tooling: PHP 8.6.0 and Composer 2.11.2 on this Mac. No gate needs PHP today and the recipe `setup` is `[]`. `parseRecipeChecks` (`playbooks/scripts/trial-decision.mjs:29-50`) reads `setup` as `- name:`/`run:` steps and only reads `checks`. The repo has no root `.gitignore`.
- `render()` (`kanon/scripts/catalog.mjs:149-180`) writes neither `checks` nor `examples`, so no generated reference changes. No catalog test asserts on `examples` or check status.

## Owner decisions (2026-11-26, two rounds before the plan)

1. Examples: kanon-compile owns one import map plus per-entry overrides and prepends `use` lines at proof time. Catalog examples stay unchanged. Symfony entries whose examples cannot prove stay `draft` with the reason, and a follow-up issue fixes those examples.
2. Spec home: `kanon/kanon-compile/phparkitect.json`, keyed by catalog ID, holds each rule spec, its parameters, prelude overrides and the draft reason. The catalog only changes `checks[].status`. No schema change.
3. Expressions: built-ins only. An entry may compile to several Rule objects, and OR may use negated selectors with an always-failing assertion. A check is `verified` only when its rules do what its `coverage` text says. No name proxies; those entries stay `draft` with the reason.
4. Project input: specs reference named parameters. The proof supplies fixture values, and a passing proof counts as `verified`. `kanon-compile` takes a params JSON file to build a real project's rule set and skips, with a printed line, a rule whose params are missing.
5. Laravel: this PR drafts a bad and a good example for each of the 12 Laravel entries, as complete classes with their own `use` lines. The owner approves each in a PR table before the merge.
6. PHP: `composer.json` and `composer.lock` in `kanon/kanon-compile/` pin phparkitect/phparkitect 1.3.x. A `.gitignore` there ignores `vendor/`. A recipe `setup` step runs `composer install` (network on the first run). PHP 8.5+ and Composer go in `## Local setup`. Proofs run with `--target-php-version=8.5`.
7. Tool shape: plain node, no packages, like `catalog.mjs`. Two gates: node tests with no PHP, and `prove`.
8. Order: no wait on #137/#138/#49. The catalog diff stays to status lines and the 12 Laravel examples. The branch is rebased onto origin/main only before its first push. After that, origin/main is merged in (never rebase or force-push a pushed branch), `node kanon/scripts/catalog.mjs generate` is rerun when the catalog changed, and `prove` and every gate run again for new evidence.

## Data shape

`kanon/kanon-compile/phparkitect.json`:

```json
{
  "imports": {
    "ContainerInterface": "Psr\\Container\\ContainerInterface",
    "AsMessageHandler": "Symfony\\Component\\Messenger\\Attribute\\AsMessageHandler",
    "ORM": "Doctrine\\ORM\\Mapping"
  },
  "params": {
    "modules": "Top-level product module namespaces, for example Billing, Orders.",
    "applications": "Application namespaces, for example Admin, Web."
  },
  "entries": {
    "SYM-003": {
      "rules": [
        {
          "that": [{ "NotResideInTheseNamespaces": ["Framework"] }],
          "should": [{ "NotDependsOnTheseNamespaces": [["Psr\\Container\\ContainerInterface", "Symfony\\Component\\DependencyInjection\\ContainerInterface"]] }]
        }
      ]
    },
    "SYM-101": {
      "rules": [{ "per": "modules", "that": [{ "ResideInOneOfTheseNamespaces": ["{module}"] }], "should": [{ "NotDependsOnTheseNamespaces": ["{other modules}"] }] }],
      "proof_params": { "modules": ["Billing", "Orders", "Members", "Reporting"] },
      "draft": "The bad example imports Orders\\Order\\Order but never uses it, and an unused import is not a dependency."
    },
    "SYM-012": {
      "draft": "Needs the bus: attribute argument and a handler count per message. No built-in PHPArkitect expression sees either."
    }
  }
}
```

- `imports`: short name to FQCN. A short name with two common FQCNs (`ContainerInterface`, `ClockInterface`, `CacheInterface`, `EventDispatcherInterface`, `Security`, `Route`, `Request`, `Uuid`) maps to the one the Kanon names, and an entry's own `imports` overrides it. Project-owned names are never mapped.
- `rules`: each item is one PHPArkitect Rule: `that` and `should` lists of `{ ExpressionClass: [constructor args] }`, where `ExpressionClass` must be a class in PHPArkitect's `Expression\ForClasses`, plus optional `per` (fan out over a list parameter) and `probe_that` (the selector for the non-vacuous probe when `that` already holds the violation). `because` is generated: `<ID>: <the rule text with markdown stripped>`.
- `draft`: why the check stays `draft`. Required on every entry whose check is `draft`, refused on every entry whose check is `verified`.
- Every catalog entry with a PHPArkitect check has a key here, and every key is such an entry.

## Changes

### `kanon/kanon-compile/` (new)

- `SKILL.md`: what the skill does, `compile.mjs phparkitect --params <file> --out <file>` for a project, the params a project supplies, and how to read `prove` output. Description names PHPArkitect and says Pest is never generated.
- `scripts/compile.mjs`, plain node:
  - `phparkitect --params <json> --out <php>`: writes a PHPArkitect config fragment returning the Rule objects of every `verified` check, grouped and commented by catalog ID. A rule whose params are missing is skipped with one printed line naming the ID and the param.
  - `prove [--write] [--root <dir>]`: for each entry with `rules`, writes a temp dir per example (`<?php`, the fragment's `namespace` line first, the prelude `use` lines for mapped short names the fragment neither imports nor declares, then the fragment), generates a config with the entry's rules and `proof_params`, and runs `vendor/bin/phparkitect check --config=<cfg> -f json --target-php-version=8.5`. It reads `totalViolations` from stdout and treats any "found parsing errors" on stderr as unparseable, never trusting the exit code alone. A probe rule (same selector, `should` an always-failing `HaveNameMatching('__kanon_never__')`) on the good example must report at least one class. Result per check: proven or not, with the reason. Without `--write`, one line per mismatch and exit 1 when a catalog status differs from its result in either direction, a `draft` check has no `draft` reason, or a `verified` check has one. `--write` sets the catalog statuses to the results (only `checks[].status` lines change) and prints the computed reasons to copy into `draft`.
  - `check` of `phparkitect.json`: unknown expression class, unknown or non-PHPArkitect catalog ID, a PHPArkitect check with no key, a key with neither `rules` nor `draft`, a `per` or `{param}` naming an undeclared parameter. `prove` runs it first.
- `scripts/compile.test.mjs`, `node:test`, no PHP: see Tests.
- `composer.json` (`require` phparkitect/phparkitect `1.3.*`, `config.platform.php` `8.5.0`), `composer.lock`, `.gitignore` (`/vendor/`).

### Catalog

- `kanon/catalog/symfony.json` and the 6 Laravel family files (architecture, filament, integrations, models-domain, persistence, testing): `checks[].status` becomes `verified` where `prove` passes. Expected from the prototype: the 14 Symfony entries above, plus the Laravel entries whose new examples prove.
- The 12 Laravel entries gain `examples.bad` and `examples.good`: complete classes with their own `namespace` and `use` lines, in the Laravel namespaces the rule names. No rule text, keyword, `coverage` or other field changes.
- References are regenerated and show no diff, because `render()` writes neither field.

### `.factory/recipe.yml` and `.factory/playbook.md`

- `setup`: `- name: kanon-compile-deps`, `run: composer install --no-interaction --no-progress --working-dir=kanon/kanon-compile`.
- Two checks: `kanon-compile-tests` runs `node --test kanon/kanon-compile/scripts/compile.test.mjs`, and `kanon-compile-prove` runs `node kanon/kanon-compile/scripts/compile.mjs prove`.
- `## Checks` lists the two gates (14 in all). `## Local setup` names PHP 8.5 or newer and Composer, the setup step and its first-run network need, and that `kanon-compile-prove` fails without them.
- Trusted-commands edits (recipe, project file, a `composer.json`, a PHPArkitect config generator): the PR flags each under Blast Radius.

### `README.md`

- The `kanon/` row names `kanon-compile`.

## Tests

`kanon/kanon-compile/scripts/compile.test.mjs`. Every row fails at base, because nothing under `kanon/kanon-compile/` exists.

| Test | Checks |
|---|---|
| spec to PHP | A spec with `that`, `should`, `per` and a param compiles to the expected PHP text (golden), with `because` from the rule text. |
| prelude | `use` lines for mapped names only; none for a name the fragment imports or declares; the namespace line moves first; an entry override wins; a fragment with no namespace gets none. |
| spec check | Each problem in the `check` list above exits 1 and names the ID. |
| status reconciliation | On fake proof results: a `verified` check whose bad example stops tripping fails; a passing `draft` check fails; a `draft` without a reason fails; a `verified` with a reason fails; all consistent passes. |
| parse error is not a violation | A run with exit 1, `totalViolations: 0` and "found parsing errors" on stderr reads as unparseable, not as a trip. |
| vacuous good | A good example the probe reaches no class in is not proven. |
| missing params | `phparkitect --params` with a param absent skips that rule and prints its ID and param. |
| no Pest | No generated file holds `pest`, `arch(` or `expect(`, in any case (acceptance criterion 3). |
| `--write` | Only `checks[].status` lines change in the catalog files, and `catalog.mjs check` still passes. |

`kanon-compile-prove` is the proof on the real catalog (acceptance criteria 1 and 2).

## Gates

From the worktree root at the head commit, clean tree, after the setup step: the 12 checks in `.factory/recipe.yml` plus `kanon-compile-tests` and `kanon-compile-prove`. No Kanon audit: the repo ships no PHP application code.

## Diagrams

Fired trigger: a new external system (PHPArkitect, installed from Packagist through Composer). One actor (the owner), no new status.

The flow:

```mermaid
sequenceDiagram
  participant O as Owner or run
  participant K as compile.mjs
  participant C as kanon/catalog
  participant S as phparkitect.json
  participant P as PHPArkitect (vendor)
  O->>K: prove
  K->>C: entries with a PHPArkitect check, examples, status
  K->>S: rules, imports, proof params, draft reasons
  loop each entry with rules
    K->>P: bad example + prelude + rules
    P-->>K: totalViolations, stderr
    K->>P: good example + rules, then probe
    P-->>K: totalViolations, stderr
  end
  K-->>O: mismatches (exit 1) or ok
  O->>K: prove --write
  K->>C: checks[].status
```

Context map:

```mermaid
flowchart LR
  subgraph kanon[kanon/]
    catalog[catalog JSON]
    compile[kanon-compile]
  end
  subgraph ext[Packagist]
    ark[phparkitect/phparkitect 1.3]
  end
  subgraph proj[A Laravel or Symfony project]
    params[params JSON]
    cfg[phparkitect.php]
  end
  catalog --> compile
  ark --> compile
  params --> compile
  compile --> cfg
```

## Out of scope

- PHPStan and Deptrac targets (#48).
- Fixing the Symfony examples that cannot prove (follow-up issue, filed with the PR).
- Custom PHPArkitect expressions (attribute arguments, method counts).
- Installing `kanon-compile` through `install.mjs`, and wiring the generated rules into laravel-template or symfony-template.
- Any change to a rule's wording, keyword or `coverage`.

## Risks

- Network on the first `composer install`. A gate run without it fails `kanon-compile-prove` and says why, rather than passing.
- The prelude map is an interpretation of short names. Each ambiguous name is listed in `phparkitect.json` and the PR, and an entry override fixes a wrong pick.
- Parameter rules are proven against fixture values that fit the examples. A real project's values can make a rule over- or under-flag. The `because` text names the rule ID so a finding links back.
- Status lines in `symfony.json` sit next to lines #137 and #138 edit. A merge conflict is resolved by hand, then `prove --write` recomputes every status.
- PHP 8.6 locally against a PHP 8.5 target: proofs pin `--target-php-version=8.5` and `config.platform.php`.

## Rechecked against origin/main 28afce8 (2026-12-03)

- The branch was rebased onto origin/main 28afce8 before its first push. 17 commits landed since 99bd2e6.
- PHPArkitect checks: 48, not 46. #144 added SYM-122 (test classes must not depend on Symfony HttpClient implementations) and #147 added PHP-012 in `php-core.json` (the jargon-suffix rule, entry status `candidate`). Both have bad and good examples. The other 46 entries' coverage and examples are unchanged.
- Owner decision (2026-12-03): `prove` covers every PHPArkitect check, candidates included. `compile.mjs phparkitect` writes rules only for `active` entries. `php-core.json` joins the files whose status lines may change.
- The recipe has 15 checks now (#174 and others added `dev-server-tests`, `startup-load-tests`, `run-cost-tests`). With the two new gates the PR runs 17. `setup` is still `[]`.
- Schema, `catalog.mjs` and the render are unchanged. Open PR #146 (#49) edits `sources` in http-api, models-domain, orchestration-di, performance and php-core JSON.

## Owner decisions (2026-12-03, after the core tool)

- SYM-016 is verified on its naming half (an `#[AsMessageHandler]` class is named `*CommandHandler` or `*QueryHandler`). Its coverage text puts the single public method outside built-in expressions, and the PR names it as not covered.
- A name suffix that the Kanon's own naming rules fix (`*Gateway`, `*Repository`, `*Listener`, `*Handler`, `*Controller`) identifies that kind of class. A selector on it does what the coverage says and is not a proxy.
- TEST-001 reads "boots the application" as extending `Illuminate\Foundation\Testing\TestCase` directly instead of `Tests\TestCase`.

## Owner decisions (2026-12-03, after the review)

- `compile.mjs phparkitect` takes a required `--stack laravel|symfony`. Laravel emits laravel, filament, php-core and language-agnostic entries; Symfony emits symfony, php-core and language-agnostic.
- Every rule in an entry's spec must trip on the bad example. ARCH-003 and ARCH-012 bad examples gain the missing class. SYM-070 goes back to draft until the Symfony example follow-up covers its rules 2 and 3.
- Selectors narrow only by an exception the Kanon's own rule text gives: SYM-015 skips subclasses of the Console `Command`, SYM-016 skips `*Listener`, SYM-100 rule 2 also allows `{applications}`. `prove` cross-checks every verified rule against the good examples of the other entries in its stack, and a conflict keeps the check draft with the conflicting entry named.
- `prove --write` refuses on a PHPArkitect crash; the crash message names a missing php or vendor; `buildExample` strips a leading `<?php`; `check` refuses a second PHPArkitect check on an entry and a token inside a longer string; compiled output drops duplicate rules.
- Plain `prove` also fails on any PHPArkitect crash, not only `--write` (2026-12-04). The cross-check skips another entry's good example that declares no `namespace`, SYM-100's fixture modules gain Booking and Reporting, and SYM-106's handler is renamed `RecordMemberJoinedListener`.
