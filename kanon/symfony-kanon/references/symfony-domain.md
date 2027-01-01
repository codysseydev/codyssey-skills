<!-- Generated from kanon/catalog/symfony-domain.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Domain Model

Applies to: entities, value objects, read models, domain services, domain exceptions.

## Domain model

- `SYM-064` Business logic **MUST** live in entity methods (invariants and state transitions), finders **MUST NOT** live on the entity, entities **SHOULD NOT** expose public setters that skip the rules, and logic spanning several aggregates **MUST** live in a handler.
- `SYM-065` A command handler **SHOULD** save one aggregate; other aggregates **SHOULD** be updated by a listener on `event.bus` that reacts to a domain event, dispatched with or without `DispatchAfterCurrentBusStamp` (`symfony/messenger`) as SYM-022 says.
- `SYM-066` Collection associations **MUST** be typed `Collection` (`doctrine/collections`) with generics (`Collection<int, OrderLine>`).
- `SYM-067` Entities and custom Doctrine types (`doctrine/dbal`) **MUST NOT** run queries or depend on `EntityManagerInterface` (`doctrine/orm`) or a repository; derived values **MUST** be computed from data already loaded.
- `SYM-068` A read model **MUST** be read-only: a `final readonly` (PHP 8.2+) DTO built by a query handler, or an `#[ORM\Entity(readOnly: true)]` (`doctrine/orm`) over a table the module does not write; mutations belong to the write entity.
- `SYM-069` Handlers and entities **MUST NOT** throw `\RuntimeException` or Symfony HTTP exceptions (`symfony/http-kernel`) for business rules; they **MUST** throw a named product exception.
- `SYM-070` Domain and application classes **MUST NOT** import `HttpFoundation` (`symfony/http-foundation`), `HttpKernel` (`symfony/http-kernel` 6.3+) or `Doctrine\` types, except ORM mapping attributes (`doctrine/orm`) and `Collection` (`doctrine/collections`) on entities, `#[WithHttpStatus]` on product exceptions and `Doctrine\DBAL\Connection` (`doctrine/dbal`) in read-model query classes (SYM-074, SYM-076); each vendor SDK or HTTP client **MUST** sit behind an interface with an adapter (the Doctrine repository is that adapter), while Symfony attributes, `Assert` constraints (`symfony/validator`), Messenger (`symfony/messenger` 4.1+), Uid (`symfony/uid` 5.1+) and PSR contracts **MAY** be imported.
