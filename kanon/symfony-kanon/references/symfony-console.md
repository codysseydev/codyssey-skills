<!-- Generated from kanon/catalog/symfony-console.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Console and Scheduling

Applies to: console commands, schedules, workers, message routing, retries and the failure transport.

## Console and scheduling

- `SYM-091` Time-consuming or external work (HTTP calls, mail, heavy processing) **MUST** run in an asynchronous Messenger handler (`symfony/messenger` 4.1+) on a routed transport, never synchronously in a handler or controller; a mail call, including mail a console command sends as its own output, is SYM-020's, do not re-report it under this rule.
- `SYM-092` Every asynchronous message **MUST** be routed to a named transport explicitly (`#[AsMessage('async')]` (`symfony/messenger` 7.2+) or `framework.messenger.routing` (`symfony/framework-bundle`)), never left to a default or a fallback.
- `SYM-093` A transport carrying messages that call external systems (webhooks included) **MUST** declare an explicit `retry_strategy` (`symfony/framework-bundle`) and a `failure_transport`.
- `SYM-094` Handlers **SHOULD** throw `UnrecoverableMessageHandlingException` (`symfony/messenger`) for failures a retry cannot fix and `RecoverableMessageHandlingException` to force a retry.
- `SYM-095` Handlers in a long-running Messenger worker (`symfony/messenger` 4.1+) **SHOULD** load their entities by id on every call and keep none in properties, because the worker clears the entity manager after each message (`DoctrineClearEntityManagerWorkerSubscriber` from the Doctrine bridge, `symfony/doctrine-bridge` 4.4+).
