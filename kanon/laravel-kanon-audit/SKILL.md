---
name: laravel-kanon-audit
description: >-
  Pointer only. The Kanon audit moved to kanon-pr-audit. Use this skill only when the
  user types /laravel-kanon-audit, and then run kanon-pr-audit instead. Do not use it
  for any other request.
---

# Kanon audit (moved)

The audit is now `kanon-pr-audit`. It covers Laravel and Symfony, runs canon-first
or project-first depending on `mode` in `.ai/kanon.yml`, and writes its findings as
JSON. Run `kanon-pr-audit` instead of this skill, and install it next to
`laravel-kanon` (and `symfony-kanon` for Symfony apps).

This folder is kept so existing installs and the project templates that call
`/laravel-kanon-audit` keep working. It will be removed in a later issue.
