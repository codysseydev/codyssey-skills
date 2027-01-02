# Go Kanon: index

The rule files of `go-kanon`, the id scheme, the format every rule entry follows, the names rules may cite and the id map.

## Source

The pack's rules are written for a Go backend that uses the standard library for HTTP, logging and tests. Each rule has its own id and names its origin in a `From:` line: the Kanon rule it is the Go form of (from `core-kanon`, `laravel-kanon`, `symfony-kanon`, `php-kanon` or a Next.js family), or `new`. The rule files hold their section headings until rules are written.

## Layers

`go-kanon` is layer 2. It sits above `core-kanon` (layer 1). There is no layer above it.

A rule of a lower layer is cited by its id and never restated here. Where a lower rule needs a Go form, the entry that cites it adds one line saying what the rule means in Go. `PHP-056` is the first case: in Go it covers `recover` only, and a dropped returned error gets its own rule in `go-errors.md`.

## Files and id prefixes

Ids are `<PREFIX>-<NNN>`, numbered from 001 within each file. A rule that is added later takes the next free number and stands in the section where it belongs, so the numbers do not always follow the order of the text. The prefixes match `^[A-Z]+$` and collide with no prefix of the Kanon catalog (`kanon/catalog/families.json`), `nextjs-kanon`, `typescript-kanon` (`TS`, `TSTEST`, `TSDESIGN`, `TSTOOL`), `node-kanon` or `nestjs-kanon`. `GOMOD`, `GOSEC` and `GOARCH` are not used: they read as `go.mod`, as the name of a linter and as a Go environment variable.

| file | family | prefix | holds |
|---|---|---|---|
| `go-language.md` | `go-language` | `GOLANG` | names, doc comments, zero values, receivers, when an interface is allowed, no package-level state, no `init` work |
| `go-errors.md` | `go-errors` | `GOERR` | returned errors, wrapping, sentinel and typed errors, translation at a boundary, panics |
| `go-isolation.md` | `go-isolation` | `GOISO` | modules under `internal/`, nested `internal`, consumer-owned interfaces, event packages, wiring in `cmd/` |
| `go-usecases.md` | `go-usecases` | `GOCASE` | slices, use case shape, input structs, the acting user, orchestration |
| `go-http.md` | `go-http` | `GOHTTP` | thin HTTP handlers, middleware, input parsing, error to status mapping, timeouts, authentication at the edge |
| `go-persistence.md` | `go-persistence` | `GOPERS` | sqlc, transactions, migrations, unique indexes, table ownership |
| `go-concurrency.md` | `go-concurrency` | `GOCONC` | context as first parameter, goroutine lifetime, shared state, outbox workers |
| `go-testing.md` | `go-testing` | `GOTEST` | table tests, fakes, test database, fake clock, race detector |
| `go-tooling.md` | `go-tooling` | `GOTOOL` | pins, gates, suppressions, secrets in configuration, vulnerability check |

Four prefixes end with an existing prefix: `GOISO` and `ISO`, `GOHTTP` and `HTTP`, `GOPERS` and `PERS`, `GOTEST` and `TEST`. A match on an id prefix therefore includes the hyphen, for example `GOTEST-`, never `GOTEST` alone.

Order within a file is prose order. A rule cites another rule by its id. An id that is reserved and never used stays reserved and is never reused for another rule.

## Entry format

Each rule is an entry of its family's catalog file (`kanon/catalog/<family>.json`), and `node kanon/scripts/catalog.mjs generate` writes the rule files from the catalog. The catalog field behind each line is in the right column.

```
  - `GOERR-001` **<title>** <rule text with its keyword in bold, such as **MUST**> (`id`, `title`, `rule`, `keyword`)
    - Condition: <the stack setting the rule assumes>                              (`condition`)
    - Why: <reason, with a neutral example>                                        (`why`)
    - Check: <linter, compiler or `go vet` check, or test>                         (`checks[].coverage`)
    - Source: <public URL>                                                         (`sources`)
    - From: <the Kanon id it is the Go form of> | new                              (`from`)
```

- The id is in a code span, the shape `kanon/kanon-pr-audit/scripts/findings.mjs` (`RULE_LINE`) reads.
- The rule text holds its keyword in bold where the sentence needs it: **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** or **MAY**. The first bold keyword in `rule` equals the `keyword` field.
- Required fields: `id`, `family`, `scope`, `keyword`, `rule`, `status`. The `scope` of a Go rule is `go`. Only `active` entries are printed. `render_notes: true` prints the sub-bullets.
- Sub-bullets come in the order `Condition`, `Why`, `Check`, `Source`, `From`. `Condition`, `Check` and `Source` appear only where the rule has one.
- A rule names no HTTP router beyond `net/http`.
- The example above is indented inside its fence. `findings.mjs` `parseRules` reads every `*.md` file in a rules folder, this one included, without tracking fences, and registers any line that starts with a dash and a code-span id as a rule. No line of this file may start that way, so the id map rows are table rows.

