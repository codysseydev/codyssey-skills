# Codyssey skills

Reusable Claude Code skills for building applications that last. None of them
is tied to one project: copy a folder into your own project and use it. Most are for Laravel;
the `factory/` and `planning/` skills work with any stack.

Five folders, five different jobs:

| Folder | What it is | Use it on |
|---|---|---|
| `kanon/` | A fixed Laravel doctrine (`laravel-kanon`), the audit that checks a diff against it (`kanon-pr-audit`, with `laravel-kanon-audit` as a pointer to it), `kanon-drift`, which compares two findings files per rule and module, `kanon-explain`, which attaches each broken rule's why, examples and Codyssey sources to a findings file, the rules that hold in any language (`core-kanon`), the framework-agnostic PHP rules (`php-kanon`), a Symfony overlay of the Kanon (`symfony-kanon`), a Next.js Kanon (`nextjs-kanon`) and its audit (`nextjs-kanon-audit`), the TypeScript rules shared by `nextjs-kanon` and `node-kanon` (`typescript-kanon`), the Node.js backend rules (`node-kanon`, with `node-kanon-audit` as a pointer to the audit), a NestJS overlay on `node-kanon` (`nestjs-kanon`), the Vue 3 rules (`vue-kanon`), a Nuxt overlay on `vue-kanon` (`nuxt-kanon`, skeleton only), the Go rules (`go-kanon`, skeleton only), the database rules for MySQL and for PostgreSQL (`mysql-kanon` and `postgresql-kanon`, skeletons only), the rules for Laravel Octane on Swoole (`laravel-octane-swoole-kanon`, candidates only), a whole-repo audit for Laravel, Symfony, plain PHP and Next.js (`kanon-codebase-audit`), `standards-discovery`, which reads a client's codebase and writes a standards report and a project overlay, and `kanon-compile`, which compiles the Kanon's PHPArkitect, PHPStan and Deptrac checks into project config | Any Laravel, Symfony, plain PHP, Next.js, Vue, Node.js or Go project of your own |
| `general/` | Procedures that work in any Laravel project: a standards review against the project's own conventions, manual API testing with curl, and a pre-release staging smoke test | Any Laravel project, including ones with established team standards |
| `factory/` | Stack-agnostic skills for the start of a software factory: a product brief from one sentence, a GitHub backlog from the approved brief, Event Model whiteboards from journey files, and repository bootstrap with a proven setup recipe | Any product, any stack |
| `planning/` | Checks for plans and proposals: verify a plan's claims against the repositories it names, and pick ideas to adopt from another repository | Any project, Laravel or not |
| `playbooks/` | The factory's per-issue playbook for PStack, plus a script that reports stages to the dashboard | Any GitHub issue labelled `factory` |

## kanon/

- `laravel-kanon`: the rulebook, loaded before writing code. Rules use MUST, SHOULD and
  MAY (RFC 2119), split into 11 reference files by what you are writing, and it reads `php-core.md` and
  `reliability.md` from `php-kanon`. It overrides the
  host project's conventions on purpose, so do not point it at a codebase with
  established team standards.
- `kanon-pr-audit`: the audit, run after writing, for Laravel, Symfony, plain PHP, Next.js, Node.js, NestJS, Vue and Nuxt diffs. It
  checks a branch or diff against the reference files, one subagent per rule family,
  and takes each finding's severity from the rule's keyword. Every finding cites the
  rule's ID. The mode comes from `.ai/kanon.yml`, read at the base branch (or `--kanon-yml <file>` for an overlay kept outside the repo, in both audits): canon-first
  reports a project conflict as a finding, project-first as a suggestion. It writes
  `findings.json`, validated against the schema in its `references/` folder. In a monorepo a
  script gives each changed file to its nearest `package.json`: a Node backend gets the rules of
  `node-kanon`, a NestJS package those and the rules of `nestjs-kanon`, and a Vue or Nuxt app or any
  other TypeScript package those of `typescript-kanon`. The NestJS packages get a report of their own,
  as the Vue and the Nuxt apps do.
- `kanon-codebase-audit`: the whole-repo audit for Laravel, Symfony, plain PHP and Next.js. It reads the
  git-churn hotspots first, pre-filters the other files with each rule's detect data, and
  writes the same findings JSON as `kanon-pr-audit`. Install it next to `kanon-pr-audit`
  and `laravel-kanon` or `symfony-kanon`, plus `php-kanon`.
- `kanon-drift`: compares two `findings.json` files from the same repo, such as this
  month's and last month's, and writes a report of new, fixed and still-open violations
  per rule and per module. A script does the counting, so the same files give the same
  report. Install it next to `kanon-pr-audit`, whose validator and schema it uses.
