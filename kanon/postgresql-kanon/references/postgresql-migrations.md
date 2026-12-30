---
paths:
  - 'database/migrations/**'
  - 'migrations/**'
  - '**/migrations/**'
  - '**/Migrations/**'
  - '**/*.sql'
---

<!-- Generated from kanon/catalog/postgresql-migrations.json and kanon/catalog/sql-migrations.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# PostgreSQL migrations

Schema changes on a PostgreSQL database that is in use: how indexes are built, and how constraints, required columns and column types change. For PostgreSQL 17 to 19. A rule that holds for some of them only says so.

A live table is a table that exists in production before the release. It counts as large, unless the project lists it under `small_tables` in `.ai/kanon.yml`. A table that a migration of the same release creates is not a live table, so the rules about how a change copies or blocks a table do not apply to its indexes, CHECKs and keys. A foreign key from it to a live table still waits for a lock on that table, so the rule about lock limits applies. A listed table is free from the rules about how a change copies or blocks the table: a new column that copies it, a concurrent index build, a CHECK or a foreign key, a required column, a unique constraint or a primary key, and a column type change. Every other rule still applies to it, also the drop before a repeated concurrent build. The rule for a foreign key is lifted only when both of its tables are listed, because it blocks writes to both.

The rules judge the statements that run when a migration goes forward, `up()` in Laravel and Doctrine, and not `down()`. So no rule here covers a rollback on production, which can still block a table or remove data.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute, and only a rule that prevents data loss, a data leak or a stopped live table has one. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the search, linter or review step for a rule, where one exists.

## Indexes

## Checks and foreign keys

## Required columns

## Unique constraints

## Column type changes

## Migrations on either engine

Schema changes that need the same care on MySQL and on PostgreSQL: how long a migration waits for a lock, how a name goes away, and what happens to the rows that exist.

A live table is a table that exists in production before the release. It counts as large, unless the project lists it under `small_tables` in `.ai/kanon.yml`. A table that a migration of the same release creates is not a live table, so the rules about how a change copies or blocks a table do not apply to its indexes, CHECKs and keys. A foreign key from it to a live table still waits for a lock on that table, so the rule about lock limits applies, and on MySQL also the rule about one schema change per migration.

The rules judge the statements that run when a migration goes forward, `up()` in Laravel and Doctrine, and not `down()`. So no rule here covers a rollback on production, which can still block a table or remove data.

### Lock limits and retries

### Renames and removals

### Changes to existing rows

### Migrations that already ran

### New columns with a default

A table that the project lists under `small_tables` in `.ai/kanon.yml` is free from the rules of this section.
