# Standards report: acme/ledger

Read at: READ_AT
Framework: php
Policy warnings: none

## Conventions

| Convention | Evidence | Source | Kanon rule | Effect |
|---|---|---|---|---|
| Classes are `final` | `.php-cs-fixer.dist.php:8` "'final_class' => true"; `src/Ledger.php:7` "final class" | configured | none | project-only |
| `composer lint` runs PHP CS Fixer as a dry run | `composer.json:7` "php-cs-fixer fix --dry-run --diff" | configured | none | project-only |

## Read, no convention

- AGENTS.md

## Silent on

- php-core
- reliability
