---
name: nextjs-kanon-audit
description: >-
  Pointer only. The Kanon audit moved to kanon-pr-audit. Use this skill only when the
  user types /nextjs-kanon-audit, and then run kanon-pr-audit instead. Do not use it
  for any other request.
---

# Next.js Kanon audit (moved)

The audit is now `kanon-pr-audit`. It covers Next.js App Router apps as well as Laravel
and Symfony, runs canon-first or project-first depending on `mode` in `.ai/kanon.yml`,
and writes its findings as JSON. Run `kanon-pr-audit` instead of this skill, and install
it next to `nextjs-kanon`. If `kanon-pr-audit` is not installed, copy `kanon/kanon-pr-audit`
from codysseydev/codyssey-skills next to `nextjs-kanon`, into `.claude/skills/` or
`~/.claude/skills/`.

This folder is kept so existing installs and the project templates that call
`/nextjs-kanon-audit` keep working. It will be removed in a later issue.
