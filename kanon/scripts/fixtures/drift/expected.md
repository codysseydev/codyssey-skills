## Kanon drift - 2026-10 to 2026-11

Previous: 2026-10 (`kanon/scripts/fixtures/drift/previous.json`), head bbb222, mode canon-first, framework laravel, families: architecture, authorization, persistence.
Current: 2026-11 (`kanon/scripts/fixtures/drift/current.json`), head ddd444, mode project-first, framework laravel, families: authorization, persistence, testing.
Suggestions, not counted: 0 in 2026-10, 1 in 2026-11.
Warning: mode differs: canon-first in 2026-10, project-first in 2026-11.
Warning: family architecture was audited in 2026-10 only.
Warning: family testing was audited in 2026-11 only.
Warning: a finding that turned into a suggestion counts as fixed.

**Totals:** 4 new, 6 fixed, 5 still open (2026-10: 11, 2026-11: 9).

### By rule

| Rule | Family | Keyword | 2026-10 | 2026-11 | New | Fixed | Still open |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AUTH-003 | authorization | MUST | 2 | 3 | 2 | 1 | 1 |
| TEST-003 | testing (audited in 2026-11 only) | MUST | 0 | 2 | 2 | 0 | 0 |
| ARCH-004 | architecture (audited in 2026-10 only) | SHOULD | 2 | 0 | 0 | 2 | 0 |
| AUTH-002 | authorization | MUST | 4 | 2 | 0 | 2 | 2 |
| PERS-001 | persistence | MUST | 1 | 0 | 0 | 1 | 0 |
| PERS-004 | persistence | MUST | 2 | 2 | 0 | 0 | 2 |

### By module

| Module | 2026-10 | 2026-11 | New | Fixed | Still open |
| --- | --- | --- | --- | --- | --- |
| Orders | 2 | 3 | 2 | 1 | 1 |
| (no module) | 2 | 2 | 2 | 2 | 0 |
| Billing | 7 | 4 | 0 | 3 | 4 |
