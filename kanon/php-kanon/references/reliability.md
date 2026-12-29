<!-- Generated from kanon/catalog/reliability.json in codysseydev/codyssey-skills by "node kanon/scripts/catalog.mjs generate". Do not edit by hand. -->

# Reliability

Applies to: batch imports, bulk jobs and other code that processes many independent records in one run.

## Batch processing

- `REL-001` A batch import **SHOULD** catch per-row domain failures, record the row's source reference, and continue with the remaining rows. The per-row catch covers only named domain exceptions, never a framework or generic exception (`ModelNotFoundException`, `\Throwable`). One bad row should not discard the good ones, and the recorded reference lets someone fix and re-run that row. One exception: a file that has to be read as a whole because its lines only make sense together (a bank or provider statement, a ledger) is refused whole when a line is malformed. Nothing of it is kept, by checking every line before the first write or by importing in one transaction, and the refusal names the number of the bad line, because half a statement gives a wrong balance. A list of independent records (customers, products, orders) is not such a file. On PostgreSQL each row gets its own transaction or savepoint: in one transaction around the whole loop, a duplicate key makes every later row fail, and a commit then stores none of them. MySQL undoes only the failed statement.
