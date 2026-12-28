# The standards report

`standards-report.md` in the work folder lists each convention found, with evidence, and what the Kanon does about it. `scripts/check-overlay.py` checks it against the client repo and the overlay.

```markdown
# Standards report: acme/shop

Read at: 861a4986e158aa7491f1a75021c305d7bc872133
Framework: laravel
Policy warnings: `.aiignore` excludes `app/Legacy/` (1 file not read).

## Conventions

| Convention | Evidence | Source | Kanon rule | Effect |
|---|---|---|---|---|
| Every PHP file opens with `declare(strict_types=1);` | `.php-cs-fixer.dist.php:9` "'declare_strict_types' => true" | configured | ORCH-011 | adopt |
| `composer lint` runs PHP CS Fixer as a dry run | `composer.json:7` "php-cs-fixer fix --dry-run --diff" | configured | none | project-only |
| Handlers are `final` and take one command (3 of 3 handlers) | `app/Orders/CreateOrderHandler.php:9` "final class" | pattern in code | none | project-only |
| Commit subjects follow Conventional Commits | `commit:861a498` "feat(orders)" | pattern in code | none | project-only |

## Read, no convention

- AGENTS.md

## Silent on

- architecture
- authorization
```

## Header

- `Read at`: the full commit sha from `inventory.json` (`read_at`). Every citation is checked at this commit, so a later edit to the working tree does not break the check.
- `Framework`: `laravel`, `symfony`, `php` or `nextjs`.
- `Policy warnings`: the warnings from `policy.json`, in one line, or `none`.

## Rows

- The report has one `## Conventions` section, one `## Silent on` section and at most one `## Read, no convention` section. `## Conventions` holds exactly one table and no other non-blank line.
- A backticked `path:line` or `path:line-line` anywhere else in the report (the header, another section, a convention cell) is a citation too. It needs a quote and is checked the same way.
- The table starts with the header row and the `|---|---|---|---|---|` separator, in that order.
- Evidence items are `` `path:line` `` or `` `path:line-line` ``, each followed by a short quote in double quotes that appears on the cited lines (whitespace collapsed). A range spans at most 20 lines. Separate items with `; `.
- A quote has at least 3 characters that are not spaces, one of them a letter or a digit. It holds no `"`, no `|` and no backtick. On a line full of them, quote a fragment without them.
- Git history uses `` `commit:<sha>` "<text in the subject>" `` and `` `branch:<name>` ``. A `commit:` citation takes a quote from the subject. A `branch:` citation takes no quote: a branch name is its own evidence, and the checker fails a branch citation that has one. The commit must be `Read at` or reachable from it. The branch must be in `inventory.json`.
- Every row has at least one evidence item. A path in `ignored` is never cited. Every cited path, here and in the overlay's `evidence`, is a source or a sibling the inventory lists. The checker recomputes that list at `Read at`, so editing `inventory.json` does not widen it.
- A `pattern in code` row that cites code (not only a commit or a branch) says how many of the siblings it read show the pattern, as `n of m` in the Convention cell, for example `3 of 3 handlers`. `m` is the number of siblings of that kind you read, and `1 <= n <= m`. The checker enforces the form (at most 4 digits each), a ceiling (`m` may not exceed the tracked code files at `Read at`, not ignored, in the folders of the files the row cites; a folder means its own files, not its subfolders) and a second ceiling: `m` may not exceed the code files in those folders that the readers' `notes/*.reads.json` files list. A row may count a subset of the files read, so a low `m` passes. It cannot tell whether `n` or `m` is true, so count them. A pattern shown by 2 of 5 siblings is a finding about those 2, not a convention.
- Source is `written down` (a rule file, README or doc), `configured` (a linter, CI or script config) or `pattern in code`.
- Kanon rule is a catalog ID, the same one as the overlay entry, or `none`.
- Effect is `adopt`, `change`, `off` or `project-only`. `project-only` goes with `none`, and `none` goes with `project-only`.
- Every `adopt`, `change` and `off` row has an overlay entry with the same rule and effect, and every overlay entry has a row.

## Read, no convention

The checker recomputes the instruction files at `Read at` (`sources.instructions`: `CLAUDE.md`, `AGENTS.md`, `.cursor/rules/**`, `.cursorrules`, `.github/copilot-instructions.md`, `.ai/rules/**/*.md`, minus the paths the AI policy ignores). Each one must be cited in the evidence of a report row, or named here. Name a file here when you read it and it holds no convention worth a row, for example an index or a generated routing table. One bullet per path, `- <path>`, nothing else in the section. A citation outside the rows (the header, another section) does not count. Leave the section out when every instruction file has a row. An instruction file in neither place fails the check, so a rule file cannot be skipped without the report saying so.

## Silent on

One bullet per Kanon family with no overlay entry, using the family names from `kanon/catalog/families.json`. For `Framework: laravel` the set is the 13 Laravel families. For `Framework: symfony` it is the 12 topic families of `symfony-kanon` (`symfony-di`, `symfony-messenger`, `symfony-controllers`, `symfony-http-api`, `symfony-authorization`, `symfony-domain`, `symfony-persistence`, `symfony-integrations`, `symfony-console`, `symfony-performance`, `symfony-isolation`, `symfony-testing`) plus `php-core` and `reliability`. A report written before that split lists `symfony`; replace that bullet with the topic families that have no overlay entry. For `Framework: php` it is `php-core` and `reliability`. For `Framework: nextjs` it is the seven core families (`structure`, `data-and-rendering`, `types-and-tests`, `ui-a11y-seo`, `design-principles`, `access-and-security`, `tooling`) plus each add-on or overlay family whose detection matches the repo at `Read at`: the table in `kanon-pr-audit`'s `references/fan-out.md`. An add-on or overlay family whose detection does not match is not in the set, and an overlay entry that names one of its rules fails. Every overlay entry's family must be in the same set. A missing family, an extra family and a wrong family all fail.
