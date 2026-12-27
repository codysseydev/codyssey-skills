---
name: node-kanon-audit
description: >-
  Pointer only. The Kanon audit is kanon-pr-audit. Use this skill only when the user
  types /node-kanon-audit, and then run kanon-pr-audit instead. Do not use it for any
  other request.
---

# Node Kanon audit

The audit is `kanon-pr-audit`. It covers Node.js backends and TypeScript packages as well as
Laravel, Symfony, plain PHP and Next.js, runs canon-first or project-first depending on
`mode` in `.ai/kanon.yml`, and writes its findings as JSON. Run `kanon-pr-audit` instead of
this skill, and install it next to `core-kanon`, `typescript-kanon` and `node-kanon`. If
`kanon-pr-audit` is not installed, copy `kanon/kanon-pr-audit` from
codysseydev/codyssey-skills next to `node-kanon`, into `.claude/skills/` or
`~/.claude/skills/`.

NestJS packages are not audited yet: the audit does not read the rules of `nestjs-kanon` (#289).
