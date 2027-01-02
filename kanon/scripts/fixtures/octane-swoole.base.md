# Laravel Octane on Swoole

Rules for a Laravel app on Octane with the Swoole or the Open Swoole server, and for no other server. They were measured on Swoole 6.3.3 and not on Open Swoole. The sections after them hold for other servers too and are written once for all of them.

A worker is a PHP process that boots the app once and then answers many requests, one after another. Swoole also runs task workers: separate processes for work that a request hands over and for work on a timer, which Octane calls ticks.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute, and only a rule that the docs of Laravel, Swoole or FrankenPHP ask for has one. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the PHPStan rule, config check or review step for a rule, where one exists.

## Coroutines

## Tasks and ticks

## Request code

## Server options