## Source policy

A source that is live on https://codyssey.dev/ when the rule is written cites its URL. A public documentation page cites its URL: go.dev, pkg.go.dev, google.github.io/styleguide/go, the documentation of a tool in the fixed stack, www.rfc-editor.org for the RFCs, dev.mysql.com for the MySQL documentation, www.postgresql.org for the PostgreSQL manual where a rule says what differs there, or codyssey.dev. A draft or a scheduled item that is not live yet is not cited.

Text is paraphrased and cited, never copied.

## Names rules may cite

The file and folder names of a Go backend that follows this pack:

| name | what it is |
|---|---|
| `cmd/api/main.go` | the entry point: reads configuration, wires the modules, starts and stops the server |
| `internal/<module>/` | a module folder: its public package, imported by `cmd/`, with use cases, HTTP routes and tests |
| `internal/<module>/internal/` | the private parts of a module, such as generated sqlc code |
| `internal/<module>/<module>events/` | the event types of a module: a package that imports no other module, and the only package of a module that another module may import |
| `internal/<module>/queries/` | the SQL queries of a module, read by sqlc |
| `internal/<module>/migrations/` | the goose migrations of a module |
| `sqlc.yaml` | the sqlc config, one entry per module |
| `tools/go.mod` | the Go module that pins sqlc, goose and govulncheck apart from the product's dependencies |
| `tools/vulngate/main.go` | the project's own program that runs govulncheck and lets an accepted finding pass until its last day (GOTOOL-015) |
| `tools/vulngate/accepted.txt` | the accepted findings, one line each: id, last day, reason |
| `.golangci.yml` | the project's own lint config, run on its own |
| `kanon.golangci.yml` | the generated lint config of the Kanon: a second complete file that sits beside `go.mod` and is run with `golangci-lint run -c kanon.golangci.yml` |

## Id map

One section per file. The rows come from the rule stages.

### `go-language.md`

| id | title | From |
|---|---|---|
| GOLANG-001 | Names come from the business | ARCH-002, ARCH-013, ARCH-014, ARCH-015 |
| GOLANG-002 | The docs hold a glossary | ARCH-004 |
| GOLANG-003 | A constructor names its source, a call names its arguments | DESIGN-009, DESIGN-019 |
| GOLANG-004 | No comment repeats the code | ORCH-017 |
| GOLANG-005 | Packages and exported names have a doc comment | new |
| GOLANG-006 | A closed set of values is a named type with constants | MD-017, MD-018, MD-020 |
| GOLANG-007 | A number with a meaning has a name | PHP-048 |
| GOLANG-008 | A `switch` over a closed set has no `default` | PHP-060 |
| GOLANG-009 | A map from kind to function replaces an `if` chain | DESIGN-015 |
| GOLANG-010 | A value type protects its fields | MD-024, MD-026 |
| GOLANG-011 | A constructor returns a finished value or an error | MD-025, MD-027 |
| GOLANG-012 | A slice or map is copied at a boundary | PHP-007 |
| GOLANG-013 | Money is an `int64` of minor units | MD-035 |
| GOLANG-014 | An amount carries its currency | MD-041 |
| GOLANG-015 | A type without a constructor works as its zero value | new |
| GOLANG-016 | A type answers questions about its own data | MD-028, PHP-006 |
| GOLANG-017 | One kind of receiver and one short name per type | new |
| GOLANG-018 | No interface without a consumer that needs one | SYM-003 |
| GOLANG-019 | A type that does nothing replaces nil checks | PHP-004 |
| GOLANG-020 | No stand-in for payments or authorization | PHP-062 |
| GOLANG-021 | No package-level variable holds a service | PHP-001, PHP-002, ORCH-009 |
| GOLANG-022 | A service keeps nothing between calls | PHP-061 |

### `go-errors.md`

