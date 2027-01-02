---
paths:
  - 'app/**'
  - 'app.vue'
  - 'pages/**'
  - 'layouts/**'
  - 'components/**'
  - 'composables/**'
  - 'assets/**'
  - 'server/**'
  - 'nuxt.config.*'
  - 'layers/*/app/**'
  - 'layers/*/server/**'
  - 'layers/*/nuxt.config.*'
---

<!-- Generated from kanon/catalog/nuxt-page.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Nuxt pages: fonts, links, images, head tags and server handlers

Page rules that need a Nuxt module or a Nuxt built-in: fonts, link prefetch, images, head tags, structured data, and the caller check of a server handler. A rule that also holds in plain Vue is in `vue-ui.md` of `vue-kanon`.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule, or the sheet's check idea for a rule, where one exists.

A rule with a `Condition:` line applies only when that condition holds: the font and image rules when the module is installed, and most head tag rules when pages are rendered on a server or at build time.

## Fonts

## Links

## Images

## Page metadata

## Structured data

## Server handlers

## What is NOT a violation

- A monospace font stack for code, and a font set on a generated image (NUXTPAGE-001).
- `<img>` in a test file or a mock (NUXTPAGE-003).
- A hand-written `useSeoMeta` call on a noindex page that is not embargoed; an embargoed page uses the teaser builder (NUXTPAGE-007, VUI-056).
- A handler that is public on purpose, such as sign-in or a contact form, with a comment that says so (NUXTPAGE-011).
