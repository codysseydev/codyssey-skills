<!-- Generated from kanon/catalog/symfony-performance.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Symfony: Performance

Applies to: Doctrine queries, repositories, query handlers, reports, fetch modes on associations.

## Performance

- `SYM-096` A query **MUST NOT** load a whole table and filter it in PHP (`findAll()` (`doctrine/orm`) then `array_filter()`); the condition **MUST** go into the DQL or `QueryBuilder`.
- `SYM-097` Filtering on an association **SHOULD** use a DQL (`doctrine/orm`) join, an `EXISTS` subquery or `COUNT` so the database decides; fetching every association row to filter in PHP **SHOULD NOT** be used.
- `SYM-098` A mapping **MUST NOT** declare `fetch: 'EAGER'` (`doctrine/orm`) on an association; associations **MUST** be loaded per query with a fetch join (`SELECT o, l FROM Billing\Order\Order o JOIN o.lines l`).
- `SYM-099` List and report queries **SHOULD** select only the columns they use (`SELECT NEW ResultClass(...)` (`doctrine/orm`) or a scalar select), and an aggregate report **SHOULD** be one `GROUP BY` query, never a PHP loop over entities.