| id | title | From |
|---|---|---|
| GOERR-001 | A returned error is not dropped | new |
| GOERR-002 | Wrap with `%w` what a caller may test for | PHP-057 |
| GOERR-003 | An expected failure is a named error | DESIGN-012 |
| GOERR-004 | A broken business rule has an error of its module | MD-032 |
| GOERR-005 | An outcome of the same flow is a returned value | MD-031 |
| GOERR-006 | A driver or vendor error stays inside the module | PHP-058 |
| GOERR-007 | A batch import goes on after a bad row | REL-001 |
| GOERR-008 | No panic for a failure that can be expected | new |

### `go-isolation.md`

| id | title | From |
|---|---|---|
| GOISO-001 | A module is one business capability | ARCH-001, ARCH-011 |
| GOISO-002 | A module imports no other module | ISO-001 |
| GOISO-003 | A test inside a module imports no other module | ISO-018 |
| GOISO-004 | A module that only reads changes nothing | ARCH-003 |
| GOISO-005 | Each module has its own value types | ISO-004 |
| GOISO-006 | Pure infrastructure may be shared | ISO-004 |
| GOISO-007 | A reference to another module is a plain id column | ISO-005 |
| GOISO-008 | Two applications share no application package | ISO-009, ISO-011 |
| GOISO-009 | Each application has its own types and side effects | ISO-010, ISO-012 |
| GOISO-010 | Private packages sit in the nested `internal/` | ISO-001 |
| GOISO-011 | The consumer defines the interface | ISO-003 |
| GOISO-012 | Data of another module is read through an interface | ISO-007 |
| GOISO-013 | A request may ask another module | ISO-015 |
| GOISO-014 | An interface has the name of its role | INT-016 |
| GOISO-015 | An interface is small | INT-009 |
| GOISO-016 | One gateway type per vendor | INT-001, INT-002, INT-004 |
| GOISO-017 | One HTTP client per vendor, built in `main` | INT-005 |
| GOISO-018 | An event is a fact, written with the change | MD-021 |
| GOISO-019 | An event is plain data in a package of its own | MD-022, MD-023 |
| GOISO-020 | An event is not a question | ISO-017 |
| GOISO-021 | Only `cmd/` joins modules | ISO-002 |
| GOISO-022 | A subcommand calls a use case | ARCH-017 |

### `go-usecases.md`

| id | title | From |
|---|---|---|
| GOCASE-001 | An action is one file with its test file | ARCH-005 |
| GOCASE-002 | The pieces of an action sit together | ARCH-006, ARCH-007 |
| GOCASE-003 | No grouping package before about ten actions | ARCH-010 |
| GOCASE-004 | No write action goes without a use case | ARCH-016 |
| GOCASE-005 | A use case does more than record an event | ISO-013 |
| GOCASE-006 | A use case coordinates, the domain decides | ORCH-001, ORCH-003 |
| GOCASE-007 | Coordination may stay in the use case | ORCH-004 |
| GOCASE-008 | A condition and its action are one method | ORCH-005 |
| GOCASE-009 | A comparison has a name | ORCH-007 |
| GOCASE-010 | A domain method may ask through an interface | MD-037 |
| GOCASE-011 | A rule function takes values, not a row | MD-040 |
| GOCASE-012 | A use case returns a typed result and an error | ORCH-020 |
| GOCASE-013 | A use case does not change state and return data to show | PHP-008 |
| GOCASE-014 | A decision does not rest on data made for display | PHP-065 |
| GOCASE-015 | No branch on the id of one row | PHP-068 |
| GOCASE-016 | A check on stored state does not run at the HTTP edge | PHP-070 |
| GOCASE-017 | An input carries no row | ORCH-043 |
| GOCASE-018 | An input has one typed field per value | ORCH-049 |
| GOCASE-027 | Input from outside HTTP has its own parse function | ORCH-025 |
| GOCASE-019 | The acting user is a field of the input | ORCH-021 |
| GOCASE-020 | A session sits behind an interface of the module | ORCH-038 |
| GOCASE-021 | The use case writes the event | ORCH-026 |
| GOCASE-022 | An audit row comes from an event | ORCH-027 |
| GOCASE-023 | Logging around a query use case sits in a wrapper | ORCH-036 |
| GOCASE-024 | A worker or subcommand repeats no use case | ORCH-048 |
| GOCASE-025 | A use case calls no other use case | PHP-064 |
| GOCASE-026 | Code under `internal/` reads neither the clock nor the environment | SYM-003 |

### `go-http.md`

