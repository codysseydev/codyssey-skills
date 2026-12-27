---
name: php-kanon
description: >-
  The Kanon's framework-agnostic PHP rules. Load this BEFORE writing or editing PHP
  in any project when the user invokes /php-kanon, says "php kanon", or asks for the
  canon in a plain PHP project (a library, a CLI, a Slim or Laminas app). It holds
  `php-core.md`, `reliability.md`, `domain-correctness.md` and `php-security.md`;
  `laravel-kanon` and `symfony-kanon` read `php-core.md` and `reliability.md` for
  their frameworks. Do
  NOT auto-apply this in a codebase with established team standards unless the
  user explicitly asks for the canon there. PHP code is audited by
  kanon-pr-audit.
---

# PHP Kanon

The Kanon's framework-agnostic PHP rules. It is deliberately project-agnostic: when
invoked, it overrides the host project's conventions entirely. Do not read the
project's CLAUDE.md, style guides, or sibling files as a rule source; the canon is the
only authority. If following the canon would conflict with something the project does,
follow the canon and tell the user about the conflict.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching files in this
   skill's `references/` folder (next to this SKILL.md) BEFORE writing. Read
   `references/php-core.md` for every production class, and the language-agnostic rules
   in `../core-kanon/references/core.md` (the sibling `core-kanon` skill) for every change.
2. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
3. When you finish, list by ID (for example `PHP-001`) any canon rules you could not satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `PHP-001`.

| You are writing | Read |
|---|---|
| Any production PHP class (applies to every change) | `references/php-core.md` |
| Batch imports, bulk jobs | `references/reliability.md` |
| Money, time, scarce capacity, retried requests, late events (candidate rules only, none active yet) | `references/domain-correctness.md` |
| Access codes and tokens, redirects, card data, logging (candidate rules only, none active yet) | `references/php-security.md` |
| Any change in any language (applies to every change) | `../core-kanon/references/core.md` |

## Companions

- `kanon-pr-audit` audits a branch, PR, or diff against these same references.
- `laravel-kanon` and `symfony-kanon` add framework rules on top. Both read
  `php-core.md` and `reliability.md` from this skill's `references/` folder.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs, security, and performance.
