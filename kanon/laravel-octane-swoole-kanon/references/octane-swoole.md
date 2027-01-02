<!-- Generated from kanon/catalog/octane-swoole.json and kanon/catalog/runtime-octane.json and kanon/catalog/runtime-octane-cli.json and kanon/catalog/runtime-server.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Laravel Octane on Swoole

Rules for a Laravel app on Octane with the Swoole or the Open Swoole server, and for no other server. They were measured on Swoole 6.3.3 and not on Open Swoole. The sections after them hold for other servers too and are written once for all of them.

A worker is a PHP process that boots the app once and then answers many requests, one after another. Swoole also runs task workers: separate processes for work that a request hands over and for work on a timer, which Octane calls ticks.

Severity: each entry holds one keyword in bold. **MUST** and **MUST NOT** are absolute, and only a rule that the docs of Laravel, Swoole or FrankenPHP ask for has one. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the PHPStan rule, config check or review step for a rule, where one exists.

## Coroutines

## Tasks and ticks

## Request code

## Server options

## Octane on any server

Rules for a Laravel app on Octane, for each of its three servers: Swoole, RoadRunner and FrankenPHP. The skills for these three servers carry them.

A worker is a PHP process or thread that boots the app once and then answers many requests, one after another. Octane keeps one container for the whole life of the worker, the root container, and gives each request a copy of it. An object that the root container made, in `boot()` for example, stays for every later request of that worker. An object that the copy made goes away with the request. With PHP-FPM every object goes away.

### State and injection

### Configuration

### Operations

## Octane on servers that use the PHP CLI

Rules for a Laravel app on Octane with Swoole or RoadRunner. Both run their workers as processes of the PHP command line (CLI). The skills for these two servers carry them, and the skill for FrankenPHP does not.

A worker is a PHP process that boots the app once and then answers many requests. A server runs several workers next to each other.

### Workers and the web server

## The PHP server process

Rules for the server process that answers the requests of a Laravel or Symfony app. They hold for all six runtimes that the Kanon has or plans a skill for: Laravel Octane on Swoole, on RoadRunner and on FrankenPHP, Symfony on FrankenPHP in worker mode, and Laravel and Symfony on FrankenPHP in classic mode. The skills for all six carry them.

The server process keeps running between requests. In worker mode it hands the requests to workers: PHP processes or threads that boot the app once and then answer many requests. In classic mode the app boots again for every request, but the server process still has to stay up.

### Process monitor
