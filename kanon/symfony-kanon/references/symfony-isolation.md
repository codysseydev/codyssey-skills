<!-- Generated from kanon/catalog/symfony-isolation.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Module Isolation

Applies to: module folders and namespaces, imports, associations and foreign keys between modules, listeners on another module's events, application surfaces.

## Module isolation

- `SYM-100` Product code **MUST** be organised into modules listed in `modules.php`, one root namespace per business capability (`Billing\`, `Orders\`), not into framework-type namespaces (`Service\`, `Repository\`, `Action\`) at the product root.
- `SYM-101` A module **MUST NOT** import another module's classes (entities, enums, messages, handlers, services or value objects), except a published domain event and an interface the consuming module owns that the providing module implements (SYM-102); the class that implements the interface **MAY** import the interface, the types in its signature and the exceptions it declares with `@throws`, but not another module's entities or enums, also when the interface names them. `Framework\` is allowed from every module. A module's tests **MAY** also import what that class may import, when a production class of the module implements the interface, and another module's `Tests\*Factory` and the entity type its methods return, so they can seed the rows that module reads (SYM-074, SYM-111); the limit on entities and enums does not apply to that factory exception. Every other cross-module import from tests is banned.
- `SYM-102` In production code, cross-module collaboration **MUST** go through a contract (interface) defined by the consuming module and implemented by the providing module (with the types in its signature and the exceptions it declares, SYM-101), or through a published domain event, never through any other import; a module **MUST** own its copy of any value object it needs, except one in the signature of an interface it implements (SYM-101), and a slice **MUST** live in the module that owns the capability.
- `SYM-103` Cross-module references **MUST** be plain columns holding the other module's id, never a Doctrine association (`ManyToOne` (`doctrine/orm`), `OneToMany`, `OneToOne`, `ManyToMany`) to another module's entity and never a database foreign key across modules.
- `SYM-104` Data another module owns but this module needs at runtime **MUST** be materialized on this module's own table and kept in sync by an event listener, not fetched across modules per request; a call through a consumer-owned contract (SYM-102) and a read-only query under SYM-074 are the two exceptions to materializing.
- `SYM-105` Once a second application exists, application namespaces **MUST NOT** import from each other, in either direction.
- `SYM-106` Once a second application exists, an application **MUST NOT** register a listener on another application's event (by attribute, tag or string FQCN).
- `SYM-107` Once a second application exists, every side effect of an application's action **MUST** be handled by that application's own listeners, and an application **MUST NOT** dispatch another application's domain events to reuse its cascades.
