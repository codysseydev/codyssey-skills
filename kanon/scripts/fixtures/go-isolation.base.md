---
paths:
  - '**/*.go'
  - '**/*.sql'
  - '**/sqlc.yaml'
---

# Go isolation

Module boundaries in a Go backend: modules under `internal/`, nested `internal`, consumer-owned interfaces, event packages and wiring in `cmd/`.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the golangci-lint linter, compiler error, `go vet` check or test for a rule, where one exists.

## Modules under internal

## Nested internal

## Consumer-owned interfaces

## Vendor gateways

## Event packages

## Wiring in cmd
