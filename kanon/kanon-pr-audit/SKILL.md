---
name: kanon-pr-audit
description: >-
  The Kanon PR audit: checks a branch, PR or diff in a Laravel, Symfony, plain PHP, Next.js,
  Node.js, NestJS, Vue or Nuxt project against the Kanon's MUST/MUST NOT/SHOULD rules, by rule ID,
  and writes the findings as JSON plus a markdown report. The mode comes from .ai/kanon.yml at the base
  ref or from --kanon-yml <file>: canon-first (the default) reports every violation as a
  finding; project-first turns a rule the project has changed or switched off into a
  suggestion. Use when the user invokes /kanon-pr-audit or asks to audit or review changes
  "against the canon", "against kanon", "the kanon audit", or runs the Kanon audit before a
  PR. Do NOT use for correctness or bug review, security audits, or profiling
  (/code-review), and do NOT use for a house-style review grounded in the project's own
  conventions (laravel-standards-review). The rulebook for WRITING code is laravel-kanon,
  symfony-kanon, php-kanon, nextjs-kanon, node-kanon, nestjs-kanon, vue-kanon or nuxt-kanon.
---

# Kanon PR audit

Audit code changes against the Kanon, the fixed doctrine in the `references/` folders of `core-kanon`, `php-kanon`, `laravel-kanon`, `symfony-kanon`, `nextjs-kanon`, `typescript-kanon`, `node-kanon`, `nestjs-kanon`, `vue-kanon` and `nuxt-kanon`, and of `mysql-kanon` or `postgresql-kanon` when the project declares its database (step 3). `core-kanon` holds the language-agnostic rules for every framework; the audit reports them under the family `core`. Those skills sit next to this one: `.claude/skills/` in a project install, `~/.claude/skills/` in a global install. Every finding cites a rule ID.

Two modes decide what a violation is. They come from `.ai/kanon.yml` in the audited repo, or from the file named by `--kanon-yml <file>`:

- **canon-first** (no file, or no `mode:` key): the Kanon is the standard. The project's CLAUDE.md, docs and sibling files are not rule sources and not excuses. A violation is a finding even when the project's overlay changes that rule.
- **project-first**: a rule the overlay marks `change` or `off` is reported as a suggestion, not a finding. Everything else is still a finding.

`.ai/kanon.yml` may also carry `ai_policy: required`. It marks a client repo for the AI policy check and does not change the audit.

