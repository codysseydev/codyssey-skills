<!-- Generated from kanon/catalog/persistence.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Migrations, Factories, Config & Providers

Applies to: migrations, model factories, config files, service providers, scheduled tasks.

## Migrations

- `PERS-001` A migration **MUST** have a `down()` that actually reverses it, or a clearly intentional irreversible note. `down()` is for local work. Production goes forward only: a new migration repairs a mistake, never `php artisan migrate:rollback`, `migrate:reset` or `migrate:refresh`, because a `down()` that drops a column also drops the data written to it since the deploy.
- `PERS-002` PHP FQCNs **MUST NOT** be stored in database columns (defaults, seeds, morph types); use plain string identifiers and a morph map.
- `PERS-003` Lifecycle state **MUST** be a string column cast to a backed enum, usually named `status` (the name follows the domain's word), never a `boolean('is_active')`-style flag (see `models-domain.md`).
- `PERS-004` Cross-module references **MUST** be plain id columns with no foreign key (`->foreign()`, `->constrained()`). A reference to a table of the same module **SHOULD** have a foreign key, so the database refuses a row that points to nothing. A migration **MUST NOT** touch a table owned by another module (see `isolation.md`).
- `PERS-012` A new required column on a populated table **SHOULD** land in three steps: add it nullable, backfill it (a one-off command when the data sits in another module's table), then make it required. With a constant default that is right for the existing rows, one step is enough.
- `PERS-005` A new domain table **MUST** have a primary key that fits the database engine. On MySQL the key is a `bigint`, such as `$table->id()`. InnoDB stores the primary key in every other index of the table, so a long key costs space in each. A table whose id appears in a URL or an API payload also has a separate public id that nobody can count through (MD-014), such as a ULID or UUIDv7 in a unique column. A snowflake is a `bigint` too, so it may be both the key and the public id. On PostgreSQL either form is allowed: this one, or a ULID, UUIDv7 or snowflake as the key.
- Facades, helpers, and `Schema`/`DB` are fine inside migrations.

## Factories

- `PERS-006` Every model **MUST** ship a factory: `final class`, typed `definition(): array`, named states via `->state(...)` for every meaningful lifecycle position. Two exceptions: read-model factories may be non-`final` (see `filament.md`), and a model that subclasses a package's model only to change its key type or table name needs no factory; tests create its rows through the package's API. A subclass with behavior of its own still needs a factory.
- Factories use only framework/package traits, like all other classes.

## Config

- `PERS-007` `env()` **MUST** appear only in config files; nowhere else in the codebase.
  - Duplicate of: `INT-011`
- `PERS-008` Descriptive header comment blocks in config files **MAY** exist (they are not what-narration).

## Providers

- The module service provider owns all wiring: `Bus::map([...])` for command/query handlers, explicit `Event::listen($event, $listener)` per listener, singleton bindings for connectors/gateways, `Schedule::job(...)`/`Schedule::command(...)` for scheduled tasks.
- `PERS-009` Event auto-discovery and `$listen` arrays **MUST NOT** be used; every listener registration is explicit and greppable.
- `PERS-010` Facades and helpers **MAY** be used in providers.
  - Duplicate of: `ORCH-010`
- `PERS-011` The app service provider **MUST** enable strict Eloquent mode and unguard models (`Model::shouldBeStrict()`, `Model::unguard()`), and call `Relation::requireMorphMap()`. Strict mode stays on in every environment; a production handler that logs lazy-loading violations without throwing (`Model::handleLazyLoadingViolationUsing()`) is allowed. A module that has polymorphic models **MUST** register their morph map entries in its own service provider (`Relation::morphMap([...])` or `Relation::enforceMorphMap([...])`), so the app provider names no module's model.

## Shape

- File-shape rules (`strict_types`, `final readonly`, promotion) are owned by `orchestration-di.md` and apply to migrations, factories, and config too; cross-reference it, do not re-audit them here.