| id | title | From |
|---|---|---|
| GOHTTP-001 | Each module registers its own routes | HTTP-001 |
| GOHTTP-002 | Each user intent has one route | HTTP-002 |
| GOHTTP-003 | Webhook routes sit behind a signature check | HTTP-027 |
| GOHTTP-004 | An HTTP handler parses, calls one use case and answers | ORCH-047 |
| GOHTTP-005 | An HTTP handler does not call another one | ORCH-022 |
| GOHTTP-006 | Endpoints that invite abuse have a rate limit | HTTP-007 |
| GOHTTP-007 | A wrapper adds authentication | HTTP-006 |
| GOHTTP-008 | Each write action has its own request struct and parse function | ORCH-025, HTTP-009 |
| GOHTTP-009 | A missing field is never taken for a value | HTTP-010 |
| GOHTTP-010 | A request struct can mark the fields that were sent | HTTP-033 |
| GOHTTP-011 | An unknown JSON field is refused | HTTP-011 |
| GOHTTP-012 | A date is read with a named layout | HTTP-012 |
| GOHTTP-013 | A sort or a filter goes through an allow-list | HTTP-013 |
| GOHTTP-014 | A wire word becomes a typed constant before the use case | HTTP-035 |
| GOHTTP-015 | The parse function keeps its own check of a field | HTTP-014 |
| GOHTTP-016 | The request struct is no database struct | HTTP-015 |
| GOHTTP-017 | A list endpoint has a default and a maximum limit | HTTP-036 |
| GOHTTP-018 | A malformed id is a 404 | HTTP-031 |
| GOHTTP-036 | A request body has a maximum size | new |
| GOHTTP-019 | A create answers 201, a change answers 204 | HTTP-016, HTTP-017 |
| GOHTTP-020 | Each endpoint has its own response struct | HTTP-018, HTTP-030, HTTP-023 |
| GOHTTP-021 | Success bodies have one shape | HTTP-021, HTTP-022 |
| GOHTTP-022 | An HTTP handler does not pick an error status | ORCH-024 |
| GOHTTP-023 | A conflict with the current state answers 409 | MD-034 |
| GOHTTP-024 | A vendor status is never passed on | INT-017 |
| GOHTTP-025 | A refused right is a named error that answers 403 | AUTH-004 |
| GOHTTP-026 | An error response is a problem details object | HTTP-021 |
| GOHTTP-027 | An HTTP server sets its four timeouts | new |
| GOHTTP-028 | An outbound call has a timeout and a deadline | INT-007 |
| GOHTTP-029 | Identity comes from the verified user | AUTH-001 |
| GOHTTP-030 | A lookup of owned data is scoped in the SQL | AUTH-002, AUTH-003 |
| GOHTTP-031 | The ownership check runs before any state check | AUTH-008 |
| GOHTTP-032 | A capability is a typed constant | AUTH-006 |
| GOHTTP-033 | Each surface has its own sign-in | AUTH-007 |
| GOHTTP-034 | No endpoint reveals whether an address has an account | HTTP-034 |
| GOHTTP-035 | An old webhook message is refused | HTTP-027 |

### `go-persistence.md`

| id | title | From |
|---|---|---|
| GOPERS-001 | SQL runs through the generated functions of the module | SYM-076 |
| GOPERS-002 | HTTP and the database stay in separate files | SYM-070 |
| GOPERS-003 | Each module has its own entry in `sqlc.yaml` | new |
| GOPERS-004 | A lookup that finds nothing returns a named error | ORCH-006 |
| GOPERS-005 | A shared query rule is one named query | MD-011 |
| GOPERS-006 | A use case that reads does not write | MD-015 |
| GOPERS-007 | No query per row of a list | MD-010 |
| GOPERS-008 | The totals of a report come from a grouped query | PERF-006 |
| GOPERS-009 | The database filters, sorts, limits and counts | PERF-001 |
| GOPERS-010 | A filter on a related table is a `JOIN` or an `EXISTS` | PERF-002 |
| GOPERS-011 | A query that only reads names its columns | PERF-005 |
| GOPERS-012 | Writes that belong together share a transaction | MD-036 |
| GOPERS-013 | No transaction around a use case call | MD-038 |
| GOPERS-014 | One aggregate per transaction | MD-007 |
| GOPERS-015 | A message starts as an outbox row in the same transaction | MD-042 |
| GOPERS-016 | A migration has a way back, or says why not | PERS-001 |
| GOPERS-017 | A new required column lands in three steps | PERS-012 |
| GOPERS-028 | Each module has its own goose version table | new |
| GOPERS-018 | A unique index guarantees uniqueness | PHP-059 |
| GOPERS-019 | A bulk insert does not report a duplicate | new |
| GOPERS-020 | A public id cannot be guessed by counting | MD-014 |
| GOPERS-021 | A status column, not a boolean flag | MD-019 |
| GOPERS-022 | A module changes no table of another module | ISO-006 |
| GOPERS-023 | Data of another module is kept as a copy | ISO-008 |
| GOPERS-024 | A value that never changes is copied once | ISO-016 |
| GOPERS-025 | Caching is a wrapper around the use case | ORCH-033 |
| GOPERS-026 | Cache keys and lifetimes have names | ORCH-034 |
| GOPERS-027 | A shared cache entry is the same for every user | ORCH-035 |

