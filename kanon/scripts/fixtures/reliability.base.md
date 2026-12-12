# Reliability

Applies to: batch imports, bulk jobs and other code that processes many independent
records in one run.

## Batch processing

- A batch import **SHOULD** catch per-row domain failures, record the row's source
  reference, and continue with the remaining rows. The per-row catch covers only
  named domain exceptions, never a framework or generic exception
  (`ModelNotFoundException`, `\Throwable`). One bad row should not discard the good
  ones, and the recorded reference lets someone fix and re-run that row.
