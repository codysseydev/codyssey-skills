---
name: typescript-kanon
description: >-
  The Kanon's shared TypeScript rules: the ones that hold in any TypeScript codebase
  (strict mode, no `any`, a `switch` that ends in a `never` check, `import type`).
  `node-kanon` (planned) and `nextjs-kanon` (once #273 lands) read its `references/`
  folder, so a Node or Next.js project gets these rules through its own Kanon skill.
  Load it alone with /typescript-kanon BEFORE writing or editing TypeScript in a project
  of your own. It sits above `core-kanon`, the language-agnostic rules. Do NOT
  auto-apply this in a codebase with established team standards unless the user
  explicitly asks for the canon there. The audit that checks code against the Kanon is
  kanon-pr-audit.
---

# TypeScript Kanon

The Kanon's shared TypeScript layer. It holds the rules that hold in any TypeScript
codebase but not in every language: strict mode, no `any`, a `switch` over a union that
ends in a `never` check, type-only imports. It is deliberately project-agnostic: when
invoked, it overrides the host project's conventions entirely. Do not read the project's
CLAUDE.md, style guides, or sibling files as a rule source; the canon is the only
authority. If following the canon would conflict with something the project does,
follow the canon and tell the user about the conflict.

The rules are copied from `nextjs-kanon` under new ids and reworded where they named
the Next.js stack. They are prose, not catalog entries. `references/index.md` holds the
id scheme and the extraction map: for each `nextjs-kanon` rule, whether it is taken
here, goes to `core-kanon` or stays in `nextjs-kanon`.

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
   skill's `references/` folder (next to this SKILL.md) BEFORE writing. Read the
   language-agnostic rules in `../core-kanon/references/core.md` (the sibling
   `core-kanon` skill) for every change.
2. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
3. When you finish, list by ID (for example `TS-001`) any canon rules you could not
   satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `TS-001`.

| You are writing | Read |
|---|---|
| Any change in any language | `../core-kanon/references/core.md` |
| Types, `tsconfig` flags, type assertions, API response types, a `switch` over a union | `references/ts-types.md` |
| Tests, mocks, test state, what a change ships with | `references/ts-tests.md` |
| Functions that hold rules, mappers, error handling, a lookup table, a function's parameters | `references/ts-design.md` |
| `package.json`, CI workflows, lint config, scripts, Node version pins | `references/ts-tooling.md` |

## Who reads it

`node-kanon` (planned) and `nextjs-kanon` (once #273 lands) read this skill's
`references/` folder from the sibling skill folder:
`.claude/skills/typescript-kanon/references/` in a project install,
`~/.claude/skills/typescript-kanon/references/` in a global install. Install it next to
`core-kanon` and the skill that reads it.

This layer sits above `core-kanon`. A rule that holds in any language lives in
`core-kanon`'s `core.md`; a rule here cites its id and does not restate it.

## Status

The four reference files hold their scope and section headings. The rule entries are
written in a later change; until then the files have none, and the map in
`references/index.md` says which `nextjs-kanon` rule each file will take.

## Companions

- `core-kanon` sits below this skill and holds the rules that hold in any language.
- `kanon-pr-audit` is the audit that checks code against the Kanon. This layer is prose
  outside the catalog, so the audit does not read it yet; the rules reach the audit when
  the layer joins the catalog.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs and security.
