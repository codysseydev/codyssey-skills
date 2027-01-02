---
paths:
  - 'server/**'
  - 'shared/**'
  - 'app/**'
  - 'nuxt.config.*'
  - '.env.example'
  - 'layers/*/server/**'
  - 'layers/*/shared/**'
  - 'layers/*/app/**'
  - 'layers/*/nuxt.config.*'
---

<!-- Generated from kanon/catalog/nuxt-server.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Nuxt server

The `server/` folder of a Nuxt app, which Nitro runs: routes, validation, runtime config, repositories, imports, the boundary with `app/` and `shared/`, server middleware, Nitro plugins and cached functions. Nitro is the server engine inside Nuxt. The handlers are written with `defineEventHandler`, the auto-imported function of h3, the HTTP layer of Nitro 2. The rules for `server/` apply only where the folder exists: a frontend-only app may have none.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule, or the sheet's check idea for a rule, where one exists.

## Routes

## Validation

## Runtime config

## Repositories

## Imports

## App, server and shared code

## Middleware and plugins

## Cached functions
