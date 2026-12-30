# Symfony: Controllers

Applies to: Symfony controllers and their route attributes.

## Controllers

- Controllers **MUST NOT** extend `AbstractController` (`symfony/framework-bundle`); a `readonly` class (PHP 8.2+) cannot extend the non-readonly `AbstractController`, so a controller injects any service it needs explicitly.
- Controllers **MUST** be single-action (`__invoke()` only) with `#[Route]` (`symfony/routing` 5.2+) on the class, never multi-action controllers.
- A controller **MUST NOT** call or inject another controller, including through `forward()` (`symfony/framework-bundle`); shared work moves into a handler that both controllers call through a bus.
- Each user intent **MUST** have its own route, and an endpoint **MUST NOT** pick its action from the request body.
- Every route **MUST** be named `{module}.{resource}.{action}` through `#[Route(name:)]` (`symfony/routing` 5.2+); thin public one-off routes **MAY** use a single-segment name.
- Route parameters **MUST** be plain ids, or the token of a link that meets SYM-059, resolved inside the handler, and `#[MapEntity]` (`symfony/doctrine-bridge` 6.2+) or an entity-typed controller argument **MUST NOT** be used.
- Controllers **MUST NOT** call `persist()` (`doctrine/orm`) or `flush()` and **SHOULD NOT** hold business rules; they turn the request into a command, dispatch it, and build the response.
