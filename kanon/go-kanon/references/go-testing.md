---
paths:
  - '**/*.go'
  - '**/migrations/**/*.sql'
  - '**/testdata/**'
  - '.factory/recipe.yml'
  - '.github/**'
  - '**/scripts/**'
  - '**/*.sh'
  - '**/Makefile'
  - '**/docker-compose*.y*ml'
  - '**/compose*.y*ml'
---

<!-- Generated from kanon/catalog/go-testing.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Go testing

Tests in a Go backend: table tests, fakes, the test database, the fake clock and the race detector.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the golangci-lint linter, compiler error, `go vet` check or test for a rule, where one exists.

## What to test

## Table tests

## Fakes

## The test database

## The fake clock

## The race detector
