---
paths:
  - '**/*.vue'
  - '**/*.css'
  - '**/*.scss'
  - '**/*.ts'
  - '**/index.html'
  - '**/public/**'
  - 'app/**'
  - 'nuxt.config.*'
---

<!-- Generated from kanon/catalog/vue-ui.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Vue UI, accessibility and page metadata

Styling tokens, responsive layout, focus and keyboard, live regions and announcements, forms, images, links, and page metadata, written for Vue 3 single-file components with `<script setup lang="ts">`, with or without Nuxt 4.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule, or the sheet's check idea for a rule, where one exists.

A rule with a `Condition:` line applies only when that condition holds: the Tailwind rules when `package.json` lists `tailwindcss` 4, and the head tag rules when pages are rendered on a server or at build time.

## Tailwind and design tokens

## Responsive design

## Accessibility

## Components and primitives

## Links and navigation

## Forms

## Images and assets

## Page metadata

## What is NOT a violation

- A corner radius outside the roles of VUI-002 in an email template (VUI-001).
- The keyword colors `white`, `black`, `transparent` and `current` (VUI-005).
- `min-h-screen` on an inner block that must not follow the toolbar (VUI-014).
- Two copies of one element shown and hidden with `display: none` or `v-show` (VUI-017).
- A control that resets its own label after a short delay, such as a copy button (VUI-031).
- `window.open` inside the `openExternal` helper itself (VUI-044).
- A plain `<a>` kept on purpose with a comment that says why, such as one whose click handler toggles a panel (VUI-045).
- `router.push` after a submit, a sign-in or another action (VUI-046).
- On an embargoed teaser page: a self-canonical URL, `og:type` `website` while published pages use `article`, no JSON-LD, and an image `alt` equal to the title (VUI-056).
