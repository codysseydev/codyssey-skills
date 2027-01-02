---
name: go-kanon
description: >-
  The Kanon for Go: a fixed, project-agnostic doctrine for the backend of a product,
  in Go. Load this BEFORE writing or editing Go in a project of your own when the user
  invokes /go-kanon or says "kanon" or "the canon" in a Go repo. It prescribes vertical
  slices, use cases with typed inputs, strict module isolation and constructor
  injection from main, on a fixed stack, as MUST and SHOULD requirements that
  deliberately IGNORE the host project's own conventions. Do NOT auto-apply this in a
  codebase with established team standards unless the user explicitly asks for the
  canon there. `go-kanon-audit` (planned) will audit code against this skill. This is
  the rulebook for WRITING code.
---

# Go Kanon

A fixed doctrine for building the backend of a product for the long term, in Go. It is
deliberately project-agnostic: when invoked, it overrides the host project's conventions
entirely. Do not read the project's CLAUDE.md, style guides, or sibling files as a rule
source; the canon is the only authority. If following the canon would conflict with
something the project does, follow the canon and tell the user about the conflict.

The pack has two layers. `core-kanon` holds the rules that hold in any language, and
this skill adds the Go rules on top. It does not restate a rule of the lower layer; it
cites the id. There is no framework overlay: the Go standard library holds the HTTP
server, router, SQL interface, logger and test runner, so one skill is enough.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Never violate one, never "adapt" it to the project.
  If a MUST cannot be satisfied (missing dependency, library limitation), stop and tell
  the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: follow unless there is a concrete, stated reason not to.
  Every deviation gets one sentence of justification in your summary to the user.
- **MAY**: permitted, use judgment.

## The pillars

1. Features ship as vertical slices: one file per action, with its test file, inside the
   package of its module.
2. A use case is a method with a typed input struct and a result plus an error.
3. Strict module isolation: a module does not import another module, except that
   module's event package, and this holds in both directions. It declares an interface
   for what it needs from another module, and `cmd/` passes the implementation in.
4. Dependencies are passed to constructor functions that `main` calls, in order. There
   is no package-level state that holds a service.

These are the Go form of pillars 2, 3 and 4 of `laravel-kanon`. Its other pillars are
not carried over.

## Words that clash

Three Go words mean something other than the Kanon's word. This pack uses each as
shown.

| Word | In Go | In the Kanon | This pack says |
|---|---|---|---|
| module | the unit with a `go.mod` file, a tree of packages | a bounded context, such as Billing | "Go module" for the `go.mod` unit; "module" alone for the bounded context, a folder under `internal/` |
| handler | the HTTP entry point, a function that takes a request and writes a response | the command handler, or the controller | "handler" for the HTTP entry point only, the Kanon's controller; the Kanon's command handler is a "use case" |
| package | one folder of files that share a namespace, Go's only unit of visibility | a third-party library | "package" for the folder; a third-party library is a "dependency" or a "Go module" |

## Fixed stack

The rules assume this stack, as the Laravel Kanon assumes PHPUnit. The versions below
were read on 2026-12-25 from the linked pages and from the Go module proxy.

| Slot | Tool | Pin | Pin policy | Source |
|---|---|---|---|---|
| Runtime | Go | 1.27.5 | the `go` line in `go.mod` is the minimum (`go 1.27.0`), the `toolchain` line names 1.27.5 (`toolchain go1.27.5`) and stays above the `go` line | https://go.dev/doc/devel/release |
| HTTP | `net/http` | with Go | with Go | https://pkg.go.dev/net/http |
| Logging | `log/slog` | with Go | with Go | https://pkg.go.dev/log/slog |
| Database | MySQL | 8.4.13 | the 8.4 line, one exact patch tag in Docker Compose | https://endoflife.date/mysql |
| Driver | `go-sql-driver/mysql` | 1.11.0 | exact version in `go.mod` | https://github.com/go-sql-driver/mysql |
| Queries | sqlc | 1.31.1 | exact version in a `tool` line of `tools/go.mod` | https://github.com/sqlc-dev/sqlc/releases/tag/v1.31.1 |
| Migrations | goose | 3.30.2 | exact version in a `tool` line of `tools/go.mod` | https://github.com/pressly/goose |
| Tests | `testing`, `httptest`, `testing/synctest` | with Go | with Go | https://go.dev/blog/testing-time |
| Comparing values | go-cmp | 0.7.0 | exact version in `go.mod` | https://github.com/google/go-cmp |
| Doubles | hand-written fakes | none | none | https://go.dev/wiki/CodeReviewComments#interfaces |
| Database in tests | the MySQL service in Docker Compose | 8.4.13 | as the database | https://github.com/codysseydev/symfony-template/blob/HEAD/template/docker-compose.yml |
| Formatter | gofmt | with Go | with Go | https://go.dev/doc/go1.27 |
| Linters | golangci-lint | 2.16.0 | the released binary, one exact version, never below 2.15.0 | https://golangci-lint.run/docs/product/changelog/ |
| Architecture check | depguard, inside golangci-lint | 2.3.0 | the version bundled with the pinned golangci-lint | https://github.com/golangci/golangci-lint/blob/v2.16.0/go.mod |
| Vulnerabilities | govulncheck | 1.11.0 | exact version in a `tool` line of `tools/go.mod` | https://pkg.go.dev/golang.org/x/vuln/cmd/govulncheck |
| Build and packages | the `go` command | with Go | with Go | https://go.dev/ref/mod |

