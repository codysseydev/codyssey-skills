# Runtime signals

Runtime rules apply only when `.ai/kanon.yml` sets `runtime`. The signals below only propose a value: `scripts/runtime-signals.mjs` prints the proposal, the audits pass it as a `--note`, and no runtime family is audited because of it. Checked at the sources on 2026-12-27 (FrankenPHP 1.14.3, Laravel Octane 2.28.0, Symfony 8.2).

A repo often cannot tell worker mode from classic mode. The worker setting can live in the deploy platform, `FRANKENPHP_WORKER` and `LARAVEL_OCTANE` exist only at runtime, Octane fills its Caddyfile from a stub when it starts, and `octane:install` adds `rr`, `.rr.yaml`, `frankenphp`, `frankenphp-worker.php` and `**/caddy` to `.gitignore`, so a fresh clone usually lacks those files. A file that is missing proves nothing.

How the files are read: comment lines are ignored (`#` in Dockerfiles, Caddyfiles, compose and env files; `//`, `#` and block comments in PHP), only the root `composer.json` and `composer.lock` count, nothing under `vendor/`, `node_modules/`, `storage/` or `var/` is read, a file over 512 KB or a line over 2000 characters is skipped, and `--worktree` and `--head` apply the same rules. The script prints a proposal only for a value whose skill is installed next to it and holds an active rule, because a key without an active rule would audit nothing.

| Proposes | Signal | Strength | Source |
|---|---|---|---|
| FrankenPHP (either mode) | Dockerfile `FROM dunglas/frankenphp`, compose `image: dunglas/frankenphp` | strong | [FrankenPHP Docker](https://frankenphp.dev/docs/docker/) |
| FrankenPHP (either mode) | Caddyfile with `php_server` or `php`, or a `frankenphp { }` block; env vars `CADDY_GLOBAL_OPTIONS` and `FRANKENPHP_CONFIG` in a Dockerfile or compose file | strong | [FrankenPHP config](https://frankenphp.dev/docs/config/) |
| FrankenPHP worker | a `worker` line or block in the Caddyfile | strong | [FrankenPHP config](https://frankenphp.dev/docs/config/) |
| FrankenPHP worker | `FRANKENPHP_CONFIG="worker ..."` in a Dockerfile or compose file; the shipped Caddyfile has `#worker` commented | strong | [FrankenPHP Docker](https://frankenphp.dev/docs/docker/) |
| FrankenPHP worker | PHP code calling `frankenphp_handle_request()` | strong | [FrankenPHP worker](https://frankenphp.dev/docs/worker/) |
| FrankenPHP classic | `php_server` and no worker signal | weak: `FRANKENPHP_CONFIG` or `FRANKENPHP_WORKER_CONFIG` can add a worker at runtime | [FrankenPHP config](https://frankenphp.dev/docs/config/) |
| Octane | `laravel/octane` in `composer.json` or `composer.lock`; `config/octane.php` | strong | [Octane docs](https://laravel.com/docs/13.x/octane#installation) |
| Octane on FrankenPHP | `FROM dunglas/frankenphp` next to Octane; `ENTRYPOINT [... "octane:frankenphp"]` or `--server=frankenphp`; `env('OCTANE_SERVER', 'frankenphp')` in `config/octane.php`; `OCTANE_SERVER=frankenphp` in `.env`; `public/frankenphp-worker.php` | the file is weak, it is gitignored by the installer | [Octane docs](https://laravel.com/docs/13.x/octane) |
| Octane on Swoole | `pecl install swoole` or `openswoole`, `--server=swoole`, `OCTANE_SERVER=swoole` | medium; PHP 8.6 images ship no PECL | [Octane docs, Swoole](https://laravel.com/docs/13.x/octane#swoole) |
| Octane on RoadRunner | `OCTANE_SERVER=roadrunner`, `--server=roadrunner`, `spiral/roadrunner-http` and `spiral/roadrunner-cli` in composer | medium; `.rr.yaml` is empty and gitignored, so it proves nothing | [Octane docs, RoadRunner](https://laravel.com/docs/13.x/octane#roadrunner) |
| Octane, server unclear | Octane found and no server signal | the config default is `roadrunner`, the `octane:install` prompt defaults to `frankenphp` | [config/octane.php](https://github.com/laravel/octane/blob/v2.28.0/config/octane.php) |
| Symfony on FrankenPHP worker | a worker signal in a Symfony app: symfony-docker's `worker { file ./public/index.php }` inside `php @frontController`, or `FRANKENPHP_WORKER` in a Dockerfile or compose file. The script does not read `symfony/runtime`, `FRANKENPHP_RESET_KERNEL` or `FRANKENPHP_LOOP_MAX` | strong with a worker signal; the runner needs `FRANKENPHP_WORKER` to be truthy | [symfony/runtime changelog](https://raw.githubusercontent.com/symfony/runtime/8.2/CHANGELOG.md) |
| Symfony, pre-7.4 setup | `runtime/frankenphp-symfony` in composer | notes an old worker setup; its latest version requires Symfony 5.4 to 7, so Symfony 8 cannot install it | [Packagist](https://repo.packagist.org/p2/runtime/frankenphp-symfony.json) |
