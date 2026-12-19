# TypeScript: tests

How TypeScript tests are written: what a test asserts, how it mocks a module, how it keeps global state from leaking, and what a change ships with.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Test shape

- `TSTEST-001` **A test of a calculation or a decision asserts the exact expected value.** It asserts the exact value, the boundary case included. A type-only or presence-only assertion (`toBeDefined`, `toBeTruthy`, `typeof x` equals `'number'`) is never the only assertion of such a test. **SHOULD**.
  - Why: an assertion that the result is a number passes whatever the math returns; a discount function whose only assertion is `typeof total === 'number'` stays green when the discount is applied twice.
  - Example: the first block breaks the rule, the second follows it.

    ```ts
    import { expect, test } from 'vitest';
    import { applyDiscount } from './discount';

    test('applies the discount', () => {
      expect(applyDiscount(100, 0.1)).toBeDefined();
    });

    test('a zero rate is accepted', () => {
      applyDiscount(100, 0);
    });
    ```

    ```ts
    import { expect, test } from 'vitest';
    import { applyDiscount } from './discount';

    test('applies a 10% discount once', () => {
      expect(applyDiscount(100, 0.1)).toBe(90);
    });

    test('a zero rate leaves the total unchanged', () => {
      expect(applyDiscount(100, 0)).toBe(100);
    });
    ```
  - Check: Oxlint `vitest/expect-expect`, plus `vitest/no-restricted-matchers` for `toBeDefined`, `toBeTruthy` and `toBeFalsy`.
  - From: TYPES-021
- `TSTEST-002` **Mock external modules with `vi.mock()` at the top of the file.** A mocked method is its own `vi.fn()` constant from `vi.hoisted`, since `vi.mock` is hoisted. A test does not use `vi.mocked(obj.method)`, which `typescript/unbound-method` reports. **SHOULD**.
  - Why: `vi.mock` runs before the imports, so a mock factory that reads a plain constant from the file body fails because the constant does not exist yet; `vi.hoisted` declares it before the hoisted call.
  - Example: the first block breaks the rule, the second follows it.

    ```ts
    import { expect, test, vi } from 'vitest';

    class Mailer {
      send(to: string): boolean {
        return to.length > 0;
      }
    }

    const mailer = new Mailer();

    test('sends the receipt', () => {
      const send = vi.mocked(mailer.send);
      send.mockReturnValue(true);
      expect(mailer.send('a@example.com')).toBe(true);
    });
    ```

    ```ts
    import { expect, test, vi } from 'vitest';

    const { send } = vi.hoisted(() => ({ send: vi.fn() }));

    vi.mock('./mailer', () => ({ Mailer: class { send = send; } }));

    test('sends the receipt', () => {
      send.mockReturnValue(true);
      expect(send('a@example.com')).toBe(true);
    });
    ```
  - Check: Oxlint `typescript/unbound-method`, type-aware.
  - From: TYPES-022
- `TSTEST-003` **Business logic is testable without rendering or starting a framework**: put logic in functions a test can import and call. **SHOULD**.
  - Why: logic in a plain function is tested by calling it with values, with nothing to render or stub, so the test breaks only when the rule changes.
  - Source: Anemic Domain Model vs Rich Domain Model https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/anemic-models-vs-rich-models
  - Source: Test Business Rules Without Booting Laravel https://codyssey.dev/quick-tips/test-business-rules-without-booting-laravel
  - From: TYPES-026

## Guard tests and test state

- `TSTEST-004` **Guard tests change by allowlist entry with a reason.** To permit a new exception to a row of the repo's architecture test, add an allowlist entry with its reason beside the row, and update the matching rule. Delete entries that stop matching. Never loosen a regex to make a file pass. An allowlist entry is a deliberate exception and needs a reason; a lint or guard baseline is adoption debt and only shrinks, never grows to make a failure pass. **MUST**.
  - Why: a loosened regex or a grown baseline switches a check off for every later file in a diff that looks like a one-line test change; the fix for a failure belongs in the code.
  - Check: the repo's architecture test fails on an allowlist entry that no longer matches a file.
  - Source: Claude Code Found 14 Rule Breaks in Merged Laravel Code https://codyssey.dev/insights/claude-code-found-14-rule-breaks-in-merged-laravel-code
  - From: TYPES-027
- `TSTEST-005` **Tests reset the global state they change.** A test that sets `process.env.TZ`, fake timers or global stubs restores them. **SHOULD**.
  - Why: a test that switches a global on leaves it on for every test that runs after it, so results depend on run order.
  - Source: Avoid the Singleton https://codyssey.dev/quick-tips/avoid-the-singleton
  - Source: The Singleton Pattern https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/the-singleton-pattern
  - From: TYPES-030
- `TSTEST-006` **A value copied from another file has a sync test.** A constant that mirrors another file reads that file in a test and compares. For example, the brand colors copied into a constants module are compared with the stylesheet that defines them. **MUST**.
  - Why: nothing ties a copy to its original, so the two drift on the next edit of either and no check fails.
  - From: TYPES-032

## What a change ships with

- `TSTEST-007` **New or changed logic ships with a test in the same change**: services, handlers, utilities, schemas and builders. **SHOULD**.
  - Why: a test written with the change pins its behaviour, so a later refactor that breaks it fails at once; when the tests do not exist, they come first.
  - Source: Refactoring as a Discipline https://codyssey.dev/courses/building-maintainable-php-applications-patterns-and-principles/refactoring-as-a-discipline
  - From: TYPES-035
