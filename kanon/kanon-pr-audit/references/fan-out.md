# Fan-out

One auditor per applicable family (on Symfony the topic families share auditors, see [Symfony](#symfony)), all spawned in parallel (single message, multiple Agent calls), each a `general-purpose` subagent. That is one run. Do not isolate them in worktrees: they only read. The second run is for the PR audit only: `kanon-codebase-audit` reads this file too and spawns its auditors once. When `kanon-pr-audit` asks for two runs, both spawn the same auditors with the same prompts: write each prompt to `<scratch>/prompts/<auditor>.md` before anyone is spawned, and call each auditor, in both runs, with the text of the Node "Spawn" below, naming that file.

Give each auditor these parts. This is the prompt order:

1. the changed-file list relevant to its family (route by the heuristics below; when unsure whether a file belongs to a family, hand it to every family whose row could plausibly match, a clean file costs one read); write `(changed; do not read it)` behind each `pnpm-lock.yaml` and each image except SVG, and only there: `plan.json` holds the names alone;
2. the base and head shas, and the instruction to read `<diff> <base>...<head> -- '<file>'` (or `<diff> <base> -- '<file>'` when uncommitted changes are in scope) to see which lines changed, with `<diff>` written out as below. Line numbers in the findings refer to the head version of the file, or the working tree when uncommitted changes are in scope. Add this instruction in the same words, for every framework: Read every assigned file in full before you return a line: the whole file at the head version, or its whole diff when only the changed lines matter to your rules. The output of `grep`, `head` or `tail`, and output that was cut off, do not count as reading. When a command's output is cut off, read the rest in parts (`<command> | sed -n '1,400p'`, then `'401,800p'`, and so on) until you have seen the last line. Files that your list tells you not to read are the only exception.
3. the contract in `auditor-contract.md`, verbatim;
4. when the framework's section below defines a framework-context block, that block (Laravel, Symfony and plain PHP define none, so the prompts you build for them have no such block, with one exception: on Laravel the `persistence` auditor gets the text of the file that `database-plan.mjs` names in its line `Context block for the auditor of persistence`, when it prints one), and the PR description when the section says to pass it;
5. the full verbatim text of ONLY its own family's reference file, not the others (read it yourself and inline it in the prompt, so the auditor cites the actual rule, not a paraphrase). The rule file comes last: the contract says it follows the brief. An auditor with several families gets the block of "An auditor with several families" and then the file of each of its families, and of no other.

For `node`, `nestjs`, `vue` and `nuxt` a script puts these parts together: see the Node section. For the database auditor `scripts/database-plan.mjs` does it: see [Conditional families](#conditional-families).

`<diff>` stands for this command in the whole file. It reads the name of a file as it is written, shows lines that an attribute or a NUL byte would hide, and starts no program that the repository or a submodule configures. Leave out `--text` only for a file whose extension says that it is an image, a font, an archive, audio or video, never because git calls a file binary.

```bash
git --no-pager --literal-pathspecs -c core.fsmonitor=false -c safe.bareRepository=explicit diff --no-ext-diff --no-textconv --submodule=short --ignore-submodules=dirty --text
```

Reference files live in the `references/` folder of `core-kanon` (`core.md`, the language-agnostic rules, for every framework), `php-kanon` (`php-core.md`, `reliability.md`), `laravel-kanon` (every other family except the `symfony-*` ones) and `symfony-kanon` (the 12 `symfony-*.md` topic files), and for Next.js in `nextjs-kanon/references/` (the seven core files), `nextjs-kanon/references/add-ons/` and `nextjs-kanon/references/overlays/`; for Node in `typescript-kanon/references/` (the four `ts-*.md` files) and `node-kanon/references/` (the eight `node-*.md` files), and for NestJS in these two and `nestjs-kanon/references/` (the six `nestjs-*.md` files). They sit next to this skill: `.claude/skills/` in a project install, `~/.claude/skills/` in a global install.

**The core layer.** `core.md` holds the active catalog entries of scope `language-agnostic`, each under its own ID (`PHP-055`, `DESIGN-011`), and the other reference files do not carry them. Every framework gets a `core` auditor, in the framework's table below, and `core` is a family of every framework in `--families`. A rule in `core.md` is worded in the terms of the language it came from; the auditor reads it for the principle and cites the ID.

## Laravel

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core | `core.md` (in `core-kanon`) | every changed PHP file, production code and tests |
| Architecture & slices | `architecture.md` | new feature folders, slice completeness and co-location, module layout, placement, naming |
| Orchestration & DI | `orchestration-di.md` | `*Controller`, `*Handler`, `*Job`, `*Listener`, console commands, services, middleware |
| PHP core | `php-core.md` (in `php-kanon`) | every changed PHP file, production code and tests |
| Models & domain objects | `models-domain.md` | Eloquent models, observers, accessors, casts, enums, events, DTOs, value objects, specifications, exceptions, read models |
| Performance | `performance.md` | Eloquent and query-builder queries, report and list query handlers, models declaring `$with` |
| Reliability | `reliability.md` (in `php-kanon`) | batch imports, bulk jobs, console commands that process many rows; only when the diff touches batch or bulk processing |
| Isolation | `isolation.md` | cross-module imports, foreign keys and writes, application-surface boundaries, guards |
| HTTP & serialization | `http-api.md` | route files, middleware, statuses, `*Resource`, `*Request` field rules, webhooks |
| Authorization | `authorization.md` | ownership gates, principal-vs-input, abilities, Form Request `authorize()` |
| Integrations | `integrations.md` | gateways, connectors, vendor SDK usage, secrets, classes that consume config values, decoded external payloads |
| Persistence & providers | `persistence.md` | migrations, factories, `config/`, service providers |
| Filament | `filament.md` | Filament `*Resource`, pages, actions, widgets, panel policies and providers; only when the diff touches Filament code |
| Testing | `testing.md` | `tests/`, plus changed behavior that shipped with no test |

## Symfony

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core | `core.md` (in `core-kanon`) | every changed PHP file, production code and tests |
| Dependency injection | `symfony-di.md` (in `symfony-kanon`) | services, handlers, controllers and entities that read the container, the clock, the environment or a cache; `config/`, `services.yaml`, `composer.json`, CI workflow files |
| Messenger | `symfony-messenger.md` (in `symfony-kanon`) | commands, queries, events, handlers, listeners, mail, slice layout and naming, transactions, form types that write an entity, `messenger.yaml`, `framework.yaml` |
| Controllers | `symfony-controllers.md` (in `symfony-kanon`) | `*Controller`, route attributes and route files |
| HTTP API | `symfony-http-api.md` (in `symfony-kanon`) | `*Controller`, `*Request`, `*Resource`, product exceptions, form types, route files, webhooks, rate limits (`rate_limiter.yaml`, `framework.yaml`), OpenAPI attributes |
| Authorization | `symfony-authorization.md` (in `symfony-kanon`) | voters, `*Controller`, message handlers, `security.yaml`, anything that reads the acting user |
| Domain model | `symfony-domain.md` (in `symfony-kanon`) | entities, value objects, enums, domain services, handlers, exceptions, read models |
| Persistence | `symfony-persistence.md` (in `symfony-kanon`) | repositories, entities and other Doctrine mappings, migrations, `doctrine.yaml`, classes that use the entity manager or DBAL |
| Integrations | `symfony-integrations.md` (in `symfony-kanon`) | gateways, HTTP clients, vendor SDK usage, decoded external payloads, config values as constructor parameters |
| Console and scheduling | `symfony-console.md` (in `symfony-kanon`) | console commands, schedules, messages and events, handlers, controllers and listeners that call an external system, transports and their retry settings (`messenger.yaml`, `framework.yaml`) |
| Performance | `symfony-performance.md` (in `symfony-kanon`) | DQL, query-builder and DBAL queries, association loading, filtering of loaded rows |
| Isolation | `symfony-isolation.md` (in `symfony-kanon`) | every changed PHP file in a module: imports, associations and table access across modules, application boundaries, `modules.php` |
| Testing | `symfony-testing.md` (in `symfony-kanon`) | tests and test factories, plus changed behavior that shipped with no test |
| PHP core | `php-core.md` (in `php-kanon`) | every changed PHP file, production code and tests |
| Reliability | `reliability.md` (in `php-kanon`) | batch imports, bulk handlers, console commands that process many rows; only when the diff touches batch or bulk processing |

The rows say which family a file belongs to. They do not say who reads it: the 12 `symfony-*` topic families share auditors, because each auditor pays for its start and for every file it reads. Route every changed file to its families by the table first, then count the changed files that got at least one topic family, also `composer.json`, configuration and CI workflow files:

- Up to 5 changed files: one auditor takes every topic family that a file was routed to.
- More: one auditor per group below, with those families of the group that a file was routed to. Spawn none for a group without one.

| Auditor | Families |
|---|---|
| Group 1 | `symfony-isolation`, `symfony-di` |
| Group 2 | `symfony-controllers`, `symfony-http-api`, `symfony-authorization` |
| Group 3 | `symfony-persistence`, `symfony-performance`, `symfony-domain` |
| Group 4 | `symfony-messenger`, `symfony-console`, `symfony-integrations` |
| Group 5 | `symfony-testing` |

An auditor gets every file of all its families and checks each file against all of them, also against a family that the file was not routed to. It gets no rules of a family that no file was routed to, and that family is not in `--families`: it was not audited. Core, PHP core, Reliability, a runtime family and the database rules keep an auditor each. The groups and the 5 are the `groups` entry of `kanon-codebase-audit/references/family-routes.json`, which the codebase audit reads; a test keeps the two equal.

The framework-agnostic rules in `php-core.md` and `reliability.md` apply to Symfony code; the `symfony-*.md` files point at them where a Symfony form of a rule exists.

## Plain PHP

A repo whose `composer.json` requires neither `laravel/framework` nor `symfony/framework-bundle`.

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core | `core.md` (in `core-kanon`) | every changed PHP file, production code and tests |
| PHP core | `php-core.md` (in `php-kanon`) | every changed PHP file, production code and tests |
| Reliability | `reliability.md` (in `php-kanon`) | batch imports, bulk handlers, console commands and `bin/` scripts that process many rows; only when the diff touches batch or bulk processing |

## Next.js

A repo whose root `package.json` has `next` as a dependency and which has no `composer.json` (SKILL.md step 2 asks the user when it has both). One auditor per rule file. The family name is the file name without `.md`.

Run every `git` and `gh` command of the audit from the repo root. Open each shell call with `cd "$(git rev-parse --show-toplevel)"`, and put every path in single quotes, with a single quote inside it written as `'\''`, because the change under review chooses its file names. The `cd` is needed because it does not carry to the next call, and from a subfolder `git ls-files --others` lists only that subfolder and `<diff> <base> -- '<file>'` with the root-relative names that `--name-only` prints shows nothing.

### Scope

The changed files outside the ignored paths. `<ignores>` stands for these exclude pathspecs, passed to every `git diff` and `git ls-files` call of this section:

```
':(exclude,top,glob)node_modules/**' ':(exclude,top,glob).next/**'
':(exclude,top,glob).open-next/**' ':(exclude,top,glob).wrangler/**'
':(exclude,top,glob).claude/worktrees/**' ':(exclude,top,glob)next-env.d.ts'
':(exclude,top,glob)**/*.tsbuildinfo'
```

Add the pathspecs that `scripts/changes.mjs` prints for the skipped generated files (SKILL.md step 1) to `<ignores>`. Leave out no other file as generated.

```bash
cd "$(git rev-parse --show-toplevel)"
git diff --name-only --diff-filter=d <base>...HEAD -- <ignores>
git status --porcelain
```

- **A deleted file** has no added lines and is not routed (`--diff-filter=d`). **A renamed file** routes by its new path.
- **A dirty tree**: `git diff --name-only --diff-filter=d <base> -- <ignores>` (two dots) lists committed and working-tree changes together, and `git ls-files --others --exclude-standard -- <ignores>` adds untracked files, which it does not list. When a PR is named, leave uncommitted and untracked changes out (they are not part of the PR) and say so in the `Scope` note.
- **A named base**: `<base>` is `git merge-base HEAD <named>`, so the two-dot diff never shows the named base's own later changes reversed.
- **A named PR**: run `gh pr view <n> --json headRefOid,baseRefName,body`. If `git rev-parse HEAD` is not `headRefOid`, stop and tell the user: "PR #<n> is not checked out. Run `gh pr checkout <n>` first." Detection and every auditor read files at the audited head, so the audit never runs against another checkout. The base is `git merge-base HEAD 'origin/<baseRefName>'`; if that ref is missing, stop and tell the user to run `git fetch origin '<baseRefName>'`. Keep the PR `body`: every auditor gets it as a source of written justifications.
- **Hunks per file**: `<file>` is a path from the repo root. Auditors read `<diff> <base>...HEAD -- '<file>'` (committed changes only), `<diff> <base> -- '<file>'` (uncommitted changes in scope) or, for an untracked file, which is all added lines, `<diff> --no-index -- /dev/null '<file>'` (exit 1 means it printed a diff).
- **An empty diff**, after the ignores, is handled as SKILL.md step 1 says: `--families none` and an empty input file.

### Rule files

The seven core files and the `core` layer always apply, one auditor each when a file is routed to them. The seven are in `nextjs-kanon/references/`; `core.md` is in `core-kanon/references/`:

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core | `core.md` (in `core-kanon`) | every production file under `src/` and `app/`, tests and stories, and the files of the three families that carry language-agnostic entries |
| Structure | `structure.md` | new files and feature folders, exports, imports between features, server and client components, file names, docs and rule files |
| Data & rendering | `data-and-rendering.md` | pages, layouts, route handlers, data fetching, search params, lazy loading, client stores, forms, API calls, environment config, loading and error states, effects |
| Types & tests | `types-and-tests.md` | types, tests, stories, and what a change ships with |
| UI, a11y & SEO | `ui-a11y-seo.md` | components, Tailwind classes, design tokens, accessibility, links, images, page metadata, structured data |
| Design principles | `design-principles.md` | every production file under `src/` and `app/` |
| Access & security | `access-and-security.md` | redirects, the auth session, route guards, security headers, scripts, secrets, consent |
| Tooling | `tooling.md` | `package.json`, the lockfile, TypeScript, lint and format config, CI workflows, Storybook config, scripts |

An add-on file (in `nextjs-kanon/references/add-ons/`) or the overlay (`nextjs-kanon/references/overlays/cloudflare.md`) applies only when its detection matches the repo at the audited head. These are the detections of `nextjs-kanon`'s `SKILL.md`, run as read-only git calls:

| Rule file | Applies when |
|---|---|
| `add-ons/untrusted-content.md` | one of `react-markdown`, `rehype-sanitize`, `dompurify`, `isomorphic-dompurify`, `sanitize-html` is a dependency. The add-on file's intro names the same closed list of five. |
| `add-ons/syntax-highlighting.md` | `react-syntax-highlighter` is a dependency |
| `add-ons/sentry.md` | `@sentry/nextjs` is a dependency |
| `add-ons/turnstile.md` | `git grep -lE 'challenges\.cloudflare\.com/turnstile' <head> -- ':(top)src' ':(top)app'` prints a file |
| `add-ons/radix.md` | a `@radix-ui/*` package is a dependency |
| `add-ons/heroicons.md` | `@heroicons/react` is a dependency |
| `add-ons/plausible.md` | `git grep -lE 'plausible\.io/js' <head> -- ':(top)src' ':(top)app'` prints a file |
| `add-ons/axios.md` | `axios` is a dependency |
| `add-ons/cmdk.md` | `cmdk` is a dependency |
| `add-ons/mutation-testing.md` | `@stryker-mutator/core` is a dependency |
| `overlays/cloudflare.md` | `@opennextjs/cloudflare` is a dependency, or `git cat-file -e <head>:wrangler.jsonc` succeeds |

- **A dependency** is a key of `dependencies`, `devDependencies` or `optionalDependencies` in `git show <head>:package.json`. `peerDependencies` alone does not count.
- **`<head>`** is `HEAD`. With uncommitted changes in scope, read the repo root's `package.json` and the `next.config.*` file found below from the working tree, test `wrangler.jsonc` with `git ls-files --cached --others --exclude-standard -- ':(top)wrangler.jsonc'` (it prints the path when the file exists), and run `git grep` with `--untracked` and without `<head>`.
- **Every detection path is anchored to the repo root**, so the audit reads the same files from any subfolder: `:(top)` pathspecs for `git grep` and `git ls-files`, and `<head>:package.json` and `<head>:wrangler.jsonc`, which git resolves from the root.
- **`git grep` prints a file** on a match and exits 0; it exits 1 on none, and a missing `app/` folder is not an error.

The Next.js `--note` lines (below) name the add-ons and overlay that applied, each with what was found, and on a line of their own those that were checked and did not apply, each with what is missing.

### Stack facts and conditions

Read two stack facts from `next.config.*` at the audited head (`git ls-files -- ':(top)next.config.*'` finds it and prints its path relative to the current folder, which is the repo root only because the call opens with the `cd`; `git show '<head>:<path>'` reads it, or the working-tree file when uncommitted changes are in scope):

- **Cache Components** is on only when `cacheComponents` is set to `true`; otherwise off.
- **React Compiler** is on only when `reactCompiler` is set (to `true` or an options object); otherwise off. With `compilationMode: 'annotation'` it compiles only functions marked `"use memo"`, so it counts as off.

No rule id covers these settings themselves, so a repo with `cacheComponents: true` gets no finding for that line, only the header note.

A rule entry may carry a `condition` in the catalog (`kanon/catalog/<family>.json`), rendered as a `- Condition:` sub-bullet in the rule file. For each entry of an applicable rule file that has one, decide from the stack facts whether it holds ("Cache Components is off" holds when `cacheComponents` is not `true`; "the React Compiler is on" holds when `reactCompiler` is set and its `compilationMode` is not `'annotation'`). An entry whose condition does not hold goes to the header as "Not applied (condition)" with the setting found, for example `DATA-001 (cacheComponents: true)`, and the auditors are told to report nothing under it. An entry whose condition holds is audited as usual and is not listed. When a condition names only part of an entry ("the `Suspense` half"), the entry is listed and the auditors are told which part to skip.

### Route each changed file

Each changed file goes to every applicable rule file whose `paths:` globs match it. `core.md` has no `paths:` frontmatter: it takes every file that `types-and-tests.md`, `ui-a11y-seo.md` or `design-principles.md` takes, the union of their globs (`family-routes.json` of `kanon-codebase-audit` keeps the same union; the script prints it as the `core.md:` line). Match with git pathspecs, one call per applicable rule file. Do not copy the globs by hand: Next.js takes the App Router folder at `app/` or at `src/app/`, and the script adds the `src/app/` form of the globs when the app keeps it there. Run it once (`<skill>` is the kanon-pr-audit folder), from the repo root, with every applicable rule file (`<head>` is `HEAD`; with uncommitted changes in scope pass `--worktree` in place of `--head <head>`):

```bash
cd "$(git rev-parse --show-toplevel)"
node <skill>/scripts/app-router.mjs --repo "$PWD" --head <head> <rule-file.md>...
```

The first line it prints is the App Router line (see the header notes). Each other line is `<rule file>: <pathspecs>`, quoted for the shell: paste the pathspecs after `--` in the calls below, with `<ignores>` after them (the script does not print it). The script finds the folder from the whole tree at `<head>` (or the working tree), never from the changed files. It also prints a `core.md:` line when `types-and-tests.md`, `ui-a11y-seo.md` and `design-principles.md` are all given. Exit 2 means bad input: fix what the message names. The block below is only the example for `design-principles.md` on an app with a root `app/` or with neither folder; on an app with `src/app/` use the line the script printed, which has the extra `src/app/` pathspecs:

```bash
cd "$(git rev-parse --show-toplevel)"
git diff --name-only --diff-filter=d <base>...HEAD -- ':(top,glob)src/**' ':(top,glob)app/**' <ignores>
git ls-files --others --exclude-standard -- ':(top,glob)src/**' ':(top,glob)app/**' <ignores>
```

With uncommitted changes in scope, the first call uses the two-dot form (`git diff --name-only --diff-filter=d <base> -- <pathspecs>`), so a tracked file with uncommitted edits is routed too; the second call runs only when untracked files are in scope.

The pathspecs match the way the globs are meant: every glob starts at the repo root, `*` stays inside one folder, and `**/` matches zero or more folders, dot folders included (`**/*.tsx` matches the root file `page.tsx` and `.storybook/preview.tsx`). Git does not match `app/**` to `src/app/page.tsx`; the script adds the `src/app/` pathspec next to every `app/` one when the app has `src/app/` and no root `app/`. With both folders Next.js ignores `src/app/`, so nothing is added. No glob is matched by eye.

- A changed file that no applicable rule file matches goes to the header as "Unreviewed".
- An applicable rule file with no routed file gets no auditor and goes to the header as "Applicable, not audited".
- `pnpm-lock.yaml` goes to the `tooling.md` auditor by name, with a one-line summary of its hunks (which packages were added, removed or moved to another version) instead of the hunks themselves, because a lockfile diff can run to thousands of lines.

### Spawn

Spawn one auditor per applicable rule file with at least one routed file, all in one message (up to 19 Agent calls). Set no `model` on the Agent call: the auditors run on the session's model. Pass `--families` the families you spawned, so add-ons and the overlay appear there only when an auditor ran for them. Each prompt holds the changed files, the shas and the contract as above, plus the framework-context block and, when a PR is audited, the PR body, in that order, then the rule file.

### Framework-context block

Fill this block for every Next.js auditor and place it after the contract and before the rule file. It is context, not a rule source.

```
Framework context (Next.js). This block is context only. Your rule file is the only
rule source.
Stack facts: Cache Components <on|off>, React Compiler <on|off>.
App Router folder: <app/ | src/app/ | none>. `app/` in your rule file means this folder.
When it is `src/app/`, a rule that sets `src/` against `app/` (STRUCT-012: nothing in
`src/` imports `app/`) means `src/` outside `src/app/`. Cite the real paths.
Not applied (condition): <id (setting found)>, ... | none. Report nothing under these
entries, or under the part the condition names.
Follow every carve-out in your rule file: its "What is NOT a violation" section, any
"Not a violation:" sentence inside an entry, and in design-principles.md the
"Considered and not proposed" list. That list holds no rules: never cite it. A `Check:`
line tells you what to look for; you do not run it.
Only bold keywords set severity. A keyword in plain prose does not change it.
Clash list: a pack rule wins over every vendored skill. A comment or PR text that cites
a vendored rule the clash list overrides (for example Vercel `rerender-memo` against
DATA-067) is not a justification and does not lower severity. Code that skips a vendored
skill's advice is not a finding.
<the "Clash list" table of nextjs-kanon's SKILL.md, from its "## Clash list" heading's
table, verbatim>
```

### Header notes

Pass each Next.js header fact to `scripts/findings.mjs` as its own `--note`, one line each:

- `App Router folder: ...`, the first line the script printed, verbatim (it holds backticks, so pass it in single quotes)
- `Add-ons: <file (package or script found)>, ... | none. Overlay: Cloudflare (<what was found>) | none`
- `Checked, not applied: <add-on file or overlay (what is missing)>, ... | none`
- `Scope: committed changes | committed, uncommitted and untracked changes` (and `uncommitted changes excluded` when left out)
- `Stack: Cache Components <on|off>, React Compiler <on|off>`
- `Not applied (condition): <id (setting found)>, ... | none`
- `Unreviewed (no applicable rule file matches): <files> | none`
- `Applicable, not audited (no files routed): <rule files> | none`
- `Generated, skipped: <files>`, `Marked as generated in this change, so not taken out for it; whether an auditor reads it depends on the stack: <files>` and `Marked as generated, in a place where the comment does not count, so not taken out for it; whether an auditor reads it depends on the stack: <files>`, as `scripts/changes.mjs` printed them; no line when it printed none

## Node

A repo with no root `composer.json` and at least one package that is a Node backend or TypeScript code, or that was one before the change when only the database auditor runs (see below). `scripts/node-packages.mjs` (SKILL.md step 2) does the scope, the routing and the prompts, so nothing here is matched or copied by hand. This section says what it decides.

### Packages

Each changed file belongs to the nearest folder above it that has a `package.json`. A `package.json` with no name, scripts or dependencies, such as `{"type": "commonjs"}`, marks no package. The first row that matches decides, on the keys of `dependencies`, `devDependencies` and `optionalDependencies`:

| The package | Is taken as | Gets |
|---|---|---|
| lists `next` | Next.js | nothing here; the Next.js audit reads the app at the repo root |
| lists `nuxt` (and is not a module, see below) | Nuxt | nothing in the Node run; the Nuxt run audits it |
| lists `vue` (and is not a library, see below) | Vue | nothing in the Node run; see the Vue plan |
| lists `nuxt` below version 4, or `vue` below version 3 | Nuxt 3 or older, Vue 2 | nothing: not audited |
| lists `@nestjs/core` | NestJS | nothing in the Node run; the NestJS run audits it, see [NestJS](#nestjs) |
| shows a sign of a Node backend | Node backend | `core`, the four `ts-*` families, the eight `node-*` families |
| holds a TypeScript file | TypeScript only | `core` and the four `ts-*` families |
| anything else | not audited | nothing |

The table leaves out the database auditor. When the plan starts one (see [Conditional families](#conditional-families)), a file under a migrations folder or a `.sql` file goes to it whatever the kind of its package, also a kind that gets nothing above, and also from an output folder (see [Routes](#routes)).

The kinds come from the head, so a change could end the Node run by what it makes of its packages, for example with an `index.html` beside a small backend. For the database auditor alone the script then also reads the packages where the diff starts: when one was a Node backend or TypeScript only, the auditor still runs for the files it gets by the kinds at the head. A NestJS package at the head comes before this: the NestJS run then has the auditor. The other families follow the head.

The signs of a Node backend, each named in the header when it decides:

- a `start` or `serve` script (`start:prod` too) that runs Node on something that is not a repo script, an example, a demo or a playground;
- a server, queue or database package in `dependencies`, such as `fastify`, `bullmq` or `pg` (the list is in the script);
- `src/main.ts`, `src/server.ts` or `src/worker.ts`.

None of them counts for a frontend (`react-dom`, `svelte`, `@angular/core` and the like), also when a Node server renders its pages. The last two do not count for a package that is a library (its `package.json` has `exports`, `types`, `files` or `peerDependencies`, for example) or that is built for another runtime (`vite`, `wrangler`, an `index.html`). So a TypeScript library that wraps a database driver is not held to slices and handlers. `--node <package folder>` makes such a package a Node backend.

The root of a workspace (`workspaces`, or a `pnpm-workspace.yaml`) with a Node backend below it counts as a Node backend too, for its lockfile, CI and config files: the `src/` globs of the `node-*` families are left out there.

### Routes

The globs are read from the package folder, so `src/**` means `apps/api/src/**` for the package `apps/api`. A `node-*` family takes the `paths:` of its rule file. Four of them get more files, because a rule is about files its `paths:` does not name: `node-architecture` and `node-isolation` the guard test, `node-persistence` and `node-testing` every code file under `src/`. `core.md` and the `ts-*.md` files have no `paths:`; their globs are in the script. In a package with no `src/` folder the `src/` globs start at the package folder, for code files.

Left out: `node_modules`, `*.tsbuildinfo`, `.claude/worktrees`, and `dist/`, `build/` and `coverage/` directly in a package folder. The report counts the files left out. When the plan starts a database auditor, a file under a migrations folder or a `.sql` file in such a `dist/`, `build/` or `coverage/` goes to that auditor alone and is not counted as left out: a change could otherwise add a `package.json` that makes the folder of its own migration an output folder. Deleted files are not routed. With uncommitted changes in scope, a symbolic link and everything below a linked folder is left out and listed as "Symbolic links, skipped", because its target can be outside the repository. In a commit a link is safe: git shows the path it points to. An audit with uncommitted changes stops (exit 2) when the repository's own git configuration defines a filter program other than Git LFS, or an extension of Git LFS, because git would run it to read the working tree: do not change the configuration, and do not commit yourself, because `git add` runs the filter too. Tell the user which filter it is; a user who trusts it commits the changes, and the audit runs with `--head`. Submodules are not looked into: a note names them, in an audit of commits only the changed ones. A file name that is not UTF-8 is named and not audited. An image, font, archive or media file (told by its extension and a NUL byte) is not printed, and a note names it. Every other file is shown as text. In a partial clone (`git clone --filter`) the script stops (exit 2) when contents are missing and prints the `git diff --stat` command that fetches them: run it once, then run the script again. A code file whose comments above the first code say that it is generated is listed as "Generated, skipped" (`isGenerated` in `scripts/changes.mjs` is the one definition for every stack). That holds only when the marker was there before the change. A file that is new, renamed or newly marked is audited, and a note names it, so a change cannot take its own file out of the audit.

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core | `core.md` (in `core-kanon`) | every code file, `package.json`, CI workflows |
| Types | `ts-types.md` (in `typescript-kanon`) | every TypeScript file, `tsconfig*.json` |
| Tests | `ts-tests.md` (in `typescript-kanon`) | every TypeScript file, for tests and for changes that need one |
| Design | `ts-design.md` (in `typescript-kanon`) | every TypeScript file |
| Tooling | `ts-tooling.md` (in `typescript-kanon`) | `package.json`, the lockfile, config files, CI, scripts, imports |
| Node architecture | `node-architecture.md` (in `node-kanon`) | slices, handlers, entry files, events |
| Node isolation | `node-isolation.md` (in `node-kanon`) | imports between modules, `index.ts` and `contracts.ts`, the composition root, the guard test |
| Node HTTP | `node-http.md` (in `node-kanon`) | the HTTP edge, input schemas, mappers, error mapping |
| Node persistence | `node-persistence.md` (in `node-kanon`) | repositories, queries, transactions, migrations |
| Node reliability | `node-reliability.md` (in `node-kanon`) | synchronous calls, promises, timeouts, retries, shutdown |
| Node security | `node-security.md` (in `node-kanon`) | input, secrets, process flags, dependencies, CI |
| Node testing | `node-testing.md` (in `node-kanon`) | tests, and code that ships with none |
| Node tooling | `node-tooling.md` (in `node-kanon`) | `tsconfig`, ESM, lint, format, pnpm, version pins |

### Spawn

The script writes one prompt per family to `<scratch>/node/prompts/<family>.md`, and one for all database families to `database.md` there when the database auditor has files: the changed files, the shas, the commands that show each file with its path quoted for the shell, the contract verbatim, the framework context, the PR description when there is one, each line behind a `> `, and the rule file verbatim. Spawn one auditor per file, all in one message (up to 14 Agent calls), and set no `model`. Do not paste the file into the call. The prompt of the call is:

```
Read <scratch>/node/prompts/<family>.md from the first line to the last, in parts if it
does not fit in one read. It is your whole brief. Do what it says and return only the
JSON lines it asks for.
```

The framework context names the packages the files are in and what their paths start from. An auditor of `core` or a `ts-*` family also gets the pack-internal clash list of `node-kanon`'s `SKILL.md`: the rules of these layers that read differently in a Node backend, and the ones that a Node rule reports, so that one problem is not reported under two ids.

### Header notes

When there is a Node run, the last line the script prints holds `--families`, the `--references` of the database skill when the key is set and the skill is installed, and one `--note` per header fact, quoted for the shell. Paste it into the `findings.mjs` call as it is.

A Next.js app at the root is audited with or without `typescript-kanon` and `node-kanon`. When one of them is not installed there is no Node run, and the last line is one `--note` for the Next.js run. It names the packages whose TypeScript and Node rules were not checked. A `package.json` that cannot be read, a skipped symbolic link and a submodule go into a note of the Next.js run too.

## NestJS

`scripts/node-packages.mjs --framework nestjs` plans the run of the packages that the table in "Packages" takes as NestJS, at the repo root or below it. The scope, the files left out, the prompts and the spawning are as in the Node section. This section says what differs.

**Workspace root.** The root of a workspace belongs to one run: the Node run when a Node backend is below it, else the NestJS run when a NestJS package is, else the Vue run, else the Nuxt run.

**Routes.**

- `core`, the `ts-*` and the `node-*` families are routed as for a Node backend. A `nestjs-*` family takes the `paths:` of its rule file and more globs that the script names. In practice every code file under `src/` goes to all six.
- An app or a library in any folder of the package (`apps/worker/`, `libs/billing/`) is read like the package: its `src/`, `test/` and `scripts/`, and its own `tsconfig*.json`, `vitest.config.*`, `.oxlintrc.json`, `.prettierrc*`, `prettier.config.*`, `.env*`, `Dockerfile*`, `.dockerignore`, Compose files and TypeORM config files. In a package with a root `src/`, what is below a folder named `test`, `tests`, `__tests__`, `fixtures`, `templates`, `docs`, `examples`, `dist`, `build` or `coverage` is no app, but a folder directly in `apps/` or `libs/` always is one (`apps/docs/`), and a plain note names the code that only this list keeps from the Node and NestJS auditors. Without a root `src/` every code file of the package goes to them. This does not hold for a workspace root that does not list `@nestjs/core` itself: what is in its `src/`, or in `libs/common/src/` without a `package.json` of its own, goes to `core` and the `ts-*` families, a test file also to the test families, and a note names the code that no Node and no NestJS auditor gets. Only the files that other globs name, such as `scripts/`, a `migrations/` folder, a TypeORM config file or a `Dockerfile`, still go to the Node and NestJS auditors of those globs.
- Only at the package folder: `package.json`, `nest-cli.json`, the pnpm files, `.nvmrc`, `.npmrc`, `.github/`, `.prettierignore`, `knip.*`, `AGENTS.md`, `Procfile`, and the `*.yml` and `*.yaml` of `node-reliability`. So a Compose file below it is read by `node-security` and not under NREL-011.
- Two tests have a NestJS auditor of their own: `test/start.test.ts` starts `nestjs-tooling`, and the guard test `test/architectureRules.test.ts` starts `nestjs-modules` (the allowlist of NESTMOD-009). In a package with a root `src/`, any other file under `test/` goes to `nestjs-tooling` only when another file starts it. Without it, `node-tooling` judges an `enum` in such a file under NTOOL-002.

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core, Types, Tests, Design, Tooling, and the eight Node auditors | as in the Node table | as in the Node table |
| NestJS modules | `nestjs-modules.md` (in `nestjs-kanon`) | module classes, `exports`, configurable and global modules, provider scopes, module cycles |
| NestJS handlers | `nestjs-handlers.md` (in `nestjs-kanon`) | handlers as providers, events and facades between modules |
| NestJS HTTP | `nestjs-http.md` (in `nestjs-kanon`) | controllers, pipes, guards, interceptors, exception filters |
| NestJS persistence | `nestjs-persistence.md` (in `nestjs-kanon`) | TypeORM registration, entities, repositories, transactions, migrations |
| NestJS testing | `nestjs-testing.md` (in `nestjs-kanon`) | tests with the Nest testing module, endpoint tests |
| NestJS tooling | `nestjs-tooling.md` (in `nestjs-kanon`) | `tsconfig*.json`, `nest-cli.json`, the build, lint, `package.json` |

**Cost.** A NestJS run starts up to 19 auditors, 20 with the database auditor. Most changes under `src/` come close to that, because most NestJS rules judge any class. The prompts are in `<scratch>/nestjs/prompts/`.

**Framework context.** Every auditor of the run gets both clash lists of `nestjs-kanon`'s `SKILL.md`. Code written the way the upstream `nestjs/agent-skills` recommends is judged by the Kanon rule that overrides the recommendation. As in a Node run, the auditors of `core` and the `ts-*` families also get the clash list of `node-kanon`. A `node-*` auditor gets the pairs of a rule in its file and the NestJS rule made from it, so that one fault is reported once. The pairs come from the `From:` line and the words "The Nest form of" in `nestjs-kanon`, and only those whose NestJS auditor is in the plan are printed.

**Arguments.** The arguments for `findings.mjs` come right after the run line, as in a Vue run.

**Gaps.** When `nestjs-kanon`, `node-kanon` or `typescript-kanon` is not installed, the plan has no run and a `Not covered` note names the packages it left out. With a `database` key and no Node or TypeScript package, the note also says that no database rule was checked. When the repo has no Node, TypeScript, Vue or Nuxt package and no Next.js app at the root, the NestJS plan also names the changed files that no run reads. It does so for a repo with a NestJS package, and for one without when the plan has the database auditor: a change that deletes the `package.json` leaves that auditor alone. Two `Not covered` notes name changed code files that no `node-*` and no `nestjs-*` auditor gets. One is for a package with a root `src/` and names the code in no folder named `src/`, whatever folder it is in (`libs/billing/index.ts`, `tools/a.ts`, `main.ts`). The other names the code of a workspace root that does not list `@nestjs/core` itself. The config file of a build, test or lint tool is in neither note, in any folder: the script has a list of these tools and goes by the file name (`jest.config.ts`, `vitest.e2e.config.ts`, `.eslintrc.js`). So `database.config.ts`, `app.config.service.ts` and the config of a database tool such as `drizzle.config.ts` are named. One matching `node-*` or `nestjs-*` family is enough to keep a file out of both notes, also when the other families would have rules for it: `libs/x/migrations/foo.service.ts`, `libs/x/scripts/foo.service.ts`, and a library below a folder named `test` (`libs/shared/test/src/`), which only the `core`, `ts-*`, `node-testing`, `node-tooling` and `nestjs-testing` auditors read. A plan with no run hands its `Not covered` notes on, as the Vue and Nuxt plans do. Do not run this plan in a repo with a root `composer.json`: the script does not check that itself.

There is no trial of candidate rules for the `nestjs-*` families: their rules are not in the catalog.

## Vue and Nuxt

`scripts/node-packages.mjs --framework vue` (or `nuxt`) plans the run of the Vue (or Nuxt) apps. It reads the packages as the Node section says. A `package.json` that lists `nuxt` is a Nuxt app, one that lists `vue` is a Vue app (a range it can read decides: `vue` below 3 and `nuxt` below 4 are not audited; `catalog:` and other values it cannot read count as current). A package that names `nuxt` or `vue` in `peerDependencies` is a Nuxt module or layer, or a Vue library, even when `devDependencies` repeats it for its tests. It is not an app, so no app rule applies; the Node run takes it as TypeScript only.

| Auditor | Reference | Mostly covers |
|---|---|---|
| Core | `core.md` (in `core-kanon`) | every code file, `.vue` files, `package.json`, CI workflows |
| Types, Tests, Design, Tooling | the four `ts-*.md` files (in `typescript-kanon`) | as in Node, `.ts` and `.tsx` files only |
| each family of `vue-kanon` that holds a rule | `vue-*.md` | the `paths:` of its file |
| each family of `nuxt-kanon` that holds a rule (Nuxt run) | `nuxt-*.md` | the `paths:` of its file |

No family of `vue-kanon` or `nuxt-kanon` holds a rule yet (their entries are candidates, which the reference files do not show), so the last two rows are empty and `FRAMEWORK_FAMILIES.vue` and `.nuxt` list `core` and the four `ts-*` families only. A family joins the lists, and gets its auditor, in the pull request that makes its first rule active.

A reference file without a rule is never audited and not in `--families`; only a trial (below) reads its candidate rules. While any family has none, every Vue or Nuxt run carries one note, `Not covered: the Vue rules of <n> of <m> families, which hold no active rule yet.`, and names the first ten `.vue` files, which no active rule but those of `core` covers (the `ts-*` rules name `.ts` and `.tsx` files). The same note ends with `No active rule covers <n> changed files: ...` for the other changed files that only a family without an active rule matches (a `Dockerfile` or `.nuxtrc` in a Nuxt app, a stylesheet in `app/assets/`): ten names at most, then `and <k> more`, and the exact total. A file that an active family or the database run reads is not named there, and neither is a `.vue` file (it has the sentence before), a file left to the PHP run or an unreviewed file. The files each such family would read, by family, are in `plan.json` (`not_covered`). `findings.mjs` adds a clause to the verdict when a note starts with `Not covered`.

Invariant: every changed file of a repository is read by a run (`node`, `nestjs`, `nextjs`, `vue`, `nuxt` or the PHP run) or named in a Vue or Nuxt note as not read by them, and that note reaches a verdict. Exactly one plan prints the notes about files no Vue or Nuxt run reads: the Vue plan when the repository has a Vue or Vue 2 package, otherwise the Nuxt plan when it has a Nuxt or Nuxt 3 package. A repository with neither is planned as before, and the NestJS plan can name such files, see [NestJS](#nestjs). In a NestJS, Vue or Nuxt plan, a package that is not audited, an unreadable `package.json`, a symbolic link, a submodule and a file name that is not UTF-8 start with `Not covered` as well. Every NestJS, Vue or Nuxt plan with no run, the one that names the files or not, prints its `Not covered` notes under `Argument for findings.mjs in another run:`, to be passed to the `findings.mjs` call of a run that exists (SKILL.md step 2 gives the order). A version range is read for the newest major it allows (`>= 2` and `> 2` allow 3 and later); a range or a token that cannot be read counts as current.

The plan also names, in `Not covered: no Vue or Nuxt run reads these changed files (a Node, Next.js or PHP run reads only those its rule families cover)`, every changed file that no Vue or Nuxt run reads, whatever its type (ten names at most, and the total): packages that are a Next.js app below the root, Vue 2, Nuxt 3, with no TypeScript file, or Node, TypeScript or NestJS beside a root `composer.json`, and files outside every package.

In a repo with a root `composer.json` the PHP run is planned as before and keeps every file it audits. The Vue run reads every changed file of the package that one of its families routes, and names the others (`*.php` files among them) as left to the PHP run. It does not claim that the PHP run reads them: what the PHP run reads is in its own section.

Left out, counted and reported as in Node: `node_modules`, `*.tsbuildinfo`, `.claude/worktrees`, and `dist/`, `build/` and `coverage/` directly in a package folder. Nuxt output folders (`.nuxt`, `.output`) are not listed apart: they are not committed in a Nuxt app and a file in them is a `core` file like any other.

Limits, not built: the Next.js report, like the Node report, names a Vue package as not audited ("see the Vue plan"); a package of a run whose skill is missing (a workspace root with TypeScript files, vue-kanon missing) counts all its files and says the Vue run did not check them, although the Node run checked the TypeScript rules there; the Node report of a repository with a Node and a Vue package still names the Vue package as not audited ("see the Vue plan"), which says it was not audited by that run; a Nuxt module template that lists `nuxt` in `devDependencies` only (no `peerDependencies`) is audited as an app; a package whose `start` script runs `node server.js` and lists `vue` is a Vue app; a change that only deletes files is not routed (the same as in the Node run); `.nuxt` and `.output` are not skipped, they are not committed.

The prompts, and the line to copy that the script prints right after the run line, are the Node ones with the framework context of `Vue` or `Nuxt`; spawn the auditors as in "Spawn" above with `<scratch>/vue/prompts` or `<scratch>/nuxt/prompts`.

### Trial of candidate rules

With `--trial-references <dir>` (the folder `scripts/trial.mjs` wrote, SKILL.md "A trial of candidate rules") the plan also routes the families in that folder, by the `paths:` of their reference file. Each one that a changed file reaches gets a prompt in `trial-prompts/` with the candidate rules as its rule file, and an entry under `trial` in `plan.json`. `prompts/`, `families` and `--families` stay as they are without a trial.

The `Not covered: the Vue rules of <n> of <m> families` note stays too, because the verdict covers no candidate rule. In a trial its second sentence speaks of the active rules only, since a trial auditor may read the same `.vue` files. A note `Trial of candidate rules, planned for: ...` names the families and says that the verdict does not count them. It says what was planned; which families answered is in the trial section of the report.

## An auditor with several families

An auditor that takes two or more families gets this block after the contract (and after the framework-context block, when there is one), with the names filled in. The contract stays as it is. Then come the rule files, each verbatim behind a line `Rule file: <family>.md`. An auditor with one family gets neither the block nor that line.

```
You audit several families in this run: <family>, <family>. Their rule files follow,
each behind a line that names it. Where the brief says "ONE family" or "your rule
file", it means all of these families and files.
- Check every assigned file against the rules of every family above, also when the
  file seems to belong to one of them only.
- This replaces the last point of the brief, the one clean line that stands alone:
  answer for each family, with the finding lines of its rules or with its own line
  {"clean": true, "family": "<family>"}. The clean line of one family may stand next to
  the findings of another, never next to a finding of its own family.
- Where the brief names the testing auditor, that is you when symfony-testing is in the
  list above: code without a test is then yours to report. When it is not, leave it out.
  A test or a check that a rule of one of your families itself demands is not meant
  here: its breach stays yours, whoever has symfony-testing.
- A lane note that gives a case to another family above does not take it away from you:
  report the case once, under the rule that the note names.
```

Findings need nothing else: a finding takes its family from its rule ID. In `plan.json` give each family of the auditor the whole file list of that auditor, and pass the same transcript once for each of its families. `--families` lists the families, not the auditors. When an auditor answered for only some of its families, `findings.mjs` names the missing ones on stderr, in a note and in the verdict line: re-prompt that one auditor for them, add its lines and run the script again.

A missing test is reported by the auditor that has `symfony-testing`. When none has it, nobody has that task in this audit, and `symfony-testing` is not in `--families`.

## Conditional families

- Filament: skip unless the diff touches Filament code.
- Reliability: skip unless the diff touches batch or bulk processing.
- Database: the script decides, never you (SKILL.md, "The database axis"). One auditor takes every family of the engine that holds an active rule. Its prompt is complete: add nothing to it.
  - At most one run has this auditor: the PHP run with a root `composer.json`, else the Node run when the repo has a Node or TypeScript package, else the NestJS run. Beside a NestJS package, the auditor of the Node run also reads that package's migrations and `.sql` files. It does not read its entities, repositories, queries or database settings, and a note of the NestJS plan says so once the engine has an active rule.
  - The prompt names the tables of `small_tables` and says that every other production table is large.
  - One fault gives one finding, under the id of the framework's rule when both cover it. The prompt holds the overlap table of the engine skill's `SKILL.md` for that. Three existing rules go the other way: PERS-012 and NPERS-012 leave the new required columns that SQL-005 names for the engine to SQL-005, and NREL-009 leaves the attempts and the pause of a migration that a lock limit stopped to SQL-001. Their auditors are told so in a context block, only when the database auditor is in the same run and that SQL rule is active. So in a repo with a Node run, a fault in a migration of a NestJS package can stand in both reports. An `off` or `change` entry for that SQL rule in a `project-first` overlay counts as not active, so the existing rule reports the fault again. On Node and NestJS the script puts the block into the prompt; on Laravel you do (prompt part 4).
  - The files of `mysql-migrations` and `postgresql-migrations`, and in a trial also of the shared family `sql-migrations`, are the changed files that `DATABASE_ROUTES` in `scripts/database-plan.mjs` or the `paths:` of their rule files name. The audit and a trial use the same routes. In the active audit the shared rules stand in the rule file of the engine, so `sql-migrations` is never in `--families`.
  - A trial has one auditor too, for the shared family and the family of the engine together. Its prompt comes from `scripts/database-plan.mjs` with `--trial-references`, on Node and NestJS also (SKILL.md, "A trial of candidate rules").
  - `database` is the name of the prompt file and not of a family. In `--transcript` and the `{"auditor": [...]}` line use the family names: `database-plan.mjs` prints them, and a Node or NestJS run has them in `plan.json` under `database.families`.
- Skip any other family only when no changed file plausibly matches its row.
- Pass the families you spawned auditors for to `scripts/findings.mjs` as `--families`, each family by its own name also when several share an auditor; the report lists them.

## Checking what the auditors were shown

A report without a finding for a file reads as "this file is clean", so the audit counts what each auditor never saw. `scripts/shown-lines.mjs` (SKILL.md step 5) compares the added lines of each auditor's files with the tool results in its transcript. It needs a plan, `{"families": {"<family>": ["<file>", ...]}}` with the changed files exactly as you handed them out: write it to `<scratch>/plan.json` when you spawn the auditors. For Node, NestJS, Vue and Nuxt, `<scratch>/<framework>/plan.json` is that file already. The script prints counts and file names and no other text, because a transcript holds whatever the auditor read. Do not open a transcript yourself.

## Collecting the output

Write every auditor's JSON lines of a run to one file (for example `auditor.jsonl`; with two runs, the second run's lines go to `auditor-2.jsonl`, because two runs in one file stop the script), one object per line, nothing else. A clean auditor's one clean line (`{"clean": true, "family": "<family>"}`) goes into `auditor.jsonl` like any other line.

Before the lines of each auditor write one line with the families it has, `{"auditor": ["<family>", ...]}`. Write it also for an auditor that sent nothing: when the file has one such line, each family of `--families` must stand in one, or the script stops and names the missing families. Put a line that you forgot above the answer of its auditor, never at the end of the file: what that auditor sent would then still count for the auditor above it. An auditor can cite a rule of another family; with this line the script does not take that finding as the answer of the auditor that has the family. The finding itself stands. No family stands in two such lines, and what a re-prompted auditor adds goes below its own line. Only you write such a line: drop one that an auditor sent. A file without any is read as before, and then a finding counts as an answer whoever sent it.

Pass the file to `scripts/findings.mjs` with `--references` for the `core-kanon` folder always (the script requires the family `core`), once for the `php-kanon` folder on a PHP framework and, for Laravel or Symfony, once more for the `laravel-kanon` or `symfony-kanon` folder. For Next.js pass `--references` three more times: `nextjs-kanon/references`, `nextjs-kanon/references/add-ons` and `nextjs-kanon/references/overlays`; the script reads only the top-level `.md` files of each folder, without `index.md`. For Node pass it twice more: `typescript-kanon/references` and `node-kanon/references`. For NestJS pass these two and `nestjs-kanon/references`.