- `kanon-explain`: reads a `findings.json` and the `kanon/catalog/` folder and writes
  `explanations.json` and `explanations.md`: one entry per broken rule with the rule text, the
  catalog `why`, the bad and good examples, the Codyssey source links and every place it was
  found. A script does the lookup, so the same inputs give the same files. It finds no new
  problem and changes no finding. Install it next to `kanon-pr-audit`, whose validator and
  schema it uses.
- `laravel-kanon-audit`: now a pointer to `kanon-pr-audit`. It stays so existing
  installs and project templates that call `/laravel-kanon-audit` keep working.
- `core-kanon`: the language-agnostic layer of the Kanon (`core.md`): the rules that hold in any
  language, such as guard clauses and no swallowed exceptions. `core.md` is generated from the
  catalog entries whose `scope` is `language-agnostic`; each keeps its ID and its words in its own
  family's JSON file, and the generated files of those families no longer carry it. `php-kanon`
  and `nextjs-kanon` read it from their `SKILL.md`, and `kanon-pr-audit` always audits it, under
  the family `core`. Install it next to either.
- `php-kanon`: the framework-agnostic PHP rules (`php-core.md` and `reliability.md`), loaded
  before writing PHP in any project, plain PHP included. `laravel-kanon` and `symfony-kanon`
  read the same two files from its `references/` folder, so install it next to either.
  `kanon-pr-audit` audits its code too.
- `symfony-kanon`: the Kanon's Symfony rules, on top of the `php-core.md` and `reliability.md`
  files it reads from `php-kanon`'s `references/` folder, so install it next to `php-kanon`.
  `kanon-pr-audit` audits its code too.
- `go-kanon`: the Go backend rules, layer 2 above `core-kanon`. It can be loaded alone with
  `/go-kanon`. The nine rule files (`go-language.md`, `go-errors.md`, `go-isolation.md`,
  `go-usecases.md`, `go-http.md`, `go-persistence.md`, `go-concurrency.md`, `go-testing.md`,
  `go-tooling.md`) are generated from the catalog and hold headings only until the later rule
  stages. `kanon-pr-audit` does not audit Go yet.
