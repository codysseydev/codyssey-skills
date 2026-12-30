<!-- Generated from kanon/catalog/symfony-authorization.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Authorization

Applies to: voters, access checks in handlers and controllers, the current user, `config/packages/security.*`.

## Authorization

- `SYM-058` A message handler **MUST** receive the acting user as a field of its command and **MUST NOT** read `Security` (`symfony/security-bundle` 6.2+) or `TokenStorageInterface` (`symfony/security-core`); the controller takes the actor from the authenticated principal, never from the request body. A use case reached through a signed or token link (SYM-059) has no acting user to pass; it receives what the link carries: the record id from a link with a verified signature, or the token the handler finds the record by.
- `SYM-059` Every endpoint touching owned data **MUST** authorize the actor against the loaded entity with a Voter (`symfony/security-core`), checked in the handler through `AuthorizationCheckerInterface`; the controller **MUST** build the command's actor from the same authenticated token the Voter reads, so the handler runs on the synchronous bus, where the token is still in `TokenStorage`, and a handler **MUST NOT** use `find()` (`doctrine/orm`) plus a hand-written ownership check. One exception: an endpoint with no session actor **MAY** look a record up through a link when the server verifies the link's signature, or finds the record by a token from a secure random source. The record's own public id (ULID, UUID) is not such a token, though a signed link may contain it. The link gives access only to what it was issued for, and it stands in for the actor and the Voter check.
- `SYM-060` The authorization gate **MUST** throw a product `*Exception` carrying `#[WithHttpStatus(403)]` (`symfony/http-kernel` 6.3+) (or an `AccessDeniedException` (`symfony/security-core`) thrown on a Voter denial), and controllers **MUST NOT** build 403 responses inline.
- `SYM-061` Capability-gated endpoints **MUST** use `#[IsGranted]` (`symfony/security-http` 6.2+) with a class constant or a backed-enum (PHP 8.2+) `->value`, never a string literal.
- `SYM-062` State-changing and owned-data routes **MUST** require authentication through `access_control` (`symfony/security-bundle`) or `#[IsGranted('IS_AUTHENTICATED_FULLY')]` (`symfony/security-http` 6.2+); only genuinely public reads, and endpoints reached through a signed or token link that meets SYM-059, **MAY** use `PUBLIC_ACCESS` (`symfony/security-core`).
- `SYM-063` Once a product has a second application, each application surface **MUST** authenticate through its own firewall (`symfony/security-bundle`) and user provider, and firewalls and role enums (PHP 8.1+) are never shared.
