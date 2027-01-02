---
name: kanon-codebase-audit
description: >-
  The Kanon codebase audit: checks a whole Laravel, Symfony, plain PHP or Next.js repository at HEAD against
  the Kanon's MUST/MUST NOT/SHOULD rules, by rule ID, hotspot-first. Git churn picks the
  files that change most, only those get a deep read by the family auditors, and every
  other file is pre-filtered with the rules' detect data and listed, not read. Writes the
  same findings JSON as kanon-pr-audit plus a coverage file and a markdown report with a
  Coverage section. Use when the user invokes /kanon-codebase-audit or asks to audit "the
  whole repo", "the codebase" or "the project" against the canon or the Kanon, for example
  for an inherited codebase or a client audit. Do NOT use for a branch, PR or diff (use
  kanon-pr-audit), for bug or security review (/code-review), or for a house-style review
  (laravel-standards-review).
---

# Kanon codebase audit

Audit a whole repository against the Kanon, the fixed doctrine in the `references/` folders of `core-kanon`, `php-kanon`, `laravel-kanon`, `symfony-kanon` and `nextjs-kanon`, and of `mysql-kanon` or `postgresql-kanon` when a PHP project declares its database (step 3). It is the whole-repo sibling of `kanon-pr-audit` and reuses its modes, auditor routing, `findings.mjs` and report. Every finding cites a rule ID.

Reading every file is too slow and too noisy, so the audit reads by churn: the files changed most in the last 12 months are the hotspots, and a hotspot gets a deep read by each family auditor whose rules could apply to it. Other files get a cheap pre-filter from each rule's `detect` data (`paths` globs and `signals` substrings). A pre-filtered file is listed with the rule IDs that matched and is marked "pre-filtered, not verified": no auditor reads it. The Coverage section of the report says exactly what was read, what was only pre-filtered and what was skipped, so a clean report is never read as "the repo is clean".

The mode (canon-first or project-first) works as in `kanon-pr-audit`. Say it in the report header.

## Needs

Install next to `kanon-pr-audit`, `core-kanon` and `php-kanon`, plus `laravel-kanon` or `symfony-kanon` for the framework. For a Next.js app install it next to `kanon-pr-audit`, `core-kanon` and `nextjs-kanon`. A PHP project with a `database` key in `.ai/kanon.yml` also needs the skill of its engine, `mysql-kanon` or `postgresql-kanon`. `<skill>` is this skill's folder, `<skills>` is the folder it is installed in (`.claude/skills` or `~/.claude/skills`), `<pr-skill>` is `<skills>/kanon-pr-audit`. `<repo>` is the audited repository root. `<scratch>` is a temp directory outside the repo. Node and git are required.

## Workflow

### 1. Scope at HEAD

Run steps 1 and 3 from `<repo>` (or use `git -C <repo>`), and pass the repository top level as `<repo>`: the script rejects a subfolder.

```bash
git rev-parse HEAD
git status --porcelain
```

`<head-sha>` is the `git rev-parse HEAD` output. The audit reads committed content at HEAD only, never the working tree. `dirty` in `coverage.json` is true when an in-scope file at HEAD differs from the working tree. Untracked files and out-of-scope files do not count. Only HEAD content is read either way, and the Coverage section says when it is true. Tell the user. Do not stop.

