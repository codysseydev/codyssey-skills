---
paths:
  - '**/*.vue'
  - '**/*.ts'
---

<!-- Generated from kanon/catalog/vue-design.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Vue design principles

Design principles for the code of a Vue 3 app, with or without Nuxt 4: one job per layer, one table for the moves of a status, composition through slots, imports that point one way, and display arrays that are only output.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule, or the sheet's check idea for a rule, where one exists.

Two design rules hold here through `core-kanon`: DESIGN-001 (tools, not rules) and DESIGN-011 (guard clauses). Eleven more come from `typescript-kanon`, TSDESIGN-001 to TSDESIGN-011: VDESIGN-006 says what they mean in Vue code and covers them in `.vue` files.

## Layers, composition and imports

## Shared TypeScript design rules

## Considered and not proposed

- Branded id types, a small form of the value object in TSDESIGN-005: the ids are opaque strings used for URLs and display, so the payoff is low.
- A repository or adapter layer over the API client: the services are already that boundary (VDESIGN-001), and adding one would be the "chain of the same fields" trap of DESIGN-001 (The Repository Pattern <https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-repository-pattern>).
- Factory classes: a frontend object rarely needs services plus a runtime choice to construct.
