---
paths:
  - 'app/**'
  - 'layers/*/app/**'
---

<!-- Generated from kanon/catalog/nuxt-data.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Nuxt data

How a Nuxt app loads data and renders it. Nuxt renders a page twice: first on the server, which writes the HTML and the payload (the data that the server loaded, put into the page), then in the browser, where Vue hydrates the HTML (takes it over without building it again). By default Nuxt creates a page anew when a path parameter changes and keeps it when only the query changes. This file covers `useFetch`, `useAsyncData`, `$fetch`, `useState`, cache keys, the payload, browser-only code, and loading and error states. Which route is rendered where (`ssr: false`, `routeRules`) is not decided here. The rules also hold on a route with `ssr: false`, so that the route can change its mode later.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule, or the sheet's check idea for a rule, where one exists.

## Initial data

## Events and mutations

## Shared state

## Payload and cache keys

## Browser-only code and hydration

## Loading, empty and error states
