<!-- Generated from kanon/catalog/authorization.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Authorization & Resource Ownership

Applies to: owned-resource handlers, capability-gated routes, guards, Form Request `authorize()`. Authorization failures are critical; every MUST here is a security rule.

## Authorization comes from the principal

- `AUTH-001` Authorization **MUST** derive from the authenticated principal, never from request input. A handler that trusts a `user_id`, `team_id`, or `role` from the request body is broken.
- `AUTH-002` Every endpoint touching owned data **MUST** scope its lookup by the actor (IDOR protection: stopping one user from reading another's record by changing an id). "Fetch by id, then check" is not scoping; the gate lives in the lookup itself. One exception: an endpoint that takes no actor from the session, whether or not the visitor is signed in, **MAY** look a record up through a link when the server verifies the link's signature, or finds the record by a token from a secure random source. The record's own public id (ULID, UUID) is not such a token, though a signed link may contain it. The link gives access only to what it was issued for, and it stands in for the actor of AUTH-001 and AUTH-003. A link that opens private data **MUST** expire or be revocable; a link that opens none and does one harmless thing, such as unsubscribing from a mailing list, is exempt from that.

## Ownership gates live in model lookups

- `AUTH-003` An owned-resource handler **MUST** resolve actor plus resource through a model method that asserts membership/ownership and throws: `Team::findByIdForMemberOrFail($teamId, $userId)` for reads, `findByIdForAdminOrFail(...)` or an `*AsAdmin(...)` write method for privileged writes. Never `find()` plus a manual check in the handler. The model method **MUST** put both ids in its query (AUTH-002), not load the record by id and compare the owner or the membership afterwards. When no row matches it **MUST** throw the domain exception that renders itself as 403 (AUTH-004), so an unknown id and another user's record get the same 403. Two cases have no user id to put in the query. First, no signed-in user started the work: a scheduled command, for example, a command that an operator runs in the console, or the job that processes a verified webhook. The handler then loads the record by its id with `findOrFail()`, or by the provider's reference with a `findByXOrFail()` method. Second, a link that meets AUTH-002 stands in for the user: its verified signature vouches for the id, or its token finds the record. The handler ignores the session, so it does not matter whether the visitor is signed in, and the work that the link starts, a job for example, has no user id either. That work touches only what the link was issued for (AUTH-002), never a record whose id comes from the rest of the request. Both cases may share a handler. Any other request of a signed-in user **MUST NOT** reach such a handler, directly or through a job, listener or console command: work that continues what a user started carries that user's id and keeps both ids in the query.
- `AUTH-008` The ownership gate **MUST** run before any state check, so a non-owner learns nothing about the resource's state.
- `AUTH-009` An ownership comparison **MUST** be strict (`!==`) on integer-cast id columns, never loose `==`.
- `AUTH-004` The gate **MUST** throw a domain exception that renders itself as 403. Controllers **MUST NOT** build 403 responses inline.

## Authentication vs authorization split

- Authentication is route middleware (`auth:sanctum`, `verified`). Authorization is the domain gate above. A Form Request `authorize()` returning `true` is correct under this split; **do not** move ownership checks into Form Requests.
- `AUTH-005` Every Form Request still **MUST** define `authorize()` explicitly (even when it returns `true`) alongside `rules()`.
  - Duplicate of: `ORCH-025`

## Capabilities and guards

- `AUTH-006` Capability-gated endpoints **MUST** use ability middleware with a typed constant (`'abilities:'.PublishingAbility::NAME`), never a string literal. A Gate ability checked in a Form Request's `authorize()` **MUST** also be named by a typed constant (`$this->user()->can(FrontDeskAbility::CHECK_IN)`), never a string literal.
- `AUTH-007` Separate application surfaces **MUST** use separate guards; an admin panel authenticates through its own guard plus an access check (`canAccessPanel()`-style), never the customer app's guard or role enums (see `isolation.md`). An application surface is a panel or a set of routes for a different group of users than the customer app, such as staff. Its own guard (ISO-014) and its own models (ISO-010) are what the rules require of a surface, not what makes it one. An admin screen inside the customer app, behind the same login, is not a surface.

## What is NOT a violation

- `authorize(): true` on a Form Request (the split above).
- A query handler for genuinely public, ownerless data.
- A lookup through a signed or token link that meets the conditions of AUTH-002.
