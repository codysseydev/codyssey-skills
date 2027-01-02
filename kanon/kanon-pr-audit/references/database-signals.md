# Database signals

Database rules apply only when `.ai/kanon.yml` sets `database: mysql` or `database: postgresql`. The signals below only propose a value: `scripts/database-signals.mjs --framework laravel|symfony|php|node|nestjs --repo <dir> (--head <sha> | --worktree)` prints the proposal as a `--note`, and no database rule is audited because of it.

How the files are read: as for the runtime signals (`runtime-signals.md`): comment lines are ignored (in `config/database.php` also a comment after code and a `/* */` block), nothing under `vendor/`, `node_modules/`, `storage/` or `var/` is read, a file over 512 KB or a line over 2000 characters is skipped, `--repo` is the top level, and `--worktree` and `--head` apply the same rules.

| Proposes | Signal | Strength |
|---|---|---|
| mysql | image `mysql` or `mysql/mysql-server` | strong |
| postgresql | image `postgres`, `postgis/postgis` or `pgvector/pgvector` | strong |
| mysql, postgresql | `DB_CONNECTION=mysql` or `pgsql` in `.env.example` or `.env.dist` | strong |
| mysql, postgresql | `DATABASE_URL` scheme `mysql`, `mysql2`, `pdo-mysql`; `postgres`, `postgresql`, `pgsql`, `pdo-pgsql`, in `.env.example`, `.env.dist`, and a Symfony app's committed `.env` and `.env.test` | strong |
| mysql, postgresql | `mysql2`; `pg` or `postgres` in `dependencies` of a `package.json` | strong |
| mysql, postgresql | Laravel: the `env('DB_CONNECTION', ...)` default in `config/database.php` | weak: counts only with no strong signal and no non-empty `DB_CONNECTION` in `.env.example` or `.env.dist`, and the note says it is the default of that file |

Images are read from Compose files and from `.github/workflows/*.yml` or `*.yaml`, `.gitlab-ci.yml`, `.circleci/config.yml` and `bitbucket-pipelines.yml`: an `image:` key, and in GitLab also the items of `services:`. The whole name must match, with an optional registry, tag, digest and quotes, so `mysqld-exporter`, `postgres-exporter` and `phpmyadmin/mysql-x` are no signal. MariaDB is the exception, see below.

`devDependencies` do not count, since a library has its test driver there. Every `package.json` of a workspace counts, except one that depends on `next` or `nuxt`: that is a frontend. `sqlite` and `sqlsrv` give nothing.

MariaDB uses the MySQL driver, scheme and port, and no engine value covers it. An image with `mariadb` anywhere in its name or in the default of a variable (`bitnami/mariadb-galera:11`, `${DB_IMAGE:-mariadb:11}`; a tag does not count, also not before a digest or inside a default), `DB_CONNECTION=mariadb`, a `mariadb://` scheme, `serverVersion=...MariaDB` in a `DATABASE_URL`, or a MariaDB `server_version` in `config/packages/doctrine.yaml` blocks a MySQL proposal, and the note says where it was found. Next to PostgreSQL it counts as a second engine.

The npm driver `mariadb` in `dependencies` connects to MariaDB and to MySQL ("mariadb or mysql connector", its description on npm), so it is no sign of either. With a `mysql` or `mysql/mysql-server` image it changes nothing. Without one it blocks a MySQL proposal, also next to `mysql2` or a `mysql://` URL, and the note says that a driver for both was found and that no image that the script recognises names the server: it does not know every image of MySQL, `bitnami/mysql` for example. Next to PostgreSQL it counts as a second engine, named `mysql or mariadb`. When MariaDB itself was found, the note names only that.

Signals for two engines give no proposal: the note names both with their files. A value is proposed only when its engine skill is installed next to `kanon-pr-audit`, and with neither skill installed the script prints nothing. The note names files and engines only, never a value from an env file.
