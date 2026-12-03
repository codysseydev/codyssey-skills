# Fan-out

One auditor per applicable family, all spawned in parallel (single message, multiple Agent calls), each a `general-purpose` subagent, once per audit run. Do not isolate them in worktrees: they only read.

Give each auditor:

- the changed-file list relevant to its family (route by the heuristics below; when unsure whether a file belongs to a family, hand it to every family whose row could plausibly match, a clean file costs one read);
- the full verbatim text of ONLY its own family's reference file, not the others (read it yourself and inline it in the prompt, so the auditor cites the actual rule, not a paraphrase);
- the base and head shas, and the instruction to read `git diff <base>...<head> -- <files>` (or `git diff <base> -- <files>` when uncommitted changes are in scope) to see which lines changed. Line numbers in the findings refer to the head version of the file, or the working tree when uncommitted changes are in scope;
- the contract in `auditor-contract.md`, verbatim.

Reference files live in the `references/` folder of `laravel-kanon` (every family except `symfony`) and of `symfony-kanon` (`symfony.md`). They sit next to this skill: `.claude/skills/` in a project install, `~/.claude/skills/` in a global install.

## Laravel

| Auditor | Reference | Mostly covers |
|---|---|---|
| Architecture & slices | `architecture.md` | new feature folders, slice completeness and co-location, module layout, placement, naming |
| Orchestration & DI | `orchestration-di.md` | `*Controller`, `*Handler`, `*Job`, `*Listener`, console commands, services, middleware |
| PHP core | `php-core.md` | every changed PHP file, production code and tests |
| Models & domain objects | `models-domain.md` | Eloquent models, observers, accessors, casts, enums, events, DTOs, value objects, specifications, exceptions, read models |
| Performance | `performance.md` | Eloquent and query-builder queries, report and list query handlers, models declaring `$with` |
| Reliability | `reliability.md` | batch imports, bulk jobs, console commands that process many rows; only when the diff touches batch or bulk processing |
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
| Symfony | `symfony.md` (in `symfony-kanon`) | controllers, services, Messenger message handlers, console commands, `services.yaml`, bundle config |
| PHP core | `php-core.md` (in `laravel-kanon`) | every changed PHP file, production code and tests |
| Reliability | `reliability.md` (in `laravel-kanon`) | batch imports, bulk handlers, console commands that process many rows; only when the diff touches batch or bulk processing |

The framework-agnostic rules in `php-core.md` and `reliability.md` apply to Symfony code; `symfony.md` points at them where a Symfony form of a rule exists.

## Conditional families

- Filament: skip unless the diff touches Filament code.
- Reliability: skip unless the diff touches batch or bulk processing.
- Skip any other family only when no changed file plausibly matches its row.
- Pass the families you spawned to `scripts/findings.mjs` as `--families`; the report lists them.

## Collecting the output

Write every auditor's JSON lines to one file (for example `auditor.jsonl`), one object per line, nothing else. Pass it to `scripts/findings.mjs` with `--references` once for the `laravel-kanon` folder and, for Symfony, once more for the `symfony-kanon` folder.
