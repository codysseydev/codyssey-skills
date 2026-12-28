# Symfony: Integrations

Applies to: gateways, HTTP clients, notifications, outside services and their configuration.

## Integrations

- Every external system **MUST** sit behind a dedicated gateway class owned by the integrating module, one per vendor, with domain-language methods and typed DTOs; handlers, listeners and controllers **MUST NOT** call a vendor SDK or `HttpClientInterface` (`symfony/http-client-contracts` 1.1+) directly.
- A decoded external payload **MUST** become a typed DTO once, at the edge, before any other code reads it.
- HTTP integrations **MUST** use one scoped `HttpClient` (`symfony/http-client` 4.3+) per vendor, with base URL, timeouts and retry set in config and injected with `#[Target]` (`symfony/dependency-injection` 5.3+).
- A parameter default for a vendor host **SHOULD** point at the real production host, not a placeholder.
- A class that needs config values **SHOULD** receive them as typed constructor parameters with `#[Autowire(param: ...)]` (`symfony/dependency-injection`), not through `ParameterBagInterface`.
- Outbound effects triggered by domain changes **MUST** hang off domain events handled by listeners on `event.bus`, so the integration can be replayed, retried or removed without touching domain code.
