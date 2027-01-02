<!-- Generated from kanon/catalog/authorization.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Authorization & Resource Ownership

Applies to: owned-resource handlers, capability-gated routes, guards, Form Request `authorize()`. Authorization failures are critical; every MUST here is a security rule.

## Authorization comes from the principal

- `AUTH-001` Authorization **MUST** derive from the authenticated principal, never from request input. A handler that trusts a `user_id`, `team_id`, or `role` from the request body is broken.
- `AUTH-002` Every endpoint touching owned data **MUST** scope its lookup by the actor (IDOR protection: stopping one user from reading another's record by changing an id). "Fetch by id, then check" is not scoping; the gate lives in the lookup itself. One exception: an endpoint that takes no actor from the session, whether or not the visitor is signed in, **MAY** look a record up through a link when the server verifies the link's signature, or finds the record by a token from a secure random source. The record's own public id (ULID, UUID) is not such a token, though a signed link may contain it. The link gives access only to what it was issued for, and it stands in for the actor of AUTH-001 and AUTH-003. Code that issues such a link because of a user's request **MUST** first look up every owned record that the link opens with that user's id. A record created in the same use case needs no lookup, but a record it points to by an id from the request does (the invoice behind a new share), with the user's id or with the finder of the third case of AUTH-003. A link that is sent only to the record's owner, at an address read from the record, needs no such check; loading that record still follows AUTH-003. A link that opens private data **MUST** expire or be revocable; a link that opens none and does one harmless thing, such as unsubscribing from a mailing list, is exempt from that. The first handler in the third case of AUTH-003 scopes its lookup of the other record by the condition that lets the user use it (the item is for sale), not by the actor.

## Ownership gates live in model lookups

- `AUTH-003` An owned-resource handler **MUST** resolve actor plus resource through a model method that asserts membership/ownership and throws: `Team::findByIdForMemberOrFail($teamId, $userId)` for reads, `findByIdForAdminOrFail(...)` or an `*AsAdmin(...)` write method for privileged writes. Never `find()` plus a manual check in the handler. The model method **MUST** put both ids in its query (AUTH-002), not load the record by id and compare the owner or the membership afterwards. When no row matches it **MUST** throw the domain exception that renders itself as 403 (AUTH-004), so an unknown id and another user's record get the same 403. Three cases load a record without the user's id in the query. First, no visitor's HTTP request started the work: a scheduled command, for example, a command that an operator runs in the console, or the job that processes a verified webhook, because the provider that sends it is not a visitor. The handler then loads the record by its id with `findOrFail()`, or by the provider's reference with a `findByXOrFail()` method. Second, a link that meets AUTH-002 stands in for the user: its verified signature vouches for the id, or its token finds the record. The handler ignores the session, so it does not matter whether the visitor is signed in, and the work that the link starts, a job for example, has no user id either. That work touches only what the link was issued for (AUTH-002), never a record whose id comes from the rest of the request. These two cases have no user id and may share a handler. Third, a follow-up changes somebody else's record as a consequence of a user's action. Its handler **MAY** load that record by id alone when the first handler looked up or created the user's own record with the user's id, checked that this user may use the other record for this purpose (the item is for sale), and stored its id. The first handler **MUST** load the other record through a finder whose query contains that condition, such as `StockItem::findByIdForSaleOrFail($itemId)`; the condition stands in for the user's id there, and loading the record first and testing it afterwards is not such a check. The follow-up reads the id from that row or its event, makes one fixed change, carries the user's id, and is never dispatched by a controller. Any other request of a visitor, signed in or not, **MUST NOT** reach a handler of these cases, directly or through a job, listener or console command: other work that continues what a user started carries that user's id and keeps both ids in the query.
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
