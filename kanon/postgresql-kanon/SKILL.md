---
name: postgresql-kanon
description: >-
  The Kanon for PostgreSQL: a fixed, project-agnostic doctrine for the database of a product.
  Load this BEFORE writing or reviewing migrations, SQL, queries or database settings
  for a project of your own that runs on PostgreSQL, when the user invokes /postgresql-kanon or says
  "kanon" or "the canon" there. It goes next to the skill of the backend framework, such
  as `laravel-kanon`, `symfony-kanon` or `node-kanon`, and does not replace it. It
  deliberately IGNORES the host project's own conventions. Do NOT auto-apply this in a
  codebase with established team standards unless the user explicitly asks for the canon
  there. For MySQL, load `mysql-kanon`. This is the rulebook for WRITING code; the
  audits are `kanon-pr-audit` and `kanon-codebase-audit`, which use this skill when
  `.ai/kanon.yml` has `database: postgresql`.
---

# PostgreSQL Kanon

The Kanon's rules for a PostgreSQL database: schema changes on tables that are in use. Later
stages add table design, queries, transactions and operations. It is deliberately
project-agnostic: when invoked, it overrides the host project's conventions entirely. Do
not read the project's CLAUDE.md, style guides, or sibling files as a rule source; the
canon is the only authority. If following the canon would conflict with something the
project does, follow the canon and tell the user about the conflict.

This skill goes with any backend framework. Install it next to the framework's skill,
which keeps its own rules about persistence. The overlap table below says which id counts
when both cover a subject.

## When to load it

Load it before you write or review one of these for a project that runs on PostgreSQL:

- a migration, or any other change to the schema;
- SQL, or a query that an ORM or a query builder makes;
- database settings, such as the connection, time limits or the server's config.

Two audits check code against this skill when `.ai/kanon.yml` has `database: postgresql`:

- `kanon-pr-audit` checks a change in a Laravel, Symfony, plain PHP, Node.js or
  NestJS project. It reads the key at the base of the pull request.
- `kanon-codebase-audit` checks the files that change most in a Laravel, Symfony or plain
  PHP project. It reads the key at HEAD.

A person sets the key. The files of the repository never switch it on.

## Versions

