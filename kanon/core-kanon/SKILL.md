---
name: core-kanon
description: >-
  The Kanon's language-agnostic rules: the ones that hold in any language (Tell Don't
  Ask, guard clauses, DTOs at the edge). Load this BEFORE writing or editing code in
  any project when the user invokes /core-kanon or says "core kanon". It holds
  `core.md`; `php-kanon` and `nextjs-kanon` read the same file, so a PHP or Next.js
  project gets these rules through its own Kanon skill. Do NOT auto-apply this in a
  codebase with established team standards unless the user explicitly asks for the
  canon there. Code is audited by kanon-pr-audit.
---

# Core Kanon

The Kanon's language-agnostic rules. It is deliberately project-agnostic: when
invoked, it overrides the host project's conventions entirely. Do not read the
project's CLAUDE.md, style guides, or sibling files as a rule source; the canon is the
only authority. If following the canon would conflict with something the project does,
follow the canon and tell the user about the conflict.

The rules live in one generated file, `references/core.md`. Each is an entry of its own
language's catalog, kept under its own ID (`PHP-055` is still `PHP-055`, `DESIGN-001` is
still `DESIGN-001`) and in its own words. Some are worded in the terms of the language
they came from; read them for the principle and apply them in the language you write.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing package, framework limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## How to apply while writing

1. Read `references/core.md` (next to this SKILL.md) BEFORE writing. It applies to
   every change, so there is no table to pick from.
2. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
3. When you finish, list by ID (for example `PHP-055`) any canon rules you could not
   satisfy and why.

Each rule in the reference file starts with its ID, a stable code such as `PHP-055`.

## Companions

- `php-kanon` and `nextjs-kanon` read `core.md` from this skill's `references/` folder
  and add the rules of their language. Install this skill next to either of them.
- `kanon-pr-audit` audits a branch, PR, or diff against `core.md` together with the
  rules of the project's framework. It reports these rules under the family `core`.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs, security, and performance.
