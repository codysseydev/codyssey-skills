---
paths:
  - '**/go.mod'
  - '**/go.sum'
  - '**/go.work'
  - '**/.golangci.y*ml'
  - '**/kanon.golangci.yml'
  - '**/sqlc.yaml'
  - '**/.env.example'
  - '**/docker-compose*.y*ml'
  - '**/compose*.y*ml'
  - '**/Dockerfile*'
  - '.factory/recipe.yml'
  - '.github/**'
  - '**/scripts/**'
  - '**/*.sh'
  - '**/*.go'
  - '**/Makefile'
  - '**/tools/**'
---

# Go tooling and CI

Dependencies, config and tooling of a Go backend: version pins, CI gates, lint suppressions, secrets in configuration and the vulnerability check.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the golangci-lint linter, compiler error, `go vet` check or test for a rule, where one exists.

## Pins

## Gates

## Suppressions

## Secrets in configuration

## Vulnerability check
