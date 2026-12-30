---
paths:
  - 'database/migrations/**'
  - 'migrations/**'
  - '**/migrations/**'
  - '**/Migrations/**'
  - '**/*.sql'
---

<!-- Generated from kanon/catalog/mysql-migrations.json and kanon/catalog/sql-migrations.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# MySQL migrations

Schema changes on a MySQL database that is in use: how the server runs an `ALTER TABLE`, how many changes one migration holds, and how constraints and column types change. For MySQL 8.4 and 9.7. A rule that holds for one of them only says so.

A live table is a table that exists in production. It counts as large, unless the project lists it under `small_tables` in `.ai/kanon.yml`.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute, and only a rule that prevents data loss, a data leak or a stopped live table has one. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the search, linter or review step for a rule, where one exists.

## How the server runs a table change

## One change per migration

## Checks and foreign keys

## Column type changes

## Migrations on either engine

Schema changes that need the same care on MySQL and on PostgreSQL: how long a migration waits for a lock, how a name goes away, and what happens to the rows that exist.

### Lock limits and retries

### Renames and removals

### Changes to existing rows

### Migrations that already ran

### New columns with a default