Say the mode in the report header so nobody mistakes the audit for a house-style review. This is distinct from `/code-review` (bugs) and from `laravel-standards-review` (the project's own rules).

## Severity comes from the rule's keyword

- **MUST / MUST NOT** violated: high.
- **SHOULD / SHOULD NOT** deviated without a written justification: med. With a quoted justification: low. A justification counts only in a code comment at the line or in the PR description; commit messages do not count.
- **MAY**: low, advisory.

`scripts/findings.mjs` assigns severity from the reference, not from the auditor. A rule line with several bold keywords (for example "**MUST** for the file; **SHOULD** for the `Suspense` half") gives the severity of the keyword the auditor names in the optional `keyword` field of its line, when it is one of the bold keywords of that line; without the field it is the first bold keyword. Only bold keywords count. A rule with a "Duplicate of: `<ID>`" sub-bullet is a twin of that rule: the script lists the twin under Dropped only when its target is a finding on the same file and line, still a finding (not a suggestion after project-first) and of at least the twin's severity. Otherwise both stay, and a twin reported alone stays a finding.

## Workflow

### 1. Determine the review scope

A repository whose `.git` folder comes from somebody else (an unpacked archive, a copied folder) can hold settings and hooks that make plain git commands start programs. Do not audit it in place: clone it afresh and audit the committed changes there. A clone brings over none of these, for submodules neither. Run git only from the repository root, because a folder of the change can itself hold git files with settings.

Default to the current branch versus its base:

```bash
git merge-base HEAD origin/main   # try origin/main, then main, then master
git -c core.quotePath=false diff --name-only --diff-filter=d <base>...HEAD
git rev-parse HEAD
```

`<base-sha>` below is the merge-base output (or the PR's base commit), `<head-sha>` is the `git rev-parse HEAD` output. `<scratch>` is a temp directory outside the repo. `<skill>` is this skill's folder, `<skills>` is the folder it is installed in (`.claude/skills` or `~/.claude/skills`).

Only when `<skills>` is `~/.claude/skills` (a global install; a project install under `.claude/skills` skips this), check whether the install is behind. Read `~/.agents/playbooks/.install-refused`. If it does not exist, do nothing. If it does, read `<skill>/.installed-sha` ("unknown" when it is missing). If `wanted` is not null and the installed sha is known, run `git -C <source> merge-base --is-ancestor <wanted> <installed>` (`<source>` is the file's `source`); exit 0 means the install is at or after `wanted`, so do nothing. Any other outcome (exit 1, an error such as a missing checkout or an unknown sha, `wanted` null, installed "unknown") keeps the note. Keep one note for the findings script in step 5: `installed Kanon skills are at <installed>, behind <wanted>: install.mjs was refused by <n> running claim lock(s)`, with `<n>` the number of entries in the file's `locks`. Never print the lock paths: they name the user and other repos. When the command failed with an exit other than 1 (128: the sha is missing from the checkout, or the checkout is gone), say `not checked against <wanted>` in place of `behind <wanted>`. When `wanted` is null, say `the wanted sha is unknown` in place of `behind <wanted>`. When `fetched` is false and `wanted` is not null, add `; <wanted> is <ref> as of the source checkout's last fetch`. Tell the user the audit ran on an older copy.

If the user names a PR (`gh pr diff <n> --name-only`) or another base, use that. Check `git status --porcelain`: if the working tree is dirty, include uncommitted changes in scope (`git -c core.quotePath=false diff --name-only --diff-filter=d <base>` lists committed and working-tree changes together; add `git -c core.quotePath=false ls-files --others --exclude-standard` for new untracked files, which it does not list) or exclude them and pass `--note "uncommitted changes excluded"` to the script in step 5, so the report header says so. Never read a working-tree file through a symbolic link, not a link and nothing below a linked folder: its target can be outside the repository. The scope limit depends on the framework, which step 2 finds. For a PHP framework, limit to PHP source plus what the Kanon covers (`config/`, migrations, `bootstrap/`, route files, `composer.json` for stack rules) and ignore vendor, node_modules and the generated files the script below lists. For `nextjs`, the scope is the changed files outside the ignored paths (`node_modules`, `.next`, `.open-next`, `.wrangler`, `.claude/worktrees`, `next-env.d.ts`, `**/*.tsbuildinfo`, and the generated files the script below lists): a deleted file is not routed, a renamed file routes by its new path, and an untracked file is all added lines. The Next.js section of `references/fan-out.md` has the exact git calls, and says how a named PR is checked out and read. For `node`, `nestjs`, `vue` and `nuxt`, the script of step 2 takes the scope itself. If the diff is empty or touches nothing the Kanon covers, do not stop: still do steps 2, 3 and 5, with an empty input file and `--families none`. `findings.json` then exists with no findings and no families audited, and the report says nothing was in scope. Skip step 4, and pass `--runs 1 --runs-why 'nothing was in scope, so no auditor ran'` to `findings.mjs` in step 5: with nothing in scope there is one run, with a reason that says so.

**Generated files.** For every framework but `node`, `nestjs`, `vue` and `nuxt`, whose script does this itself, ask the script which changed files to leave out, from the repo root:

```bash
node <skill>/scripts/changes.mjs --repo "$PWD" --base <base-sha> --head <head-sha> > <scratch>/generated.txt
```

Then read `<scratch>/generated.txt` to its end, in parts if it is long: a change with hundreds of generated files prints more than a tool may show at once. With uncommitted changes in scope pass `--worktree` in place of `--head <head-sha>`. A file counts as generated only when it had its marker where the diff starts; a new, renamed or newly marked file is treated like any other, and so is a file in one of the places that `ALWAYS_AUDITED` in the script lists: step 4 decides whether an auditor gets it. The exception is Symfony's `config/reference.php` while its code is exactly what Symfony writes. Leave out the files on the `Generated, skipped:` line and no others, never because of what a file says about itself: otherwise a change could take its own file out of the audit. Pass the printed `--note` arguments to `findings.mjs` in step 5 as they are. When the script prints that there is no generated file, add no note. In a partial clone it can exit 2 and print a `git diff --stat` command: run that once, then the script again. When it fails in any other way, or prints nothing, leave no file out as generated, pass `--note 'Generated files not checked, so all were audited'`, and tell the user the message.

### 2. Find the framework

Read the root `composer.json` and the root `package.json`, at `<head-sha>` (`git show <head-sha>:composer.json`, `git show <head-sha>:package.json`; the working-tree files when uncommitted changes are in scope). `next` as a key of `dependencies`, `devDependencies` or `optionalDependencies` in `package.json` means Next.js; `peerDependencies` alone does not count.

A repository holds Go when a `go.mod` exists at the root or in a folder above a changed file, not counting a `go.mod` in a folder named `tools`. A changed file here is any file of the diff of step 1, before the limit to a framework. List the `go.mod` files from the repo root:

```bash
git -c core.quotePath=false ls-tree -r --name-only <head-sha> | grep -E '(^|/)go\.mod$'
# with uncommitted changes in scope:
git -c core.quotePath=false ls-files --cached --others --exclude-standard | grep -E '(^|/)go\.mod$'
```

A `go.mod` in a folder named `tools` only pins command-line tools. A `go.work` file means several Go modules, and each changed file still follows the nearest `go.mod` above it. When the repository holds Go, read the bullets below that name Go first: each says which other bullets still apply.

- No root `composer.json` and no `next`: run the Node plan below, and the NestJS, Vue and Nuxt plans. When they print `Node run: none`, `NestJS run: none`, `Vue run: none` and `Nuxt run: none`, stop and audit nothing: when a `Not audited:` or `Not covered:` line names packages or files, say what they are and why nobody audits them; otherwise say it is not a Composer-based PHP repo, a Next.js app or a repo with a Node, TypeScript, NestJS, Vue or Nuxt package. Otherwise every plan that printed `yes` is a run: the framework is `node`, `nestjs`, `vue` or `nuxt`.
- No root `composer.json`, no `next`, and the repository holds Go: run the same four plans as in the bullet above. When all four print `none`, stop, audit nothing and say "Go is not audited yet" in place of the sentence "it is not a Composer-based PHP repo, ...". Still say what a `Not audited:` or `Not covered:` line names. When a plan printed `yes`, that run goes on, with the Go note of step 5.
- No root `composer.json`, `next` and `@nestjs/core` both present in the root `package.json`: stop and ask the user whether to audit it as a Next.js app. The plan script takes no package that lists both as a NestJS package.
- No root `composer.json`, `next` present: run the Node plan below too, and the NestJS, Vue and Nuxt plans, because a monorepo can hold a Next.js app at the root and other packages below it, a NestJS or Vue app among them. The framework is `nextjs`, with the family `core` and the 18 families of `nextjs-kanon` (seven core rule files, ten add-ons and the Cloudflare overlay; the add-ons and the overlay apply only when detected, see `references/fan-out.md`).
- A root `composer.json` and `next` present: stop and ask the user which framework to audit (the PHP one or `nextjs`), whatever the `composer.json` requires. Do not audit both.
- A root `composer.json` and a root `go.mod`, no `next`: stop and ask the user which one to audit, the PHP framework or Go, which is not audited yet. Do not audit both. For PHP, go on with the bullet below and the Go note of step 5. For Go, stop.
- A root `composer.json`, no `next`: run the Vue and Nuxt plans too (they print `none` unless the root `package.json` lists `vue` or `nuxt` and the change touches the front end), then read its `require`:
  - `laravel/framework`: the Laravel families (every family except the `symfony-*` ones), with `core`.
  - `symfony/framework-bundle`: the Symfony families (the 12 topic families `symfony-di`, `symfony-messenger`, `symfony-controllers`, `symfony-http-api`, `symfony-authorization`, `symfony-domain`, `symfony-persistence`, `symfony-integrations`, `symfony-console`, `symfony-performance`, `symfony-isolation` and `symfony-testing`, then `php-core` and `reliability`), with `core`.
  - Neither: the framework is `php`, with the families `core`, `php-core` and `reliability`.
  - Both `laravel/framework` and `symfony/framework-bundle`: stop and ask the user which one to audit.
- `next` or a PHP framework, and the repository holds Go (for example in `services/api/go.mod`): the bullets above decide what to audit and what to ask, and the run goes on as they say, with the Go note of step 5.

A root `composer.json` never gives a Node audit or a NestJS audit, also not for a NestJS package below the root: the `package.json` beside it builds the frontend assets of the PHP app. It can give a Vue or Nuxt run, see below.

**The Node plan.** One script finds the packages, routes the changed files and writes the auditors' prompts. Run it from the repo root (`references/fan-out.md`, "Node", says what it decides and why):

```bash
node <skill>/scripts/node-packages.mjs --repo "$PWD" --base <base-sha> --head <head-sha> --out <scratch>/node
```

With uncommitted changes in scope pass `--worktree` in place of `--head <head-sha>`. When a PR is audited, write its description to a file and pass `--pr-body <file>`. When the user gave `--kanon-yml` (step 3), pass it here too, as an absolute path: the plan reads the `database` key from it, and otherwise from `.ai/kanon.yml` at the base. Exit 2 means bad input: fix what the message names. When it names a line of `.ai/kanon.yml`, stop and report it instead, also beside a Next.js app. Exit 1: stop and report the message. (Not beside a Next.js app: see below.)

- `Node run: none`: there is no Node audit.
- `Node run: yes`: the framework is `node`, with the family `core`, the four families of `typescript-kanon` and, for a package that is a Node backend, the eight of `node-kanon`. With a `database` key (step 3) the run can hold the database auditor alone: no package at the head is Node or TypeScript, but one was before the change, and the plan has a file for that auditor. The printed `--families` then names only database families.
- Beside a Next.js app at the root the Node plan never stops the audit, except for a bad line in `.ai/kanon.yml`. A project that installed only the Next.js skills has no `typescript-kanon` and `node-kanon`: the plan then prints `Node run: none` and names the packages it left out. When its last line holds `--note` arguments for the Next.js run, pass them to the `findings.mjs` call of the Next.js run in step 5. When the script exits 1 or 2 for any other reason, do not fix anything: go on with the Next.js audit, pass `--note 'Packages below the root not audited: the Node plan failed'`, and tell the user the message in your reply. Do not put the message in the report: it can name a path on this machine.
- The `Packages:` line says for each package whether it was taken as a Node backend or as TypeScript only, and why. When the user says that a package marked TypeScript only is a backend, run the script again with `--node '<package folder>'`.
- The `Not audited:` line names the packages this audit does not cover: a NestJS package (the NestJS plan audits it), a Vue or Nuxt app (the Vue and Nuxt plans audit it), and a Next.js app that is not at the repo root. Tell the user. When the plan starts a database auditor (step 3), it still gets the migrations and `.sql` files of these packages, and the line does not count them. When it names a package that lists both `next` and `@nestjs/core`, ask the user what it is.

**The NestJS plan.** The same script plans the NestJS run (`references/fan-out.md`, "NestJS"). Run it from the repo root, with the same options as the Node plan, except `--node`, and with `--out <scratch>/nestjs`:

```bash
node <skill>/scripts/node-packages.mjs --repo "$PWD" --base <base-sha> --head <head-sha> --framework nestjs --out <scratch>/nestjs
```

- `NestJS run: yes`: a NestJS package, at the root or below it, has a changed file. That is a package that lists `@nestjs/core` in `dependencies`, `devDependencies` or `optionalDependencies` and is no Next.js, Vue or Nuxt app. One that also lists `vue` or `nuxt` there is taken as a Vue or Nuxt app (Vue 2 and Nuxt 3 or older are not audited), unless it names `vue` or `nuxt` in `peerDependencies`. One that also lists `next` is in no run: ask the user, as said above. The NestJS run is a run of its own with the framework `nestjs`: `core`, the four families of `typescript-kanon`, the eight of `node-kanon` and the six of `nestjs-kanon`. The arguments to copy are the first thing the plan prints after the run line. The root of a workspace with a NestJS package and no Node backend below it belongs to this run too; any other package without `@nestjs/core` does not. With a `database` key the run can hold the database auditor alone: then `--families` names only database families.
- `NestJS run: none`: there is no NestJS audit. Pass its `Not covered` notes on as the Vue and Nuxt plans say below. One of them says so when `nestjs-kanon`, `node-kanon` or `typescript-kanon` is not installed: the NestJS packages are then not audited.
- Exit 2 or 1: when the message names a line of `.ai/kanon.yml`, stop and report it. For any other reason, do not fix anything: go on with the other runs, pass `--note 'Not covered: the NestJS plan failed, so no NestJS package was audited'` to the `findings.mjs` call of one run that exists, chosen in the order given below for the notes of a Vue or Nuxt plan, and tell the user the message in your reply. Do not put the message in the report: it can name a path on this machine. When no other run exists, stop and tell the user the message.

**The Vue and Nuxt plans.** The same script plans a Vue or a Nuxt run (`references/fan-out.md`, "Vue and Nuxt"). Run it once per framework from the repo root, with the same options as the Node plan and `--out <scratch>/vue` or `--out <scratch>/nuxt`:

```bash
node <skill>/scripts/node-packages.mjs --repo "$PWD" --base <base-sha> --head <head-sha> --framework vue --out <scratch>/vue
node <skill>/scripts/node-packages.mjs --repo "$PWD" --base <base-sha> --head <head-sha> --framework nuxt --out <scratch>/nuxt
```

- `Vue run: yes` (or `Nuxt run: yes`): a Vue (or Nuxt) app at the root or in any nested package has a changed file. It is a run of its own with the framework `vue` (or `nuxt`): `core` and the four `typescript-kanon` families, plus each family of `vue-kanon` (and `nuxt-kanon`) that holds rules. The root of a workspace of Vue apps is audited with the shared layers, as the Node run does for a backend's root. A `package.json` that lists `nuxt` is a Nuxt app, one that lists `vue` only is a Vue app. A package that names `vue` or `nuxt` in `peerDependencies` is a library or a module, whatever else it lists, and the Node plan takes it as TypeScript only. A package whose newest allowed `vue` is below 3 or `nuxt` below 4 (`^2 || ^3` is new, `>=2` is new, `<3` is old; `catalog:` counts as new) is not audited.
- No family of `vue-kanon` or `nuxt-kanon` holds an active rule yet, so the Vue and Nuxt runs audit the shared layers only. The line to copy (`--families ... --note ...`) is the first thing the plan prints after the run line. While any family has no active rule the plan writes one short `Not covered: the Vue rules of <n> of <m> families` note, and names the first ten `.vue` files, which no active rule but those of `core` covers. It also names the other changed files that only a family without an active rule matches (`No active rule covers <n> changed files: ...`, ten names at most, and the total). The `typescript-kanon` rules name `.ts` and `.tsx` files, so they never read the script of a `.vue` file. `findings.mjs` puts every note that starts with `Not covered` into the verdict line, so a change that `core` finds nothing in is never reported as clean without it. The files of each family are in `plan.json`.
- A second `Not covered` note names every changed file that no Vue or Nuxt run reads, with no filter on the file type (a Node, Next.js or PHP run reads only those its rule families cover; the note says so and claims nothing more) (ten names at most, and the total): a Next.js app that is not at the root, Vue 2, Nuxt 3, a package with no TypeScript file, a Node, TypeScript or NestJS package beside a root `composer.json` (the Node and NestJS runs do not run there), and files outside every package. Only one plan prints it: the Vue plan when the repo has a Vue or Vue 2 package, otherwise the Nuxt plan when it has a Nuxt or Nuxt 3 package.
- A Vue, Nuxt or NestJS plan that has no run (`none`) prints `Argument for findings.mjs in another run:` with its `Not covered` notes, whether or not it is the plan that names the files. Pass each distinct `--note` once to the `findings.mjs` call of one run that exists, chosen in this order: the PHP run (root `composer.json`), else the Next.js run (`next` at the root), else the first of the Vue, Nuxt, NestJS and Node runs that printed `yes`. When no run exists, stop as above and tell the user what the notes name. The Node plan hands nothing on, except beside a Next.js app at the root: the Vue or Nuxt plan names every file that no Vue or Nuxt run reads. Beside a root `composer.json`, `*.php` files and `composer.json` are left to the PHP run in any folder and are never named as unread.
- The Node run names the `.vue` files of a library or module as not covered the same way.
- A root with a `composer.json` and a Vue `package.json` (Inertia) is the PHP run as above and a Vue run besides, each with its own findings file. The PHP run keeps every file it audits today; the plan changes nothing for it. The Vue run reads every changed file of the package that one of its families routes, `package.json`, `vite.config.*`, `resources/js`, a Nuxt `server/` folder and CI files included. Files that none of its families routes, `*.php` among them, are named as left to the PHP run, up to ten names. The framework comes from the files at `<head-sha>`, also when the change adds the `composer.json`. When the Vue or Nuxt plan prints `none` and then `Argument for findings.mjs in another run:`, pass those `--note` arguments to the `findings.mjs` call of the PHP run (or another run, see above): they name packages and files that no Vue or Nuxt run reads, packages that are not audited, unreadable `package.json` files, symbolic links and submodules, and `findings.mjs` puts them into the verdict line. A root with `composer.json` and `next` keeps the stop above.
- Exit 2 or 1: tell the user the message and go on with the other runs.

**Next.js and Node in one repo** are two runs with a findings file each, because a findings file holds one framework: do steps 4 and 5 once per framework, with the outputs in `<scratch>/nextjs/` and `<scratch>/node/`, and present both reports. Every NestJS, Vue or Nuxt run, and the PHP run of an Inertia repo, is one more run in its own folder (`<scratch>/nestjs/`, `<scratch>/vue/`, `<scratch>/nuxt/`, `<scratch>/php/`) with its own report. Beside a Next.js app, a Node plan with `--families none` is not a run of its own. Any other plan that printed `yes` and `--families none` is one: skip step 4 for it and write its report as step 1 says for nothing in scope.

### 3. Read the mode at the base, or from `--kanon-yml <file>`

The skill takes three optional arguments: `--trial <families>` (see "A trial of candidate rules" below), `--runs 1|2` (the number of full audit runs, see step 4: it overrides the list in both directions) and `--kanon-yml <file>` (for example `/kanon-pr-audit --kanon-yml ~/overlays/kanon.yml`), for a team that keeps the overlay outside the repo. When `--kanon-yml` is given, skip `git show` and do not read `.ai/kanon.yml` from the repo at all. Resolve the path to an absolute path and pass it to the script as `--kanon-yml <abs-path> --kanon-yml-from "<abs-path>"`, so the report header names the file instead of the base ref. A path that does not exist stops the run: report the path and audit nothing. The base-ref safety holds, because a PR cannot change a file outside the repo. Without the argument, read the overlay at the base as follows.

Read the overlay at the base ref from step 1, never from the working tree, so a PR cannot change the mode or the overlay it is audited under:

```bash
git show <base>:.ai/kanon.yml > <scratch>/kanon.yml
```

Check the exit code of `git show`, not the file: the shell redirect creates an empty file even when the command fails. On failure there is no file at the base: delete the scratch file and do not pass `--kanon-yml` below, and the run is canon-first. A file with no `mode:` key, or an empty file, is also canon-first. If the script cannot parse the file it stops and names the line: report that line and stop. A `--kanon-yml` path that does not exist is an error, so never pass the flag for a file you did not save. A PR that introduces `.ai/kanon.yml` is audited canon-first, because the base has no file.

**The runtime axis.** A Laravel or Symfony app may run its PHP in worker mode (Octane, FrankenPHP) and then has runtime families next to the framework's. They are audited only when the same `.ai/kanon.yml` that gives the mode has a `runtime:` key (its values are the `runtime` enum of `standards-discovery/references/kanon-yml.schema.json`: `octane-swoole`, `octane-roadrunner`, `octane-frankenphp`, `symfony-frankenphp-worker`, `laravel-frankenphp-classic`, `symfony-frankenphp-classic`). The key is read at the base ref like the mode, so a PR that adds it is audited without runtime families. A repo's files never switch a family on.

- No key: audit as before, and run `node <skill>/scripts/runtime-signals.mjs --framework laravel|symfony --repo "$PWD" --head <head-sha>` (`--repo` is the top level of the repository, or the script exits 2; `--worktree` in place of `--head` with uncommitted changes in scope). When it prints a line, add that line to the `findings.mjs` call in step 5 exactly as printed: it is a ready `--note '...'` argument, shell-quoted, so write no text of your own into the shell. It proposes a value for the key and says when the repo cannot tell (`references/runtime-signals.md` lists the signals). Never audit a runtime family because of it.
- Key set: the family of the runtime, named like it, joins the framework's families. The scope of step 1 also takes the changed `Caddyfile*`, `.rr.yaml`, `Dockerfile*`, compose files, `.env.example` and `.env.dist` files, `public/frankenphp-worker.php` and `public/index.php`. Pass the references folder of the runtime's skill to `findings.mjs` (`RUNTIMES` in the script names it: for example `laravel-octane-swoole-kanon` for `octane-swoole`), and name the family in `--families` when you spawned its auditor. When the runtime's skill is not installed, spawn no auditor for the family, leave it out of `--families` and pass no folder: the script adds a note that the runtime was declared and not audited. When the skill is installed but its reference file holds no active rule, spawn no auditor and leave the family out of `--families` too, but pass the folder: the script adds a note that says so. The script reads the key itself from `--kanon-yml`, prints the runtime in the report header and stops when the folder is missing, the runtime belongs to the other framework, or the value is unknown. The auditor rows of these families are in `references/fan-out.md` once their skills hold an active rule.

**The database axis.** The same `.ai/kanon.yml` may have `database: mysql` or `database: postgresql`. The key adds the rules of `mysql-kanon` or `postgresql-kanon` to a `laravel`, `symfony`, `php`, `node` or `nestjs` run. A person sets it, and a repo's files never switch it on. It is read like the mode, at the base ref or from `--kanon-yml`, so a PR that adds it is audited without database rules. An unknown value stops the audit with a message that names the allowed values: report it. In a `nextjs`, `vue` or `nuxt` run `findings.mjs` checks the value and nothing else happens: no auditor and no proposal.

- No key: run `node <skill>/scripts/database-signals.mjs --framework laravel|symfony|php|node|nestjs --repo "$PWD" --head <head-sha>` (`--worktree` in place of `--head` with uncommitted changes in scope), for `node` only after `Node run: yes`, for `nestjs` only after `NestJS run: yes` and without a Node run. It prints one `--note '...'` argument or nothing. Add it to the `findings.mjs` call of that run in step 5 exactly as printed. It only proposes a value (`references/database-signals.md` lists the signals): never start a database auditor because of it.
- Key set, `laravel`, `symfony` or `php`: run the database plan from the repo root:

  ```bash
  node <skill>/scripts/database-plan.mjs --framework laravel|symfony|php --repo "$PWD" --base <base-sha> --head <head-sha> \
    --out <scratch>/database [--kanon-yml <abs-path>] [--pr-body <file>]
  ```

  `--worktree` and `--pr-body` are as for the Node plan. Pass `--kanon-yml` only when the user gave one. The `Database auditor` line names a prompt file, or says why there is none. The script takes its scope itself, with files that step 1 leaves out, such as `*.sql` and `*.cnf`: when it names a prompt file, do step 4 for it even if nothing else is in scope. Without a prompt file start no database auditor. In both cases keep the arguments it prints for step 5: without its `--references`, the report says that an installed skill is missing. `findings.mjs` writes the note about a skill that is not installed or holds no active rule: write none yourself. Exit 2 and exit 1 are as for the Node plan.
- Key set, `node` or `nestjs`: the plan of step 2 did all this. Its `Database auditor` line names the prompt file, `<scratch>/node/prompts/database.md` or `<scratch>/nestjs/prompts/database.md`, or says why there is none, and its line of arguments holds the families and references.

At most one run of a repo has the database auditor: the PHP run with a root `composer.json`; else the Node run when the repo has a Node or TypeScript package; else the NestJS run. In a repo with such a package and a NestJS package, the auditor of the Node run also reads the migrations and `.sql` files of the NestJS package, but not its entities, repositories, queries or database settings: no auditor checks those against the database rules yet. Once the engine has an active rule, the NestJS plan says so in a note, which starts with `Not covered` when the change touches one of them. A Laravel app with a Node package below it is a PHP run only.

### 4. Fan out

Decide the number of runs first: run `runs.mjs` once for the whole change, before any auditor is spawned. A run is one full fan-out: every auditor of the framework spawned once; it is not a "framework run" (the nextjs, node, nestjs, vue, nuxt or PHP run that step 2 finds). One answer holds for every framework run of the repository. The audit runs twice when the change touches sign-in, access or money (`references/two-run-triggers.json` holds the list) and once otherwise.

```bash
node <skill>/scripts/runs.mjs --repo "$PWD" --base <base-sha> --head <head-sha> [--runs 1|2]
```

With uncommitted changes in scope pass `--worktree` in place of `--head <head-sha>`, and pass the user's `--runs` when there is one. It prints `Runs: <n>`, `Why: <text>` and `Arguments for findings.mjs:`, a line to paste into step 5 as it is. When it exits 1, or 2 for a reason other than a partial clone (run the `git diff --stat` it names once, then the script again), a number that the user gave with `--runs` stands: without a `--runs` of the user, do one run with `--runs 1 --runs-why 'the check of the number of runs failed, so the audit ran once'` in its place; with one, do that number of runs with `--runs <n> --runs-why 'the argument --runs <n> set the number of runs; the check of the list failed'`. In both cases tell the user the message.

The second run has the same plan, the same commits, the same contract and the same prompts as the first. The prompt files in `<scratch>/prompts/` are needed only when there are two runs. With two runs, build each prompt once: for a stack without a plan script (Laravel, Symfony, plain PHP, Next.js) write it to `<scratch>/prompts/<auditor>.md` before anyone is spawned; both runs get the same file with the same short call text (`references/fan-out.md`, "Spawn"). Spawn both runs in one message, or the second directly after the first without reading an answer. Never tell an auditor that there is another run or what it found, also in a re-prompt. Trial auditors are spawned once.

Spawn one auditor per applicable family, as `references/fan-out.md` says, with the contract in `references/auditor-contract.md`. For `symfony`, the topic families share auditors: the Symfony section of `references/fan-out.md` says which, and "An auditor with several families" what such an auditor gets on top. For `nextjs`, the Next.js section of `references/fan-out.md` also says how to find the applicable rule files, find the App Router folder (`app/` or `src/app/`) and route the changed files with `scripts/app-router.mjs`, compute the stack facts and the "Not applied (condition)" ids, and what framework context every auditor gets. For `node`, `nestjs`, `vue` and `nuxt`, spawn one auditor for each prompt file the plan of that framework wrote. When `database-plan.mjs` named a prompt file, spawn one more auditor with the verbatim text of that file, and add the entries the script printed to `families` in the `plan.json` below. When it printed a line `Context block for the auditor of persistence, ...` (Laravel only), put the verbatim text of the file it names into the prompt of the `persistence` auditor, after the contract and before the rule file: that auditor then leaves to the database auditor what both would report. Auditors return JSON lines only and never apply the mode. Note which families you spawned auditors for and, for every framework but `node`, `nestjs`, `vue` and `nuxt`, write the files each family's auditor got to `<scratch>/plan.json` as `{"families": {"<family>": ["<file>", ...]}}`: step 5 needs both.

### 5. Synthesize

With two runs there is an auditor file and a `shown-lines.mjs` call for each run: run 1 keeps `<scratch>/shown.json` and `<scratch>/auditor.jsonl`, run 2 uses `<scratch>/shown-2.json` and `<scratch>/auditor-2.jsonl`.

First count the added lines that each auditor was never shown, from the transcripts of their sessions:

```bash
node <skill>/scripts/shown-lines.mjs --repo "$PWD" --base <base-sha> --head <head-sha> --plan <scratch>/plan.json \
  --transcript <family>=<file> [--transcript <family>=<file>]... --out <scratch>/shown.json
```

For `node`, `nestjs`, `vue` and `nuxt` the plan is `<scratch>/<framework>/plan.json`. With uncommitted changes in scope pass `--worktree` in place of `--head <head-sha>`. In Claude Code the transcript of a subagent is `agent-<agent id>.jsonl` in the `subagents` folder of this session, under `~/.claude/projects/`; the result of the Agent call names the id. Pass only the transcripts of the auditors of this run (of run 1 for the first call, of run 2 for the second), and do not open them: the script prints counts and file names. An auditor with several families has one transcript: pass it once for each of its families. Leave out an auditor whose transcript you cannot find. When the script stops because of a transcript, leave out the transcript that the message names and run it again, until it names none: the report lists those auditors as not counted. When you find no transcript, or the script fails for another reason, leave `--shown-lines` out below: the report then says that nothing was counted. Do not send an auditor back to read more; the numbers are for the reader of the report.

Write all auditors' JSON lines to `<scratch>/auditor.jsonl`, those of each auditor below one line of your own that names its families, `{"auditor": ["<family>", ...]}` (`references/fan-out.md`, "Collecting the output"; a clean auditor sends its one clean line, an auditor with several families one for each family without a finding; the file is empty only when no auditor was spawned, `--families none`, or when nothing at all came from a run, see below), then run:

```bash
node <skill>/scripts/findings.mjs --framework laravel|symfony|php|nextjs|node|nestjs|vue|nuxt \
  --references <skills>/core-kanon/references \
  [--references <skills>/php-kanon/references] \
  [--references <skills>/laravel-kanon/references | --references <skills>/symfony-kanon/references] \
  [--references <skills>/nextjs-kanon/references \
   --references <skills>/nextjs-kanon/references/add-ons \
   --references <skills>/nextjs-kanon/references/overlays] \
  [--references <skills>/typescript-kanon/references --references <skills>/node-kanon/references [--references <skills>/nestjs-kanon/references]] \
  [--references <skills>/typescript-kanon/references --references <skills>/vue-kanon/references [--references <skills>/nuxt-kanon/references]] \
  [--references <skills>/<runtime-skill>/references] \
  [<arguments that database-plan.mjs printed>] \
  [--kanon-yml <scratch>/kanon.yml | --kanon-yml <abs-path> --kanon-yml-from "<abs-path>"] \
  --families <family>,<family>|none \
  [--note "<text>"] \
  [--shown-lines <scratch>/shown.json] \
  [--shown-lines <scratch>/shown-2.json|none] \
  <arguments that runs.mjs printed> \
  [--cost <tokens|unknown>,<seconds|unknown>] [--cost <tokens|unknown>,<seconds|unknown>] \
  --base <base-sha> --head <head-sha> \
  --repo <repo-root> [--worktree] \
  --input <scratch>/auditor.jsonl [--input <scratch>/auditor-2.jsonl] \
  --out-json <scratch>/findings.json --out-report <scratch>/report.md
```

`--families` lists the families you spawned auditors for, or `none` when nothing was in scope; each must belong to the framework. Pass `core-kanon` always. On a PHP framework pass `php-kanon` too, plus `laravel-kanon` on a Laravel app or `symfony-kanon` on a Symfony app; a `php` run passes `core-kanon` and `php-kanon`. A `nextjs` run passes `core-kanon` and the three `nextjs-kanon` folders (the last lines in the brackets above) and no `php-kanon`; the script requires every family of the framework to be loaded, so a folder left out stops the run, and `--families` lists only the rule files you spawned auditors for. A `node` run passes `core-kanon`, `typescript-kanon` and `node-kanon`, a `nestjs` run those and `nestjs-kanon`, a `vue` run `core-kanon`, `typescript-kanon` and `vue-kanon`, a `nuxt` run the `vue` folders and `nuxt-kanon`; each takes `--families`, every `--note` and, for a `database` key, the `--references` from the line of arguments its plan printed. On a PHP framework add the families that `database-plan.mjs` printed to `--families`, in place of `none` when no other auditor ran. The Next.js header facts (the App Router folder, add-ons and overlay, checked and not applied, stack facts, "Not applied (condition)" ids, unreviewed files, applicable but not audited files) go through `--note`, one line each, as `references/fan-out.md` says. The script stops when the references lack a family of the framework. The script drops a finding whose ID is in no reference or whose family is outside the framework, or whose cited line is blank or past the end of the file (it reads the cited file at `<head-sha>` in `--repo`), writes `findings.json` (validated against `references/findings.schema.json`) and the markdown report. Pass `--worktree` exactly when step 1 put uncommitted changes in scope: the script then reads each cited file from the working tree under `--repo`, because the auditors' line numbers refer to it. If step 1 left an install-behind note, pass it as one more `--note`. The Go note: when step 2 found Go and the change has a `*.go`, `go.mod`, `go.sum` or `go.work` file, pass `--note 'Not covered: Go is not audited yet, so the changed Go files are not reviewed'` once, to the `findings.mjs` call of one framework run, in the order step 2 gives for the notes of a Vue or Nuxt plan (the PHP run, else the Next.js run, else the first of the Vue, Nuxt, NestJS and Node runs). Present the report and keep `findings.json`. The report header names the mode, where it came from, the framework, the families audited and any notes. Suggestions never count as findings. If an auditor cited a real rule the finding stays; if you doubt one, add "(verify)" and one line on the doubt in the report text only; `findings.json` stays as the script wrote it.

With two runs give `--input` twice, run 1 first, and `--shown-lines` and `--cost` once for each `--input` or not at all (`none` stands for a run whose numbers you do not have). `--cost <tokens|unknown>,<seconds|unknown>` is the cost of a run: the sum of the tokens that the Agent calls of its auditors showed in their results, and the seconds from its first spawn to its last answer, each `unknown` when no result showed it, never a guess. `findings.mjs` merges the findings: one of run 2 that matches one of run 1 (same rule and file, at most 3 lines apart) is the same finding, and the report says which findings both runs reported and which only one did. It exits 2 when the number of `--input` files differs from `--runs`, so a run that was skipped is noticed. When one of the two runs cannot finish, for example at a usage limit, keep the arguments that `runs.mjs` printed and still give both `--input` files. Each file holds the lines that came, with the `{"auditor": ...}` line of every auditor of that run, also of one that sent nothing. A file is empty only when nothing came at all. The verdict line then says that the audit is incomplete and which run gave no answer. Tell the user.

Exit codes:

- 0: present the report and keep `findings.json`. When stderr names families that got no answer (with two runs it names the run too), first re-prompt the auditor of each for its lines, once, and run the script again; for what is still missing the report has a note and says so in its verdict.
- 2: fix the input the message names and run again. For a bad auditor line, re-prompt that one auditor for JSON lines only, or the one clean line. A clean line and a finding of the same family from one auditor are also exit 2; without `{"auditor": ...}` lines the script takes all lines as one auditor's. When the message is about an `{"auditor": ...}` line, correct your own line or drop the one an auditor sent; do not re-prompt. Never hand-edit findings.
- 1: stop and report the message (a schema failure or an unexpected error).

A run is one full fan-out: with two runs, every auditor is spawned once in each, and the two runs are spawned before either answer is read. Re-prompting a single auditor is allowed when the script refused its output or named a family it did not answer for; spawning the others again is not.

If asked to post the report on a PR, use `gh pr comment <n> --body-file <scratch>/report.md` (requires the GitHub CLI, authenticated).

## A trial of candidate rules

`/kanon-pr-audit --trial <family>,<family>` (for example `--trial vue-access,vue-ui`) also tries the `candidate` rules of the named catalog families on the change. Use it only when the user asks for a trial: without it no candidate rule is read, and every plan, report and verdict is as described above. A trial makes no rule active, and nothing it reports counts in the verdict or the severity totals.

1. Write the rule files. The candidates are in the rule catalog only, which an installed copy of this skill does not have, so run the script from a checkout of codysseydev/codyssey-skills, at the commit the skills were installed from. Write one folder per run, with the families of that run only: the plan of a Vue run refuses a PHP family. The script stops on a family that is unknown or has no candidate rule, and names those that have some: tell the user and run no trial.

   ```bash
   node <checkout>/kanon/kanon-pr-audit/scripts/trial.mjs --families <family>,<family> --out <scratch>/trial-rules
   ```

2. Get the prompts. For a Vue or Nuxt run add `--trial-references <scratch>/trial-rules` to the plan command of step 2: it writes one prompt for each family that a changed file reaches, in `<out>/trial-prompts/`, and prints the `--trial` and `--trial-references` arguments. For a PHP or Next.js run build each prompt as in step 4, with the file from `trial-rules` as the rule file and the changed files that the row of the family in `references/fan-out.md` names. `domain-correctness` and `php-security` have no row there: their auditors get every changed PHP file, as the `php-core` auditor does. A script writes the prompt of the database families: see below. In a Node or NestJS run only these can be on trial, because the other rules of such a project are not in the catalog.
3. Spawn one auditor per trial prompt, besides the auditors of the run. Write their lines to a file of their own, `<scratch>/trial.jsonl`, in the form step 5 describes. Never put them into `auditor.jsonl`. `shown-lines.mjs` does not count these auditors.
4. Add `--trial <families you spawned> --trial-references <scratch>/trial-rules --trial-input <scratch>/trial.jsonl` to the `findings.mjs` call. The findings go to `trial` in `findings.json`, each with the kind `trial` and no severity, and to the section "Trial of candidate rules (does not count)" of the report. When a trial answer cannot be used, the audit is written as without a trial, and the section and stderr name the line: re-prompt that one trial auditor, once, and run the script again.

**The database families.** The rules for a database engine can be on trial in a `laravel`, `symfony`, `php`, `node` or `nestjs` run. The project must name its engine, with the `database` key in `.ai/kanon.yml` at the base or in the file of `--kanon-yml`. One auditor takes the shared family and the family of the engine together, as the active database auditor does.

- In point 1 name both families: `--families sql-migrations,mysql-migrations` for MySQL, `--families sql-migrations,postgresql-migrations` for PostgreSQL. With other families on trial in the same run, name them all in the one call.
- In point 2 run this from the repo root, with an `--out` folder of its own:

  ```bash
  node <skill>/scripts/database-plan.mjs --framework laravel|symfony|php|node|nestjs --repo "$PWD" --base <base-sha> --head <head-sha> \
    --out <scratch>/database-trial --trial-references <scratch>/trial-rules [--kanon-yml <abs-path>] [--pr-body <file>]
  ```

  Of `node` and `nestjs` pass the run that has the database auditor (step 3): for the other one there is no prompt. It writes `<scratch>/database-trial/trial-prompts/database.md` and prints the `--trial` and `--trial-references` arguments, or says why there is no prompt. It plans nothing else: the active database auditor still comes from step 3. It passes over families that belong to no database. It stops with exit 2 when the folder holds no database family or one of the other engine, when the project names no engine, or when the skill of the engine is not installed: tell the user.
- In point 3 spawn one auditor with the verbatim text of that file. Above its lines in `trial.jsonl` write one line that names the families the script printed after `--trial`, for example `{"auditor": ["sql-migrations", "mysql-migrations"]}`. When only one family is on trial, name that one alone.
- In point 4 pass one `--trial` list: join the families that the script printed with the other families on trial.

When you present the report, name the trial findings apart and say that they are for judging the rules, not the change.

## Notes

- Read-only by default: report, do not edit. Apply fixes only on request; when fixing, follow `core-kanon` and `php-kanon` rules, plus `laravel-kanon` or `symfony-kanon` for the framework, or `core-kanon` and `nextjs-kanon` for a Next.js app, or `core-kanon`, `typescript-kanon` and `node-kanon` (and `nestjs-kanon` for a NestJS app) for a Node backend, or `core-kanon`, `typescript-kanon`, `vue-kanon` (and `nuxt-kanon`) for a Vue or Nuxt app.
- A project rule written only in prose, with no overlay entry in `.ai/kanon.yml`, is not read by the audit. `standards-discovery` turns such rules into overlay entries.
- Install next to `core-kanon` always. On a PHP framework install it next to `php-kanon` too, plus `laravel-kanon` or `symfony-kanon` for the framework; for a Next.js app install it next to `core-kanon` and `nextjs-kanon`; for a Node or TypeScript project next to `core-kanon`, `typescript-kanon` and `node-kanon`, and for a NestJS app `nestjs-kanon` too; for a Vue or Nuxt app next to `core-kanon`, `typescript-kanon`, `vue-kanon` and, for Nuxt, `nuxt-kanon`. A PHP, Node or NestJS project with a `database` key also needs `mysql-kanon` or `postgresql-kanon`.
- Pairs: `/code-review` for bugs, `laravel-standards-review` for house style (or the project's own reviewer for a Next.js app), this skill for the Kanon.
- The reference files are generated from the rule catalog (`kanon/catalog/`) in codysseydev/codyssey-skills, so a rule is changed in the catalog there, not in the copied `references/`. Those of `typescript-kanon`, `node-kanon` and `nestjs-kanon` are written by hand in that repo and are not in the catalog yet, so `kanon-explain` cannot explain a finding on them. `kanon-codebase-audit`, the whole-repo audit, reuses this skill's findings schema, findings script and routing; it does not audit Node, NestJS, Vue or Nuxt.