Only when `<skills>` is `~/.claude/skills` (a global install; a project install under `.claude/skills` skips this), check whether the install is behind. Read `~/.agents/playbooks/.install-refused`. If it does not exist, do nothing. If it does, read `<skill>/.installed-sha` ("unknown" when it is missing). If `wanted` is not null and the installed sha is known, run `git -C <source> merge-base --is-ancestor <wanted> <installed>` (`<source>` is the file's `source`); exit 0 means the install is at or after `wanted`, so do nothing. Any other outcome (exit 1, an error such as a missing checkout or an unknown sha, `wanted` null, installed "unknown") keeps the note. Keep one note for the findings script in step 6: `installed Kanon skills are at <installed>, behind <wanted>: install.mjs was refused by <n> running claim lock(s)`, with `<n>` the number of entries in the file's `locks`. Never print the lock paths: they name the user and other repos. When the command failed with an exit other than 1 (128: the sha is missing from the checkout, or the checkout is gone), say `not checked against <wanted>` in place of `behind <wanted>`. When `wanted` is null, say `the wanted sha is unknown` in place of `behind <wanted>`. When `fetched` is false and `wanted` is not null, add `; <wanted> is <ref> as of the source checkout's last fetch`. Tell the user the audit ran on an older copy.

### 2. Find the framework

Read the root `composer.json` and the root `package.json` at `<head-sha>` (`git show <head-sha>:composer.json`, `git show <head-sha>:package.json`), as `kanon-pr-audit` step 2 does. Only the repo root is read: no monorepo workspace is searched. `next` as a key of `dependencies`, `devDependencies` or `optionalDependencies` in `package.json` means Next.js; `peerDependencies` alone does not count.

- No root `composer.json` and no `next`: stop, say it is neither a Composer-based PHP repo nor a Next.js app (a Next.js audit needs a root `package.json` with `next` as a dependency), and audit nothing.
- No root `composer.json`, `next` present: the framework is `nextjs`, with the family `core` and the 18 families of `nextjs-kanon` (seven core rule files, ten add-ons and the Cloudflare overlay; step 4 says which add-ons apply).
- A root `composer.json` and `next` present: stop and ask the user which framework to audit (the PHP one or `nextjs`), whatever the `composer.json` requires. Do not audit both.
- A root `composer.json`, no `next`: read its `require`:
  - `laravel/framework`: Laravel.
  - `symfony/framework-bundle`: Symfony.
  - Neither: the framework is `php`, with the families `core`, `php-core` and `reliability`.
  - Both: stop and ask the user which one to audit.

### 3. Read the mode at HEAD, or from `--kanon-yml <file>`

The skill takes one optional argument, `--kanon-yml <file>` (for example `/kanon-codebase-audit --kanon-yml ~/overlays/kanon.yml`), for a team that keeps the overlay outside the repo. When it is given, skip `git show` and do not read `.ai/kanon.yml` from the repo at all. Resolve the path to an absolute path and pass it to `findings.mjs` in step 6 as `--kanon-yml <abs-path> --kanon-yml-from "<abs-path>"`, so the report header names the file instead of HEAD. A path that does not exist stops the run: report the path and audit nothing. Without the argument, read the overlay at HEAD as follows.

```bash
git show <head-sha>:.ai/kanon.yml > <scratch>/kanon.yml
```

Check the exit code of `git show`, not the file. On failure there is no file at HEAD, but the redirect leaves an empty scratch file: delete it, do not pass `--kanon-yml` in step 6, and the run is canon-first. A file with no `mode:` key, or an empty file, is also canon-first. If `findings.mjs` cannot parse the file it stops and names the line: report that line and stop.

**The runtime axis.** As in `kanon-pr-audit` ("The runtime axis" in its step 3): a Laravel or Symfony app gets a runtime family only when the `.ai/kanon.yml` read above has a `runtime:` key, read at HEAD. With no key, run `node <pr-skill>/scripts/runtime-signals.mjs --framework laravel|symfony --repo <repo> --head <head-sha>` (`--repo` must be the top level of the repository, or it exits 2) and add the argument it prints, if any, exactly as printed to the call in step 6 (a ready `--note '...'`, shell-quoted). It only proposes a value; no runtime family is audited without the key.

**The database axis.** A Laravel, Symfony or plain PHP project gets the rules of its database engine only when the same `.ai/kanon.yml` has a `database:` key, `mysql` or `postgresql`. The key is read like `runtime`: at HEAD, or from the `--kanon-yml` file when the user gives one. The skill of the engine, `<engine-skill>` below, is `mysql-kanon` or `postgresql-kanon`. `small_tables:` in the same file lists the tables that do not count as large. With no `database` key, also when there is no file, run `node <pr-skill>/scripts/database-signals.mjs --framework laravel|symfony|php --repo <repo> --head <head-sha>` and add the argument it prints, if any, exactly as printed to the call in step 6. It prints at most one `--note '...'`, which proposes a value or says why it proposes none. No database rule is audited without the key. An unknown value stops step 4 with exit 2: report the message and stop. On Next.js the value is checked and otherwise ignored, so run no database script there.

### 4. Plan the reads

```bash
node <skill>/scripts/hotspots.mjs plan --repo <repo> --framework laravel|symfony|php|nextjs \
  --detect <skill>/references/detect.json --routes <skill>/references/family-routes.json \
  [--kanon-yml <scratch>/kanon.yml | --kanon-yml <abs-path>] \
  [--since <YYYY-MM-DD>] [--top-percent <n>] --out <scratch>/coverage.json
```

With `--kanon-yml` and a `runtime` key in that file, the Caddyfile, `.rr.yaml`, Dockerfile, compose, `.env.example` and `.env.dist` files and the worker entry scripts `public/frankenphp-worker.php` and `public/index.php` are candidates as well. The family of the runtime is routed by the `runtime` table of `family-routes.json`, and only a candidate that such a family routes is ranked, so a server file no family reads takes no place from a PHP file. `coverage.json` carries `runtime` and `runtime_audited`. Without the key the plan is the same as before.

With `--kanon-yml` and a `database` key in that file, the families of the engine that hold an active rule are routed too, by the `detect` data of their rules and by `DATABASE_ROUTES` in `<pr-skill>/scripts/database-plan.mjs` (migrations, `.sql` files, repositories, queries, database settings). A file routed by that table is labelled "family path". A file outside the scope below, such as `sql/report.sql`, `.env.example` or `docker/my.cnf`, becomes a candidate when that table or a `detect` path of such a rule matches its path. The folders that are never in scope stay out. `coverage.json` carries `database`, `small_tables` and `database_audited`. When a database auditor is planned it also carries `added_together`: the migrations and `.sql` files that one commit added, one list per commit. A table that one of them creates is new for the others, unless the file is a schema dump, which lists the whole schema. The auditor reports nothing in a dump. The script reads the whole history of HEAD. These prove nothing, so what they added is left out: a merge, a commit before which its history held no migration or `.sql` file, and a commit that also deletes or moves such a file or any file with "migrat" in its path. A file that was moved is left out too. A file whose name starts with a dot and a file under a `test` or `tests` folder do not count as a migration, except when a commit deletes or moves them. `null` means that the history of the clone is incomplete, as in a shallow clone, or that git could not read it, which happens in a clone without the old file contents. `database_exceptions` is there only when an active database rule covers a part of an existing rule (step 5). A database rule that the project changed or switched off in `project-first` mode does not count as active there. When `<engine-skill>` is not installed or holds no active rule, the candidates and routes are the same as without the key and `database_audited` is false. This is not an error.

The script counts commits per in-scope file over the churn window (default: 12 months before the HEAD commit, or the full history when the repo is younger), takes the top 20% of files (at least 10; `--top-percent` and `--since` override) and routes each file to families. Files with the same commit count rank by their newest commit in the window, then by path. When the cut falls inside the lowest commit count and those files do not all fit, each module (a folder directly under `app/` or `src/`; on Next.js only a folder under `src/features/`) with no hotspot at a higher count first gets its best tied file; files outside a module and the places left go by the same order. The routes come from the rules' `detect` data; a family that has rules with no `detect` also routes by file patterns, and such a file is labelled "routed by family fallback, not rule detect". A rule whose `detect` can never match counts as having none. A family whose entry in `family-routes.json` is an object with `"always": true` (the 12 Symfony topic families) also routes by the `paths` and `signals` of that entry, whether or not its rules have `detect`; such a file is labelled "family path" or "family signal", and that label alone does not make a file outside the hotspots a pre-filter hit. Every `php-core` rule has `detect`, so the `php-core` auditor gets only the files that match one. The rules of `core` have none, so `core` still routes every PHP hotspot and a PHP hotspot is never skipped. Exit 2 means bad input: fix what the message names. Exit 1: stop and report the message.

Two more conditions can sit on a family's entry in `family-routes.json`, as an object with `paths` and one or both of these keys. `namespace_not_in`: the Laravel entries of `isolation` and `architecture` list `App`, `Database` and `Tests`. A `.php` file that matches no glob also goes to the family when the first segment of its `namespace` declaration is another name, compared without regard to case, such as a product folder `Shop\Billing`. The declaration is found by reading the start of the file forward, past comments and `declare(...)` statements, so a `namespace` line further down or in a string does not count. Such a file is labelled "routed by family fallback by namespace, not rule detect", without the name; a file that matches a glob keeps the label "routed by family fallback, not rule detect". `requires_package` (Laravel `filament`, `filament/filament`): the family is dropped from the plan, signals and fallback both, when the repo has a `composer.json` or `composer.lock` and none of them lists the package (`require`, `require-dev`, `packages`, `packages-dev`). Those files are read in every folder that is not never in scope (`vendor`, `node_modules`, `storage`, `public`, `var`) and are not candidates. A missing, unparsable or oddly shaped composer file keeps the family. `coverage.json` then has `skipped_families` and the Coverage section names the family and the files checked. An app that has only `filament/forms` or `filament/tables` is skipped unless the lock lists `filament/filament`.

On Laravel, Symfony and plain PHP a hotspot candidate is a `.php` file, the root `composer.json`, or a file under `config/`, `database/migrations/`, `bootstrap/`, `routes/` or `.github/workflows/`. Anything under `vendor`, `node_modules`, `storage`, `public` or `var` is never in scope. `composer.json` and the workflow files route to the families of the CI-gate rules (SYM-006 on Symfony, PHP-078 on every PHP framework) through those rules' `detect` paths.

On a Next.js app the scope is different. A hotspot candidate is a file under `src/` or `app/` with a `.ts`, `.tsx`, `.js`, `.mjs` or `.css` extension, a root config file (`*.config.*`, `tsconfig*.json`, `package.json`, `wrangler.jsonc`), or any file outside `src/` and `app/` that the `paths:` of a Next.js rule file names. `pnpm-lock.yaml` and everything under `node_modules`, `.next`, `.open-next` and `.wrangler` are never in scope. The script reads the root `package.json` at HEAD and stops with exit 2 and a message naming what it needs when `next` is not a dependency. It decides which add-ons and the Cloudflare overlay apply by the detection table of `<pr-skill>/references/fan-out.md` ("Rule files") and routes only to the core families and the ones that apply. Every route comes from the family's `paths:` globs, read as git pathspecs anchored at the repo root (git does not match `app/**` to `src/app/page.tsx`, so the script adds the `src/app/` form of every `app/` glob when the app keeps its App Router folder at `src/app/` and has no root `app/`; the folder is found from the whole tree at HEAD), so a Next.js file is labelled "routed by family fallback, not rule detect". `coverage.json` carries a `nextjs` object (the stack facts, for each add-on and the overlay whether it applied and what was found or missing, and `app_router`: the `folder` (`app`, `src/app` or `null`) and the `ignored` folder (`src/app` when both exist)) and the Coverage section prints it under "Next.js".

A file whose comments above the first code say that a tool generates it is left out of the plan, whatever the framework: nobody fixes findings in it by hand. `kanon-pr-audit/scripts/changes.mjs` holds the one definition of that marker (`isGenerated`) for both audits. A codebase audit has no earlier version to check the marker against, so `generated` in `coverage.json` and the Coverage section name every file skipped this way. The comment does not count in the places that `ALWAYS_AUDITED` in the same script lists: a file there that is in scope stays in the plan like any other, `marked_not_skipped` names it, and the Coverage section says in one line what became of it, which can be "pre-filtered" or "no read". The one exception is Symfony's `config/reference.php`, which is skipped, and named with the reason, while everything outside its docblocks is exactly what Symfony writes. Do not leave out any other file as generated.

Read `<scratch>/coverage.json`. Its `families` object maps each family to the hotspot files to deep-read. On Symfony, and on every PHP framework when `database_audited` is true, `auditors` lists who reads them: families that share an auditor stand in one entry with the files of all of them. All routed families of the database engine share one auditor. On Symfony the topic families share auditors by the `groups` entry of `family-routes.json`: one auditor takes all topic families when no more files were routed to them than `one_auditor_up_to_files` in that entry says; a codebase audit takes at least 10 hotspots, so that happens only in a small repo. A shallow clone cuts the history short (`shallow` is true): tell the user the hotspots are unreliable and suggest `git fetch --unshallow`.

### 5. Fan out

Write the contract for the framework of this audit:

```bash
node <skill>/scripts/hotspots.mjs contract --framework laravel|symfony|php|nextjs --out <scratch>/contract.txt
```

When `database_audited` in `coverage.json` is true, also write the context block of the database auditor:

```bash
node <skill>/scripts/hotspots.mjs context --coverage <scratch>/coverage.json --out <scratch>/database-context.txt
```

It holds the engine, the small tables, the rule that every other table counts as large, which tables are new, the files of `added_together`, and the overlap table of `<engine-skill>`. When `database_audited` is false or absent, skip this command and start no database auditor.

When `coverage.json` has `database_exceptions` (Laravel only), a database rule that is active covers a part of a rule of the family it names, and both auditors read the files it lists. Then also write the context block of the `persistence` auditor:

```bash
node <skill>/scripts/hotspots.mjs context --coverage <scratch>/coverage.json --family persistence --out <scratch>/persistence-context.txt
```

It says which columns the `persistence` auditor leaves to the database auditor, and in which files. Without the key, skip this command.

Spawn one auditor per family in `coverage.json` `families`, or, when `coverage.json` has `auditors`, one per entry of that list, as `<pr-skill>/references/fan-out.md` says: parallel, one message, `general-purpose` subagents, once per run, no worktrees. Each auditor prompt holds these parts, in this order: the files of its entry in `auditors`, or without `auditors` the files listed for its family, and no others; `<repo>` (the top-level path); `<head-sha>`; the contract in `<scratch>/contract.txt`, verbatim; a context block, for these auditors only: on Next.js every auditor gets the framework-context block of `references/auditor-contract-codebase.md`, and on Laravel, Symfony and plain PHP the database auditor gets `<scratch>/database-context.txt`, verbatim, on Laravel the `persistence` auditor gets `<scratch>/persistence-context.txt`, verbatim, when you wrote it, and the other auditors get none; and last the verbatim text of only its own family's reference file (`<skills>/core-kanon/references/core.md` for the family `core`, which every framework routes: its entries have no `detect`, so a PHP framework routes it to every PHP hotspot and a Next.js app to the files of `family-routes.json` `nextjs.core`; `<skills>/php-kanon/references/<family>.md` for `php-core` and `reliability`, `<skills>/laravel-kanon/references/<family>.md` for the other Laravel families, `<skills>/symfony-kanon/references/<family>.md` for the 12 `symfony-*` topic families (`symfony-di` to `symfony-testing`), `<skills>/<runtime-skill>/references/<family>.md` for a runtime family (when that skill is not installed, do not spawn the auditor of that family; tell the user that the rules of the runtime were not audited and which skill to install), `<skills>/<engine-skill>/references/<family>.md` for a database family, and for Next.js `<skills>/nextjs-kanon/references/<family>.md` for the seven core families, `<skills>/nextjs-kanon/references/add-ons/<family>.md` for an add-on and `<skills>/nextjs-kanon/references/overlays/cloudflare.md` for the overlay). An auditor with several families gets the block of "An auditor with several families" in `<pr-skill>/references/fan-out.md` and then the file of each of its families, and of no other. Do not hand an auditor the pre-filtered files or any other file. The families you audit are exactly the keys of `families`, also when several share an auditor: step 6 needs them.

#### Next.js stack facts and conditions

The stack facts are in `coverage.json` `nextjs.stack` (from the root `next.config.*` at HEAD: Cache Components is on only when `cacheComponents` is `true`, the React Compiler only when `reactCompiler` is set). The conditions work as in `kanon-pr-audit` (`<pr-skill>/references/fan-out.md`, "Stack facts and conditions"): a rule entry may carry a `Condition:` sub-bullet in its rule file. For each entry of each applicable rule file (the core files and the add-ons and overlay with `applied: true`, whether or not a hotspot was routed to them), decide from the stack facts whether the condition holds. An entry whose condition does not hold goes into the "Not applied (condition)" list as `<id> (<setting found>)`, for example `DATA-001 (cacheComponents: true)`, and the auditors are told to report nothing under it (and, when a condition names only part of an entry, which part to skip). An entry whose condition holds is audited as usual and is not listed.

If `families` is empty (no hotspot routed anywhere), spawn nothing, write an empty `<scratch>/auditor.jsonl` and pass `--families none` below.

### 6. Synthesize and report

Write all auditors' lines, clean lines included (one for each family without a finding), to `<scratch>/auditor.jsonl`, those of each auditor below one line of your own that names its families, `{"auditor": ["<family>", ...]}` (`<pr-skill>/references/fan-out.md`, "Collecting the output"), then run `kanon-pr-audit`'s script unchanged, with the audited HEAD as both ends:

```bash
node <pr-skill>/scripts/findings.mjs --framework laravel|symfony|php|nextjs \
  --references <skills>/core-kanon/references \
  [--references <skills>/php-kanon/references] \
  [--references <skills>/laravel-kanon/references | --references <skills>/symfony-kanon/references] \
  [--references <skills>/nextjs-kanon/references \
   --references <skills>/nextjs-kanon/references/add-ons \
   --references <skills>/nextjs-kanon/references/overlays] \
  [--references <skills>/<runtime-skill>/references] \
  [--references <skills>/<engine-skill>/references] \
  [--kanon-yml <scratch>/kanon.yml | --kanon-yml <abs-path> --kanon-yml-from "<abs-path>"] \
  --families <family>,<family>|none \
  --note "codebase audit: churn since <window.since>, top <top_percent>% (<hotspot_count> hotspots, <d> deep-read)" \
  [<the Next.js --note lines>] \
  [--note "<the install-behind note from step 1>"] \
  [<the --note arguments of step 3>] \
  [--note "Generated, skipped: <n> files"] \
  --base <head-sha> --head <head-sha> \
  --repo <repo> \
  --input <scratch>/auditor.jsonl \
  --out-json <scratch>/findings.json --out-report <scratch>/report.md
node <skill>/scripts/hotspots.mjs report --coverage <scratch>/coverage.json --out <scratch>/coverage.md
```

`--repo <repo>` is the audited repository; the script reads each cited file at HEAD and drops a finding whose cited line is blank or past the end of the file. This audit never passes `--worktree`, because it reads HEAD only. `core-kanon` is passed on every run, because the family `core` is required for every framework. `php-kanon` is passed on Laravel, Symfony and `php` runs. The third `--references` is `laravel-kanon` on a Laravel app or `symfony-kanon` on a Symfony app, and is left out on a `php` run. A `nextjs` run passes the three `nextjs-kanon` folders (the script reads only the top-level `.md` files of each) and no `php-kanon`. With a `database` key on a PHP framework, pass the folder of `<engine-skill>` whenever that skill is installed, also when no database auditor ran, and leave the argument out when it is not. `findings.mjs` then writes the note that the skill is not installed or holds no active rule; add none yourself. In both cases tell the user that no database rule was audited, and name the skill to install when it is missing. All of this holds for a `runtime` key too, with the folder of `<runtime-skill>` and the runtime rules. The script stops when the references lack a family of the framework, so a Next.js run needs all three folders even when an add-on was not audited.

The install-behind note of step 1, when there is one, is one more `--note` line. When `generated` in `coverage.json` is not empty, `Generated, skipped: <n> files` is another, with `<n>` its length: `findings.json` keeps the number, and a finding that an earlier audit made in such a file is gone without being fixed. The Next.js `--note` lines, one each, are the header facts of `<pr-skill>/references/fan-out.md` that apply to a whole repo. Take the first four from the Coverage section's "Next.js" block (in `<scratch>/coverage.md`), without the leading `- `; a line there can hold backticks, so pass it in single quotes. The last is the list of step 5, which that block does not have: `Add-ons: <family (what was found)>, ... | none. Overlay: Cloudflare (<what was found>) | none`; `Checked, not applied: <family (what is missing)>, ... | none`; `Stack: Cache Components <on|off>, React Compiler <on|off> (from <config file> | no next.config.* at the top level)` (the script adds the part in parentheses; `fan-out.md` has the line without it); `App Router folder: ...`; `Not applied (condition): <id (setting found)>, ... | none`. `--families` is the keys of `coverage.json` `families`, or `none` when it is empty. `<window.since>`, `<top_percent>` and `<hotspot_count>` are fields of `coverage.json`; `<d>` is its `deep_count`, the number of files whose decision is `deep`. Exit codes of `findings.mjs` are those of `kanon-pr-audit` step 5: 0 present (after a re-prompt when stderr names families that got no answer), 2 fix the input the message names (re-prompt only the one bad auditor, for JSON lines only, or the one clean line), 1 stop and report. Never hand-edit findings or auditor lines: a bad or unclear auditor line is handled by re-prompting that one auditor, as `kanon-pr-audit` step 5 says. When the message is about an `{"auditor": ...}` line, correct your own line or drop the one an auditor sent; do not re-prompt.

Present `<scratch>/report.md` followed by `<scratch>/coverage.md`. When files were skipped as generated, say in your reply how many and that the Coverage section names them, so that the user can check that a tool really writes them. Keep `findings.json` and `coverage.json`: the findings file has the same schema as a PR audit, so the two compare.

## Notes

- Read-only: report, do not edit. Apply fixes only on request, following `php-kanon` rules, plus `laravel-kanon` or `symfony-kanon` for the framework, or `nextjs-kanon` for a Next.js app, each with `core-kanon`.
- Pre-filtered files are leads, not findings. Offer a deeper read of named files on request, with the same contract.
- Detect signals that cannot match (placeholders, globs, multi-call chains, prose) are listed in the Coverage section so nobody assumes they ran.
- The `references/detect.json` file is generated from the rule catalog in codysseydev/codyssey-skills, so change a rule's `detect` there, not in the copy.
- Whole-repo audits read only the root `package.json` and `composer.json` to pick the framework. The `filament` package gate in step 4 reads every `composer.json` and `composer.lock` outside the folders that are never in scope (`vendor`, `node_modules`, `storage`, `public`, `var`). A Next.js monorepo is not searched for workspace apps.
- For a branch, PR or diff, use `kanon-pr-audit`.
