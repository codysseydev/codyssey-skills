---
name: laravel-octane-swoole-kanon
description: >-
  The Kanon for Laravel Octane on Swoole: the rules for a Laravel app that stays in memory
  between requests. Load this BEFORE writing or editing PHP, `config/octane.php` or the
  deploy files of a Laravel app that runs on Octane with the Swoole or Open Swoole server,
  when the user invokes /laravel-octane-swoole-kanon or asks for the canon there. It goes
  next to `laravel-kanon` and `php-kanon` and does not replace them. It deliberately
  IGNORES the host project's own conventions. Do NOT auto-apply this in a codebase with
  established team standards unless the user explicitly asks for the canon there. Not for
  Octane on RoadRunner or FrankenPHP. This is the rulebook for WRITING code.
---

# Laravel Octane on Swoole Kanon

The Kanon's rules for a Laravel app on Octane with the Swoole or Open Swoole server. It
is deliberately project-agnostic: when invoked, it overrides the host project's
conventions entirely. Do not read the project's CLAUDE.md, style guides, or sibling files
as a rule source; the canon is the only authority. If following the canon would conflict
with something the project does, follow the canon and tell the user about the conflict.

PHP-FPM drops the app's objects after every request. Octane boots the app once per worker
and keeps it in memory. A value that one request leaves in a static property or a shared
object is still there for the next request, which can belong to another visitor.
`laravel-kanon` is written for the first case. This skill adds what changes in the second.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## When this skill applies

The app is a Laravel app, Octane is installed, and the server is Swoole or Open Swoole.
Look for these signals in the repo:

| Signal | What it proves |
|---|---|
| `laravel/octane` in `composer.json` or `composer.lock`, or the file `config/octane.php` | Octane is installed. It does not say which server runs. |
| `--server=swoole` or `octane:swoole` in a Supervisor file, a compose file, a Dockerfile or a deploy script | Strong: the app is started on the Swoole server. |
| `OCTANE_SERVER=swoole` in `.env.example`, a compose file or a CI file | Weak: someone chose Swoole for that environment. `octane:install` writes the variable to `.env` only ([InstallCommand.php](https://github.com/laravel/octane/blob/v2.28.0/src/Commands/InstallCommand.php#L74-L92)), and `.env` is normally not committed. |
| `pecl install swoole` or `openswoole`, `pie install swoole/swoole` or `openswoole/ext-openswoole`, `install-php-extensions swoole` or `openswoole`, or a `php8.x-swoole` package such as `php8.4-swoole` | The extension is in the image. It does not say that Octane uses it. |
| A `swoole` key in `config/octane.php` | Someone added it: the published file does not have it ([Octane docs](https://laravel.com/docs/13.x/octane#swoole-configuration)). |

Octane calls the server `swoole` for both extensions. To tell Swoole from Open Swoole, look
at the line that installs the extension.

The published `config/octane.php` defaults to `roadrunner`
([config/octane.php](https://github.com/laravel/octane/blob/v2.28.0/config/octane.php#L43)),
so that file alone never proves Swoole. A missing signal proves nothing either, because the
server can be set in a `.env` file or a deploy platform that the repo does not show. When
the repo cannot tell, ask the user which server runs in production.

For the audits, a person sets `runtime: octane-swoole` in `.ai/kanon.yml`. The files of the
repository never switch it on.

## Versions

The rules were read against these versions on 2027-01-02:

- Laravel Octane 2.28.0
- Swoole 6.3.3
- Open Swoole 26.11.1
- the Laravel 13 docs

## What to read

| You are writing | Read |
|---|---|
| Anything in an app on Octane with Swoole | this skill's `references/octane-swoole.md` |
| Any Laravel change | the files that the table in the `laravel-kanon` skill's `SKILL.md` names for it |
| Any production PHP class | `php-core.md` (from the `php-kanon` skill's `references/`) |
| Batch imports, bulk jobs | `reliability.md` (from the `php-kanon` skill's `references/`) |

The `laravel-kanon` and `php-kanon` skills sit next to this one:
`.claude/skills/laravel-kanon/` and `.claude/skills/php-kanon/` in a project install,
`~/.claude/skills/laravel-kanon/` and `~/.claude/skills/php-kanon/` in a global install.

## The ids

Each rule starts with its ID.

- `OSW` rules are for this runtime only.
- `RUN` rules hold for more than one runtime. Each is written once in the catalog and
  generated into the file of every skill that carries it, with the same ID.

So `references/octane-swoole.md` is the only runtime rule file to read. This skill reads no
file of another runtime skill.

## Next to laravel-kanon

These active rules already cover a subject that matters on Octane. They apply as they are.
RUN-002 is the only rule of this skill that repeats one of them, ORCH-040:

| Rule | What it asks |
|---|---|
| INT-011 | Credentials are read from config. `env()` is called only in config files. |
| PERS-007 | `env()` appears only in config files. It is a duplicate of INT-011. |
| ORCH-040 | A production class does not receive the container in its constructor. |
| ORCH-041 | A class bound as a singleton holds no state of one request or one job. A class that needs such state is bound with `scoped()`. |
| PHP-061 | A service class keeps no state that changes between calls. A private property that is set at most once, from readonly constructor input only, is allowed when its value never depends on the order of calls or on request data. |

INT-011, PERS-007, ORCH-040 and ORCH-041 are in `laravel-kanon`, PHP-061 is in `php-kanon`.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching files from "What
   to read" BEFORE writing.
2. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
3. When you finish, list by ID (for example `ORCH-041`) any canon rules you could not
   satisfy and why.

## Status

- Every `OSW` and `RUN` rule is a candidate. A candidate is on trial and is not a rule yet.
  The rule file is generated from the catalog and shows active rules only, so today it has
  headings and no rule lines. A rule shows in the file once its entry in the catalog is
  `active`. Until then the rules to follow are those of `laravel-kanon` and `php-kanon`.
- The candidates are in `kanon/catalog/octane-swoole.json`,
  `kanon/catalog/runtime-octane.json`, `kanon/catalog/runtime-octane-cli.json` and
  `kanon/catalog/runtime-server.json`.
- No `OSW` or `RUN` rule is active, so `kanon-pr-audit` and `kanon-codebase-audit` check
  none of them today, with or without the `runtime` key. Issue #302 adds the auditors for
  the runtime families.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs, security, and performance.
