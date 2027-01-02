# The project overlay

The overlay is `.ai/kanon.yml` plus prose rule files in `.ai/rules/project/`. No file, or a file with no `mode:` key, means canon-first. This skill writes only `mode: project-first`, and the checker refuses `canon-first`. It also writes `ai_policy: required`, which marks a client repo for the factory's AI policy check; `mode` only sets which rule wins, and `ai_policy` is the only client marker in the file. The checker accepts the key and does not require it, and `required` is its only allowed value. The file may also hold `runtime: <value>`, which switches the runtime families of a worker runtime on in the audits (Octane on Swoole, RoadRunner or FrankenPHP, Symfony or Laravel on FrankenPHP). This skill never writes it, and `place-overlay.py place` keeps a `runtime` line that the committed overlay already has when the new overlay has none, so a rerun does not delete the owner's key. A project has one key, so one runtime. When the repo shows a worker-runtime signal (a `laravel/octane` package, a FrankenPHP image or Caddyfile, a `frankenphp_handle_request()` call, a Swoole or RoadRunner server in a Dockerfile), say in the standards report which value looks right and which signal shows it, and say when the repo cannot tell worker from classic mode; the owner adds the key. The signal table is `kanon-pr-audit/references/runtime-signals.md` in the codyssey-skills repo. The schema is `kanon-yml.schema.json` in this folder. `scripts/check-overlay.py` enforces it.

```yaml
# Written by standards-discovery. The standards report names the commit it read.
mode: project-first
ai_policy: required
overlay:
  - id: ORCH-011
    effect: adopt
    evidence:
      - .php-cs-fixer.dist.php:9
  - id: ORCH-008
    effect: 'off'
    evidence:
      - CLAUDE.md:12
  - id: TEST-003
    effect: change
    rule: .ai/rules/project/testing.md
    evidence:
      - CLAUDE.md:7
```

The file may also hold `database: mysql` or `database: postgresql`, which switches the database rules of that engine on in the audits of a Laravel, Symfony, plain PHP, Node or NestJS project, and `small_tables:`, a list of the tables those rules may treat as small. Every other table that exists in production counts as large. A person sets both keys; no file of the repository switches `database` on, and this skill writes neither. `place-overlay.py place` keeps those the committed overlay already has when the new overlay has none, as it does for `runtime`. The audits read the keys at the base of a pull request, so a pull request that adds one is audited without it.

```yaml
database: postgresql
small_tables:
  - plans
  - public.roles
```

The file may also hold `kanon_sha`, the codyssey-skills commit whose rules the project was written against. It is optional. A person adds it. The value is the sha in the `.installed-sha` in the folder of the installed `kanon-pr-audit` skill. For a `--project` install, it is the sha the installer prints. This skill never writes it, and `place-overlay.py place` keeps it as it does the keys above. Always quote it, because a sha can start with a digit or look like a number. No audit result changes because of it.

```yaml
kanon_sha: '0123456789abcdef0123456789abcdef01234567'
```

## Naming a Kanon rule

One entry names one Kanon rule by its catalog ID, for example `ORCH-011` or `TEST-003`. The ID must exist in `kanon/catalog/<family>.json`. Two entries for the same ID fail.

One convention can match rules in several families, for example a rule about injected clocks in `php-core` and one in `symfony-di`. Write one overlay entry per rule ID, and one report row per rule ID, each with its own `evidence` list that shows the convention for that rule. The evidence may repeat the same lines in each entry. Never name two IDs in one entry, and never leave a matching rule without its entry because another entry already covers the convention: the effect can differ per rule (`adopt` for one, `change` for another), and `Silent on` counts a family as covered only by an entry of its own.

A family without a catalog file has no IDs, so its rules cannot be named yet. The checker says which family it is.

## Effects

- `adopt`: the project already does what the rule says. No `rule`.
- `change`: the project does something else for the same concern. It needs `rule`, a path under `.ai/rules/project/` that exists in the work folder.
- `off`: the project does not follow the rule and has no replacement. No `rule`.

A convention the Kanon has no rule for is not an overlay entry. It gets a `project-only` row in the report. When the code shows it and nothing writes it down, put it in a prose rule file.

## Evidence

`evidence` lists one or more `path:line` or `path:line-line` items in the client repo. Each must point at a non-blank line at `Read at` and must also appear in the citations of the entry's row in the report. A path may hold spaces, so quote the YAML value then. A path holds no `:` and no backtick.

## Quoting

The file is read by a strict subset parser, and by other YAML readers in the client's tools. The subset gives every reader the same values.

- `mode:` and `overlay:` sit at column 0, `mode:` once. `overlay:` has at least one item: YAML readers take a bare `overlay:` as null, not as an empty list. Items are `  - key: value`, keys `    key: value`, list items `      - value`. Spaces only, no tabs. Full-line `#` comments are fine.
- `small_tables:` is a plain list: nothing after the key, at least one item, each `  - name`. A name is letters, digits, `_` and `$`, with an optional schema prefix (`public.roles`), and stands once. Quote a name that starts with a digit, holds a `$` or is one of the words below, such as `'2fa_codes'` or `'on'`.
- A value is a plain word with no spaces, no `: ` and no ` #`, or a single-quoted string (`''` for a quote, backslashes literal), or a double-quoted string whose only escapes are `\"` and `\\`. Other escapes differ between YAML versions, so use a single-quoted string.
- Lines end with `\n` (or `\r\n`). U+0085, U+2028, U+2029 and a lone carriage return are refused anywhere, comments included: some YAML readers break lines on them and others do not. So is any character outside YAML's printable set (control characters such as NUL, form feed or DEL).
- Quote `off`, `on`, `yes`, `no`, `true`, `false`, `y`, `n`, `null` and `~`. Some YAML readers turn a plain `off` into a boolean. The parser stops on the plain form and names the line.
- Quote anything with a space, a colon followed by a space, or a hash after a space.

## Prose rule files

`.ai/rules/project/<topic>.md`, with `paths:` frontmatter that lists at least one glob. Each `change` entry's `rule` is one of these files.

```markdown
---
paths:
  - "tests/**"
---

# Testing (project rules)

- Test method names **MUST** start with `test_` and use snake_case. Source: `CLAUDE.md:7`. Changes TEST-003, the Kanon's `it_` prefix rule.
```

State the rule, name the source line, and name the Kanon rule ID it changes when there is one.
