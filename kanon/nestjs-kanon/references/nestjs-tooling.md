---
paths:
  - 'package.json'
  - 'tsconfig*.json'
  - 'nest-cli.json'
  - '.oxlintrc.json'
  - 'vitest.config.*'
---

# NestJS: tooling

What `nest new` generates measured against the canon: TypeScript and decorator metadata, the build, lint and format.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## What `nest new` generates

Draft for review, for #288: `nest new` wires `@nestjs/observe` into `AppModule` and `main.ts` and writes a NestJS Observe section into `AGENTS.md` by default (seen on 2026-12-19 with `@nestjs/cli` 12.0.15). The canon does not require a hosted product: row 33 of the upstream clash list is dropped. Proposed rule: NestJS Observe is a project choice, so a project that has not chosen it removes what `nest new` generated for it (the module in `AppModule`, the `instrument` call in `main.ts` and the dependency). Proposed keyword: **SHOULD**. The alternative is a note that the pack neither requires nor removes it. The owner decides.

## TypeScript and decorator metadata

## Build

## Lint and format