- `mysql-kanon`: the rules for a MySQL 8.4 or 9.7 database, for use next to the skill of the
  backend framework. It can be loaded alone with `/mysql-kanon`. Its rule file
  (`mysql-migrations.md`) is generated from the catalog and holds scope and headings only: the
  first rules (#564) are candidates, and the file shows active rules only. Its `SKILL.md` lists
  the existing rules on the same subjects and says under which ID a finding is reported. A project
  names its engine with `database: mysql` in `.ai/kanon.yml`. `kanon-pr-audit` and
  `kanon-codebase-audit` start no database auditor until a rule is active, except that
  `kanon-pr-audit` starts one for a trial of the candidates.
- `postgresql-kanon`: the same for PostgreSQL 17 to 19, with `postgresql-migrations.md`,
  `/postgresql-kanon` and `database: postgresql`. The rules that hold for both engines are written
  once, in `kanon/catalog/sql-migrations.json`, and generated into both rule files.
- `laravel-octane-swoole-kanon`: the rules for a Laravel app on Octane with the Swoole or Open
  Swoole server, where the app stays in memory between requests. It can be loaded with
  `/laravel-octane-swoole-kanon`, next to `laravel-kanon` and `php-kanon`. Its rule file
  (`octane-swoole.md`) is generated from the catalog and holds headings only: the first rules
  (#294) are candidates, and the file shows active rules only. Rules that hold for more than one
  runtime are written once, in the `runtime-*` families, and generated into the file of each skill
  that carries them. No rule is active, so the audits check none of them today; #302 adds the
  auditors.
- `nextjs-kanon`: the Kanon for the Next.js frontend of a product with its own API. Its
  `SKILL.md` holds the fixed core stack, how each add-on and the Cloudflare overlay is
  detected, and the known clashes with upstream skills. `references/index.md` holds the id
  of every rule.
- `typescript-kanon`: the TypeScript rules shared by `node-kanon` and, once #273 lands,
  `nextjs-kanon`, the ones that hold in any TypeScript codebase, such as strict mode and
  `import type`. It sits above `core-kanon` and can be loaded alone with `/typescript-kanon`. The four rule files
  (`ts-types.md`, `ts-tests.md`, `ts-design.md`, `ts-tooling.md`) hold the rules, and `kanon-pr-audit` checks them in a Node, NestJS, Vue, Nuxt or other TypeScript project.
  `references/index.md` holds the extraction map: for each of 72 `nextjs-kanon` rules, whether
  it is copied here under a new id, goes to `core-kanon` or stays in `nextjs-kanon`.
- `node-kanon`: the Node.js backend rules, layer 3 above `core-kanon` and `typescript-kanon`. It
  can be loaded alone with `/node-kanon`. The eight rule files (`node-architecture.md`, `node-isolation.md`,
  `node-http.md`, `node-persistence.md`, `node-reliability.md`, `node-security.md`,
  `node-testing.md`, `node-tooling.md`) hold the rules, and `kanon-pr-audit` checks them.
- `node-kanon-audit`: a pointer to `kanon-pr-audit`, for people who type `/node-kanon-audit`.
- `nestjs-kanon`: the NestJS overlay, layer 4 above `node-kanon`. Install it next to `node-kanon`,
  `typescript-kanon` and `core-kanon`. Its six rule files (`nestjs-modules.md`, `nestjs-handlers.md`,
  `nestjs-http.md`, `nestjs-persistence.md`, `nestjs-testing.md`, `nestjs-tooling.md`) hold the
  rules, and `kanon-pr-audit` checks them in a package that lists `@nestjs/core` and is no Next.js,
  Vue or Nuxt app.
- `vue-kanon`: the Vue 3 rules, with or without Nuxt, layer 3 above `core-kanon` and
  `typescript-kanon`. It can be loaded alone with `/vue-kanon`. Its rule files (`vue-components.md`,
  `vue-reactivity.md`, `vue-state.md`, `vue-routing.md`, `vue-security.md`, `vue-testing.md`,
  `vue-tooling.md`, `vue-ui.md`, `vue-access.md`, `vue-design.md`) are generated from the catalog and
  hold scope and headings only. #384, #388, #389, #390, #391, #392, #393 and #394 add the entries to
  the catalog, #386 added the `vue-access` entries as `candidate`, and #385 added the `vue-design`
  entries as `candidate`; a rule shows in its file once its entry is `active`. `kanon-pr-audit` audits
  a Vue app with the core and TypeScript rules and lists the files of the Vue families as not covered,
  until a family holds an active rule (#399).
- `nuxt-kanon`: the Nuxt 4 overlay, layer 4 above `vue-kanon`, whose rules it reads. Install it next
  to `vue-kanon`, `typescript-kanon` and `core-kanon`. Its five rule files (`nuxt-structure.md`,
  `nuxt-data.md`, `nuxt-server.md`, `nuxt-tooling.md`, `nuxt-page.md`) are generated from the catalog
  and hold no rules yet. #395, #396, #397, #398 and #387 added the `nuxt-structure`, `nuxt-data`,
  `nuxt-server`, `nuxt-tooling` and `nuxt-page` entries as `candidate`; a rule shows in its file once
  its entry is `active`. `references/index.md` also lists the statements in
  upstream skills and docs that a rule could contradict. `kanon-pr-audit` audits a Nuxt app the way
  it audits a Vue app (#399).
- `vue-kanon-audit`: a pointer to `kanon-pr-audit`, for people who type `/vue-kanon-audit`. It covers
  Vue and Nuxt.
- `nextjs-kanon-audit`: now a pointer to `kanon-pr-audit`, which audits a Next.js app
  against `nextjs-kanon`: it routes each changed file by the rule files' `paths:` globs, runs
  one subagent per rule file, takes each finding's severity from the rule's keyword, and
  writes `findings.json`. It stays so existing installs and project templates that call
  `/nextjs-kanon-audit` keep working.
- `standards-discovery`: reads a client's codebase and writes its conventions as a standards
  report and a project overlay (`mode: project-first`, plus `ai_policy: required`, which marks a client repo for the AI policy check). Six steps: check the client's AI policy
  record (`check-policy.py`, stops when the record is missing, incomplete or forbids the step),
  list what may be read (`inventory.py`, tracked files only, the committed AI ignore files applied), read, map
  each convention to a Kanon rule, check the drafts (`check-overlay.py`: schema, real rule names,
  every `file:line` citation resolved at the commit read) and place them (`place-overlay.py`).
  The overlay is `.ai/kanon.yml` plus prose rules in `.ai/rules/project/`. Where the files go
  follows the policy record: a branch with one commit in the client repo when AI files are
  allowed there, otherwise the client's brain, with nothing written to the repo. `place-overlay.py
  load` then copies the overlay into the working tree and hides it through `.git/info/exclude`.
  The record template is `kanon/standards-discovery/references/policy-record.md`.

Install `laravel-kanon`, `core-kanon`, `php-kanon` and `kanon-pr-audit` together (`symfony-kanon` instead of
`laravel-kanon` for Symfony apps). Install `kanon-codebase-audit` with them: it imports `kanon-pr-audit`'s findings
script and reads the same references. The audit reads the rulebook's `references/`
folder, so the folders must sit next to each other. For a Next.js app install `nextjs-kanon`, `core-kanon` and
`kanon-pr-audit` together for the same reason (`php-kanon` is not needed).

### Changing a rule

The rules live in `kanon/catalog/<family>.json`, one file per rule family, checked
against `kanon/catalog/schema.json`. The `references/*.md` files the skills read are
generated from them and say so on line 1. Do not edit them by hand.

- Add a rule: add an entry to the family's file with the next unused number after the
  family's prefix. Prefixes are in `kanon/catalog/families.json`, for example `ORCH-038`.
  The 12 `symfony-*` families share the prefix `SYM` and one run of numbers, so the next
  number is the highest `SYM-` number in all of them plus one. `SQL`, `MYSQL` and `PGSQL` work the
  same way for the `sql-*`, `mysql-*` and `postgresql-*` families, and `RUN` for the `runtime-*` families.
  IDs are never reused.
- Change a rule: edit its entry. Its ID stays.
- Deprecate a rule: set `"status": "deprecated"`. Never delete an entry. The generator
  leaves deprecated entries out of the reference, and the check fails when an ID that
  exists on `origin/main` is gone.
- `duplicate_of` on an entry names the rule it repeats. The check fails when that ID
  does not exist, or when the rule it names has a `duplicate_of` of its own. The
  generator writes it into the reference as a "Duplicate of: `<ID>`" sub-bullet under
  the rule, and `findings.mjs` drops the twin when its target is a finding on the same
  file and line that is still a finding after project-first handling and has at
  least the twin's severity.
- `provenance` on an entry is an array of `{ url, quote, package }` objects: the
  primary-source page, a short exact quote that backs the rule, and the Composer
  package and version floor the rule needs (`php 8.2+` for language claims). It stays
  in the catalog and is not written into the reference.

Then regenerate and check:

```bash
node kanon/scripts/catalog.mjs generate
node kanon/scripts/catalog.mjs check --base origin/main
```

Commit the catalog and the regenerated references together. The check fails when a
generated reference was edited by hand, so edit the catalog and regenerate instead.

After you edit a `SKILL.md`, or rename or remove a file one points to, run `node kanon/scripts/skills.mjs check`.

## general/

- `laravel-standards-review`: reviews a branch or diff against the project's own
  documented rules and the patterns its existing files follow, and only falls back to
  general Laravel norms where the project is silent. Use it on codebases you did not
  start, where the Kanon does not belong.
- `api-test`: calls a local Laravel API by hand with curl, in Sanctum SPA (session
  cookie) mode or bearer-token mode, with the fixes for the usual "CSRF token mismatch"
  and 401 errors.
- `smoke-test`: a phased Playwright walk of a staging environment before each release,
  ending with a comparison of the error tracker against a baseline taken at the start.
  Fill in `references/environment.md` with your URLs and test accounts before the first
  run. Credentials stay out of the files.

## factory/

- `brief-writer`: turns one sentence (a new product or a feature of an existing one) into
  a product brief through an interview. The brief covers pitch, persona, business problem,
  requirements with outside-observable checks, non-goals with reasons, deliverables and
  phases with stable feature IDs. It ends with a human approval, so it does not run
  unattended.
- `brief-to-backlog`: turns an approved brief into GitHub issues labeled `factory`, one
  per feature per repo, with acceptance criteria and a parseable `Depends on:` line. It
  has a dry run that writes the drafts to a file and makes no GitHub calls.
- `event-model`: draws a product's journeys as Event Model frames and Event Storming walls
  on claude.ai Whiteboard artifacts, generated from journey files kept in the product's
  brain vault. Per product it draws every journey; per feature it extends the journey file
  and syncs the feature's two boards before the plan stop. It ships Python scripts
  (`check`, `plan`, `commit`), a local preview with a text-fit check (`preview.py`), a sync
  through the claude-artifacts connector (`sync.py`), and a sample product to copy.

- `bootstrap`: creates a product's brain vault and code repository from templates, and with
  `--frontend nextjs` its Next.js frontend repository. Sets up the event model journey folder
  in the brain, writes each code repo's `.factory/playbook.md` through `factory-onboard`'s
  `write-playbook.py`, and proves each repo's recipe from a clean clone. Local only: it never
  creates GitHub repositories or pushes. Needs a brain template and a stack pack (Laravel,
  Symfony, Node or Next.js).
- `factory-onboard`: writes or updates a repository's `.factory/recipe.yml` (setup, checks,
  teardown) from its documented gates (workflow files, scripts, docs), proves it from a
  clean clone with `prove-recipe.py`, and opens a PR with the evidence. It also writes a
  starter `.factory/playbook.md` (the project file the factory playbook reads) with
  `write-playbook.py`, keeping an existing one and changing only drifted facts. Works on
  any repo.

- `factory-run`: the owner types `/factory-run <owner/repo#n>` in an interactive session to
  start a factory run on one issue right away, instead of waiting for a lane tick. It checks
  the lane is idle, claims with `pick-up.mjs claim --issue`, and asks the owner in the session
  at each stop.

Install `brief-writer` and `brief-to-backlog` together. The second reads what the first writes.
Install `bootstrap` with `factory-onboard` and `event-model`: the script calls both.

## planning/

- `review-plan-against-repos`: checks every factual claim in a plan or proposal note
  against the repositories, docs and services it names, reports each finding with a quote
  and `file:line`, and asks which findings to fix before it edits the note.
- `adopt-ideas-from-repo`: reads a reference repository through `gh api` without cloning
  it, checks its license (no license means ideas only, never code), maps its mechanisms
  onto the decisions your plan already made, and asks which ideas to adopt.

## playbooks/

- `factory.md`: the per-issue playbook for a software factory run, taking one GitHub issue
  labelled `factory` from pick-up to merged code. It extends PStack 0.9.143's `feature`,
  `bug-fix`, `opening-a-pr` and `babysit` playbooks, so it only lists the changes to their
  steps plus its own: the five human stops, the labels, the stage reports, evidence at the
  head commit, and cleanup of only what the run started.
- Per-project specifics (gates, review, scaffolding, local setup, cleanup) do not live
  here. Each repo keeps them at `.factory/playbook.md`, and `factory.md` reads that file at
  pick-up.
- `scripts/pick-up.mjs`: `claim`, `release`, `list`, `busy` and `sweep` for the Desktop scheduled task. `sweep` runs the stale-lock sweep without the arm file; `busy` and `list` report stale locks under a read-only `stale` array. A
  claim creates a lock dir in `~/.factory/locks/`, creates any missing factory labels in the
  repo, and labels the issue `factory-running`.
  `claim` does nothing unless the arm file `~/.factory/armed` exists, except `claim --repo
  <owner/name> --issue <n>` (alias of `--only <owner/name>#<n>`), which claims that one issue
  for `/factory-run` whether or not it is armed.
  A lane claim also asks the owner about an issue whose `Depends on:` line names a PR closed
  without merging, or an issue closed as not planned or as a duplicate: it comments, sends a
  `waiting` event to the dashboard and adds `needs-decision`.
  `family --repo <owner/name> --issue <n>` prints `{ref, title, state, parent, children,
  invalid}` for one issue (a relative is `{ref, number, title, state, labels}`, or
  `{ref, number, state: "unreadable", error}`). `invalid` holds the tokens on its `Parent:` and
  `Children:` lines that did not parse. It exits 1 with one line on stderr when the issue does
  not exist, is a pull request, or gh fails.
  `lint --repo <owner/name> [--repo ...]` reads every open `factory` issue of those repos and
  prints a JSON array of problems, `[]` when there are none: `unparseable` (bad tokens on a
  `Parent:`, `Children:` or `Depends on:` line), `missing-from-parent` (the parent's `Children:`
  line does not list the issue), `parent-mismatch` (a listed child's `Parent:` line names another
  issue or none) and `unreadable` (a parent or child that could not be read). It exits 0 with no
  problems, 1 when it prints one (or gh fails), 2 on bad usage. A lint during a filing run
  reports the children not yet on the parent's `Children:` line, because the run files the
  children before it writes that line.
- `scripts/capture-ui.mjs`: detect, capture, compose and markdown for UI evidence on factory
  plan comments and PRs. Reads a project's `.factory/ui-capture.json` and loads Playwright
  from the project worktree (or from `--playwright-from`), so it needs no install of its own.
  `--sha-from` takes the SHAs from another repo's worktree, and `sign_in` can be a list keyed
  by path prefix, for pages served from another repo's branch or behind two logins. Its test
  `scripts/capture-ui.test.mjs` runs in this repo's recipe.
- `scripts/dev-server.mjs`: `start`, `stop`, `reap`, `lock` and `release` for the dev server on
  :3000 and the backend's :8001. `start` takes the port over from any node dev server and
  records one the factory did not start; `stop` is a required step before the plan stop and at
  clean-up; `reap` kills a leftover server whose worktree has no live claim and skips a locked
  port. `start --run-id` and `lock` take a per-port lock, `$FACTORY_HOME/ports/<port>/holder.json`,
  so two runs never share a port: another run waits `--lock-wait` seconds (default 1200), then
  exits 3, and `release` frees it. Its test `scripts/dev-server.test.mjs` runs in this repo's
  recipe.
- `scripts/run-now.mjs`: the Run now dispatcher. `tick` (launchd, every 5 minutes) finds open
  `factory,run-now` issues the owner labelled, drops ineligible ones with a comment, claims one per
  free lane (running or paused locks block it) and starts a detached `claude -p` run on it, claimed
  without `hand_started` so a lane tick can resume it after a usage limit, in which case the wrapper
  does not release; `run` is that run's wrapper; `install-agent`
  and `uninstall-agent` manage the launchd job. Works while disarmed. Its test is `scripts/run-now.test.mjs`.
- `scripts/lanes.mjs`: the dispatcher's lane table (repos, checkouts, run folders, lane lock check).
  Its test is `scripts/lanes.test.mjs`.
- `templates/run-now.md`: the prompt template the Run now wrapper fills for a run whose claim is already held. It lives in a subfolder because every top-level `.md` in `playbooks/` must be a playbook: pstack's `check-playbooks.mjs` checks the installed folder and stops a factory run otherwise.
- `scripts/kanon-proof.mjs`: decides whether a branch needs the full Kanon compile proof
  (`compile.mjs prove`) and runs it. The proof is needed when a changed path is under `kanon/catalog/`,
  `kanon/kanon-compile/` or `kanon/scripts/fixtures/`. `--decide` only decides; it exits 1 when the base
  has changes in those folders that HEAD lacks. It refuses a dirty tree, names every missing tool (PHP 8.5
  or newer, Composer, npm, the network) and prints one JSON object. Its test is `scripts/kanon-proof.test.mjs`.
- `scripts/send-stage.mjs`: the fallback for reporting a stage to the factory dashboard
  when the `report_stage` MCP tool is not registered. Set `FACTORY_DASHBOARD_REPO` to the
  dashboard checkout.

## scheduled-tasks/

The prompts of the five Claude Desktop scheduled tasks of the factory. Four run the pick-up, one per
repo group: `factory-pickup/SKILL.md` (backend), `factory-pickup-frontend/SKILL.md` (frontend),
`factory-pickup-tools/SKILL.md` (the tool repos) and `factory-pickup-projects/SKILL.md` (products
outside Codyssey). Each prompt's `--repo` flags name the repos its lane watches, except the projects
lane, which reads its repos from `~/.factory/projects-lane.json` on the machine. The fifth,
`factory-sweep/SKILL.md`, runs `pick-up.mjs sweep` hourly so stale locks are swept also when the
factory is disarmed; it claims nothing. The install script writes them into the Desktop task folders.

## Install

Copy a skill folder into `.claude/skills/` in your project, or into `~/.claude/skills/` to
use it in every project. Install `laravel-kanon`, `core-kanon`, `php-kanon`, `kanon-pr-audit`, `kanon-codebase-audit`,
`kanon-drift` and `kanon-explain` side by side, and `nextjs-kanon`, `core-kanon`, `kanon-pr-audit` and `nextjs-kanon-audit` side by side.
For one stack in one project, the install script does this for you: see
[Install a stack's skills into one project](#install-a-stacks-skills-into-one-project).
Install `symfony-kanon` next to `php-kanon` too, because it reads files from
`php-kanon`'s `references/` folder.
Install `typescript-kanon` next to `core-kanon`. `node-kanon` and, once #273 lands, `nextjs-kanon` read
files from its `references/` folder.
Install `node-kanon` next to `core-kanon` and `typescript-kanon`, and `kanon-pr-audit` with them to audit a Node
project.
Install `nestjs-kanon` next to `node-kanon`, `typescript-kanon` and `core-kanon`, and `kanon-pr-audit`
with them to audit a NestJS project.
Install `go-kanon` next to `core-kanon`, whose `references/` it reads.
Install `laravel-octane-swoole-kanon` next to `laravel-kanon` and `php-kanon`, whose `references/` it reads, and `core-kanon`,
which `php-kanon` reads.
Install `mysql-kanon` or `postgresql-kanon`, the one for the project's database, next to the skill of the
backend framework.
Install `vue-kanon` next to `core-kanon` and `typescript-kanon`, because it reads files from their
`references/` folders.
Install `nuxt-kanon` next to `vue-kanon`, `typescript-kanon` and `core-kanon`, whose `references/` it reads.

For the playbook, the factory skills (`bootstrap`, `brief-to-backlog`, `brief-writer`,
`event-model`, `factory-onboard`, `factory-run`), `standards-discovery` (with a snapshot
of the Kanon catalog and reference files), the Kanon skills (`core-kanon`, `laravel-kanon`,
`laravel-kanon-audit`, `laravel-octane-swoole-kanon`, `php-kanon`, `symfony-kanon`, `nextjs-kanon`, `nextjs-kanon-audit`,
`node-kanon`, `node-kanon-audit`, `nestjs-kanon`, `typescript-kanon`, `vue-kanon`, `vue-kanon-audit`, `nuxt-kanon`, `go-kanon`, `mysql-kanon`, `postgresql-kanon`, `kanon-pr-audit`, `kanon-codebase-audit`, `kanon-drift`, `kanon-explain`) and the scheduled task prompts,
run the install script from a checkout of this repo:

```
node playbooks/scripts/install.mjs --source .
```

The install script does not copy `kanon-compile`: it needs a `composer install` in its own
folder first, and no factory run calls it yet, so copy it by hand where you use it.

The first install runs the script from the checkout. Later runs use the installed copy,
`node ~/.agents/playbooks/scripts/install.mjs --source <checkout>`. It fetches the checkout's
`origin` and installs `origin/main`, or installs `--ref <ref>` without fetching. It reads files
from the commit, not the working tree, so a dirty checkout does not matter. It copies
`playbooks/` into `~/.agents/playbooks/`, each of those skills into `~/.claude/skills/<name>/` and
each task prompt into `~/.claude/scheduled-tasks/<name>/SKILL.md` and `factory/session/` into
`~/.factory/session/.claude/`, copies the `factory-shell` agent from that profile to `~/.claude/agents/factory-shell.md` too (only that file, so hand-started `/factory-run` sessions know the type), writes the commit sha to
`~/.agents/playbooks/.installed-sha`, rewrites only files that changed, and deletes only the moved and split files (`MOVED_FILES`) and, after a successful full install, `~/.agents/playbooks/.install-refused`. The installed copy knows only the list it was installed with, so a file added to `MOVED_FILES` by a merged change goes away one install later; the Kanon scripts work in between. A file that a skill later drops or renames stays installed, so remove it by hand.
It writes a task prompt only when the task folder exists, which Claude Desktop creates with the
task, and lists a missing one under `skipped`. It creates the session profile folder itself. It refuses with exit 3 while a claim lock in
`~/.factory/locks/` is live. Any lane's lock counts (a paused, resumable or stale one does not), so an install can be refused for as long as any lane holds a live one, and a merged change can lag several ticks. The lane's final message reports `refused`, and the next armed tick with no live lock installs it. A refusal records itself in `~/.agents/playbooks/.install-refused`, which the Kanon audits read to warn that they run on an older copy, and installing only the Kanon skills while a claim lock is held works with `node <checkout>/playbooks/scripts/install.mjs --source <checkout> --kanon-only` run from a pulled checkout, because the installed copy learns the flag only after a full install succeeds (it leaves `~/.agents/playbooks` alone). Set `FACTORY_AGENTS_DIR`, `FACTORY_SKILLS_DIR`, `FACTORY_TASKS_DIR`,
`FACTORY_CLAUDE_AGENTS_DIR` (default `~/.claude/agents`) or `FACTORY_HOME` to install somewhere else. For a single repository, copy `playbooks/` into its
`.agents/playbooks/` by hand instead.

After each PStack upgrade, run PStack's `check-playbooks.mjs` from the repository root. It
fails when an upgrade rewrote a step the playbook quotes.

For unattended runs:

- Register the report MCP server once:
  `claude mcp add --scope user report-stage -- sh <dashboard checkout>/mcp/report-stage/run.sh`.
- Write `~/.factory/projects-lane.json` for the projects lane (never commit it). It maps each
  `<owner>/<name>` to its `checkout`, `brain` and `brain_repo`, all absolute paths. The lane ends
  with `config error` when the file is missing.
- Create each lane task once in Claude Desktop: `factory-pickup`, `factory-pickup-frontend`,
  `factory-pickup-tools` and `factory-pickup-projects`, Hourly, Auto permission mode. The instructions text does not matter.
  Then run the install: it writes each prompt from `scheduled-tasks/` over the task's file, and
  each armed tick with no live claim lock reinstalls it (the install refuses while any lane holds
  one). Schedule, folder and permission mode stay in Desktop.
- Once `~/.factory/session/.claude/settings.json` exists, set each lane task's folder to
  `~/.factory/session` in the Desktop UI. The folder appears only after an install by the new
  `install.mjs`: the second armed tick with no live claim lock after the merge (the first tick still
  runs the old installer), or `node playbooks/scripts/install.mjs --source <checkout>` from a pulled
  checkout. Check that the file exists before you point the tasks at it. Move one lane's task first and check one real tick in it: `report_stage` is reachable and
  `node ~/.agents/playbooks/scripts/startup-load.mjs --cwd ~/.factory/session` reports a main-session
  number. Only then move the other three lanes. The folder holds the lean session profile (`factory/session/` in this repo): its
  `.claude/settings.json` turns off the plugins no run uses, allows only the MCP servers factory
  runs call and turns auto memory off, and its `factory-shell` agent runs shell-only steps with
  Bash and nothing else. A plugin you enable later loads in factory sessions until it is added to
  `enabledPlugins` as `false` in `factory/session/settings.json`. Measure the effect with
  `node ~/.agents/playbooks/scripts/startup-load.mjs --cwd ~/.factory/session`.
- One-time bootstrap after the PR that added `scheduled-tasks/` merges. The live prompts have no
  install step, and the installed `install.mjs` does not know task prompts, so no tick installs
  them. Pull `main` in the codyssey-skills checkout and run
  `node playbooks/scripts/install.mjs --source .` from it once, because the in-checkout installer
  knows the new targets. Then check that the three `~/.claude/scheduled-tasks/*/SKILL.md` files
  changed. From then on the prompts install themselves.
- `mkdir -p ~/.factory && touch ~/.factory/armed` arms it. `rm ~/.factory/armed` disarms it.

### Install a stack's skills into one project

`--project <dir>` copies one stack's Kanon skills into `<dir>/.claude/skills/`. Run it from a
checkout of this repo:

```
node playbooks/scripts/install.mjs --source . --project <dir>
node playbooks/scripts/install.mjs --source . --project <dir> --stack symfony
```

The stack comes from the project: `laravel/framework` or `symfony/framework-bundle` in the
`require` of `composer.json`, or `next` or `vue` in the `dependencies`, `devDependencies` or
`optionalDependencies` of `package.json`. `peerDependencies` do not count. `vue` counts only
without `next` and `nuxt`, and not when its range is plainly below 3 (Vue 2). A VitePress site
that lists `vue` counts. A Nuxt app matches no stack. A `go.mod` in the project folder means
`go`; a `go.mod` in a folder below it is not read. Beside that `go.mod`, a `composer.json`
without either PHP framework, a Nuxt app or a Vue 2 app makes the script stop and ask. When
the script finds none, or more than one, it stops and asks for
`--stack laravel|symfony|nextjs|vue|go`, which also overrides what it would detect. A Laravel
or Symfony app that lists Vue in `package.json`, such as one built with Inertia, therefore
needs `--stack`. `kanon-pr-audit` finds a Go repo but stops there, because Go is not audited
yet.

| Stack | Folders it installs |
|---|---|
| `laravel` | `laravel-kanon`, `kanon-pr-audit`, `core-kanon`, `php-kanon` |
| `symfony` | `symfony-kanon`, `kanon-pr-audit`, `core-kanon`, `php-kanon` |
| `nextjs` | `nextjs-kanon`, `kanon-pr-audit`, `nextjs-kanon-audit`, `core-kanon` |
| `vue` | `vue-kanon`, `kanon-pr-audit`, `core-kanon`, `typescript-kanon` |
| `go` | `go-kanon`, `kanon-pr-audit`, `core-kanon` |

[`playbooks/scripts/stack-sets.json`](playbooks/scripts/stack-sets.json) is the one list of these
sets, read by the install script, and the stack templates are to read it too. `--project` reads it
from the commit it installs. The global install reads its snapshot paths from the file beside the
script. The folders must sit next to each other, because the skills read and import each other by
sibling path. A project copy leaves out `tests/` and `fixtures/` folders and `*.test.mjs` files.

To compute the same file list from `stack-sets.json`:

- Names under `skills` and `siblings`, and the `snapshot` paths, are folders under `kanon/`.
- `skills` and `siblings` are both installed to `.claude/skills/<name>/`.
- An entry may carry `extends`, the name of another stack: that stack's folders come first, then
  its own, without duplicates. No entry uses it yet.
- `standardsDiscovery.snapshot` paths go to `.claude/skills/standards-discovery/kanon/<path>/`.
- `exclude.dirs` matches a folder name anywhere below the listed folder, and `exclude.suffixes`
  matches the end of a file name. Both apply to project copies, not to the global install.

As in the global install, `--project` fetches the checkout's `origin` and reads files from
`origin/main`, or from `--ref <ref>` without fetching. It writes nothing outside `<dir>` and does
not wait for claim locks. To update a project, run the same command again. It rewrites the files
that changed and deletes nothing, so remove by hand a file that a skill has since dropped.

For a client codebase, `--standards-discovery` installs only the `standards-discovery` skill, with
no stack set and no stack detection:

```
node playbooks/scripts/install.mjs --source . --project <client brain folder> --standards-discovery
```

The copy carries a snapshot of the Kanon in `standards-discovery/kanon/`: the rule catalog and
the reference files that the catalog's paths point at, except those of `vue-kanon`,
`nuxt-kanon`, `go-kanon`, `mysql-kanon`, `postgresql-kanon` and `laravel-octane-swoole-kanon`, which hold no active rule
yet. The skill refuses a Kanon folder inside the
repo it reads or inside its work folder, so install it in the client's brain folder (your notes for
that client), not in the client repo and not in the work folder.

## License

MIT. See `LICENSE`.