### `go-concurrency.md`

| id | title | From |
|---|---|---|
| GOCONC-001 | The context is the first parameter | new |
| GOCONC-002 | A context is passed on, not replaced | new |
| GOCONC-003 | No context in a struct field | new |
| GOCONC-004 | Every goroutine has an owner | new |
| GOCONC-005 | A worker stops when its context ends | new |
| GOCONC-006 | Shared state has a lock or one owner | new |
| GOCONC-007 | Effects and slow work leave the request | INT-015, ORCH-029 |
| GOCONC-008 | A mail is sent by the worker | ORCH-028 |
| GOCONC-009 | A worker learns of a message from the table | ORCH-042 |
| GOCONC-010 | A message is claimed first and sent after the commit | new |
| GOCONC-011 | A worker declares its attempts and delays | ORCH-031 |
| GOCONC-012 | A message that no retry can fix fails at once | ORCH-046 |
| GOCONC-013 | Repeated work does nothing the second time | HTTP-028 |
| GOCONC-014 | A consumer calls no other consumer | PHP-063 |

### `go-testing.md`

| id | title | From |
|---|---|---|
| GOTEST-001 | A change in behavior ships with its tests | TEST-007, TEST-009, TEST-015 |
| GOTEST-002 | Errors are tested at the lowest layer, access at each endpoint | TEST-013, TEST-014 |
| GOTEST-003 | A happy-path test compares the whole response body | TEST-008 |
| GOTEST-004 | A test of a calculation asserts the exact value | TYPES-021 |
| GOTEST-005 | A constant that repeats another file has a test | TYPES-032 |
| GOTEST-006 | Several cases make a table test | new |
| GOTEST-007 | A subtest name says what the code does | TYPES-031 |
| GOTEST-008 | No assert library | new |
| GOTEST-009 | A side effect is asserted | TEST-011, TEST-012 |
| GOTEST-010 | A test checks the outcome, not the number of calls | PHP-066 |
| GOTEST-011 | A vendor client is tested without the real network | SYM-122 |
| GOTEST-012 | A domain test needs no database | TEST-002 |
| GOTEST-013 | Each test package has a database of its own | TEST-004 |
| GOTEST-014 | Test data comes from factory functions | TEST-005 |
| GOTEST-015 | A write test reads the row back | TEST-010, TEST-016 |
| GOTEST-016 | The clock of a test is fixed or fake | TEST-018 |
| GOTEST-017 | Tests run with `-race` and `-shuffle=on` | new |

### `go-tooling.md`

| id | title | From |
|---|---|---|
| GOTOOL-001 | The `toolchain` line names a newer release than the `go` line | TOOLING-009 |
| GOTOOL-002 | sqlc, goose and govulncheck are pinned in `tools/go.mod` | new |
| GOTOOL-003 | golangci-lint is a released binary at one exact version | new |
| GOTOOL-004 | `go.mod` lists only modules that the code uses | TOOLING-001 |
| GOTOOL-005 | An automated gate checks every change | PHP-078 |
| GOTOOL-006 | golangci-lint runs twice, once per config file | PHP-078 |
| GOTOOL-007 | CI reads the Go version from `go.mod` and watches live branches only | TOOLING-003 |
| GOTOOL-008 | A workflow has read access only, stops superseded runs and installs once | TOOLING-008 |
| GOTOOL-009 | No lint setting hides a fault to pass a check | PHP-077 |
| GOTOOL-010 | A `//nolint` names its linter and gives a reason | PHP-077 |
| GOTOOL-011 | The environment is read once, in `cmd/<app>/main.go` | PERS-007 |
| GOTOOL-012 | No secret has a default value in Go code | PERS-007 |
| GOTOOL-013 | A constructor takes typed config values and refuses a bad one | INT-013 |
| GOTOOL-014 | A default address is the vendor's real production host | INT-012 |
| GOTOOL-015 | The gate runs `govulncheck ./...` and fails on a finding | new |