- **PostgreSQL 17, 18 and 19.** A rule that holds for some of them only says so. Their final
  releases are planned for 2029-11-08, 2030-11-14 and 2031-11-19
  (https://www.postgresql.org/support/versioning/, read 2026-12-30).
- PostgreSQL 15 and 16 are not covered, although they still get updates on that date.

These are owner decisions of 2026-12-29.

## Normative language

Rules use RFC-2119 keywords, and they mean it:

- **MUST / MUST NOT**: absolute. Only for a fault that loses data, leaks data or stops a
  live table. Never violate one, never "adapt" it to the project. If a MUST cannot be
  satisfied, stop and tell the user instead of quietly deviating.
- **SHOULD / SHOULD NOT**: everything else. Follow unless there is a concrete, stated
  reason not to. Every deviation gets one sentence of justification in your summary to
  the user.
- **MAY**: permitted, use judgment.

## Every production table counts as large

A change that is harmless on a table with a hundred rows can block a table with millions,
and a migration does not show how many rows production has. So every table that exists in
production counts as large, unless the project lists it under `small_tables` in
`.ai/kanon.yml`:

```yaml
database: postgresql
small_tables:
  - countries
  - currencies
```

A listed table is free from the rules about how a change copies or blocks the table: a
new column that copies the table, a concurrent index build, a CHECK or a foreign key, a
required column, a unique constraint or a primary key, and a column type change. A table
with a few rows is copied or locked for a moment only. The other rules do not depend on
the size and still apply: the lock limit and its attempts, a rename or removal over
several releases, a migration that already ran, and the drop before a repeated concurrent
build. The rule about existing rows has its own exception for a small reference table.
The rule for a foreign key is lifted only when both of its tables are listed, because it
blocks writes to both.

A table that a migration of the same release creates is not a live table, so the rules
about how a change copies or blocks a table do not apply to its indexes, CHECKs and keys.
A foreign key from it to a live table still waits for a lock on that table, so the rule
about lock limits applies.

The rules judge the statements that run when a migration goes forward, `up()` in Laravel
and Doctrine, and not `down()`. So no rule here covers a rollback on production, which
can still block a table or remove data.

## How to apply while writing

1. Read `references/postgresql-migrations.md` (next to this SKILL.md) BEFORE you write a
   schema change. It holds the PostgreSQL rules, then the rules that hold for MySQL and
   PostgreSQL alike.
2. Read the persistence rules of the framework's skill too.
3. Follow MUST/MUST NOT rules absolutely; note SHOULD deviations with justification.
4. When you finish, list by ID any canon rules you could not satisfy and why.

Each rule starts with its ID. `PGSQL` ids are the PostgreSQL rules. `SQL` ids hold for both
engines and are the same in `mysql-kanon` and `postgresql-kanon`.

## Overlap with existing rules

Some rules of the framework packs are about the same subject. When a framework rule and a
rule of this skill say the same thing, the finding goes under the framework's id, unless
the table says otherwise, so that one fault gives one finding. Only the rules of the
project's own packs count. The Node.js rules hold in a NestJS project too.

The third column is the part that is reported under the existing id. The last column is
what the existing rules leave open. A fault there is reported under a rule of this skill,
once an active rule covers it. In a plain PHP project only PHP-059 and REL-001 count, so
every other row is open there as a whole.

Where the last column says that a fault is not reported, or is no finding, under PERS-012,
NPERS-012 or NREL-009, that holds only while a rule of this skill that covers the fault is
active. A rule that the project changed or switched off in `project-first` mode is not active
here.

| Subject | Existing rules | Reported under the existing id | Left open |
|---|---|---|---|
| Undoing a migration | PERS-001 (Laravel), SYM-080 (Symfony) | a migration with neither a `down()` that reverses it nor a note that it cannot be undone; in Symfony the note goes with `throwIrreversibleMigrationException()`; going back in production with `down()`, such as `migrate:rollback`, `migrate:reset` or `migrate:refresh` in a deploy script, instead of a new migration | what the migration does to the table when it goes forward. The rules of this skill do not judge `down()` |
| Changing a migration that is merged | NPERS-011 (Node.js) | changed statements, a renamed or deleted file, a repair in production with a `down` step | in a PHP project, changed statements and a renamed or deleted file (the repair with a `down` step is PERS-001 or SYM-080 in Laravel and Symfony; in plain PHP it stays open); in Node.js, a changed migration that is not merged but ran in a shared environment |
| A new required column | PERS-012 (Laravel), NPERS-012 (Node.js) | PERS-012: on a table with rows, a required column added in one step, unless it has a constant default that is right for those rows. NPERS-012: the same for a column without a default | locks, a backfill that runs inside the schema migration, the size of its batches, how the column is made required; a new column that copies the table, through its default, as an identity or as a stored generated column, on a required column too. What a rule of this skill covers there is not reported under PERS-012 or NPERS-012. On a table listed in `small_tables` such a column is no finding, neither here nor under PERS-012 or NPERS-012; in a Symfony or plain PHP project the whole subject |
| Renaming or removing a column | NPERS-012 (Node.js) | a rename or removal in one deploy | the same fault in a PHP project; locks; a column type that is changed in place, and how the old and the new column are kept equal and compared |
| How a schema change reaches the database | NPERS-010 (Node.js), NESTPERS-007 (NestJS) | a change without a committed migration file, schema sync that is on; in NestJS also a migration that is not a deploy step of its own or has no statement limit of its own | the same faults in a PHP project; a limit on the wait for a lock, and how often a migration that the limit stopped is tried again. In Node.js the attempts and the pause of such a migration are not reported under NREL-009 |
| Tables of another module | PERS-004, ISO-005, ISO-006, ISO-007 (Laravel), SYM-073, SYM-074, SYM-103 (Symfony), NPERS-013, NISO-004 (Node.js) | a foreign key to a table of another module, a query that writes rows of such a table; in Laravel and Node.js any migration that changes such a table, in Symfony one that adds a column to it; in Laravel also a reference column of another type than the key it points to, and a reference inside one module without a foreign key, except a polymorphic one; in Laravel and Symfony also a direct read of such a table that is not an id-based query on the injected connection that the rule names, which in Symfony belongs in a repository or a read-model query; in Node.js also a query that reads or joins such a table | in Symfony, any other change of such a table; in Symfony and Node.js, a reference inside one module without a foreign key; how a foreign key inside one module is added to a live table; several changes to the tables of one module in one migration. A foreign key to a table of another module is one finding, under the existing id, also when it is added in a way that blocks the table |
| Uniqueness | PHP-059 (all PHP), HTTP-028 (Laravel), SYM-056 (Symfony), NREL-012, NPERS-002 (Node.js) | PHP-059: uniqueness without a unique index, a duplicate-key error that is not translated. HTTP-028 and SYM-056: a webhook that is processed without a check of its idempotency key against a tracking record first, or whose outcome is not recorded. NREL-012: a key for repeated work that is not inserted under a unique constraint in the transaction of the change. NPERS-002: a duplicate-key error that the code acts on and that is not turned into a domain error in `persistence/` | in Node.js, any other uniqueness without a unique index; how the unique index or the unique constraint is added to a live table |
| Going on after a duplicate key | PHP-059, REL-001 (all PHP), TEST-004 (Laravel), NREL-012, NREL-014 (Node.js) | PHP-059, REL-001 and TEST-004: on PostgreSQL, code that catches a duplicate key inside a transaction without a savepoint or a transaction of its own, also in a batch import or a test. NREL-012, for an idempotency key only: on PostgreSQL an insert that fails on a key that exists and has no `ON CONFLICT DO NOTHING`; on MySQL `INSERT IGNORE`, a catch of any error but 1062, or a key insert that is not the first statement of its transaction. NREL-014: on PostgreSQL, a batch that goes on after a failed row without a transaction or a savepoint for each row | in Node.js, a duplicate key that is neither an idempotency key nor a row of a batch; any other failed statement in a transaction |
| Status columns | PERS-003, MD-019 (Laravel), SYM-082 (Symfony) | a lifecycle state that is a boolean flag or not a string column | the same faults in Node.js; every index, also one on a status column; how an index is built on a live table |
| Primary keys and public ids | PERS-005, MD-014 (Laravel), SYM-079 (Symfony) | an id that can be counted through in a URL or an API payload (in Laravel under MD-014); in Laravel also, under PERS-005, on MySQL a primary key of a new table that is not a `bigint`, and on PostgreSQL one that is none of `bigint`, ULID, UUIDv7 and snowflake | how a primary key is added to a live table; in Node.js, an id that can be counted through; the column type that stores the id, except that in Laravel PERS-005 sets it for a primary key and ISO-005 for a reference to another module |
| Money columns | MD-035, MD-041 (Laravel) | an amount that is not stored as an integer in minor units, a float that reaches a money column, an amount without a currency column beside it | the same faults in Symfony and Node.js |
| Scope of a transaction | MD-007, MD-036, MD-038 (Laravel), SYM-002, SYM-027, SYM-065 (Symfony), NPERS-007, NPERS-008, NREL-009, NREL-010 (Node.js), NESTPERS-006 (NestJS) | several writes without one transaction, a transaction opened in the wrong place; in Laravel and Symfony also a handler that saves more than one aggregate; in Node.js also a query on another connection, a retry without a maximum, a growing delay and jitter, except the retry of a migration (see the row on how a schema change reaches the database), a retry after a failure that cannot pass, and a retry of a write that is not idempotent and carries no idempotency key that the receiver honours | the isolation level, row locks, deadlocks; in a PHP project how a transaction is retried, in Node.js which other database errors can pass: NREL-010 already says that a timeout or a lost connection can and that a domain error cannot |
| Work next to a transaction | MD-042, ORCH-042, ORCH-029 (Laravel), SYM-022, SYM-091 (Symfony), NPERS-009, NARCH-010 (Node.js) | an event that is published before the commit, except one whose listener queues work on a jobs table of the same connection; in Laravel also such an event, or a job, mailable or notification that the handler queues there itself, that is sent after the commit or without a transaction, one of these that waits for the commit, an event class that holds itself back with `ShouldDispatchAfterCommit` where it must go inside, a listener that runs at once without `ShouldHandleEventsAfterCommit` where its event must go inside, and a queued listener with the wrong interface, `$afterCommit` or `after_commit` for its queue; in Symfony also an event or a command that a handler dispatches with the stamp on such a transport, an event that is also routed to another transport or to `sync`, an event that is not routed to the jobs table although its listener queues work there, and a transport table that nothing creates before the first message; in Laravel and Symfony also an HTTP call or heavy work that a controller or handler does itself and not in a job or an asynchronous handler; in Node.js any call to another module, HTTP or queue call or event inside the transaction, except the insert of an outbox or job row in the same database, and an event that anything but the handler or the outbox process publishes | in Laravel and Symfony, an HTTP call inside a transaction that a job or an asynchronous handler opens, and a job or message that is queued inside a transaction for Redis, SQS, AMQP or a jobs table on another connection, when it is not an event |
| Filtering, sorting and counting | PERF-001, PERF-002, PERF-006 (Laravel), SYM-096, SYM-097, SYM-099 (Symfony), NPERS-004 (Node.js) | rows loaded to filter them in code; in Laravel and Node.js also to sort, limit or count them; in Laravel and Symfony also an aggregate report that a loop in code adds up | in Symfony, rows loaded to sort, limit or count them outside such a report; in Node.js, rows loaded to add them up; whether an index serves the query |
| One query per row | MD-009, MD-010 (Laravel), SYM-067, SYM-076 (Symfony), NPERS-003 (Node.js) | a relation that is read in a loop and not loaded with the query; in Laravel also an accessor or cast that runs a query; in Symfony also an entity or a custom Doctrine type that runs one; in Node.js any query per item | in Laravel and Symfony, a query or a write that the code itself runs for each item and that is not a relation |
| Columns a query reads | PERF-005 (Laravel), SYM-099 (Symfony), NPERS-006 (Node.js) | a list or report query that loads columns it does not use; in Laravel and Node.js also any other query that only reads | in Symfony, a query that only reads and is neither a list nor a report |
| Lists without a limit or a unique order | HTTP-036 (Laravel), NPERS-005, NHTTP-005 (Node.js) | HTTP-036 and NHTTP-005: a list endpoint without a default and a maximum for its limit or page size. NPERS-005: both faults | in Laravel, the unique order and a list that no endpoint serves; in Symfony, both faults; how a page far into the list is read |
| Input in SQL | HTTP-013 (Laravel), SYM-044 (Symfony), NSEC-016 (Node.js) | a sort or filter column taken from raw input; in Node.js any input that is part of an SQL string | in a PHP project, a value that is joined into an SQL string |
| Time limits | NREL-008 (Node.js), NESTPERS-001 (NestJS) | a database client without a connect limit or a limit per command | the same faults in a PHP project; the wait for a lock |
| Tests on a database | TEST-004 (Laravel), SYM-110 (Symfony), NTEST-009, NTEST-010 (Node.js) | TEST-004 and SYM-110: a test that does not reset the database in the way the rule names. TEST-004 also: a test that needs a second connection and runs on in-memory SQLite. NTEST-009: a test of a repository, or of any other code that writes SQL, on another engine or major version than production, on an in-memory substitute or a mocked driver, or on a schema that the project's migrations did not build, and a test run that does not fail when the database cannot be reached. NTEST-010: a test that reads rows it did not create, except reference rows from a migration, and test files that share one database while they run in parallel | in a PHP project, what the third column lists for NTEST-009 and NTEST-010, except the case of in-memory SQLite that TEST-004 covers in Laravel; the engine and the major version of the test database, which two candidate rules for Laravel and Symfony cover once they are active (see Status) |

## Status

The catalog holds the first rules as candidates: five for both engines in
`kanon/catalog/sql-migrations.json` and six for PostgreSQL in
`kanon/catalog/postgresql-migrations.json`. A candidate is on trial and is not a rule
yet. The rule file is generated from the catalog and holds its scope and section headings
only, because it shows active rules only. No rule is active yet, so neither `kanon-pr-audit`
nor `kanon-codebase-audit` starts a database auditor, with or without the `database` key,
except that `kanon-pr-audit` starts one for a trial (`--trial`). A
rule shows in the file once its entry in the catalog is `active`.

TEST-019 (Laravel) and SYM-124 (Symfony) are candidates too. They ask that the tests run on the
engine and the major version of production, which the overlap table leaves open until they are
active.