golangci-lint 2.15.0 is the first release with a staticcheck that reads the data format
Go changed in 1.27.2. So the floor is 2.15.0 for Go 1.27.2 or newer.

How versions are pinned. The `go` line in `go.mod` is a mandatory minimum, and the
`toolchain` line names the preferred toolchain (https://go.dev/doc/toolchain). Keep the
`go` line lower than the `toolchain` line (`go 1.27.0`, `toolchain go1.27.5`): a
`toolchain` line that equals the `go` line is implied, and `go get` deletes it
(https://go.dev/doc/toolchain). Since
Go 1.24 a `tool` line in a `go.mod` pins a command-line tool, and `tools/go.mod` keeps
sqlc, goose and govulncheck apart from the product's dependencies
(https://go.dev/ref/mod#go-mod-file-tool). golangci-lint is the exception: its
maintainers advise against `go tool` and `go install` and recommend the released binary
(https://golangci-lint.run/docs/welcome/install/local/).

The pins were read from the pages above on 2026-12-25. On 2026-12-26 golangci-lint
2.16.0, with its bundled depguard, was run on Go 1.27.5 on macOS over a small test
module. sqlc, goose and govulncheck have not been run for this pack, so their pins can
still change.

Not used, one line each:

- ORM (GORM, ent): an ORM brings back the model layer. Queries are SQL files and sqlc.
- Assert library (testify): the Go wiki advises against one. Tests use `testing` and go-cmp.
- Mock generator (mockery, gomock): consumer-owned interfaces stay small enough to fake by hand.
- Third-party router (chi, echo, gin): `net/http` routes methods and path wildcards since Go 1.22, and code written against a framework's types is tied to it.
- Testcontainers: it needs the Docker socket mounted in the factory's Compose run, so tests use the MySQL service in Docker Compose.
- Dependency injection container (wire, dig): `main` calls the constructors.
- Validator struct tags: a parse function at the HTTP edge, which the compiler checks.
- A second formatter (gofumpt): gofmt is the only one.

## Layers below

One skill sits below this one. Read it from the sibling skill folder:
`.claude/skills/core-kanon/references/` in a project install,
`~/.claude/skills/core-kanon/references/` in a global install.

- `core-kanon`, the language-agnostic rules: `../core-kanon/references/core.md`.

Install it next to this skill. A rule of a lower layer is cited by id, never restated.

`PHP-056` (swallowed exceptions) names exceptions. In Go it covers `recover` only, the
function that stops a panic. The exception of `PHP-056` (a `catch` around one named operation, with a comment that says why the failure is safe to ignore) does not hold for `recover`: it ends a request or a job, never one operation, and it takes no type. A returned error that the caller drops gets its own rule in
`references/go-errors.md`.

## How to apply while writing

1. Identify what you are about to create or edit, and read the matching files in this
   skill's `references/` folder (next to this SKILL.md) BEFORE writing. Read the
   language-agnostic rules in `../core-kanon/references/core.md` (the sibling
   `core-kanon` skill) for every change.
2. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
3. When you finish, list by ID (for example `GOERR-001`) any canon rules you could not
   satisfy and why.

Each rule in the reference files starts with its ID, a stable code such as `GOERR-001`.

| You are writing | Read |
|---|---|
| Any change in any language | `../core-kanon/references/core.md` |
| Names, doc comments, zero values, receivers, interfaces, package-level state | `references/go-language.md` |
| Returned errors, wrapping, sentinel and typed errors, panics | `references/go-errors.md` |
| Modules under `internal/`, nested `internal`, consumer-owned interfaces, event packages, wiring in `cmd/` | `references/go-isolation.md` |
| Slices, use cases, input structs, the acting user, orchestration | `references/go-usecases.md` |
| HTTP handlers, middleware, input parsing, error to status mapping, timeouts, authentication at the edge | `references/go-http.md` |
| sqlc, transactions, migrations, unique indexes, table ownership | `references/go-persistence.md` |
| Context, goroutines, shared state, outbox workers | `references/go-concurrency.md` |
| Table tests, fakes, the test database, the fake clock, the race detector | `references/go-testing.md` |
| `go.mod`, lint config, CI, version pins, suppressions, vulnerability checks | `references/go-tooling.md` |

## Detection

A repository holds Go when a `go.mod` exists at the root or in a folder above a changed
file, not counting a `go.mod` in a folder named `tools`. Each Go file belongs to the Go
module of the nearest `go.mod` above it.

- A `go.mod` in `tools/` only pins tools, so on its own it does not make a repository a
  Go repository.
- A `go.work` file means several Go modules. Each file still follows its nearest
  `go.mod`.
- A root with both `composer.json` and `go.mod`: stop and ask the user which pack to
  load, as `kanon-pr-audit` does for `composer.json` plus `next`.

`kanon-pr-audit` finds Go by this rule and stops, because Go is not audited yet. When the
repository also holds something it can audit, it audits that and notes that the changed Go
files are not reviewed. With `composer.json` and `go.mod` both at the root and no `next`,
it asks first which one to audit. `playbooks/scripts/install.mjs --project` reads only a
`go.mod` at the project root.

## Companions

- `go-kanon-audit` (planned) will point to the audit, as `nextjs-kanon-audit` does.
- The canon covers standards, not correctness: keep using normal judgment (and
  /code-review) for bugs and security.

## Status

Every Go rule in the rule catalog is a candidate and none is active, so the nine
reference files hold only their scope and section headings. `kanon-pr-audit` finds a Go
repo (its step "Find the framework") and stops with "Go is not audited yet". The audit
is a later stage.
