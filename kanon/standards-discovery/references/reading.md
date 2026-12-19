# What to read, and what to note

Read only the paths in `inventory.json`: the `sources` lists (`instructions`, `docs`, `linters`, `ci`, `scripts`, `pr_templates`, `framework_config`, `architecture_tests`), the `siblings` lists, `commit_subjects` and `branches`. Never read a path in `ignored`, and never a path the inventory does not list. For each convention, note `file:line` and a short quote while you read, so the report needs no second pass.

## Reading with reader agents

When the listed files do not fit in one agent's context, split them by the kinds below into groups of about 100 KB (`sizes` in `inventory.json` has each file's bytes), and give each group to a read-only reader agent. Launch readers in batches of at most 5 and start the next batch when one finishes. One reader gets the `git` group, built from `commit_subjects` and `branches` in `inventory.json`. Give a reader its group file, the repo path, the `read_at` commit, this file and its notes path `<work>/notes/<group>.md`. A reader never reads a path outside its group, and runs every git command as `git --no-optional-locks`.

A reader writes one line per finding to its notes file, and nothing else:

```
<path>:<line> | "<quote>" | <the convention, in one sentence>
```

The quote follows the report's quote rules in `standards-report.md`. A reader returns its notes path and the number of lines, not the lines. It returns no report rows, no Kanon IDs and no Source, since mapping happens in step 4 over all the notes.

## Instructions

`CLAUDE.md`, `AGENTS.md`, `.cursor/rules/**`, `.cursorrules`, `.github/copilot-instructions.md`, `.ai/rules/**/*.md`. These are rules the team wrote for tools. Each rule sentence is a convention with source `written down`. Note rules that contradict the Kanon first, since those are `change` or `off`.

## Docs

README, CONTRIBUTING, `docs/` and ADRs. Look for naming, layering, testing, review and release rules. An accepted ADR is a decision. A superseded one is not. A proposed ADR (status `proposed`, `draft` or `under discussion`) is a pointer, not a decision: do not report it as a convention, and use it only to find the code or the doc that shows what the team does today. Check the ADR's status line before you note anything from it.

## Linters and analysers

PHP CS Fixer, Pint, PHP_CodeSniffer, PHPStan, Deptrac, PHPArkitect, Rector, ESLint, Oxlint. A Next.js project may have an Oxlint config (`.oxlintrc.json`, `oxlint.config.*`), an ESLint config (`eslint.config.*`, `.eslintrc*`) or both: read whichever the inventory lists. Note the rule set or preset, strictness settings (`declare_strict_types`, `final_class`, the PHPStan level, a TypeScript `strict` flag), architecture rules and the paths they cover. Source `configured`.

## Framework config

`config/packages/**/*.yaml|yml|php`, `config/routes*`, `config/services*` and `config/bundles.php`, listed as `framework_config` (a `config/services.php` in a Laravel repo matches too). Note the enabled bundles, security and firewall setup, Doctrine and Messenger settings, route loading, service defaults (autowire, autoconfigure, bindings) and the per-environment overrides. In a Next.js project the listed `framework_config` is `tsconfig*.json` and `next.config.*`: note the compiler strictness, path aliases, and the options set in the Next.js config (output mode, images, redirects, headers). Source `configured`.

## Architecture tests and test base classes

Listed as `architecture_tests`: files under `tests/Architecture/` or `tests/Arch/`, `*ArchTest.php` and `*ArchitectureTest.php` files, every abstract class in a file named `*TestCase.php` (the base class tests extend), and test files that the PHPArkitect, Deptrac or PHPStan configs name by path. These are rules the team enforces in code. Note each layer rule, naming rule and dependency rule as `configured`, and the base class's setup (database reset, helpers, authentication) as `pattern in code`. A rule an architecture test enforces is a stronger convention than one only written down.

## CI and scripts

GitHub Actions, GitLab CI, Bitbucket Pipelines, Jenkins, `composer.json` and `package.json` scripts. Note which checks gate a merge, in what order, and the exact commands. Source `configured`.

## PR templates

Note required sections and checklists.

## Git history

