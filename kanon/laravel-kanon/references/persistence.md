<!-- Generated from kanon/catalog/persistence.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Migrations, Factories, Config & Providers

Applies to: migrations, model factories, config files, service providers, scheduled tasks.

## Migrations

- `PERS-001` A migration **MUST** have a `down()` that actually reverses it, or a clearly intentional irreversible note.
- `PERS-002` PHP FQCNs **MUST NOT** be stored in database columns (defaults, seeds, morph types); use plain string identifiers and a morph map.
- `PERS-003` Lifecycle state **MUST** be a `status` string column cast to a backed enum, with an index, never a `boolean('is_active')`-style flag (see `models-domain.md`).
- `PERS-004` Cross-module references **MUST** be plain id columns with no `->foreign()`; a same-module foreign key **MAY** exist. A migration **MUST NOT** touch a table owned by another module (see `isolation.md`).
- `PERS-012` A new required column without a constant default **SHOULD** land in three steps on a populated table: add it nullable, backfill it (a one-off command when the data sits in another module's table), then make it required. A required column with a constant default is added in one step: neither engine rewrites the stored rows for it, except MySQL 8.4 after 64 instant column changes on one table.
- `PERS-005` New domain tables **MUST** use primary keys consistent with the project's non-enumerable public-id strategy (ULID/UUIDv7/snowflake).
- Facades, helpers, and `Schema`/`DB` are fine inside migrations.

## Factories

- `PERS-006` Every model **MUST** ship a factory: `final class`, typed `definition(): array`, named states via `->state(...)` for every meaningful lifecycle position. Exception: read-model factories may be non-`final` (see `filament.md`).
- Factories use only framework/package traits, like all other classes.

## Config

- `PERS-007` `env()` **MUST** appear only in config files; nowhere else in the codebase.
- `PERS-008` Descriptive header comment blocks in config files **MAY** exist (they are not what-narration).

## Providers

- The module service provider owns all wiring: `Bus::map([...])` for command/query handlers, explicit `Event::listen($event, $listener)` per listener, singleton bindings for connectors/gateways, `Schedule::job(...)`/`Schedule::command(...)` for scheduled tasks.
- `PERS-009` Event auto-discovery and `$listen` arrays **MUST NOT** be used; every listener registration is explicit and greppable.
- `PERS-010` Facades and helpers **MAY** be used in providers.
- `PERS-011` The app service provider **MUST** enable strict Eloquent mode and unguard models (`Model::shouldBeStrict()`, `Model::unguard()`), and register the morph map.

## Shape

- File-shape rules (`strict_types`, `final readonly`, promotion) are owned by `orchestration-di.md` and apply to migrations, factories, and config too; cross-reference it, do not re-audit them here.
