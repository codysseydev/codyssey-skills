<!-- Generated from kanon/catalog/symfony-di.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Dependency Injection

Applies to: Symfony services and their wiring, `config/services.*`, `config/packages/`, cache keys, the CI check of the container.

## Dependency injection

- `SYM-001` Services **MUST NOT** be fetched with `$container->get()` (`symfony/dependency-injection`); they **MUST** be autowired through the constructor. This is the Symfony form of the no-service-location rule in `php-core.md` (`php-kanon` skill).
- `SYM-003` Product modules **MUST NOT** depend on a `ContainerInterface` (`psr/container`) (a closed locator under SYM-005 excepted), and production classes **MUST** inject contracts (`LoggerInterface` (`psr/log`), `ClockInterface` (`psr/clock`), `Security` (`symfony/security-bundle` 6.2+) in controllers only) instead of globals. Production classes **MUST** read the current time only through an injected `ClockInterface`: `new DatePoint()` with no argument, `Clock::get()` (`symfony/clock`), `date()` with no timestamp argument, `time()`, `new \DateTimeImmutable()` and `new \DateTimeImmutable('now')` are banned in them. A relative-time string (`'now'`, `'+1 day'`, `'tomorrow'` and the like) passed to `DatePoint` or `\DateTimeImmutable` counts as reading the current time and is banned in production classes. Tests **MAY** set the static clock (`Clock::set()`, `ClockSensitiveTrait`). `Framework\` is exempt.
- `SYM-004` Credentials and config values **MUST** come from `%env(...)%` (`symfony/dependency-injection`) parameters or the secrets vault (`symfony/framework-bundle` 4.4+), and production classes **MUST NOT** call `getenv()` or read `$_ENV` or `$_SERVER` outside `Framework\`.
- `SYM-005` A service locator with a closed, declared service list (`#[AutowireLocator]` (`symfony/dependency-injection` 6.4+), `getSubscribedServices()` (`symfony/service-contracts` 1.0+)) **MAY** be used for runtime selection such as a keyed strategy map; `->get()` on such a closed locator is not the container fetch SYM-001 bans.
- `SYM-006` CI **SHOULD** run `bin/console lint:container` (`symfony/framework-bundle` 5.3+) so a service injected with an argument that does not match its type declaration fails in CI, not on first request.
- `SYM-007` A query handler **MUST** stay pure (no cache reads or writes); caching **MUST** live in a middleware on `query.bus`, and logging around the handler **SHOULD** live there too.
- `SYM-008` Cache keys, tags and TTLs **MUST** come from centralized enum or key classes, never raw strings or hardcoded integers.
