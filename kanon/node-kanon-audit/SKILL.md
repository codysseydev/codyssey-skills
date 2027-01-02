---
name: node-kanon-audit
description: >-
  Pointer only. The Kanon audit is kanon-pr-audit. Use this skill only when the user
  types /node-kanon-audit, and then run kanon-pr-audit instead. Do not use it for any
  other request.
---

# Node Kanon audit

The audit is `kanon-pr-audit`. It covers Node.js backends, NestJS apps and TypeScript packages
as well as Laravel, Symfony, plain PHP and Next.js, runs canon-first or project-first
depending on `mode` in `.ai/kanon.yml`, and writes its findings as JSON. Run
`kanon-pr-audit` instead of this skill, and install it next to `core-kanon`,
`typescript-kanon`, `node-kanon` and, for a NestJS app, `nestjs-kanon`. If `kanon-pr-audit`
is not installed, copy `kanon/kanon-pr-audit` from codysseydev/codyssey-skills next to
`node-kanon`, into `.claude/skills/` or `~/.claude/skills/`.

A package that lists `@nestjs/core` gets a run and a report of its own, unless it is a
Next.js, Vue or Nuxt app.
