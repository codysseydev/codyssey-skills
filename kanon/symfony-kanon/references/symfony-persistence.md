<!-- Generated from kanon/catalog/symfony-persistence.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Doctrine Persistence

Applies to: repositories, Doctrine mapping, queries, migrations, ids, `config/packages/doctrine.*`.

## Doctrine persistence

- `SYM-072` A lookup by id **MUST** go through a repository method that throws a product exception when the row is missing, mapped to 404 with `#[WithHttpStatus(404)]` (`symfony/http-kernel` 6.3+); callers **MUST NOT** `find()` (`doctrine/orm`) and null-check the result.
- `SYM-073` A module **MUST NOT** add columns to another module's tables; it **MUST** create its own table keyed by the other module's id.
- `SYM-074` Cross-module data access that is not materialized under SYM-104 **MUST** be read-only, through an injected `Doctrine\DBAL\Connection` (`doctrine/dbal`) inside a repository or read-model query with id-based queries; a module **MUST NOT** insert, update or delete rows in another module's tables. A module's tests **MAY** seed another module's rows through that module's factory (SYM-101).
- `SYM-075` Once a second application exists, each application **MUST** own its read models (entities mapped `#[ORM\Entity(readOnly: true)]` (`doctrine/orm`)), its write models and its enums (PHP 8.1+).
- `SYM-076` Queries **MUST** go through a repository and fetch-join what they iterate; production classes outside repositories and read-model queries **MUST NOT** depend on DBAL `Connection` (`doctrine/dbal`).
- `SYM-077` A query rule used by more than one handler **SHOULD** live in one Specification or one named repository method instead of being repeated.
- `SYM-078` A Doctrine lifecycle callback or entity listener **MUST NOT** call `flush()` (`doctrine/orm`), or call `persist()` for the entity that triggered it; decide every field first and write once.
- `SYM-079` Publicly exposed identifiers **MUST NOT** be enumerable auto-increment integers. Expose a non-enumerable id in URLs and API payloads: by default a ULID or UUIDv7 (`symfony/uid` 6.2+) created by the caller, or another value nobody can count through, such as a random code that a person types; the mechanism is the project's choice, the non-enumerability is not.
- `SYM-080` A Doctrine migration **MUST** implement a `down()` (`doctrine/migrations`) that reverses it, or call `throwIrreversibleMigrationException()` with a note. `down()` is for local work. Production goes forward only: a new migration repairs a mistake, never `doctrine:migrations:migrate prev` or `doctrine:migrations:execute --down`, because a `down()` that drops a column also drops the data written to it since the deploy.
- `SYM-081` PHP FQCNs **MUST NOT** be stored in database columns (defaults, seeds, discriminator values); use plain string identifiers.
- `SYM-082` Lifecycle state **MUST** be a string column mapped to a backed enum, never a boolean flag.
- `SYM-083` Doctrine-backed repositories **SHOULD** implement a domain interface by wrapping `EntityManagerInterface` (`doctrine/orm`), not extend `ServiceEntityRepository` (`doctrine/doctrine-bundle`), so `find*` is not public; `add()` **SHOULD** only `persist()`, because the `doctrine_transaction` middleware on `command.bus` flushes. `add()` **MAY** `flush()` when the entity has a unique index whose duplicate-key violation it translates under PHP-059: the `doctrine_transaction` middleware has already opened the transaction, so the flush sends the INSERT inside it, and the commit still happens in the middleware.
- `SYM-123` A repository **SHOULD** cover one aggregate (root plus children), not one table.
