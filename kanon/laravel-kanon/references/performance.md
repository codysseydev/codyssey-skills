<!-- Generated from kanon/catalog/performance.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Query Performance

Applies to: Eloquent and query-builder queries, list and report endpoints, eager loading, model `$with` declarations.

Lane boundaries: starting queries from `Model::query()` (not `DB::`) and eager-loading what you iterate are owned by `models-domain.md`; this file adds query-shape rules on top of them. Profiling and hunting slow paths that no written rule names stays with `/code-review`.

## Filter in the database

- `PERF-001` Queries **MUST NOT** load a whole table and then filter, sort, limit or count it in PHP (`all()->filter()`, `get()->where()`, `get()->sortByDesc()->take()`, `get()->count()`); the condition, order, limit and count **MUST** go into the query. The database filters with indexes and returns only the rows needed; PHP filtering loads every row first.
- `PERF-002` Filtering on a relation **SHOULD** use `whereHas()`/`withCount()` so the database decides; eager-loading every related row to filter in PHP **SHOULD NOT** be used. This does not contradict "eager-load what you iterate" (`models-domain.md`): that rule is about rows you iterate, this one is about rows you only filter on.

## Eager loading

- `PERF-003` Models **MUST NOT** declare a `$with` property; relations **MUST** be eager-loaded per query. A `$with` default loads relations on every query, including the ones that never read them.

## Column selection

- `PERF-004` A trimmed `select()` **MUST** include the keys every eager-loaded relation needs (parent foreign key, related id in `relation:columns`). A missing key hides as a null relation, not as an error.
- `PERF-005` List and report queries and other read-only lookups **SHOULD** select only the columns they use instead of `SELECT *`; a query that needs one column, or one column keyed by another, **SHOULD** use `pluck()`. `SELECT *` stays fine on a single row a use case is about to change: a partial model misses columns that observers or accessors read, and strict mode throws.

## Reports

- `PERF-006` Aggregate reports **SHOULD** be one grouped query that starts from `Model::query()` and drops to the base builder with `toBase()`, never a PHP loop over models. This keeps the `models-domain.md` rule that queries start from `Model::query()`.
