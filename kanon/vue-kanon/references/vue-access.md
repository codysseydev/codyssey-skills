---
paths:
  - 'src/lib/**'
  - 'src/router/**'
  - 'src/composables/**'
  - 'src/stores/**'
  - 'src/services/**'
  - 'app/middleware/**'
  - 'index.html'
  - 'vite.config.ts'
  - 'nuxt.config.*'
---

<!-- Generated from kanon/catalog/vue-access.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Vue access, security and privacy

Redirects and URLs from the API, the auth session and route guards, gated content, security headers, scripts and secrets in the page, and consent and privacy, for Vue 3 with or without Nuxt.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule, or the sheet's check idea for a rule, where one exists.

## Redirects and URLs

## Auth session and route guards

## Gated content

## Headers, scripts and secrets

## Consent and privacy

## What is NOT a violation

- A constant literal path in a `?redirect=` value, such as `/dashboard`: VACCESS-002 covers values built from user or token input.
- A client guard that checks the auth state and also relies on the API answering 401: the guard is UX (VACCESS-007).
- Tests that call `localStorage.clear()` or `sessionStorage.clear()` (VACCESS-008).
