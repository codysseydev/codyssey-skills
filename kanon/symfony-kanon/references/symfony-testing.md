<!-- Generated from kanon/catalog/symfony-testing.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Testing

Applies to: all tests, their factories and test doubles, and any change of behavior that ships without one.

## Testing

- `SYM-108` Tests **MUST** use PHPUnit with the `#[Test]` attribute (`phpunit/phpunit`); a test that boots the kernel **MUST** extend `KernelTestCase` (`symfony/framework-bundle`) or `WebTestCase`; Pest **MUST NOT** be used.
- `SYM-109` Pure domain tests **SHOULD** extend `PHPUnit\Framework\TestCase` (`phpunit/phpunit`), so they run without booting the kernel or the database.
- `SYM-110` Tests that touch the database **MUST** isolate state with Foundry's `#[ResetDatabase]` attribute (`zenstruck/foundry` 2.9+, `phpunit/phpunit` 10+) on the test class and the `FoundryExtension` PHPUnit extension registered; the `ResetDatabase` and `Factories` traits are deprecated since Foundry 2.9.
- `SYM-111` Test data **MUST** come from factories and their named states; a hand-built `new Entity(...)` followed by `persist()` (`doctrine/orm`) where a state exists is a violation.
- `SYM-112` Every entity **MUST** ship a test factory: a `final` class extending `PersistentObjectFactory` (`zenstruck/foundry`), with named state methods for each lifecycle position.
- `SYM-113` Tests **MAY** fetch services from the test container (`static::getContainer()->get(...)`, `symfony/framework-bundle` 5.3+); production code still never fetches services from the container.
- `SYM-114` Controller happy-path tests **MUST** assert the full response structure (every key of the `*Resource`), not a spot-check.
- `SYM-115` Every `#[Assert\...]` (`symfony/validator` 5.2+) constraint on a `*Request` **MUST** have a `WebTestCase` (`symfony/framework-bundle`) test that triggers it and asserts the 422; a non-nullable typed field that SYM-039 leaves without a constraint because its denormalization format decides validity **MUST** have a `WebTestCase` test that sends a malformed value for that field and asserts the 422.
- `SYM-116` Any test that creates, updates or deletes data **MUST** assert the resulting database state with `assertSame` (`phpunit/phpunit`), re-reading through an `EntityManager` (`doctrine/orm`) that was cleared first.
- `SYM-117` A handler that dispatches a domain event **MUST** be tested by asserting the event class and its properties on `event.bus` (`InteractsWithMessenger` from `zenstruck/messenger-test` with `ZenstruckMessengerTestBundle` enabled in `test`: `$this->bus('event.bus')->dispatched()->messages(<EventClass>::class)`, or `InMemoryTransport::getSent()` (`symfony/messenger`) for an event routed to an `in-memory://` transport).
- `SYM-118` Side effects **MUST** be asserted (`assertEmailCount()` (`symfony/framework-bundle` 6.2+), `assertQueuedEmailCount()`, the notifier assertions, `InMemoryTransport::getSent()` (`symfony/messenger`)).
- `SYM-119` Every product `*Exception` **MUST** have a test that triggers it and asserts the HTTP status and message.
- `SYM-120` Every authenticated endpoint **MUST** have a test asserting the unauthenticated response, and every owned-resource endpoint a test asserting failure for a non-owner; an endpoint reached through a signed or token link (SYM-059) has a test with an invalid link instead of the non-owner test.
- `SYM-121` Controller tests **SHOULD** assert the dispatched command against an in-memory bus instead of running the handler. A controller that builds its `*Resource` from a query after dispatching (a create endpoint that reads the new record back under SYM-050) is exempt; its test runs the real handler, so the read-back finds the record and the full-response assertion of SYM-114 can pass.
- `SYM-122` An outbound-HTTP adapter's own tests **MUST** fake the HTTP client with `MockHttpClient` (`symfony/http-client` 6.3+) and `MockResponse` or `JsonMockResponse`, never the real network; tests of code above the adapter fake the port (SYM-070), not the HTTP client.
