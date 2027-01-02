---
name: vue-kanon-audit
description: >-
  Pointer only. The Kanon audit is kanon-pr-audit. Use this skill only when the user
  types /vue-kanon-audit, and then run kanon-pr-audit instead. Do not use it for any
  other request.
---

# Vue Kanon audit

The audit is `kanon-pr-audit`. It covers Vue and Nuxt apps as well as Laravel, Symfony, plain PHP,
Next.js, Node.js and NestJS, runs canon-first or project-first depending on `mode` in `.ai/kanon.yml`, and
writes its findings as JSON. Run `kanon-pr-audit` instead of this skill, and install it next to
`core-kanon`, `typescript-kanon`, `vue-kanon` and, for Nuxt, `nuxt-kanon`. If `kanon-pr-audit` is
not installed, copy `kanon/kanon-pr-audit` from codysseydev/codyssey-skills next to `vue-kanon`,
into `.claude/skills/` or `~/.claude/skills/`. One pointer covers Vue and Nuxt.

No `vue-kanon` or `nuxt-kanon` rule is active yet, so the audit reads the shared TypeScript and core
rules on a Vue or Nuxt app and reports the files of the Vue and Nuxt families as not covered.