`commit_subjects` lists the last 50 commits as `{sha, subject}`, newest first. It shows the commit style (Conventional Commits, ticket keys, tense). `branches` shows the branch naming. Cite a commit as `commit:<sha>` with a quote from its subject, copying the `sha` from the same entry. Cite a branch as `branch:<name>`, with no quote. Source `pattern in code`.

## Sibling files

`siblings` groups PHP classes by kind (`Controller`, `Handler`, `Test`, and so on), up to three per kind. It lists the 25 kinds with the most classes. Only files that declare a class, interface, trait or enum count: a bootstrap script, an `index.php`, a plain config array and a Blade template form no kind, and neither does a PHP file over 32 KiB (a seeder or a generated table: its rows show no pattern). In a Next.js project (no root `composer.json`, and `next` in the `dependencies`, `devDependencies` or `optionalDependencies` of the root `package.json`) `siblings` groups `.ts` and `.tsx` files instead, by kind: a Next.js route file under an `app` folder (`page`, `layout`, `template`, `loading`, `error`, `global-error`, `not-found`, `route`, `default`) takes its file name as kind, and any other file takes the name of its parent folder (`components`, `lib`, `hooks`), or its own name when it sits at the repo root. Declaration files (`*.d.ts`), files over 32 KiB, config files and ignored paths are left out; tests and stories stay in. The limits are the same: 25 kinds, three files each. Read them for the pattern, and note a convention only when the siblings agree. Count the siblings of the kind you read and how many show it, and write `n of m` in the convention sentence of the note (for example `3 of 3 handlers`): the report row for a pattern in code needs that count, and the checker rejects a row without it. It also rejects an `m` above the tracked code files at `Read at`, not ignored, in the folders of the files the row cites, so count the siblings in those folders. Questions to ask of each kind:

- Controllers: invokable or resourceful, thin or fat.
- Validation: form requests or inline rules.
- Models: `$fillable`, `$guarded` or `unguard()`, `casts()` or `$casts`, return types on relations, where logic lives.
- Layout: default `app/Http` and `app/Models`, or modules, `src/`, actions, services. Where business logic lives and whether modules import each other.
- Dependency injection: constructor injection and contracts, or facades and helpers.
- Enums: backed or not, case naming.
- Types: `declare(strict_types=1)`, typed signatures, `final readonly`.
- Naming: suffixes for jobs, events, listeners and DTOs.
- Tests: framework, base class, database reset strategy, factories, what they assert.

For a Symfony repo (`Framework: symfony`), ask these as well, in the same way:

- Controllers: extend `AbstractController` or stand alone, `#[Route]` attributes or route files, invokable or one class per resource, `#[MapRequestPayload]` and `#[MapQueryString]` or manual request reading.
- Services: `autowire` and `autoconfigure` defaults and bindings in `config/services.yaml`, constructor injection, `#[Autowire]`, any `$container->get()` or locator.
- Messenger: which buses exist, `#[AsMessageHandler]` on handlers, middleware, routing of messages to transports.
- Doctrine: attribute, XML or YAML mapping, repository classes or the entity manager in controllers, id strategy, how migrations are named and checked.
- Forms and validation: form types or request DTOs, constraints as attributes or in config, validation groups.
- Security: voters, `#[IsGranted]` or `denyAccessUnlessGranted`, firewalls and `access_control` in `config/packages/security.yaml`.
- Events: `#[AsEventListener]` or `EventSubscriberInterface`, event class naming.
- Commands: `#[AsCommand]`, where logic lives (command or a service).
- Config: `%env()%` and secrets or raw `getenv()`, per-environment overrides in `config/packages/<env>/`, enabled bundles in `config/bundles.php`.
- Twig: component or include style, where logic lives (extension, component class, template).
- Tests: `KernelTestCase`, `WebTestCase` or plain PHPUnit, Foundry or hand-built fixtures, how the database is reset (a DAMA bundle, `ResetDatabase`, schema recreate).

For a plain PHP repo (`Framework: php`), ask only the framework-free questions: layout, enums, types, naming and tests. Skip the Laravel and Symfony ones.

## When sources disagree

A written rule that the code does not follow is a finding. Report the written rule as the convention, cite the code that departs from it, and say so in the Convention column.
